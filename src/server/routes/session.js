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
  cookieHeader,
  clearCookieHeader,
  parseSessionCookie,
  userCount,
  isHttpsRequest,
} from '../services/auth.js';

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
    headers: { 'content-type': 'application/json', 'set-cookie': cookie },
  });
}

/**
 * `GET /api/session` (public) — always `200`.
 * @param {Request} req
 * @param {{db: import('bun:sqlite').Database}} ctx
 * @returns {Promise<Response>}
 */
export async function getSession(req, { db }) {
  const token = parseSessionCookie(req.headers.get('cookie'));
  const session = findSession(db, token);
  const setupRequired = userCount(db) === 0;

  if (session) {
    return ok({
      authenticated: true,
      setupRequired: false,
      user: session.user,
      expiresAt: session.expiresAt,
    });
  }
  return ok({
    authenticated: false,
    setupRequired,
    user: null,
    expiresAt: null,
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
    db.query('UPDATE transactions SET user_id = ? WHERE user_id IS NULL').run(userId);
    const session = createSession(db, userId);
    return { userId, createdAt: now, session };
  })();

  const user = { id: result.userId, email, createdAt: result.createdAt };
  return jsonWithCookie(
    { user, expiresAt: result.session.expiresAt },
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
  const session = createSession(db, user.id);
  return jsonWithCookie(
    {
      user: { id: user.id, email: user.email, createdAt: user.created_at },
      expiresAt: session.expiresAt,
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
 * `POST /api/session/logout` (public, idempotent) — delete the current session.
 * @param {Request} req
 * @param {{db: import('bun:sqlite').Database}} ctx
 * @returns {Promise<Response>}
 */
export async function logout(req, { db }) {
  const token = parseSessionCookie(req.headers.get('cookie'));
  if (token) deleteSession(db, token);
  const secure = isHttpsRequest(req);
  return new Response(null, { status: 204, headers: { 'set-cookie': clearCookieHeader(secure) } });
}
