import { describe, expect, test } from 'bun:test';
import { openDatabase } from '../../src/server/db/index.js';
import { createSession, hashPassword } from '../../src/server/services/auth.js';
import { createInvite } from '../../src/server/services/accounts.js';
import { seedUser } from '../helpers/auth.js';
import { createEnv, sleep } from './env.js';
import {
  FIXED_SECRET_KEY,
  FIXTURE_PASSWORD,
  assignTag,
  clientCrypto,
  seedAccountSettings,
  seedRecord,
  seedRedactionRule,
  seedRule,
  seedTag,
  seedTransaction,
  selectedOptionValue,
  storeFor,
  uploadCsv,
} from './fixtures.js';
import { useTestClock } from '../helpers/clock.js';

useTestClock();

const YEAR = new Date().getFullYear();
const TRUSTED = clientCrypto.TRUSTED_DEVICE_STORAGE_KEY;
const HINT = clientCrypto.REMEMBERED_ACCOUNT_STORAGE_KEY;
const SECRET_KEY_FORMATTED = clientCrypto.formatSecretKey(FIXED_SECRET_KEY);

function toastTexts(env) {
  return env.$$('.toast-body').map((el) => el.textContent.trim());
}

function activeCharts(env) {
  return env.Chart.instances.filter((c) => !c.destroyed);
}

async function fillSetup(env, email, password) {
  env.type(env.$('#setup-email'), email);
  env.type(env.$('#setup-password'), password);
  env.type(env.$('#setup-password-confirm'), password);
}

async function confirmRecoveryKit(env) {
  await env.waitFor(() => env.$('#recovery-kit-modal'), { label: 'recovery kit modal', timeout: 12000 });
  env.click(env.$('#recovery-kit-download'));
  await env.waitFor(() => env.$('#recovery-kit-confirm').disabled === false, {
    label: 'Continue enabled after download',
  });
  env.click(env.$('#recovery-kit-confirm'));
  await env.waitFor(() => env.$('#recovery-kit-modal') === null, {
    label: 'recovery kit closed',
    timeout: 12000,
  });
}

async function joinEnv(opts = {}) {
  const email = opts.email || 'me@example.com';
  const db = opts.db || openDatabase(':memory:');
  const invite = createInvite(db, { email });
  const env = await createEnv({
    hash: `#/join?code=${encodeURIComponent(invite.token)}&email=${encodeURIComponent(email)}`,
    db,
    auth: false,
  });
  return { env, db, invite };
}

async function submitSetupAndConfirm(env, email, password) {
  await env.waitFor(() => env.$('#setup-form'), { label: 'setup form' });
  fillSetup(env, email, password);
  env.click(env.$('#setup-submit'));
  await confirmRecoveryKit(env);
  await env.waitFor(() => env.$('#nav-user-menu'), { label: 'logged in after setup', timeout: 12000 });
}

function fillPasswordForm(env, current, next, confirm, secretKey) {
  env.type(env.$('#current-password'), current);
  env.type(env.$('#new-password'), next);
  env.type(env.$('#confirm-password'), confirm);
  if (secretKey !== undefined && env.$('#change-password-secret-key')) {
    env.type(env.$('#change-password-secret-key'), secretKey);
  }
}

function batchCalls(env) {
  return env.fetchLog.filter((f) => f.method === 'POST' && f.url === '/api/records/batch');
}

describe('017 theme — browser acceptance', () => {
  test('boots light without dark preference, dark with stored pref or matching system media', async () => {
    const lightEnv = await createEnv({ hash: '#/settings', auth: false, matchMediaDark: false });
    expect(lightEnv.document.documentElement.getAttribute('data-bs-theme')).toBe('light');
    await sleep(30);

    const darkStored = await createEnv({
      hash: '#/settings',
      auth: false,
      matchMediaDark: false,
      localStorageData: { 'buujai.theme.v1': 'dark' },
    });
    expect(darkStored.document.documentElement.getAttribute('data-bs-theme')).toBe('dark');
    await sleep(30);

    const darkSystem = await createEnv({ hash: '#/settings', auth: false, matchMediaDark: true });
    expect(darkSystem.document.documentElement.getAttribute('data-bs-theme')).toBe('dark');
    await sleep(30);

    const invalidPref = await createEnv({
      hash: '#/settings',
      auth: false,
      matchMediaDark: false,
      localStorageData: { 'buujai.theme.v1': 'neon' },
    });
    expect(invalidPref.document.documentElement.getAttribute('data-bs-theme')).toBe('light');
    await sleep(30);
  });

  test('appearance card select changes attribute/storage with no network request', async () => {
    const env = await createEnv({ hash: '#/settings', matchMediaDark: true });
    await env.waitFor(() => env.$('#theme-select'), { label: 'appearance card' });
    const theme = env.loader.load('util/theme');
    expect(theme.THEME_STORAGE_KEY).toBe('buujai.theme.v1');
    const options = env.$$('#theme-select option').map((o) => ({
      value: o.getAttribute('value'),
      label: o.textContent.trim(),
    }));
    expect(options).toEqual([
      { value: 'system', label: 'System (default)' },
      { value: 'light', label: 'Light' },
      { value: 'dark', label: 'Dark' },
    ]);
    expect(selectedOptionValue(env.$('#theme-select'))).toBe('system');
    expect(env.document.documentElement.getAttribute('data-bs-theme')).toBe('dark');

    const callsBefore = env.fetchLog.length;
    env.change(env.$('#theme-select'), 'light');
    expect(env.document.documentElement.getAttribute('data-bs-theme')).toBe('light');
    expect(env.localStorage.getItem('buujai.theme.v1')).toBe('light');
    expect(env.fetchLog.length).toBe(callsBefore);

    env.change(env.$('#theme-select'), 'dark');
    expect(env.document.documentElement.getAttribute('data-bs-theme')).toBe('dark');
    expect(env.localStorage.getItem('buujai.theme.v1')).toBe('dark');
    expect(selectedOptionValue(env.$('#theme-select'))).toBe('dark');
    expect(env.fetchLog.length).toBe(callsBefore);

    env.change(env.$('#theme-select'), 'system');
    expect(env.document.documentElement.getAttribute('data-bs-theme')).toBe('dark');
    expect(env.localStorage.getItem('buujai.theme.v1')).toBe('system');
    expect(env.fetchLog.length).toBe(callsBefore);
  });

  test('reports charts update palette colors in place on theme change and auth pages follow theme', async () => {
    const db = openDatabase(':memory:');
    await seedTransaction(db, { occurredOn: YEAR + '-10-05', title: 'Shop', amountMinor: -4210 });
    const env = await createEnv({ hash: '#/reports/' + YEAR, db });
    await env.waitFor(() => env.$('#monthly-bar') && env.$('#tag-doughnut'), { label: 'report charts' });
    const bar = env.Chart.instances.find((c) => c.type === 'bar');
    const doughnut = env.Chart.instances.find((c) => c.type === 'doughnut');
    expect(bar).toBeTruthy();
    expect(doughnut).toBeTruthy();
    expect(bar.data.datasets[0].backgroundColor).toBe('#f26422');
    expect(doughnut.data.datasets[0].backgroundColor).toEqual(['#9aa1ac']);
    const barUpdates = bar.updateCount;
    const doughnutUpdates = doughnut.updateCount;

    const theme = env.loader.load('util/theme');
    theme.setPreference('dark');
    expect(bar.destroyed).toBe(false);
    expect(doughnut.destroyed).toBe(false);
    expect(env.Chart.instances.find((c) => c.type === 'bar')).toBe(bar);
    expect(env.Chart.instances.find((c) => c.type === 'doughnut')).toBe(doughnut);
    expect(bar.updateCount).toBeGreaterThan(barUpdates);
    expect(doughnut.updateCount).toBeGreaterThan(doughnutUpdates);
    expect(bar.data.datasets[0].backgroundColor).toBe('#ff8a50');
    expect(doughnut.data.datasets[0].backgroundColor).toEqual(['#98a2b3']);
    expect(bar.options.scales.y.grid.color).toBe('#2c313a');
    expect(bar.options.scales.y.ticks.color).toBe('#8f98a8');

    theme.setPreference('light');
    expect(bar.destroyed).toBe(false);
    expect(bar.data.datasets[0].backgroundColor).toBe('#f26422');
    expect(doughnut.data.datasets[0].backgroundColor).toEqual(['#9aa1ac']);

    const authEnv = await createEnv({ hash: '#/setup', auth: false, matchMediaDark: true });
    expect(authEnv.document.documentElement.getAttribute('data-bs-theme')).toBe('dark');
    expect(authEnv.$('#setup-form')).toBeTruthy();
  });
});

