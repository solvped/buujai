import { describe, expect, test } from 'bun:test';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { openDatabase } from '../../src/server/db/index.js';
import { createSession } from '../../src/server/services/auth.js';
import { createInvite } from '../../src/server/services/accounts.js';
import { createEnv } from './env.js';
import {
  FIXED_SECRET_KEY,
  FIXTURE_PASSWORD,
  clientCrypto,
  seedLegacyPasswordUser,
  seedPasskeyUser,
  seedTransaction,
  seedVault,
  storeFor,
  vaultFor,
} from './fixtures.js';
import { ensureFixtureVault } from './crypto-fixtures.js';
import { useTestClock } from '../helpers/clock.js';

useTestClock();

const EMAIL = 'test@example.com';
const PASSWORD = FIXTURE_PASSWORD;
const SECRET_FORMATTED = clientCrypto.formatSecretKey(FIXED_SECRET_KEY);
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');

function waitingModule(env) {
  return env.loader.load('components/passkey-waiting');
}

function assertWaitingHidden(env) {
  const waiting = env.$('#passkey-waiting');
  if (waiting) {
    expect(waiting.classList.contains('d-none')).toBe(true);
    expect(env.$$('#passkey-waiting').length).toBe(1);
  } else {
    expect(env.$$('#passkey-waiting').length).toBe(0);
  }
  expect(waitingModule(env).isVisible()).toBe(false);
}

async function waitWaitingVisible(env) {
  const el = await env.waitFor(
    () => {
      const node = env.$('#passkey-waiting');
      return node && !node.classList.contains('d-none') ? node : null;
    },
    { label: 'passkey waiting overlay visible' }
  );
  expect(env.$$('#passkey-waiting').length).toBe(1);
  expect(el.getAttribute('role')).toBe('status');
  expect(el.getAttribute('aria-live')).toBe('polite');
  const spinner = el.querySelector('#passkey-waiting-spinner');
  expect(spinner).toBeTruthy();
  expect(spinner.className).toBe('spinner-border spinner-border-sm');
  expect(el.querySelector('#passkey-waiting-text').textContent).toBe(
    'Waiting for your passkey\u2026'
  );
  expect(el.querySelector('#passkey-waiting-hint').textContent).toBe(
    'Complete the passkey prompt in your browser or device.'
  );
  expect(env.document.body.lastElementChild).toBe(el);
  return el;
}

async function waitWaitingHidden(env) {
  await env.waitFor(
    () => {
      const node = env.$('#passkey-waiting');
      return !node || node.classList.contains('d-none');
    },
    { label: 'passkey waiting overlay hidden' }
  );
  assertWaitingHidden(env);
}

function toastTexts(env) {
  return env.$$('.toast-body').map((el) => el.textContent.trim());
}

function fillSetup(env, email, password, confirm) {
  env.type(env.$('#setup-email'), email);
  env.type(env.$('#setup-password'), password);
  env.type(env.$('#setup-password-confirm'), confirm);
}

async function confirmRecoveryKit(env) {
  await env.waitFor(() => env.$('#recovery-kit-modal'), { label: 'recovery kit modal', timeout: 15000 });
  env.click(env.$('#recovery-kit-download'));
  await env.waitFor(() => env.$('#recovery-kit-confirm').disabled === false, {
    label: 'recovery kit download enables Continue',
  });
  env.click(env.$('#recovery-kit-confirm'));
  await env.waitFor(() => env.$('#recovery-kit-modal') === null, {
    label: 'recovery kit closed',
    timeout: 15000,
  });
}

async function seededPasskeyDb(opts = {}) {
  const db = openDatabase(':memory:');
  const seeded = await seedPasskeyUser(db, { email: EMAIL, ...(opts.passkey || {}) });
  const fixture = await ensureFixtureVault(db, { email: EMAIL, password: PASSWORD });
  return { db, seeded, fixture };
}

async function legacyDb() {
  const db = openDatabase(':memory:');
  await seedLegacyPasswordUser(db, { email: EMAIL, password: PASSWORD });
  const fixture = await ensureFixtureVault(db, { email: EMAIL, password: PASSWORD });
  return { db, fixture };
}

async function passkeyLoginFromLogin(env) {
  if (env.$('#login-email')) env.type(env.$('#login-email'), EMAIL);
  env.click(env.$('#login-passkey-button'));
}

async function joinEnv(opts = {}) {
  const db = opts.db || openDatabase(':memory:');
  const invite = createInvite(db, { email: EMAIL });
  const env = await createEnv({
    hash: `#/join?code=${encodeURIComponent(invite.token)}&email=${encodeURIComponent(EMAIL)}`,
    db,
    auth: false,
    ...(opts.webauthn === undefined ? {} : { webauthn: opts.webauthn }),
  });
  return { db, env, invite };
}

function fillPasswordForm(env, current, next, confirm, secretKey) {
  env.type(env.$('#current-password'), current);
  env.type(env.$('#new-password'), next);
  env.type(env.$('#confirm-password'), confirm);
  if (secretKey !== undefined && env.$('#change-password-secret-key')) {
    env.type(env.$('#change-password-secret-key'), secretKey);
  }
}

function assertPasskeyPurposeNote(env) {
  const note = env.$('#password-purpose-note');
  expect(note).toBeTruthy();
  expect(note.tagName.toLowerCase()).toBe('div');
  expect(note.className).toBe('app-inline-note app-inline-note--info');
  expect(note.getAttribute('role')).toBe('note');
  const title = env.$('#password-purpose-note-title');
  expect(title).toBeTruthy();
  expect(title.className).toBe('app-inline-note-title');
  expect(title.textContent).toBe('Passkey sign-in is enabled');
  const body = note.querySelector('.app-inline-note-body');
  expect(body).toBeTruthy();
  expect(body.textContent).toBe(
    'Your password is only used to unlock your vault on a new browser or after forgetting this device. It is never sent to the server. Changing it re-encrypts your vault with the new password and your Secret Key; your passkey stays the same. Other browsers will be signed out and need the new password to unlock the vault.'
  );
  expect(env.$$('#password-purpose-note strong').map((el) => el.textContent)).toEqual([
    'only used to unlock your vault',
    'never sent to the server',
    'your passkey stays the same',
  ]);
}

function assertPasswordPurposeNote(env) {
  const note = env.$('#password-purpose-note');
  expect(note).toBeTruthy();
  expect(note.tagName.toLowerCase()).toBe('div');
  expect(note.className).toBe('app-inline-note app-inline-note--info');
  expect(note.getAttribute('role')).toBe('note');
  expect(env.$('#password-purpose-note-title')).toBeNull();
  const body = note.querySelector('.app-inline-note-body');
  expect(body).toBeTruthy();
  expect(body.textContent).toBe(
    'Passwords must be at least 15 characters. Changing your password re-encrypts your vault with the new password and your Secret Key. Other browsers will be signed out and need the new password.'
  );
  expect(body.querySelectorAll('strong').length).toBe(0);
}

function assertAllowedLocalStorage(env) {
  const keys = Object.keys(env.window.localStorage);
  const allowed = [
    clientCrypto.TRUSTED_DEVICE_STORAGE_KEY,
    clientCrypto.REMEMBERED_ACCOUNT_STORAGE_KEY,
    'buujai.activity.v1',
    'buujai.theme.v1',
  ];
  for (const key of keys) {
    // Per-account "seen release" marker written when the What's new modal closes.
    if (/^buujai\.seenRelease\.v1\.\d+$/.test(key)) continue;
    expect(allowed).toContain(key);
  }
}

describe('023 setup stays password-based', () => {
  test('fresh setup does not call WebAuthn or show recovery codes; recovery kit flow lands signed in', async () => {
    const { db, env, invite } = await joinEnv();
    let createCalls = 0;
    const creds = env.window.navigator.credentials;
    const originalCreate = creds.create;
    creds.create = function () {
      createCalls += 1;
      return originalCreate.apply(this, arguments);
    };
    fillSetup(env, EMAIL, PASSWORD, PASSWORD);
    env.click(env.$('#setup-submit'));
    await env.waitFor(() => env.$('#recovery-kit-modal'), { label: 'recovery kit modal', timeout: 15000 });
    expect(env.$('#recovery-codes-modal')).toBeNull();
    expect(createCalls).toBe(0);
    env.click(env.$('#recovery-kit-download'));
    await env.waitFor(() => env.$('#recovery-kit-confirm').disabled === false, { label: 'Continue enabled' });
    env.click(env.$('#recovery-kit-confirm'));
    await env.waitFor(() => env.$('#nav-user-menu'), { label: 'signed in', timeout: 15000 });
    await env.waitFor(() => env.$('#report-year'), { label: 'setup lands on report', timeout: 15000 });
    expect(createCalls).toBe(0);
    const setupCall = env.fetchLog.find((f) => f.method === 'POST' && f.url === '/api/session/setup');
    expect(setupCall).toBeTruthy();
    const body = JSON.parse(setupCall.body);
    expect(body).toEqual({
      email: EMAIL,
      password: PASSWORD,
      invite: invite.token,
      userAgent: env.window.navigator.userAgent,
    });
    expect(env.db.query('SELECT password_hash FROM users').get().password_hash).not.toBe('');
    expect(env.db.query('SELECT COUNT(*) AS c FROM webauthn_credentials').get().c).toBe(0);
    expect(env.db.query('SELECT COUNT(*) AS c FROM recovery_codes').get().c).toBe(0);
    const session = await env.apiCall('GET', '/api/session');
    expect(session.authMode).toBe('password');
  }, 30000);

  test('setup policy errors are local (no request) and unsupported WebAuthn still allows setup', async () => {
    const { env } = await joinEnv();
    fillSetup(env, EMAIL, 'x'.repeat(14), 'x'.repeat(14));
    env.click(env.$('#setup-submit'));
    let error = await env.waitFor(() => env.$('#auth-error'), { label: '14-char error' });
    expect(error.textContent.trim()).toBe('Password must be between 15 and 200 characters');
    expect(env.fetchLog.filter((f) => f.url === '/api/session/setup')).toHaveLength(0);
    fillSetup(env, EMAIL, 'passwordpassword', 'passwordpassword');
    env.click(env.$('#setup-submit'));
    error = await env.waitFor(
      () =>
        env.$('#auth-error') &&
        env.$('#auth-error').textContent.includes('too common') &&
        env.$('#auth-error'),
      { label: 'blocklisted error' }
    );
    expect(error.textContent.trim()).toBe(
      'This password is too common or easy to guess. Choose a different password.'
    );
    expect(env.fetchLog.filter((f) => f.url === '/api/session/setup')).toHaveLength(0);

    const { env: unsupported } = await joinEnv({ webauthn: false });
    expect(unsupported.window.navigator.credentials).toBeFalsy();
    fillSetup(unsupported, EMAIL, PASSWORD, PASSWORD);
    unsupported.click(unsupported.$('#setup-submit'));
    await confirmRecoveryKit(unsupported);
    await unsupported.waitFor(() => unsupported.$('#nav-user-menu'), {
      label: 'setup succeeds without WebAuthn',
      timeout: 15000,
    });
    await unsupported.waitFor(() => unsupported.$('#report-year'), {
      label: 'setup report without WebAuthn',
      timeout: 15000,
    });
    expect(unsupported.$('#recovery-codes-modal')).toBeNull();
  }, 40000);
});

