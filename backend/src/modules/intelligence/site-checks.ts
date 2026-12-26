import { load } from 'cheerio';
import { chromium, type Page } from 'playwright';
import { existsSync } from 'node:fs';
import { extract, site, type Item } from './sources';
import { mergeContacts } from './business-contacts';

type Reserve = () => Promise<void>;
type Policies = NonNullable<Parameters<typeof extract>[3]>;
export function checked(item: Item, url: string, status: string) {
  (item.checks ??= []).push({ url, status });
}
export function failure(error: unknown) {
  if (
    error instanceof Error &&
    /Request limit reached|Collection interrupted/.test(error.message)
  )
    throw error;
  const e = error as { response?: { status?: number }; code?: string };
  if (e.response?.status) return 'HTTP ' + e.response.status;
  if (e.code === 'ECONNABORTED') return 'Timeout';
  if (error instanceof Error && /restricted|Blocked|delay/i.test(error.message))
    return 'Restricted';
  return 'Unavailable';
}

export function pageProblem(html: string) {
  const $ = load(html);
  const heading = $('title,h1')
    .map((_, el) => $(el).text().trim())
    .get()
    .join(' | ');
  if (
    /access denied|captcha|verify (?:you are|you're) human|security check|just a moment\.\.\./i.test(
      heading,
    )
  )
    return 'Access verification required';
  if (
    /(?:^|\s)404(?:\s|$)|page not found|page (?:does not|doesn.t) exist/i.test(
      heading,
    )
  )
    return 'Page not found (HTTP 200)';
  return null;
}

// Use only links the site actually publishes. Prefer the right branch over
// other stores from the same chain, even on large store-locator pages.
export function locationRank(link: string, item: Item) {
  let path = new URL(link).pathname.toLowerCase();
  try {
    path = decodeURIComponent(path);
  } catch {
    return 4;
  }
  const normalize = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, '');
  const key = normalize(path);
  const street = normalize(
    (item.record?.address || '')
      .split(',')[0]
      .replace(/^\s*\d+(?:[-–]\d+)?[a-z]?\s+/i, ''),
  );
  const postal = normalize(item.record?.postalCode || '');
  if (
    (postal.length >= 5 && key.includes(postal)) ||
    (street.length >= 6 && key.includes(street))
  )
    return -2;
  if (
    /\/(?:store-finder|store-locator|locations?|stores?|branches|retail)\/?$/i.test(
      path,
    )
  )
    return -1;
  return priority(link);
}

// A brand's directory can link to hundreds of unrelated branches. Only
// accept branch detail pages with a location match or matching identity.
export function needsBranchCheck(link: string, item: Item) {
  if (!item.record?.address && !item.record?.postalCode) return false;
  const u = new URL(link);
  return (
    locationRank(link, item) !== -2 &&
    (/\/(?:store-finder|store-locator|locations|stores|branches|retail)\/[^/]+/i.test(
      u.pathname,
    ) ||
      /[?&](?:store|branchId|location)=/i.test(u.search))
  );
}
export function priority(url: string) {
  const path = new URL(url).pathname.toLowerCase();
  const rank = [
    /contact|customer[-_]?service|reach-us|get-in-touch|support|help|locations?|find-us|visit-us/,
    /about|our-story|company|team|people|staff|impressum|opening|hours|who-we-are/,
    /services?|repairs?|what-we-do|booking|solutions|appointments?|faq|returns|delivery/,
    /products?|collections?|accessories|electronics|shop|catalog|gallery|brands|menu/,
  ].findIndex((p) => p.test(path));
  return rank < 0 ? 4 : rank;
}
export function internalLinks(html: string, url: string, item?: Item) {
  const $ = load(html),
    base = new URL(url);
  const links = new Set<string>();
  for (const el of $('a[href]').toArray()) {
    const href = $(el).attr('href')?.trim();
    if (!href || href.startsWith('#') || !URL.canParse(href, url)) continue;
    const next = new URL(href, url);
    if (next.username || next.password) continue;
    if (next.origin !== base.origin) {
      if (
        !['http:', 'https:'].includes(next.protocol) ||
        next.port ||
        next.hostname.replace(/^www\./, '') !==
          base.hostname.replace(/^www\./, '')
      )
        continue;
      next.protocol = base.protocol;
      next.host = base.host;
    }
    next.hash = '';
    if (
      /\/(?:my-account|accounts?|login|sign-?in|logout|register|cart|bag|checkout|payment|basket|unsubscribe|auth|admin|wp-admin|wishlist|search|track|orders?|delete|add-to-cart|reviews?)(?:[\/.-]|$)|\.(?:pdf|zip|docx?|png|jpg|webp|svg|xml|mp4|json|gif)$/i.test(
        next.pathname,
      )
    )
      continue;
    for (const k of [...next.searchParams.keys()])
      if (/^(utm_|cid$|gclid$|cmpid$|ref$|fbclid$)/i.test(k))
        next.searchParams.delete(k);
    if (
      next.search &&
      !/^\?(?:location|store|branchId|id)=[a-z0-9-]+$/i.test(next.search)
    )
      continue;
    if (site.safeParse(next.href).success) links.add(next.href);
  }
  if (item && [...links].some((link) => locationRank(link, item) === -2)) {
    for (const link of links)
      if (needsBranchCheck(link, item)) links.delete(link);
  }
  const score = (url: string) =>
    item ? locationRank(url, item) : priority(url);
  return [...links]
    .map((link) => ({ link, rank: score(link) }))
    .sort((a, b) => a.rank - b.rank)
    .slice(0, 500)
    .map((o) => o.link);
}

