import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { openDatabase } from '../src/server/db/index.js';
import { createFetchHandler } from '../src/server/index.js';
import { hashPassword } from '../src/server/services/auth.js';
import { seedAuth, seedUser, seedInvite } from './helpers/auth.js';
import {
  REQUEST_LIMIT_CLIENT_CAPACITY,
  REQUEST_LIMIT_CLIENT_REFILL_PER_SEC,
  REQUEST_LIMIT_GLOBAL_CAPACITY,
  REQUEST_LIMIT_GLOBAL_REFILL_PER_SEC,
} from '../src/server/lib/rate-limit.js';

function setup(options = {}) {
  const db = openDatabase(':memory:');
  const fetch = createFetchHandler(db, options);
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
  req.db = db;
  return { db, req, fetch };
}

async function body(res) {
  return res.status === 204 ? null : res.json();
}

function cookieFrom(res) {
  const header = res.headers.get('set-cookie');
  return header ? header.split(';')[0] : null;
}

async function setupAccount(req, email = 'me@example.com', password = 'test-passphrase-2026') {
  const invite = seedInvite(req.db, { email });
  const res = await req('POST', '/api/session/setup', { email, password, invite });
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
    expect(data.authMode).toBeNull();
    expect(data.version).toBe(JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')).version);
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
    expect(data.version).toBe(JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')).version);

    await req('PUT', '/api/vault', validVault(), { cookie });
    res = await req('GET', '/api/session', undefined, { cookie });
    data = (await body(res)).data;
    expect(data.vaultExists).toBe(true);
    expect(data.migrationRequired).toBe(false);

    // Unauthenticated requests never expose another account's flags.
    res = await req('GET', '/api/session');
    data = (await body(res)).data;
    expect(data.authenticated).toBe(false);
    expect(data.vaultExists).toBe(false);
    expect(data.migrationRequired).toBe(false);
    expect(data.authMode).toBeNull();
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
    expect(data.authenticated).toBe(false);
    expect(data.migrationRequired).toBe(false);
    expect(data.vaultExists).toBe(false);
  });
});