describe('023 passkey login and vault states', () => {
  test('passkey account login panel renders passkey/recovery controls, not password fields', async () => {
    const { db } = await seededPasskeyDb();
    const env = await createEnv({ hash: '#/login', db, auth: false });
    await env.waitFor(() => env.$('#login-passkey-button'), { label: 'passkey login panel' });
    expect(env.$('#login-passkey-panel')).toBeTruthy();
    expect(env.$('#login-passkey-panel').contains(env.$('#login-passkey-button'))).toBe(true);
    expect(env.$('#login-passkey-panel').contains(env.$('#login-recovery-link'))).toBe(true);
    expect(env.$('#login-passkey-button').textContent.trim()).toBe('Sign in with passkey');
    expect(env.$('#login-passkey-button').className).toBe('btn btn-outline-primary w-100');
    expect(env.$('#login-recovery-link').textContent.trim()).toBe('Try another way');
    expect(env.$('#login-recovery-link').className).toBe('btn btn-link btn-sm p-0 mt-2');
    expect(env.$('#login-recovery-form')).toBeTruthy();
    expect(env.$('#login-recovery-form').classList.contains('d-none')).toBe(true);
    expect(env.$('#login-recovery-hint').textContent.trim()).toBe(
      'Enter one of your one-time recovery codes.'
    );
    expect(env.$('#login-recovery-code').getAttribute('placeholder')).toBe(
      'XXXXXXXX-XXXX-XXXX-XXXX-XXXX-XXXX-XXXX-XXXX-XXXX'
    );
    expect(env.$('#login-recovery-back').textContent.trim()).toBe('Back to passkey sign in');
    expect(env.$('#login-email')).toBeTruthy();
    expect(env.$('#login-password')).toBeTruthy();
    expect(env.$('#login-secret-key')).toBeTruthy();
    expect(env.$('#login-form')).toBeTruthy();
    expect(env.$('#login-passkey-button').textContent.trim()).toBe('Sign in with passkey');
  });

  test('remembered device passkey login unlocks directly with no vault prompt', async () => {
    const { db } = await seededPasskeyDb();
    const env = await createEnv({ hash: '#/login', db, auth: false });
    await seedVault(env);
    await env.waitFor(() => env.$('#login-passkey-button'), { label: 'passkey panel' });
    assertWaitingHidden(env);
    const hold = env.authenticator.holdNext('get');
    await passkeyLoginFromLogin(env);
    await waitWaitingVisible(env);
    await env.waitFor(() => hold.isEntered(), { label: 'login ceremony held' });
    expect(env.$('#login-passkey-button').disabled).toBe(true);
    expect(env.$('#login-passkey-button').getAttribute('aria-busy')).toBe('true');
    expect(env.$('#login-passkey-button').querySelectorAll('.spinner-border').length).toBe(1);
    expect(env.$('#login-passkey-button').className).toBe('btn btn-outline-primary w-100');
    expect(env.$('#login-submit').disabled).toBe(true);
    expect(env.$('#login-submit').querySelector('.spinner-border')).toBeNull();
    expect(env.$('#login-submit').textContent.trim()).toBe('Sign in');
    expect(env.$('#login-recovery-link').disabled).toBe(true);
    hold.resolve();
    await env.waitFor(() => env.$('#nav-user-menu'), { label: 'signed in via passkey', timeout: 15000 });
    await env.waitFor(() => env.$('#report-year'), { label: 'report after passkey login', timeout: 15000 });
    await waitWaitingHidden(env);
    expect(env.$('#nav-user-email')).toBeNull();
    expect(env.$('#nav-user-menu .app-avatar').textContent.trim()).toBe('T');
    expect(env.$('#vault-unlock-form')).toBeNull();
    expect(env.$('#login-form')).toBeNull();
    expect(env.$('#vault-create-form')).toBeNull();
    expect(env.fetchLog.some((f) => f.method === 'POST' && f.url === '/api/session/passkey/options')).toBe(true);
    expect(env.fetchLog.some((f) => f.method === 'POST' && f.url === '/api/session/passkey/verify')).toBe(true);
    expect(env.db.query('SELECT recovery_login FROM sessions ORDER BY id DESC LIMIT 1').get().recovery_login).toBe(0);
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
    for (const call of env.fetchLog) {
      if (!call.url.startsWith('/api/trusted-devices') || !call.body) continue;
      expect(call.body).not.toContain(PASSWORD);
      expect(call.body).not.toContain(FIXED_SECRET_KEY);
      expect(call.body).not.toContain(SECRET_FORMATTED);
    }
    const hash = env.window.location.hash;
    expect(hash.indexOf('#/login')).not.toBe(0);
  }, 30000);

  test('new browser passkey sign-in shows vault unlock; wrong secrets keep session; valid unlock remembers device for reload', async () => {
    const { db, fixture } = await seededPasskeyDb();
    const env = await createEnv({ hash: '#/login', db, auth: false });
    await env.waitFor(() => env.$('#login-passkey-button'), { label: 'passkey panel' });
    await passkeyLoginFromLogin(env);
    await env.waitFor(() => env.$('#vault-unlock-form'), { label: 'vault unlock form', timeout: 15000 });
    expect(env.$('#vault-unlock-password')).toBeTruthy();
    expect(env.$('#vault-unlock-secret-key-group').classList.contains('d-none')).toBe(false);
    expect(env.$('#login-reset-data')).toBeTruthy();
    expect(env.$('#login-form')).toBeNull();

    env.type(env.$('#vault-unlock-password'), 'wrong-password-2026');
    env.type(env.$('#vault-unlock-secret-key'), SECRET_FORMATTED);
    env.click(env.$('#vault-unlock-submit'));
    await env.waitFor(
      () => env.$('#auth-error') && env.$('#auth-error').textContent.includes('Incorrect password or Secret Key.'),
      { label: 'wrong unlock error', timeout: 10000 }
    );
    expect(env.$('#vault-unlock-form')).toBeTruthy();
    const stillAuthed = await env.apiCall('GET', '/api/session');
    expect(stillAuthed.authenticated).toBe(true);

    env.type(env.$('#vault-unlock-password'), PASSWORD);
    env.type(env.$('#vault-unlock-secret-key'), clientCrypto.formatSecretKey('f'.repeat(32)));
    env.click(env.$('#vault-unlock-submit'));
    await env.waitFor(
      () =>
        env.$('#vault-unlock-submit') &&
        !env.$('#vault-unlock-submit').disabled &&
        env.$('#auth-error') &&
        env.$('#auth-error').textContent.includes('Incorrect password or Secret Key.'),
      { label: 'wrong secret key error', timeout: 10000 }
    );
    expect(env.window.location.hash.indexOf('#/login')).toBe(0);
    expect(env.deviceStore.hasKey()).toBe(false);

    env.type(env.$('#vault-unlock-password'), PASSWORD);
    env.type(env.$('#vault-unlock-secret-key'), SECRET_FORMATTED);
    env.check(env.$('#vault-unlock-remember-device'), true);
    env.click(env.$('#vault-unlock-submit'));
    await env.waitFor(() => env.$('#nav-user-menu'), { label: 'unlocked', timeout: 15000 });
    await env.waitFor(() => env.$('#report-year'), { label: 'app report after unlock', timeout: 15000 });
    expect(env.deviceStore.hasKey()).toBe(true);
    const marker = JSON.parse(env.window.localStorage.getItem(clientCrypto.TRUSTED_DEVICE_STORAGE_KEY));
    expect(marker).toEqual({
      version: 3,
      deviceId: expect.stringMatching(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/),
      vaultFingerprint: fixture.fingerprint,
    });
    expect(env.fetchLog.some((f) => f.url === '/api/session/verify')).toBe(false);
    assertAllowedLocalStorage(env);

    // Reload in the same browser (shared localStorage + stored v2 device key).
    const reloaded = await createEnv({
      hash: '#/reports',
      db,
      auth: false,
      storage: env.window.localStorage,
      sessionToken: env.jar.buujai_session,
    });
    await reloaded.waitFor(() => reloaded.$('#app-nav') && reloaded.$$('#app-nav a').length > 0, {
      label: 'reloaded app shell',
      timeout: 15000,
    });
    await reloaded.waitFor(() => reloaded.$('#report-year'), {
      label: 'reloaded report view ready',
      timeout: 15000,
    });
    expect(reloaded.$('#login-passkey-button')).toBeNull();
    expect(reloaded.$('#login-form')).toBeNull();
    expect(reloaded.$('#vault-unlock-form')).toBeNull();
  }, 40000);

  test('revoked trusted-device marker on passkey login clears local trust and requires vault unlock', async () => {
    const { db } = await seededPasskeyDb();
    const env = await createEnv({ hash: '#/login', db, auth: false });
    await seedVault(env);
    const marker = JSON.parse(env.window.localStorage.getItem(clientCrypto.TRUSTED_DEVICE_STORAGE_KEY));
    db.query('UPDATE trusted_devices SET revoked_at = ? WHERE device_id = ?').run(
      new Date().toISOString(),
      marker.deviceId
    );
    await env.goto('#/join');
    await env.goto('#/login');
    await env.waitFor(() => env.$('#login-passkey-button'), { label: 'passkey panel' });
    await passkeyLoginFromLogin(env);
    await env.waitFor(() => env.$('#vault-unlock-form'), { label: 'revoked marker asks unlock', timeout: 15000 });
    expect(env.window.localStorage.getItem(clientCrypto.TRUSTED_DEVICE_STORAGE_KEY)).toBeNull();
    expect(env.window.localStorage.getItem(clientCrypto.REMEMBERED_ACCOUNT_STORAGE_KEY)).toBeNull();
    expect(env.deviceStore.getRecord()).toBeNull();
    expect(env.$('#vault-unlock-secret-key-group').classList.contains('d-none')).toBe(false);
    expect(env.$('#nav-user-menu')).toBeNull();
  }, 30000);

  test('passkey sign-in with no vault renders vault create; local policy errors; valid create commits vault + device key', async () => {
    const db = openDatabase(':memory:');
    await seedPasskeyUser(db, { email: EMAIL });
    const env = await createEnv({ hash: '#/login', db, auth: false });
    await env.waitFor(() => env.$('#login-passkey-button'), { label: 'passkey panel' });
    await passkeyLoginFromLogin(env);
    await env.waitFor(() => env.$('#vault-create-form'), { label: 'vault create form', timeout: 15000 });
    expect(env.$('#vault-create-password')).toBeTruthy();
    expect(env.$('#vault-create-password-confirm')).toBeTruthy();

    env.type(env.$('#vault-create-password'), 'x'.repeat(14));
    env.type(env.$('#vault-create-password-confirm'), 'x'.repeat(14));
    env.click(env.$('#vault-create-submit'));
    await env.waitFor(
      () => env.$('#auth-error') && env.$('#auth-error').textContent.includes('between 15 and 200'),
      { label: 'create policy error' }
    );
    env.type(env.$('#vault-create-password'), 'passwordpassword');
    env.type(env.$('#vault-create-password-confirm'), 'passwordpassword');
    env.click(env.$('#vault-create-submit'));
    await env.waitFor(
      () =>
        env.$('#auth-error') &&
        env.$('#auth-error').textContent.includes('too common') &&
        env.$('#vault-create-submit') &&
        !env.$('#vault-create-submit').disabled,
      { label: 'create blocklist error' }
    );

    const newPassword = 'brand-new-vault-pass-2026';
    env.type(env.$('#vault-create-password'), newPassword);
    env.type(env.$('#vault-create-password-confirm'), newPassword);
    env.click(env.$('#vault-create-submit'));
    await confirmRecoveryKit(env);
    await env.waitFor(() => env.$('#nav-user-menu'), { label: 'signed in after vault create', timeout: 15000 });
    await env.waitFor(() => env.$('#report-year'), { label: 'report after vault create', timeout: 15000 });
    expect(env.db.query('SELECT COUNT(*) AS c FROM data_vault').get().c).toBe(1);
    expect(env.deviceStore.hasKey()).toBe(true);
    expect(env.fetchLog.some((f) => f.url === '/api/session/verify')).toBe(false);
    for (const call of env.fetchLog) {
      if (!call.body) continue;
      expect(call.body).not.toContain(newPassword);
      expect(call.body).not.toContain(FIXED_SECRET_KEY);
      expect(call.body).not.toContain(SECRET_FORMATTED);
    }
    assertAllowedLocalStorage(env);
  }, 40000);

  test('recovery code login is its own state with back control, signs in with notice, and rejects wrong/used codes', async () => {
    const { db, seeded } = await seededPasskeyDb();
    const env = await createEnv({ hash: '#/login', db, auth: false });
    await seedVault(env);
    await env.waitFor(() => env.$('#login-passkey-button'), { label: 'passkey panel' });
    expect(env.$('#login-passkey-panel').classList.contains('d-none')).toBe(false);
    expect(env.$('#login-recovery-form').classList.contains('d-none')).toBe(true);
    env.click(env.$('#login-recovery-link'));
    await env.waitFor(
      () =>
        env.$('#login-recovery-form') &&
        !env.$('#login-recovery-form').classList.contains('d-none') &&
        env.$('#login-passkey-panel').classList.contains('d-none'),
      { label: 'recovery form visible and passkey panel hidden' }
    );
    expect(env.$('#login-recovery-hint').textContent.trim()).toBe(
      'Enter one of your one-time recovery codes.'
    );
    expect(env.$('#login-recovery-code').getAttribute('placeholder')).toBe(
      'XXXXXXXX-XXXX-XXXX-XXXX-XXXX-XXXX-XXXX-XXXX-XXXX'
    );
    expect(env.$('#login-recovery-back').textContent.trim()).toBe('Back to passkey sign in');
    expect(env.$('#login-passkey-button').offsetParent === null || env.$('#login-passkey-panel').classList.contains('d-none')).toBe(true);

    env.type(env.$('#login-recovery-code'), 'not-a-real-code');
    env.click(env.$('#login-recovery-submit'));
    await env.waitFor(
      () =>
        env.$('#auth-error') &&
        env.$('#auth-error').textContent.includes('Invalid or already used recovery code.'),
      { label: 'invalid recovery code error' }
    );
    expect(env.$('#login-recovery-form').classList.contains('d-none')).toBe(false);
    expect(env.$('#login-passkey-panel').classList.contains('d-none')).toBe(true);
    expect(env.$('#login-form').classList.contains('d-none')).toBe(true);

    env.click(env.$('#login-recovery-back'));
    await env.waitFor(
      () =>
        !env.$('#login-passkey-panel').classList.contains('d-none') &&
        !env.$('#login-form').classList.contains('d-none') &&
        env.$('#login-recovery-form').classList.contains('d-none'),
      { label: 'back returns to passkey panel' }
    );
    expect(env.$('#auth-error')).toBeNull();
    expect(env.$('#login-recovery-code').value).toBe('');

    env.click(env.$('#login-recovery-link'));
    await env.waitFor(() => !env.$('#login-recovery-form').classList.contains('d-none'), {
      label: 'recovery form reopened',
    });
    expect(env.$('#auth-error')).toBeNull();
    expect(env.$('#login-recovery-code').value).toBe('');
    const code = seeded.recoveryCodes[0];
    env.type(env.$('#login-recovery-code'), code);
    env.click(env.$('#login-recovery-submit'));
    await env.waitFor(() => env.$('#nav-user-menu'), { label: 'recovery sign-in', timeout: 15000 });
    await env.waitFor(
      () => toastTexts(env).includes('Recovery code used. Add a new passkey in Settings.'),
      { label: 'recovery code toast' }
    );
    await env.waitFor(() => env.$('#report-year'), { label: 'report after recovery sign-in', timeout: 15000 });
    expect(env.$('#vault-unlock-form')).toBeNull();
    expect(env.db.query('SELECT recovery_login FROM sessions ORDER BY id DESC LIMIT 1').get().recovery_login).toBe(1);
    expect(env.db.query('SELECT used_at FROM recovery_codes WHERE code_id = ?').get(code.slice(0, 8)).used_at).toBeTruthy();

    env.click(env.$('#logout-button'));
    await env.waitFor(() => env.$('#login-recovery-link'), { label: 'back on login after logout' });
    env.click(env.$('#login-recovery-link'));
    await env.waitFor(() => !env.$('#login-recovery-form').classList.contains('d-none'), {
      label: 'recovery form after logout',
    });
    env.type(env.$('#login-recovery-code'), code);
    env.click(env.$('#login-recovery-submit'));
    await env.waitFor(
      () =>
        env.$('#auth-error') &&
        env.$('#auth-error').textContent.includes('Invalid or already used recovery code.'),
      { label: 'used recovery code error' }
    );
    expect(env.$('#login-recovery-form').classList.contains('d-none')).toBe(false);
    expect(env.$('#login-passkey-panel').classList.contains('d-none')).toBe(true);
    expect(env.$('#login-form').classList.contains('d-none')).toBe(true);
  }, 40000);

  test('recovery toggle hides password form and passkey panel, preserves typed values, and back restores them', async () => {
    const { db } = await seededPasskeyDb();
    const env = await createEnv({ hash: '#/login', db, auth: false });
    await seedVault(env, { trustedDevice: false });
    await env.waitFor(() => env.$('#login-passkey-button'), { label: 'passkey panel' });
    expect(env.$('#login-secret-key-group').classList.contains('d-none')).toBe(false);
    env.type(env.$('#login-email'), EMAIL);
    env.type(env.$('#login-password'), PASSWORD);
    env.type(env.$('#login-secret-key'), SECRET_FORMATTED);
    const remember = env.$('#login-remember-device');
    expect(remember).toBeTruthy();

    env.click(env.$('#login-recovery-link'));
    await env.waitFor(
      () =>
        env.$('#login-recovery-form') &&
        !env.$('#login-recovery-form').classList.contains('d-none') &&
        env.$('#login-form').classList.contains('d-none') &&
        env.$('#login-passkey-panel').classList.contains('d-none'),
      { label: 'only recovery form visible' }
    );
    expect(env.$('#login-email').value).toBe(EMAIL);
    expect(env.$('#login-password').value).toBe(PASSWORD);
    expect(env.$('#login-secret-key').value).toBe(SECRET_FORMATTED);

    env.click(env.$('#login-recovery-submit'));
    await env.waitFor(
      () =>
        env.$('#auth-error') &&
        env.$('#auth-error').textContent.includes('Recovery code is required'),
      { label: 'recovery validation error' }
    );
    expect(env.$('#login-form').classList.contains('d-none')).toBe(true);
    expect(env.$('#login-passkey-panel').classList.contains('d-none')).toBe(true);
    expect(env.$('#login-recovery-form').classList.contains('d-none')).toBe(false);
    expect(env.$('#login-password').value).toBe(PASSWORD);
    expect(env.$('#login-secret-key').value).toBe(SECRET_FORMATTED);

    env.type(env.$('#login-recovery-code'), 'not-a-real-code');
    env.click(env.$('#login-recovery-back'));
    await env.waitFor(
      () =>
        !env.$('#login-form').classList.contains('d-none') &&
        !env.$('#login-passkey-panel').classList.contains('d-none') &&
        env.$('#login-recovery-form').classList.contains('d-none'),
      { label: 'back restores password form and passkey panel' }
    );
    expect(env.$('#auth-error')).toBeNull();
    expect(env.$('#login-recovery-code').value).toBe('');
    expect(env.$('#login-email').value).toBe(EMAIL);
    expect(env.$('#login-password').value).toBe(PASSWORD);
    expect(env.$('#login-secret-key').value).toBe(SECRET_FORMATTED);
  }, 30000);

  test('passkey login waiting overlay hides after cancel, verify error and unsupported browser', async () => {
    const { db } = await seededPasskeyDb();
    const env = await createEnv({ hash: '#/login', db, auth: false });
    await seedVault(env);
    await env.waitFor(() => env.$('#login-passkey-button'), { label: 'passkey panel waiting cancel' });
    assertWaitingHidden(env);

    let hold = env.authenticator.holdNext('get');
    await passkeyLoginFromLogin(env);
    await waitWaitingVisible(env);
    await env.waitFor(() => hold.isEntered(), { label: 'cancel login held' });
    hold.reject(Object.assign(new Error('cancelled'), { name: 'NotAllowedError' }));
    await env.waitFor(
      () =>
        env.$('#auth-error') &&
        env.$('#auth-error').textContent.includes('Passkey request was cancelled.'),
      { label: 'passkey login cancel error' }
    );
    await waitWaitingHidden(env);
    expect(env.$('#login-passkey-button')).toBeTruthy();
    expect(env.$('#login-passkey-button').disabled).toBe(false);
    expect(env.$('#login-passkey-button').getAttribute('aria-busy')).toBeNull();
    expect(env.$('#login-passkey-button').querySelector('.spinner-border')).toBeNull();
    expect(env.$('#login-submit').disabled).toBe(false);
    expect(env.$('#login-submit').querySelector('.spinner-border')).toBeNull();
    expect(env.$('#login-recovery-link').disabled).toBe(false);

    hold = env.authenticator.holdNext('get');
    await passkeyLoginFromLogin(env);
    await waitWaitingVisible(env);
    await env.waitFor(() => hold.isEntered(), { label: 'verify error login held' });
    env.authenticator.set({ missingUV: true });
    hold.resolve();
    await env.waitFor(
      () =>
        env.$('#auth-error') &&
        env.$('#auth-error').textContent.includes('Could not verify that passkey.'),
      { label: 'passkey verification error' }
    );
    await waitWaitingHidden(env);
    expect(env.$('#login-passkey-button').disabled).toBe(false);
    expect(env.$('#login-passkey-button').querySelector('.spinner-border')).toBeNull();
    expect(env.$('#login-submit').disabled).toBe(false);
    env.authenticator.set({ missingUV: false });

    const unsupported = await createEnv({ hash: '#/login', db, auth: false, webauthn: false });
    await unsupported.waitFor(() => unsupported.$('#login-passkey-button'), {
      label: 'passkey login panel unsupported',
    });
    assertWaitingHidden(unsupported);
    unsupported.type(unsupported.$('#login-email'), EMAIL);
    unsupported.click(unsupported.$('#login-passkey-button'));
    const error = await unsupported.waitFor(() => unsupported.$('#auth-error'), {
      label: 'unsupported error',
    });
    expect(error.textContent).toBe('Passkeys are not supported in this browser.');
    await waitWaitingHidden(unsupported);
    expect(unsupported.$('#login-passkey-button')).toBeTruthy();
  });

  test('held passkey sign-in preserves typed login fields and cancel restores busy state', async () => {
    const { db } = await seededPasskeyDb();
    const env = await createEnv({ hash: '#/login', db, auth: false });
    await seedVault(env, { trustedDevice: false });
    await env.waitFor(() => env.$('#login-passkey-button'), { label: 'passkey panel' });
    env.type(env.$('#login-email'), EMAIL);
    env.type(env.$('#login-password'), PASSWORD);
    env.type(env.$('#login-secret-key'), SECRET_FORMATTED);
    expect(env.$('#login-secret-key-group').classList.contains('d-none')).toBe(false);

    const hold = env.authenticator.holdNext('get');
    env.click(env.$('#login-passkey-button'));
    await waitWaitingVisible(env);
    await env.waitFor(() => hold.isEntered(), { label: 'held passkey sign-in ceremony' });
    const passkeyButton = env.$('#login-passkey-button');
    expect(passkeyButton.disabled).toBe(true);
    expect(passkeyButton.getAttribute('aria-busy')).toBe('true');
    expect(passkeyButton.querySelectorAll('.spinner-border').length).toBe(1);
    expect(passkeyButton.className).toBe('btn btn-outline-primary w-100');
    expect(passkeyButton.textContent.trim()).toBe('Sign in with passkey');
    expect(passkeyButton.classList.contains('btn-primary')).toBe(false);
    expect(env.$('#login-submit').disabled).toBe(true);
    expect(env.$('#login-submit').querySelector('.spinner-border')).toBeNull();
    expect(env.$('#login-submit').textContent.trim()).toBe('Sign in');
    expect(env.$('#login-recovery-link').disabled).toBe(true);
    expect(env.$('#login-email').value).toBe(EMAIL);
    expect(env.$('#login-password').value).toBe(PASSWORD);
    expect(env.$('#login-secret-key').value).toBe(SECRET_FORMATTED);

    hold.reject(Object.assign(new Error('cancelled'), { name: 'NotAllowedError' }));
    await env.waitFor(
      () =>
        env.$('#auth-error') &&
        env.$('#auth-error').textContent.includes('Passkey request was cancelled.'),
      { label: 'cancel error' }
    );
    await waitWaitingHidden(env);
    expect(env.$('#login-passkey-button').disabled).toBe(false);
    expect(env.$('#login-passkey-button').getAttribute('aria-busy')).toBeNull();
    expect(env.$('#login-passkey-button').querySelector('.spinner-border')).toBeNull();
    expect(env.$('#login-passkey-button').className).toBe('btn btn-outline-primary w-100');
    expect(env.$('#login-submit').disabled).toBe(false);
    expect(env.$('#login-submit').querySelector('.spinner-border')).toBeNull();
    expect(env.$('#login-recovery-link').disabled).toBe(false);
    expect(env.$('#login-email').value).toBe(EMAIL);
    expect(env.$('#login-password').value).toBe(PASSWORD);
    expect(env.$('#login-secret-key').value).toBe(SECRET_FORMATTED);
  }, 30000);

  test('unknown and password-only passkey attempts show generic Passkey sign-in failed copy', async () => {
    const { db } = await seededPasskeyDb();
    const env = await createEnv({ hash: '#/login', db, auth: false });
    await env.waitFor(() => env.$('#login-passkey-button'), { label: 'passkey panel' });
    env.type(env.$('#login-email'), 'nobody@example.com');
    env.click(env.$('#login-passkey-button'));
    let error = await env.waitFor(
      () =>
        env.$('#auth-error') &&
        env.$('#auth-error').textContent.includes('Passkey sign-in failed.') &&
        env.$('#auth-error'),
      { label: 'unknown email generic passkey error' }
    );
    expect(error.textContent).toBe('Passkey sign-in failed.');
    expect(env.window.document.body.textContent).not.toContain('No passkey is configured');

    const legacy = await legacyDb();
    const legacyEnv = await createEnv({ hash: '#/login', db: legacy.db, auth: false });
    await legacyEnv.waitFor(() => legacyEnv.$('#login-passkey-button'), { label: 'legacy passkey panel' });
    legacyEnv.type(legacyEnv.$('#login-email'), EMAIL);
    legacyEnv.click(legacyEnv.$('#login-passkey-button'));
    error = await legacyEnv.waitFor(
      () =>
        legacyEnv.$('#auth-error') &&
        legacyEnv.$('#auth-error').textContent.includes('Passkey sign-in failed.') &&
        legacyEnv.$('#auth-error'),
      { label: 'no-passkey generic error' }
    );
    expect(error.textContent).toBe('Passkey sign-in failed.');
    expect(legacyEnv.$('#login-passkey-button').disabled).toBe(false);
  }, 30000);
});

