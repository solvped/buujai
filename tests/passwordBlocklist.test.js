import { describe, expect, test } from 'bun:test';
import {
  COMMON_PASSWORDS,
  isBlockedPassword,
} from '../src/server/services/password-blocklist.js';

describe('password blocklist (021)', () => {
  test('COMMON_PASSWORDS is frozen, lowercase and has at least 60 entries', () => {
    expect(Array.isArray(COMMON_PASSWORDS)).toBe(true);
    expect(Object.isFrozen(COMMON_PASSWORDS)).toBe(true);
    expect(COMMON_PASSWORDS.length).toBeGreaterThanOrEqual(60);
    for (const entry of COMMON_PASSWORDS) {
      expect(entry).toBe(entry.toLowerCase());
    }
  });

  test('blocks the documented common passwords case-insensitively', () => {
    for (const password of [
      'passwordpassword',
      '123456789012345',
      'qwertyuiopasdfg',
      'letmeinletmein',
      'iloveyouiloveyou',
    ]) {
      expect(isBlockedPassword(password), password).toBe(true);
    }
    expect(isBlockedPassword('PASSWORDPASSWORD')).toBe(true);
    expect(isBlockedPassword('P@sswordPassword', { email: 'alice@example.com' })).toBe(false);
  });

  test('blocks generated email-context entries and not unrelated passphrases', () => {
    for (const password of [
      'alicealice',
      'alicealicealice',
      'alice1234567890',
      'alicebuujai',
      'buujaialice',
    ]) {
      expect(isBlockedPassword(password, { email: 'alice@example.com' }), password).toBe(true);
    }
    expect(isBlockedPassword('ALICEBUUJAI', { email: ' Alice@Example.com ' })).toBe(true);
    expect(isBlockedPassword('unrelated-passphrase-2026', { email: 'alice@example.com' })).toBe(false);
    expect(isBlockedPassword('test-passphrase-2026', { email: 'alice@example.com' })).toBe(false);
  });

  test('non-string input is not blocked', () => {
    expect(isBlockedPassword(null)).toBe(false);
    expect(isBlockedPassword(123)).toBe(false);
  });
});
