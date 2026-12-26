import { selectedReviews } from './maps-reviews';
import { parseMapsReviews, saveMapsReviews } from './maps-reviews';
import { ReviewsService } from '../reviews/reviews.service';

function card(id: string, stars = 4, text = 'Friendly service') {
  return (
    '<div data-review-id="' +
    id +
    '"><div class="d4r55">Sample author</div><span aria-label="' +
    stars +
    ' stars"></span><span class="wiI7pd">' +
    text +
    '</span><div>Owner response</div></div>'
  );
}

it('reads written reviews once, ignoring invalid ratings, empty rows and owner replies', () => {
  expect(
    parseMapsReviews(
      card('abc') + card('abc') + card('x', 6) + card('y', 2, ''),
    ),
  ).toEqual([
    {
      ref: 'abc',
      author: 'Sample author',
      rating: 4,
      comment: 'Friendly service',
    },
  ]);
  expect(
    parseMapsReviews(
      Array.from({ length: 27 }, (_, i) => card(String(i))).join(''),
    ),
  ).toHaveLength(20);
});

it('updates a repeat import for the same business without changing community totals', async () => {
  const upsert = jest.fn();
  const tx = { businessReview: { upsert } } as any;
  await saveMapsReviews(tx, 'one', parseMapsReviews(card('abc')));
  await saveMapsReviews(tx, 'one', parseMapsReviews(card('abc', 3, 'Updated')));
  await saveMapsReviews(tx, 'two', parseMapsReviews(card('abc')));
  const [first, second, third] = upsert.mock.calls.map((call) => call[0]);
  expect(first.where.id).toBe(second.where.id);
  expect(third.where.id).not.toBe(first.where.id);
  expect(first.create.externalRef).toBe('google-maps:abc');
  expect(second.update.comment).toBe('Updated');
});

it('restricts public results to published businesses and non-deleted Google reviews', async () => {
  const findFirst = jest.fn().mockResolvedValue(null);
  const service = new ReviewsService({ business: { findFirst } } as any);
  await expect(service.googleReviews('draft')).rejects.toThrow(
    'Business not found',
  );
  expect(findFirst.mock.calls[0][0]).toMatchObject({
    where: { id: 'draft', deletedAt: null, status: 'PUBLISHED' },
    select: {
      reviews: {
        where: { deletedAt: null, externalRef: { startsWith: 'google-maps:' } },
      },
    },
  });
});

it('only accepts selected staged IDs and rejects duplicates and unknown IDs', () => {
  const rows = parseMapsReviews(card('one') + card('two'));
  expect(selectedReviews(rows, ['two'])).toEqual([rows[1]]);
  expect(selectedReviews(rows, ['one', 'one'])).toBeNull();
  expect(selectedReviews(rows, ['other'])).toBeNull();
  expect(selectedReviews(rows, [])).toEqual([]);
});

it('takes the next 40 distinct reviews after a previously approved 20', () => {
  const html = Array.from({ length: 67 }, (_, i) => card('id' + i)).join('');
  const first = parseMapsReviews(html);
  const next = parseMapsReviews(html, 40, new Set(first.map((row) => row.ref)));
  expect(next.map((row) => row.ref)).toEqual(
    Array.from({ length: 40 }, (_, i) => 'id' + (20 + i)),
  );
});

it('leaves a saved review unchanged when a concurrent import already inserted it', async () => {
  const upsert = jest.fn();
  await saveMapsReviews(
    { businessReview: { upsert } } as any,
    'b',
    parseMapsReviews(card('already')),
    true,
  );
  expect(upsert.mock.calls[0][0].update).toEqual({});
});

it('paginates approved reviews in stable groups of 40', async () => {
  const findFirst = jest
    .fn()
    .mockResolvedValue({ reviews: [], _count: { reviews: 91 } });
  const service = new ReviewsService({ business: { findFirst } } as any);
  expect((await service.googleReviews('one', 3)).total).toBe(91);
  expect(findFirst.mock.calls[0][0].select.reviews).toMatchObject({
    take: 40,
    skip: 80,
    orderBy: [{ publishedAt: 'desc' }, { id: 'desc' }],
  });
});
