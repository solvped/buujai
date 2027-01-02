import { describe, expect, test } from 'bun:test';
import { openDatabase } from '../../src/server/db/index.js';
import { hashPassword } from '../../src/server/services/auth.js';
import { seedUser } from '../helpers/auth.js';
import { createEnv, sleep } from './env.js';
import { FIXTURE_PASSWORD } from './fixtures.js';
import { useTestClock } from '../helpers/clock.js';

useTestClock();

const EMAIL = 'me@example.com';

async function accountDb() {
  const db = openDatabase(':memory:');
  seedUser(db, { email: EMAIL, passwordHash: await hashPassword(FIXTURE_PASSWORD) });
  return db;
}

function fillLogin(env, email, password) {
  env.type(env.$('#login-email'), email);
  env.type(env.$('#login-password'), password);
  env.click(env.$('#login-submit'));
}

describe('021 security hardening — browser acceptance', () => {
  test('setup shows the shared blocklisted-password policy message and creates no account', async () => {
    const env = await createEnv({ hash: '#/setup', auth: false });
    await env.waitFor(() => env.$('#setup-form'), { label: 'setup form' });
    env.type(env.$('#setup-email'), EMAIL);
    env.type(env.$('#setup-password'), 'passwordpassword');
    env.type(env.$('#setup-password-confirm'), 'passwordpassword');
    env.click(env.$('#setup-submit'));
    const error = await env.waitFor(() => env.$('#auth-error'), { label: 'blocked password error' });
    expect(error.textContent.trim()).toBe(
      'This password is too common or easy to guess. Choose a different password.'
    );
    expect(env.fetchLog.some((f) => f.url === '/api/session/setup')).toBe(false);
    expect(env.db.query('SELECT COUNT(*) AS c FROM users').get().c).toBe(0);
  });

  test('login displays real account-lockout 429 server messages', async () => {
    const db = await accountDb();
    const env = await createEnv({ hash: '#/login', db, auth: false });
    await env.waitFor(() => env.$('#login-form'), { label: 'login form' });
    for (let i = 1; i <= 5; i++) {
      fillLogin(env, EMAIL, 'wrong-passphrase-2026');
      await env.waitFor(
        () => env.db.query('SELECT failed_login_attempts FROM users').get().failed_login_attempts === i,
        { label: 'failed login ' + i, timeout: 8000 }
      );
      await env.waitFor(() => env.$('#login-submit') && !env.$('#login-submit').disabled, {
        label: 'login rendered after failure ' + i,
      });
    }
    fillLogin(env, EMAIL, FIXTURE_PASSWORD);
    const error = await env.waitFor(
      () =>
        env.$('#auth-error') &&
        env.$('#auth-error').textContent.includes('Too many failed password attempts.') &&
        env.$('#auth-error'),
      { label: 'lockout message', timeout: 5000 }
    );
    expect(error.textContent).toMatch(
      /Too many failed password attempts\. Try again in \d+ seconds\./
    );
    expect(env.$('#login-form')).toBeTruthy();
  }, 30000);

  test('login displays client-limit and general-limiter 429 server messages', async () => {
    const db = await accountDb();
    const env = await createEnv({ hash: '#/login', db, auth: false });
    await env.waitFor(() => env.$('#login-form'), { label: 'login form' });
    const api = env.loader.load('api');
    const originalLogin = api.session.login;
    try {
      api.session.login = function () {
        return Promise.reject({
          code: 'TOO_MANY_ATTEMPTS',
          message: 'Too many attempts. Try again in 42 seconds.',
        });
      };
      fillLogin(env, EMAIL, FIXTURE_PASSWORD);
      let error = await env.waitFor(
        () =>
          env.$('#auth-error') &&
          env.$('#auth-error').textContent.includes('Too many attempts.') &&
          env.$('#auth-error'),
        { label: 'client limit message' }
      );
      expect(error.textContent.trim()).toBe('Too many attempts. Try again in 42 seconds.');

      api.session.login = function () {
        return Promise.reject({
          code: 'RATE_LIMITED',
          message: 'Too many requests. Try again in 7 seconds.',
        });
      };
      fillLogin(env, EMAIL, FIXTURE_PASSWORD);
      error = await env.waitFor(
        () =>
          env.$('#auth-error') &&
          env.$('#auth-error').textContent.includes('Too many requests.') &&
          env.$('#auth-error'),
        { label: 'general limiter message' }
      );
      expect(error.textContent.trim()).toBe('Too many requests. Try again in 7 seconds.');
    } finally {
      api.session.login = originalLogin;
    }
  }, 20000);

  test('settings password change rejects a 14-character new password client-side without an API call', async () => {
    const env = await createEnv({ hash: '#/settings/security' });
    await env.waitFor(() => env.$('#change-password-form'), { label: 'password card' });
    const callsBefore = env.fetchLog.filter((f) => f.url === '/api/account/password').length;
    env.type(env.$('#current-password'), FIXTURE_PASSWORD);
    env.type(env.$('#new-password'), 'x'.repeat(14));
    env.type(env.$('#confirm-password'), 'x'.repeat(14));
    env.click(env.$('#change-password-submit'));
    const error = await env.waitFor(() => env.$('#change-password-error'), { label: 'min length error' });
    expect(error.textContent).toContain('Password must be between 15 and 200 characters');
    expect(env.fetchLog.filter((f) => f.url === '/api/account/password').length).toBe(callsBefore);
    await sleep(10);
  });
});
