import { ApiError } from '../lib/errors.js';
import { ok, noContent, readJson } from '../lib/http.js';

/** Maximum accepted ciphertext string length (1 MiB). */
export const MAX_VAULT_CIPHERTEXT = 1_048_576;

const ALLOWED_KEYS = ['version', 'alg', 'kdf', 'iterations', 'salt', 'iv', 'ciphertext'];
const BASE64_RE = /^[A-Za-z0-9+/]*={0,2}$/;
const MIN_ITERATIONS = 100_000;
const MAX_ITERATIONS = 2_000_000;

/**
 * Whether a string is canonical base64 (length multiple of 4, valid alphabet).
 * @param {string} value
 * @returns {boolean}
 */
function isBase64(value) {
  if (typeof value !== 'string' || value.length === 0 || value.length % 4 !== 0) return false;
  if (!BASE64_RE.test(value)) return false;
  try {
    return Buffer.from(value, 'base64').toString('base64') === value;
  } catch {
    return false;
  }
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
 * Validate a v2 vault save payload and return its normalised fields.
 * The server treats `salt`/`iv`/`ciphertext` as opaque base64 strings; it never
 * derives a key, decrypts, or inspects the plaintext payload.
 * @param {unknown} body
 * @returns {{version: number, alg: string, kdf: string, iterations: number, salt: string, iv: string, ciphertext: string}}
 * @throws {ApiError} `INVALID_VAULT`, `VAULT_TOO_LARGE`
 */
export function validateVaultPayload(body) {
  if (body === null || typeof body !== 'object' || Array.isArray(body)) {
    throw new ApiError('INVALID_VAULT', 'Vault payload must be a JSON object', 422);
  }
  const keys = Object.keys(body);
  if (keys.length !== ALLOWED_KEYS.length || !ALLOWED_KEYS.every((key) => Object.prototype.hasOwnProperty.call(body, key))) {
    throw new ApiError(
      'INVALID_VAULT',
      'Vault payload must contain exactly version, alg, kdf, iterations, salt, iv and ciphertext',
      422
    );
  }
  if (body.version !== 2) {
    throw new ApiError('INVALID_VAULT', 'version must be 2', 422);
  }
  if (body.alg !== 'AES-GCM') {
    throw new ApiError('INVALID_VAULT', 'alg must be AES-GCM', 422);
  }
  if (body.kdf !== 'PBKDF2-SHA-256') {
    throw new ApiError('INVALID_VAULT', 'kdf must be PBKDF2-SHA-256', 422);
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
  if (typeof body.salt !== 'string' || body.salt.length !== 24 || !isBase64(body.salt)) {
    throw new ApiError('INVALID_VAULT', 'salt must be a base64-encoded 16-byte value', 422);
  }
  if (Buffer.from(body.salt, 'base64').length !== 16) {
    throw new ApiError('INVALID_VAULT', 'salt must be a base64-encoded 16-byte value', 422);
  }
  if (typeof body.iv !== 'string' || body.iv.length !== 16 || !isBase64(body.iv)) {
    throw new ApiError('INVALID_VAULT', 'iv must be a base64-encoded 12-byte value', 422);
  }
  if (Buffer.from(body.iv, 'base64').length !== 12) {
    throw new ApiError('INVALID_VAULT', 'iv must be a base64-encoded 12-byte value', 422);
  }
  if (typeof body.ciphertext !== 'string' || body.ciphertext.length === 0) {
    throw new ApiError('INVALID_VAULT', 'ciphertext must be a non-empty base64 string', 422);
  }
  if (body.ciphertext.length > MAX_VAULT_CIPHERTEXT) {
    throw new ApiError('VAULT_TOO_LARGE', 'ciphertext exceeds the 1 MiB limit', 413);
  }
  if (!isBase64(body.ciphertext)) {
    throw new ApiError('INVALID_VAULT', 'ciphertext must be a non-empty base64 string', 422);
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
 * `GET /api/redaction-rules` — return the opaque encrypted vault envelope.
 * @param {Request} req
 * @param {{db: import('bun:sqlite').Database}} ctx
 * @returns {Promise<Response>}
 */
export async function get(req, { db }) {
  const row = db.query('SELECT * FROM redaction_vault WHERE id = 1').get();
  if (!row) return ok({ exists: false });
  return ok(vaultJson(row));
}

/**
 * `PUT /api/redaction-rules` — create or replace the single vault row.
 * @param {Request} req
 * @param {{db: import('bun:sqlite').Database}} ctx
 * @returns {Promise<Response>}
 */
export async function save(req, { db }) {
  const body = await readJson(req);
  const payload = validateVaultPayload(body);
  const now = new Date().toISOString();
  db.query(
    `INSERT INTO redaction_vault (id, version, alg, kdf, iterations, salt, iv, ciphertext, created_at, updated_at)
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
  const row = db.query('SELECT * FROM redaction_vault WHERE id = 1').get();
  return ok(vaultJson(row));
}

/**
 * `DELETE /api/redaction-rules` — delete the vault row if present (idempotent).
 * @param {Request} req
 * @param {{db: import('bun:sqlite').Database}} ctx
 * @returns {Promise<Response>}
 */
export async function remove(req, { db }) {
  db.query('DELETE FROM redaction_vault WHERE id = 1').run();
  return noContent();
}
