import { ApiError } from '../lib/errors.js';
import { isHttpsRequest } from '../lib/origin.js';
import { PASSWORD_HASH_CONCURRENCY, createHashQueue } from '../lib/hash-queue.js';
import {
  isBlockedPassword,
  MIN_PASSWORD_LENGTH as POLICY_MIN_PASSWORD_LENGTH,
  MAX_PASSWORD_LENGTH as POLICY_MAX_PASSWORD_LENGTH,
} from './password-blocklist.js';

/**
 * Authentication primitives for the single-account install (004-auth / 021).
 * Passwords use Bun's built-in argon2id; session tokens are random 32-byte
 * values whose sha256 is the only thing persisted.
 */

export { isHttpsRequest };

export const COOKIE_NAME = 'buujai_session';
export const SESSION_TTL_DAYS = 30;
export const MIN_PASSWORD_LENGTH = POLICY_MIN_PASSWORD_LENGTH;
export const MAX_PASSWORD_LENGTH = POLICY_MAX_PASSWORD_LENGTH;
export const ARGON2_OPTIONS = Object.freeze({ algorithm: 'argon2id', memoryCost: 19456, timeCost: 2 });
export const MAX_FAILED_PASSWORD_ATTEMPTS = 5;
export const PASSWORD_LOCKOUT_MS = 300000;
export const MAX_COOKIE_TOKEN_LENGTH = 256;
export { PASSWORD_HASH_CONCURRENCY };

const passwordHashQueue = createHashQueue(PASSWORD_HASH_CONCURRENCY);
export const MAX_EMAIL_LENGTH = 254;
export const TOKEN_BYTES = 32;
export const DEFAULT_USER_AGENT = 'Unknown browser';
export const MAX_USER_AGENT_LENGTH = 512;
export const SESSION_TOUCH_INTERVAL_MS = 60000;
export const IDLE_TIMEOUT_OPTIONS = [2, 5, 15, 30, 60, 240, 480];
export const DEFAULT_IDLE_TIMEOUT_MINUTES = 30;

const LEGACY_ACCOUNT_TABLES = [
  'transaction_tags',
  'tag_rules',
  'tags',
  'transactions',
  'import_batches',
  'redaction_vault',
];

/**
 * Whether a raw idle-timeout value is one of the allowed settings (`null` =
 * Never).
 * @param {unknown} value
 * @returns {boolean}
 */
export function isValidIdleTimeout(value) {
  if (value === null) return true;
  return typeof value === 'number' && Number.isInteger(value) && IDLE_TIMEOUT_OPTIONS.includes(value);
}

/**
 * Validate an idle-timeout value (minutes or `null` = Never).
 * @param {unknown} raw
 * @param {string} [code]
 * @returns {number|null}
 * @throws {ApiError}
 */
export function validateIdleTimeout(raw, code = 'INVALID_IDLE_TIMEOUT') {
  if (!isValidIdleTimeout(raw)) {
    throw new ApiError(
      code,
      `idle timeout must be one of ${IDLE_TIMEOUT_OPTIONS.join(', ')} or null`,
      422
    );
  }
  return raw;
}

const SESSION_TTL_MS = SESSION_TTL_DAYS * 86_400_000;

/**
 * Trim and lower-case an email address.
 * @param {unknown} email
 * @returns {string}
 */
export function normalizeEmail(email) {
  return String(email ?? '')
    .trim()
    .toLowerCase();
}

/**
 * Check the basic email shape without a backtracking regex.
 * @param {string} email
 * @returns {boolean}
 */
function isValidEmail(email) {
  if (/\s/.test(email)) return false;
  const parts = email.split('@');
  if (parts.length !== 2 || parts[0].length === 0) return false;
  const dot = parts[1].indexOf('.');
  return dot > 0 && dot < parts[1].length - 1;
}

/**
 * Validate and normalise an email (setup flow).
 * @param {unknown} raw
 * @returns {string}
 * @throws {ApiError} `INVALID_EMAIL`
 */
