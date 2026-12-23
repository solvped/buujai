import { ApiError } from '../lib/errors.js';
import { ok, readJson } from '../lib/http.js';
import {
  normalizeEmail,
  validateEmail,
  validatePassword,
  hashPassword,
  verifyPassword,
  verifyUnknownPassword,
  createSession,
  findSession,
  deleteSession,
  touchSessionActivity,
  getAccountIdleTimeout,
  cookieHeader,
  clearCookieHeader,
  parseSessionCookie,
  userCount,
  isHttpsRequest,
  MAX_USER_AGENT_LENGTH,
  DEFAULT_IDLE_TIMEOUT_MINUTES,
  resolveUserAgent,
} from '../services/auth.js';

/**
 * Validate the optional body `userAgent` and resolve the effective agent.
 * @param {Request} req
 * @param {any} body
 * @returns {string}
 */
function resolveRequestUserAgent(req, body) {
  let bodyAgent = '';
  if (body && typeof body === 'object' && !Array.isArray(body) && Object.prototype.hasOwnProperty.call(body, 'userAgent')) {
    if (typeof body.userAgent !== 'string' || body.userAgent.length > MAX_USER_AGENT_LENGTH) {
      throw new ApiError(
        'INVALID_USER_AGENT',
        `userAgent must be a string of at most ${MAX_USER_AGENT_LENGTH} characters`,
        422
      );
    }
    bodyAgent = body.userAgent;
  }
  return resolveUserAgent(bodyAgent, req.headers.get('user-agent'));
}

/**
 * JSON response with a `Set-Cookie` header (Response.json headers are not
 * reliably mutable, so build the response explicitly).
 * @param {unknown} data
 * @param {string} cookie
 * @param {number} status
 * @returns {Response}
 */
function jsonWithCookie(data, cookie, status) {
  return new Response(JSON.stringify({ data }), {
    status,
    headers: { 'content-type': 'application/json', 'cache-control': 'no-store', 'set-cookie': cookie },
  });
}

/**
 * @param {import('bun:sqlite').Database} db
 * @returns {boolean}
 */
function vaultExists(db) {
  const table = db
    .query("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'data_vault'")
    .get();
  if (!table) return false;
  return !!db.query('SELECT id FROM data_vault WHERE id = 1').get();
}

/**
 * @param {import('bun:sqlite').Database} db
 * @returns {boolean}
 */
function migrationRequired(db) {
  const table = db
    .query("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'app_meta'")
    .get();
  if (!table) return false;
  const row = db.query("SELECT value FROM app_meta WHERE key = 'data_migration'").get();
  return !!row && row.value === 'pending';
}

/**
 * `GET /api/session` (public) — always `200`.
 * @param {Request} req
 * @param {{db: import('bun:sqlite').Database}} ctx
 * @returns {Promise<Response>}
 */
export async function getSession(req, { db }) {
  const token = parseSessionCookie(req.headers.get('cookie'));
  // Status probe: never touches last_seen_at so background polling cannot keep
  // an idle session alive.
  const session = findSession(db, token, { touch: false });
  const setupRequired = userCount(db) === 0;
  const flags = setupRequired
    ? { vaultExists: false, migrationRequired: false }
    : { vaultExists: vaultExists(db), migrationRequired: migrationRequired(db) };
  const idleTimeoutMinutes = setupRequired
    ? DEFAULT_IDLE_TIMEOUT_MINUTES
    : getAccountIdleTimeout(db);

  if (session && !session.revoked) {
    return ok({
      authenticated: true,
      forgotten: false,
      setupRequired: false,
      user: session.user,
      expiresAt: session.expiresAt,
      idleTimeoutMinutes,
      ...flags,
    });
  }
  return ok({
    authenticated: false,
    forgotten: !!(session && session.revoked && session.forgotten),
    setupRequired,
    user: null,
    expiresAt: null,
    idleTimeoutMinutes,
    ...flags,
  });
}

/**
 * `POST /api/session/setup` (public, one-time) — create the single account,
 * backfill existing transactions and open a session.
 * @param {Request} req
 * @param {{db: import('bun:sqlite').Database}} ctx
 * @returns {Promise<Response>}
 */
export async function setup(req, { db }) {
  const body = await readJson(req);
  const userAgent = resolveRequestUserAgent(req, body);
  const email = validateEmail(body.email);
  const password = validatePassword(body.password);

  if (userCount(db) > 0) {
    throw new ApiError('SETUP_CLOSED', 'Setup has already been completed', 409);
  }

  const passwordHash = await hashPassword(password);
  const secure = isHttpsRequest(req);

  const result = db.transaction(() => {
    // Re-check inside the transaction (concurrent setup requests).
    if (userCount(db) > 0) {
      throw new ApiError('SETUP_CLOSED', 'Setup has already been completed', 409);
    }
    const now = new Date().toISOString();
    const inserted = db
      .query('INSERT INTO users (email, password_hash, created_at) VALUES (?, ?, ?)')
      .run(email, passwordHash, now);
    const userId = Number(inserted.lastInsertRowid);
    const legacyTransactions = db
      .query("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'transactions'")
      .get();
    if (legacyTransactions) {
      db.query('UPDATE transactions SET user_id = ? WHERE user_id IS NULL').run(userId);
    }
    const session = createSession(db, userId, userAgent);
    return { userId, createdAt: now, session };
  })();

  const user = { id: result.userId, email, createdAt: result.createdAt };
  return jsonWithCookie(
    { user, expiresAt: result.session.expiresAt, idleTimeoutMinutes: DEFAULT_IDLE_TIMEOUT_MINUTES },
    cookieHeader(result.session.token, { secure }),
    201
  );
}

