import { ContentExtractorService } from './content-extractor.service';

describe('ContentExtractorService', () => {
  const extractor = new ContentExtractorService();

  it('extracts company metadata, contacts, and JSON-LD from crawled HTML', () => {
    const bundle = extractor.extractFromPages(
      [
        {
          url: 'https://acme.example.com',
          finalUrl: 'https://acme.example.com',
          pageType: 'homepage',
          title: 'Acme Coffee Roasters | Specialty Coffee',
          httpStatus: 200,
          depth: 0,
          engineUsed: 'cheerio',
          byteLength: 400,
          contentHash: 'abc',
          textContent: 'Acme Coffee Roasters Contact us at hello@acme.example.com',
          html: `
            <html>
              <head>
                <meta property="og:site_name" content="Acme Coffee Roasters" />
                <meta name="description" content="Small-batch specialty coffee roaster." />
                <script type="application/ld+json">
                  {"@type":"LocalBusiness","name":"Acme Coffee Roasters","telephone":"+1 555 234 5678"}
                </script>
              </head>
              <body>
                <a href="mailto:hello@acme.example.com">Email</a>
                <a href="tel:+15552345678">Call</a>
              </body>
            </html>
          `,
        },
      ],
      [],
    );

    expect(bundle.companyName).toBe('Acme Coffee Roasters');
    expect(bundle.description).toBe('Small-batch specialty coffee roaster.');
    expect(bundle.emails.map((e) => e.value)).toContain('hello@acme.example.com');
    expect(bundle.phones.length).toBeGreaterThan(0);
    expect(bundle.fields.length).toBeGreaterThanOrEqual(3);
  });
});