export function validateEmail(raw) {
  if (typeof raw !== 'string') throw new ApiError('INVALID_EMAIL', 'Email is required', 422);
  const email = normalizeEmail(raw);
  if (email.length === 0 || email.length > MAX_EMAIL_LENGTH || !isValidEmail(email)) {
    throw new ApiError('INVALID_EMAIL', 'Email is invalid', 422);
  }
  return email;
}

/**
 * Count Unicode code points (not UTF-16 code units).
 * @param {string} value
 * @returns {number}
 */
export function codePointLength(value) {
  return Array.from(String(value)).length;
}

/**
 * Validate a new password (never trimmed): 15–200 Unicode code points and not
 * blocklisted. Blocklist checks run after the length check.
 * @param {unknown} raw
 * @param {{email?: string}} [opts]
 * @returns {string}
 * @throws {ApiError} `INVALID_PASSWORD` / `PASSWORD_BLOCKED`
 */
export function validatePassword(raw, opts = {}) {
  if (typeof raw !== 'string') throw new ApiError('INVALID_PASSWORD', 'Password is required', 422);
  const length = codePointLength(raw);
  if (length < MIN_PASSWORD_LENGTH || length > MAX_PASSWORD_LENGTH) {
    throw new ApiError(
      'INVALID_PASSWORD',
      `Password must be between ${MIN_PASSWORD_LENGTH} and ${MAX_PASSWORD_LENGTH} characters`,
      422
    );
  }
  if (isBlockedPassword(raw, opts)) {
    throw new ApiError(
      'PASSWORD_BLOCKED',
      'This password is too common or easy to guess. Choose a different password.',
      422
    );
  }
  return raw;
}

/**
 * Validate a new password with optional account email context for the
 * blocklist.
 * @param {unknown} raw
 * @param {{email?: string}} [opts]
 * @returns {string}
 */
export function validateNewPassword(raw, opts = {}) {
  return validatePassword(raw, opts);
}

/**
 * Hash a password with argon2id through the global hash queue.
 * @param {string} password
 * @returns {Promise<string>}
 */
export function hashPassword(password) {
  return passwordHashQueue.run(() => Bun.password.hash(password, ARGON2_OPTIONS));
}

/**
 * Verify a password against an encoded hash through the global hash queue.
 * @param {string} password
 * @param {string} hash
 * @returns {Promise<boolean>}
 */
export function verifyPassword(password, hash) {
  return passwordHashQueue.run(() => Bun.password.verify(password, hash));
}

/** @type {Promise<string>|null} */
let dummyHashPromise = null;

/**
 * A fixed dummy hash used to keep login timing similar when the email is
 * unknown.
 * @returns {Promise<string>}
 */
export function dummyHash() {
  if (!dummyHashPromise) {
    dummyHashPromise = hashPassword('buujai-dummy-password');
  }
  return dummyHashPromise;
}

/**
 * Run a verification against the dummy hash (result ignored).
 * @param {string} password
 * @returns {Promise<void>}
 */
export async function verifyUnknownPassword(password) {
  try {
    await verifyPassword(password, await dummyHash());
  } catch {
    /* timing equaliser only */
  }
}

/**
 * Check whether an account is currently locked by persistent password
 * failures. An expired lock is lazily reset to 0/NULL.
 * @param {import('bun:sqlite').Database} db
 * @param {number} userId
 * @param {number} [nowMs=Date.now()]
 * @returns {{locked: boolean, retryAfterSec: number}}
 */
export function checkPasswordLock(db, userId, nowMs = Date.now()) {
  const row = db
    .query('SELECT failed_login_attempts, locked_until FROM users WHERE id = ?')
    .get(userId);
  if (!row) return { locked: false, retryAfterSec: 0 };
  if (row.locked_until) {
    const lockedUntilMs = Date.parse(row.locked_until);
    if (Number.isFinite(lockedUntilMs)) {
      if (lockedUntilMs > nowMs) {
        return {
          locked: true,
          retryAfterSec: Math.max(1, Math.ceil((lockedUntilMs - nowMs) / 1000)),
        };
      }
      db.query('UPDATE users SET failed_login_attempts = 0, locked_until = NULL WHERE id = ?').run(userId);
      return { locked: false, retryAfterSec: 0 };
    }
    db.query('UPDATE users SET failed_login_attempts = 0, locked_until = NULL WHERE id = ?').run(userId);
  }
  return { locked: false, retryAfterSec: 0 };
}

