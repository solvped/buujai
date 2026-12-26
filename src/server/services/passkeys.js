/**
 * Passkey credential/challenge persistence helpers (023).
 */
import { ApiError } from '../lib/errors.js';
import { CHALLENGE_TTL_MS, createChallenge } from './webauthn.js';
import { generateRecoveryCodes } from './recovery-codes.js';

export const PASSKEY_NAME_MAX_LENGTH = 80;
export const DEFAULT_PASSKEY_NAME = 'Passkey';

/**
 * Generate an opaque 32-lowercase-hex challenge id.
 * @returns {string}
 */
function generateChallengeId() {
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  return Buffer.from(bytes).toString('hex');
}

/**
 * Generate a base64url 16-byte WebAuthn user handle.
 * @returns {string}
 */
export function generateUserHandle() {
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  return Buffer.from(bytes).toString('base64url');
}

/**
 * Ensure a user has a persisted `webauthn_user_handle`.
 * @param {import('bun:sqlite').Database} db
 * @param {{id: number, webauthn_user_handle?: string|null}} user
 * @returns {string}
 */
export function ensureUserHandle(db, user) {
  if (user && typeof user.webauthn_user_handle === 'string' && user.webauthn_user_handle) {
    return user.webauthn_user_handle;
  }
  const handle = generateUserHandle();
  db.query('UPDATE users SET webauthn_user_handle = ? WHERE id = ?').run(handle, user.id);
  user.webauthn_user_handle = handle;
  return handle;
}

/**
 * Delete expired WebAuthn challenges (startup/lazy cleanup).
 * @param {import('bun:sqlite').Database} db
 * @param {number} [nowMs=Date.now()]
 * @returns {number}
 */
export function deleteExpiredChallenges(db, nowMs = Date.now()) {
  try {
    const nowIso = new Date(nowMs).toISOString();
    return db.query('DELETE FROM webauthn_challenges WHERE expires_at <= ?').run(nowIso).changes;
  } catch {
    return 0;
  }
}

/**
 * Create and persist a WebAuthn challenge bound to a purpose + account.
 * @param {import('bun:sqlite').Database} db
 * @param {{purpose: 'register'|'login'|'step_up', userId: number, nowMs?: number}} opts
 * @returns {{id: string, challenge: string, expiresAt: string}}
 */
export function createChallengeRow(db, opts) {
  const nowMs = Number.isFinite(opts.nowMs) ? opts.nowMs : Date.now();
  deleteExpiredChallenges(db, nowMs);
  const id = generateChallengeId();
  const challenge = createChallenge();
  const createdAt = new Date(nowMs).toISOString();
  const expiresAt = new Date(nowMs + CHALLENGE_TTL_MS).toISOString();
  db.query(
    'INSERT INTO webauthn_challenges (id, challenge, purpose, user_id, created_at, expires_at) VALUES (?, ?, ?, ?, ?, ?)'
  ).run(id, challenge, opts.purpose, opts.userId, createdAt, expiresAt);
  return { id, challenge, expiresAt };
}

/**
 * Look up a challenge row without consuming it (used to resolve the challenge's
 * account before a suspended check). Invalid/unknown/wrong-purpose ->
 * `422 CHALLENGE_INVALID`.
 * @param {import('bun:sqlite').Database} db
 * @param {{challengeId: unknown, purpose: string}} opts
 * @returns {object}
 */
export function peekChallengeRow(db, opts) {
  if (typeof opts.challengeId !== 'string' || !/^[0-9a-f]{32}$/.test(opts.challengeId)) {
    throw new ApiError('CHALLENGE_INVALID', 'Challenge is invalid or expired.', 422);
  }
  const row = db.query('SELECT * FROM webauthn_challenges WHERE id = ?').get(opts.challengeId);
  if (!row || row.purpose !== opts.purpose) {
    throw new ApiError('CHALLENGE_INVALID', 'Challenge is invalid or expired.', 422);
  }
  return row;
}

/**
 * Load and consume a challenge row. The row is deleted regardless of the
 * verification result (single-use); invalid/unknown/wrong-purpose/wrong-user
 * -> `422 CHALLENGE_INVALID`; expired -> `422 CHALLENGE_EXPIRED`.
 * @param {import('bun:sqlite').Database} db
 * @param {{challengeId: unknown, purpose: string, userId: number, nowMs?: number}} opts
 * @returns {{id: string, challenge: string, purpose: string, userId: number, createdAt: string, expiresAt: string}}
 */
