import { describe, expect, test } from 'bun:test';
import { openDatabase } from '../src/server/db/index.js';
import { seedUser, seedAuth } from './helpers/auth.js';
import {
  COOKIE_NAME,
  ARGON2_OPTIONS,
  MIN_PASSWORD_LENGTH,
  MAX_PASSWORD_LENGTH,
  MAX_FAILED_PASSWORD_ATTEMPTS,
  PASSWORD_LOCKOUT_MS,
  normalizeEmail,
  validateEmail,
  validatePassword,
  validateNewPassword,
  hashPassword,
  verifyPassword,
  generateToken,
  hashToken,
  cookieHeader,
  clearCookieHeader,
  parseSessionCookie,
  checkPasswordLock,
  recordPasswordFailure,
  resetPasswordFailures,
  createSession,
  findSession,
  getAccountIdleTimeout,
  resolveAuthMode,
  deleteAccountData,
  touchSessionActivity,
} from '../src/server/services/auth.js';

describe('auth primitives', () => {
  test('argon2id hash uses tuned options, verifies the right password and rejects a different one', async () => {
    expect(ARGON2_OPTIONS).toEqual({ algorithm: 'argon2id', memoryCost: 19456, timeCost: 2 });
    const hash = await hashPassword('correct horse battery staple');
    expect(hash).not.toBe('correct horse battery staple');
    expect(hash).toContain('argon2id');
    expect(hash).toContain('m=19456');
    expect(await verifyPassword('correct horse battery staple', hash)).toBe(true);
    expect(await verifyPassword('wrong password', hash)).toBe(false);
  });

  test('normalizeEmail trims and lower-cases', () => {
    expect(normalizeEmail(' Me@Example.com ')).toBe('me@example.com');
  });

  test('validateEmail rejects malformed and empty emails', () => {
    for (const value of ['not-an-email', '', '  ', 'a@b', 'a b@c.com']) {
      try {
        validateEmail(value);
        throw new Error('should have thrown for ' + JSON.stringify(value));
      } catch (err) {
        expect(err.code).toBe('INVALID_EMAIL');
      }
    }
    expect(validateEmail(' Me@Example.com ')).toBe('me@example.com');
  });

  test('validateEmail rejects an email longer than 254 chars', () => {
    const email = 'a'.repeat(243) + '@example.com';
    expect(email.length).toBe(255);
    try {
      validateEmail(email);
      throw new Error('should have thrown');
    } catch (err) {
      expect(err.code).toBe('INVALID_EMAIL');
    }
  });

  test('validatePassword enforces 15-200 code points without trimming', () => {
    expect(MIN_PASSWORD_LENGTH).toBe(15);
    expect(MAX_PASSWORD_LENGTH).toBe(200);
    for (const bad of ['short', 'x'.repeat(14), 'x'.repeat(201), 12345678]) {
      try {
        validatePassword(bad);
        throw new Error('should have thrown');
      } catch (err) {
        expect(err.code).toBe('INVALID_PASSWORD');
        if (typeof bad === 'string' && bad.length > 0) {
          expect(err.message).toBe('Password must be between 15 and 200 characters');
        }
      }
    }
    expect(validatePassword('x'.repeat(15))).toBe('x'.repeat(15));
    expect(validatePassword('x'.repeat(200))).toBe('x'.repeat(200));
    expect(validatePassword('  spaced passphrase  ')).toBe('  spaced passphrase  ');
  });

  test('code point counting rejects 14 emoji and accepts 15 emoji', () => {
    const emoji14 = '😀'.repeat(14);
    expect(emoji14.length).toBe(28);
    expect(() => validatePassword(emoji14)).toThrow();
    try {
      validatePassword(emoji14);
    } catch (err) {
      expect(err.code).toBe('INVALID_PASSWORD');
    }
    expect(validatePassword('😀'.repeat(15))).toBe('😀'.repeat(15));
  });

  test('leading/trailing spaces are preserved and hash distinctly', async () => {
    const withSpaces = '  passphrase 2026  ';
    const trimmed = 'passphrase 2026';
    expect(validatePassword(withSpaces)).toBe(withSpaces);
    const hash = await hashPassword(withSpaces);
    expect(await verifyPassword(withSpaces, hash)).toBe(true);
    expect(await verifyPassword(trimmed, hash)).toBe(false);
  });

  test('validateNewPassword rejects blocklisted passwords and context entries', () => {
    try {
      validateNewPassword('passwordpassword');
      throw new Error('should have thrown');
    } catch (err) {
      expect(err.code).toBe('PASSWORD_BLOCKED');
      expect(err.message).toBe(
        'This password is too common or easy to guess. Choose a different password.'
      );
    }
    expect(() => validateNewPassword('aliceandbobaliceandbob', { email: 'aliceandbob@example.com' })).toThrow();
  });

  test('generateToken produces 43 base64url chars and hashToken is 64 lowercase hex', () => {
    const token = generateToken();
    expect(token).toHaveLength(43);
    expect(/^[A-Za-z0-9_-]{43}$/.test(token)).toBe(true);

    const hash = hashToken(token);
    expect(hash).toHaveLength(64);
    expect(/^[0-9a-f]{64}$/.test(hash)).toBe(true);
    expect(hash).not.toBe(token);
    expect(hashToken(token)).toBe(hash);
    expect(generateToken()).not.toBe(token);
  });

  test('cookieHeader omits Secure over HTTP and adds it over HTTPS', () => {
    const http = cookieHeader('tok');
    expect(http).toContain(`${COOKIE_NAME}=tok`);
    expect(http).toContain('HttpOnly');
    expect(http).toContain('Path=/');
    expect(http).toContain('SameSite=Lax');
    expect(http).toContain('Max-Age=2592000');
    expect(http).not.toContain('Secure');

    const https = cookieHeader('tok', { secure: true });
    expect(https).toContain('Secure');

    const cleared = clearCookieHeader();
    expect(cleared).toContain(`${COOKIE_NAME}=;`);
    expect(cleared).toContain('Max-Age=0');
  });

  test('parseSessionCookie finds the session token among other cookies and caps length at 256', () => {
    expect(parseSessionCookie('other=1; buujai_session=abc.def; x=2')).toBe('abc.def');
    expect(parseSessionCookie('other=1')).toBeNull();
    expect(parseSessionCookie(null)).toBeNull();
    expect(parseSessionCookie('buujai_session=' + 'a'.repeat(256))).toBe('a'.repeat(256));
    expect(parseSessionCookie('buujai_session=' + 'a'.repeat(257))).toBeNull();
  });
});

