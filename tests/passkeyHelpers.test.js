import { describe, expect, test } from 'bun:test';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { openDatabase } from '../src/server/db/index.js';
import { seedUser } from './helpers/auth.js';
import {
  consumeChallengeRow,
  createChallengeRow,
  deleteExpiredChallenges,
  validatePasskeyName,
} from '../src/server/services/passkeys.js';
import {
  consumeRecoveryCode,
  countUnusedRecoveryCodes,
  formatRecoveryCode,
  generateRecoveryCodes,
  normalizeRecoveryCode,
} from '../src/server/services/recovery-codes.js';
import {
  STEP_UP_TTL_MS,
  createStepUpStore,
  hasRecoveryStepUpGrant,
  requireStepUp,
} from '../src/server/lib/step-up.js';
import {
  MIN_PASSWORD_LENGTH,
  MAX_PASSWORD_LENGTH,
  resolveAuthMode,
  validateNewPassword,
} from '../src/server/services/auth.js';
import { createAmdLoader } from './browser/amd.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

function seededDb() {
  const db = openDatabase(':memory:');
  const user = seedUser(db, { email: 'me@example.com', passwordHash: 'hash' });
  return { db, user };
}

describe('recovery codes', () => {
  test('generates 10 grouped 40-hex codes, stores only code_id + SHA-256 hashes, normalizes input and is single-use', () => {
    const { db, user } = seededDb();
    const codes = generateRecoveryCodes(db, user.id, '2026-03-01T00:00:00.000Z');
    expect(codes).toHaveLength(10);
    expect(new Set(codes).size).toBe(10);
    for (const code of codes) {
      expect(code).toMatch(/^[0-9A-F]{8}(-[0-9A-F]{4})+$/);
      const normalized = normalizeRecoveryCode(code);
      expect(normalized).toMatch(/^[0-9A-F]{40}$/);
      expect(formatRecoveryCode(normalized)).toBe(code);
      expect(code.replace(/-/g, '')).toBe(normalized);
    }
    const rows = db.query('SELECT * FROM recovery_codes WHERE user_id = ?').all(user.id);
    expect(rows).toHaveLength(10);
    expect(new Set(rows.map((r) => r.code_id)).size).toBe(10);
    for (const row of rows) {
      expect(row.code_id).toMatch(/^[0-9A-F]{8}$/);
      expect(row.secret_hash).toMatch(/^[0-9a-f]{64}$/);
      expect(row.used_at).toBeNull();
    }
    const dump = JSON.stringify(rows);
    for (const code of codes) {
      const normalized = normalizeRecoveryCode(code);
      expect(dump).not.toContain(normalized);
      expect(dump).not.toContain(normalized.slice(8));
    }
    expect(countUnusedRecoveryCodes(db, user.id)).toBe(10);

    const target = codes[0];
    const normalized = normalizeRecoveryCode(target);
    const messy = '  ' + normalized.toLowerCase().slice(0, 8) + ' ' + normalized.slice(8) + '  ';
    const consumed = consumeRecoveryCode(db, user.id, messy, '2026-03-02T00:00:00.000Z');
    expect(consumed).toEqual({ ok: true, remaining: 9 });
    expect(countUnusedRecoveryCodes(db, user.id)).toBe(9);
    const stored = db
      .query('SELECT used_at FROM recovery_codes WHERE user_id = ? AND code_id = ?')
      .get(user.id, normalized.slice(0, 8));
    expect(stored.used_at).toBe('2026-03-02T00:00:00.000Z');

    expect(consumeRecoveryCode(db, user.id, target)).toEqual({ ok: false });
    expect(consumeRecoveryCode(db, user.id, '00000000-0000-0000-0000-0000-0000-0000-0000')).toEqual({ ok: false });
    expect(consumeRecoveryCode(db, user.id, 'not-a-code')).toEqual({ ok: false });
    expect(countUnusedRecoveryCodes(db, user.id)).toBe(9);
  });

  test('regeneration invalidates old unused codes and only the new codes work', () => {
    const { db, user } = seededDb();
    const first = generateRecoveryCodes(db, user.id);
    const second = generateRecoveryCodes(db, user.id);
    expect(consumeRecoveryCode(db, user.id, first[0])).toEqual({ ok: false });
    expect(consumeRecoveryCode(db, user.id, second[0]).ok).toBe(true);
    expect(db.query('SELECT COUNT(*) AS c FROM recovery_codes WHERE user_id = ?').get(user.id).c).toBe(10);
  });
});

