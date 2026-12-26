import { knownListings, markRepeatedListings } from './collection-history';
import { type Item } from './sources';
const place = (name: string, id: string): Item => ({
  maps: {
    label: name,
    href:
      'https://www.google.com/maps/place/' + name + '/data=!1s0x123%3A' + id,
  },
});
it('keeps only new branches even when names overlap and a review job exists', async () => {
  const db = {
    collectionJob: {
      findMany: jest
        .fn()
        .mockResolvedValue([
          {
            queue: [
              place('Thomas', '123'),
              { ...place('Mary', '456'), decision: 'approve' },
              { ...place('reviews', '789'), reviewsOnly: true },
            ],
          },
        ]),
    },
    business: {
      findMany: jest
        .fn()
        .mockResolvedValue([
          { googleMapsUrl: place('saved', '999').maps!.href },
        ]),
    },
  };
  const known = await knownListings(db as any, 'new');
  const rows = [
    place('Thomas-Renamed', '123'),
    place('Mary', '456'),
    place('Mary', '789'),
    place('Mary', '789'),
    place('saved', '999'),
  ];
  expect(markRepeatedListings(rows, known)).toEqual(4);
  expect(rows.filter((r) => !r.decision)).toEqual([place('Mary', '789')]);
  expect(db.collectionJob.findMany.mock.calls[0][0].where).toEqual({
    id: { not: 'new' },
    status: { not: 'CANCELLED' },
  });
});
