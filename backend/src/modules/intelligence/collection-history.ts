import type { Prisma } from '@prisma/client';
import type { Item } from './sources';
import { mapsKey } from './maps-browser';

export function listingKey(url?: string | null) {
  if (!url) return;
  try {
    return mapsKey(url);
  } catch {
    return;
  }
}

// Use location-specific IDs, not business names or shared hospital contact details.
export async function knownListings(
  db: Pick<Prisma.TransactionClient, 'business' | 'collectionJob'>,
  jobId: string,
) {
  const excluded = new Set<string>();
  function remember(url?: string | null, placeId?: string | null) {
    const key = listingKey(url);
    if (key) excluded.add(key);
    if (placeId) excluded.add(placeId);
  }
  const jobs = await db.collectionJob.findMany({
    where: { id: { not: jobId }, status: { not: 'CANCELLED' } },
    select: { queue: true },
  });
  for (const job of jobs)
    for (const entry of job.queue as Item[]) {
      if (!entry.reviewsOnly && entry.decision !== 'duplicate')
        remember(entry.maps?.href, entry.placeId);
    }
  const saved = await db.business.findMany({
    where: {
      deletedAt: null,
      OR: [{ googleMapsUrl: { not: null } }, { placeId: { not: null } }],
    },
    select: { googleMapsUrl: true, placeId: true },
  });
  for (const business of saved)
    remember(business.googleMapsUrl, business.placeId);
  return excluded;
}
export function markRepeatedListings(items: Item[], known: Set<string>) {
  let skipped = 0;
  for (const item of items) {
    if (item.reviewsOnly || item.decision) continue;
    const key = listingKey(item.maps?.href) || item.placeId;
    if (!key) continue;
    if (known.has(key)) {
      item.decision = 'duplicate';
      item.duplicate = {
        reason: 'place ID',
        name: item.record?.name || item.maps?.label || 'Existing listing',
      };
      skipped++;
    } else known.add(key);
  }
  return skipped;
}
