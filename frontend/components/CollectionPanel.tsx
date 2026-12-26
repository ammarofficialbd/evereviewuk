'use client';
import { useState, useEffect, useCallback } from 'react';
import { apiRequest } from '@/lib/backend-api';
const root = '/admin/collections';
const labels = {
  name: 'Business name',
  category: 'Category',
  website: 'Website',
  primaryEmail: 'Business email',
  secondaryEmails: 'Secondary emails',
  primaryPhone: 'Phone',
  secondaryPhones: 'Secondary phones',
  country: 'Country',
  city: 'City',
  address: 'Address',
  postalCode: 'Postal code',
  state: 'State or region',
  plusCode: 'Plus code',
  description: 'About the business',
  whatsappAddress: 'WhatsApp',
  logoUrl: 'Logo URL',
  photos: 'Image URLs',
  socials: 'Social profiles',
  services: 'Services',
  products: 'Products and collections',
  people: 'Public team members (name | role)',
  hours: 'Opening hours',
};
const lists = new Set([
  'secondaryEmails',
  'secondaryPhones',
  'photos',
  'socials',
  'services',
  'products',
  'people',
  'hours',
]);
function display(value: string | string[] | null) {
  return Array.isArray(value) ? value.join('\n') : (value ?? '');
}
type Match = {
  id: string;
  name: string;
  city: string | null;
  domain: string | null;
};
type Summary = {
  id: string;
  status: string;
  criteria: { source: string; query: string; city: string; category: string };
  approved: number;
  denied: number;
  requests: number;
};
type Job = Summary & {
  version: number;
  total: number;
  results?: string[];
  progress: string[];
  collected: number;
  cursor: number;
  error?: string;
  item?: {
    checks?: { url: string; status: string }[];
    placeId?: string;
    maps?: { href: string; label: string; extras?: Record<string, string> };
    url?: string;
    warning?: string;
    record: Record<string, string | string[] | null>;
    evidence: Record<
      string,
      {
        source: string;
        at: string;
        urls?: string[];
        sources?: Record<string, string>;
      }
    >;
  };
  matches: Match[];
};
const input =
  'mt-1 block w-full rounded-lg border border-stone-300 bg-white px-3 py-2 text-sm font-normal';
const btn =
  'rounded-lg border border-stone-300 px-4 py-2 text-sm font-semibold hover:bg-stone-100 disabled:opacity-50';
const primary =
  'rounded-lg bg-teal-800 px-5 py-2 text-sm font-bold text-white hover:bg-teal-900 disabled:opacity-50';
