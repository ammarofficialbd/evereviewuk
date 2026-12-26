import { siteBudget, SiteBudgetReached } from './site-checks';
import axios from 'axios';
import { lookup } from 'node:dns/promises';
import type { Page } from 'playwright';
import { enrichSite } from './enrichment';
import { resolveWebsite } from './source-resolution';
import { fields, site, task, websiteRoot, type Item } from './sources';

jest.mock('node:dns/promises', () => ({ lookup: jest.fn() }));
jest.mock('axios', () => ({
  __esModule: true,
  default: { get: jest.fn(), isAxiosError: () => false },
}));

const home = 'https://www.currys.co.uk/';
const pasted =
  home + 'store-finder/oxford-street--5211.html?cmpid=Yext~GMB~5211';
const get = jest.mocked(axios.get);

function fixture(pages: Record<string, string | number>) {
  (lookup as jest.Mock).mockResolvedValue([{ address: '93.184.216.34' }]);
  get.mockReset().mockImplementation(async (url: string) => {
    const value = url.endsWith('/robots.txt') ? 'User-agent: *' : pages[url];
    if (typeof value !== 'string') throw { response: { status: value || 404 } };
    return { data: value, headers: { 'content-type': 'text/html' } };
  });
}

it('normalizes only business entry points and deduplicates a task by homepage', () => {
  const t = task.parse({
    country: 'UK',
    city: 'London',
    category: 'Electronics',
    query: 'Electronics',
    source: 'websites',
    authorized: true,
    language: 'en',
    limit: 5,
    urls: [
      pasted,
      home + '#map',
      'www.currys.co.uk',
      'http://www.currys.co.uk/shop',
    ],
  });
  expect(t.urls).toEqual([home]);
  expect(fields.shape.website.parse(pasted)).toEqual(home);
  expect(
    websiteRoot.parse('https://uk.webuy.com/site/storeDetail/?branchId=2'),
  ).toBe('https://uk.webuy.com/');
  expect(websiteRoot.parse(home + '?utm_source=' + 'x'.repeat(1000))).toBe(
    home,
  );
  expect(site.parse(home + 'images/logo.png')).toEqual(
    home + 'images/logo.png',
  );
  expect(fields.shape.socials.parse(['https://instagram.com/brand'])).toEqual([
    'https://instagram.com/brand',
  ]);
});

it.each([
  'javascript:alert(1)',
  'https://user:pass@site.test/',
  'https://maps.google.com/maps',
  'https://localhost/',
  'https://127.0.0.1/',
  'https://example.org:444/',
])('rejects unsafe entries %s', (value) => {
  expect(websiteRoot.safeParse(value).success).toBe(false);
});

it('starts at the homepage and follows the matching branch and contact links, never the pasted URL', async () => {
  fixture({
    [home]:
      '<a href="/about">About</a><a href="/stores/oxford-street?utm_source=ad">Store</a>',
    [home + 'stores/oxford-street']: '<a href="/contact">Contact</a>',
    [home + 'contact']: '<a href="mailto:help@store.test">Get help</a>',
    [home + 'about']: 404,
  });
  const item: Item = {
    record: { address: '123 Oxford Street, London', website: pasted },
  };
  await enrichSite(pasted, item, jest.fn());
  expect(get.mock.calls.map(([url]) => url)).toEqual([
    home + 'robots.txt',
    home,
    home + 'stores/oxford-street',
    home + 'contact',
    home + 'about',
  ]);
  expect(item.record?.website).toBe(home);
  expect(item.record?.primaryEmail).toBe('help@store.test');
  expect(item.checks).toContainEqual({
    url: home + 'about',
    status: 'HTTP 404',
  });
});

it('keeps contacts from a different branch out of the review record', async () => {
  fixture({
    [home]:
      '<a href="/stores/other">Other branch</a><a href="/contact">Support</a>',
    [home + 'stores/other']:
      '<h1>Different location</h1><a href="mailto:other@store.test">Other location</a>',
    [home + 'contact']: '<a href="mailto:support@store.test">Support</a>',
  });
  const item: Item = {
    record: { name: 'Sample store', address: '12 Oxford Street, London' },
  };
  await enrichSite(pasted, item, jest.fn());
  expect(item.record?.primaryEmail).toBe('support@store.test');
  expect(item.record?.secondaryEmails).toEqual([]);
  expect(item.checks).toContainEqual({
    url: home + 'stores/other',
    status: 'Branch identity not confirmed',
  });
});

it('does not retry a forbidden site through a different path or hostname', async () => {
  fixture({ [home]: 403 });
  const item: Item = {};
  await enrichSite(pasted, item, jest.fn());
  expect(get.mock.calls.map(([url]) => url)).toEqual([
    home + 'robots.txt',
    home,
  ]);
  expect(item.warning).toContain('403');
});

