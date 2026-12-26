import { BadRequestException, Injectable } from '@nestjs/common';
import axios from 'axios';
import type {
  ResolvedLinkType,
  UrlResolutionResult,
} from '@shared/contracts/scraper.contracts';
import { extractCanonicalDomain } from '@shared/utilities/normalizers.util';
import { assertPublicRoutableUrl } from '@shared/utilities/ssrf.util';

@Injectable()
export class UrlResolverService {
  private readonly socialDomains = [
    'facebook.com',
    'fb.com',
    'instagram.com',
    'linkedin.com',
    'youtube.com',
    'youtu.be',
    'x.com',
    'twitter.com',
    'tiktok.com',
  ];

  private isGoogleMapsHost(hostname: string): boolean {
    const h = hostname.toLowerCase();
    return (
      h === 'maps.app.goo.gl' ||
      h === 'goo.gl' ||
      h === 'g.page' ||
      h === 'maps.google.com' ||
      /^www\.google\.[a-z.]+$/.test(h) ||
      /^google\.[a-z.]+$/.test(h)
    );
  }

  private classifyLink(url: URL): ResolvedLinkType {
    const host = url.hostname.toLowerCase().replace(/^www\./, '');
    if (
      this.isGoogleMapsHost(url.hostname) &&
      (url.hostname.includes('maps') ||
        url.hostname === 'goo.gl' ||
        url.hostname === 'g.page' ||
        url.pathname.startsWith('/maps'))
    ) {
      return 'GOOGLE_MAPS';
    }
    if (this.socialDomains.some((d) => host === d || host.endsWith(`.${d}`))) {
      return 'SOCIAL_PROFILE';
    }
    return 'OFFICIAL_WEBSITE';
  }

  /**
   * Validates URL for SSRF safety, resolves safe HTTP redirects (max 5 hops),
   * and extracts Google Maps identifiers (Place ID, coordinates, query) without scraping Google Maps HTML.
   */
  async resolveUrl(rawUrl: string): Promise<UrlResolutionResult> {
    const warnings: string[] = [];
    let currentUrl = rawUrl.trim();
    if (!currentUrl) {
      throw new BadRequestException('Target URL is required.');
    }

    await assertPublicRoutableUrl(currentUrl).catch((err) => {
      throw new BadRequestException(err.message);
    });

    let finalUrl = currentUrl;
    for (let hop = 0; hop < 5; hop++) {
      const parsed = await assertPublicRoutableUrl(finalUrl).catch((err) => {
        throw new BadRequestException(err.message);
      });

      const linkType = this.classifyLink(parsed);
      const isShortener =
        parsed.hostname === 'maps.app.goo.gl' ||
        parsed.hostname === 'goo.gl' ||
        parsed.hostname === 'g.page';

      if (!isShortener && hop === 0 && linkType !== 'GOOGLE_MAPS') {
        break;
      }

      try {
        const res = await axios.head(finalUrl, {
          maxRedirects: 0,
          timeout: 8000,
          validateStatus: (s) => s >= 200 && s < 400,
          headers: {
            'User-Agent': 'EveryViewBot/1.0 (+https://evereview.app)',
          },
        });
        const location = res.headers['location'] as string | undefined;
        if (location && res.status >= 300 && res.status < 400) {
          finalUrl = new URL(location, finalUrl).toString();
          continue;
        }
        break;
      } catch (err: unknown) {
        const axiosErr = err as { response?: { status?: number; headers?: Record<string, string> } };
        const loc = axiosErr?.response?.headers?.['location'];
        if (loc && axiosErr.response?.status && axiosErr.response.status >= 300 && axiosErr.response.status < 400) {
          finalUrl = new URL(loc, finalUrl).toString();
          continue;
        }
        warnings.push('Could not follow HTTP redirects; using original URL.');
        break;
      }
    }

    const parsedFinal = await assertPublicRoutableUrl(finalUrl).catch((err) => {
      throw new BadRequestException(err.message);
    });

    const linkType = this.classifyLink(parsedFinal);
    const canonicalDomain = extractCanonicalDomain(finalUrl) || parsedFinal.hostname;

    let placeId: string | undefined;
    let lat: number | undefined;
    let lng: number | undefined;
    let businessQuery: string | undefined;

    if (linkType === 'GOOGLE_MAPS') {
      const queryPlaceId =
        parsedFinal.searchParams.get('query_place_id') ||
        parsedFinal.searchParams.get('place_id');
      if (queryPlaceId && /^ChIJ[A-Za-z0-9_-]+/.test(queryPlaceId)) {
        placeId = queryPlaceId;
      }

      const chijMatch = finalUrl.match(/(ChIJ[A-Za-z0-9_-]{10,})/);
      if (!placeId && chijMatch) {
        placeId = chijMatch[1];
      }

      const coordMatch = finalUrl.match(/@(-?\d+(?:\.\d+)?),(-?\d+(?:\.\d+)?)/);
      if (coordMatch) {
        lat = Number(coordMatch[1]);
        lng = Number(coordMatch[2]);
      }

      const placeNameMatch = parsedFinal.pathname.match(/\/maps\/place\/([^/]+)/);
      if (placeNameMatch) {
        businessQuery = decodeURIComponent(placeNameMatch[1].replace(/\+/g, ' '));
      } else {
        const qParam = parsedFinal.searchParams.get('q') || parsedFinal.searchParams.get('query');
        if (qParam) businessQuery = qParam;
      }

      if (!placeId) {
        warnings.push(
          'Exact Place ID not present in Maps URL; Places API text search will be attempted when API key is configured.',
        );
      }
    }

    return {
      originalUrl: currentUrl,
      resolvedUrl: finalUrl,
      linkType,
      canonicalDomain,
      placeId,
      lat,
      lng,
      businessQuery,
      warnings,
    };
  }
}
