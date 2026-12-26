import { describe, expect, test } from 'bun:test';
import { openDatabase } from '../../src/server/db/index.js';
import { hashPassword } from '../../src/server/services/auth.js';
import { seedUser } from '../helpers/auth.js';
import { createEnv } from './env.js';
import { ensureFixtureVault } from './crypto-fixtures.js';
import { clientCrypto } from './fixtures.js';

const EMAIL = 'me@example.com';
const PASSWORD = 'test-passphrase-2026';

async function accountDb(opts = {}) {
  const db = openDatabase(':memory:');
  const passwordHash = await hashPassword(PASSWORD);
  seedUser(db, { email: EMAIL, passwordHash });
  if (opts.withVault) await ensureFixtureVault(db, { email: EMAIL, password: PASSWORD });
  return db;
}

function fillLogin(env, email, password, secretKey) {
  env.type(env.$('#login-email'), email);
  env.type(env.$('#login-password'), password);
  if (secretKey !== undefined && env.$('#login-secret-key')) env.type(env.$('#login-secret-key'), secretKey);
}

function fillSetup(env, email, password, confirm) {
  env.type(env.$('#setup-email'), email);
  env.type(env.$('#setup-password'), password);
  env.type(env.$('#setup-password-confirm'), confirm);
}

async function confirmRecoveryKit(env) {
  await env.waitFor(() => env.$('#recovery-kit-modal'), { label: 'recovery kit modal', timeout: 12000 });
  env.click(env.$('#recovery-kit-download'));
  await env.waitFor(() => env.$('#recovery-kit-confirm').disabled === false, { label: 'download unlocked Continue' });
  env.click(env.$('#recovery-kit-confirm'));
  await env.waitFor(() => env.$('#recovery-kit-modal') === null, { label: 'recovery kit closed', timeout: 12000 });
}

