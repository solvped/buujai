import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { openDatabase } from '../src/server/db/index.js';
import { createFetchHandler } from '../src/server/index.js';

const outside = fileURLToPath(new URL('../package.json', import.meta.url));

describe('static file serving stays inside src/client', () => {
  const handle = createFetchHandler(null);
  const get = (path) => handle(new Request('http://localhost' + path));

  for (const path of [
    `/file:${outside}`,
    `/file://${outside}`,
    `/file%3A${outside}`,
    `/FILE:${outside}`,
    '/%2e%2e%2f%2e%2e%2fpackage.json',
    '/%252e%252e%252f%252e%252e%252fpackage.json',
  ]) {
    test(`rejects ${path}`, async () => {
      expect((await get(path)).status).toBe(404);
    });
  }

  test('still serves the app', async () => {
    expect((await get('/')).status).toBe(200);
    expect((await get('/js/main.js')).status).toBe(200);
  });

  test('static responses carry Cache-Control: no-cache; API keeps no-store', async () => {
    const db = openDatabase(':memory:');
    const handle = createFetchHandler(db);
    const fetch = (path) => handle(new Request('http://localhost' + path));
    for (const path of ['/', '/index.html', '/js/main.js', '/CHANGELOG.md', '/does-not-exist.txt']) {
      const res = await fetch(path);
      expect(res.headers.get('cache-control'), path).toBe('no-cache');
    }
    const api = await fetch('/api/session');
    expect(api.headers.get('cache-control')).toBe('no-store');
    db.close();
  });

  test('serves the repository-root CHANGELOG.md via the explicit allowlisted GET/HEAD route', async () => {
    const db = openDatabase(':memory:');
    const handle = createFetchHandler(db);
    const expected = readFileSync(new URL('../CHANGELOG.md', import.meta.url), 'utf8');

    const res = await handle(new Request('http://localhost/CHANGELOG.md'));
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toBe('text/markdown; charset=utf-8');
    expect(res.headers.get('cache-control')).toBe('no-cache');
    expect(res.headers.get('content-security-policy')).toBeTruthy();
    expect(await res.text()).toBe(expected);

    const head = await handle(new Request('http://localhost/CHANGELOG.md', { method: 'HEAD' }));
    expect(head.status).toBe(200);
    expect(head.headers.get('content-type')).toBe('text/markdown; charset=utf-8');
    expect(head.headers.get('cache-control')).toBe('no-cache');
    expect(await head.text()).toBe('');

    const post = await handle(new Request('http://localhost/CHANGELOG.md', { method: 'POST' }));
    expect(post.status).toBe(405);
    db.close();
  });

  test('root files and traversal paths stay 404', async () => {
    const handle = createFetchHandler(null);
    const fetch = (path) => handle(new Request('http://localhost' + path));
    for (const path of [
      '/package.json',
      '/README.md',
      '/AGENTS.md',
      '/Dockerfile',
      '/LICENSE',
      '/src/server/index.js',
      '/%2e%2e%2fCHANGELOG.md',
      '/..%2fCHANGELOG.md',
      '/%252e%252e%252fCHANGELOG.md',
      '/%2e%2e%2f%2e%2e%2fpackage.json',
    ]) {
      const res = await fetch(path);
      expect(res.status, path).toBe(404);
    }
  });
});
