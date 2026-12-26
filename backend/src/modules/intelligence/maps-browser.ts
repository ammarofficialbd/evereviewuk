import { chromium, type Browser, type Page } from 'playwright';
import { existsSync } from 'node:fs';
import { fields, type Item } from './sources';

import { MapsError, TemporaryMapsError, checkResponse } from './maps-recovery';

type Reserve = () => Promise<void>;
const origin = 'https://www.google.com';
const blocked =
  'Maps requires consent or access verification. Collection stopped.';
export { MapsError };
const interruptions = new WeakMap<Page, MapsError>();

export function mapsListing(raw: string) {
  const url = new URL(raw);
  if (
    url.origin !== origin ||
    !url.pathname.startsWith('/maps/place/') ||
    url.username ||
    url.password
  )
    throw new MapsError('Invalid Maps listing.');
  url.search = '?hl=en';
  url.hash = '';
  return url.href;
}

export async function checkMapsPage(page: Page) {
  const interruption = interruptions.get(page);
  if (interruption) throw interruption;
  if (
    !page.url().startsWith(origin + '/maps/') ||
    (await page
      .locator('iframe[src*="recaptcha"],#captcha-form,form[action*="consent"]')
      .count())
  )
    throw new MapsError(blocked);
}

async function withPage<T>(
  url: string,
  reserve: Reserve,
  read: (page: Page) => Promise<T>,
): Promise<T> {
  await reserve();
  let browser: Browser | undefined;
  let active: Page | undefined;
  try {
    const channel = existsSync(chromium.executablePath())
      ? undefined
      : process.platform === 'win32' &&
          existsSync(
            'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
          ) &&
          !existsSync('C:/Program Files/Google/Chrome/Application/chrome.exe')
        ? 'msedge'
        : 'chrome';
    browser = await chromium.launch({
      channel,
      headless:
        process.env.COLLECTION_HEADLESS === 'true' ||
        (process.platform === 'linux' && !process.env.DISPLAY),
      chromiumSandbox: true,
    });
    const context = await browser.newContext({
      locale: 'en-GB',
      serviceWorkers: 'block',
      acceptDownloads: false,
    });
    const page = await context.newPage();
    active = page;
    page.on('response', (res) => {
      if (
        !res.url().startsWith(origin + '/maps/') ||
        !['xhr', 'fetch', 'document'].includes(res.request().resourceType())
      )
        return;
      if ([401, 403].includes(res.status()))
        interruptions.set(page, new MapsError(blocked));
      if (res.status() === 429) {
        try {
          checkResponse(429, res.headers()['retry-after']);
        } catch (e) {
          if (e instanceof MapsError && !interruptions.has(page))
            interruptions.set(page, e);
        }
      }
    });
    page.setDefaultTimeout(18000);
    await context.route('**/*', (route) => {
      const request = route.request(),
        dest = new URL(request.url());
      if (
        dest.protocol !== 'https:' ||
        dest.port ||
        !/(^|\.)(google\.com|gstatic\.com|googleapis\.com|googleusercontent\.com|ggpht\.com)$/.test(
          dest.hostname,
        )
      )
        return route.abort();
      if (
        request.isNavigationRequest() &&
        request.frame() === page.mainFrame() &&
        !dest.href.startsWith(origin + '/maps/') &&
        !(dest.origin === origin && dest.pathname === '/search')
      )
        return route.abort();
      return route.continue();
    });
    const response = await page.goto(url, {
      waitUntil: 'domcontentloaded',
      timeout: 30000,
    });
    if (response && !response.ok()) await checkMapsPage(page);
    if (response)
      checkResponse(response.status(), response.headers()['retry-after']);
    if (!response?.ok()) throw new MapsError(blocked);
    await checkMapsPage(page);
    const result = await read(page);
    await checkMapsPage(page);
    return result;
  } catch (e) {
    if (
      e instanceof MapsError ||
      (e instanceof Error &&
        /Request limit reached|Collection interrupted/.test(e.message))
    )
      throw e;
    if (active) {
      const interrupted = interruptions.get(active);
      if (interrupted) throw interrupted;
      if (
        e instanceof Error &&
        /ERR_(CONNECTION_(RESET|TIMED_OUT|CLOSED)|NETWORK_CHANGED|INTERNET_DISCONNECTED|TIMED_OUT)|page\.goto: Timeout/i.test(
          e.message,
        )
      )
        throw new TemporaryMapsError('Temporary Maps connection error');
    }
    if (!browser)
      throw new MapsError(
        'Chromium unavailable. Install Chrome or run npx playwright install chromium in backend.',
      );
    throw new MapsError(
      'Maps did not load. Check the browser, network or access restrictions before retrying.',
    );
  } finally {
    await browser?.close().catch(() => undefined);
  }
}

