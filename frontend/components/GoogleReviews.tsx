'use client';

import { useEffect, useState } from 'react';
import { apiRequest } from '@/lib/backend-api';

type Result = {
  total: number;
  items: { id: string; authorName: string; comment: string; rating: number }[];
  url?: string | null;
};

export function GoogleReviews({ businessId }: { businessId: string }) {
  const [result, setResult] = useState<Result>();
  const [expanded, showAll] = useState(false);
  const [page, setPage] = useState(1);
  const [shownPage, setShownPage] = useState(1);
  const [loading, setLoading] = useState(false);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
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
  }, [businessId, page]);
  if (!result?.items.length) return null;
  const { items, url } = result;
  return (
    <section
      aria-label="Google reviews"
      className="rounded-2xl border border-stone-200 bg-white px-5 py-4"
    >
      <div className="flex flex-wrap justify-between gap-2 items-center">
        <h2 className="font-display font-bold text-xl">
          Google reviews ({result.total})
        </h2>
        {url?.startsWith('https://www.google.com/maps/place/') && (
          <a
            href={url}
            target="_blank"
            rel="noopener noreferrer"
            className="text-teal-800 underline text-sm"
          >
            Open Google Maps
          </a>
        )}
      </div>
      <p className="mt-1 text-xs text-stone-600">
        Selected reviews from Google Maps. These ratings are separate from the
        community score.
      </p>
      <div className="divide-y divide-stone-200">
        {items.slice(0, expanded ? items.length : 3).map((r) => (
          <article key={r.id} className="py-4">
            <div className="flex flex-wrap gap-2 justify-between items-center">
              <strong className="break-words min-w-0">{r.authorName}</strong>
              <span
                aria-label={r.rating + ' out of 5 stars'}
                className="text-sm font-bold"
              >
                <span aria-hidden className="text-amber-600">
                  {'★'.repeat(r.rating)}
                </span>{' '}
                {r.rating}/5
              </span>
            </div>
            <p className="mt-2 text-sm leading-6 break-words whitespace-pre-wrap">
              {r.comment}
            </p>
          </article>
        ))}
      </div>
      {items.length > 3 && (
        <button
          type="button"
          aria-expanded={expanded}
          onClick={() => showAll(!expanded)}
          className="text-teal-800 text-sm font-bold"
        >
          {expanded
            ? 'Show fewer reviews'
            : 'Show ' + items.length + ' reviews on this page'}
        </button>
      )}
      {failed && (
        <p role="alert">
          Could not load the requested page. Showing the previous results.
        </p>
      )}
      {result.total > 40 && (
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
            Page {shownPage} of {Math.ceil(result.total / 40)}
          </span>
          <button
            disabled={loading || page * 40 >= result.total}
            onClick={() => {
              showAll(true);
              setPage(page + 1);
            }}
          >
            Next
          </button>
        </div>
      )}
    </section>
  );
}