/**
 * Record a failed password verification transactionally on the account row.
 * The 5th consecutive failure locks the account for 5 minutes; already-locked
 * accounts are not modified.
 * @param {import('bun:sqlite').Database} db
 * @param {number} userId
 * @param {number} [nowMs=Date.now()]
 * @returns {{locked: boolean, retryAfterSec: number}}
 */
export function recordPasswordFailure(db, userId, nowMs = Date.now()) {
  return db.transaction(() => {
    const row = db
      .query('SELECT failed_login_attempts, locked_until FROM users WHERE id = ?')
      .get(userId);
    if (!row) return { locked: false, retryAfterSec: 0 };
    if (row.locked_until) {
      const lockedUntilMs = Date.parse(row.locked_until);
      if (Number.isFinite(lockedUntilMs) && lockedUntilMs > nowMs) {
        return {
          locked: true,
          retryAfterSec: Math.max(1, Math.ceil((lockedUntilMs - nowMs) / 1000)),
        };
      }
    }
    let attempts = Number(row.failed_login_attempts) || 0;
    if (row.locked_until) attempts = 0;
    attempts += 1;
    let lockedUntil = null;
    if (attempts >= MAX_FAILED_PASSWORD_ATTEMPTS) {
      lockedUntil = new Date(nowMs + PASSWORD_LOCKOUT_MS).toISOString();
    }
    db.query('UPDATE users SET failed_login_attempts = ?, locked_until = ? WHERE id = ?').run(
      attempts,
      lockedUntil,
      userId
    );
    return lockedUntil
      ? { locked: true, retryAfterSec: Math.ceil(PASSWORD_LOCKOUT_MS / 1000) }
      : { locked: false, retryAfterSec: 0 };
  })();
}

/**
 * Reset persistent password failure state after a successful verification.
 * @param {import('bun:sqlite').Database} db
 * @param {number} userId
 */
export function resetPasswordFailures(db, userId) {
  db.query('UPDATE users SET failed_login_attempts = 0, locked_until = NULL WHERE id = ?').run(userId);
}

/**
 * Generate a 32-byte random token, base64url-encoded (43 chars).
 * @returns {string}
 */
export function generateToken() {
  const bytes = new Uint8Array(TOKEN_BYTES);
  crypto.getRandomValues(bytes);
  return Buffer.from(bytes).toString('base64url');
}

/**
 * sha256 hex (64 lowercase chars) of a token.
 * @param {string} token
 * @returns {string}
 */
export function hashToken(token) {
  return new Bun.CryptoHasher('sha256').update(String(token)).digest('hex');
}

/**
 * Normalise/truncate a browser user agent with the fallback label.
 * @param {unknown} raw
 * @returns {string}
 */
export function normalizeUserAgent(raw) {
  const value = typeof raw === 'string' ? raw.trim() : '';
  return (value || DEFAULT_USER_AGENT).slice(0, MAX_USER_AGENT_LENGTH);
}

/**
 * Resolve the effective user agent from a body value then request header.
 * @param {unknown} bodyUserAgent
 * @param {unknown} headerUserAgent
 * @returns {string}
 */
export function resolveUserAgent(bodyUserAgent, headerUserAgent) {
  const fromBody = typeof bodyUserAgent === 'string' ? bodyUserAgent.trim() : '';
  if (fromBody) return fromBody.slice(0, MAX_USER_AGENT_LENGTH);
  const fromHeader = typeof headerUserAgent === 'string' ? headerUserAgent.trim() : '';
  if (fromHeader) return fromHeader.slice(0, MAX_USER_AGENT_LENGTH);
  return DEFAULT_USER_AGENT;
}

/**
 * Create a session row for a user and return the raw token.
 * @param {import('bun:sqlite').Database} db
 * @param {number} userId
 * @param {string} [userAgent]
 * @param {{recoveryLogin?: boolean}} [opts]
 * @returns {{id: number, token: string, tokenHash: string, userAgent: string, createdAt: string, lastSeenAt: string, expiresAt: string, recoveryLogin: boolean}}
 */
