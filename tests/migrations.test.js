import { describe, expect, test } from 'bun:test';
import { Database } from 'bun:sqlite';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { openDatabase } from '../src/server/db/index.js';
import { MIGRATIONS, runMigrations, LATEST_MIGRATION_VERSION } from '../src/server/db/migrations.js';

function tempDbPath() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'buujai-migrations-'));
  return { dir, file: path.join(dir, 'test.sqlite') };
}

function cleanup(dir) {
  fs.rmSync(dir, { recursive: true, force: true });
}

function tableNames(db) {
  return db
    .query("SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name")
    .all()
    .map((row) => row.name);
}

function createPre009Schema(db) {
  db.run(`
    CREATE TABLE import_batches (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      filename TEXT NOT NULL,
      byte_size INTEGER NOT NULL,
      detected_delimiter TEXT,
      detected_encoding TEXT NOT NULL DEFAULT 'utf-8',
      status TEXT NOT NULL DEFAULT 'staged',
      row_count INTEGER,
      imported_count INTEGER NOT NULL DEFAULT 0,
      duplicate_count INTEGER NOT NULL DEFAULT 0,
      error_count INTEGER NOT NULL DEFAULT 0,
      options_json TEXT,
      warnings_json TEXT,
      raw_content TEXT,
      created_at TEXT NOT NULL,
      committed_at TEXT
    );
  `);
  db.run(`
    CREATE TABLE transactions (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      occurred_on TEXT NOT NULL,
      title TEXT NOT NULL,
      amount_minor INTEGER NOT NULL,
      currency TEXT NOT NULL,
      fingerprint TEXT NOT NULL,
      source TEXT NOT NULL DEFAULT 'csv',
      import_batch_id INTEGER REFERENCES import_batches(id),
      source_row INTEGER,
      user_id INTEGER,
      created_at TEXT NOT NULL
    );
  `);
  db.run(`
    CREATE TABLE tags (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL COLLATE NOCASE UNIQUE,
      color TEXT,
      created_at TEXT NOT NULL
    );
  `);
  db.run(`
    CREATE TABLE tag_rules (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      tag_id INTEGER NOT NULL REFERENCES tags(id),
      match TEXT NOT NULL,
      pattern TEXT NOT NULL,
      flags TEXT,
      case_sensitive INTEGER NOT NULL DEFAULT 0,
      priority INTEGER NOT NULL DEFAULT 100,
      enabled INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
  `);
  db.run(`
    CREATE TABLE transaction_tags (
      transaction_id INTEGER NOT NULL REFERENCES transactions(id),
      tag_id INTEGER NOT NULL REFERENCES tags(id),
      source TEXT NOT NULL,
      created_at TEXT NOT NULL,
      PRIMARY KEY (transaction_id, tag_id)
    );
  `);
  db.run(`
    CREATE TABLE users (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      email TEXT NOT NULL UNIQUE,
      password_hash TEXT NOT NULL,
      created_at TEXT NOT NULL
    );
  `);
  db.run(`
    CREATE TABLE sessions (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      token_hash TEXT NOT NULL UNIQUE,
      created_at TEXT NOT NULL,
      expires_at TEXT NOT NULL
    );
  `);
  db.run(`
    CREATE TABLE redaction_vault (
      id INTEGER PRIMARY KEY CHECK (id = 1),
      version INTEGER NOT NULL,
      alg TEXT NOT NULL,
      kdf TEXT NOT NULL,
      iterations INTEGER NOT NULL,
      salt TEXT NOT NULL,
      iv TEXT NOT NULL,
      ciphertext TEXT NOT NULL,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
  `);
}

function create009Schema(db) {
  createPre009Schema(db);
  db.run('ALTER TABLE import_batches DROP COLUMN raw_content');
}

const NOW = '2026-03-01T10:00:00.000Z';