// Never forward Chromium credentials to third-party sites. All network requests
// are served by the same DNS-pinned, robots-aware HTTP client as static pages.
export async function renderedHtml(
  html: string,
  url: string,
  reserve: Reserve,
  policies: Policies,
  parent?: Page,
) {
  const $ = load(html);
  const sparse = $('a[href]').length < 4 && $('script[src]').length > 0;
  if (!parent && !sparse) return html;
  const owned = parent
    ? undefined
    : await chromium.launch({
        channel: existsSync(chromium.executablePath()) ? undefined : 'chrome',
        headless: true,
        chromiumSandbox: true,
      });
  const browser = owned || parent?.context().browser();
  if (!browser) return html;
  const context = await browser.newContext({
    serviceWorkers: 'block',
    acceptDownloads: false,
    javaScriptEnabled: sparse,
  });
  let assets = 0,
    interrupted: unknown;
  try {
    await context.routeWebSocket('**/*', (ws) => ws.close());
    await context.route('**/*', async (route) => {
      const req = route.request();
      if (req.url() === url && req.resourceType() === 'document')
        return route.fulfill({
          body: html,
          contentType: 'text/html',
          headers: {
            'Content-Security-Policy':
              "default-src 'none'; script-src 'self' 'unsafe-inline'; connect-src 'self'; base-uri 'self'; form-action 'none'",
          },
        });
      if (
        !sparse ||
        req.method() !== 'GET' ||
        !['script', 'xhr', 'fetch'].includes(req.resourceType()) ||
        new URL(req.url()).origin !== new URL(url).origin ||
        ++assets > 32 ||
        interrupted
      )
        return route.abort();
      try {
        let response: { body: string; contentType: string } | undefined;
        await extract(
          req.url(),
          reserve,
          undefined,
          policies,
          0,
          (body, type) => {
            if (/javascript|application\/json/i.test(type))
              response = { body, contentType: type };
          },
        );
        if (response) return await route.fulfill(response);
      } catch (e) {
        if (
          e instanceof Error &&
          /Request limit reached|Collection interrupted/.test(e.message)
        )
          interrupted = e;
      }
      await route.abort().catch(() => undefined);
    });
    const tab = await context.newPage();
    await tab.goto(url, { waitUntil: 'domcontentloaded', timeout: 24000 });
    if (sparse) {
      await tab
        .waitForFunction(
          () => document.querySelectorAll('a[href]').length >= 4,
          undefined,
          { timeout: 9000 },
        )
        .catch(() => {});
      await tab
        .waitForLoadState('networkidle', { timeout: 4500 })
        .catch(() => {});
    }
    if (interrupted) throw interrupted;
    return await tab.content();
  } finally {
    await context.close();
    await owned?.close();
  }
}

export async function checkProfiles(
  item: Item,
  reserve: Reserve,
  policies: Policies,
) {
  for (const link of [...new Set(item.record?.socials ?? [])]) {
    try {
      await extract(
        link,
        reserve,
        async (html, actual) => {
          const $ = load(html);
          if (
            /log in|sign in|captcha|access denied|security check/i.test(
              $('title').text(),
            )
          ) {
            checked(item, actual, 'Login or verification required');
            return;
          }
          mergeContacts(item, html, actual, true);
          checked(item, actual, 'Public profile checked');
        },
        policies,
      );
    } catch (e) {
      checked(item, link, failure(e));
    }
  }
}
