import { describe, expect, test } from 'bun:test';
import { openDatabase } from '../src/server/db/index.js';
import { createFetchHandler } from '../src/server/index.js';

const SECURITY_HEADERS = [
  'content-security-policy',
  'x-content-type-options',
  'x-frame-options',
  'referrer-policy',
  'permissions-policy',
  'cross-origin-opener-policy',
  'cross-origin-resource-policy',
];

function assertSecurityHeaders(res) {
  expect(res.headers.get('content-security-policy')).toBeTruthy();
  expect(res.headers.get('x-content-type-options')).toBe('nosniff');
  expect(res.headers.get('x-frame-options')).toBe('DENY');
  expect(res.headers.get('referrer-policy')).toBe('no-referrer');
  expect(res.headers.get('permissions-policy')).toBe(
    'camera=(), microphone=(), geolocation=(), payment=(), usb=()'
  );
  expect(res.headers.get('cross-origin-opener-policy')).toBe('same-origin');
  expect(res.headers.get('cross-origin-resource-policy')).toBe('same-origin');
}

describe('security headers on every response (021)', () => {
  test('API, static, 404, unauthenticated, forbidden origin and 500 responses carry all headers', async () => {
    const db = openDatabase(':memory:');
    const fetch = createFetchHandler(db);
    const responses = [
      await fetch(new Request('http://localhost/api/session')),
      await fetch(new Request('http://localhost/index.html')),
      await fetch(new Request('http://localhost/does-not-exist.txt')),
      await fetch(new Request('http://localhost/api/records')),
      await fetch(
        new Request('http://localhost/api/session/login', {
          method: 'POST',
          headers: { 'content-type': 'application/json', origin: 'https://evil.example' },
          body: '{}',
        })
      ),
    ];
    db.close();
    responses.push(await fetch(new Request('http://localhost/api/session')));
    expect(responses[4].status).toBe(403);
    expect(responses[5].status).toBe(500);
    for (const res of responses) {
      assertSecurityHeaders(res);
      expect(res.headers.get('strict-transport-security')).toBeNull();
    }
  });

  test('CSP contains the required directives and no unsafe-inline script or wildcard', async () => {
    const db = openDatabase(':memory:');
    const fetch = createFetchHandler(db);
    const res = await fetch(new Request('http://localhost/index.html'));
    const csp = res.headers.get('content-security-policy');
    for (const directive of [
      "default-src 'self'",
      "script-src 'self' 'unsafe-eval'",
      "style-src 'self' 'unsafe-inline'",
      "img-src 'self' data:",
      "font-src 'self'",
      "connect-src 'self'",
      "object-src 'none'",
      "frame-src 'none'",
      "frame-ancestors 'none'",
      "base-uri 'none'",
      "form-action 'self'",
      "media-src 'none'",
      "worker-src 'none'",
    ]) {
      expect(csp).toContain(directive);
    }
    expect(csp).not.toMatch(/script-src[^;]*'unsafe-inline'/);
    expect(csp).not.toContain('*');
  });

  test('HSTS is present for HTTPS (direct or trusted X-Forwarded-Proto) and absent over plain HTTP', async () => {
    const plainDb = openDatabase(':memory:');
    const plainFetch = createFetchHandler(plainDb);
    const plain = await plainFetch(new Request('http://localhost/api/session'));
    expect(plain.headers.get('strict-transport-security')).toBeNull();

    const forwardedUntrusted = await plainFetch(
      new Request('http://localhost/api/session', { headers: { 'x-forwarded-proto': 'https' } })
    );
    expect(forwardedUntrusted.headers.get('strict-transport-security')).toBeNull();

    const proxyDb = openDatabase(':memory:');
    const proxyFetch = createFetchHandler(proxyDb, { trustProxy: true });
    const forwarded = await proxyFetch(
      new Request('http://localhost/api/session', { headers: { 'x-forwarded-proto': 'https' } })
    );
    expect(forwarded.headers.get('strict-transport-security')).toBe(
      'max-age=31536000; includeSubDomains'
    );

    const directDb = openDatabase(':memory:');
    const directFetch = createFetchHandler(directDb);
    const direct = await directFetch(new Request('https://localhost/api/session'));
    expect(direct.headers.get('strict-transport-security')).toBe(
      'max-age=31536000; includeSubDomains'
    );
  });

  test('index.html has no inline scripts and loads the external boot scripts', async () => {
    const db = openDatabase(':memory:');
    const fetch = createFetchHandler(db);
    const res = await fetch(new Request('http://localhost/index.html'));
    expect(res.status).toBe(200);
    const html = await res.text();
    expect(html).not.toMatch(/<script(?![^>]*\bsrc\s*=)[^>]*>/i);
    expect(html).toContain('src="/js/boot-theme.js"');
    expect(html).toContain('src="/js/boot-require.js"');
    expect(html).toContain('src="/vendor/require.js"');
    for (const path of ['/js/boot-theme.js', '/js/boot-require.js']) {
      const fileRes = await fetch(new Request('http://localhost' + path));
      expect(fileRes.status).toBe(200);
    }
  });
});
