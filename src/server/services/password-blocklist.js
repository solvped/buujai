/**
 * Bundled common/context password blocklist (021, NIST SP 800-63B-4).
 *
 * The data lives in the shared client JSON (`src/client/js/util/password-policy.json`)
 * so the browser and server validate against the same min/max/blocklist without a
 * build step or duplicate lists. Entries are matched against the whole password,
 * case-insensitively; context entries derived from the account email local part
 * are checked too.
 */
import { readFileSync } from 'node:fs';

const policyUrl = new URL('../../client/js/util/password-policy.json', import.meta.url);
const policy = JSON.parse(readFileSync(policyUrl, 'utf8'));

export const MIN_PASSWORD_LENGTH = policy.minLength;
export const MAX_PASSWORD_LENGTH = policy.maxLength;
export const PASSWORD_POLICY = Object.freeze({
  minLength: policy.minLength,
  maxLength: policy.maxLength,
  commonPasswords: Object.freeze([...(policy.commonPasswords || [])]),
});

/** @type {readonly string[]} */
export const COMMON_PASSWORDS = PASSWORD_POLICY.commonPasswords;

const COMMON_SET = new Set(COMMON_PASSWORDS);

/**
 * Whether a candidate password is blocked (whole-password, case-insensitive).
 * Context entries are generated from the account email local part and matched
 * as whole passwords.
 * @param {unknown} password
 * @param {{email?: string}} [opts]
 * @returns {boolean}
 */
export function isBlockedPassword(password, opts = {}) {
  if (typeof password !== 'string') return false;
  const candidate = password.toLowerCase();
  if (COMMON_SET.has(candidate)) return true;

  const email = typeof opts.email === 'string' ? opts.email.trim().toLowerCase() : '';
  const localPart = email ? email.split('@')[0] : '';
  if (!localPart) return false;

  const contextEntries = [
    localPart + localPart,
    localPart + localPart + localPart,
    localPart + '1234567890',
    localPart + 'buujai',
    'buujai' + localPart,
  ];
  for (const entry of contextEntries) {
    if (entry === candidate) return true;
  }
  return false;
}