describe('POST /api/session/setup', () => {
  test('creates the account and returns a session cookie', async () => {
    const { db, req } = setup();
    const invite = seedInvite(db, { email: 'me@example.com' });
    const res = await req('POST', '/api/session/setup', { email: 'me@example.com', password: 'test-passphrase-2026', invite });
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

  test('creates additional accounts with their own invites', async () => {
    const { db, req } = setup();
    const first = await setupAccount(req);
    const invite = seedInvite(db, { email: 'other@example.com' });
    const again = await req('POST', '/api/session/setup', { email: 'other@example.com', password: 'test-passphrase-2026', invite });
    expect(again.status).toBe(201);
    expect((await body(again)).data.user.id).not.toBe(first.data.user.id);
  });

  test('rejects malformed email and short password', async () => {
    const { req } = setup();
    let res = await req('POST', '/api/session/setup', { email: 'not-an-email', password: 'test-passphrase-2026' });
    expect(res.status).toBe(422);
    expect((await body(res)).error.code).toBe('INVALID_EMAIL');
    res = await req('POST', '/api/session/setup', { email: 'me@example.com', password: '1234567' });
    expect(res.status).toBe(422);
    expect((await body(res)).error.code).toBe('INVALID_PASSWORD');
  });

  test('enforces the 15-200 code point password policy and blocklist', async () => {
    const { db, req } = setup();
    let res = await req('POST', '/api/session/setup', { email: 'me@example.com', password: 'a'.repeat(14) });
    expect(res.status).toBe(422);
    expect((await body(res)).error).toEqual({
      code: 'INVALID_PASSWORD',
      message: 'Password must be between 15 and 200 characters',
    });
    res = await req('POST', '/api/session/setup', { email: 'me@example.com', password: 'passwordpassword' });
    expect(res.status).toBe(422);
    expect((await body(res)).error).toEqual({
      code: 'PASSWORD_BLOCKED',
      message: 'This password is too common or easy to guess. Choose a different password.',
    });
    res = await req('POST', '/api/session/setup', { email: 'me@example.com', password: 'a'.repeat(201) });
    expect(res.status).toBe(422);
    expect((await body(res)).error.code).toBe('INVALID_PASSWORD');
    res = await req('POST', '/api/session/setup', {
      email: 'aliceandbob@example.com',
      password: 'aliceandbobaliceandbob',
    });
    expect(res.status).toBe(422);
    expect((await body(res)).error.code).toBe('PASSWORD_BLOCKED');
    let invite = seedInvite(db, { email: 'me@example.com' });
    res = await req('POST', '/api/session/setup', {
      email: 'me@example.com',
      password: 'a'.repeat(15),
      invite,
    });
    expect(res.status).toBe(201);
  });

  test('accepts 15 and 200 code point passwords and rejects 14 emoji', async () => {
    const emoji14 = '😀'.repeat(14);
    expect(emoji14.length).toBe(28);
    const { db, req } = setup();
    let res = await req('POST', '/api/session/setup', { email: 'me@example.com', password: emoji14 });
    expect(res.status).toBe(422);
    expect((await body(res)).error.code).toBe('INVALID_PASSWORD');
    let invite = seedInvite(db, { email: 'me@example.com' });
    res = await req('POST', '/api/session/setup', { email: 'me@example.com', password: '😀'.repeat(15), invite });
    expect(res.status).toBe(201);
    const { db: db200, req: req200 } = setup();
    invite = seedInvite(db200, { email: 'me@example.com' });
    res = await req200('POST', '/api/session/setup', { email: 'me@example.com', password: 'b'.repeat(200), invite });
    expect(res.status).toBe(201);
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

  test('marks the cookie Secure only over HTTPS / X-Forwarded-Proto with trustProxy', async () => {
    const { db, req } = setup();
    const http = await req('POST', '/api/session/setup', {
      email: 'me@example.com',
      password: 'test-passphrase-2026',
      invite: seedInvite(db, { email: 'me@example.com' }),
    });
    expect(http.headers.get('set-cookie')).not.toContain('Secure');
    const { db: untrustedDb, req: untrustedReq } = setup();
    const untrusted = await untrustedReq(
      'POST',
      '/api/session/setup',
      { email: 'me@example.com', password: 'test-passphrase-2026', invite: seedInvite(untrustedDb, { email: 'me@example.com' }) },
      { 'x-forwarded-proto': 'https' }
    );
    expect(untrusted.headers.get('set-cookie')).not.toContain('Secure');
    const { db: httpsDb, req: httpsReq } = setup({ trustProxy: true });
    const https = await httpsReq(
      'POST',
      '/api/session/setup',
      { email: 'me@example.com', password: 'test-passphrase-2026', invite: seedInvite(httpsDb, { email: 'me@example.com' }) },
      { 'x-forwarded-proto': 'https' }
    );
    expect(https.headers.get('set-cookie')).toContain('Secure');
    const { db: directDb, fetch: directFetch } = setup();
    const direct = await directFetch(
      new Request('https://localhost/api/session/setup', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ email: 'me@example.com', password: 'test-passphrase-2026', invite: seedInvite(directDb, { email: 'me@example.com' }) }),
      })
    );
    expect(direct.headers.get('set-cookie')).toContain('Secure');
  });
});

describe('POST /api/session/login', () => {
  test('returns generic invalid credentials when there is no account', async () => {
    const { req } = setup();
    const res = await req('POST', '/api/session/login', { email: 'me@example.com', password: 'test-passphrase-2026' });
    expect(res.status).toBe(401);
    expect((await body(res)).error).toEqual({
      code: 'INVALID_CREDENTIALS',
      message: 'Invalid email or password',
    });
  });

  test('logs in with the right password and keeps the previous session valid', async () => {
    const { req } = setup();
    const first = await setupAccount(req);
    const res = await req('POST', '/api/session/login', { email: 'me@example.com', password: 'test-passphrase-2026' });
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
    const unknownEmail = await req('POST', '/api/session/login', { email: 'nobody@example.com', password: 'test-passphrase-2026' });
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
    await setupAccount(req, 'me@example.com', 'test-passphrase-2026');
    const res = await req('POST', '/api/session/login', { email: ' ME@EXAMPLE.COM ', password: 'test-passphrase-2026' });
    expect(res.status).toBe(200);
    expect((await body(res)).data.user.email).toBe('me@example.com');
  });
});

describe('POST /api/session/verify', () => {
  test('returns valid:true for the correct password and leaves the session working', async () => {
    const { db, req } = setup();
    const { cookie } = await setupAccount(req, 'me@example.com', 'test-passphrase-2026');
    const before = db.query('SELECT COUNT(*) AS c FROM sessions').get().c;
    const res = await req('POST', '/api/session/verify', { password: 'test-passphrase-2026' }, { cookie });
    expect(res.status).toBe(200);
    expect((await body(res)).data).toEqual({ valid: true });
    expect(res.headers.get('set-cookie')).toBeNull();
    expect(db.query('SELECT COUNT(*) AS c FROM sessions').get().c).toBe(before);
  });

  test('wrong password is 401 INVALID_PASSWORD and does not delete the session', async () => {
    const { req } = setup();
    const { cookie } = await setupAccount(req, 'me@example.com', 'test-passphrase-2026');
    const res = await req('POST', '/api/session/verify', { password: 'wrong-password' }, { cookie });
    expect(res.status).toBe(401);
    expect((await body(res)).error.code).toBe('INVALID_PASSWORD');
  });

  test('missing session is 401 UNAUTHENTICATED and bad payloads are 422 INVALID_PASSWORD', async () => {
    const { req } = setup();
    const { cookie } = await setupAccount(req, 'me@example.com', 'test-passphrase-2026');
    let res = await req('POST', '/api/session/verify', { password: 'test-passphrase-2026' });
    expect(res.status).toBe(401);
    expect((await body(res)).error.code).toBe('UNAUTHENTICATED');
    for (const payload of [{}, { password: '' }, { password: 123 }, { password: null }, { password: 'test-passphrase-2026', extra: true }]) {
      res = await req('POST', '/api/session/verify', payload, { cookie });
      expect(res.status).toBe(422);
      expect((await body(res)).error.code).toBe('INVALID_PASSWORD');
    }
  });

  test('malformed JSON is 400 MALFORMED_JSON', async () => {
    const { db, req, fetch } = setup();
    const invite = seedInvite(db, { email: 'me@example.com' });
    const setupRes = await req('POST', '/api/session/setup', { email: 'me@example.com', password: 'test-passphrase-2026', invite });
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

describe('effective origin behind a trusted proxy (019/021)', () => {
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

  const creds = { email: 'me@example.com', password: 'test-passphrase-2026' };

  test('allows setup through the proxy when Origin matches the forwarded HTTPS origin', async () => {
    const { db, fetch } = setup({ trustProxy: true });
    const res = await forwarded(fetch, 'http://app.example/api/session/setup', 'POST', { ...creds, invite: seedInvite(db, { email: creds.email }) }, {
      origin: 'https://app.example',
      'x-forwarded-host': 'app.example',
    });
    expect(res.status).toBe(201);
    expect(res.headers.get('set-cookie')).toContain('Secure');
  });

  test('rejects an HTTP Origin on a forwarded HTTPS request', async () => {
    const { db, fetch } = setup({ trustProxy: true });
    const res = await forwarded(fetch, 'http://app.example/api/session/setup', 'POST', { ...creds, invite: seedInvite(db, { email: creds.email }) }, {
      origin: 'http://app.example',
      'x-forwarded-host': 'app.example',
    });
    expect(res.status).toBe(403);
    expect((await body(res)).error.code).toBe('FORBIDDEN_ORIGIN');
  });

  test('rejects evil and null Origins, accepts default-port HTTPS Origin', async () => {
    const { db, fetch } = setup({ trustProxy: true });
    const evil = await forwarded(fetch, 'http://app.example/api/session/setup', 'POST', { ...creds, invite: seedInvite(db, { email: creds.email }) }, {
      origin: 'https://evil.example',
      'x-forwarded-host': 'app.example',
    });
    expect(evil.status).toBe(403);
    expect((await body(evil)).error.code).toBe('FORBIDDEN_ORIGIN');

    const nullOrigin = await forwarded(fetch, 'http://app.example/api/session/setup', 'POST', { ...creds, invite: seedInvite(db, { email: creds.email }) }, {
      origin: 'null',
      'x-forwarded-host': 'app.example',
    });
    expect(nullOrigin.status).toBe(403);
    expect((await body(nullOrigin)).error.code).toBe('FORBIDDEN_ORIGIN');

    const defaultPort = await forwarded(fetch, 'http://app.example/api/session/setup', 'POST', { ...creds, invite: seedInvite(db, { email: creds.email }) }, {
      origin: 'https://app.example:443',
      'x-forwarded-host': 'app.example',
    });
    expect(defaultPort.status).toBe(201);
  });

  test('allows a forwarded HTTPS request with no Origin header and direct localhost Origin', async () => {
    const { fetch } = setup({ trustProxy: true });
    const noOrigin = await forwarded(fetch, 'http://app.example/api/session/login', 'POST', creds, {
      'x-forwarded-host': 'app.example',
    });
    // No Origin => passes the origin check (generic 401 on a fresh db).
    expect(noOrigin.status).toBe(401);
    expect((await body(noOrigin)).error).toEqual({
      code: 'INVALID_CREDENTIALS',
      message: 'Invalid email or password',
    });

    const { db: directDb, req } = setup({ trustProxy: true });
    const direct = await req(
      'POST',
      '/api/session/setup',
      { ...creds, invite: seedInvite(directDb, { email: creds.email }) },
      { origin: 'http://localhost' }
    );
    expect(direct.status).toBe(201);
  });

  test('login through the proxy succeeds with the forwarded HTTPS Origin', async () => {
    const { db, fetch } = setup({ trustProxy: true });
    const setupRes = await forwarded(fetch, 'http://app.example/api/session/setup', 'POST', { ...creds, invite: seedInvite(db, { email: creds.email }) }, {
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

  test('ignores forwarded headers when trustProxy is false (default handler)', async () => {
    const { db, fetch, req } = setup();
    const res = await forwarded(fetch, 'http://app.example/api/session/setup', 'POST', { ...creds, invite: seedInvite(db, { email: creds.email }) }, {
      origin: 'https://app.example',
      'x-forwarded-host': 'app.example',
    });
    expect(res.status).toBe(403);
    expect((await body(res)).error.code).toBe('FORBIDDEN_ORIGIN');
    const setupRes = await req(
      'POST',
      '/api/session/setup',
      { ...creds, invite: seedInvite(db, { email: creds.email }) },
      { origin: 'http://localhost', 'x-forwarded-proto': 'https', 'x-forwarded-host': 'evil.example' }
    );
    expect(setupRes.status).toBe(201);
    expect(setupRes.headers.get('set-cookie')).not.toContain('Secure');
  });

  test('Sec-Fetch-Site must be same-origin or none on state-changing API requests', async () => {
    const { db, req } = setup();
    const setupRes = await req('POST', '/api/session/setup', { ...creds, invite: seedInvite(db, { email: creds.email }) }, {
      origin: 'http://localhost',
      'sec-fetch-site': 'same-origin',
    });
    expect(setupRes.status).toBe(201);
    const cookie = cookieFrom(setupRes);
    for (const site of ['cross-site', 'same-site']) {
      for (const extra of [{ origin: 'http://localhost' }, {}]) {
        const res = await req(
          'POST',
          '/api/account/idle-timeout',
          { minutes: 30 },
          Object.assign({ cookie, 'sec-fetch-site': site }, extra)
        );
        expect(res.status).toBe(403);
        expect((await body(res)).error.code).toBe('FORBIDDEN_ORIGIN');
      }
    }
    for (const site of ['same-origin', 'none']) {
      const res = await req(
        'PUT',
        '/api/account/idle-timeout',
        { minutes: 30 },
        { cookie, origin: 'http://localhost', 'sec-fetch-site': site }
      );
      expect(res.status).toBe(200);
    }
    const noSite = await req('GET', '/api/session');
    expect(noSite.status).toBe(200);
  });
});

describe('017 session inactivity & activity endpoint', () => {
  test('setup/login/GET session expose idleTimeoutMinutes', async () => {
    const { db, req } = setup();
    let res = await req('GET', '/api/session');
    expect((await body(res)).data.idleTimeoutMinutes).toBe(30);
    const invite = seedInvite(db, { email: 'me@example.com' });
    const setupRes = await req('POST', '/api/session/setup', { email: 'me@example.com', password: 'test-passphrase-2026', invite });
    const setupData = (await setupRes.json()).data;
    expect(setupData.idleTimeoutMinutes).toBe(30);
    const cookie = cookieFrom(setupRes);
    res = await req('GET', '/api/session', undefined, { cookie });
    expect((await body(res)).data.idleTimeoutMinutes).toBe(30);

    db.query('UPDATE users SET idle_timeout_minutes = 60 WHERE email = ?').run('me@example.com');
    res = await req('GET', '/api/session', undefined, { cookie });
    expect((await body(res)).data.idleTimeoutMinutes).toBe(60);
    const loginRes = await req('POST', '/api/session/login', { email: 'me@example.com', password: 'test-passphrase-2026' });
    expect((await body(loginRes)).data.idleTimeoutMinutes).toBe(60);

    db.query('UPDATE users SET idle_timeout_minutes = NULL WHERE email = ?').run('me@example.com');
    res = await req('GET', '/api/session', undefined, { cookie });
    expect((await body(res)).data.idleTimeoutMinutes).toBeNull();
    const loginNull = await req('POST', '/api/session/login', { email: 'me@example.com', password: 'test-passphrase-2026' });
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
    const login = await req('POST', '/api/session/login', { email: 'me@example.com', password: 'test-passphrase-2026' });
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
    const login2 = await req('POST', '/api/session/login', { email: 'me@example.com', password: 'test-passphrase-2026' });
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
    const login = await req('POST', '/api/session/login', { email: 'me@example.com', password: 'test-passphrase-2026' });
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

  test('pre-existing account with a short password can still log in', async () => {
    const { db, req } = setup();
    const passwordHash = await hashPassword('password123');
    seedUser(db, { email: 'legacy@example.com', passwordHash });
    const res = await req('POST', '/api/session/login', {
      email: 'legacy@example.com',
      password: 'password123',
    });
    expect(res.status).toBe(200);
    expect((await body(res)).data.user.email).toBe('legacy@example.com');
  });

  test('5 consecutive failed logins lock the account persistently for 5 minutes', async () => {
    const { db, req } = setup();
    await setupAccount(req);
    for (let i = 0; i < 5; i++) {
      const res = await req('POST', '/api/session/login', {
        email: 'me@example.com',
        password: 'wrong-passphrase-2026',
      });
      expect(res.status).toBe(401);
    }
    const lockedRow = db.query('SELECT * FROM users WHERE email = ?').get('me@example.com');
    expect(lockedRow.failed_login_attempts).toBe(5);
    const lockedMs = Date.parse(lockedRow.locked_until);
    expect(lockedMs).toBeGreaterThan(Date.now() + 4 * 60_000);
    expect(lockedMs).toBeLessThanOrEqual(Date.now() + 5 * 60_000 + 1000);

    const sixth = await req('POST', '/api/session/login', {
      email: 'me@example.com',
      password: 'test-passphrase-2026',
    });
    expect(sixth.status).toBe(429);
    const sixthPayload = await body(sixth);
    expect(sixthPayload.error.code).toBe('TOO_MANY_ATTEMPTS');
    const retryAfter = Number(sixth.headers.get('retry-after'));
    expect(retryAfter).toBeGreaterThan(0);
    expect(retryAfter).toBeLessThanOrEqual(300);
    expect(sixthPayload.error.message).toBe(
      `Too many failed password attempts. Try again in ${retryAfter} seconds.`
    );
    const unchanged = db.query('SELECT * FROM users WHERE email = ?').get('me@example.com');
    expect(unchanged.failed_login_attempts).toBe(5);
    expect(unchanged.locked_until).toBe(lockedRow.locked_until);

    // A fresh handler over the same DB observes the persistent lock.
    const freshFetch = createFetchHandler(db);
    const freshRes = await freshFetch(
      new Request('http://localhost/api/session/login', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ email: 'me@example.com', password: 'test-passphrase-2026' }),
      })
    );
    expect(freshRes.status).toBe(429);
    expect((await freshRes.json()).error.code).toBe('TOO_MANY_ATTEMPTS');

    // Expired lock resets lazily and allows login with the correct password.
    db.query('UPDATE users SET locked_until = ? WHERE email = ?').run(
      new Date(Date.now() - 1000).toISOString(),
      'me@example.com'
    );
    const login = await req('POST', '/api/session/login', {
      email: 'me@example.com',
      password: 'test-passphrase-2026',
    });
    expect(login.status).toBe(200);
    const reset = db.query('SELECT * FROM users WHERE email = ?').get('me@example.com');
    expect(reset.failed_login_attempts).toBe(0);
    expect(reset.locked_until).toBeNull();
  });

  test('4 failures + success + 1 failure does not lock', async () => {
    const { db, req } = setup();
    await setupAccount(req);
    for (let i = 0; i < 4; i++) {
      expect(
        (
          await req('POST', '/api/session/login', {
            email: 'me@example.com',
            password: 'wrong-passphrase-2026',
          })
        ).status
      ).toBe(401);
    }
    expect(
      (
        await req('POST', '/api/session/login', {
          email: 'me@example.com',
          password: 'test-passphrase-2026',
        })
      ).status
    ).toBe(200);
    expect(
      (
        await req('POST', '/api/session/login', {
          email: 'me@example.com',
          password: 'wrong-passphrase-2026',
        })
      ).status
    ).toBe(401);
    const row = db.query('SELECT * FROM users WHERE email = ?').get('me@example.com');
    expect(row.failed_login_attempts).toBe(1);
    expect(row.locked_until).toBeNull();
  });

  test('in-memory per-client limiter blocks the 21st failure across emails/login and reset', async () => {
    const { req } = setup();
    await setupAccount(req);
    for (let i = 0; i < 10; i++) {
      const loginRes = await req('POST', '/api/session/login', {
        email: `unknown${i}@example.com`,
        password: 'wrong-passphrase-2026',
      });
      expect(loginRes.status).toBe(401);
      const resetRes = await req('POST', '/api/vault/reset', {
        email: `unknownreset${i}@example.com`,
        password: 'wrong-passphrase-2026',
      });
      expect(resetRes.status).toBe(401);
    }
    const limited = await req('POST', '/api/session/login', {
      email: 'brand-new@example.com',
      password: 'wrong-passphrase-2026',
    });
    expect(limited.status).toBe(429);
    const err = (await body(limited)).error;
    expect(err.code).toBe('TOO_MANY_ATTEMPTS');
    const retryAfter = Number(limited.headers.get('retry-after'));
    expect(retryAfter).toBeGreaterThan(0);
    expect(err.message).toBe(`Too many attempts. Try again in ${retryAfter} seconds.`);
  });

  test('general request limiter caps mixed requests, consumes tokens and refills with the injected clock', async () => {
    const db = openDatabase(':memory:');
    const auth = seedAuth(db);
    let now = 1_000_000;
    const fetch = createFetchHandler(db, {
      requestLimits: {
        clientCapacity: 3,
        clientRefillPerSec: 1,
        globalCapacity: 10,
        globalRefillPerSec: 10,
        now: () => now,
      },
    });
    const request = (path, method = 'GET', headers = {}, body) =>
      fetch(
        new Request('http://localhost' + path, {
          method,
          headers: Object.assign({ cookie: auth.cookie }, headers),
          body,
        })
      );
    expect((await request('/api/session')).status).toBe(200);
    expect((await request('/index.html')).status).toBe(200);
    expect((await request('/api/records')).status).toBe(200);
    const fourth = await request('/api/session');
    expect(fourth.status).toBe(429);
    expect(fourth.headers.get('content-security-policy')).toContain("default-src 'self'");
    expect(fourth.headers.get('cache-control')).toBe('no-store');
    const retryAfter = Number(fourth.headers.get('retry-after'));
    expect(retryAfter).toBeGreaterThanOrEqual(1);
    const err = (await fourth.json()).error;
    expect(err.code).toBe('RATE_LIMITED');
    expect(err.message).toBe(`Too many requests. Try again in ${retryAfter} seconds.`);
    now += 1000;
    expect((await request('/api/session')).status).toBe(200);
  });

  test('general limiter global bucket is shared across client keys and rejected requests consume no tokens', async () => {
    const db = openDatabase(':memory:');
    const auth = seedAuth(db);
    let now = 2_000_000;
    const fetch = createFetchHandler(db, {
      trustProxy: true,
      requestLimits: {
        clientCapacity: 2,
        clientRefillPerSec: 0,
        globalCapacity: 2,
        globalRefillPerSec: 1,
        now: () => now,
      },
    });
    const request = (clientIp) =>
      fetch(
        new Request('http://localhost/api/session', {
          headers: { cookie: auth.cookie, 'fly-client-ip': clientIp },
        })
      );
    expect((await request('203.0.113.1')).status).toBe(200);
    expect((await request('203.0.113.2')).status).toBe(200);
    const rejected = await request('203.0.113.1');
    expect(rejected.status).toBe(429);
    expect((await rejected.json()).error.code).toBe('RATE_LIMITED');
    now += 1000;
    // Global refilled one token; client 203.0.113.1 still has one token because
    // the rejected request consumed neither bucket.
    expect((await request('203.0.113.1')).status).toBe(200);
    const next = await request('203.0.113.1');
    expect(next.status).toBe(429);
    expect((await next.json()).error.code).toBe('RATE_LIMITED');
  });

  test('general limiter 429 does not lock accounts or change failed-attempt counters', async () => {
    const db = openDatabase(':memory:');
    const passwordHash = await hashPassword('test-passphrase-2026');
    seedUser(db, { email: 'me@example.com', passwordHash });
    const freshFetch = createFetchHandler(db, {
      requestLimits: { clientCapacity: 2, clientRefillPerSec: 0, globalCapacity: 10, globalRefillPerSec: 10 },
    });
    const wrongFresh = await freshFetch(
      new Request('http://localhost/api/session/login', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ email: 'me@example.com', password: 'wrong-passphrase-2026' }),
      })
    );
    expect(wrongFresh.status).toBe(401);
    expect((await freshFetch(new Request('http://localhost/index.html'))).status).toBe(200);
    const limited = await freshFetch(new Request('http://localhost/api/session'));
    expect(limited.status).toBe(429);
    expect((await limited.json()).error.code).toBe('RATE_LIMITED');
    const row = db.query('SELECT * FROM users WHERE email = ?').get('me@example.com');
    expect(row.failed_login_attempts).toBe(1);
    expect(row.locked_until).toBeNull();
  });

  test('default request limit constants and requestLimits.enabled:false behavior', async () => {
    expect(REQUEST_LIMIT_CLIENT_CAPACITY).toBe(300);
    expect(REQUEST_LIMIT_CLIENT_REFILL_PER_SEC).toBe(30);
    expect(REQUEST_LIMIT_GLOBAL_CAPACITY).toBe(600);
    expect(REQUEST_LIMIT_GLOBAL_REFILL_PER_SEC).toBe(100);

    const { db, req } = setup({ requestLimits: { enabled: false, clientCapacity: 1, globalCapacity: 1 } });
    await setupAccount(req);
    for (let i = 0; i < 5; i++) {
      expect((await req('GET', '/index.html')).status).toBe(200);
    }
    for (let i = 0; i < 5; i++) {
      const res = await req('POST', '/api/session/login', {
        email: 'me@example.com',
        password: 'wrong-passphrase-2026',
      });
      expect(res.status).toBe(401);
    }
    const locked = await req('POST', '/api/session/login', {
      email: 'me@example.com',
      password: 'test-passphrase-2026',
    });
    expect(locked.status).toBe(429);
    expect((await body(locked)).error.message).toContain('Too many failed password attempts.');
    expect(db.query('SELECT failed_login_attempts FROM users').get().failed_login_attempts).toBe(5);
    // The failed-auth client limiter still runs when the general limiter is disabled.
    for (let i = 0; i < 15; i++) {
      expect(
        (
          await req('POST', '/api/session/login', {
            email: `other${i}@example.com`,
            password: 'wrong-passphrase-2026',
          })
        ).status
      ).toBe(401);
    }
    const clientLimited = await req('POST', '/api/session/login', {
      email: 'another@example.com',
      password: 'wrong-passphrase-2026',
    });
    expect(clientLimited.status).toBe(429);
    const limitErr = (await body(clientLimited)).error;
    expect(limitErr.code).toBe('TOO_MANY_ATTEMPTS');
    expect(limitErr.message).toMatch(/^Too many attempts\. Try again in \d+ seconds\.$/);
  });

  test('malformed/wrong-type/oversized/CSRF-forbidden requests do not count as password attempts', async () => {
    const { db, req, fetch } = setup();
    const invite = seedInvite(db, { email: 'me@example.com' });
    const setupRes = await req('POST', '/api/session/setup', {
      email: 'me@example.com',
      password: 'test-passphrase-2026',
      invite,
    });
    const cookie = cookieFrom(setupRes);
    const malformed = await fetch(
      new Request('http://localhost/api/session/login', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: '{bad',
      })
    );
    expect(malformed.status).toBe(400);
    const wrongType = await fetch(
      new Request('http://localhost/api/session/login', {
        method: 'POST',
        headers: { 'content-type': 'text/plain' },
        body: JSON.stringify({ email: 'me@example.com', password: 'wrong-passphrase-2026' }),
      })
    );
    expect(wrongType.status).toBe(415);
    const oversized = await fetch(
      new Request('http://localhost/api/session/login', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ email: 'me@example.com', password: 'x'.repeat(20000) }),
      })
    );
    expect(oversized.status).toBe(413);
    const csrf = await req(
      'POST',
      '/api/session/login',
      { email: 'me@example.com', password: 'wrong-passphrase-2026' },
      { origin: 'https://evil.example' }
    );
    expect(csrf.status).toBe(403);
    const row = db.query('SELECT * FROM users WHERE email = ?').get('me@example.com');
    expect(row.failed_login_attempts).toBe(0);
    expect(row.locked_until).toBeNull();
    void cookie;
  });

  test('POST /api/session/verify applies persistent password lockout and resets on success', async () => {
    const { db, req } = setup();
    const { cookie } = await setupAccount(req);
    for (let i = 0; i < 5; i++) {
      const res = await req('POST', '/api/session/verify', { password: 'wrong-passphrase-2026' }, { cookie });
      expect(res.status).toBe(401);
    }
    const locked = await req('POST', '/api/session/verify', { password: 'test-passphrase-2026' }, { cookie });
    expect(locked.status).toBe(429);
    expect((await body(locked)).error.code).toBe('TOO_MANY_ATTEMPTS');
    expect(locked.headers.get('retry-after')).toBeTruthy();
    db.query('UPDATE users SET locked_until = ? WHERE email = ?').run(
      new Date(Date.now() - 1000).toISOString(),
      'me@example.com'
    );
    const okRes = await req('POST', '/api/session/verify', { password: 'test-passphrase-2026' }, { cookie });
    expect(okRes.status).toBe(200);
    const row = db.query('SELECT * FROM users WHERE email = ?').get('me@example.com');
    expect(row.failed_login_attempts).toBe(0);
    expect(row.locked_until).toBeNull();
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