it('does not extract contacts from an error page returning HTTP 200', async () => {
  fixture({
    [home]:
      '<title>Page not found</title><a href="mailto:error@store.test">Error</a>',
  });
  const item: Item = {};
  await enrichSite(pasted, item, jest.fn());
  expect(item.record?.primaryEmail).toBeUndefined();
  expect(item.warning).toContain('Page not found');
});

it('verifies search leads through homepage links and retains the evidence path', async () => {
  fixture({
    [home]: '<a href="/contact">Contact</a>',
    [home + 'contact']:
      '<h1>Sample Store</h1><a href="tel:02012345678">Phone</a>',
  });
  const tab = {
    goto: async () => ({ ok: () => true }),
    url: () => 'https://www.google.com/search?q=test',
    locator: () => ({
      count: async () => 0,
      evaluateAll: async () => [pasted, home + 'another'],
    }),
    close: async () => {},
  };
  const parent = {
    context: () => ({ newPage: async () => tab }),
  } as unknown as Page;
  const item: Item = {
    record: { name: 'Sample Store', primaryPhone: '+442012345678' },
  };
  await resolveWebsite(item, parent, 'London', jest.fn());
  expect(item.record?.website).toBe(home);
  expect(item.evidence?.website).toMatchObject({
    source: home + 'contact',
    value: home,
  });
  expect(get.mock.calls.map(([url]) => url)).toEqual([
    home + 'robots.txt',
    home,
    home + 'contact',
  ]);
});

it('uses a sitemap index for hospital contacts and merges evidence with Maps', async () => {
  const root = 'https://clinic.test/';
  fixture({
    [root]:
      '<script type="application/ld+json">' +
      JSON.stringify({
        '@graph': [
          {
            '@type': 'Hospital',
            name: 'Test Hospital',
            description: 'Independent hospital',
            logo: { '@id': '#logo' },
            availableService: [{ name: 'Cardiology' }],
            address: { addressRegion: 'Greater London' },
          },
          { '@id': '#logo', '@type': 'ImageObject', contentUrl: '/logo.png' },
        ],
      }) +
      '</script><a href="/treatments/knee">Knee surgery</a>',
    [root + 'sitemap.xml']:
      '<sitemapindex><sitemap><loc>' +
      root +
      'pages.xml</loc></sitemap></sitemapindex>',
    [root + 'pages.xml']:
      '<urlset><url><loc>' +
      root +
      'enquiries</loc></url><url><loc>https://other.test/contact</loc></url><url><loc>' +
      root +
      'login/contact</loc></url></urlset>',
    [root + 'enquiries']:
      '<p>Appointments 020 7123 4567</p><p>Reception 020 7123 4568</p><a href="mailto:help@clinic.test">Help</a><p>billing [at] clinic [dot] test</p>',
  });
  const item: Item = { record: { primaryPhone: '+442071234567' } };
  await enrichSite(root, item, jest.fn());
  expect(item.record).toMatchObject({
    name: 'Test Hospital',
    description: 'Independent hospital',
    logoUrl: root + 'logo.png',
    state: 'Greater London',
    primaryEmail: 'help@clinic.test',
    secondaryEmails: ['billing@clinic.test'],
    secondaryPhones: ['02071234568'],
    services: expect.arrayContaining(['Cardiology', 'Knee surgery']),
  });
  expect(item.evidence?.secondaryPhones).toMatchObject({
    source: root + 'enquiries',
  });
  expect(get.mock.calls.map(([url]) => url)).toEqual([
    root + 'robots.txt',
    root,
    root + 'sitemap.xml',
    root + 'pages.xml',
    root + 'enquiries',
    root + 'treatments/knee',
  ]);
});

it('preserves homepage fields when the request budget ends during sitemap lookup', async () => {
  fixture({ [home]: '<meta name="description" content="Saved details">' });
  const item: Item = {};
  let remaining = 2;
  await expect(
    enrichSite(home, item, async () => {
      if (!remaining--) throw Error('Request limit reached');
    }),
  ).rejects.toThrow('Request limit reached');
  expect(item.record?.description).toBe('Saved details');
});

it('shares requests across a batch without losing contacts already collected', async () => {
  fixture({
    [home]: '<a href="/contact">Contact</a><a href="/about">About</a>',
    [home + 'contact']: '<a href="mailto:info@clinic.test">Email</a>',
  });
  const item: Item = {};
  const reserve = jest.fn(async () => {});
  await expect(
    enrichSite(home, item, siteBudget(reserve, 7, 2)),
  ).rejects.toBeInstanceOf(SiteBudgetReached);
  expect(item.record?.primaryEmail).toBe('info@clinic.test');
  expect(reserve).toHaveBeenCalledTimes(3);
  expect(siteBudget(reserve, 7, 1)).toBe(reserve);
});