export function createSession(db, userId, userAgent, opts = {}) {
  const token = generateToken();
  const tokenHash = hashToken(token);
  const now = Date.now();
  const createdAt = new Date(now).toISOString();
  const expiresAt = new Date(now + SESSION_TTL_MS).toISOString();
  const normalizedAgent = normalizeUserAgent(userAgent);
  const recoveryLogin = opts && opts.recoveryLogin ? 1 : 0;
  const result = db
    .query(
      'INSERT INTO sessions (user_id, token_hash, user_agent, created_at, last_seen_at, expires_at, recovery_login) VALUES (?, ?, ?, ?, ?, ?, ?)'
    )
    .run(userId, tokenHash, normalizedAgent, createdAt, createdAt, expiresAt, recoveryLogin);
  db.query('UPDATE users SET last_active_at = ? WHERE id = ?').run(createdAt, userId);
  return {
    id: Number(result.lastInsertRowid),
    token,
    tokenHash,
    userAgent: normalizedAgent,
    createdAt,
    lastSeenAt: createdAt,
    expiresAt,
    recoveryLogin: recoveryLogin === 1,
  };
}

/**
 * Look up a session record by raw token. Absolute-expired and idle-expired rows
 * are deleted lazily. Active sessions are lazily touched unless `touch: false`
 * is passed; revoked tombstones are returned without user data and without
 * touching `last_seen_at`.
 * @param {import('bun:sqlite').Database} db
 * @param {string|null} token
 * @param {{touch?: boolean}} [options]
 * @returns {{id: number, userId: number, userAgent: string, createdAt: string, lastSeenAt: string, expiresAt: string, idleTimeoutMinutes: number|null, user: {id: number, email: string, createdAt: string}}|{id: number, userId: number, revoked: true, forgotten: boolean}|null}
 */
export function findSessionRecord(db, token, options = {}) {
  const opts = options || {};
  if (!token) return null;
  const tokenHash = hashToken(token);
  const row = db
    .query(
      `SELECT s.id, s.user_id, s.user_agent, s.created_at, s.last_seen_at, s.expires_at,
              s.revoked_at, s.revoked_forget, s.recovery_login, u.email,
              u.created_at AS user_created_at, u.idle_timeout_minutes, u.status AS user_status
         FROM sessions s
         JOIN users u ON u.id = s.user_id
        WHERE s.token_hash = ?`
    )
    .get(tokenHash);
  if (!row) return null;
  if (row.user_status !== 'active') return null;
  const nowMs = Date.now();
  const nowIso = new Date(nowMs).toISOString();
  if (row.expires_at <= nowIso) {
    db.query('DELETE FROM sessions WHERE id = ?').run(row.id);
    return null;
  }
  const lastSeenRaw = row.last_seen_at || row.created_at;
  const lastSeenMs = Date.parse(lastSeenRaw);
  const idleTimeoutMinutes =
    row.idle_timeout_minutes === undefined ? DEFAULT_IDLE_TIMEOUT_MINUTES : row.idle_timeout_minutes;
  if (
    idleTimeoutMinutes !== null &&
    idleTimeoutMinutes !== undefined &&
    Number.isFinite(lastSeenMs) &&
    nowMs - lastSeenMs > idleTimeoutMinutes * 60000
  ) {
    db.query('DELETE FROM sessions WHERE id = ?').run(row.id);
    return null;
  }
  if (row.revoked_at !== null && row.revoked_at !== undefined) {
    return {
      id: row.id,
      revoked: true,
      forgotten: row.revoked_forget === 1,
    };
  }
  let lastSeenAt = lastSeenRaw;
  if (opts.touch !== false) {
    if (!Number.isFinite(lastSeenMs) || nowMs - lastSeenMs >= SESSION_TOUCH_INTERVAL_MS) {
      db.query('UPDATE sessions SET last_seen_at = ? WHERE id = ?').run(nowIso, row.id);
      db.query('UPDATE users SET last_active_at = ? WHERE id = ?').run(nowIso, row.user_id);
      lastSeenAt = nowIso;
    }
  }
  return {
    id: row.id,
    userId: row.user_id,
    userAgent: normalizeUserAgent(row.user_agent),
    createdAt: row.created_at,
    lastSeenAt,
    expiresAt: row.expires_at,
    idleTimeoutMinutes,
    recoveryLogin: row.recovery_login === 1,
    user: { id: row.user_id, email: row.email, createdAt: row.user_created_at },
  };
}