describe('023 password account login and Settings passkey opt-in', () => {
  test('password account keeps password login form and shows Passkeys card with Add passkey', async () => {
    const { db } = await legacyDb();
    const loginEnv = await createEnv({ hash: '#/login', db, auth: false });
    await loginEnv.waitFor(() => loginEnv.$('#login-form'), { label: 'password login form' });
    expect(loginEnv.$('#login-passkey-button')).toBeTruthy();
    expect(loginEnv.$('#login-recovery-link')).toBeTruthy();
    expect(loginEnv.$('#login-recovery-form')).toBeTruthy();
    expect(loginEnv.$('#login-email')).toBeTruthy();
    expect(loginEnv.$('#login-password')).toBeTruthy();
    expect(loginEnv.$('#login-secret-key')).toBeTruthy();
    expect(loginEnv.$('#login-secret-key-group').classList.contains('d-none')).toBe(false);

    const env = await createEnv({ hash: '#/settings/security', db });
    await env.waitFor(() => env.$('#passkeys-card') && env.$('#add-passkey-button'), { label: 'passkeys card' });
    expect(env.$('#add-passkey-button').textContent.trim()).toBe('Add passkey');
    expect(env.$('#add-passkey-button').className).toBe('btn btn-sm btn-primary');
    expect(env.$('#passkeys-mode-status').textContent).toContain('Passkeys are not enabled');
    expect(env.$('#recovery-codes-status')).toBeNull();
    expect(env.$('#regenerate-recovery-codes-button')).toBeNull();
    expect(env.$$('#passkeys-table tr[data-passkey-id]').length).toBe(0);

    expect(Array.from(env.$('#settings-view').children).map((el) => el.id)).toEqual([
      'settings-alert',
      'settings-layout',
      'settings-modals',
    ]);
    expect(
      Array.from(env.$('#settings-section-account').querySelectorAll(':scope > .app-card')).map(
        (el) => el.id
      )
    ).toEqual([
      'account-details-card',
      'account-settings-card',
      'appearance-card',
      'storage-card',
      'data-card',
      'danger-zone-card',
    ]);
    expect(
      Array.from(env.$('#settings-section-security').querySelectorAll(':scope > .app-card')).map(
        (el) => el.id
      )
    ).toEqual(['sessions-card', 'trusted-devices-card', 'passkeys-card', 'password-card']);
    const headChildren = Array.from(env.$('#passkeys-card .app-card-head').children);
    expect(headChildren.map((el) => el.tagName.toLowerCase())).toEqual(['h2', 'div']);
    expect(headChildren[0].className).toBe('app-card-title');
    expect(headChildren[0].textContent.trim()).toBe('Passkeys');
    expect(headChildren[1].className).toBe('app-toolbar');
    expect(headChildren[1].contains(env.$('#add-passkey-button'))).toBe(true);
    assertPasswordPurposeNote(env);
  });

  test('opt-in from Settings with current password + authenticator shows recovery codes modal and switches to passkey mode', async () => {
    const { db } = await legacyDb();
    const other = createSession(db, 1, 'Other Browser');
    const env = await createEnv({ hash: '#/settings/security', db });
    await env.waitFor(() => env.$$('#sessions-table tr[data-session-id]').length === 2, {
      label: 'two sessions before opt-in',
    });
    env.click(env.$('#add-passkey-button'));
    await env.waitFor(() => env.$('#passkey-add-modal'), { label: 'add passkey modal' });
    expect(env.$('#passkey-name-input').value).toBe('Passkey');
    expect(env.$('#passkey-current-password')).toBeTruthy();
    env.type(env.$('#passkey-name-input'), 'Laptop');
    env.type(env.$('#passkey-current-password'), PASSWORD);
    assertWaitingHidden(env);
    const holdCreate = env.authenticator.holdNext('create');
    env.click(env.$('#passkey-add-confirm'));
    await waitWaitingVisible(env);
    await env.waitFor(() => holdCreate.isEntered(), { label: 'password-mode registration held' });
    expect(env.$('#passkey-add-confirm').disabled).toBe(true);
    holdCreate.resolve();
    await env.waitFor(() => env.$('#recovery-codes-modal'), { label: 'recovery codes modal', timeout: 15000 });
    await waitWaitingHidden(env);
    expect(env.$('#recovery-codes-confirm').disabled).toBe(true);
    expect(env.$$('#recovery-codes-list li').length).toBe(10);
    env.click(env.$('#recovery-codes-download'));
    await env.waitFor(() => env.$('#recovery-codes-confirm').disabled === false, { label: 'download enables Continue' });
    env.click(env.$('#recovery-codes-confirm'));
    await env.waitFor(() => toastTexts(env).includes('Passkey added'), { label: 'passkey added toast' });
    await env.waitFor(
      () => env.$$('#passkeys-table tr[data-passkey-id]').length === 1 &&
        env.$('#passkeys-table').textContent.includes('Laptop'),
      { label: 'passkey row rendered' }
    );
    await env.waitFor(
      () => env.$('#passkeys-mode-status').textContent.includes('Passkeys are enabled'),
      { label: 'passkey mode status' }
    );
    await env.waitFor(
      () =>
        env.$('#password-purpose-note') &&
        env.$('#password-purpose-note').classList.contains('app-inline-note--info'),
      { label: 'passkey password-purpose note' }
    );
    assertPasskeyPurposeNote(env);
    await env.waitFor(() => env.$$('#sessions-table tr[data-session-id]').length === 1, {
      label: 'other session removed',
    });
    expect(env.loader.load('util/session').getState().authMode).toBe('passkey');
    expect(env.db.query('SELECT password_hash FROM users').get().password_hash).toBe('');
    expect(env.db.query('SELECT COUNT(*) AS c FROM webauthn_credentials').get().c).toBe(1);
    expect(env.db.query('SELECT COUNT(*) AS c FROM recovery_codes').get().c).toBe(10);
    expect(env.db.query('SELECT COUNT(*) AS c FROM sessions WHERE id = ?').get(other.id).c).toBe(0);

    // Password change now uses the passkey payload (step-up; no passwords sent).
    await env.waitFor(() => env.$('#change-password-form'), { label: 'password form' });
    fillPasswordForm(env, PASSWORD, 'new-password-456', 'new-password-456', SECRET_FORMATTED);
    env.click(env.$('#change-password-submit'));
    await env.waitFor(() => toastTexts(env).includes('Password changed'), {
      label: 'password changed in passkey mode',
      timeout: 15000,
    });
    const changeCall = env.fetchLog.filter((f) => f.method === 'POST' && f.url === '/api/account/password').pop();
    expect(changeCall).toBeTruthy();
    const changeBody = JSON.parse(changeCall.body);
    expect(Object.keys(changeBody).sort()).toEqual(['stepUpToken', 'vault']);
    expect(changeCall.body).not.toContain(PASSWORD);
    expect(changeCall.body).not.toContain('new-password-456');
    expect(changeCall.body).not.toContain(FIXED_SECRET_KEY);
    expect(changeCall.body).not.toContain(SECRET_FORMATTED);
    expect(env.loader.load('util/webauthn') && env.fetchLog.some((f) => f.url === '/api/passkeys/step-up/options')).toBe(true);
  }, 40000);

  test('cancelled or unsupported WebAuthn add shows inline error and keeps password mode', async () => {
    {
      const { db } = await legacyDb();
      const env = await createEnv({ hash: '#/settings/security', db });
      await env.waitFor(() => env.$('#add-passkey-button'), { label: 'passkeys card' });
      env.click(env.$('#add-passkey-button'));
      await env.waitFor(() => env.$('#passkey-add-modal'), { label: 'add modal' });
      env.type(env.$('#passkey-current-password'), PASSWORD);
      env.authenticator.set({ cancel: true });
      env.click(env.$('#passkey-add-confirm'));
      await env.waitFor(
        () => env.$('#passkey-add-error') && env.$('#passkey-add-error').textContent.includes('Passkey request was cancelled.'),
        { label: 'cancelled error', timeout: 10000 }
      );
      await waitWaitingHidden(env);
      expect(env.$('#passkey-add-modal')).toBeTruthy();
      expect(env.$('#recovery-codes-modal')).toBeNull();
      expect(env.db.query('SELECT password_hash FROM users').get().password_hash).not.toBe('');
      expect(env.db.query('SELECT COUNT(*) AS c FROM webauthn_credentials').get().c).toBe(0);
      expect(env.loader.load('util/session').getState().authMode).toBe('password');
    }
    {
      const { db } = await legacyDb();
      const env = await createEnv({ hash: '#/settings/security', db, webauthn: false });
      await env.waitFor(() => env.$('#add-passkey-button'), { label: 'passkeys card unsupported' });
      env.click(env.$('#add-passkey-button'));
      await env.waitFor(() => env.$('#passkey-add-modal'), { label: 'add modal unsupported' });
      env.type(env.$('#passkey-current-password'), PASSWORD);
      assertWaitingHidden(env);
      env.click(env.$('#passkey-add-confirm'));
      await env.waitFor(
        () =>
          env.$('#passkey-add-error') &&
          env.$('#passkey-add-error').textContent.includes('Passkeys are not supported in this browser.'),
        { label: 'unsupported error' }
      );
      await waitWaitingHidden(env);
      expect(env.db.query('SELECT COUNT(*) AS c FROM webauthn_credentials').get().c).toBe(0);
      expect(env.db.query('SELECT password_hash FROM users').get().password_hash).not.toBe('');
    }
  }, 30000);
});

