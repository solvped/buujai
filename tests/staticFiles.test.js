import { describe, expect, test } from 'bun:test';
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
    for (const path of ['/', '/index.html', '/js/main.js', '/changelog.json', '/does-not-exist.txt']) {
      const res = await fetch(path);
      expect(res.headers.get('cache-control'), path).toBe('no-cache');
    }
    const api = await fetch('/api/session');
    expect(api.headers.get('cache-control')).toBe('no-store');
    db.close();
  });
});
