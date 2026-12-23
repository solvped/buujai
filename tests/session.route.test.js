import { describe, expect, test } from 'bun:test';
import { openDatabase } from '../src/server/db/index.js';
import { createFetchHandler } from '../src/server/index.js';

function setup() {
  const db = openDatabase(':memory:');
  const fetch = createFetchHandler(db);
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

const b64 = (bytes, fill) => Buffer.alloc(bytes, fill).toString('base64');
const validVault = () => ({
  version: 3,
  alg: 'AES-GCM',
  kdf: '2SKD-PBKDF2-SHA-256+HKDF-SHA-256',
  iterations: 650000,
  salt: b64(16, 1),
  iv: b64(12, 2),
  ciphertext: b64(48, 3),
});

describe('GET /api/session', () => {
  test('fresh database reports setupRequired with both vault flags false', async () => {
    const { req } = setup();
    const res = await req('GET', '/api/session');
    expect(res.status).toBe(200);
    expect(res.headers.get('cache-control')).toBe('no-store');
    const { data } = await body(res);
    expect(data.authenticated).toBe(false);
    expect(data.setupRequired).toBe(true);
    expect(data.user).toBeNull();
    expect(data.expiresAt).toBeNull();
    expect(data.vaultExists).toBe(false);
    expect(data.migrationRequired).toBe(false);
  });

  test('with a valid cookie reports the user and reflects vaultExists/migrationRequired', async () => {
    const { req } = setup();
    const { cookie, data: setupData } = await setupAccount(req);
    let res = await req('GET', '/api/session', undefined, { cookie });
    let { data } = await body(res);
    expect(data.authenticated).toBe(true);
    expect(data.setupRequired).toBe(false);
    expect(data.user).toEqual(setupData.user);
    expect(data.expiresAt).toBe(setupData.expiresAt);
    expect(data.vaultExists).toBe(false);
    expect(data.migrationRequired).toBe(false);

    await req('PUT', '/api/vault', validVault(), { cookie });
    res = await req('GET', '/api/session', undefined, { cookie });
    data = (await body(res)).data;
    expect(data.vaultExists).toBe(true);
    expect(data.migrationRequired).toBe(false);

    // Also present when unauthenticated (for the login Secret Key form).
    res = await req('GET', '/api/session');
    data = (await body(res)).data;
    expect(data.authenticated).toBe(false);
    expect(data.vaultExists).toBe(true);
    expect(data.migrationRequired).toBe(false);
  });

  test('includes forgotten:false normally and forgotten:true for a forgotten tombstone cookie', async () => {
    const { db, req } = setup();
    const { cookie, data } = await setupAccount(req);
    let res = await req('GET', '/api/session', undefined, { cookie });
    let payload = (await body(res)).data;
    expect(payload.authenticated).toBe(true);
    expect(payload.forgotten).toBe(false);
    res = await req('GET', '/api/session');
    payload = (await body(res)).data;
    expect(payload.authenticated).toBe(false);
    expect(payload.forgotten).toBe(false);

    const row = db.query('SELECT * FROM sessions WHERE user_id = ?').get(data.user.id);
    const now = new Date().toISOString();
    db.query('UPDATE sessions SET revoked_at = ?, revoked_forget = 1 WHERE id = ?').run(now, row.id);
    res = await req('GET', '/api/session', undefined, { cookie });
    payload = (await body(res)).data;
    expect(payload.authenticated).toBe(false);
    expect(payload.forgotten).toBe(true);
    expect(payload.user).toBeNull();
    expect(payload.expiresAt).toBeNull();
    expect(payload.setupRequired).toBe(false);
    expect(payload.vaultExists).toBe(false);
    expect(payload.migrationRequired).toBe(false);
  });

  test('flags reflect pending migration when setup is already complete', async () => {
    const { db, req } = setup();
    const { cookie } = await setupAccount(req);
    db.query("UPDATE app_meta SET value = 'pending' WHERE key = 'data_migration'").run();
    let res = await req('GET', '/api/session', undefined, { cookie });
    let data = (await body(res)).data;
    expect(data.migrationRequired).toBe(true);
    res = await req('GET', '/api/session');
    data = (await body(res)).data;
    expect(data.migrationRequired).toBe(true);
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

  test('rejects malformed email and short password', async () => {
    const { req } = setup();
    let res = await req('POST', '/api/session/setup', { email: 'not-an-email', password: 'password123' });
    expect(res.status).toBe(422);
    expect((await body(res)).error.code).toBe('INVALID_EMAIL');
    res = await req('POST', '/api/session/setup', { email: 'me@example.com', password: '1234567' });
    expect(res.status).toBe(422);
    expect((await body(res)).error.code).toBe('INVALID_PASSWORD');
  });

  test('backfills transactions.user_id when legacy tables still exist', async () => {
    const { db, req } = setup();
    db.run(
      `CREATE TABLE transactions (
        id INTEGER PRIMARY KEY AUTOINCREMENT, occurred_on TEXT NOT NULL, title TEXT NOT NULL,
        amount_minor INTEGER NOT NULL, currency TEXT NOT NULL, fingerprint TEXT NOT NULL,
        source TEXT NOT NULL DEFAULT 'csv', import_batch_id INTEGER, source_row INTEGER,
        user_id INTEGER, created_at TEXT NOT NULL
      )`
    );
    db.query(
      "INSERT INTO transactions (occurred_on, title, amount_minor, currency, fingerprint, source, created_at) VALUES ('2026-03-01', 'Old', -1000, 'EUR', 'fp-old', 'csv', ?)"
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
    expect((await req('GET', '/api/records', undefined, { cookie: first.cookie })).status).toBe(200);
    expect((await req('GET', '/api/records', undefined, { cookie: secondCookie })).status).toBe(200);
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
    expect((await body(res)).data.user.email).toBe('me@example.com');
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
  });

  test('wrong password is 401 INVALID_PASSWORD and does not delete the session', async () => {
    const { req } = setup();
    const { cookie } = await setupAccount(req, 'me@example.com', 'password123');
    const res = await req('POST', '/api/session/verify', { password: 'wrong-password' }, { cookie });
    expect(res.status).toBe(401);
    expect((await body(res)).error.code).toBe('INVALID_PASSWORD');
  });

  test('missing session is 401 UNAUTHENTICATED and bad payloads are 422 INVALID_PASSWORD', async () => {
    const { req } = setup();
    const { cookie } = await setupAccount(req, 'me@example.com', 'password123');
    let res = await req('POST', '/api/session/verify', { password: 'password123' });
    expect(res.status).toBe(401);
    expect((await body(res)).error.code).toBe('UNAUTHENTICATED');
    for (const payload of [{}, { password: '' }, { password: 123 }, { password: null }, { password: 'password123', extra: true }]) {
      res = await req('POST', '/api/session/verify', payload, { cookie });
      expect(res.status).toBe(422);
      expect((await body(res)).error.code).toBe('INVALID_PASSWORD');
    }
  });

  test('malformed JSON is 400 MALFORMED_JSON', async () => {
    const { req, fetch } = setup();
    const setupRes = await req('POST', '/api/session/setup', { email: 'me@example.com', password: 'password123' });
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
    const res = await req('GET', '/api/records');
    expect(res.status).toBe(401);
    expect((await body(res)).error.code).toBe('UNAUTHENTICATED');
  });

  test('allows API requests with a valid session', async () => {
    const { req } = setup();
    const { cookie } = await setupAccount(req);
    const res = await req('GET', '/api/records', undefined, { cookie });
    expect(res.status).toBe(200);
  });

  test('treats an expired session as unauthenticated', async () => {
    const { db, req } = setup();
    const { cookie } = await setupAccount(req);
    db.query("UPDATE sessions SET expires_at = '2000-01-01T00:00:00.000Z'").run();
    const res = await req('GET', '/api/records', undefined, { cookie });
    expect(res.status).toBe(401);
    expect((await body(res)).error.code).toBe('UNAUTHENTICATED');
  });

  test('unknown /api path: 401 without a cookie, 404 with one', async () => {
    const { req } = setup();
    const unauth = await req('GET', '/api/does-not-exist');
    expect(unauth.status).toBe(401);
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
    const evil = await req('PUT', '/api/vault', validVault(), { cookie, origin: 'https://evil.example' });
    expect(evil.status).toBe(403);
    expect((await body(evil)).error.code).toBe('FORBIDDEN_ORIGIN');
    const own = await req('PUT', '/api/vault', validVault(), { cookie, origin: 'http://localhost' });
    expect(own.status).toBe(200);
  });
});

describe('effective origin behind a trusted proxy (019)', () => {
  function forwarded(fetch, url, method, payload, headers) {
    const h = Object.assign({ 'x-forwarded-proto': 'https' }, headers || {});
    if (payload !== undefined) h['content-type'] = 'application/json';
    return fetch(
      new Request(url, {
        method,
        headers: h,
        body: payload === undefined ? undefined : JSON.stringify(payload),
      })
    );
  }

  const creds = { email: 'me@example.com', password: 'password123' };

  test('allows setup through the proxy when Origin matches the forwarded HTTPS origin', async () => {
    const { fetch } = setup();
    const res = await forwarded(fetch, 'http://app.example/api/session/setup', 'POST', creds, {
      origin: 'https://app.example',
      'x-forwarded-host': 'app.example',
    });
    expect(res.status).toBe(201);
    expect(res.headers.get('set-cookie')).toContain('Secure');
  });

  test('rejects an HTTP Origin on a forwarded HTTPS request', async () => {
    const { fetch } = setup();
    const res = await forwarded(fetch, 'http://app.example/api/session/setup', 'POST', creds, {
      origin: 'http://app.example',
      'x-forwarded-host': 'app.example',
    });
    expect(res.status).toBe(403);
    expect((await body(res)).error.code).toBe('FORBIDDEN_ORIGIN');
  });

  test('rejects evil and null Origins, accepts default-port HTTPS Origin', async () => {
    const { fetch } = setup();
    const evil = await forwarded(fetch, 'http://app.example/api/session/setup', 'POST', creds, {
      origin: 'https://evil.example',
      'x-forwarded-host': 'app.example',
    });
    expect(evil.status).toBe(403);
    expect((await body(evil)).error.code).toBe('FORBIDDEN_ORIGIN');

    const nullOrigin = await forwarded(fetch, 'http://app.example/api/session/setup', 'POST', creds, {
      origin: 'null',
      'x-forwarded-host': 'app.example',
    });
    expect(nullOrigin.status).toBe(403);
    expect((await body(nullOrigin)).error.code).toBe('FORBIDDEN_ORIGIN');

    const defaultPort = await forwarded(fetch, 'http://app.example/api/session/setup', 'POST', creds, {
      origin: 'https://app.example:443',
      'x-forwarded-host': 'app.example',
    });
    expect(defaultPort.status).toBe(201);
  });

  test('allows a forwarded HTTPS request with no Origin header and direct localhost Origin', async () => {
    const { fetch } = setup();
    const noOrigin = await forwarded(fetch, 'http://app.example/api/session/login', 'POST', creds, {
      'x-forwarded-host': 'app.example',
    });
    // No Origin => passes the origin check (409 SETUP_REQUIRED on a fresh db).
    expect(noOrigin.status).toBe(409);
    expect((await body(noOrigin)).error.code).toBe('SETUP_REQUIRED');

    const { req } = setup();
    const direct = await req('POST', '/api/session/setup', creds, { origin: 'http://localhost' });
    expect(direct.status).toBe(201);
  });

  test('login through the proxy succeeds with the forwarded HTTPS Origin', async () => {
    const { fetch } = setup();
    const setupRes = await forwarded(fetch, 'http://app.example/api/session/setup', 'POST', creds, {
      origin: 'https://app.example',
      'x-forwarded-host': 'app.example',
    });
    expect(setupRes.status).toBe(201);
    const loginRes = await forwarded(fetch, 'http://app.example/api/session/login', 'POST', creds, {
      origin: 'https://app.example',
      'x-forwarded-host': 'app.example',
    });
    expect(loginRes.status).toBe(200);
    expect(loginRes.headers.get('set-cookie')).toContain('Secure');
  });
});

describe('017 session inactivity & activity endpoint', () => {
  test('setup/login/GET session expose idleTimeoutMinutes', async () => {
    const { db, req } = setup();
    let res = await req('GET', '/api/session');
    expect((await body(res)).data.idleTimeoutMinutes).toBe(30);
    const setupRes = await req('POST', '/api/session/setup', { email: 'me@example.com', password: 'password123' });
    const setupData = (await setupRes.json()).data;
    expect(setupData.idleTimeoutMinutes).toBe(30);
    const cookie = cookieFrom(setupRes);
    res = await req('GET', '/api/session', undefined, { cookie });
    expect((await body(res)).data.idleTimeoutMinutes).toBe(30);

    db.query('UPDATE users SET idle_timeout_minutes = 60 WHERE email = ?').run('me@example.com');
    res = await req('GET', '/api/session', undefined, { cookie });
    expect((await body(res)).data.idleTimeoutMinutes).toBe(60);
    const loginRes = await req('POST', '/api/session/login', { email: 'me@example.com', password: 'password123' });
    expect((await body(loginRes)).data.idleTimeoutMinutes).toBe(60);

    db.query('UPDATE users SET idle_timeout_minutes = NULL WHERE email = ?').run('me@example.com');
    res = await req('GET', '/api/session', undefined, { cookie });
    expect((await body(res)).data.idleTimeoutMinutes).toBeNull();
    const loginNull = await req('POST', '/api/session/login', { email: 'me@example.com', password: 'password123' });
    expect((await body(loginNull)).data.idleTimeoutMinutes).toBeNull();
  });

  test('idle-expired sessions are rejected and deleted; Never disables idle expiry; GET /api/session reports unauthenticated', async () => {
    const { db, req } = setup();
    const { cookie, data } = await setupAccount(req);
    const row = db.query('SELECT * FROM sessions WHERE user_id = ?').get(data.user.id);
    const old = new Date(Date.now() - 31 * 60000).toISOString();
    db.query('UPDATE sessions SET last_seen_at = ? WHERE id = ?').run(old, row.id);
    let res = await req('GET', '/api/records', undefined, { cookie });
    expect(res.status).toBe(401);
    expect((await body(res)).error.code).toBe('UNAUTHENTICATED');
    expect(db.query('SELECT COUNT(*) AS c FROM sessions WHERE id = ?').get(row.id).c).toBe(0);

    // Create a fresh session for the same account.
    const login = await req('POST', '/api/session/login', { email: 'me@example.com', password: 'password123' });
    const cookie2 = cookieFrom(login);
    const sess = db.query('SELECT * FROM sessions ORDER BY id DESC LIMIT 1').get();
    db.query('UPDATE sessions SET last_seen_at = ? WHERE id = ?').run(old, sess.id);
    res = await req('GET', '/api/session', undefined, { cookie: cookie2 });
    expect(res.status).toBe(200);
    const payload = (await body(res)).data;
    expect(payload.authenticated).toBe(false);
    expect(payload.forgotten).toBe(false);
    expect(payload.user).toBeNull();
    expect(payload.expiresAt).toBeNull();
    expect(payload.idleTimeoutMinutes).toBe(30);
    expect(db.query('SELECT COUNT(*) AS c FROM sessions WHERE id = ?').get(sess.id).c).toBe(0);

    // Never: a very old last_seen_at stays valid.
    const login2 = await req('POST', '/api/session/login', { email: 'me@example.com', password: 'password123' });
    const cookie3 = cookieFrom(login2);
    db.query('UPDATE users SET idle_timeout_minutes = NULL WHERE email = ?').run('me@example.com');
    const sess3 = db.query('SELECT * FROM sessions ORDER BY id DESC LIMIT 1').get();
    db.query('UPDATE sessions SET last_seen_at = ? WHERE id = ?').run(
      new Date(Date.now() - 10 * 86400000).toISOString(),
      sess3.id
    );
    res = await req('GET', '/api/records', undefined, { cookie: cookie3 });
    expect(res.status).toBe(200);
  });

  test('POST /api/session/activity updates last_seen_at regardless of the 60 s throttle and cannot revive expired', async () => {
    const { db, req } = setup();
    const { cookie, data } = await setupAccount(req);
    const row = db.query('SELECT * FROM sessions WHERE user_id = ?').get(data.user.id);
    const old = new Date(Date.now() - 61 * 1000).toISOString();
    db.query('UPDATE sessions SET last_seen_at = ? WHERE id = ?').run(old, row.id);
    const res = await req('POST', '/api/session/activity', undefined, { cookie });
    expect(res.status).toBe(200);
    const payload = (await body(res)).data;
    expect(typeof payload.lastSeenAt).toBe('string');
    expect(Date.parse(payload.lastSeenAt)).toBeGreaterThan(Date.parse(old));
    expect(db.query('SELECT last_seen_at FROM sessions WHERE id = ?').get(row.id).last_seen_at).toBe(payload.lastSeenAt);

    // Already within the 60 s throttle: activity still writes a fresh value.
    const recent = new Date(Date.now() - 1000).toISOString();
    db.query('UPDATE sessions SET last_seen_at = ? WHERE id = ?').run(recent, row.id);
    const res2 = await req('POST', '/api/session/activity', undefined, { cookie });
    const payload2 = (await body(res2)).data;
    expect(payload2.lastSeenAt).not.toBe(recent);

    // Idle-expired request returns 401 and does not revive the session.
    const expiredAt = new Date(Date.now() - 31 * 60000).toISOString();
    db.query('UPDATE sessions SET last_seen_at = ? WHERE id = ?').run(expiredAt, row.id);
    const expired = await req('POST', '/api/session/activity', undefined, { cookie });
    expect(expired.status).toBe(401);
    expect((await body(expired)).error.code).toBe('UNAUTHENTICATED');
    expect(db.query('SELECT COUNT(*) AS c FROM sessions WHERE id = ?').get(row.id).c).toBe(0);

    // Origin check and auth requirement apply.
    const login = await req('POST', '/api/session/login', { email: 'me@example.com', password: 'password123' });
    const freshCookie = cookieFrom(login);
    const evil = await req('POST', '/api/session/activity', undefined, {
      cookie: freshCookie,
      origin: 'https://evil.example',
    });
    expect(evil.status).toBe(403);
    expect((await body(evil)).error.code).toBe('FORBIDDEN_ORIGIN');
    const noCookie = await req('POST', '/api/session/activity');
    expect(noCookie.status).toBe(401);
    expect((await body(noCookie)).error.code).toBe('UNAUTHENTICATED');
  });

  test('GET /api/session does not touch last_seen_at; GET /api/sessions touches throttled', async () => {
    const { db, req } = setup();
    const { cookie, data } = await setupAccount(req);
    const row = db.query('SELECT * FROM sessions WHERE user_id = ?').get(data.user.id);
    const old = new Date(Date.now() - 61 * 1000).toISOString();
    db.query('UPDATE sessions SET last_seen_at = ? WHERE id = ?').run(old, row.id);
    let res = await req('GET', '/api/session', undefined, { cookie });
    expect(res.status).toBe(200);
    expect(db.query('SELECT last_seen_at FROM sessions WHERE id = ?').get(row.id).last_seen_at).toBe(old);

    res = await req('GET', '/api/sessions', undefined, { cookie });
    expect(res.status).toBe(200);
    const touched = db.query('SELECT last_seen_at FROM sessions WHERE id = ?').get(row.id).last_seen_at;
    expect(touched).not.toBe(old);
    expect(Date.parse(touched)).toBeGreaterThan(Date.parse(old));
  });
});