describe('028 multi-account auth helpers', () => {
  test('per-account auth mode, idle timeout, session activity and suspended-session rejection', () => {
    const db = openDatabase(':memory:');
    const a = seedAuth(db, { email: 'a@example.com', passwordHash: 'hash-a' });
    const b = seedAuth(db, { email: 'b@example.com', passwordHash: '' });
    expect(resolveAuthMode(db, a.userId)).toBe('password');
    expect(resolveAuthMode(db, b.userId)).toBeNull();
    db.query(
      "INSERT INTO webauthn_credentials (user_id, credential_id, public_key, alg, sign_count, transports, name, aaguid, backed_up, created_at) VALUES (?, 'cred-b', 'key', -7, 0, 'internal', 'P', NULL, 0, ?)"
    ).run(b.userId, new Date().toISOString());
    expect(resolveAuthMode(db, b.userId)).toBe('passkey');
    expect(resolveAuthMode(db, 99999)).toBeNull();

    db.query('UPDATE users SET idle_timeout_minutes = 2 WHERE id = ?').run(a.userId);
    db.query('UPDATE users SET idle_timeout_minutes = NULL WHERE id = ?').run(b.userId);
    expect(getAccountIdleTimeout(db, a.userId)).toBe(2);
    expect(getAccountIdleTimeout(db, b.userId)).toBeNull();
    expect(getAccountIdleTimeout(db, 99999)).toBe(30);

    const old = new Date(Date.now() - 120000).toISOString();
    db.query('UPDATE users SET last_active_at = ? WHERE id = ?').run(old, a.userId);
    db.query('UPDATE sessions SET last_seen_at = ? WHERE id = ?').run(old, a.sessionId);
    const seen = findSession(db, a.token);
    expect(seen).toBeTruthy();
    expect(db.query('SELECT last_active_at FROM users WHERE id = ?').get(a.userId).last_active_at).not.toBe(old);
    const oldActive = new Date(Date.now() - 120000).toISOString();
    db.query('UPDATE users SET last_active_at = ? WHERE id = ?').run(oldActive, a.userId);
    touchSessionActivity(db, a.sessionId, a.userId);
    expect(db.query('SELECT last_active_at FROM users WHERE id = ?').get(a.userId).last_active_at).not.toBe(oldActive);

    db.query("UPDATE users SET status = 'suspended' WHERE id = ?").run(a.userId);
    expect(findSession(db, a.token)).toBeNull();
    db.query("UPDATE users SET status = 'active' WHERE id = ?").run(a.userId);
    expect(findSession(db, a.token)).toBeTruthy();
  });

  test('deleteAccountData removes only the target account rows and finalizes legacy tables only for the owner', () => {
    const db = openDatabase(':memory:');
    const owner = seedAuth(db, { email: 'owner@example.com' });
    const other = seedAuth(db, { email: 'other@example.com' });
    for (const auth of [owner, other]) {
      db.query(
        "INSERT INTO data_vault (user_id, version, alg, kdf, iterations, salt, iv, ciphertext, created_at, updated_at) VALUES (?, 3, 'AES-GCM', 'KDF', 650000, 's', 'i', 'c', '2026-01-01', '2026-01-01')"
      ).run(auth.userId);
      db.query(
        "INSERT INTO encrypted_records (user_id, id, iv, ciphertext, updated_at) VALUES (?, ?, 'i', 'c', '2026-01-01')"
      ).run(auth.userId, (auth.userId === owner.userId ? 'a' : 'b').repeat(32));
      db.query(
        "INSERT INTO recovery_codes (user_id, code_id, secret_hash, used_at, created_at) VALUES (?, ?, 'h', NULL, '2026-01-01')"
      ).run(auth.userId, (auth.userId === owner.userId ? 'AAAA' : 'BBBB') + '0000');
      db.query(
        "INSERT INTO webauthn_credentials (user_id, credential_id, public_key, alg, sign_count, transports, name, aaguid, backed_up, created_at) VALUES (?, ?, 'key', -7, 0, 'internal', 'P', NULL, 0, '2026-01-01')"
      ).run(auth.userId, 'cred-' + auth.userId);
      db.query(
        "INSERT INTO webauthn_challenges (id, challenge, purpose, user_id, created_at, expires_at) VALUES (?, 'c', 'login', ?, '2026-01-01', '2030-01-01')"
      ).run((auth.userId === owner.userId ? '1' : '2').repeat(32), auth.userId);
    }
    db.run('CREATE TABLE transactions (id INTEGER PRIMARY KEY, marker TEXT)');
    db.query("INSERT INTO transactions (marker) VALUES ('legacy')").run();
    db.query("UPDATE app_meta SET value = 'pending' WHERE key = 'data_migration'").run();

    const otherResult = deleteAccountData(db, other.userId);
    expect(otherResult.deleted).toBe(true);
    expect(otherResult.finalizedLegacy).toBe(false);
    expect(db.query('SELECT COUNT(*) AS c FROM users WHERE id = ?').get(other.userId).c).toBe(0);
    expect(db.query('SELECT COUNT(*) AS c FROM sessions WHERE user_id = ?').get(other.userId).c).toBe(0);
    expect(db.query('SELECT COUNT(*) AS c FROM data_vault WHERE user_id = ?').get(other.userId).c).toBe(0);
    expect(db.query('SELECT COUNT(*) AS c FROM encrypted_records WHERE user_id = ?').get(other.userId).c).toBe(0);
    expect(db.query('SELECT COUNT(*) AS c FROM recovery_codes WHERE user_id = ?').get(other.userId).c).toBe(0);
    expect(db.query('SELECT COUNT(*) AS c FROM webauthn_credentials WHERE user_id = ?').get(other.userId).c).toBe(0);
    expect(db.query('SELECT COUNT(*) AS c FROM webauthn_challenges WHERE user_id = ?').get(other.userId).c).toBe(0);
    expect(db.query('SELECT COUNT(*) AS c FROM transactions').get().c).toBe(1);
    expect(db.query("SELECT value FROM app_meta WHERE key = 'data_migration'").get().value).toBe('pending');
    expect(db.query('SELECT COUNT(*) AS c FROM users WHERE id = ?').get(owner.userId).c).toBe(1);
    expect(db.query('SELECT COUNT(*) AS c FROM sessions WHERE user_id = ?').get(owner.userId).c).toBe(1);
    expect(db.query("SELECT name FROM sqlite_master WHERE type='table' AND name='transactions'").get()).toBeTruthy();

    const ownerResult = deleteAccountData(db, owner.userId);
    expect(ownerResult.deleted).toBe(true);
    expect(ownerResult.finalizedLegacy).toBe(true);
    expect(db.query('SELECT COUNT(*) AS c FROM users').get().c).toBe(0);
    expect(db.query("SELECT name FROM sqlite_master WHERE type='table' AND name='transactions'").get()).toBeNull();
    expect(db.query("SELECT value FROM app_meta WHERE key = 'data_migration'").get().value).toBe('done');
  });
});

