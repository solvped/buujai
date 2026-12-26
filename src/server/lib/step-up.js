/**
 * In-memory passkey step-up grant store (023).
 *
 * One store per `createFetchHandler` instance: issued tokens are 32-char
 * lowercase hex, single-use, bound to user + session and expire after 5
 * minutes. A fresh recovery-code session (created within 10 minutes) also
 * satisfies `requireStepUp` without a token.
 */
import { ApiError } from './errors.js';

export const STEP_UP_TTL_MS = 300000;
export const STEP_UP_WINDOW_MS = 600000;
export const STEP_UP_MAX_TOKENS = 1000;

/**
 * @param {{ttlMs?: number, max?: number, now?: () => number}} [options]
 */
export function createStepUpStore(options = {}) {
  const ttlMs = Number.isFinite(options.ttlMs) ? options.ttlMs : STEP_UP_TTL_MS;
  const max = Number.isFinite(options.max) ? options.max : STEP_UP_MAX_TOKENS;
  const now = typeof options.now === 'function' ? options.now : () => Date.now();
  /** @type {Map<string, {userId: number, sessionId: number, expiresAt: number}>} */
  const tokens = new Map();

  function prune(t) {
    for (const [key, entry] of tokens) {
      if (entry.expiresAt <= t) tokens.delete(key);
    }
  }

  /**
   * Issue a fresh single-use step-up token bound to user + session.
   * @param {{userId: number, sessionId: number}} grant
   * @returns {string} 32-char lowercase hex token
   */
  function issue(grant) {
    const t = now();
    prune(t);
    while (tokens.size >= max) {
      const oldest = tokens.keys().next().value;
      if (oldest === undefined) break;
      tokens.delete(oldest);
    }
    const bytes = new Uint8Array(16);
    crypto.getRandomValues(bytes);
    const token = Buffer.from(bytes).toString('hex');
    tokens.set(token, {
      userId: grant.userId,
      sessionId: grant.sessionId,
      expiresAt: t + ttlMs,
    });
    return token;
  }

  /**
   * Consume a token. Returns true only when it exists, is unexpired and matches
   * both user and session; every attempt for an existing token removes it.
   * @param {{token: string, userId: number, sessionId: number}} input
   * @returns {boolean}
   */
  function consume(input) {
    if (!input || typeof input.token !== 'string' || input.token === '') return false;
    const t = now();
    const entry = tokens.get(input.token);
    if (!entry) return false;
    tokens.delete(input.token);
    if (entry.expiresAt <= t) return false;
    if (entry.userId !== input.userId || entry.sessionId !== input.sessionId) return false;
    return true;
  }

  /** Remove all tokens for a user (account delete/reset/logout best effort). */
  function clearUser(userId) {
    for (const [key, entry] of tokens) {
      if (entry.userId === userId) tokens.delete(key);
    }
  }

  /** Remove all tokens bound to a session. */
  function clearSession(sessionId) {
    for (const [key, entry] of tokens) {
      if (entry.sessionId === sessionId) tokens.delete(key);
    }
  }

  function size() {
    prune(now());
    return tokens.size;
  }

  return { issue, consume, clearUser, clearSession, size };
}

/**
 * Check whether a recovery-code session is still inside the 10-minute step-up
 * window.
 * @param {{recoveryLogin?: boolean, createdAt?: string}|null|undefined} session
 * @param {number} [nowMs]
 * @returns {boolean}
 */
export function hasRecoveryStepUpGrant(session, nowMs = Date.now()) {
  if (!session || session.recoveryLogin !== true) return false;
  const createdMs = Date.parse(session.createdAt);
  if (!Number.isFinite(createdMs)) return false;
  return nowMs - createdMs <= STEP_UP_WINDOW_MS;
}

/**
 * Require a valid step-up confirmation for a passkey account action. Passes
 * when the session is a fresh recovery-code session (<= 10 minutes) or when
 * `token` is a valid unconsumed token bound to this user + session; otherwise
 * throws `403 STEP_UP_REQUIRED`.
 * @param {{stepUpStore: {consume: Function}, now?: () => number}} ctx
 * @param {{id: number, userId: number, createdAt: string, recoveryLogin?: boolean}} session
 * @param {unknown} token
 * @returns {{recovery: boolean, tokenUsed: boolean}}
 */
export function requireStepUp(ctx, session, token) {
  const nowMs = ctx && typeof ctx.now === 'function' ? ctx.now() : Date.now();
  if (hasRecoveryStepUpGrant(session, nowMs)) {
    return { recovery: true, tokenUsed: false };
  }
  if (
    ctx &&
    ctx.stepUpStore &&
    typeof token === 'string' &&
    ctx.stepUpStore.consume({
      token,
      userId: session.userId,
      sessionId: session.id,
    })
  ) {
    return { recovery: false, tokenUsed: true };
  }
  throw new ApiError('STEP_UP_REQUIRED', 'Confirm with your passkey to continue.', 403);
}
