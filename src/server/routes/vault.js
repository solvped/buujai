import { ApiError } from '../lib/errors.js';
import { ok, readJson } from '../lib/http.js';
import {
  clearCookieHeader,
  isHttpsRequest,
  validateEmail,
  verifyPassword,
  verifyUnknownPassword,
  isPasskeyAccount,
  findUserByEmail,
  isMigrationRequiredForUser,
} from '../services/auth.js';
import {
  checkPasswordAccountLock,
  checkPasswordClientLimit,
  recordFailedPasswordAttempt,
  recordSuccessfulPasswordAttempt,
} from '../lib/password-attempts.js';
import { requireStepUp } from '../lib/step-up.js';
import { revokeAllTrustedDevices } from '../services/trusted-devices.js';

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
 * @param {{db: import('bun:sqlite').Database, user: {id: number}}} ctx
 * @returns {Promise<Response>}
 */
export async function get(req, { db, user }) {
  const row = db.query('SELECT * FROM data_vault WHERE user_id = ?').get(user.id);
  const migration = isMigrationRequiredForUser(db, user.id);
  if (!row) return ok({ exists: false, migrationRequired: migration });
  return ok({ ...vaultJson(row), migrationRequired: migration });
}

/**
 * `PUT /api/vault`
 * @param {Request} req
 * @param {{db: import('bun:sqlite').Database, user: {id: number}}} ctx
 * @returns {Promise<Response>}
 */
export async function save(req, { db, user }) {
  const body = await readJson(req);
  const payload = validateVaultPayload(body);
  const now = new Date().toISOString();
  db.query(
    `INSERT INTO data_vault (user_id, version, alg, kdf, iterations, salt, iv, ciphertext, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(user_id) DO UPDATE SET
       version = excluded.version,
       alg = excluded.alg,
       kdf = excluded.kdf,
       iterations = excluded.iterations,
       salt = excluded.salt,
       iv = excluded.iv,
       ciphertext = excluded.ciphertext,
       updated_at = excluded.updated_at`
  ).run(
    user.id,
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
  const row = db.query('SELECT * FROM data_vault WHERE user_id = ?').get(user.id);
  return ok({ ...vaultJson(row), migrationRequired: isMigrationRequiredForUser(db, user.id) });
}

/**
 * `POST /api/vault/reset` (public, password-confirmed) — delete the vault row,
 * every encrypted record and all sessions after verifying the account
 * password. Keeps `users`, `app_meta` and any legacy tables untouched.
 * @param {Request} req
 * @param {object} ctx
 * @returns {Promise<Response>}
 */
export async function reset(req, ctx) {
  const { db, trustProxy } = ctx;
  const body = await readJson(req, { requireObject: true });
  const keys = Object.keys(body);
  if (keys.some((key) => key !== 'email' && key !== 'password')) {
    throw new ApiError(
      'INVALID_REQUEST',
      'Request body must contain only email and password',
      422
    );
  }
  const email = validateEmail(body.email);
  if (typeof body.password !== 'string' || body.password === '') {
    throw new ApiError('INVALID_PASSWORD', 'Password is required', 422);
  }
  const password = body.password;

  const clientLimited = checkPasswordClientLimit(ctx);
  if (clientLimited) return clientLimited;

  const account = findUserByEmail(db, email);
  const invalid = () => new ApiError('INVALID_CREDENTIALS', 'Invalid email or password', 401);
  if (!account) {
    await verifyUnknownPassword(password);
    recordFailedPasswordAttempt(ctx, null);
    throw invalid();
  }

  const locked = checkPasswordAccountLock(ctx, account.id);
  if (locked) return locked;

  if (isPasskeyAccount(db, account)) {
    await verifyUnknownPassword(password);
    recordFailedPasswordAttempt(ctx, account.id);
    throw invalid();
  }

  let valid = false;
  try {
    valid = await verifyPassword(password, account.password_hash);
  } catch {
    valid = false;
  }
  if (!valid) {
    recordFailedPasswordAttempt(ctx, account.id);
    throw invalid();
  }
  recordSuccessfulPasswordAttempt(ctx, account.id);
  if (account.status === 'suspended') {
    throw new ApiError('ACCOUNT_SUSPENDED', 'This account has been suspended.', 403);
  }

  db.transaction(() => {
    revokeAllTrustedDevices(db, account.id);
    db.query('DELETE FROM data_vault WHERE user_id = ?').run(account.id);
    db.query('DELETE FROM encrypted_records WHERE user_id = ?').run(account.id);
    db.query('DELETE FROM sessions WHERE user_id = ?').run(account.id);
  })();

  return new Response(null, {
    status: 204,
    headers: {
      'cache-control': 'no-store',
      'set-cookie': clearCookieHeader(isHttpsRequest(req, { trustProxy })),
    },
  });
}

/**
 * `POST /api/vault/reset/passkey` (authenticated, passkey account, step-up) —
 * delete the vault row, every encrypted record and all sessions while keeping
 * the account, credentials, recovery codes and app_meta.
 * @param {Request} req
 * @param {object} ctx
 * @returns {Promise<Response>}
 */
export async function resetPasskey(req, ctx) {
  const { db, user, session, trustProxy } = ctx;
  const body = await readJson(req);
  if (body === null || typeof body !== 'object' || Array.isArray(body)) {
    throw new ApiError('INVALID_REQUEST', 'Request body must be a JSON object', 422);
  }
  const keys = Object.keys(body).filter((key) => key !== 'stepUpToken');
  if (keys.length > 0) {
    throw new ApiError('INVALID_REQUEST', 'Unknown field(s): ' + keys.join(', '), 422);
  }
  if (
    Object.prototype.hasOwnProperty.call(body, 'stepUpToken') &&
    typeof body.stepUpToken !== 'string'
  ) {
    throw new ApiError('INVALID_REQUEST', 'stepUpToken must be a string', 422);
  }
  const account = db.query('SELECT id, password_hash FROM users WHERE id = ?').get(user.id);
  if (!account || !isPasskeyAccount(db, account)) {
    throw new ApiError('PASSKEY_REQUIRED', 'Sign in with your passkey or a recovery code.', 409);
  }
  requireStepUp(ctx, session, body.stepUpToken);
  db.transaction(() => {
    revokeAllTrustedDevices(db, user.id);
    db.query('DELETE FROM data_vault WHERE user_id = ?').run(user.id);
    db.query('DELETE FROM encrypted_records WHERE user_id = ?').run(user.id);
    db.query('DELETE FROM sessions WHERE user_id = ?').run(user.id);
  })();
  if (ctx.stepUpStore) ctx.stepUpStore.clearUser(user.id);
  return new Response(null, {
    status: 204,
    headers: {
      'cache-control': 'no-store',
      'set-cookie': clearCookieHeader(isHttpsRequest(req, { trustProxy })),
    },
  });
}
