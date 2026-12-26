import { load } from 'cheerio';
import type { Page } from 'playwright';
import type { Prisma } from '@prisma/client';
import { createHash } from 'node:crypto';

export type MapsReview = {
  ref: string;
  author: string;
  rating: number;
  comment: string;
};
export const reviewPrefix = 'google-maps:';
const card = '[data-review-id]';
export type ReviewLimit = 20 | 40;

export function parseMapsReviews(
  html: string,
  limit = 20,
  excluded: ReadonlySet<string> = new Set(),
) {
  const $ = load(html);
  const found = new Map<string, MapsReview>();
  for (const node of $(card).toArray()) {
    const row = $(node);
    const ref = row.attr('data-review-id') || '';
    const author = row
      .find('.d4r55,[data-review-author]')
      .first()
      .text()
      .trim();
    const stars =
      row.find('[aria-label*="star" i]').first().attr('aria-label') || '';
    const rating = Number(stars.match(/^([1-5])\s+stars?\b/i)?.[1]);
    const comment = row
      .find('.wiI7pd,[data-review-text]')
      .first()
      .text()
      .trim();
    if (
      !/^[\w=-]{1,175}$/.test(ref) ||
      excluded.has(ref) ||
      !author ||
      !rating ||
      !comment ||
      comment.length > 5000
    )
      continue;
    if (!found.has(ref))
      found.set(ref, { ref, author: author.slice(0, 150), rating, comment });
    if (found.size === limit) break;
  }
  return [...found.values()];
}

export function selectedReviews(rows: MapsReview[], refs: string[]) {
  const allowed = new Set(refs);
  const selected = rows.filter((row) => allowed.has(row.ref));
  return allowed.size === refs.length && selected.length === refs.length
    ? selected
    : null;
}

export async function collectMapsReviews(
  page: Page,
  reserve: () => Promise<void>,
  check: () => Promise<void>,
  limit: ReviewLimit = 20,
  excluded: ReadonlySet<string> = new Set(),
  checkpoint?: (reviews: MapsReview[]) => Promise<void>,
  alreadyStaged = 0,
) {
  const tab = page.getByRole('tab', { name: /^reviews\b/i }).first();
  const rows = new Map<string, MapsReview>();
  await check();
  if (await tab.count()) {
    await reserve();
    await tab.click({ timeout: 4000 });
  }
  const cards = page.locator('[role=main] ' + card);
  const maxBatches = Math.min(400, Math.ceil((excluded.size + limit) / 5) + 3);
  let previousTail = '';
  for (let batch = 0; batch < maxBatches; batch++) {
    await cards
      .first()
      .waitFor({ state: 'attached', timeout: 4000 })
      .catch(() => {});
    await check();
    const n = await cards.count();
    if (!n) break;
    const html = await cards.evaluateAll(
      async (nodes, skip) => {
        const known = new Set(skip);
        const parts: Element[] = [];
        for (const el of nodes) {
          const ref = el.getAttribute('data-review-id');
          if (
            !ref ||
            known.has(ref) ||
            el.parentElement?.closest('[data-review-id]')
          )
            continue;
          el.querySelector<HTMLElement>(
            'button[aria-label="See more"],button.w8nwRe',
          )?.click();
          if (!el.querySelector('.wiI7pd,[data-review-text]')) continue;
          parts.push(el);
          known.add(ref);
          if (parts.length === 80) break;
        }
        await new Promise<void>((resolve) => setTimeout(resolve, 80));
        return parts.map((el) => el.outerHTML).join('');
      },
      [...excluded, ...rows.keys()],
    );
    const tail =
      (await cards.last().getAttribute('data-review-id', { timeout: 1500 })) ||
      '';
    const before = rows.size;
    for (const r of parseMapsReviews(html, 40, excluded)) rows.set(r.ref, r);
    if (checkpoint && rows.size > before) {
      await check();
      await checkpoint([...rows.values()].slice(0, limit));
    }
    if (
      rows.size + alreadyStaged >= limit ||
      batch + 1 === maxBatches ||
      (batch > 0 && tail === previousTail)
    )
      break;
    previousTail = tail;
    try {
      await reserve();
    } catch (error) {
      if (
        rows.size &&
        error instanceof Error &&
        error.message === 'Request limit reached'
      )
        break;
      throw error;
    }
    await cards
      .last()
      .evaluate((el) => el.scrollIntoView({ block: 'center' }), undefined, {
        timeout: 2000,
      })
      .catch(() => {});
    await cards
      .nth(n)
      .waitFor({ state: 'attached', timeout: 2500 })
      .catch(() => {});
  }
  await check();
  return [...rows.values()].slice(0, limit);
}

// The admin approves individual imports. Keep these out of local rating totals.
export async function saveMapsReviews(
  tx: Prisma.TransactionClient,
  businessId: string,
  reviews: MapsReview[],
  appendOnly = false,
) {
  for (const review of reviews) {
    const externalRef = reviewPrefix + review.ref;
    const id =
      'gm_' +
      createHash('sha256')
        .update(JSON.stringify([businessId, externalRef]))
        .digest('hex');
    const fields = {
      authorName: review.author,
      rating: review.rating,
      comment: review.comment,
    };
    await tx.businessReview.upsert({
      where: { id },
      create: {
        id,
        businessId,
        externalRef,
        sourceType: 'ADMIN_MANUAL',
        ...fields,
      },
      update: appendOnly ? {} : fields,
    });
  }
}
