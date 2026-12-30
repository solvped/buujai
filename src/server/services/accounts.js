/**
 * Multi-account operator operations (028): invite issuance/listing/revocation,
 * account listing, suspension and permanent deletion. All functions take an
 * explicit database handle and never see plaintext user data.
 */
import {
  deleteAccountData,
  findUserByEmail,
  generateToken,
  hashToken,
  normalizeEmail,
  validateEmail,
} from './auth.js';

export const DEFAULT_INVITE_DAYS = 7;
export const MIN_INVITE_DAYS = 1;
export const MAX_INVITE_DAYS = 365;
export const MAX_INVITE_NOTE_LENGTH = 200;

/**
 * Domain/CLI error with a stable code and process exit code.
 */
export class AccountsError extends Error {
  /**
   * @param {string} message
   * @param {{code?: string, exitCode?: number}} [opts]
   */
  constructor(message, opts = {}) {
    super(message);
    this.name = 'AccountsError';
    this.code = opts.code || 'ACCOUNT_COMMAND_FAILED';
    this.exitCode = opts.exitCode === undefined ? 1 : opts.exitCode;
  }
}

/**
 * @param {unknown} now
 * @returns {{nowMs: number, nowIso: string}}
 */
function clockOf(now) {
  let nowMs;
  if (now === undefined || now === null) nowMs = Date.now();
  else if (now instanceof Date) nowMs = now.getTime();
  else if (typeof now === 'number') nowMs = now;
  else nowMs = Date.parse(String(now));
  if (!Number.isFinite(nowMs)) nowMs = Date.now();
  return { nowMs, nowIso: new Date(nowMs).toISOString() };
}

/**
 * Validate/normalize an email for CLI/service operations.
 * @param {unknown} raw
 * @param {{exitCode?: number}} [opts]
 * @returns {string}
 */
function emailArg(raw, opts = {}) {
  if (typeof raw !== 'string') {
    throw new AccountsError('Email is required', { code: 'INVALID_EMAIL', exitCode: opts.exitCode || 2 });
  }
  try {
    return validateEmail(raw);
  } catch (err) {
    throw new AccountsError(err && err.message ? err.message : 'Email is invalid', {
      code: 'INVALID_EMAIL',
      exitCode: opts.exitCode || 2,
    });
  }
}

/**
 * Remove trailing `/` characters without a backtracking regex.
 * @param {string} value
 * @returns {string}
 */
function stripTrailingSlashes(value) {
  let end = value.length;
  while (end > 0 && value.charAt(end - 1) === '/') end--;
  return value.slice(0, end);
}

/**
 * Validate a base URL option.
 * @param {unknown} raw
 * @returns {string|null}
 */
export function validateBaseUrl(raw) {
  if (raw === undefined || raw === null || raw === '') return null;
  if (typeof raw !== 'string') {
    throw new AccountsError('Base URL must be a string', { code: 'INVALID_BASE_URL', exitCode: 2 });
  }
  const trimmed = raw.trim();
  if (trimmed === '') return null;
  let parsed;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new AccountsError('Base URL is invalid', { code: 'INVALID_BASE_URL', exitCode: 2 });
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new AccountsError('Base URL must use http or https', { code: 'INVALID_BASE_URL', exitCode: 2 });
  }
  return stripTrailingSlashes(trimmed);
}

/**
 * Derive an invite's status at a given time.
 * @param {{used_at?: string|null, revoked_at?: string|null, expires_at: string}} row
 * @param {string} nowIso
 * @returns {'pending'|'used'|'expired'|'revoked'}
 */
export function inviteStatus(row, nowIso = new Date().toISOString()) {
  if (row.revoked_at) return 'revoked';
  if (row.used_at) return 'used';
  if (row.expires_at <= nowIso) return 'expired';
  return 'pending';
}

/**
 * @param {object} row
 * @param {string} nowIso
 */
function inviteView(row, nowIso) {
  return {
    id: row.id,
    email: row.email,
    status: inviteStatus(row, nowIso),
    createdAt: row.created_at,
    expiresAt: row.expires_at,
    usedAt: row.used_at || null,
    revokedAt: row.revoked_at || null,
    usedByUserId: row.used_by_user_id === undefined ? null : row.used_by_user_id,
  };
}

