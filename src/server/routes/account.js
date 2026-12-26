import { ApiError } from '../lib/errors.js';
import { ok, readJson } from '../lib/http.js';
import {
  validateNewPassword,
  verifyPassword,
  hashPassword,
  validateIdleTimeout,
  setIdleTimeout,
  updatePasswordAndVault,
  updateVaultAndRevokeOtherSessions,
  deleteAccountData,
  clearCookieHeader,
  isHttpsRequest,
  isPasskeyAccount,
} from '../services/auth.js';
import {
  checkPasswordAccountLock,
  checkPasswordClientLimit,
  recordFailedPasswordAttempt,
  recordSuccessfulPasswordAttempt,
} from '../lib/password-attempts.js';
import { requireStepUp } from '../lib/step-up.js';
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
export async function changePassword(req, ctx) {
  const { db, user, session } = ctx;
  const body = await readJson(req);
  if (!isPlainObject(body)) {
    throw new ApiError('INVALID_REQUEST', 'Request body must be a JSON object', 422);
  }
  const account = db.query('SELECT id, email, password_hash FROM users WHERE id = ?').get(user.id);

  if (account && isPasskeyAccount(db, account)) {
    const allowedPasskeyKeys = ['vault', 'stepUpToken'];
    const unknownPasskey = Object.keys(body).filter(
      (key) => allowedPasskeyKeys.indexOf(key) === -1
    );
    if (unknownPasskey.length > 0) {
      throw new ApiError(
        'INVALID_REQUEST',
        'Unknown field(s): ' + unknownPasskey.join(', '),
        422
      );
    }
    if (
      Object.prototype.hasOwnProperty.call(body, 'stepUpToken') &&
      typeof body.stepUpToken !== 'string'
    ) {
      throw new ApiError('INVALID_REQUEST', 'stepUpToken must be a string', 422);
    }
    const vault = validateVaultPayload(body.vault);
    requireStepUp(ctx, session, body.stepUpToken);
    updateVaultAndRevokeOtherSessions(db, {
      userId: user.id,
      currentSessionId: session.id,
      vault,
    });
    return ok({ changed: true });
  }

  const allowed = ['currentPassword', 'newPassword', 'vault'];
  const unknown = Object.keys(body).filter((key) => allowed.indexOf(key) === -1);
  if (unknown.length > 0) {
    throw new ApiError('INVALID_REQUEST', 'Unknown field(s): ' + unknown.join(', '), 422);
  }
  if (typeof body.currentPassword !== 'string' || body.currentPassword === '') {
    throw new ApiError('INVALID_PASSWORD', 'Current password is required', 422);
  }
  const newPassword = validateNewPassword(body.newPassword, {
    email: account ? account.email : '',
  });
  const vault = validateVaultPayload(body.vault);

  const clientLimited = checkPasswordClientLimit(ctx);
  if (clientLimited) return clientLimited;

  const locked = checkPasswordAccountLock(ctx, user.id);
  if (locked) return locked;

  let valid = false;
  if (account) {
    try {
      valid = await verifyPassword(body.currentPassword, account.password_hash);
    } catch {
      valid = false;
    }
  }
  if (!valid) {
    recordFailedPasswordAttempt(ctx, user.id);
    throw new ApiError('INVALID_PASSWORD', 'Current password is incorrect', 401);
  }
  recordSuccessfulPasswordAttempt(ctx, user.id);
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
export async function deleteAccount(req, ctx) {
  const { db, user, session, trustProxy } = ctx;
  const body = await readJson(req);
  if (!isPlainObject(body)) {
    throw new ApiError('INVALID_REQUEST', 'Request body must be a JSON object', 422);
  }
  const account = db.query('SELECT id, password_hash FROM users WHERE id = ?').get(user.id);

  if (account && isPasskeyAccount(db, account)) {
    const unknownPasskey = Object.keys(body).filter((key) => key !== 'stepUpToken');
    if (unknownPasskey.length > 0) {
      throw new ApiError(
        'INVALID_REQUEST',
        'Unknown field(s): ' + unknownPasskey.join(', '),
        422
      );
    }
    if (
      Object.prototype.hasOwnProperty.call(body, 'stepUpToken') &&
      typeof body.stepUpToken !== 'string'
    ) {
      throw new ApiError('INVALID_REQUEST', 'stepUpToken must be a string', 422);
    }
    requireStepUp(ctx, session, body.stepUpToken);
    deleteAccountData(db, user.id);
    if (ctx.stepUpStore) ctx.stepUpStore.clearUser(user.id);
    return new Response(null, {
      status: 204,
      headers: {
        'cache-control': 'no-store',
        'set-cookie': clearCookieHeader(isHttpsRequest(req, { trustProxy })),
      },
    });
  }

  const unknown = Object.keys(body).filter((key) => key !== 'password');
  if (unknown.length > 0) {
    throw new ApiError('INVALID_REQUEST', 'Unknown field(s): ' + unknown.join(', '), 422);
  }
  if (typeof body.password !== 'string' || body.password === '') {
    throw new ApiError('INVALID_PASSWORD', 'Password is required', 422);
  }

  const clientLimited = checkPasswordClientLimit(ctx);
  if (clientLimited) return clientLimited;

  const locked = checkPasswordAccountLock(ctx, user.id);
  if (locked) return locked;

  let valid = false;
  if (account) {
    try {
      valid = await verifyPassword(body.password, account.password_hash);
    } catch {
      valid = false;
    }
  }
  if (!valid) {
    recordFailedPasswordAttempt(ctx, user.id);
    throw new ApiError('INVALID_PASSWORD', 'Incorrect password', 401);
  }
  recordSuccessfulPasswordAttempt(ctx, user.id);

  deleteAccountData(db, user.id);
  return new Response(null, {
    status: 204,
    headers: {
      'cache-control': 'no-store',
      'set-cookie': clearCookieHeader(isHttpsRequest(req, { trustProxy })),
    },
  });
}
