'use client';
import { useState } from 'react';
import { apiRequest } from '@/lib/backend-api';

type Listing = {
  id: string;
  name: string;
  city?: string;
  address?: string;
  googleMapsUrl?: string;
};
const field = 'block mt-1 w-full rounded-lg border border-stone-300 p-2';
const button =
  'rounded-lg px-4 py-2 bg-teal-800 text-white font-semibold disabled:opacity-50';

export function ReviewSearch({
  open,
}: {
  open: (id: string) => Promise<void>;
}) {
  const [results, setResults] = useState<Listing[]>([]);
  const [chosen, choose] = useState<Listing>();
  const [query, setQuery] = useState('');
  const [page, setPage] = useState(0);
  const [total, setTotal] = useState(0);
  const [message, setMessage] = useState('');
  const [busy, lock] = useState(false);
  async function run(work: () => Promise<void>) {
    if (busy) return;
    lock(true);
    setMessage('');
    try {
      await work();
    } catch (e) {
      setMessage(e instanceof Error ? e.message : 'Request failed');
    } finally {
      lock(false);
    }
  }
  function search(q: string, n: number) {
    void run(async () => {
      const data = await apiRequest<{ items: Listing[]; total: number }>(
        '/admin/businesses?status=PUBLISHED&limit=10&page=' +
          n +
          '&q=' +
          encodeURIComponent(q),
      );
      setResults(data.items);
      setTotal(data.total);
      setPage(n);
      setQuery(q);
      choose(undefined);
      if (!data.items.length) setMessage('No published businesses found.');
    });
  }
  return (
    <details className="rounded-xl border border-teal-200 bg-teal-50 p-4">
      <summary className="cursor-pointer font-bold text-teal-900">
        Collect reviews only for an existing business
      </summary>
      <p className="my-3">
        Find a published listing. Only new written Google reviews will go to the
        approval list. Business details and saved reviews stay unchanged.
      </p>
      <form
        className="flex gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          search(
            String(new FormData(e.currentTarget).get('q') || '').trim(),
            1,
          );
        }}
      >
        <input
          className={field}
          name="q"
          placeholder="Business name, city or domain"
          aria-label="Find a published business"
        />
        <button disabled={busy} className={button}>
          Search
        </button>
      </form>
      <div className="divide-y my-2">
        {results.map((b) => (
          <button
            type="button"
            key={b.id}
            disabled={busy}
            className={
              'w-full text-left rounded-lg p-2 ' +
              (chosen?.id === b.id ? 'bg-teal-800 text-white' : 'bg-white')
            }
            onClick={() => choose(b)}
          >
            <strong>{b.name}</strong>
            <span className="block text-xs">
              {b.address || b.city} &middot; {b.id}
            </span>
          </button>
        ))}
      </div>
      {total > 10 && (
        <div className="flex justify-between">
          <button
            disabled={busy || page <= 1}
            onClick={() => search(query, page - 1)}
          >
            Previous
          </button>
          <span>
            {page} / {Math.ceil(total / 10)}
          </span>
          <button
            disabled={busy || page * 10 >= total}
            onClick={() => search(query, page + 1)}
          >
            Next
          </button>
        </div>
      )}
      {chosen && (
        <form
          key={chosen.id}
          className="mt-4 space-y-3"
          onSubmit={(e) => {
            e.preventDefault();
            const f = new FormData(e.currentTarget);
            void run(async () => {
              const job = await apiRequest<{ id: string }>(
                '/admin/collections/reviews/' + encodeURIComponent(chosen.id),
                {
                  method: 'POST',
                  body: JSON.stringify({
                    url: f.get('url'),
                    reviewRights: true,
                    reviewLimit: Number(f.get('limit')),
                  }),
                },
              );
              await open(job.id);
            });
          }}
        >
          <h3 className="font-semibold">
            {chosen.name} &middot; {chosen.city}
          </h3>
          <label className="block">
            Google Maps listing URL
            <input
              className={field}
              name="url"
              type="url"
              required
              maxLength={1024}
              defaultValue={chosen.googleMapsUrl || ''}
              placeholder="https://www.google.com/maps/place/..."
            />
          </label>
          <label className="block">
            New reviews per run
            <select className={field} name="limit">
              <option>20</option>
              <option>40</option>
            </select>
          </label>
          <label className="block">
            <input type="checkbox" required /> I verified this exact location
            and have permission to collect, store and publish its reviews.
          </label>
          <button disabled={busy} className={button}>
            Collect reviews only
          </button>
        </form>
      )}
      {message && (
        <p role="alert" className="mt-2 text-red-800">
          {message}
        </p>
      )}
    </details>
  );
}