/**
 * Look up an invite by its raw token (hash comparison).
 * @param {import('bun:sqlite').Database} db
 * @param {unknown} rawToken
 * @returns {object|null}
 */
export function findInviteByCode(db, rawToken) {
  if (typeof rawToken !== 'string') return null;
  const token = rawToken.trim();
  if (!token || token.length > 512) return null;
  return db.query('SELECT * FROM invites WHERE code_hash = ?').get(hashToken(token)) || null;
}

/**
 * Build the invite URL for a base URL + token + email.
 * @param {string} baseUrl
 * @param {string} token
 * @param {string} email
 * @returns {string}
 */
export function buildInviteLink(baseUrl, token, email) {
  const base = stripTrailingSlashes(String(baseUrl));
  return `${base}/#/join?code=${encodeURIComponent(token)}&email=${encodeURIComponent(email)}`;
}

/**
 * Create a new single-use email-bound invite. Returns the raw token once.
 * Any pending (unused, unrevoked, unexpired) invite for the same email is
 * revoked and replaced in the same transaction.
 * @param {import('bun:sqlite').Database} db
 * @param {{email: string, days?: number, note?: string, baseUrl?: string|null, now?: number|string|Date}} opts
 * @returns {{id: number, email: string, status: string, createdAt: string, expiresAt: string, note: string|null, token: string, link: string|null, replacedInviteIds: number[], replacedInviteId: number|null}}
 */
export function createInvite(db, opts) {
  const email = emailArg(opts && opts.email);
  const { nowMs, nowIso } = clockOf(opts && opts.now);
  let days = DEFAULT_INVITE_DAYS;
  if (opts && opts.days !== undefined && opts.days !== null) {
    const raw = typeof opts.days === 'string' ? Number(opts.days) : opts.days;
    if (!Number.isInteger(raw) || raw < MIN_INVITE_DAYS || raw > MAX_INVITE_DAYS) {
      throw new AccountsError(`--days must be an integer between ${MIN_INVITE_DAYS} and ${MAX_INVITE_DAYS}`, {
        code: 'INVALID_DAYS',
        exitCode: 2,
      });
    }
    days = raw;
  }
  let note = null;
  if (opts && opts.note !== undefined && opts.note !== null) {
    if (typeof opts.note !== 'string' || opts.note.length > MAX_INVITE_NOTE_LENGTH) {
      throw new AccountsError(`Note must be at most ${MAX_INVITE_NOTE_LENGTH} characters`, {
        code: 'INVALID_NOTE',
        exitCode: 2,
      });
    }
    note = opts.note.length ? opts.note : null;
  }
  const baseUrl = validateBaseUrl(opts && opts.baseUrl);

  if (findUserByEmail(db, email)) {
    throw new AccountsError(`An account already exists for ${email}`, {
      code: 'EMAIL_IN_USE',
      exitCode: 1,
    });
  }

  const token = generateToken();
  const codeHash = hashToken(token);
  const expiresAt = new Date(nowMs + days * 86_400_000).toISOString();
  let id = null;
  let replacedInviteIds = [];
  db.transaction(() => {
    const pendingRows = db
      .query(
        "SELECT id FROM invites WHERE email = ? AND used_at IS NULL AND revoked_at IS NULL AND expires_at > ? ORDER BY id ASC"
      )
      .all(email, nowIso);
    replacedInviteIds = pendingRows.map((row) => Number(row.id));
    if (replacedInviteIds.length > 0) {
      db.query(
        "UPDATE invites SET revoked_at = ? WHERE email = ? AND used_at IS NULL AND revoked_at IS NULL AND expires_at > ?"
      ).run(nowIso, email, nowIso);
    }
    const inserted = db
      .query(
        `INSERT INTO invites (code_hash, email, note, created_at, expires_at)
         VALUES (?, ?, ?, ?, ?)`
      )
      .run(codeHash, email, note, nowIso, expiresAt);
    id = Number(inserted.lastInsertRowid);
  })();
  return {
    id,
    email,
    status: 'pending',
    createdAt: nowIso,
    expiresAt,
    note,
    token,
    link: baseUrl ? buildInviteLink(baseUrl, token, email) : null,
    replacedInviteIds,
    replacedInviteId: replacedInviteIds.length ? replacedInviteIds[0] : null,
  };
}

/**
 * List every invite without exposing tokens or hashes.
 * @param {import('bun:sqlite').Database} db
 * @param {{now?: number|string|Date, status?: string}} [opts]
 */
