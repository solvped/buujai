import { describe, expect, test } from 'bun:test';
import { openDatabase } from '../../src/server/db/index.js';
import { createEnv, sleep } from './env.js';
import {
  FIXTURE_PASSWORD,
  assignTag,
  clientCrypto,
  seedRedactionRule,
  seedRule,
  seedTag,
  seedTransaction,
  storeFor,
  writeFixtureDeviceKey,
} from './fixtures.js';
import { useTestClock } from '../helpers/clock.js';

useTestClock();

const PASSWORD = FIXTURE_PASSWORD;

function toastTexts(env) {
  return env.$$('#toast-container .toast-body').map((el) => el.textContent.trim());
}

function recordWrites(env) {
  return env.fetchLog.filter(
    (f) =>
      (f.method === 'PUT' && f.url.startsWith('/api/records/')) ||
      (f.method === 'POST' && f.url === '/api/records/batch')
  );
}

async function waitForRuleRows(env, count, timeout = 8000) {
  await env.waitFor(() => env.$$('tr[data-redaction-rule-id]').length === count, {
    label: count + ' redaction rule row(s)',
    timeout,
  });
}

async function waitForRulesCard(env, timeout = 8000) {
  await env.waitFor(() => env.$('#redaction-rules-card'), { label: 'rules card', timeout });
}

function rule(n, pattern, over = {}) {
  return Object.assign(
    {
      match: 'word',
      pattern,
      caseSensitive: false,
      flags: null,
      replacement: '***',
    },
    over
  );
}

async function seedPrivacyEnv(rules, db = openDatabase(':memory:')) {
  const ids = [];
  for (let i = 0; i < rules.length; i++) {
    const r = rules[i];
    ids.push(
      await seedRedactionRule(db, {
        position: i,
        match: r.match,
        pattern: r.pattern,
        caseSensitive: r.caseSensitive === true,
        flags: r.flags,
        replacement: r.replacement,
      })
    );
  }
  const env = await createEnv({ hash: '#/redaction', db });
  await waitForRulesCard(env);
  await sleep(10);
  return env;
}

