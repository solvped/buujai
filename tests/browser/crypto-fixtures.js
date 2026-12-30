/**
 * Deterministic client-crypto fixture vault for browser tests.
 *
 * Uses the real client crypto module (2SKD + AES-GCM record codecs) once per
 * (email, password) pair; subsequent envs reuse the cached envelope/keys.
 */
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createAmdLoader } from './amd.js';
import { hashPassword } from '../../src/server/services/auth.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const loader = createAmdLoader({
  jsDir: path.join(ROOT, 'src/client/js'),
  templatesDir: path.join(ROOT, 'src/client/templates'),
  handlebars: null,
});
export const clientCrypto = loader.load('util/crypto');
const clientUpgrades = loader.load('util/upgrades');

export const FIXED_SECRET_KEY = '0123456789abcdef0123456789abcdef';
export const FIXED_DEK_HEX =
  '00112233445566778899aabbccddeeff00112233445566778899aabbccddeeff';
export const DEFAULT_FIXTURE_EMAIL = 'test@example.com';
export const FIXTURE_PASSWORD_DEFAULT = 'test-passphrase-2026';

/** @type {Map<string, Promise<object>>} */
const vaultCache = new Map();
/** @type {Map<string, object>} */
const fixtureByFingerprint = new Map();

/**
 * @param {string} email
 * @param {string} [password]
 * @returns {Promise<{envelope: object, dekKey: CryptoKey, secretKey: string, fingerprint: string, legacyTrustedDevice: object, dekBytes: string, password: string, email: string}>}
 */
export function getFixtureVault(email, password = FIXTURE_PASSWORD_DEFAULT) {
  const normalizedEmail = String(email || DEFAULT_FIXTURE_EMAIL).trim().toLowerCase();
  const key = normalizedEmail + '|' + password;
  if (!vaultCache.has(key)) {
    const promise = (async () => {
      const rawDekBytes = clientCrypto.hexToBytes(FIXED_DEK_HEX);
      const envelope = await clientCrypto.createVaultEnvelope(password, normalizedEmail, {
        secretKey: FIXED_SECRET_KEY,
        dekBytes: rawDekBytes,
      });
      const plain = {
        version: envelope.version,
        alg: envelope.alg,
        kdf: envelope.kdf,
        iterations: envelope.iterations,
        salt: envelope.salt,
        iv: envelope.iv,
        ciphertext: envelope.ciphertext,
      };
      const fingerprint = await clientCrypto.vaultFingerprint(plain);
      const legacyTrustedDevice = await clientCrypto.createLegacyTrustedDeviceRecord({
        secretKey: envelope.secretKey,
        dekBytes: rawDekBytes,
        envelope: plain,
      });
      const fixture = {
        envelope: plain,
        dekKey: envelope.dekKey,
        secretKey: envelope.secretKey,
        fingerprint,
        legacyTrustedDevice,
        dekBytes: clientCrypto.bytesToBase64(rawDekBytes),
        password,
        email: normalizedEmail,
      };
      rawDekBytes.fill(0);
      fixtureByFingerprint.set(fingerprint, fixture);
      return fixture;
    })();
    vaultCache.set(key, promise);
  }
  return vaultCache.get(key);
}

/**
 * @param {import('bun:sqlite').Database} db
 * @returns {string}
 */
export function defaultEmailForDb(db) {
  try {
    const row = db.query('SELECT email FROM users ORDER BY id LIMIT 1').get();
    if (row && row.email) return String(row.email).trim().toLowerCase();
  } catch {
    /* ignore */
  }
  return DEFAULT_FIXTURE_EMAIL;
}

/**
 * Resolve an owner user id: explicit id, else the user with the given email,
 * else the lowest-id (first) user.
 * @param {import('bun:sqlite').Database} db
 * @param {number|string|null} [userId]
 * @param {string|null} [email]
 * @returns {number|null}
 */
export function resolveOwnerId(db, userId, email) {
  if (userId !== undefined && userId !== null && userId !== '') return Number(userId);
  try {
    if (email) {
      const byEmail = db.query('SELECT id FROM users WHERE email = ?').get(String(email).trim().toLowerCase());
      if (byEmail) return Number(byEmail.id);
    }
    const row = db.query('SELECT id FROM users ORDER BY id LIMIT 1').get();
    return row ? Number(row.id) : null;
  } catch {
    return null;
  }
}

/**
 * @param {import('bun:sqlite').Database} db
 * @returns {boolean}
 */
export function migrationPending(db) {
  try {
    const row = db.query("SELECT value FROM app_meta WHERE key = 'data_migration'").get();
    return !!row && row.value === 'pending';
  } catch {
    return false;
  }
}

