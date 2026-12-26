import { describe, expect, test } from 'bun:test';
import { openDatabase } from '../src/server/db/index.js';
import { createFetchHandler } from '../src/server/index.js';
import { seedInvite } from './helpers/auth.js';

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
const vaultEnvelope = (marker) => ({
  version: 3,
  alg: 'AES-GCM',
  kdf: '2SKD-PBKDF2-SHA-256+HKDF-SHA-256',
  iterations: 650000,
  salt: b64(16, marker),
  iv: b64(12, marker + 1),
  ciphertext: b64(48, marker + 2),
});

describe('PUT /api/account/idle-timeout', () => {
  test('updates users.idle_timeout_minutes and applies the new timeout from existing last_seen_at', async () => {
    const { db, req } = setup();
    const { cookie, data } = await setupAccount(req);
    let res = await req('PUT', '/api/account/idle-timeout', { minutes: 60 }, { cookie });
    expect(res.status).toBe(200);
    expect((await body(res)).data).toEqual({ idleTimeoutMinutes: 60 });
    expect(db.query('SELECT idle_timeout_minutes FROM users WHERE id = ?').get(data.user.id).idle_timeout_minutes).toBe(60);

    const sessionRow = db.query('SELECT * FROM sessions WHERE user_id = ?').get(data.user.id);
    // Idle for 45 minutes: still valid under a 60 minute timeout.
    db.query('UPDATE sessions SET last_seen_at = ? WHERE id = ?').run(
      new Date(Date.now() - 45 * 60000).toISOString(),
      sessionRow.id
    );
    res = await req('GET', '/api/records', undefined, { cookie });
    expect(res.status).toBe(200);

    // Idle for 61 minutes: rejected and deleted.
    db.query('UPDATE sessions SET last_seen_at = ? WHERE id = ?').run(
      new Date(Date.now() - 61 * 60000).toISOString(),
      sessionRow.id
    );
    res = await req('GET', '/api/records', undefined, { cookie });
    expect(res.status).toBe(401);
    expect((await body(res)).error.code).toBe('UNAUTHENTICATED');

    const login = await req('POST', '/api/session/login', { email: 'me@example.com', password: 'test-passphrase-2026' });
    const cookie2 = cookieFrom(login);
    res = await req('PUT', '/api/account/idle-timeout', { minutes: null }, { cookie: cookie2 });
    expect(res.status).toBe(200);
    expect((await body(res)).data).toEqual({ idleTimeoutMinutes: null });
    const sess2 = db.query('SELECT * FROM sessions ORDER BY id DESC LIMIT 1').get();
    db.query('UPDATE sessions SET last_seen_at = ? WHERE id = ?').run(
      new Date(Date.now() - 10 * 86400000).toISOString(),
      sess2.id
    );
    res = await req('GET', '/api/records', undefined, { cookie: cookie2 });
    expect(res.status).toBe(200);
  });

  test('accepts and enforces short 2 and 5 minute timeouts', async () => {
    const { db, req } = setup();
    const { cookie, data } = await setupAccount(req);
    for (const minutes of [2, 5]) {
      const res = await req('PUT', '/api/account/idle-timeout', { minutes }, { cookie });
      expect(res.status).toBe(200);
      expect((await body(res)).data).toEqual({ idleTimeoutMinutes: minutes });
      expect(
        db.query('SELECT idle_timeout_minutes FROM users WHERE id = ?').get(data.user.id).idle_timeout_minutes
      ).toBe(minutes);
    }

    // A 2-minute timeout allows 61 s idle (lazy touch threshold) and rejects 121 s.
    let res = await req('PUT', '/api/account/idle-timeout', { minutes: 2 }, { cookie });
    expect(res.status).toBe(200);
    const sessionRow = db.query('SELECT * FROM sessions WHERE user_id = ?').get(data.user.id);
    db.query('UPDATE sessions SET last_seen_at = ? WHERE id = ?').run(
      new Date(Date.now() - 61000).toISOString(),
      sessionRow.id
    );
    res = await req('GET', '/api/records', undefined, { cookie });
    expect(res.status).toBe(200);
    db.query('UPDATE sessions SET last_seen_at = ? WHERE id = ?').run(
      new Date(Date.now() - 121000).toISOString(),
      sessionRow.id
    );
    res = await req('GET', '/api/records', undefined, { cookie });
    expect(res.status).toBe(401);
    expect((await body(res)).error.code).toBe('UNAUTHENTICATED');
  });

  test('validates payloads, auth, origin and malformed JSON', async () => {
    const { req, fetch } = setup();
    const { cookie } = await setupAccount(req);
    for (const payload of [
      { minutes: 3 },
      { minutes: 45 },
      { minutes: '30' },
      { minutes: 30.5 },
      { minutes: true },
      {},
      { minutes: 30, extra: true },
      [30],
      null,
    ]) {
      const res = await req('PUT', '/api/account/idle-timeout', payload, { cookie });
      expect(res.status).toBe(422);
      expect((await body(res)).error.code).toBe('INVALID_IDLE_TIMEOUT');
    }
    const malformed = await fetch(
      new Request('http://localhost/api/account/idle-timeout', {
        method: 'PUT',
        headers: { 'content-type': 'application/json', cookie },
        body: '{bad',
      })
    );
    expect(malformed.status).toBe(400);
    expect((await body(malformed)).error.code).toBe('MALFORMED_JSON');
    const noCookie = await req('PUT', '/api/account/idle-timeout', { minutes: 30 });
    expect(noCookie.status).toBe(401);
    expect((await body(noCookie)).error.code).toBe('UNAUTHENTICATED');
    const evil = await req('PUT', '/api/account/idle-timeout', { minutes: 30 }, {
      cookie,
      origin: 'https://evil.example',
    });
    expect(evil.status).toBe(403);
    expect((await body(evil)).error.code).toBe('FORBIDDEN_ORIGIN');
  });
});

