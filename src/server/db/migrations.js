/**
 * Ordered, append-only SQLite schema migrations for Buujai.
 *
 * Every schema change is represented by a numbered migration in `MIGRATIONS`.
 * Applied migrations are recorded in `schema_migrations`; they must never be
 * edited once released. Each migration runs inside its own SQLite transaction.
 */

/**
 * @param {import('bun:sqlite').Database} db
 * @param {string} name
 * @returns {boolean}
 */
function tableExists(db, name) {
  return !!db
    .query("SELECT name FROM sqlite_master WHERE type = 'table' AND name = ?")
    .get(name);
}

/**
 * @param {import('bun:sqlite').Database} db
 * @param {string} table
 * @returns {string[]}
 */
function columnsOf(db, table) {
  if (!tableExists(db, table)) return [];
  return db
    .query(`PRAGMA table_info(${table})`)
    .all()
    .map((col) => col.name);
}

/**
 * Create the legacy pre-010 tables idempotently.
 * @param {import('bun:sqlite').Database} db
 */
function baselineUp(db) {
  db.run(`
    CREATE TABLE IF NOT EXISTS import_batches (
      id                 INTEGER PRIMARY KEY AUTOINCREMENT,
      filename           TEXT    NOT NULL,
      byte_size          INTEGER NOT NULL,
      detected_delimiter TEXT,
      detected_encoding  TEXT    NOT NULL DEFAULT 'utf-8',
      status             TEXT    NOT NULL DEFAULT 'staged',
      row_count          INTEGER,
      imported_count     INTEGER NOT NULL DEFAULT 0,
      duplicate_count    INTEGER NOT NULL DEFAULT 0,
      error_count        INTEGER NOT NULL DEFAULT 0,
      options_json       TEXT,
      warnings_json      TEXT,
      raw_content        TEXT,
      created_at         TEXT    NOT NULL,
      committed_at       TEXT
    );
  `);

  db.run(`
    CREATE TABLE IF NOT EXISTS transactions (
      id              INTEGER PRIMARY KEY AUTOINCREMENT,
      occurred_on     TEXT    NOT NULL,
      title           TEXT    NOT NULL,
      amount_minor    INTEGER NOT NULL,
      currency        TEXT    NOT NULL,
      fingerprint     TEXT    NOT NULL,
      source          TEXT    NOT NULL DEFAULT 'csv',
      import_batch_id INTEGER REFERENCES import_batches(id),
      source_row      INTEGER,
      user_id         INTEGER,
      created_at      TEXT    NOT NULL
    );
  `);
  db.run('CREATE INDEX IF NOT EXISTS idx_transactions_occurred_on ON transactions(occurred_on);');
  db.run('CREATE INDEX IF NOT EXISTS idx_transactions_fingerprint ON transactions(fingerprint);');
  db.run('CREATE INDEX IF NOT EXISTS idx_transactions_import_batch ON transactions(import_batch_id);');

  db.run(`
    CREATE TABLE IF NOT EXISTS tags (
      id         INTEGER PRIMARY KEY AUTOINCREMENT,
      name       TEXT    NOT NULL COLLATE NOCASE UNIQUE,
      color      TEXT,
      created_at TEXT    NOT NULL
    );
  `);

  db.run(`
    CREATE TABLE IF NOT EXISTS tag_rules (
      id             INTEGER PRIMARY KEY AUTOINCREMENT,
      tag_id         INTEGER NOT NULL REFERENCES tags(id),
      match          TEXT    NOT NULL,
      pattern        TEXT    NOT NULL,
      flags          TEXT,
      case_sensitive INTEGER NOT NULL DEFAULT 0,
      priority       INTEGER NOT NULL DEFAULT 100,
      enabled        INTEGER NOT NULL DEFAULT 1,
      created_at     TEXT    NOT NULL,
      updated_at     TEXT    NOT NULL
    );
  `);
  db.run('CREATE INDEX IF NOT EXISTS idx_tag_rules_order ON tag_rules(priority, id);');

  db.run(`
    CREATE TABLE IF NOT EXISTS transaction_tags (
      transaction_id INTEGER NOT NULL REFERENCES transactions(id),
      tag_id         INTEGER NOT NULL REFERENCES tags(id),
      source         TEXT    NOT NULL,
      created_at     TEXT    NOT NULL,
      PRIMARY KEY (transaction_id, tag_id)
    );
  `);
  db.run('CREATE INDEX IF NOT EXISTS idx_transaction_tags_tag ON transaction_tags(tag_id);');
  db.run('CREATE INDEX IF NOT EXISTS idx_tx_tags_tag ON transaction_tags(tag_id, transaction_id);');

  db.run(`
    CREATE TABLE IF NOT EXISTS users (
      id            INTEGER PRIMARY KEY AUTOINCREMENT,
      email         TEXT    NOT NULL UNIQUE,
      password_hash TEXT    NOT NULL,
      created_at    TEXT    NOT NULL
    );
  `);

  db.run(`
    CREATE TABLE IF NOT EXISTS sessions (
      id         INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      token_hash TEXT    NOT NULL UNIQUE,
      created_at TEXT    NOT NULL,
      expires_at TEXT    NOT NULL
    );
  `);
  db.run('CREATE UNIQUE INDEX IF NOT EXISTS idx_sessions_token_hash ON sessions(token_hash);');
  db.run('CREATE INDEX IF NOT EXISTS idx_sessions_user ON sessions(user_id);');
  db.run('CREATE INDEX IF NOT EXISTS idx_sessions_expires ON sessions(expires_at);');

  db.run(`
    CREATE TABLE IF NOT EXISTS redaction_vault (
      id         INTEGER PRIMARY KEY CHECK (id = 1),
      version    INTEGER NOT NULL,
      alg        TEXT    NOT NULL,
      kdf        TEXT    NOT NULL,
      iterations INTEGER NOT NULL,
      salt       TEXT    NOT NULL,
      iv         TEXT    NOT NULL,
      ciphertext TEXT    NOT NULL,
      created_at TEXT    NOT NULL,
      updated_at TEXT    NOT NULL
    );
  `);
}

