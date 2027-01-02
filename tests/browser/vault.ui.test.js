import { describe, expect, test } from 'bun:test';
import { openDatabase } from '../../src/server/db/index.js';
import { hashPassword } from '../../src/server/services/auth.js';
import { createInvite } from '../../src/server/services/accounts.js';
import { seedUser } from '../helpers/auth.js';
import { createEnv, sleep } from './env.js';
import {
  FIXTURE_PASSWORD,
  clientCrypto,
  seedTag,
  seedTransaction,
  seedRule,
  assignTag,
  writeFixtureDeviceKey,
  writeLegacyTrustedDevice,
} from './fixtures.js';
import { ensureFixtureVault, fixtureForDb, getFixtureVault } from './crypto-fixtures.js';
import { useTestClock } from '../helpers/clock.js';

useTestClock();

const EMAIL = 'me@example.com';
const PASSWORD = FIXTURE_PASSWORD;

async function accountDb() {
  const db = openDatabase(':memory:');
  const passwordHash = await hashPassword(PASSWORD);
  seedUser(db, { email: EMAIL, passwordHash });
  return db;
}

function fillLogin(env, email, password, secretKey) {
  if (env.$('#login-email')) env.type(env.$('#login-email'), email);
  if (env.$('#login-password')) env.type(env.$('#login-password'), password);
  if (secretKey !== undefined && env.$('#login-secret-key')) env.type(env.$('#login-secret-key'), secretKey);
  env.click(env.$('#login-submit'));
}

function fillSetup(env, email, password) {
  env.type(env.$('#setup-email'), email);
  env.type(env.$('#setup-password'), password);
  env.type(env.$('#setup-password-confirm'), password);
}

