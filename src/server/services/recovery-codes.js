/**
 * One-time recovery codes (023).
 *
 * 10 codes per generation: each is 40 uppercase hex chars from 20 random bytes
 * (`160` bits). The first 8 chars are the lookup `code_id`; the remaining 32
 * are the secret whose SHA-256 hex hash is stored. Displayed grouped for
 * readability; input is normalised by removing whitespace/hyphens and
 * uppercasing. Codes are returned once and never stored in plaintext.
 */
import { timingSafeEqual } from 'node:crypto';
import { hashToken } from './auth.js';

export const RECOVERY_CODE_COUNT = 10;
export const RECOVERY_CODE_HEX_LENGTH = 40;
export const RECOVERY_CODE_ID_LENGTH = 8;

/**
 * Normalise user input: strip whitespace/hyphens and uppercase.
 * @param {unknown} raw
 * @returns {string}
 */
export function normalizeRecoveryCode(raw) {
  return String(raw == null ? '' : raw)
    .replace(/[\s-]+/g, '')
    .toUpperCase();
}

/**
 * Group a 40-char normalized code as first 8 + 4-char groups for display.
 * @param {string} code
 * @returns {string}
 */
export function formatRecoveryCode(code) {
  const normalized = normalizeRecoveryCode(code);
  const groups = [normalized.slice(0, RECOVERY_CODE_ID_LENGTH)];
  for (let i = RECOVERY_CODE_ID_LENGTH; i < normalized.length; i += 4) {
    groups.push(normalized.slice(i, i + 4));
  }
  return groups.join('-');
}

/**
 * Generate one code pair (display code + storage row fields).
 * @returns {{code: string, codeId: string, secretHash: string}}
 */
export function createRecoveryCodeRecord() {
  const bytes = new Uint8Array(20);
  crypto.getRandomValues(bytes);
  const code = Buffer.from(bytes).toString('hex').toUpperCase();
  const codeId = code.slice(0, RECOVERY_CODE_ID_LENGTH);
  const secret = code.slice(RECOVERY_CODE_ID_LENGTH);
  return { code, codeId, secretHash: hashToken(secret) };
}

/**
 * Delete all existing recovery codes for a user and generate 10 fresh ones.
 * Returns the grouped plaintext codes (only this call ever sees them).
 * @param {import('bun:sqlite').Database} db
 * @param {number} userId
 * @param {string} [nowIso]
 * @returns {string[]}
 */
export function generateRecoveryCodes(db, userId, nowIso = new Date().toISOString()) {
  db.query('DELETE FROM recovery_codes WHERE user_id = ?').run(userId);
  const insert = db.query(
    'INSERT INTO recovery_codes (user_id, code_id, secret_hash, used_at, created_at) VALUES (?, ?, ?, NULL, ?)'
  );
  /** @type {string[]} */
  const codes = [];
  for (let i = 0; i < RECOVERY_CODE_COUNT; i++) {
    let record;
    for (;;) {
      record = createRecoveryCodeRecord();
      const exists = db.query('SELECT id FROM recovery_codes WHERE code_id = ?').get(record.codeId);
      if (!exists) break;
    }
    insert.run(userId, record.codeId, record.secretHash, nowIso);
    codes.push(formatRecoveryCode(record.code));
  }
  return codes;
}

/**
 * Count unused recovery codes for a user.
 * @param {import('bun:sqlite').Database} db
 * @param {number} userId
 * @returns {number}
 */
export function countUnusedRecoveryCodes(db, userId) {
  const row = db
    .query('SELECT COUNT(*) AS c FROM recovery_codes WHERE user_id = ? AND used_at IS NULL')
    .get(userId);
  return row ? row.c : 0;
}

/**
 * Parse a raw recovery code into its lookup id and secret hash, or null when
 * malformed.
 * @param {unknown} rawCode
 * @returns {{codeId: string, secret: string, secretHash: string}|null}
 */
