import { ApiError } from '../lib/errors.js';
import { ok, readJson, tooManyAttempts } from '../lib/http.js';
import { APP_VERSION } from '../lib/version.js';
import {
  normalizeEmail,
  validateEmail,
  validateNewPassword,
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
  resolveAuthMode,
  findUserByEmail,
  findUserById,
  isMigrationRequiredForUser,
  isPasskeyAccount,
} from '../services/auth.js';
import { findInviteByCode } from '../services/accounts.js';
import {
  checkPasswordAccountLock,
  checkPasswordClientLimit,
  recordFailedPasswordAttempt,
  recordSuccessfulPasswordAttempt,
} from '../lib/password-attempts.js';
import {
  createChallengeRow,
  consumeChallengeRow,
  deleteExpiredChallenges,
  findCredentialById,
  listCredentials,
  peekChallengeRow,
  recordCredentialUse,
} from '../services/passkeys.js';
import {
  consumeRecoveryCodeRow,
  lookupRecoveryCode,
  verifyRecoveryCodeSecret,
} from '../services/recovery-codes.js';
import {
  createAuthenticationOptions,
  resolveRpConfig,
  verifyAssertion,
} from '../services/webauthn.js';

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
 * @param {number} userId
 * @returns {boolean}
 */
function vaultExists(db, userId) {
  const table = db
    .query("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'data_vault'")
    .get();
  if (!table) return false;
  return !!db.query('SELECT 1 FROM data_vault WHERE user_id = ?').get(userId);
}

/**
 * @param {import('bun:sqlite').Database} db
 * @param {number} userId
 * @returns {boolean}
 */
function migrationRequiredFor(db, userId) {
  return isMigrationRequiredForUser(db, userId);
}

/**
 * Validate that an invite token is currently usable (exists, not revoked/used
 * and not expired).
 * @param {object|null} invite
 * @param {string} nowIso
 * @returns {object}
 */
function assertInviteUsable(invite, nowIso) {
  if (!invite || invite.revoked_at) {
    throw new ApiError('INVITE_INVALID', 'Invite is invalid or has been revoked.', 403);
  }
  if (invite.used_at) {
    throw new ApiError('INVITE_USED', 'This invite has already been used.', 409);
  }
  if (invite.expires_at <= nowIso) {
    throw new ApiError('INVITE_EXPIRED', 'This invite has expired.', 410);
  }
  return invite;
}

/**
 * @param {import('bun:sqlite').Database} db
 * @param {string} email
 */
function assertEmailAvailable(db, email) {
  const existing = db.query('SELECT id FROM users WHERE email = ?').get(email);
  if (existing) {
    throw new ApiError('EMAIL_IN_USE', 'An account with this email already exists.', 409);
  }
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
  if (session && !session.revoked) {
    const userId = session.user.id;
    return ok({
      authenticated: true,
      forgotten: false,
      setupRequired,
      user: session.user,
      expiresAt: session.expiresAt,
      idleTimeoutMinutes: getAccountIdleTimeout(db, userId),
      authMode: resolveAuthMode(db, userId),
      vaultExists: vaultExists(db, userId),
      migrationRequired: migrationRequiredFor(db, userId),
      version: APP_VERSION,
    });
  }
  return ok({
    authenticated: false,
    forgotten: !!(session && session.revoked && session.forgotten),
    setupRequired,
    user: null,
    expiresAt: null,
    idleTimeoutMinutes: DEFAULT_IDLE_TIMEOUT_MINUTES,
    authMode: null,
    vaultExists: false,
    migrationRequired: false,
    version: APP_VERSION,
  });
}

/**
 * `POST /api/session/setup` (public, invite-only) — redeem a single-use
 * email-bound invite to create an account, backfill first-account legacy
 * transactions and open a session.
 * @param {Request} req
 * @param {{db: import('bun:sqlite').Database}} ctx
 * @returns {Promise<Response>}
 */