/**
 * Backwards-compatible alias for `findSessionRecord`.
 * @param {import('bun:sqlite').Database} db
 * @param {string|null} token
 * @param {{touch?: boolean}} [options]
 */
export function findSession(db, token, options) {
  return findSessionRecord(db, token, options);
}

/**
 * List active sessions for an account, current first then last_seen/id DESC.
 * @param {import('bun:sqlite').Database} db
 * @param {number} userId
 * @param {number|null} currentSessionId
 * @returns {Array<{id: number, current: boolean, userAgent: string, createdAt: string, lastSeenAt: string, expiresAt: string}>}
 */
export function listActiveSessions(db, userId, currentSessionId) {
  const now = new Date().toISOString();
  const rows = db
    .query(
      `SELECT id, user_agent, created_at, last_seen_at, expires_at
         FROM sessions
        WHERE user_id = ? AND revoked_at IS NULL AND expires_at > ?
        ORDER BY (id = ?) DESC, COALESCE(last_seen_at, created_at) DESC, id DESC`
    )
    .all(userId, now, currentSessionId === null || currentSessionId === undefined ? -1 : currentSessionId);
  return rows.map((row) => ({
    id: row.id,
    current: row.id === currentSessionId,
    userAgent: normalizeUserAgent(row.user_agent),
    createdAt: row.created_at,
    lastSeenAt: row.last_seen_at || row.created_at,
    expiresAt: row.expires_at,
  }));
}

/**
 * Delete one session row belonging to a user by id.
 * @param {import('bun:sqlite').Database} db
 * @param {number} userId
 * @param {number} id
 * @returns {number} number of rows deleted
 */
export function deleteSessionById(db, userId, id) {
  return db.query('DELETE FROM sessions WHERE id = ? AND user_id = ?').run(id, userId).changes;
}

/**
 * Soft-revoke a session and mark its browser as forgotten (tombstone kept
 * until expiry). Only an active session belonging to the account can be
 * forgotten, otherwise `404 SESSION_NOT_FOUND`.
 * @param {import('bun:sqlite').Database} db
 * @param {number} userId
 * @param {number} id
 * @param {number|null} [currentSessionId]
 * @returns {{id: number, current: boolean}}
 * @throws {ApiError} `SESSION_NOT_FOUND`
 */
export function revokeSessionForget(db, userId, id, currentSessionId = null) {
  const now = new Date().toISOString();
  const row = db
    .query(
      'SELECT id FROM sessions WHERE id = ? AND user_id = ? AND revoked_at IS NULL AND expires_at > ?'
    )
    .get(id, userId, now);
  if (!row) {
    throw new ApiError('SESSION_NOT_FOUND', `Session ${id} not found`, 404);
  }
  db.query('UPDATE sessions SET revoked_at = ?, revoked_forget = 1 WHERE id = ? AND user_id = ?').run(
    now,
    id,
    userId
  );
  return {
    id,
    current: currentSessionId !== null && currentSessionId !== undefined && id === currentSessionId,
  };
}

/**
 * Delete a session by raw token.
 * @param {import('bun:sqlite').Database} db
 * @param {string|null} token
 * @returns {number}
 */
export function deleteSession(db, token) {
  if (!token) return 0;
  return db.query('DELETE FROM sessions WHERE token_hash = ?').run(hashToken(token)).changes;
}

/**
 * Delete every absolute-expired or idle-expired session row.
 * @param {import('bun:sqlite').Database} db
 * @returns {number}
 */
