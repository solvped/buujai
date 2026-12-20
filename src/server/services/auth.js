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
export const DEFAULT_USER_AGENT = 'Unknown browser';
export const MAX_USER_AGENT_LENGTH = 512;
export const SESSION_TOUCH_INTERVAL_MS = 60000;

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
 * @returns {{id: number, token: string, tokenHash: string, userAgent: string, createdAt: string, lastSeenAt: string, expiresAt: string}}
 */
export function createSession(db, userId, userAgent) {
  const token = generateToken();
  const tokenHash = hashToken(token);
  const now = Date.now();
  const createdAt = new Date(now).toISOString();
  const expiresAt = new Date(now + SESSION_TTL_MS).toISOString();
  const normalizedAgent = normalizeUserAgent(userAgent);
  const result = db
    .query(
      'INSERT INTO sessions (user_id, token_hash, user_agent, created_at, last_seen_at, expires_at) VALUES (?, ?, ?, ?, ?, ?)'
    )
    .run(userId, tokenHash, normalizedAgent, createdAt, createdAt, expiresAt);
  return {
    id: Number(result.lastInsertRowid),
    token,
    tokenHash,
    userAgent: normalizedAgent,
    createdAt,
    lastSeenAt: createdAt,
    expiresAt,
  };
}

/**
 * Look up a session record by raw token. Expired rows are deleted lazily.
 * Active sessions are lazily touched; revoked tombstones are returned without
 * user data and without touching `last_seen_at`.
 * @param {import('bun:sqlite').Database} db
 * @param {string|null} token
 * @returns {{id: number, userId: number, userAgent: string, createdAt: string, lastSeenAt: string, expiresAt: string, user: {id: number, email: string, createdAt: string}}|{id: number, userId: number, revoked: true, forgotten: boolean}|null}
 */
export function findSessionRecord(db, token) {
  if (!token) return null;
  const tokenHash = hashToken(token);
  const row = db
    .query(
      `SELECT s.id, s.user_id, s.user_agent, s.created_at, s.last_seen_at, s.expires_at,
              s.revoked_at, s.revoked_forget, u.email, u.created_at AS user_created_at
         FROM sessions s
         JOIN users u ON u.id = s.user_id
        WHERE s.token_hash = ?`
    )
    .get(tokenHash);
  if (!row) return null;
  const nowMs = Date.now();
  const nowIso = new Date(nowMs).toISOString();
  if (row.expires_at <= nowIso) {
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
  let lastSeenAt = row.last_seen_at || row.created_at;
  const lastSeenMs = Date.parse(lastSeenAt);
  if (!Number.isFinite(lastSeenMs) || nowMs - lastSeenMs >= SESSION_TOUCH_INTERVAL_MS) {
    db.query('UPDATE sessions SET last_seen_at = ? WHERE id = ?').run(nowIso, row.id);
    lastSeenAt = nowIso;
  }
  return {
    id: row.id,
    userId: row.user_id,
    userAgent: normalizeUserAgent(row.user_agent),
    createdAt: row.created_at,
    lastSeenAt,
    expiresAt: row.expires_at,
    user: { id: row.user_id, email: row.email, createdAt: row.user_created_at },
  };
}

/**
 * Backwards-compatible alias for `findSessionRecord`.
 * @param {import('bun:sqlite').Database} db
 * @param {string|null} token
 */
export function findSession(db, token) {
  return findSessionRecord(db, token);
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