/**
 * `POST /api/session/login` (public).
 * @param {Request} req
 * @param {{db: import('bun:sqlite').Database}} ctx
 * @returns {Promise<Response>}
 */
export async function login(req, { db }) {
  const body = await readJson(req);
  const userAgent = resolveRequestUserAgent(req, body);
  const emailRaw = body.email;
  const passwordRaw = body.password;

  if (typeof emailRaw !== 'string' || emailRaw.trim() === '') {
    throw new ApiError('INVALID_EMAIL', 'Email is required', 422);
  }
  if (typeof passwordRaw !== 'string' || passwordRaw === '') {
    throw new ApiError('INVALID_PASSWORD', 'Password is required', 422);
  }

  if (userCount(db) === 0) {
    throw new ApiError('SETUP_REQUIRED', 'Setup is required before logging in', 409);
  }

  const email = normalizeEmail(emailRaw);
  const user = db.query('SELECT * FROM users WHERE email = ?').get(email);

  const invalid = () => new ApiError('INVALID_CREDENTIALS', 'Invalid email or password', 401);

  if (!user) {
    await verifyUnknownPassword(passwordRaw);
    throw invalid();
  }

  let okPassword = false;
  try {
    okPassword = await verifyPassword(passwordRaw, user.password_hash);
  } catch {
    okPassword = false;
  }
  if (!okPassword) throw invalid();

  const secure = isHttpsRequest(req);
  const session = createSession(db, user.id, userAgent);
  const idleTimeoutMinutes = user.idle_timeout_minutes === undefined
    ? DEFAULT_IDLE_TIMEOUT_MINUTES
    : user.idle_timeout_minutes;
  return jsonWithCookie(
    {
      user: { id: user.id, email: user.email, createdAt: user.created_at },
      expiresAt: session.expiresAt,
      idleTimeoutMinutes,
    },
    cookieHeader(session.token, { secure }),
    200
  );
}

/**
 * `POST /api/session/verify` (authenticated) — check the current account
 * password without creating, extending, rotating, or deleting the session.
 * Used only before creating the password-derived redaction vault.
 * @param {Request} req
 * @param {{db: import('bun:sqlite').Database, user: {id: number}}} ctx
 * @returns {Promise<Response>}
 */
export async function verify(req, { db, user }) {
  const body = await readJson(req);
  if (body === null || typeof body !== 'object' || Array.isArray(body)) {
    throw new ApiError('INVALID_PASSWORD', 'Password is required', 422);
  }
  const keys = Object.keys(body);
  if (keys.length !== 1 || keys[0] !== 'password') {
    throw new ApiError('INVALID_PASSWORD', 'Request must contain only password', 422);
  }
  if (typeof body.password !== 'string' || body.password === '') {
    throw new ApiError('INVALID_PASSWORD', 'Password is required', 422);
  }

  const account = db.query('SELECT id, password_hash FROM users WHERE id = ?').get(user.id);
  let valid = false;
  if (account) {
    try {
      valid = await verifyPassword(body.password, account.password_hash);
    } catch {
      valid = false;
    }
  }
  if (!valid) {
    throw new ApiError('INVALID_PASSWORD', 'Incorrect password', 401);
  }
  return ok({ valid: true });
}

/**
 * `POST /api/session/activity` (authenticated) — record user activity for the
 * current session unconditionally (bypasses the 60 s lazy throttle) without
 * extending `expires_at`.
 * @param {Request} req
 * @param {{db: import('bun:sqlite').Database, session: {id: number}}} ctx
 * @returns {Promise<Response>}
 */
export async function activity(req, { db, session }) {
  const lastSeenAt = touchSessionActivity(db, session.id);
  return ok({ lastSeenAt });
}

/**
 * `POST /api/session/logout` (public, idempotent) — delete the current session.
 * @param {Request} req
 * @param {{db: import('bun:sqlite').Database}} ctx
 * @returns {Promise<Response>}
 */
export async function logout(req, { db }) {
  const token = parseSessionCookie(req.headers.get('cookie'));
  if (token) deleteSession(db, token);
  const secure = isHttpsRequest(req);
  return new Response(null, {
    status: 204,
    headers: { 'cache-control': 'no-store', 'set-cookie': clearCookieHeader(secure) },
  });
}
