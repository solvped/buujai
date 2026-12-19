import { describe, expect, test } from 'bun:test';
import { openDatabase } from '../../src/server/db/index.js';
import { hashPassword } from '../../src/server/services/auth.js';
import { seedUser } from '../helpers/auth.js';
import { createEnv } from './env.js';
import { seedVault } from './fixtures.js';

const EMAIL = 'me@example.com';
const PASSWORD = 'password123';

/** Insert a real account (with an argon2id hash) into a fresh db. */
async function accountDb() {
  const db = openDatabase(':memory:');
  const passwordHash = await hashPassword(PASSWORD);
  seedUser(db, { email: EMAIL, passwordHash });
  return db;
}

function fillLogin(env, email, password) {
  env.type(env.$('#login-email'), email);
  env.type(env.$('#login-password'), password);
}

function fillSetup(env, email, password, confirm) {
  env.type(env.$('#setup-email'), email);
  env.type(env.$('#setup-password'), password);
  env.type(env.$('#setup-password-confirm'), confirm);
}

describe('004 auth — UI acceptance', () => {
  test('fresh database boots to #/setup at any hash and renders #setup-form', async () => {
    const env = await createEnv({ hash: '#/reports/2026', auth: false });
    expect(env.window.location.hash).toBe('#/setup');
    expect(env.$('#setup-form')).toBeTruthy();
    expect(env.$('#setup-email')).toBeTruthy();
  });

  test('a matching setup form creates the account and lands on #/ with the nav email', async () => {
    const env = await createEnv({ hash: '#/setup', auth: false });
    fillSetup(env, EMAIL, PASSWORD, PASSWORD);
    env.click(env.$('#setup-submit'));

    await env.waitFor(() => env.$('#nav-user-email'), { label: 'nav user email' });
    expect(env.fetchLog.some((f) => f.method === 'POST' && f.url === '/api/session/setup')).toBe(true);
    expect(env.$('#nav-user-email').textContent.trim()).toBe(EMAIL);

    // Login/setup navigates to `#/`, which the reports view redirects to the
    // default `/reports/<year>` route.
    await env.waitFor(() => env.$('#report-year'), { label: 'app shell / report view rendered' });
    const hash = env.window.location.hash;
    expect(hash === '#/' || hash.indexOf('#/reports/') === 0).toBe(true);

    const stored = env.db.query('SELECT email FROM users').get();
    expect(stored.email).toBe(EMAIL);
  });

  test('mismatching passwords show an error without calling the setup API', async () => {
    const env = await createEnv({ hash: '#/setup', auth: false });
    fillSetup(env, EMAIL, PASSWORD, 'password456');
    env.click(env.$('#setup-submit'));

    const error = await env.waitFor(() => env.$('#auth-error'), { label: 'auth error' });
    expect(error.textContent).toContain('Passwords do not match');
    expect(env.fetchLog.filter((f) => f.url === '/api/session/setup')).toHaveLength(0);
  });

  test('an unauthenticated visit to a protected route redirects to #/login?next=…', async () => {
    const db = await accountDb();
    const env = await createEnv({ hash: '#/reports/2026', db, auth: false });

    expect(env.window.location.hash).toBe('#/login?next=%2Freports%2F2026');
    expect(env.$('#login-form')).toBeTruthy();
  });

  test('login on #/login?next=… returns to the originally requested route', async () => {
    const db = await accountDb();
    const env = await createEnv({ hash: '#/login?next=%2Freports%2F2026', db, auth: false });
    expect(env.$('#login-form')).toBeTruthy();

    fillLogin(env, EMAIL, PASSWORD);
    env.click(env.$('#login-submit'));

    await env.waitFor(() => env.window.location.hash === '#/reports/2026', { label: 'redirect to next' });
    await env.waitFor(() => env.$('#report-year'), { label: 'report view rendered' });
  });

  test('a wrong password shows "Invalid email or password" and stays on #/login', async () => {
    const db = await accountDb();
    const env = await createEnv({ hash: '#/login', db, auth: false });
    fillLogin(env, EMAIL, 'wrong-password');
    env.click(env.$('#login-submit'));

    const error = await env.waitFor(() => env.$('#auth-error'), { label: 'auth error', timeout: 3000 });
    expect(error.textContent).toContain('Invalid email or password');
    expect(env.window.location.hash.indexOf('#/login')).toBe(0);
    expect(env.$('#login-form')).toBeTruthy();
  });

  test('logout calls the API, navigates to #/login, and subsequent protected visits redirect', async () => {
    const env = await createEnv({ hash: '#/import' });
    const logout = await env.waitFor(() => env.$('#logout-button'), { label: 'logout button' });
    env.click(logout);

    await env.waitFor(() => env.fetchLog.some((f) => f.method === 'POST' && f.url === '/api/session/logout'), {
      label: 'logout API call',
    });
    await env.waitFor(() => env.window.location.hash === '#/login', { label: 'navigated to #/login' });
    await env.waitFor(() => env.$('#login-form'), { label: 'login form' });
    expect(env.$('#logout-button')).toBeNull();

    await env.goto('#/tags');
    await env.waitFor(() => env.window.location.hash.indexOf('#/login') === 0, { label: 'protected route redirects' });
    expect(env.$('#login-form')).toBeTruthy();
  });

  test('successful login auto-unlocks the vault; reloading with the session keeps it locked', async () => {
    const db = await accountDb();
    const prep = await createEnv({ hash: '#/transactions', db });
    await seedVault(
      prep,
      [
        {
          id: 'rr-1',
          match: 'word',
          pattern: 'John Smith',
          caseSensitive: false,
          flags: null,
          replacement: '***',
        },
      ],
      PASSWORD
    );

    const env = await createEnv({ hash: '#/login', db, auth: false });
    fillLogin(env, EMAIL, PASSWORD);
    env.click(env.$('#login-submit'));
    await env.waitFor(() => env.$('#nav-user-email'), { label: 'logged in', timeout: 12000 });

    await env.goto('#/privacy');
    await env.waitFor(() => env.$('tr[data-redaction-rule-id]'), {
      label: 'rules auto-unlocked after login',
      timeout: 10000,
    });
    expect(env.$('#vault-locked-card')).toBeNull();
    expect(env.$('#vault-password-modal')).toBeNull();
    expect(env.$('tr[data-redaction-rule-id] [data-redaction-pattern]').textContent).toBe('John Smith');

    await env.goto('#/import');
    await env.waitFor(() => env.$('#file-input'), { label: 'import wizard after login', timeout: 8000 });
    expect(env.$('#import-vault-locked-card')).toBeNull();

    // Reload with a valid session but no in-memory key: Import and Privacy lock.
    const reload = await createEnv({ hash: '#/import', db });
    await reload.waitFor(() => reload.$('#import-vault-locked-card'), { label: 'import locked after reload' });
    expect(reload.$('#file-input')).toBeNull();
    await reload.goto('#/privacy');
    await reload.waitFor(() => reload.$('#vault-locked-card'), { label: 'privacy locked after reload' });
    expect(reload.$('#redaction-rules-card')).toBeNull();
  }, 30000);

  test('a revoked session triggers the expired notice and redirects to #/login', async () => {
    const env = await createEnv({ hash: '#/import' });
    env.db.run('DELETE FROM sessions');

    await env.goto('#/tags');

    await env.waitFor(() => env.$('#login-form'), { label: 'redirected to login' });
    const notice = await env.waitFor(() => env.$('#auth-notice'), { label: 'expired notice' });
    expect(notice.textContent).toContain('Your session expired. Please sign in again.');
    expect(env.window.location.hash.indexOf('#/login')).toBe(0);
  });

  test('#/setup redirects to #/login when an account exists but is unauthenticated', async () => {
    const db = await accountDb();
    const env = await createEnv({ hash: '#/setup', db, auth: false });
    expect(env.window.location.hash).toBe('#/login');
    expect(env.$('#setup-form')).toBeNull();
    expect(env.$('#login-form')).toBeTruthy();
  });

  test('#/setup redirects to #/ when already authenticated', async () => {
    const env = await createEnv({ hash: '#/setup' });
    const hash = env.window.location.hash;
    expect(hash === '#/' || hash.indexOf('#/reports/') === 0).toBe(true);
    expect(env.$('#setup-form')).toBeNull();
  });

  test('an authenticated user on #/login is redirected to #/', async () => {
    const env = await createEnv({ hash: '#/login' });
    const hash = env.window.location.hash;
    expect(hash === '#/' || hash.indexOf('#/reports/') === 0).toBe(true);
    expect(env.$('#login-form')).toBeNull();
  });

  test('while a login submit is in flight the button is disabled with a spinner', async () => {
    const db = await accountDb();
    const env = await createEnv({ hash: '#/login', db, auth: false });
    fillLogin(env, EMAIL, PASSWORD);

    const form = env.$('#login-form');
    form.dispatchEvent(new env.window.Event('submit', { bubbles: true, cancelable: true }));

    const submit = env.$('#login-submit');
    expect(submit.disabled).toBe(true);
    expect(submit.querySelector('.spinner-border')).toBeTruthy();

    await env.waitFor(() => env.$('#nav-user-email'), { label: 'login completes' });
    const hash = env.window.location.hash;
    expect(hash === '#/' || hash.indexOf('#/reports/') === 0).toBe(true);
  });
});