describe('010 server schema upgrade framework', () => {
  test('fresh database applies migrations 1-11 and drops empty legacy tables', () => {
    const db = openDatabase(':memory:');
    const migrations = db.query('SELECT * FROM schema_migrations ORDER BY version').all();
    expect(migrations.map((m) => m.version)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11]);
    expect(migrations.map((m) => m.name)).toEqual([
      'baseline',
      'pii-redaction',
      'zero-knowledge-store',
      'account-sessions',
      'session-forget',
      'session-idle-timeout',
      'auth-lockout',
      'passkeys',
      'multi-account',
      'account-quota',
      'trusted-device-registry',
    ]);
    expect(LATEST_MIGRATION_VERSION).toBe(11);
    const passkeyUserCols = db.query('PRAGMA table_info(users)').all().map((c) => c.name);
    expect(passkeyUserCols).toContain('webauthn_user_handle');
    const passkeySessionColsInfo = db.query('PRAGMA table_info(sessions)').all();
    const passkeySessionCols = passkeySessionColsInfo.map((c) => c.name);
    expect(passkeySessionCols).toContain('recovery_login');
    const recoveryLoginCol = passkeySessionColsInfo.find((c) => c.name === 'recovery_login');
    expect(recoveryLoginCol.notnull).toBe(1);
    expect(Number(recoveryLoginCol.dflt_value)).toBe(0);
    const tablesForPasskeys = tableNames(db);
    expect(tablesForPasskeys).toContain('webauthn_credentials');
    expect(tablesForPasskeys).toContain('webauthn_challenges');
    expect(tablesForPasskeys).toContain('recovery_codes');
    const userColsInfo = db.query('PRAGMA table_info(users)').all();
    expect(userColsInfo.map((c) => c.name)).toEqual(
      expect.arrayContaining([
        'status',
        'suspended_at',
        'last_active_at',
        'quota_max_records',
        'quota_max_ciphertext_chars',
      ])
    );
    expect(userColsInfo.find((c) => c.name === 'quota_max_records').notnull).toBe(0);
    expect(userColsInfo.find((c) => c.name === 'quota_max_ciphertext_chars').notnull).toBe(0);
    expect(userColsInfo.find((c) => c.name === 'status').notnull).toBe(1);
    expect(String(userColsInfo.find((c) => c.name === 'status').dflt_value)).toContain('active');
    const tablesForMulti = tableNames(db);
    expect(tablesForMulti).toContain('invites');
    const inviteCols = db.query('PRAGMA table_info(invites)').all().map((c) => c.name);
    expect(inviteCols).toEqual([
      'id',
      'code_hash',
      'email',
      'note',
      'created_at',
      'expires_at',
      'used_at',
      'used_by_user_id',
      'revoked_at',
    ]);
    const vaultCols = db.query('PRAGMA table_info(data_vault)').all();
    expect(vaultCols.map((c) => c.name)).toEqual([
      'user_id',
      'version',
      'alg',
      'kdf',
      'iterations',
      'salt',
      'iv',
      'ciphertext',
      'created_at',
      'updated_at',
    ]);
    expect(vaultCols.find((c) => c.name === 'user_id').pk).toBe(1);
    const recordCols = db.query('PRAGMA table_info(encrypted_records)').all();
    expect(recordCols.map((c) => c.name)).toEqual([
      'user_id',
      'id',
      'iv',
      'ciphertext',
      'updated_at',
    ]);
    expect(recordCols.filter((c) => c.pk > 0).map((c) => c.name).sort()).toEqual(['id', 'user_id']);
    const idleCol = userColsInfo.find((c) => c.name === 'idle_timeout_minutes');
    expect(idleCol).toBeTruthy();
    expect(Number(idleCol.dflt_value)).toBe(30);
    const sessionColsInfo = db.query('PRAGMA table_info(sessions)').all();
    const sessionCols = sessionColsInfo.map((c) => c.name);
    expect(sessionCols).toContain('user_agent');
    expect(sessionCols).toContain('last_seen_at');
    expect(sessionCols).toContain('revoked_at');
    expect(sessionCols).toContain('revoked_forget');
    const userAgentCol = sessionColsInfo.find((c) => c.name === 'user_agent');
    expect(String(userAgentCol.dflt_value)).toContain('Unknown browser');
    const revokedForgetCol = sessionColsInfo.find((c) => c.name === 'revoked_forget');
    expect(revokedForgetCol.notnull).toBe(1);
    expect(Number(revokedForgetCol.dflt_value)).toBe(0);
    const revokedAtCol = sessionColsInfo.find((c) => c.name === 'revoked_at');
    expect(revokedAtCol.notnull).toBe(0);
    for (const row of migrations) {
      expect(typeof row.applied_at).toBe('string');
      expect(Number.isNaN(Date.parse(row.applied_at))).toBe(false);
    }
    const tables = tableNames(db);
    expect(tables).toContain('app_meta');
    expect(tables).toContain('data_vault');
    expect(tables).toContain('encrypted_records');
    for (const legacy of ['transactions', 'tags', 'tag_rules', 'transaction_tags', 'import_batches', 'redaction_vault']) {
      expect(tables).not.toContain(legacy);
    }
    expect(db.query("SELECT value FROM app_meta WHERE key = 'data_migration'").get().value).toBe('done');
  });

  test('pre-009 database cleans raw_content/v1 vault and preserves legacy rows as pending', () => {
    const { dir, file } = tempDbPath();
    try {
      const raw = new Database(file, { create: true });
      createPre009Schema(raw);
      raw
        .query(
          `INSERT INTO import_batches (filename, byte_size, status, row_count, raw_content, created_at)
           VALUES ('old.csv', 42, 'staged', 2, 'date,title\n2026-01-01,SECRET CSV', ?)`
        )
        .run(NOW);
      raw
        .query(
          `INSERT INTO import_batches (filename, byte_size, status, row_count, raw_content, created_at)
           VALUES ('committed.csv', 42, 'committed', 2, 'OLD RAW', ?)`
        )
        .run(NOW);
      raw
        .query(
          `INSERT INTO transactions (occurred_on, title, amount_minor, currency, fingerprint, source, created_at)
           VALUES ('2026-03-01', 'Legacy Shop', -1234, 'EUR', ?, 'csv', ?)`
        )
        .run('b'.repeat(64), NOW);
      raw
        .query(
          `INSERT INTO redaction_vault (id, version, alg, kdf, iterations, salt, iv, ciphertext, created_at, updated_at)
           VALUES (1, 1, 'AES-GCM', 'PBKDF2-SHA-256', 600000, 'AAAAAAAAAAAAAAAAAAAAAA==', 'AAAAAAAAAAAAAAAA', 'AAAA', ?, ?)`
        )
        .run(NOW, NOW);
      raw.close();

      const db = openDatabase(file);
      expect(tableNames(db)).toContain('transactions');
      const importCols = db.query('PRAGMA table_info(import_batches)').all().map((c) => c.name);
      if (importCols.includes('raw_content')) {
        expect(db.query('SELECT COUNT(*) AS c FROM import_batches WHERE raw_content IS NOT NULL').get().c).toBe(0);
      }
      expect(db.query('SELECT status FROM import_batches WHERE filename = ?').get('old.csv').status).toBe('discarded');
      expect(db.query('SELECT status FROM import_batches WHERE filename = ?').get('committed.csv').status).toBe('committed');
      expect(db.query('SELECT COUNT(*) AS c FROM transactions WHERE title = ?').get('Legacy Shop').c).toBe(1);
      expect(db.query('SELECT COUNT(*) AS c FROM redaction_vault').get().c).toBe(0);
      expect(db.query("SELECT value FROM app_meta WHERE key = 'data_migration'").get().value).toBe('pending');
      db.close();
    } finally {
      cleanup(dir);
    }
  });

  test('current 009 database keeps all legacy rows and reports migration pending', () => {
    const { dir, file } = tempDbPath();
    try {
      const raw = new Database(file, { create: true });
      create009Schema(raw);
      raw.query("INSERT INTO tags (name, color, created_at) VALUES ('groceries', '#198754', ?)").run(NOW);
      raw
        .query("INSERT INTO tag_rules (tag_id, match, pattern, case_sensitive, priority, enabled, created_at, updated_at) VALUES (1, 'contains', 'REWE', 0, 100, 1, ?, ?)")
        .run(NOW, NOW);
      raw
        .query("INSERT INTO import_batches (filename, byte_size, status, row_count, created_at, committed_at) VALUES ('s.csv', 10, 'committed', 1, ?, ?)")
        .run(NOW, NOW);
      raw
        .query("INSERT INTO transactions (occurred_on, title, amount_minor, currency, fingerprint, source, import_batch_id, created_at) VALUES ('2026-03-01', 'REWE', -1000, 'EUR', ?, 'csv', 1, ?)")
        .run('c'.repeat(64), NOW);
      raw.query("INSERT INTO transaction_tags (transaction_id, tag_id, source, created_at) VALUES (1, 1, 'rule', ?)").run(NOW);
      raw
        .query("INSERT INTO redaction_vault (id, version, alg, kdf, iterations, salt, iv, ciphertext, created_at, updated_at) VALUES (1, 2, 'AES-GCM', 'PBKDF2-SHA-256', 600000, 'AAAAAAAAAAAAAAAAAAAAAA==', 'AAAAAAAAAAAAAAAA', 'AAAA', ?, ?)")
        .run(NOW, NOW);
      raw.close();

      const db = openDatabase(file);
      expect(tableNames(db)).toContain('transactions');
      expect(tableNames(db)).toContain('tags');
      expect(tableNames(db)).toContain('tag_rules');
      expect(tableNames(db)).toContain('transaction_tags');
      expect(tableNames(db)).toContain('import_batches');
      expect(tableNames(db)).toContain('redaction_vault');
      expect(db.query('SELECT COUNT(*) AS c FROM transactions').get().c).toBe(1);
      expect(db.query('SELECT COUNT(*) AS c FROM redaction_vault').get().c).toBe(1);
      expect(db.query("SELECT value FROM app_meta WHERE key = 'data_migration'").get().value).toBe('pending');
      expect(db.query('SELECT COUNT(*) AS c FROM schema_migrations').get().c).toBe(11);
      db.close();
    } finally {
      cleanup(dir);
    }
  });

  test('already-upgraded database reopens without rerunning migrations and preserves vault/records', () => {
    const { dir, file } = tempDbPath();
    try {
      let db = openDatabase(file);
      const first = db.query('SELECT version, applied_at FROM schema_migrations ORDER BY version').all();
      const now = new Date().toISOString();
      db.query("INSERT INTO app_meta (key, value) VALUES ('data_migration', 'done') ON CONFLICT(key) DO UPDATE SET value = 'done'").run();
      const userInsert = db
        .query("INSERT INTO users (email, password_hash, created_at, status, last_active_at) VALUES ('u@example.com', 'hash', ?, 'active', ?)")
        .run(now, now);
      const ownerId = Number(userInsert.lastInsertRowid);
      db.query(
        `INSERT INTO data_vault (user_id, version, alg, kdf, iterations, salt, iv, ciphertext, created_at, updated_at)
         VALUES (?, 3, 'AES-GCM', '2SKD-PBKDF2-SHA-256+HKDF-SHA-256', 650000, ?, ?, ?, ?, ?)`
      ).run(ownerId, 'A'.repeat(24), 'B'.repeat(16), 'C'.repeat(64), now, now);
      db.query("INSERT INTO encrypted_records (user_id, id, iv, ciphertext, updated_at) VALUES (?, ?, ?, ?, ?)").run(
        ownerId,
        '1'.repeat(32),
        'B'.repeat(16),
        'C'.repeat(64),
        now
      );
      db.close();

      db = openDatabase(file);
      const second = db.query('SELECT version, applied_at FROM schema_migrations ORDER BY version').all();
      expect(second).toEqual(first);
      expect(db.query('SELECT COUNT(*) AS c FROM data_vault').get().c).toBe(1);
      expect(db.query('SELECT COUNT(*) AS c FROM encrypted_records').get().c).toBe(1);
      expect(tableNames(db)).not.toContain('transactions');
      orderCleanup(db);
      db.close();
    } finally {
      cleanup(dir);
    }
  });

  test('repeating openDatabase on a fresh upgraded database never recreates legacy tables or duplicates rows', () => {
    const { dir, file } = tempDbPath();
    try {
      let db = openDatabase(file);
      db.close();
      db = openDatabase(file);
      db.close();
      db = openDatabase(file);
      expect(db.query('SELECT COUNT(*) AS c FROM schema_migrations').get().c).toBe(11);
      expect(tableNames(db)).not.toContain('transactions');
      db.close();
    } finally {
      cleanup(dir);
    }
  });

  test('migration 4 adds session metadata columns, backfills and preserves existing session rows', () => {
    const { dir, file } = tempDbPath();
    try {
      const raw = new Database(file, { create: true });
      raw.run('CREATE TABLE schema_migrations (version INTEGER PRIMARY KEY, name TEXT NOT NULL, applied_at TEXT NOT NULL)');
      for (const m of [
        [1, 'baseline'],
        [2, 'pii-redaction'],
        [3, 'zero-knowledge-store'],
      ]) {
        raw.query('INSERT INTO schema_migrations (version, name, applied_at) VALUES (?, ?, ?)').run(m[0], m[1], NOW);
      }
      raw.run(`CREATE TABLE users (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        email TEXT NOT NULL UNIQUE,
        password_hash TEXT NOT NULL,
        created_at TEXT NOT NULL
      )`);
      raw.run(`CREATE TABLE sessions (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        token_hash TEXT NOT NULL UNIQUE,
        created_at TEXT NOT NULL,
        expires_at TEXT NOT NULL
      )`);
      raw.query("INSERT INTO users (email, password_hash, created_at) VALUES ('old@example.com', 'hash', ?)").run(NOW);
      raw
        .query("INSERT INTO sessions (user_id, token_hash, created_at, expires_at) VALUES (1, 'token-hash-marker', ?, ?)")
        .run('2026-03-02T11:00:00.000Z', '2027-03-02T11:00:00.000Z');
      raw.close();

      const db = openDatabase(file);
      const cols = db.query('PRAGMA table_info(sessions)').all().map((c) => c.name);
      expect(cols).toContain('user_agent');
      expect(cols).toContain('last_seen_at');
      const row = db.query('SELECT * FROM sessions WHERE token_hash = ?').get('token-hash-marker');
      expect(row).toBeTruthy();
      expect(row.user_agent).toBe('Unknown browser');
      expect(row.last_seen_at).toBe('2026-03-02T11:00:00.000Z');
      expect(row.created_at).toBe('2026-03-02T11:00:00.000Z');
      expect(row.revoked_at).toBeTruthy();
      expect(row.revoked_forget).toBe(0);
      expect(row.trusted_device_id).toBeNull();
      expect(db.query('SELECT idle_timeout_minutes FROM users WHERE email = ?').get('old@example.com').idle_timeout_minutes).toBe(30);
      expect(db.query('SELECT COUNT(*) AS c FROM schema_migrations').get().c).toBe(11);
      db.close();

      const reopened = openDatabase(file);
      expect(reopened.query('SELECT COUNT(*) AS c FROM sessions').get().c).toBe(1);
      expect(reopened.query('SELECT COUNT(*) AS c FROM schema_migrations').get().c).toBe(11);
      reopened.close();
    } finally {
      cleanup(dir);
    }
  });

  test('migration 5 adds session-forget columns idempotently and preserves existing sessions', () => {
    const { dir, file } = tempDbPath();
    try {
      const raw = new Database(file, { create: true });
      raw.run('CREATE TABLE schema_migrations (version INTEGER PRIMARY KEY, name TEXT NOT NULL, applied_at TEXT NOT NULL)');
      for (const m of [
        [1, 'baseline'],
        [2, 'pii-redaction'],
        [3, 'zero-knowledge-store'],
        [4, 'account-sessions'],
      ]) {
        raw.query('INSERT INTO schema_migrations (version, name, applied_at) VALUES (?, ?, ?)').run(m[0], m[1], NOW);
      }
      raw.run(`CREATE TABLE users (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        email TEXT NOT NULL UNIQUE,
        password_hash TEXT NOT NULL,
        created_at TEXT NOT NULL
      )`);
      raw.run(`CREATE TABLE sessions (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        token_hash TEXT NOT NULL UNIQUE,
        user_agent TEXT NOT NULL DEFAULT 'Unknown browser',
        last_seen_at TEXT,
        created_at TEXT NOT NULL,
        expires_at TEXT NOT NULL
      )`);
      raw.query("INSERT INTO users (email, password_hash, created_at) VALUES ('old@example.com', 'hash', ?)").run(NOW);
      raw
        .query(
          "INSERT INTO sessions (user_id, token_hash, user_agent, last_seen_at, created_at, expires_at) VALUES (1, 'token-hash-marker', 'Old Browser', ?, ?, ?)"
        )
        .run('2026-03-02T11:00:00.000Z', '2026-03-02T11:00:00.000Z', '2027-03-02T11:00:00.000Z');
      raw.close();

      const db = openDatabase(file);
      const colsInfo = db.query('PRAGMA table_info(sessions)').all();
      const cols = colsInfo.map((c) => c.name);
      expect(cols).toContain('revoked_at');
      expect(cols).toContain('revoked_forget');
      const revokedForgetCol = colsInfo.find((c) => c.name === 'revoked_forget');
      expect(revokedForgetCol.notnull).toBe(1);
      expect(Number(revokedForgetCol.dflt_value)).toBe(0);
      const row = db.query('SELECT * FROM sessions WHERE token_hash = ?').get('token-hash-marker');
      expect(row).toBeTruthy();
      expect(row.user_agent).toBe('Old Browser');
      expect(row.last_seen_at).toBe('2026-03-02T11:00:00.000Z');
      expect(row.revoked_at).toBeTruthy();
      expect(row.revoked_forget).toBe(0);
      expect(row.trusted_device_id).toBeNull();
      expect(db.query('SELECT idle_timeout_minutes FROM users WHERE email = ?').get('old@example.com').idle_timeout_minutes).toBe(30);
      expect(db.query('SELECT COUNT(*) AS c FROM schema_migrations').get().c).toBe(11);
      db.close();

      const reopened = openDatabase(file);
      expect(reopened.query('SELECT COUNT(*) AS c FROM sessions').get().c).toBe(1);
      expect(reopened.query('SELECT COUNT(*) AS c FROM schema_migrations').get().c).toBe(11);
      expect(reopened.query('SELECT revoked_at, revoked_forget, trusted_device_id FROM sessions').get()).toEqual({
        revoked_at: expect.any(String),
        revoked_forget: 0,
        trusted_device_id: null,
      });
      reopened.close();
    } finally {
      cleanup(dir);
    }
  });

  test('migration 6 adds users.idle_timeout_minutes default 30 to an existing version-5 database and preserves rows', () => {
    const { dir, file } = tempDbPath();
    try {
      const raw = new Database(file, { create: true });
      raw.run('CREATE TABLE schema_migrations (version INTEGER PRIMARY KEY, name TEXT NOT NULL, applied_at TEXT NOT NULL)');
      for (const m of [
        [1, 'baseline'],
        [2, 'pii-redaction'],
        [3, 'zero-knowledge-store'],
        [4, 'account-sessions'],
        [5, 'session-forget'],
      ]) {
        raw.query('INSERT INTO schema_migrations (version, name, applied_at) VALUES (?, ?, ?)').run(m[0], m[1], NOW);
      }
      raw.run(`CREATE TABLE users (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        email TEXT NOT NULL UNIQUE,
        password_hash TEXT NOT NULL,
        created_at TEXT NOT NULL
      )`);
      raw.run(`CREATE TABLE sessions (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        token_hash TEXT NOT NULL UNIQUE,
        user_agent TEXT NOT NULL DEFAULT 'Unknown browser',
        last_seen_at TEXT,
        created_at TEXT NOT NULL,
        expires_at TEXT NOT NULL,
        revoked_at TEXT,
        revoked_forget INTEGER NOT NULL DEFAULT 0
      )`);
      raw.query("INSERT INTO users (email, password_hash, created_at) VALUES ('old@example.com', 'hash', ?)").run(NOW);
      raw
        .query(
          "INSERT INTO sessions (user_id, token_hash, user_agent, last_seen_at, created_at, expires_at) VALUES (1, 'token-hash-marker', 'Old Browser', ?, ?, ?)"
        )
        .run('2026-03-02T11:00:00.000Z', '2026-03-02T11:00:00.000Z', '2027-03-02T11:00:00.000Z');
      raw.close();

      const db = openDatabase(file);
      const cols = db.query('PRAGMA table_info(users)').all().map((c) => c.name);
      expect(cols).toContain('idle_timeout_minutes');
      expect(db.query('SELECT idle_timeout_minutes FROM users WHERE email = ?').get('old@example.com').idle_timeout_minutes).toBe(30);
      expect(db.query('SELECT COUNT(*) AS c FROM sessions').get().c).toBe(1);
      expect(db.query('SELECT COUNT(*) AS c FROM schema_migrations').get().c).toBe(11);
      expect(db.query("SELECT name FROM schema_migrations WHERE version = 6").get().name).toBe('session-idle-timeout');
      db.close();

      const reopened = openDatabase(file);
      expect(reopened.query('SELECT COUNT(*) AS c FROM sessions').get().c).toBe(1);
      expect(reopened.query('SELECT COUNT(*) AS c FROM schema_migrations').get().c).toBe(11);
      expect(reopened.query('SELECT idle_timeout_minutes FROM users WHERE email = ?').get('old@example.com').idle_timeout_minutes).toBe(30);
      // An intentional Never (NULL) value survives a reopen untouched.
      reopened.query("UPDATE users SET idle_timeout_minutes = NULL WHERE email = 'old@example.com'").run();
      reopened.close();
      const again = openDatabase(file);
      expect(again.query('SELECT idle_timeout_minutes FROM users WHERE email = ?').get('old@example.com').idle_timeout_minutes).toBeNull();
      again.close();
    } finally {
      cleanup(dir);
    }
  });

  test('migration 7 adds users.failed_login_attempts/locked_until to a version-6 database and preserves rows', () => {
    const { dir, file } = tempDbPath();
    try {
      const raw = new Database(file, { create: true });
      raw.run('CREATE TABLE schema_migrations (version INTEGER PRIMARY KEY, name TEXT NOT NULL, applied_at TEXT NOT NULL)');
      const prior = [
        [1, 'baseline'],
        [2, 'pii-redaction'],
        [3, 'zero-knowledge-store'],
        [4, 'account-sessions'],
        [5, 'session-forget'],
        [6, 'session-idle-timeout'],
      ];
      for (const m of prior) {
        raw.query('INSERT INTO schema_migrations (version, name, applied_at) VALUES (?, ?, ?)').run(m[0], m[1], NOW);
      }
      raw.run(`CREATE TABLE users (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        email TEXT NOT NULL UNIQUE,
        password_hash TEXT NOT NULL,
        created_at TEXT NOT NULL,
        idle_timeout_minutes INTEGER DEFAULT 30
      )`);
      raw.run(`CREATE TABLE sessions (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        token_hash TEXT NOT NULL UNIQUE,
        user_agent TEXT NOT NULL DEFAULT 'Unknown browser',
        last_seen_at TEXT,
        created_at TEXT NOT NULL,
        expires_at TEXT NOT NULL,
        revoked_at TEXT,
        revoked_forget INTEGER NOT NULL DEFAULT 0
      )`);
      raw.query("INSERT INTO users (email, password_hash, created_at) VALUES ('old@example.com', 'hash', ?)").run(NOW);
      raw
        .query(
          "INSERT INTO sessions (user_id, token_hash, user_agent, last_seen_at, created_at, expires_at) VALUES (1, 'token-hash-marker', 'Old Browser', ?, ?, ?)"
        )
        .run('2026-03-02T11:00:00.000Z', '2026-03-02T11:00:00.000Z', '2027-03-02T11:00:00.000Z');
      raw.close();

      const db = openDatabase(file);
      const colsInfo = db.query('PRAGMA table_info(users)').all();
      const cols = colsInfo.map((c) => c.name);
      expect(cols).toContain('failed_login_attempts');
      expect(cols).toContain('locked_until');
      const attemptsCol = colsInfo.find((c) => c.name === 'failed_login_attempts');
      expect(attemptsCol.notnull).toBe(1);
      expect(Number(attemptsCol.dflt_value)).toBe(0);
      const row = db.query('SELECT * FROM users WHERE email = ?').get('old@example.com');
      expect(row.failed_login_attempts).toBe(0);
      expect(row.locked_until).toBeNull();
      expect(db.query('SELECT COUNT(*) AS c FROM sessions').get().c).toBe(1);
      const migrations = db.query('SELECT version, name FROM schema_migrations ORDER BY version').all();
      expect(migrations.slice(0, 6)).toEqual(prior.map((m) => ({ version: m[0], name: m[1] })));
      expect(migrations[6]).toEqual({ version: 7, name: 'auth-lockout' });
      expect(migrations[7]).toEqual({ version: 8, name: 'passkeys' });
      expect(migrations[8]).toEqual({ version: 9, name: 'multi-account' });
      expect(migrations[9]).toEqual({ version: 10, name: 'account-quota' });
      expect(migrations[10]).toEqual({ version: 11, name: 'trusted-device-registry' });
      expect(migrations.length).toBe(11);
      db.close();

      const reopened = openDatabase(file);
      expect(reopened.query('SELECT COUNT(*) AS c FROM schema_migrations').get().c).toBe(11);
      expect(reopened.query('SELECT * FROM users WHERE email = ?').get('old@example.com').failed_login_attempts).toBe(0);
      reopened.close();
    } finally {
      cleanup(dir);
    }
  });

  test('migration 8 adds passkey tables/columns to a version-7 database and preserves rows', () => {
    const { dir, file } = tempDbPath();
    try {
      const raw = new Database(file, { create: true });
      raw.run('CREATE TABLE schema_migrations (version INTEGER PRIMARY KEY, name TEXT NOT NULL, applied_at TEXT NOT NULL)');
      const prior = [
        [1, 'baseline'],
        [2, 'pii-redaction'],
        [3, 'zero-knowledge-store'],
        [4, 'account-sessions'],
        [5, 'session-forget'],
        [6, 'session-idle-timeout'],
        [7, 'auth-lockout'],
      ];
      for (const m of prior) {
        raw.query('INSERT INTO schema_migrations (version, name, applied_at) VALUES (?, ?, ?)').run(m[0], m[1], NOW);
      }
      raw.run(`CREATE TABLE users (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        email TEXT NOT NULL UNIQUE,
        password_hash TEXT NOT NULL,
        created_at TEXT NOT NULL,
        idle_timeout_minutes INTEGER DEFAULT 30,
        failed_login_attempts INTEGER NOT NULL DEFAULT 0,
        locked_until TEXT
      )`);
      raw.run(`CREATE TABLE sessions (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        token_hash TEXT NOT NULL UNIQUE,
        user_agent TEXT NOT NULL DEFAULT 'Unknown browser',
        last_seen_at TEXT,
        created_at TEXT NOT NULL,
        expires_at TEXT NOT NULL,
        revoked_at TEXT,
        revoked_forget INTEGER NOT NULL DEFAULT 0
      )`);
      raw.query("INSERT INTO users (email, password_hash, created_at) VALUES ('old@example.com', 'hash', ?)").run(NOW);
      raw
        .query(
          "INSERT INTO sessions (user_id, token_hash, user_agent, last_seen_at, created_at, expires_at) VALUES (1, 'token-hash-marker', 'Old Browser', ?, ?, ?)"
        )
        .run('2026-03-02T11:00:00.000Z', '2026-03-02T11:00:00.000Z', '2027-03-02T11:00:00.000Z');
      raw.close();

      const db = openDatabase(file);
      const userCols = db.query('PRAGMA table_info(users)').all().map((c) => c.name);
      expect(userCols).toContain('webauthn_user_handle');
      const user = db.query('SELECT * FROM users WHERE email = ?').get('old@example.com');
      expect(user.webauthn_user_handle).toBeNull();
      const session = db.query('SELECT * FROM sessions WHERE token_hash = ?').get('token-hash-marker');
      expect(session.recovery_login).toBe(0);
      const tables = tableNames(db);
      expect(tables).toContain('webauthn_credentials');
      expect(tables).toContain('webauthn_challenges');
      expect(tables).toContain('recovery_codes');
      const credCols = db.query('PRAGMA table_info(webauthn_credentials)').all().map((c) => c.name);
      expect(credCols).toEqual([
        'id',
        'user_id',
        'credential_id',
        'public_key',
        'alg',
        'sign_count',
        'transports',
        'name',
        'aaguid',
        'backed_up',
        'created_at',
        'last_used_at',
      ]);
      const challengeCols = db.query('PRAGMA table_info(webauthn_challenges)').all().map((c) => c.name);
      expect(challengeCols).toEqual(['id', 'challenge', 'purpose', 'user_id', 'created_at', 'expires_at']);
      const codeCols = db.query('PRAGMA table_info(recovery_codes)').all().map((c) => c.name);
      expect(codeCols).toEqual(['id', 'user_id', 'code_id', 'secret_hash', 'used_at', 'created_at']);
      const migrations = db.query('SELECT version, name FROM schema_migrations ORDER BY version').all();
      expect(migrations[7]).toEqual({ version: 8, name: 'passkeys' });
      expect(migrations[8]).toEqual({ version: 9, name: 'multi-account' });
      expect(migrations[9]).toEqual({ version: 10, name: 'account-quota' });
      expect(migrations[10]).toEqual({ version: 11, name: 'trusted-device-registry' });
      expect(migrations.length).toBe(11);
      db.close();
    } finally {
      cleanup(dir);
    }
  });

  test('migration 9 upgrades a version-8 database: assigns vault/records to the first user and preserves ciphertext', () => {
    const { dir, file } = tempDbPath();
    try {
      const raw = new Database(file, { create: true });
      raw.run('CREATE TABLE schema_migrations (version INTEGER PRIMARY KEY, name TEXT NOT NULL, applied_at TEXT NOT NULL)');
      for (const m of MIGRATIONS.slice(0, 8)) {
        m.up(raw);
        raw.query('INSERT INTO schema_migrations (version, name, applied_at) VALUES (?, ?, ?)').run(m.version, m.name, NOW);
      }
      const createdAt = '2026-02-01T12:00:00.000Z';
      raw
        .query("INSERT INTO users (email, password_hash, created_at) VALUES ('old@example.com', 'hash', ?)")
        .run(createdAt);
      const userId = raw.query('SELECT id FROM users WHERE email = ?').get('old@example.com').id;
      raw
        .query(
          `INSERT INTO data_vault (id, version, alg, kdf, iterations, salt, iv, ciphertext, created_at, updated_at)
           VALUES (1, 3, 'AES-GCM', '2SKD-PBKDF2-SHA-256+HKDF-SHA-256', 650000, ?, ?, ?, ?, ?)`
        )
        .run('A'.repeat(24), 'B'.repeat(16), 'C'.repeat(64), createdAt, createdAt);
      raw
        .query('INSERT INTO encrypted_records (id, iv, ciphertext, updated_at) VALUES (?, ?, ?, ?)')
        .run('1'.repeat(32), 'D'.repeat(16), 'E'.repeat(64), createdAt);
      raw.close();

      const db = openDatabase(file);
      const migrations = db.query('SELECT version, name FROM schema_migrations ORDER BY version').all();
      expect(migrations).toHaveLength(11);
      expect(migrations[8]).toEqual({ version: 9, name: 'multi-account' });
      const user = db.query('SELECT * FROM users WHERE id = ?').get(userId);
      expect(user.status).toBe('active');
      expect(user.suspended_at).toBeNull();
      expect(user.last_active_at).toBe(createdAt);
      const vault = db.query('SELECT * FROM data_vault WHERE user_id = ?').get(userId);
      expect(vault).toBeTruthy();
      expect(vault.salt).toBe('A'.repeat(24));
      expect(vault.iv).toBe('B'.repeat(16));
      expect(vault.ciphertext).toBe('C'.repeat(64));
      expect(db.query('SELECT COUNT(*) AS c FROM data_vault').get().c).toBe(1);
      const record = db
        .query('SELECT * FROM encrypted_records WHERE user_id = ? AND id = ?')
        .get(userId, '1'.repeat(32));
      expect(record).toBeTruthy();
      expect(record.ciphertext).toBe('E'.repeat(64));
      expect(record.iv).toBe('D'.repeat(16));
      expect(db.query('SELECT COUNT(*) AS c FROM encrypted_records').get().c).toBe(1);
      db.close();

      // Reopening does not rerun migration 9 or touch data.
      const reopened = openDatabase(file);
      expect(reopened.query('SELECT COUNT(*) AS c FROM schema_migrations').get().c).toBe(11);
      expect(reopened.query('SELECT COUNT(*) AS c FROM data_vault').get().c).toBe(1);
      expect(reopened.query('SELECT COUNT(*) AS c FROM encrypted_records').get().c).toBe(1);
      reopened.close();
    } finally {
      cleanup(dir);
    }
  });

  test('migration 10 account-quota adds nullable user quota columns, backfills existing users and leaves new users NULL', () => {
    const { dir, file } = tempDbPath();
    try {
      const raw = new Database(file, { create: true });
      raw.run('CREATE TABLE schema_migrations (version INTEGER PRIMARY KEY, name TEXT NOT NULL, applied_at TEXT NOT NULL)');
      for (const m of MIGRATIONS.slice(0, 9)) {
        m.up(raw);
        raw.query('INSERT INTO schema_migrations (version, name, applied_at) VALUES (?, ?, ?)').run(m.version, m.name, NOW);
      }
      raw
        .query("INSERT INTO users (email, password_hash, created_at, status, last_active_at) VALUES ('old@example.com', 'hash', ?, 'active', ?)")
        .run(NOW, NOW);
      const userId = raw.query('SELECT id FROM users WHERE email = ?').get('old@example.com').id;
      raw
        .query(
          `INSERT INTO encrypted_records (user_id, id, iv, ciphertext, updated_at)
           VALUES (?, ?, ?, ?, ?)`
        )
        .run(userId, '1'.repeat(32), 'B'.repeat(16), 'C'.repeat(64), NOW);
      raw.close();

      const db = openDatabase(file);
      const colsInfo = db.query('PRAGMA table_info(users)').all();
      const cols = colsInfo.map((c) => c.name);
      expect(cols).toContain('quota_max_records');
      expect(cols).toContain('quota_max_ciphertext_chars');
      expect(colsInfo.find((c) => c.name === 'quota_max_records').notnull).toBe(0);
      expect(colsInfo.find((c) => c.name === 'quota_max_ciphertext_chars').notnull).toBe(0);
      const existing = db.query('SELECT * FROM users WHERE id = ?').get(userId);
      expect(existing.quota_max_records).toBe(250000);
      expect(existing.quota_max_ciphertext_chars).toBe(268435456);
      expect(existing.email).toBe('old@example.com');
      expect(db.query('SELECT COUNT(*) AS c FROM encrypted_records').get().c).toBe(1);
      expect(db.query('SELECT ciphertext FROM encrypted_records WHERE id = ?').get('1'.repeat(32)).ciphertext).toBe('C'.repeat(64));
      const migration = db.query('SELECT version, name FROM schema_migrations WHERE version = 10').get();
      expect(migration).toEqual({ version: 10, name: 'account-quota' });
      expect(LATEST_MIGRATION_VERSION).toBe(11);

      const inserted = db
        .query("INSERT INTO users (email, password_hash, created_at, status, last_active_at) VALUES ('new@example.com', 'hash', ?, 'active', ?)")
        .run(NOW, NOW);
      const fresh = db.query('SELECT * FROM users WHERE id = ?').get(Number(inserted.lastInsertRowid));
      expect(fresh.quota_max_records).toBeNull();
      expect(fresh.quota_max_ciphertext_chars).toBeNull();
      db.close();
    } finally {
      cleanup(dir);
    }
  });

  test('migration 9 fails loudly when a vault or records exist without any user row', () => {
    const { dir, file } = tempDbPath();
    try {
      const raw = new Database(file, { create: true });
      raw.run('CREATE TABLE schema_migrations (version INTEGER PRIMARY KEY, name TEXT NOT NULL, applied_at TEXT NOT NULL)');
      for (const m of MIGRATIONS.slice(0, 8)) {
        m.up(raw);
        raw.query('INSERT INTO schema_migrations (version, name, applied_at) VALUES (?, ?, ?)').run(m.version, m.name, NOW);
      }
      raw
        .query(
          `INSERT INTO data_vault (id, version, alg, kdf, iterations, salt, iv, ciphertext, created_at, updated_at)
           VALUES (1, 3, 'AES-GCM', '2SKD-PBKDF2-SHA-256+HKDF-SHA-256', 650000, ?, ?, ?, ?, ?)`
        )
        .run('A'.repeat(24), 'B'.repeat(16), 'C'.repeat(64), NOW, NOW);
      raw.close();

      let caught = null;
      try {
        openDatabase(file);
      } catch (err) {
        caught = err;
      }
      expect(caught).not.toBeNull();
      expect(caught.code).toBe('MIGRATION_FAILED');
      expect(caught.message).toContain('multi-account');

      const check = new Database(file);
      expect(check.query('SELECT COUNT(*) AS c FROM data_vault').get().c).toBe(1);
      expect(check.query('SELECT COUNT(*) AS c FROM schema_migrations').get().c).toBe(8);
      const vaultCols = check.query('PRAGMA table_info(data_vault)').all().map((c) => c.name);
      expect(vaultCols).toContain('id');
      expect(vaultCols).not.toContain('user_id');
      check.close();
    } finally {
      cleanup(dir);
    }
  });

  test('migration 9 also fails loudly when records exist without any user row', () => {
    const { dir, file } = tempDbPath();
    try {
      const raw = new Database(file, { create: true });
      raw.run('CREATE TABLE schema_migrations (version INTEGER PRIMARY KEY, name TEXT NOT NULL, applied_at TEXT NOT NULL)');
      for (const m of MIGRATIONS.slice(0, 8)) {
        m.up(raw);
        raw.query('INSERT INTO schema_migrations (version, name, applied_at) VALUES (?, ?, ?)').run(m.version, m.name, NOW);
      }
      raw
        .query('INSERT INTO encrypted_records (id, iv, ciphertext, updated_at) VALUES (?, ?, ?, ?)')
        .run('1'.repeat(32), 'D'.repeat(16), 'E'.repeat(64), NOW);
      raw.close();
      let caught = null;
      try {
        openDatabase(file);
      } catch (err) {
        caught = err;
      }
      expect(caught).not.toBeNull();
      expect(caught.code).toBe('MIGRATION_FAILED');
      const check = new Database(file);
      expect(check.query('SELECT COUNT(*) AS c FROM encrypted_records').get().c).toBe(1);
      expect(check.query('SELECT COUNT(*) AS c FROM schema_migrations').get().c).toBe(8);
      check.close();
    } finally {
      cleanup(dir);
    }
  });

  test('a failing migration rolls back, leaves no row and retries from the previous version', () => {
    const db = openDatabase(':memory:');
    const version = LATEST_MIGRATION_VERSION + 1;
    let shouldFail = true;
    const migration = {
      version,
      name: 'test-failing',
      up(database) {
        database.run('CREATE TABLE should_not_exist (id INTEGER)');
        if (shouldFail) throw new Error('boom');
      },
    };
    MIGRATIONS.push(migration);
    try {
      let caught = null;
      try {
        runMigrations(db);
      } catch (err) {
        caught = err;
      }
      expect(caught).not.toBeNull();
      expect(caught.code).toBe('MIGRATION_FAILED');
      expect(tableNames(db)).not.toContain('should_not_exist');
      expect(db.query('SELECT COUNT(*) AS c FROM schema_migrations WHERE version = ?').get(version).c).toBe(0);
      expect(db.query('SELECT MAX(version) AS v FROM schema_migrations').get().v).toBe(LATEST_MIGRATION_VERSION);

      shouldFail = false;
      runMigrations(db);
      expect(tableNames(db)).toContain('should_not_exist');
      expect(db.query('SELECT COUNT(*) AS c FROM schema_migrations WHERE version = ?').get(version).c).toBe(1);
    } finally {
      MIGRATIONS.pop();
    }
  });

  test('a newer schema_migrations version refuses to start without changing schema/data', () => {
    const { dir, file } = tempDbPath();
    try {
      const raw = new Database(file, { create: true });
      raw.run('CREATE TABLE schema_migrations (version INTEGER PRIMARY KEY, name TEXT NOT NULL, applied_at TEXT NOT NULL)');
      raw.query("INSERT INTO schema_migrations (version, name, applied_at) VALUES (999, 'future', ?)").run(NOW);
      raw.close();
      let caught = null;
      try {
        openDatabase(file);
      } catch (err) {
        caught = err;
      }
      expect(caught).not.toBeNull();
      expect(caught.message.toLowerCase()).toContain('newer');
      const check = new Database(file);
      expect(tableNames(check)).toEqual(['schema_migrations']);
      expect(check.query('SELECT COUNT(*) AS c FROM schema_migrations').get().c).toBe(1);
      check.close();
    } finally {
      cleanup(dir);
    }
  });
});

function orderCleanup(db) {
  // no-op helper keeps the upgraded-reopen test explicit about preserved tables
  return db;
}
