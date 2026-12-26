import { describe, expect, test } from 'bun:test';
import { openDatabase } from '../src/server/db/index.js';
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

describe('012 remote forget tombstones & SESSION_FORGOTTEN', () => {
  test('POST /api/sessions/:id/forget tombstones another session; list excludes it; target gets SESSION_FORGOTTEN and GET /api/session forgotten:true', async () => {
    const { db, req } = setup();
    const { cookie, data } = await setupAccount(req, { userAgent: 'Current B' });
    const other = createSession(db, data.user.id, 'Other A');
    const otherCookie = 'buujai_session=' + other.token;

    const res = await req('POST', '/api/sessions/' + other.id + '/forget', undefined, { cookie });
    expect(res.status).toBe(200);
    expect(res.headers.get('set-cookie')).toBeNull();
    expect((await body(res)).data).toEqual({ id: other.id, current: false });

    const row = db.query('SELECT * FROM sessions WHERE id = ?').get(other.id);
    expect(row).toBeTruthy();
    expect(row.token_hash).toBe(other.tokenHash);
    expect(row.revoked_at).toBeTruthy();
    expect(row.revoked_forget).toBe(1);

    const listRes = await req('GET', '/api/sessions', undefined, { cookie });
    const listData = (await body(listRes)).data;
    expect(listData.items.map((i) => i.id)).not.toContain(other.id);
    expect(listData.items.some((i) => i.userAgent === 'Other A')).toBe(false);
    expect((await req('GET', '/api/records', undefined, { cookie })).status).toBe(200);

    const forgottenRes = await req('GET', '/api/records', undefined, { cookie: otherCookie });
    expect(forgottenRes.status).toBe(401);
    const forgottenBody = await body(forgottenRes);
    expect(forgottenBody.error.code).toBe('SESSION_FORGOTTEN');
    expect(forgottenBody.error.message).toBe('This device was forgotten');

    // No route side effects: DELETE tombstone via a normal endpoint is still gated.
    const recordId = 'a'.repeat(32);
    const writeRes = await req(
      'PUT',
      '/api/records/' + recordId,
      { iv: Buffer.alloc(12, 2).toString('base64'), ciphertext: Buffer.alloc(20, 3).toString('base64') },
      { cookie: otherCookie }
    );
    expect(writeRes.status).toBe(401);
    expect((await body(writeRes)).error.code).toBe('SESSION_FORGOTTEN');
    expect(db.query('SELECT COUNT(*) AS c FROM encrypted_records WHERE id = ?').get(recordId).c).toBe(0);

    const sessA = await req('GET', '/api/session', undefined, { cookie: otherCookie });
    expect(sessA.status).toBe(200);
    const dataA = (await body(sessA)).data;
    expect(dataA.authenticated).toBe(false);
    expect(dataA.forgotten).toBe(true);
    expect(dataA.user).toBeNull();
    expect(dataA.expiresAt).toBeNull();
    expect(dataA.vaultExists).toBe(false);
    expect(dataA.migrationRequired).toBe(false);

    const sessB = await req('GET', '/api/session', undefined, { cookie });
    const dataB = (await body(sessB)).data;
    expect(dataB.authenticated).toBe(true);
    expect(dataB.forgotten).toBe(false);

    const sessNone = await req('GET', '/api/session');
    const dataNone = (await body(sessNone)).data;
    expect(dataNone.authenticated).toBe(false);
    expect(dataNone.forgotten).toBe(false);
  });

  test('DELETE plain sign out keeps no tombstone: token gets UNAUTHENTICATED and forgotten:false', async () => {
    const { db, req } = setup();
    const { cookie, data } = await setupAccount(req);
    const other = createSession(db, data.user.id, 'Plain A');
    const otherCookie = 'buujai_session=' + other.token;
    const res = await req('DELETE', '/api/sessions/' + other.id, undefined, { cookie });
    expect(res.status).toBe(200);
    expect(db.query('SELECT COUNT(*) AS c FROM sessions WHERE id = ?').get(other.id).c).toBe(0);

    const denied = await req('GET', '/api/records', undefined, { cookie: otherCookie });
    expect(denied.status).toBe(401);
    expect((await body(denied)).error.code).toBe('UNAUTHENTICATED');
    const sess = await req('GET', '/api/session', undefined, { cookie: otherCookie });
    const dataSess = (await body(sess)).data;
    expect(dataSess.authenticated).toBe(false);
    expect(dataSess.forgotten).toBe(false);
    expect((await req('GET', '/api/records', undefined, { cookie })).status).toBe(200);
  });

  test('POST forget current session returns current:true, clears cookie and later calls get SESSION_FORGOTTEN', async () => {
    const { db, req } = setup();
    const { cookie, data } = await setupAccount(req);
    const row = db.query('SELECT * FROM sessions WHERE user_id = ?').get(data.user.id);
    const res = await req('POST', '/api/sessions/' + row.id + '/forget', undefined, { cookie });
    expect(res.status).toBe(200);
    expect((await body(res)).data).toEqual({ id: row.id, current: true });
    expect(res.headers.get('set-cookie')).toContain('Max-Age=0');
    const denied = await req('GET', '/api/records', undefined, { cookie });
    expect(denied.status).toBe(401);
    expect((await body(denied)).error.code).toBe('SESSION_FORGOTTEN');
    const sess = await req('GET', '/api/session', undefined, { cookie });
    expect((await body(sess)).data.forgotten).toBe(true);
  });

  test('POST forget validates id/not-found/expired/already-forgotten/auth/origin', async () => {
    const { db, req } = setup();
    const { cookie, data } = await setupAccount(req);
    for (const bad of ['abc', '0', '-1', '1.5']) {
      const res = await req('POST', '/api/sessions/' + bad + '/forget', undefined, { cookie });
      expect(res.status).toBe(422);
      expect((await body(res)).error.code).toBe('INVALID_SESSION_ID');
    }
    let res = await req('POST', '/api/sessions/999999/forget', undefined, { cookie });
    expect(res.status).toBe(404);
    expect((await body(res)).error.code).toBe('SESSION_NOT_FOUND');

    const other = createSession(db, data.user.id, 'Other');
    res = await req('POST', '/api/sessions/' + other.id + '/forget', undefined, { cookie });
    expect(res.status).toBe(200);
    res = await req('POST', '/api/sessions/' + other.id + '/forget', undefined, { cookie });
    expect(res.status).toBe(404);
    expect((await body(res)).error.code).toBe('SESSION_NOT_FOUND');

    const expired = createSession(db, data.user.id, 'Expired');
    db.query("UPDATE sessions SET expires_at = '2000-01-01T00:00:00.000Z' WHERE id = ?").run(expired.id);
    res = await req('POST', '/api/sessions/' + expired.id + '/forget', undefined, { cookie });
    expect(res.status).toBe(404);

    res = await req('POST', '/api/sessions/' + other.id + '/forget');
    expect(res.status).toBe(401);

    const target = createSession(db, data.user.id, 'Origin');
    res = await req('POST', '/api/sessions/' + target.id + '/forget', undefined, {
      cookie,
      origin: 'https://evil.example',
    });
    expect(res.status).toBe(403);
    expect((await body(res)).error.code).toBe('FORBIDDEN_ORIGIN');
    expect(db.query('SELECT revoked_at FROM sessions WHERE id = ?').get(target.id).revoked_at).toBeNull();
  });

  test('expired forgotten tombstone is deleted by GC and cookie reverts to UNAUTHENTICATED/forgotten:false', async () => {
    const { db, req } = setup();
    const { cookie, data } = await setupAccount(req);
    const target = createSession(db, data.user.id, 'Tombstone');
    const targetCookie = 'buujai_session=' + target.token;
    await req('POST', '/api/sessions/' + target.id + '/forget', undefined, { cookie });
    db.query("UPDATE sessions SET expires_at = '2000-01-01T00:00:00.000Z' WHERE id = ?").run(target.id);

    const list = await req('GET', '/api/sessions', undefined, { cookie });
    expect(list.status).toBe(200);
    expect(db.query('SELECT COUNT(*) AS c FROM sessions WHERE id = ?').get(target.id).c).toBe(0);

    const denied = await req('GET', '/api/records', undefined, { cookie: targetCookie });
    expect(denied.status).toBe(401);
    expect((await body(denied)).error.code).toBe('UNAUTHENTICATED');
    const sess = await req('GET', '/api/session', undefined, { cookie: targetCookie });
    const dataSess = (await body(sess)).data;
    expect(dataSess.authenticated).toBe(false);
    expect(dataSess.forgotten).toBe(false);
  });
});
