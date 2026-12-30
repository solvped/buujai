/**
 * Shared fixtures/helpers for browser acceptance tests.
 *
 * Encrypted records are seeded with the real client crypto codecs into
 * `encrypted_records`; user actions still go through the real UI -> api module
 * -> REST handler. Legacy-table and v2 redaction-vault helpers support the
 * migration suites.
 */

import { FIXTURE_PASSWORD } from './env.js';
import { hashPassword } from '../../src/server/services/auth.js';
import { generateRecoveryCodes } from '../../src/server/services/recovery-codes.js';
import { encodeBase64Url } from '../../src/server/services/webauthn.js';
import { createSoftAuthenticator } from '../helpers/webauthn.js';
import { registerSeededCredential } from './webauthn-fixtures.js';
import {
  clientCrypto,
  defaultEmailForDb,
  ensureFixtureVault,
  fixtureForDb,
  insertEncryptedRecord,
  readEncryptedRecord,
  readVaultRow,
  updateEncryptedRecord,
  writeFixtureDeviceKey,
  writeLegacyTrustedDevice,
  seedTrustedDeviceRow,
  resolveOwnerId,
  FIXED_SECRET_KEY,
  getFixtureVault,
} from './crypto-fixtures.js';

export {
  FIXTURE_PASSWORD,
  FIXED_SECRET_KEY,
  clientCrypto,
  writeFixtureDeviceKey,
  writeLegacyTrustedDevice,
  seedTrustedDeviceRow,
};

let seq = 0;

export function now() {
  return new Date().toISOString();
}

function isEnv(target) {
  return !!(target && target.db && typeof target.db.query === 'function');
}

function dbOf(target) {
  if (isEnv(target)) return target.db;
  if (target && typeof target.query === 'function') return target;
  throw new Error('Expected a database or browser env');
}

function emailOf(target) {
  if (isEnv(target) && target.email) return target.email;
  return defaultEmailForDb(dbOf(target));
}

async function fixtureOf(target) {
  if (isEnv(target) && target.fixture) return target.fixture;
  const db = dbOf(target);
  const existing = await fixtureForDb(db);
  if (existing) return existing;
  return ensureFixtureVault(db, { email: emailOf(target) });
}

async function requireFixture(target) {
  const fixture = await fixtureOf(target);
  if (!fixture) throw new Error('No fixture vault available for this database');
  if (isEnv(target)) target.fixture = fixture;
  return fixture;
}

/**
 * Seed generic encrypted record.
 * @param {object} target env or db
 * @param {string} kind
 * @param {object} fields
 * @param {{id?: string}} [opts]
 */
async function maybeReloadEnvStore(target, fixture) {
  if (!isEnv(target) || !target.loader) return;
  try {
    const store = target.loader.load('components/encrypted-store');
    if (store && store.isReady()) await store.load(fixture.dekKey);
  } catch {
    /* env may be on an auth route without a loaded store */
  }
}

export async function seedRecord(target, kind, fields, opts = {}) {
  const db = dbOf(target);
  let fixture;
  const explicitUserId = opts.userId !== undefined ? opts.userId : null;
  if (explicitUserId !== null) {
    fixture = await fixtureForDb(db, explicitUserId);
    if (!fixture) {
      const userRow = db.query('SELECT email FROM users WHERE id = ?').get(explicitUserId);
      fixture = await ensureFixtureVault(db, {
        email: userRow && userRow.email ? userRow.email : emailOf(target),
        userId: explicitUserId,
      });
    }
    if (!fixture) throw new Error('No fixture vault available for user ' + explicitUserId);
  } else {
    fixture = await requireFixture(target);
  }
  const insertOpts = explicitUserId !== null ? Object.assign({}, opts, { userId: explicitUserId }) : opts;
  const id = await insertEncryptedRecord(db, fixture, kind, fields, insertOpts);
  await maybeReloadEnvStore(target, fixture);
  return id;
}

export async function seedTag(target, name, color = '#198754', opts = {}) {
  return seedRecord(
    target,
    'tag',
    {
      name,
      color,
      createdAt: now(),
    },
    opts
  );
}

const priorityByDb = new WeakMap();

