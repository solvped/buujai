import { describe, expect, test } from 'bun:test';
import { openDatabase } from '../../src/server/db/index.js';
import { hashPassword } from '../../src/server/services/auth.js';
import { seedUser } from '../helpers/auth.js';
import { createEnv } from './env.js';
import { ensureFixtureVault } from './crypto-fixtures.js';
import {
  FIXED_SECRET_KEY,
  FIXTURE_PASSWORD,
  clientCrypto,
  seedPasskeyUser,
  seedVault,
  storeFor,
} from './fixtures.js';
import { useTestClock } from '../helpers/clock.js';

useTestClock();

const EMAIL = 'me@example.com';
const PASSWORD = 'test-passphrase-2026';

async function accountDb(opts = {}) {
  const db = openDatabase(':memory:');
  const passwordHash = await hashPassword(opts.password || PASSWORD);
  const user = seedUser(db, {
    email: opts.email || EMAIL,
    passwordHash,
    status: opts.status || 'active',
  });
  if (opts.withVault) {
    await ensureFixtureVault(db, {
      email: user.email,
      password: opts.password || PASSWORD,
      userId: user.id,
    });
  }
  return db;
}

function fillLogin(env, email, password, secretKey) {
  env.type(env.$('#login-email'), email);
  env.type(env.$('#login-password'), password);
  if (secretKey !== undefined && env.$('#login-secret-key')) {
    env.type(env.$('#login-secret-key'), secretKey);
  }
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

describe('004/010/028 auth — UI acceptance', () => {
  test('fresh database boots to #/login with no invite-only note and the new-device fields', async () => {
    const env = await createEnv({ hash: '#/reports/2026', auth: false });
    expect(env.window.location.hash).toBe('#/login?next=%2Freports%2F2026');
    expect(env.$('#login-form')).toBeTruthy();
    expect(env.$('#login-email')).toBeTruthy();
    expect(env.$('#login-password')).toBeTruthy();
    expect(env.$('#login-secret-key-group')).toBeTruthy();
    expect(env.$('#login-secret-key')).toBeTruthy();
    expect(env.$('#login-remember-device')).toBeTruthy();
    expect(env.$('#login-passkey-panel')).toBeTruthy();
    expect(env.$('#login-passkey-button')).toBeTruthy();
    expect(env.$('#login-passkey-button').className).toBe('btn btn-outline-primary w-100');
    expect(env.$('#login-passkey-button').classList.contains('btn-primary')).toBe(false);
    expect(env.$('#login-passkey-button').textContent.trim()).toBe('Sign in with passkey');
    expect(env.$('#login-recovery-link')).toBeTruthy();
    expect(env.$('#login-recovery-link').className).toBe('btn btn-link btn-sm p-0 mt-2');
    expect(env.$('#login-recovery-link').textContent.trim()).toBe('Try another way');
    expect(env.$('#login-invite-only')).toBeNull();
    expect(env.$('#login-email').value).toBe('');
    expect(env.$('#login-secret-key-group').classList.contains('d-none')).toBe(false);
    expect(env.$('#login-remember-device').classList.contains('d-none')).toBe(false);
    expect(env.$('#login-remembered-note').classList.contains('d-none')).toBe(true);
    expect(env.$('#setup-form')).toBeNull();
  });

  test('#/join renders #setup-form without a zero-knowledge block; #/setup redirects to #/join', async () => {
    const db = openDatabase(':memory:');
    const invite = (await import('../../src/server/services/accounts.js')).createInvite(db, {
      email: EMAIL,
    });
    const env = await createEnv({
      hash: `#/join?code=${encodeURIComponent(invite.token)}&email=${encodeURIComponent(EMAIL)}`,
      db,
      auth: false,
    });
    expect(env.$('#setup-form')).toBeTruthy();
    expect(env.$('#setup-email').value).toBe(EMAIL);
    expect(env.$('#setup-currency')).toBeNull();
    expect(env.$('#setup-zk-note')).toBeNull();
    expect(env.$('#auth-hero-zk')).toBeNull();

    const env2 = await createEnv({ hash: '#/setup', auth: false });
    expect(env2.window.location.hash).toBe('#/join');
    expect(env2.$('#setup-form')).toBeTruthy();
    expect(env2.$('#login-form')).toBeNull();
  });

  test('join with a matching form opens the recovery kit, creates the vault and lands on the app shell', async () => {
    const db = openDatabase(':memory:');
    const { createInvite } = await import('../../src/server/services/accounts.js');
    const invite = createInvite(db, { email: EMAIL });
    const env = await createEnv({
      hash: `#/join?code=${encodeURIComponent(invite.token)}&email=${encodeURIComponent(EMAIL)}`,
      db,
      auth: false,
    });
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
    await env.waitFor(() => env.$('#nav-user-menu'), { label: 'account menu', timeout: 12000 });
    const setupCall = env.fetchLog.find((f) => f.method === 'POST' && f.url === '/api/session/setup');
    expect(setupCall).toBeTruthy();
    expect(JSON.parse(setupCall.body).userAgent).toBe(env.window.navigator.userAgent);
    expect(JSON.parse(setupCall.body).invite).toBe(invite.token);
    expect(env.fetchLog.some((f) => f.method === 'PUT' && f.url === '/api/vault')).toBe(true);
    expect(env.$('#nav-user-email')).toBeNull();
    expect(env.$('#nav-user-menu .app-avatar').textContent.trim()).toBe('M');
    expect(env.$('#app-topbar').textContent).not.toContain(EMAIL);
    await env.waitFor(() => env.$('#report-year'), { label: 'app shell / report view rendered', timeout: 8000 });
    const hash = env.window.location.hash;
    expect(hash === '#/' || hash.indexOf('#/reports/') === 0).toBe(true);
    expect(env.db.query('SELECT email FROM users').get().email).toBe(EMAIL);
    expect(env.db.query('SELECT COUNT(*) AS c FROM data_vault').get().c).toBe(1);
    const marker = JSON.parse(env.window.localStorage.getItem(clientCrypto.TRUSTED_DEVICE_STORAGE_KEY));
    expect(marker).toEqual({
      version: 3,
      deviceId: expect.stringMatching(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/),
      vaultFingerprint: expect.stringMatching(/^[0-9a-f]{64}$/),
    });
    expect(env.deviceStore.getRecord().dekKey.extractable).toBe(false);
  }, 25000);

  test('mismatching passwords show an error without calling the setup API', async () => {
    const env = await createEnv({ hash: '#/join', auth: false });
    fillSetup(env, EMAIL, PASSWORD, 'password456');
    env.click(env.$('#setup-submit'));
    const error = await env.waitFor(() => env.$('#auth-error'), { label: 'auth error' });
    expect(error.textContent).toContain('Passwords do not match');
    expect(env.fetchLog.filter((f) => f.url === '/api/session/setup')).toHaveLength(0);
  });

  test('a 14-character join password shows the 15-character minimum without calling setup', async () => {
    const env = await createEnv({ hash: '#/join', auth: false });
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
    expect(env.$('#login-password').value).toBe('wrong-password');
    expect(env.window.location.hash.indexOf('#/login')).toBe(0);
    expect(env.$('#login-form')).toBeTruthy();
    expect(env.$('#recovery-kit-modal')).toBeNull();
  });

  test('empty database login shows generic invalid credentials, not a setup message', async () => {
    const env = await createEnv({ hash: '#/login', auth: false });
    fillLogin(env, EMAIL, PASSWORD);
    env.click(env.$('#login-submit'));
    const error = await env.waitFor(() => env.$('#auth-error'), { label: 'auth error', timeout: 3000 });
    expect(error.textContent).toBe('Invalid email or password');
    expect(env.window.document.body.textContent).not.toContain('Setup is required');
    expect(env.window.location.hash.indexOf('#/login')).toBe(0);
    expect(env.$('#setup-form')).toBeNull();
    expect(env.$('#login-form')).toBeTruthy();
    expect(env.$('#login-email').value).toBe(EMAIL);
    expect(env.$('#login-password').value).toBe(PASSWORD);
  });

  test('a passkey-only account using the password form shows the same generic error', async () => {
    const db = openDatabase(':memory:');
    const seeded = await seedPasskeyUser(db, { email: EMAIL });
    await ensureFixtureVault(db, { email: EMAIL, password: PASSWORD, userId: seeded.userId });
    const env = await createEnv({ hash: '#/login', db, auth: false });
    fillLogin(env, EMAIL, PASSWORD);
    env.click(env.$('#login-submit'));
    const error = await env.waitFor(() => env.$('#auth-error'), { label: 'generic passkey-account error', timeout: 5000 });
    expect(error.textContent).toBe('Invalid email or password');
    expect(env.window.location.hash.indexOf('#/login')).toBe(0);
    expect(env.$('#login-form')).toBeTruthy();
    expect(env.$('#login-passkey-button')).toBeTruthy();
    expect(env.$('#login-recovery-link')).toBeTruthy();
    expect(env.$('#login-email').value).toBe(EMAIL);
    expect(env.$('#login-password').value).toBe(PASSWORD);
  }, 15000);

  test('a suspended account shows the server error and stays on #/login', async () => {
    const db = await accountDb({ status: 'suspended' });
    const env = await createEnv({ hash: '#/login', db, auth: false });
    fillLogin(env, EMAIL, PASSWORD);
    env.click(env.$('#login-submit'));
    const error = await env.waitFor(() => env.$('#auth-error'), { label: 'suspended error', timeout: 3000 });
    expect(error.textContent).toBe('This account has been suspended.');
    expect(env.window.location.hash.indexOf('#/login')).toBe(0);
    expect(env.$('#login-form')).toBeTruthy();
  });

  test('password login with the correct Secret Key on an unremembered device reaches the app; missing key shows the reset path', async () => {
    const db = await accountDb({ withVault: true });
    const env = await createEnv({ hash: '#/login', db, auth: false });
    fillLogin(env, EMAIL, PASSWORD, '');
    env.click(env.$('#login-submit'));
    let error = await env.waitFor(() => env.$('#auth-error'), { label: 'missing secret error', timeout: 10000 });
    expect(error.textContent).toContain('Incorrect password or Secret Key.');
    expect(env.$('#login-reset-data')).toBeTruthy();
    expect(env.window.location.hash.indexOf('#/login')).toBe(0);

    fillLogin(env, EMAIL, PASSWORD, FIXED_SECRET_KEY);
    env.click(env.$('#login-submit'));
    await env.waitFor(() => env.$('#nav-user-menu'), { label: 'login with secret key', timeout: 15000 });
    const body = env.fetchLog
      .filter((f) => f.method === 'GET' && f.url.indexOf('/api/records') === 0)
      .map((f) => f.body || '')
      .join('');
    expect(body).not.toContain('user_id');
    expect(body).not.toContain('owner');
  }, 30000);

  test('password login on a remembered device works with the Secret Key field left blank', async () => {
    const db = await accountDb({ withVault: true });
    const user = db.query('SELECT id FROM users WHERE email = ?').get(EMAIL);
    const env = await createEnv({ hash: '#/login', db, auth: false });
    await seedVault(env, { email: EMAIL, userId: user.id, password: PASSWORD });
    fillLogin(env, EMAIL, PASSWORD, '');
    env.click(env.$('#login-submit'));
    await env.waitFor(() => env.$('#nav-user-menu'), { label: 'remembered device login', timeout: 15000 });
    expect(storeFor(env).isReady()).toBe(true);
  }, 30000);

  test('remembered device login prefills email, hides Secret Key + remember and succeeds with password only', async () => {
    const env = await createEnv({ hash: '#/import' });
    await env.waitFor(() => storeFor(env).isReady(), { label: 'fixture store ready' });
    const logout = await env.waitFor(() => env.$('#logout-button'), { label: 'logout button' });
    env.click(logout);
    await env.waitFor(() => env.$('#login-form'), { label: 'login form after logout' });
    expect(env.window.location.hash).toBe('#/login');
    expect(env.$('#login-email').value).toBe(env.email);
    expect(env.$('#login-secret-key-group').classList.contains('d-none')).toBe(true);
    expect(env.$('#login-remember-device').classList.contains('d-none')).toBe(true);
    expect(env.$('#login-remember-device-group').classList.contains('d-none')).toBe(true);
    const rememberedNote = env.$('#login-remembered-note');
    expect(rememberedNote.classList.contains('d-none')).toBe(false);
    expect(rememberedNote.textContent.trim()).toBe(
      'Secret Key not needed on this remembered device.'
    );
    expect(rememberedNote.classList.contains('mb-3')).toBe(true);
    const loginFormChildren = Array.from(env.$('#login-form').children);
    expect(loginFormChildren.indexOf(rememberedNote)).toBeGreaterThan(-1);
    expect(loginFormChildren.indexOf(rememberedNote)).toBeLessThan(
      loginFormChildren.indexOf(env.$('#login-submit'))
    );
    expect(env.$('#login-invite-only')).toBeNull();
    const sessionState = env.loader.load('util/session').getState();
    expect(sessionState.authenticated).toBe(false);
    expect(sessionState.authMode).toBeNull();

    const marker = JSON.parse(env.window.localStorage.getItem(clientCrypto.TRUSTED_DEVICE_STORAGE_KEY));
    env.type(env.$('#login-password'), env.password);
    env.click(env.$('#login-submit'));
    await env.waitFor(() => env.$('#nav-user-menu'), { label: 'remembered password login', timeout: 15000 });
    expect(env.fetchLog.some((f) => f.method === 'POST' && f.url === '/api/session/login')).toBe(true);
    expect(env.$('#auth-error')).toBeNull();
    expect(env.$('#login-form')).toBeNull();
    expect(env.loader.load('components/vault').getSecretKey()).toBeNull();
    await env.waitFor(() => storeFor(env).isReady(), { label: 'store ready after remembered login' });
    const statusCall = env.fetchLog.find(
      (f) => f.method === 'GET' && f.url === '/api/trusted-devices/' + marker.deviceId
    );
    const associateCall = env.fetchLog.find(
      (f) => f.method === 'POST' && f.url === '/api/trusted-devices/' + marker.deviceId + '/associate'
    );
    expect(statusCall).toBeTruthy();
    expect(associateCall).toBeTruthy();
    expect(env.fetchLog.indexOf(statusCall)).toBeLessThan(env.fetchLog.indexOf(associateCall));
    expect(JSON.parse(associateCall.body)).toEqual({});
    for (const call of env.fetchLog) {
      if (!call.url.startsWith('/api/trusted-devices') || !call.body) continue;
      expect(call.body).not.toContain(env.password);
      expect(call.body).not.toContain(env.fixture.secretKey);
      expect(call.body).not.toContain(clientCrypto.formatSecretKey(env.fixture.secretKey));
    }
    const hint = JSON.parse(env.window.localStorage.getItem(clientCrypto.REMEMBERED_ACCOUNT_STORAGE_KEY));
    expect(hint).toEqual({
      version: 1,
      email: env.email,
      vaultFingerprint: env.fixture.fingerprint,
    });
  }, 30000);

  test('indeterminate registry status fails closed on remembered-device password login and retry succeeds', async () => {
    const env = await createEnv({ hash: '#/transactions' });
    const logout = await env.waitFor(() => env.$('#logout-button'), { label: 'logout button' });
    env.click(logout);
    await env.waitFor(() => env.$('#login-form') && env.$('#login-email').value === env.email, {
      label: 'remembered login form',
    });
    const api = env.loader.load('api');
    const originalStatus = api.trustedDevices.status;
    api.trustedDevices.status = function () {
      return Promise.reject({ code: 'INTERNAL_ERROR', message: 'Status unavailable' });
    };
    try {
      env.type(env.$('#login-password'), env.password);
      env.click(env.$('#login-submit'));
      await env.waitFor(
        () => env.$('#auth-error') && env.$('#auth-error').textContent.includes('Could not verify this device'),
        { label: 'fail-closed status error', timeout: 8000 }
      );
      expect(env.$('#auth-error').textContent).toContain('Could not verify this device');
      expect(env.$('#login-form')).toBeTruthy();
      expect(env.$('#transaction-edit-modal')).toBeNull();
      expect(await env.loader.load('components/encrypted-store').count()).toBe(0);
      expect(env.window.localStorage.getItem(clientCrypto.TRUSTED_DEVICE_STORAGE_KEY)).toBeTruthy();
      expect(env.deviceStore.getRecord()).toBeTruthy();
    } finally {
      api.trustedDevices.status = originalStatus;
    }
    env.type(env.$('#login-password'), env.password);
    env.click(env.$('#login-submit'));
    await env.waitFor(() => env.$('#nav-user-menu'), { label: 'retry succeeds after status restored', timeout: 15000 });
    await env.waitFor(() => storeFor(env).isReady(), { label: 'store ready after retry' });
  }, 40000);

  test('editing login email toggles remembered visibility and clears a typed Secret Key on revert', async () => {
    const env = await createEnv({ hash: '#/transactions' });
    const logout = await env.waitFor(() => env.$('#logout-button'), { label: 'logout button' });
    env.click(logout);
    await env.waitFor(() => env.$('#login-form'), { label: 'login form' });
    expect(env.$('#login-secret-key-group').classList.contains('d-none')).toBe(true);
    expect(env.$('#login-remembered-note').classList.contains('d-none')).toBe(false);

    env.type(env.$('#login-email'), 'other@example.com');
    expect(env.$('#login-secret-key-group').classList.contains('d-none')).toBe(false);
    expect(env.$('#login-remember-device').classList.contains('d-none')).toBe(false);
    expect(env.$('#login-remembered-note').classList.contains('d-none')).toBe(true);

    env.type(env.$('#login-secret-key'), FIXED_SECRET_KEY);
    env.type(env.$('#login-email'), '  ' + env.email.toUpperCase() + ' ');
    expect(env.$('#login-secret-key-group').classList.contains('d-none')).toBe(true);
    expect(env.$('#login-remember-device').classList.contains('d-none')).toBe(true);
    expect(env.$('#login-remembered-note').classList.contains('d-none')).toBe(false);
    expect(env.$('#login-secret-key').value).toBe('');

    env.type(env.$('#login-email'), 'other@example.com');
    expect(env.$('#login-secret-key-group').classList.contains('d-none')).toBe(false);
    expect(env.$('#login-remember-device').classList.contains('d-none')).toBe(false);
    expect(env.$('#login-remembered-note').classList.contains('d-none')).toBe(true);
  }, 20000);

  test('failed remembered-device unlock keeps the email, clears the device record + hint and allows Secret Key retry', async () => {
    const env = await createEnv({ hash: '#/import' });
    await env.waitFor(() => storeFor(env).isReady(), { label: 'fixture store ready' });
    const logout = await env.waitFor(() => env.$('#logout-button'), { label: 'logout button' });
    env.deviceStore.deleteKey();
    env.click(logout);
    await env.waitFor(() => env.$('#login-form'), { label: 'login form' });
    expect(env.$('#login-email').value).toBe(env.email);
    expect(env.$('#login-secret-key-group').classList.contains('d-none')).toBe(true);

    env.type(env.$('#login-password'), env.password);
    env.click(env.$('#login-submit'));
    const error = await env.waitFor(() => env.$('#auth-error'), { label: 'unlock error', timeout: 10000 });
    expect(error.textContent).toContain('Incorrect password or Secret Key.');
    expect(env.$('#login-reset-data')).toBeTruthy();
    expect(env.$('#login-email').value).toBe(env.email);
    expect(env.$('#login-secret-key-group').classList.contains('d-none')).toBe(false);
    expect(env.$('#login-remember-device').classList.contains('d-none')).toBe(false);
    expect(env.$('#login-remembered-note').classList.contains('d-none')).toBe(true);
    expect(env.window.localStorage.getItem(clientCrypto.TRUSTED_DEVICE_STORAGE_KEY)).toBeNull();
    expect(env.window.localStorage.getItem(clientCrypto.REMEMBERED_ACCOUNT_STORAGE_KEY)).toBeNull();
    expect(env.deviceStore.getRecord()).toBeNull();
    expect(storeFor(env).count()).toBe(0);

    env.type(env.$('#login-secret-key'), clientCrypto.formatSecretKey(env.fixture.secretKey));
    env.check(env.$('#login-remember-device'), true);
    env.type(env.$('#login-password'), env.password);
    env.click(env.$('#login-submit'));
    await env.waitFor(() => env.$('#nav-user-menu'), { label: 'retry login with Secret Key', timeout: 15000 });
    const hint = JSON.parse(env.window.localStorage.getItem(clientCrypto.REMEMBERED_ACCOUNT_STORAGE_KEY));
    expect(hint).toEqual({
      version: 1,
      email: env.email,
      vaultFingerprint: env.fixture.fingerprint,
    });
    const marker = JSON.parse(env.window.localStorage.getItem(clientCrypto.TRUSTED_DEVICE_STORAGE_KEY));
    expect(marker).toEqual({
      version: 3,
      deviceId: expect.stringMatching(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/),
      vaultFingerprint: env.fixture.fingerprint,
    });
    expect(env.deviceStore.getRecord()).toBeTruthy();
    expect(env.deviceStore.getRecord().dekKey.extractable).toBe(false);
  }, 35000);

  test('legacy v2 marker without a hint shows the Secret Key field, then records the hint after device-key login', async () => {
    const env = await createEnv({ hash: '#/import' });
    await env.waitFor(() => storeFor(env).isReady(), { label: 'fixture store ready' });
    env.window.localStorage.removeItem(clientCrypto.REMEMBERED_ACCOUNT_STORAGE_KEY);
    const logout = await env.waitFor(() => env.$('#logout-button'), { label: 'logout button' });
    env.click(logout);
    await env.waitFor(() => env.$('#login-form'), { label: 'login form' });
    expect(env.$('#login-email').value).toBe('');
    expect(env.$('#login-secret-key-group').classList.contains('d-none')).toBe(false);
    expect(env.$('#login-remember-device').classList.contains('d-none')).toBe(false);
    expect(env.$('#login-remembered-note').classList.contains('d-none')).toBe(true);

    env.type(env.$('#login-email'), env.email);
    env.type(env.$('#login-password'), env.password);
    env.click(env.$('#login-submit'));
    await env.waitFor(() => env.$('#nav-user-menu'), { label: 'device-key login upgrades hint', timeout: 15000 });
    const hint = JSON.parse(env.window.localStorage.getItem(clientCrypto.REMEMBERED_ACCOUNT_STORAGE_KEY));
    expect(hint).toEqual({
      version: 1,
      email: env.email,
      vaultFingerprint: env.fixture.fingerprint,
    });

    env.click(env.$('#logout-button'));
    await env.waitFor(() => env.$('#login-form'), { label: 'login after upgraded hint logout' });
    expect(env.$('#login-email').value).toBe(env.email);
    expect(env.$('#login-secret-key-group').classList.contains('d-none')).toBe(true);
    expect(env.$('#login-remembered-note').classList.contains('d-none')).toBe(false);
  }, 35000);

  test('marker/hint fingerprint mismatch clears marker, key and hint without prefilling', async () => {
    const env = await createEnv({ hash: '#/import' });
    await env.waitFor(() => storeFor(env).isReady(), { label: 'fixture store ready' });
    const hint = JSON.parse(env.window.localStorage.getItem(clientCrypto.REMEMBERED_ACCOUNT_STORAGE_KEY));
    env.window.localStorage.setItem(
      clientCrypto.REMEMBERED_ACCOUNT_STORAGE_KEY,
      JSON.stringify({ ...hint, vaultFingerprint: 'f'.repeat(64) })
    );
    const logout = await env.waitFor(() => env.$('#logout-button'), { label: 'logout button' });
    env.click(logout);
    await env.waitFor(() => env.$('#login-form'), { label: 'login form after mismatch' });
    expect(env.$('#login-email').value).toBe('');
    expect(env.$('#login-secret-key-group').classList.contains('d-none')).toBe(false);
    expect(env.$('#login-remembered-note').classList.contains('d-none')).toBe(true);
    expect(env.window.localStorage.getItem(clientCrypto.TRUSTED_DEVICE_STORAGE_KEY)).toBeNull();
    expect(env.window.localStorage.getItem(clientCrypto.REMEMBERED_ACCOUNT_STORAGE_KEY)).toBeNull();
    expect(env.deviceStore.getRecord()).toBeNull();
  }, 20000);

  test('remembered passkey account prefills email after logout and logs in without typing', async () => {
    const db = openDatabase(':memory:');
    const seeded = await seedPasskeyUser(db, { email: EMAIL });
    await ensureFixtureVault(db, { email: EMAIL, password: PASSWORD, userId: seeded.userId });
    const env = await createEnv({ hash: '#/login', db, auth: false });
    await seedVault(env, { email: EMAIL, userId: seeded.userId, password: PASSWORD });
    await env.goto('#/join');
    await env.goto('#/login');
    await env.waitFor(() => env.$('#login-form'), { label: 'login form with remembered hint' });
    expect(env.$('#login-email').value).toBe(EMAIL);
    expect(env.$('#login-secret-key-group').classList.contains('d-none')).toBe(true);
    expect(env.$('#login-remembered-note').classList.contains('d-none')).toBe(false);

    env.click(env.$('#login-passkey-button'));
    await env.waitFor(() => env.$('#nav-user-menu'), { label: 'remembered passkey login', timeout: 15000 });
    const optCall = env.fetchLog.find((f) => f.url === '/api/session/passkey/options');
    expect(optCall).toBeTruthy();
    expect(JSON.parse(optCall.body)).toEqual({ email: EMAIL });
    expect(env.$('#vault-unlock-form')).toBeNull();
  }, 30000);

  test('passkey login on #/login requires an email and sends it in passkeyOptions; empty email makes no fetch', async () => {
    const db = openDatabase(':memory:');
    const seeded = await seedPasskeyUser(db, { email: EMAIL });
    await ensureFixtureVault(db, { email: EMAIL, password: PASSWORD, userId: seeded.userId });
    const env = await createEnv({ hash: '#/login', db, auth: false });
    await seedVault(env, { email: EMAIL, userId: seeded.userId, password: PASSWORD });

    env.click(env.$('#login-passkey-button'));
    const error = await env.waitFor(() => env.$('#auth-error'), { label: 'email required error' });
    expect(error.textContent).toBe('Enter your email address first.');
    expect(env.fetchLog.some((f) => f.url === '/api/session/passkey/options')).toBe(false);

    env.type(env.$('#login-email'), EMAIL);
    env.click(env.$('#login-passkey-button'));
    await env.waitFor(() => env.$('#nav-user-menu'), { label: 'passkey login completes', timeout: 15000 });
    const optCall = env.fetchLog.find((f) => f.url === '/api/session/passkey/options');
    expect(optCall).toBeTruthy();
    expect(JSON.parse(optCall.body)).toEqual({ email: EMAIL });
    expect(JSON.parse(optCall.body).user_id).toBeUndefined();
  }, 30000);

  test('recovery code login sends only { code } and reaches the app', async () => {
    const db = openDatabase(':memory:');
    const seeded = await seedPasskeyUser(db, { email: EMAIL });
    await ensureFixtureVault(db, { email: EMAIL, password: PASSWORD, userId: seeded.userId });
    const env = await createEnv({ hash: '#/login', db, auth: false });
    await seedVault(env, { email: EMAIL, userId: seeded.userId, password: PASSWORD });
    env.click(env.$('#login-recovery-link'));
    await env.waitFor(() => !env.$('#login-recovery-form').classList.contains('d-none'), {
      label: 'recovery form visible',
    });
    expect(env.$('#login-passkey-panel').classList.contains('d-none')).toBe(true);
    expect(env.$('#login-form').classList.contains('d-none')).toBe(true);
    env.type(env.$('#login-recovery-code'), seeded.recoveryCodes[0]);
    env.click(env.$('#login-recovery-submit'));
    await env.waitFor(() => env.$('#nav-user-menu'), { label: 'recovery login completes', timeout: 15000 });
    const call = env.fetchLog.find((f) => f.url === '/api/session/recovery/login');
    expect(call).toBeTruthy();
    expect(JSON.parse(call.body)).toEqual({ code: seeded.recoveryCodes[0] });
    const marker = JSON.parse(env.window.localStorage.getItem(clientCrypto.TRUSTED_DEVICE_STORAGE_KEY));
    const statusCall = env.fetchLog.find(
      (f) => f.method === 'GET' && f.url === '/api/trusted-devices/' + marker.deviceId
    );
    const associateCall = env.fetchLog.find(
      (f) => f.method === 'POST' && f.url === '/api/trusted-devices/' + marker.deviceId + '/associate'
    );
    expect(statusCall).toBeTruthy();
    expect(associateCall).toBeTruthy();
    expect(env.fetchLog.indexOf(statusCall)).toBeLessThan(env.fetchLog.indexOf(associateCall));
    for (const item of env.fetchLog) {
      if (!item.url.startsWith('/api/trusted-devices') || !item.body) continue;
      expect(item.body).not.toContain(PASSWORD);
      expect(item.body).not.toContain(FIXED_SECRET_KEY);
      expect(item.body).not.toContain(clientCrypto.formatSecretKey(FIXED_SECRET_KEY));
    }
  }, 30000);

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

  test('#/setup redirects to #/join when an account exists but is unauthenticated', async () => {
    const db = await accountDb();
    const env = await createEnv({ hash: '#/setup', db, auth: false });
    expect(env.window.location.hash).toBe('#/join');
    expect(env.$('#setup-form')).toBeTruthy();
    expect(env.$('#login-form')).toBeNull();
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

  test('while a login submit is in flight only the password button spins', async () => {
    const db = await accountDb();
    const env = await createEnv({ hash: '#/login', db, auth: false });
    fillLogin(env, EMAIL, PASSWORD);
    const form = env.$('#login-form');
    form.dispatchEvent(new env.window.Event('submit', { bubbles: true, cancelable: true }));
    const submit = env.$('#login-submit');
    expect(submit.disabled).toBe(true);
    expect(submit.getAttribute('aria-busy')).toBe('true');
    expect(submit.querySelectorAll('.spinner-border').length).toBe(1);
    const passkeyButton = env.$('#login-passkey-button');
    expect(passkeyButton.disabled).toBe(true);
    expect(passkeyButton.querySelector('.spinner-border')).toBeNull();
    expect(passkeyButton.textContent.trim()).toBe('Sign in with passkey');
    expect(passkeyButton.className).toBe('btn btn-outline-primary w-100');
    expect(env.$('#login-recovery-link').disabled).toBe(true);
    expect(env.$('#login-email').value).toBe(EMAIL);
    expect(env.$('#login-password').value).toBe(PASSWORD);
    await confirmRecoveryKit(env);
    await env.waitFor(() => env.$('#nav-user-menu'), { label: 'login completes', timeout: 12000 });
    expect(env.$('#nav-user-email')).toBeNull();
    expect(env.$('#nav-user-menu .app-avatar').textContent.trim()).toBe('M');
    expect(env.$('#app-topbar').textContent).not.toContain(EMAIL);
  }, 30000);
});
