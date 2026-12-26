import { describe, expect, test } from 'bun:test';
import { openDatabase } from '../src/server/db/index.js';
import { createFetchHandler } from '../src/server/index.js';
import { hashPassword } from '../src/server/services/auth.js';
import { seedAuth, seedUser } from './helpers/auth.js';

async function setup(options = {}) {
  const db = openDatabase(':memory:');
  const passwordHash = await hashPassword('test-passphrase-2026');
  const auth = seedAuth(db, { email: 'me@example.com', passwordHash });
  const fetch = createFetchHandler(db, options);
  const req = (method, path, payload, headers) => {
    const h = Object.assign({}, headers || {});
    if (payload !== undefined) h['content-type'] = 'application/json';
    return fetch(
      new Request('http://localhost' + path, {
        method,
        headers: h,
        body: payload === undefined ? undefined : typeof payload === 'string' ? payload : JSON.stringify(payload),
      })
    );
  };
  return { db, auth, req, fetch };
}

describe('request body limits and validation (021)', () => {
  test('Content-Length over the default 16 KiB limit returns 413 before verification', async () => {
    const { db, req } = await setup();
    const huge = JSON.stringify({
      email: 'me@example.com',
      password: 'x'.repeat(20_000),
    });
    const res = await req('POST', '/api/session/login', huge);
    expect(res.status).toBe(413);
    expect((await res.json()).error.code).toBe('PAYLOAD_TOO_LARGE');
    const row = db.query('SELECT * FROM users WHERE email = ?').get('me@example.com');
    expect(row.failed_login_attempts).toBe(0);
    expect(row.locked_until).toBeNull();
  });

  test('streamed body without Content-Length over the limit is 413 and handler keeps serving', async () => {
    const { fetch } = await setup();
    const chunk = new TextEncoder().encode('x'.repeat(1024));
    let sent = 0;
    const stream = new ReadableStream({
      pull(controller) {
        if (sent >= 20) {
          controller.close();
          return;
        }
        sent += 1;
        controller.enqueue(chunk);
      },
    });
    const res = await fetch(
      new Request('http://localhost/api/session/login', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: stream,
        duplex: 'half',
      })
    );
    expect(res.status).toBe(413);
    expect((await res.json()).error.code).toBe('PAYLOAD_TOO_LARGE');
    const after = await fetch(new Request('http://localhost/api/session'));
    expect(after.status).toBe(200);
  });

  test('Content-Type must be application/json (charset suffix allowed)', async () => {
    const { fetch } = await setup();
    const body = JSON.stringify({ email: 'me@example.com', password: 'test-passphrase-2026' });
    const wrong = await fetch(
      new Request('http://localhost/api/session/login', {
        method: 'POST',
        headers: { 'content-type': 'text/plain' },
        body,
      })
    );
    expect(wrong.status).toBe(415);
    expect((await wrong.json()).error.code).toBe('UNSUPPORTED_MEDIA_TYPE');

    const missing = await fetch(
      new Request('http://localhost/api/session/login', {
        method: 'POST',
        body,
      })
    );
    expect(missing.status).toBe(415);
    expect((await missing.json()).error.code).toBe('UNSUPPORTED_MEDIA_TYPE');

    const charset = await fetch(
      new Request('http://localhost/api/session/login', {
        method: 'POST',
        headers: { 'content-type': 'Application/JSON; charset=utf-8' },
        body,
      })
    );
    expect(charset.status).toBe(200);
  });

  test('empty body is handled as {} and malformed JSON is 400 MALFORMED_JSON', async () => {
    const { fetch } = await setup();
    const empty = await fetch(
      new Request('http://localhost/api/session/login', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: '',
      })
    );
    expect(empty.status).toBe(422);
    expect((await empty.json()).error.code).toBe('INVALID_EMAIL');

    const malformed = await fetch(
      new Request('http://localhost/api/session/login', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: '{bad',
      })
    );
    expect(malformed.status).toBe(400);
    expect((await malformed.json()).error.code).toBe('MALFORMED_JSON');
  });

  test('non-object JSON bodies return 422 INVALID_REQUEST for setup/login; verify keeps INVALID_PASSWORD', async () => {
    const { fetch, auth } = await setup();
    const shapes = ['null', '[]', '"x"', '42'];
    for (const shape of shapes) {
      const setupRes = await fetch(
        new Request('http://localhost/api/session/setup', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: shape,
        })
      );
      expect(setupRes.status, shape).toBe(422);
      const setupErr = (await setupRes.json()).error;
      expect(setupErr.code).toBe('INVALID_REQUEST');
      expect(setupErr.message).toBe('Request body must be a JSON object');

      const loginRes = await fetch(
        new Request('http://localhost/api/session/login', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: shape,
        })
      );
      expect(loginRes.status, shape).toBe(422);
      const loginErr = (await loginRes.json()).error;
      expect(loginErr.code).toBe('INVALID_REQUEST');
      expect(loginErr.message).toBe('Request body must be a JSON object');

      const verifyRes = await fetch(
        new Request('http://localhost/api/session/verify', {
          method: 'POST',
          headers: { 'content-type': 'application/json', cookie: auth.cookie },
          body: shape,
        })
      );
      expect(verifyRes.status, shape).toBe(422);
      expect((await verifyRes.json()).error.code).toBe('INVALID_PASSWORD');
    }
  });

  test('unknown thrown errors return generic 500 INTERNAL_ERROR without err.message', async () => {
    const db = openDatabase(':memory:');
    const fetch = createFetchHandler(db);
    db.close();
    const res = await fetch(new Request('http://localhost/api/session'));
    expect(res.status).toBe(500);
    const payload = await res.json();
    expect(payload.error).toEqual({
      code: 'INTERNAL_ERROR',
      message: 'Internal server error',
    });
    expect(JSON.stringify(payload)).not.toContain('closed');
    expect(JSON.stringify(payload)).not.toContain('Database');
  });

  test('malformed percent-encoding returns 404 (authenticated) / 401 (unauthenticated) and never 500', async () => {
    const { fetch, auth } = await setup();
    const unauth = await fetch(new Request('http://localhost/api/records/%E0%A4%A'));
    expect(unauth.status).toBe(401);
    expect((await unauth.json()).error.code).toBe('UNAUTHENTICATED');

    const authed = await fetch(
      new Request('http://localhost/api/records/%E0%A4%A', {
        headers: { cookie: auth.cookie },
      })
    );
    expect(authed.status).toBe(404);
    expect((await authed.json()).error.code).toBe('NOT_FOUND');

    const staticRes = await fetch(new Request('http://localhost/%ZZ'));
    expect(staticRes.status).toBe(404);
  });

  test('cookie tokens longer than 256 characters are treated as no session', async () => {
    const { fetch } = await setup();
    const res = await fetch(
      new Request('http://localhost/api/records', {
        headers: { cookie: 'buujai_session=' + 'a'.repeat(300) },
      })
    );
    expect(res.status).toBe(401);
    expect((await res.json()).error.code).toBe('UNAUTHENTICATED');
  });
});