function post<T>(url: string, value: unknown) {
  return apiRequest<T>(url, { method: 'POST', body: JSON.stringify(value) });
}
type Pending = {
  id: string;
  index: number;
  version: number;
  name: string;
  city?: string;
  category?: string;
  warning?: string;
  phone: boolean;
  email: boolean;
  website: boolean;
  images: number;
};
export function CollectionPanel({
  initial,
  approvals = false,
}: {
  initial: string;
  approvals?: boolean;
}) {
  const [pending, setPending] = useState<Pending[] | null>(null);
  const [jobs, list] = useState<Summary[]>([]),
    [job, set] = useState<Job>(),
    [error, report] = useState(''),
    [busy, lock] = useState(false),
    [source, choose] = useState(initial ? 'websites' : 'chromium'),
    [usage, count] = useState(0);
  const [matches, show] = useState<Match[]>([]);
  const running = job?.status === 'COLLECT' || job?.status === 'DISCOVERY';
  const refresh = useCallback(
    async (id?: string) => {
      const data = await apiRequest<{
        jobs: Summary[];
        usage?: { requests: number };
      }>(root);
      list(data.jobs);
      if (approvals) setPending(await apiRequest<Pending[]>(root + '/pending'));
      count(data.usage?.requests ?? 0);
      if (id) {
        const next = await apiRequest<Job>(root + '/' + id);
        set(next);
        show(next.matches);
      }
    },
    [approvals],
  );
  useEffect(() => {
    let active = true;
    const timer = setTimeout(
      () => {
        if (active)
          void refresh(running ? job?.id : undefined).catch((e) =>
            report(e.message),
          );
      },
      running ? 2500 : 0,
    );
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [running, job, refresh]);
  async function run(fn: () => Promise<void>) {
    if (busy) return;
    lock(true);
    report('');
    try {
      await fn();
    } catch (e) {
      report(e instanceof Error ? e.message : 'Request failed');
    } finally {
      lock(false);
    }
  }
  function act(action: string, extra: object = {}) {
    if (job)
      void run(async () => {
        await post(root + '/' + job.id, {
          version: job.version,
          action,
          ...extra,
        });
        await refresh(job.id);
      });
  }
  const item = job?.item;
  if (approvals && (!job || job.status === 'DONE')) {
    return (
      <section className="bg-white p-5 rounded-xl border border-stone-200 space-y-4">
        <div className="flex justify-between items-center">
          <h2 className="text-xl font-bold">
            Approval List {pending ? '(' + pending.length + ')' : ''}
          </h2>
          <button
            disabled={busy}
            className={btn}
            onClick={() => run(() => refresh())}
          >
            Refresh
          </button>
        </div>
        {error && (
          <p role="alert" className="text-red-700">
            {error}
          </p>
        )}
        {!pending ? (
          <p>Loading...</p>
        ) : !pending.length ? (
          <p>
            No businesses awaiting approval. New batches appear here when
            collection finishes.
          </p>
        ) : (
          pending.map((p) => (
            <div
              key={p.id + p.index}
              className="border-t py-3 flex gap-3 items-center"
            >
              <div className="flex-1 min-w-0">
                <strong>{p.name}</strong>
                <div className="text-sm text-stone-600">
                  {[p.category, p.city].filter(Boolean).join(' / ')}
                </div>
                <span className="text-xs text-teal-800">
                  {[
                    p.phone && 'Phone',
                    p.email && 'Email',
                    p.website && 'Website',
                    p.images > 0 && p.images + ' images',
                  ]
                    .filter(Boolean)
                    .join(' | ') || 'Basic details only'}
                </span>
                {p.warning && (
                  <div className="text-xs text-amber-800">{p.warning}</div>
                )}
              </div>
              <button
                disabled={busy}
                className={primary}
                onClick={() =>
                  run(async () => {
                    await post(root + '/' + p.id, {
                      version: p.version,
                      action: 'select',
                      index: p.index,
                    });
                    await refresh(p.id);
                  })
                }
              >
                Review
              </button>
            </div>
          ))
        )}
      </section>
    );
  }
  return (
    <div className="grid gap-5 lg:grid-cols-[280px_minmax(0,1fr)] text-sm">
      <aside className="space-y-3">
        <button
          className={primary + ' w-full'}
          disabled={busy}
          onClick={() => {
            set(undefined);
            report('');
          }}
        >
          {approvals ? 'Back to Approval List' : '+ New collection'}
        </button>
        <p className="text-xs text-stone-600">
          {usage} outbound requests today (UTC)
        </p>
        <div className="space-y-2 max-h-[620px] overflow-auto">
          <h3 className="font-bold mb-2">Collection jobs</h3>
          {jobs
            .filter((j) => !approvals || j.id === job?.id)
            .map((j) => (
              <button
                key={j.id}
                disabled={busy}
                onClick={() => run(() => refresh(j.id))}
                className={
                  'w-full text-left rounded-xl p-3 border ' +
                  (job?.id === j.id
                    ? 'border-teal-700 bg-teal-50'
                    : 'bg-white border-stone-200')
                }
              >
                <strong>
                  {j.criteria.query} · {j.criteria.city}
                </strong>
                <div className="text-xs mt-1">
                  {j.status} · {j.approved} saved · {j.denied} denied
                </div>
              </button>
            ))}
        </div>
      </aside>
      <section className="bg-white border border-stone-200 rounded-2xl p-5 space-y-4 min-w-0">
        {error && (
          <p role="alert" className="p-3 bg-red-50 text-red-800 rounded-lg">
            {error}
          </p>
        )}
        {!job ? (
          <form
            className="space-y-4"
            onSubmit={(e) => {
              e.preventDefault();
              const f = new FormData(e.currentTarget);
              const data = {
                ...Object.fromEntries(f),
                authorized: true,
                limit: Number(f.get('limit')),
                subcategory: f.get('subcategory') || undefined,
                urls: String(f.get('urls') || '')
                  .split(/\s+/)
                  .filter(Boolean),
              };
              void run(async () => {
                const j = await post<{ id: string }>(root, data);
                await refresh(j.id);
              });
            }}
          >
            <h2 className="text-xl font-bold">New collection</h2>
            <div className="grid sm:grid-cols-2 gap-3">
              {Object.entries({
                country: 'Country',
                city: 'City',
                category: 'Category',
                subcategory: 'Subcategory (optional)',
                query: 'Search query',
                language: 'Language code',
              }).map(([key, label]) => (
                <label key={key}>
                  {label}
                  <input
                    className={input}
                    name={key}
                    required={key !== 'subcategory'}
                    defaultValue={key === 'language' ? 'en' : ''}
                  />
                </label>
              ))}
              <label>
                Maximum results
                <input
                  className={input}
                  name="limit"
                  type="number"
                  min={1}
                  max={60}
                  defaultValue={60}
                  required
                />
              </label>
              <label>
                Source
                <select
                  className={input}
                  name="source"
                  value={source}
                  onChange={(e) => choose(e.target.value)}
                >
                  <option value="chromium">
                    Google Maps - Chromium (no key)
                  </option>
                  <option value="websites">Official websites</option>
                  <option value="catalog">Licensed local catalog</option>
                </select>
              </label>
            </div>
            {source === 'websites' ? (
              <label className="block">
                Official websites, one per line
                <textarea
                  className={input}
                  name="urls"
                  placeholder="example.com"
                  defaultValue={initial}
                  required
                  rows={5}
                />
                <span className="block mt-1 text-xs text-stone-600">
                  Each host starts at its HTTPS homepage. Paths, tracking
                  parameters and fragments are removed. Duplicate homepages
                  are checked once.
                </span>
              </label>
            ) : (
              <p>
                {source === 'chromium'
                  ? 'Chromium searches Maps using your query and city. It stops at the result limit or the end of the accessible list. Review one business at a time.'
                  : 'Search the permitted records configured on this server.'}
              </p>
            )}
            <label className="block">
              <input type="checkbox" required /> I have permission to collect
              and store the selected source data for review.
            </label>
            <button disabled={busy} className={primary}>
              Start collection
            </button>
          </form>
        ) : (
          <>
            <div className="flex flex-wrap gap-2 items-center">
              <h2 className="text-xl font-bold mr-auto">
                {job.criteria.query} · {job.criteria.city}
              </h2>
              <span className="text-xs font-semibold text-teal-800">
                {job.status}
              </span>
            </div>
            <progress
              className="w-full accent-teal-700"
              value={job.collected}
              max={job.total || 1}
            />
            <p>
              {job.collected} of {job.total} collected · {job.approved} saved ·{' '}
              {job.denied} denied · {job.requests} requests
            </p>
            <div className="flex flex-wrap gap-2">
              {item && (
                <button
                  className={btn}
                  disabled={busy}
                  onClick={() => {
                    if (
                      confirm(
                        'Recheck all pending businesses? Unsaved form edits will be discarded.',
                      )
                    )
                      act('recrawl');
                  }}
                >
                  Recheck pending businesses
                </button>
              )}
              {item && job.collected < job.total && (
                <button
                  className={primary}
                  disabled={busy}
                  onClick={() => act('batch')}
                >
                  Collect remaining businesses
                </button>
              )}
              {(running || item) && (
                <button
                  disabled={busy}
                  className={btn}
                  onClick={() => act('pause')}
                >
                  Pause
                </button>
              )}
              {job.status === 'PAUSED' && (
                <button
                  disabled={busy}
                  className={primary}
                  onClick={() => act('resume')}
                >
                  Resume
                </button>
              )}
              {job.status === 'FAILED' &&
              job.criteria.source === 'places' &&
              job.total === 0 ? (
                <button
                  disabled={busy}
                  className={primary}
                  onClick={() => {
                    if (
                      confirm(
                        'Use local Chromium for this search? Confirm that you have permission to collect the displayed information for review.',
                      )
                    )
                      act('chromium', { authorized: true });
                  }}
                >
                  Retry with Chromium
                </button>
              ) : (
                job.status === 'FAILED' && (
                  <button
                    disabled={busy}
                    className={btn}
                    onClick={() => act('retry')}
                  >
                    Retry
                  </button>
                )
              )}
              {!['DONE', 'CANCELLED'].includes(job.status) && (
                <button
                  disabled={busy}
                  className={btn}
                  onClick={() => {
                    if (confirm('Cancel this collection?')) act('cancel');
                  }}
                >
                  Cancel collection
                </button>
              )}
              <button
                disabled={busy}
                className={btn}
                onClick={() => run(() => refresh(job.id))}
              >
                Refresh
              </button>
            </div>
            {(job.error || item?.warning) && (
              <p className="text-amber-800">
                {job.error === 'Configure GOOGLE_MAPS_API_KEY'
                  ? 'This older job used the Places API. Retry with Chromium to search without a key.'
                  : job.error || item?.warning}
              </p>
            )}
            {running && (
              <p role="status">
                {job.criteria.source === 'chromium'
                  ? job.status === 'DISCOVERY'
                    ? 'Searching Google Maps in Chromium...'
                    : 'Reading listing ' + (job.cursor + 1) + ' in Chromium...'
                  : 'Collecting permitted information...'}
              </p>
            )}
            {!!job.results?.length && (
              <details className="rounded-xl border border-stone-200 p-3" open>
                <summary className="font-semibold cursor-pointer">
                  Approval List (
                  {job.progress.filter((p) => p === 'Pending').length} pending)
                </summary>
                <ol className="mt-2 max-h-44 overflow-y-auto">
                  {job.results.map((name, i) => (
                    <li
                      key={i}
                      aria-current={job.cursor === i ? 'step' : undefined}
                      className={
                        'flex justify-between gap-2 py-1 px-2 rounded ' +
                        (job.cursor === i
                          ? 'bg-teal-50 text-teal-900 font-semibold'
                          : 'text-stone-600')
                      }
                    >
                      <button
                        className="text-left enabled:underline"
                        disabled={
                          busy ||
                          !item ||
                          job.progress[i] !== 'Pending' ||
                          i === job.cursor
                        }
                        onClick={() => act('select', { index: i })}
                      >
                        {i + 1}. {name}
                      </button>
                      <small>
                        {running && i === job.cursor
                          ? 'Collecting'
                          : job.progress[i]}
                      </small>
                    </li>
                  ))}
                </ol>
              </details>
            )}
            {item && (
              <div key={job.id + ':' + job.version} className="space-y-4">
                <h3 className="font-bold">Review business {job.cursor + 1}</h3>
                <div className="flex flex-wrap gap-2 items-center">
                  <button
                    disabled={busy}
                    className={btn}
                    onClick={() => {
                      if (
                        confirm(
                          'Recheck this business? Unsaved edits will be discarded.',
                        )
                      )
                        act('recrawl', { index: job.cursor });
                    }}
                  >
                    Recheck this business
                  </button>
                  <a
                    className="underline text-teal-800"
                    href={
                      'https://www.google.com/search?q=' +
                      encodeURIComponent(
                        [
                          item.record.name,
                          item.record.address,
                          job.criteria.city,
                          'official website',
                        ]
                          .filter(Boolean)
                          .join(' '),
                      )
                    }
                    target="_blank"
                    rel="noreferrer"
                  >
                    Check Google
                  </a>
                </div>
                {item.checks?.length ? (
                  <details className="rounded-xl border p-3">
                    <summary className="cursor-pointer font-semibold">
                      Source history ({item.checks.length})
                    </summary>
                    <ul className="max-h-64 overflow-y-auto divide-y">
                      {item.checks.map(({ url, status }, i) => (
                        <li key={i} className="py-2 text-xs break-all">
                          <span className="block font-semibold">{status}</span>
                          <a
                            href={url}
                            className="text-teal-800 underline"
                            rel="noreferrer"
                            target="_blank"
                          >
                            {url}
                          </a>
                        </li>
                      ))}
                    </ul>
                  </details>
                ) : null}
                {item.maps && (
                  <div className="rounded-xl bg-stone-50 p-3 space-y-2">
                    <a
                      className="font-semibold underline text-teal-800"
                      href={item.maps.href}
                      target="_blank"
                      rel="noreferrer"
                    >
                      {item.maps.label} - Open in Google Maps
                    </a>
                    {Object.entries(item.maps.extras ?? {}).map(
                      ([label, value]) => (
                        <div
                          key={label}
                          className="grid grid-cols-[110px_1fr] gap-2 text-xs"
                        >
                          <strong>{label}</strong>
                          <span className="whitespace-pre-line break-words">
                            {value}
                          </span>
                        </div>
                      ),
                    )}
                    <p className="text-xs">
                      Reference details stay in the review queue. Verify the
                      editable fields independently before publishing.
                    </p>
                  </div>
                )}
                {item.placeId && (
                  <a
                    className="block underline text-teal-800"
                    target="_blank"
                    rel="noreferrer"
                    href={
                      'https://www.google.com/maps/search/?api=1&query=business&query_place_id=' +
                      encodeURIComponent(item.placeId)
                    }
                  >
                    Google Maps reference only · Do not copy listing details
                  </a>
                )}
                <p className="text-xs text-stone-600">
                  Collection starts at the homepage even when you paste a store
                  or campaign link.
                </p>
                <form
                  className="flex gap-2"
                  onSubmit={(e) => {
                    e.preventDefault();
                    const url = new FormData(e.currentTarget).get('url');
                    if (
                      confirm(
                        'Confirm permission to start at the HTTPS homepage and follow relevant links. The pasted path and query are ignored. Unsaved edits will be discarded.',
                      )
                    )
                      act('enrich', { url, authorized: true });
                  }}
                >
                  <input
                    type="text"
                    inputMode="url"
                    required
                    className={input}
                    name="url"
                    defaultValue={item.url || display(item.record.website)}
                    placeholder="Official website or domain"
                  />
                  <button disabled={busy} className={btn}>
                    Collect
                  </button>
                </form>
                <form
                  className="space-y-4"
                  onSubmit={(e) => {
                    e.preventDefault();
                    const f = new FormData(e.currentTarget);
                    const record = Object.fromEntries(
                      Object.keys(labels).map((k) => [
                        k,
                        lists.has(k)
                          ? Array.from(
                              new Set(
                                String(f.get(k) || '')
                                  .split(/\r?\n/)
                                  .map((value) => value.trim())
                                  .filter(Boolean),
                              ),
                            )
                          : String(f.get(k) || '').trim() || null,
                      ]),
                    );
                    const link = f.get('link') || undefined;
                    void run(async () => {
                      const found = await post<Match[]>(
                        root + '/' + job.id + '/matches',
                        record,
                      );
                      show(found);
                      if (found.length && !found.some((m) => m.id === link)) {
                        report(
                          'Possible duplicate. Select a business to link or correct the fields.',
                        );
                        return;
                      }
                      await post(root + '/' + job.id, {
                        version: job.version,
                        action: 'approve',
                        authorized: true,
                        record,
                        link,
                      });
                      window.dispatchEvent(new Event('collection-approved'));
                      await refresh(job.id);
                    });
                  }}
                >
                  <div className="grid sm:grid-cols-2 gap-3">
                    {Object.entries(labels).map(([key, label]) => (
                      <label key={key}>
                        {label}
                        {lists.has(key) || key === 'description' ? (
                          <textarea
                            className={input}
                            rows={4}
                            name={key}
                            defaultValue={display(item.record[key])}
                            placeholder={
                              lists.has(key) ? 'One per line' : 'Missing'
                            }
                          />
                        ) : (
                          <input
                            className={input}
                            name={key}
                            defaultValue={display(item.record[key])}
                            required={key === 'name' || key === 'category'}
                            placeholder="Missing"
                          />
                        )}
                        {lists.has(key) && (
                          <small className="block text-stone-500">
                            One per line. Remove any unverified entries.
                          </small>
                        )}
                        {['photos', 'logoUrl', 'socials'].includes(key) && (
                          <span className="flex flex-wrap gap-2">
                            {display(item.record[key])
                              .split('\n')
                              .filter((u) => u.startsWith('https://'))
                              .map((url, n) => (
                                <a
                                  className="text-xs underline text-teal-800"
                                  target="_blank"
                                  rel="noreferrer"
                                  key={url}
                                  href={url}
                                >
                                  {key === 'socials'
                                    ? new URL(url).hostname
                                    : 'View image ' + (n + 1)}
                                </a>
                              ))}
                          </span>
                        )}
                        <small className="break-all text-stone-500">
                          {item.evidence[key]?.sources
                            ? Object.entries(item.evidence[key].sources!).map(
                                ([value, url]) => (
                                  <a
                                    key={value}
                                    href={url}
                                    target="_blank"
                                    rel="noreferrer"
                                    className="block underline text-teal-800"
                                  >
                                    {value} - source
                                  </a>
                                ),
                              )
                            : null}
                          {item.evidence[key]
                            ? item.evidence[key].source +
                              ' · ' +
                              new Date(
                                item.evidence[key].at,
                              ).toLocaleDateString()
                            : 'No source yet'}
                        </small>
                      </label>
                    ))}
                  </div>
                  {matches.length > 0 && (
                    <label className="block">
                      Possible duplicate · linking keeps the existing listing
                      <select className={input} name="link">
                        <option value="">Check for duplicates</option>
                        {matches.map((m) => (
                          <option key={m.id} value={m.id}>
                            {m.name} · {m.city} · {m.domain}
                          </option>
                        ))}
                      </select>
                    </label>
                  )}
                  <label className="block">
                    <input required type="checkbox" /> I verified the business
                    details and image permissions and approve publication or
                    linking.
                  </label>
                  <div className="flex gap-3">
                    <button className={primary} disabled={busy}>
                      Approve & save
                    </button>
                    <button
                      type="button"
                      className={btn}
                      disabled={busy}
                      onClick={() => act('deny')}
                    >
                      Deny
                    </button>
                  </div>
                </form>
              </div>
            )}
          </>
        )}
      </section>
    </div>
  );
}
