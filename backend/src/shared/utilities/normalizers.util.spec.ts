import {
  extractCanonicalDomain,
  normalizeBusinessName,
  normalizeEmail,
  normalizePhoneDigits,
  tokenJaccardSimilarity,
} from './normalizers.util';

describe('Normalizers Utility', () => {
  it('normalizes business names by stripping legal suffixes', () => {
    expect(normalizeBusinessName('ABC Technologies Ltd.')).toBe('abc technologies');
    expect(normalizeBusinessName('ABC Technology Inc')).toBe('abc technology');
    expect(tokenJaccardSimilarity('ABC Technologies Ltd.', 'ABC Technologies')).toBe(1);
  });

  it('extracts canonical domain without www', () => {
    expect(extractCanonicalDomain('https://www.Example.COM/about')).toBe('example.com');
    expect(extractCanonicalDomain('not-a-url')).toBeNull();
  });

  it('validates and normalizes email and phone digits', () => {
    expect(normalizeEmail(' Info@Example.com ')).toBe('info@example.com');
    expect(normalizeEmail('invalid')).toBeNull();
    expect(normalizePhoneDigits('+880 1711-000111')).toBe('8801711000111');
  });
});
