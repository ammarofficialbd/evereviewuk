import { Collections } from './collections';
import { task } from './sources';
import { withReviewListing, readMaps } from './maps-browser';
import { collectMapsReviews } from './maps-reviews';

jest.mock('./maps-browser', () => ({
  ...jest.requireActual('./maps-browser'),
  withReviewListing: jest.fn(),
  readMaps: jest.fn(),
}));
jest.mock('./maps-reviews', () => ({
  ...jest.requireActual('./maps-reviews'),
  collectMapsReviews: jest.fn(),
}));
const user = { id: 'admin', email: 'admin@test.invalid', role: 'ADMIN' } as any;
const href = 'https://www.google.com/maps/place/Test';
const review = { author: 'Sample', rating: 5, comment: 'Helpful', ref: 'new' };
function setup() {
  const job: any = {
    id: 'job',
    version: 1,
    status: 'REVIEW',
    cursor: 0,
    criteria: { reviewBusinessId: 'b', reviewLimit: 40, reviewRights: true },
    queue: [
      {
        businessId: 'b',
        reviewsOnly: true,
        maps: { href, label: 'Test' },
        mapsReviews: [review],
        collectedAt: 'today',
      },
    ],
  };
  const db: any = {
    business: {
      findFirst: jest.fn().mockResolvedValue({
        id: 'b',
        name: 'Test',
        googleMapsUrl: href,
        reviews: [{ externalRef: 'google-maps:old' }],
      }),
    },
    collectionUsage: { findUnique: jest.fn().mockResolvedValue(null) },
    businessReview: { upsert: jest.fn() },
    collectionJob: {
      findUnique: jest
        .fn()
        .mockImplementation(async () => structuredClone(job)),
      findFirst: jest.fn(),
      findMany: jest
        .fn()
        .mockImplementation(async ({ where }: any) =>
          where.status === 'WAITING'
            ? []
            : [{ queue: [{ reviewedRefs: ['skipped'] }] }],
        ),
      update: jest.fn(),
      updateMany: jest.fn(),
      create: jest.fn().mockResolvedValue({ id: 'new' }),
    },
    auditLog: { create: jest.fn() },
  };
  db.$transaction = async (fn: any) => fn(db);
  return { db, job, controller: new Collections(db, {} as any) };
}
it('defaults to 20 and disallows arbitrary batch sizes', () => {
  const base = {
    country: 'UK',
    city: 'London',
    category: 'Health',
    query: 'Clinic',
    language: 'en',
    source: 'chromium',
    authorized: true,
    limit: 2,
  };
  expect(task.parse(base).reviewLimit).toBe(20);
  expect(task.parse({ ...base, reviewLimit: 40 }).reviewLimit).toBe(40);
  expect(task.safeParse({ ...base, reviewLimit: 41 }).success).toBe(false);
});
it('reuses a pending job and requires permission', async () => {
  const { controller, db } = setup();
  await expect(
    controller.startReviews('b', { reviewRights: false }, user),
  ).rejects.toThrow();
  db.collectionJob.findFirst.mockResolvedValue({ id: 'pending' });
  expect(
    await controller.startReviews('b', { reviewRights: true }, user),
  ).toEqual({ id: 'pending' });
  expect(db.collectionJob.create).not.toHaveBeenCalled();
});
it('stages new reviews without invoking the full listing scraper', async () => {
  const { controller, db, job } = setup();
  db.collectionJob.findFirst.mockResolvedValue({ ...job, status: 'COLLECT' });
  (withReviewListing as jest.Mock).mockImplementation((href, reserve, cb) =>
    cb({}),
  );
  (collectMapsReviews as jest.Mock).mockResolvedValue([review]);
  await controller.tick();
  expect(collectMapsReviews).toHaveBeenCalledWith(
    {},
    expect.any(Function),
    expect.any(Function),
    40,
    new Set(['old', 'skipped', 'new']),
    expect.any(Function),
    1,
  );
  expect(readMaps).not.toHaveBeenCalled();
  expect(db.collectionJob.updateMany.mock.calls[0][0].data).toMatchObject({
    status: 'REVIEW',
    queue: [{ mapsReviews: [review] }],
  });
  expect(db.businessReview.upsert).not.toHaveBeenCalled();
});
it('only writes approved reviews to the original business and rejects stale decisions', async () => {
  const { controller, db } = setup();
  const action = {
    action: 'approve',
    version: 1,
    authorized: true,
    reviewRefs: ['new'],
  };
  for (const invalid of [
    { version: 0 },
    { link: 'other' },
    { reviewRefs: ['unknown'] },
    { action: 'recrawl' },
  ])
    await expect(
      controller.action('job', { ...action, ...invalid }, user),
    ).rejects.toThrow();
  expect(db.businessReview.upsert).not.toHaveBeenCalled();
  await controller.action('job', action, user);
  expect(db.businessReview.upsert.mock.calls[0][0]).toMatchObject({
    create: { businessId: 'b', externalRef: 'google-maps:new' },
    update: {},
  });
  expect(db.collectionJob.update.mock.calls[0][0].data).toMatchObject({
    status: 'DONE',
    approved: { increment: 1 },
  });
});
it.each(['cancel', 'deny'])(
  'does not change saved reviews on %s',
  async (action) => {
    const { controller, db } = setup();
    await controller.action('job', { version: 1, action }, user);
    expect(db.businessReview.upsert).not.toHaveBeenCalled();
    expect(
      db.collectionJob.update.mock.calls[0][0].data.queue[0].mapsReviews,
    ).toBeUndefined();
  },
);

