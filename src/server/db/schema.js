/**
 * Database schema for Buujai.
 *
 * `migrate(db)` is idempotent: it uses `CREATE TABLE IF NOT EXISTS` and
 * `CREATE INDEX IF NOT EXISTS`, so it can run on every startup.
 *
 * Money is stored as integer minor units (cents). Dates are ISO `YYYY-MM-DD`
 * strings. Timestamps are ISO-8601 UTC strings.
 */

/**
 * Create every table and index if it does not already exist.
 * @param {import('bun:sqlite').Database} db
 * @returns {void}
 */
export function migrate(db) {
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
