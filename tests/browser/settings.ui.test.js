import { describe, expect, test } from 'bun:test';
import { openDatabase } from '../../src/server/db/index.js';
import { createSession, hashPassword } from '../../src/server/services/auth.js';
import { seedUser } from '../helpers/auth.js';
import { createEnv, sleep } from './env.js';
import { FIXTURE_PASSWORD, clientCrypto, seedTransaction } from './fixtures.js';
import { ensureFixtureVault } from './crypto-fixtures.js';

const EMAIL = 'test@example.com';
const PASSWORD = FIXTURE_PASSWORD;

function toastTexts(env) {
  return env.$$('.toast-body').map((el) => el.textContent.trim());
}

async function sessionDb() {
  const db = openDatabase(':memory:');
  const passwordHash = await hashPassword(PASSWORD);
  seedUser(db, { email: EMAIL, passwordHash });
  await seedTransaction(db, { occurredOn: '2026-03-01', title: 'Settings Data', amountMinor: -1000 });
  return db;
}

describe('011 Settings view — account menu, sessions & device controls', () => {
  test('account dropdown has Settings above Log out; clicking navigates to #/settings with title Settings and 6 sidebar links', async () => {
    const env = await createEnv({ hash: '#/transactions' });
    await env.waitFor(() => env.$('#nav-user-menu'), { label: 'account menu' });
    const items = env.$$('#app-topbar .dropdown-menu .dropdown-item').map((el) => el.id);
    expect(items).toEqual(['nav-settings-link', 'logout-button']);
    expect(env.$('#app-topbar #nav-whats-new')).toBeTruthy();
    expect(env.$('#app-topbar #nav-whats-new-version')).toBeNull();
    expect(env.$('#nav-whats-new').closest('#nav-footer-links')).toBeTruthy();
    expect(env.$('#nav-whats-new').closest('#app-topbar .dropdown-menu')).toBeTruthy();
    expect(env.$('#nav-settings-link').textContent.trim()).toBe('Settings');
    expect(env.$$('#app-nav a.app-nav-link').length).toBe(6);
    env.click(env.$('#nav-settings-link'));
    await env.waitFor(() => env.window.location.hash === '#/settings', { label: 'settings hash' });
    await env.waitFor(() => env.$('#settings-view'), { label: 'settings view' });
    await env.waitFor(() => env.$('#app-topbar-title').textContent.trim() === 'Settings', {
      label: 'settings title',
    });
    expect(env.$$('#app-nav a.app-nav-link').length).toBe(6);
    expect(env.$$('#app-nav a.app-nav-link.active').length).toBe(0);
    expect(Array.from(env.$('#settings-view').children).map((el) => el.id)).toEqual([
      'settings-alert',
      'settings-layout',
      'settings-modals',
    ]);
    expect(Array.from(env.$('#settings-layout').children).map((el) => el.id)).toEqual([
      'settings-subnav',
      'settings-sections',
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
    ).toEqual(['sessions-card', 'passkeys-card', 'password-card']);
  });

  test('renders two active sessions with user agents, current badge, formatted dates and no token hashes', async () => {
    const db = await sessionDb();
    const other = createSession(db, 1, 'Mozilla/5.0 Other Browser');
    const env = await createEnv({ hash: '#/settings/security', db });
    await env.waitFor(() => env.$$('#sessions-table tr[data-session-id]').length === 2, {
      label: 'two session rows',
      timeout: 5000,
    });
    const rows = env.$$('#sessions-table tr[data-session-id]');
    expect(rows).toHaveLength(2);
    const currentRow = rows.find((row) => row.getAttribute('data-current') === 'true');
    const otherRow = rows.find((row) => row.getAttribute('data-current') === 'false');
    expect(currentRow).toBeTruthy();
    expect(otherRow).toBeTruthy();
    expect(currentRow.querySelector('#current-session-badge').textContent.trim()).toBe('This browser');
    expect(currentRow.querySelector('[data-session-user-agent]').textContent).toBe(
      env.loader.load('util/browser-label').browserLabel(env.window.navigator.userAgent)
    );
    expect(currentRow.querySelector('[data-session-user-agent]').getAttribute('title')).toBe(
      env.window.navigator.userAgent
    );
    expect(otherRow.querySelector('#current-session-badge')).toBeNull();
    expect(otherRow.querySelector('[data-session-user-agent]').textContent).toBe('Mozilla/5.0 Other Browser');
    expect(otherRow.querySelector('[data-session-user-agent]').getAttribute('title')).toBe(
      'Mozilla/5.0 Other Browser'
    );
    expect(currentRow.getAttribute('data-session-id')).not.toBe(String(other.id));
    for (const row of rows) {
      const cells = row.querySelectorAll('td');
      expect(cells[1].textContent.trim()).toMatch(/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}$/);
      expect(cells[2].textContent.trim()).toMatch(/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}$/);
    }
    expect(env.$('#sessions-card').textContent).toContain(
      "Sign out ends that session. Forget device clears that browser's stored device key — immediately on this browser, or the next time another browser connects."
    );
    expect(env.$('#sessions-card').textContent).not.toContain('stored Secret Key');
    for (const row of rows) {
      const buttons = Array.from(row.querySelectorAll('.btn-group.btn-group-sm button'));
      expect(buttons).toHaveLength(2);
      expect(buttons.map((b) => b.textContent.trim())).toEqual(['Sign out', 'Forget device']);
      expect(buttons[0].classList.contains('btn-outline-secondary')).toBe(true);
      expect(buttons[1].classList.contains('btn-outline-danger')).toBe(true);
      expect(buttons[0].closest('.btn-group')).toBe(buttons[1].closest('.btn-group'));
      expect(row.querySelectorAll('.btn-group.btn-group-sm').length).toBe(1);
    }
    const currentButtons = Array.from(currentRow.querySelectorAll('.btn-group.btn-group-sm button'));
    expect(currentButtons.map((b) => b.getAttribute('data-action'))).toEqual(['signout', 'forget-device']);
    expect(currentButtons[1].id).toBe('forget-device-button');
    const otherButtons = Array.from(otherRow.querySelectorAll('.btn-group.btn-group-sm button'));
    expect(otherButtons.map((b) => b.getAttribute('data-action'))).toEqual(['signout', 'forget-device-remote']);
    const html = env.$('#settings-view').innerHTML;
    expect(html).not.toContain('token_hash');
    expect(html).not.toContain('tokenHash');
    expect(html).not.toContain(env.auth.token);
  });

  test('remembered browser enables Forget device and shows remembered status', async () => {
    const env = await createEnv({ hash: '#/settings/security' });
    await env.waitFor(() => env.$('#sessions-table tr[data-current="true"]'), { label: 'current session row' });
    expect(env.$('#forget-device-button').disabled).toBe(false);
    expect(env.$('#device-status').textContent.trim()).toBe(
      'This browser is remembered and unlocks automatically after a reload.'
    );
    expect(env.window.localStorage.getItem(clientCrypto.TRUSTED_DEVICE_STORAGE_KEY)).toBeTruthy();
  });

  test('non-current Sign out opens revoke modal, cancel makes no request, confirm deletes session and toasts', async () => {
    const db = await sessionDb();
    const other = createSession(db, 1, 'Mozilla/5.0 To Revoke');
    const env = await createEnv({ hash: '#/settings/security', db });
    await env.waitFor(() => env.$$('#sessions-table tr[data-session-id]').length === 2, {
      label: 'session rows',
    });
    const row = env.$('tr[data-session-id="' + other.id + '"]');
    expect(row).toBeTruthy();
    env.click(row.querySelector('[data-action="signout"]'));
    await env.waitFor(() => env.$('#session-revoke-modal'), { label: 'revoke modal' });
    expect(env.$('#session-revoke-target').textContent).toBe('Mozilla/5.0 To Revoke');
    expect(env.$('#session-revoke-modal').textContent).toContain(
      'Sign out this session? That browser will need to sign in again.'
    );
    const deletesBefore = env.fetchLog.filter((f) => f.method === 'DELETE' && f.url.startsWith('/api/sessions/')).length;
    env.click(env.$('#session-revoke-cancel'));
    await env.waitFor(() => env.$('#session-revoke-modal') === null, { label: 'revoke canceled' });
    expect(
      env.fetchLog.filter((f) => f.method === 'DELETE' && f.url.startsWith('/api/sessions/')).length
    ).toBe(deletesBefore);
    expect(env.$('tr[data-session-id="' + other.id + '"]')).toBeTruthy();

    env.click(env.$('tr[data-session-id="' + other.id + '"] [data-action="signout"]'));
    await env.waitFor(() => env.$('#session-revoke-modal'), { label: 'revoke modal again' });
    env.click(env.$('#session-revoke-confirm'));
    await env.waitFor(
      () => env.fetchLog.some((f) => f.method === 'DELETE' && f.url === '/api/sessions/' + other.id),
      { label: 'DELETE session request' }
    );
    await env.waitFor(() => env.$('tr[data-session-id="' + other.id + '"]') === null, {
      label: 'row removed',
    });
    await env.waitFor(() => env.$('#session-revoke-modal') === null, { label: 'revoke modal closed' });
    await env.waitFor(() => toastTexts(env).includes('Session signed out'), { label: 'signed out toast' });
    expect(db.query('SELECT COUNT(*) AS c FROM sessions WHERE id = ?').get(other.id).c).toBe(0);
    expect(env.$('#sessions-table tr[data-session-id]')).toBeTruthy();
  }, 20000);

  test('current row Sign out logs out, clears memory/store and navigates to #/login', async () => {
    const db = await sessionDb();
    const env = await createEnv({ hash: '#/settings/security', db });
    await env.waitFor(() => env.$('#sessions-table tr[data-current="true"]'), { label: 'current row' });
    const currentRow = env.$('#sessions-table tr[data-current="true"]');
    env.click(currentRow.querySelector('[data-action="signout"]'));
    await env.waitFor(
      () => env.fetchLog.some((f) => f.method === 'POST' && f.url === '/api/session/logout'),
      { label: 'logout API call' }
    );
    await env.waitFor(() => env.window.location.hash === '#/login', { label: 'navigate login' });
    await env.waitFor(() => env.$('#login-form'), { label: 'login form' });
    expect(env.$('#settings-view')).toBeNull();
    expect(env.$('tr[data-session-id]')).toBeNull();
    expect(env.$('#app').textContent).not.toContain('Settings Data');
    expect(await env.loader.load('components/encrypted-store').count()).toBe(0);
    // Logout keeps the device marker + remembered-account hint.
    expect(env.window.localStorage.getItem(clientCrypto.TRUSTED_DEVICE_STORAGE_KEY)).toBeTruthy();
    expect(env.window.localStorage.getItem(clientCrypto.REMEMBERED_ACCOUNT_STORAGE_KEY)).toBeTruthy();
    expect(env.$('#login-email').value).toBe(EMAIL);
    expect(env.$('#login-secret-key-group').classList.contains('d-none')).toBe(true);
  }, 20000);

  test('Forget device requires warning confirmation modal before any storage change', async () => {
    const db = await sessionDb();
    const env = await createEnv({ hash: '#/settings/security', db });
    await env.waitFor(() => env.$('#forget-device-button') && !env.$('#forget-device-button').disabled, {
      label: 'forget device enabled',
    });
    const key = clientCrypto.TRUSTED_DEVICE_STORAGE_KEY;
    const hintKey = clientCrypto.REMEMBERED_ACCOUNT_STORAGE_KEY;
    expect(env.window.localStorage.getItem(key)).toBeTruthy();
    expect(env.window.localStorage.getItem(hintKey)).toBeTruthy();
    env.click(env.$('#forget-device-button'));
    await env.waitFor(() => env.$('#forget-device-modal'), { label: 'forget warning modal' });
    expect(env.$('#forget-device-modal .modal-title').textContent.trim()).toBe('Forget device?');
    expect(env.$('#forget-device-confirm').textContent.trim()).toBe('Forget device');
    expect(env.window.localStorage.getItem(key)).toBeTruthy();
    expect(env.window.localStorage.getItem(hintKey)).toBeTruthy();
    expect(env.$('#forget-device-modal').textContent).toContain('encrypted data key and device key');
    expect(env.$('#forget-device-modal').textContent).toContain('recovery kit');
    expect(env.$('#forget-device-modal').textContent).not.toContain('Secret Key and encrypted data key');
    const toastCountBefore = env.$$('.toast-body').length;
    env.click(env.$('#forget-device-cancel'));
    await env.waitFor(() => env.$('#forget-device-modal') === null, { label: 'forget modal canceled' });
    expect(env.window.localStorage.getItem(key)).toBeTruthy();
    expect(env.window.localStorage.getItem(hintKey)).toBeTruthy();
    expect(env.$$('.toast-body').length).toBe(toastCountBefore);
    expect(env.$('#forget-device-button').disabled).toBe(false);

    env.click(env.$('#forget-device-button'));
    await env.waitFor(() => env.$('#forget-device-modal'), { label: 'forget warning modal again' });
    expect(env.deviceStore.getRecord()).toBeTruthy();
    env.click(env.$('#forget-device-confirm'));
    expect(env.window.localStorage.getItem(key)).toBeNull();
    expect(env.window.localStorage.getItem(hintKey)).toBeNull();
    expect(env.deviceStore.getRecord()).toBeNull();
    await env.waitFor(() => env.$('#forget-device-modal') === null, { label: 'forget modal closed' });
    await env.waitFor(() => env.$('#forget-device-button').disabled === true, { label: 'forget disabled' });
    expect(env.$('#device-status').textContent.trim()).toBe(
      'This browser is not remembered. You will need your recovery kit (Secret Key) after signing in again.'
    );
    expect(toastTexts(env)).toContain('This device was forgotten');
    expect(
      env.fetchLog.some((f) => f.method === 'POST' && /^\/api\/sessions\/.+\/forget$/.test(f.url))
    ).toBe(false);
    await env.goto('#/transactions');
    await env.waitFor(() => env.$('#app').textContent.includes('Settings Data'), {
      label: 'session remains usable after forget',
    });
    env.click(env.$('#logout-button'));
    await env.waitFor(() => env.$('#login-form'), { label: 'login form after forget logout' });
    expect(env.$('#login-email').value).toBe('');
    expect(env.$('#login-secret-key-group').classList.contains('d-none')).toBe(false);
    expect(env.$('#login-remembered-note').classList.contains('d-none')).toBe(true);
  }, 20000);

  test('Settings has no recovery-kit card, download button or prompt modal', async () => {
    const db = await sessionDb();
    const env = await createEnv({ hash: '#/settings/security', db });
    await env.waitFor(() => env.$('#sessions-table tr[data-current="true"]'), { label: 'settings loaded' });
    expect(env.$('#recovery-kit-card')).toBeNull();
    expect(env.$('#download-recovery-kit-button')).toBeNull();
    expect(env.$('#recovery-kit-prompt-modal')).toBeNull();
    expect(env.$('#recovery-kit-prompt-input')).toBeNull();
    expect(env.$('#recovery-kit-prompt-error')).toBeNull();
    expect(env.$('#recovery-kit-prompt-cancel')).toBeNull();
    expect(env.$('#recovery-kit-prompt-confirm')).toBeNull();
    expect(env.$('#settings-view').querySelector('#recovery-kit-modal')).toBeNull();
    const order = Array.from(env.$('#settings-view').children).map((el) => el.id);
    expect(order.indexOf('recovery-kit-card')).toBe(-1);
    expect(order).toEqual(['settings-alert', 'settings-layout', 'settings-modals']);
    expect(env.$('#settings-view').querySelector('#recovery-kit-card')).toBeNull();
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
    ).toEqual(['sessions-card', 'passkeys-card', 'password-card']);
  }, 20000);

  test('Forget device modal stays busy until the async forget resolves', async () => {
    const db = await sessionDb();
    const env = await createEnv({ hash: '#/settings/security', db });
    await env.waitFor(() => env.$('#forget-device-button') && !env.$('#forget-device-button').disabled, {
      label: 'forget device enabled',
    });
    const vault = env.loader.load('components/vault');
    const originalForget = vault.forgetDevice;
    let resolveForget;
    let called = 0;
    vault.forgetDevice = function () {
      called += 1;
      const real = originalForget();
      return new Promise(function (resolve) {
        resolveForget = function () {
          real.then(resolve, function () {
            resolve(false);
          });
        };
      });
    };
    try {
      env.click(env.$('#forget-device-button'));
      await env.waitFor(() => env.$('#forget-device-modal'), { label: 'forget modal' });
      env.click(env.$('#forget-device-confirm'));
      expect(called).toBe(1);
      expect(env.$('#forget-device-confirm').disabled).toBe(true);
      expect(env.$('#forget-device-confirm').querySelector('.spinner-border')).toBeTruthy();
      expect(env.$('#forget-device-modal')).toBeTruthy();
      resolveForget();
      await env.waitFor(() => env.$('#forget-device-modal') === null, { label: 'forget modal closed' });
      expect(env.$('#forget-device-button').disabled).toBe(true);
    } finally {
      vault.forgetDevice = originalForget;
    }
  }, 20000);

  test('non-current Forget device opens warning modal, cancels cleanly, confirm tombstones session and clears target browser', async () => {
    const db = await sessionDb();
    const other = createSession(db, 1, 'Mozilla/5.0 Remote Forgettable');
    const otherCookieToken = other.token;
    const env = await createEnv({ hash: '#/settings/security', db });
    await env.waitFor(() => env.$$('#sessions-table tr[data-session-id]').length === 2, {
      label: 'two rows',
    });
    const row = env.$('tr[data-session-id="' + other.id + '"]');
    const remoteButton = row.querySelector('[data-action="forget-device-remote"]');
    expect(remoteButton).toBeTruthy();
    const forgetCallsBefore = env.fetchLog.filter(
      (f) => f.method === 'POST' && f.url === '/api/sessions/' + other.id + '/forget'
    ).length;
    env.click(remoteButton);
    await env.waitFor(() => env.$('#session-forget-modal'), { label: 'session forget modal' });
    expect(env.$('#session-forget-target').textContent).toBe('Mozilla/5.0 Remote Forgettable');
    const modalText = env.$('#session-forget-modal').textContent.replace(/\s+/g, ' ');
    expect(modalText).toContain('This browser will be signed out');
    expect(modalText).toContain('stored device key');
    expect(modalText).toContain('next time it connects');
    expect(modalText).not.toContain('stored Secret Key');
    expect(
      env.fetchLog.filter((f) => f.method === 'POST' && f.url === '/api/sessions/' + other.id + '/forget').length
    ).toBe(forgetCallsBefore);
    env.click(env.$('#session-forget-cancel'));
    await env.waitFor(() => env.$('#session-forget-modal') === null, { label: 'forget modal canceled' });
    expect(env.$('tr[data-session-id="' + other.id + '"]')).toBeTruthy();
    expect(
      env.fetchLog.filter((f) => f.method === 'POST' && f.url === '/api/sessions/' + other.id + '/forget').length
    ).toBe(forgetCallsBefore);

    env.click(env.$('tr[data-session-id="' + other.id + '"] [data-action="forget-device-remote"]'));
    await env.waitFor(() => env.$('#session-forget-modal'), { label: 'forget modal again' });
    env.click(env.$('#session-forget-confirm'));
    await env.waitFor(
      () => env.fetchLog.some((f) => f.method === 'POST' && f.url === '/api/sessions/' + other.id + '/forget'),
      { label: 'POST forget request' }
    );
    await env.waitFor(() => env.$('tr[data-session-id="' + other.id + '"]') === null, {
      label: 'row removed after forget',
    });
    await env.waitFor(() => env.$('#session-forget-modal') === null, { label: 'forget modal closed' });
    await env.waitFor(() => toastTexts(env).includes('Device forgotten'), { label: 'device forgotten toast' });
    expect(env.db.query('SELECT revoked_at, revoked_forget FROM sessions WHERE id = ?').get(other.id)).toEqual({
      revoked_at: expect.any(String),
      revoked_forget: 1,
    });
    const listed = await env.apiCall('GET', '/api/sessions');
    expect(listed.items.some((item) => item.id === other.id)).toBe(false);

    const currentToken = env.jar.buujai_session;
    env.jar.buujai_session = otherCookieToken;
    let targetErr = null;
    try {
      await env.apiCall('GET', '/api/records');
    } catch (err) {
      targetErr = err;
    }
    env.jar.buujai_session = currentToken;
    expect(targetErr).toBeTruthy();
    expect(targetErr.message).toContain('SESSION_FORGOTTEN');
  }, 25000);

  test('remote forget treats SESSION_NOT_FOUND as gone and shows other errors inline in modal', async () => {
    const db = await sessionDb();
    const missing = createSession(db, 1, 'Already Gone');
    const failing = createSession(db, 1, 'Server Error Browser');
    const env = await createEnv({ hash: '#/settings/security', db });
    await env.waitFor(() => env.$$('#sessions-table tr[data-session-id]').length === 3, {
      label: 'three rows',
    });
    const api = env.loader.load('api');
    const originalForget = api.sessions.forget;
    api.sessions.forget = function () {
      return Promise.reject({ code: 'SESSION_NOT_FOUND', message: 'Session not found' });
    };
    try {
      env.click(env.$('tr[data-session-id="' + missing.id + '"] [data-action="forget-device-remote"]'));
      await env.waitFor(() => env.$('#session-forget-modal'), { label: '404 forget modal' });
      env.click(env.$('#session-forget-confirm'));
      await env.waitFor(() => env.$('tr[data-session-id="' + missing.id + '"]') === null, {
        label: '404 row removed',
      });
      await env.waitFor(() => env.$('#session-forget-modal') === null, { label: '404 modal closed' });
      expect(toastTexts(env)).toContain('Device forgotten');
    } finally {
      api.sessions.forget = originalForget;
    }

    api.sessions.forget = function () {
      return Promise.reject({ code: 'INTERNAL_ERROR', message: 'Forget blew up' });
    };
    try {
      env.click(env.$('tr[data-session-id="' + failing.id + '"] [data-action="forget-device-remote"]'));
      await env.waitFor(() => env.$('#session-forget-modal'), { label: 'error forget modal' });
      env.click(env.$('#session-forget-confirm'));
      await env.waitFor(
        () => env.$('#session-forget-error').textContent.includes('Forget blew up'),
        { label: 'inline forget error' }
      );
      expect(env.$('#session-forget-modal')).toBeTruthy();
      expect(env.$('#session-forget-confirm').disabled).toBe(false);
      expect(env.$('tr[data-session-id="' + failing.id + '"]')).toBeTruthy();
    } finally {
      api.sessions.forget = originalForget;
    }
  }, 20000);

  test('not-remembered browser disables Forget device and shows recovery-kit status', async () => {
    const db = openDatabase(':memory:');
    seedUser(db, { email: EMAIL, passwordHash: await hashPassword(PASSWORD) });
    const fixture = await ensureFixtureVault(db, { email: EMAIL, password: PASSWORD });
    const env = await createEnv({ hash: '#/login', db, auth: false });
    await env.waitFor(() => env.$('#login-secret-key-group'), { label: 'secret key group' });
    env.type(env.$('#login-email'), EMAIL);
    env.type(env.$('#login-password'), PASSWORD);
    env.type(env.$('#login-secret-key'), clientCrypto.formatSecretKey(fixture.secretKey));
    env.check(env.$('#login-remember-device'), false);
    env.click(env.$('#login-submit'));
    await env.waitFor(() => env.$('#nav-user-menu'), { label: 'logged in', timeout: 12000 });
    expect(env.window.localStorage.getItem(clientCrypto.TRUSTED_DEVICE_STORAGE_KEY)).toBeNull();
    await env.goto('#/settings/security');
    await env.waitFor(() => env.$('#sessions-table tr[data-current="true"]'), { label: 'current row' });
    expect(env.$('#forget-device-button').disabled).toBe(true);
    expect(env.$('#device-status').textContent.trim()).toBe(
      'This browser is not remembered. You will need your recovery kit (Secret Key) after signing in again.'
    );
  }, 30000);

  test('settings load failure shows #settings-alert and other routes remain usable', async () => {
    const env = await createEnv({ hash: '#/transactions' });
    await env.waitFor(() => env.$('#bulk-delete-button'), { label: 'transactions view' });
    const api = env.loader.load('api');
    const originalList = api.sessions.list;
    api.sessions.list = function () {
      return Promise.reject({ code: 'INTERNAL_ERROR', message: 'Sessions blew up' });
    };
    try {
      await env.goto('#/settings');
      await env.waitFor(() => env.$('#settings-alert').textContent.includes('Sessions blew up'), {
        label: 'settings alert error',
      });
      expect(env.$('#app-topbar-title').textContent.trim()).toBe('Settings');
      await env.goto('#/tags');
      await env.waitFor(() => env.$('#new-tag'), { label: 'other routes still usable' });
    } finally {
      api.sessions.list = originalList;
    }
  }, 20000);

  test('login sends userAgent from navigator and new session appears in Settings', async () => {
    const db = openDatabase(':memory:');
    const passwordHash = await hashPassword(PASSWORD);
    seedUser(db, { email: EMAIL, passwordHash });
    const env = await createEnv({ hash: '#/login', db, auth: false });
    await env.waitFor(() => env.$('#login-form'), { label: 'login form' });
    env.type(env.$('#login-email'), EMAIL);
    env.type(env.$('#login-password'), PASSWORD);
    env.click(env.$('#login-submit'));
    await env.waitFor(() => env.$('#recovery-kit-modal'), { label: 'recovery modal', timeout: 12000 });
    env.click(env.$('#recovery-kit-download'));
    await env.waitFor(() => env.$('#recovery-kit-confirm').disabled === false, { label: 'Continue enabled' });
    env.click(env.$('#recovery-kit-confirm'));
    await env.waitFor(() => env.$('#nav-user-menu'), { label: 'logged in', timeout: 12000 });
    const loginCall = env.fetchLog.find((f) => f.method === 'POST' && f.url === '/api/session/login');
    expect(JSON.parse(loginCall.body).userAgent).toBe(env.window.navigator.userAgent);
    await env.goto('#/settings/security');
    await env.waitFor(() => env.$('#sessions-table tr[data-current="true"]'), { label: 'settings session row' });
    expect(env.$('tr[data-current="true"] [data-session-user-agent]').textContent).toBe(
      env.loader.load('util/browser-label').browserLabel(env.window.navigator.userAgent)
    );
    expect(env.$('tr[data-current="true"] [data-session-user-agent]').getAttribute('title')).toBe(
      env.window.navigator.userAgent
    );
  }, 30000);
});