describe('challenges', () => {
  test('are single-use, bound to purpose/user and expire after 5 minutes', () => {
    const { db, user } = seededDb();
    const now = 1_000_000_000;
    const created = createChallengeRow(db, { purpose: 'login', userId: user.id, nowMs: now });
    expect(created.id).toMatch(/^[0-9a-f]{32}$/);
    expect(created.challenge).toMatch(/^[A-Za-z0-9_-]{43}$/);

    let caught = null;
    try {
      consumeChallengeRow(db, {
        challengeId: created.id,
        purpose: 'step_up',
        userId: user.id,
        nowMs: now + 1000,
      });
    } catch (err) {
      caught = err;
    }
    expect(caught.code).toBe('CHALLENGE_INVALID');
    // Consumed regardless of the mismatch.
    caught = null;
    try {
      consumeChallengeRow(db, {
        challengeId: created.id,
        purpose: 'login',
        userId: user.id,
        nowMs: now + 1000,
      });
    } catch (err) {
      caught = err;
    }
    expect(caught.code).toBe('CHALLENGE_INVALID');

    const expired = createChallengeRow(db, { purpose: 'login', userId: user.id, nowMs: now });
    caught = null;
    try {
      consumeChallengeRow(db, {
        challengeId: expired.id,
        purpose: 'login',
        userId: user.id,
        nowMs: now + 300001,
      });
    } catch (err) {
      caught = err;
    }
    expect(caught.code).toBe('CHALLENGE_EXPIRED');

    const wrongUser = createChallengeRow(db, { purpose: 'login', userId: user.id, nowMs: now });
    caught = null;
    try {
      consumeChallengeRow(db, {
        challengeId: wrongUser.id,
        purpose: 'login',
        userId: user.id + 1,
        nowMs: now,
      });
    } catch (err) {
      caught = err;
    }
    expect(caught.code).toBe('CHALLENGE_INVALID');

    const valid = createChallengeRow(db, { purpose: 'register', userId: user.id, nowMs: now });
    const taken = consumeChallengeRow(db, {
      challengeId: valid.id,
      purpose: 'register',
      userId: user.id,
      nowMs: now + 299999,
    });
    expect(taken.challenge).toMatch(/^[A-Za-z0-9_-]+$/);
    caught = null;
    try {
      consumeChallengeRow(db, {
        challengeId: valid.id,
        purpose: 'register',
        userId: user.id,
        nowMs: now + 1,
      });
    } catch (err) {
      caught = err;
    }
    expect(caught.code).toBe('CHALLENGE_INVALID');

    const old = createChallengeRow(db, { purpose: 'step_up', userId: user.id, nowMs: now });
    db.query('UPDATE webauthn_challenges SET expires_at = ? WHERE id = ?').run(
      new Date(now - 1).toISOString(),
      old.id
    );
    expect(deleteExpiredChallenges(db, now)).toBeGreaterThanOrEqual(1);
    expect(db.query('SELECT id FROM webauthn_challenges WHERE id = ?').get(old.id)).toBeNull();
  });

  test('validatePasskeyName trims and enforces 1-80 chars', () => {
    expect(validatePasskeyName('  Laptop  ')).toBe('Laptop');
    for (const bad of ['', '   ', 'x'.repeat(81), null, 123]) {
      let caught = null;
      try {
        validatePasskeyName(bad);
      } catch (err) {
        caught = err;
      }
      expect(caught.code).toBe('INVALID_PASSKEY_NAME');
    }
  });
});