describe('011 Redaction view — rules CRUD, scrub & redirect', () => {
  test('authenticated nav has 6 links including Redaction with icon and active state', async () => {
    const env = await createEnv({ hash: '#/redaction' });
    await waitForRulesCard(env);
    const links = env.$$('#app-nav a.app-nav-link');
    expect(links.length).toBe(6);
    expect(links.map((a) => a.querySelector('.app-nav-label').textContent.trim())).toEqual([
      'Overview',
      'Transactions',
      'Import',
      'Tags',
      'Rules',
      'Redaction',
    ]);
    expect(env.$('#app-nav a.app-nav-link[data-nav="privacy"]')).toBeNull();
    const redaction = env.$('#app-nav a.app-nav-link[data-nav="redaction"]');
    expect(redaction).toBeTruthy();
    expect(redaction.getAttribute('href')).toBe('#/redaction');
    expect(redaction.querySelector('svg.app-icon use[href="#icon-privacy"]')).toBeTruthy();
    expect(env.$('#app-topbar-title').textContent.trim()).toBe('Redaction');
    expect(env.$$('#app-nav a.app-nav-link.active').map((a) => a.getAttribute('data-nav'))).toEqual(['redaction']);
  });

  test('page stack: only the redaction rules card; no info admonition, device card or vault modals', async () => {
    const env = await createEnv({ hash: '#/redaction' });
    await waitForRulesCard(env);
    await env.waitFor(
      () => {
        const tbody = env.$('#redaction-rules-table tbody');
        return !!(tbody && tbody.textContent.includes('No redaction rules yet.'));
      },
      { label: 'empty rules table' }
    );
    const viewRoot = env.$('#privacy-view');
    expect(viewRoot.classList.contains('app-content')).toBe(true);
    expect(Array.from(viewRoot.children).map((el) => el.id)).toEqual([
      'privacy-alert',
      'redaction-rules-card',
      'privacy-modals',
    ]);
    expect(env.$('#privacy-info-admonition')).toBeNull();
    expect(env.$('#device-card')).toBeNull();
    expect(env.$('#device-status')).toBeNull();
    expect(env.$('#download-recovery-kit-button')).toBeNull();
    expect(env.$('#forget-device-button')).toBeNull();
    expect(env.$('#vault-locked-card')).toBeNull();
    expect(env.$('#vault-corrupt-card')).toBeNull();
    expect(env.$('#vault-password-modal')).toBeNull();
    expect(env.$('#privacy-alert').children.length).toBe(0);
    expect(env.$$('#privacy-view section.app-card').length).toBe(1);
    const card = env.$('#redaction-rules-card');
    const toolbar = card.querySelector('.app-card-head .app-toolbar');
    const scrub = toolbar.querySelector('#scrub-existing-button');
    const newRule = toolbar.querySelector('#new-redaction-rule');
    expect(scrub.compareDocumentPosition(newRule) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(scrub.classList.contains('btn-outline-secondary')).toBe(true);
    expect(newRule.classList.contains('btn-primary')).toBe(true);
    expect(newRule.disabled).toBe(false);
    expect(scrub.disabled).toBe(true);
    expect(env.$('#page-prev')).toBeNull();
  });

  test('#/privacy bookmark redirects to #/redaction preserving query and renders redaction view', async () => {
    const env = await createEnv({ hash: '#/privacy?x=1' });
    await waitForRulesCard(env);
    expect(env.window.location.hash).toBe('#/redaction?x=1');
    expect(env.$('#privacy-view')).toBeTruthy();
    expect(env.$('#redaction-rules-card')).toBeTruthy();
    expect(env.$('#device-card')).toBeNull();
    expect(env.$('#privacy-info-admonition')).toBeNull();
    expect(env.$('#app-topbar-title').textContent.trim()).toBe('Redaction');
    expect(env.$('#app-nav a.app-nav-link[data-nav="redaction"]').classList.contains('active')).toBe(true);
  });

  test('New rule opens the rule form directly (no password modal), encrypts and saves locally', async () => {
    const env = await createEnv({ hash: '#/redaction' });
    await waitForRulesCard(env);
    env.click(env.$('#new-redaction-rule'));
    await env.waitFor(() => env.$('#redaction-rule-modal'), { label: 'rule modal opens directly' });
    expect(env.$('#vault-password-modal')).toBeNull();
    expect(env.$('#redaction-pattern').value).toBe('');
    expect(env.$('#redaction-replacement').value).toBe('***');

    env.type(env.$('#redaction-pattern'), 'John Smith');
    env.click(env.$('#redaction-rule-save'));
    await waitForRuleRows(env, 1);
    await env.waitFor(() => env.$('#redaction-rule-modal') === null, { label: 'rule modal closed' });
    const writes = recordWrites(env);
    expect(writes.length).toBeGreaterThan(0);
    for (const call of writes) {
      expect(call.body).not.toContain('John Smith');
      expect(call.body).not.toContain(PASSWORD);
    }
    expect(env.fetchLog.some((f) => f.url.includes('/api/redaction-rules'))).toBe(false);

    const row = env.$('tr[data-redaction-rule-id]');
    expect(row.querySelector('[data-redaction-pattern]').textContent).toBe('John Smith');
    expect(row.querySelector('[data-action="reveal"]')).toBeNull();
    expect(row.textContent).not.toContain('••••••');
    expect(toastTexts(env)).toContain('Redaction rule saved');

    const dbRows = env.db.query('SELECT * FROM encrypted_records').all();
    const dbDump = JSON.stringify(dbRows);
    expect(dbDump).not.toContain('John Smith');
    expect(Buffer.from(dbRows[0].ciphertext, 'base64').toString('utf8')).not.toContain('John Smith');
    const ls = JSON.stringify(env.window.localStorage);
    expect(ls).not.toContain('John Smith');
    expect(ls).not.toContain(PASSWORD);
    expect(ls).not.toContain('buujai.redaction.key.v1');
    expect(env.window.localStorage.getItem(clientCrypto.TRUSTED_DEVICE_STORAGE_KEY)).toBeTruthy();
  }, 20000);

  test('legacy buujai.redaction.key.v1 is removed on load and never read', async () => {
    const env1 = await createEnv({ hash: '#/redaction' });
    await waitForRulesCard(env1);
    expect(env1.deviceStore.getRecord()).toBeTruthy();
    env1.window.localStorage.setItem('buujai.redaction.key.v1', 'legacy-key');
    const env2 = await createEnv({ hash: '#/redaction', db: env1.db, storage: env1.window.localStorage });
    await waitForRulesCard(env2);
    expect(env2.window.localStorage.getItem('buujai.redaction.key.v1')).toBeNull();
  });

  test('reorders globally, edits prefilled, deletes with plaintext pattern, and deleting last keeps vault/store', async () => {
    const db = openDatabase(':memory:');
    const rule1 = await seedRedactionRule(db, { position: 0, ...rule(1, 'Alpha') });
    const rule2 = await seedRedactionRule(db, { position: 1, ...rule(2, 'Beta') });
    const env = await createEnv({ hash: '#/redaction', db });
    await waitForRuleRows(env, 2);
    expect(env.$$('tr[data-redaction-rule-id] [data-redaction-pattern]').map((el) => el.textContent)).toEqual([
      'Alpha',
      'Beta',
    ]);
    const firstRow = env.$('tr[data-redaction-rule-id="' + rule1 + '"]');
    const secondRow = env.$('tr[data-redaction-rule-id="' + rule2 + '"]');
    expect(firstRow.querySelector('[data-action="up"]').textContent.trim()).toBe('Move up');
    expect(firstRow.querySelector('[data-action="down"]').textContent.trim()).toBe('Move down');
    expect(secondRow.querySelector('[data-action="up"]').textContent.trim()).toBe('Move up');
    expect(secondRow.querySelector('[data-action="down"]').textContent.trim()).toBe('Move down');
    expect(firstRow.querySelector('[data-action="up"]').disabled).toBe(true);
    expect(secondRow.querySelector('[data-action="down"]').disabled).toBe(true);
    const writesBefore = recordWrites(env).length;
    env.click(env.$('tr[data-redaction-rule-id="' + rule1 + '"] [data-action="down"]'));
    await env.waitFor(() => recordWrites(env).length > writesBefore, { label: 'reorder batch write' });
    await env.waitFor(
      () => env.$$('tr[data-redaction-rule-id]').map((r) => r.getAttribute('data-redaction-rule-id'))[0] === rule2,
      { label: 'rows reordered' }
    );
    const reorderCall = recordWrites(env).pop();
    expect(reorderCall.body).not.toContain('Alpha');
    expect(reorderCall.body).not.toContain('Beta');

    env.click(env.$('tr[data-redaction-rule-id="' + rule1 + '"] [data-action="edit"]'));
    await env.waitFor(() => env.$('#redaction-rule-modal'), { label: 'edit modal' });
    expect(env.$('#vault-password-modal')).toBeNull();
    expect(env.$('#redaction-pattern').value).toBe('Alpha');
    env.type(env.$('#redaction-pattern'), 'Gamma');
    const writesBeforeEdit = recordWrites(env).length;
    env.click(env.$('#redaction-rule-save'));
    await env.waitFor(() => recordWrites(env).length > writesBeforeEdit, { label: 'edit write' });
    await env.waitFor(() => env.$('#redaction-rule-modal') === null, { label: 'edit modal closed' });
    await env.waitFor(
      () => env.$('tr[data-redaction-rule-id="' + rule1 + '"] [data-redaction-pattern]').textContent === 'Gamma',
      { label: 'edited pattern shown' }
    );
    expect(toastTexts(env)).toContain('Redaction rule updated');

    const writesBeforeDelete = recordWrites(env).length;
    env.click(env.$('tr[data-redaction-rule-id="' + rule2 + '"] [data-action="delete"]'));
    await env.waitFor(() => env.$('#redaction-delete-modal'), { label: 'delete modal' });
    expect(env.$('#redaction-delete-text').textContent).toBe('Delete this redaction rule? You can undo for 10 seconds.');
    expect(env.$('#redaction-delete-modal').textContent).toContain('Beta');
    expect(recordWrites(env).length).toBe(writesBeforeDelete);
    env.click(env.$('#redaction-delete-confirm'));
    await waitForRuleRows(env, 1);
    expect(toastTexts(env)).toContain('Redaction rule deleted');

    const vaultDeletesBefore = env.fetchLog.filter((f) => f.method === 'DELETE' && f.url === '/api/vault').length;
    env.click(env.$('tr[data-redaction-rule-id="' + rule1 + '"] [data-action="delete"]'));
    await env.waitFor(() => env.$('#redaction-delete-modal'), { label: 'delete modal last' });
    env.click(env.$('#redaction-delete-confirm'));
    await env.waitFor(
      () => {
        const tbody = env.$('#redaction-rules-table tbody');
        return !!(tbody && tbody.textContent.includes('No redaction rules yet.'));
      },
      { label: 'empty after deleting last rule' }
    );
    expect(env.fetchLog.filter((f) => f.method === 'DELETE' && f.url === '/api/vault').length).toBe(vaultDeletesBefore);
    expect(env.db.query('SELECT COUNT(*) AS c FROM data_vault').get().c).toBe(1);
    expect(env.window.localStorage.getItem(clientCrypto.TRUSTED_DEVICE_STORAGE_KEY)).toBeTruthy();
    expect(env.$('#scrub-existing-button').disabled).toBe(true);
    expect(env.$('[data-pagination]')).toBeNull();
    await env.goto('#/import');
    await env.waitFor(() => env.$('#file-input'), { label: 'import usable after last rule deleted' });
  }, 25000);

  test('55 rules paginate 50/page with global reorder across pages and no network on page changes', async () => {
    const db = openDatabase(':memory:');
    const ids = [];
    for (let i = 1; i <= 55; i++) {
      ids.push(await seedRedactionRule(db, { position: i - 1, ...rule(i, 'P' + i) }));
    }
    const env = await createEnv({ hash: '#/redaction', db });
    await waitForRuleRows(env, 50, 10000);
    expect(env.$('[data-pagination]').textContent.replace(/\s+/g, ' ').trim()).toContain('1–50 of 55');
    expect(env.$('#page-prev').disabled).toBe(true);
    expect(env.$('#page-next').disabled).toBe(false);
    await sleep(20);
    const logBefore = env.fetchLog.length;
    env.click(env.$('#page-next'));
    await waitForRuleRows(env, 5);
    expect(env.$('#redaction-rules-table tbody tr:first-child').getAttribute('data-redaction-rule-id')).toBe(ids[50]);
    expect(env.$('[data-pagination]').textContent.replace(/\s+/g, ' ').trim()).toContain('51–55 of 55');
    expect(env.fetchLog.length).toBe(logBefore);

    const writesBefore = recordWrites(env).length;
    env.click(env.$('#redaction-rules-table tbody tr:first-child [data-action="up"]'));
    await env.waitFor(() => recordWrites(env).length > writesBefore, { label: 'cross-page reorder write' });
    await sleep(20);
    expect(env.$('#redaction-rules-table tbody tr:first-child').getAttribute('data-redaction-rule-id')).toBe(ids[49]);
    expect(env.$('[data-pagination]').textContent.replace(/\s+/g, ' ').trim()).toContain('51–55 of 55');
    const all = storeFor(env)
      .getAll('redaction_rule')
      .sort((a, b) => (a.position - b.position) || (a.id < b.id ? -1 : 1));
    expect(all[49].id).toBe(ids[50]);
    expect(all[50].id).toBe(ids[49]);
  }, 25000);

  test('deleting the last row on page 2 clamps back to page 1', async () => {
    const db = openDatabase(':memory:');
    for (let i = 1; i <= 51; i++) await seedRedactionRule(db, { position: i - 1, ...rule(i, 'P' + i) });
    const env = await createEnv({ hash: '#/redaction', db });
    await waitForRuleRows(env, 50, 10000);
    env.click(env.$('#page-next'));
    await waitForRuleRows(env, 1);
    env.click(env.$('#redaction-rules-table tbody tr:first-child [data-action="delete"]'));
    await env.waitFor(() => env.$('#redaction-delete-modal'), { label: 'delete modal' });
    env.click(env.$('#redaction-delete-confirm'));
    await waitForRuleRows(env, 50);
    expect(env.$('[data-pagination]').textContent.replace(/\s+/g, ' ').trim()).toContain('1–50 of 50');
    expect(env.$('#page-next').disabled).toBe(true);
  }, 25000);

  test('invalid regex/flags/empty replacement show validation errors with no record write', async () => {
    const env = await seedPrivacyEnv([rule(1, 'Existing')]);
    await waitForRuleRows(env, 1);
    env.click(env.$('#new-redaction-rule'));
    await env.waitFor(() => env.$('#redaction-rule-modal'), { label: 'rule modal' });
    expect(env.$('#vault-password-modal')).toBeNull();
    const writes = () => recordWrites(env).length;
    const before = writes();
    env.change(env.$('#redaction-match'), 'regex');
    env.type(env.$('#redaction-pattern'), '(');
    env.click(env.$('#redaction-rule-save'));
    expect(env.$('#redaction-error').textContent).toContain('INVALID_REGEX');
    expect(writes()).toBe(before);
    env.type(env.$('#redaction-pattern'), 'abc');
    env.type(env.$('#redaction-flags'), 'g');
    env.click(env.$('#redaction-rule-save'));
    expect(env.$('#redaction-error').textContent).toContain('UNSUPPORTED_FLAG');
    expect(writes()).toBe(before);
    env.change(env.$('#redaction-match'), 'contains');
    env.type(env.$('#redaction-pattern'), 'abc');
    env.type(env.$('#redaction-replacement'), '   ');
    env.click(env.$('#redaction-rule-save'));
    expect(env.$('#redaction-error').textContent).toContain('INVALID_REPLACEMENT');
    expect(writes()).toBe(before);
    expect(env.$('#redaction-rule-modal')).toBeTruthy();
  }, 20000);

});

describe('010 existing transaction scrub — local store', () => {
  async function envWithRuleAndTransactions() {
    const db = openDatabase(':memory:');
    const sensitive = await seedTag(db, 'sensitive', '#d93b41');
    await seedRule(db, { tagId: sensitive, pattern: 'John Smith', match: 'contains' });
    const tx1 = await seedTransaction(db, {
      occurredOn: '2026-03-01',
      title: 'Payment John Smith',
      amountMinor: -4210,
      comment: 'reimbursement note',
    });
    const tx2 = await seedTransaction(db, { occurredOn: '2026-03-02', title: 'REWE', amountMinor: -1000 });
    await assignTag(db, tx1, sensitive, 'rule');
    const env = await seedPrivacyEnv([rule(1, 'John Smith')], db);
    await waitForRuleRows(env, 1);
    return { env, tx1, tx2, sensitive };
  }

  test('previews the local diff without sending any write request', async () => {
    const { env, tx1, tx2 } = await envWithRuleAndTransactions();
    const writesBefore = recordWrites(env).length;
    env.click(env.$('#scrub-existing-button'));
    await env.waitFor(() => env.$('#scrub-preview-modal'), { label: 'scrub preview modal' });
    expect(env.$('#scrub-count').textContent.trim()).toBe('1 title(s) will be rewritten');
    const rows = env.$$('#scrub-preview-rows tr');
    expect(rows.length).toBe(1);
    expect(rows[0].textContent).toContain(String(tx1));
    expect(rows[0].textContent).toContain('Payment John Smith');
    expect(rows[0].textContent).toContain('Payment ***');
    expect(rows[0].textContent).not.toContain(String(tx2));
    expect(recordWrites(env).length).toBe(writesBefore);
  }, 20000);

  test('confirm re-encrypts changed records only, leaves tags unchanged, closes and toasts', async () => {
    const { env, tx1, sensitive } = await envWithRuleAndTransactions();
    env.click(env.$('#scrub-existing-button'));
    await env.waitFor(() => env.$('#scrub-preview-modal'), { label: 'scrub preview modal' });
    const writesBefore = recordWrites(env).length;
    env.click(env.$('#scrub-confirm-button'));
    await env.waitFor(() => recordWrites(env).length > writesBefore, { label: 'encrypted batch write' });
    await env.waitFor(() => env.$('#scrub-preview-modal') === null, { label: 'scrub modal closed' });
    await sleep(20);
    const call = recordWrites(env).pop();
    expect(call.method).toBe('POST');
    expect(call.url).toBe('/api/records/batch');
    expect(call.body).not.toContain('John Smith');
    expect(call.body).not.toContain('Payment ***');
    expect(call.body).not.toContain('reimbursement note');
    const payload = JSON.parse(call.body);
    expect(payload.puts.length).toBe(1);
    expect(payload.deletes.length).toBe(0);
    const store = storeFor(env);
    const updated = store.get(tx1);
    expect(updated.title).toBe('Payment ***');
    expect(updated.comment).toBe('reimbursement note');
    expect(updated.v).toBe(2);
    expect(updated.tags).toEqual([{ tagId: sensitive, source: 'rule', createdAt: expect.any(String) }]);
    expect(store.get(tx1).fingerprint).toMatch(/^[0-9a-f]{64}$/);
    expect(toastTexts(env)).toContain('1 transaction title(s) redacted');
  }, 20000);

  test('cancel sends no request and leaves titles unchanged', async () => {
    const { env, tx1 } = await envWithRuleAndTransactions();
    env.click(env.$('#scrub-existing-button'));
    await env.waitFor(() => env.$('#scrub-preview-modal'), { label: 'scrub preview modal' });
    const writesBefore = recordWrites(env).length;
    env.click(env.$('#scrub-cancel-button'));
    await env.waitFor(() => env.$('#scrub-preview-modal') === null, { label: 'scrub modal closed' });
    expect(recordWrites(env).length).toBe(writesBefore);
    expect(storeFor(env).get(tx1).title).toBe('Payment John Smith');
  }, 20000);

  test('no matching titles shows the info toast and no modal/request', async () => {
    const db = openDatabase(':memory:');
    await seedTransaction(db, { title: 'REWE' });
    const env = await seedPrivacyEnv([rule(1, 'Nobody')], db);
    await waitForRuleRows(env, 1);
    const writesBefore = recordWrites(env).length;
    env.click(env.$('#scrub-existing-button'));
    await env.waitFor(() => toastTexts(env).includes('No transaction titles match the redaction rules.'), {
      label: 'no-match toast',
    });
    expect(env.$('#scrub-preview-modal')).toBeNull();
    expect(recordWrites(env).length).toBe(writesBefore);
    expect(env.$('#privacy-alert').textContent.trim()).toBe('');
  }, 20000);

  test('action save failure toasts the error instead of using #privacy-alert', async () => {
    const env = await seedPrivacyEnv([rule(1, 'Alpha'), rule(2, 'Beta')]);
    await waitForRuleRows(env, 2);
    const api = env.loader.load('api');
    const originalBatch = api.records.batch;
    api.records.batch = function () {
      return Promise.reject({ code: 'SAVE_FAILED', message: 'Could not reorder rules' });
    };
    try {
      env.click(env.$('tr[data-redaction-rule-id]:first-child [data-action="down"]'));
      await env.waitFor(() => toastTexts(env).includes('Could not reorder rules'), {
        label: 'reorder error toast',
      });
      expect(env.$('#privacy-alert').textContent.trim()).toBe('');
      expect(env.$$('tr[data-redaction-rule-id]').length).toBe(2);
    } finally {
      api.records.batch = originalBatch;
    }
  }, 20000);
});