/**
 * 009 cleanup: remove legacy raw CSV content and any pre-v2 redaction vault.
 * @param {import('bun:sqlite').Database} db
 * @returns {{vacuum?: boolean}}
 */
function piiRedactionUp(db) {
  /** @type {{vacuum?: boolean}} */
  const result = {};

  if (tableExists(db, 'import_batches')) {
    const columns = columnsOf(db, 'import_batches');
    if (columns.includes('raw_content')) {
      db.run('UPDATE import_batches SET raw_content = NULL WHERE raw_content IS NOT NULL');
      db.run("UPDATE import_batches SET status = 'discarded' WHERE status IN ('staged', 'failed')");
      try {
        db.run('ALTER TABLE import_batches DROP COLUMN raw_content');
      } catch {
        // Older SQLite builds cannot drop columns; leaving it NULL is acceptable.
      }
      result.vacuum = true;
    }
  }

  if (tableExists(db, 'redaction_vault')) {
    const columns = columnsOf(db, 'redaction_vault');
    const required = ['id', 'version', 'alg', 'kdf', 'iterations', 'salt', 'iv', 'ciphertext', 'created_at', 'updated_at'];
    const missingColumn = required.some((name) => !columns.includes(name));
    let legacyRows = false;
    if (!missingColumn) {
      legacyRows = db.query('SELECT COUNT(*) AS c FROM redaction_vault WHERE version <> 2').get().c > 0;
    }
    if (missingColumn || legacyRows) {
      db.run('DROP TABLE redaction_vault');
    }
  }

  // Ensure the v2-shaped legacy table exists for databases that never had one.
  db.run(`
    CREATE TABLE IF NOT EXISTS redaction_vault (
      id         INTEGER PRIMARY KEY CHECK (id = 1),
      version    INTEGER NOT NULL,
      alg        TEXT    NOT NULL,
      kdf        TEXT    NOT NULL,
      iterations INTEGER NOT NULL,
      salt       TEXT    NOT NULL,
      iv         TEXT    NOT NULL,
      ciphertext TEXT    NOT NULL,
      created_at TEXT    NOT NULL,
      updated_at TEXT    NOT NULL
    );
  `);

  return result;
}

const LEGACY_TABLES = [
  'transactions',
  'tags',
  'tag_rules',
  'transaction_tags',
  'import_batches',
  'redaction_vault',
];

/**
 * @param {import('bun:sqlite').Database} db
 * @returns {boolean}
 */
function hasLegacyRows(db) {
  for (const table of LEGACY_TABLES) {
    if (!tableExists(db, table)) continue;
    const row = db.query(`SELECT COUNT(*) AS c FROM ${table}`).get();
    if (row && row.c > 0) return true;
  }
  return false;
}