export function mapsKey(href: string) {
  const listing = mapsListing(href);
  const id = listing.match(/!1s([^!/?]+)/)?.[1];
  if (!id) return listing;
  try {
    return decodeURIComponent(id);
  } catch {
    return id;
  }
}

export async function discoverMaps(
  query: string,
  limit: number,
  reserve: Reserve,
  excluded: ReadonlySet<string> = new Set(),
): Promise<Item[]> {
  const url = origin + '/maps/search/' + encodeURIComponent(query) + '?hl=en';
  return withPage(url, reserve, async (page) => {
    const feed = page.locator('[role="feed"]').first();
    const links = feed.locator('a[href*="/maps/place/"][aria-label]');
    await page
      .locator('[role="feed"] a[href*="/maps/place/"],h1, #captcha-form')
      .first()
      .waitFor();
    await checkMapsPage(page);
    if (
      !(await feed.count()) &&
      page.url().startsWith(origin + '/maps/place/')
    ) {
      if (excluded.has(mapsKey(page.url()))) return [];
      return [
        {
          maps: {
            href: mapsListing(page.url()),
            label: await page.locator('h1').first().innerText(),
          },
        },
      ];
    }
    const found = new Map<string, Item>();
    const scanned = new Set<string>();
    let stalled = 0;
    while (found.size < limit && stalled < 3) {
      const previous = scanned.size;
      const rows = await links.evaluateAll((nodes) =>
        nodes.map((n) => ({
          href: (n as HTMLAnchorElement).href,
          label: n.getAttribute('aria-label')?.trim(),
        })),
      );
      for (const row of rows) {
        if (!row.label || !row.href.startsWith(origin + '/maps/place/'))
          continue;
        const href = mapsListing(row.href);
        const id = mapsKey(href);
        scanned.add(id);
        if (excluded.has(id)) continue;
        found.set(id, { maps: { href, label: row.label.slice(0, 191) } });
        if (found.size >= limit) break;
      }
      if (
        found.size >= limit ||
        (await feed.getByText(/reached the end of the list/i).count())
      )
        break;
      if (!rows.length) break;
      stalled = scanned.size === previous ? stalled + 1 : 0;
      if (stalled >= 3) break;
      await reserve();
      await feed.evaluate((el) => el.scrollTo(0, el.scrollHeight));
      await page
        .waitForFunction(
          (last) =>
            Array.from(
              document.querySelectorAll<HTMLAnchorElement>(
                '[role="feed"] a[href*="/maps/place/"]',
              ),
            ).at(-1)?.href !== last,
          rows.at(-1)?.href,
          { timeout: 3500 },
        )
        .catch(() => {});
      await checkMapsPage(page);
    }
    if (!scanned.size)
      throw new MapsError(
        'No accessible Maps listings. Try a different search or check browser access.',
      );
    return [...found.values()];
  });
}

