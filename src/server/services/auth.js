import { ApiError } from '../lib/errors.js';

/**
 * Authentication primitives for the single-account install (004-auth).
 * Passwords use Bun's built-in argon2id; session tokens are random 32-byte
 * values whose sha256 is the only thing persisted.
 */

export const COOKIE_NAME = 'buujai_session';
export const SESSION_TTL_DAYS = 30;
export const MIN_PASSWORD_LENGTH = 8;
export const MAX_PASSWORD_LENGTH = 200;
export const MAX_EMAIL_LENGTH = 254;
export const TOKEN_BYTES = 32;

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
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
 * Validate and normalise an email (setup flow).
 * @param {unknown} raw
 * @returns {string}
 * @throws {ApiError} `INVALID_EMAIL`
 */
export function validateEmail(raw) {
  if (typeof raw !== 'string') throw new ApiError('INVALID_EMAIL', 'Email is required', 422);
  const email = normalizeEmail(raw);
  if (email.length === 0 || email.length > MAX_EMAIL_LENGTH || !EMAIL_RE.test(email)) {
    throw new ApiError('INVALID_EMAIL', 'Email is invalid', 422);
  }
  return email;
}

/**
 * Validate a password (never trimmed).
 * @param {unknown} raw
 * @returns {string}
 * @throws {ApiError} `INVALID_PASSWORD`
 */
export function validatePassword(raw) {
  if (typeof raw !== 'string') throw new ApiError('INVALID_PASSWORD', 'Password is required', 422);
  if (raw.length < MIN_PASSWORD_LENGTH || raw.length > MAX_PASSWORD_LENGTH) {
    throw new ApiError(
      'INVALID_PASSWORD',
      `Password must be between ${MIN_PASSWORD_LENGTH} and ${MAX_PASSWORD_LENGTH} characters`,
      422
    );
  }
  return raw;
}

/**
 * Hash a password with argon2id.
 * @param {string} password
 * @returns {Promise<string>}
 */
export function hashPassword(password) {
  return Bun.password.hash(password, { algorithm: 'argon2id' });
}

/**
 * Verify a password against an encoded hash.
 * @param {string} password
 * @param {string} hash
 * @returns {Promise<boolean>}
 */
export function verifyPassword(password, hash) {
  return Bun.password.verify(password, hash);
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
    dummyHashPromise = Bun.password.hash('buujai-dummy-password', { algorithm: 'argon2id' });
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
    await Bun.password.verify(password, await dummyHash());
  } catch {
    /* timing equaliser only */
  }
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
 * Create a session row for a user and return the raw token.
 * @param {import('bun:sqlite').Database} db
 * @param {number} userId
 * @returns {{id: number, token: string, tokenHash: string, createdAt: string, expiresAt: string}}
 */
export function createSession(db, userId) {
  const token = generateToken();
  const tokenHash = hashToken(token);
  const now = Date.now();
  const createdAt = new Date(now).toISOString();
  const expiresAt = new Date(now + SESSION_TTL_MS).toISOString();
  const result = db
    .query('INSERT INTO sessions (user_id, token_hash, created_at, expires_at) VALUES (?, ?, ?, ?)')
    .run(userId, tokenHash, createdAt, expiresAt);
  return { id: Number(result.lastInsertRowid), token, tokenHash, createdAt, expiresAt };
}

/**
 * Look up a valid session by raw token. Expired rows are deleted lazily.
 * @param {import('bun:sqlite').Database} db
 * @param {string|null} token
 * @returns {{id: number, userId: number, expiresAt: string, user: {id: number, email: string, createdAt: string}}|null}
 */
export function findSession(db, token) {
  if (!token) return null;
  const tokenHash = hashToken(token);
  const row = db
    .query(
      `SELECT s.id, s.user_id, s.expires_at, u.email, u.created_at AS user_created_at
         FROM sessions s
         JOIN users u ON u.id = s.user_id
        WHERE s.token_hash = ?`
    )
    .get(tokenHash);
  if (!row) return null;
  if (row.expires_at <= new Date().toISOString()) {
    db.query('DELETE FROM sessions WHERE id = ?').run(row.id);
    return null;
  }
  return {
    id: row.id,
    userId: row.user_id,
    expiresAt: row.expires_at,
    user: { id: row.user_id, email: row.email, createdAt: row.user_created_at },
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
 * Delete every expired session row.
 * @param {import('bun:sqlite').Database} db
 * @returns {number}
 */
export function deleteExpiredSessions(db) {
  return db.query('DELETE FROM sessions WHERE expires_at <= ?').run(new Date().toISOString()).changes;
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
    return value || null;
  }
  return null;
}

/**
 * Whether the request arrived over HTTPS (directly or via a reverse proxy).
 * @param {Request} request
 * @returns {boolean}
 */
export function isHttpsRequest(request) {
  try {
    if (new URL(request.url).protocol === 'https:') return true;
  } catch {
    /* fall through */
  }
  const proto = request.headers.get('x-forwarded-proto');
  return typeof proto === 'string' && proto.toLowerCase().split(',')[0].trim() === 'https';
}
