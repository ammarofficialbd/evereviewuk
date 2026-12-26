import axios from 'axios';
import { lookup } from 'node:dns/promises';
import { site, extract } from './sources';
import { PlacesProviderService } from '@modules/scraping/places-provider.service';
jest.mock('node:dns/promises', () => ({ lookup: jest.fn() }));
const original = process.env.GOOGLE_MAPS_API_KEY;
afterEach(() => {
  jest.restoreAllMocks();
  if (original === undefined) delete process.env.GOOGLE_MAPS_API_KEY;
  else process.env.GOOGLE_MAPS_API_KEY = original;
});
it('only requests IDs and discards extra provider content', async () => {
  process.env.GOOGLE_MAPS_API_KEY = 'mock';
  const call = jest.spyOn(axios, 'post').mockResolvedValue({
    data: {
      places: [{ id: 'one', name: 'Ignore', rating: 5 }, { id: 'one' }],
    },
  });
  const items = await new PlacesProviderService().search(
    'sample',
    'en',
    10,
    jest.fn(),
  );
  expect(items).toEqual([{ placeId: 'one' }]);
  expect(call.mock.calls[0][2]?.headers?.['X-Goog-FieldMask']).toEqual(
    'places.id,nextPageToken',
  );
});
it('rejects maps URLs, credentials and private destinations', async () => {
  for (const v of [
    'https://google.com/maps',
    'https://maps.app.goo.gl/abc',
    'https://maps.google.co.uk',
    'https://user:password@example.org',
  ])
    expect(site.safeParse(v).success).toBe(false);
  (lookup as jest.Mock).mockResolvedValue([{ address: '127.0.0.1' }]);
  await expect(extract('https://example.org', jest.fn())).rejects.toThrow(
    'Blocked network',
  );
});
it('observes robots exclusions before requesting the page', async () => {
  (lookup as jest.Mock).mockResolvedValue([{ address: '93.184.216.34' }]);
  const get = jest
    .spyOn(axios, 'get')
    .mockResolvedValue({ data: 'User-agent: *\nDisallow: /' });
  await expect(extract('https://example.org', jest.fn())).rejects.toThrow(
    'restricted',
  );
  expect(get).toHaveBeenCalledTimes(1);
});
it('normalizes permitted structured data and leaves missing fields null', async () => {
  (lookup as jest.Mock).mockResolvedValue([{ address: '93.184.216.34' }]);
  jest
    .spyOn(axios, 'get')
    .mockResolvedValueOnce({ data: '' })
    .mockResolvedValueOnce({
      headers: { 'content-type': 'text/html' },
      data: '<script type="application/ld+json">{"@type":"LocalBusiness","name":"Tea","telephone":"+1 234-5678"}</script>',
    });
  expect(await extract('https://example.org', jest.fn())).toMatchObject({
    name: 'Tea',
    primaryPhone: '+12345678',
    primaryEmail: null,
  });
});