export function deleteExpiredSessions(db) {
  const nowMs = Date.now();
  const nowIso = new Date(nowMs).toISOString();
  const rows = db
    .query(
      `SELECT s.id, s.last_seen_at, s.created_at, s.expires_at, u.idle_timeout_minutes
         FROM sessions s
         JOIN users u ON u.id = s.user_id`
    )
    .all();
  const del = db.query('DELETE FROM sessions WHERE id = ?');
  let deleted = 0;
  for (const row of rows) {
    let expired = row.expires_at <= nowIso;
    if (
      !expired &&
      row.idle_timeout_minutes !== null &&
      row.idle_timeout_minutes !== undefined
    ) {
      const lastSeenMs = Date.parse(row.last_seen_at || row.created_at);
      if (Number.isFinite(lastSeenMs) && nowMs - lastSeenMs > row.idle_timeout_minutes * 60000) {
        expired = true;
      }
    }
    if (expired) deleted += del.run(row.id).changes;
  }
  return deleted;
}

/**
 * Record unconditional user activity on a session (bypasses the 60 s lazy
 * touch throttle).
 * @param {import('bun:sqlite').Database} db
 * @param {number} sessionId
 * @returns {string} the new `last_seen_at` ISO timestamp
 */
export function touchSessionActivity(db, sessionId, userId) {
  const nowIso = new Date().toISOString();
  db.query('UPDATE sessions SET last_seen_at = ? WHERE id = ?').run(nowIso, sessionId);
  if (userId !== undefined && userId !== null) {
    db.query('UPDATE users SET last_active_at = ? WHERE id = ?').run(nowIso, userId);
  }
  return nowIso;
}

/**
 * Effective account-wide idle timeout (minutes or `null` = Never), defaulting
 * to 30 when no account exists or the column is missing.
 * @param {import('bun:sqlite').Database} db
 * @returns {number|null}
 */
export function getAccountIdleTimeout(db, userId) {
  if (userId === undefined || userId === null) return DEFAULT_IDLE_TIMEOUT_MINUTES;
  const row = db.query('SELECT idle_timeout_minutes FROM users WHERE id = ?').get(userId);
  if (!row) return DEFAULT_IDLE_TIMEOUT_MINUTES;
  if (row.idle_timeout_minutes === undefined) return DEFAULT_IDLE_TIMEOUT_MINUTES;
  return row.idle_timeout_minutes;
}

/**
 * Find an account by its normalized email.
 * @param {import('bun:sqlite').Database} db
 * @param {string} email
 * @returns {object|null}
 */
export function findUserByEmail(db, email) {
  return db.query('SELECT * FROM users WHERE email = ?').get(normalizeEmail(email)) || null;
}

/**
 * Find an account by id.
 * @param {import('bun:sqlite').Database} db
 * @param {number} userId
 * @returns {object|null}
 */
export function findUserById(db, userId) {
  return db.query('SELECT * FROM users WHERE id = ?').get(userId) || null;
}

/**
 * The lowest-id account (the legacy data migration owner), or null.
 * @param {import('bun:sqlite').Database} db
 * @returns {number|null}
 */
export function migrationOwnerId(db) {
  try {
    const row = db.query('SELECT id FROM users ORDER BY id ASC LIMIT 1').get();
    return row ? Number(row.id) : null;
  } catch {
    return null;
  }
}

/**
 * Whether the given account is the migration owner.
 * @param {import('bun:sqlite').Database} db
 * @param {number} userId
 * @returns {boolean}
 */
export function isMigrationOwner(db, userId) {
  const owner = migrationOwnerId(db);
  return owner !== null && Number(owner) === Number(userId);
}

/**
 * Whether legacy plaintext migration is still pending (install-global).
 * @param {import('bun:sqlite').Database} db
 * @returns {boolean}
 */
export function isMigrationPending(db) {
  try {
    const table = db
      .query("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'app_meta'")
      .get();
    if (!table) return false;
    const row = db.query("SELECT value FROM app_meta WHERE key = 'data_migration'").get();
    return !!row && row.value === 'pending';
  } catch {
    return false;
  }
}

/**
 * Whether migration is pending for this specific account (owner only).
 * @param {import('bun:sqlite').Database} db
 * @param {number} userId
 * @returns {boolean}
 */
export function isMigrationRequiredForUser(db, userId) {
  return isMigrationOwner(db, userId) && isMigrationPending(db);
}

