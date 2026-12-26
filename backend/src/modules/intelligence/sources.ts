import { z } from 'zod';
import { lookup } from 'node:dns/promises';
import { Agent } from 'node:https';
import axios from 'axios';
import * as cheerio from 'cheerio';
import robots = require('robots-parser');
import { isPrivateOrReservedIpv4 } from '@shared/utilities/ssrf.util';

export const site = z
  .string()
  .trim()
  .max(512)
  .url()
  .refine((v) => {
    if (!URL.canParse(v)) return false;
    const u = new URL(v);
    return (
      u.protocol === 'https:' &&
      !u.username &&
      !u.password &&
      !u.port &&
      !/(^|\.)(google|goo\.gl|googleapis|gstatic|googleusercontent|googlemaps|g\.co|googleweblight)(\.|$)/i.test(
        u.hostname,
      )
    );
  }, 'Use an independent official HTTPS website');
// Normalize business entry points only. Evidence, images and social profiles need their paths.
export const websiteRoot = z
  .string()
  .trim()
  .max(16384)
  .transform((input, ctx) => {
    const candidate = /^[a-z][a-z0-9+.-]*:/i.test(input)
      ? input
      : 'https://' + input.replace(/^\/\//, '');
    if (!/[\\\s]/.test(candidate.split(/[?#]/)[0]) && URL.canParse(candidate)) {
      const u = new URL(candidate);
      if (
        ['https:', 'http:'].includes(u.protocol) &&
        !u.username &&
        !u.password &&
        !u.port &&
        u.hostname.includes('.') &&
        !u.hostname.endsWith('.') &&
        !/^\d+\.\d+\.\d+\.\d+$/.test(u.hostname)
      ) {
        return 'https://' + u.hostname + '/';
      }
    }
    ctx.addIssue({
      code: 'custom',
      message: 'Enter an official website domain or HTTP(S) URL.',
    });
    return z.NEVER;
  })
  .pipe(site);
const line = z
  .string()
  .trim()
  .min(1)
  .regex(/^[^<>\x00-\x1f]+$/);
const text = line.max(120);
export const task = z
  .object({
    country: line.max(100),
    city: text,
    category: text,
    subcategory: text.optional(),
    query: text,
    language: z.string().regex(/^[a-z]{2,3}(-[A-Za-z]{2,4})?$/),
    limit: z.number().int().min(1).max(60),
    source: z.enum(['websites', 'places', 'catalog', 'chromium']),
    urls: z
      .array(websiteRoot)
      .max(60)
      .default([])
      .transform((urls) => [...new Set(urls)]),
    authorized: z.literal(true),
    reviewLimit: z.union([z.literal(20), z.literal(40)]).default(20),
    reviewRights: z.boolean().optional(),
  })
  .strict()
  .refine(
    (t) => t.source !== 'websites' || t.urls.length > 0,
    'Provide official websites',
  );
export const fields = z
  .object({
    name: line.max(191),
    category: text,
    country: line.max(100).nullable(),
    city: text.nullable(),
    website: websiteRoot.nullable(),
    description: line.max(4000).nullish(),
    postalCode: line.max(40).nullish(),
    state: line.max(120).nullish(),
    plusCode: line.max(64).nullish(),
    logoUrl: site.nullish(),
    whatsappAddress: line.max(191).nullish(),
    photos: z.array(site).max(12).optional(),
    socials: z.array(site).max(24).optional(),
    products: z.array(line.max(191)).max(32).optional(),
    services: z.array(line.max(191)).max(32).optional(),
    people: z.array(line.max(191)).max(20).optional(),
    hours: z.array(line.max(255)).max(14).optional(),
    address: line.max(512).nullable(),
    secondaryEmails: z
      .array(z.string().trim().email().max(191).toLowerCase())
      .optional(),
    secondaryPhones: z
      .array(
        z
          .string()
          .transform((v) => v.replace(/[ ().-]/g, ''))
          .pipe(z.string().regex(/^\+?\d{7,15}$/)),
      )
      .optional(),
    primaryEmail: z.string().email().max(191).toLowerCase().nullable(),
    primaryPhone: z
      .string()
      .regex(/^\+?[\d ()-]{6,40}$/)
      .transform((v) => v.replace(/[ ()-]/g, ''))
      .pipe(z.string().regex(/^\+?\d{6,15}$/))
      .nullable(),
  })
  .strict();
export type Item = {
  reviewsOnly?: boolean;
  reviewedRefs?: string[];
  mapsReviews?: import('./maps-reviews').MapsReview[];
  duplicate?: { reason: 'email' | 'phone' | 'place ID'; name: string };
  checks?: { url: string; status: string }[];
  refreshMaps?: boolean;
  collectedAt?: string;
  maps?: { href: string; label: string; extras?: Record<string, string> };
  placeId?: string;
  url?: string;
  record?: Partial<z.input<typeof fields>>;
  evidence?: Record<string, unknown>;
  warning?: string;
  decision?: string;
  businessId?: string;
};
export function catalog(t: z.infer<typeof task>, byId = false): Item[] {
  const rows = z
    .array(
      z.object({
        url: site,
        placeId: z.string().max(191).optional(),
        record: fields,
      }),
    )
    .parse(JSON.parse(process.env.COLLECTION_CATALOG || '[]'));
  if (byId) return rows;
  const norm = (v: string | null | undefined) => v?.trim().toLowerCase();
  return rows
    .filter(
      (r) =>
        (['city', 'country', 'category'] as const).every(
          (k) => norm(r.record[k]) === norm(t[k]),
        ) &&
        [r.record.name, r.record.category, r.record.address]
          .join(' ')
          .toLowerCase()
          .includes(norm(t.query)!),
    )
    .slice(0, t.limit);
}
const bot = 'EvereviewBot';
export async function extract(
  url: string,
  reserve: () => Promise<void>,
  visit?: (html: string, actual: string) => Promise<void>,
  policies: Map<string, ReturnType<typeof robots>> = new Map(),
  redirects = 0,
  resource?: (body: string, type: string) => void,
): Promise<Record<string, unknown>> {
  const u = new URL(site.parse(url));
  const ips = await lookup(u.hostname, { family: 4, all: true });
  if (!ips.length || ips.some((ip) => isPrivateOrReservedIpv4(ip.address)))
    throw Error('Blocked network');
  const httpsAgent = new Agent({
    family: 4,
    lookup: (_host, _opts, cb) => cb(null, ips[0].address, 4),
  });
  async function get(path: string) {
    for (let i = 0; ; i++) {
      await reserve();
      try {
        return await axios.get<string>(path, {
          httpsAgent,
          proxy: false,
          headers: { 'User-Agent': bot },
          responseType: 'text',
          timeout: 18000,
          maxRedirects: 0,
          maxContentLength: 6000000,
        });
      } catch (e) {
        if (
          !axios.isAxiosError(e) ||
          i >= 1 ||
          (e.response && e.response.status < 500)
        )
          throw e;
        await new Promise((r) => setTimeout(r, 500 * 2 ** i));
      }
    }
  }
  const policy = u.origin + '/robots.txt';
  let parser = policies.get(policy);
  if (!parser) {
    const rules = await get(policy).catch((e) => {
      const dest = e.response?.headers?.location;
      if (
        redirects < 3 &&
        dest &&
        [301, 302, 303, 307, 308].includes(e.response.status)
      ) {
        const next = new URL(dest, policy);
        if (
          next.protocol === 'https:' &&
          next.pathname === '/robots.txt' &&
          next.hostname.replace(/^www\./, '') ===
            u.hostname.replace(/^www\./, '') &&
          next.hostname !== u.hostname
        ) {
          const target = new URL(url);
          target.hostname = next.hostname;
          return target;
        }
      }
      if (e.response?.status !== 404) throw e;
      return { data: '' };
    });
    if (rules instanceof URL)
      return extract(
        rules.href,
        reserve,
        visit,
        policies,
        redirects + 1,
        resource,
      );
    parser = robots(policy, rules.data);
    policies.set(policy, parser);
  }
  if (parser.isAllowed(url, bot) === false)
    throw Error('Collection restricted');
  const delay = parser.getCrawlDelay(bot) ?? 0;
  if (delay > 30) throw Error('Crawl delay exceeds 30 seconds');
  if (delay) await new Promise((r) => setTimeout(r, delay * 1000));
  const page = await get(url).catch((e) => {
    const dest = e.response?.headers?.location;
    if (
      redirects < 3 &&
      dest &&
      [301, 302, 303, 307, 308].includes(e.response.status)
    ) {
      const next = new URL(dest, url);
      if (
        next.hostname.replace(/^www\./, '') === u.hostname.replace(/^www\./, '')
      )
        return next;
    }
    throw e;
  });
  if (page instanceof URL)
    return extract(
      page.href,
      reserve,
      visit,
      policies,
      redirects + 1,
      resource,
    );
  if (resource) {
    resource(page.data, String(page.headers['content-type']));
    return {};
  }
  if (visit && /text\/html/i.test(String(page.headers['content-type'])))
    await visit(page.data, url);
  if (!/text\/html/i.test(String(page.headers['content-type'])))
    throw Error('Expected HTML');
  const $ = cheerio.load(page.data);
  const data = $('script[type="application/ld+json"]')
    .toArray()
    .flatMap((el) => {
      try {
        const v = JSON.parse($(el).text());
        return [].concat(v?.['@graph'] ?? v);
      } catch {
        return [];
      }
    })
    .find((v: any) =>
      /Organization|LocalBusiness|Restaurant|Store|Hotel|Company|Hospital|MedicalClinic|MedicalBusiness|Physician|Dentist|Pharmacy/.test(
        v?.['@type'],
      ),
    ) as any;
  const a = data?.address;
  const candidate = {
    name:
      data?.name ||
      $('meta[property="og:site_name"]').attr('content') ||
      $('h1').first().text(),
    website: url,
    primaryPhone:
      data?.telephone || $('a[href^="tel:"]').first().attr('href')?.slice(4),
    primaryEmail:
      data?.email ||
      $('a[href^="mailto:"]').first().attr('href')?.slice(7).split('?')[0],
    address: typeof a === 'string' ? a : a?.streetAddress,
    city: a?.addressLocality,
    postalCode: a?.postalCode,
    state: a?.addressRegion,
    country: a?.addressCountry?.name || a?.addressCountry,
  };
  return Object.fromEntries(
    Object.entries(candidate).map(([k, v]) => [
      k,
      fields.shape[k as keyof typeof candidate].safeParse(v).data ?? null,
    ]),
  );
}