/**
 * @param {import('bun:sqlite').Database} db
 * @param {number|string|null} [userId]
 * @param {string|null} [email]
 * @returns {object|null}
 */
export function readVaultRow(db, userId = null, email = null) {
  try {
    const ownerId = resolveOwnerId(db, userId, email);
    if (ownerId === null) return null;
    return db.query('SELECT * FROM data_vault WHERE user_id = ?').get(ownerId) || null;
  } catch {
    return null;
  }
}

/** @type {Promise<string>|null} */
let fixtureHashPromise = null;
function fixturePasswordHash() {
  if (!fixtureHashPromise) fixtureHashPromise = hashPassword(FIXTURE_PASSWORD_DEFAULT);
  return fixtureHashPromise;
}

/**
 * Ensure a default fixture owner exists when a test seeds data before
 * createEnv() creates its authenticated account.
 * @param {import('bun:sqlite').Database} db
 * @param {string} email
 * @returns {Promise<number>}
 */
async function ensureOwnerForFixture(db, email) {
  const normalized = String(email || DEFAULT_FIXTURE_EMAIL).trim().toLowerCase();
  const existing = db.query('SELECT id FROM users WHERE email = ?').get(normalized);
  if (existing) return Number(existing.id);
  const passwordHash = await fixturePasswordHash();
  const now = new Date().toISOString();
  const inserted = db
    .query(
      "INSERT INTO users (email, password_hash, created_at, status, last_active_at) VALUES (?, ?, ?, 'active', ?)"
    )
    .run(normalized, passwordHash, now, now);
  return Number(inserted.lastInsertRowid);
}

/**
 * Insert (or replace) the fixture v3 vault row and return the fixture.
 * @param {import('bun:sqlite').Database} db
 * @param {{email?: string, password?: string, userId?: number}} [opts]
 */
export async function ensureFixtureVault(db, opts = {}) {
  let email = opts.email;
  if (!email && opts.userId !== undefined && opts.userId !== null) {
    const row = db.query('SELECT email FROM users WHERE id = ?').get(opts.userId);
    if (row && row.email) email = row.email;
  }
  email = String(email || defaultEmailForDb(db)).trim().toLowerCase();
  const password = opts.password || FIXTURE_PASSWORD_DEFAULT;
  let ownerId = resolveOwnerId(db, opts.userId, email);
  if (ownerId === null) ownerId = await ensureOwnerForFixture(db, email);
  const existing = readVaultRow(db, ownerId);
  if (existing) {
    let fingerprint = null;
    try {
      fingerprint = await clientCrypto.vaultFingerprint(existing);
    } catch {
      fingerprint = null;
    }
    if (fingerprint && fixtureByFingerprint.has(fingerprint)) {
      return fixtureByFingerprint.get(fingerprint);
    }
    return null;
  }
  const fixture = await getFixtureVault(email, password);
  insertFixtureVault(db, fixture, ownerId);
  return fixture;
}

/**
 * @param {import('bun:sqlite').Database} db
 * @param {object} fixture
 * @param {number} [userId]
 */
export function insertFixtureVault(db, fixture, userId) {
  const now = new Date().toISOString();
  const ownerId = resolveOwnerId(db, userId, fixture && fixture.email);
  if (ownerId === null) throw new Error('No owner user exists for fixture vault');
  const e = fixture.envelope;
  db.query(
    `INSERT OR REPLACE INTO data_vault
       (user_id, version, alg, kdf, iterations, salt, iv, ciphertext, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, COALESCE((SELECT created_at FROM data_vault WHERE user_id = ?), ?), ?)`
  ).run(
    ownerId,
    e.version,
    e.alg,
    e.kdf,
    e.iterations,
    e.salt,
    e.iv,
    e.ciphertext,
    ownerId,
    now,
    now
  );
}

/**
 * Look up the fixture keys for an existing fixture vault row.
 * @param {import('bun:sqlite').Database} db
 * @param {number} [userId]
 * @param {string} [email]
 */
export async function fixtureForDb(db, userId = null, email = null) {
  const row = readVaultRow(db, userId, email);
  if (!row) return null;
  const fingerprint = await clientCrypto.vaultFingerprint(row);
  return fixtureByFingerprint.get(fingerprint) || null;
}

/**
 * Seed the fake v3 device key store (browser harness) with the fixture key.
 * @param {object} deviceStore injected fake components/device-key-store
 * @param {object} fixture
 * @param {string} [email]
 * @param {string} [deviceId]
 * @returns {Promise<string|null>} the device id when saved
 */
export function writeFixtureDeviceKey(deviceStore, fixture, email, deviceId) {
  const id = deviceId || clientCrypto.generateDeviceId();
  return deviceStore
    .save(fixture.dekKey, fixture.fingerprint, id, email || fixture.email)
    .then((saved) => (saved ? id : null));
}