export function listInvites(db, opts = {}) {
  const { nowIso } = clockOf(opts.now);
  const rows = db.query('SELECT * FROM invites ORDER BY id ASC').all();
  return rows.map((row) => inviteView(row, nowIso));
}

/**
 * List pending invites (unused, unrevoked, unexpired) without tokens/hashes.
 * @param {import('bun:sqlite').Database} db
 * @param {{now?: number|string|Date}} [opts]
 * @returns {Array<{id: number, email: string, createdAt: string, expiresAt: string, note: string|null}>}
 */
export function listPendingInvites(db, opts = {}) {
  const { nowIso } = clockOf(opts.now);
  const rows = db
    .query(
      `SELECT id, email, note, created_at, expires_at
         FROM invites
        WHERE used_at IS NULL AND revoked_at IS NULL AND expires_at > ?
        ORDER BY id ASC`
    )
    .all(nowIso);
  return rows.map((row) => ({
    id: row.id,
    email: row.email,
    createdAt: row.created_at,
    expiresAt: row.expires_at,
    note: row.note || null,
  }));
}

/**
 * Revoke the pending invite for an email address.
 * @param {import('bun:sqlite').Database} db
 * @param {string} email
 * @param {{now?: number|string|Date}} [opts]
 */
export function revokePendingInviteByEmail(db, email, opts = {}) {
  const normalized = emailArg(email, { exitCode: 2 });
  const { nowIso } = clockOf(opts.now);
  const row = db
    .query(
      "SELECT * FROM invites WHERE email = ? AND used_at IS NULL AND revoked_at IS NULL AND expires_at > ? ORDER BY id ASC LIMIT 1"
    )
    .get(normalized, nowIso);
  if (!row) {
    throw new AccountsError(`No pending invite exists for ${normalized}`, {
      code: 'INVITE_NOT_FOUND',
      exitCode: 1,
    });
  }
  db.query('UPDATE invites SET revoked_at = ? WHERE id = ?').run(nowIso, row.id);
  return inviteView({ ...row, revoked_at: nowIso }, nowIso);
}

/**
 * Revoke a pending invite.
 * @param {import('bun:sqlite').Database} db
 * @param {number|string} id
 * @param {{now?: number|string|Date}} [opts]
 */
export function revokeInvite(db, id, opts = {}) {
  const numericId = typeof id === 'string' && /^[1-9][0-9]*$/.test(id) ? Number(id) : id;
  if (!Number.isSafeInteger(numericId) || numericId < 1) {
    throw new AccountsError('Invite id must be a positive integer', {
      code: 'INVALID_INVITE_ID',
      exitCode: 2,
    });
  }
  const { nowIso } = clockOf(opts.now);
  const row = db.query('SELECT * FROM invites WHERE id = ?').get(numericId);
  if (!row) {
    throw new AccountsError(`Invite ${numericId} was not found`, { code: 'INVITE_NOT_FOUND', exitCode: 1 });
  }
  const status = inviteStatus(row, nowIso);
  if (status !== 'pending') {
    throw new AccountsError(`Invite ${numericId} is ${status} and cannot be revoked`, {
      code: 'INVITE_NOT_PENDING',
      exitCode: 1,
    });
  }
  db.query('UPDATE invites SET revoked_at = ? WHERE id = ?').run(nowIso, numericId);
  return inviteView({ ...row, revoked_at: nowIso }, nowIso);
}

/**
 * List accounts with non-secret status/vault/record metadata.
 * @param {import('bun:sqlite').Database} db
 * @param {{now?: number|string|Date, inactiveDays?: number|null}} [opts]
 */
