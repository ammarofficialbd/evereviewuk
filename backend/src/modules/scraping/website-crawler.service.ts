import { Injectable, Logger } from '@nestjs/common';
import axios from 'axios';
import * as cheerio from 'cheerio';
import { BrowserService } from '@infrastructure/browser/browser.service';
import { StorageService } from '@infrastructure/storage/storage.service';
import type { CrawledPageResult } from '@shared/contracts/scraper.contracts';
import { extractCanonicalDomain } from '@shared/utilities/normalizers.util';
import { assertPublicRoutableUrl } from '@shared/utilities/ssrf.util';
import { CrawlPolicyService } from './crawl-policy.service';

@Injectable()
export class WebsiteCrawlerService {
  private readonly logger = new Logger(WebsiteCrawlerService.name);

  constructor(
    private readonly crawlPolicy: CrawlPolicyService,
    private readonly browserService: BrowserService,
    private readonly storage: StorageService,
  ) {}

  private classifyPageType(urlStr: string, depth: number): string {
    if (depth === 0) return 'homepage';
    const path = new URL(urlStr).pathname.toLowerCase();
    if (/(about|company|story|who-we-are)/.test(path)) return 'about';
    if (/(contact|reach|support|help)/.test(path)) return 'contact';
    if (/(product|shop|catalog|store|menu)/.test(path)) return 'products';
    if (/(service|solution|what-we-do|offering)/.test(path)) return 'services';
    if (/(team|leadership|people|founder|management)/.test(path)) return 'team';
    if (/(location|branch|office|storefront)/.test(path)) return 'locations';
    return 'other';
  }

  private async discoverSitemapUrls(
    origin: string,
    sitemapHints: string[],
    allowedDomain: string,
  ): Promise<string[]> {
    const candidates = sitemapHints.length > 0 ? sitemapHints.slice(0, 2) : [`${origin}/sitemap.xml`];
    const discovered: string[] = [];

    for (const sitemapUrl of candidates) {
      try {
        await assertPublicRoutableUrl(sitemapUrl);
        const res = await axios.get<string>(sitemapUrl, {
          timeout: 6000,
          maxContentLength: 524288,
          responseType: 'text',
        });
        const $ = cheerio.load(String(res.data || ''), { xmlMode: true });
        $('url > loc').each((_, el) => {
          const loc = $(el).text().trim();
          if (loc && extractCanonicalDomain(loc) === allowedDomain) {
            discovered.push(loc);
          }
        });
      } catch {
        // Sitemap optional
      }
    }

    // Prioritize high-value business pages first
    const priorityRegex = /(about|contact|product|service|team|leadership|location|branch)/i;
    return discovered
      .sort((a, b) => Number(priorityRegex.test(b)) - Number(priorityRegex.test(a)))
      .slice(0, 25);
  }