describe('010 auth zero-knowledge promotion & recovery kit', () => {
  test('#/login shows zero-knowledge promotion only in the left hero; no in-card banner', async () => {
    const db = await accountDb();
    const loginEnv = await createEnv({ hash: '#/login', db, auth: false });
    await loginEnv.waitFor(() => loginEnv.$('#login-form'), { label: 'login form' });
    expect(loginEnv.$('#login-zk-note')).toBeNull();
    expect(loginEnv.$('.auth-zk-note')).toBeNull();
    const hero = loginEnv.$('.auth-hero');
    const zk = hero.querySelector('#auth-hero-zk');
    expect(zk).toBeTruthy();
    expect(zk.classList.contains('auth-hero-zk')).toBe(true);
    expect(zk.querySelector('svg use[href="#icon-privacy"]')).toBeTruthy();
    const zkTitle = zk.querySelector('strong.auth-hero-zk-title');
    const zkText = zk.querySelector('.auth-hero-zk-text');
    expect(zkTitle).toBeTruthy();
    expect(zkTitle.textContent.trim()).toBe('Zero-knowledge encryption');
    expect(zkText).toBeTruthy();
    expect(zkText.textContent).toContain(
      "Buujai can't decrypt your Vault without your key, which is derived from your account password and Secret Key."
    );
    expect(zkText.closest('.auth-hero-zk-body')).toBeTruthy();
    expect(hero.textContent).not.toContain('Your data is encrypted in your browser');
    expect(hero.textContent).not.toContain('Only your password and Secret Key can decrypt it');
    const loginForm = loginEnv.$('#login-form');
    expect(loginForm.closest('.auth-card')).toBeTruthy();
    expect(loginForm.closest('.auth-card').textContent).not.toContain('Zero-knowledge encryption');
    expect(loginForm.closest('.auth-card').querySelector('#auth-hero-zk')).toBeNull();
    const loginCalls = loginEnv.fetchLog.length;
    await sleep(30);
    expect(loginEnv.fetchLog.length).toBe(loginCalls);

    const setupEnv = await createEnv({ hash: '#/setup', auth: false });
    await setupEnv.waitFor(() => setupEnv.$('#setup-form'), { label: 'setup form' });
    expect(setupEnv.$('#setup-zk-note')).toBeNull();
    expect(setupEnv.$('#login-zk-note')).toBeNull();
    expect(setupEnv.$('.auth-zk-note')).toBeNull();
    expect(setupEnv.$('#auth-hero-zk')).toBeNull();
    expect(setupEnv.$('#setup-form')).toBeTruthy();
    expect(setupEnv.$('#setup-submit')).toBeTruthy();
    expect(setupEnv.$('#setup-email')).toBeTruthy();
  });

  test('remember checkboxes read "Remember this device"; old wording is absent', async () => {
    const db = await accountDb();
    await ensureFixtureVault(db, { email: EMAIL, password: PASSWORD });
    const env = await createEnv({ hash: '#/login', db, auth: false });
    await env.waitFor(() => env.$('#login-form'), { label: 'login form' });
    expect(env.$('#login-secret-key-group')).toBeTruthy();
    expect(env.$('#login-remember-device').closest('.form-check').textContent.trim()).toBe('Remember this device');
    expect(env.document.body.textContent).not.toContain('Keep me unlocked on this device');
    const setup = await createEnv({ hash: '#/setup', auth: false });
    await setup.waitFor(() => setup.$('#setup-form'), { label: 'setup form' });
    expect(setup.document.body.textContent).not.toContain('Keep me unlocked on this device');
  });

  test('setup opens the mandatory recovery kit before navigation, writes PUT /api/vault and trusted device', async () => {
    const db = openDatabase(':memory:');
    const invite = createInvite(db, { email: EMAIL });
    const env = await createEnv({
      hash: `#/join?code=${encodeURIComponent(invite.token)}&email=${encodeURIComponent(EMAIL)}`,
      db,
      auth: false,
    });
    fillSetup(env, EMAIL, PASSWORD);
    env.click(env.$('#setup-submit'));
    await env.waitFor(() => env.$('#recovery-kit-modal'), { label: 'recovery kit modal', timeout: 12000 });
    expect(env.$('#recovery-kit-modal').querySelector('.btn-close')).toBeNull();
    expect(env.$('#recovery-kit-modal').getAttribute('data-bs-backdrop')).toBe('static');
    expect(env.$('#recovery-kit-modal').getAttribute('data-bs-keyboard')).toBe('false');
    const formatted = env.$('#recovery-kit-secret').textContent.trim();
    expect(formatted).toMatch(/^[0-9a-f]{8}(-[0-9a-f]{8}){3}$/);
    expect(env.$('#recovery-kit-account').textContent.trim()).toBe(EMAIL);
    expect(env.$('#recovery-kit-remember').checked).toBe(true);
    expect(env.$('#recovery-kit-remember').closest('.form-check').textContent.trim()).toBe('Remember this device');
    expect(env.$('#recovery-kit-error').classList.contains('d-none')).toBe(true);
    expect(env.$('#recovery-kit-confirm').disabled).toBe(true);
    expect(env.$('#recovery-kit-download-status').textContent.trim()).toBe(
      'Download your recovery kit to continue.'
    );
    expect(env.$('#vault-password-modal')).toBeNull();
    expect(env.$('#vault-locked-card')).toBeNull();
    expect(env.$('#vault-corrupt-card')).toBeNull();
    expect(env.window.location.hash.indexOf('#/join')).toBe(0);
    expect(env.fetchLog.some((f) => f.method === 'PUT' && f.url === '/api/vault')).toBe(false);

    env.click(env.$('#recovery-kit-confirm'));
    env.$('#recovery-kit-confirm').dispatchEvent(new env.window.MouseEvent('click', { bubbles: true }));
    await sleep(30);
    expect(env.$('#recovery-kit-modal')).toBeTruthy();
    expect(env.fetchLog.some((f) => f.method === 'PUT' && f.url === '/api/vault')).toBe(false);

    const recoveryKit = env.loader.load('components/recovery-kit');
    const originalDownload = recoveryKit.download;
    const captured = [];
    recoveryKit.download = function (opts) {
      const result = originalDownload(opts);
      captured.push({ opts: opts, result: result });
      return result;
    };
    const callsBeforeDownload = env.fetchLog.length;
    try {
      env.click(env.$('#recovery-kit-download'));
      await env.waitFor(() => env.$('#recovery-kit-confirm').disabled === false, { label: 'Continue enabled' });
    } finally {
      recoveryKit.download = originalDownload;
    }
    expect(env.fetchLog.length).toBe(callsBeforeDownload);
    expect(env.$('#recovery-kit-download-status').textContent.trim()).toBe('Recovery kit downloaded.');
    expect(captured).toHaveLength(1);
    expect(captured[0].result.filename).toBe('buujai-recovery-kit.txt');
    expect(captured[0].result.text).toContain(formatted);
    expect(captured[0].result.text).toContain(formatted.replace(/-/g, ''));
    expect(captured[0].result.text).toContain(EMAIL);
    env.click(env.$('#recovery-kit-confirm'));
    await env.waitFor(() => env.$('#nav-user-menu'), { label: 'navigated to app', timeout: 12000 });
    expect(env.fetchLog.some((f) => f.method === 'PUT' && f.url === '/api/vault')).toBe(true);
    const vaultPutIndex = env.fetchLog.findIndex((f) => f.method === 'PUT' && f.url === '/api/vault');
    const registerIndex = env.fetchLog.findIndex(
      (f) => f.method === 'POST' && f.url === '/api/trusted-devices'
    );
    expect(registerIndex).toBeGreaterThan(vaultPutIndex);
    const saved = env.window.localStorage.getItem(clientCrypto.TRUSTED_DEVICE_STORAGE_KEY);
    expect(saved).toBeTruthy();
    const marker = JSON.parse(saved);
    expect(marker).toEqual({
      version: 3,
      deviceId: expect.stringMatching(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/),
      vaultFingerprint: expect.stringMatching(/^[0-9a-f]{64}$/),
    });
    expect(Object.keys(marker).sort()).toEqual(['deviceId', 'vaultFingerprint', 'version']);
    const hintRaw = env.window.localStorage.getItem(clientCrypto.REMEMBERED_ACCOUNT_STORAGE_KEY);
    expect(hintRaw).toBeTruthy();
    const hint = JSON.parse(hintRaw);
    expect(Object.keys(hint).sort()).toEqual(['email', 'vaultFingerprint', 'version']);
    expect(hint).toEqual({
      version: 1,
      email: EMAIL,
      vaultFingerprint: marker.vaultFingerprint,
    });
    expect(hintRaw).not.toContain(formatted);
    expect(hintRaw).not.toContain(PASSWORD);
    expect(saved).not.toContain(formatted);
    expect(saved).not.toContain(formatted.replace(/-/g, ''));
    expect(saved).not.toContain(PASSWORD);
    expect(saved).not.toContain('"title"');
    expect(env.window.localStorage.getItem(clientCrypto.LEGACY_TRUSTED_DEVICE_STORAGE_KEY)).toBeNull();
    const storedRecord = env.deviceStore.getRecord();
    expect(storedRecord).toBeTruthy();
    expect(storedRecord.version).toBe(3);
    expect(storedRecord.deviceId).toBe(marker.deviceId);
    expect(storedRecord.vaultFingerprint).toBe(marker.vaultFingerprint);
    expect(storedRecord.dekKey.algorithm.name).toBe('AES-GCM');
    expect(storedRecord.dekKey.algorithm.length).toBe(256);
    expect(storedRecord.dekKey.extractable).toBe(false);
    expect(storedRecord.dekKey.usages).toEqual(['encrypt', 'decrypt']);
    const vaultModule = env.loader.load('components/vault');
    expect(vaultModule.getSecretKey()).toBe(formatted.replace(/-/g, ''));
    const vaultBody = env.fetchLog.find((f) => f.method === 'PUT' && f.url === '/api/vault').body;
    expect(vaultBody).not.toContain(formatted);
    expect(vaultBody).not.toContain(PASSWORD);
    const canonicalSecret = formatted.replace(/-/g, '');
    for (const call of env.fetchLog) {
      if (!call.body) continue;
      expect(call.body).not.toContain(canonicalSecret);
      expect(call.body).not.toContain(formatted);
    }
    const dbDump = JSON.stringify(env.db.query('SELECT * FROM data_vault').all()) +
      JSON.stringify(env.db.query('SELECT * FROM encrypted_records').all());
    expect(dbDump).not.toContain(canonicalSecret);
    expect(dbDump).not.toContain(formatted);
    expect(dbDump).not.toContain(PASSWORD);
    const hash = env.window.location.hash;
    expect(hash === '#/' || hash.indexOf('#/reports/') === 0).toBe(true);
  }, 25000);

  test('setup with remember unchecked keeps localStorage empty; reload requires login with Secret Key', async () => {
    const db = openDatabase(':memory:');
    const invite = createInvite(db, { email: EMAIL });
    const env = await createEnv({
      hash: `#/join?code=${encodeURIComponent(invite.token)}&email=${encodeURIComponent(EMAIL)}`,
      db,
      auth: false,
    });
    fillSetup(env, EMAIL, PASSWORD);
    env.click(env.$('#setup-submit'));
    await env.waitFor(() => env.$('#recovery-kit-modal'), { label: 'recovery kit modal', timeout: 12000 });
    const formatted = env.$('#recovery-kit-secret').textContent.trim();
    env.check(env.$('#recovery-kit-remember'), false);
    env.click(env.$('#recovery-kit-download'));
    await env.waitFor(() => env.$('#recovery-kit-confirm').disabled === false, { label: 'Continue enabled' });
    env.click(env.$('#recovery-kit-confirm'));
    await env.waitFor(() => env.$('#nav-user-menu'), { label: 'setup complete', timeout: 12000 });
    expect(env.window.localStorage.getItem(clientCrypto.TRUSTED_DEVICE_STORAGE_KEY)).toBeNull();
    expect(env.window.localStorage.getItem(clientCrypto.REMEMBERED_ACCOUNT_STORAGE_KEY)).toBeNull();

    const reload = await createEnv({ hash: '#/reports/2026', db });
    await reload.waitFor(() => reload.$('#login-form'), { label: 'login required after reload', timeout: 8000 });
    expect(reload.window.location.hash).toContain('#/login?next=');
    const notice = await reload.waitFor(() => reload.$('#auth-notice'), { label: 'login notice' });
    expect(notice.textContent).toContain('Sign in to unlock your data on this device.');
    expect(reload.$('#login-secret-key-group')).toBeTruthy();
    expect(reload.$('#login-secret-key')).toBeTruthy();
    expect(reload.$('#login-remember-device')).toBeTruthy();

    fillLogin(reload, EMAIL, PASSWORD, formatted);
    await reload.waitFor(() => reload.window.location.hash === '#/reports/2026', { label: 'signed in to target', timeout: 12000 });
    await reload.waitFor(() => reload.$('#report-year'), { label: 'report rendered', timeout: 8000 });
    expect(reload.window.localStorage.getItem(clientCrypto.TRUSTED_DEVICE_STORAGE_KEY)).toBeTruthy();
  }, 35000);
});