describe('step-up store and recovery session grant', () => {
  test('issued tokens are single-use, expire after 5 minutes and are bound to user+session', () => {
    let now = 5000;
    const store = createStepUpStore({ now: () => now });
    const token = store.issue({ userId: 1, sessionId: 10 });
    expect(token).toMatch(/^[0-9a-f]{32}$/);
    expect(store.consume({ token, userId: 2, sessionId: 10 })).toBe(false);
    // Failed wrong-binding consume still removed the single-use token.
    expect(store.consume({ token, userId: 1, sessionId: 10 })).toBe(false);

    const token2 = store.issue({ userId: 1, sessionId: 10 });
    expect(store.consume({ token: token2, userId: 1, sessionId: 11 })).toBe(false);
    const token3 = store.issue({ userId: 1, sessionId: 10 });
    expect(store.consume({ token: token3, userId: 1, sessionId: 10 })).toBe(true);
    expect(store.consume({ token: token3, userId: 1, sessionId: 10 })).toBe(false);

    const token4 = store.issue({ userId: 1, sessionId: 10 });
    now += STEP_UP_TTL_MS + 1;
    expect(store.consume({ token: token4, userId: 1, sessionId: 10 })).toBe(false);

    const token5 = store.issue({ userId: 1, sessionId: 10 });
    store.clearSession(10);
    expect(store.consume({ token: token5, userId: 1, sessionId: 10 })).toBe(false);
  });

  test('requireStepUp accepts a fresh recovery-login session (<= 10 min) or a valid bound token', () => {
    let now = 10_000_000;
    const store = createStepUpStore({ now: () => now });
    const createdAt = new Date(now - 1000).toISOString();
    const recoverySession = { id: 5, userId: 1, createdAt, recoveryLogin: true };
    expect(hasRecoveryStepUpGrant(recoverySession, now)).toBe(true);
    expect(requireStepUp({ stepUpStore: store, now: () => now }, recoverySession, undefined)).toEqual({
      recovery: true,
      tokenUsed: false,
    });
    expect(
      hasRecoveryStepUpGrant(recoverySession, now + 600000 + 1)
    ).toBe(false);

    const normalSession = { id: 6, userId: 1, createdAt, recoveryLogin: false };
    let caught = null;
    try {
      requireStepUp({ stepUpStore: store, now: () => now }, normalSession, undefined);
    } catch (err) {
      caught = err;
    }
    expect(caught.code).toBe('STEP_UP_REQUIRED');
    expect(caught.status).toBe(403);

    const token = store.issue({ userId: 1, sessionId: normalSession.id });
    expect(requireStepUp({ stepUpStore: store, now: () => now }, normalSession, token)).toEqual({
      recovery: false,
      tokenUsed: true,
    });
    caught = null;
    try {
      requireStepUp({ stepUpStore: store, now: () => now }, normalSession, token);
    } catch (err) {
      caught = err;
    }
    expect(caught.code).toBe('STEP_UP_REQUIRED');
  });
});

