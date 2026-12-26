import type { Page } from 'playwright';
import { load } from 'cheerio';
import { websiteRoot, extract, type Item } from './sources';
import {
  checked,
  failure,
  internalLinks,
  priority,
  pageProblem,
} from './site-checks';
import { findContacts, phoneKey } from './business-contacts';

export function verifiedBusinessPage(item: Item, html: string) {
  const r = item.record;
  if (!r?.name) return false;
  const $ = load(html);
  $('script,style,noscript').remove();
  const norm = (v: string) =>
    v
      .toLowerCase()
      .replace(/\b(ltd|limited|llc|inc)\b/g, '')
      .replace(/[^\p{L}\p{N}]/gu, '');
  const name = norm(r.name);
  const identity = norm(
    $('title,h1,footer').text() +
      ' ' +
      ($('meta[property="og:site_name"]').attr('content') || ''),
  );
  if (name.length < 3 || !identity.includes(name)) return false;
  const tel = r.primaryPhone && phoneKey(r.primaryPhone);
  if (tel && findContacts(html).phones.some((p) => phoneKey(p) === tel))
    return true;
  const postcode =
    r.postalCode ||
    r.address?.match(/\b[A-Z]{1,2}\d[A-Z\d]?\s*\d[A-Z]{2}\b/i)?.[0];
  const street = r.address?.split(',')[0].trim();
  const body = norm($('body').text());
  return !!(
    postcode &&
    street &&
    street.length >= 6 &&
    body.includes(norm(street)) &&
    body.includes(norm(postcode))
  );
}

// Search hits are leads only. Require matching details on the independent site.
export async function resolveWebsite(
  item: Item,
  parent: Page,
  city: string,
  reserve: () => Promise<void>,
) {
  const r = item.record;
  if (!r?.name || r.website) return;
  const url =
    'https://www.google.com/search?hl=en&q=' +
    encodeURIComponent(
      [r.name, city, r.address?.split(',')[0], 'official website']
        .filter(Boolean)
        .join(' '),
    );
  const tab = await parent.context().newPage();
  try {
    await reserve();
    const response = await tab.goto(url, {
      waitUntil: 'domcontentloaded',
      timeout: 16000,
    });
    if (
      !response?.ok() ||
      !tab.url().startsWith('https://www.google.com/search?') ||
      (await tab
        .locator(
          '#captcha-form,form[action*="consent"],iframe[src*="recaptcha"]',
        )
        .count())
    ) {
      checked(item, url, 'Search unavailable or restricted');
      return;
    }
    const links = await tab
      .locator('a:has(h3)')
      .evaluateAll((ns) => ns.map((n) => (n as HTMLAnchorElement).href));
    checked(
      item,
      url,
      links.length ? 'Search checked' : 'No accessible search results',
    );
    const roots = new Set<string>();
    for (const link of links) {
      const parsed = websiteRoot.safeParse(link);
      if (!parsed.success) continue;
      const root = parsed.data;
      if (
        /(facebook|instagram|youtube|linkedin|yelp|tripadvisor|companieshouse|gov\.uk|trustpilot|yell\.com|tiktok|twitter)/i.test(
          new URL(root).hostname,
        )
      )
        continue;
      roots.add(root);
      if (roots.size === 6) break;
    }
    for (const root of roots) {
      const candidates = [root],
        policies = new Map();
      for (const candidate of candidates) {
        try {
          await extract(
            candidate,
            reserve,
            async (html, actual) => {
              const issue = pageProblem(html);
              if (issue) {
                checked(item, actual, issue);
                return;
              }
              if (verifiedBusinessPage(item, html)) {
                checked(item, actual, 'Identity confirmed');
                r.website = websiteRoot.parse(actual);
                (item.evidence ??= {}).website = {
                  source: actual,
                  value: r.website,
                  at: new Date(),
                };
                return;
              }
              checked(item, actual, 'Identity not confirmed');
              if (candidate === root)
                candidates.push(
                  ...internalLinks(html, actual)
                    .filter((link) => link !== actual && priority(link) <= 1)
                    .slice(0, 3),
                );
            },
            policies,
          );
          if (r.website) return;
        } catch (e) {
          const reason = failure(e);
          checked(item, candidate, reason);
          if (['HTTP 401', 'HTTP 403', 'HTTP 429'].includes(reason)) break;
        }
      }
    }
  } catch (e) {
    checked(item, url, failure(e));
  } finally {
    await tab.close().catch(() => undefined);
  }
}