/**
 * Update an account's idle-timeout setting.
 * @param {import('bun:sqlite').Database} db
 * @param {number} userId
 * @param {number|null} minutes
 * @returns {number|null}
 */
export function setIdleTimeout(db, userId, minutes) {
  db.query('UPDATE users SET idle_timeout_minutes = ? WHERE id = ?').run(minutes, userId);
  return minutes;
}

/**
 * Atomically update the account password hash + vault envelope and delete
 * every other session for the account (current session stays valid).
 * @param {import('bun:sqlite').Database} db
 * @param {{userId: number, currentSessionId: number, passwordHash: string, vault: {version: number, alg: string, kdf: string, iterations: number, salt: string, iv: string, ciphertext: string}}} opts
 * @returns {{changed: true}}
 */
export function updatePasswordAndVault(db, opts) {
  const vault = opts.vault;
  return db.transaction(() => {
    const now = new Date().toISOString();
    db.query('UPDATE users SET password_hash = ? WHERE id = ?').run(opts.passwordHash, opts.userId);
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
      opts.userId,
      vault.version,
      vault.alg,
      vault.kdf,
      vault.iterations,
      vault.salt,
      vault.iv,
      vault.ciphertext,
      now,
      now
    );
    db.query('DELETE FROM sessions WHERE user_id = ? AND id <> ?').run(opts.userId, opts.currentSessionId);
    return { changed: true };
  })();
}

/**
 * Atomically delete the account, vault, all encrypted records and sessions,
 * mark data migration done and drop any leftover legacy plaintext tables.
 * @param {import('bun:sqlite').Database} db
 * @param {number} userId
 */
export function deleteAccountData(db, userId) {
  /** @type {any} */
  let result = { deleted: false };
  db.transaction(() => {
    const user = db.query('SELECT id FROM users WHERE id = ?').get(userId);
    if (!user) return;
    const wasOwner = isMigrationOwner(db, userId);
    const pending = isMigrationPending(db);
    const counts = {
      vault: db.query('DELETE FROM data_vault WHERE user_id = ?').run(userId).changes,
      records: db.query('DELETE FROM encrypted_records WHERE user_id = ?').run(userId).changes,
      sessions: db.query('DELETE FROM sessions WHERE user_id = ?').run(userId).changes,
      passkeys: 0,
      challenges: 0,
      recoveryCodes: 0,
    };
    try {
      counts.challenges = db.query('DELETE FROM webauthn_challenges WHERE user_id = ?').run(userId).changes;
      counts.recoveryCodes = db.query('DELETE FROM recovery_codes WHERE user_id = ?').run(userId).changes;
      counts.passkeys = db.query('DELETE FROM webauthn_credentials WHERE user_id = ?').run(userId).changes;
    } catch {
      /* older schema without passkeys tables */
    }
    try {
      db.query('UPDATE invites SET used_by_user_id = NULL WHERE used_by_user_id = ?').run(userId);
    } catch {
      /* older schema without invites */
    }
    db.query('DELETE FROM users WHERE id = ?').run(userId);
    const finalizedLegacy = wasOwner && pending;
    if (finalizedLegacy) {
      for (const table of LEGACY_ACCOUNT_TABLES) {
        db.run(`DROP TABLE IF EXISTS ${table}`);
      }
      db.query(
        "INSERT INTO app_meta (key, value) VALUES ('data_migration', 'done') ON CONFLICT(key) DO UPDATE SET value = excluded.value"
      ).run();
    }
    result = { deleted: true, userId: Number(userId), finalizedLegacy, ...counts };
  })();
  if (result.finalizedLegacy) {
    try {
      db.run('PRAGMA secure_delete = ON');
      db.run('VACUUM');
    } catch {
      /* best effort */
    }
  }
  return result;
}

/**
 * Count accounts (0 before setup).
 * @param {import('bun:sqlite').Database} db
 * @returns {number}
 */
export function userCount(db) {
  return db.query('SELECT COUNT(*) AS c FROM users').get().c;
}

