import { describe, expect, test } from 'bun:test';
import { openDatabase } from '../src/server/db/index.js';
import { createFetchHandler } from '../src/server/index.js';

function setup() {
  const db = openDatabase(':memory:');
  const fetch = createFetchHandler(db);
  /**
   * @param {string} method
   * @param {string} path
   * @param {unknown} [payload]
   * @param {Record<string,string>} [headers]
   */
  const req = (method, path, payload, headers) => {
    const h = Object.assign({}, headers || {});
    if (payload !== undefined) h['content-type'] = 'application/json';
    return fetch(
      new Request('http://localhost' + path, {
        method,
        headers: h,
        body: payload === undefined ? undefined : JSON.stringify(payload),
      })
    );
  };
  return { db, req, fetch };
}

async function body(res) {
  return res.status === 204 ? null : res.json();
}

function cookieFrom(res) {
  const header = res.headers.get('set-cookie');
  return header ? header.split(';')[0] : null;
}

async function setupAccount(req, email = 'me@example.com', password = 'password123') {
  const res = await req('POST', '/api/session/setup', { email, password });
  const payload = await body(res);
  return { res, cookie: cookieFrom(res), setCookie: res.headers.get('set-cookie'), data: payload.data };
}

describe('GET /api/session', () => {
  test('fresh database reports setupRequired with no user', async () => {
    const { req } = setup();
    const res = await req('GET', '/api/session');
    expect(res.status).toBe(200);
    const { data } = await body(res);
    expect(data.authenticated).toBe(false);
    expect(data.setupRequired).toBe(true);
    expect(data.user).toBeNull();
    expect(data.expiresAt).toBeNull();
  });

  test('with a valid cookie reports the user', async () => {
    const { req } = setup();
    const { cookie, data: setupData } = await setupAccount(req);
    const res = await req('GET', '/api/session', undefined, { cookie });
    const { data } = await body(res);
    expect(data.authenticated).toBe(true);
    expect(data.setupRequired).toBe(false);
    expect(data.user).toEqual(setupData.user);
    expect(data.expiresAt).toBe(setupData.expiresAt);
  });
});

describe('POST /api/session/setup', () => {
  test('creates the account and returns a session cookie', async () => {
    const { req } = setup();
    const res = await req('POST', '/api/session/setup', { email: 'me@example.com', password: 'password123' });
    expect(res.status).toBe(201);
    const setCookie = res.headers.get('set-cookie');
    expect(setCookie).toContain('HttpOnly');
    expect(setCookie).toContain('SameSite=Lax');
    expect(setCookie).toContain('Path=/');
    expect(setCookie).toMatch(/^buujai_session=[A-Za-z0-9_-]{43};/);

    const { data } = await body(res);
    expect(data.user.email).toBe('me@example.com');
    expect(typeof data.user.id).toBe('number');
    expect(typeof data.user.createdAt).toBe('string');
    expect(typeof data.expiresAt).toBe('string');
  });

  test('is closed after the first account exists', async () => {
    const { req } = setup();
    await setupAccount(req);
    const again = await req('POST', '/api/session/setup', { email: 'other@example.com', password: 'password123' });
    expect(again.status).toBe(409);
    expect((await body(again)).error.code).toBe('SETUP_CLOSED');
  });

  test('rejects a malformed email with INVALID_EMAIL', async () => {
    const { req } = setup();
    const res = await req('POST', '/api/session/setup', { email: 'not-an-email', password: 'password123' });
    expect(res.status).toBe(422);
    expect((await body(res)).error.code).toBe('INVALID_EMAIL');
  });

  test('rejects a 7-char password with INVALID_PASSWORD', async () => {
    const { req } = setup();
    const res = await req('POST', '/api/session/setup', { email: 'me@example.com', password: '1234567' });
    expect(res.status).toBe(422);
    expect((await body(res)).error.code).toBe('INVALID_PASSWORD');
  });

  test('backfills transactions.user_id for pre-existing rows', async () => {
    const { db, req } = setup();
    db.query(
      `INSERT INTO transactions (occurred_on, title, amount_minor, currency, fingerprint, source, created_at)
       VALUES ('2026-03-01', 'Old', -1000, 'EUR', 'fp-old', 'csv', ?)`
    ).run(new Date().toISOString());

    const { data } = await setupAccount(req);
    const row = db.query("SELECT user_id FROM transactions WHERE fingerprint = 'fp-old'").get();
    expect(row.user_id).toBe(data.user.id);
  });

  test('marks the cookie Secure only over HTTPS / X-Forwarded-Proto', async () => {
    const { req } = setup();
    const http = await req('POST', '/api/session/setup', { email: 'me@example.com', password: 'password123' });
    expect(http.headers.get('set-cookie')).not.toContain('Secure');

    const { req: httpsReq } = setup();
    const https = await httpsReq(
      'POST',
      '/api/session/setup',
      { email: 'me@example.com', password: 'password123' },
      { 'x-forwarded-proto': 'https' }
    );
    expect(https.headers.get('set-cookie')).toContain('Secure');
  });
});

