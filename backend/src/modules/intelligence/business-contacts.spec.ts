import { mergeContacts, findContacts } from './business-contacts';
import { internalLinks } from './site-checks';
import { verifiedBusinessPage } from './source-resolution';
import type { Item } from './sources';
import { enrichSite, tidySuggestions } from './enrichment';
import axios from 'axios';
import { lookup } from 'node:dns/promises';

jest.mock('node:dns/promises', () => ({ lookup: jest.fn() }));
afterEach(() => {
  jest.restoreAllMocks();
});

it('keeps distinct secondary contacts with evidence from multiple pages', () => {
  const item: Item = { record: { primaryPhone: '+442012345678' } };
  mergeContacts(
    item,
    '<a href="mailto:info%40sample.test?subject=Hello">Email</a><a href="tel:02012345678">Call</a>',
    'https://sample.test/',
  );
  mergeContacts(
    item,
    '<script type="application/ld+json">{"contactPoint":[{"email":"INFO@sample.test"},{"email":"orders@sample.test","telephone":"+442012345679"}]}</script><footer>support [at] sample [dot] test</footer>',
    'https://sample.test/contact',
  );
  expect(item.record?.primaryEmail).toBe('info@sample.test');
  expect(item.record?.secondaryPhones).toEqual(['+442012345679']);
  expect(item.record?.secondaryEmails).toEqual([
    'orders@sample.test',
    'support@sample.test',
  ]);
  expect(item.evidence?.secondaryEmails).toMatchObject({
    source: 'https://sample.test/contact',
  });
});
it('ignores reviews and unrelated identities', () => {
  expect(
    findContacts(
      '<div class="review">customer@some.test</div><script>user@some.test</script>',
    ).emails,
  ).toEqual([]);
  const item = {
    record: { name: 'Example Store LTD', primaryPhone: '+442012345678' },
  };
  expect(verifiedBusinessPage(item, '<h1>Example Store</h1>')).toBe(false);
  expect(
    verifiedBusinessPage(
      item,
      '<h1>Example Store</h1><a href="tel:02012345678">call</a>',
    ),
  ).toBe(true);
  expect(
    verifiedBusinessPage(
      item,
      '<h1>Other Store</h1><a href="tel:02012345678">call</a>',
    ),
  ).toBe(false);
});
it('prioritizes contact and avoids outbound and action URLs', () => {
  expect(
    internalLinks(
      '<a href="/shop"></a><a href="/contact?utm_source=test"></a><a href="https://unknown.test"></a><a href="/logout"></a>',
      'https://sample.test/',
    ),
  ).toEqual(['https://sample.test/contact', 'https://sample.test/shop']);
});
it('checks deeper links after finding a primary email', async () => {
  (lookup as jest.Mock).mockResolvedValue([{ address: '93.184.216.34' }]);
  const pages: Record<string, string> = {
    '/robots.txt': 'User-agent: *',
    '/': '<a href="/about">info@sample.test</a>',
    '/about': '<a href="/support">Help</a>',
    '/support': '<a href="/about">sales@sample.test</a>',
  };
  jest.spyOn(axios, 'get').mockImplementation(async (url) => ({
    data: pages[new URL(url).pathname],
    headers: { 'content-type': 'text/html' },
  }));
  const item: Item = {};
  await enrichSite('https://sample.test/', item, jest.fn());
  expect(item.record?.secondaryEmails).toEqual(['sales@sample.test']);
  expect(item.checks).toHaveLength(3);
});

it('filters navigation and deduplicates hours without removing contact evidence', () => {
  const item: Item = {
    record: {
      services: [
        'Book a Repair',
        'Repair Terms and Conditions',
        'Battery replacement',
      ],
      hours: ['Thursday (Holiday)10 AM', 'Thursday (Holiday) 10 AM'],
    },
  };
  tidySuggestions(item);
  expect(item.record?.services).toEqual(['Battery replacement']);
  expect(item.record?.hours).toEqual(['Thursday (Holiday) 10 AM']);
});
