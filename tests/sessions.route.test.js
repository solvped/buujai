import { describe, expect, test } from 'bun:test';
import { Database } from 'bun:sqlite';
import { openDatabase } from '../src/server/db/index.js';
import { MIGRATIONS, runMigrations } from '../src/server/db/migrations.js';
import { createFetchHandler } from '../src/server/index.js';
import { createSession } from '../src/server/services/auth.js';
import { seedInvite } from './helpers/auth.js';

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

async function setupAccount(req, payload = {}) {
  const email = payload.email || 'me@example.com';
  const invite = seedInvite(req.db, { email });
  const res = await req('POST', '/api/session/setup', {
    email,
    password: 'test-passphrase-2026',
    invite,
    ...payload,
  });
  const parsed = await body(res);
  return { res, cookie: cookieFrom(res), data: parsed.data };
}

describe('011 session metadata & user agent capture', () => {
  test('setup/login store validated userAgent and last_seen_at=created_at; header/default fallback', async () => {
    const { db, req } = setup();
    const { cookie, data } = await setupAccount(req, { userAgent: 'Mozilla/5.0 Test' });
    expect(cookie).toBeTruthy();
    const row = db.query('SELECT * FROM sessions WHERE user_id = ?').get(data.user.id);
    expect(row.user_agent).toBe('Mozilla/5.0 Test');
    expect(row.last_seen_at).toBe(row.created_at);
    expect(row.last_seen_at).toBeTruthy();

    const hdrRes = await req(
      'POST',
      '/api/session/login',
      { email: 'me@example.com', password: 'test-passphrase-2026' },
      { 'user-agent': 'Header Browser/1.0' }
    );
    expect(hdrRes.status).toBe(200);
    const hdrSession = db
      .query('SELECT * FROM sessions ORDER BY id DESC LIMIT 1')
      .get();
    expect(hdrSession.user_agent).toBe('Header Browser/1.0');
    expect(hdrSession.last_seen_at).toBe(hdrSession.created_at);

    const defRes = await req(
      'POST',
      '/api/session/login',
      { email: 'me@example.com', password: 'test-passphrase-2026', userAgent: '   ' },
      { 'user-agent': '   ' }
    );
    expect(defRes.status).toBe(200);
    const defSession = db.query('SELECT * FROM sessions ORDER BY id DESC LIMIT 1').get();
    expect(defSession.user_agent).toBe('Unknown browser');

    const longUa = 'A'.repeat(512);
    const longRes = await req('POST', '/api/session/login', {
      email: 'me@example.com',
      password: 'test-passphrase-2026',
      userAgent: longUa,
    });
    expect(longRes.status).toBe(200);
    const longSession = db.query('SELECT * FROM sessions ORDER BY id DESC LIMIT 1').get();
    expect(longSession.user_agent).toBe(longUa);
  });

  test('invalid userAgent returns 422 INVALID_USER_AGENT without creating a session', async () => {
    const { db, req } = setup();
    const beforeSetup = db.query('SELECT COUNT(*) AS c FROM sessions').get().c;
    for (const userAgent of [123, null, {}, 'x'.repeat(513)]) {
      const res = await req('POST', '/api/session/setup', {
        email: 'me@example.com',
        password: 'test-passphrase-2026',
        invite: seedInvite(db, { email: 'me@example.com' }),
        userAgent,
      });
      expect(res.status).toBe(422);
      expect((await body(res)).error.code).toBe('INVALID_USER_AGENT');
    }
    expect(db.query('SELECT COUNT(*) AS c FROM sessions').get().c).toBe(beforeSetup);

    await setupAccount(req);
    const afterSetup = db.query('SELECT COUNT(*) AS c FROM sessions').get().c;
    for (const userAgent of [123, null, [], 'x'.repeat(513)]) {
      const res = await req('POST', '/api/session/login', {
        email: 'me@example.com',
        password: 'test-passphrase-2026',
        userAgent,
      });
      expect(res.status).toBe(422);
      expect((await body(res)).error.code).toBe('INVALID_USER_AGENT');
    }
    expect(db.query('SELECT COUNT(*) AS c FROM sessions').get().c).toBe(afterSetup);
  });

  test('findSession lazily touches last_seen_at at most once per 60s', async () => {
    const { db, req } = setup();
    const { cookie, data } = await setupAccount(req);
    const row = db.query('SELECT * FROM sessions WHERE user_id = ?').get(data.user.id);
    const originalSeen = row.last_seen_at;

    // Within 60s: no rewrite.
    const recent = new Date(Date.now() - 30_000).toISOString();
    db.query('UPDATE sessions SET last_seen_at = ? WHERE id = ?').run(recent, row.id);
    let res = await req('GET', '/api/records', undefined, { cookie });
    expect(res.status).toBe(200);
    expect(db.query('SELECT last_seen_at FROM sessions WHERE id = ?').get(row.id).last_seen_at).toBe(recent);

    // GET /api/session is a non-touching status probe.
    let old = new Date(Date.now() - 61_000).toISOString();
    db.query('UPDATE sessions SET last_seen_at = ? WHERE id = ?').run(old, row.id);
    res = await req('GET', '/api/session', undefined, { cookie });
    expect(res.status).toBe(200);
    expect(db.query('SELECT last_seen_at FROM sessions WHERE id = ?').get(row.id).last_seen_at).toBe(old);

    // An authenticated user-driven request (GET /api/sessions) touches to now.
    res = await req('GET', '/api/sessions', undefined, { cookie });
    expect(res.status).toBe(200);
    const touched = db.query('SELECT last_seen_at FROM sessions WHERE id = ?').get(row.id).last_seen_at;
    expect(touched).not.toBe(old);
    expect(Date.parse(touched)).toBeGreaterThan(Date.parse(old));
    expect(originalSeen).toBeTruthy();
  });
});

