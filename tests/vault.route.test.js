import { describe, expect, test } from 'bun:test';
import { openDatabase } from '../src/server/db/index.js';
import { createFetchHandler } from '../src/server/index.js';
import { createSession, hashPassword } from '../src/server/services/auth.js';
import { seedAuth } from './helpers/auth.js';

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

async function body(res) {
  return res.status === 204 ? null : res.json();
}

const b64 = (bytes, fill) => Buffer.alloc(bytes, fill).toString('base64');
const PASSWORD = 'test-passphrase-2026';

function validVault(over = {}) {
  return {
    version: 3,
    alg: 'AES-GCM',
    kdf: '2SKD-PBKDF2-SHA-256+HKDF-SHA-256',
    iterations: 650000,
    salt: b64(16, 1),
    iv: b64(12, 2),
    ciphertext: b64(48, 3),
    ...over,
  };
}

describe('GET/PUT /api/vault', () => {
  test('GET no vault, PUT valid v3, GET returns fields and updatedAt; DB has no plaintext', async () => {
    const { db, auth, req } = await setup();
    const cookie = auth.cookie;
    let res = await req('GET', '/api/vault', undefined, { cookie });
    expect(res.status).toBe(200);
    expect(res.headers.get('cache-control')).toBe('no-store');
    expect((await body(res)).data).toEqual({ exists: false, migrationRequired: false });

    const payload = validVault();
    res = await req('PUT', '/api/vault', payload, { cookie });
    expect(res.status).toBe(200);
    const saved = (await body(res)).data;
    expect(saved.exists).toBe(true);
    expect(saved.version).toBe(3);
    expect(saved.alg).toBe('AES-GCM');
    expect(saved.kdf).toBe('2SKD-PBKDF2-SHA-256+HKDF-SHA-256');
    expect(saved.iterations).toBe(650000);
    expect(saved.salt).toBe(payload.salt);
    expect(saved.iv).toBe(payload.iv);
    expect(saved.ciphertext).toBe(payload.ciphertext);
    expect(typeof saved.updatedAt).toBe('string');
    expect(saved.migrationRequired).toBe(false);

    res = await req('GET', '/api/vault', undefined, { cookie });
    const fetched = (await body(res)).data;
    expect(fetched).toEqual(saved);

    const row = db.query('SELECT * FROM data_vault WHERE user_id = ?').get(auth.userId);
    expect(row.version).toBe(3);
    expect(row.salt).toBe(payload.salt);
    expect(JSON.stringify(row)).not.toContain('password');
    expect(JSON.stringify(row)).not.toContain('secret');
  });

  test('rejects invalid vault payloads with 422 INVALID_VAULT and keeps previous vault', async () => {
    const { auth, req } = await setup();
    const cookie = auth.cookie;
    const original = validVault();
    expect((await req('PUT', '/api/vault', original, { cookie })).status).toBe(200);

    const invalid = [
      validVault({ version: 2 }),
      validVault({ version: 4 }),
      validVault({ alg: 'AES-CBC' }),
      validVault({ kdf: 'PBKDF2-SHA-256' }),
      validVault({ iterations: 99999 }),
      validVault({ iterations: 2000001 }),
      validVault({ iterations: 1000.5 }),
      validVault({ salt: b64(15, 1) }),
      validVault({ iv: b64(11, 2) }),
      validVault({ ciphertext: b64(47, 3) }),
      validVault({ salt: 'not base64!!' }),
      validVault({ salt: b64(16, 1) + '\n' }),
      { ...validVault(), extra: true },
    ];
    const missing = validVault();
    delete missing.ciphertext;
    invalid.push(missing);
    for (const payload of invalid) {
      const res = await req('PUT', '/api/vault', payload, { cookie });
      expect(res.status, JSON.stringify(payload)).toBe(422);
      expect((await body(res)).error.code).toBe('INVALID_VAULT');
    }
    const res = await req('GET', '/api/vault', undefined, { cookie });
    const data = (await body(res)).data;
    expect(data.ciphertext).toBe(original.ciphertext);
    expect(data.salt).toBe(original.salt);
  });

  test('unauthenticated and removed DELETE /api/vault return 401 and 404 authenticated', async () => {
    const { req } = await setup();
    for (const method of ['GET', 'PUT', 'DELETE']) {
      const res = await req(method, '/api/vault', method === 'PUT' ? validVault() : undefined);
      expect(res.status).toBe(401);
      expect((await body(res)).error.code).toBe('UNAUTHENTICATED');
    }
    const { auth, req: authReq } = await setup();
    const res = await authReq('DELETE', '/api/vault', undefined, { cookie: auth.cookie });
    expect(res.status).toBe(404);
    expect((await body(res)).error.code).toBe('NOT_FOUND');
  });
});