export function consumeChallengeRow(db, opts) {
  if (typeof opts.challengeId !== 'string' || !/^[0-9a-f]{32}$/.test(opts.challengeId)) {
    throw new ApiError('CHALLENGE_INVALID', 'Challenge is invalid or expired.', 422);
  }
  const nowMs = Number.isFinite(opts.nowMs) ? opts.nowMs : Date.now();
  const row = db.query('SELECT * FROM webauthn_challenges WHERE id = ?').get(opts.challengeId);
  if (!row) {
    throw new ApiError('CHALLENGE_INVALID', 'Challenge is invalid or expired.', 422);
  }
  db.query('DELETE FROM webauthn_challenges WHERE id = ?').run(opts.challengeId);
  if (row.purpose !== opts.purpose || row.user_id !== opts.userId) {
    throw new ApiError('CHALLENGE_INVALID', 'Challenge is invalid or expired.', 422);
  }
  if (Date.parse(row.expires_at) <= nowMs) {
    throw new ApiError('CHALLENGE_EXPIRED', 'Challenge is invalid or expired.', 422);
  }
  return {
    id: row.id,
    challenge: row.challenge,
    purpose: row.purpose,
    userId: row.user_id,
    createdAt: row.created_at,
    expiresAt: row.expires_at,
  };
}

/**
 * Validate/normalize a passkey display name (trimmed 1–80 chars).
 * @param {unknown} raw
 * @returns {string}
 * @throws {ApiError} `INVALID_PASSKEY_NAME`
 */
export function validatePasskeyName(raw) {
  if (typeof raw !== 'string') {
    throw new ApiError('INVALID_PASSKEY_NAME', 'Passkey name must be 1 to 80 characters', 422);
  }
  const name = raw.trim();
  if (name.length < 1 || name.length > PASSKEY_NAME_MAX_LENGTH) {
    throw new ApiError('INVALID_PASSKEY_NAME', 'Passkey name must be 1 to 80 characters', 422);
  }
  return name;
}

/**
 * List a user's credentials without exposing public keys or credential ids.
 * @param {import('bun:sqlite').Database} db
 * @param {number} userId
 * @returns {Array<{id: number, name: string, createdAt: string, lastUsedAt: string|null, transports: string, backedUp: boolean}>}
 */
export function listCredentialViews(db, userId) {
  const rows = db
    .query(
      `SELECT id, name, created_at, last_used_at, transports, backed_up
         FROM webauthn_credentials
        WHERE user_id = ?
        ORDER BY created_at ASC, id ASC`
    )
    .all(userId);
  return rows.map((row) => ({
    id: row.id,
    name: row.name,
    createdAt: row.created_at,
    lastUsedAt: row.last_used_at || null,
    transports: row.transports || '',
    backedUp: row.backed_up === 1,
  }));
}

/**
 * All raw credentials (with public key/credential id) for assertions/options.
 * @param {import('bun:sqlite').Database} db
 * @param {number} userId
 * @returns {Array<object>}
 */
export function listCredentials(db, userId) {
  return db
    .query('SELECT * FROM webauthn_credentials WHERE user_id = ? ORDER BY id ASC')
    .all(userId);
}

/**
 * Find a credential by base64url credential id for an account.
 * @param {import('bun:sqlite').Database} db
 * @param {number} userId
 * @param {string} credentialId
 * @returns {object|null}
 */
export function findCredentialById(db, userId, credentialId) {
  return (
    db
      .query('SELECT * FROM webauthn_credentials WHERE user_id = ? AND credential_id = ?')
      .get(userId, credentialId) || null
  );
}

/**
 * Find credential by numeric row id.
 * @param {import('bun:sqlite').Database} db
 * @param {number} userId
 * @param {number} id
 * @returns {object|null}
 */
export function findCredentialByRowId(db, userId, id) {
  return (
    db.query('SELECT * FROM webauthn_credentials WHERE user_id = ? AND id = ?').get(userId, id) || null
  );
}