describe('auth mode resolution', () => {
  test('password account vs passkey account vs no account', () => {
    const emptyDb = openDatabase(':memory:');
    expect(resolveAuthMode(emptyDb)).toBeNull();

    const passwordDb = openDatabase(':memory:');
    const user = seedUser(passwordDb, { email: 'pw@example.com', passwordHash: 'hash' });
    expect(resolveAuthMode(passwordDb, user.id)).toBe('password');

    const passkeyDb = openDatabase(':memory:');
    const pkUser = seedUser(passkeyDb, { email: 'pk@example.com', passwordHash: '' });
    passkeyDb
      .query(
        `INSERT INTO webauthn_credentials
           (user_id, credential_id, public_key, alg, sign_count, transports, name, aaguid, backed_up, created_at)
         VALUES (?, 'cred', 'key', -7, 0, 'internal', 'Passkey', NULL, 0, ?)`
      )
      .run(pkUser.id, new Date().toISOString());
    expect(resolveAuthMode(passkeyDb, pkUser.id)).toBe('passkey');

    // Credential exists even if a stale password hash remains -> passkey.
    const mixedDb = openDatabase(':memory:');
    const mixedUser = seedUser(mixedDb, { email: 'mixed@example.com', passwordHash: 'hash' });
    mixedDb
      .query(
        `INSERT INTO webauthn_credentials
           (user_id, credential_id, public_key, alg, sign_count, transports, name, aaguid, backed_up, created_at)
         VALUES (?, 'cred', 'key', -7, 0, 'internal', 'Passkey', NULL, 0, ?)`
      )
      .run(mixedUser.id, new Date().toISOString());
    expect(resolveAuthMode(mixedDb, mixedUser.id)).toBe('passkey');
    void user;
    void pkUser;
  });
});

describe('shared password policy parity', () => {
  test('client and server report the same min/max, blocklist matches and codes/messages', async () => {
    const loader = createAmdLoader({
      jsDir: path.join(ROOT, 'src/client/js'),
      templatesDir: path.join(ROOT, 'src/client/templates'),
      handlebars: null,
    });
    const policyFile = JSON.parse(
      fs.readFileSync(path.join(ROOT, 'src/client/js/util/password-policy.json'), 'utf8')
    );
    expect(policyFile.minLength).toBe(15);
    expect(policyFile.maxLength).toBe(200);
    expect(policyFile.commonPasswords).toContain('passwordpassword');
    expect(policyFile.commonPasswords).toContain('123456789012345');
    expect(policyFile.commonPasswords).toContain('qwertyuiopasdfg');
    expect(policyFile.commonPasswords).toContain('letmeinletmein');
    expect(policyFile.commonPasswords).toContain('iloveyouiloveyou');
    const clientPolicy = loader.load('util/password-policy');
    expect(clientPolicy.MIN_PASSWORD_LENGTH).toBe(MIN_PASSWORD_LENGTH);
    expect(clientPolicy.MAX_PASSWORD_LENGTH).toBe(MAX_PASSWORD_LENGTH);
    expect(clientPolicy.MIN_PASSWORD_LENGTH).toBe(15);
    expect(clientPolicy.MAX_PASSWORD_LENGTH).toBe(200);
    expect(clientPolicy.countCodePoints('😀'.repeat(15))).toBe(15);

    const cases = [
      { password: 'a'.repeat(14), email: 'me@example.com' },
      { password: 'a'.repeat(15), email: 'me@example.com' },
      { password: 'a'.repeat(200), email: 'me@example.com' },
      { password: 'a'.repeat(201), email: 'me@example.com' },
      { password: '😀'.repeat(14), email: 'me@example.com' },
      { password: '😀'.repeat(15), email: 'me@example.com' },
      { password: 'passwordpassword', email: 'me@example.com' },
      { password: 'PASSWORDPASSWORD', email: 'me@example.com' },
      { password: 'alicealice', email: 'alice@example.com' },
      { password: 'aliceandbobaliceandbob', email: 'aliceandbob@example.com' },
      { password: 'alicebuujai', email: ' Alice@Example.com ' },
      { password: 'unrelated-passphrase-2026', email: 'alice@example.com' },
    ];
    for (const { password, email } of cases) {
      const clientResult = clientPolicy.validateNewPassword(password, { email });
      let serverResult;
      try {
        validateNewPassword(password, { email });
        serverResult = { ok: true };
      } catch (err) {
        serverResult = { ok: false, code: err.code, message: err.message };
      }
      expect(serverResult.ok, password).toBe(clientResult.ok);
      if (!serverResult.ok) {
        expect(clientResult.code, password).toBe(serverResult.code);
        expect(clientResult.message, password).toBe(serverResult.message);
      }
    }
  });
});