describe('017 currency & account settings — browser acceptance', () => {
  test('#/join has no currency field and setup persists CAD account settings', async () => {
    const { env } = await joinEnv({ email: 'cad@example.com' });
    await env.waitFor(() => env.$('#setup-form'), { label: 'setup form' });
    expect(env.$('#setup-currency')).toBeNull();
    await submitSetupAndConfirm(env, 'cad@example.com', 'test-passphrase-2026');
    const store = storeFor(env);
    const settings = store.getAll('account_settings');
    expect(settings).toHaveLength(1);
    expect(settings[0].currency).toBe('CAD');
    expect(settings[0].idleTimeoutMinutes).toBe(30);
    const vaultRows = env.db.query('SELECT * FROM encrypted_records').all();
    expect(JSON.stringify(vaultRows)).not.toContain('cad@example.com');
    expect(JSON.stringify(vaultRows)).not.toContain('account_settings');
    expect(JSON.stringify(vaultRows)).not.toContain('"currency"');

    // New imports in the default CAD account display $ and stamp CAD.
    await env.goto('#/import');
    await env.waitFor(() => env.$('#file-input'), { label: 'import view' });
    await uploadCsv(env, 'Date;Description;Amount\n2026-03-01;Shop;-12.34\n');
    await env.waitFor(() => env.$('#to-preview'), { label: 'import map' });
    env.click(env.$('#to-preview'));
    await env.waitFor(() => env.$('#commit-button') && !env.$('#commit-button').disabled, {
      label: 'import preview',
    });
    expect(env.$('#import-preview-table-card').textContent).toContain('$12.34');
    env.click(env.$('#commit-button'));
    await env.waitFor(() => env.$('#start-over'), { label: 'import done', timeout: 5000 });
    const txs = storeFor(env).getAll('transaction');
    expect(txs).toHaveLength(1);
    expect(txs[0].currency).toBe('CAD');
    expect(env.fetchLog.some((f) => f.url === '/api/account/idle-timeout')).toBe(false);

    // Settings can still change the currency after setup.
    await env.goto('#/settings');
    await env.waitFor(() => env.$('#currency-select'), { label: 'settings currency select' });
    expect(selectedOptionValue(env.$('#currency-select'))).toBe('CAD');
    env.change(env.$('#currency-select'), 'EUR');
    await env.waitFor(() => toastTexts(env).includes('Currency updated'), { label: 'currency toast' });
    expect(storeFor(env).getAll('account_settings')[0].currency).toBe('EUR');
  }, 30000);

  test('default CAD setup record has CAD and displays $', async () => {
    const { env } = await joinEnv({ email: 'cad@example.com' });
    await submitSetupAndConfirm(env, 'cad@example.com', 'test-passphrase-2026');
    const settings = storeFor(env).getAll('account_settings');
    expect(settings).toHaveLength(1);
    expect(settings[0].currency).toBe('CAD');
    expect(settings[0].idleTimeoutMinutes).toBe(30);
    expect(settings[0].updatedAt).toBeTruthy();
  }, 30000);

  test('account without account_settings shows CAD/30 and ignores stored transaction currency', async () => {
    const db = openDatabase(':memory:');
    await seedTransaction(db, {
      occurredOn: YEAR + '-10-05',
      title: 'Legacy Euro',
      amountMinor: -123456,
      currency: 'EUR',
    });
    const env = await createEnv({ hash: '#/settings', db });
    await env.waitFor(() => env.$('#currency-select'), { label: 'account settings card' });
    expect(selectedOptionValue(env.$('#currency-select'))).toBe('CAD');
    expect(selectedOptionValue(env.$('#idle-timeout-select'))).toBe('30');
    expect(storeFor(env).getAll('account_settings')).toHaveLength(0);
    expect(env.$('#account-settings-card').textContent).toContain(
      'All amounts, reports and new imports use this currency. Existing amounts are not converted.'
    );
    await env.goto('#/transactions');
    await env.waitFor(() => env.$('#transactions-table') || env.$('#app').textContent.includes('Legacy Euro'), {
      label: 'transactions loaded',
    });
    expect(env.$('#app').textContent).toContain('$1,234.56');
    expect(env.$('#app').textContent).not.toContain('€');
    await env.goto('#/reports/' + YEAR);
    await env.waitFor(() => env.$('#monthly-bar'), { label: 'report loaded' });
    expect(env.$('#app').textContent).toContain('$1,234.56');
  });

  test('changing currency persists one encrypted record, sends no plaintext currency, toasts and reformats views', async () => {
    const db = openDatabase(':memory:');
    await seedTransaction(db, { occurredOn: YEAR + '-10-05', title: 'Pay', amountMinor: -123456, currency: 'EUR' });
    const env = await createEnv({ hash: '#/settings', db });
    await env.waitFor(() => env.$('#currency-select'), { label: 'currency select' });
    const callsBefore = env.fetchLog.length;

    env.change(env.$('#currency-select'), 'EUR');
    await env.waitFor(() => toastTexts(env).includes('Currency updated'), { label: 'currency toast' });
    const store = storeFor(env);
    const records = store.getAll('account_settings');
    expect(records).toHaveLength(1);
    expect(records[0].currency).toBe('EUR');
    expect(records[0].idleTimeoutMinutes).toBe(30);
    expect(selectedOptionValue(env.$('#currency-select'))).toBe('EUR');

    const newCalls = env.fetchLog.slice(callsBefore);
    expect(newCalls.length).toBeGreaterThan(0);
    for (const call of newCalls) {
      expect(call.method).toBe('POST');
      expect(call.url).toBe('/api/records/batch');
      const parsed = JSON.parse(call.body);
      expect(Object.keys(parsed).sort()).toEqual(['deletes', 'puts']);
      for (const put of parsed.puts) {
        expect(Object.keys(put).sort()).toEqual(['ciphertext', 'id', 'iv']);
      }
      expect(call.body).not.toContain('"currency"');
      expect(call.body).not.toContain('account_settings');
    }

    await env.goto('#/reports/' + YEAR);
    await env.waitFor(() => env.$('#monthly-bar'), { label: 'report loaded' });
    expect(env.$('#app').textContent).toContain('€1,234.56');

    await env.goto('#/settings');
    await env.waitFor(() => env.$('#currency-select'), { label: 'settings again' });
    env.change(env.$('#currency-select'), 'JPY');
    await env.waitFor(
      () => storeFor(env).getAll('account_settings')[0].currency === 'JPY',
      { label: 'JPY persisted' }
    );
    await env.goto('#/reports/' + YEAR);
    await env.waitFor(() => env.$('#monthly-bar'), { label: 'report JPY' });
    expect(env.$('#app').textContent).toContain('¥123,456');
    expect(env.$('#app').textContent).not.toContain('¥123,456.');
    const settingsCards = env.$('#settings-view');
    expect(settingsCards).toBeNull();
  });

  test('changing idle timeout updates server, encrypted record, session and idle tracker; Never sends null; server failure reverts', async () => {
    const env = await createEnv({ hash: '#/settings' });
    await env.waitFor(() => env.$('#idle-timeout-select'), { label: 'idle select' });
    const idle = env.loader.load('components/idle');
    const session = env.loader.load('util/session');
    expect(selectedOptionValue(env.$('#idle-timeout-select'))).toBe('30');
    const idleOptions = Array.from(env.$('#idle-timeout-select').querySelectorAll('option'));
    expect(idleOptions.map((o) => o.getAttribute('value'))).toEqual([
      '2',
      '5',
      '15',
      '30',
      '60',
      '240',
      '480',
      'never',
    ]);
    expect(idleOptions.map((o) => o.textContent.trim())).toEqual([
      '2 minutes',
      '5 minutes',
      '15 minutes',
      '30 minutes',
      '1 hour',
      '4 hours',
      '8 hours',
      'Never',
    ]);

    env.change(env.$('#idle-timeout-select'), '60');
    await env.waitFor(() => toastTexts(env).includes('Inactivity timeout updated'), {
      label: 'idle toast',
    });
    const putCalls = env.fetchLog.filter(
      (f) => f.method === 'PUT' && f.url === '/api/account/idle-timeout'
    );
    expect(putCalls).toHaveLength(1);
    expect(JSON.parse(putCalls[0].body)).toEqual({ minutes: 60 });
    expect(env.db.query('SELECT idle_timeout_minutes FROM users').get().idle_timeout_minutes).toBe(60);
    expect(storeFor(env).getAll('account_settings')[0].idleTimeoutMinutes).toBe(60);
    expect(idle.getState().timeoutMinutes).toBe(60);
    expect(session.getState().idleTimeoutMinutes).toBe(60);

    env.change(env.$('#idle-timeout-select'), '2');
    await env.waitFor(
      () => storeFor(env).getAll('account_settings')[0].idleTimeoutMinutes === 2,
      { label: '2 minutes persisted' }
    );
    const puts2min = env.fetchLog.filter(
      (f) => f.method === 'PUT' && f.url === '/api/account/idle-timeout'
    );
    expect(JSON.parse(puts2min[puts2min.length - 1].body)).toEqual({ minutes: 2 });
    expect(env.db.query('SELECT idle_timeout_minutes FROM users').get().idle_timeout_minutes).toBe(2);
    expect(idle.getState().timeoutMinutes).toBe(2);
    expect(session.getState().idleTimeoutMinutes).toBe(2);
    expect(selectedOptionValue(env.$('#idle-timeout-select'))).toBe('2');

    env.change(env.$('#idle-timeout-select'), 'never');
    await env.waitFor(
      () => storeFor(env).getAll('account_settings')[0].idleTimeoutMinutes === null,
      { label: 'Never persisted' }
    );
    const puts2 = env.fetchLog.filter(
      (f) => f.method === 'PUT' && f.url === '/api/account/idle-timeout'
    );
    expect(JSON.parse(puts2[puts2.length - 1].body)).toEqual({ minutes: null });
    expect(idle.getState().timeoutMinutes).toBeNull();
    expect(session.getState().idleTimeoutMinutes).toBeNull();
    expect(selectedOptionValue(env.$('#idle-timeout-select'))).toBe('never');

    const api = env.loader.load('api');
    const original = api.account.setIdleTimeout;
    api.account.setIdleTimeout = function () {
      return Promise.reject({ code: 'INTERNAL_ERROR', message: 'Idle update failed' });
    };
    try {
      env.change(env.$('#idle-timeout-select'), '15');
      await env.waitFor(
        () => env.$('#account-settings-error').textContent.includes('Idle update failed'),
        { label: 'inline idle error' }
      );
      expect(selectedOptionValue(env.$('#idle-timeout-select'))).toBe('never');
      expect(env.$('#idle-timeout-select').value).toBe('never');
      expect(storeFor(env).getAll('account_settings')[0].idleTimeoutMinutes).toBeNull();
      expect(idle.getState().timeoutMinutes).toBeNull();
    } finally {
      api.account.setIdleTimeout = original;
    }
  });

  test('reconciles server mirror with encrypted idle timeout once on vault ready', async () => {
    const db = openDatabase(':memory:');
    await seedAccountSettings(db, { currency: 'CAD', idleTimeoutMinutes: 60 });
    const env = await createEnv({ hash: '#/settings', db });
    await env.waitFor(
      () =>
        env.fetchLog.some(
          (f) => f.method === 'PUT' && f.url === '/api/account/idle-timeout'
        ),
      { label: 'sync PUT' }
    );
    await sleep(50);
    const puts = env.fetchLog.filter(
      (f) => f.method === 'PUT' && f.url === '/api/account/idle-timeout'
    );
    expect(puts).toHaveLength(1);
    expect(JSON.parse(puts[0].body)).toEqual({ minutes: 60 });
    expect(env.db.query('SELECT idle_timeout_minutes FROM users').get().idle_timeout_minutes).toBe(60);
    expect(env.loader.load('util/session').getState().idleTimeoutMinutes).toBe(60);
    expect(env.loader.load('components/idle').getState().timeoutMinutes).toBe(60);
  });

  test('import preview/commit use account currency and stamps CAD/JPY with no CSV plaintext', async () => {
    const cadEnv = await createEnv({ hash: '#/import' });
    await cadEnv.waitFor(() => cadEnv.$('#file-input'), { label: 'import file step' });
    await uploadCsv(cadEnv, 'Date;Description;Amount\n2026-03-01;Hidden Shop;-12.34\n');
    await cadEnv.waitFor(() => cadEnv.$('#to-preview'), { label: 'CAD map' });
    cadEnv.click(cadEnv.$('#to-preview'));
    await cadEnv.waitFor(() => cadEnv.$('#commit-button') && !cadEnv.$('#commit-button').disabled, {
      label: 'CAD preview',
    });
    expect(cadEnv.$('#import-preview-table-card').textContent).toContain('$12.34');
    const callsBefore = cadEnv.fetchLog.length;
    cadEnv.click(cadEnv.$('#commit-button'));
    await cadEnv.waitFor(() => cadEnv.$('#start-over'), { label: 'CAD commit done', timeout: 5000 });
    const cadTx = storeFor(cadEnv).getAll('transaction')[0];
    expect(cadTx.currency).toBe('CAD');
    expect(cadTx.amountMinor).toBe(-1234);
    expect(cadTx.fingerprint).toBe(
      await clientCrypto.sha256Hex('2026-03-01\u0000hidden shop\u0000-1234\u0000CAD')
    );
    const cadCommitCalls = cadEnv.fetchLog.slice(callsBefore);
    for (const call of cadCommitCalls) {
      if (call.url === '/api/records/batch') {
        expect(call.body).not.toContain('Hidden Shop');
        expect(call.body).not.toContain('statement.csv');
        expect(call.body).not.toContain('2026-03-01');
      }
    }

    const jpyDb = openDatabase(':memory:');
    await seedAccountSettings(jpyDb, { currency: 'JPY', idleTimeoutMinutes: 30 });
    const jpyEnv = await createEnv({ hash: '#/import', db: jpyDb });
    await jpyEnv.waitFor(() => jpyEnv.$('#file-input'), { label: 'JPY import file step' });
    await uploadCsv(
      jpyEnv,
      'Date;Description;Amount\n2026-03-01;Fractional;-42.5\n2026-03-02;Whole;-42\n'
    );
    await jpyEnv.waitFor(() => jpyEnv.$('#to-preview'), { label: 'JPY map' });
    jpyEnv.click(jpyEnv.$('#to-preview'));
    await jpyEnv.waitFor(() => jpyEnv.$('#commit-button'), { label: 'JPY preview' });
    const previewText = jpyEnv.$('#import-preview-table-card').textContent;
    expect(previewText).toContain('¥42');
    expect(jpyEnv.$$('#import-preview-table-card tbody tr').filter((r) => r.querySelector('.badge.bg-danger')).length).toBe(1);
    expect(jpyEnv.$$('#import-preview-table-card tbody tr').filter((r) => r.querySelector('.badge.bg-success')).length).toBe(1);
    await jpyEnv.waitFor(() => !jpyEnv.$('#commit-button').disabled, { label: 'JPY commit enabled' });
    jpyEnv.click(jpyEnv.$('#commit-button'));
    await jpyEnv.waitFor(() => jpyEnv.$('#start-over'), { label: 'JPY commit done', timeout: 5000 });
    const jpyTxs = storeFor(jpyEnv).getAll('transaction');
    expect(jpyTxs).toHaveLength(1);
    expect(jpyTxs[0].currency).toBe('JPY');
    expect(jpyTxs[0].amountMinor).toBe(-42);
    expect(jpyTxs[0].fingerprint).toBe(
      await clientCrypto.sha256Hex('2026-03-02\u0000whole\u0000-42\u0000JPY')
    );
  }, 30000);
});