export async function readMaps(
  item: NonNullable<Item['maps']>,
  reserve: Reserve,
  follow?: (page: Page, record: Record<string, unknown>) => Promise<void>,
) {
  return withPage(mapsListing(item.href), reserve, async (page) => {
    const heading = page.locator('h1').first();
    await heading.waitFor();
    const panel = page
      .locator('[role=main]')
      .filter({ has: page.locator('h1') })
      .first();
    await panel
      .locator('[data-item-id],button[jsaction*="category"]')
      .first()
      .waitFor({ timeout: 6000 })
      .catch(() => {});
    await checkMapsPage(page);
    const expand = panel
      .locator(
        'button[aria-label*="opening hours" i],button[data-item-id="oh"],[jsaction*="openhours"]',
      )
      .first();
    if (await expand.isVisible()) {
      await expand.click({ timeout: 1600 }).catch(() => {});
      await panel
        .locator('table tr')
        .first()
        .waitFor({ timeout: 1800 })
        .catch(() => {});
    }
    const visible = await panel.evaluate((el) => {
      const { get, label, field } = {
        get(selector: string) {
          return el.querySelector<HTMLElement>(selector);
        },
        label(selector: string) {
          return get(selector)?.getAttribute('aria-label')?.trim() || '';
        },
        field(key: string) {
          return label('[data-item-id^="' + key + '"]')
            .replace(/^[^:]+:\s*/, '')
            .trim();
        },
      };
      return {
        name: get('h1')?.innerText.trim(),
        category: get('button[jsaction*="category"]')?.innerText.trim(),
        website: get('a[data-item-id="authority"]')?.getAttribute('href'),
        address: field('address'),
        primaryPhone: field('phone:tel:'),
        hours: Array.from(el.querySelectorAll('table tr'))
          .map((row) =>
            Array.from(row.querySelectorAll('th,td'))
              .map((cell) => cell.textContent)
              .join(' ')
              .replace(/[\ue000-\uf8ff]/g, ' ')
              .replace(/\s+/g, ' ')
              .trim(),
          )
          .filter(
            (v) =>
              v &&
              /Monday|Tuesday|Wednesday|Thursday|Friday|Saturday|Sunday/i.test(
                v,
              ),
          )
          .slice(0, 7),
        socials: Array.from(el.querySelectorAll<HTMLAnchorElement>('a[href]'))
          .map((a) => a.href)
          .filter((h) =>
            /^https:\/\/(?:www\.)?(facebook|instagram|linkedin|youtube|tiktok|twitter|x)\.com\//i.test(
              h,
            ),
          )
          .slice(0, 10),
        extras: {
          'Opening hours':
            label('[aria-label*="Monday"][aria-label*="Tuesday"]') ||
            get('[jsaction*="openhours"]')?.innerText,
          'Plus code': field('oloc'),
          'Located in': field('locatedin'),
          Rating: label('[aria-label*="stars"]'),
          'Review count':
            label('[aria-label*="reviews" i]') ||
            get('button[jsaction*="reviewChart" i]')?.innerText?.trim() ||
            get(
              '[aria-label*="stars"]',
            )?.parentElement?.parentElement?.innerText?.match(
              /\([\d,]+\)/,
            )?.[0],
          'Price range': label('[aria-label^="Price range" i]')?.match(
            /^Price range:?\s*([?$???0-9,.\s?-]+)$/i,
          )?.[1],
          Description: get('[data-attrid="description"]')?.innerText,
          Booking: field('appointment'),
          Menu: field('menu'),
          Services: get('[data-item-id="place-info-links"]')?.innerText,
        },
      };
    });
    if (!visible.name)
      throw new MapsError('Listing unavailable. Retry after checking Maps.');
    const { extras, ...values } = visible;
    const record = Object.fromEntries(
      Object.entries(values).map(([key, value]) => [
        key,
        fields.shape[key as keyof typeof values].safeParse(value).data ?? null,
      ]),
    );
    if (follow) await follow(page, record);
    return {
      record,
      extras: Object.fromEntries(
        Object.entries(extras)
          .filter(([, v]) => v)
          .map(([key, value]) => [
            key,
            value!
              .replace(/[\ue000-\uf8ff]/g, ' ')
              .replace(/\s+/g, ' ')
              .trim()
              .slice(0, 1500),
          ]),
      ),
    };
  });
}

export async function withReviewListing<T>(
  href: string,
  reserve: Reserve,
  run: (page: Page) => Promise<T>,
) {
  return withPage(mapsListing(href), reserve, async (page) => {
    await page.locator('h1').first().waitFor();
    await checkMapsPage(page);
    if (mapsKey(page.url()) !== mapsKey(href))
      throw new MapsError('Listing changed. Verify the Google Maps link.');
    return run(page);
  });
}