async function nextPriorityFor(db, fixture, userId) {
  if (!priorityByDb.has(db)) {
    let max = 0;
    const rows =
      userId === undefined || userId === null
        ? db.query('SELECT * FROM encrypted_records').all()
        : db.query('SELECT * FROM encrypted_records WHERE user_id = ?').all(userId);
    for (const row of rows) {
      try {
        const payload = await clientCrypto.decryptRecord(row.id, row, fixture.dekKey);
        if (payload.kind === 'tag_rule' && Number.isInteger(payload.priority) && payload.priority > max) {
          max = payload.priority;
        }
      } catch {
        /* ignore non-fixture records */
      }
    }
    priorityByDb.set(db, max);
  }
  const next = priorityByDb.get(db) + 100;
  priorityByDb.set(db, next);
  return next;
}

export async function seedRule(target, opts) {
  const rule = Object.assign(
    { match: 'contains', pattern: '', flags: null, caseSensitive: false, priority: undefined, enabled: true },
    opts
  );
  const db = dbOf(target);
  const fixture = await requireFixture(target);
  let priority = rule.priority;
  if (priority === undefined) priority = await nextPriorityFor(db, fixture, rule.userId);
  const stamp = now();
  const caseSensitive =
    rule.caseSensitive === 1 || rule.caseSensitive === true;
  const enabled = !(rule.enabled === 0 || rule.enabled === false);
  const fields = {
    tagId: rule.tagId,
    match: rule.match,
    pattern: rule.pattern,
    flags: rule.match === 'regex' ? (rule.flags == null ? 'i' : rule.flags) : null,
    caseSensitive,
    priority,
    enabled,
    createdAt: stamp,
    updatedAt: stamp,
  };
  return seedRecord(
    target,
    'tag_rule',
    fields,
    rule.userId !== undefined ? { userId: rule.userId } : undefined
  );
}

function normalizeTitle(title) {
  return String(title ?? '')
    .normalize('NFC')
    .trim()
    .toLowerCase()
    .replace(/\s+/g, ' ');
}

async function computeFingerprint(tx) {
  const payload = `${tx.occurredOn}\u0000${normalizeTitle(tx.title)}\u0000${String(tx.amountMinor)}\u0000${tx.currency}`;
  return clientCrypto.sha256Hex(payload);
}

export async function seedAccountSettings(target, opts = {}) {
  return seedRecord(
    target,
    'account_settings',
    {
      currency: opts.currency === undefined ? 'CAD' : opts.currency,
      idleTimeoutMinutes: opts.idleTimeoutMinutes === undefined ? 30 : opts.idleTimeoutMinutes,
      updatedAt: opts.updatedAt || now(),
    },
    opts.userId !== undefined ? { userId: opts.userId } : undefined
  );
}

export function setUserIdleTimeout(db, minutes) {
  const target = isEnv(db) ? db.db : db;
  target.query('UPDATE users SET idle_timeout_minutes = ?').run(minutes);
  return minutes;
}

export async function seedTransaction(target, opts) {
  const tx = Object.assign(
    { occurredOn: '2026-03-01', title: 'Test', amountMinor: -1000, currency: 'CAD', source: 'csv' },
    opts
  );
  const fingerprint = tx.fingerprint || (await computeFingerprint(tx));
  const fields = {
    occurredOn: tx.occurredOn,
    title: tx.title,
    amountMinor: tx.amountMinor,
    currency: tx.currency,
    comment: tx.comment === undefined ? '' : tx.comment,
    fingerprint,
    source: tx.source === 'manual' ? 'manual' : 'csv',
    importBatchId: tx.importBatchId === undefined ? null : tx.importBatchId,
    sourceRow: tx.sourceRow === undefined ? null : tx.sourceRow,
    tags: tx.tags || [],
    createdAt: tx.createdAt || now(),
  };
  const seedOpts = {};
  if (tx.userId !== undefined) seedOpts.userId = tx.userId;
  if (tx.version !== undefined) seedOpts.version = tx.version;
  return seedRecord(
    target,
    'transaction',
    fields,
    Object.keys(seedOpts).length ? seedOpts : undefined
  );
}

export async function seedRedactionRule(target, opts) {
  const rule = Object.assign(
    { match: 'word', pattern: '', caseSensitive: false, flags: null, replacement: '***' },
    opts
  );
  const stamp = now();
  const fields = {
    match: rule.match,
    pattern: rule.pattern,
    caseSensitive: rule.caseSensitive === true,
    flags: rule.match === 'regex' ? (rule.flags == null ? 'i' : rule.flags) : null,
    replacement: rule.replacement,
    position: rule.position === undefined ? 0 : rule.position,
    createdAt: rule.createdAt || stamp,
    updatedAt: rule.updatedAt || stamp,
  };
  return seedRecord(
    target,
    'redaction_rule',
    fields,
    rule.userId !== undefined ? { userId: rule.userId } : undefined
  );
}