describe('023 passkey account Settings management', () => {
  test('add second passkey uses step-up without recovery modal, remove stays enabled, regenerate modal confirms then shows new codes', async () => {
    const { db } = await seededPasskeyDb();
    const env = await createEnv({ hash: '#/settings/security', db });
    await env.waitFor(() => env.$$('#passkeys-table tr[data-passkey-id]').length === 1, {
      label: 'one passkey row',
    });
    expect(env.$('#passkeys-mode-status').textContent).toContain('Passkeys are enabled');
    expect(env.$('#recovery-codes-status').textContent.trim()).toBe('10 unused recovery codes');
    expect(env.$('#passkeys-table [data-action="remove-passkey"]').disabled).toBe(false);
    expect(env.$('#passkeys-table [data-action="remove-passkey"]').className).toBe(
      'btn btn-sm btn-outline-danger'
    );
    assertPasskeyPurposeNote(env);

    env.click(env.$('#add-passkey-button'));
    await env.waitFor(() => env.$('#passkey-add-modal'), { label: 'add passkey modal' });
    expect(env.$('#passkey-current-password')).toBeNull();
    env.type(env.$('#passkey-name-input'), 'Second');
    assertWaitingHidden(env);
    const holdAddGet = env.authenticator.holdNext('get');
    const holdAddCreate = env.authenticator.holdNext('create');
    env.click(env.$('#passkey-add-confirm'));
    await waitWaitingVisible(env);
    await env.waitFor(() => holdAddGet.isEntered(), { label: 'passkey account add step-up held' });
    holdAddGet.resolve();
    await env.waitFor(() => holdAddCreate.isEntered(), { label: 'passkey account add create held' });
    expect(waitingModule(env).isVisible()).toBe(true);
    expect(env.$$('#passkey-waiting').length).toBe(1);
    holdAddCreate.resolve();
    await env.waitFor(() => toastTexts(env).includes('Passkey added'), {
      label: 'second passkey added',
      timeout: 15000,
    });
    await env.waitFor(() => env.$$('#passkeys-table tr[data-passkey-id]').length === 2, {
      label: 'two passkey rows',
    });
    await waitWaitingHidden(env);
    expect(env.$('#recovery-codes-modal')).toBeNull();
    expect(env.fetchLog.some((f) => f.url === '/api/passkeys/step-up/options')).toBe(true);
    const addOptions = env.fetchLog.find((f) => f.url === '/api/passkeys/register/options');
    expect(addOptions).toBeTruthy();
    for (const button of env.$$('#passkeys-table [data-action="remove-passkey"]')) {
      expect(button.disabled).toBe(false);
    }

    const firstRow = env.$('#passkeys-table tr[data-passkey-id]');
    const firstId = firstRow.getAttribute('data-passkey-id');
    env.click(firstRow.querySelector('[data-action="remove-passkey"]'));
    await env.waitFor(() => env.$('#passkey-remove-modal'), { label: 'remove modal' });
    expect(env.$('#passkey-remove-target').textContent.trim()).toBe('Passkey');
    expect(env.$('#passkey-remove-last-warning')).toBeNull();
    expect(env.$('#passkey-remove-password')).toBeNull();
    expect(env.$('#passkey-remove-confirm').textContent.trim()).toBe('Remove passkey');
    const holdRemoveGet = env.authenticator.holdNext('get');
    env.click(env.$('#passkey-remove-confirm'));
    await waitWaitingVisible(env);
    await env.waitFor(() => holdRemoveGet.isEntered(), { label: 'non-last remove step-up held' });
    expect(env.$('#passkey-remove-confirm').disabled).toBe(true);
    holdRemoveGet.resolve();
    await env.waitFor(() => toastTexts(env).includes('Passkey removed'), {
      label: 'passkey removed toast',
      timeout: 15000,
    });
    await env.waitFor(() => env.$$('#passkeys-table tr[data-passkey-id]').length === 1, {
      label: 'one passkey row remains',
    });
    await waitWaitingHidden(env);
    expect(env.db.query('SELECT COUNT(*) AS c FROM webauthn_credentials WHERE id = ?').get(Number(firstId)).c).toBe(0);
    expect(env.$('#passkeys-table [data-action="remove-passkey"]').disabled).toBe(false);
    expect(env.loader.load('util/session').getState().authMode).toBe('passkey');

    const regenCallsBefore = env.fetchLog.filter(
      (f) => f.url === '/api/passkeys/recovery-codes/regenerate'
    ).length;
    const stepUpCallsBefore = env.fetchLog.filter(
      (f) => f.url === '/api/passkeys/step-up/options'
    ).length;
    env.click(env.$('#regenerate-recovery-codes-button'));
    await env.waitFor(() => env.$('#recovery-codes-regenerate-modal'), {
      label: 'regenerate confirmation modal',
    });
    expect(env.$('#recovery-codes-regenerate-modal').textContent).toContain(
      'existing unused recovery codes will stop working'
    );
    expect(
      env.fetchLog.filter((f) => f.url === '/api/passkeys/recovery-codes/regenerate').length
    ).toBe(regenCallsBefore);
    expect(
      env.fetchLog.filter((f) => f.url === '/api/passkeys/step-up/options').length
    ).toBe(stepUpCallsBefore);
    env.click(env.$('#recovery-codes-regenerate-cancel'));
    await env.waitFor(() => env.$('#recovery-codes-regenerate-modal') === null, {
      label: 'regenerate modal canceled',
    });
    expect(
      env.fetchLog.filter((f) => f.url === '/api/passkeys/recovery-codes/regenerate').length
    ).toBe(regenCallsBefore);
    expect(
      env.fetchLog.filter((f) => f.url === '/api/passkeys/step-up/options').length
    ).toBe(stepUpCallsBefore);

    env.click(env.$('#regenerate-recovery-codes-button'));
    await env.waitFor(() => env.$('#recovery-codes-regenerate-modal'), {
      label: 'regenerate confirmation modal again',
    });
    const holdRegenGet = env.authenticator.holdNext('get');
    env.click(env.$('#recovery-codes-regenerate-confirm'));
    await waitWaitingVisible(env);
    await env.waitFor(() => holdRegenGet.isEntered(), { label: 'regenerate step-up held' });
    expect(env.$('#recovery-codes-regenerate-status')).toBeNull();
    expect(env.$('#recovery-codes-regenerate-confirm').disabled).toBe(true);
    expect(env.$('#recovery-codes-regenerate-confirm').querySelector('.spinner-border')).toBeTruthy();
    expect(env.$('#recovery-codes-regenerate-cancel').disabled).toBe(true);
    holdRegenGet.resolve();
    await env.waitFor(() => env.$('#recovery-codes-modal'), {
      label: 'regenerated codes modal',
      timeout: 15000,
    });
    await waitWaitingHidden(env);
    expect(env.$('#recovery-codes-regenerate-modal')).toBeNull();
    expect(env.$('#recovery-codes-confirm').disabled).toBe(true);
    expect(env.$$('#recovery-codes-list li').length).toBe(10);
    env.click(env.$('#recovery-codes-download'));
    await env.waitFor(() => env.$('#recovery-codes-confirm').disabled === false, { label: 'codes download' });
    env.click(env.$('#recovery-codes-confirm'));
    await env.waitFor(() => toastTexts(env).includes('Recovery codes regenerated'), {
      label: 'regenerated toast',
      timeout: 15000,
    });
    expect(
      env.fetchLog.filter((f) => f.url === '/api/passkeys/recovery-codes/regenerate').length
    ).toBe(regenCallsBefore + 1);
    expect(env.$('#recovery-codes-status').textContent.trim()).toBe('10 unused recovery codes');
    expect(env.db.query('SELECT COUNT(*) AS c FROM recovery_codes WHERE used_at IS NULL').get().c).toBe(10);
  }, 40000);

  test('regenerate popup uses confirm-button spinner and keeps open with error on cancelled step-up (retry allowed)', async () => {
    const { db } = await seededPasskeyDb();
    const env = await createEnv({ hash: '#/settings/security', db });
    await env.waitFor(() => env.$('#regenerate-recovery-codes-button'), {
      label: 'regenerate button',
    });
    assertWaitingHidden(env);
    env.click(env.$('#regenerate-recovery-codes-button'));
    await env.waitFor(() => env.$('#recovery-codes-regenerate-modal'), {
      label: 'regenerate popup',
    });
    assertWaitingHidden(env);
    expect(env.$('#recovery-codes-regenerate-status')).toBeNull();
    const stepUp = env.loader.load('components/step-up');
    const originalConfirm = stepUp.confirm;
    let rejectPending;
    stepUp.confirm = function () {
      return new Promise(function (resolve, reject) {
        rejectPending = reject;
      });
    };
    const regenCallsBefore = env.fetchLog.filter(
      (f) => f.url === '/api/passkeys/recovery-codes/regenerate'
    ).length;
    try {
      env.click(env.$('#recovery-codes-regenerate-confirm'));
      await env.waitFor(
        () =>
          env.$('#recovery-codes-regenerate-confirm').disabled &&
          env.$('#recovery-codes-regenerate-confirm').querySelector('.spinner-border'),
        { label: 'confirm button spinner visible' }
      );
      expect(env.$('#recovery-codes-regenerate-modal').querySelector('#recovery-codes-regenerate-status')).toBeNull();
      expect(env.$('#recovery-codes-regenerate-confirm').disabled).toBe(true);
      expect(env.$('#recovery-codes-regenerate-cancel').disabled).toBe(true);
      expect(env.$('#recovery-codes-regenerate-modal .btn-close').disabled).toBe(true);
      expect(env.$('#recovery-codes-regenerate-modal')).toBeTruthy();
      rejectPending({ code: 'WEBAUTHN_CANCELLED', message: 'Passkey confirmation was cancelled.' });
      await env.waitFor(
        () =>
          env.$('#recovery-codes-regenerate-error') &&
          env.$('#recovery-codes-regenerate-error').textContent.includes(
            'Passkey confirmation was cancelled.'
          ),
        { label: 'regenerate cancelled error' }
      );
      expect(env.$('#recovery-codes-regenerate-modal')).toBeTruthy();
      expect(env.$('#recovery-codes-regenerate-error').classList.contains('d-none')).toBe(false);
      expect(env.$('#recovery-codes-regenerate-status')).toBeNull();
      expect(env.$('#recovery-codes-regenerate-confirm').disabled).toBe(false);
      expect(env.$('#recovery-codes-regenerate-confirm').textContent.trim()).toBe(
        'Regenerate recovery codes'
      );
      expect(env.$('#recovery-codes-regenerate-confirm').querySelector('.spinner-border')).toBeNull();
      expect(env.$('#recovery-codes-regenerate-cancel').disabled).toBe(false);
      expect(env.$('#recovery-codes-regenerate-modal .btn-close').disabled).toBe(false);
      assertWaitingHidden(env);
      expect(
        env.fetchLog.filter((f) => f.url === '/api/passkeys/recovery-codes/regenerate').length
      ).toBe(regenCallsBefore);
    } finally {
      stepUp.confirm = originalConfirm;
    }
    // Retry succeeds with the real fake authenticator.
    env.click(env.$('#recovery-codes-regenerate-confirm'));
    await env.waitFor(() => env.$('#recovery-codes-modal'), {
      label: 'codes modal after retry',
      timeout: 15000,
    });
    expect(env.$('#recovery-codes-regenerate-modal')).toBeNull();
    expect(
      env.fetchLog.filter((f) => f.url === '/api/passkeys/recovery-codes/regenerate').length
    ).toBe(regenCallsBefore + 1);
  }, 30000);

  test('removing the only passkey warns, validates vault password/Secret Key locally, reverts to password mode and login form', async () => {
    const { db, seeded } = await seededPasskeyDb();
    const other = createSession(db, seeded.user.id, 'Other Browser');
    const env = await createEnv({ hash: '#/settings/security', db });
    await env.waitFor(() => env.$$('#passkeys-table tr[data-passkey-id]').length === 1, {
      label: 'one passkey row last removal',
    });
    await env.waitFor(() => env.$$('#sessions-table tr[data-session-id]').length === 2, {
      label: 'two sessions before last passkey removal',
    });
    const removeButton = env.$('#passkeys-table [data-action="remove-passkey"]');
    expect(removeButton.disabled).toBe(false);
    env.click(removeButton);
    await env.waitFor(() => env.$('#passkey-remove-modal'), { label: 'last passkey modal' });
    expect(env.$('#passkey-remove-target').textContent.trim()).toBe('Passkey');
    expect(env.$('#passkey-remove-last-warning').textContent).toBe(
      'This is your only passkey. Removing it switches your account back to email and password sign-in and deletes your recovery codes. Your vault password becomes your account password again.'
    );
    expect(env.$('#passkey-remove-password')).toBeTruthy();
    expect(env.$('#passkey-remove-password').getAttribute('type')).toBe('password');
    expect(env.$('#passkey-remove-secret-key')).toBeTruthy();
    expect(env.$('#passkey-remove-secret-in-memory')).toBeNull();
    expect(env.$('#passkey-remove-confirm').textContent.trim()).toBe('Remove last passkey');
    expect(env.$('#passkey-remove-confirm').className).toBe('btn btn-danger');

    const stepUpBefore = env.fetchLog.filter((f) => f.url === '/api/passkeys/step-up/options').length;
    const deleteBefore = env.fetchLog.filter(
      (f) => f.method === 'DELETE' && f.url.startsWith('/api/passkeys/')
    ).length;

    env.type(env.$('#passkey-remove-password'), 'wrong-passphrase-2026');
    env.type(env.$('#passkey-remove-secret-key'), SECRET_FORMATTED);
    env.click(env.$('#passkey-remove-confirm'));
    await env.waitFor(
      () =>
        env.$('#passkey-remove-error') &&
        env.$('#passkey-remove-error').textContent.includes('Current password or Secret Key is incorrect.'),
      { label: 'wrong vault password error', timeout: 10000 }
    );
    expect(env.$('#passkey-remove-modal')).toBeTruthy();

    env.type(env.$('#passkey-remove-password'), 'x'.repeat(14));
    env.click(env.$('#passkey-remove-confirm'));
    await env.waitFor(
      () =>
        env.$('#passkey-remove-error') &&
        env.$('#passkey-remove-error').textContent.includes('Password must be between 15 and 200 characters'),
      { label: 'short password policy error' }
    );

    env.type(env.$('#passkey-remove-password'), 'passwordpassword');
    env.click(env.$('#passkey-remove-confirm'));
    await env.waitFor(
      () =>
        env.$('#passkey-remove-error') &&
        env.$('#passkey-remove-error').textContent.includes('too common'),
      { label: 'blocklisted password policy error' }
    );

    env.type(env.$('#passkey-remove-password'), PASSWORD);
    env.type(env.$('#passkey-remove-secret-key'), 'not-a-secret-key');
    env.click(env.$('#passkey-remove-confirm'));
    await env.waitFor(
      () =>
        env.$('#passkey-remove-error') &&
        env.$('#passkey-remove-error').textContent.includes('Secret Key must be 32 hexadecimal characters.'),
      { label: 'invalid secret key format error' }
    );

    env.type(env.$('#passkey-remove-secret-key'), clientCrypto.formatSecretKey('f'.repeat(32)));
    env.click(env.$('#passkey-remove-confirm'));
    await env.waitFor(
      () =>
        env.$('#passkey-remove-error') &&
        env.$('#passkey-remove-error').textContent.includes('Current password or Secret Key is incorrect.') &&
        env.$('#passkey-remove-confirm') &&
        !env.$('#passkey-remove-confirm').disabled,
      { label: 'wrong secret key error', timeout: 10000 }
    );
    expect(env.fetchLog.filter((f) => f.url === '/api/passkeys/step-up/options').length).toBe(stepUpBefore);
    expect(
      env.fetchLog.filter((f) => f.method === 'DELETE' && f.url.startsWith('/api/passkeys/')).length
    ).toBe(deleteBefore);
    assertWaitingHidden(env);

    env.type(env.$('#passkey-remove-password'), PASSWORD);
    env.type(env.$('#passkey-remove-secret-key'), SECRET_FORMATTED);
    const holdLastGet = env.authenticator.holdNext('get');
    env.click(env.$('#passkey-remove-confirm'));
    await waitWaitingVisible(env);
    await env.waitFor(() => holdLastGet.isEntered(), { label: 'last passkey step-up held' });
    expect(env.$('#passkey-remove-confirm').disabled).toBe(true);
    holdLastGet.resolve();
    await env.waitFor(
      () => toastTexts(env).includes('Passkey removed. Password sign-in is enabled again.'),
      { label: 'last passkey revert toast', timeout: 20000 }
    );
    await env.waitFor(() => env.$('#passkey-remove-modal') === null, {
      label: 'last passkey modal closed',
    });
    await waitWaitingHidden(env);
    await env.waitFor(() => env.$$('#passkeys-table tr[data-passkey-id]').length === 0, {
      label: 'no passkeys remain',
    });
    await env.waitFor(() => env.$$('#sessions-table tr[data-session-id]').length === 1, {
      label: 'other sessions revoked after last passkey removal',
    });
    expect(env.$('#passkeys-mode-status').textContent).toContain('Passkeys are not enabled');
    expect(env.$('#recovery-codes-status')).toBeNull();
    expect(env.$('#regenerate-recovery-codes-button')).toBeNull();
    expect(env.$('#add-passkey-button')).toBeTruthy();
    assertPasswordPurposeNote(env);
    expect(env.loader.load('util/session').getState().authMode).toBe('password');
    const userRow = env.db.query('SELECT * FROM users WHERE id = ?').get(seeded.user.id);
    expect(userRow.password_hash).toMatch(/^\$argon2/);
    expect(userRow.password_hash).not.toBe(PASSWORD);
    expect(env.db.query('SELECT COUNT(*) AS c FROM webauthn_credentials').get().c).toBe(0);
    expect(env.db.query('SELECT COUNT(*) AS c FROM recovery_codes').get().c).toBe(0);
    expect(env.db.query('SELECT COUNT(*) AS c FROM sessions WHERE id = ?').get(other.id).c).toBe(0);
    const deleteCall = env.fetchLog
      .filter((f) => f.method === 'DELETE' && f.url.startsWith('/api/passkeys/'))
      .pop();
    expect(deleteCall).toBeTruthy();
    const deleteBody = JSON.parse(deleteCall.body);
    expect(Object.keys(deleteBody).sort()).toEqual(['newPassword', 'stepUpToken']);
    expect(deleteBody.newPassword).toBe(PASSWORD);
    expect(deleteCall.body).not.toContain(FIXED_SECRET_KEY);
    expect(deleteCall.body).not.toContain(SECRET_FORMATTED);

    env.click(env.$('#logout-button'));
    await env.waitFor(() => env.$('#login-form'), { label: 'password login form after revert' });
    expect(env.$('#login-email')).toBeTruthy();
    expect(env.$('#login-password')).toBeTruthy();
    expect(env.$('#login-secret-key')).toBeTruthy();
    expect(env.$('#login-passkey-button')).toBeTruthy();
    expect(env.$('#login-passkey-panel')).toBeTruthy();
  }, 40000);

  test('last passkey removal modal uses the in-memory Secret Key note when unlocked with secrets', async () => {
    const { db } = await seededPasskeyDb();
    const env = await createEnv({ hash: '#/login', db, auth: false });
    await env.waitFor(() => env.$('#login-passkey-button'), { label: 'passkey panel' });
    await passkeyLoginFromLogin(env);
    await env.waitFor(() => env.$('#vault-unlock-form'), { label: 'unlock form', timeout: 15000 });
    env.type(env.$('#vault-unlock-password'), PASSWORD);
    env.type(env.$('#vault-unlock-secret-key'), SECRET_FORMATTED);
    env.check(env.$('#vault-unlock-remember-device'), false);
    env.click(env.$('#vault-unlock-submit'));
    await env.waitFor(() => env.$('#nav-user-menu'), { label: 'unlocked in memory', timeout: 15000 });
    await env.waitFor(() => env.$('#report-year'), { label: 'report after unlock', timeout: 15000 });
    await env.goto('#/settings/security');
    await env.waitFor(() => env.$('#passkeys-table [data-action="remove-passkey"]'), {
      label: 'remove passkey button in-memory',
    });
    env.click(env.$('#passkeys-table [data-action="remove-passkey"]'));
    await env.waitFor(() => env.$('#passkey-remove-modal'), { label: 'last modal in-memory' });
    expect(env.$('#passkey-remove-secret-in-memory').textContent.trim()).toBe(
      'Using the Secret Key from this session.'
    );
    expect(env.$('#passkey-remove-secret-key')).toBeNull();
    env.type(env.$('#passkey-remove-password'), PASSWORD);
    env.click(env.$('#passkey-remove-confirm'));
    await env.waitFor(
      () => toastTexts(env).includes('Passkey removed. Password sign-in is enabled again.'),
      { label: 'in-memory last passkey removed', timeout: 20000 }
    );
    expect(env.loader.load('util/session').getState().authMode).toBe('password');
    expect(env.db.query('SELECT COUNT(*) AS c FROM webauthn_credentials').get().c).toBe(0);
  }, 40000);

  test('passkey password change validates locally, triggers step-up, sends only vault/stepUpToken and keeps device key', async () => {
    const { db, fixture } = await seededPasskeyDb();
    const env = await createEnv({ hash: '#/settings/security', db });
    await env.waitFor(() => env.$('#change-password-form'), { label: 'password form' });
    const oldMarker = JSON.parse(env.window.localStorage.getItem(clientCrypto.TRUSTED_DEVICE_STORAGE_KEY));
    expect(oldMarker.vaultFingerprint).toBe(fixture.fingerprint);
    const changeRequestsBefore = env.fetchLog.filter((f) => f.url === '/api/account/password').length;

    fillPasswordForm(
      env,
      PASSWORD,
      'new-password-456',
      'new-password-456',
      clientCrypto.formatSecretKey('f'.repeat(32))
    );
    env.click(env.$('#change-password-submit'));
    await env.waitFor(
      () =>
        env.$('#change-password-error') &&
        env.$('#change-password-error').textContent.includes('Current password or Secret Key is incorrect.'),
      { label: 'wrong secret key error', timeout: 10000 }
    );
    expect(env.fetchLog.filter((f) => f.url === '/api/account/password').length).toBe(changeRequestsBefore);

    fillPasswordForm(env, 'wrong-passphrase-2026', 'new-password-456', 'new-password-456', SECRET_FORMATTED);
    env.click(env.$('#change-password-submit'));
    await env.waitFor(
      () =>
        env.$('#change-password-error') &&
        env.$('#change-password-error').textContent.includes('Current password or Secret Key is incorrect.') &&
        env.$('#change-password-submit') &&
        !env.$('#change-password-submit').disabled,
      { label: 'wrong current password error', timeout: 10000 }
    );
    expect(env.fetchLog.filter((f) => f.url === '/api/account/password').length).toBe(changeRequestsBefore);
    assertWaitingHidden(env);

    fillPasswordForm(env, PASSWORD, 'new-password-456', 'new-password-456', SECRET_FORMATTED);
    const holdChangeGet = env.authenticator.holdNext('get');
    env.click(env.$('#change-password-submit'));
    await waitWaitingVisible(env);
    await env.waitFor(() => holdChangeGet.isEntered(), { label: 'password change step-up held' });
    expect(env.$('#change-password-submit').disabled).toBe(true);
    holdChangeGet.resolve();
    await env.waitFor(() => toastTexts(env).includes('Password changed'), {
      label: 'password changed toast',
      timeout: 20000,
    });
    await waitWaitingHidden(env);
    const changeCall = env.fetchLog.filter((f) => f.method === 'POST' && f.url === '/api/account/password').pop();
    expect(changeCall).toBeTruthy();
    const parsed = JSON.parse(changeCall.body);
    expect(Object.keys(parsed).sort()).toEqual(['stepUpToken', 'vault']);
    expect(changeCall.body).not.toContain(PASSWORD);
    expect(changeCall.body).not.toContain('new-password-456');
    expect(changeCall.body).not.toContain(FIXED_SECRET_KEY);
    expect(changeCall.body).not.toContain(SECRET_FORMATTED);
    expect(env.fetchLog.some((f) => f.url === '/api/passkeys/step-up/options')).toBe(true);
    const vaultRow = env.db.query('SELECT * FROM data_vault WHERE user_id = ?').get(env.db.query('SELECT id FROM users LIMIT 1').get().id);
    const newFingerprint = await clientCrypto.vaultFingerprint(vaultRow);
    const vault = vaultFor(env);
    expect(vault.getVaultFingerprint()).toBe(newFingerprint);
    const newMarker = JSON.parse(env.window.localStorage.getItem(clientCrypto.TRUSTED_DEVICE_STORAGE_KEY));
    expect(newMarker).toEqual({
      version: 3,
      deviceId: oldMarker.deviceId,
      vaultFingerprint: newFingerprint,
    });
    expect(newFingerprint).not.toBe(fixture.fingerprint);
    expect(env.deviceStore.hasKey()).toBe(true);
    expect(env.deviceStore.getRecord().vaultFingerprint).toBe(newFingerprint);
    assertAllowedLocalStorage(env);
  }, 40000);

  test('legacy password change payload still includes currentPassword/newPassword and works', async () => {
    const { db } = await legacyDb();
    const env = await createEnv({ hash: '#/settings/security', db });
    await env.waitFor(() => env.$('#change-password-form'), { label: 'password form legacy' });
    fillPasswordForm(env, PASSWORD, 'new-password-456', 'new-password-456', SECRET_FORMATTED);
    assertWaitingHidden(env);
    env.click(env.$('#change-password-submit'));
    await env.waitFor(() => toastTexts(env).includes('Password changed'), {
      label: 'legacy password changed',
      timeout: 20000,
    });
    await waitWaitingHidden(env);
    const call = env.fetchLog.filter((f) => f.method === 'POST' && f.url === '/api/account/password').pop();
    const parsed = JSON.parse(call.body);
    expect(parsed.currentPassword).toBe(PASSWORD);
    expect(parsed.newPassword).toBe('new-password-456');
    expect(parsed.vault).toBeTruthy();
    expect(parsed.stepUpToken).toBeUndefined();
  }, 40000);
});

