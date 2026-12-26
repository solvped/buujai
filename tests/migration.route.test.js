import { describe, expect, test } from 'bun:test';
import { openDatabase } from '../src/server/db/index.js';
import { createFetchHandler } from '../src/server/index.js';
import { seedAuth } from './helpers/auth.js';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

function setup(db = openDatabase(':memory:')) {
  const auth = seedAuth(db);
  const fetch = createFetchHandler(db);
  const req = (method, url, payload, headers) => {
    const h = Object.assign({}, headers || {});
    if (payload !== undefined) h['content-type'] = 'application/json';
    return fetch(
      new Request('http://localhost' + url, {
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

function validVault() {
  return {
    version: 3,
    alg: 'AES-GCM',
    kdf: '2SKD-PBKDF2-SHA-256+HKDF-SHA-256',
    iterations: 650000,
    salt: b64(16, 1),
    iv: b64(12, 2),
    ciphertext: b64(48, 3),
  };
}

function seedLegacy(db) {
  const now = '2026-03-01T10:00:00.000Z';
  db.run(`
    CREATE TABLE tags (id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL COLLATE NOCASE UNIQUE, color TEXT, created_at TEXT NOT NULL);
    CREATE TABLE tag_rules (
      id INTEGER PRIMARY KEY AUTOINCREMENT, tag_id INTEGER NOT NULL, match TEXT NOT NULL, pattern TEXT NOT NULL,
      flags TEXT, case_sensitive INTEGER NOT NULL DEFAULT 0, priority INTEGER NOT NULL DEFAULT 100,
      enabled INTEGER NOT NULL DEFAULT 1, created_at TEXT NOT NULL, updated_at TEXT NOT NULL
    );
    CREATE TABLE import_batches (
      id INTEGER PRIMARY KEY AUTOINCREMENT, filename TEXT NOT NULL, byte_size INTEGER NOT NULL, detected_delimiter TEXT,
      detected_encoding TEXT NOT NULL DEFAULT 'utf-8', status TEXT NOT NULL DEFAULT 'staged', row_count INTEGER,
      imported_count INTEGER NOT NULL DEFAULT 0, duplicate_count INTEGER NOT NULL DEFAULT 0, error_count INTEGER NOT NULL DEFAULT 0,
      options_json TEXT, warnings_json TEXT, created_at TEXT NOT NULL, committed_at TEXT
    );
    CREATE TABLE transactions (
      id INTEGER PRIMARY KEY AUTOINCREMENT, occurred_on TEXT NOT NULL, title TEXT NOT NULL, amount_minor INTEGER NOT NULL,
      currency TEXT NOT NULL, fingerprint TEXT NOT NULL, source TEXT NOT NULL DEFAULT 'csv',
      import_batch_id INTEGER REFERENCES import_batches(id), source_row INTEGER, user_id INTEGER, created_at TEXT NOT NULL
    );
    CREATE TABLE transaction_tags (
      transaction_id INTEGER NOT NULL, tag_id INTEGER NOT NULL, source TEXT NOT NULL, created_at TEXT NOT NULL,
      PRIMARY KEY (transaction_id, tag_id)
    );
    CREATE TABLE redaction_vault (
      id INTEGER PRIMARY KEY CHECK (id = 1), version INTEGER NOT NULL, alg TEXT NOT NULL, kdf TEXT NOT NULL,
      iterations INTEGER NOT NULL, salt TEXT NOT NULL, iv TEXT NOT NULL, ciphertext TEXT NOT NULL,
      created_at TEXT NOT NULL, updated_at TEXT NOT NULL
    );
  `);
  db.query("INSERT INTO tags (name, color, created_at) VALUES ('LEGACY_TAG_MARKER', '#198754', ?)").run(now);
  db.query("INSERT INTO tag_rules (tag_id, match, pattern, case_sensitive, priority, enabled, created_at, updated_at) VALUES (1, 'contains', 'LEGACY_PATTERN_MARKER', 0, 100, 1, ?, ?)").run(now, now);
  db.query("INSERT INTO import_batches (filename, byte_size, status, row_count, created_at, committed_at) VALUES ('LEGACY_FILENAME_MARKER.csv', 12, 'committed', 1, ?, ?)").run(now, now);
  db.query("INSERT INTO transactions (occurred_on, title, amount_minor, currency, fingerprint, source, import_batch_id, source_row, created_at) VALUES ('2026-03-01', 'LEGACY_TITLE_MARKER', -1234, 'EUR', ?, 'csv', 1, 7, ?)").run('d'.repeat(64), now);
  db.query("INSERT INTO transaction_tags (transaction_id, tag_id, source, created_at) VALUES (1, 1, 'rule', ?)").run(now);
  db.query(
    `INSERT INTO redaction_vault (id, version, alg, kdf, iterations, salt, iv, ciphertext, created_at, updated_at)
     VALUES (1, 2, 'AES-GCM', 'PBKDF2-SHA-256', 600000, ?, ?, ?, ?, ?)`
  ).run(b64(16, 5), b64(12, 6), b64(48, 7), now, now);
  db.query("INSERT INTO app_meta (key, value) VALUES ('data_migration', 'pending') ON CONFLICT(key) DO UPDATE SET value = 'pending'").run();
  db.run('DELETE FROM data_vault');
}

describe('migration API & DB cleanup', () => {
  test('fresh database reports done, export 409 and finalize idempotent', async () => {
    const db = openDatabase(':memory:');
    expect(db.query("SELECT value FROM app_meta WHERE key = 'data_migration'").get().value).toBe('done');
    const { auth, req } = setup(db);
    const cookie = auth.cookie;
    let res = await req('GET', '/api/migration/export', undefined, { cookie });
    expect(res.status).toBe(409);
    expect((await body(res)).error.code).toBe('MIGRATION_NOT_REQUIRED');
    res = await req('POST', '/api/migration/finalize', {}, { cookie });
    expect(res.status).toBe(200);
    expect((await body(res)).data).toEqual({ migrationRequired: false });
    res = await req('POST', '/api/migration/finalize');
    expect(res.status).toBe(401);
  });

  test('legacy database reports pending, exposes vault/session flags and full export snapshot', async () => {
    const db = openDatabase(':memory:');
    seedLegacy(db);
    const { auth, req } = setup(db);
    const cookie = auth.cookie;
    let res = await req('GET', '/api/vault', undefined, { cookie });
    expect((await body(res)).data).toEqual({ exists: false, migrationRequired: true });
    res = await req('GET', '/api/session', undefined, { cookie });
    let session = (await body(res)).data;
    expect(session.vaultExists).toBe(false);
    expect(session.migrationRequired).toBe(true);
    res = await req('GET', '/api/session');
    session = (await body(res)).data;
    expect(session.authenticated).toBe(false);
    expect(session.vaultExists).toBe(false);
    expect(session.migrationRequired).toBe(false);
    expect(session.authMode).toBeNull();

    res = await req('GET', '/api/migration/export', undefined, { cookie });
    expect(res.status).toBe(200);
    expect(res.headers.get('cache-control')).toBe('no-store');
    const data = (await body(res)).data;
    expect(data.required).toBe(true);
    expect(data.redactionVault).toEqual({
      version: 2,
      alg: 'AES-GCM',
      kdf: 'PBKDF2-SHA-256',
      iterations: 600000,
      salt: b64(16, 5),
      iv: b64(12, 6),
      ciphertext: b64(48, 7),
    });
    expect(data.tags).toHaveLength(1);
    expect(data.tags[0].name).toBe('LEGACY_TAG_MARKER');
    expect(data.tagRules[0].pattern).toBe('LEGACY_PATTERN_MARKER');
    expect(data.tagRules[0].caseSensitive).toBe(false);
    expect(data.tagRules[0].enabled).toBe(true);
    expect(data.importBatches[0].filename).toBe('LEGACY_FILENAME_MARKER.csv');
    expect(data.transactions).toHaveLength(1);
    expect(data.transactions[0].title).toBe('LEGACY_TITLE_MARKER');
    expect(data.transactions[0].tags).toEqual([{ tagId: 1, source: 'rule', createdAt: '2026-03-01T10:00:00.000Z' }]);
  });

  test('finalize requires a v3 vault, then drops legacy tables and removes plaintext from the SQLite file', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'buujai-migrate-'));
    const file = path.join(dir, 'db.sqlite');
    try {
      const db = openDatabase(file);
      seedLegacy(db);
      const { auth, req } = setup(db);
      const cookie = auth.cookie;
      let res = await req('POST', '/api/migration/finalize', {}, { cookie });
      expect(res.status).toBe(409);
      expect((await body(res)).error.code).toBe('VAULT_MISSING');
      expect(db.query('SELECT COUNT(*) AS c FROM transactions').get().c).toBe(1);

      res = await req('POST', '/api/migration/finalize', { extra: true }, { cookie });
      expect(res.status).toBe(422);
      expect((await body(res)).error.code).toBe('INVALID_REQUEST');

      res = await req('PUT', '/api/vault', validVault(), { cookie });
      expect(res.status).toBe(200);
      res = await req('POST', '/api/migration/finalize', {}, { cookie });
      expect(res.status).toBe(200);
      expect((await body(res)).data).toEqual({ migrationRequired: false });

      for (const table of ['transactions', 'tags', 'tag_rules', 'transaction_tags', 'import_batches', 'redaction_vault']) {
        expect(
          db.query("SELECT name FROM sqlite_master WHERE type = 'table' AND name = ?").get(table)
        ).toBeNull();
      }
      expect(db.query("SELECT value FROM app_meta WHERE key = 'data_migration'").get().value).toBe('done');
      res = await req('GET', '/api/migration/export', undefined, { cookie });
      expect(res.status).toBe(409);
      db.close();

      const bytes = fs.readFileSync(file);
      for (const marker of ['LEGACY_TAG_MARKER', 'LEGACY_PATTERN_MARKER', 'LEGACY_FILENAME_MARKER', 'LEGACY_TITLE_MARKER']) {
        expect(bytes.includes(Buffer.from(marker))).toBe(false);
      }
      for (const suffix of ['-wal', '-shm']) {
        if (fs.existsSync(file + suffix)) {
          const extra = fs.readFileSync(file + suffix);
          for (const marker of ['LEGACY_TAG_MARKER', 'LEGACY_PATTERN_MARKER', 'LEGACY_FILENAME_MARKER', 'LEGACY_TITLE_MARKER']) {
            expect(extra.includes(Buffer.from(marker))).toBe(false);
          }
        }
      }
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  test('export requires a session created within the last 15 minutes', async () => {
    const db = openDatabase(':memory:');
    seedLegacy(db);
    const { auth, req } = setup(db);
    const fresh = await req('GET', '/api/migration/export', undefined, { cookie: auth.cookie });
    expect(fresh.status).toBe(200);
    expect((await body(fresh)).data.required).toBe(true);

    const old = new Date(Date.now() - 16 * 60_000).toISOString();
    db.query('UPDATE sessions SET created_at = ? WHERE id = ?').run(old, auth.sessionId);
    const expired = await req('GET', '/api/migration/export', undefined, { cookie: auth.cookie });
    expect(expired.status).toBe(403);
    const expiredPayload = await body(expired);
    expect(expiredPayload.error).toEqual({
      code: 'MIGRATION_EXPORT_EXPIRED',
      message: 'Sign in again to migrate your legacy data.',
    });
    // The error body carries no snapshot data.
    expect(JSON.stringify(expiredPayload)).not.toContain('LEGACY');

    // MIGRATION_NOT_REQUIRED takes precedence over the window check.
    db.query("UPDATE app_meta SET value = 'done' WHERE key = 'data_migration'").run();
    const done = await req('GET', '/api/migration/export', undefined, { cookie: auth.cookie });
    expect(done.status).toBe(409);
    expect((await body(done)).error.code).toBe('MIGRATION_NOT_REQUIRED');
  });

  test('finalize rejects malformed JSON and requires auth', async () => {
    const { auth, req } = setup();
    const cookie = auth.cookie;
    let res = await req('POST', '/api/migration/finalize', '{bad', { cookie });
    expect(res.status).toBe(400);
    expect((await body(res)).error.code).toBe('MALFORMED_JSON');
    res = await req('GET', '/api/migration/export');
    expect(res.status).toBe(401);
    res = await req('POST', '/api/migration/finalize', {});
    expect(res.status).toBe(401);
  });
});
