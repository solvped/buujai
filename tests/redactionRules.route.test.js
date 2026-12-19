import { describe, expect, test } from 'bun:test';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Database } from 'bun:sqlite';
import { openDatabase } from '../src/server/db/index.js';
import { createFetchHandler } from '../src/server/index.js';
import { seedAuth } from './helpers/auth.js';

function setup(db = openDatabase(':memory:')) {
  const auth = seedAuth(db);
  const fetch = createFetchHandler(db);
  /**
   * @param {string} method
   * @param {string} path
   * @param {unknown} [body]
   * @param {{authenticated?: boolean}} [opts]
   */
  const req = (method, path, body, opts = {}) => {
    const headers = opts.authenticated === false ? {} : { cookie: auth.cookie };
    if (body !== undefined) headers['content-type'] = 'application/json';
    return fetch(
      new Request('http://localhost' + path, {
        method,
        headers,
        body: body === undefined ? undefined : JSON.stringify(body),
      })
    );
  };
  return { db, req, auth };
}

async function body(res) {
  return res.status === 204 ? null : res.json();
}

const VALID_IV = 'AAAAAAAAAAAAAAAA'; // 12 zero bytes base64
const VALID_SALT = 'AAAAAAAAAAAAAAAAAAAAAA=='; // 16 zero bytes base64
const VALID_CIPHERTEXT = btoa('opaque-encrypted-payload');

function validPayload() {
  return {
    version: 2,
    alg: 'AES-GCM',
    kdf: 'PBKDF2-SHA-256',
    iterations: 600000,
    salt: VALID_SALT,
    iv: VALID_IV,
    ciphertext: VALID_CIPHERTEXT,
  };
}

describe('GET/PUT/DELETE /api/redaction-rules (v2)', () => {
  test('GET returns exists:false when no vault exists', async () => {
    const { req } = setup();
    const res = await req('GET', '/api/redaction-rules');
    expect(res.status).toBe(200);
    expect((await body(res)).data).toEqual({ exists: false });
  });

  test('PUT stores the opaque v2 envelope and GET returns it without plaintext/key data', async () => {
    const { db, req } = setup();
    const payload = validPayload();
    const put = await req('PUT', '/api/redaction-rules', payload);
    expect(put.status).toBe(200);
    const { data } = await body(put);
    expect(data).toMatchObject({
      exists: true,
      version: 2,
      alg: 'AES-GCM',
      kdf: 'PBKDF2-SHA-256',
      iterations: 600000,
      salt: VALID_SALT,
      iv: VALID_IV,
      ciphertext: VALID_CIPHERTEXT,
    });
    expect(typeof data.updatedAt).toBe('string');

    const get = await body(await req('GET', '/api/redaction-rules'));
    expect(get.data).toEqual(data);

    const row = db.query('SELECT * FROM redaction_vault WHERE id = 1').get();
    expect(row).toBeTruthy();
    expect(JSON.stringify(row)).not.toContain('John Smith');
    expect(JSON.stringify(row)).not.toContain('correct horse');
    expect(JSON.stringify(data)).not.toContain('John Smith');
  });

  test('a second PUT replaces the vault and advances updatedAt', async () => {
    const { req } = setup();
    const first = await body(await req('PUT', '/api/redaction-rules', validPayload()));
    await new Promise((resolve) => setTimeout(resolve, 5));
    const secondPayload = validPayload();
    secondPayload.iterations = 700000;
    secondPayload.salt = Buffer.alloc(16, 7).toString('base64');
    secondPayload.iv = Buffer.alloc(12, 7).toString('base64');
    secondPayload.ciphertext = btoa('replacement-encrypted-payload');
    const second = await body(await req('PUT', '/api/redaction-rules', secondPayload));
    expect(second.data.iterations).toBe(700000);
    expect(second.data.salt).toBe(secondPayload.salt);
    expect(second.data.ciphertext).toBe(secondPayload.ciphertext);
    expect(Date.parse(second.data.updatedAt)).toBeGreaterThanOrEqual(Date.parse(first.data.updatedAt));
    const get = await body(await req('GET', '/api/redaction-rules'));
    expect(get.data).toEqual(second.data);
  });

  test('invalid payloads return 422/413 and leave the stored vault unchanged', async () => {
    const { db, req } = setup();
    const good = validPayload();
    await req('PUT', '/api/redaction-rules', good);
    const before = db.query('SELECT * FROM redaction_vault WHERE id = 1').get();

    const invalidPayloads = [
      { ...good, version: 1 },
      { ...good, version: 3 },
      { ...good, alg: 'none' },
      { ...good, kdf: 'scrypt' },
      (() => {
        const p = { ...good };
        delete p.iterations;
        return p;
      })(),
      { ...good, iterations: 99999 },
      { ...good, iterations: 2000001 },
      { ...good, iterations: 600000.5 },
      { ...good, salt: btoa('too-short') },
      { ...good, salt: 'not base64!!!!!!!!!!!!!!!' },
      { ...good, iv: 'not-base64!!!!!!' },
      { ...good, iv: btoa('short') },
      { ...good, ciphertext: 'not base64!' },
      { ...good, ciphertext: '' },
      (() => {
        const p = { ...good };
        delete p.salt;
        return p;
      })(),
      { ...good, extra: true },
      { ...good, password: 'secret' },
    ];
    for (const payload of invalidPayloads) {
      const res = await req('PUT', '/api/redaction-rules', payload);
      expect(res.status).toBe(422);
      expect((await body(res)).error.code).toBe('INVALID_VAULT');
    }

    const tooLarge = await req('PUT', '/api/redaction-rules', {
      ...good,
      ciphertext: 'A'.repeat(1_048_576 + 4),
    });
    expect(tooLarge.status).toBe(413);
    expect((await body(tooLarge)).error.code).toBe('VAULT_TOO_LARGE');

    const after = db.query('SELECT * FROM redaction_vault WHERE id = 1').get();
    expect(after).toEqual(before);
  });

  test('DELETE is idempotent, returns 204 and clears the vault', async () => {
    const { req } = setup();
    await req('PUT', '/api/redaction-rules', validPayload());
    expect((await req('DELETE', '/api/redaction-rules')).status).toBe(204);
    expect((await req('DELETE', '/api/redaction-rules')).status).toBe(204);
    expect((await body(await req('GET', '/api/redaction-rules'))).data).toEqual({ exists: false });
  });

  test('malformed JSON is 400 MALFORMED_JSON', async () => {
    const db = openDatabase(':memory:');
    const auth = seedAuth(db);
    const handler = createFetchHandler(db);
    const malformed = await handler(
      new Request('http://localhost/api/redaction-rules', {
        method: 'PUT',
        headers: { 'content-type': 'application/json', cookie: auth.cookie },
        body: '{bad json',
      })
    );
    expect(malformed.status).toBe(400);
    expect((await malformed.json()).error.code).toBe('MALFORMED_JSON');
  });

  test('all three endpoints require authentication', async () => {
    const { req } = setup();
    for (const method of ['GET', 'PUT', 'DELETE']) {
      const res = await req(
        method,
        '/api/redaction-rules',
        method === 'PUT' ? validPayload() : undefined,
        { authenticated: false }
      );
      expect(res.status).toBe(401);
      expect((await body(res)).error.code).toBe('UNAUTHENTICATED');
    }
  });
});

