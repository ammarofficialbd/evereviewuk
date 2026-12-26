import { Injectable, Logger, OnModuleDestroy } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { chromium, type Browser, type BrowserContext } from 'playwright';
import { assertPublicRoutableUrl } from '@shared/utilities/ssrf.util';

@Injectable()
export class BrowserService implements OnModuleDestroy {
  private readonly logger = new Logger(BrowserService.name);
  private browser: Browser | null = null;
  private launching: Promise<Browser> | null = null;

  constructor(private readonly configService: ConfigService) {}

  private async getBrowser(): Promise<Browser> {
    if (this.browser && this.browser.isConnected()) {
      return this.browser;
    }
    if (this.launching) {
      return this.launching;
    }

    this.launching = chromium
      .launch({
        headless: true,
        args: ['--no-sandbox', '--disable-setuid-sandbox', '--disable-dev-shm-usage'],
      })
      .then((instance) => {
        this.browser = instance;
        this.launching = null;
        return instance;
      })
      .catch((err) => {
        this.launching = null;
        throw err;
      });

    return this.launching;
  }

  async renderPage(targetUrl: string): Promise<{
    finalUrl: string;
    title: string;
    html: string;
    httpStatus: number;
  }> {
    await assertPublicRoutableUrl(targetUrl);
    const timeoutMs = this.configService.get<number>('scraper.timeoutMs') ?? 25000;
    const userAgent =
      this.configService.get<string>('scraper.userAgent') ??
      'EveryViewBot/1.0 (+https://evereview.app)';

    const browser = await this.getBrowser();
    let context: BrowserContext | null = null;

    try {
      context = await browser.newContext({
        userAgent,
        ignoreHTTPSErrors: false,
      });
      const page = await context.newPage();

      // Defense-in-depth SSRF route guard inside Playwright
      await page.route('**/*', async (route) => {
        const reqUrl = route.request().url();
        const resourceType = route.request().resourceType();
        if (['image', 'media', 'font'].includes(resourceType)) {
          return route.abort();
        }
        try {
          await assertPublicRoutableUrl(reqUrl);
          return route.continue();
        } catch {
          return route.abort('blockedbyclient');
        }
      });

      const response = await page.goto(targetUrl, {
        waitUntil: 'domcontentloaded',
        timeout: timeoutMs,
      });

      await page.waitForTimeout(800);
      const html = await page.content();
      const title = await page.title();
      const finalUrl = page.url();

      return {
        finalUrl,
        title,
        html,
        httpStatus: response?.status() ?? 200,
      };
    } finally {
      if (context) {
        await context.close().catch(() => undefined);
      }
    }
  }

  async onModuleDestroy(): Promise<void> {
    if (this.browser) {
      await this.browser.close().catch(() => undefined);
      this.browser = null;
    }
  }
}