it('binds new review-only jobs to the selected published business and rejects a different listing', async () => {
  const { controller, db } = setup();
  await expect(
    controller.startReviews(
      'b',
      { reviewRights: true, url: href + 'Elsewhere' },
      user,
    ),
  ).rejects.toThrow('does not match');
  await controller.startReviews(
    'b',
    { reviewRights: true, reviewLimit: 40 },
    user,
  );
  expect(db.collectionJob.create.mock.calls[0][0].data).toMatchObject({
    status: 'COLLECT',
    criteria: { reviewBusinessId: 'b', reviewLimit: 40 },
    queue: [{ businessId: 'b', reviewsOnly: true }],
  });
});

import { TemporaryMapsError, MapsError, readSchedule } from './maps-recovery';
it('checkpoints a partial batch before a timeout and resumes with its IDs excluded', async () => {
  const { controller, db, job } = setup();
  const active = { ...job, status: 'COLLECT' };
  active.queue[0].mapsReviews = [];
  db.collectionJob.findFirst.mockResolvedValue(active);
  db.collectionJob.updateMany.mockResolvedValue({ count: 1 });
  (withReviewListing as jest.Mock).mockImplementation((href, reserve, cb) =>
    cb({}),
  );
  (collectMapsReviews as jest.Mock).mockImplementationOnce(
    async (p, r, c, l, x, save) => {
      await save([review]);
      throw new TemporaryMapsError('Timeout');
    },
  );
  await controller.tick();
  const [first, wait] = db.collectionJob.updateMany.mock.calls.map(
    (args: any) => args[0].data,
  );
  expect(first.queue[0].mapsReviews).toEqual([review]);
  expect(wait.status).toEqual('WAITING');
  const plan = readSchedule(wait.error)!;
  expect(plan.attempt).toBe(1);
  const due = {
    ...active,
    status: 'WAITING',
    queue: first.queue,
    error: JSON.stringify({ ...plan, at: 1 }),
  };
  db.collectionJob.findMany.mockResolvedValueOnce([due]);
  db.collectionJob.findFirst.mockResolvedValueOnce(due);
  (collectMapsReviews as jest.Mock).mockResolvedValueOnce([
    { ...review, ref: 'another' },
  ]);
  await new Collections(db, {} as any).tick();
  expect(
    db.collectionJob.updateMany.mock.calls[2][0].data.queue[0].mapsReviews.map(
      (x: any) => x.ref,
    ),
  ).toEqual(['new', 'another']);
});
it('does not automatically retry a verification challenge', async () => {
  const { controller, db, job } = setup();
  db.collectionJob.findFirst.mockResolvedValue({ ...job, status: 'COLLECT' });
  (withReviewListing as jest.Mock).mockRejectedValueOnce(
    new MapsError('Maps requires verification'),
  );
  await controller.tick();
  expect(db.collectionJob.updateMany.mock.calls[0][0].data.status).toBe(
    'FAILED',
  );
});
it('keeps other Maps jobs out of the queue during a rate limit', async () => {
  const { controller, db } = setup();
  db.collectionJob.findMany.mockResolvedValueOnce([
    {
      id: 'blocked',
      error: JSON.stringify({
        phase: 'COLLECT',
        attempt: 1,
        limited: true,
        reason: '429',
        at: Date.now() + 60000,
      }),
    },
  ]);
  await controller.tick();
  expect(
    db.collectionJob.findFirst.mock.calls[0][0].where.OR.map(
      (x: any) => x.criteria.equals,
    ),
  ).toEqual(['websites', 'catalog']);
});

it('waits until the UTC reset with the existing queue intact instead of opening Maps or failing at 600', async () => {
  const { controller, db, job } = setup();
  const active = { ...job, status: 'COLLECT', requests: 144 };
  db.collectionJob.findFirst.mockResolvedValue(active);
  db.collectionUsage.findUnique.mockResolvedValue({ requests: 600 });
  const calls = (withReviewListing as jest.Mock).mock.calls.length;
  await controller.tick();
  const saved = db.collectionJob.updateMany.mock.calls[0][0].data;
  expect(saved.status).toBe('WAITING');
  expect(saved.queue).toBeUndefined();
  const schedule = readSchedule(saved.error)!;
  expect(schedule).toMatchObject({
    phase: 'COLLECT',
    attempt: 0,
    limited: false,
  });
  expect(new Date(schedule.at).toISOString().slice(11)).toBe('00:00:00.000Z');
  expect((withReviewListing as jest.Mock).mock.calls).toHaveLength(calls);
});
it('opens already collected records without spending quota', async () => {
  const { controller, db, job } = setup();
  job.status = 'WAITING';
  job.queue = [
    { maps: { href } },
    { record: { name: 'Ready' }, collectedAt: 'today' },
  ];
  await controller.action('job', { version: 1, action: 'reviewSaved' }, user);
  expect(db.collectionJob.update.mock.calls[0][0].data).toMatchObject({
    cursor: 1,
    status: 'REVIEW',
  });
  expect(db.collectionUsage.findUnique).not.toHaveBeenCalled();
});
