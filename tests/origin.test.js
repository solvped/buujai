import { describe, expect, test } from 'bun:test';
import { effectiveRequestOrigin } from '../src/server/lib/origin.js';

function requestAt(url, headers) {
  return new Request(url, { headers: headers || {} });
}

describe('effectiveRequestOrigin', () => {
  test('uses the request URL origin when no forwarded headers are present', () => {
    const url = new URL('http://localhost/api/vault');
    expect(effectiveRequestOrigin(requestAt(url.href), url)).toBe('http://localhost');
  });

  test('honours X-Forwarded-Proto: https', () => {
    const url = new URL('http://app.fly.dev/api/vault');
    const request = requestAt(url.href, { 'x-forwarded-proto': 'https' });
    expect(effectiveRequestOrigin(request, url)).toBe('https://app.fly.dev');
  });

  test('uses the first comma-separated token of forwarded headers, trimmed and lowercased', () => {
    const url = new URL('http://internal:3000/api/vault');
    const request = requestAt(url.href, {
      'x-forwarded-proto': ' https , http ',
      'x-forwarded-host': ' app.example , internal ',
    });
    expect(effectiveRequestOrigin(request, url)).toBe('https://app.example');
  });

  test('normalizes default ports and ignores unknown forwarded protocols', () => {
    const url = new URL('http://internal:3000/api/vault');
    const httpsRequest = requestAt(url.href, {
      'x-forwarded-proto': 'https',
      'x-forwarded-host': 'app.example:443',
    });
    expect(effectiveRequestOrigin(httpsRequest, url)).toBe('https://app.example');

    const ftpRequest = requestAt(url.href, {
      'x-forwarded-proto': 'ftp',
      'x-forwarded-host': 'app.example',
    });
    expect(effectiveRequestOrigin(ftpRequest, url)).toBe('http://app.example');
  });

  test('falls back to url.origin when the forwarded host is unparseable', () => {
    const url = new URL('http://internal:3000/api/vault');
    const request = requestAt(url.href, {
      'x-forwarded-proto': 'https',
      'x-forwarded-host': 'bad host',
    });
    expect(() => effectiveRequestOrigin(request, url)).not.toThrow();
    expect(effectiveRequestOrigin(request, url)).toBe('http://internal:3000');
  });

  test('prefers X-Forwarded-Host, then Host, then url.host', () => {
    const url = new URL('http://urlhost.example:8080/api/vault');

    const forwarded = requestAt(url.href, {
      'x-forwarded-host': 'forwarded.example',
      host: 'host.example',
    });
    expect(effectiveRequestOrigin(forwarded, url)).toBe('http://forwarded.example');

    const hostOnly = requestAt(url.href, { host: 'host.example' });
    expect(effectiveRequestOrigin(hostOnly, url)).toBe('http://host.example');

    const bare = new Request(url.href);
    expect(effectiveRequestOrigin(bare, url)).toBe('http://urlhost.example:8080');
  });
});