export async function assignTag(
  target,
  transactionId,
  tagId,
  source = 'rule',
  createdAt = now(),
  userId = undefined
) {
  const db = dbOf(target);
  const fixture =
    userId !== undefined
      ? await fixtureForDb(db, userId)
      : await requireFixture(target);
  if (!fixture) throw new Error('No fixture vault available for user ' + userId);
  const record = await readEncryptedRecord(db, fixture, transactionId, userId);
  if (!record) throw new Error('Transaction not found: ' + transactionId);
  const payload = Object.assign({}, record);
  delete payload.id;
  payload.tags = (payload.tags || []).slice();
  const existing = payload.tags.find((assignment) => assignment.tagId === tagId);
  if (existing) {
    if (source === 'manual') existing.source = 'manual';
  } else {
    payload.tags.push({ tagId, source, createdAt });
  }
  await updateEncryptedRecord(db, fixture, transactionId, payload, userId);
  await maybeReloadEnvStore(target, fixture);
}

/**
 * Ensure the fixture v3 vault row + trusted-device record exist for an env.
 * @param {ReturnType<import('./env.js').createEnv>} env
 * @param {{email?: string, password?: string, trustedDevice?: boolean}} [opts]
 */
export async function seedVault(env, opts = {}) {
  const db = env.db;
  const email = opts.email || env.email || emailOf(env);
  const userId = opts.userId !== undefined ? opts.userId : env.auth ? env.auth.userId : undefined;
  let fixture = null;
  if (readVaultRow(db, userId, email)) {
    fixture = await fixtureForDb(db, userId, email);
    if (!fixture) fixture = await getFixtureVault(email, opts.password || FIXTURE_PASSWORD);
  } else {
    fixture = await ensureFixtureVault(db, {
      email,
      password: opts.password || FIXTURE_PASSWORD,
      userId,
    });
  }
  env.fixture = fixture;
  if (opts.trustedDevice !== false) {
    const deviceId = clientCrypto.generateDeviceId();
    const ownerId =
      userId !== undefined && userId !== null
        ? userId
        : resolveOwnerId(db, null, email);
    seedTrustedDeviceRow(db, {
      userId: ownerId,
      email: email,
      deviceId: deviceId,
      userAgent: env.window && env.window.navigator ? env.window.navigator.userAgent : 'Test Browser',
      sessionId: env.auth ? env.auth.sessionId : undefined,
    });
    await writeFixtureDeviceKey(env.deviceStore, fixture, email, deviceId);
  }
  return fixture;
}

export function vaultFor(env) {
  return env.loader.load('components/vault');
}

export function storeFor(env) {
  return env.loader.load('components/encrypted-store');
}

/**
 * Choose a CSV through the wizard's file input and wait for the local Map step
 * to render.
 */
export async function uploadCsv(env, content, filename = 'statement.csv') {
  const input = await env.waitFor(() => env.$('#file-input'), { label: 'File step to render' });
  const file = new env.window.File([content], filename, { type: 'text/csv' });
  Object.defineProperty(input, 'files', { value: [file], configurable: true });
  input.dispatchEvent(new env.window.Event('change', { bubbles: true }));
  await env.waitFor(function () {
    return env.$('#opt-delimiter');
  }, { label: 'Map step to render after upload' });
}

export function selectedOptionValue(select) {
  if (!select) return null;
  const option = select.querySelector('option[selected]');
  return option ? option.getAttribute('value') : null;
}

// ---------------------------------------------------------------------------
// Legacy plaintext + v2 redaction-vault fixtures (migration tests)
// ---------------------------------------------------------------------------

