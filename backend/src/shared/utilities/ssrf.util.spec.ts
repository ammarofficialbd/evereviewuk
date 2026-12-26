import {
  assertPublicRoutableUrl,
  isPrivateOrReservedIp,
} from './ssrf.util';

describe('SSRF Utility', () => {
  it('blocks private IPv4 and cloud metadata addresses', () => {
    expect(isPrivateOrReservedIp('127.0.0.1')).toBe(true);
    expect(isPrivateOrReservedIp('10.0.0.1')).toBe(true);
    expect(isPrivateOrReservedIp('172.16.0.5')).toBe(true);
    expect(isPrivateOrReservedIp('192.168.1.10')).toBe(true);
    expect(isPrivateOrReservedIp('169.254.169.254')).toBe(true);
    expect(isPrivateOrReservedIp('::1')).toBe(true);
    expect(isPrivateOrReservedIp('8.8.8.8')).toBe(false);
  });

  it('rejects localhost, internal hosts, credentials, and non-http protocols', async () => {
    await expect(assertPublicRoutableUrl('http://localhost:3000')).rejects.toThrow();
    await expect(assertPublicRoutableUrl('http://127.0.0.1:8080/admin')).rejects.toThrow();
    await expect(assertPublicRoutableUrl('http://169.254.169.254/latest/meta-data')).rejects.toThrow();
    await expect(assertPublicRoutableUrl('http://metadata.google.internal')).rejects.toThrow();
    await expect(assertPublicRoutableUrl('ftp://example.com/file')).rejects.toThrow();
    await expect(assertPublicRoutableUrl('https://user:pass@example.com')).rejects.toThrow();
  });

  it('accepts public IP literals', async () => {
    const parsed = await assertPublicRoutableUrl('https://8.8.8.8/test');
    expect(parsed.hostname).toBe('8.8.8.8');
  });
});