/**
 * Insert a verified registration credential. On the account's first passkey
 * (legacy password -> passkey): clears `password_hash`, revokes every other
 * session (current stays), deletes old recovery codes and returns 10 new ones.
 * Additional passkeys leave the password hash/sessions/recovery codes alone.
 * @param {import('bun:sqlite').Database} db
 * @param {{userId: number, currentSessionId: number, name: string, verified: {credentialId: string, publicKey: string, alg: number, signCount: number, aaguid: string, backedUp: boolean, transports: string}, nowIso?: string}} opts
 * @returns {{credential: {id: number, name: string, createdAt: string}, firstCredential: boolean, recoveryCodes: string[]|null}}
 */
export function insertRegisteredCredential(db, opts) {
  const v = opts.verified;
  const nowIso = opts.nowIso || new Date().toISOString();
  return db.transaction(() => {
    const countRow = db
      .query('SELECT COUNT(*) AS c FROM webauthn_credentials WHERE user_id = ?')
      .get(opts.userId);
    const firstCredential = !countRow || countRow.c === 0;
    const existing = db
      .query('SELECT id FROM webauthn_credentials WHERE credential_id = ?')
      .get(v.credentialId);
    if (existing) {
      throw new ApiError('CREDENTIAL_EXISTS', 'This passkey is already registered.', 409);
    }
    let inserted;
    try {
      inserted = db
        .query(
          `INSERT INTO webauthn_credentials
             (user_id, credential_id, public_key, alg, sign_count, transports, name, aaguid, backed_up, created_at, last_used_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL)`
        )
        .run(
          opts.userId,
          v.credentialId,
          v.publicKey,
          v.alg,
          v.signCount || 0,
          v.transports || '',
          opts.name,
          v.aaguid || null,
          v.backedUp ? 1 : 0,
          nowIso
        );
    } catch (err) {
      if (err && /UNIQUE/i.test(String(err.message || ''))) {
        throw new ApiError('CREDENTIAL_EXISTS', 'This passkey is already registered.', 409);
      }
      throw err;
    }
    const rowId = Number(inserted.lastInsertRowid);
    let recoveryCodes = null;
    if (firstCredential) {
      db.query("UPDATE users SET password_hash = '' WHERE id = ?").run(opts.userId);
      db.query('DELETE FROM sessions WHERE user_id = ? AND id <> ?').run(opts.userId, opts.currentSessionId);
      recoveryCodes = generateRecoveryCodes(db, opts.userId, nowIso);
    }
    return {
      credential: { id: rowId, name: opts.name, createdAt: nowIso },
      firstCredential,
      recoveryCodes,
    };
  })();
}

/**
 * Update credential counter/last-used/backed-up after a verified assertion.
 * @param {import('bun:sqlite').Database} db
 * @param {number} credentialRowId
 * @param {{signCount: number, backedUp: boolean, nowIso?: string}} update
 */
export function recordCredentialUse(db, credentialRowId, update) {
  const nowIso = update.nowIso || new Date().toISOString();
  db.query(
    'UPDATE webauthn_credentials SET sign_count = ?, backed_up = ?, last_used_at = ? WHERE id = ?'
  ).run(update.signCount, update.backedUp ? 1 : 0, nowIso, credentialRowId);
}

/**
 * Validate a positive integer credential id path parameter.
 * @param {unknown} raw
 * @returns {number}
 */
export function parsePasskeyId(raw) {
  if (typeof raw !== 'string' || !/^[1-9][0-9]*$/.test(raw)) {
    throw new ApiError('INVALID_PASSKEY_ID', 'Passkey id must be a positive integer', 422);
  }
  const id = Number(raw);
  if (!Number.isSafeInteger(id)) {
    throw new ApiError('INVALID_PASSKEY_ID', 'Passkey id must be a positive integer', 422);
  }
  return id;
}

/**
 * Delete a credential row (caller validated step-up/last-passkey rules).
 * @param {import('bun:sqlite').Database} db
 * @param {number} userId
 * @param {number} id
 * @returns {boolean}
 */
export function deleteCredentialRow(db, userId, id) {
  return db.query('DELETE FROM webauthn_credentials WHERE id = ? AND user_id = ?').run(id, userId).changes === 1;
}
