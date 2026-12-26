'use client';
import { useState, useEffect, useCallback } from 'react';
import { apiRequest } from '@/lib/backend-api';
import { ReviewSearch } from './ReviewSearch';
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
  criteria: {
    reviewBusinessId?: string;
    source: string;
    query: string;
    city: string;
    category: string;
  };
  approved: number;
  denied: number;
  requests: number;
};
type Limits = { daily: number; job: number; resetAt: number };
type Job = Summary & {
  skipped?: number;
  stagedReviews?: number;
  retry?: { attempt: number; at: number; limited: boolean };
  version: number;
  total: number;
  results?: string[];
  progress: string[];
  collected: number;
  cursor: number;
  error?: string;
  item?: {
    reviewsOnly?: boolean;
    mapsReviews?: {
      ref: string;
      author: string;
      comment: string;
      rating: number;
    }[];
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
  reviewsOnly?: boolean;
  reviewCount?: number;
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
  const [limits, setLimits] = useState<Limits>();
  const [matches, show] = useState<Match[]>([]);
  const running = job?.status === 'COLLECT' || job?.status === 'DISCOVERY';
  const polling = running || job?.status === 'WAITING';
  const refresh = useCallback(
    async (id?: string) => {
      const data = await apiRequest<{
        jobs: Summary[];
        limits?: Limits;
        usage?: { requests: number };
      }>(root);
      list(data.jobs);
      if (approvals) setPending(await apiRequest<Pending[]>(root + '/pending'));
      setLimits(data.limits);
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
    let failures = 0;
    let timer: ReturnType<typeof setTimeout>;
    async function poll() {
      if (!active) return;
      try {
        await refresh(polling ? job?.id : undefined);
        if (active && failures) report('');
      } catch (e) {
        if (!active) return;
        report(e instanceof Error ? e.message : 'Could not refresh the job.');
        if (polling)
          timer = setTimeout(poll, Math.min(30000, 2500 * 2 ** ++failures));
      }
    }
    timer = setTimeout(poll, polling ? (running ? 2500 : 5000) : 0);
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [running, polling, job, refresh]);
  useEffect(() => {
    const sync = () => {
      if (!busy && !polling)
        void refresh(job?.item ? undefined : job?.id).catch((e) =>
          report(e.message),
        );
    };
    window.addEventListener('focus', sync);
    return () => window.removeEventListener('focus', sync);
  }, [busy, polling, refresh, job]);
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
  const reviewPicker = item && item.mapsReviews && (
    <fieldset className="rounded-xl border border-stone-200 p-4 space-y-2">
      <legend className="font-semibold">
        Google reviews ({item.mapsReviews.length})
      </legend>
      <p className="text-sm text-stone-600">
        {item.mapsReviews.length
          ? 'Select only reviews you have permission to publish for this exact location. Unselected reviews will be discarded on approval.'
          : 'No written reviews retrieved. Try again later.'}
      </p>
      <button
        type="button"
        className={btn}
        onClick={(e) => {
          const boxes = Array.from(
            e.currentTarget.form!.querySelectorAll<HTMLInputElement>(
              'input[name="reviewRefs"]',
            ),
          );
          const all = boxes.every((b) => b.checked);
          boxes.forEach((b) => (b.checked = !all));
        }}
      >
        Select all / clear
      </button>
      <div className="max-h-80 overflow-y-auto divide-y">
        {item.mapsReviews.map((r) => (
          <label key={r.ref} className="flex gap-3 items-start py-3">
            <input
              className="mt-1"
              type="checkbox"
              name="reviewRefs"
              value={r.ref}
            />
            <span className="break-words min-w-0">
              <strong>
                {r.author} &middot; {r.rating}/5
              </strong>
              <span className="block text-sm whitespace-pre-wrap">
                {r.comment}
              </span>
            </span>
          </label>
        ))}
      </div>
    </fieldset>
  );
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
                    p.reviewsOnly && (p.reviewCount ?? 0) + ' new reviews',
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
          {usage}
          {limits && ' / ' + limits.daily} outbound requests today (UTC)
          {limits && (
            <span className="block mt-1">
              {Math.max(0, limits.daily - usage)} remaining across all jobs.
              Resets {new Date(limits.resetAt).toLocaleString()}.
            </span>
          )}
          {limits && usage >= limits.daily && (
            <strong className="block mt-1 text-amber-800">
              Daily budget used. New collection work will wait for the reset.
              Saved businesses can still be reviewed.
            </strong>
          )}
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
                  {j.criteria.reviewBusinessId && 'Reviews only - '}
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
        {!job && <ReviewSearch open={refresh} />}
        {!job ? (
          <form
            className="space-y-4"
            onSubmit={(e) => {
              e.preventDefault();
              const f = new FormData(e.currentTarget);
              const data = {
                ...Object.fromEntries(f),
                authorized: true,
                reviewLimit: Number(f.get('reviewLimit') || 20),
                reviewRights: source === 'chromium' && f.has('reviewRights'),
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
                  parameters and fragments are removed. Duplicate homepages are
                  checked once.
                </span>
              </label>
            ) : (
              <p>
                {source === 'chromium'
                  ? 'Chromium searches Maps using your query and city. It stops at the result limit or the end of the accessible list. Review one business at a time.'
                  : 'Search the permitted records configured on this server.'}
              </p>
            )}
            {source === 'chromium' && (
              <label className="block rounded-xl border border-teal-200 bg-teal-50 p-4 text-sm">
                <input name="reviewRights" type="checkbox" />{' '}
                <strong>Include Google reviews</strong>. Collect written reviews
                for new listings only. For saved businesses use Collect reviews
                only. I have explicit permission to collect, store and republish
                these reviews. Public visibility alone does not grant
                permission.
              </label>
            )}
            {source === 'chromium' && (
              <label className="block">
                Review limit per business (when enabled)
                <select name="reviewLimit" className={input}>
                  <option>20</option>
                  <option>40</option>
                </select>
              </label>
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
              value={job.collected - (job.skipped ?? 0)}
              max={job.total - (job.skipped ?? 0) || 1}
            />
            <p>
              {job.collected - (job.skipped ?? 0)} of{' '}
              {job.total - (job.skipped ?? 0)} collected · {job.approved} saved
              · {job.denied} denied · {job.requests}
              {limits && ' / ' + limits.job} job requests
            </p>
            <div className="flex flex-wrap gap-2">
              {item && !item.reviewsOnly && (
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
              {['FAILED', 'WAITING'].includes(job.status) &&
                job.progress.includes('Pending') && (
                  <button
                    className={primary}
                    disabled={busy}
                    onClick={() => act('reviewSaved')}
                  >
                    Review completed businesses now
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
            {job.retry && (
              <p
                role="status"
                className="rounded-lg bg-amber-50 p-3 text-amber-900"
              >
                {job.retry.attempt === 0
                  ? 'Collection will resume automatically at ' +
                    new Date(job.retry.at).toLocaleString()
                  : job.retry.attempt <= 3
                    ? 'Automatic retry ' +
                      job.retry.attempt +
                      ' of 3 scheduled for ' +
                      new Date(job.retry.at).toLocaleString()
                    : 'Retry limit reached. Waiting for the cooldown to end.'}{' '}
                {job.retry.limited &&
                  'Other Maps jobs are on hold during the cooldown.'}
              </p>
            )}
            {!!job.stagedReviews && !item && (
              <p>{job.stagedReviews} reviews saved in this job for approval.</p>
            )}
            {running && (
              <p role="status">
                {job.criteria.reviewBusinessId
                  ? 'Collecting new reviews only...'
                  : job.criteria.source === 'chromium'
                    ? job.status === 'DISCOVERY'
                      ? 'Searching Google Maps in Chromium...'
                      : 'Reading listing ' +
                        (job.cursor + 1) +
                        ' in Chromium...'
                    : 'Collecting permitted information...'}
              </p>
            )}
            {!!job.results?.length && (
              <details className="rounded-xl border border-stone-200 p-3" open>
                <summary className="font-semibold cursor-pointer">
                  Approval List (
                  {job.progress.filter((p) => p === 'Pending').length} pending)
                  {!!job.skipped && ' - ' + job.skipped + ' duplicates skipped'}
                </summary>
                <ol className="mt-2 max-h-44 overflow-y-auto">
                  {job.results.map((name, i) =>
                    job.progress[i] === 'duplicate' ? null : (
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
                    ),
                  )}
                </ol>
              </details>
            )}
            {item?.reviewsOnly && (
              <form
                key={job.id}
                className="space-y-4"
                onSubmit={(e) => {
                  e.preventDefault();
                  const refs = new FormData(e.currentTarget).getAll(
                    'reviewRefs',
                  );
                  if (!refs.length) {
                    report('Select at least one review.');
                    return;
                  }
                  act('approve', { authorized: true, reviewRefs: refs });
                }}
              >
                <h3 className="font-bold">
                  Reviews only &middot; {item.record.name}
                </h3>
                <p>{item.record.address || item.record.city}</p>
                <a
                  className="underline text-teal-800"
                  target="_blank"
                  rel="noreferrer"
                  href={item.maps?.href}
                >
                  Verify location on Google Maps
                </a>
                {reviewPicker}
                <div className="flex gap-2">
                  {!!item.mapsReviews?.length && (
                    <button disabled={busy} className={primary}>
                      Approve selected reviews
                    </button>
                  )}
                  <button
                    type="button"
                    disabled={busy}
                    className={btn}
                    onClick={() => {
                      if (
                        !item.mapsReviews?.length ||
                        confirm(
                          'Dismiss this entire batch? Previously approved reviews will stay unchanged.',
                        )
                      )
                        act('deny');
                    }}
                  >
                    {item.mapsReviews?.length ? 'Dismiss batch' : 'Close batch'}
                  </button>
                </div>
              </form>
            )}
            {item && !item.reviewsOnly && (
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
                      <span className="ml-2 text-xs font-normal text-stone-600">
                        Website pages checked{' '}
                        {
                          item.checks.filter(
                            (check) => check.status === 'Page checked',
                          ).length
                        }
                      </span>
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
                    if (
                      item.mapsReviews?.length &&
                      !f.getAll('reviewRefs').length &&
                      !confirm(
                        'No Google reviews selected. Save the business without publishing any reviews and discard this batch?',
                      )
                    )
                      return;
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
                        reviewRefs: f.getAll('reviewRefs'),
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
                  {reviewPicker}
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