/**
 * 010 zero-knowledge store creation + legacy-pending detection.
 * @param {import('bun:sqlite').Database} db
 */
function zeroKnowledgeStoreUp(db) {
  db.run(`
    CREATE TABLE IF NOT EXISTS app_meta (
      key   TEXT PRIMARY KEY,
      value TEXT NOT NULL
    );
  `);

  db.run(`
    CREATE TABLE IF NOT EXISTS data_vault (
      id         INTEGER PRIMARY KEY CHECK (id = 1),
      version    INTEGER NOT NULL,
      alg        TEXT    NOT NULL,
      kdf        TEXT    NOT NULL,
      iterations INTEGER NOT NULL,
      salt       TEXT    NOT NULL,
      iv         TEXT    NOT NULL,
      ciphertext TEXT    NOT NULL,
      created_at TEXT    NOT NULL,
      updated_at TEXT    NOT NULL
    );
  `);

  db.run(`
    CREATE TABLE IF NOT EXISTS encrypted_records (
      id         TEXT PRIMARY KEY,
      iv         TEXT NOT NULL,
      ciphertext TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
  `);

  const pending = hasLegacyRows(db);
  if (pending) {
    db.query("INSERT INTO app_meta (key, value) VALUES ('data_migration', 'pending') ON CONFLICT(key) DO UPDATE SET value = excluded.value").run();
  } else {
    db.query("INSERT INTO app_meta (key, value) VALUES ('data_migration', 'done') ON CONFLICT(key) DO UPDATE SET value = excluded.value").run();
    for (const table of LEGACY_TABLES) {
      db.run(`DROP TABLE IF EXISTS ${table}`);
    }
  }
}

/**
 * 011 account-sessions: session user-agent and last-seen metadata.
 * Idempotently adds missing columns and backfills existing rows.
 * @param {import('bun:sqlite').Database} db
 */
function accountSessionsUp(db) {
  const columns = columnsOf(db, 'sessions');
  if (!columns.includes('user_agent')) {
    db.run("ALTER TABLE sessions ADD COLUMN user_agent TEXT NOT NULL DEFAULT 'Unknown browser'");
  }
  if (!columns.includes('last_seen_at')) {
    db.run('ALTER TABLE sessions ADD COLUMN last_seen_at TEXT');
  }
  db.query('UPDATE sessions SET last_seen_at = created_at WHERE last_seen_at IS NULL').run();
  db.run("UPDATE sessions SET user_agent = 'Unknown browser' WHERE user_agent IS NULL OR TRIM(user_agent) = ''");
}

/**
 * 012 session-forget: soft-revoke tombstones for remote forgotten sessions.
 * @param {import('bun:sqlite').Database} db
 */
function sessionForgetUp(db) {
  const columns = columnsOf(db, 'sessions');
  if (!columns.includes('revoked_at')) {
    db.run('ALTER TABLE sessions ADD COLUMN revoked_at TEXT');
  }
  if (!columns.includes('revoked_forget')) {
    db.run('ALTER TABLE sessions ADD COLUMN revoked_forget INTEGER NOT NULL DEFAULT 0');
  }
  db.run('UPDATE sessions SET revoked_forget = 0 WHERE revoked_forget IS NULL');
}

/**
 * 017 session-idle-timeout: per-account inactivity timeout (minutes; NULL =
 * Never). SQLite backfills existing rows with the column default 30.
 * @param {import('bun:sqlite').Database} db
 */
function sessionIdleTimeoutUp(db) {
  const columns = columnsOf(db, 'users');
  if (!columns.includes('idle_timeout_minutes')) {
    db.run('ALTER TABLE users ADD COLUMN idle_timeout_minutes INTEGER DEFAULT 30');
  }
}

/**
 * 021 auth-lockout: persistent account password failure counters and lock.
 * @param {import('bun:sqlite').Database} db
 */
function authLockoutUp(db) {
  const columns = columnsOf(db, 'users');
  if (!columns.includes('failed_login_attempts')) {
    db.run('ALTER TABLE users ADD COLUMN failed_login_attempts INTEGER NOT NULL DEFAULT 0');
  }
  if (!columns.includes('locked_until')) {
    db.run('ALTER TABLE users ADD COLUMN locked_until TEXT');
  }
  db.query('UPDATE users SET failed_login_attempts = 0 WHERE failed_login_attempts IS NULL').run();
}

/**
 * 023 passkeys: WebAuthn credentials/challenges, recovery codes and session
 * recovery-login marker.
 * @param {import('bun:sqlite').Database} db
 */