describe('023 passkey sensitive action modals', () => {
  test('delete data modal hides password, shows passkey note, cancelled step-up keeps modal, confirm deletes via passkey', async () => {
    const { db } = await seededPasskeyDb();
    const env = await createEnv({ hash: '#/settings', db });
    await env.waitFor(() => env.$('#delete-data-button'), { label: 'settings loaded' });
    await seedTransaction(env, { occurredOn: '2026-03-01', title: 'Delete Me', amountMinor: -1000 });
    await env.goto('#/transactions');
    await env.waitFor(() => env.$('#app').textContent.includes('Delete Me'), { label: 'transaction seeded' });
    await env.goto('#/settings');
    await env.waitFor(() => env.$('#delete-data-button'), { label: 'settings again' });
    env.click(env.$('#delete-data-button'));
    await env.waitFor(() => env.$('#delete-data-modal'), { label: 'delete data modal' });
    expect(env.$('#delete-data-password')).toBeNull();
    expect(env.$('#delete-data-passkey-note').textContent).toBe(
      'Confirm with your passkey to delete selected data.'
    );
    env.check(env.$('#delete-data-transactions'), true);
    expect(env.$('#delete-data-confirm').disabled).toBe(false);
    assertWaitingHidden(env);
    env.authenticator.set({ cancel: true });
    env.click(env.$('#delete-data-confirm'));
    await env.waitFor(
      () =>
        env.$('#delete-data-error') &&
        env.$('#delete-data-error').textContent.includes('Passkey confirmation was cancelled.'),
      { label: 'cancelled delete-data step-up', timeout: 10000 }
    );
    await waitWaitingHidden(env);
    expect(env.$('#delete-data-modal')).toBeTruthy();
    expect(storeFor(env).getAll('transaction').length).toBe(1);
    env.authenticator.set({ cancel: false });
    const holdDeleteGet = env.authenticator.holdNext('get');
    env.click(env.$('#delete-data-confirm'));
    await waitWaitingVisible(env);
    await env.waitFor(() => holdDeleteGet.isEntered(), { label: 'delete data step-up held' });
    expect(env.$('#delete-data-confirm').disabled).toBe(true);
    holdDeleteGet.resolve();
    await env.waitFor(() => env.$('#delete-data-modal') === null, {
      label: 'delete data modal closed',
      timeout: 15000,
    });
    await waitWaitingHidden(env);
    expect(storeFor(env).getAll('transaction').length).toBe(0);
    expect(toastTexts(env)).toContain('Selected data deleted');
    expect(env.fetchLog.some((f) => f.method === 'POST' && f.url === '/api/session/verify')).toBe(false);
    expect(env.fetchLog.some((f) => f.url === '/api/passkeys/step-up/options')).toBe(true);
    for (const call of env.fetchLog) {
      if (call.url === '/api/records/batch' && call.body) {
        expect(call.body).not.toContain('stepUpToken');
      }
    }
  }, 30000);

  test('delete account modal hides password, cancelled step-up stays open, confirm deletes with passkey payload', async () => {
    const { db } = await seededPasskeyDb();
    const env = await createEnv({ hash: '#/settings', db });
    await env.waitFor(() => env.$('#delete-account-button'), { label: 'settings loaded' });
    env.click(env.$('#delete-account-button'));
    await env.waitFor(() => env.$('#delete-account-modal'), { label: 'delete account modal' });
    expect(env.$('#delete-account-password')).toBeNull();
    expect(env.$('#delete-account-passkey-note')).toBeTruthy();
    expect(env.$('#delete-account-confirm').disabled).toBe(false);
    assertWaitingHidden(env);
    env.authenticator.set({ cancel: true });
    env.click(env.$('#delete-account-confirm'));
    await env.waitFor(
      () =>
        env.$('#delete-account-error') &&
        env.$('#delete-account-error').textContent.includes('Passkey confirmation was cancelled.'),
      { label: 'cancelled delete account step-up', timeout: 10000 }
    );
    await waitWaitingHidden(env);
    expect(env.$('#delete-account-modal')).toBeTruthy();
    expect(env.db.query('SELECT COUNT(*) AS c FROM users').get().c).toBe(1);
    env.authenticator.set({ cancel: false });
    const holdDeleteAccountGet = env.authenticator.holdNext('get');
    env.click(env.$('#delete-account-confirm'));
    await waitWaitingVisible(env);
    await env.waitFor(() => holdDeleteAccountGet.isEntered(), {
      label: 'delete account step-up held',
    });
    expect(env.$('#delete-account-confirm').disabled).toBe(true);
    holdDeleteAccountGet.resolve();
    await env.waitFor(() => env.$('#setup-form'), { label: 'navigated to join after account delete', timeout: 15000 });
    await waitWaitingHidden(env);
    expect(env.db.query('SELECT COUNT(*) AS c FROM users').get().c).toBe(0);
    const call = env.fetchLog.find((f) => f.method === 'POST' && f.url === '/api/account/delete');
    expect(call).toBeTruthy();
    const parsed = JSON.parse(call.body);
    expect(Object.keys(parsed)).toEqual(['stepUpToken']);
    expect(call.body).not.toContain('password');
  }, 30000);

  test('vault reset modal hides email/password, runs passkey step-up and resets vault while keeping credentials', async () => {
    const { db } = await seededPasskeyDb();
    const env = await createEnv({ hash: '#/login', db, auth: false });
    await env.waitFor(() => env.$('#login-passkey-button'), { label: 'passkey panel' });
    await passkeyLoginFromLogin(env);
    await env.waitFor(() => env.$('#vault-unlock-form'), { label: 'vault unlock form', timeout: 15000 });
    expect(env.$('#login-reset-data')).toBeTruthy();
    env.click(env.$('#login-reset-data'));
    await env.waitFor(() => env.$('#vault-reset-modal'), { label: 'vault reset modal' });
    expect(env.$('#vault-reset-email')).toBeNull();
    expect(env.$('#vault-reset-password')).toBeNull();
    expect(env.$('#vault-reset-passkey-note').textContent).toBe(
      'Confirm with your passkey to delete encrypted data.'
    );
    expect(env.$('#vault-reset-confirm').disabled).toBe(false);
    assertWaitingHidden(env);
    env.authenticator.set({ cancel: true });
    env.click(env.$('#vault-reset-confirm'));
    await env.waitFor(
      () =>
        env.$('#vault-reset-error') &&
        env.$('#vault-reset-error').textContent.includes('Passkey confirmation was cancelled.'),
      { label: 'cancelled vault reset step-up', timeout: 10000 }
    );
    await waitWaitingHidden(env);
    expect(env.$('#vault-reset-modal')).toBeTruthy();
    expect(env.db.query('SELECT COUNT(*) AS c FROM data_vault').get().c).toBe(1);
    env.authenticator.set({ cancel: false });
    const holdResetGet = env.authenticator.holdNext('get');
    env.click(env.$('#vault-reset-confirm'));
    await waitWaitingVisible(env);
    await env.waitFor(() => holdResetGet.isEntered(), { label: 'vault reset step-up held' });
    expect(env.$('#vault-reset-confirm').disabled).toBe(true);
    holdResetGet.resolve();
    await env.waitFor(() => env.$('#login-passkey-button'), {
      label: 'back to passkey login after vault reset',
      timeout: 15000,
    });
    await waitWaitingHidden(env);
    await env.waitFor(
      () => env.$('#auth-notice') && env.$('#auth-notice').textContent.includes('Encrypted data was deleted.'),
      { label: 'reset notice' }
    );
    expect(env.db.query('SELECT COUNT(*) AS c FROM data_vault').get().c).toBe(0);
    expect(env.db.query('SELECT COUNT(*) AS c FROM sessions').get().c).toBe(0);
    expect(env.db.query('SELECT COUNT(*) AS c FROM users').get().c).toBe(1);
    expect(env.db.query('SELECT COUNT(*) AS c FROM webauthn_credentials').get().c).toBe(1);
    const call = env.fetchLog.find((f) => f.method === 'POST' && f.url === '/api/vault/reset/passkey');
    expect(call).toBeTruthy();
    const parsed = JSON.parse(call.body);
    expect(Object.keys(parsed)).toEqual(['stepUpToken']);
    expect(call.body).not.toContain('password');
  }, 30000);
});

