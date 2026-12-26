import { Injectable } from '@nestjs/common';
import { SocialPlatform } from '@prisma/client';
import * as cheerio from 'cheerio';
import type {
  CrawledPageResult,
  DiscoveredSocialLink,
} from '@shared/contracts/scraper.contracts';

@Injectable()
export class SocialDiscoveryService {
  classifySocialUrl(rawUrl: string): { platform: SocialPlatform; handle?: string } | null {
    try {
      const parsed = new URL(rawUrl);
      const host = parsed.hostname.toLowerCase().replace(/^www\./, '');
      const segs = parsed.pathname.split('/').filter(Boolean);
      const handle = segs[0] && !['share', 'sharer.php', 'intent', 'watch'].includes(segs[0])
        ? segs[0]
        : undefined;

      if (host === 'facebook.com' || host === 'fb.com') {
        return { platform: SocialPlatform.FACEBOOK, handle };
      }
      if (host === 'instagram.com') {
        return { platform: SocialPlatform.INSTAGRAM, handle };
      }
      if (host === 'linkedin.com' || host.endsWith('.linkedin.com')) {
        return { platform: SocialPlatform.LINKEDIN, handle: segs[1] || segs[0] };
      }
      if (host === 'youtube.com' || host === 'youtu.be') {
        return { platform: SocialPlatform.YOUTUBE, handle };
      }
      if (host === 'x.com' || host === 'twitter.com') {
        return { platform: SocialPlatform.X, handle };
      }
      if (host === 'tiktok.com') {
        return { platform: SocialPlatform.TIKTOK, handle };
      }
      return null;
    } catch {
      return null;
    }
  }

  discoverFromPages(pages: CrawledPageResult[]): DiscoveredSocialLink[] {
    const seen = new Set<string>();
    const results: DiscoveredSocialLink[] = [];

    for (const page of pages) {
      const $ = cheerio.load(page.html);
      $('a[href]').each((_, el) => {
        const href = $(el).attr('href');
        if (!href) return;
        const classified = this.classifySocialUrl(href);
        if (!classified) return;
        const cleanUrl = href.split('?')[0].replace(/\/+$/, '');
        if (seen.has(cleanUrl.toLowerCase())) return;
        seen.add(cleanUrl.toLowerCase());
        results.push({
          platform: classified.platform,
          profileUrl: cleanUrl,
          handle: classified.handle,
          sourceUrl: page.finalUrl,
        });
      });
    }

    return results;
  }
}