function passkeysUp(db) {
  const userColumns = columnsOf(db, 'users');
  if (!userColumns.includes('webauthn_user_handle')) {
    db.run('ALTER TABLE users ADD COLUMN webauthn_user_handle TEXT');
  }
  const sessionColumns = columnsOf(db, 'sessions');
  if (!sessionColumns.includes('recovery_login')) {
    db.run('ALTER TABLE sessions ADD COLUMN recovery_login INTEGER NOT NULL DEFAULT 0');
  }
  db.query('UPDATE sessions SET recovery_login = 0 WHERE recovery_login IS NULL').run();

  db.run(`
    CREATE TABLE IF NOT EXISTS webauthn_credentials (
      id            INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id       INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      credential_id TEXT    NOT NULL UNIQUE,
      public_key    TEXT    NOT NULL,
      alg           INTEGER NOT NULL,
      sign_count    INTEGER NOT NULL DEFAULT 0,
      transports    TEXT    NOT NULL DEFAULT '',
      name          TEXT    NOT NULL,
      aaguid        TEXT,
      backed_up     INTEGER NOT NULL DEFAULT 0,
      created_at    TEXT    NOT NULL,
      last_used_at  TEXT
    );
  `);
  db.run('CREATE INDEX IF NOT EXISTS idx_webauthn_credentials_user ON webauthn_credentials(user_id);');

  db.run(`
    CREATE TABLE IF NOT EXISTS webauthn_challenges (
      id         TEXT PRIMARY KEY,
      challenge  TEXT    NOT NULL,
      purpose    TEXT    NOT NULL,
      user_id    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      created_at TEXT    NOT NULL,
      expires_at TEXT    NOT NULL
    );
  `);
  db.run('CREATE INDEX IF NOT EXISTS idx_webauthn_challenges_expires ON webauthn_challenges(expires_at);');
  db.run('CREATE INDEX IF NOT EXISTS idx_webauthn_challenges_user ON webauthn_challenges(user_id);');

  db.run(`
    CREATE TABLE IF NOT EXISTS recovery_codes (
      id          INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id     INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      code_id     TEXT    NOT NULL UNIQUE,
      secret_hash TEXT    NOT NULL,
      used_at     TEXT,
      created_at  TEXT    NOT NULL
    );
  `);
  db.run('CREATE INDEX IF NOT EXISTS idx_recovery_codes_user ON recovery_codes(user_id);');
  db.run('CREATE UNIQUE INDEX IF NOT EXISTS idx_recovery_codes_code_id ON recovery_codes(code_id);');
}

/**
 * 028 multi-account: account lifecycle columns, invites and owner-scoped vault
 * and record tables. Existing single-account vault/records are assigned to the
 * lowest-id existing user; data without any owner fails loudly.
 * @param {import('bun:sqlite').Database} db
 */
