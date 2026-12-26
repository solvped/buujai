/**
 * Shared password-attempt guards for password-verification routes (021):
 * in-memory per-client failed-auth limit, persistent account lockout and
 * success resets. Mutating helpers return nothing; checks return a ready
 * `429` Response or `null`.
 */
import { tooManyAttempts } from './http.js';
import {
  checkPasswordLock,
  recordPasswordFailure,
  resetPasswordFailures,
} from '../services/auth.js';

/**
 * @param {object} ctx
 * @returns {number}
 */
function nowOf(ctx) {
  return ctx && typeof ctx.now === 'function' ? ctx.now() : Date.now();
}

/**
 * Check the per-client failed password/reset limiter (20 failures / 15 min).
 * @param {object} ctx
 * @returns {Response|null}
 */
export function checkPasswordClientLimit(ctx) {
  if (!ctx || !ctx.authLimiter) return null;
  const result = ctx.authLimiter.check(ctx.clientKey);
  if (result && result.limited) {
    return tooManyAttempts(
      `Too many attempts. Try again in ${result.retryAfterSec} seconds.`,
      result.retryAfterSec
    );
  }
  return null;
}

/**
 * Check the persistent account lockout for an account row.
 * @param {object} ctx
 * @param {number} userId
 * @returns {Response|null}
 */
export function checkPasswordAccountLock(ctx, userId) {
  if (!ctx || !ctx.db || userId === undefined || userId === null) return null;
  const lock = checkPasswordLock(ctx.db, userId, nowOf(ctx));
  if (lock.locked) {
    return tooManyAttempts(
      `Too many failed password attempts. Try again in ${lock.retryAfterSec} seconds.`,
      lock.retryAfterSec
    );
  }
  return null;
}

/**
 * Record a failed password attempt (persistent when userId is known, plus the
 * in-memory client limiter).
 * @param {object} ctx
 * @param {number|null} userId
 */
export function recordFailedPasswordAttempt(ctx, userId) {
  if (!ctx) return;
  if (userId !== undefined && userId !== null) {
    recordPasswordFailure(ctx.db, userId, nowOf(ctx));
  }
  if (ctx.authLimiter) ctx.authLimiter.recordFailure(ctx.clientKey);
}

/**
 * Reset persistent and client failure state after a successful verification.
 * @param {object} ctx
 * @param {number|null} userId
 */
export function recordSuccessfulPasswordAttempt(ctx, userId) {
  if (!ctx) return;
  if (ctx.authLimiter) ctx.authLimiter.resetKey(ctx.clientKey);
  if (userId !== undefined && userId !== null) {
    resetPasswordFailures(ctx.db, userId);
  }
}