describe('009.1 legacy redaction_vault migration', () => {
  test('old schema (missing kdf/iterations/salt) is dropped and recreated empty', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'buujai-vault-legacy-'));
    const file = path.join(dir, 'legacy.sqlite');
    try {
      const legacy = new Database(file, { create: true });
      legacy.run(`
        CREATE TABLE redaction_vault (
          id         INTEGER PRIMARY KEY CHECK (id = 1),
          version    INTEGER NOT NULL,
          alg        TEXT    NOT NULL,
          iv         TEXT    NOT NULL,
          ciphertext TEXT    NOT NULL,
          created_at TEXT    NOT NULL,
          updated_at TEXT    NOT NULL
        );
      `);
      const now = new Date().toISOString();
      legacy
        .query(
          `INSERT INTO redaction_vault (id, version, alg, iv, ciphertext, created_at, updated_at)
           VALUES (1, 1, 'AES-GCM', ?, ?, ?, ?)`
        )
        .run(VALID_IV, VALID_CIPHERTEXT, now, now);
      legacy.close();

      const db = openDatabase(file);
      const columns = db.query('PRAGMA table_info(redaction_vault)').all().map((c) => c.name);
      for (const name of ['kdf', 'iterations', 'salt', 'iv', 'ciphertext']) {
        expect(columns).toContain(name);
      }
      expect(db.query('SELECT COUNT(*) AS c FROM redaction_vault').get().c).toBe(0);

      const { req } = setup(db);
      const get = await req('GET', '/api/redaction-rules');
      expect((await body(get)).data).toEqual({ exists: false });
      db.close();
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  test('a version = 1 row in the v2 schema causes the vault table to be recreated empty', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'buujai-vault-v1-'));
    const file = path.join(dir, 'v1.sqlite');
    try {
      const legacy = openDatabase(file);
      const now = new Date().toISOString();
      legacy
        .query(
          `INSERT INTO redaction_vault (id, version, alg, kdf, iterations, salt, iv, ciphertext, created_at, updated_at)
           VALUES (1, 1, 'AES-GCM', 'PBKDF2-SHA-256', 600000, ?, ?, ?, ?, ?)`
        )
        .run(VALID_SALT, VALID_IV, VALID_CIPHERTEXT, now, now);
      legacy.close();

      const db = openDatabase(file);
      expect(db.query('SELECT COUNT(*) AS c FROM redaction_vault').get().c).toBe(0);
      const { req } = setup(db);
      const get = await req('GET', '/api/redaction-rules');
      expect((await body(get)).data).toEqual({ exists: false });
      db.close();
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});