describe('persistent password lockout helpers (021)', () => {
  function freshUser(db) {
    seedUser(db, { email: 'lock@example.com', passwordHash: 'hash' });
    return db.query('SELECT id FROM users WHERE email = ?').get('lock@example.com').id;
  }

  test('4 failures do not lock; 5th locks for 5 minutes; locked check does not change counters', () => {
    const db = openDatabase(':memory:');
    const userId = freshUser(db);
    const now = 1_000_000_000;
    expect(MAX_FAILED_PASSWORD_ATTEMPTS).toBe(5);
    expect(PASSWORD_LOCKOUT_MS).toBe(300000);
    for (let i = 0; i < 4; i++) {
      const result = recordPasswordFailure(db, userId, now);
      expect(result.locked).toBe(false);
      expect(checkPasswordLock(db, userId, now)).toEqual({ locked: false, retryAfterSec: 0 });
    }
    const fifth = recordPasswordFailure(db, userId, now);
    expect(fifth.locked).toBe(true);
    const row = db.query('SELECT * FROM users WHERE id = ?').get(userId);
    expect(row.failed_login_attempts).toBe(5);
    expect(row.locked_until).toBe(new Date(now + PASSWORD_LOCKOUT_MS).toISOString());

    const check = checkPasswordLock(db, userId, now + 1000);
    expect(check.locked).toBe(true);
    expect(check.retryAfterSec).toBe(299);
    const after = db.query('SELECT * FROM users WHERE id = ?').get(userId);
    expect(after.failed_login_attempts).toBe(5);
    expect(after.locked_until).toBe(row.locked_until);
  });

  test('expired lock lazily resets attempts; resetPasswordFailures clears attempts/lock', () => {
    const db = openDatabase(':memory:');
    const userId = freshUser(db);
    const now = 2_000_000_000;
    for (let i = 0; i < 5; i++) recordPasswordFailure(db, userId, now);
    const expired = checkPasswordLock(db, userId, now + PASSWORD_LOCKOUT_MS + 1);
    expect(expired).toEqual({ locked: false, retryAfterSec: 0 });
    const row = db.query('SELECT * FROM users WHERE id = ?').get(userId);
    expect(row.failed_login_attempts).toBe(0);
    expect(row.locked_until).toBeNull();

    for (let i = 0; i < 3; i++) recordPasswordFailure(db, userId, now);
    expect(db.query('SELECT failed_login_attempts FROM users WHERE id = ?').get(userId).failed_login_attempts).toBe(3);
    resetPasswordFailures(db, userId);
    const cleared = db.query('SELECT * FROM users WHERE id = ?').get(userId);
    expect(cleared.failed_login_attempts).toBe(0);
    expect(cleared.locked_until).toBeNull();
  });
});
