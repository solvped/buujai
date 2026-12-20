import { ApiError } from '../lib/errors.js';
import { ok, noContent, readJson } from '../lib/http.js';

const ALLOWED_KEYS = ['version', 'alg', 'kdf', 'iterations', 'salt', 'iv', 'ciphertext'];
const BASE64_RE = /^[A-Za-z0-9+/]*={0,2}$/;
const MIN_ITERATIONS = 100_000;
const MAX_ITERATIONS = 2_000_000;
const VAULT_VERSION = 3;
const VAULT_ALG = 'AES-GCM';
const VAULT_KDF = '2SKD-PBKDF2-SHA-256+HKDF-SHA-256';

/**
 * @param {string} value
 * @returns {boolean}
 */
function isCanonicalBase64(value) {
  if (typeof value !== 'string' || value.length === 0 || value.length % 4 !== 0) return false;
  if (!BASE64_RE.test(value)) return false;
  try {
    return Buffer.from(value, 'base64').toString('base64') === value;
  } catch {
    return false;
  }
}

/**
 * @param {string} value
 * @param {number} bytes
 * @param {number} chars
 * @returns {boolean}
 */
function isBase64OfLength(value, bytes, chars) {
  return (
    typeof value === 'string' &&
    value.length === chars &&
    isCanonicalBase64(value) &&
    Buffer.from(value, 'base64').length === bytes
  );
}

/**
 * @param {import('bun:sqlite').Database} db
 * @returns {boolean}
 */
export function migrationRequired(db) {
  const row = db.query("SELECT value FROM app_meta WHERE key = 'data_migration'").get();
  return !!row && row.value === 'pending';
}

/**
 * @param {object} row
 * @returns {object}
 */
function vaultJson(row) {
  return {
    exists: true,
    version: row.version,
    alg: row.alg,
    kdf: row.kdf,
    iterations: row.iterations,
    salt: row.salt,
    iv: row.iv,
    ciphertext: row.ciphertext,
    updatedAt: row.updated_at,
  };
}

/**
 * Validate a v3 vault envelope payload.
 * @param {unknown} body
 * @returns {{version: number, alg: string, kdf: string, iterations: number, salt: string, iv: string, ciphertext: string}}
 * @throws {ApiError} `INVALID_VAULT`
 */
export function validateVaultPayload(body) {
  if (body === null || typeof body !== 'object' || Array.isArray(body)) {
    throw new ApiError('INVALID_VAULT', 'Vault payload must be a JSON object', 422);
  }
  const keys = Object.keys(body);
  if (
    keys.length !== ALLOWED_KEYS.length ||
    !ALLOWED_KEYS.every((key) => Object.prototype.hasOwnProperty.call(body, key))
  ) {
    throw new ApiError(
      'INVALID_VAULT',
      'Vault payload must contain exactly version, alg, kdf, iterations, salt, iv and ciphertext',
      422
    );
  }
  if (body.version !== VAULT_VERSION) {
    throw new ApiError('INVALID_VAULT', `version must be ${VAULT_VERSION}`, 422);
  }
  if (body.alg !== VAULT_ALG) {
    throw new ApiError('INVALID_VAULT', `alg must be ${VAULT_ALG}`, 422);
  }
  if (body.kdf !== VAULT_KDF) {
    throw new ApiError('INVALID_VAULT', `kdf must be ${VAULT_KDF}`, 422);
  }
  if (
    !Number.isInteger(body.iterations) ||
    body.iterations < MIN_ITERATIONS ||
    body.iterations > MAX_ITERATIONS
  ) {
    throw new ApiError(
      'INVALID_VAULT',
      `iterations must be an integer in [${MIN_ITERATIONS}, ${MAX_ITERATIONS}]`,
      422
    );
  }
  if (!isBase64OfLength(body.salt, 16, 24)) {
    throw new ApiError('INVALID_VAULT', 'salt must be a base64-encoded 16-byte value', 422);
  }
  if (!isBase64OfLength(body.iv, 12, 16)) {
    throw new ApiError('INVALID_VAULT', 'iv must be a base64-encoded 12-byte value', 422);
  }
  if (!isBase64OfLength(body.ciphertext, 48, 64)) {
    throw new ApiError('INVALID_VAULT', 'ciphertext must be a base64-encoded 48-byte value', 422);
  }
  return {
    version: body.version,
    alg: body.alg,
    kdf: body.kdf,
    iterations: body.iterations,
    salt: body.salt,
    iv: body.iv,
    ciphertext: body.ciphertext,
  };
}

/**
 * `GET /api/vault`
 * @param {Request} req
 * @param {{db: import('bun:sqlite').Database}} ctx
 * @returns {Promise<Response>}
 */
export async function get(req, { db }) {
  const row = db.query('SELECT * FROM data_vault WHERE id = 1').get();
  const migration = migrationRequired(db);
  if (!row) return ok({ exists: false, migrationRequired: migration });
  return ok({ ...vaultJson(row), migrationRequired: migration });
}

/**
 * `PUT /api/vault`
 * @param {Request} req
 * @param {{db: import('bun:sqlite').Database}} ctx
 * @returns {Promise<Response>}
 */
export async function save(req, { db }) {
  const body = await readJson(req);
  const payload = validateVaultPayload(body);
  const now = new Date().toISOString();
  db.query(
    `INSERT INTO data_vault (id, version, alg, kdf, iterations, salt, iv, ciphertext, created_at, updated_at)
     VALUES (1, ?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(id) DO UPDATE SET
       version = excluded.version,
       alg = excluded.alg,
       kdf = excluded.kdf,
       iterations = excluded.iterations,
       salt = excluded.salt,
       iv = excluded.iv,
       ciphertext = excluded.ciphertext,
       updated_at = excluded.updated_at`
  ).run(
    payload.version,
    payload.alg,
    payload.kdf,
    payload.iterations,
    payload.salt,
    payload.iv,
    payload.ciphertext,
    now,
    now
  );
  const row = db.query('SELECT * FROM data_vault WHERE id = 1').get();
  return ok({ ...vaultJson(row), migrationRequired: migrationRequired(db) });
}

/**
 * `DELETE /api/vault` — delete vault row and every encrypted record.
 * @param {Request} req
 * @param {{db: import('bun:sqlite').Database}} ctx
 * @returns {Promise<Response>}
 */
export async function remove(req, { db }) {
  db.transaction(() => {
    db.query('DELETE FROM data_vault WHERE id = 1').run();
    db.query('DELETE FROM encrypted_records').run();
  })();
  return noContent();
}