export function listAccounts(db, opts = {}) {
  const { nowMs } = clockOf(opts.now);
  let inactiveDays = null;
  if (opts.inactiveDays !== undefined && opts.inactiveDays !== null) {
    const raw = typeof opts.inactiveDays === 'string' ? Number(opts.inactiveDays) : opts.inactiveDays;
    if (!Number.isInteger(raw) || raw < 1) {
      throw new AccountsError('--inactive-days must be a positive integer', {
        code: 'INVALID_INACTIVE_DAYS',
        exitCode: 2,
      });
    }
    inactiveDays = raw;
  }
  const rows = db
    .query(
      `SELECT u.id, u.email, u.status, u.created_at, u.last_active_at,
              EXISTS(SELECT 1 FROM data_vault v WHERE v.user_id = u.id) AS has_vault,
              (SELECT COUNT(*) FROM encrypted_records r WHERE r.user_id = u.id) AS record_count
         FROM users u
        ORDER BY u.id ASC`
    )
    .all();
  const cutoffIso =
    inactiveDays === null ? null : new Date(nowMs - inactiveDays * 86_400_000).toISOString();
  const accounts = rows.map((row) => ({
    id: row.id,
    email: row.email,
    status: row.status || 'active',
    createdAt: row.created_at,
    lastActiveAt: row.last_active_at || row.created_at,
    vaultExists: !!row.has_vault,
    recordCount: Number(row.record_count) || 0,
  }));
  return cutoffIso ? accounts.filter((account) => account.lastActiveAt < cutoffIso) : accounts;
}

/**
 * Suspend an account and delete all of its sessions.
 * @param {import('bun:sqlite').Database} db
 * @param {string} email
 * @param {{now?: number|string|Date}} [opts]
 */
export function suspendAccount(db, email, opts = {}) {
  const normalized = emailArg(email, { exitCode: 1 });
  const { nowIso } = clockOf(opts.now);
  const user = findUserByEmail(db, normalized);
  if (!user) {
    throw new AccountsError(`No account exists for ${normalized}`, { code: 'ACCOUNT_NOT_FOUND', exitCode: 1 });
  }
  if (user.status === 'suspended') {
    return { userId: user.id, email: user.email, alreadySuspended: true, sessionsDeleted: 0, status: 'suspended' };
  }
  let sessionsDeleted = 0;
  db.transaction(() => {
    db.query("UPDATE users SET status = 'suspended', suspended_at = ? WHERE id = ?").run(nowIso, user.id);
    sessionsDeleted = db.query('DELETE FROM sessions WHERE user_id = ?').run(user.id).changes;
  })();
  return { userId: user.id, email: user.email, alreadySuspended: false, sessionsDeleted, status: 'suspended' };
}

/**
 * Restore a suspended account to active.
 * @param {import('bun:sqlite').Database} db
 * @param {string} email
 */
export function unsuspendAccount(db, email) {
  const normalized = emailArg(email, { exitCode: 1 });
  const user = findUserByEmail(db, normalized);
  if (!user) {
    throw new AccountsError(`No account exists for ${normalized}`, { code: 'ACCOUNT_NOT_FOUND', exitCode: 1 });
  }
  if (user.status !== 'suspended') {
    return { userId: user.id, email: user.email, alreadyActive: true, status: 'active' };
  }
  db.query("UPDATE users SET status = 'active', suspended_at = NULL WHERE id = ?").run(user.id);
  return { userId: user.id, email: user.email, alreadyActive: false, status: 'active' };
}

/**
 * Permanently delete an account (requires `--yes`).
 * @param {import('bun:sqlite').Database} db
 * @param {string} email
 * @param {{yes?: boolean, now?: number|string|Date}} [opts]
 */
export function deleteAccountByEmail(db, email, opts = {}) {
  const normalized = emailArg(email, { exitCode: 1 });
  if (!opts || opts.yes !== true) {
    throw new AccountsError('Deleting an account requires --yes', {
      code: 'CONFIRMATION_REQUIRED',
      exitCode: 2,
    });
  }
  const user = findUserByEmail(db, normalized);
  if (!user) {
    throw new AccountsError(`No account exists for ${normalized}`, { code: 'ACCOUNT_NOT_FOUND', exitCode: 1 });
  }
  const deleted = deleteAccountData(db, user.id);
  return {
    userId: user.id,
    email: user.email,
    vault: deleted.vault || 0,
    records: deleted.records || 0,
    sessions: deleted.sessions || 0,
    passkeys: deleted.passkeys || 0,
    challenges: deleted.challenges || 0,
    recoveryCodes: deleted.recoveryCodes || 0,
    finalizedLegacy: !!deleted.finalizedLegacy,
  };
}

export { normalizeEmail };

// Convenience aliases matching the CLI command names.
export {
  createInvite as invite,
  listInvites as invites,
  suspendAccount as suspend,
  unsuspendAccount as unsuspend,
  deleteAccountByEmail as deleteAccount,
};