describe('011 sessions list/revoke API', () => {
  test('GET /api/sessions deletes expired rows, lists active sessions current-first and leaks no secrets', async () => {
    const { db, req } = setup();
    const { cookie, data } = await setupAccount(req, { userAgent: 'Current Browser' });
    const userId = data.user.id;
    const currentRow = db.query('SELECT * FROM sessions WHERE user_id = ?').get(userId);
    const other = createSession(db, userId, 'Other Browser');
    db.query('UPDATE sessions SET last_seen_at = ? WHERE id = ?').run(
      new Date(Date.now() - 120_000).toISOString(),
      other.id
    );
    const older = createSession(db, userId, 'Older Browser');
    db.query('UPDATE sessions SET last_seen_at = ? WHERE id = ?').run(
      new Date(Date.now() - 240_000).toISOString(),
      older.id
    );
    const expired = createSession(db, userId, 'Expired Browser');
    db.query("UPDATE sessions SET expires_at = '2000-01-01T00:00:00.000Z' WHERE id = ?").run(expired.id);

    const res = await req('GET', '/api/sessions', undefined, { cookie });
    expect(res.status).toBe(200);
    expect(res.headers.get('cache-control')).toBe('no-store');
    const payload = (await body(res)).data;
    expect(payload.total).toBe(3);
    expect(payload.items.map((i) => i.userAgent)).toEqual([
      'Current Browser',
      'Other Browser',
      'Older Browser',
    ]);
    expect(payload.items[0].id).toBe(currentRow.id);
    expect(payload.items[0].current).toBe(true);
    expect(payload.items.filter((i) => i.current)).toHaveLength(1);
    expect(payload.items.every((i) => i.current === false || i.current === true)).toBe(true);
    for (const item of payload.items) {
      expect(Object.keys(item).sort()).toEqual([
        'createdAt',
        'current',
        'expiresAt',
        'id',
        'lastSeenAt',
        'userAgent',
      ]);
    }
    expect(db.query('SELECT COUNT(*) AS c FROM sessions WHERE id = ?').get(expired.id).c).toBe(0);
    const json = JSON.stringify(payload);
    expect(json).not.toContain('token_hash');
    expect(json).not.toContain('tokenHash');
    expect(json).not.toContain(cookie.split('=')[1]);
    expect(json).not.toContain(other.token);
    expect(json).not.toContain('password');
  });

  test('DELETE removes other session without clearing cookie; that token gets 401', async () => {
    const { db, req } = setup();
    const { cookie, data } = await setupAccount(req);
    const other = createSession(db, data.user.id, 'Other');
    const otherCookie = 'buujai_session=' + other.token;
    expect((await req('GET', '/api/records', undefined, { cookie: otherCookie })).status).toBe(200);

    const res = await req('DELETE', '/api/sessions/' + other.id, undefined, { cookie });
    expect(res.status).toBe(200);
    expect(res.headers.get('set-cookie')).toBeNull();
    expect((await body(res)).data).toEqual({ id: other.id, current: false });
    expect((await req('GET', '/api/records', undefined, { cookie: otherCookie })).status).toBe(401);
    expect((await req('GET', '/api/records', undefined, { cookie })).status).toBe(200);
  });

  test('DELETE current session returns current:true and clears the cookie; token then 401', async () => {
    const { db, req } = setup();
    const { cookie, data } = await setupAccount(req);
    const row = db.query('SELECT * FROM sessions WHERE user_id = ?').get(data.user.id);
    const res = await req('DELETE', '/api/sessions/' + row.id, undefined, { cookie });
    expect(res.status).toBe(200);
    expect((await body(res)).data).toEqual({ id: row.id, current: true });
    const setCookie = res.headers.get('set-cookie');
    expect(setCookie).toContain('buujai_session=');
    expect(setCookie).toContain('Max-Age=0');
    expect((await req('GET', '/api/records', undefined, { cookie })).status).toBe(401);

    expect((await req('DELETE', '/api/sessions/' + row.id, undefined, { cookie })).status).toBe(401);
    const httpsSession = createSession(db, data.user.id, 'HTTPS Browser');
    const httpsCookie = 'buujai_session=' + httpsSession.token;
    const httpsFetch = createFetchHandler(db, { trustProxy: true });
    const httpsRes = await httpsFetch(
      new Request('http://localhost/api/sessions/' + httpsSession.id, {
        method: 'DELETE',
        headers: { cookie: httpsCookie, 'x-forwarded-proto': 'https' },
      })
    );
    expect(httpsRes.status).toBe(200);
    expect((await body(httpsRes)).data).toEqual({ id: httpsSession.id, current: true });
    expect(httpsRes.headers.get('set-cookie')).toContain('Secure');
    expect(httpsRes.headers.get('set-cookie')).toContain('Max-Age=0');
  });

  test('DELETE validates ids, returns 404 for missing, 401 unauth, 403 origin mismatch', async () => {
    const { db, req } = setup();
    const { cookie, data } = await setupAccount(req);
    for (const bad of ['abc', '0', '-1', '1.5']) {
      const res = await req('DELETE', '/api/sessions/' + bad, undefined, { cookie });
      expect(res.status).toBe(422);
      expect((await body(res)).error.code).toBe('INVALID_SESSION_ID');
    }
    let res = await req('DELETE', '/api/sessions/999999', undefined, { cookie });
    expect(res.status).toBe(404);
    expect((await body(res)).error.code).toBe('SESSION_NOT_FOUND');

    const other = createSession(db, data.user.id, 'Other');
    res = await req('DELETE', '/api/sessions/' + other.id, undefined, { cookie });
    expect(res.status).toBe(200);
    res = await req('DELETE', '/api/sessions/' + other.id, undefined, { cookie });
    expect(res.status).toBe(404);

    res = await req('GET', '/api/sessions');
    expect(res.status).toBe(401);
    expect((await body(res)).error.code).toBe('UNAUTHENTICATED');
    res = await req('DELETE', '/api/sessions/1');
    expect(res.status).toBe(401);

    const target = createSession(db, data.user.id, 'Origin Test');
    res = await req('DELETE', '/api/sessions/' + target.id, undefined, {
      cookie,
      origin: 'https://evil.example',
    });
    expect(res.status).toBe(403);
    expect((await body(res)).error.code).toBe('FORBIDDEN_ORIGIN');
    expect(db.query('SELECT COUNT(*) AS c FROM sessions WHERE id = ?').get(target.id).c).toBe(1);
  });
});