/**
 * The lowest-id account row (legacy helper; null when no account exists).
 * @param {import('bun:sqlite').Database} db
 * @returns {object|null}
 */
export function getAccountRow(db) {
  try {
    return db.query('SELECT * FROM users ORDER BY id LIMIT 1').get() || null;
  } catch {
    return null;
  }
}

/**
 * Whether a user has at least one registered passkey credential.
 * @param {import('bun:sqlite').Database} db
 * @param {number} userId
 * @returns {boolean}
 */
export function hasPasskeys(db, userId) {
  const row = db
    .query('SELECT COUNT(*) AS c FROM webauthn_credentials WHERE user_id = ?')
    .get(userId);
  return !!row && row.c > 0;
}

/**
 * Resolve an account's auth mode: `'passkey'` when any passkey credential
 * exists, else `'password'` when the account has a non-empty password hash,
 * else `null` (no such account).
 * @param {import('bun:sqlite').Database} db
 * @param {number} userId
 * @returns {'password'|'passkey'|null}
 */
export function resolveAuthMode(db, userId) {
  if (userId === undefined || userId === null) return null;
  const user = db.query('SELECT id, password_hash FROM users WHERE id = ?').get(userId);
  if (!user) return null;
  if (hasPasskeys(db, user.id)) return 'passkey';
  if (user.password_hash !== '') return 'password';
  return null;
}

/**
 * Whether an account row/identifier is in passkey mode (credential exists or
 * the password hash has been cleared).
 * @param {import('bun:sqlite').Database} db
 * @param {{id: number, password_hash?: string}|number} user
 * @returns {boolean}
 */
export function isPasskeyAccount(db, user) {
  const row =
    typeof user === 'number'
      ? db.query('SELECT id, password_hash FROM users WHERE id = ?').get(user)
      : user;
  if (!row) return false;
  if (row.password_hash === '') return true;
  return hasPasskeys(db, row.id);
}

/**
 * Atomically store a new vault envelope and revoke every other session (used
 * by passkey-account password change; the password hash stays empty).
 * @param {import('bun:sqlite').Database} db
 * @param {{userId: number, currentSessionId: number, vault: {version: number, alg: string, kdf: string, iterations: number, salt: string, iv: string, ciphertext: string}}} opts
 * @returns {{changed: true}}
 */
export function updateVaultAndRevokeOtherSessions(db, opts) {
  const vault = opts.vault;
  return db.transaction(() => {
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
      opts.userId,
      vault.version,
      vault.alg,
      vault.kdf,
      vault.iterations,
      vault.salt,
      vault.iv,
      vault.ciphertext,
      now,
      now
    );
    db.query('DELETE FROM sessions WHERE user_id = ? AND id <> ?').run(opts.userId, opts.currentSessionId);
    return { changed: true };
  })();
}

/**
 * Build the `Set-Cookie` header value for a session.
 * @param {string} token
 * @param {{secure?: boolean, maxAge?: number}} [options]
 * @returns {string}
 */
export function cookieHeader(token, options = {}) {
  const maxAge = options.maxAge === undefined ? SESSION_TTL_DAYS * 86_400 : options.maxAge;
  let header = `${COOKIE_NAME}=${token}; HttpOnly; Path=/; SameSite=Lax; Max-Age=${maxAge}`;
  if (options.secure) header += '; Secure';
  return header;
}

/**
 * Build the `Set-Cookie` header value that clears the session cookie.
 * @param {boolean} [secure=false]
 * @returns {string}
 */
export function clearCookieHeader(secure = false) {
  return cookieHeader('', { secure, maxAge: 0 });
}

/**
 * Extract the session token from a `Cookie` request header.
 * @param {string|null} header
 * @returns {string|null}
 */
export function parseSessionCookie(header) {
  if (!header || typeof header !== 'string') return null;
  for (const part of header.split(';')) {
    const idx = part.indexOf('=');
    if (idx === -1) continue;
    const name = part.slice(0, idx).trim();
    if (name !== COOKIE_NAME) continue;
    const value = part.slice(idx + 1).trim();
    if (!value || value.length > MAX_COOKIE_TOKEN_LENGTH) return null;
    return value;
  }
  return null;
}