function multiAccountUp(db) {
  const userColumns = columnsOf(db, 'users');
  if (!userColumns.includes('status')) {
    db.run("ALTER TABLE users ADD COLUMN status TEXT NOT NULL DEFAULT 'active'");
  }
  if (!userColumns.includes('suspended_at')) {
    db.run('ALTER TABLE users ADD COLUMN suspended_at TEXT');
  }
  if (!userColumns.includes('last_active_at')) {
    db.run('ALTER TABLE users ADD COLUMN last_active_at TEXT');
  }
  db.query('UPDATE users SET last_active_at = created_at WHERE last_active_at IS NULL').run();

  db.run(`
    CREATE TABLE IF NOT EXISTS invites (
      id               INTEGER PRIMARY KEY AUTOINCREMENT,
      code_hash        TEXT    NOT NULL UNIQUE,
      email            TEXT    NOT NULL,
      note             TEXT,
      created_at       TEXT    NOT NULL,
      expires_at       TEXT    NOT NULL,
      used_at          TEXT,
      used_by_user_id  INTEGER REFERENCES users(id) ON DELETE SET NULL,
      revoked_at       TEXT
    );
  `);
  db.run('CREATE INDEX IF NOT EXISTS idx_invites_email ON invites(email);');
  db.run('CREATE UNIQUE INDEX IF NOT EXISTS idx_invites_code_hash ON invites(code_hash);');

  const ownerRow = db.query('SELECT id FROM users ORDER BY id ASC LIMIT 1').get();
  const ownerId = ownerRow ? ownerRow.id : null;

  const vaultColumns = columnsOf(db, 'data_vault');
  if (!vaultColumns.includes('user_id')) {
    const vaultCount = vaultColumns.length
      ? db.query('SELECT COUNT(*) AS c FROM data_vault').get().c
      : 0;
    if (vaultCount > 0 && ownerId === null) {
      throw migrationError(
        'Cannot migrate data_vault without an owning user (no users row exists)',
        'MIGRATION_FAILED'
      );
    }
    db.run('DROP TABLE IF EXISTS data_vault_new');
    db.run(`
      CREATE TABLE data_vault_new (
        user_id    INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
        version    INTEGER NOT NULL,
        alg        TEXT    NOT NULL,
        kdf        TEXT    NOT NULL,
        iterations INTEGER NOT NULL,
        salt       TEXT    NOT NULL,
        iv         TEXT    NOT NULL,
        ciphertext TEXT    NOT NULL,
        created_at TEXT    NOT NULL,
        updated_at TEXT    NOT NULL
      );
    `);
    if (vaultColumns.length && vaultCount > 0) {
      db.query(
        `INSERT INTO data_vault_new
           (user_id, version, alg, kdf, iterations, salt, iv, ciphertext, created_at, updated_at)
         SELECT ?, version, alg, kdf, iterations, salt, iv, ciphertext, created_at, updated_at
           FROM data_vault ORDER BY id ASC`
      ).run(ownerId);
    }
    db.run('DROP TABLE IF EXISTS data_vault');
    db.run('ALTER TABLE data_vault_new RENAME TO data_vault');
  }

  const recordColumns = columnsOf(db, 'encrypted_records');
  if (!recordColumns.includes('user_id')) {
    const recordCount = recordColumns.length
      ? db.query('SELECT COUNT(*) AS c FROM encrypted_records').get().c
      : 0;
    if (recordCount > 0 && ownerId === null) {
      throw migrationError(
        'Cannot migrate encrypted_records without an owning user (no users row exists)',
        'MIGRATION_FAILED'
      );
    }
    db.run('DROP TABLE IF EXISTS encrypted_records_new');
    db.run(`
      CREATE TABLE encrypted_records_new (
        user_id    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        id         TEXT    NOT NULL,
        iv         TEXT    NOT NULL,
        ciphertext TEXT    NOT NULL,
        updated_at TEXT    NOT NULL,
        PRIMARY KEY (user_id, id)
      );
    `);
    if (recordColumns.length && recordCount > 0) {
      db.query(
        `INSERT INTO encrypted_records_new (user_id, id, iv, ciphertext, updated_at)
         SELECT ?, id, iv, ciphertext, updated_at FROM encrypted_records ORDER BY id ASC`
      ).run(ownerId);
    }
    db.run('DROP TABLE IF EXISTS encrypted_records');
    db.run('ALTER TABLE encrypted_records_new RENAME TO encrypted_records');
  }
}

/**
 * 047 account-quota: per-account encrypted-storage overrides. Existing users
 * are backfilled with the legacy global ceilings so their limits are unchanged;
 * accounts created after this migration keep NULL (new-account defaults).
 * @param {import('bun:sqlite').Database} db
 */
function accountQuotaUp(db) {
  const columns = columnsOf(db, 'users');
  if (!columns.includes('quota_max_records')) {
    db.run('ALTER TABLE users ADD COLUMN quota_max_records INTEGER');
  }
  if (!columns.includes('quota_max_ciphertext_chars')) {
    db.run('ALTER TABLE users ADD COLUMN quota_max_ciphertext_chars INTEGER');
  }
  db.query(
    'UPDATE users SET quota_max_records = 250000, quota_max_ciphertext_chars = 268435456'
  ).run();
}

/**
 * 049 trusted-device-registry: account-owned trusted devices and session
 * associations. Every pre-migration session is invalidated so old cookies
 * require a fresh sign-in and no session is guessed into a device association.
 * @param {import('bun:sqlite').Database} db
 */
