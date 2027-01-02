import { describe, expect, test } from 'bun:test';
import { openDatabase } from '../../src/server/db/index.js';
import { hashPassword } from '../../src/server/services/auth.js';
import { seedUser } from '../helpers/auth.js';
import { createEnv, sleep } from './env.js';
import {
  FIXTURE_PASSWORD,
  clientCrypto,
  seedLegacyData,
  seedLegacyV2Vault,
  storeFor,
} from './fixtures.js';
import { useTestClock } from '../helpers/clock.js';

useTestClock();

const EMAIL = 'me@example.com';
const PASSWORD = FIXTURE_PASSWORD;

const LEGACY_RULES = [
  { id: 'rr-1', match: 'word', pattern: 'Legacy Person', caseSensitive: false, flags: null, replacement: '***' },
];

async function legacyDb(opts = {}) {
  const db = openDatabase(':memory:');
  const passwordHash = await hashPassword(PASSWORD);
  seedUser(db, { email: EMAIL, passwordHash });
  const seeded = seedLegacyData(db, {
    tags: [{ name: 'groceries', color: '#198754' }],
    tagRules: [{ tagId: 1, match: 'contains', pattern: 'REWE', priority: 100, enabled: true }],
    importBatches: [
      {
        filename: 'legacy-statement.csv',
        byteSize: 1234,
        encoding: 'utf-8',
        status: 'committed',
        rowCount: 2,
        importedCount: 2,
        committedAt: new Date().toISOString(),
      },
    ],
    transactions: [
      {
        occurredOn: '2026-03-01',
        title: 'Legacy REWE',
        amountMinor: -1234,
        currency: 'EUR',
        fingerprint: 'a'.repeat(64),
        source: 'csv',
        importBatchId: 1,
        sourceRow: 14,
        tags: [{ tagId: 1, source: 'rule' }],
      },
      {
        occurredOn: '2026-03-02',
        title: 'Legacy Cafe',
        amountMinor: -500,
        currency: 'EUR',
        fingerprint: 'b'.repeat(64),
        source: 'csv',
        importBatchId: 1,
        sourceRow: 15,
        tags: [],
      },
    ],
  });
  if (!opts.unreadableRules) {
    await seedLegacyV2Vault(db, LEGACY_RULES, PASSWORD);
  } else {
    await seedLegacyV2Vault(db, LEGACY_RULES, 'some-other-password');
  }
  return { db, seeded };
}

function fillLogin(env, password) {
  env.type(env.$('#login-email'), EMAIL);
  env.type(env.$('#login-password'), password);
  env.click(env.$('#login-submit'));
}

function toastTexts(env) {
  return env.$$('.toast-body').map((el) => el.textContent.trim());
}

async function enableRecoveryKit(env) {
  await env.waitFor(() => env.$('#recovery-kit-modal'), { label: 'recovery kit modal', timeout: 12000 });
  expect(env.$('#recovery-kit-confirm').disabled).toBe(true);
  env.click(env.$('#recovery-kit-download'));
  await env.waitFor(() => env.$('#recovery-kit-confirm').disabled === false, {
    label: 'recovery kit download enabled Continue',
    timeout: 4000,
  });
}