describe('017 password change — browser acceptance', () => {
  test('client validation errors make no /api/account/password request', async () => {
    const env = await createEnv({ hash: '#/settings/security' });
    await env.waitFor(() => env.$('#change-password-form'), { label: 'password card' });
    const callsBefore = env.fetchLog.filter((f) => f.url === '/api/account/password').length;

    fillPasswordForm(env, 'test-passphrase-2026', 'new-password-456', 'different-456');
    env.click(env.$('#change-password-submit'));
    await env.waitFor(() => env.$('#change-password-error').textContent.includes('Passwords do not match'), {
      label: 'mismatch error',
    });

    fillPasswordForm(env, 'test-passphrase-2026', 'short', 'short');
    env.click(env.$('#change-password-submit'));
    await env.waitFor(
      () => env.$('#change-password-error').textContent.includes('between 15 and 200'),
      { label: 'short error' }
    );

    fillPasswordForm(env, 'test-passphrase-2026', 'x'.repeat(14), 'x'.repeat(14));
    env.click(env.$('#change-password-submit'));
    await env.waitFor(
      () => env.$('#change-password-error').textContent.includes('Password must be between 15 and 200 characters'),
      { label: '14 character error' }
    );

    fillPasswordForm(env, 'test-passphrase-2026', 'test-passphrase-2026', 'test-passphrase-2026');
    env.click(env.$('#change-password-submit'));
    await env.waitFor(
      () => env.$('#change-password-error').textContent.includes('New password must be different'),
      { label: 'unchanged error' }
    );

    env.type(env.$('#current-password'), '');
    fillPasswordForm(env, '', 'new-password-456', 'new-password-456');
    env.click(env.$('#change-password-submit'));
    await env.waitFor(
      () => env.$('#change-password-error').textContent.includes('Current password is required'),
      { label: 'current required error' }
    );

    expect(env.fetchLog.filter((f) => f.url === '/api/account/password').length).toBe(callsBefore);
  });

  test('blocklisted new password shows the shared PASSWORD_BLOCKED message without changing the password', async () => {
    const env = await createEnv({ hash: '#/settings/security' });
    await env.waitFor(() => env.$('#change-password-form'), { label: 'password card' });
    expect(env.$('#password-card').textContent).toContain('Passwords must be at least 15 characters.');
    expect(env.$('#new-password').closest('.mb-3').textContent).toContain('Use at least 15 characters.');
    const hashBefore = env.db.query('SELECT password_hash FROM users').get().password_hash;
    const requestsBefore = env.fetchLog.filter((f) => f.url === '/api/account/password').length;
    fillPasswordForm(env, FIXTURE_PASSWORD, 'passwordpassword', 'passwordpassword', SECRET_KEY_FORMATTED);
    env.click(env.$('#change-password-submit'));
    await env.waitFor(
      () =>
        env.$('#change-password-error').textContent.includes(
          'This password is too common or easy to guess. Choose a different password.'
        ),
      { label: 'blocked password message' }
    );
    expect(env.fetchLog.filter((f) => f.url === '/api/account/password').length).toBe(requestsBefore);
    expect(env.db.query('SELECT password_hash FROM users').get().password_hash).toBe(hashBefore);
  });

  test('changes password: new vault envelope, toast, sessions refresh, new password unlock and old fails', async () => {
    const env = await createEnv({ hash: '#/settings/security' });
    await env.waitFor(() => env.$('#sessions-table tr[data-current="true"]'), { label: 'sessions' });
    const other = createSession(env.db, env.db.query('SELECT id FROM users LIMIT 1').get().id, 'Other Browser');
    await env.goto('#/transactions');
    await env.goto('#/settings/security');
    await env.waitFor(() => env.$$('#sessions-table tr[data-session-id]').length === 2, {
      label: 'two sessions',
    });
    await seedTransaction(env, { occurredOn: YEAR + '-03-05', title: 'Keep My Data', amountMinor: -1000 });
    const oldVault = env.db.query('SELECT * FROM data_vault WHERE user_id = ?').get(env.db.query('SELECT id FROM users LIMIT 1').get().id);

    fillPasswordForm(env, FIXTURE_PASSWORD, 'new-password-456', 'new-password-456', SECRET_KEY_FORMATTED);
    env.click(env.$('#change-password-submit'));
    await env.waitFor(() => toastTexts(env).includes('Password changed'), { label: 'password toast' });
    await env.waitFor(() => env.$$('#sessions-table tr[data-session-id]').length === 1, {
      label: 'other session removed',
    });

    const call = env.fetchLog.find((f) => f.method === 'POST' && f.url === '/api/account/password');
    expect(call).toBeTruthy();
    const sent = JSON.parse(call.body);
    expect(sent.currentPassword).toBe(FIXTURE_PASSWORD);
    expect(sent.newPassword).toBe('new-password-456');
    expect(sent.vault.version).toBe(3);
    expect(sent.vault.alg).toBe('AES-GCM');
    expect(sent.vault.kdf).toBe('2SKD-PBKDF2-SHA-256+HKDF-SHA-256');
    expect(sent.vault.iterations).toBe(650000);
    expect(sent.vault.salt).not.toBe(oldVault.salt);
    expect(sent.vault.iv).not.toBe(oldVault.iv);
    expect(sent.vault.ciphertext).not.toBe(oldVault.ciphertext);
    expect(env.$('#current-password').value).toBe('');
    expect(env.$('#new-password').value).toBe('');
    expect(env.$('#confirm-password').value).toBe('');
    expect(env.$('#change-password-error').textContent.trim()).toBe('');
    expect(env.$('#nav-user-menu .app-avatar')).toBeTruthy();
    expect(env.$('#nav-user-email')).toBeNull();
    expect(env.db.query('SELECT COUNT(*) AS c FROM sessions').get().c).toBe(1);
    expect(env.db.query('SELECT COUNT(*) AS c FROM sessions WHERE id = ?').get(other.id).c).toBe(0);

    const newVault = env.db.query('SELECT * FROM data_vault WHERE user_id = ?').get(env.db.query('SELECT id FROM users LIMIT 1').get().id);
    expect(newVault.salt).toBe(sent.vault.salt);
    expect(newVault.ciphertext).toBe(sent.vault.ciphertext);

    // Old password cannot unwrap the new vault envelope; new password unwraps the same DEK.
    const oldKek = await clientCrypto.deriveKek(
      FIXTURE_PASSWORD,
      env.email,
      newVault.salt,
      newVault.iterations,
      env.fixture.secretKey
    );
    let oldUnwrapFailed = false;
    try {
      await clientCrypto.unwrapDek(newVault, oldKek);
    } catch (err) {
      oldUnwrapFailed = true;
    }
    expect(oldUnwrapFailed).toBe(true);
    const newKek = await clientCrypto.deriveKek(
      'new-password-456',
      env.email,
      newVault.salt,
      newVault.iterations,
      env.fixture.secretKey
    );
    const newDek = await clientCrypto.unwrapDek(newVault, newKek);
    const probeId = clientCrypto.generateRecordId();
    const probePayload = { v: 2, kind: 'tag', name: 'probe', color: '#198754', createdAt: new Date().toISOString() };
    const probeEnv = await clientCrypto.encryptRecord(probeId, probePayload, env.fixture.dekKey);
    expect(await clientCrypto.decryptRecord(probeId, probeEnv, newDek)).toEqual(probePayload);

    // A second browser cannot log in with the old password.
    const env2 = await createEnv({ hash: '#/login', db: env.db, auth: false });
    await env2.waitFor(() => env2.$('#login-form'), { label: 'second browser login' });
    env2.type(env2.$('#login-email'), env.email);
    env2.type(env2.$('#login-password'), FIXTURE_PASSWORD);
    if (env2.$('#login-secret-key')) {
      env2.type(env2.$('#login-secret-key'), clientCrypto.formatSecretKey(env.fixture.secretKey));
    }
    env2.click(env2.$('#login-submit'));
    await env2.waitFor(() => env2.$('#auth-error'), { label: 'old password rejected', timeout: 5000 });
    expect(env2.$('#auth-error').textContent).toContain('Invalid email or password');

    // New password + recovery kit (Secret Key) unlocks existing data.
    env2.type(env2.$('#login-email'), env.email);
    env2.type(env2.$('#login-password'), 'new-password-456');
    if (env2.$('#login-secret-key')) {
      env2.type(env2.$('#login-secret-key'), clientCrypto.formatSecretKey(env.fixture.secretKey));
    }
    env2.click(env2.$('#login-submit'));
    await env2.waitFor(() => env2.$('#nav-user-menu'), { label: 'new password login', timeout: 12000 });
    const env2Store = storeFor(env2);
    expect(env2Store.getAll('transaction').some((tx) => tx.title === 'Keep My Data')).toBe(true);
  }, 45000);

  test('remembered browser trusted record matches new vault, reload stays unlocked, stale trusted browser needs Secret Key', async () => {
    const env = await createEnv({ hash: '#/settings/security' });
    await env.waitFor(() => env.$('#sessions-table tr[data-current="true"]'), { label: 'settings' });
    const oldTrusted = env.localStorage.getItem(TRUSTED);
    expect(oldTrusted).toBeTruthy();
    await seedTransaction(env, { occurredOn: YEAR + '-03-05', title: 'Remembered Data', amountMinor: -1000 });

    fillPasswordForm(env, FIXTURE_PASSWORD, 'new-password-456', 'new-password-456', SECRET_KEY_FORMATTED);
    env.click(env.$('#change-password-submit'));
    await env.waitFor(() => toastTexts(env).includes('Password changed'), { label: 'password toast' });
    const newVault = env.db.query('SELECT * FROM data_vault WHERE user_id = ?').get(env.db.query('SELECT id FROM users LIMIT 1').get().id);
    const newFingerprint = await clientCrypto.vaultFingerprint(newVault);
    const marker = JSON.parse(env.localStorage.getItem(TRUSTED));
    expect(marker).toEqual({
      version: 3,
      deviceId: JSON.parse(oldTrusted).deviceId,
      vaultFingerprint: newFingerprint,
    });
    const changedHint = JSON.parse(env.localStorage.getItem(HINT));
    expect(changedHint).toEqual({ version: 1, email: env.email, vaultFingerprint: newFingerprint });
    const trustedRecord = env.deviceStore.getRecord();
    expect(trustedRecord.vaultFingerprint).toBe(newFingerprint);
    expect(trustedRecord.dekKey).toBe(env.fixture.dekKey);
    expect(trustedRecord.dekKey.extractable).toBe(false);

    // Page reload with the same database/storage stays unlocked.
    const reload = await createEnv({
      hash: '#/transactions',
      db: env.db,
      storage: env.window.localStorage,
    });
    await reload.waitFor(() => reload.$('#app').textContent.includes('Remembered Data'), {
      label: 'reload stays unlocked',
      timeout: 10000,
    });
    expect(reload.$('#login-form')).toBeNull();

    // Another browser with the stale trusted record and deleted session must use the Secret Key.
    const stale = await createEnv({
      hash: '#/login',
      db: env.db,
      auth: false,
      localStorageData: { [TRUSTED]: oldTrusted },
    });
    await stale.waitFor(() => stale.$('#login-form'), { label: 'stale browser login' });
    expect(stale.$('#login-secret-key-group')).toBeTruthy();
    stale.type(stale.$('#login-email'), env.email);
    stale.type(stale.$('#login-password'), 'new-password-456');
    stale.click(stale.$('#login-submit'));
    await stale.waitFor(() => stale.$('#auth-error'), { label: 'stale mismatch error', timeout: 6000 });
    expect(stale.$('#auth-error').textContent).toContain('Incorrect password or Secret Key.');
    await stale.waitFor(() => stale.$('#login-secret-key-group'), { label: 'Secret Key field appears' });
    stale.type(stale.$('#login-email'), env.email);
    stale.type(stale.$('#login-password'), 'new-password-456');
    stale.type(stale.$('#login-secret-key'), clientCrypto.formatSecretKey(env.fixture.secretKey));
    stale.click(stale.$('#login-submit'));
    await stale.waitFor(() => stale.$('#nav-user-menu'), { label: 'stale browser unlocks with Secret Key', timeout: 12000 });
  }, 45000);

  test('wrong current password shows inline error and changes nothing', async () => {
    const env = await createEnv({ hash: '#/settings/security' });
    await env.waitFor(() => env.$('#change-password-form'), { label: 'password form' });
    const beforeVault = env.db.query('SELECT * FROM data_vault WHERE user_id = ?').get(env.db.query('SELECT id FROM users LIMIT 1').get().id);
    const beforeHash = env.db.query('SELECT password_hash FROM users').get().password_hash;
    const callsBefore = env.fetchLog.filter((f) => f.url === '/api/account/password').length;
    fillPasswordForm(env, 'wrong-password', 'new-password-456', 'new-password-456', SECRET_KEY_FORMATTED);
    env.click(env.$('#change-password-submit'));
    await env.waitFor(
      () => env.$('#change-password-error').textContent.includes('Current password or Secret Key is incorrect.'),
      { label: 'wrong current error' }
    );
    expect(env.fetchLog.filter((f) => f.url === '/api/account/password').length).toBe(callsBefore);
    expect(env.db.query('SELECT * FROM data_vault WHERE user_id = ?').get(env.db.query('SELECT id FROM users LIMIT 1').get().id)).toEqual(beforeVault);
    expect(env.db.query('SELECT password_hash FROM users').get().password_hash).toBe(beforeHash);
    expect(env.$('#login-form')).toBeNull();
    expect(env.$('#nav-user-menu .app-avatar')).toBeTruthy();
    expect(env.$('#nav-user-email')).toBeNull();
    expect(env.$('#change-password-submit').disabled).toBe(false);
  });

  test('login and setup pages have no forgot-password/email reset flow', async () => {
    const db = openDatabase(':memory:');
    seedUser(db, { email: 'me@example.com', passwordHash: await hashPassword('test-passphrase-2026') });
    const envLogin = await createEnv({ hash: '#/login', db, auth: false });
    await envLogin.waitFor(() => envLogin.$('#login-form'), { label: 'login form' });
    expect(envLogin.document.body.textContent).not.toMatch(/forgot password|reset password|email reset/i);
    expect(envLogin.$('#login-reset-data')).toBeNull();
    const envSetup = await createEnv({ hash: '#/setup', auth: false });
    await envSetup.waitFor(() => envSetup.$('#setup-form'), { label: 'setup form' });
    expect(envSetup.document.body.textContent).not.toMatch(/forgot password|reset password/i);
    await sleep(30);
  });
});

