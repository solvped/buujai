/**
 * Passkey management routes (023): list, register (options/verify), remove,
 * recovery-code regeneration and step-up confirmation (options/verify).
 */
import { ApiError } from '../lib/errors.js';
import { ok, readJson, tooManyAttempts } from '../lib/http.js';
import {
  hashPassword,
  isMigrationOwner,
  isPasskeyAccount,
  validateNewPassword,
  verifyPassword,
} from '../services/auth.js';
import {
  checkPasswordAccountLock,
  checkPasswordClientLimit,
  recordFailedPasswordAttempt,
  recordSuccessfulPasswordAttempt,
} from '../lib/password-attempts.js';
import { requireStepUp } from '../lib/step-up.js';
import { migrationRequired } from './vault.js';
import {
  consumeChallengeRow,
  createChallengeRow,
  deleteCredentialRow,
  ensureUserHandle,
  findCredentialById,
  findCredentialByRowId,
  insertRegisteredCredential,
  listCredentialViews,
  listCredentials,
  parsePasskeyId,
  recordCredentialUse,
  validatePasskeyName,
} from '../services/passkeys.js';
import { countUnusedRecoveryCodes, generateRecoveryCodes } from '../services/recovery-codes.js';
import {
  createAuthenticationOptions,
  createRegistrationOptions,
  resolveRpConfig,
  verifyAssertion,
  verifyRegistration,
} from '../services/webauthn.js';
import { resolveAuthMode } from '../services/auth.js';

/**
 * @param {object} ctx
 * @returns {number}
 */
function nowOf(ctx) {
  return ctx && typeof ctx.now === 'function' ? ctx.now() : Date.now();
}

/**
 * @param {unknown} body
 * @returns {boolean}
 */
