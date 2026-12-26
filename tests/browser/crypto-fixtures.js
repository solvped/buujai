/**
 * Deterministic client-crypto fixture vault for browser tests.
 *
 * Uses the real client crypto module (2SKD + AES-GCM record codecs) once per
 * (email, password) pair; subsequent envs reuse the cached envelope/keys.
 */
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createAmdLoader } from './amd.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const loader = createAmdLoader({
  jsDir: path.join(ROOT, 'src/client/js'),
  templatesDir: path.join(ROOT, 'src/client/templates'),
  handlebars: null,
});
export const clientCrypto = loader.load('util/crypto');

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
 * @returns {object|null}
 */
export function readVaultRow(db) {
  try {
    return db.query('SELECT * FROM data_vault WHERE id = 1').get() || null;
  } catch {
    return null;
  }
}

/**
 * Insert (or replace) the fixture v3 vault row and return the fixture.
 * @param {import('bun:sqlite').Database} db
 * @param {{email?: string, password?: string}} [opts]
 */
export async function ensureFixtureVault(db, opts = {}) {
  const email = String(opts.email || defaultEmailForDb(db)).trim().toLowerCase();
  const password = opts.password || FIXTURE_PASSWORD_DEFAULT;
  const existing = readVaultRow(db);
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
  insertFixtureVault(db, fixture);
  return fixture;
}

/**
 * @param {import('bun:sqlite').Database} db
 * @param {object} fixture
 */
export function insertFixtureVault(db, fixture) {
  const now = new Date().toISOString();
  const e = fixture.envelope;
  db.query(
    `INSERT OR REPLACE INTO data_vault
       (id, version, alg, kdf, iterations, salt, iv, ciphertext, created_at, updated_at)
     VALUES (1, ?, ?, ?, ?, ?, ?, ?, COALESCE((SELECT created_at FROM data_vault WHERE id = 1), ?), ?)`
  ).run(e.version, e.alg, e.kdf, e.iterations, e.salt, e.iv, e.ciphertext, now, now);
}

/**
 * Look up the fixture keys for an existing fixture vault row.
 * @param {import('bun:sqlite').Database} db
 */
export async function fixtureForDb(db) {
  const row = readVaultRow(db);
  if (!row) return null;
  const fingerprint = await clientCrypto.vaultFingerprint(row);
  return fixtureByFingerprint.get(fingerprint) || null;
}

/**
 * Seed the fake v2 device key store (browser harness) with the fixture key.
 * @param {object} deviceStore injected fake components/device-key-store
 * @param {object} fixture
 */
export function writeFixtureDeviceKey(deviceStore, fixture) {
  return deviceStore.save(fixture.dekKey, fixture.fingerprint);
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
 * @param {{id?: string}} [opts]
 */
export async function insertEncryptedRecord(db, fixture, kind, fields, opts = {}) {
  const id = opts.id || clientCrypto.generateRecordId();
  const payload = Object.assign({ v: 1, kind }, fields);
  const envelope = await clientCrypto.encryptRecord(id, payload, fixture.dekKey);
  const now = new Date().toISOString();
  db.query(
    `INSERT OR REPLACE INTO encrypted_records (id, iv, ciphertext, updated_at) VALUES (?, ?, ?, ?)`
  ).run(id, envelope.iv, envelope.ciphertext, now);
  return id;
}

/**
 * Decrypt a stored record with the fixture DEK.
 * @param {import('bun:sqlite').Database} db
 * @param {object} fixture
 * @param {string} id
 */
export async function readEncryptedRecord(db, fixture, id) {
  const row = db.query('SELECT * FROM encrypted_records WHERE id = ?').get(id);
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
export async function updateEncryptedRecord(db, fixture, id, payload) {
  const envelope = await clientCrypto.encryptRecord(id, payload, fixture.dekKey);
  db.query('UPDATE encrypted_records SET iv = ?, ciphertext = ?, updated_at = ? WHERE id = ?').run(
    envelope.iv,
    envelope.ciphertext,
    new Date().toISOString(),
    id
  );
}
