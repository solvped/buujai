import { describe, expect, test } from 'bun:test';
import { openDatabase } from '../../src/server/db/index.js';
import { createEnv, sleep } from './env.js';
import { seedTag, seedTransaction } from './fixtures.js';
import { useTestClock } from '../helpers/clock.js';

useTestClock();

function cardIds(section) {
  return Array.from(section.querySelectorAll(':scope > .app-card')).map((el) => el.id);
}

async function waitSettingsLoaded(env) {
  await env.waitFor(() => env.$('#settings-view'), { label: 'settings view' });
  await env.waitFor(() => env.$('#sessions-table tr[data-session-id]'), {
    label: 'settings sessions loaded',
    timeout: 5000,
  });
}

async function envWithQuota(quota, opts = {}) {
  const env = await createEnv({ hash: '#/transactions', width: opts.width, db: opts.db });
  await env.waitFor(() => env.$('#nav-user-menu'), { label: 'shell' });
  const api = env.loader.load('api');
  api.records.quota = function () {
    if (quota instanceof Error) return Promise.reject({ code: 'ERROR', message: quota.message });
    return Promise.resolve(quota);
  };
  await env.goto('#/settings');
  await env.waitFor(() => env.$('#storage-size-value') || env.$('#storage-error'), {
    label: 'storage card settled',
  });
  return env;
}