function isPlainObject(body) {
  return body !== null && typeof body === 'object' && !Array.isArray(body);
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
 * Parse an optional `{ stepUpToken? }` body (no other keys).
 * @param {Request} req
 * @returns {Promise<{stepUpToken?: string}>}
 */
async function readStepUpBody(req) {
  const body = await readJson(req);
  if (!isPlainObject(body)) {
    throw new ApiError('INVALID_REQUEST', 'Request body must be a JSON object', 422);
  }
  const keys = Object.keys(body);
  for (const key of keys) {
    if (key !== 'stepUpToken') {
      throw new ApiError('INVALID_REQUEST', 'Unknown field(s): ' + key, 422);
    }
  }
  if (Object.prototype.hasOwnProperty.call(body, 'stepUpToken') && typeof body.stepUpToken !== 'string') {
    throw new ApiError('INVALID_REQUEST', 'stepUpToken must be a string', 422);
  }
  return { stepUpToken: body.stepUpToken };
}

/**
 * @param {Array<object>} credentials
 * @returns {string}
 */
function credentialSetFingerprint(credentials) {
  return credentials
    .map((row) => String(row.id))
    .sort((a, b) => Number(a) - Number(b))
    .join(',');
}

/**
 * @param {import('bun:sqlite').Database} db
 * @param {number} userId
 * @returns {object}
 */
function loadAccount(db, userId) {
  const account = db.query('SELECT * FROM users WHERE id = ?').get(userId);
  if (!account) throw new ApiError('UNAUTHENTICATED', 'Authentication required', 401);
  return account;
}

/**
 * Check the `passkey-register` failure scope and return a 429 response if
 * limited.
 * @param {object} ctx
 * @param {{userId: number, clientKey: string}} subject
 * @returns {Response|null}
 */
function checkRegisterLimit(ctx, subject) {
  if (!ctx.scopedLimits) return null;
  const limited = ctx.scopedLimits.check('passkey-register', subject);
  if (limited.limited) return scopedLimitResponse(limited);
  return null;
}

/**
 * `GET /api/passkeys` (authenticated) — list credentials without exposing
 * public keys/credential ids, plus remaining recovery codes and auth mode.
 * @param {Request} req
 * @param {{db: import('bun:sqlite').Database, user: {id: number}}} ctx
 * @returns {Promise<Response>}
 */
export async function list(req, { db, user }) {
  const items = listCredentialViews(db, user.id);
  return ok({
    items,
    total: items.length,
    authMode: resolveAuthMode(db, user.id),
    recoveryCodesRemaining: countUnusedRecoveryCodes(db, user.id),
  });
}

/**
 * `POST /api/passkeys/register/options` (authenticated) — issue registration
 * options. Passkey accounts require step-up; legacy password accounts verify
 * `currentPassword`.
 * @param {Request} req
 * @param {object} ctx
 * @returns {Promise<Response>}
 */
export async function registerOptions(req, ctx) {
  const { db, user, session } = ctx;
  const body = await readJson(req);
  if (!isPlainObject(body)) {
    throw new ApiError('INVALID_REQUEST', 'Request body must be a JSON object', 422);
  }
  const account = loadAccount(db, user.id);
  if (migrationRequired(db) && isMigrationOwner(db, user.id)) {
    throw new ApiError(
      'MIGRATION_REQUIRED',
      'Legacy data migration must be completed before adding a passkey.',
      409
    );
  }
  const passkeyMode = isPasskeyAccount(db, account);
  const keys = Object.keys(body);
  const subject = { userId: account.id, clientKey: ctx.clientKey };
  const registerLimited = checkRegisterLimit(ctx, subject);
  if (registerLimited) return registerLimited;

  if (passkeyMode) {
    if (keys.includes('currentPassword')) {
      throw new ApiError('PASSKEY_REQUIRED', 'Sign in with your passkey or a recovery code.', 409);
    }
    if (keys.some((key) => key !== 'stepUpToken')) {
      throw new ApiError(
        'INVALID_REQUEST',
        'Unknown field(s): ' + keys.filter((key) => key !== 'stepUpToken').join(', '),
        422
      );
    }
    if (Object.prototype.hasOwnProperty.call(body, 'stepUpToken') && typeof body.stepUpToken !== 'string') {
      throw new ApiError('INVALID_REQUEST', 'stepUpToken must be a string', 422);
    }
    requireStepUp(ctx, session, body.stepUpToken);
  } else {
    if (keys.length !== 1 || keys[0] !== 'currentPassword') {
      throw new ApiError('INVALID_REQUEST', 'Request must contain only currentPassword', 422);
    }
    if (typeof body.currentPassword !== 'string' || body.currentPassword === '') {
      throw new ApiError('INVALID_REQUEST', 'Current password is required', 422);
    }
    const clientLimited = checkPasswordClientLimit(ctx);
    if (clientLimited) return clientLimited;
    const locked = checkPasswordAccountLock(ctx, account.id);
    if (locked) return locked;
    let valid = false;
    try {
      valid = await verifyPassword(body.currentPassword, account.password_hash);
    } catch {
      valid = false;
    }
    if (!valid) {
      recordFailedPasswordAttempt(ctx, account.id);
      if (ctx.scopedLimits) ctx.scopedLimits.recordFailure('passkey-register', subject);
      throw new ApiError('INVALID_PASSWORD', 'Current password is incorrect', 401);
    }
    recordSuccessfulPasswordAttempt(ctx, account.id);
    if (ctx.scopedLimits) ctx.scopedLimits.reset('passkey-register', { userId: account.id, client: false });
  }

  if (ctx.scopedLimits) {
    const issueSubject = { clientKey: ctx.clientKey };
    const issueLimited = ctx.scopedLimits.check('challenge-issue', issueSubject);
    if (issueLimited.limited) return scopedLimitResponse(issueLimited);
    ctx.scopedLimits.recordFailure('challenge-issue', issueSubject);
  }
  const handle = ensureUserHandle(db, account);
  const rp = resolveRpConfig(req, ctx.url, { trustProxy: ctx.trustProxy });
  const credentials = listCredentials(db, account.id);
  const challenge = createChallengeRow(db, {
    purpose: 'register',
    userId: account.id,
    nowMs: nowOf(ctx),
  });
  const publicKey = createRegistrationOptions({
    rp: { id: rp.rpId, name: rp.rpName },
    user: { id: handle, name: account.email },
    challenge: challenge.challenge,
    excludeCredentials: credentials,
  });
  return ok({ challengeId: challenge.id, publicKey });
}

/**
 * `POST /api/passkeys/register/verify` (authenticated) — verify the
 * registration response and store the credential.
 * @param {Request} req
 * @param {object} ctx
 * @returns {Promise<Response>}
 */
export async function registerVerify(req, ctx) {
  const { db, user, session, trustProxy } = ctx;
  const body = await readJson(req);
  if (!isPlainObject(body)) {
    throw new ApiError('INVALID_REQUEST', 'Request body must be a JSON object', 422);
  }
  const keys = Object.keys(body);
  if (
    keys.length !== 3 ||
    !keys.includes('challengeId') ||
    !keys.includes('response') ||
    !keys.includes('name') ||
    typeof body.challengeId !== 'string' ||
    !isPlainObject(body.response)
  ) {
    throw new ApiError('INVALID_REQUEST', 'Request must contain challengeId, response and name', 422);
  }
  const account = loadAccount(db, user.id);
  if (migrationRequired(db) && isMigrationOwner(db, user.id)) {
    throw new ApiError(
      'MIGRATION_REQUIRED',
      'Legacy data migration must be completed before adding a passkey.',
      409
    );
  }
  const name = validatePasskeyName(body.name);
  const subject = { userId: account.id, clientKey: ctx.clientKey };
  const registerLimited = checkRegisterLimit(ctx, subject);
  if (registerLimited) return registerLimited;
  const nowMs = nowOf(ctx);
  const challenge = consumeChallengeRow(db, {
    challengeId: body.challengeId,
    purpose: 'register',
    userId: account.id,
    nowMs,
  });
  const rp = resolveRpConfig(req, ctx.url, { trustProxy });
  let verified;
  try {
    verified = verifyRegistration({
      response: body.response,
      expectedChallenge: challenge.challenge,
      expectedOrigin: rp.origin,
      rpId: rp.rpId,
    });
  } catch {
    if (ctx.scopedLimits) ctx.scopedLimits.recordFailure('passkey-register', subject);
    throw new ApiError('REGISTRATION_FAILED', 'Could not register that passkey.', 422);
  }
  const result = insertRegisteredCredential(db, {
    userId: account.id,
    currentSessionId: session.id,
    name,
    verified,
    nowIso: new Date(nowMs).toISOString(),
  });
  if (ctx.scopedLimits) ctx.scopedLimits.reset('passkey-register', { userId: account.id, client: false });
  const payload = {
    credential: result.credential,
    authMode: 'passkey',
  };
  if (result.recoveryCodes) payload.recoveryCodes = result.recoveryCodes;
  return ok(payload);
}

/**
 * `DELETE /api/passkeys/:id` (authenticated, step-up) — remove a passkey. With
 * more than one credential this is a simple step-up delete; removing the last
 * credential switches the account back to email/password sign-in using the
 * supplied vault password as the new account password.
 * @param {Request} req
 * @param {object} ctx
 * @returns {Promise<Response>}
 */
export async function remove(req, ctx) {
  const { db, user, session } = ctx;
  const id = parsePasskeyId(ctx.params && ctx.params.id);
  const rawBody = await readJson(req);
  if (!isPlainObject(rawBody)) {
    throw new ApiError('INVALID_REQUEST', 'Request body must be a JSON object', 422);
  }
  const account = loadAccount(db, user.id);
  if (!isPasskeyAccount(db, account)) {
    throw new ApiError('PASSKEY_REQUIRED', 'Sign in with your passkey or a recovery code.', 409);
  }
  const credential = findCredentialByRowId(db, account.id, id);
  if (!credential) {
    throw new ApiError('PASSKEY_NOT_FOUND', 'Passkey not found', 404);
  }
  const credentials = listCredentials(db, account.id);
  const fingerprint = credentialSetFingerprint(credentials);
  const last = credentials.length === 1;
  const keys = Object.keys(rawBody);

  if (last) {
    const unknown = keys.filter((key) => key !== 'newPassword' && key !== 'stepUpToken');
    if (unknown.length > 0) {
      throw new ApiError('INVALID_REQUEST', 'Unknown field(s): ' + unknown.join(', '), 422);
    }
    if (
      !Object.prototype.hasOwnProperty.call(rawBody, 'newPassword') ||
      typeof rawBody.newPassword !== 'string' ||
      rawBody.newPassword === ''
    ) {
      throw new ApiError(
        'INVALID_REQUEST',
        'newPassword is required to remove the last passkey.',
        422
      );
    }
    if (
      Object.prototype.hasOwnProperty.call(rawBody, 'stepUpToken') &&
      typeof rawBody.stepUpToken !== 'string'
    ) {
      throw new ApiError('INVALID_REQUEST', 'stepUpToken must be a string', 422);
    }
    const newPassword = validateNewPassword(rawBody.newPassword, { email: account.email });
    requireStepUp(ctx, session, rawBody.stepUpToken);
    const passwordHash = await hashPassword(newPassword);
    return db.transaction(() => {
      const current = listCredentials(db, account.id);
      if (credentialSetFingerprint(current) !== fingerprint) {
        throw new ApiError('PASSKEY_CONFLICT', 'Passkeys changed. Refresh and try again.', 409);
      }
      db.query('DELETE FROM recovery_codes WHERE user_id = ?').run(account.id);
      deleteCredentialRow(db, account.id, id);
      db.query(
        'UPDATE users SET password_hash = ?, failed_login_attempts = 0, locked_until = NULL WHERE id = ?'
      ).run(passwordHash, account.id);
      db.query('DELETE FROM sessions WHERE user_id = ? AND id <> ?').run(account.id, session.id);
      return ok({ id, deleted: true, authMode: 'password' });
    })();
  }

  if (keys.includes('newPassword')) {
    throw new ApiError('INVALID_REQUEST', 'newPassword is not allowed when removing a passkey from a multi-passkey account.', 422);
  }
  for (const key of keys) {
    if (key !== 'stepUpToken') {
      throw new ApiError('INVALID_REQUEST', 'Unknown field(s): ' + key, 422);
    }
  }
  if (
    Object.prototype.hasOwnProperty.call(rawBody, 'stepUpToken') &&
    typeof rawBody.stepUpToken !== 'string'
  ) {
    throw new ApiError('INVALID_REQUEST', 'stepUpToken must be a string', 422);
  }
  requireStepUp(ctx, session, rawBody.stepUpToken);
  db.transaction(() => {
    const current = listCredentials(db, account.id);
    if (credentialSetFingerprint(current) !== fingerprint) {
      throw new ApiError('PASSKEY_CONFLICT', 'Passkeys changed. Refresh and try again.', 409);
    }
    deleteCredentialRow(db, account.id, id);
  })();
  return ok({ id, deleted: true, authMode: 'passkey' });
}

/**
 * `POST /api/passkeys/recovery-codes/regenerate` (authenticated, step-up) —
 * invalidate old unused codes and return 10 new ones.
 * @param {Request} req
 * @param {object} ctx
 * @returns {Promise<Response>}
 */
export async function regenerateRecoveryCodes(req, ctx) {
  const { db, user, session } = ctx;
  const body = await readStepUpBody(req);
  const account = loadAccount(db, user.id);
  if (!isPasskeyAccount(db, account)) {
    throw new ApiError('PASSKEY_REQUIRED', 'Sign in with your passkey or a recovery code.', 409);
  }
  requireStepUp(ctx, session, body.stepUpToken);
  const recoveryCodes = db.transaction(() => generateRecoveryCodes(db, account.id))();
  return ok({ recoveryCodes });
}

/**
 * `POST /api/passkeys/step-up/options` (authenticated) — issue a fresh passkey
 * assertion challenge for step-up confirmation.
 * @param {Request} req
 * @param {object} ctx
 * @returns {Promise<Response>}
 */
export async function stepUpOptions(req, ctx) {
  const { db, user } = ctx;
  const body = await readJson(req);
  if (!isPlainObject(body)) {
    throw new ApiError('INVALID_REQUEST', 'Request body must be a JSON object', 422);
  }
  if (Object.keys(body).length > 0) {
    throw new ApiError('INVALID_REQUEST', 'Request must be empty', 422);
  }
  const account = loadAccount(db, user.id);
  if (!isPasskeyAccount(db, account)) {
    throw new ApiError('PASSKEY_REQUIRED', 'Sign in with your passkey or a recovery code.', 409);
  }
  if (ctx.scopedLimits) {
    const issueSubject = { clientKey: ctx.clientKey };
    const issueLimited = ctx.scopedLimits.check('challenge-issue', issueSubject);
    if (issueLimited.limited) return scopedLimitResponse(issueLimited);
    ctx.scopedLimits.recordFailure('challenge-issue', issueSubject);
  }
  const credentials = listCredentials(db, account.id);
  const rp = resolveRpConfig(req, ctx.url, { trustProxy: ctx.trustProxy });
  const challenge = createChallengeRow(db, {
    purpose: 'step_up',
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
 * `POST /api/passkeys/step-up/verify` (authenticated) — verify the step-up
 * assertion and issue a one-time step-up token bound to the current session.
 * @param {Request} req
 * @param {object} ctx
 * @returns {Promise<Response>}
 */
export async function stepUpVerify(req, ctx) {
  const { db, user, session, trustProxy } = ctx;
  const account = loadAccount(db, user.id);
  if (!isPasskeyAccount(db, account)) {
    throw new ApiError('PASSKEY_REQUIRED', 'Sign in with your passkey or a recovery code.', 409);
  }
  const body = await readJson(req);
  if (!isPlainObject(body)) {
    throw new ApiError('INVALID_REQUEST', 'Request body must be a JSON object', 422);
  }
  const keys = Object.keys(body);
  if (
    keys.length !== 2 ||
    !keys.includes('challengeId') ||
    !keys.includes('response') ||
    typeof body.challengeId !== 'string' ||
    !isPlainObject(body.response)
  ) {
    throw new ApiError('INVALID_REQUEST', 'Request must contain challengeId and response', 422);
  }
  const subject = { userId: account.id, clientKey: ctx.clientKey };
  if (ctx.scopedLimits) {
    const limited = ctx.scopedLimits.check('step-up', subject);
    if (limited.limited) return scopedLimitResponse(limited);
  }
  const nowMs = nowOf(ctx);
  const challenge = consumeChallengeRow(db, {
    challengeId: body.challengeId,
    purpose: 'step_up',
    userId: account.id,
    nowMs,
  });
  const rp = resolveRpConfig(req, ctx.url, { trustProxy });
  const credentialId = typeof body.response.id === 'string' ? body.response.id : '';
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
    if (ctx.scopedLimits) ctx.scopedLimits.recordFailure('step-up', subject);
    throw new ApiError('PASSKEY_VERIFICATION_FAILED', 'Could not verify that passkey.', 401);
  }
  recordCredentialUse(db, credential.id, {
    signCount: verified.signCount,
    backedUp: verified.backedUp,
    nowIso: new Date(nowMs).toISOString(),
  });
  if (ctx.scopedLimits) ctx.scopedLimits.reset('step-up', { userId: account.id, client: false });
  const stepUpToken = ctx.stepUpStore.issue({ userId: account.id, sessionId: session.id });
  return ok({ valid: true, stepUpToken });
}
