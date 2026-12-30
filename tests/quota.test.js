import { describe, expect, test } from 'bun:test';
import { openDatabase } from '../src/server/db/index.js';
import {
  DEFAULT_QUOTA_CIPHERTEXT_CHARS,
  DEFAULT_QUOTA_RECORDS,
  MAX_TOTAL_CIPHERTEXT_CHARS,
  MAX_TOTAL_RECORDS,
  clearQuotaOverrides,
  getAccountQuota,
  getQuotaSnapshot,
  getQuotaUsage,
  normalizeQuotaOverride,
  readQuotaOverrides,
  resolveCeilings,
  resolveDefaults,
  resolveEffectiveLimits,
  setQuotaOverrides,
} from '../src/server/services/quota.js';
import { seedUser } from './helpers/auth.js';

describe('047 quota service', () => {
  test('constants match the global ceiling and new-account defaults', () => {
    expect(MAX_TOTAL_RECORDS).toBe(250000);
    expect(MAX_TOTAL_CIPHERTEXT_CHARS).toBe(268435456);
    expect(DEFAULT_QUOTA_RECORDS).toBe(25000);
    expect(DEFAULT_QUOTA_CIPHERTEXT_CHARS).toBe(33554432);
  });

  test('null overrides resolve to new-account defaults, capped by handler/global ceilings', () => {
    expect(resolveEffectiveLimits().limits).toEqual({
      records: 25000,
      ciphertextChars: 33554432,
    });
    expect(resolveEffectiveLimits({ overrides: null }).limits).toEqual({
      records: 25000,
      ciphertextChars: 33554432,
    });
    expect(
      resolveEffectiveLimits({ overrides: { records: null, ciphertextChars: null } }).limits
    ).toEqual({ records: 25000, ciphertextChars: 33554432 });

    const capped = resolveEffectiveLimits({
      overrides: { records: null, ciphertextChars: null },
      recordQuota: { maxRecords: 1000, maxCiphertextChars: 5000 },
    });
    expect(capped.ceilings).toEqual({ records: 1000, ciphertextChars: 5000 });
    expect(capped.defaults).toEqual({ records: 1000, ciphertextChars: 5000 });
    expect(capped.limits).toEqual({ records: 1000, ciphertextChars: 5000 });
  });

  test('explicit overrides win when lower, are capped by ceilings, and resolve independently', () => {
    const lower = resolveEffectiveLimits({
      overrides: { records: 500, ciphertextChars: 2000 },
      recordQuota: { maxRecords: 1000, maxCiphertextChars: 5000 },
    });
    expect(lower.limits).toEqual({ records: 500, ciphertextChars: 2000 });
    expect(lower.defaults).toEqual({ records: 1000, ciphertextChars: 5000 });
    expect(lower.overrides).toEqual({ records: 500, ciphertextChars: 2000 });

    const higher = resolveEffectiveLimits({
      overrides: { records: 5000, ciphertextChars: 99999 },
      recordQuota: { maxRecords: 1000, maxCiphertextChars: 5000 },
    });
    expect(higher.limits).toEqual({ records: 1000, ciphertextChars: 5000 });
    expect(higher.overrides).toEqual({ records: 5000, ciphertextChars: 99999 });

    const migrated = resolveEffectiveLimits({
      overrides: { records: 250000, ciphertextChars: 268435456 },
    });
    expect(migrated.limits).toEqual({ records: 250000, ciphertextChars: 268435456 });
    expect(migrated.defaults).toEqual({ records: 25000, ciphertextChars: 33554432 });

    const independent = resolveEffectiveLimits({
      overrides: { records: 10, ciphertextChars: null },
    });
    expect(independent.limits).toEqual({ records: 10, ciphertextChars: 33554432 });
    const reverse = resolveEffectiveLimits({
      overrides: { records: null, ciphertextChars: 4096 },
    });
    expect(reverse.limits).toEqual({ records: 25000, ciphertextChars: 4096 });
  });

  test('resolveCeilings/resolveDefaults and override normalization handle missing/invalid values', () => {
    expect(resolveCeilings()).toEqual({
      records: MAX_TOTAL_RECORDS,
      ciphertextChars: MAX_TOTAL_CIPHERTEXT_CHARS,
    });
    expect(resolveDefaults({ maxRecords: 10, maxCiphertextChars: 20 })).toEqual({
      records: 10,
      ciphertextChars: 20,
    });
    expect(normalizeQuotaOverride(5)).toBe(5);
    expect(normalizeQuotaOverride(0)).toBeNull();
    expect(normalizeQuotaOverride(-1)).toBeNull();
    expect(normalizeQuotaOverride(1.5)).toBeNull();
    expect(normalizeQuotaOverride('5')).toBeNull();
    expect(normalizeQuotaOverride(null)).toBeNull();
  });

  test('database helpers read usage/overrides and set/clear without touching the other column', () => {
    const db = openDatabase(':memory:');
    const user = seedUser(db, { email: 'quota@example.com' });
    expect(readQuotaOverrides(db, user.id)).toEqual({ records: null, ciphertextChars: null });
    expect(getQuotaUsage(db, user.id)).toEqual({ records: 0, ciphertextChars: 0 });
    expect(getQuotaSnapshot(db, user.id).limits).toEqual({
      records: 25000,
      ciphertextChars: 33554432,
    });

    setQuotaOverrides(db, user.id, { records: 50 });
    expect(readQuotaOverrides(db, user.id)).toEqual({ records: 50, ciphertextChars: null });
    setQuotaOverrides(db, user.id, { ciphertextChars: 67108864 });
    expect(readQuotaOverrides(db, user.id)).toEqual({ records: 50, ciphertextChars: 67108864 });
    expect(getAccountQuota(db, user.id).limits).toEqual({
      records: 50,
      ciphertextChars: 67108864,
    });

    const now = new Date().toISOString();
    db.query(
      'INSERT INTO encrypted_records (user_id, id, iv, ciphertext, updated_at) VALUES (?, ?, ?, ?, ?)'
    ).run(user.id, 'a'.repeat(32), 'AAAAAAAAAAAAAAAA', 'AAAA', now);
    db.query(
      'INSERT INTO encrypted_records (user_id, id, iv, ciphertext, updated_at) VALUES (?, ?, ?, ?, ?)'
    ).run(user.id, 'b'.repeat(32), 'AAAAAAAAAAAAAAAA', 'AAAAAAAA', now);
    expect(getQuotaUsage(db, user.id)).toEqual({ records: 2, ciphertextChars: 12 });

    clearQuotaOverrides(db, user.id);
    expect(readQuotaOverrides(db, user.id)).toEqual({ records: null, ciphertextChars: null });
    expect(getQuotaSnapshot(db, user.id).limits).toEqual({
      records: 25000,
      ciphertextChars: 33554432,
    });

    expect(() => setQuotaOverrides(db, user.id, { records: 0 })).toThrow();
    expect(() => setQuotaOverrides(db, user.id, { records: 250001 })).toThrow();
    expect(() => setQuotaOverrides(db, user.id, { ciphertextChars: 268435457 })).toThrow();
    expect(readQuotaOverrides(db, user.id)).toEqual({ records: null, ciphertextChars: null });
  });
});