describe('010 trusted device & vault lifecycle', () => {
  test('reload with trusted device renders the report directly with no login/unlock (session,vault,records only)', async () => {
    const db = openDatabase(':memory:');
    const tag = await seedTag(db, 'groceries');
    const tx = await seedTransaction(db, { occurredOn: '2026-10-05', title: 'REWE', amountMinor: -1000 });
    await assignTag(db, tx, tag, 'manual');
    const env1 = await createEnv({ hash: '#/reports/2026', db });
    await env1.waitFor(() => env1.$('#report-year'), { label: 'first boot report' });
    const marker = JSON.parse(env1.window.localStorage.getItem(clientCrypto.TRUSTED_DEVICE_STORAGE_KEY));
    await sleep(20);
    const reload = await createEnv({ hash: '#/reports/2026', db, storage: env1.window.localStorage });
    await reload.waitFor(() => reload.$('#monthly-bar'), { label: 'report rendered without login', timeout: 8000 });
    expect(reload.$('#login-form')).toBeNull();
    const statusCall = reload.fetchLog.find(
      (f) => f.method === 'GET' && f.url === '/api/trusted-devices/' + marker.deviceId
    );
    const associateCall = reload.fetchLog.find(
      (f) => f.method === 'POST' && f.url === '/api/trusted-devices/' + marker.deviceId + '/associate'
    );
    expect(statusCall).toBeTruthy();
    expect(associateCall).toBeTruthy();
    expect(reload.fetchLog.indexOf(statusCall)).toBeLessThan(reload.fetchLog.indexOf(associateCall));
    expect(JSON.parse(associateCall.body)).toEqual({});
    for (const call of reload.fetchLog) {
      if (call.url.startsWith('/api/trusted-devices')) {
        expect(call.body || '').not.toContain(env1.window.localStorage.getItem(clientCrypto.TRUSTED_DEVICE_STORAGE_KEY));
        expect(call.body || '').not.toContain(PASSWORD);
      }
    }
    expect(reload.loader.load('components/vault').getSecretKey()).toBeNull();
    expect(reload.fetchLog.some((f) => f.url === '/api/session/login')).toBe(false);
    expect(reload.$('#vault-password-modal')).toBeNull();
    expect(reload.$('#unlock-vault-button')).toBeNull();
    for (const call of reload.fetchLog) {
      expect(
        call.url === '/api/session' ||
          call.url === '/api/session/activity' ||
          call.url === '/api/vault' ||
          call.url.startsWith('/api/records') ||
          call.url.startsWith('/api/trusted-devices/')
      ).toBe(true);
    }
    expect(reload.fetchLog.some((f) => f.url === '/api/vault' && f.method === 'GET')).toBe(true);
    expect(reload.fetchLog.some((f) => f.url.startsWith('/api/records'))).toBe(true);
  });

  test('reload without a trusted device logs out to login with notice, validates Secret Key and writes trusted device', async () => {
    const db = await accountDb();
    const fixture = await ensureFixtureVault(db, { email: EMAIL, password: PASSWORD });
    const env = await createEnv({ hash: '#/reports/2026', db, auth: true, trustedDevice: false });
    await env.waitFor(() => env.$('#login-form'), { label: 'login after no trusted device', timeout: 8000 });
    expect(env.fetchLog.some((f) => f.method === 'POST' && f.url === '/api/session/logout')).toBe(true);
    expect(env.window.location.hash).toBe('#/login?next=%2Freports%2F2026');
    expect(env.$('#auth-notice').textContent).toContain('Sign in to unlock your data on this device.');
    expect(env.$('#login-secret-key-group')).toBeTruthy();

    const formatted = clientCrypto.formatSecretKey(fixture.secretKey);
    fillLogin(env, EMAIL, PASSWORD, '0'.repeat(32));
    await env.waitFor(() => env.$('#auth-error'), { label: 'wrong secret key error', timeout: 8000 });
    expect(env.$('#auth-error').textContent.trim()).toBe('Incorrect password or Secret Key.');
    expect(env.$('#transaction-edit-modal')).toBeNull();
    expect(env.$('#report-year')).toBeNull();
    expect(env.$('#login-reset-data')).toBeTruthy();
    // A failed unlock logs the browser out; no authenticated session remains.
    expect(env.fetchLog.some((f) => f.method === 'POST' && f.url === '/api/session/logout')).toBe(true);
    const stillAuthed = await env.apiCall('GET', '/api/session');
    expect(stillAuthed.authenticated).toBe(false);

    fillLogin(env, EMAIL, PASSWORD, formatted);
    await env.waitFor(() => env.window.location.hash === '#/reports/2026', { label: 'correct secret key navigates', timeout: 12000 });
    await env.waitFor(() => env.$('#report-year'), { label: 'report rendered', timeout: 8000 });
    const trusted = env.window.localStorage.getItem(clientCrypto.TRUSTED_DEVICE_STORAGE_KEY);
    expect(trusted).toBeTruthy();
    expect(JSON.parse(trusted)).toEqual({
      version: 3,
      deviceId: expect.stringMatching(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/),
      vaultFingerprint: fixture.fingerprint,
    });
    expect(trusted).not.toContain(fixture.secretKey);
    const stored = env.deviceStore.getRecord();
    expect(stored).toBeTruthy();
    expect(stored.vaultFingerprint).toBe(fixture.fingerprint);
    expect(stored.dekKey.algorithm.name).toBe('AES-GCM');
    expect(stored.dekKey.extractable).toBe(false);
  }, 35000);

  test('logout clears decrypted DOM/memory but keeps trusted device; next login needs password only', async () => {
    const db = openDatabase(':memory:');
    const tag = await seedTag(db, 'groceries');
    const tx = await seedTransaction(db, { occurredOn: '2026-03-05', title: 'Secret Title', amountMinor: -1000 });
    await assignTag(db, tx, tag, 'manual');
    await seedRule(db, { tagId: tag, pattern: 'Secret' });
    const email = 'test@example.com';
    const env = await createEnv({ hash: '#/transactions', db });
    await env.waitFor(() => env.$('tr[data-transaction-id="' + tx + '"]'), { label: 'transactions list' });
    expect(env.$('#app').textContent).toContain('Secret Title');
    const trustedBefore = env.window.localStorage.getItem(clientCrypto.TRUSTED_DEVICE_STORAGE_KEY);
    const keyBefore = env.deviceStore.getRecord().dekKey;
    env.click(env.$('#logout-button'));
    await env.waitFor(() => env.$('#login-form'), { label: 'login form after logout', timeout: 8000 });
    expect(env.$('#login-secret-key-group')).toBeTruthy();
    expect(env.$('#login-secret-key-group').classList.contains('d-none')).toBe(true);
    expect(env.$('#login-email').value).toBe(email);
    expect(env.$('#login-remembered-note').classList.contains('d-none')).toBe(false);
    expect(env.window.localStorage.getItem(clientCrypto.TRUSTED_DEVICE_STORAGE_KEY)).toBe(trustedBefore);
    expect(env.window.localStorage.getItem(clientCrypto.REMEMBERED_ACCOUNT_STORAGE_KEY)).toBeTruthy();
    expect(env.deviceStore.getRecord()).toBeTruthy();
    expect(env.deviceStore.getRecord().dekKey).toBe(keyBefore);
    expect(env.$('#app').textContent).not.toContain('Secret Title');
    expect(env.$('tr[data-transaction-id]')).toBeNull();
    expect(await env.loader.load('components/encrypted-store').count()).toBe(0);

    fillLogin(env, email, PASSWORD);
    await env.waitFor(() => env.$('#nav-user-menu'), { label: 'logged in with password only', timeout: 12000 });
    expect(env.loader.load('components/vault').getSecretKey()).toBeNull();
    await env.goto('#/transactions');
    await env.waitFor(() => env.$('tr[data-transaction-id="' + tx + '"]'), { label: 'data shown after re-login' });
    expect(env.$('#vault-password-modal')).toBeNull();
  }, 30000);

  test('stale device marker fingerprint clears marker+key and login asks for the Secret Key', async () => {
    const db = await accountDb();
    await ensureFixtureVault(db, { email: EMAIL, password: PASSWORD });
    const fixture = await fixtureForDb(db);
    const temp = await createEnv({ hash: '#/setup', auth: false });
    await writeFixtureDeviceKey(temp.deviceStore, fixture);
    temp.window.localStorage.setItem(
      clientCrypto.TRUSTED_DEVICE_STORAGE_KEY,
      JSON.stringify({ version: 2, vaultFingerprint: 'f'.repeat(64) })
    );
    const reload = await createEnv({ hash: '#/reports/2026', db, storage: temp.window.localStorage });
    await reload.waitFor(() => reload.$('#login-form'), { label: 'stale device asks login', timeout: 8000 });
    expect(reload.window.localStorage.getItem(clientCrypto.TRUSTED_DEVICE_STORAGE_KEY)).toBeNull();
    expect(reload.window.localStorage.getItem(clientCrypto.REMEMBERED_ACCOUNT_STORAGE_KEY)).toBeNull();
    expect(reload.deviceStore.getRecord()).toBeNull();
    expect(reload.deviceStore.hasKey()).toBe(false);
    expect(reload.$('#auth-notice').textContent).toContain('Sign in to unlock your data on this device.');
    expect(reload.$('#login-secret-key-group')).toBeTruthy();
  }, 30000);

  test('corrupt vault envelope renders the global damage card; reset deletes vault/records, logs out and allows new vault creation', async () => {
    const db = await accountDb();
    const ownerId = db.query('SELECT id FROM users WHERE email = ?').get(EMAIL).id;
    const now = new Date().toISOString();
    db.query(
      `INSERT INTO data_vault (user_id, version, alg, kdf, iterations, salt, iv, ciphertext, created_at, updated_at)
       VALUES (?, 3, 'AES-GCM', '2SKD-PBKDF2-SHA-256+HKDF-SHA-256', 650000, ?, ?, ?, ?, ?)`
    ).run(ownerId, Buffer.alloc(16, 1).toString('base64'), Buffer.alloc(12, 2).toString('base64'), 'AAAA', now, now);
    const env = await createEnv({ hash: '#/reports/2026', db });
    await env.waitFor(() => env.$('#vault-corrupt-card'), { label: 'corrupt card', timeout: 8000 });
    const card = env.$('#vault-corrupt-card');
    expect(card.classList.contains('app-admonition')).toBe(true);
    expect(card.classList.contains('app-admonition--danger')).toBe(true);
    expect(card.textContent).toContain('Encrypted data damaged.');
    expect(env.$('#report-year')).toBeNull();
    expect(env.$('#vault-unsupported-card')).toBeNull();
    const trusted = env.window.localStorage.getItem(clientCrypto.TRUSTED_DEVICE_STORAGE_KEY);
    const corruptRow = db.query('SELECT * FROM data_vault WHERE user_id = ?').get(ownerId);
    const corruptFp = await clientCrypto.vaultFingerprint({
      salt: corruptRow.salt,
      iv: corruptRow.iv,
      ciphertext: corruptRow.ciphertext,
    });
    const corruptFixture = await getFixtureVault(EMAIL, PASSWORD);
    const corruptDeviceId = clientCrypto.generateDeviceId();
    db.query(
      `INSERT OR REPLACE INTO trusted_devices (user_id, device_id, user_agent, created_at, last_seen_at, revoked_at)
       VALUES (?, ?, 'Test Browser', ?, ?, NULL)`
    ).run(ownerId, corruptDeviceId, now, now);
    await env.deviceStore.save(corruptFixture.dekKey, corruptFp, corruptDeviceId, EMAIL);
    expect(env.window.localStorage.getItem(clientCrypto.TRUSTED_DEVICE_STORAGE_KEY)).toBeTruthy();
    expect(env.window.localStorage.getItem(clientCrypto.REMEMBERED_ACCOUNT_STORAGE_KEY)).toBeTruthy();

    env.click(env.$('#reset-vault-button'));
    await env.waitFor(() => env.$('#vault-reset-modal'), { label: 'reset confirmation modal' });
    expect(env.$('#vault-reset-email').value).toBe(EMAIL);
    expect(env.$('#vault-reset-confirm').disabled).toBe(true);
    env.type(env.$('#vault-reset-password'), PASSWORD);
    expect(env.$('#vault-reset-confirm').disabled).toBe(false);
    const api = env.loader.load('api');
    const originalReset = api.vault.reset;
    api.vault.reset = function (payload) {
      const promise = originalReset(payload);
      return new Promise(function (resolve, reject) {
        setTimeout(function () {
          promise.then(resolve, reject);
        }, 40);
      });
    };
    try {
      env.click(env.$('#vault-reset-confirm'));
      expect(env.$('#vault-reset-confirm').disabled).toBe(true);
      expect(env.$('#vault-reset-confirm').querySelector('.spinner-border')).toBeTruthy();
      await env.waitFor(() => env.$('#login-form'), { label: 'back to login after reset', timeout: 8000 });
    } finally {
      api.vault.reset = originalReset;
    }
    const resetCall = env.fetchLog.find((f) => f.method === 'POST' && f.url === '/api/vault/reset');
    expect(resetCall).toBeTruthy();
    expect(JSON.parse(resetCall.body)).toEqual({ email: EMAIL, password: PASSWORD });
    expect(env.fetchLog.some((f) => f.method === 'DELETE' && f.url === '/api/vault')).toBe(false);
    expect(env.window.localStorage.getItem(clientCrypto.TRUSTED_DEVICE_STORAGE_KEY)).toBeNull();
    expect(env.window.localStorage.getItem(clientCrypto.REMEMBERED_ACCOUNT_STORAGE_KEY)).toBeNull();
    expect(env.deviceStore.getRecord()).toBeNull();
    expect(env.$('#auth-notice').textContent).toContain('Encrypted data was deleted. Sign in to create a new vault.');
    expect(env.db.query('SELECT COUNT(*) AS c FROM data_vault').get().c).toBe(0);
    void trusted;

    fillLogin(env, EMAIL, PASSWORD);
    await env.waitFor(() => env.$('#recovery-kit-modal'), { label: 'new vault recovery kit flow', timeout: 15000 });
    expect(env.$('#recovery-kit-secret').textContent).toMatch(/^[0-9a-f]{8}(-[0-9a-f]{8}){3}$/);
  }, 35000);

  test('corrupt-card reset modal keeps open on wrong password and shows the inline error', async () => {
    const db = await accountDb();
    const ownerId = db.query('SELECT id FROM users WHERE email = ?').get(EMAIL).id;
    const now = new Date().toISOString();
    db.query(
      `INSERT INTO data_vault (user_id, version, alg, kdf, iterations, salt, iv, ciphertext, created_at, updated_at)
       VALUES (?, 3, 'AES-GCM', '2SKD-PBKDF2-SHA-256+HKDF-SHA-256', 650000, ?, ?, ?, ?, ?)`
    ).run(ownerId, Buffer.alloc(16, 1).toString('base64'), Buffer.alloc(12, 2).toString('base64'), 'AAAA', now, now);
    const env = await createEnv({ hash: '#/reports/2026', db });
    await env.waitFor(() => env.$('#vault-corrupt-card'), { label: 'corrupt card', timeout: 8000 });
    env.click(env.$('#reset-vault-button'));
    await env.waitFor(() => env.$('#vault-reset-modal'), { label: 'reset modal' });
    expect(env.$('#vault-reset-email').value).toBe(EMAIL);
    env.type(env.$('#vault-reset-password'), 'wrong-passphrase-2026');
    env.click(env.$('#vault-reset-confirm'));
    await env.waitFor(
      () => env.$('#vault-reset-error').textContent.includes('Invalid email or password'),
      { label: 'reset modal error' }
    );
    expect(env.$('#vault-reset-modal')).toBeTruthy();
    expect(env.$('#vault-reset-confirm').disabled).toBe(false);
    expect(env.db.query('SELECT COUNT(*) AS c FROM data_vault').get().c).toBe(1);
  }, 30000);

  test('tampered encrypted record renders the corrupt card with reset only', async () => {
    const db = openDatabase(':memory:');
    const fixture = await ensureFixtureVault(db, { email: 'test@example.com', password: PASSWORD });
    const tx = await seedTransaction(db, { title: 'Tampered' });
    const row = db.query('SELECT * FROM encrypted_records WHERE id = ?').get(tx);
    const bytes = clientCrypto.base64ToBytes(row.ciphertext);
    bytes[0] ^= 0xff;
    db.query('UPDATE encrypted_records SET ciphertext = ? WHERE id = ?').run(clientCrypto.bytesToBase64(bytes), tx);
    const env = await createEnv({ hash: '#/reports/2026', db });
    await env.waitFor(() => env.$('#vault-corrupt-card'), { label: 'corrupt card for tampered record', timeout: 8000 });
    expect(env.$('#reset-vault-button')).toBeTruthy();
    expect(env.$('#monthly-bar')).toBeNull();
    expect(env.$('#vault-unsupported-card')).toBeNull();
    void fixture;
  });

  test('failed login decryption shows reset link; modal validates email/password then deletes data', async () => {
    const db = await accountDb();
    await ensureFixtureVault(db, { email: EMAIL, password: PASSWORD });
    const env = await createEnv({ hash: '#/login', db, auth: false });
    await env.waitFor(() => env.$('#login-form'), { label: 'login form' });
    expect(env.$('#login-secret-key')).toBeTruthy();
    fillLogin(env, EMAIL, PASSWORD, '1'.repeat(32));
    await env.waitFor(() => env.$('#auth-error'), { label: 'decryption error', timeout: 8000 });
    expect(env.$('#auth-error').textContent.trim()).toBe('Incorrect password or Secret Key.');
    const link = await env.waitFor(() => env.$('#login-reset-data'), { label: 'reset link visible' });
    expect(link.textContent.trim()).toBe('Lost your Secret Key? Delete encrypted data');
    env.click(link);
    await env.waitFor(() => env.$('#vault-reset-modal'), { label: 'reset modal from login' });
    expect(env.$('#vault-reset-email').value).toBe(EMAIL);
    expect(env.$('#vault-reset-confirm').disabled).toBe(true);
    env.type(env.$('#vault-reset-password'), 'wrong-passphrase-2026');
    expect(env.$('#vault-reset-confirm').disabled).toBe(false);
    env.click(env.$('#vault-reset-confirm'));
    await env.waitFor(
      () => env.$('#vault-reset-error').textContent.includes('Invalid email or password'),
      { label: 'wrong reset password error' }
    );
    expect(env.$('#vault-reset-modal')).toBeTruthy();
    expect(env.db.query('SELECT COUNT(*) AS c FROM data_vault').get().c).toBe(1);
    env.type(env.$('#vault-reset-password'), PASSWORD);
    env.click(env.$('#vault-reset-confirm'));
    await env.waitFor(
      () => env.$('#auth-notice') && env.$('#auth-notice').textContent.includes('Encrypted data was deleted.'),
      { label: 'reset notice', timeout: 8000 }
    );
    const resetCalls = env.fetchLog.filter((f) => f.method === 'POST' && f.url === '/api/vault/reset');
    expect(resetCalls.length).toBeGreaterThanOrEqual(2);
    expect(JSON.parse(resetCalls[resetCalls.length - 1].body)).toEqual({
      email: EMAIL,
      password: PASSWORD,
    });
    expect(env.fetchLog.some((f) => f.method === 'DELETE' && f.url === '/api/vault')).toBe(false);
    expect(env.db.query('SELECT COUNT(*) AS c FROM data_vault').get().c).toBe(0);
    expect(env.db.query('SELECT COUNT(*) AS c FROM encrypted_records').get().c).toBe(0);
    expect(env.window.localStorage.getItem(clientCrypto.TRUSTED_DEVICE_STORAGE_KEY)).toBeNull();
  }, 30000);

  test('boot with forgotten-session cookie removes trusted device, shows forgotten notice and Secret Key login', async () => {
    const db = openDatabase(':memory:');
    const tx = await seedTransaction(db, { occurredOn: '2026-03-05', title: 'Secret Boot Data', amountMinor: -1000 });
    const env1 = await createEnv({ hash: '#/transactions', db });
    await env1.waitFor(() => env1.$('tr[data-transaction-id="' + tx + '"]'), { label: 'first env row' });
    expect(env1.window.localStorage.getItem(clientCrypto.TRUSTED_DEVICE_STORAGE_KEY)).toBeTruthy();
    const now = new Date().toISOString();
    db.query('UPDATE sessions SET revoked_at = ?, revoked_forget = 1 WHERE id = ?').run(now, env1.auth.sessionId);

    const env2 = await createEnv({
      hash: '#/reports/2026',
      db,
      auth: false,
      storage: env1.window.localStorage,
      sessionToken: env1.auth.token,
    });
    await env2.waitFor(() => env2.$('#login-form'), { label: 'forgotten boot redirects to login', timeout: 8000 });
    expect(env2.window.location.hash).toBe('#/login?next=%2Freports%2F2026');
    expect(env2.$('#auth-notice').textContent).toBe(
      'This device was forgotten by another session. Sign in with your recovery kit.'
    );
    expect(env2.window.localStorage.getItem(clientCrypto.TRUSTED_DEVICE_STORAGE_KEY)).toBeNull();
    expect(env2.window.localStorage.getItem(clientCrypto.REMEMBERED_ACCOUNT_STORAGE_KEY)).toBeNull();
    expect(env2.deviceStore.getRecord()).toBeNull();
    expect(env2.$('#login-email').value).toBe('');
    expect(env2.$('#login-secret-key-group').classList.contains('d-none')).toBe(false);
    expect(env2.$('#report-year')).toBeNull();
    expect(env2.$('#app').textContent).not.toContain('Secret Boot Data');
  }, 30000);

  test('window focus watcher notices forgotten session: clears trusted device/memory/store and redirects with notice', async () => {
    const db = openDatabase(':memory:');
    const tx = await seedTransaction(db, { occurredOn: '2026-03-05', title: 'Watched Secret', amountMinor: -1000 });
    const env = await createEnv({ hash: '#/transactions', db });
    await env.waitFor(() => env.$('tr[data-transaction-id="' + tx + '"]'), { label: 'transactions row' });
    const key = clientCrypto.TRUSTED_DEVICE_STORAGE_KEY;
    expect(env.window.localStorage.getItem(key)).toBeTruthy();
    const now = new Date().toISOString();
    db.query('UPDATE sessions SET revoked_at = ?, revoked_forget = 1 WHERE id = ?').run(now, env.auth.sessionId);
    const callsBefore = env.fetchLog.length;
    env.window.dispatchEvent(new env.window.Event('focus'));
    await env.waitFor(() => env.$('#login-form'), { label: 'focus forgotten redirects login', timeout: 8000 });
    expect(env.fetchLog.slice(callsBefore).some((f) => f.method === 'GET' && f.url === '/api/session')).toBe(true);
    expect(env.window.location.hash).toBe('#/login?next=%2Ftransactions');
    expect(env.$('#auth-notice').textContent).toBe(
      'This device was forgotten by another session. Sign in with your recovery kit.'
    );
    expect(env.window.localStorage.getItem(key)).toBeNull();
    expect(env.window.localStorage.getItem(clientCrypto.REMEMBERED_ACCOUNT_STORAGE_KEY)).toBeNull();
    expect(env.deviceStore.getRecord()).toBeNull();
    expect(env.$('#login-email').value).toBe('');
    expect(env.$('#login-secret-key-group').classList.contains('d-none')).toBe(false);
    expect(env.$('#app').textContent).not.toContain('Watched Secret');
    expect(await env.loader.load('components/encrypted-store').count()).toBe(0);
  }, 30000);

  test('401 SESSION_FORGOTTEN from an app API call removes trusted device and redirects with forgotten notice', async () => {
    const db = openDatabase(':memory:');
    const tx = await seedTransaction(db, { occurredOn: '2026-03-05', title: 'API Secret', amountMinor: -1000 });
    const env = await createEnv({ hash: '#/transactions', db });
    await env.waitFor(() => env.$('tr[data-transaction-id="' + tx + '"]'), { label: 'transactions row' });
    const key = clientCrypto.TRUSTED_DEVICE_STORAGE_KEY;
    const now = new Date().toISOString();
    db.query('UPDATE sessions SET revoked_at = ?, revoked_forget = 1 WHERE id = ?').run(now, env.auth.sessionId);
    await env.goto('#/settings');
    await env.waitFor(() => env.$('#login-form'), { label: 'forgotten API redirects login', timeout: 8000 });
    expect(env.$('#auth-notice').textContent).toBe(
      'This device was forgotten by another session. Sign in with your recovery kit.'
    );
    expect(env.window.localStorage.getItem(key)).toBeNull();
    expect(env.window.localStorage.getItem(clientCrypto.REMEMBERED_ACCOUNT_STORAGE_KEY)).toBeNull();
    expect(env.deviceStore.getRecord()).toBeNull();
    expect(env.$('#login-email').value).toBe('');
    expect(env.$('#login-secret-key-group').classList.contains('d-none')).toBe(false);
    expect(env.$('#settings-view')).toBeNull();
    expect(env.$('#app').textContent).not.toContain('API Secret');
  }, 30000);

  test('window focus watcher notices plain remote sign out: logs out but keeps trusted device and shows ended notice', async () => {
    const db = openDatabase(':memory:');
    const tx = await seedTransaction(db, { occurredOn: '2026-03-05', title: 'Ended Secret', amountMinor: -1000 });
    const env = await createEnv({ hash: '#/transactions', db });
    await env.waitFor(() => env.$('tr[data-transaction-id="' + tx + '"]'), { label: 'transactions row' });
    const key = clientCrypto.TRUSTED_DEVICE_STORAGE_KEY;
    const trustedBefore = env.window.localStorage.getItem(key);
    expect(trustedBefore).toBeTruthy();
    db.query('DELETE FROM sessions WHERE id = ?').run(env.auth.sessionId);
    const callsBefore = env.fetchLog.length;
    env.window.dispatchEvent(new env.window.Event('focus'));
    await env.waitFor(() => env.$('#login-form'), { label: 'focus ended redirects login', timeout: 8000 });
    expect(env.fetchLog.slice(callsBefore).some((f) => f.method === 'GET' && f.url === '/api/session')).toBe(true);
    expect(env.window.location.hash).toBe('#/login?next=%2Ftransactions');
    expect(env.$('#auth-notice').textContent).toBe('Your session ended. Please sign in again.');
    expect(env.window.localStorage.getItem(key)).toBe(trustedBefore);
    expect(env.window.localStorage.getItem(clientCrypto.REMEMBERED_ACCOUNT_STORAGE_KEY)).toBeTruthy();
    expect(env.$('#login-email').value).toBe(env.email);
    expect(env.$('#login-secret-key-group').classList.contains('d-none')).toBe(true);
    expect(env.$('#app').textContent).not.toContain('Ended Secret');
  }, 30000);

  test('logout stops the session watcher so focus causes no further GET /api/session', async () => {
    const env = await createEnv({ hash: '#/transactions' });
    await env.waitFor(() => env.$('#nav-user-menu'), { label: 'app loaded' });
    env.click(env.$('#logout-button'));
    await env.waitFor(() => env.$('#login-form'), { label: 'login after logout' });
    await sleep(20);
    const callsBefore = env.fetchLog.length;
    env.window.dispatchEvent(new env.window.Event('focus'));
    env.document.dispatchEvent(new env.window.Event('visibilitychange'));
    await sleep(100);
    expect(env.fetchLog.slice(callsBefore).filter((f) => f.url === '/api/session').length).toBe(0);
  }, 20000);

  test('newer unsupported vault envelope or record renders the unsupported card with no delete action', async () => {
    const db = await accountDb();
    const ownerId = db.query('SELECT id FROM users WHERE email = ?').get(EMAIL).id;
    const now = new Date().toISOString();
    db.query(
      `INSERT INTO data_vault (user_id, version, alg, kdf, iterations, salt, iv, ciphertext, created_at, updated_at)
       VALUES (?, 4, 'AES-GCM', '2SKD-PBKDF2-SHA-256+HKDF-SHA-256', 650000, ?, ?, ?, ?, ?)`
    ).run(
      ownerId,
      Buffer.alloc(16, 1).toString('base64'),
      Buffer.alloc(12, 2).toString('base64'),
      Buffer.alloc(48, 3).toString('base64'),
      now,
      now
    );
    const env = await createEnv({ hash: '#/reports/2026', db });
    await env.waitFor(() => env.$('#vault-unsupported-card'), { label: 'unsupported vault card', timeout: 8000 });
    const card = env.$('#vault-unsupported-card');
    expect(card.classList.contains('app-admonition--danger')).toBe(true);
    expect(card.textContent).toContain('Newer encrypted data format.');
    expect(card.textContent).toContain('created by a newer version');
    expect(env.$('#reset-vault-button')).toBeNull();
    expect(env.$('#report-year')).toBeNull();
    expect(env.fetchLog.some((f) => f.method === 'DELETE')).toBe(false);
    expect(env.db.query('SELECT version FROM data_vault WHERE user_id = ?').get(ownerId).version).toBe(4);

    const db2 = openDatabase(':memory:');
    const fixture = await ensureFixtureVault(db2, { email: 'test@example.com', password: PASSWORD });
    const id = clientCrypto.generateRecordId();
    const envelope = await clientCrypto.encryptRecord(
      id,
      { v: 3, kind: 'tag', name: 'Future', color: '#198754', createdAt: now },
      fixture.dekKey
    );
    const db2Owner = db2.query('SELECT id FROM users ORDER BY id LIMIT 1').get().id;
    db2.query(
      'INSERT INTO encrypted_records (user_id, id, iv, ciphertext, updated_at) VALUES (?, ?, ?, ?, ?)'
    ).run(db2Owner, id, envelope.iv, envelope.ciphertext, now);
    const env2 = await createEnv({ hash: '#/privacy', db: db2 });
    await env2.waitFor(() => env2.$('#vault-unsupported-card'), { label: 'unsupported record card', timeout: 8000 });
    expect(env2.$('#reset-vault-button')).toBeNull();
    expect(env2.fetchLog.some((f) => f.method === 'DELETE')).toBe(false);
    expect(db2.query('SELECT COUNT(*) AS c FROM encrypted_records WHERE id = ?').get(id).c).toBe(1);
  }, 30000);


describe('022 trusted-device key storage — browser acceptance', () => {
  test('reload with marker but missing device key clears marker, logs out with notice and shows Secret Key login', async () => {
    const db = openDatabase(':memory:');
    const tx = await seedTransaction(db, { occurredOn: '2026-03-05', title: 'Missing Key Data', amountMinor: -1000 });
    const env1 = await createEnv({ hash: '#/transactions', db });
    await env1.waitFor(() => env1.$('tr[data-transaction-id="' + tx + '"]'), { label: 'first env data' });
    expect(env1.deviceStore.getRecord()).toBeTruthy();
    expect(env1.window.localStorage.getItem(clientCrypto.TRUSTED_DEVICE_STORAGE_KEY)).toBeTruthy();
    env1.deviceStore.deleteKey();

    const reload = await createEnv({
      hash: '#/reports/2026',
      db,
      storage: env1.window.localStorage,
    });
    await reload.waitFor(() => reload.$('#login-form'), { label: 'login after missing key', timeout: 8000 });
    expect(reload.window.localStorage.getItem(clientCrypto.TRUSTED_DEVICE_STORAGE_KEY)).toBeNull();
    expect(reload.window.localStorage.getItem(clientCrypto.REMEMBERED_ACCOUNT_STORAGE_KEY)).toBeNull();
    expect(reload.$('#login-email').value).toBe('');
    expect(reload.$('#login-secret-key-group').classList.contains('d-none')).toBe(false);
    expect(reload.deviceStore.getRecord()).toBeNull();
    expect(reload.fetchLog.some((f) => f.method === 'POST' && f.url === '/api/session/logout')).toBe(true);
    expect(reload.$('#auth-notice').textContent).toContain('Sign in to unlock your data on this device.');
    expect(reload.$('#login-secret-key-group')).toBeTruthy();
    expect(reload.$('#login-secret-key')).toBeTruthy();
    expect(reload.$('#report-year')).toBeNull();
  }, 30000);

  test('legacy v1 record is untrusted on boot: cleared, no auto-unlock and fresh Secret Key login required', async () => {
    const db = await accountDb();
    const fixture = await ensureFixtureVault(db, { email: EMAIL, password: PASSWORD });
    const temp = await createEnv({ hash: '#/setup', auth: false });
    writeLegacyTrustedDevice(temp.window.localStorage, fixture);
    expect(temp.window.localStorage.getItem(clientCrypto.LEGACY_TRUSTED_DEVICE_STORAGE_KEY)).toBeTruthy();

    const env = await createEnv({
      hash: '#/reports/2026',
      db,
      storage: temp.window.localStorage,
      trustedDevice: false,
    });
    await env.waitFor(() => env.$('#login-form'), { label: 'legacy v1 asks login', timeout: 8000 });
    expect(env.$('#report-year')).toBeNull();
    expect(env.window.localStorage.getItem(clientCrypto.LEGACY_TRUSTED_DEVICE_STORAGE_KEY)).toBeNull();
    expect(env.window.localStorage.getItem(clientCrypto.TRUSTED_DEVICE_STORAGE_KEY)).toBeNull();
    expect(env.deviceStore.getRecord()).toBeNull();
    expect(env.$('#auth-notice').textContent).toContain('Sign in to unlock your data on this device.');
    expect(env.$('#login-secret-key-group').classList.contains('d-none')).toBe(false);
    expect(env.loader.load('components/vault').getSecretKey()).toBeNull();
  }, 30000);

  test('local persistence failure during setup does not call registration or mark the browser trusted; retry succeeds', async () => {
    const db = openDatabase(':memory:');
    const invite = createInvite(db, { email: EMAIL });
    const env = await createEnv({
      hash: `#/join?code=${encodeURIComponent(invite.token)}&email=${encodeURIComponent(EMAIL)}`,
      db,
      auth: false,
    });
    fillSetup(env, EMAIL, PASSWORD);
    env.click(env.$('#setup-submit'));
    await env.waitFor(() => env.$('#recovery-kit-modal'), { label: 'recovery kit modal', timeout: 12000 });
    env.click(env.$('#recovery-kit-download'));
    await env.waitFor(() => env.$('#recovery-kit-confirm').disabled === false, { label: 'Continue enabled' });
    env.deviceStore.setFailSave(true);
    env.click(env.$('#recovery-kit-confirm'));
    await env.waitFor(
      () => env.$('#recovery-kit-error').textContent.includes('Could not save this device key'),
      { label: 'local save error' }
    );
    expect(env.$('#recovery-kit-modal')).toBeTruthy();
    expect(env.fetchLog.some((f) => f.method === 'POST' && f.url === '/api/trusted-devices')).toBe(false);
    expect(env.window.localStorage.getItem(clientCrypto.TRUSTED_DEVICE_STORAGE_KEY)).toBeNull();
    expect(env.deviceStore.getRecord()).toBeNull();
    expect(env.db.query('SELECT COUNT(*) AS c FROM trusted_devices').get().c).toBe(0);

    env.deviceStore.setFailSave(false);
    env.click(env.$('#recovery-kit-confirm'));
    await env.waitFor(() => env.$('#nav-user-menu'), { label: 'setup completes after retry', timeout: 12000 });
    expect(env.fetchLog.some((f) => f.method === 'POST' && f.url === '/api/trusted-devices')).toBe(true);
    expect(env.window.localStorage.getItem(clientCrypto.TRUSTED_DEVICE_STORAGE_KEY)).toBeTruthy();
    expect(env.deviceStore.getRecord()).toBeTruthy();
    expect(env.db.query('SELECT COUNT(*) AS c FROM trusted_devices').get().c).toBe(1);
  }, 30000);

  test('revoked registry status clears local key and requires fresh unlock on reload', async () => {
    const db = openDatabase(':memory:');
    const tx = await seedTransaction(db, { occurredOn: '2026-03-05', title: 'Revoked Data', amountMinor: -1000 });
    const env1 = await createEnv({ hash: '#/transactions', db });
    await env1.waitFor(() => env1.$('tr[data-transaction-id="' + tx + '"]'), { label: 'first env row' });
    const marker = JSON.parse(env1.window.localStorage.getItem(clientCrypto.TRUSTED_DEVICE_STORAGE_KEY));
    db.query('UPDATE trusted_devices SET revoked_at = ? WHERE device_id = ?').run(
      new Date().toISOString(),
      marker.deviceId
    );

    const reload = await createEnv({
      hash: '#/reports/2026',
      db,
      storage: env1.window.localStorage,
    });
    await reload.waitFor(() => reload.$('#login-form'), { label: 'revoked status asks login', timeout: 8000 });
    expect(reload.window.localStorage.getItem(clientCrypto.TRUSTED_DEVICE_STORAGE_KEY)).toBeNull();
    expect(reload.window.localStorage.getItem(clientCrypto.REMEMBERED_ACCOUNT_STORAGE_KEY)).toBeNull();
    expect(reload.deviceStore.getRecord()).toBeNull();
    expect(reload.$('#auth-notice').textContent).toContain('Sign in to unlock your data on this device.');
    expect(reload.$('#login-secret-key-group').classList.contains('d-none')).toBe(false);
    expect(reload.$('#report-year')).toBeNull();
  }, 30000);

  test('forgotten session on visibility change clears local key and shows forgotten notice', async () => {
    const db = openDatabase(':memory:');
    const tx = await seedTransaction(db, { occurredOn: '2026-03-05', title: 'Hidden Data', amountMinor: -1000 });
    const env = await createEnv({ hash: '#/transactions', db });
    await env.waitFor(() => env.$('tr[data-transaction-id="' + tx + '"]'), { label: 'transaction row' });
    const key = clientCrypto.TRUSTED_DEVICE_STORAGE_KEY;
    expect(env.window.localStorage.getItem(key)).toBeTruthy();
    db.query('UPDATE sessions SET revoked_at = ?, revoked_forget = 1 WHERE id = ?').run(
      new Date().toISOString(),
      env.auth.sessionId
    );
    Object.defineProperty(env.document, 'visibilityState', { value: 'visible', configurable: true });
    env.document.dispatchEvent(new env.window.Event('visibilitychange'));
    await env.waitFor(() => env.$('#login-form'), { label: 'Visibility forgotten redirects login', timeout: 8000 });
    expect(env.$('#auth-notice').textContent).toBe(
      'This device was forgotten by another session. Sign in with your recovery kit.'
    );
    expect(env.window.localStorage.getItem(key)).toBeNull();
    expect(env.window.localStorage.getItem(clientCrypto.REMEMBERED_ACCOUNT_STORAGE_KEY)).toBeNull();
    expect(env.deviceStore.getRecord()).toBeNull();
    expect(env.$('#login-secret-key-group').classList.contains('d-none')).toBe(false);
  }, 30000);

  test('forgotten session local cleanup failure blocks key reuse and shows retry notice', async () => {
    const db = openDatabase(':memory:');
    const tx = await seedTransaction(db, { occurredOn: '2026-03-05', title: 'Stuck Data', amountMinor: -1000 });
    const env = await createEnv({ hash: '#/transactions', db });
    await env.waitFor(() => env.$('tr[data-transaction-id="' + tx + '"]'), { label: 'transaction row' });
    const key = clientCrypto.TRUSTED_DEVICE_STORAGE_KEY;
    env.deviceStore.setFailClear(true);
    db.query('UPDATE sessions SET revoked_at = ?, revoked_forget = 1 WHERE id = ?').run(
      new Date().toISOString(),
      env.auth.sessionId
    );
    env.window.dispatchEvent(new env.window.Event('focus'));
    await env.waitFor(() => env.$('#login-form'), { label: 'cleanup failure login', timeout: 8000 });
    const notice = await env.waitFor(() => env.$('#auth-notice'), { label: 'cleanup failure notice' });
    expect(notice.textContent).toContain('local cleanup could not be confirmed');
    expect(env.$('#auth-notice-retry')).toBeTruthy();
    expect(env.window.localStorage.getItem(key)).toBeTruthy();

    // Stored-key unlock remains blocked even when the old marker/key could not be deleted.
    env.type(env.$('#login-password'), PASSWORD);
    env.click(env.$('#login-submit'));
    await env.waitFor(
      () => env.$('#login-form') && env.$('#auth-notice') &&
        env.$('#auth-notice').textContent.includes('local cleanup could not be confirmed'),
      { label: 'blocked stored-key login', timeout: 8000 }
    );
    expect(await env.loader.load('components/encrypted-store').count()).toBe(0);

    env.deviceStore.setFailClear(false);
    env.click(env.$('#auth-notice-retry'));
    await env.waitFor(
      () => env.window.localStorage.getItem(key) === null && env.deviceStore.getRecord() === null,
      { label: 'retry cleanup removes key' }
    );
    await env.waitFor(
      () => env.$('#auth-notice') && env.$('#auth-notice').textContent.includes('Local cleanup completed.'),
      { label: 'cleanup completed' }
    );
  }, 30000);

  test('legacy v2 marker is untrusted on boot: cleared, no auto-unlock and fresh Secret Key login required', async () => {
    const db = await accountDb();
    const fixture = await ensureFixtureVault(db, { email: EMAIL, password: PASSWORD });
    const temp = await createEnv({ hash: '#/setup', auth: false });
    await writeFixtureDeviceKey(temp.deviceStore, fixture);
    temp.window.localStorage.setItem(
      clientCrypto.LEGACY_TRUSTED_DEVICE_V2_STORAGE_KEY,
      JSON.stringify({ version: 2, vaultFingerprint: fixture.fingerprint })
    );
    temp.window.localStorage.removeItem(clientCrypto.TRUSTED_DEVICE_STORAGE_KEY);

    const env = await createEnv({
      hash: '#/reports/2026',
      db,
      storage: temp.window.localStorage,
      trustedDevice: false,
    });
    await env.waitFor(() => env.$('#login-form'), { label: 'legacy v2 asks login', timeout: 8000 });
    expect(env.window.localStorage.getItem(clientCrypto.LEGACY_TRUSTED_DEVICE_V2_STORAGE_KEY)).toBeNull();
    expect(env.window.localStorage.getItem(clientCrypto.TRUSTED_DEVICE_STORAGE_KEY)).toBeNull();
    expect(env.deviceStore.getRecord()).toBeNull();
    expect(env.$('#login-secret-key-group').classList.contains('d-none')).toBe(false);
  }, 30000);

  test('legacy v1 record with wrong fingerprint is deleted and login requires the Secret Key', async () => {
    const db = await accountDb();
    const fixture = await ensureFixtureVault(db, { email: EMAIL, password: PASSWORD });
    const temp = await createEnv({ hash: '#/setup', auth: false });
    const stale = Object.assign({}, fixture.legacyTrustedDevice, { vaultFingerprint: 'f'.repeat(64) });
    temp.window.localStorage.setItem(
      clientCrypto.LEGACY_TRUSTED_DEVICE_STORAGE_KEY,
      JSON.stringify(stale)
    );

    const env = await createEnv({
      hash: '#/reports/2026',
      db,
      storage: temp.window.localStorage,
      trustedDevice: false,
    });
    await env.waitFor(() => env.$('#login-form'), { label: 'stale v1 asks login', timeout: 8000 });
    expect(env.window.localStorage.getItem(clientCrypto.LEGACY_TRUSTED_DEVICE_STORAGE_KEY)).toBeNull();
    expect(env.window.localStorage.getItem(clientCrypto.TRUSTED_DEVICE_STORAGE_KEY)).toBeNull();
    expect(env.deviceStore.getRecord()).toBeNull();
    expect(env.$('#auth-notice').textContent).toContain('Sign in to unlock your data on this device.');
    expect(env.$('#login-secret-key-group')).toBeTruthy();
  }, 30000);

  test('legacy v1 record is deleted when the device store is unavailable and login requires the Secret Key', async () => {
    const db = await accountDb();
    const fixture = await ensureFixtureVault(db, { email: EMAIL, password: PASSWORD });
    const temp = await createEnv({ hash: '#/setup', auth: false });
    writeLegacyTrustedDevice(temp.window.localStorage, fixture);

    const env = await createEnv({
      hash: '#/reports/2026',
      db,
      storage: temp.window.localStorage,
      trustedDevice: false,
      deviceStoreSupported: false,
    });
    await env.waitFor(() => env.$('#login-form'), { label: 'unsupported IDB v1 asks login', timeout: 8000 });
    expect(env.window.localStorage.getItem(clientCrypto.LEGACY_TRUSTED_DEVICE_STORAGE_KEY)).toBeNull();
    expect(env.window.localStorage.getItem(clientCrypto.TRUSTED_DEVICE_STORAGE_KEY)).toBeNull();
    expect(env.deviceStore.getRecord()).toBeNull();
    expect(env.$('#login-secret-key-group')).toBeTruthy();
  }, 30000);

  test('unsupported device store disables remember-device UI; setup and login still work without remembering', async () => {
    const db = openDatabase(':memory:');
    const invite = createInvite(db, { email: EMAIL });
    const setupEnv = await createEnv({
      hash: `#/join?code=${encodeURIComponent(invite.token)}&email=${encodeURIComponent(EMAIL)}`,
      db,
      auth: false,
      deviceStoreSupported: false,
    });
    fillSetup(setupEnv, EMAIL, PASSWORD);
    setupEnv.click(setupEnv.$('#setup-submit'));
    await setupEnv.waitFor(() => setupEnv.$('#recovery-kit-modal'), { label: 'recovery kit modal', timeout: 12000 });
    const remember = setupEnv.$('#recovery-kit-remember');
    expect(remember.disabled).toBe(true);
    expect(remember.checked).toBe(false);
    const hint = setupEnv.$('#recovery-kit-remember-unavailable');
    expect(hint).toBeTruthy();
    expect(hint.textContent.trim()).toBe('Remembering this device is not available in this browser.');
    setupEnv.click(setupEnv.$('#recovery-kit-download'));
    await setupEnv.waitFor(() => setupEnv.$('#recovery-kit-confirm').disabled === false, { label: 'continue enabled' });
    setupEnv.click(setupEnv.$('#recovery-kit-confirm'));
    await setupEnv.waitFor(() => setupEnv.$('#nav-user-menu'), { label: 'setup completes unsupported', timeout: 12000 });
    expect(setupEnv.window.localStorage.getItem(clientCrypto.TRUSTED_DEVICE_STORAGE_KEY)).toBeNull();
    expect(setupEnv.deviceStore.getRecord()).toBeNull();
    expect(setupEnv.loader.load('components/vault').getSecretKey()).toBeTruthy();

    const loginDb = await (async () => {
      const d = openDatabase(':memory:');
      seedUser(d, { email: EMAIL, passwordHash: await hashPassword(PASSWORD) });
      await ensureFixtureVault(d, { email: EMAIL, password: PASSWORD });
      return d;
    })();
    const loginEnv = await createEnv({
      hash: '#/login',
      db: loginDb,
      auth: false,
      deviceStoreSupported: false,
    });
    await loginEnv.waitFor(() => loginEnv.$('#login-form'), { label: 'login form unsupported' });
    const loginRemember = loginEnv.$('#login-remember-device');
    expect(loginRemember.disabled).toBe(true);
    expect(loginRemember.checked).toBe(false);
    const loginHint = loginEnv.$('#login-remember-device-unavailable');
    expect(loginHint).toBeTruthy();
    expect(loginHint.textContent.trim()).toBe('Remembering this device is not available in this browser.');
    const fixture = await fixtureForDb(loginDb);
    fillLogin(loginEnv, EMAIL, PASSWORD, clientCrypto.formatSecretKey(fixture.secretKey));
    await loginEnv.waitFor(() => loginEnv.$('#nav-user-menu'), { label: 'login works unsupported', timeout: 12000 });
    expect(loginEnv.window.localStorage.getItem(clientCrypto.TRUSTED_DEVICE_STORAGE_KEY)).toBeNull();
    expect(loginEnv.deviceStore.getRecord()).toBeNull();
    await loginEnv.goto('#/settings/security');
    await loginEnv.waitFor(() => loginEnv.$('#sessions-table tr[data-current="true"]'), { label: 'settings unsupported' });
    expect(loginEnv.$('#trusted-devices-table tr[data-device-id]')).toBeNull();
    expect(loginEnv.$('#trusted-devices-table').textContent).toContain('No trusted devices.');
    expect(loginEnv.$('#device-status').textContent).toContain('This browser is not remembered.');
  }, 40000);
});
});
