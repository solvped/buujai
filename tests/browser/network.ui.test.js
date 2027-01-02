import { describe, expect, test } from 'bun:test';
import { openDatabase } from '../../src/server/db/index.js';
import { createEnv, sleep } from './env.js';
import {
  clientCrypto,
  seedRedactionRule,
  seedRule,
  seedTag,
  seedTransaction,
  storeFor,
  uploadCsv,
} from './fixtures.js';
import { useTestClock } from '../helpers/clock.js';

useTestClock();

function toastTexts(env) {
  return env.$$('.toast-body').map((el) => el.textContent.trim());
}

const ALLOWED = /^\/api\/(session|sessions|trusted-devices|passkeys|account|vault|records|migration)(\/|\?|$)/;

describe('010 frontend zero-knowledge network surface — UI acceptance', () => {
  test('all CRUD/import/scrub/edit requests stay on allowed endpoints and leak no plaintext', async () => {
    const db = openDatabase(':memory:');
    const tagId = await seedTag(db, 'secret-tag', '#198754');
    await seedRule(db, { tagId, match: 'contains', pattern: 'SECRET_PATTERN_MARKER' });
    const txId = await seedTransaction(db, { occurredOn: '2026-03-01', title: 'Secret Title', amountMinor: -1200 });
    await seedRedactionRule(db, {
      position: 0,
      match: 'word',
      pattern: 'Secret',
      replacement: '***',
    });

    const env = await createEnv({ hash: '#/tags', db });
    await env.waitFor(() => env.$('tr[data-tag-id="' + tagId + '"]'), { label: 'tags view' });

    // Create a tag.
    env.click(env.$('#new-tag'));
    await env.waitFor(() => env.$('#tag-name'), { label: 'tag form' });
    env.type(env.$('#tag-name'), 'Brand New Tag');
    env.click(env.$('#tag-save'));
    await env.waitFor(() => env.$('#app').textContent.includes('Brand New Tag'), { label: 'tag saved' });

    // Create a rule.
    await env.goto('#/rules');
    await env.waitFor(() => env.$('#new-rule'), { label: 'rules view' });
    env.click(env.$('#new-rule'));
    await env.waitFor(() => env.$('#rule-save'), { label: 'rule form' });
    env.change(env.$('#rule-tag'), tagId);
    env.type(env.$('#rule-pattern'), 'NewPattern');
    env.click(env.$('#rule-save'));
    await env.waitFor(() => env.$('#rules-table').textContent.includes('NewPattern'), { label: 'rule saved' });

    // Edit a transaction.
    await env.goto('#/transactions');
    await env.waitFor(() => env.$('tr[data-transaction-id="' + txId + '"]'), { label: 'transactions list' });
    env.click(env.$('tr[data-transaction-id="' + txId + '"] [data-action="edit-transaction"]'));
    await env.waitFor(() => env.$('#transaction-edit-modal'), { label: 'edit modal' });
    env.change(env.$('#edit-title'), 'Edited Secret');
    env.click(env.$('#edit-submit'));
    await env.waitFor(() => env.$('#transaction-edit-modal') === null, { label: 'edit closed' });
    await env.waitFor(() => env.$('#app').textContent.includes('Edited Secret'), { label: 'edit shown' });

    // Create a redaction rule and run scrub.
    await env.goto('#/redaction');
    await env.waitFor(() => env.$('#new-redaction-rule'), { label: 'redaction view' });
    env.click(env.$('#new-redaction-rule'));
    await env.waitFor(() => env.$('#redaction-rule-modal'), { label: 'rule modal' });
    env.type(env.$('#redaction-pattern'), 'New Redact');
    env.click(env.$('#redaction-rule-save'));
    await env.waitFor(() => env.$('#redaction-rules-table').textContent.includes('New Redact'), {
      label: 'redaction rule saved',
    });
    env.click(env.$('#scrub-existing-button'));
    await env.waitFor(() => env.$('#scrub-preview-modal'), { label: 'scrub preview' });
    env.click(env.$('#scrub-confirm-button'));
    await env.waitFor(() => toastTexts(env).some((t) => t.includes('transaction title(s) redacted')), {
      label: 'scrub toast',
      timeout: 4000,
    });

    await env.goto('#/settings/security');
    await env.waitFor(() => env.$('#sessions-table tr[data-current="true"]'), { label: 'settings sessions' });
    await env.goto('#/import');
    await uploadCsv(env, 'Date;Description;Amount\n2026-04-01;Hidden CSV Title;-9.99\n');
    await env.waitFor(() => env.$('#to-preview'), { label: 'import map' });
    env.click(env.$('#to-preview'));
    await env.waitFor(() => env.$('#commit-button') && !env.$('#commit-button').disabled, {
      label: 'import preview',
    });
    env.click(env.$('#commit-button'));
    await env.waitFor(() => env.$('#start-over'), { label: 'import result', timeout: 4000 });
    await sleep(30);

    const markers = [
      'secret-tag',
      'SECRET_PATTERN_MARKER',
      'Secret Title',
      'Brand New Tag',
      'NewPattern',
      'Edited Secret',
      'New Redact',
      'Hidden CSV Title',
      'statement.csv',
      '2026-03-01',
      '2026-04-01',
      '-1200',
      '-9.99',
      env.password,
      env.fixture.secretKey,
    ];

    expect(env.fetchLog.length).toBeGreaterThan(0);
    for (const call of env.fetchLog) {
      expect(call.url, call.method + ' ' + call.url).toMatch(ALLOWED);
      expect(call.url).not.toContain('.hbs');
      if (call.body) {
        for (const marker of markers) {
          expect(call.body).not.toContain(marker);
        }
      }
    }
    expect(env.fetchLog.some((f) => f.method === 'POST' && f.url === '/api/session/verify')).toBe(false);

    const recordRows = env.db.query('SELECT * FROM encrypted_records').all();
    expect(recordRows.length).toBeGreaterThan(0);
    const vaultRows = env.db.query('SELECT * FROM data_vault').all();
    const dbDump = JSON.stringify(recordRows) + JSON.stringify(vaultRows);
    for (const marker of markers) {
      if (marker === env.fixture.secretKey || marker === env.password) continue;
      expect(dbDump).not.toContain(marker);
    }
    const storageDump = JSON.stringify(env.window.localStorage);
    for (const marker of markers.slice(0, 8)) {
      expect(storageDump).not.toContain(marker);
    }
    expect(storageDump).not.toContain(env.password);
    expect(storageDump).not.toContain(env.fixture.secretKey);
    expect(storageDump).not.toContain('deviceKey');
    expect(storageDump).not.toContain('wrappedDek');
    const markerRaw = env.window.localStorage.getItem(clientCrypto.TRUSTED_DEVICE_STORAGE_KEY);
    expect(markerRaw).toBeTruthy();
    const marker = JSON.parse(markerRaw);
    expect(Object.keys(marker).sort()).toEqual(['deviceId', 'vaultFingerprint', 'version']);
    expect(marker).toEqual({
      version: 3,
      deviceId: expect.stringMatching(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/),
      vaultFingerprint: env.fixture.fingerprint,
    });
    const hintRaw = env.window.localStorage.getItem(clientCrypto.REMEMBERED_ACCOUNT_STORAGE_KEY);
    expect(hintRaw).toBeTruthy();
    const hint = JSON.parse(hintRaw);
    expect(Object.keys(hint).sort()).toEqual(['email', 'vaultFingerprint', 'version']);
    expect(hint).toEqual({
      version: 1,
      email: env.email,
      vaultFingerprint: env.fixture.fingerprint,
    });
    expect(hintRaw).not.toContain(env.password);
    expect(hintRaw).not.toContain(env.fixture.secretKey);
    expect(hintRaw).not.toContain('deviceKey');
    expect(hintRaw).not.toContain('wrappedDek');
    expect(env.window.localStorage.getItem(clientCrypto.LEGACY_TRUSTED_DEVICE_STORAGE_KEY)).toBeNull();
    expect(env.deviceStore.getRecord()).toBeTruthy();
    expect(env.deviceStore.getRecord().dekKey.extractable).toBe(false);
    const keys = Object.keys(env.window.localStorage).filter((k) => typeof env.window.localStorage.getItem(k) === 'string');
    const allowedStorageKeys = [
      clientCrypto.TRUSTED_DEVICE_STORAGE_KEY,
      clientCrypto.REMEMBERED_ACCOUNT_STORAGE_KEY,
      'buujai.seenRelease.v1.' + env.auth.userId,
      'buujai.activity.v1',
      'buujai.theme.v1',
    ];
    for (const key of keys) {
      expect(allowedStorageKeys).toContain(key);
    }
    expect(env.window.localStorage.getItem('buujai.redaction.key.v1')).toBeNull();
    expect(storeFor(env).getAll('transaction').length).toBe(2);
  }, 35000);

  test('api exposes trustedDevices 1:1 with REST and removes sessions.forget', async () => {
    const env = await createEnv({ hash: '#/transactions' });
    await env.waitFor(() => env.$('#nav-user-menu'), { label: 'shell' });
    const api = env.loader.load('api');
    expect(api.sessions.forget).toBeUndefined();
    for (const method of ['list', 'status', 'register', 'associate', 'forget']) {
      expect(typeof api.trustedDevices[method]).toBe('function');
    }
    const marker = JSON.parse(env.window.localStorage.getItem(clientCrypto.TRUSTED_DEVICE_STORAGE_KEY));
    const before = env.fetchLog.length;
    await api.trustedDevices.list();
    await api.trustedDevices.status({ id: marker.deviceId });
    await api.trustedDevices.register({ id: marker.deviceId });
    await api.trustedDevices.associate({ id: marker.deviceId });
    let notFound = null;
    try {
      await api.trustedDevices.forget({ id: '99999999-9999-4999-8999-999999999999' });
    } catch (err) {
      notFound = err;
    }
    expect(notFound && notFound.code).toBe('DEVICE_NOT_FOUND');
    const calls = env.fetchLog
      .slice(before)
      .filter((call) => call.url.startsWith('/api/trusted-devices'));
    expect(calls.map((call) => call.method + ' ' + call.url)).toEqual([
      'GET /api/trusted-devices',
      'GET /api/trusted-devices/' + marker.deviceId,
      'POST /api/trusted-devices',
      'POST /api/trusted-devices/' + marker.deviceId + '/associate',
      'DELETE /api/trusted-devices/99999999-9999-4999-8999-999999999999',
    ]);
    expect(JSON.parse(calls[2].body)).toEqual({ id: marker.deviceId });
    expect(JSON.parse(calls[3].body)).toEqual({});
  });

  test('transactions, tags, rules and reports views make no legacy endpoint requests', async () => {
    const db = openDatabase(':memory:');
    const tagId = await seedTag(db, 'groceries');
    await seedRule(db, { tagId, pattern: 'REWE' });
    const txId = await seedTransaction(db, { title: 'REWE', occurredOn: '2026-10-05', amountMinor: -1000 });
    const year = 2026;
    const env = await createEnv({ hash: '#/reports/' + year, db });
    await env.waitFor(() => env.$('#monthly-bar'), { label: 'yearly report' });
    env.click(env.$('#series-toggle [data-series="income"]'));
    env.click(env.$('th[data-month="10"] button.app-month-link'));
    await env.waitFor(() => env.$('#monthly-transactions-card'), { label: 'monthly report' });
    await env.goto('#/transactions');
    await env.waitFor(() => env.$('tr[data-transaction-id="' + txId + '"]'), { label: 'transactions view' });
    await env.goto('#/tags');
    await env.waitFor(() => env.$('tr[data-tag-id="' + tagId + '"]'), { label: 'tags view' });
    await env.goto('#/rules');
    await env.waitFor(() => env.$('#rules-table tr[data-rule-id]'), { label: 'rules view' });
    await sleep(30);

    expect(env.fetchLog.length).toBeGreaterThan(0);
    for (const call of env.fetchLog) {
      expect(call.url).toMatch(ALLOWED);
      expect(call.url).not.toContain('.hbs');
      expect(call.url).not.toContain('/templates/');
    }
    expect(env.fetchLog.some((f) => /\/(transactions|tags|tag-rules|reports|imports|redaction-rules)/.test(f.url))).toBe(false);
  });
});