function trustedDeviceRegistryUp(db) {
  db.run(`
    CREATE TABLE IF NOT EXISTS trusted_devices (
      user_id      INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      device_id    TEXT    NOT NULL,
      user_agent   TEXT    NOT NULL,
      created_at   TEXT    NOT NULL,
      last_seen_at TEXT    NOT NULL,
      revoked_at   TEXT,
      PRIMARY KEY (user_id, device_id)
    );
  `);
  db.run(
    'CREATE INDEX IF NOT EXISTS idx_trusted_devices_owner_status ON trusted_devices(user_id, revoked_at, last_seen_at);'
  );

  const sessionColumns = columnsOf(db, 'sessions');
  if (!sessionColumns.includes('trusted_device_id')) {
    db.run('ALTER TABLE sessions ADD COLUMN trusted_device_id TEXT');
  }
  db.run(
    'CREATE INDEX IF NOT EXISTS idx_sessions_owner_device ON sessions(user_id, trusted_device_id);'
  );

  const now = new Date().toISOString();
  db.query(
    'UPDATE sessions SET revoked_at = ?, revoked_forget = 0, trusted_device_id = NULL'
  ).run(now);
}

/** @type {Array<{version: number, name: string, up: (db: import('bun:sqlite').Database) => ({vacuum?: boolean}|void)}>} */
export const MIGRATIONS = [
  { version: 1, name: 'baseline', up: baselineUp },
  { version: 2, name: 'pii-redaction', up: piiRedactionUp },
  { version: 3, name: 'zero-knowledge-store', up: zeroKnowledgeStoreUp },
  { version: 4, name: 'account-sessions', up: accountSessionsUp },
  { version: 5, name: 'session-forget', up: sessionForgetUp },
  { version: 6, name: 'session-idle-timeout', up: sessionIdleTimeoutUp },
  { version: 7, name: 'auth-lockout', up: authLockoutUp },
  { version: 8, name: 'passkeys', up: passkeysUp },
  { version: 9, name: 'multi-account', up: multiAccountUp },
  { version: 10, name: 'account-quota', up: accountQuotaUp },
  { version: 11, name: 'trusted-device-registry', up: trustedDeviceRegistryUp },
];

/** Latest migration version known to this app. */
export const LATEST_MIGRATION_VERSION = MIGRATIONS[MIGRATIONS.length - 1].version;

/**
 * @param {string} message
 * @param {string} code
 * @returns {Error & {code: string}}
 */
function migrationError(message, code) {
  const err = new Error(message);
  err.code = code;
  return err;
}

/**
 * Apply every pending migration in ascending order.
 * @param {import('bun:sqlite').Database} db
 * @returns {{applied: number[]}}
 */
export function runMigrations(db) {
  db.run(`
    CREATE TABLE IF NOT EXISTS schema_migrations (
      version    INTEGER PRIMARY KEY,
      name       TEXT NOT NULL,
      applied_at TEXT NOT NULL
    );
  `);

  const appliedRows = db.query('SELECT version FROM schema_migrations ORDER BY version ASC').all();
  const applied = new Set(appliedRows.map((row) => Number(row.version)));
  const maxApplied = appliedRows.length ? Math.max(...appliedRows.map((row) => Number(row.version))) : 0;

  if (maxApplied > LATEST_MIGRATION_VERSION) {
    throw migrationError(
      `Database schema version ${maxApplied} is newer than this app supports (latest ${LATEST_MIGRATION_VERSION})`,
      'DATABASE_VERSION_TOO_NEW'
    );
  }

  /** @type {number[]} */
  const newlyApplied = [];

  for (const migration of MIGRATIONS) {
    if (applied.has(migration.version)) continue;

    /** @type {{vacuum?: boolean}|void} */
    let result;
    try {
      const tx = db.transaction(() => {
        result = migration.up(db);
        db.query('INSERT INTO schema_migrations (version, name, applied_at) VALUES (?, ?, ?)').run(
          migration.version,
          migration.name,
          new Date().toISOString()
        );
      });
      tx();
    } catch (err) {
      if (err && err.code === 'DATABASE_VERSION_TOO_NEW') throw err;
      console.error(
        `MIGRATION_FAILED: migration ${migration.version} (${migration.name}) failed: ${err && err.message ? err.message : String(err)}`
      );
      const wrapped = migrationError(
        `MIGRATION_FAILED: migration ${migration.version} (${migration.name}) failed: ${err && err.message ? err.message : String(err)}`,
        'MIGRATION_FAILED'
      );
      wrapped.cause = err;
      throw wrapped;
    }

    newlyApplied.push(migration.version);

    if (result && result.vacuum) {
      try {
        db.run('VACUUM');
      } catch {
        /* best effort */
      }
    }
    try {
      db.run('PRAGMA wal_checkpoint(TRUNCATE)');
    } catch {
      /* in-memory or non-WAL databases */
    }
  }

  return { applied: newlyApplied };
}