describe('023 passkey waiting overlay', () => {
  test('overlay is a single hidden status element initially, with exact copy, CSS above modals and ref-counted API', async () => {
    const env = await createEnv({ hash: '#/setup', auth: false });
    const waiting = waitingModule(env);
    assertWaitingHidden(env);
    expect(waiting.isVisible()).toBe(false);

    waiting.show();
    const el = env.$('#passkey-waiting');
    expect(el.className).toBe('app-passkey-waiting');
    expect(el.getAttribute('role')).toBe('status');
    expect(el.getAttribute('aria-live')).toBe('polite');
    expect(el.querySelector('#passkey-waiting-spinner').className).toBe(
      'spinner-border spinner-border-sm'
    );
    expect(el.querySelector('#passkey-waiting-text').textContent).toBe(
      'Waiting for your passkey\u2026'
    );
    expect(el.querySelector('#passkey-waiting-hint').textContent).toBe(
      'Complete the passkey prompt in your browser or device.'
    );
    waiting.hide();
    assertWaitingHidden(env);
    expect(env.$('#passkey-waiting').className).toBe('app-passkey-waiting d-none');

    const css = fs.readFileSync(path.join(ROOT, 'src/client/css/app.css'), 'utf8');
    const waitingBlock = /\.app-passkey-waiting\s*\{([^}]*)\}/.exec(css);
    expect(waitingBlock).toBeTruthy();
    expect(waitingBlock[1]).toContain('position: fixed');
    expect(waitingBlock[1]).toContain('pointer-events: none');
    const zIndex = /z-index:\s*(\d+)/.exec(waitingBlock[1]);
    expect(zIndex).toBeTruthy();
    expect(Number(zIndex[1])).toBeGreaterThan(1055);
    const noteBlock = /\.app-inline-note\s*\{([^}]*)\}/.exec(css);
    expect(noteBlock).toBeTruthy();
    expect(noteBlock[1]).toContain('border-radius: var(--buu-radius-field)');
    expect(noteBlock[1]).toContain('margin-bottom: 1rem');
    const noteInfoBlock = /\.app-inline-note--info\s*\{([^}]*)\}/.exec(css);
    expect(noteInfoBlock).toBeTruthy();
    expect(noteInfoBlock[1]).toContain('background-color: var(--buu-info-soft)');
    expect(noteInfoBlock[1]).toContain('border-left-color: var(--buu-info)');

    const sameEl = env.$('#passkey-waiting');
    waiting.show();
    waiting.show();
    expect(waiting.isVisible()).toBe(true);
    expect(env.$$('#passkey-waiting').length).toBe(1);
    expect(env.$('#passkey-waiting')).toBe(sameEl);
    waiting.hide();
    expect(waiting.isVisible()).toBe(true);
    waiting.hide();
    expect(waiting.isVisible()).toBe(false);
    assertWaitingHidden(env);

    let syncCaught = null;
    try {
      waiting.withWaiting(function () {
        throw new Error('sync boom');
      });
    } catch (err) {
      syncCaught = err;
    }
    expect(syncCaught).toBeTruthy();
    assertWaitingHidden(env);

    await waiting
      .withWaiting(function () {
        return Promise.reject(new Error('async boom'));
      })
      .catch(function () {});
    assertWaitingHidden(env);

    const result = await waiting.withWaiting(function () {
      expect(waiting.isVisible()).toBe(true);
      return Promise.resolve('ok');
    });
    expect(result).toBe('ok');
    assertWaitingHidden(env);
  });

  test('recovery-code session step-up resolves without showing the waiting overlay', async () => {
    const env = await createEnv({ hash: '#/setup', auth: false });
    const stepUp = env.loader.load('components/step-up');
    stepUp.noteRecoveryLogin();
    const grant = await stepUp.confirm({ purpose: 'no-prompt' });
    expect(grant).toEqual({ recovery: true });
    assertWaitingHidden(env);
    stepUp.clearRecoveryGrant();
  });
});

