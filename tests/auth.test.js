import { describe, expect, test } from 'bun:test';
import {
  COOKIE_NAME,
  normalizeEmail,
  validateEmail,
  validatePassword,
  hashPassword,
  verifyPassword,
  generateToken,
  hashToken,
  cookieHeader,
  clearCookieHeader,
  parseSessionCookie,
} from '../src/server/services/auth.js';

describe('auth primitives', () => {
  test('argon2id hash verifies the right password and rejects a different one', async () => {
    const hash = await hashPassword('correct horse battery staple');
    expect(hash).not.toBe('correct horse battery staple');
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

  test('validatePassword enforces the 8-200 length bounds without trimming', () => {
    for (const bad of ['short', 'x'.repeat(7), 'x'.repeat(201), 12345678]) {
      try {
        validatePassword(bad);
        throw new Error('should have thrown');
      } catch (err) {
        expect(err.code).toBe('INVALID_PASSWORD');
      }
    }
    expect(validatePassword('x'.repeat(8))).toBe('xxxxxxxx');
    expect(validatePassword('x'.repeat(200))).toBe('x'.repeat(200));
    expect(validatePassword('  spaced  ')).toBe('  spaced  ');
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

  test('parseSessionCookie finds the session token among other cookies', () => {
    expect(parseSessionCookie('other=1; buujai_session=abc.def; x=2')).toBe('abc.def');
    expect(parseSessionCookie('other=1')).toBeNull();
    expect(parseSessionCookie(null)).toBeNull();
  });
});