export async function setup(req, { db, trustProxy }) {
  const body = await readJson(req, { requireObject: true });
  const email = validateEmail(body.email);
  const password = validateNewPassword(body.password, { email });
  if (
    typeof body.invite !== 'string' ||
    body.invite.trim() === '' ||
    body.invite.trim().length > 512
  ) {
    throw new ApiError('INVITE_REQUIRED', 'An invite code is required', 422);
  }
  const inviteToken = body.invite.trim();
  const userAgent = resolveRequestUserAgent(req, body);

  const nowIso = new Date().toISOString();
  let invite = findInviteByCode(db, inviteToken);
  assertInviteUsable(invite, nowIso);
  if (invite.email !== email) {
    throw new ApiError('INVITE_EMAIL_MISMATCH', 'This invite was issued for a different email.', 409);
  }
  assertEmailAvailable(db, email);

  const passwordHash = await hashPassword(password);
  const secure = isHttpsRequest(req, { trustProxy });

  const result = db.transaction(() => {
    const now = new Date().toISOString();
    const freshInvite = db.query('SELECT * FROM invites WHERE id = ?').get(invite.id);
    assertInviteUsable(freshInvite, now);
    if (freshInvite.email !== email) {
      throw new ApiError('INVITE_EMAIL_MISMATCH', 'This invite was issued for a different email.', 409);
    }
    assertEmailAvailable(db, email);
    const firstUser = userCount(db) === 0;
    const inserted = db
      .query(
        "INSERT INTO users (email, password_hash, created_at, status, last_active_at) VALUES (?, ?, ?, 'active', ?)"
      )
      .run(email, passwordHash, now, now);
    const userId = Number(inserted.lastInsertRowid);
    const marked = db
      .query('UPDATE invites SET used_at = ?, used_by_user_id = ? WHERE id = ? AND used_at IS NULL')
      .run(now, userId, invite.id);
    if (!marked || marked.changes !== 1) {
      throw new ApiError('INVITE_USED', 'This invite has already been used.', 409);
    }
    if (firstUser) {
      const legacyTransactions = db
        .query("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'transactions'")
        .get();
      if (legacyTransactions) {
        db.query('UPDATE transactions SET user_id = ? WHERE user_id IS NULL').run(userId);
      }
    }
    const session = createSession(db, userId, userAgent);
    return { userId, createdAt: now, session };
  })();

  const user = { id: result.userId, email, createdAt: result.createdAt };
  const created = findUserById(db, result.userId);
  const idleTimeoutMinutes =
    created && created.idle_timeout_minutes !== undefined
      ? created.idle_timeout_minutes
      : DEFAULT_IDLE_TIMEOUT_MINUTES;
  return jsonWithCookie(
    {
      user,
      expiresAt: result.session.expiresAt,
      idleTimeoutMinutes,
      authMode: 'password',
    },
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
export async function login(req, ctx) {
  const { db, trustProxy } = ctx;
  const body = await readJson(req, { requireObject: true });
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

  if (user && isPasskeyAccount(db, user)) {
    throw new ApiError(
      'PASSKEY_REQUIRED',
      'Sign in with your passkey or a recovery code.',
      409
    );
  }

  const clientLimited = checkPasswordClientLimit(ctx);
  if (clientLimited) return clientLimited;

  const invalid = () => new ApiError('INVALID_CREDENTIALS', 'Invalid email or password', 401);

  if (!user) {
    await verifyUnknownPassword(passwordRaw);
    recordFailedPasswordAttempt(ctx, null);
    throw invalid();
  }

  const locked = checkPasswordAccountLock(ctx, user.id);
  if (locked) return locked;

  let okPassword = false;
  try {
    okPassword = await verifyPassword(passwordRaw, user.password_hash);
  } catch {
    okPassword = false;
  }
  if (!okPassword) {
    recordFailedPasswordAttempt(ctx, user.id);
    throw invalid();
  }
  recordSuccessfulPasswordAttempt(ctx, user.id);
  if (user.status === 'suspended') {
    throw new ApiError('ACCOUNT_SUSPENDED', 'This account has been suspended.', 403);
  }

  const secure = isHttpsRequest(req, { trustProxy });
  const session = createSession(db, user.id, userAgent);
  const idleTimeoutMinutes = user.idle_timeout_minutes === undefined
    ? DEFAULT_IDLE_TIMEOUT_MINUTES
    : user.idle_timeout_minutes;
  return jsonWithCookie(
    {
      user: { id: user.id, email: user.email, createdAt: user.created_at },
      expiresAt: session.expiresAt,
      idleTimeoutMinutes,
      authMode: 'password',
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
export async function verify(req, ctx) {
  const { db, user } = ctx;
  const account = db.query('SELECT id, password_hash FROM users WHERE id = ?').get(user.id);
  if (account && isPasskeyAccount(db, account)) {
    throw new ApiError(
      'PASSKEY_REQUIRED',
      'Sign in with your passkey or a recovery code.',
      409
    );
  }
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
  return ok({ valid: true });
}

/**
 * @param {object} ctx
 * @returns {number}
 */
function nowOf(ctx) {
  return ctx && typeof ctx.now === 'function' ? ctx.now() : Date.now();
}

/**
 * @param {{limited: boolean, retryAfterSec: number}} result
 * @returns {Response}
 */
function scopedLimitResponse(result) {
  return tooManyAttempts(
    `Too many attempts. Try again in ${result.retryAfterSec} seconds.`,
    result.retryAfterSec
  );
}

/**
 * @param {string} message
 * @returns {ApiError}
 */
function passkeyVerificationError(message) {
  return new ApiError('PASSKEY_VERIFICATION_FAILED', message || 'Could not verify that passkey.', 401);
}

/**
 * `POST /api/session/passkey/options` (public) — create a login challenge and
 * WebAuthn authentication options for the account identified by email.
 * @param {Request} req
 * @param {object} ctx
 * @returns {Promise<Response>}
 */
export async function passkeyOptions(req, ctx) {
  const { db } = ctx;
  const body = await readJson(req);
  if (body === null || typeof body !== 'object' || Array.isArray(body)) {
    throw new ApiError('INVALID_REQUEST', 'Request body must be a JSON object', 422);
  }
  const keys = Object.keys(body);
  if (keys.some((key) => key !== 'email')) {
    throw new ApiError('INVALID_REQUEST', 'Request must contain only email', 422);
  }
  const email = validateEmail(body.email);
  const account = findUserByEmail(db, email);
  if (!account) {
    throw new ApiError(
      'PASSKEY_NOT_CONFIGURED',
      'No passkey is configured for this account.',
      409
    );
  }
  if (account.status === 'suspended') {
    throw new ApiError('ACCOUNT_SUSPENDED', 'This account has been suspended.', 403);
  }
  const credentials = listCredentials(db, account.id);
  if (credentials.length === 0) {
    throw new ApiError(
      'PASSKEY_NOT_CONFIGURED',
      'No passkey is configured for this account.',
      409
    );
  }
  if (ctx.scopedLimits) {
    const subject = { clientKey: ctx.clientKey };
    const limited = ctx.scopedLimits.check('challenge-issue', subject);
    if (limited.limited) return scopedLimitResponse(limited);
    ctx.scopedLimits.recordFailure('challenge-issue', subject);
  }
  const rp = resolveRpConfig(req, ctx.url, { trustProxy: ctx.trustProxy });
  const challenge = createChallengeRow(db, {
    purpose: 'login',
    userId: account.id,
    nowMs: nowOf(ctx),
  });
  const publicKey = createAuthenticationOptions({
    rpId: rp.rpId,
    challenge: challenge.challenge,
    allowCredentials: credentials,
  });
  return ok({ challengeId: challenge.id, publicKey });
}

/**
 * `POST /api/session/passkey/verify` (public) — verify a passkey assertion and
 * create a session (`recovery_login = 0`).
 * @param {Request} req
 * @param {object} ctx
 * @returns {Promise<Response>}
 */
export async function passkeyVerify(req, ctx) {
  const { db, trustProxy } = ctx;
  const body = await readJson(req);
  if (body === null || typeof body !== 'object' || Array.isArray(body)) {
    throw new ApiError('INVALID_REQUEST', 'Request body must be a JSON object', 422);
  }
  const keys = Object.keys(body);
  if (keys.length !== 2 || !keys.includes('challengeId') || !keys.includes('response')) {
    throw new ApiError('INVALID_REQUEST', 'Request must contain challengeId and response', 422);
  }
  if (typeof body.challengeId !== 'string' || !body.response || typeof body.response !== 'object' || Array.isArray(body.response)) {
    throw new ApiError('INVALID_REQUEST', 'Request must contain challengeId and response', 422);
  }
  const peeked = peekChallengeRow(db, {
    challengeId: body.challengeId,
    purpose: 'login',
  });
  const account = findUserById(db, peeked.user_id);
  if (!account) {
    throw new ApiError('CHALLENGE_INVALID', 'Challenge is invalid or expired.', 422);
  }
  if (account.status === 'suspended') {
    throw new ApiError('ACCOUNT_SUSPENDED', 'This account has been suspended.', 403);
  }
  if (listCredentials(db, account.id).length === 0) {
    throw new ApiError(
      'PASSKEY_NOT_CONFIGURED',
      'No passkey is configured for this account.',
      409
    );
  }
  const subject = { userId: account.id, clientKey: ctx.clientKey };
  if (ctx.scopedLimits) {
    const limited = ctx.scopedLimits.check('passkey-login', subject);
    if (limited.limited) return scopedLimitResponse(limited);
  }
  const nowMs = nowOf(ctx);
  const challenge = consumeChallengeRow(db, {
    challengeId: body.challengeId,
    purpose: 'login',
    userId: account.id,
    nowMs,
  });
  const rp = resolveRpConfig(req, ctx.url, { trustProxy });
  const credentialId = body.response && typeof body.response.id === 'string' ? body.response.id : '';
  const credential = credentialId ? findCredentialById(db, account.id, credentialId) : null;
  let verified;
  try {
    if (!credential) throw new Error('Unknown credential');
    verified = verifyAssertion({
      response: body.response,
      expectedChallenge: challenge.challenge,
      expectedOrigin: rp.origin,
      rpId: rp.rpId,
      credential,
      expectedUserHandle: account.webauthn_user_handle || null,
    });
  } catch {
    if (ctx.scopedLimits) ctx.scopedLimits.recordFailure('passkey-login', subject);
    throw passkeyVerificationError();
  }
  recordCredentialUse(db, credential.id, {
    signCount: verified.signCount,
    backedUp: verified.backedUp,
    nowIso: new Date(nowMs).toISOString(),
  });
  if (ctx.scopedLimits) ctx.scopedLimits.reset('passkey-login', { userId: account.id, client: false });
  const secure = isHttpsRequest(req, { trustProxy });
  const session = createSession(
    db,
    account.id,
    resolveUserAgent('', req.headers.get('user-agent')),
    { recoveryLogin: false }
  );
  const idleTimeoutMinutes =
    account.idle_timeout_minutes === undefined
      ? DEFAULT_IDLE_TIMEOUT_MINUTES
      : account.idle_timeout_minutes;
  return jsonWithCookie(
    {
      user: { id: account.id, email: account.email, createdAt: account.created_at },
      expiresAt: session.expiresAt,
      idleTimeoutMinutes,
      authMode: 'passkey',
    },
    cookieHeader(session.token, { secure }),
    200
  );
}

/**
 * `POST /api/session/recovery/login` (public) — consume one recovery code and
 * create a recovery-login session. The code identifies its account globally by
 * its `code_id`; no email is required.
 * @param {Request} req
 * @param {object} ctx
 * @returns {Promise<Response>}
 */
export async function recoveryLogin(req, ctx) {
  const { db, trustProxy } = ctx;
  const body = await readJson(req);
  if (body === null || typeof body !== 'object' || Array.isArray(body)) {
    throw new ApiError('INVALID_RECOVERY_CODE', 'Recovery code is required', 422);
  }
  const keys = Object.keys(body);
  if (keys.length !== 1 || keys[0] !== 'code' || typeof body.code !== 'string') {
    throw new ApiError('INVALID_RECOVERY_CODE', 'Recovery code is required', 422);
  }
  const candidate = lookupRecoveryCode(db, body.code);
  const userId = candidate && candidate.row ? candidate.row.user_id : null;
  const subject = { userId, clientKey: ctx.clientKey };
  if (ctx.scopedLimits) {
    const limited = ctx.scopedLimits.check('recovery-login', subject);
    if (limited.limited) return scopedLimitResponse(limited);
  }
  const invalid = () => {
    if (ctx.scopedLimits) ctx.scopedLimits.recordFailure('recovery-login', subject);
    return new ApiError('INVALID_RECOVERY_CODE', 'Invalid or already used recovery code.', 401);
  };
  if (!candidate || !verifyRecoveryCodeSecret(candidate)) {
    throw invalid();
  }
  const account = findUserById(db, candidate.row.user_id);
  if (!account) throw invalid();
  if (account.status === 'suspended') {
    throw new ApiError('ACCOUNT_SUSPENDED', 'This account has been suspended.', 403);
  }
  if (listCredentials(db, account.id).length === 0) {
    throw new ApiError(
      'PASSKEY_NOT_CONFIGURED',
      'No passkey is configured for this account.',
      409
    );
  }
  const nowMs = nowOf(ctx);
  const nowIso = new Date(nowMs).toISOString();
  const consumed = consumeRecoveryCodeRow(db, candidate.row.id, account.id, nowIso);
  if (!consumed.ok) {
    throw invalid();
  }
  if (ctx.scopedLimits) ctx.scopedLimits.reset('recovery-login', { userId: account.id, client: false });
  const secure = isHttpsRequest(req, { trustProxy });
  const session = createSession(
    db,
    account.id,
    resolveUserAgent('', req.headers.get('user-agent')),
    { recoveryLogin: true }
  );
  const idleTimeoutMinutes =
    account.idle_timeout_minutes === undefined
      ? DEFAULT_IDLE_TIMEOUT_MINUTES
      : account.idle_timeout_minutes;
  return jsonWithCookie(
    {
      user: { id: account.id, email: account.email, createdAt: account.created_at },
      expiresAt: session.expiresAt,
      idleTimeoutMinutes,
      authMode: 'passkey',
      recoveryCodeUsed: true,
      recoveryCodesRemaining: consumed.remaining,
    },
    cookieHeader(session.token, { secure }),
    200
  );
}

/**
 * `POST /api/session/activity` (authenticated) — record user activity for the
 * current session unconditionally (bypasses the 60 s lazy throttle) without
 * extending `expires_at`.
 * @param {Request} req
 * @param {{db: import('bun:sqlite').Database, session: {id: number}}} ctx
 * @returns {Promise<Response>}
 */
export async function activity(req, { db, session, user }) {
  const lastSeenAt = touchSessionActivity(db, session.id, user.id);
  return ok({ lastSeenAt });
}

/**
 * `POST /api/session/logout` (public, idempotent) — delete the current session.
 * @param {Request} req
 * @param {{db: import('bun:sqlite').Database}} ctx
 * @returns {Promise<Response>}
 */
export async function logout(req, { db, trustProxy }) {
  const token = parseSessionCookie(req.headers.get('cookie'));
  if (token) deleteSession(db, token);
  const secure = isHttpsRequest(req, { trustProxy });
  return new Response(null, {
    status: 204,
    headers: { 'cache-control': 'no-store', 'set-cookie': clearCookieHeader(secure) },
  });
}