  private looksLikeClientRenderedShell(html: string, textContent: string): boolean {
    const cleanTextLen = textContent.replace(/\s+/g, ' ').trim().length;
    if (cleanTextLen >= 250) return false;
    return /id=["'](__next|root|app)["']|window\.__NUXT__|ng-version/i.test(html);
  }

  async crawlWebsite(
    entryUrl: string,
    options?: { maxPages?: number; maxDepth?: number; isCancelled?: () => boolean },
  ): Promise<{ pages: CrawledPageResult[]; warnings: string[] }> {
    const warnings: string[] = [];
    const limits = this.crawlPolicy.getLimits(options?.maxPages, options?.maxDepth);

    const parsedEntry = await assertPublicRoutableUrl(entryUrl);
    const allowedDomain = extractCanonicalDomain(entryUrl)!;
    const robots = await this.crawlPolicy.fetchRobotsPolicy(parsedEntry.origin);
    const sitemapUrls = await this.discoverSitemapUrls(
      parsedEntry.origin,
      robots.sitemapUrls,
      allowedDomain,
    );

    const queue: Array<{ url: string; depth: number }> = [{ url: entryUrl, depth: 0 }];
    for (const sUrl of sitemapUrls) {
      queue.push({ url: sUrl, depth: 1 });
    }

    const visited = new Set<string>();
    const pages: CrawledPageResult[] = [];

    while (queue.length > 0 && pages.length < limits.maxPages) {
      if (options?.isCancelled?.()) {
        warnings.push('Crawl stopped due to job cancellation.');
        break;
      }

      const item = queue.shift()!;
      const normalizedKey = item.url.split('#')[0].replace(/\/+$/, '') || item.url;
      if (visited.has(normalizedKey)) continue;
      visited.add(normalizedKey);

      if (extractCanonicalDomain(item.url) !== allowedDomain) continue;
      if (!this.crawlPolicy.isPathAllowed(item.url, robots)) continue;

      try {
        await assertPublicRoutableUrl(item.url);

        let html = '';
        let finalUrl = item.url;
        let httpStatus = 200;
        let engineUsed: 'cheerio' | 'playwright' = 'cheerio';

        const response = await axios.get<string>(item.url, {
          timeout: limits.timeoutMs,
          maxContentLength: limits.maxBodyBytes,
          responseType: 'text',
          headers: {
            'User-Agent': limits.userAgent,
            Accept: 'text/html,application/xhtml+xml',
            'Accept-Language': 'en-GB,en;q=0.9',
          },
          validateStatus: (s) => s >= 200 && s < 400,
        });

        const contentType = String(response.headers['content-type'] || '');
        if (!contentType.includes('text/html') && !contentType.includes('xhtml')) {
          continue;
        }

        html = String(response.data || '');
        httpStatus = response.status;
        const $static = cheerio.load(html);
        const staticText = $static('body').text().replace(/\s+/g, ' ').trim();

        // Playwright fallback only if HTML is an empty JS shell
        if (this.looksLikeClientRenderedShell(html, staticText)) {
          try {
            const rendered = await this.browserService.renderPage(item.url);
            html = rendered.html;
            finalUrl = rendered.finalUrl;
            httpStatus = rendered.httpStatus;
            engineUsed = 'playwright';
          } catch (pwErr) {
            warnings.push(
              `Playwright fallback unavailable for ${item.url}: ${pwErr instanceof Error ? pwErr.message : String(pwErr)}`,
            );
          }
        }

        const $ = cheerio.load(html);
        $('script, style, noscript').remove();
        const textContent = $('body').text().replace(/\s+/g, ' ').trim();
        const title = $('title').first().text().trim().slice(0, 250);

        pages.push({
          url: item.url,
          finalUrl,
          pageType: this.classifyPageType(finalUrl, item.depth),
          title,
          httpStatus,
          depth: item.depth,
          engineUsed,
          html,
          textContent: textContent.slice(0, 50000),
          byteLength: Buffer.byteLength(html, 'utf8'),
          contentHash: this.storage.computeContentHash(html),
        });

        // Discover same-domain links up to maxDepth
        if (item.depth < limits.maxDepth) {
          const $links = cheerio.load(html);
          $links('a[href]').each((_, el) => {
            const href = $links(el).attr('href');
            if (!href || href.startsWith('#') || href.startsWith('mailto:') || href.startsWith('tel:')) {
              return;
            }
            try {
              const abs = new URL(href, finalUrl);
              if (abs.protocol !== 'http:' && abs.protocol !== 'https:') return;
              if (extractCanonicalDomain(abs.toString()) !== allowedDomain) return;
              if (/\.(pdf|jpg|jpeg|png|webp|svg|zip|mp4)$/i.test(abs.pathname)) return;
              const clean = abs.toString().split('#')[0];
              if (!visited.has(clean.replace(/\/+$/, ''))) {
                queue.push({ url: clean, depth: item.depth + 1 });
              }
            } catch {
              // Ignore malformed links
            }
          });
        }
      } catch (err) {
        this.logger.debug(
          `Skipped ${item.url}: ${err instanceof Error ? err.message : String(err)}`,
        );
      }
    }

    return { pages, warnings };
  }
}