export function ensureLegacyTables(db) {
  db.run(`
    CREATE TABLE IF NOT EXISTS import_batches (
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
    CREATE TABLE IF NOT EXISTS transactions (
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
    CREATE TABLE IF NOT EXISTS tags (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL COLLATE NOCASE UNIQUE,
      color TEXT,
      created_at TEXT NOT NULL
    );
  `);
  db.run(`
    CREATE TABLE IF NOT EXISTS tag_rules (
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
    CREATE TABLE IF NOT EXISTS transaction_tags (
      transaction_id INTEGER NOT NULL REFERENCES transactions(id),
      tag_id INTEGER NOT NULL REFERENCES tags(id),
      source TEXT NOT NULL,
      created_at TEXT NOT NULL,
      PRIMARY KEY (transaction_id, tag_id)
    );
  `);
  db.run(`
    CREATE TABLE IF NOT EXISTS redaction_vault (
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

export function markMigrationPending(db) {
  db.run("CREATE TABLE IF NOT EXISTS app_meta (key TEXT PRIMARY KEY, value TEXT NOT NULL)");
  db.query("INSERT INTO app_meta (key, value) VALUES ('data_migration', 'pending') ON CONFLICT(key) DO UPDATE SET value = excluded.value").run();
}

/**
 * Seed legacy plaintext rows and mark the database migration-pending.
 * @param {import('bun:sqlite').Database} db
 * @param {{tags?: Array<object>, tagRules?: Array<object>, importBatches?: Array<object>, transactions?: Array<object>}} data
 */
export function seedLegacyData(db, data = {}) {
  ensureLegacyTables(db);
  const stamp = now();
  const tagIds = [];
  for (const tag of data.tags || []) {
    const res = db
      .query('INSERT INTO tags (name, color, created_at) VALUES (?, ?, ?)')
      .run(tag.name, tag.color || '#6c757d', tag.createdAt || stamp);
    tagIds.push(Number(res.lastInsertRowid));
  }
  const batchIds = [];
  for (const batch of data.importBatches || []) {
    const res = db
      .query(
        `INSERT INTO import_batches
           (filename, byte_size, detected_delimiter, detected_encoding, status, row_count,
            imported_count, duplicate_count, error_count, options_json, warnings_json, created_at, committed_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        batch.filename,
        batch.byteSize || 0,
        batch.detectedDelimiter || null,
        batch.encoding || 'utf-8',
        batch.status || 'committed',
        batch.rowCount === undefined ? 0 : batch.rowCount,
        batch.importedCount || 0,
        batch.duplicateCount || 0,
        batch.errorCount || 0,
        JSON.stringify(batch.options || {}),
        JSON.stringify(batch.warnings || []),
        batch.createdAt || stamp,
        batch.committedAt === undefined ? null : batch.committedAt
      );
    batchIds.push(Number(res.lastInsertRowid));
  }
  for (const rule of data.tagRules || []) {
    db.query(
      `INSERT INTO tag_rules
         (tag_id, match, pattern, flags, case_sensitive, priority, enabled, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      rule.tagId,
      rule.match || 'contains',
      rule.pattern || '',
      rule.flags === undefined ? null : rule.flags,
      rule.caseSensitive ? 1 : 0,
      rule.priority === undefined ? 100 : rule.priority,
      rule.enabled === false ? 0 : 1,
      rule.createdAt || stamp,
      rule.updatedAt || stamp
    );
  }
  const txIds = [];
  for (const tx of data.transactions || []) {
    const res = db
      .query(
        `INSERT INTO transactions
           (occurred_on, title, amount_minor, currency, fingerprint, source,
            import_batch_id, source_row, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        tx.occurredOn,
        tx.title,
        tx.amountMinor,
        tx.currency || 'EUR',
        tx.fingerprint || 'legacy-fp-' + (txIds.length + 1).toString().padStart(56, '0'),
        tx.source || 'csv',
        tx.importBatchId === undefined ? null : tx.importBatchId,
        tx.sourceRow === undefined ? null : tx.sourceRow,
        tx.createdAt || stamp
      );
    const txId = Number(res.lastInsertRowid);
    txIds.push(txId);
    for (const assignment of tx.tags || []) {
      db.query(
        'INSERT INTO transaction_tags (transaction_id, tag_id, source, created_at) VALUES (?, ?, ?, ?)'
      ).run(txId, assignment.tagId, assignment.source || 'rule', assignment.createdAt || stamp);
    }
  }
  markMigrationPending(db);
  return { tagIds, batchIds, txIds };
}

/**
 * Seed a real legacy v2 AES-GCM redaction vault row.
 * @param {import('bun:sqlite').Database} db
 * @param {Array<object>} rules
 * @param {string} [password]
 */
export async function seedLegacyV2Vault(db, rules, password = FIXTURE_PASSWORD) {
  ensureLegacyTables(db);
  const salt = clientCrypto.generateSalt();
  const iterations = 600000;
  const key = await clientCrypto.legacyDeriveKey(password, salt, iterations);
  const envelope = await clientCrypto.encryptJson({ version: 2, rules }, key);
  const stamp = now();
  db.query(
    `INSERT OR REPLACE INTO redaction_vault
       (id, version, alg, kdf, iterations, salt, iv, ciphertext, created_at, updated_at)
     VALUES (1, 2, 'AES-GCM', 'PBKDF2-SHA-256', ?, ?, ?, ?, ?, ?)`
  ).run(iterations, salt, envelope.iv, envelope.ciphertext, stamp, stamp);
}

export async function seedLegacyVault(env, rules, password = FIXTURE_PASSWORD) {
  return seedLegacyV2Vault(env.db, rules, password);
}

/**
 * Seed a passkey-mode account: user row with `password_hash=''`, a WebAuthn
 * user handle, one real test credential (public key stored, private key
 * registered for browser fake authenticators on this db) and 10 recovery
 * codes. Returns the authenticator/key info + plaintext codes.
 * @param {import('bun:sqlite').Database} db
 * @param {{email?: string, userHandle?: string, name?: string, transports?: string[], backedUp?: boolean, alg?: string, recoveryCodes?: boolean}} [opts]
 */
export async function seedPasskeyUser(db, opts = {}) {
  const email = String(opts.email || 'test@example.com').trim().toLowerCase();
  const userHandleBytes = new Uint8Array(16);
  crypto.getRandomValues(userHandleBytes);
  const userHandle = opts.userHandle || encodeBase64Url(userHandleBytes);
  const authenticator = createSoftAuthenticator({ origin: 'http://localhost', rpId: 'localhost' });
  const challenge = encodeBase64Url(new Uint8Array(32));
  const reg = authenticator.register({
    challenge,
    userHandle,
    rpId: 'localhost',
    origin: 'http://localhost',
    alg: opts.alg || 'ES256',
    backedUp: !!opts.backedUp,
    transports: opts.transports || ['internal'],
    name: opts.name || 'Passkey',
    email,
  });
  const now = new Date().toISOString();
  const existing = db.query('SELECT * FROM users WHERE email = ?').get(email);
  let userId;
  if (existing) {
    userId = existing.id;
    db.query(
      "UPDATE users SET password_hash = '', webauthn_user_handle = ?, status = 'active', last_active_at = COALESCE(last_active_at, created_at) WHERE id = ?"
    ).run(userHandle, userId);
  } else {
    const inserted = db
      .query(
        "INSERT INTO users (email, password_hash, created_at, webauthn_user_handle, status, last_active_at) VALUES (?, '', ?, ?, 'active', ?)"
      )
      .run(email, now, userHandle, now);
    userId = Number(inserted.lastInsertRowid);
  }
  const insertedCred = db
    .query(
      `INSERT INTO webauthn_credentials
         (user_id, credential_id, public_key, alg, sign_count, transports, name, aaguid, backed_up, created_at, last_used_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL)`
    )
    .run(
      userId,
      reg.credentialId,
      encodeBase64Url(reg.publicKeyCoseBytes),
      reg.alg,
      reg.signCount || 0,
      (opts.transports || ['internal']).join(','),
      opts.name || 'Passkey',
      reg.aaguid,
      opts.backedUp ? 1 : 0,
      now
    );
  let recoveryCodes = [];
  if (opts.recoveryCodes !== false) {
    recoveryCodes = db.transaction(() => generateRecoveryCodes(db, userId, now))();
  }
  registerSeededCredential(db, authenticator.snapshotCredential(reg.credentialId));
  return {
    user: db.query('SELECT * FROM users WHERE id = ?').get(userId),
    userId,
    userHandle,
    credentialId: reg.credentialId,
    credentialRowId: Number(insertedCred.lastInsertRowid),
    recoveryCodes,
    authenticator,
  };
}

/**
 * Seed a legacy password-mode account (no passkeys).
 * @param {import('bun:sqlite').Database} db
 * @param {{email?: string, password?: string}} [opts]
 */
export async function seedLegacyPasswordUser(db, opts = {}) {
  const email = String(opts.email || 'test@example.com').trim().toLowerCase();
  const password = opts.password || FIXTURE_PASSWORD;
  const passwordHash = await hashPassword(password);
  const existing = db.query('SELECT * FROM users WHERE email = ?').get(email);
  if (existing) {
    db.query("UPDATE users SET password_hash = ?, status = COALESCE(status, 'active'), last_active_at = COALESCE(last_active_at, created_at) WHERE id = ?").run(passwordHash, existing.id);
    return db.query('SELECT * FROM users WHERE id = ?').get(existing.id);
  }
  const now = new Date().toISOString();
  const inserted = db
    .query(
      "INSERT INTO users (email, password_hash, created_at, status, last_active_at) VALUES (?, ?, ?, 'active', ?)"
    )
    .run(email, passwordHash, now, now);
  return db.query('SELECT * FROM users WHERE id = ?').get(Number(inserted.lastInsertRowid));
}