describe('004/010 auth — UI acceptance', () => {
  test('fresh database boots to #/setup at any hash and renders #setup-form without a zero-knowledge block', async () => {
    const env = await createEnv({ hash: '#/reports/2026', auth: false });
    expect(env.window.location.hash).toBe('#/setup');
    expect(env.$('#setup-form')).toBeTruthy();
    expect(env.$('#setup-email')).toBeTruthy();
    expect(env.$('#setup-zk-note')).toBeNull();
    expect(env.$('#auth-hero-zk')).toBeNull();
  });

  test('a matching setup form opens the recovery kit, creates the vault and lands on the app shell', async () => {
    const env = await createEnv({ hash: '#/setup', auth: false });
    fillSetup(env, EMAIL, PASSWORD, PASSWORD);
    env.click(env.$('#setup-submit'));

    await env.waitFor(() => env.$('#recovery-kit-modal'), { label: 'recovery kit modal', timeout: 12000 });
    expect(env.$('#recovery-kit-secret').textContent).toMatch(/^[0-9a-f]{8}(-[0-9a-f]{8}){3}$/);
    expect(env.$('#recovery-kit-remember').checked).toBe(true);
    expect(env.$('#recovery-kit-confirm').disabled).toBe(true);
    expect(env.$('#vault-password-modal')).toBeNull();

    env.click(env.$('#recovery-kit-download'));
    await env.waitFor(() => env.$('#recovery-kit-confirm').disabled === false, { label: 'Continue enabled' });
    env.click(env.$('#recovery-kit-confirm'));
    await env.waitFor(() => env.$('#nav-user-email'), { label: 'nav user email', timeout: 12000 });
    const setupCall = env.fetchLog.find((f) => f.method === 'POST' && f.url === '/api/session/setup');
    expect(setupCall).toBeTruthy();
    expect(JSON.parse(setupCall.body).userAgent).toBe(env.window.navigator.userAgent);
    expect(env.fetchLog.some((f) => f.method === 'PUT' && f.url === '/api/vault')).toBe(true);
    expect(env.$('#nav-user-email').textContent.trim()).toBe(EMAIL);
    await env.waitFor(() => env.$('#report-year'), { label: 'app shell / report view rendered', timeout: 8000 });
    const hash = env.window.location.hash;
    expect(hash === '#/' || hash.indexOf('#/reports/') === 0).toBe(true);
    expect(env.db.query('SELECT email FROM users').get().email).toBe(EMAIL);
    expect(env.db.query('SELECT COUNT(*) AS c FROM data_vault').get().c).toBe(1);
    const marker = JSON.parse(env.window.localStorage.getItem(clientCrypto.TRUSTED_DEVICE_STORAGE_KEY));
    expect(marker).toEqual({
      version: 2,
      vaultFingerprint: expect.stringMatching(/^[0-9a-f]{64}$/),
    });
    expect(env.deviceStore.getRecord().dekKey.extractable).toBe(false);
  }, 25000);

  test('mismatching passwords show an error without calling the setup API', async () => {
    const env = await createEnv({ hash: '#/setup', auth: false });
    fillSetup(env, EMAIL, PASSWORD, 'password456');
    env.click(env.$('#setup-submit'));
    const error = await env.waitFor(() => env.$('#auth-error'), { label: 'auth error' });
    expect(error.textContent).toContain('Passwords do not match');
    expect(env.fetchLog.filter((f) => f.url === '/api/session/setup')).toHaveLength(0);
  });

  test('a 14-character setup password shows the 15-character minimum without calling setup', async () => {
    const env = await createEnv({ hash: '#/setup', auth: false });
    expect(env.$('#setup-password').closest('.mb-3').textContent).toContain(
      'Use at least 15 characters. A passphrase or password-manager phrase works well.'
    );
    fillSetup(env, EMAIL, 'x'.repeat(14), 'x'.repeat(14));
    env.click(env.$('#setup-submit'));
    const error = await env.waitFor(() => env.$('#auth-error'), { label: 'min length error' });
    expect(error.textContent.trim()).toBe('Password must be between 15 and 200 characters');
    expect(env.fetchLog.filter((f) => f.url === '/api/session/setup')).toHaveLength(0);
  });

  test('an unauthenticated visit to a protected route redirects to #/login?next=…', async () => {
    const db = await accountDb();
    const env = await createEnv({ hash: '#/reports/2026', db, auth: false });
    expect(env.window.location.hash).toBe('#/login?next=%2Freports%2F2026');
    expect(env.$('#login-form')).toBeTruthy();
  });

  test('login on #/login?next=… returns to the originally requested route after vault creation', async () => {
    const db = await accountDb();
    const env = await createEnv({ hash: '#/login?next=%2Freports%2F2026', db, auth: false });
    expect(env.$('#login-form')).toBeTruthy();
    fillLogin(env, EMAIL, PASSWORD);
    env.click(env.$('#login-submit'));
    const loginCall = env.fetchLog.find((f) => f.method === 'POST' && f.url === '/api/session/login');
    expect(loginCall).toBeTruthy();
    expect(JSON.parse(loginCall.body).userAgent).toBe(env.window.navigator.userAgent);
    await confirmRecoveryKit(env);
    await env.waitFor(() => env.window.location.hash === '#/reports/2026', { label: 'redirect to next', timeout: 8000 });
    await env.waitFor(() => env.$('#report-year'), { label: 'report view rendered' });
  }, 30000);

  test('a wrong password shows "Invalid email or password" and stays on #/login', async () => {
    const db = await accountDb();
    const env = await createEnv({ hash: '#/login', db, auth: false });
    fillLogin(env, EMAIL, 'wrong-password');
    env.click(env.$('#login-submit'));
    const error = await env.waitFor(() => env.$('#auth-error'), { label: 'auth error', timeout: 3000 });
    expect(error.textContent).toContain('Invalid email or password');
    expect(env.window.location.hash.indexOf('#/login')).toBe(0);
    expect(env.$('#login-form')).toBeTruthy();
    expect(env.$('#recovery-kit-modal')).toBeNull();
  });

  test('logout calls the API, clears data, navigates to #/login and protected visits redirect', async () => {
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
    await confirmRecoveryKit(env);
    await env.waitFor(() => env.$('#nav-user-email'), { label: 'login completes', timeout: 12000 });
  }, 30000);
});
