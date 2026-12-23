import { ApiError } from '../lib/errors.js';
import { ok, readJson } from '../lib/http.js';
import {
  validatePassword,
  verifyPassword,
  hashPassword,
  validateIdleTimeout,
  setIdleTimeout,
  updatePasswordAndVault,
  deleteAccountData,
  clearCookieHeader,
  isHttpsRequest,
} from '../services/auth.js';
import { validateVaultPayload } from './vault.js';

/**
 * @param {unknown} body
 * @returns {boolean}
 */
function isPlainObject(body) {
  return body !== null && typeof body === 'object' && !Array.isArray(body);
}

/**
 * `PUT /api/account/idle-timeout` — update the account-wide inactivity timeout.
 * @param {Request} req
 * @param {{db: import('bun:sqlite').Database, user: {id: number}}} ctx
 * @returns {Promise<Response>}
 */
export async function setIdleTimeoutRoute(req, { db, user }) {
  const body = await readJson(req);
  if (!isPlainObject(body)) {
    validateIdleTimeout(undefined);
  }
  const keys = Object.keys(body);
  if (keys.length !== 1 || keys[0] !== 'minutes') {
    throw new ApiError('INVALID_IDLE_TIMEOUT', 'Body must contain only minutes', 422);
  }
  const minutes = validateIdleTimeout(body.minutes);
  const saved = setIdleTimeout(db, user.id, minutes);
  return ok({ idleTimeoutMinutes: saved });
}

/**
 * `POST /api/account/password` — change the account password and re-wrap the
 * vault envelope, revoking every other session.
 * @param {Request} req
 * @param {{db: import('bun:sqlite').Database, user: {id: number}, session: {id: number}}} ctx
 * @returns {Promise<Response>}
 */
export async function changePassword(req, { db, user, session }) {
  const body = await readJson(req);
  if (!isPlainObject(body)) {
    throw new ApiError('INVALID_REQUEST', 'Request body must be a JSON object', 422);
  }
  const allowed = ['currentPassword', 'newPassword', 'vault'];
  const unknown = Object.keys(body).filter((key) => allowed.indexOf(key) === -1);
  if (unknown.length > 0) {
    throw new ApiError('INVALID_REQUEST', 'Unknown field(s): ' + unknown.join(', '), 422);
  }
  if (typeof body.currentPassword !== 'string' || body.currentPassword === '') {
    throw new ApiError('INVALID_PASSWORD', 'Current password is required', 422);
  }
  const newPassword = validatePassword(body.newPassword);
  const vault = validateVaultPayload(body.vault);

  const account = db.query('SELECT id, password_hash FROM users WHERE id = ?').get(user.id);
  let valid = false;
  if (account) {
    try {
      valid = await verifyPassword(body.currentPassword, account.password_hash);
    } catch {
      valid = false;
    }
  }
  if (!valid) {
    throw new ApiError('INVALID_PASSWORD', 'Current password is incorrect', 401);
  }
  if (newPassword === body.currentPassword) {
    throw new ApiError(
      'PASSWORD_UNCHANGED',
      'New password must be different from the current password',
      422
    );
  }
  const passwordHash = await hashPassword(newPassword);
  updatePasswordAndVault(db, {
    userId: user.id,
    currentSessionId: session.id,
    passwordHash,
    vault,
  });
  return ok({ changed: true });
}

/**
 * `POST /api/account/delete` — permanently delete the account, vault, all
 * encrypted records and all sessions.
 * @param {Request} req
 * @param {{db: import('bun:sqlite').Database, user: {id: number}}} ctx
 * @returns {Promise<Response>}
 */
export async function deleteAccount(req, { db, user }) {
  const body = await readJson(req);
  if (!isPlainObject(body)) {
    throw new ApiError('INVALID_REQUEST', 'Request body must be a JSON object', 422);
  }
  const unknown = Object.keys(body).filter((key) => key !== 'password');
  if (unknown.length > 0) {
    throw new ApiError('INVALID_REQUEST', 'Unknown field(s): ' + unknown.join(', '), 422);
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

  deleteAccountData(db, user.id);
  return new Response(null, {
    status: 204,
    headers: {
      'cache-control': 'no-store',
      'set-cookie': clearCookieHeader(isHttpsRequest(req)),
    },
  });
}