/**
 * Insert an active trusted-device registry row and optionally associate a
 * session with it.
 * @param {import('bun:sqlite').Database} db
 * @param {{userId?: number, email?: string, deviceId?: string, userAgent?: string, sessionId?: number, createdAt?: string, lastSeenAt?: string}} [opts]
 * @returns {string} device id
 */
export function seedTrustedDeviceRow(db, opts = {}) {
  const userId = resolveOwnerId(db, opts.userId, opts.email);
  if (userId === null) throw new Error('No owner user exists for trusted device');
  const deviceId = opts.deviceId || clientCrypto.generateDeviceId();
  const now = new Date().toISOString();
  const createdAt = opts.createdAt || now;
  const lastSeenAt = opts.lastSeenAt || now;
  const userAgent = opts.userAgent || 'Test Browser';
  db.query(
    `INSERT OR REPLACE INTO trusted_devices
       (user_id, device_id, user_agent, created_at, last_seen_at, revoked_at)
     VALUES (?, ?, ?, ?, ?, NULL)`
  ).run(userId, deviceId, userAgent, createdAt, lastSeenAt);
  if (opts.sessionId !== undefined && opts.sessionId !== null) {
    db.query('UPDATE sessions SET trusted_device_id = ? WHERE id = ? AND user_id = ?').run(
      deviceId,
      opts.sessionId,
      userId
    );
  }
  return deviceId;
}

/**
 * Write a legacy v1 trusted-device record to localStorage (migration tests).
 * @param {Storage} storage
 * @param {object} fixture
 */
export function writeLegacyTrustedDevice(storage, fixture) {
  if (!storage) return;
  try {
    storage.removeItem(clientCrypto.TRUSTED_DEVICE_STORAGE_KEY);
  } catch {
    /* ignore */
  }
  storage.setItem(
    clientCrypto.LEGACY_TRUSTED_DEVICE_STORAGE_KEY,
    JSON.stringify(fixture.legacyTrustedDevice)
  );
}

/**
 * Insert an encrypted record directly into the DB using the real client codec.
 * @param {import('bun:sqlite').Database} db
 * @param {object} fixture
 * @param {string} kind
 * @param {object} fields
 * @param {{id?: string, version?: number}} [opts] `version` defaults to the
 *   current record version; pass `1` to seed a legacy payload explicitly.
 */
export async function insertEncryptedRecord(db, fixture, kind, fields, opts = {}) {
  const id = opts.id || clientCrypto.generateRecordId();
  const version =
    opts.version === undefined ? clientUpgrades.CURRENT_RECORD_VERSION : opts.version;
  const payload = Object.assign({ v: version, kind }, fields);
  const envelope = await clientCrypto.encryptRecord(id, payload, fixture.dekKey);
  const now = new Date().toISOString();
  const ownerId = resolveOwnerId(db, opts.userId, fixture && fixture.email);
  if (ownerId === null) throw new Error('No owner user exists for encrypted record');
  db.query(
    `INSERT OR REPLACE INTO encrypted_records (user_id, id, iv, ciphertext, updated_at) VALUES (?, ?, ?, ?, ?)`
  ).run(ownerId, id, envelope.iv, envelope.ciphertext, now);
  return id;
}

/**
 * Decrypt a stored record with the fixture DEK.
 * @param {import('bun:sqlite').Database} db
 * @param {object} fixture
 * @param {string} id
 */
export async function readEncryptedRecord(db, fixture, id, userId) {
  const ownerId = resolveOwnerId(db, userId, fixture && fixture.email);
  const row =
    ownerId === null
      ? null
      : db.query('SELECT * FROM encrypted_records WHERE user_id = ? AND id = ?').get(ownerId, id);
  if (!row) return null;
  const payload = await clientCrypto.decryptRecord(id, row, fixture.dekKey);
  return Object.assign({ id }, payload);
}

/**
 * @param {import('bun:sqlite').Database} db
 * @param {object} fixture
 * @param {string} id
 * @param {object} payload
 */
export async function updateEncryptedRecord(db, fixture, id, payload, userId) {
  const envelope = await clientCrypto.encryptRecord(id, payload, fixture.dekKey);
  const ownerId = resolveOwnerId(db, userId, fixture && fixture.email);
  if (ownerId === null) throw new Error('No owner user exists for encrypted record');
  db.query(
    'UPDATE encrypted_records SET iv = ?, ciphertext = ?, updated_at = ? WHERE user_id = ? AND id = ?'
  ).run(envelope.iv, envelope.ciphertext, new Date().toISOString(), ownerId, id);
}