describe('POST /api/session/login', () => {
  test('requires setup when there is no account', async () => {
    const { req } = setup();
    const res = await req('POST', '/api/session/login', { email: 'me@example.com', password: 'password123' });
    expect(res.status).toBe(409);
    expect((await body(res)).error.code).toBe('SETUP_REQUIRED');
  });

  test('logs in with the right password and keeps the previous session valid', async () => {
    const { req } = setup();
    const first = await setupAccount(req);

    const res = await req('POST', '/api/session/login', { email: 'me@example.com', password: 'password123' });
    expect(res.status).toBe(200);
    const secondCookie = cookieFrom(res);
    expect(secondCookie).not.toBe(first.cookie);

    expect((await req('GET', '/api/tags', undefined, { cookie: first.cookie })).status).toBe(200);
    expect((await req('GET', '/api/tags', undefined, { cookie: secondCookie })).status).toBe(200);
  });

  test('rejects a wrong password and an unknown email identically', async () => {
    const { req } = setup();
    await setupAccount(req);

    const wrongPassword = await req('POST', '/api/session/login', { email: 'me@example.com', password: 'wrong-password' });
    const unknownEmail = await req('POST', '/api/session/login', { email: 'nobody@example.com', password: 'password123' });

    expect(wrongPassword.status).toBe(401);
    expect(unknownEmail.status).toBe(401);
    const a = (await body(wrongPassword)).error;
    const b = (await body(unknownEmail)).error;
    expect(a.code).toBe('INVALID_CREDENTIALS');
    expect(b.code).toBe('INVALID_CREDENTIALS');
    expect(a.message).toBe(b.message);
  });

  test('normalises the email on login', async () => {
    const { req } = setup();
    await setupAccount(req, 'me@example.com', 'password123');
    const res = await req('POST', '/api/session/login', { email: ' ME@EXAMPLE.COM ', password: 'password123' });
    expect(res.status).toBe(200);
    const { data } = await body(res);
    expect(data.user.email).toBe('me@example.com');
  });
});

describe('POST /api/session/verify', () => {
  test('returns valid:true for the correct password and leaves the session working', async () => {
    const { db, req } = setup();
    const { cookie } = await setupAccount(req, 'me@example.com', 'password123');
    const before = db.query('SELECT COUNT(*) AS c FROM sessions').get().c;
    const res = await req('POST', '/api/session/verify', { password: 'password123' }, { cookie });
    expect(res.status).toBe(200);
    expect((await body(res)).data).toEqual({ valid: true });
    expect(res.headers.get('set-cookie')).toBeNull();
    expect(db.query('SELECT COUNT(*) AS c FROM sessions').get().c).toBe(before);
    const session = await req('GET', '/api/session', undefined, { cookie });
    expect((await body(session)).data.authenticated).toBe(true);
  });

  test('wrong password is 401 INVALID_PASSWORD (not UNAUTHENTICATED) and does not delete the session', async () => {
    const { db, req } = setup();
    const { cookie } = await setupAccount(req, 'me@example.com', 'password123');
    const before = db.query('SELECT COUNT(*) AS c FROM sessions').get().c;
    const res = await req('POST', '/api/session/verify', { password: 'wrong-password' }, { cookie });
    expect(res.status).toBe(401);
    const { error } = await body(res);
    expect(error.code).toBe('INVALID_PASSWORD');
    expect(error.code).not.toBe('UNAUTHENTICATED');
    expect(db.query('SELECT COUNT(*) AS c FROM sessions').get().c).toBe(before);
    const session = await req('GET', '/api/session', undefined, { cookie });
    expect((await body(session)).data.authenticated).toBe(true);
  });

  test('missing or invalid session is 401 UNAUTHENTICATED', async () => {
    const { req } = setup();
    await setupAccount(req, 'me@example.com', 'password123');
    const missing = await req('POST', '/api/session/verify', { password: 'password123' });
    expect(missing.status).toBe(401);
    expect((await body(missing)).error.code).toBe('UNAUTHENTICATED');
    const invalid = await req(
      'POST',
      '/api/session/verify',
      { password: 'password123' },
      { cookie: 'buujai_session=not-a-real-token' }
    );
    expect(invalid.status).toBe(401);
    expect((await body(invalid)).error.code).toBe('UNAUTHENTICATED');
  });

  test('invalid payloads return 422 INVALID_PASSWORD', async () => {
    const { req } = setup();
    const { cookie } = await setupAccount(req, 'me@example.com', 'password123');
    const payloads = [
      {},
      { password: '' },
      { password: 123 },
      { password: null },
      { password: 'password123', extra: true },
      { extra: true },
    ];
    for (const payload of payloads) {
      const res = await req('POST', '/api/session/verify', payload, { cookie });
      expect(res.status).toBe(422);
      expect((await body(res)).error.code).toBe('INVALID_PASSWORD');
    }
  });

  test('malformed JSON is 400 MALFORMED_JSON', async () => {
    const { fetch } = setup();
    const setupRes = await fetch(
      new Request('http://localhost/api/session/setup', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ email: 'me@example.com', password: 'password123' }),
      })
    );
    const cookie = cookieFrom(setupRes);
    const res = await fetch(
      new Request('http://localhost/api/session/verify', {
        method: 'POST',
        headers: { 'content-type': 'application/json', cookie },
        body: '{bad json',
      })
    );
    expect(res.status).toBe(400);
    expect((await res.json()).error.code).toBe('MALFORMED_JSON');
  });
});