export function parseRecoveryCode(rawCode) {
  const normalized = normalizeRecoveryCode(rawCode);
  if (normalized.length !== RECOVERY_CODE_HEX_LENGTH || !/^[0-9A-F]{40}$/.test(normalized)) {
    return null;
  }
  const codeId = normalized.slice(0, RECOVERY_CODE_ID_LENGTH);
  const secret = normalized.slice(RECOVERY_CODE_ID_LENGTH);
  return { codeId, secret, secretHash: hashToken(secret) };
}

/**
 * Look up the single recovery-code row by its globally unique `code_id`.
 * @param {import('bun:sqlite').Database} db
 * @param {unknown} rawCode
 * @returns {{row: object, codeId: string, secret: string, secretHash: string}|null}
 */
export function lookupRecoveryCode(db, rawCode) {
  const parsed = parseRecoveryCode(rawCode);
  if (!parsed) return null;
  const row = db.query('SELECT * FROM recovery_codes WHERE code_id = ?').get(parsed.codeId);
  if (!row) return null;
  return { row, ...parsed };
}

/**
 * Timing-safe check that a looked-up code row is unused and matches the secret.
 * @param {{row: object, secretHash: string}|null} candidate
 * @returns {boolean}
 */
export function verifyRecoveryCodeSecret(candidate) {
  if (!candidate || !candidate.row || candidate.row.used_at !== null) return false;
  const storedBytes = Buffer.from(String(candidate.row.secret_hash), 'utf8');
  const candidateBytes = Buffer.from(String(candidate.secretHash), 'utf8');
  try {
    return (
      storedBytes.length === candidateBytes.length &&
      timingSafeEqual(storedBytes, candidateBytes)
    );
  } catch {
    return false;
  }
}

/**
 * Consume one verification-validated recovery-code row transactionally.
 * @param {import('bun:sqlite').Database} db
 * @param {number} rowId
 * @param {number} userId
 * @param {string} [nowIso]
 * @returns {{ok: true, remaining: number}|{ok: false}}
 */
export function consumeRecoveryCodeRow(
  db,
  rowId,
  userId,
  nowIso = new Date().toISOString()
) {
  return db.transaction(() => {
    const updated = db
      .query(
        'UPDATE recovery_codes SET used_at = ? WHERE id = ? AND user_id = ? AND used_at IS NULL'
      )
      .run(nowIso, rowId, userId);
    if (!updated || updated.changes !== 1) return { ok: false };
    return { ok: true, remaining: countUnusedRecoveryCodes(db, userId) };
  })();
}

/**
 * Verify and consume one recovery code transactionally (single-use, race-safe).
 * @param {import('bun:sqlite').Database} db
 * @param {number} userId
 * @param {unknown} rawCode
 * @param {string} [nowIso]
 * @returns {{ok: true, remaining: number}|{ok: false}}
 */
export function consumeRecoveryCode(db, userId, rawCode, nowIso = new Date().toISOString()) {
  const normalized = normalizeRecoveryCode(rawCode);
  if (
    normalized.length !== RECOVERY_CODE_HEX_LENGTH ||
    !/^[0-9A-F]{40}$/.test(normalized)
  ) {
    return { ok: false };
  }
  const codeId = normalized.slice(0, RECOVERY_CODE_ID_LENGTH);
  const secret = normalized.slice(RECOVERY_CODE_ID_LENGTH);
  const secretHash = hashToken(secret);

  return db.transaction(() => {
    const row = db
      .query('SELECT id, secret_hash, used_at FROM recovery_codes WHERE user_id = ? AND code_id = ?')
      .get(userId, codeId);
    if (!row || row.used_at !== null) return { ok: false };
    const storedBytes = Buffer.from(String(row.secret_hash), 'utf8');
    const candidateBytes = Buffer.from(secretHash, 'utf8');
    let match = false;
    try {
      match =
        storedBytes.length === candidateBytes.length &&
        timingSafeEqual(storedBytes, candidateBytes);
    } catch {
      match = false;
    }
    if (!match) return { ok: false };
    const updated = db
      .query('UPDATE recovery_codes SET used_at = ? WHERE id = ? AND used_at IS NULL')
      .run(nowIso, row.id);
    if (!updated || updated.changes !== 1) return { ok: false };
    return { ok: true, remaining: countUnusedRecoveryCodes(db, userId) };
  })();
}
