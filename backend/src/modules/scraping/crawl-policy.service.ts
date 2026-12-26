import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import axios from 'axios';
import { assertPublicRoutableUrl } from '@shared/utilities/ssrf.util';

export interface RobotsPolicy {
  disallowedPaths: string[];
  sitemapUrls: string[];
}

@Injectable()
export class CrawlPolicyService {
  constructor(private readonly configService: ConfigService) {}

  getLimits(overrideMaxPages?: number, overrideMaxDepth?: number) {
    return {
      maxPages: Math.min(
        50,
        overrideMaxPages ?? this.configService.get<number>('scraper.maxPages') ?? 20,
      ),
      maxDepth: Math.min(
        4,
        overrideMaxDepth ?? this.configService.get<number>('scraper.maxDepth') ?? 2,
      ),
      timeoutMs: this.configService.get<number>('scraper.timeoutMs') ?? 25000,
      maxBodyBytes: this.configService.get<number>('scraper.maxBodyBytes') ?? 2097152,
      userAgent:
        this.configService.get<string>('scraper.userAgent') ??
        'EveryViewBot/1.0 (+https://evereview.app)',
    };
  }

  async fetchRobotsPolicy(originUrl: string): Promise<RobotsPolicy> {
    const policy: RobotsPolicy = { disallowedPaths: [], sitemapUrls: [] };
    try {
      const origin = new URL(originUrl).origin;
      const robotsUrl = `${origin}/robots.txt`;
      await assertPublicRoutableUrl(robotsUrl);

      const res = await axios.get<string>(robotsUrl, {
        timeout: 6000,
        maxContentLength: 262144,
        responseType: 'text',
        validateStatus: (s) => s >= 200 && s < 400,
      });

      const lines = String(res.data || '').split(/\r?\n/);
      let appliesToUs = false;

      for (const rawLine of lines) {
        const line = rawLine.split('#')[0].trim();
        if (!line) continue;
        const [directiveRaw, ...rest] = line.split(':');
        const directive = directiveRaw.trim().toLowerCase();
        const value = rest.join(':').trim();

        if (directive === 'user-agent') {
          const ua = value.toLowerCase();
          appliesToUs = ua === '*' || ua.includes('everyview');
        } else if (directive === 'disallow' && appliesToUs && value) {
          policy.disallowedPaths.push(value);
        } else if (directive === 'sitemap' && value.startsWith('http')) {
          policy.sitemapUrls.push(value);
        }
      }
    } catch {
      // Missing or unreadable robots.txt falls back to polite default crawl limits
    }
    return policy;
  }

  isPathAllowed(urlStr: string, policy: RobotsPolicy): boolean {
    try {
      const parsed = new URL(urlStr);
      const pathWithQuery = `${parsed.pathname}${parsed.search}`;
      for (const disallowed of policy.disallowedPaths) {
        if (disallowed === '/') return false;
        if (pathWithQuery.startsWith(disallowed)) return false;
      }
      return true;
    } catch {
      return false;
    }
  }
}