const DEVICE_A = '11111111-1111-4111-8111-111111111111';
const DEVICE_B = '22222222-2222-4222-8222-222222222222';
const DEVICE_C = '33333333-3333-4333-8333-333333333333';

function openVersion10Db() {
  const db = new Database(':memory:');
  db.run('PRAGMA foreign_keys = ON;');
  db.run(
    'CREATE TABLE schema_migrations (version INTEGER PRIMARY KEY, name TEXT NOT NULL, applied_at TEXT NOT NULL)'
  );
  for (const migration of MIGRATIONS.filter((item) => item.version <= 10)) {
    const tx = db.transaction(() => {
      migration.up(db);
      db.query('INSERT INTO schema_migrations (version, name, applied_at) VALUES (?, ?, ?)').run(
        migration.version,
        migration.name,
        new Date().toISOString()
      );
    });
    tx();
  }
  return db;
}

function tableNames(db) {
  return db
    .query("SELECT name FROM sqlite_master WHERE type = 'table'")
    .all()
    .map((row) => row.name);
}

describe('049 migration 11 — trusted-device-registry', () => {
  test('upgrades a version-10 database, invalidates old sessions, and preserves vault/records', async () => {
    const db = openVersion10Db();
    const now = new Date().toISOString();
    const user = db
      .query(
        "INSERT INTO users (email, password_hash, created_at, status, last_active_at) VALUES ('m@example.com', 'hash', ?, 'active', ?)"
      )
      .run(now, now);
    const userId = Number(user.lastInsertRowid);
    const session = createSession(db, userId, 'Old Browser');
    db.query(
      `INSERT INTO data_vault (user_id, version, alg, kdf, iterations, salt, iv, ciphertext, created_at, updated_at)
       VALUES (?, 3, 'AES-GCM', '2SKD-PBKDF2-SHA-256+HKDF-SHA-256', 650000, ?, ?, ?, ?, ?)`
    ).run(userId, 'A'.repeat(24), 'B'.repeat(16), 'C'.repeat(64), now, now);
    db.query(
      'INSERT INTO encrypted_records (user_id, id, iv, ciphertext, updated_at) VALUES (?, ?, ?, ?, ?)'
    ).run(userId, 'd'.repeat(32), 'B'.repeat(16), 'C'.repeat(64), now);
    const vaultBefore = db.query('SELECT * FROM data_vault WHERE user_id = ?').get(userId);
    const recordBefore = db.query('SELECT * FROM encrypted_records WHERE user_id = ?').get(userId);

    const result = runMigrations(db);
    expect(result.applied).toEqual([11]);
    expect(db.query('SELECT name FROM schema_migrations WHERE version = 11').get().name).toBe(
      'trusted-device-registry'
    );
    expect(tableNames(db)).toContain('trusted_devices');
    const deviceCols = db.query('PRAGMA table_info(trusted_devices)').all();
    expect(deviceCols.map((col) => col.name)).toEqual([
      'user_id',
      'device_id',
      'user_agent',
      'created_at',
      'last_seen_at',
      'revoked_at',
    ]);
    expect(deviceCols.filter((col) => col.pk > 0).map((col) => col.name).sort()).toEqual([
      'device_id',
      'user_id',
    ]);
    expect(deviceCols.find((col) => col.name === 'revoked_at').notnull).toBe(0);
    const sessionCols = db.query('PRAGMA table_info(sessions)').all().map((col) => col.name);
    expect(sessionCols).toContain('trusted_device_id');
    const indexes = db
      .query("SELECT name FROM sqlite_master WHERE type = 'index'")
      .all()
      .map((row) => row.name);
    expect(indexes).toContain('idx_trusted_devices_owner_status');
    expect(indexes).toContain('idx_sessions_owner_device');

    const oldSession = db.query('SELECT * FROM sessions WHERE id = ?').get(session.id);
    expect(oldSession.revoked_at).toBeTruthy();
    expect(oldSession.revoked_forget).toBe(0);
    expect(oldSession.trusted_device_id).toBeNull();
    expect(db.query('SELECT * FROM data_vault WHERE user_id = ?').get(userId)).toEqual(vaultBefore);
    expect(db.query('SELECT * FROM encrypted_records WHERE user_id = ?').get(userId)).toEqual(
      recordBefore
    );

    const fetch = createFetchHandler(db);
    const oldCookie = 'buujai_session=' + session.token;
    const denied = await fetch(
      new Request('http://localhost/api/records', { headers: { cookie: oldCookie } })
    );
    expect(denied.status).toBe(401);
    expect((await denied.json()).error.code).toBe('UNAUTHENTICATED');
    const statusRes = await fetch(
      new Request('http://localhost/api/session', { headers: { cookie: oldCookie } })
    );
    const status = (await statusRes.json()).data;
    expect(status.authenticated).toBe(false);
    expect(status.forgotten).toBe(false);
    db.close();
  });

  test('migration failure rolls back atomically', () => {
    const db = openVersion10Db();
    db.run('DROP TABLE sessions');
    expect(() => runMigrations(db)).toThrow();
    expect(tableNames(db)).not.toContain('trusted_devices');
    expect(db.query('SELECT COUNT(*) AS c FROM schema_migrations WHERE version = 11').get().c).toBe(0);
    db.close();
  });
});