describe('010 legacy migration — browser acceptance', () => {
  test('login opens recovery kit, confirm encrypts records + vault, finalizes legacy cleanup and all views show migrated data', async () => {
    const { db } = await legacyDb();
    const env = await createEnv({ hash: '#/login', db, auth: false });
    await env.waitFor(() => env.$('#login-form'), { label: 'login form' });
    expect(env.$('#login-secret-key-group')).toBeTruthy();
    fillLogin(env, PASSWORD);
    await env.waitFor(() => env.$('#recovery-kit-modal'), { label: 'migration recovery kit', timeout: 12000 });
    expect(env.$('#recovery-kit-secret').textContent).toMatch(/^[0-9a-f]{8}(-[0-9a-f]{8}){3}$/);
    expect(env.$('#recovery-kit-confirm').disabled).toBe(true);
    expect(env.fetchLog.some((f) => f.method === 'POST' && f.url === '/api/records/batch')).toBe(false);
    expect(env.fetchLog.some((f) => f.method === 'PUT' && f.url === '/api/vault')).toBe(false);
    expect(env.fetchLog.some((f) => f.method === 'POST' && f.url === '/api/migration/finalize')).toBe(false);
    env.click(env.$('#recovery-kit-confirm'));
    env.$('#recovery-kit-confirm').dispatchEvent(new env.window.MouseEvent('click', { bubbles: true }));
    await sleep(30);
    expect(env.fetchLog.some((f) => f.method === 'POST' && f.url === '/api/records/batch')).toBe(false);
    expect(env.$('#recovery-kit-modal')).toBeTruthy();
    env.click(env.$('#recovery-kit-download'));
    await env.waitFor(() => env.$('#recovery-kit-confirm').disabled === false, { label: 'Continue enabled' });
    expect(env.$('#recovery-kit-download-status').textContent.trim()).toBe('Recovery kit downloaded.');
    env.click(env.$('#recovery-kit-confirm'));
    await env.waitFor(() => env.$('#nav-user-menu'), { label: 'migration navigates to app', timeout: 12000 });
    await env.waitFor(() => env.$('#report-year'), { label: 'report rendered', timeout: 8000 });
    expect(env.fetchLog.some((f) => f.method === 'POST' && f.url === '/api/records/batch')).toBe(true);
    expect(env.fetchLog.some((f) => f.method === 'PUT' && f.url === '/api/vault')).toBe(true);
    expect(env.fetchLog.some((f) => f.method === 'POST' && f.url === '/api/migration/finalize')).toBe(true);

    const tables = env.db
      .query("SELECT name FROM sqlite_master WHERE type = 'table'")
      .all()
      .map((r) => r.name);
    for (const legacy of ['transactions', 'tags', 'tag_rules', 'transaction_tags', 'import_batches', 'redaction_vault']) {
      expect(tables).not.toContain(legacy);
    }
    expect(env.db.query("SELECT value FROM app_meta WHERE key = 'data_migration'").get().value).toBe('done');
    const encrypted = env.db.query('SELECT * FROM encrypted_records').all();
    expect(encrypted.length).toBeGreaterThanOrEqual(6);
    const dump = JSON.stringify(encrypted) + JSON.stringify(env.db.query('SELECT * FROM data_vault').all());
    for (const marker of ['Legacy REWE', 'Legacy Cafe', 'groceries', 'Legacy Person', 'legacy-statement.csv', 'REWE']) {
      expect(dump).not.toContain(marker);
    }

    const store = storeFor(env);
    expect(store.getAll('transaction')).toHaveLength(2);
    expect(store.getAll('tag')).toHaveLength(1);
    expect(store.getAll('tag_rule')).toHaveLength(1);
    expect(store.getAll('import_batch')).toHaveLength(1);
    expect(store.getAll('redaction_rule')).toHaveLength(1);
    const migratedTx = store.getAll('transaction').find((t) => t.title === 'Legacy REWE');
    expect(migratedTx.tags[0].source).toBe('rule');
    expect(store.getAll('transaction').find((t) => t.title === 'Legacy Cafe').tags).toEqual([]);

    // Reports totals include the migrated data.
    expect(env.$('#app').textContent).toContain('$17.34');

    await env.goto('#/transactions');
    await env.waitFor(() => env.$('#app').textContent.includes('Legacy REWE'), { label: 'migrated transactions' });
    expect(env.$('#app').textContent).toContain('groceries');
    await env.goto('#/tags');
    await env.waitFor(() => env.$('tr[data-tag-id]'), { label: 'migrated tags' });
    expect(env.$('#app').textContent).toContain('groceries');
    await env.goto('#/rules');
    await env.waitFor(() => env.$('#rules-table tr[data-rule-id]'), { label: 'migrated rules' });
    expect(env.$('#rules-table').textContent).toContain('REWE');
    await env.goto('#/privacy');
    await env.waitFor(() => env.$('tr[data-redaction-rule-id]'), { label: 'migrated redaction rules' });
    expect(env.$('tr[data-redaction-rule-id] [data-redaction-pattern]').textContent).toBe('Legacy Person');
  }, 35000);

  test('pending migration reload logs out to login; wrong password leaves legacy untouched, correct password runs migration', async () => {
    const { db } = await legacyDb();
    const env = await createEnv({ hash: '#/reports/2026', db, email: EMAIL });
    await env.waitFor(() => env.$('#login-form'), { label: 'login after pending logout', timeout: 8000 });
    expect(env.fetchLog.some((f) => f.method === 'POST' && f.url === '/api/session/logout')).toBe(true);
    expect(env.window.location.hash).toContain('#/login?next=');
    expect(env.$('#auth-notice').textContent).toContain('Sign in to encrypt your existing data.');
    expect(env.$('#login-secret-key-group')).toBeTruthy();

    fillLogin(env, 'wrong-password');
    await env.waitFor(() => env.$('#auth-error'), { label: 'wrong password error', timeout: 5000 });
    expect(env.$('#auth-error').textContent).toContain('Invalid email or password');
    expect(env.db.query('SELECT COUNT(*) AS c FROM transactions').get().c).toBe(2);
    expect(env.db.query("SELECT value FROM app_meta WHERE key = 'data_migration'").get().value).toBe('pending');
    expect(env.db.query('SELECT COUNT(*) AS c FROM data_vault').get().c).toBe(0);

    env.type(env.$('#login-password'), PASSWORD);
    env.type(env.$('#login-email'), EMAIL);
    env.click(env.$('#login-submit'));
    await enableRecoveryKit(env);
    env.click(env.$('#recovery-kit-confirm'));
    await env.waitFor(() => env.window.location.hash === '#/reports/2026', { label: 'navigates to next', timeout: 12000 });
    await env.waitFor(() => env.$('#report-year'), { label: 'report rendered', timeout: 8000 });
    expect(env.db.query("SELECT value FROM app_meta WHERE key = 'data_migration'").get().value).toBe('done');
  }, 35000);

  test('unreadable legacy v2 redaction vault skips rules with a warning toast and migrates other data', async () => {
    const { db } = await legacyDb({ unreadableRules: true });
    const env = await createEnv({ hash: '#/login', db, auth: false });
    await env.waitFor(() => env.$('#login-form'), { label: 'login form' });
    fillLogin(env, PASSWORD);
    await enableRecoveryKit(env);
    env.click(env.$('#recovery-kit-confirm'));
    await env.waitFor(
      () => toastTexts(env).includes('Legacy redaction rules could not be decrypted and were skipped.'),
      { label: 'legacy rules warning toast', timeout: 12000 }
    );
    await env.waitFor(() => env.$('#report-year'), { label: 'migrated app usable', timeout: 8000 });
    const store = storeFor(env);
    expect(store.getAll('redaction_rule')).toHaveLength(0);
    expect(store.getAll('transaction')).toHaveLength(2);
    await env.goto('#/privacy');
    await env.waitFor(
      () => env.$('#redaction-rules-table tbody').textContent.includes('No redaction rules yet.'),
      { label: 'privacy empty but usable' }
    );
  }, 35000);

  test('migration failure rolls back written records + vault, keeps legacy tables and allows retry', async () => {
    const { db } = await legacyDb();
    const env = await createEnv({ hash: '#/login', db, auth: false });
    await env.waitFor(() => env.$('#login-form'), { label: 'login form' });
    fillLogin(env, PASSWORD);
    await enableRecoveryKit(env);

    const originalFetch = globalThis.fetch;
    const windowFetch = env.window.fetch;
    globalThis.fetch = function (input, init) {
      const url = typeof input === 'string' ? input : input && input.url ? input.url : String(input);
      if (url === '/api/migration/finalize') {
        return Promise.resolve(
          new Response(JSON.stringify({ error: { code: 'INTERNAL_ERROR', message: 'Finalize blew up' } }), {
            status: 500,
            headers: { 'content-type': 'application/json' },
          })
        );
      }
      return originalFetch(input, init);
    };
    try {
      env.click(env.$('#recovery-kit-confirm'));
      await env.waitFor(
        () => env.$('#auth-error') && env.$('#auth-error').textContent.includes('Migration failed:'),
        { label: 'migration failure error', timeout: 12000 }
      );
      expect(env.$('#recovery-kit-modal')).toBeNull();
      expect(env.db.query('SELECT COUNT(*) AS c FROM data_vault').get().c).toBe(0);
      expect(env.db.query('SELECT COUNT(*) AS c FROM encrypted_records').get().c).toBe(0);
      expect(env.db.query('SELECT COUNT(*) AS c FROM transactions').get().c).toBe(2);
      expect(env.db.query('SELECT COUNT(*) AS c FROM tags').get().c).toBe(1);
      expect(env.db.query("SELECT value FROM app_meta WHERE key = 'data_migration'").get().value).toBe('pending');
      expect(env.window.localStorage.getItem(clientCrypto.TRUSTED_DEVICE_STORAGE_KEY)).toBeNull();
    } finally {
      globalThis.fetch = originalFetch;
      env.window.fetch = windowFetch;
    }

    fillLogin(env, PASSWORD);
    await enableRecoveryKit(env);
    env.click(env.$('#recovery-kit-confirm'));
    await env.waitFor(() => env.$('#nav-user-menu'), { label: 'retry migrated successfully', timeout: 12000 });
    expect(env.db.query("SELECT value FROM app_meta WHERE key = 'data_migration'").get().value).toBe('done');
    expect(env.db.query('SELECT COUNT(*) AS c FROM data_vault').get().c).toBe(1);
  }, 40000);

  test('migration works with the device store unsupported and remembers nothing', async () => {
    const { db } = await legacyDb();
    const env = await createEnv({ hash: '#/login', db, auth: false, deviceStoreSupported: false });
    await env.waitFor(() => env.$('#login-form'), { label: 'login form' });
    fillLogin(env, PASSWORD);
    await env.waitFor(() => env.$('#recovery-kit-modal'), { label: 'migration recovery kit', timeout: 12000 });
    const remember = env.$('#recovery-kit-remember');
    expect(remember.disabled).toBe(true);
    expect(remember.checked).toBe(false);
    expect(env.$('#recovery-kit-remember-unavailable').textContent.trim()).toBe(
      'Remembering this device is not available in this browser.'
    );
    env.click(env.$('#recovery-kit-download'));
    await env.waitFor(() => env.$('#recovery-kit-confirm').disabled === false, { label: 'Continue enabled' });
    env.click(env.$('#recovery-kit-confirm'));
    await env.waitFor(() => env.$('#nav-user-menu'), { label: 'migration completes', timeout: 12000 });
    await env.waitFor(() => env.$('#report-year'), { label: 'report rendered', timeout: 8000 });
    expect(env.window.localStorage.getItem(clientCrypto.TRUSTED_DEVICE_STORAGE_KEY)).toBeNull();
    expect(env.window.localStorage.getItem(clientCrypto.LEGACY_TRUSTED_DEVICE_STORAGE_KEY)).toBeNull();
    expect(env.deviceStore.getRecord()).toBeNull();
    expect(env.db.query("SELECT value FROM app_meta WHERE key = 'data_migration'").get().value).toBe('done');
  }, 40000);
});