describe('047 Settings Account Storage card', () => {
  test('Account card order includes #storage-card between #appearance-card and #data-card', async () => {
    const env = await createEnv({ hash: '#/settings' });
    await waitSettingsLoaded(env);
    await env.waitFor(() => env.$('#storage-size-value'), { label: 'storage loaded' });
    const account = env.$('#settings-section-account');
    expect(cardIds(account)).toEqual([
      'account-details-card',
      'account-settings-card',
      'appearance-card',
      'storage-card',
      'data-card',
      'danger-zone-card',
    ]);
    expect(cardIds(env.$('#settings-section-security'))).toEqual([
      'sessions-card',
      'trusted-devices-card',
      'passkeys-card',
      'password-card',
    ]);
    expect(env.$('#storage-card .app-card-title').textContent.trim()).toBe('Storage');
  });

  test('new account default quota shows 0 B of 32 MB / 0 of 25,000 with zero progress bars and normal tone', async () => {
    const env = await createEnv({ hash: '#/settings' });
    await env.waitFor(() => env.$('#storage-size-value'), { label: 'storage metrics' });
    expect(env.$('#storage-size-value').textContent.trim()).toBe('0 B of 32 MB used (0%)');
    expect(env.$('#storage-records-value').textContent.trim()).toBe('0 of 25,000 used (0%)');
    const sizeProgress = env.$('#storage-size-progress');
    const recordsProgress = env.$('#storage-records-progress');
    for (const progress of [sizeProgress, recordsProgress]) {
      expect(progress.getAttribute('role')).toBe('progressbar');
      expect(progress.getAttribute('aria-valuemin')).toBe('0');
      expect(progress.getAttribute('aria-valuemax')).toBe('100');
      expect(progress.getAttribute('aria-valuenow')).toBe('0');
    }
    expect(sizeProgress.getAttribute('aria-valuetext')).toBe('0 B of 32 MB used (0%)');
    expect(recordsProgress.getAttribute('aria-valuetext')).toBe('0 of 25,000 used (0%)');
    expect(sizeProgress.getAttribute('aria-label')).toBe('Encrypted storage');
    expect(recordsProgress.getAttribute('aria-label')).toBe('Records');
    const sizeBar = env.$('#storage-size-bar');
    const recordsBar = env.$('#storage-records-bar');
    expect(sizeBar.getAttribute('style')).toContain('width: 0%');
    expect(recordsBar.getAttribute('style')).toContain('width: 0%');
    for (const bar of [sizeBar, recordsBar]) {
      expect(bar.classList.contains('app-storage-bar')).toBe(true);
      expect(bar.classList.contains('app-storage-bar--warning')).toBe(false);
      expect(bar.classList.contains('app-storage-bar--danger')).toBe(false);
    }
  });

  test('migrated existing account with 250000 / 268435456 limits formats 256 MB and 250,000', async () => {
    const env = await createEnv({ hash: '#/transactions' });
    await env.waitFor(() => env.$('#nav-user-menu'), { label: 'shell' });
    env.db
      .query('UPDATE users SET quota_max_records = 250000, quota_max_ciphertext_chars = 268435456 WHERE id = ?')
      .run(env.auth.userId);
    await env.goto('#/settings');
    await env.waitFor(() => env.$('#storage-size-value'), { label: 'storage metrics' });
    expect(env.$('#storage-size-value').textContent.trim()).toBe('0 B of 256 MB used (0%)');
    expect(env.$('#storage-records-value').textContent.trim()).toBe('0 of 250,000 used (0%)');
  });

  test('tone thresholds: warning at >=80%, danger at >=95%, independent metrics and clamped over-limit bars', async () => {
    const warningEnv = await envWithQuota({
      used: { records: 96, ciphertextChars: 850 },
      limits: { records: 100, ciphertextChars: 1000 },
    });
    await warningEnv.waitFor(() => warningEnv.$('#storage-size-value'), { label: 'warning metrics' });
    expect(warningEnv.$('#storage-size-value').textContent.trim()).toBe('850 B of 1000 B used (85%)');
    expect(warningEnv.$('#storage-records-value').textContent.trim()).toBe('96 of 100 used (96%)');
    const sizeBar = warningEnv.$('#storage-size-bar');
    const recordsBar = warningEnv.$('#storage-records-bar');
    expect(sizeBar.classList.contains('app-storage-bar--warning')).toBe(true);
    expect(sizeBar.classList.contains('app-storage-bar--danger')).toBe(false);
    expect(recordsBar.classList.contains('app-storage-bar--danger')).toBe(true);
    expect(recordsBar.classList.contains('app-storage-bar--warning')).toBe(false);
    expect(warningEnv.$('#storage-size-progress').getAttribute('aria-valuenow')).toBe('85');
    expect(warningEnv.$('#storage-records-progress').getAttribute('aria-valuenow')).toBe('96');
    expect(sizeBar.getAttribute('style')).toContain('width: 85%');
    expect(recordsBar.getAttribute('style')).toContain('width: 96%');

    const overEnv = await envWithQuota({
      used: { records: 150, ciphertextChars: 1200 },
      limits: { records: 100, ciphertextChars: 1000 },
    });
    await overEnv.waitFor(() => overEnv.$('#storage-size-value'), { label: 'over-limit metrics' });
    expect(overEnv.$('#storage-size-value').textContent.trim()).toBe(
      '1.2 KB of 1000 B used (120%)'
    );
    expect(overEnv.$('#storage-records-value').textContent.trim()).toBe('150 of 100 used (150%)');
    expect(overEnv.$('#storage-size-progress').getAttribute('aria-valuenow')).toBe('100');
    expect(overEnv.$('#storage-records-progress').getAttribute('aria-valuenow')).toBe('100');
    const overSizeBar = overEnv.$('#storage-size-bar');
    const overRecordsBar = overEnv.$('#storage-records-bar');
    expect(overSizeBar.getAttribute('style')).toContain('width: 100%');
    expect(overRecordsBar.getAttribute('style')).toContain('width: 100%');
    expect(overSizeBar.classList.contains('app-storage-bar--danger')).toBe(true);
    expect(overRecordsBar.classList.contains('app-storage-bar--danger')).toBe(true);

    const edgeEnv = await envWithQuota({
      used: { records: 80, ciphertextChars: 95 },
      limits: { records: 100, ciphertextChars: 100 },
    });
    await edgeEnv.waitFor(() => edgeEnv.$('#storage-size-value'), { label: 'edge metrics' });
    expect(edgeEnv.$('#storage-size-bar').classList.contains('app-storage-bar--danger')).toBe(true);
    expect(edgeEnv.$('#storage-records-bar').classList.contains('app-storage-bar--warning')).toBe(true);
  });

  test('initial render shows loading spinner, quota rejection shows error and Retry retries only quota', async () => {
    const env = await createEnv({ hash: '#/transactions' });
    await env.waitFor(() => env.$('#nav-user-menu'), { label: 'shell' });
    const api = env.loader.load('api');
    const originalQuota = api.records.quota;
    const originalSessions = api.sessions.list;
    const originalPasskeys = api.passkeys.list;
    let quotaCalls = 0;
    let sessionCalls = 0;
    let passkeyCalls = 0;
    let fail = true;
    let release = null;
    api.records.quota = function () {
      quotaCalls += 1;
      if (quotaCalls === 1) {
        return new Promise((resolve) => {
          release = resolve;
        });
      }
      if (fail) return Promise.reject({ code: 'ERROR', message: 'quota failed' });
      return originalQuota.call(api.records);
    };
    api.sessions.list = function () {
      sessionCalls += 1;
      return originalSessions.call(api.sessions);
    };
    api.passkeys.list = function () {
      passkeyCalls += 1;
      return originalPasskeys.call(api.passkeys);
    };

    await env.goto('#/settings');
    await env.waitFor(() => env.$('#storage-loading'), { label: 'storage spinner' });
    const sessionsBefore = sessionCalls;
    const passkeysBefore = passkeyCalls;
    fail = false;
    release({
      used: { records: 0, ciphertextChars: 0 },
      limits: { records: 25000, ciphertextChars: 33554432 },
    });
    await env.waitFor(() => env.$('#storage-size-value'), { label: 'storage resolved' });
    expect(env.$('#storage-loading')).toBeNull();
    expect(quotaCalls).toBe(1);

    // Force the next request to fail on retry scenario with a fresh env.
    const errEnv = await createEnv({ hash: '#/transactions' });
    await errEnv.waitFor(() => errEnv.$('#nav-user-menu'), { label: 'shell error env' });
    const api2 = errEnv.loader.load('api');
    const originalQuota2 = api2.records.quota;
    const originalSessions2 = api2.sessions.list;
    const originalPasskeys2 = api2.passkeys.list;
    let quotaCalls2 = 0;
    let sessionCalls2 = 0;
    let passkeyCalls2 = 0;
    let fail2 = true;
    api2.records.quota = function () {
      quotaCalls2 += 1;
      if (fail2) return Promise.reject({ code: 'ERROR', message: 'quota failed' });
      return originalQuota2.call(api2.records);
    };
    api2.sessions.list = function () {
      sessionCalls2 += 1;
      return originalSessions2.call(api2.sessions);
    };
    api2.passkeys.list = function () {
      passkeyCalls2 += 1;
      return originalPasskeys2.call(api2.passkeys);
    };
    await errEnv.goto('#/settings');
    await errEnv.waitFor(() => errEnv.$('#storage-error'), { label: 'storage error card' });
    expect(errEnv.$('#storage-card').textContent).toContain('Could not load storage usage');
    expect(errEnv.$('#storage-retry')).toBeTruthy();
    await waitSettingsLoaded(errEnv);
    const sessionCount = sessionCalls2;
    const passkeyCount = passkeyCalls2;
    const quotaRequestLogBefore = errEnv.fetchLog.filter(
      (f) => f.method === 'GET' && f.url === '/api/records/quota'
    ).length;

    fail2 = false;
    errEnv.click(errEnv.$('#storage-retry'));
    await errEnv.waitFor(() => errEnv.$('#storage-records-value'), { label: 'retried metrics' });
    expect(errEnv.$('#storage-error')).toBeNull();
    expect(errEnv.$('#storage-retry')).toBeNull();
    expect(errEnv.$('#storage-records-value').textContent.trim()).toBe('0 of 25,000 used (0%)');
    expect(quotaCalls2).toBe(2);
    expect(sessionCalls2).toBe(sessionCount);
    expect(passkeyCalls2).toBe(passkeyCount);
    const quotaRequestLogAfter = errEnv.fetchLog.filter(
      (f) => f.method === 'GET' && f.url === '/api/records/quota'
    ).length;
    expect(quotaRequestLogAfter).toBe(quotaRequestLogBefore + 1);
    await sleep(10);
  });

  test('quota request is GET /api/records/quota through api.records.quota with no plaintext leakage', async () => {
    const db = openDatabase(':memory:');
    const markers = [
      'SECRET_STORAGE_TITLE',
      'SECRET_STORAGE_COMMENT',
      'SECRET_STORAGE_TAG',
    ];
    await seedTag(db, markers[2]);
    await seedTransaction(db, {
      occurredOn: '2026-03-01',
      title: markers[0],
      comment: markers[1],
      amountMinor: -1234,
    });
    const env = await createEnv({ hash: '#/transactions', db });
    await env.waitFor(() => env.$('#nav-user-menu'), { label: 'shell' });
    const api = env.loader.load('api');
    let quotaCalls = 0;
    const originalQuota = api.records.quota;
    api.records.quota = function () {
      quotaCalls += 1;
      return originalQuota.call(api.records);
    };
    await env.goto('#/settings');
    await env.waitFor(() => env.$('#storage-size-value'), { label: 'storage loaded' });
    expect(quotaCalls).toBe(1);
    const quotaRequests = env.fetchLog.filter(
      (f) => f.method === 'GET' && f.url === '/api/records/quota'
    );
    expect(quotaRequests).toHaveLength(1);
    expect(quotaRequests[0].body).toBeUndefined();
    for (const call of env.fetchLog) {
      expect(call.url.startsWith('/api/')).toBe(true);
    }

    const row = env.db
      .query(
        'SELECT COUNT(*) AS c, COALESCE(SUM(LENGTH(ciphertext)), 0) AS chars FROM encrypted_records WHERE user_id = ?'
      )
      .get(env.auth.userId);
    const format = env.loader.load('util/format');
    const recordsPercent = Math.round((Number(row.c) / 25000) * 100);
    const sizePercent = Math.round((Number(row.chars) / 33554432) * 100);
    expect(env.$('#storage-records-value').textContent.trim()).toBe(
      format.formatCount(row.c) + ' of 25,000 used (' + recordsPercent + '%)'
    );
    expect(env.$('#storage-size-value').textContent.trim()).toBe(
      format.formatStorageBytes(row.chars) +
        ' of 32 MB used (' +
        sizePercent +
        '%)'
    );

    const html = env.$('#settings-view').innerHTML;
    for (const marker of markers) {
      expect(html).not.toContain(marker);
      expect(env.localStorage.length).toBeGreaterThan(0);
      for (let i = 0; i < env.localStorage.length; i++) {
        const key = env.localStorage.key(i);
        expect(String(env.localStorage.getItem(key))).not.toContain(marker);
      }
    }
    for (const call of env.fetchLog) {
      if (!call.body) continue;
      for (const marker of markers) expect(String(call.body)).not.toContain(marker);
    }
  });

  test('switching Settings sections keeps loaded quota values and does not refetch', async () => {
    const env = await createEnv({ hash: '#/settings' });
    await env.waitFor(() => env.$('#storage-size-value'), { label: 'storage loaded' });
    await waitSettingsLoaded(env);
    const storageCard = env.$('#storage-card');
    const sizeText = env.$('#storage-size-value').textContent;
    const countQuota = () =>
      env.fetchLog.filter((f) => f.method === 'GET' && f.url === '/api/records/quota').length;
    const before = countQuota();
    expect(before).toBe(1);

    env.click(env.$('#settings-subnav a[data-settings-section="security"]'));
    await env.waitFor(() => env.window.location.hash === '#/settings/security', {
      label: 'security hash',
    });
    await env.waitFor(() => env.$('#settings-section-account').hasAttribute('hidden'), {
      label: 'account hidden',
    });
    env.click(env.$('#settings-subnav a[data-settings-section="account"]'));
    await env.waitFor(() => env.window.location.hash === '#/settings/account', {
      label: 'account hash',
    });
    await env.waitFor(() => !env.$('#settings-section-account').hasAttribute('hidden'), {
      label: 'account visible',
    });
    expect(env.$('#storage-card')).toBe(storageCard);
    expect(env.$('#storage-size-value').textContent).toBe(sizeText);
    expect(countQuota()).toBe(before);
  });

  test('phone width renders both metrics and error Retry without horizontal overflow', async () => {
    const env = await createEnv({ width: 390, hash: '#/settings' });
    await env.waitFor(() => env.$('#storage-size-value'), { label: 'phone storage loaded' });
    expect(env.window.innerWidth).toBe(390);
    expect(env.$('#storage-size-metric')).toBeTruthy();
    expect(env.$('#storage-records-metric')).toBeTruthy();
    expect(env.$('#storage-size-progress')).toBeTruthy();
    expect(env.$('#storage-records-progress')).toBeTruthy();
    expect(env.$('#storage-size-bar')).toBeTruthy();
    expect(env.$('#storage-records-bar')).toBeTruthy();
    expect(env.document.documentElement.scrollWidth).toBeLessThanOrEqual(390);
    expect(env.document.body.scrollWidth).toBeLessThanOrEqual(390);

    const errEnv = await envWithQuota(new Error('quota failed'), { width: 390 });
    await errEnv.waitFor(() => errEnv.$('#storage-retry'), { label: 'phone storage retry' });
    expect(errEnv.$('#storage-error')).toBeTruthy();
    expect(errEnv.$('#storage-retry')).toBeTruthy();
    expect(errEnv.document.documentElement.scrollWidth).toBeLessThanOrEqual(390);
    expect(errEnv.document.body.scrollWidth).toBeLessThanOrEqual(390);
  });
});