describe('049 trusted-device registry API', () => {
  test('register, list, status, associate and idempotent re-register are owner-scoped', async () => {
    const { db, req } = setup();
    const { cookie, data } = await setupAccount(req, { userAgent: 'Current Browser' });
    const userId = data.user.id;

    let res = await req('POST', '/api/trusted-devices', { id: DEVICE_A }, {
      cookie,
      'user-agent': 'Mozilla/5.0 Device A',
    });
    expect(res.status).toBe(201);
    expect(res.headers.get('cache-control')).toBe('no-store');
    const created = (await body(res)).data;
    expect(created.id).toBe(DEVICE_A);
    expect(created.userAgent).toBe('Mozilla/5.0 Device A');
    expect(Date.parse(created.createdAt)).not.toBeNaN();
    expect(Date.parse(created.lastSeenAt)).not.toBeNaN();
    expect(Object.keys(created).sort()).toEqual(['createdAt', 'id', 'lastSeenAt', 'userAgent']);
    const sessionRow = db.query('SELECT * FROM sessions WHERE user_id = ?').get(userId);
    expect(sessionRow.trusted_device_id).toBe(DEVICE_A);

    res = await req('GET', '/api/trusted-devices', undefined, { cookie });
    expect(res.status).toBe(200);
    expect(res.headers.get('cache-control')).toBe('no-store');
    const list = (await body(res)).data;
    expect(list.total).toBe(1);
    expect(list.items).toEqual([
      {
        id: DEVICE_A,
        userAgent: 'Mozilla/5.0 Device A',
        createdAt: created.createdAt,
        lastSeenAt: expect.any(String),
        current: true,
      },
    ]);

    res = await req('GET', '/api/trusted-devices/' + DEVICE_A, undefined, { cookie });
    expect(res.status).toBe(200);
    expect((await body(res)).data).toEqual({ id: DEVICE_A, trusted: true });

    res = await req('POST', '/api/trusted-devices/' + DEVICE_A + '/associate', {}, { cookie });
    expect(res.status).toBe(204);

    res = await req('POST', '/api/trusted-devices', { id: DEVICE_A }, {
      cookie,
      'user-agent': 'Mozilla/5.0 Device A Updated',
    });
    expect(res.status).toBe(200);
    const again = (await body(res)).data;
    expect(again.id).toBe(DEVICE_A);
    expect(again.userAgent).toBe('Mozilla/5.0 Device A Updated');
    expect(again.createdAt).toBe(created.createdAt);
    expect(db.query('SELECT COUNT(*) AS c FROM trusted_devices WHERE user_id = ?').get(userId).c).toBe(1);

    const json = JSON.stringify(list);
    expect(json).not.toContain('token');
    expect(json).not.toContain('password');
    expect(json).not.toContain('secret');
    const rowText = JSON.stringify(db.query('SELECT * FROM trusted_devices').all());
    expect(rowText).not.toContain('test-passphrase-2026');
    expect(rowText).not.toContain('token_hash');
  });

  test('malformed, unknown and foreign ids return normalized errors; revoked tombstones cannot be re-registered', async () => {
    const { db, req } = setup();
    const { cookie, data } = await setupAccount(req);
    for (const payload of [{}, { id: 123 }, { id: 'not-a-uuid' }, { id: 'A'.repeat(36) }]) {
      const res = await req('POST', '/api/trusted-devices', payload, { cookie });
      expect(res.status).toBe(422);
      expect((await body(res)).error.code).toBe('INVALID_DEVICE_ID');
    }
    let res = await req('POST', '/api/trusted-devices', { id: DEVICE_A, extra: true }, { cookie });
    expect(res.status).toBe(422);
    expect((await body(res)).error.code).toBe('INVALID_REQUEST');
    expect(db.query('SELECT COUNT(*) AS c FROM trusted_devices').get().c).toBe(0);

    res = await req('GET', '/api/trusted-devices/' + DEVICE_A, undefined, { cookie });
    expect(res.status).toBe(404);
    expect((await body(res)).error.code).toBe('DEVICE_NOT_FOUND');
    res = await req('GET', '/api/trusted-devices/not-a-uuid', undefined, { cookie });
    expect(res.status).toBe(404);
    expect((await body(res)).error.code).toBe('DEVICE_NOT_FOUND');
    res = await req('POST', '/api/trusted-devices/' + DEVICE_A + '/associate', {}, { cookie });
    expect(res.status).toBe(404);
    expect((await body(res)).error.code).toBe('DEVICE_NOT_FOUND');
    res = await req('DELETE', '/api/trusted-devices/' + DEVICE_A, undefined, { cookie });
    expect(res.status).toBe(404);
    expect((await body(res)).error.code).toBe('DEVICE_NOT_FOUND');

    await req('POST', '/api/trusted-devices', { id: DEVICE_A }, { cookie });
    const other = createSession(db, data.user.id, 'Other Session');
    const otherCookie = 'buujai_session=' + other.token;
    res = await req('DELETE', '/api/trusted-devices/' + DEVICE_A, undefined, { cookie: otherCookie });
    expect(res.status).toBe(200);
    expect((await body(res)).data).toEqual({ id: DEVICE_A, current: false, revokedSessions: 1 });
    expect(res.headers.get('set-cookie')).toBeNull();

    res = await req('GET', '/api/trusted-devices/' + DEVICE_A, undefined, { cookie: otherCookie });
    expect(res.status).toBe(409);
    expect((await body(res)).error.code).toBe('DEVICE_REVOKED');
    res = await req('POST', '/api/trusted-devices', { id: DEVICE_A }, { cookie: otherCookie });
    expect(res.status).toBe(409);
    expect((await body(res)).error.code).toBe('DEVICE_REVOKED');
    res = await req('POST', '/api/trusted-devices/' + DEVICE_A + '/associate', {}, { cookie: otherCookie });
    expect(res.status).toBe(409);
    expect((await body(res)).error.code).toBe('DEVICE_REVOKED');
    res = await req('GET', '/api/trusted-devices', undefined, { cookie: otherCookie });
    expect((await body(res)).data.items).toEqual([]);
    res = await req('DELETE', '/api/trusted-devices/' + DEVICE_A, undefined, { cookie: otherCookie });
    expect(res.status).toBe(200);
    expect((await body(res)).data).toEqual({ id: DEVICE_A, current: false, revokedSessions: 0 });
    expect(db.query('SELECT revoked_at FROM trusted_devices WHERE device_id = ?').get(DEVICE_A).revoked_at).toBeTruthy();
  });

  test('association is restricted to the current session and mismatched sessions get 409', async () => {
    const { db, req } = setup();
    const { cookie, data } = await setupAccount(req);
    await req('POST', '/api/trusted-devices', { id: DEVICE_A }, { cookie });
    const other = createSession(db, data.user.id, 'Other');
    const otherCookie = 'buujai_session=' + other.token;

    let res = await req('POST', '/api/trusted-devices/' + DEVICE_B + '/associate', {}, { cookie: otherCookie });
    expect(res.status).toBe(404);
    res = await req('POST', '/api/trusted-devices', { id: DEVICE_B }, { cookie: otherCookie });
    expect(res.status).toBe(201);
    res = await req('POST', '/api/trusted-devices/' + DEVICE_A + '/associate', {}, { cookie: otherCookie });
    expect(res.status).toBe(409);
    expect((await body(res)).error.code).toBe('SESSION_DEVICE_MISMATCH');
    res = await req('POST', '/api/trusted-devices', { id: DEVICE_A }, { cookie: otherCookie });
    expect(res.status).toBe(409);
    expect((await body(res)).error.code).toBe('SESSION_DEVICE_MISMATCH');
    expect(db.query('SELECT trusted_device_id FROM sessions WHERE id = ?').get(other.id).trusted_device_id).toBe(
      DEVICE_B
    );
  });

  test('DELETE /api/sessions/:id revokes only that session and leaves the device and siblings active', async () => {
    const { db, req } = setup();
    const { cookie, data } = await setupAccount(req, { userAgent: 'Current Browser' });
    await req('POST', '/api/trusted-devices', { id: DEVICE_A }, { cookie });
    const sibling = createSession(db, data.user.id, 'Sibling Browser');
    const siblingCookie = 'buujai_session=' + sibling.token;
    const assoc = await req('POST', '/api/trusted-devices/' + DEVICE_A + '/associate', {}, {
      cookie: siblingCookie,
    });
    expect(assoc.status).toBe(204);

    const res = await req('DELETE', '/api/sessions/' + sibling.id, undefined, { cookie });
    expect(res.status).toBe(200);
    expect((await body(res)).data).toEqual({ id: sibling.id, current: false });
    expect(db.query('SELECT COUNT(*) AS c FROM sessions WHERE id = ?').get(sibling.id).c).toBe(0);
    expect(db.query('SELECT revoked_at FROM trusted_devices WHERE device_id = ?').get(DEVICE_A).revoked_at).toBeNull();
    expect((await req('GET', '/api/records', undefined, { cookie })).status).toBe(200);
    const list = (await body(await req('GET', '/api/trusted-devices', undefined, { cookie }))).data;
    expect(list.items.map((item) => item.id)).toEqual([DEVICE_A]);
    expect(list.items[0].current).toBe(true);
  });

  test('a registered device remains listed after its last linked session signs out or logs out', async () => {
    const { db, req } = setup();
    const { cookie, data } = await setupAccount(req, { userAgent: 'First Browser' });
    await req('POST', '/api/trusted-devices', { id: DEVICE_A }, { cookie });
    const observer = createSession(db, data.user.id, 'Observer Browser');
    const observerCookie = 'buujai_session=' + observer.token;
    const firstSession = db.query('SELECT id FROM sessions WHERE user_id = ? ORDER BY id ASC LIMIT 1').get(data.user.id);

    let res = await req('DELETE', '/api/sessions/' + firstSession.id, undefined, { cookie: observerCookie });
    expect(res.status).toBe(200);
    expect(db.query('SELECT COUNT(*) AS c FROM sessions WHERE trusted_device_id = ?').get(DEVICE_A).c).toBe(0);
    let list = (await body(await req('GET', '/api/trusted-devices', undefined, { cookie: observerCookie }))).data;
    expect(list.items.map((item) => item.id)).toEqual([DEVICE_A]);
    expect(list.items[0].current).toBe(false);

    const login = await req('POST', '/api/session/login', {
      email: 'me@example.com',
      password: 'test-passphrase-2026',
    });
    const loginCookie = cookieFrom(login);
    res = await req('POST', '/api/session/logout', undefined, { cookie: loginCookie });
    expect(res.status).toBe(204);
    list = (await body(await req('GET', '/api/trusted-devices', undefined, { cookie: observerCookie }))).data;
    expect(list.items.map((item) => item.id)).toEqual([DEVICE_A]);
    expect(db.query('SELECT revoked_at FROM trusted_devices WHERE device_id = ?').get(DEVICE_A).revoked_at).toBeNull();
  });

  test('DELETE /api/trusted-devices/:id revokes linked sessions atomically and signals SESSION_FORGOTTEN', async () => {
    const { db, req } = setup();
    const { cookie, data } = await setupAccount(req, { userAgent: 'Current Browser' });
    await req('POST', '/api/trusted-devices', { id: DEVICE_A }, { cookie });
    const remote = createSession(db, data.user.id, 'Remote Browser');
    const remoteCookie = 'buujai_session=' + remote.token;
    await req('POST', '/api/trusted-devices/' + DEVICE_A + '/associate', {}, { cookie: remoteCookie });
    const unlinked = createSession(db, data.user.id, 'Unlinked Browser');
    const unlinkedCookie = 'buujai_session=' + unlinked.token;

    const res = await req('DELETE', '/api/trusted-devices/' + DEVICE_A, undefined, { cookie });
    expect(res.status).toBe(200);
    expect(res.headers.get('set-cookie')).toContain('Max-Age=0');
    expect((await body(res)).data).toEqual({ id: DEVICE_A, current: true, revokedSessions: 2 });
    expect(db.query('SELECT revoked_at FROM trusted_devices WHERE device_id = ?').get(DEVICE_A).revoked_at).toBeTruthy();
    expect(db.query('SELECT COUNT(*) AS c FROM sessions WHERE id = ?').get(unlinked.id).c).toBe(1);
    expect((await req('GET', '/api/records', undefined, { cookie: unlinkedCookie })).status).toBe(200);

    for (const targetCookie of [cookie, remoteCookie]) {
      const denied = await req('GET', '/api/records', undefined, { cookie: targetCookie });
      expect(denied.status).toBe(401);
      expect((await body(denied)).error.code).toBe('SESSION_FORGOTTEN');
      const sess = await req('GET', '/api/session', undefined, { cookie: targetCookie });
      const sessData = (await body(sess)).data;
      expect(sessData.authenticated).toBe(false);
      expect(sessData.forgotten).toBe(true);
    }
    const list = (await body(await req('GET', '/api/trusted-devices', undefined, { cookie: unlinkedCookie }))).data;
    expect(list.items).toEqual([]);
  });

  test('forget race outcomes: association after forget fails; association before forget is revoked', async () => {
    const { db, req } = setup();
    const { cookie, data } = await setupAccount(req);
    await req('POST', '/api/trusted-devices', { id: DEVICE_A }, { cookie });
    const second = createSession(db, data.user.id, 'Second');
    const secondCookie = 'buujai_session=' + second.token;
    await req('POST', '/api/trusted-devices/' + DEVICE_A + '/associate', {}, { cookie: secondCookie });
    const forget = await req('DELETE', '/api/trusted-devices/' + DEVICE_A, undefined, { cookie });
    expect(forget.status).toBe(200);
    expect((await body(forget)).data.revokedSessions).toBe(2);
    const after = await req('POST', '/api/trusted-devices/' + DEVICE_A + '/associate', {}, {
      cookie: 'buujai_session=' + createSession(db, data.user.id, 'Third').token,
    });
    expect(after.status).toBe(409);
    expect((await body(after)).error.code).toBe('DEVICE_REVOKED');
    expect(db.query('SELECT revoked_at FROM sessions WHERE id = ?').get(second.id).revoked_at).toBeTruthy();
    expect(db.query('SELECT revoked_forget FROM sessions WHERE id = ?').get(second.id).revoked_forget).toBe(1);
  });

  test('failed registry writes roll back device and session changes atomically', async () => {
    const { db, req } = setup();
    const { cookie, data } = await setupAccount(req);
    db.run(
      "CREATE TRIGGER fail_session_association BEFORE UPDATE OF trusted_device_id ON sessions WHEN NEW.trusted_device_id IS NOT NULL BEGIN SELECT RAISE(ABORT, 'association fail'); END"
    );
    let res = await req('POST', '/api/trusted-devices', { id: DEVICE_A }, { cookie });
    expect(res.status).toBe(500);
    expect((await body(res)).error.code).toBe('INTERNAL_ERROR');
    expect(db.query('SELECT COUNT(*) AS c FROM trusted_devices WHERE user_id = ?').get(data.user.id).c).toBe(0);
    expect(db.query('SELECT trusted_device_id FROM sessions WHERE user_id = ?').get(data.user.id).trusted_device_id).toBeNull();
    db.run('DROP TRIGGER fail_session_association');

    await req('POST', '/api/trusted-devices', { id: DEVICE_A }, { cookie });
    const before = db.query('SELECT revoked_at FROM trusted_devices WHERE device_id = ?').get(DEVICE_A);
    expect(before.revoked_at).toBeNull();
    db.run(
      "CREATE TRIGGER fail_linked_revocation BEFORE UPDATE OF revoked_at ON sessions WHEN NEW.revoked_forget = 1 BEGIN SELECT RAISE(ABORT, 'revoke fail'); END"
    );
    res = await req('DELETE', '/api/trusted-devices/' + DEVICE_A, undefined, { cookie });
    expect(res.status).toBe(500);
    expect((await body(res)).error.code).toBe('INTERNAL_ERROR');
    expect(db.query('SELECT revoked_at FROM trusted_devices WHERE device_id = ?').get(DEVICE_A).revoked_at).toBeNull();
    expect(db.query('SELECT revoked_at FROM sessions WHERE user_id = ?').get(data.user.id).revoked_at).toBeNull();
    expect((await req('GET', '/api/records', undefined, { cookie })).status).toBe(200);
    db.run('DROP TRIGGER fail_linked_revocation');
  });

  test('superseded POST /api/sessions/:id/forget route is removed', async () => {
    const { req } = setup();
    const { cookie } = await setupAccount(req);
    const res = await req('POST', '/api/sessions/1/forget', {}, { cookie });
    expect(res.status).toBe(404);
    expect((await body(res)).error.code).toBe('NOT_FOUND');
  });

  test('auth, origin, cache-control and vault reset/account delete registry handling', async () => {
    const { db, req } = setup();
    let res = await req('GET', '/api/trusted-devices');
    expect(res.status).toBe(401);
    res = await req('POST', '/api/trusted-devices', { id: DEVICE_A });
    expect(res.status).toBe(401);
    const { cookie, data } = await setupAccount(req);
    res = await req('POST', '/api/trusted-devices', { id: DEVICE_A }, {
      cookie,
      origin: 'https://evil.example',
    });
    expect(res.status).toBe(403);
    expect((await body(res)).error.code).toBe('FORBIDDEN_ORIGIN');
    await req('POST', '/api/trusted-devices', { id: DEVICE_A }, { cookie });
    res = await req('POST', '/api/vault/reset', {
      email: 'me@example.com',
      password: 'test-passphrase-2026',
    });
    expect(res.status).toBe(204);
    expect(db.query('SELECT revoked_at FROM trusted_devices WHERE user_id = ? AND device_id = ?').get(data.user.id, DEVICE_A).revoked_at).toBeTruthy();
    expect(db.query('SELECT COUNT(*) AS c FROM sessions WHERE user_id = ?').get(data.user.id).c).toBe(0);

    const { cookie: cookie2, data: data2 } = await setupAccount(req, { email: 'two@example.com' });
    await req('POST', '/api/trusted-devices', { id: DEVICE_B }, { cookie: cookie2 });
    res = await req('POST', '/api/account/delete', { password: 'test-passphrase-2026' }, { cookie: cookie2 });
    expect(res.status).toBe(204);
    expect(db.query('SELECT COUNT(*) AS c FROM trusted_devices WHERE user_id = ?').get(data2.user.id).c).toBe(0);
  });
});
