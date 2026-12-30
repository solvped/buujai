/**
 * Per-account encrypted-storage quota constants, effective-limit resolution,
 * usage and override helpers shared by the records routes and the operator CLI
 * (047).
 */

/** Global hard ceiling for encrypted record count per account. */
export const MAX_TOTAL_RECORDS = 250000;
/** Global hard ceiling for encrypted ciphertext characters per account (256 MiB). */
export const MAX_TOTAL_CIPHERTEXT_CHARS = 268435456;
/** New-account default record limit. */
export const DEFAULT_QUOTA_RECORDS = 25000;
/** New-account default ciphertext-character limit (32 MiB). */
export const DEFAULT_QUOTA_CIPHERTEXT_CHARS = 33554432;

/**
 * @typedef {{records: number, ciphertextChars: number}} QuotaAmounts
 * @typedef {{maxRecords?: number, maxCiphertextChars?: number}} RecordQuotaOption
 * @typedef {{records: number|null, ciphertextChars: number|null}} QuotaOverrides
 */

/**
 * Normalize a stored account override: only positive safe integers are
 * accepted, anything else means "unset" (use the new-account default).
 * @param {unknown} value
 * @returns {number|null}
 */
export function normalizeQuotaOverride(value) {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value <= 0) return null;
  return value;
}

/**
 * Resolve the global/handler ceilings from the `recordQuota` option.
 * @param {RecordQuotaOption|undefined} recordQuota
 * @returns {QuotaAmounts}
 */
export function resolveCeilings(recordQuota) {
  return {
    records:
      recordQuota && Number.isFinite(recordQuota.maxRecords)
        ? recordQuota.maxRecords
        : MAX_TOTAL_RECORDS,
    ciphertextChars:
      recordQuota && Number.isFinite(recordQuota.maxCiphertextChars)
        ? recordQuota.maxCiphertextChars
        : MAX_TOTAL_CIPHERTEXT_CHARS,
  };
}

/**
 * Resolve the new-account defaults, capped by the global/handler ceilings.
 * @param {RecordQuotaOption|undefined} recordQuota
 * @returns {QuotaAmounts}
 */
export function resolveDefaults(recordQuota) {
  const ceilings = resolveCeilings(recordQuota);
  return {
    records: Math.min(DEFAULT_QUOTA_RECORDS, ceilings.records),
    ciphertextChars: Math.min(DEFAULT_QUOTA_CIPHERTEXT_CHARS, ceilings.ciphertextChars),
  };
}

/**
 * Resolve effective limits for one account from its overrides and the
 * global/handler ceilings. Records and characters resolve independently.
 * @param {{overrides?: Partial<QuotaOverrides>|null, recordQuota?: RecordQuotaOption}} [input]
 * @returns {{limits: QuotaAmounts, defaults: QuotaAmounts, ceilings: QuotaAmounts, overrides: QuotaOverrides}}
 */
export function resolveEffectiveLimits(input = {}) {
  const ceilings = resolveCeilings(input.recordQuota);
  const defaults = {
    records: Math.min(DEFAULT_QUOTA_RECORDS, ceilings.records),
    ciphertextChars: Math.min(DEFAULT_QUOTA_CIPHERTEXT_CHARS, ceilings.ciphertextChars),
  };
  const rawOverrides = input.overrides || {};
  const overrides = {
    records: normalizeQuotaOverride(rawOverrides.records),
    ciphertextChars: normalizeQuotaOverride(rawOverrides.ciphertextChars),
  };
  const limits = {
    records:
      overrides.records === null
        ? defaults.records
        : Math.min(overrides.records, ceilings.records),
    ciphertextChars:
      overrides.ciphertextChars === null
        ? defaults.ciphertextChars
        : Math.min(overrides.ciphertextChars, ceilings.ciphertextChars),
  };
  return { limits, defaults, ceilings, overrides };
}

/**
 * Read the raw stored overrides for one account row.
 * @param {import('bun:sqlite').Database} db
 * @param {number} userId
 * @returns {QuotaOverrides}
 */
