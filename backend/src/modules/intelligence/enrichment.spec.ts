import { parsePage, businessData } from './enrichment';
import { fields } from './sources';
it('collects first-party business data, images and published staff roles', () => {
  const { values, subpages } = parsePage(
    `<meta name="description" content="A tea shop">
 <script type="application/ld+json">{"@type":"LocalBusiness","employee":[{"name":"Sample Staff","jobTitle":"Manager"}],"openingHours":["Monday 10:00-17:00"]}</script>
 <a href="/contact">Contact</a><a href="/services/repair">Repair</a>
 <a href="https://www.instagram.com/test/">Instagram</a>
 <a href="https://example.net/contact">External</a>
 <main><img src="/product.jpg"></main>`,
    'https://example.org/',
  );
  expect(subpages).toContain('https://example.org/contact');
  expect(subpages).not.toContain('https://example.net/contact');
  expect(values.people).toEqual(['Sample Staff | Manager']);
  expect(values.photos).toEqual(['https://example.org/product.jpg']);
  expect(values.socials).toEqual(['https://www.instagram.com/test/']);
  expect(values.services).toEqual(['Repair']);
  expect(values.hours).toEqual(['Monday 10:00-17:00']);
});
it('keeps approved fields and creates normalized subrecords', () => {
  const data = businessData(
    fields.parse({
      name: 'Business',
      category: 'Retail',
      website: 'https://example.org',
      country: 'UK',
      city: 'London',
      primaryPhone: '+44 20 1234 5678',
      primaryEmail: 'Sales@example.org',
      address: 'Example Road',
      socials: ['https://www.linkedin.com/company/example'],
      people: ['Sample | Director'],
      description: 'long '.repeat(100),
    }),
  );
  expect(data.contacts.create).toHaveLength(2);
  expect(data.socials.create[0].platform).toEqual('LINKEDIN');
  expect(data.people.create[0].designation).toEqual('Director');
  expect(data.locations.create[0].city).toEqual('London');
});