describe('017 delete data & delete account — browser acceptance', () => {
  async function seedDeleteDb() {
    const db = openDatabase(':memory:');
    const tag = await seedTag(db, 'secret-tag', '#198754');
    const manualTag = await seedTag(db, 'manual-tag', '#0d6efd');
    await seedRule(db, { tagId: tag, pattern: 'SECRET_PATTERN_MARKER' });
    const batchId = await seedRecord(db, 'import_batch', {
      filename: 'file.csv',
      byteSize: 100,
      encoding: 'utf-8',
      status: 'committed',
      rowCount: 1,
      importedCount: 1,
      duplicateCount: 0,
      errorCount: 0,
      options: {},
      warnings: [],
      createdAt: new Date().toISOString(),
      committedAt: new Date().toISOString(),
    });
    const txId = await seedTransaction(db, {
      occurredOn: YEAR + '-03-05',
      title: 'Secret Title',
      amountMinor: -1000,
      comment: 'keep my note',
      tags: [
        { tagId: tag, source: 'rule', createdAt: new Date().toISOString() },
        { tagId: manualTag, source: 'manual', createdAt: new Date().toISOString() },
      ],
      importBatchId: batchId,
      sourceRow: 7,
    });
    await seedTransaction(db, {
      occurredOn: YEAR + '-03-06',
      title: 'Second Title',
      amountMinor: -2000,
      importBatchId: batchId,
      sourceRow: 8,
    });
    await seedRedactionRule(db, { position: 0, match: 'word', pattern: 'Secret', replacement: '***' });
    await seedAccountSettings(db, { currency: 'CAD', idleTimeoutMinutes: 30 });
    return { db, tag, manualTag, batchId, txId };
  }

  test('danger zone is the last card and delete-data modal counts/gating behave', async () => {
    const { db } = await seedDeleteDb();
    const env = await createEnv({ hash: '#/settings', db });
    await env.waitFor(() => env.$('#danger-zone-card'), { label: 'danger zone' });
    const children = Array.from(env.$('#settings-view').children).map((el) => el.id);
    expect(children).toEqual(['settings-alert', 'settings-layout', 'settings-modals']);
    const accountCards = Array.from(
      env.$('#settings-section-account').querySelectorAll(':scope > .app-card')
    ).map((el) => el.id);
    expect(accountCards).toEqual([
      'account-details-card',
      'account-settings-card',
      'appearance-card',
      'storage-card',
      'data-card',
      'danger-zone-card',
    ]);
    expect(accountCards[accountCards.length - 1]).toBe('danger-zone-card');
    expect(env.$('#delete-data-button').classList.contains('btn-outline-danger')).toBe(true);
    expect(env.$('#delete-account-button').classList.contains('btn-outline-danger')).toBe(true);

    const store = storeFor(env);
    env.click(env.$('#delete-data-button'));
    await env.waitFor(() => env.$('#delete-data-modal'), { label: 'delete data modal' });
    const counts = {
      transactions: store.getAll('transaction').length,
      tags: store.getAll('tag').length,
      tagRules: store.getAll('tag_rule').length,
      redactionRules: store.getAll('redaction_rule').length,
      importBatches: store.getAll('import_batch').length,
    };
    expect(env.$('#delete-data-transactions').checked).toBe(false);
    expect(env.$('#delete-data-tags').checked).toBe(false);
    expect(env.$('#delete-data-tag-rules').checked).toBe(false);
    expect(env.$('#delete-data-redaction-rules').checked).toBe(false);
    expect(env.$('#delete-data-import-batches').checked).toBe(false);
    expect(env.$('#delete-data-transactions').closest('.form-check').textContent).toContain(
      String(counts.transactions)
    );
    expect(env.$('#delete-data-tags').closest('.form-check').textContent).toContain(String(counts.tags));
    expect(env.$('#delete-data-tag-rules').closest('.form-check').textContent).toContain(String(counts.tagRules));
    expect(env.$('#delete-data-redaction-rules').closest('.form-check').textContent).toContain(
      String(counts.redactionRules)
    );
    expect(env.$('#delete-data-import-batches').closest('.form-check').textContent).toContain(
      String(counts.importBatches)
    );
    expect(env.$('#delete-data-confirm').disabled).toBe(true);
    env.check(env.$('#delete-data-redaction-rules'), true);
    expect(env.$('#delete-data-confirm').disabled).toBe(true);
    env.type(env.$('#delete-data-password'), 'test-passphrase-2026');
    expect(env.$('#delete-data-confirm').disabled).toBe(false);
    env.check(env.$('#delete-data-redaction-rules'), false);
    expect(env.$('#delete-data-confirm').disabled).toBe(true);
    const batchBefore = batchCalls(env).length;
    env.click(env.$('#delete-data-cancel'));
    await env.waitFor(() => env.$('#delete-data-modal') === null, { label: 'delete data closed' });
    expect(batchCalls(env).length).toBe(batchBefore);
    expect(storeFor(env).getAll('transaction').length).toBe(2);

    // Empty categories are disabled.
    const emptyDb = openDatabase(':memory:');
    const emptyEnv = await createEnv({ hash: '#/settings', db: emptyDb });
    await emptyEnv.waitFor(() => emptyEnv.$('#delete-data-button'), { label: 'empty danger zone' });
    emptyEnv.click(emptyEnv.$('#delete-data-button'));
    await emptyEnv.waitFor(() => emptyEnv.$('#delete-data-modal'), { label: 'empty delete modal' });
    expect(emptyEnv.$('#delete-data-transactions').disabled).toBe(true);
    expect(emptyEnv.$('#delete-data-confirm').disabled).toBe(true);
  });

  test('deleting Transactions + Tag rules removes them with opaque batches while keeping other data', async () => {
    const { db } = await seedDeleteDb();
    const env = await createEnv({ hash: '#/settings', db });
    await env.waitFor(() => env.$('#delete-data-button'), { label: 'danger zone' });
    const callsBefore = env.fetchLog.length;
    env.click(env.$('#delete-data-button'));
    await env.waitFor(() => env.$('#delete-data-modal'), { label: 'modal' });
    env.check(env.$('#delete-data-transactions'), true);
    env.check(env.$('#delete-data-tag-rules'), true);
    env.type(env.$('#delete-data-password'), FIXTURE_PASSWORD);
    env.click(env.$('#delete-data-confirm'));
    await env.waitFor(() => toastTexts(env).includes('Selected data deleted'), { label: 'deleted toast' });
    await env.waitFor(() => env.$('#delete-data-modal') === null, { label: 'modal closed' });
    const store = storeFor(env);
    expect(store.getAll('transaction')).toHaveLength(0);
    expect(store.getAll('tag_rule')).toHaveLength(0);
    expect(store.getAll('tag')).toHaveLength(2);
    expect(store.getAll('redaction_rule')).toHaveLength(1);
    expect(store.getAll('import_batch')).toHaveLength(1);
    expect(store.getAll('account_settings')).toHaveLength(1);
    expect(env.db.query('SELECT COUNT(*) AS c FROM data_vault').get().c).toBe(1);
    const recordsUtil = env.loader.load('util/records');
    expect(recordsUtil.validateAll(store.getAll())).toBe(true);
    const newCalls = env.fetchLog.slice(callsBefore);
    const newBatchCalls = newCalls.filter((f) => f.url === '/api/records/batch');
    expect(newBatchCalls.length).toBeGreaterThan(0);
    for (const call of newBatchCalls) {
      expect(call.body).not.toContain('Secret Title');
      expect(call.body).not.toContain('second title');
      expect(call.body).not.toContain('secret-tag');
      const parsed = JSON.parse(call.body);
      expect(Array.isArray(parsed.deletes)).toBe(true);
      for (const id of parsed.deletes) expect(id).toMatch(/^[0-9a-f]{32}$/);
    }
  });

  test('deleting Tags clears assignments and rules; Tag rules keeps manual tags; Import history nulls links; Redaction rules deletes only rules', async () => {
    // Tags selected.
    const tagsSetup = await seedDeleteDb();
    const tagsEnv = await createEnv({ hash: '#/settings', db: tagsSetup.db });
    await tagsEnv.waitFor(() => tagsEnv.$('#delete-data-button'), { label: 'tags danger zone' });
    tagsEnv.click(tagsEnv.$('#delete-data-button'));
    await tagsEnv.waitFor(() => tagsEnv.$('#delete-data-modal'), { label: 'tags modal' });
    tagsEnv.check(tagsEnv.$('#delete-data-tags'), true);
    tagsEnv.type(tagsEnv.$('#delete-data-password'), FIXTURE_PASSWORD);
    tagsEnv.click(tagsEnv.$('#delete-data-confirm'));
    await tagsEnv.waitFor(() => tagsEnv.$('#delete-data-modal') === null, { label: 'tags closed' });
    const tagsStore = storeFor(tagsEnv);
    expect(tagsStore.getAll('tag')).toHaveLength(0);
    expect(tagsStore.getAll('tag_rule')).toHaveLength(0);
    expect(tagsStore.getAll('transaction')).toHaveLength(2);
    for (const tx of tagsStore.getAll('transaction')) expect(tx.tags).toEqual([]);
    expect(tagsStore.getAll('transaction').some((tx) => tx.comment === 'keep my note')).toBe(true);
    expect(tagsStore.getAll('transaction').every((tx) => tx.v === 2)).toBe(true);
    expect(tagsEnv.loader.load('util/records').validateAll(tagsStore.getAll())).toBe(true);

    // Tag rules selected alone: manual assignments remain.
    const rulesDb = openDatabase(':memory:');
    const tag = await seedTag(rulesDb, 'keep-tag');
    await seedRule(rulesDb, { tagId: tag, pattern: 'REWE' });
    const manualTx = await seedTransaction(rulesDb, {
      title: 'REWE Manual',
      amountMinor: -1000,
      tags: [{ tagId: tag, source: 'manual', createdAt: new Date().toISOString() }],
    });
    await assignTag(rulesDb, manualTx, tag, 'rule');
    const rulesEnv = await createEnv({ hash: '#/settings', db: rulesDb });
    await rulesEnv.waitFor(() => rulesEnv.$('#delete-data-button'), { label: 'rules danger' });
    rulesEnv.click(rulesEnv.$('#delete-data-button'));
    await rulesEnv.waitFor(() => rulesEnv.$('#delete-data-modal'), { label: 'rules modal' });
    rulesEnv.check(rulesEnv.$('#delete-data-tag-rules'), true);
    rulesEnv.type(rulesEnv.$('#delete-data-password'), FIXTURE_PASSWORD);
    rulesEnv.click(rulesEnv.$('#delete-data-confirm'));
    await rulesEnv.waitFor(() => rulesEnv.$('#delete-data-modal') === null, { label: 'rules closed' });
    const rulesStore = storeFor(rulesEnv);
    expect(rulesStore.getAll('tag_rule')).toHaveLength(0);
    expect(rulesStore.getAll('tag')).toHaveLength(1);
    const keptTx = rulesStore.get(manualTx);
    expect(keptTx.tags).toHaveLength(1);
    expect(keptTx.tags[0].source).toBe('manual');
    expect(keptTx.comment).toBe('');
    expect(keptTx.v).toBe(2);

    // Import history selected: batches removed and links nulled; sourceRow kept.
    const importSetup = await seedDeleteDb();
    const importEnv = await createEnv({ hash: '#/settings', db: importSetup.db });
    await importEnv.waitFor(() => importEnv.$('#delete-data-button'), { label: 'import danger' });
    importEnv.click(importEnv.$('#delete-data-button'));
    await importEnv.waitFor(() => importEnv.$('#delete-data-modal'), { label: 'import modal' });
    importEnv.check(importEnv.$('#delete-data-import-batches'), true);
    importEnv.type(importEnv.$('#delete-data-password'), FIXTURE_PASSWORD);
    importEnv.click(importEnv.$('#delete-data-confirm'));
    await importEnv.waitFor(() => importEnv.$('#delete-data-modal') === null, { label: 'import closed' });
    const importStore = storeFor(importEnv);
    expect(importStore.getAll('import_batch')).toHaveLength(0);
    expect(importStore.getAll('transaction')).toHaveLength(2);
    for (const tx of importStore.getAll('transaction')) {
      expect(tx.importBatchId).toBeNull();
      expect([7, 8]).toContain(tx.sourceRow);
      expect(tx.v).toBe(2);
    }
    expect(importStore.getAll('transaction').some((tx) => tx.comment === 'keep my note')).toBe(true);
    expect(importEnv.loader.load('util/records').validateAll(importStore.getAll())).toBe(true);

    // Redaction rules selected: only redaction rules removed.
    const redSetup = await seedDeleteDb();
    const redEnv = await createEnv({ hash: '#/settings', db: redSetup.db });
    await redEnv.waitFor(() => redEnv.$('#delete-data-button'), { label: 'redaction danger' });
    redEnv.click(redEnv.$('#delete-data-button'));
    await redEnv.waitFor(() => redEnv.$('#delete-data-modal'), { label: 'redaction modal' });
    redEnv.check(redEnv.$('#delete-data-redaction-rules'), true);
    redEnv.type(redEnv.$('#delete-data-password'), FIXTURE_PASSWORD);
    redEnv.click(redEnv.$('#delete-data-confirm'));
    await redEnv.waitFor(() => redEnv.$('#delete-data-modal') === null, { label: 'redaction closed' });
    const redStore = storeFor(redEnv);
    expect(redStore.getAll('redaction_rule')).toHaveLength(0);
    expect(redStore.getAll('transaction')).toHaveLength(2);
    expect(redStore.getAll('tag')).toHaveLength(2);
    expect(redStore.getAll('tag_rule')).toHaveLength(1);
    expect(redStore.getAll('import_batch')).toHaveLength(1);
    expect(redStore.getAll('account_settings')).toHaveLength(1);
  }, 40000);

  test('delete data with wrong password shows Incorrect password and leaves everything intact', async () => {
    const { db } = await seedDeleteDb();
    const env = await createEnv({ hash: '#/settings', db });
    await env.waitFor(() => env.$('#delete-data-button'), { label: 'danger' });
    const countBefore = env.db.query('SELECT COUNT(*) AS c FROM encrypted_records').get().c;
    env.click(env.$('#delete-data-button'));
    await env.waitFor(() => env.$('#delete-data-modal'), { label: 'modal' });
    env.check(env.$('#delete-data-tags'), true);
    env.type(env.$('#delete-data-password'), 'wrong-password');
    const batchBefore = batchCalls(env).length;
    env.click(env.$('#delete-data-confirm'));
    await env.waitFor(
      () => env.$('#delete-data-error').textContent.includes('Incorrect password'),
      { label: 'verify error' }
    );
    expect(env.$('#delete-data-modal')).toBeTruthy();
    expect(env.$('#delete-data-confirm').disabled).toBe(false);
    expect(env.db.query('SELECT COUNT(*) AS c FROM encrypted_records').get().c).toBe(countBefore);
    expect(batchCalls(env).length).toBe(batchBefore);
    const records = await env.apiCall('GET', '/api/records');
    expect(Array.isArray(records.items)).toBe(true);
  });

  test('delete account requires password, clears trusted device/store and returns to setup where setup works again', async () => {
    const db = openDatabase(':memory:');
    await seedTransaction(db, { title: 'Delete Me Secret', amountMinor: -1000 });
    const env = await createEnv({ hash: '#/settings', db });
    await env.waitFor(() => env.$('#delete-account-button'), { label: 'danger' });
    expect(env.localStorage.getItem(TRUSTED)).toBeTruthy();
    expect(env.localStorage.getItem(HINT)).toBeTruthy();
    env.click(env.$('#delete-account-button'));
    await env.waitFor(() => env.$('#delete-account-modal'), { label: 'delete account modal' });
    expect(env.$('#delete-account-confirm').disabled).toBe(true);
    env.type(env.$('#delete-account-password'), 'wrong-password');
    env.click(env.$('#delete-account-confirm'));
    await env.waitFor(
      () => env.$('#delete-account-error').textContent.includes('Incorrect password'),
      { label: 'wrong account password' }
    );
    expect(env.$('#delete-account-modal')).toBeTruthy();
    expect(env.db.query('SELECT COUNT(*) AS c FROM users').get().c).toBe(1);

    env.type(env.$('#delete-account-password'), FIXTURE_PASSWORD);
    env.click(env.$('#delete-account-confirm'));
    await env.waitFor(() => env.window.location.hash === '#/join', { label: 'join hash after delete', timeout: 5000 });
    await env.waitFor(() => env.$('#setup-form'), { label: 'join form after delete' });
    expect(env.localStorage.getItem(TRUSTED)).toBeNull();
    expect(env.localStorage.getItem(HINT)).toBeNull();
    expect(storeFor(env).count()).toBe(0);
    expect(env.$('#app').textContent).not.toContain('Delete Me Secret');
    const sessionData = await env.apiCall('GET', '/api/session');
    expect(sessionData.setupRequired).toBe(true);
    expect(sessionData.authenticated).toBe(false);

    let loginErr = null;
    try {
      await env.apiCall('POST', '/api/session/login', { email: 'test@example.com', password: 'test-passphrase-2026' });
    } catch (err) {
      loginErr = err;
    }
    expect(loginErr).toBeTruthy();
    expect(loginErr.message).toContain('Invalid email or password');
    expect(loginErr.message).not.toContain('SETUP_REQUIRED');

    await env.waitFor(() => toastTexts(env).includes('Account deleted'), { label: 'account deleted toast' });
    // A new invite can create another account and vault again.
    const newInvite = createInvite(env.db, { email: 'fresh@example.com' });
    await env.goto(
      `#/join?code=${encodeURIComponent(newInvite.token)}&email=${encodeURIComponent('fresh@example.com')}`
    );
    await submitSetupAndConfirm(env, 'fresh@example.com', 'test-passphrase-2026');
    expect(env.$('#nav-user-email')).toBeNull();
    expect(env.$('#nav-user-menu .app-avatar').textContent.trim()).toBe('F');
    expect(env.$('#app-topbar').textContent).not.toContain('fresh@example.com');
    expect(env.db.query('SELECT COUNT(*) AS c FROM data_vault').get().c).toBe(1);
  }, 40000);

  test('account deleted from another browser clears this browser trusted device and routes to setup', async () => {
    const env1 = await createEnv({ hash: '#/settings/security' });
    await env1.waitFor(() => env1.$('#sessions-table tr[data-current="true"]'), { label: 'settings' });
    const trusted = env1.localStorage.getItem(TRUSTED);
    const staleToken = env1.auth.token;
    env1.db.run('DELETE FROM encrypted_records');
    env1.db.run('DELETE FROM data_vault');
    env1.db.run('DELETE FROM sessions');
    env1.db.run('DELETE FROM users');
    env1.db.query(
      "INSERT INTO app_meta (key, value) VALUES ('data_migration', 'done') ON CONFLICT(key) DO UPDATE SET value = 'excluded'"
    ).run();

    const env2 = await createEnv({
      hash: '#/transactions',
      db: env1.db,
      auth: false,
      sessionToken: staleToken,
      localStorageData: { [TRUSTED]: trusted },
    });
    await env2.waitFor(() => env2.$('#login-form'), { label: 'other browser routed to login', timeout: 8000 });
    expect(env2.window.location.hash).toBe('#/login?next=%2Ftransactions');
    expect(env2.$('#login-invite-only')).toBeNull();
    expect(env2.$('#login-email').value).toBe('');
    expect(env2.$('#login-secret-key-group').classList.contains('d-none')).toBe(false);
    expect(env2.$('#transactions-table')).toBeNull();
    expect(storeFor(env2).count()).toBe(0);
    await sleep(30);
  });

  test('all account settings/delete/password/idle traffic stays on allowed paths and leaks no plaintext', async () => {
    const db = openDatabase(':memory:');
    const tag = await seedTag(db, 'secret-tag');
    await seedRule(db, { tagId: tag, pattern: 'SECRET_PATTERN_MARKER' });
    await seedTransaction(db, {
      occurredOn: YEAR + '-03-05',
      title: 'Secret Title',
      amountMinor: -1000,
    });
    await seedRedactionRule(db, { position: 0, pattern: 'Secret', replacement: '***' });
    const env = await createEnv({ hash: '#/settings', db });
    await env.waitFor(() => env.$('#currency-select'), { label: 'settings load' });

    env.change(env.$('#currency-select'), 'EUR');
    await env.waitFor(() => toastTexts(env).includes('Currency updated'), { label: 'currency toast' });
    env.change(env.$('#idle-timeout-select'), '60');
    await env.waitFor(() => toastTexts(env).includes('Inactivity timeout updated'), { label: 'idle toast' });

    env.click(env.$('#delete-data-button'));
    await env.waitFor(() => env.$('#delete-data-modal'), { label: 'delete modal' });
    env.check(env.$('#delete-data-redaction-rules'), true);
    env.type(env.$('#delete-data-password'), FIXTURE_PASSWORD);
    env.click(env.$('#delete-data-confirm'));
    await env.waitFor(() => env.$('#delete-data-modal') === null, { label: 'delete closed' });

    await env.goto('#/settings/security');
    await env.waitFor(() => env.$('#change-password-form'), { label: 'password card' });
    fillPasswordForm(env, FIXTURE_PASSWORD, 'new-password-456', 'new-password-456', SECRET_KEY_FORMATTED);
    env.click(env.$('#change-password-submit'));
    await env.waitFor(() => toastTexts(env).includes('Password changed'), { label: 'password toast' });

    const allowed = /^\/api\/(session|sessions|trusted-devices|passkeys|account|vault|records|migration)(\/|\?|$)/;
    const markers = [
      'Secret Title',
      'secret-tag',
      'SECRET_PATTERN_MARKER',
      'Secret',
      'file.csv',
      env.fixture.secretKey,
      clientCrypto.formatSecretKey(env.fixture.secretKey),
    ];
    expect(env.fetchLog.length).toBeGreaterThan(0);
    for (const call of env.fetchLog) {
      expect(call.url, call.method + ' ' + call.url).toMatch(allowed);
      if (!call.body) continue;
      for (const marker of markers) {
        expect(call.body, call.method + ' ' + call.url).not.toContain(marker);
      }
      if (call.url === '/api/account/idle-timeout') {
        expect(JSON.parse(call.body)).toEqual({ minutes: 60 });
        continue;
      }
      expect(call.body).not.toContain('"currency"');
      expect(call.body).not.toContain('"idleTimeoutMinutes"');
      expect(call.body).not.toContain('"minutes"');
    }
    const dbDump = JSON.stringify(env.db.query('SELECT * FROM encrypted_records').all());
    for (const marker of ['Secret Title', 'secret-tag', 'SECRET_PATTERN_MARKER', 'file.csv']) {
      expect(dbDump).not.toContain(marker);
    }
    const vaultDump = JSON.stringify(env.db.query('SELECT * FROM data_vault').all());
    expect(vaultDump).not.toContain(FIXTURE_PASSWORD);
    expect(vaultDump).not.toContain('new-password-456');
  }, 35000);

describe('022 conditional password change — browser acceptance', () => {
  test('in-memory Secret Key session hides the Secret Key field, shows note and uses it without creating a marker when not remembered', async () => {
    const db = openDatabase(':memory:');
    seedUser(db, { email: 'rememberless@example.com', passwordHash: await hashPassword(FIXTURE_PASSWORD) });
    const fixture = await (async () => {
      const { ensureFixtureVault } = await import('./crypto-fixtures.js');
      return ensureFixtureVault(db, { email: 'rememberless@example.com', password: FIXTURE_PASSWORD });
    })();
    const env = await createEnv({ hash: '#/login', db, auth: false });
    await env.waitFor(() => env.$('#login-form'), { label: 'login form' });
    env.type(env.$('#login-email'), 'rememberless@example.com');
    env.type(env.$('#login-password'), FIXTURE_PASSWORD);
    env.type(env.$('#login-secret-key'), clientCrypto.formatSecretKey(fixture.secretKey));
    env.check(env.$('#login-remember-device'), false);
    env.click(env.$('#login-submit'));
    await env.waitFor(() => env.$('#nav-user-menu'), { label: 'logged in without remembering', timeout: 12000 });
    expect(env.localStorage.getItem(TRUSTED)).toBeNull();
    expect(env.deviceStore.getRecord()).toBeNull();
    await env.goto('#/settings/security');
    await env.waitFor(() => env.$('#change-password-form'), { label: 'password card' });
    expect(env.loader.load('components/vault').getSecretKey()).toBe(fixture.secretKey);
    expect(env.$('#change-password-secret-group')).toBeNull();
    expect(env.$('#change-password-secret-key')).toBeNull();
    const note = env.$('#change-password-secret-in-memory');
    expect(note).toBeTruthy();
    expect(note.textContent.trim()).toBe('Using the Secret Key from this session.');
    expect(env.$('#password-card').textContent).toContain(
      'Passwords must be at least 15 characters. Changing your password re-encrypts your vault with the new password and your Secret Key. Other browsers will be signed out and need the new password.'
    );

    const oldVault = env.db.query('SELECT * FROM data_vault WHERE user_id = ?').get(env.db.query('SELECT id FROM users LIMIT 1').get().id);
    fillPasswordForm(env, FIXTURE_PASSWORD, 'new-password-456', 'new-password-456');
    env.click(env.$('#change-password-submit'));
    await env.waitFor(() => toastTexts(env).includes('Password changed'), { label: 'password toast' });
    const call = env.fetchLog.find((f) => f.method === 'POST' && f.url === '/api/account/password');
    expect(call).toBeTruthy();
    const sent = JSON.parse(call.body);
    expect(sent.currentPassword).toBe(FIXTURE_PASSWORD);
    expect(sent.newPassword).toBe('new-password-456');
    expect(sent.vault.salt).not.toBe(oldVault.salt);
    expect(sent.vault.iv).not.toBe(oldVault.iv);
    expect(sent.vault.ciphertext).not.toBe(oldVault.ciphertext);
    expect(env.localStorage.getItem(TRUSTED)).toBeNull();
    expect(env.deviceStore.getRecord()).toBeNull();
    expect(env.$('#change-password-secret-key')).toBeNull();
  }, 45000);

  test('after reload/device unlock Secret Key is required: missing/malformed and wrong show errors without API calls; valid change updates vault+marker and keeps the same key', async () => {
    const db = openDatabase(':memory:');
    const env = await createEnv({ hash: '#/settings/security', db });
    await env.waitFor(() => env.$('#change-password-form'), { label: 'password card' });
    expect(env.loader.load('components/vault').getSecretKey()).toBeNull();
    expect(env.$('#change-password-secret-group')).toBeTruthy();
    expect(env.$('#change-password-secret-key')).toBeTruthy();
    expect(env.$('#change-password-secret-in-memory')).toBeNull();
    expect(env.$('#change-password-secret-group').textContent).toContain(
      'Required to re-encrypt your vault. Found in your recovery kit.'
    );
    const txId = await seedTransaction(env, { occurredOn: YEAR + '-03-05', title: 'Conditional Data', amountMinor: -1000 });
    const passwordCalls = () => env.fetchLog.filter((f) => f.url === '/api/account/password').length;
    const beforeCalls = passwordCalls();

    fillPasswordForm(env, FIXTURE_PASSWORD, 'new-password-456', 'new-password-456');
    env.click(env.$('#change-password-submit'));
    await env.waitFor(
      () => env.$('#change-password-error').textContent.includes('Secret Key must be 32 hexadecimal characters.'),
      { label: 'missing secret error' }
    );
    expect(passwordCalls()).toBe(beforeCalls);

    fillPasswordForm(env, FIXTURE_PASSWORD, 'new-password-456', 'new-password-456', 'not-a-secret');
    env.click(env.$('#change-password-submit'));
    await env.waitFor(
      () => env.$('#change-password-error').textContent.includes('Secret Key must be 32 hexadecimal characters.'),
      { label: 'malformed secret error' }
    );
    expect(passwordCalls()).toBe(beforeCalls);

    fillPasswordForm(env, FIXTURE_PASSWORD, 'new-password-456', 'new-password-456', '0'.repeat(32));
    env.click(env.$('#change-password-submit'));
    await env.waitFor(
      () => env.$('#change-password-error').textContent.includes('Current password or Secret Key is incorrect.'),
      { label: 'wrong secret error' }
    );
    expect(passwordCalls()).toBe(beforeCalls);

    const storedKeyBefore = env.deviceStore.getRecord().dekKey;
    const oldVault = env.db.query('SELECT * FROM data_vault WHERE user_id = ?').get(env.db.query('SELECT id FROM users LIMIT 1').get().id);
    fillPasswordForm(env, FIXTURE_PASSWORD, 'new-password-456', 'new-password-456', SECRET_KEY_FORMATTED);
    env.click(env.$('#change-password-submit'));
    await env.waitFor(() => toastTexts(env).includes('Password changed'), { label: 'password toast' });
    expect(passwordCalls()).toBe(beforeCalls + 1);
    const newVault = env.db.query('SELECT * FROM data_vault WHERE user_id = ?').get(env.db.query('SELECT id FROM users LIMIT 1').get().id);
    expect(newVault.salt).not.toBe(oldVault.salt);
    expect(newVault.iv).not.toBe(oldVault.iv);
    expect(newVault.ciphertext).not.toBe(oldVault.ciphertext);
    const newFingerprint = await clientCrypto.vaultFingerprint(newVault);
    expect(JSON.parse(env.localStorage.getItem(TRUSTED))).toEqual({
      version: 3,
      deviceId: expect.stringMatching(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/),
      vaultFingerprint: newFingerprint,
    });
    const storedAfter = env.deviceStore.getRecord();
    expect(storedAfter.vaultFingerprint).toBe(newFingerprint);
    expect(storedAfter.dekKey).toBe(storedKeyBefore);
    expect(storedAfter.dekKey.extractable).toBe(false);
    // Existing encrypted records still decrypt after the rewrap.
    expect(env.loader.load('components/encrypted-store').get(txId).title).toBe('Conditional Data');
    const row = env.db.query('SELECT * FROM encrypted_records WHERE id = ?').get(txId);
    const payload = await clientCrypto.decryptRecord(txId, row, env.fixture.dekKey);
    expect(payload.title).toBe('Conditional Data');

    // Reload with the same storage stays unlocked with the updated marker.
    const reload = await createEnv({ hash: '#/transactions', db, storage: env.localStorage });
    await reload.waitFor(() => reload.$('#app').textContent.includes('Conditional Data'), {
      label: 'reload after password change',
      timeout: 10000,
    });
    expect(reload.$('#login-form')).toBeNull();
    expect(reload.loader.load('components/vault').getSecretKey()).toBeNull();
  }, 60000);
});
});