export function readQuotaOverrides(db, userId) {
  const row = db
    .query('SELECT quota_max_records, quota_max_ciphertext_chars FROM users WHERE id = ?')
    .get(userId);
  return {
    records: normalizeQuotaOverride(row ? row.quota_max_records : null),
    ciphertextChars: normalizeQuotaOverride(row ? row.quota_max_ciphertext_chars : null),
  };
}

/**
 * Current encrypted-storage usage for one owner.
 * @param {import('bun:sqlite').Database} db
 * @param {number} userId
 * @returns {QuotaAmounts}
 */
export function getQuotaUsage(db, userId) {
  const row = db
    .query(
      'SELECT COUNT(*) AS c, COALESCE(SUM(LENGTH(ciphertext)), 0) AS chars FROM encrypted_records WHERE user_id = ?'
    )
    .get(userId);
  return { records: Number(row.c) || 0, ciphertextChars: Number(row.chars) || 0 };
}

/**
 * Effective limits, defaults, ceilings and stored overrides for one account.
 * @param {import('bun:sqlite').Database} db
 * @param {number} userId
 * @param {RecordQuotaOption} [recordQuota]
 * @returns {{limits: QuotaAmounts, defaults: QuotaAmounts, ceilings: QuotaAmounts, overrides: QuotaOverrides}}
 */
export function getAccountQuota(db, userId, recordQuota) {
  return resolveEffectiveLimits({
    overrides: readQuotaOverrides(db, userId),
    recordQuota,
  });
}

/**
 * Full quota snapshot used by the quota route and the operator CLI.
 * @param {import('bun:sqlite').Database} db
 * @param {number} userId
 * @param {RecordQuotaOption} [recordQuota]
 * @returns {{used: QuotaAmounts, limits: QuotaAmounts, defaults: QuotaAmounts, ceilings: QuotaAmounts, overrides: QuotaOverrides}}
 */
export function getQuotaSnapshot(db, userId, recordQuota) {
  const state = getAccountQuota(db, userId, recordQuota);
  return {
    used: getQuotaUsage(db, userId),
    limits: state.limits,
    defaults: state.defaults,
    ceilings: state.ceilings,
    overrides: state.overrides,
  };
}

/**
 * Validate an override value at the service boundary.
 * @param {unknown} value
 * @param {number} ceiling
 * @param {string} label
 * @throws {Error & {code: string}} INVALID_QUOTA
 */
function assertOverrideValue(value, ceiling, label) {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 1 || value > ceiling) {
    const err = new Error(`${label} must be an integer between 1 and ${ceiling}`);
    err.code = 'INVALID_QUOTA';
    throw err;
  }
}

/**
 * Set one or both explicit quota overrides for an account, leaving any
 * omitted override unchanged.
 * @param {import('bun:sqlite').Database} db
 * @param {number} userId
 * @param {{records?: number, ciphertextChars?: number}} [values]
 * @returns {QuotaOverrides}
 */
export function setQuotaOverrides(db, userId, values = {}) {
  const hasRecords = values.records !== undefined;
  const hasCiphertextChars = values.ciphertextChars !== undefined;
  if (hasRecords) assertOverrideValue(values.records, MAX_TOTAL_RECORDS, 'records');
  if (hasCiphertextChars) {
    assertOverrideValue(values.ciphertextChars, MAX_TOTAL_CIPHERTEXT_CHARS, 'ciphertextChars');
  }
  db.transaction(() => {
    if (hasRecords) {
      db.query('UPDATE users SET quota_max_records = ? WHERE id = ?').run(values.records, userId);
    }
    if (hasCiphertextChars) {
      db.query('UPDATE users SET quota_max_ciphertext_chars = ? WHERE id = ?').run(
        values.ciphertextChars,
        userId
      );
    }
  })();
  return readQuotaOverrides(db, userId);
}

/**
 * Clear both quota overrides so the account uses the new-account defaults.
 * @param {import('bun:sqlite').Database} db
 * @param {number} userId
 * @returns {QuotaOverrides}
 */
export function clearQuotaOverrides(db, userId) {
  db.query(
    'UPDATE users SET quota_max_records = NULL, quota_max_ciphertext_chars = NULL WHERE id = ?'
  ).run(userId);
  return readQuotaOverrides(db, userId);
}