describe('POST /api/account/password', () => {
  test('changes password + vault atomically, revokes other sessions and keeps the current session', async () => {
    const { db, req } = setup();
    const { cookie, data } = await setupAccount(req);
    const oldVault = vaultEnvelope(1);
    await req('PUT', '/api/vault', oldVault, { cookie });
    const otherLogin = await req('POST', '/api/session/login', { email: 'me@example.com', password: 'test-passphrase-2026' });
    const otherCookie = cookieFrom(otherLogin);
    const beforeSessions = db.query('SELECT COUNT(*) AS c FROM sessions WHERE user_id = ?').get(data.user.id).c;
    expect(beforeSessions).toBe(2);
    const currentBefore = db.query('SELECT * FROM sessions WHERE token_hash IS NOT NULL ORDER BY id DESC').all();

    const newVault = vaultEnvelope(4);
    const res = await req(
      'POST',
      '/api/account/password',
      { currentPassword: 'test-passphrase-2026', newPassword: 'new-password-456', vault: newVault },
      { cookie }
    );
    expect(res.status).toBe(200);
    expect((await body(res)).data).toEqual({ changed: true });
    expect(res.headers.get('set-cookie')).toBeNull();

    const vaultRow = db.query('SELECT * FROM data_vault WHERE user_id = ?').get(data.user.id);
    expect(vaultRow.salt).toBe(newVault.salt);
    expect(vaultRow.iv).toBe(newVault.iv);
    expect(vaultRow.ciphertext).toBe(newVault.ciphertext);
    expect(vaultRow.iterations).toBe(650000);

    // Current session remains valid; other sessions are deleted.
    expect((await req('GET', '/api/records', undefined, { cookie })).status).toBe(200);
    const other = await req('GET', '/api/records', undefined, { cookie: otherCookie });
    expect(other.status).toBe(401);
    expect((await body(other)).error.code).toBe('UNAUTHENTICATED');
    expect(db.query('SELECT COUNT(*) AS c FROM sessions WHERE user_id = ?').get(data.user.id).c).toBe(1);
    expect(currentBefore.length).toBe(2);

    // Old password no longer logs in; new password does.
    const oldLogin = await req('POST', '/api/session/login', { email: 'me@example.com', password: 'test-passphrase-2026' });
    expect(oldLogin.status).toBe(401);
    expect((await body(oldLogin)).error.code).toBe('INVALID_CREDENTIALS');
    const newLogin = await req('POST', '/api/session/login', { email: 'me@example.com', password: 'new-password-456' });
    expect(newLogin.status).toBe(200);

    // No plaintext password is stored or returned.
    const userRow = db.query('SELECT * FROM users WHERE id = ?').get(data.user.id);
    expect(userRow.password_hash).not.toBe('test-passphrase-2026');
    expect(userRow.password_hash).not.toBe('new-password-456');
    expect(userRow.password_hash).toMatch(/^\$argon2/);
    const dump = JSON.stringify(db.query('SELECT * FROM data_vault').all()) + JSON.stringify(db.query('SELECT * FROM encrypted_records').all());
    expect(dump).not.toContain('test-passphrase-2026');
    expect(dump).not.toContain('new-password-456');
  });

  test('wrong current password is 401 without changing anything', async () => {
    const { db, req } = setup();
    const { cookie, data } = await setupAccount(req);
    await req('PUT', '/api/vault', vaultEnvelope(1), { cookie });
    const hashBefore = db.query('SELECT password_hash FROM users WHERE id = ?').get(data.user.id).password_hash;
    const vaultBefore = db.query('SELECT * FROM data_vault WHERE user_id = ?').get(data.user.id);
    const sessionsBefore = db.query('SELECT id FROM sessions ORDER BY id').all();
    const res = await req(
      'POST',
      '/api/account/password',
      { currentPassword: 'wrong-password', newPassword: 'new-password-456', vault: vaultEnvelope(4) },
      { cookie }
    );
    expect(res.status).toBe(401);
    expect((await body(res)).error.code).toBe('INVALID_PASSWORD');
    expect(db.query('SELECT password_hash FROM users WHERE id = ?').get(data.user.id).password_hash).toBe(hashBefore);
    expect(db.query('SELECT * FROM data_vault WHERE user_id = ?').get(data.user.id)).toEqual(vaultBefore);
    expect(db.query('SELECT id FROM sessions ORDER BY id').all()).toEqual(sessionsBefore);
    expect((await req('GET', '/api/records', undefined, { cookie })).status).toBe(200);
  });

  test('validates strict keys, password rules and vault envelope', async () => {
    const { req, fetch } = setup();
    const { cookie } = await setupAccount(req);
    const valid = () => ({
      currentPassword: 'test-passphrase-2026',
      newPassword: 'new-password-456',
      vault: vaultEnvelope(4),
    });
    const cases = [
      [{ ...valid(), newPassword: 'short' }, 422, 'INVALID_PASSWORD'],
      [{ ...valid(), newPassword: 'a'.repeat(14) }, 422, 'INVALID_PASSWORD'],
      [{ ...valid(), newPassword: 'passwordpassword' }, 422, 'PASSWORD_BLOCKED'],
      [{ ...valid(), newPassword: 'test-passphrase-2026' }, 422, 'PASSWORD_UNCHANGED'],
      [{ ...valid(), currentPassword: '' }, 422, 'INVALID_PASSWORD'],
      [{ ...valid(), currentPassword: 123 }, 422, 'INVALID_PASSWORD'],
      [{ ...valid(), newPassword: 'x'.repeat(201) }, 422, 'INVALID_PASSWORD'],
      [{ ...valid(), vault: { ...vaultEnvelope(4), ciphertext: 'AAAA' } }, 422, 'INVALID_VAULT'],
      [{ ...valid(), vault: null }, 422, 'INVALID_VAULT'],
      [{ ...valid(), extra: true }, 422, 'INVALID_REQUEST'],
      [{ newPassword: 'new-password-456', vault: vaultEnvelope(4) }, 422, 'INVALID_PASSWORD'],
    ];
    for (const [payload, status, code] of cases) {
      const res = await req('POST', '/api/account/password', payload, { cookie });
      expect(res.status).toBe(status);
      expect((await body(res)).error.code).toBe(code);
    }
    const blocked = await req(
      'POST',
      '/api/account/password',
      { ...valid(), newPassword: 'passwordpassword' },
      { cookie }
    );
    expect((await body(blocked)).error.message).toBe(
      'This password is too common or easy to guess. Choose a different password.'
    );
    // Context-blocked new password (email local part repeated) is rejected.
    const ctx = setup();
    const ctxAccount = await setupAccount(ctx.req, 'aliceandbob@example.com');
    const contextBlocked = await ctx.req(
      'POST',
      '/api/account/password',
      {
        currentPassword: 'test-passphrase-2026',
        newPassword: 'aliceandbobaliceandbob',
        vault: vaultEnvelope(4),
      },
      { cookie: ctxAccount.cookie }
    );
    expect(contextBlocked.status).toBe(422);
    expect((await body(contextBlocked)).error.code).toBe('PASSWORD_BLOCKED');
    const noCookie = await req('POST', '/api/account/password', valid());
    expect(noCookie.status).toBe(401);
    expect((await body(noCookie)).error.code).toBe('UNAUTHENTICATED');
    const evil = await req('POST', '/api/account/password', valid(), {
      cookie,
      origin: 'https://evil.example',
    });
    expect(evil.status).toBe(403);
    expect((await body(evil)).error.code).toBe('FORBIDDEN_ORIGIN');
    const malformed = await fetch(
      new Request('http://localhost/api/account/password', {
        method: 'POST',
        headers: { 'content-type': 'application/json', cookie },
        body: '{bad',
      })
    );
    expect(malformed.status).toBe(400);
    expect((await body(malformed)).error.code).toBe('MALFORMED_JSON');
  });
});