describe('POST /api/vault/reset', () => {
  test('password-confirmed reset clears vault, records and sessions; keeps users/app_meta/legacy; clears cookie', async () => {
    const { db, auth, req } = await setup();
    const cookie = auth.cookie;
    await req('PUT', '/api/vault', validVault(), { cookie });
    await req(
      'PUT',
      '/api/records/' + 'a'.repeat(32),
      { iv: b64(12, 2), ciphertext: b64(20, 3) },
      { cookie }
    );
    db.run('CREATE TABLE legacy_pending (marker TEXT)');
    db.query("INSERT INTO legacy_pending VALUES ('keep me')").run();
    db.query("UPDATE app_meta SET value = 'pending' WHERE key = 'data_migration'").run();
    await req('POST', '/api/session/login', { email: 'me@example.com', password: PASSWORD });

    const res = await req('POST', '/api/vault/reset', { email: ' ME@EXAMPLE.COM ', password: PASSWORD });
    expect(res.status).toBe(204);
    const setCookie = res.headers.get('set-cookie');
    expect(setCookie).toContain('buujai_session=;');
    expect(setCookie).toContain('Max-Age=0');
    expect(setCookie).not.toContain('Secure');
    expect(res.headers.get('cache-control')).toBe('no-store');
    expect(db.query('SELECT COUNT(*) AS c FROM data_vault').get().c).toBe(0);
    expect(db.query('SELECT COUNT(*) AS c FROM encrypted_records').get().c).toBe(0);
    expect(db.query('SELECT COUNT(*) AS c FROM sessions').get().c).toBe(0);
    expect(db.query('SELECT COUNT(*) AS c FROM users').get().c).toBe(1);
    expect(db.query('SELECT COUNT(*) AS c FROM legacy_pending').get().c).toBe(1);
    expect(db.query("SELECT value FROM app_meta WHERE key = 'data_migration'").get().value).toBe('pending');

    // Idempotent with a fresh session and no vault/records.
    const again = createSession(db, auth.userId, 'New Browser');
    const res2 = await req(
      'POST',
      '/api/vault/reset',
      { email: 'me@example.com', password: PASSWORD },
      { cookie: `buujai_session=${again.token}` }
    );
    expect(res2.status).toBe(204);
  });

  test('reset clears cookie Secure over HTTPS with trustProxy and enforces Origin', async () => {
    const { db, auth, req } = await setup({ trustProxy: true });
    const evil = await req(
      'POST',
      '/api/vault/reset',
      { email: 'me@example.com', password: PASSWORD },
      { origin: 'https://evil.example' }
    );
    expect(evil.status).toBe(403);
    expect((await body(evil)).error.code).toBe('FORBIDDEN_ORIGIN');
    expect(db.query('SELECT COUNT(*) AS c FROM sessions').get().c).toBe(1);
    void auth;
    const res = await req(
      'POST',
      '/api/vault/reset',
      { email: 'me@example.com', password: PASSWORD },
      { 'x-forwarded-proto': 'https' }
    );
    expect(res.status).toBe(204);
    expect(res.headers.get('set-cookie')).toContain('Secure');
  });

  test('wrong password and unknown email return identical 401 INVALID_CREDENTIALS with no changes', async () => {
    const { db, req } = await setup();
    db.query(
      `INSERT INTO data_vault (user_id, version, alg, kdf, iterations, salt, iv, ciphertext, created_at, updated_at)
       VALUES (?, 3, 'AES-GCM', '2SKD-PBKDF2-SHA-256+HKDF-SHA-256', 650000, ?, ?, ?, '2026-01-01', '2026-01-01')`
    ).run(/* auth user id */ db.query('SELECT id FROM users LIMIT 1').get().id, b64(16, 1), b64(12, 2), b64(48, 3));
    const wrong = await req('POST', '/api/vault/reset', { email: 'me@example.com', password: 'wrong-passphrase-2026' });
    const unknown = await req('POST', '/api/vault/reset', { email: 'nobody@example.com', password: PASSWORD });
    expect(wrong.status).toBe(401);
    expect(unknown.status).toBe(401);
    const a = (await body(wrong)).error;
    const b = (await body(unknown)).error;
    expect(a.code).toBe('INVALID_CREDENTIALS');
    expect(b.code).toBe('INVALID_CREDENTIALS');
    expect(a.message).toBe('Invalid email or password');
    expect(b.message).toBe(a.message);
    expect(db.query('SELECT COUNT(*) AS c FROM data_vault').get().c).toBe(1);
    expect(db.query('SELECT COUNT(*) AS c FROM users').get().c).toBe(1);
  });

  test('validates payloads, no-account generic invalid credentials and extra keys', async () => {
    {
      const db = openDatabase(':memory:');
      const fetch = createFetchHandler(db);
      const res = await fetch(
        new Request('http://localhost/api/vault/reset', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ email: 'me@example.com', password: PASSWORD }),
        })
      );
      expect(res.status).toBe(401);
      expect(await res.json()).toEqual({
        error: { code: 'INVALID_CREDENTIALS', message: 'Invalid email or password' },
      });
    }
    const { req } = await setup();
    const cases = [
      [{ email: 'me@example.com', password: PASSWORD, extra: true }, 422, 'INVALID_REQUEST'],
      [{ email: 'not-an-email', password: PASSWORD }, 422, 'INVALID_EMAIL'],
      [{ email: 'me@example.com', password: '' }, 422, 'INVALID_PASSWORD'],
      [{ email: 'me@example.com', password: 123 }, 422, 'INVALID_PASSWORD'],
      [null, 422, 'INVALID_REQUEST'],
      [[], 422, 'INVALID_REQUEST'],
    ];
    for (const [payload, status, code] of cases) {
      const res = await req('POST', '/api/vault/reset', payload);
      expect(res.status).toBe(status);
      expect((await body(res)).error.code).toBe(code);
    }
    const malformed = await req('POST', '/api/vault/reset', '{bad');
    expect(malformed.status).toBe(400);
    expect((await body(malformed)).error.code).toBe('MALFORMED_JSON');
  });

  test('5 failed reset attempts lock the account and share the login limit', async () => {
    const { db, req } = await setup();
    for (let i = 0; i < 5; i++) {
      const res = await req('POST', '/api/vault/reset', {
        email: 'me@example.com',
        password: 'wrong-passphrase-2026',
      });
      expect(res.status).toBe(401);
    }
    const sixth = await req('POST', '/api/vault/reset', {
      email: 'me@example.com',
      password: PASSWORD,
    });
    expect(sixth.status).toBe(429);
    expect((await body(sixth)).error.code).toBe('TOO_MANY_ATTEMPTS');
    expect(sixth.headers.get('retry-after')).toBeTruthy();
    const login = await req('POST', '/api/session/login', {
      email: 'me@example.com',
      password: PASSWORD,
    });
    expect(login.status).toBe(429);
    expect((await body(login)).error.code).toBe('TOO_MANY_ATTEMPTS');
    const row = db.query('SELECT * FROM users WHERE email = ?').get('me@example.com');
    expect(row.failed_login_attempts).toBe(5);
    expect(row.locked_until).toBeTruthy();
  });
});
