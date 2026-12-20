import { describe, expect, test } from 'bun:test';
import { openDatabase } from '../src/server/db/index.js';
import { createFetchHandler } from '../src/server/index.js';
import { seedAuth } from './helpers/auth.js';

function setup() {
  const db = openDatabase(':memory:');
  const auth = seedAuth(db);
  const fetch = createFetchHandler(db);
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

describe('GET/PUT/DELETE /api/vault', () => {
  test('GET no vault, PUT valid v3, GET returns fields and updatedAt; DB has no plaintext', async () => {
    const { db, auth, req } = setup();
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

    const row = db.query('SELECT * FROM data_vault WHERE id = 1').get();
    expect(row.version).toBe(3);
    expect(row.salt).toBe(payload.salt);
    expect(JSON.stringify(row)).not.toContain('password');
    expect(JSON.stringify(row)).not.toContain('secret');
  });

  test('rejects invalid vault payloads with 422 INVALID_VAULT and keeps previous vault', async () => {
    const { auth, req } = setup();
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

  test('DELETE deletes vault + encrypted records atomically, is idempotent and keeps legacy pending tables', async () => {
    const { db, auth, req } = setup();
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
    await req(
      'PUT',
      '/api/vault',
      validVault(),
      { cookie }
    );

    let res = await req('DELETE', '/api/vault', undefined, { cookie });
    expect(res.status).toBe(204);
    expect(db.query('SELECT COUNT(*) AS c FROM data_vault').get().c).toBe(0);
    expect(db.query('SELECT COUNT(*) AS c FROM encrypted_records').get().c).toBe(0);
    expect(db.query('SELECT COUNT(*) AS c FROM legacy_pending').get().c).toBe(1);
    expect(db.query("SELECT value FROM app_meta WHERE key = 'data_migration'").get().value).toBe('pending');

    res = await req('DELETE', '/api/vault', undefined, { cookie });
    expect(res.status).toBe(204);
  });

  test('unauthenticated GET/PUT/DELETE return 401 UNAUTHENTICATED', async () => {
    const { req } = setup();
    for (const method of ['GET', 'PUT', 'DELETE']) {
      const res = await req(method, '/api/vault', method === 'PUT' ? validVault() : undefined);
      expect(res.status).toBe(401);
      expect((await body(res)).error.code).toBe('UNAUTHENTICATED');
    }
  });
});