describe('POST /api/session/logout', () => {
  test('deletes the session and clears the cookie', async () => {
    const { req } = setup();
    const { cookie } = await setupAccount(req);

    const res = await req('POST', '/api/session/logout', undefined, { cookie });
    expect(res.status).toBe(204);
    expect(res.headers.get('set-cookie')).toContain('Max-Age=0');

    const after = await req('GET', '/api/session', undefined, { cookie });
    expect((await body(after)).data.authenticated).toBe(false);
  });

  test('succeeds with no cookie', async () => {
    const { req } = setup();
    const res = await req('POST', '/api/session/logout');
    expect(res.status).toBe(204);
  });
});

describe('the session gate', () => {
  test('rejects API requests without a session with 401 UNAUTHENTICATED', async () => {
    const { req } = setup();
    const res = await req('GET', '/api/tags');
    expect(res.status).toBe(401);
    expect((await body(res)).error.code).toBe('UNAUTHENTICATED');
  });

  test('allows API requests with a valid session', async () => {
    const { req } = setup();
    const { cookie } = await setupAccount(req);
    const res = await req('GET', '/api/tags', undefined, { cookie });
    expect(res.status).toBe(200);
  });

  test('treats an expired session as unauthenticated', async () => {
    const { db, req } = setup();
    const { cookie } = await setupAccount(req);
    db.query("UPDATE sessions SET expires_at = '2000-01-01T00:00:00.000Z'").run();

    const res = await req('GET', '/api/tags', undefined, { cookie });
    expect(res.status).toBe(401);
    expect((await body(res)).error.code).toBe('UNAUTHENTICATED');
  });

  test('unknown /api path: 401 without a cookie, 404 with one', async () => {
    const { req } = setup();
    const unauth = await req('GET', '/api/does-not-exist');
    expect(unauth.status).toBe(401);
    expect((await body(unauth)).error.code).toBe('UNAUTHENTICATED');

    const { cookie } = await setupAccount(req);
    const auth = await req('GET', '/api/does-not-exist', undefined, { cookie });
    expect(auth.status).toBe(404);
  });

  test('static frontend is public', async () => {
    const { req } = setup();
    const res = await req('GET', '/');
    expect(res.status).toBe(200);
  });

  test('rejects a mismatched Origin on POST/PUT/DELETE, allows matching/absent', async () => {
    const { req } = setup();
    const { cookie } = await setupAccount(req);

    const tagRes = await req('POST', '/api/tags', { name: 'groceries' }, { cookie });
    const tagId = (await body(tagRes)).data.id;

    const evil = await req(
      'POST',
      '/api/tag-rules',
      { tagId, match: 'contains', pattern: 'REWE' },
      { cookie, origin: 'https://evil.example' }
    );
    expect(evil.status).toBe(403);
    expect((await body(evil)).error.code).toBe('FORBIDDEN_ORIGIN');

    const own = await req(
      'POST',
      '/api/tag-rules',
      { tagId, match: 'contains', pattern: 'REWE' },
      { cookie, origin: 'http://localhost' }
    );
    expect(own.status).toBe(201);
  });
});

describe('ownership on import commit', () => {
  test('sets transactions.user_id to the authenticated account', async () => {
    const { db, req } = setup();
    const { cookie, data } = await setupAccount(req);

    const created = await req(
      'POST',
      '/api/imports',
      { filename: 's.csv', content: 'date,title,amount\n2026-03-01,REWE,-42.10\n' },
      { cookie }
    );
    const importId = (await body(created)).data.importId;
    const committed = await req(
      'POST',
      `/api/imports/${importId}/commit`,
      { content: 'date,title,amount\n2026-03-01,REWE,-42.10\n', options: {} },
      { cookie }
    );
    expect(committed.status).toBe(200);

    const rows = db.query('SELECT user_id FROM transactions').all();
    expect(rows).toHaveLength(1);
    expect(rows[0].user_id).toBe(data.user.id);
  });
});