describe('023 recovery-session step-up grant and zero-knowledge network invariants', () => {
  test('fresh recovery session performs sensitive actions without step-up prompt, then prompts after grant expires', async () => {
    const { db, seeded } = await seededPasskeyDb();
    const env = await createEnv({ hash: '#/login', db, auth: false });
    await seedVault(env);
    await env.waitFor(() => env.$('#login-recovery-link'), { label: 'recovery link' });
    env.click(env.$('#login-recovery-link'));
    await env.waitFor(() => !env.$('#login-recovery-form').classList.contains('d-none'), { label: 'recovery form' });
    env.type(env.$('#login-recovery-code'), seeded.recoveryCodes[0]);
    env.click(env.$('#login-recovery-submit'));
    await env.waitFor(() => env.$('#nav-user-menu'), { label: 'recovery session signed in', timeout: 15000 });
    await env.waitFor(() => env.$('#report-year'), { label: 'report after recovery login', timeout: 15000 });
    await env.goto('#/settings/security');
    await env.waitFor(() => env.$$('#passkeys-table tr[data-passkey-id]').length === 1, {
      label: 'settings passkey row',
    });
    assertWaitingHidden(env);
    expect(env.fetchLog.some((f) => f.url === '/api/passkeys/step-up/options')).toBe(false);

    env.click(env.$('#add-passkey-button'));
    await env.waitFor(() => env.$('#passkey-add-modal'), { label: 'add passkey modal' });
    env.type(env.$('#passkey-name-input'), 'Recovery Added');
    env.click(env.$('#passkey-add-confirm'));
    await env.waitFor(() => toastTexts(env).includes('Passkey added'), {
      label: 'add passkey with recovery grant',
      timeout: 15000,
    });
    await env.waitFor(() => env.$$('#passkeys-table tr[data-passkey-id]').length === 2, {
      label: 'two passkeys after recovery add',
    });
    await waitWaitingHidden(env);
    expect(env.fetchLog.some((f) => f.url === '/api/passkeys/step-up/options')).toBe(false);
    const regOptions = env.fetchLog.filter((f) => f.url === '/api/passkeys/register/options').pop();
    expect(JSON.parse(regOptions.body)).toEqual({});

    // Recovery-session step-up (no passkey prompt) shows no waiting overlay.
    env.click(env.$('#regenerate-recovery-codes-button'));
    await env.waitFor(() => env.$('#recovery-codes-regenerate-modal'), {
      label: 'regenerate popup recovery grant',
    });
    const api = env.loader.load('api');
    const originalRegen = api.passkeys.regenerateRecoveryCodes;
    let releaseRegen = null;
    let regenPayload = null;
    api.passkeys.regenerateRecoveryCodes = function (payload) {
      regenPayload = payload;
      return new Promise(function (resolve, reject) {
        releaseRegen = function () {
          api.passkeys.regenerateRecoveryCodes = originalRegen;
          Promise.resolve(originalRegen.call(api.passkeys, payload)).then(resolve, reject);
        };
      });
    };
    try {
      env.click(env.$('#recovery-codes-regenerate-confirm'));
      await env.waitFor(() => !!releaseRegen, { label: 'recovery regenerate request pending' });
      expect(regenPayload).toEqual({});
      expect(env.$('#recovery-codes-regenerate-status')).toBeNull();
      expect(env.$('#recovery-codes-regenerate-confirm').disabled).toBe(true);
      expect(env.$('#recovery-codes-regenerate-confirm').querySelector('.spinner-border')).toBeTruthy();
      assertWaitingHidden(env);
      expect(env.fetchLog.some((f) => f.url === '/api/passkeys/step-up/options')).toBe(false);
      releaseRegen();
    } finally {
      api.passkeys.regenerateRecoveryCodes = originalRegen;
    }
    await env.waitFor(() => env.$('#recovery-codes-modal'), {
      label: 'recovery codes modal after grant regenerate',
      timeout: 15000,
    });
    await waitWaitingHidden(env);
    env.click(env.$('#recovery-codes-download'));
    await env.waitFor(() => env.$('#recovery-codes-confirm').disabled === false, {
      label: 'recovery grant codes download',
    });
    env.click(env.$('#recovery-codes-confirm'));
    await env.waitFor(() => env.$('#recovery-codes-modal') === null, {
      label: 'recovery grant codes modal closed',
    });
    await env.waitFor(() => env.$('#passkeys-table tr[data-passkey-id]'), {
      label: 'settings rows after regenerate',
    });

    // Advance past the 10-minute recovery grant; step-up must prompt now.
    env.loader.load('components/step-up').clearRecoveryGrant();
    assertWaitingHidden(env);
    const firstRow = env.$('#passkeys-table tr[data-passkey-id]');
    env.click(firstRow.querySelector('[data-action="remove-passkey"]'));
    await env.waitFor(() => env.$('#passkey-remove-modal'), { label: 'remove modal recovery' });
    const holdRecoveryRemoveGet = env.authenticator.holdNext('get');
    env.click(env.$('#passkey-remove-confirm'));
    await waitWaitingVisible(env);
    await env.waitFor(() => holdRecoveryRemoveGet.isEntered(), {
      label: 'post-grant remove step-up held',
    });
    holdRecoveryRemoveGet.resolve();
    await env.waitFor(() => toastTexts(env).includes('Passkey removed'), {
      label: 'remove with passkey step-up',
      timeout: 15000,
    });
    await waitWaitingHidden(env);
    expect(env.fetchLog.some((f) => f.url === '/api/passkeys/step-up/options')).toBe(true);

    // Passkey-account network invariant: no password/Secret Key in request bodies.
    const markers = [PASSWORD, FIXED_SECRET_KEY, SECRET_FORMATTED];
    for (const call of env.fetchLog) {
      if (!call.body) continue;
      for (const marker of markers) {
        expect(call.body).not.toContain(marker);
      }
    }
    assertAllowedLocalStorage(env);
  }, 40000);
});