describe('POST /api/account/delete', () => {
  test('deletes account, vault, records, sessions and legacy tables and clears the cookie', async () => {
    const { db, req } = setup();
    const { cookie, data } = await setupAccount(req);
    await req('PUT', '/api/vault', vaultEnvelope(1), { cookie });
    const recordRes = await req(
      'PUT',
      '/api/records/0123456789abcdef0123456789abcdef',
      { iv: b64(12, 2), ciphertext: b64(48, 3) },
      { cookie }
    );
    expect(recordRes.status).toBe(200);
    await req('POST', '/api/session/login', { email: 'me@example.com', password: 'test-passphrase-2026' });
    db.run('CREATE TABLE IF NOT EXISTS transactions (id INTEGER)');
    db.query("UPDATE app_meta SET value = 'pending' WHERE key = 'data_migration'").run();

    const res = await req('POST', '/api/account/delete', { password: 'test-passphrase-2026' }, { cookie });
    expect(res.status).toBe(204);
    const setCookie = res.headers.get('set-cookie');
    expect(setCookie).toContain('buujai_session=;');
    expect(setCookie).toContain('Max-Age=0');
    expect(setCookie).toContain('HttpOnly');
    expect(setCookie).toContain('Path=/');
    expect(setCookie).toContain('SameSite=Lax');
    expect(setCookie).not.toContain('Secure');

    expect(db.query('SELECT COUNT(*) AS c FROM encrypted_records').get().c).toBe(0);
    expect(db.query('SELECT COUNT(*) AS c FROM data_vault').get().c).toBe(0);
    expect(db.query('SELECT COUNT(*) AS c FROM sessions').get().c).toBe(0);
    expect(db.query('SELECT COUNT(*) AS c FROM users').get().c).toBe(0);
    expect(db.query("SELECT value FROM app_meta WHERE key = 'data_migration'").get().value).toBe('done');
    const tables = db
      .query("SELECT name FROM sqlite_master WHERE type = 'table'")
      .all()
      .map((r) => r.name);
    expect(tables).not.toContain('transactions');

    const oldCookie = await req('GET', '/api/records', undefined, { cookie });
    expect(oldCookie.status).toBe(401);
    const sessionRes = await req('GET', '/api/session', undefined, { cookie });
    const sessionData = (await body(sessionRes)).data;
    expect(sessionData).toMatchObject({
      authenticated: false,
      setupRequired: true,
      user: null,
      expiresAt: null,
      vaultExists: false,
      migrationRequired: false,
      idleTimeoutMinutes: 30,
    });
    const newInvite = seedInvite(db, { email: 'new@example.com' });
    let canSetup = await req('POST', '/api/session/setup', {
      email: 'new@example.com',
      password: 'test-passphrase-2026',
      invite: newInvite,
    });
    expect(canSetup.status).toBe(201);
    expect(data.user.id).toBe(1);
  });

  test('wrong password changes nothing; invalid payloads/auth/origin are rejected', async () => {
    const { db, req, fetch } = setup();
    const { cookie, data } = await setupAccount(req);
    await req('PUT', '/api/vault', vaultEnvelope(1), { cookie });

    const wrong = await req('POST', '/api/account/delete', { password: 'wrong-password' }, { cookie });
    expect(wrong.status).toBe(401);
    expect((await body(wrong)).error.code).toBe('INVALID_PASSWORD');
    expect(db.query('SELECT COUNT(*) AS c FROM users WHERE id = ?').get(data.user.id).c).toBe(1);
    expect(db.query('SELECT COUNT(*) AS c FROM data_vault').get().c).toBe(1);

    for (const [payload, code] of [
      [{}, 'INVALID_PASSWORD'],
      [{ password: '' }, 'INVALID_PASSWORD'],
      [{ password: 123 }, 'INVALID_PASSWORD'],
      [{ password: 'test-passphrase-2026', extra: true }, 'INVALID_REQUEST'],
    ]) {
      const res = await req('POST', '/api/account/delete', payload, { cookie });
      expect(res.status).toBe(422);
      expect((await body(res)).error.code).toBe(code);
    }
    const noCookie = await req('POST', '/api/account/delete', { password: 'test-passphrase-2026' });
    expect(noCookie.status).toBe(401);
    expect((await body(noCookie)).error.code).toBe('UNAUTHENTICATED');
    const evil = await req(
      'POST',
      '/api/account/delete',
      { password: 'test-passphrase-2026' },
      { cookie, origin: 'https://evil.example' }
    );
    expect(evil.status).toBe(403);
    expect((await body(evil)).error.code).toBe('FORBIDDEN_ORIGIN');
    const malformed = await fetch(
      new Request('http://localhost/api/account/delete', {
        method: 'POST',
        headers: { 'content-type': 'application/json', cookie },
        body: '{bad',
      })
    );
    expect(malformed.status).toBe(400);
    expect((await body(malformed)).error.code).toBe('MALFORMED_JSON');
  });

  test('clearing cookie is Secure over HTTPS / X-Forwarded-Proto with trustProxy', async () => {
    const { req } = setup({ trustProxy: true });
    const { cookie } = await setupAccount(req);
    const res = await req(
      'POST',
      '/api/account/delete',
      { password: 'test-passphrase-2026' },
      { cookie, 'x-forwarded-proto': 'https' }
    );
    expect(res.status).toBe(204);
    expect(res.headers.get('set-cookie')).toContain('Secure');
  });

  test('legacy account/password and account/delete password checks obey persistent lockout', async () => {
    {
      const { db, req } = setup();
      const { cookie } = await setupAccount(req);
      for (let i = 0; i < 5; i++) {
        const res = await req(
          'POST',
          '/api/account/password',
          {
            currentPassword: 'wrong-passphrase-2026',
            newPassword: 'new-password-456',
            vault: vaultEnvelope(4),
          },
          { cookie }
        );
        expect(res.status).toBe(401);
      }
      const locked = await req(
        'POST',
        '/api/account/password',
        {
          currentPassword: 'test-passphrase-2026',
          newPassword: 'new-password-456',
          vault: vaultEnvelope(4),
        },
        { cookie }
      );
      expect(locked.status).toBe(429);
      expect((await body(locked)).error.code).toBe('TOO_MANY_ATTEMPTS');
      db.query('UPDATE users SET locked_until = ?').run(new Date(Date.now() - 1000).toISOString());
      const unlocked = await req(
        'POST',
        '/api/account/password',
        {
          currentPassword: 'test-passphrase-2026',
          newPassword: 'new-password-456',
          vault: vaultEnvelope(4),
        },
        { cookie }
      );
      expect(unlocked.status).toBe(200);
      const row = db.query('SELECT * FROM users WHERE id = ?').get(1);
      expect(row.failed_login_attempts).toBe(0);
      expect(row.locked_until).toBeNull();
    }
    {
      const { db, req } = setup();
      const { cookie } = await setupAccount(req);
      for (let i = 0; i < 5; i++) {
        const res = await req(
          'POST',
          '/api/account/delete',
          { password: 'wrong-passphrase-2026' },
          { cookie }
        );
        expect(res.status).toBe(401);
      }
      const locked = await req(
        'POST',
        '/api/account/delete',
        { password: 'test-passphrase-2026' },
        { cookie }
      );
      expect(locked.status).toBe(429);
      expect((await body(locked)).error.code).toBe('TOO_MANY_ATTEMPTS');
      // A successful password check resets the persistent counter.
      db.query('UPDATE users SET locked_until = ?').run(new Date(Date.now() - 1000).toISOString());
      const okRes = await req(
        'POST',
        '/api/account/delete',
        { password: 'wrong-passphrase-2026' },
        { cookie }
      );
      expect(okRes.status).toBe(401);
      const row = db.query('SELECT failed_login_attempts FROM users WHERE id = 1').get();
      expect(row.failed_login_attempts).toBe(1);
    }
  });

  test('sessions list and responses never expose hashes, tokens or idle settings beyond shape', async () => {
    const { db, req } = setup();
    const { cookie, data } = await setupAccount(req);
    const list = await req('GET', '/api/sessions', undefined, { cookie });
    const listJson = JSON.stringify((await body(list)).data);
    expect(listJson).not.toContain('password_hash');
    expect(listJson).not.toContain('token_hash');
    expect(listJson).not.toContain('idleTimeoutMinutes');
    expect(listJson).not.toContain('idle_timeout_minutes');
    const items = JSON.parse(listJson).items;
    for (const item of items) {
      expect(Object.keys(item).sort()).toEqual([
        'createdAt',
        'current',
        'expiresAt',
        'id',
        'lastSeenAt',
        'userAgent',
      ]);
    }
    const passwordRes = await req(
      'POST',
      '/api/account/password',
      { currentPassword: 'test-passphrase-2026', newPassword: 'new-password-456', vault: vaultEnvelope(4) },
      { cookie }
    );
    const text = await passwordRes.text();
    expect(text).not.toContain('test-passphrase-2026');
    expect(text).not.toContain('new-password-456');
    const hash = db.query('SELECT password_hash FROM users WHERE id = ?').get(data.user.id).password_hash;
    expect(hash).not.toContain('new-password-456');
  });
});
