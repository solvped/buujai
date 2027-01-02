import { describe, expect, test } from 'bun:test';
import { openDatabase } from '../../src/server/db/index.js';
import { createSession, hashPassword } from '../../src/server/services/auth.js';
import { seedUser } from '../helpers/auth.js';
import { createEnv, sleep } from './env.js';
import {
  FIXTURE_PASSWORD,
  clientCrypto,
  seedTransaction,
  seedTrustedDeviceRow,
} from './fixtures.js';
import { ensureFixtureVault } from './crypto-fixtures.js';
import { useTestClock } from '../helpers/clock.js';

useTestClock();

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
    ).toEqual(['sessions-card', 'trusted-devices-card', 'passkeys-card', 'password-card']);
  });

  test('renders separate sessions and trusted devices with red actions, current badges, dates and no token hashes', async () => {
    const db = await sessionDb();
    const other = createSession(db, 1, 'Mozilla/5.0 Other Browser');
    const otherDevice = seedTrustedDeviceRow(db, {
      userId: 1,
      deviceId: '22222222-2222-4222-8222-222222222222',
      userAgent: 'Mozilla/5.0 Remote Device',
      sessionId: other.id,
    });
    const env = await createEnv({ hash: '#/settings/security', db });
    await env.waitFor(() => env.$$('#sessions-table tr[data-session-id]').length === 2, {
      label: 'two session rows',
      timeout: 5000,
    });
    await env.waitFor(() => env.$$('#trusted-devices-table tr[data-device-id]').length === 2, {
      label: 'two device rows',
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
    expect(env.$('#sessions-card .app-card-title').textContent.trim()).toBe('Sessions');
    expect(env.$('#sessions-card').textContent).toContain(
      'Sign out ends that session. Signing out does not remove the browser from Trusted devices.'
    );
    expect(env.$('#sessions-card').textContent).not.toContain('Forget device');
    for (const row of rows) {
      const buttons = Array.from(row.querySelectorAll('.btn-group.btn-group-sm button'));
      expect(buttons).toHaveLength(1);
      expect(buttons.map((b) => b.textContent.trim())).toEqual(['Sign out']);
      expect(buttons[0].classList.contains('btn-outline-danger')).toBe(true);
      expect(buttons[0].getAttribute('data-action')).toBe('signout');
      expect(row.querySelectorAll('.btn-group.btn-group-sm').length).toBe(1);
    }

    expect(env.$('#trusted-devices-card .app-card-title').textContent.trim()).toBe('Trusted devices');
    const deviceRows = env.$$('#trusted-devices-table tr[data-device-id]');
    expect(deviceRows).toHaveLength(2);
    const currentDevice = deviceRows.find((row) => row.getAttribute('data-current') === 'true');
    const remoteDevice = deviceRows.find((row) => row.getAttribute('data-device-id') === otherDevice);
    expect(currentDevice).toBeTruthy();
    expect(remoteDevice).toBeTruthy();
    expect(currentDevice.querySelector('#current-device-badge').textContent.trim()).toBe('This browser');
    expect(remoteDevice.querySelector('#current-device-badge')).toBeNull();
    expect(remoteDevice.querySelector('[data-device-user-agent]').textContent.trim()).toBe(
      'Mozilla/5.0 Remote Device'
    );
    expect(remoteDevice.querySelector('[data-device-user-agent]').getAttribute('title')).toBe(
      'Mozilla/5.0 Remote Device'
    );
    for (const row of deviceRows) {
      const cells = row.querySelectorAll('td');
      expect(cells[1].textContent.trim()).toMatch(/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}$/);
      expect(cells[2].textContent.trim()).toMatch(/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}$/);
      const details = row.querySelector('[data-action="device-details"]');
      expect(details).toBeTruthy();
      expect(details.tagName).toBe('BUTTON');
      expect(details.getAttribute('type')).toBe('button');
      expect(details.getAttribute('data-device-id')).toBe(row.getAttribute('data-device-id'));
      expect(details.classList.contains('app-session-details-trigger')).toBe(true);
      expect(details.classList.contains('app-session-agent')).toBe(true);
      expect(details.getAttribute('title')).toBe(
        row.querySelector('[data-device-user-agent]').getAttribute('title')
      );
      expect(details.getAttribute('aria-label')).toBe(
        'Device details: ' + details.textContent.trim()
      );
      const buttons = Array.from(row.querySelectorAll('.btn-group.btn-group-sm button'));
      expect(buttons).toHaveLength(1);
      expect(buttons.map((b) => b.textContent.trim())).toEqual(['Forget device']);
      expect(buttons[0].classList.contains('btn-outline-danger')).toBe(true);
      expect(buttons[0].getAttribute('data-action')).toBe('forget-device');
    }
    const html = env.$('#settings-view').innerHTML;
    expect(html).not.toContain('token_hash');
    expect(html).not.toContain('tokenHash');
    expect(html).not.toContain(env.auth.token);
  });

  test('remembered browser shows current trusted device and remembered status', async () => {
    const env = await createEnv({ hash: '#/settings/security' });
    await env.waitFor(() => env.$('#trusted-devices-table tr[data-current="true"]'), {
      label: 'current device row',
    });
    const row = env.$('#trusted-devices-table tr[data-current="true"]');
    const forget = row.querySelector('[data-action="forget-device"]');
    expect(forget.disabled).toBe(false);
    expect(env.$('#device-status').textContent.trim()).toBe(
      'This browser is remembered and unlocks automatically after a reload.'
    );
    const marker = JSON.parse(env.window.localStorage.getItem(clientCrypto.TRUSTED_DEVICE_STORAGE_KEY));
    expect(marker.version).toBe(3);
    expect(marker.deviceId).toBe(row.getAttribute('data-device-id'));
  });

  test('device details buttons open #device-details-modal with browser, user agent, Added/Last seen and current badge', async () => {
    const db = await sessionDb();
    const other = createSession(db, 1, 'Mozilla/5.0 Remote Device');
    const otherDevice = seedTrustedDeviceRow(db, {
      userId: 1,
      deviceId: '22222222-2222-4222-8222-222222222222',
      userAgent: 'Mozilla/5.0 Remote Device',
      sessionId: other.id,
    });
    const env = await createEnv({ hash: '#/settings/security', db });
    await env.waitFor(() => env.$$('#trusted-devices-table tr[data-device-id]').length === 2, {
      label: 'two device rows',
    });
    const browserLabel = env.loader.load('util/browser-label').browserLabel;
    const rawCurrent = env.window.navigator.userAgent;
    const currentRow = env.$('#trusted-devices-table tr[data-current="true"]');
    const fetchesBefore = env.fetchLog.length;

    env.click(currentRow.querySelector('[data-action="device-details"]'));
    await env.waitFor(() => env.$('#device-details-modal'), { label: 'device details modal' });
    const modal = env.$('#device-details-modal');
    expect(modal.closest('#settings-modals')).toBeTruthy();
    expect(modal.querySelector('.modal-title').textContent.trim()).toBe('Device details');
    expect(modal.querySelector('#device-details-browser').textContent.trim()).toBe(browserLabel(rawCurrent));
    expect(modal.querySelector('#device-details-user-agent').tagName).toBe('CODE');
    expect(modal.querySelector('#device-details-user-agent').textContent).toBe(rawCurrent);
    expect(modal.querySelector('#device-details-created').textContent.trim()).toBe(
      currentRow.querySelectorAll('td')[1].textContent.trim()
    );
    expect(modal.querySelector('#device-details-last-seen').textContent.trim()).toBe(
      currentRow.querySelectorAll('td')[2].textContent.trim()
    );
    expect(modal.querySelector('#device-details-current').textContent.trim()).toBe('This browser');
    const close = modal.querySelector('#device-details-close');
    expect(close.hasAttribute('data-autofocus')).toBe(true);
    expect(env.document.activeElement).toBe(close);
    expect(env.fetchLog.length).toBe(fetchesBefore);

    env.click(close);
    await env.waitFor(() => env.$('#device-details-modal') === null, {
      label: 'device details modal removed after Close',
    });
    expect(env.$('#settings-modals').children.length).toBe(0);

    const remoteRow = env.$('tr[data-device-id="' + otherDevice + '"]');
    env.click(remoteRow.querySelector('[data-action="device-details"]'));
    await env.waitFor(() => env.$('#device-details-modal'), { label: 'remote device details modal' });
    const remoteModal = env.$('#device-details-modal');
    expect(remoteModal.querySelector('#device-details-browser').textContent.trim()).toBe(
      browserLabel('Mozilla/5.0 Remote Device')
    );
    expect(remoteModal.querySelector('#device-details-user-agent').textContent).toBe(
      'Mozilla/5.0 Remote Device'
    );
    expect(remoteModal.querySelector('#device-details-created').textContent.trim()).toBe(
      remoteRow.querySelectorAll('td')[1].textContent.trim()
    );
    expect(remoteModal.querySelector('#device-details-last-seen').textContent.trim()).toBe(
      remoteRow.querySelectorAll('td')[2].textContent.trim()
    );
    expect(remoteModal.querySelector('#device-details-current')).toBeNull();
    expect(remoteModal.querySelector('#device-details-list').children.length).toBe(4);
    env.click(remoteModal.querySelector('.btn-close'));
    await env.waitFor(() => env.$('#device-details-modal') === null, {
      label: 'remote device details modal removed after X',
    });
    expect(env.$('#settings-modals').children.length).toBe(0);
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
    expect(env.$('#trusted-devices-table tr[data-current="true"]')).toBeTruthy();
  }, 20000);

  test('current row Sign out opens confirmation, revokes only that session, exits UI and keeps trust', async () => {
    const db = await sessionDb();
    const env = await createEnv({ hash: '#/settings/security', db });
    await env.waitFor(() => env.$('#sessions-table tr[data-current="true"]'), { label: 'current row' });
    const currentRow = env.$('#sessions-table tr[data-current="true"]');
    const currentSessionId = Number(currentRow.getAttribute('data-session-id'));
    env.click(currentRow.querySelector('[data-action="signout"]'));
    await env.waitFor(() => env.$('#session-revoke-modal'), { label: 'current revoke modal' });
    env.click(env.$('#session-revoke-confirm'));
    await env.waitFor(
      () => env.fetchLog.some((f) => f.method === 'DELETE' && f.url === '/api/sessions/' + currentSessionId),
      { label: 'DELETE current session request' }
    );
    await env.waitFor(() => env.window.location.hash === '#/login', { label: 'navigate login' });
    await env.waitFor(() => env.$('#login-form'), { label: 'login form' });
    expect(env.$('#settings-view')).toBeNull();
    expect(env.$('tr[data-session-id]')).toBeNull();
    expect(env.$('#app').textContent).not.toContain('Settings Data');
    expect(await env.loader.load('components/encrypted-store').count()).toBe(0);
    expect(db.query('SELECT COUNT(*) AS c FROM sessions WHERE id = ?').get(currentSessionId).c).toBe(0);
    expect(db.query('SELECT revoked_at FROM trusted_devices WHERE user_id = 1').get().revoked_at).toBeNull();
    // Signing out keeps the device marker + remembered-account hint.
    expect(env.window.localStorage.getItem(clientCrypto.TRUSTED_DEVICE_STORAGE_KEY)).toBeTruthy();
    expect(env.window.localStorage.getItem(clientCrypto.REMEMBERED_ACCOUNT_STORAGE_KEY)).toBeTruthy();
    expect(env.$('#login-email').value).toBe(EMAIL);
    expect(env.$('#login-secret-key-group').classList.contains('d-none')).toBe(true);
  }, 20000);

  test('Forget current device requires warning confirmation, revokes server trust and exits to login', async () => {
    const db = await sessionDb();
    const env = await createEnv({ hash: '#/settings/security', db });
    await env.waitFor(() => env.$('#trusted-devices-table tr[data-current="true"]'), {
      label: 'current device row',
    });
    const row = env.$('#trusted-devices-table tr[data-current="true"]');
    const deviceId = row.getAttribute('data-device-id');
    const key = clientCrypto.TRUSTED_DEVICE_STORAGE_KEY;
    const hintKey = clientCrypto.REMEMBERED_ACCOUNT_STORAGE_KEY;
    expect(env.window.localStorage.getItem(key)).toBeTruthy();
    expect(env.window.localStorage.getItem(hintKey)).toBeTruthy();
    env.click(row.querySelector('[data-action="forget-device"]'));
    await env.waitFor(() => env.$('#forget-device-modal'), { label: 'forget warning modal' });
    expect(env.$('#forget-device-modal .modal-title').textContent.trim()).toBe('Forget device?');
    expect(env.$('#forget-device-confirm').textContent.trim()).toBe('Forget device');
    expect(env.window.localStorage.getItem(key)).toBeTruthy();
    expect(env.window.localStorage.getItem(hintKey)).toBeTruthy();
    const modalText = env.$('#forget-device-modal').textContent.replace(/\s+/g, ' ');
    expect(modalText).toContain('This is this browser');
    expect(modalText).toContain('signs out all sessions linked to it');
    expect(modalText).toContain('next connects');
    expect(modalText).not.toContain('stored Secret Key');
    const toastCountBefore = env.$$('.toast-body').length;
    env.click(env.$('#forget-device-cancel'));
    await env.waitFor(() => env.$('#forget-device-modal') === null, { label: 'forget modal canceled' });
    expect(env.window.localStorage.getItem(key)).toBeTruthy();
    expect(env.window.localStorage.getItem(hintKey)).toBeTruthy();
    expect(env.$$('.toast-body').length).toBe(toastCountBefore);
    expect(env.$('#trusted-devices-table tr[data-current="true"]')).toBeTruthy();

    env.click(env.$('#trusted-devices-table tr[data-current="true"] [data-action="forget-device"]'));
    await env.waitFor(() => env.$('#forget-device-modal'), { label: 'forget warning modal again' });
    expect(env.deviceStore.getRecord()).toBeTruthy();
    env.click(env.$('#forget-device-confirm'));
    await env.waitFor(
      () => env.fetchLog.some((f) => f.method === 'DELETE' && f.url === '/api/trusted-devices/' + deviceId),
      { label: 'DELETE device request' }
    );
    await env.waitFor(() => env.window.location.hash === '#/login', { label: 'current forget exits UI' });
    await env.waitFor(() => env.$('#login-form'), { label: 'login form after current forget' });
    expect(env.window.localStorage.getItem(key)).toBeNull();
    expect(env.window.localStorage.getItem(hintKey)).toBeNull();
    expect(env.deviceStore.getRecord()).toBeNull();
    expect(db.query('SELECT revoked_at FROM trusted_devices WHERE device_id = ?').get(deviceId).revoked_at).toBeTruthy();
    expect(env.$('#login-email').value).toBe('');
    expect(env.$('#login-secret-key-group').classList.contains('d-none')).toBe(false);
    expect(env.$('#login-remembered-note').classList.contains('d-none')).toBe(true);
    expect(
      env.fetchLog.some((f) => f.method === 'POST' && /^\/api\/sessions\/.+\/forget$/.test(f.url))
    ).toBe(false);
  }, 20000);

  test('current-device local cleanup failure still exits UI and shows a retry notice at login', async () => {
    const db = await sessionDb();
    const env = await createEnv({ hash: '#/settings/security', db });
    await env.waitFor(() => env.$('#trusted-devices-table tr[data-current="true"]'), {
      label: 'current device row',
    });
    env.deviceStore.setFailClear(true);
    const row = env.$('#trusted-devices-table tr[data-current="true"]');
    env.click(row.querySelector('[data-action="forget-device"]'));
    await env.waitFor(() => env.$('#forget-device-modal'), { label: 'forget modal' });
    env.click(env.$('#forget-device-confirm'));
    await env.waitFor(() => env.$('#login-form'), { label: 'login after cleanup failure', timeout: 8000 });
    const notice = await env.waitFor(() => env.$('#auth-notice'), { label: 'cleanup retry notice' });
    expect(notice.textContent).toContain('local cleanup could not be confirmed');
    expect(env.$('#auth-notice-retry')).toBeTruthy();
    expect(env.window.localStorage.getItem(clientCrypto.TRUSTED_DEVICE_STORAGE_KEY)).toBeTruthy();
    expect(env.deviceStore.getRecord()).toBeTruthy();
    expect(env.db.query('SELECT revoked_at FROM trusted_devices WHERE user_id = 1').get().revoked_at).toBeTruthy();

    env.deviceStore.setFailClear(false);
    env.click(env.$('#auth-notice-retry'));
    await env.waitFor(
      () => env.window.localStorage.getItem(clientCrypto.TRUSTED_DEVICE_STORAGE_KEY) === null &&
        env.deviceStore.getRecord() === null,
      { label: 'local cleanup retry succeeded' }
    );
    await env.waitFor(
      () => env.$('#auth-notice') && env.$('#auth-notice').textContent.includes('Local cleanup completed.'),
      { label: 'cleanup completed notice' }
    );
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
    ).toEqual(['sessions-card', 'trusted-devices-card', 'passkeys-card', 'password-card']);
  }, 20000);

  test('Forget device modal stays busy until the async forget resolves', async () => {
    const db = await sessionDb();
    const env = await createEnv({ hash: '#/settings/security', db });
    await env.waitFor(() => env.$('#trusted-devices-table tr[data-current="true"]'), {
      label: 'current device row',
    });
    const api = env.loader.load('api');
    const originalForget = api.trustedDevices.forget;
    let resolveForget;
    let called = 0;
    api.trustedDevices.forget = function (payload) {
      called += 1;
      const real = originalForget.call(api.trustedDevices, payload);
      return new Promise(function (resolve, reject) {
        resolveForget = function () {
          real.then(resolve, reject);
        };
      });
    };
    try {
      env.click(env.$('#trusted-devices-table tr[data-current="true"] [data-action="forget-device"]'));
      await env.waitFor(() => env.$('#forget-device-modal'), { label: 'forget modal' });
      env.click(env.$('#forget-device-confirm'));
      expect(called).toBe(1);
      expect(env.$('#forget-device-confirm').disabled).toBe(true);
      expect(env.$('#forget-device-confirm').querySelector('.spinner-border')).toBeTruthy();
      expect(env.$('#forget-device-modal')).toBeTruthy();
      resolveForget();
      await env.waitFor(() => env.$('#login-form'), { label: 'login after forget', timeout: 8000 });
    } finally {
      api.trustedDevices.forget = originalForget;
    }
  }, 20000);

  test('remote Forget device opens warning modal, cancels cleanly, revokes linked sessions and removes row after server confirmation', async () => {
    const db = await sessionDb();
    const other = createSession(db, 1, 'Mozilla/5.0 Remote Forgettable');
    const otherDevice = seedTrustedDeviceRow(db, {
      userId: 1,
      deviceId: '22222222-2222-4222-8222-222222222222',
      userAgent: 'Mozilla/5.0 Remote Forgettable',
      sessionId: other.id,
    });
    const otherCookieToken = other.token;
    const env = await createEnv({ hash: '#/settings/security', db });
    await env.waitFor(() => env.$$('#sessions-table tr[data-session-id]').length === 2, {
      label: 'two sessions',
    });
    await env.waitFor(() => env.$('tr[data-device-id="' + otherDevice + '"]'), {
      label: 'remote device row',
    });
    const row = env.$('tr[data-device-id="' + otherDevice + '"]');
    const remoteButton = row.querySelector('[data-action="forget-device"]');
    expect(remoteButton).toBeTruthy();
    const forgetCallsBefore = env.fetchLog.filter(
      (f) => f.method === 'DELETE' && f.url === '/api/trusted-devices/' + otherDevice
    ).length;
    env.click(remoteButton);
    await env.waitFor(() => env.$('#forget-device-modal'), { label: 'device forget modal' });
    expect(env.$('#forget-device-target').textContent).toBe('Mozilla/5.0 Remote Forgettable');
    const modalText = env.$('#forget-device-modal').textContent.replace(/\s+/g, ' ');
    expect(modalText).toContain('signs out all sessions linked to it');
    expect(modalText).toContain('next connects');
    expect(modalText).toContain('offline');
    expect(modalText).not.toContain('This is this browser');
    expect(
      env.fetchLog.filter((f) => f.method === 'DELETE' && f.url === '/api/trusted-devices/' + otherDevice).length
    ).toBe(forgetCallsBefore);
    env.click(env.$('#forget-device-cancel'));
    await env.waitFor(() => env.$('#forget-device-modal') === null, { label: 'forget modal canceled' });
    expect(env.$('tr[data-device-id="' + otherDevice + '"]')).toBeTruthy();
    expect(
      env.fetchLog.filter((f) => f.method === 'DELETE' && f.url === '/api/trusted-devices/' + otherDevice).length
    ).toBe(forgetCallsBefore);

    env.click(env.$('tr[data-device-id="' + otherDevice + '"] [data-action="forget-device"]'));
    await env.waitFor(() => env.$('#forget-device-modal'), { label: 'forget modal again' });
    env.click(env.$('#forget-device-confirm'));
    await env.waitFor(
      () => env.fetchLog.some((f) => f.method === 'DELETE' && f.url === '/api/trusted-devices/' + otherDevice),
      { label: 'DELETE device request' }
    );
    await env.waitFor(() => env.$('tr[data-device-id="' + otherDevice + '"]') === null, {
      label: 'device row removed after forget',
    });
    await env.waitFor(() => env.$('#forget-device-modal') === null, { label: 'forget modal closed' });
    await env.waitFor(() => toastTexts(env).includes('Device forgotten'), { label: 'device forgotten toast' });
    expect(env.db.query('SELECT revoked_at FROM trusted_devices WHERE device_id = ?').get(otherDevice).revoked_at).toBeTruthy();
    expect(env.db.query('SELECT revoked_at, revoked_forget FROM sessions WHERE id = ?').get(other.id)).toEqual({
      revoked_at: expect.any(String),
      revoked_forget: 1,
    });
    await env.waitFor(() => env.$('tr[data-session-id="' + other.id + '"]') === null, {
      label: 'linked session row removed',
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

  test('remote forget treats DEVICE_NOT_FOUND as gone and shows other errors inline without removing the row', async () => {
    const db = await sessionDb();
    const missingDevice = seedTrustedDeviceRow(db, {
      userId: 1,
      deviceId: '33333333-3333-4333-8333-333333333333',
      userAgent: 'Already Gone Device',
    });
    const failingDevice = seedTrustedDeviceRow(db, {
      userId: 1,
      deviceId: '44444444-4444-4444-8444-444444444444',
      userAgent: 'Server Error Device',
    });
    const env = await createEnv({ hash: '#/settings/security', db });
    await env.waitFor(() => env.$('tr[data-device-id="' + missingDevice + '"]'), {
      label: 'device rows',
    });
    const api = env.loader.load('api');
    const originalForget = api.trustedDevices.forget;
    api.trustedDevices.forget = function () {
      return Promise.reject({ code: 'DEVICE_NOT_FOUND', message: 'Device not found' });
    };
    try {
      db.query('DELETE FROM trusted_devices WHERE device_id = ?').run(missingDevice);
      env.click(env.$('tr[data-device-id="' + missingDevice + '"] [data-action="forget-device"]'));
      await env.waitFor(() => env.$('#forget-device-modal'), { label: '404 forget modal' });
      env.click(env.$('#forget-device-confirm'));
      await env.waitFor(() => env.$('tr[data-device-id="' + missingDevice + '"]') === null, {
        label: '404 row removed after re-read',
      });
      await env.waitFor(() => env.$('#forget-device-modal') === null, { label: '404 modal closed' });
      expect(toastTexts(env)).toContain('Device forgotten');
    } finally {
      api.trustedDevices.forget = originalForget;
    }

    api.trustedDevices.forget = function () {
      return Promise.reject({ code: 'INTERNAL_ERROR', message: 'Forget blew up' });
    };
    try {
      env.click(env.$('tr[data-device-id="' + failingDevice + '"] [data-action="forget-device"]'));
      await env.waitFor(() => env.$('#forget-device-modal'), { label: 'error forget modal' });
      env.click(env.$('#forget-device-confirm'));
      await env.waitFor(
        () => env.$('#forget-device-error').textContent.includes('Forget blew up'),
        { label: 'inline forget error' }
      );
      expect(env.$('#forget-device-modal')).toBeTruthy();
      expect(env.$('#forget-device-confirm').disabled).toBe(false);
      expect(env.$('tr[data-device-id="' + failingDevice + '"]')).toBeTruthy();
    } finally {
      api.trustedDevices.forget = originalForget;
    }
  }, 20000);

  test('not-remembered browser shows empty trusted devices and not-remembered status', async () => {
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
    expect(env.$('#trusted-devices-table tr[data-device-id]')).toBeNull();
    expect(env.$('#trusted-devices-table').textContent).toContain('No trusted devices.');
    expect(env.$('#trusted-devices-card').querySelector('[data-action="forget-device"]')).toBeNull();
    expect(env.$('#device-status').textContent.trim()).toBe(
      'This browser is not remembered. You will need your recovery kit (Secret Key) after signing in again.'
    );
  }, 30000);

  test('empty sessions and trusted devices render separate empty states', async () => {
    const env = await createEnv({ hash: '#/transactions' });
    await env.waitFor(() => env.$('#nav-user-menu'), { label: 'shell' });
    const api = env.loader.load('api');
    const originalSessions = api.sessions.list;
    const originalDevices = api.trustedDevices.list;
    api.sessions.list = function () {
      return Promise.resolve({ items: [], total: 0 });
    };
    api.trustedDevices.list = function () {
      return Promise.resolve({ items: [], total: 0 });
    };
    try {
      await env.goto('#/settings/security');
      await env.waitFor(() => env.$('#sessions-table'), { label: 'sessions table' });
      expect(env.$('#sessions-table').textContent).toContain('No active sessions.');
      expect(env.$('#trusted-devices-table').textContent).toContain('No trusted devices.');
      expect(env.$('#device-status').textContent.trim()).toBe(
        'This browser is not remembered. You will need your recovery kit (Secret Key) after signing in again.'
      );
    } finally {
      api.sessions.list = originalSessions;
      api.trustedDevices.list = originalDevices;
    }
  }, 20000);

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
