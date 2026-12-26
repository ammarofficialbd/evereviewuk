'use client';

import { useEffect, useState } from 'react';
import { StarDisplay } from './StarRating';
import { apiRequest } from '@/lib/backend-api';

type Result = {
  total: number;
  items: { id: string; authorName: string; comment: string; rating: number }[];
};

export function GoogleReviews({
  businessId,
  enabled,
  communityCount,
  children,
}: {
  businessId: string;
  enabled: boolean;
  communityCount: number;
  children: React.ReactNode;
}) {
  const [refresh, reload] = useState(0);
  const [result, setResult] = useState<Result>();
  const [expanded, showAll] = useState(false);
  const [page, setPage] = useState(1);
  const [shownPage, setShownPage] = useState(1);
  const [loading, setLoading] = useState(false);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    if (!enabled) return;
    setLoading(true);
    setFailed(false);
    const controller = new AbortController();
    void apiRequest<Result>(
      '/businesses/' +
        encodeURIComponent(businessId) +
        '/reviews/google?page=' +
        page,
      { signal: controller.signal, cache: 'no-store' },
    )
      .then((data) => {
        if (!controller.signal.aborted) {
          setResult(data);
          setShownPage(page);
        }
      })
      .catch(() => {
        if (!controller.signal.aborted) setFailed(true);
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [businessId, page, enabled, refresh]);
  const { items = [], total = 0 } = result ?? {};
  return (
    <section aria-label="Community Reviews" className="space-y-4">
      <h2 className="font-display text-3xl font-extrabold italic uppercase text-[#0B1219]">
        Community Reviews ({communityCount + total})
      </h2>
      {enabled && !result && !failed && <p role="status">Loading reviews...</p>}
      {failed && (
        <p role="alert">
          Could not load reviews.{' '}
          <button
            type="button"
            className="underline"
            onClick={() => reload((v) => v + 1)}
          >
            Retry
          </button>
        </p>
      )}
      {total > 0 && (
        <div className="space-y-3">
          <div className="space-y-3">
            {items.slice(0, expanded ? items.length : 3).map((r) => {
              // Preserve both endpoints and the midpoint of the original scale.
              const rating = Math.round(1 + (r.rating - 1) * 1.5);
              return (
                <article
                  key={r.id}
                  className="bg-white rounded-xl border border-[#DFDDD0] p-5"
                >
                  <div className="flex flex-wrap gap-2 justify-between items-center">
                    <div>
                      <strong className="text-sm text-[#0B1219] break-words">
                        {r.authorName}
                      </strong>
                      <span className="block text-xs text-[#6B7280]">
                        Imported review
                      </span>
                    </div>
                    <div
                      className="flex items-center gap-2"
                      title="Converted to the seven-star scale"
                    >
                      <StarDisplay rating={rating} size="sm" />
                      <span className="text-sm font-extrabold tabular-nums text-[#0B1219]">
                        {rating}/7
                      </span>
                    </div>
                  </div>
                  <p className="mt-3 text-sm text-[#2A3038] leading-relaxed break-words whitespace-pre-wrap">
                    {r.comment}
                  </p>
                </article>
              );
            })}
          </div>
          {items.length > 3 && (
            <button
              type="button"
              aria-expanded={expanded}
              onClick={() => showAll(!expanded)}
              className="text-[#1A5CFF] text-sm font-bold"
            >
              {expanded
                ? 'Show fewer reviews'
                : 'Show ' + items.length + ' reviews on this page'}
            </button>
          )}

          {total > 40 && (
            <div className="flex justify-between gap-2 mt-3">
              <button
                disabled={loading || page === 1}
                onClick={() => {
                  showAll(true);
                  setPage(page - 1);
                }}
              >
                Previous
              </button>
              <span>
                Page {shownPage} of {Math.ceil(total / 40)}
              </span>
              <button
                disabled={loading || page * 40 >= total}
                onClick={() => {
                  showAll(true);
                  setPage(page + 1);
                }}
              >
                Next
              </button>
            </div>
          )}
        </div>
      )}
      {(communityCount > 0 || (!total && (!enabled || !!result || failed))) &&
        children}
    </section>
  );
}
