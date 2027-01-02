import { describe, expect, test } from 'bun:test';
import { openDatabase } from '../../src/server/db/index.js';
import { createEnv, sleep } from './env.js';
import {
  assignTag,
  seedRecord,
  seedRedactionRule,
  seedRule,
  seedTag,
  seedTransaction,
  storeFor,
} from './fixtures.js';
import { useTestClock } from '../helpers/clock.js';

useTestClock();

const YEAR = new Date().getFullYear();
const ALLOWED_API = /^\/api\/(session|sessions|trusted-devices|passkeys|account|vault|records|migration)(\/|\?|$)/;

function toastTexts(env) {
  return env.$$('.toast-body').map((el) => el.textContent.trim());
}

function undoButton(env) {
  return env.$('#toast-container .app-toast-undo');
}

function clone(value) {
  return JSON.parse(JSON.stringify(value));
}

function recordWrites(env) {
  return env.fetchLog.filter(
    (f) =>
      (f.method === 'PUT' && f.url.startsWith('/api/records/')) ||
      (f.method === 'POST' && f.url === '/api/records/batch') ||
      (f.method === 'DELETE' && f.url.startsWith('/api/records/'))
  );
}

async function waitToast(env, text, opts = {}) {
  await env.waitFor(
    () =>
      toastTexts(env).some((t) =>
        typeof text === 'string' ? t === text : text.test(t)
      ),
    { label: 'toast ' + (typeof text === 'string' ? text : String(text)), timeout: opts.timeout || 2500 }
  );
}

async function clickUndo(env) {
  const before = toastTexts(env).filter((t) => t === 'Undone').length;
  const button = await env.waitFor(() => undoButton(env), { label: 'undo button' });
  env.click(button);
  await env.waitFor(() => toastTexts(env).filter((t) => t === 'Undone').length > before, {
    label: 'Undone toast',
  });
  return button;
}

async function waitRow(env, id) {
  return env.waitFor(() => env.$('tr[data-transaction-id="' + id + '"]'), {
    label: 'transaction row ' + id,
  });
}

describe('048 undo last data action — UI acceptance', () => {
  test('deleting a transaction offers Undo and restores the exact record and view', async () => {
    const db = openDatabase(':memory:');
    const tagId = await seedTag(db, 'groceries');
    const batchId = await seedRecord(db, 'import_batch', {
      filename: 'statement.csv',
      byteSize: 123,
      encoding: 'utf-8',
      status: 'committed',
      rowCount: 1,
      importedCount: 1,
      duplicateCount: 0,
      errorCount: 0,
      options: {},
      warnings: [],
      createdAt: '2026-03-01T09:00:00.000Z',
      committedAt: '2026-03-01T09:00:00.000Z',
    });
    const txId = await seedTransaction(db, {
      title: 'Exact Title',
      occurredOn: '2026-03-05',
      amountMinor: -4210,
      comment: 'exact comment',
      source: 'csv',
      importBatchId: batchId,
      sourceRow: 4,
      createdAt: '2026-03-05T12:00:00.000Z',
      tags: [{ tagId, source: 'manual', createdAt: '2026-03-05T12:01:00.000Z' }],
    });

    const env = await createEnv({ hash: '#/transactions', db });
    await waitRow(env, txId);
    const store = storeFor(env);
    const before = clone(store.get(txId));

    env.click(env.$('tr[data-transaction-id="' + txId + '"] [data-action="delete-transaction"]'));
    await env.waitFor(() => env.$('#transaction-delete-modal'), { label: 'delete modal' });
    expect(env.$('#delete-confirm-text').textContent.trim()).toBe(
      'Delete this transaction? You can undo for 10 seconds.'
    );
    env.click(env.$('#delete-confirm-button'));

    await env.waitFor(() => env.$('tr[data-transaction-id="' + txId + '"]') === null, {
      label: 'row removed',
    });
    await waitToast(env, 'Transaction deleted');
    const button = undoButton(env);
    expect(button).toBeTruthy();
    expect(button.textContent.trim()).toBe('Undo');
    expect(button.getAttribute('data-action')).toBe('undo');
    expect(button.classList.contains('app-toast-action')).toBe(true);
    expect(button.classList.contains('app-toast-undo')).toBe(true);
    expect(store.get(txId)).toBeNull();

    env.click(button);
    await waitToast(env, 'Undone');
    expect(store.get(txId)).toEqual(before);
    await waitRow(env, txId);
    expect(env.$('tr[data-transaction-id="' + txId + '"]').textContent).toContain('Exact Title');
    expect(env.$('[data-tags-for="' + txId + '"]').textContent).toContain('groceries');
  });

  test('bulk deleting two transactions offers Undo and restores both with an empty selection', async () => {
    const db = openDatabase(':memory:');
    const a = await seedTransaction(db, { title: 'Bulk One', occurredOn: '2026-03-01' });
    const b = await seedTransaction(db, { title: 'Bulk Two', occurredOn: '2026-03-02' });
    const env = await createEnv({ hash: '#/transactions', db });
    await waitRow(env, a);
    await waitRow(env, b);
    const store = storeFor(env);
    const beforeA = clone(store.get(a));
    const beforeB = clone(store.get(b));

    env.check(env.$('input[data-action="select-transaction"][data-transaction-id="' + a + '"]'), true);
    env.check(env.$('input[data-action="select-transaction"][data-transaction-id="' + b + '"]'), true);
    env.click(env.$('#bulk-delete-button'));
    await env.waitFor(() => env.$('#transaction-delete-modal'), { label: 'bulk delete modal' });
    expect(env.$('#delete-confirm-text').textContent.trim()).toBe(
      'Delete 2 transactions? You can undo for 10 seconds.'
    );
    env.click(env.$('#delete-confirm-button'));
    await env.waitFor(() => env.$('tr[data-transaction-id="' + a + '"]') === null, {
      label: 'rows removed',
    });
    await waitToast(env, '2 transactions deleted');

    await clickUndo(env);
    await waitToast(env, 'Undone');
    expect(store.get(a)).toEqual(beforeA);
    expect(store.get(b)).toEqual(beforeB);
    await waitRow(env, a);
    await waitRow(env, b);
    expect(env.$$('input[data-action="select-transaction"]').every((box) => !box.checked)).toBe(true);
    expect(env.$('#bulk-delete-button').disabled).toBe(true);
    expect(env.$('#bulk-delete-button').textContent.trim()).toBe('Delete selected');
  });

  test('editing a transaction offers Undo and restores previous title/amount/date/comment', async () => {
    const db = openDatabase(':memory:');
    const id = await seedTransaction(db, {
      title: 'Old Title',
      occurredOn: '2026-03-01',
      amountMinor: -1000,
      comment: 'old comment',
    });
    const env = await createEnv({ hash: '#/transactions', db });
    await waitRow(env, id);
    const store = storeFor(env);
    const before = clone(store.get(id));

    env.click(env.$('tr[data-transaction-id="' + id + '"] [data-action="edit-transaction"]'));
    await env.waitFor(() => env.$('#transaction-edit-modal'), { label: 'edit modal' });
    env.change(env.$('#edit-title'), 'New Title');
    env.change(env.$('#edit-amount'), '-42.30');
    env.change(env.$('#edit-occurred-on'), '2026-03-09');
    env.change(env.$('#edit-comment'), 'new comment');
    env.click(env.$('#edit-submit'));
    await env.waitFor(() => env.$('#transaction-edit-modal') === null, { label: 'edit closed' });
    await waitToast(env, 'Transaction updated');
    expect(store.get(id).title).toBe('New Title');

    await clickUndo(env);
    await waitToast(env, 'Undone');
    expect(store.get(id)).toEqual(before);
    await env.waitFor(
      () => {
        const row = env.$('tr[data-transaction-id="' + id + '"]');
        return row && row.textContent.includes('Old Title') && row.textContent.includes('$10.00');
      },
      { label: 'row restored' }
    );
  });

  test('editing transaction tags offers Undo and restores previous tag assignments', async () => {
    const db = openDatabase(':memory:');
    const tagA = await seedTag(db, 'groceries');
    const tagB = await seedTag(db, 'travel');
    const id = await seedTransaction(db, {
      title: 'Shop',
      occurredOn: '2026-03-01',
      tags: [{ tagId: tagA, source: 'rule', createdAt: '2026-03-01T10:00:00.000Z' }],
    });
    const env = await createEnv({ hash: '#/transactions', db });
    await waitRow(env, id);
    const store = storeFor(env);
    const before = clone(store.get(id));

    env.click(env.$('button[data-action="edit-tags"][data-transaction-id="' + id + '"]'));
    await env.waitFor(() => env.$('#transaction-tags-save'), { label: 'tag editor' });
    const tagModal = env.$('#transaction-tags-save').closest('.modal');
    env.check(tagModal.querySelector('input[data-tag-id="' + tagA + '"]'), false);
    env.check(tagModal.querySelector('input[data-tag-id="' + tagB + '"]'), true);
    env.click(env.$('#transaction-tags-save'));
    await waitToast(env, 'Transaction tags updated');
    expect(store.get(id).tags.map((a) => a.tagId)).toEqual([tagB]);

    await clickUndo(env);
    await waitToast(env, 'Undone');
    expect(store.get(id)).toEqual(before);
    await env.waitFor(
      () => {
        const tags = env.$('[data-tags-for="' + id + '"]');
        return tags && tags.textContent.includes('groceries') && !tags.textContent.includes('travel');
      },
      { label: 'tag chips restored' }
    );
  });

  test('bulk tags apply offers Undo and restores every changed transaction and source flag', async () => {
    const db = openDatabase(':memory:');
    const tagA = await seedTag(db, 'groceries');
    const tagB = await seedTag(db, 'travel');
    const tagC = await seedTag(db, 'home');
    const tx1 = await seedTransaction(db, {
      title: 'One',
      occurredOn: '2026-03-01',
      tags: [
        { tagId: tagA, source: 'manual', createdAt: '2026-03-01T10:00:00.000Z' },
        { tagId: tagB, source: 'rule', createdAt: '2026-03-01T10:01:00.000Z' },
      ],
    });
    const tx2 = await seedTransaction(db, {
      title: 'Two',
      occurredOn: '2026-03-02',
      tags: [{ tagId: tagB, source: 'manual', createdAt: '2026-03-02T10:00:00.000Z' }],
    });
    const env = await createEnv({ hash: '#/transactions', db });
    await waitRow(env, tx1);
    await waitRow(env, tx2);
    const store = storeFor(env);
    const before1 = clone(store.get(tx1));
    const before2 = clone(store.get(tx2));

    env.check(env.$('input[data-action="select-transaction"][data-transaction-id="' + tx1 + '"]'), true);
    env.check(env.$('input[data-action="select-transaction"][data-transaction-id="' + tx2 + '"]'), true);
    env.click(env.$('#bulk-tag-button'));
    await env.waitFor(() => env.$('#bulk-tags-modal'), { label: 'bulk tags modal' });
    const boxA = env.$('#bulk-tags-modal input[data-tag-id="' + tagA + '"]');
    const boxB = env.$('#bulk-tags-modal input[data-tag-id="' + tagB + '"]');
    expect(boxA.getAttribute('data-state')).toBe('mixed');
    expect(boxB.getAttribute('data-state')).toBe('all');
    env.check(boxA, true);
    env.check(boxB, false);
    expect(boxA.getAttribute('data-state')).toBe('all');
    expect(boxB.getAttribute('data-state')).toBe('none');
    env.click(env.$('#bulk-tags-save'));

    await waitToast(env, '2 transactions updated');
    expect(store.get(tx2).tags.some((a) => a.tagId === tagA && a.source === 'manual')).toBe(true);
    expect(store.get(tx1).tags.some((a) => a.tagId === tagB)).toBe(false);

    await clickUndo(env);
    await waitToast(env, 'Undone');
    expect(store.get(tx1)).toEqual(before1);
    expect(store.get(tx2)).toEqual(before2);
    void tagC;
  });

  test('tag create, edit and delete offer Undo; delete restores tag, rules and assignments', async () => {
    const db = openDatabase(':memory:');
    const tagId = await seedTag(db, 'managed', '#198754');
    const ruleA = await seedRule(db, { tagId, pattern: 'REWE' });
    const ruleB = await seedRule(db, { tagId, pattern: 'Markt' });
    const txId = await seedTransaction(db, {
      title: 'REWE',
      occurredOn: '2026-03-01',
      comment: 'keep note',
      tags: [{ tagId, source: 'rule', createdAt: '2026-03-01T10:00:00.000Z' }],
    });
    const env = await createEnv({ hash: '#/tags', db });
    await env.waitFor(() => env.$('tr[data-tag-id="' + tagId + '"]'), { label: 'tag row' });
    const store = storeFor(env);

    env.click(env.$('#new-tag'));
    await env.waitFor(() => env.$('#tag-name'), { label: 'new tag modal' });
    env.type(env.$('#tag-name'), 'created-tag');
    env.click(env.$('#tag-save'));
    await waitToast(env, 'Tag created');
    const created = store.getAll('tag').find((t) => t.name === 'created-tag');
    expect(created).toBeTruthy();
    await clickUndo(env);
    await waitToast(env, 'Undone');
    expect(store.get(created.id)).toBeNull();
    await env.waitFor(() => !env.$('#app').textContent.includes('created-tag'), {
      label: 'created tag row gone',
    });

    const beforeEdit = clone(store.get(tagId));
    env.click(env.$('tr[data-tag-id="' + tagId + '"] [data-action="edit"]'));
    await env.waitFor(() => env.$('#tag-name'), { label: 'edit tag modal' });
    env.type(env.$('#tag-name'), 'renamed');
    env.change(env.$('#tag-color'), '#123456');
    env.click(env.$('#tag-save'));
    await waitToast(env, 'Tag updated');
    expect(store.get(tagId).name).toBe('renamed');
    await clickUndo(env);
    await waitToast(env, 'Undone');
    expect(store.get(tagId)).toEqual(beforeEdit);

    const beforeTag = clone(store.get(tagId));
    const beforeRuleA = clone(store.get(ruleA));
    const beforeRuleB = clone(store.get(ruleB));
    const beforeTx = clone(store.get(txId));
    env.click(env.$('tr[data-tag-id="' + tagId + '"] [data-action="delete"]'));
    await env.waitFor(() => env.$('#tag-delete-confirm'), { label: 'tag delete modal' });
    env.click(env.$('#tag-delete-confirm'));
    await waitToast(env, 'Tag deleted');
    expect(store.get(tagId)).toBeNull();
    expect(store.get(ruleA)).toBeNull();
    expect(store.get(ruleB)).toBeNull();
    expect(store.get(txId).tags).toEqual([]);

    await clickUndo(env);
    await waitToast(env, 'Undone');
    expect(store.get(tagId)).toEqual(beforeTag);
    expect(store.get(ruleA)).toEqual(beforeRuleA);
    expect(store.get(ruleB)).toEqual(beforeRuleB);
    expect(store.get(txId)).toEqual(beforeTx);
    await env.waitFor(() => env.$('tr[data-tag-id="' + tagId + '"]'), { label: 'tag row restored' });
  });

  test('merging a tag offers Undo and restores source tag, changed assignments and moved/dropped rules', async () => {
    const db = openDatabase(':memory:');
    const source = await seedTag(db, 'oldtag');
    const target = await seedTag(db, 'newtag');
    const tx1 = await seedTransaction(db, {
      title: 'Collapse',
      occurredOn: '2026-03-01',
      tags: [
        { tagId: source, source: 'manual', createdAt: '2026-03-01T10:00:00.000Z' },
        { tagId: target, source: 'rule', createdAt: '2026-03-01T10:01:00.000Z' },
      ],
    });
    const tx2 = await seedTransaction(db, {
      title: 'Moved',
      occurredOn: '2026-03-02',
      tags: [{ tagId: source, source: 'rule', createdAt: '2026-03-02T10:00:00.000Z' }],
    });
    const ruleMoved = await seedRule(db, { tagId: source, pattern: 'REWE', priority: 100 });
    const ruleDropped = await seedRule(db, { tagId: target, pattern: 'REWE', priority: 200 });
    const ruleUnique = await seedRule(db, { tagId: source, pattern: 'Unique', priority: 300 });
    const env = await createEnv({ hash: '#/tags', db });
    await env.waitFor(() => env.$('tr[data-tag-id="' + source + '"]'), { label: 'source tag row' });
    const store = storeFor(env);
    const before = {
      tag: clone(store.get(source)),
      tx1: clone(store.get(tx1)),
      tx2: clone(store.get(tx2)),
      rules: [ruleMoved, ruleDropped, ruleUnique].map((id) => clone(store.get(id))),
    };

    env.click(env.$('tr[data-tag-id="' + source + '"] [data-action="merge"]'));
    await env.waitFor(() => env.$('#merge-target'), { label: 'merge modal' });
    env.change(env.$('#merge-target'), target);
    await env.waitFor(() => env.$('#merge-confirm') && !env.$('#merge-confirm').disabled, {
      label: 'merge preview',
    });
    env.click(env.$('#merge-confirm'));
    await env.waitFor(() => env.$('tr[data-tag-id="' + source + '"]') === null, {
      label: 'source removed',
    });
    await waitToast(env, /^Merged — /);
    expect(store.get(source)).toBeNull();
    expect(store.get(tx1).tags).toEqual([
      { tagId: target, source: 'manual', createdAt: '2026-03-01T10:01:00.000Z' },
    ]);
    expect(store.get(tx2).tags[0].tagId).toBe(target);
    expect(store.get(ruleDropped)).toBeNull();

    await clickUndo(env);
    await waitToast(env, 'Undone');
    expect(store.get(source)).toEqual(before.tag);
    expect(store.get(tx1)).toEqual(before.tx1);
    expect(store.get(tx2)).toEqual(before.tx2);
    for (const snap of before.rules) expect(store.get(snap.id)).toEqual(snap);
    await env.waitFor(() => env.$('tr[data-tag-id="' + source + '"]'), { label: 'source row restored' });
  });

  test('tagging rule create and edit offer Undo and restore previous rule records', async () => {
    const db = openDatabase(':memory:');
    const tagId = await seedTag(db, 'groceries');
    const existing = await seedRule(db, { tagId, pattern: 'Existing', match: 'contains' });
    const env = await createEnv({ hash: '#/rules', db });
    await env.waitFor(() => env.$('tr[data-rule-id="' + existing + '"]'), { label: 'rule row' });
    const store = storeFor(env);
    const beforeExisting = clone(store.get(existing));

    env.click(env.$('#new-rule'));
    await env.waitFor(() => env.$('#rule-save'), { label: 'new rule modal' });
    env.change(env.$('#rule-tag'), tagId);
    env.type(env.$('#rule-pattern'), 'NewPattern');
    env.click(env.$('#rule-save'));
    await waitToast(env, 'Rule saved');
    const created = store.getAll('tag_rule').find((r) => r.pattern === 'NewPattern');
    expect(created).toBeTruthy();
    await clickUndo(env);
    await waitToast(env, 'Undone');
    expect(store.get(created.id)).toBeNull();

    await env.waitFor(() => env.$('tr[data-rule-id="' + existing + '"]'), { label: 'rule row again' });
    env.click(env.$('tr[data-rule-id="' + existing + '"] [data-action="edit"]'));
    await env.waitFor(() => env.$('#rule-save'), { label: 'edit rule modal' });
    env.type(env.$('#rule-pattern'), 'ChangedPattern');
    env.click(env.$('#rule-save'));
    await waitToast(env, 'Rule saved');
    expect(store.get(existing).pattern).toBe('ChangedPattern');
    await clickUndo(env);
    await waitToast(env, 'Undone');
    expect(store.get(existing)).toEqual(beforeExisting);
  });

  test('tagging rule enable, disable, delete and reorder offer Undo and restore exact records', async () => {
    const db = openDatabase(':memory:');
    const tagId = await seedTag(db, 'groceries');
    const enabledRule = await seedRule(db, { tagId, pattern: 'Enabled', priority: 100, enabled: true });
    const disabledRule = await seedRule(db, { tagId, pattern: 'Disabled', priority: 200, enabled: false });
    const thirdRule = await seedRule(db, { tagId, pattern: 'Third', priority: 300, enabled: true });
    const env = await createEnv({ hash: '#/rules', db });
    await env.waitFor(() => env.$$('tr[data-rule-id]').length === 3, { label: 'rule rows' });
    const store = storeFor(env);
    const beforeEnabled = clone(store.get(enabledRule));
    const beforeDisabled = clone(store.get(disabledRule));
    const beforeAll = store.getAll('tag_rule').map(clone);

    env.check(env.$('tr[data-rule-id="' + enabledRule + '"] input[data-action="toggle"]'), false);
    await waitToast(env, 'Rule disabled');
    expect(store.get(enabledRule).enabled).toBe(false);
    await clickUndo(env);
    await waitToast(env, 'Undone');
    expect(store.get(enabledRule)).toEqual(beforeEnabled);

    env.check(env.$('tr[data-rule-id="' + disabledRule + '"] input[data-action="toggle"]'), true);
    await waitToast(env, 'Rule enabled');
    expect(store.get(disabledRule).enabled).toBe(true);
    await clickUndo(env);
    await waitToast(env, 'Undone');
    expect(store.get(disabledRule)).toEqual(beforeDisabled);

    env.click(env.$('tr[data-rule-id="' + thirdRule + '"] [data-action="delete"]'));
    await env.waitFor(() => env.$('#rule-delete-modal'), { label: 'rule delete modal' });
    const modalText = env.$('#rule-delete-modal').textContent.replace(/\s+/g, ' ');
    expect(modalText).toContain('Delete this rule? You can undo for 10 seconds.');
    env.click(env.$('#rule-delete-confirm'));
    await waitToast(env, 'Rule deleted');
    expect(store.get(thirdRule)).toBeNull();
    await clickUndo(env);
    await waitToast(env, 'Undone');
    expect(store.get(thirdRule)).toEqual(beforeAll.find((r) => r.id === thirdRule));

    await env.waitFor(() => env.$$('tr[data-rule-id]').length === 3, { label: 'rows again' });
    const firstRow = env.$('#rules-table tr[data-rule-id]');
    expect(firstRow.getAttribute('data-rule-id')).toBe(enabledRule);
    env.click(env.$('tr[data-rule-id="' + enabledRule + '"] [data-action="down"]'));
    await waitToast(env, 'Rules reordered');
    expect(store.getAll('tag_rule').sort((a, b) => a.priority - b.priority)[0].id).toBe(disabledRule);
    await clickUndo(env);
    await waitToast(env, 'Undone');
    for (const snap of beforeAll) expect(store.get(snap.id)).toEqual(snap);
    await env.waitFor(
      () => env.$('#rules-table tr[data-rule-id]').getAttribute('data-rule-id') === enabledRule,
      { label: 'original rule order restored' }
    );
  });

  test('redaction rule create, edit, delete and reorder offer Undo and restore previous fields/order', async () => {
    const db = openDatabase(':memory:');
    const rule1 = await seedRedactionRule(db, { position: 0, match: 'word', pattern: 'Alpha' });
    const rule2 = await seedRedactionRule(db, { position: 1, match: 'word', pattern: 'Beta' });
    const env = await createEnv({ hash: '#/redaction', db });
    await env.waitFor(() => env.$$('tr[data-redaction-rule-id]').length === 2, {
      label: 'redaction rows',
    });
    const store = storeFor(env);
    const before1 = clone(store.get(rule1));
    const before2 = clone(store.get(rule2));

    env.click(env.$('#new-redaction-rule'));
    await env.waitFor(() => env.$('#redaction-rule-modal'), { label: 'new redaction modal' });
    env.type(env.$('#redaction-pattern'), 'Gamma');
    env.click(env.$('#redaction-rule-save'));
    await waitToast(env, 'Redaction rule saved');
    const created = store.getAll('redaction_rule').find((r) => r.pattern === 'Gamma');
    expect(created).toBeTruthy();
    await clickUndo(env);
    await waitToast(env, 'Undone');
    expect(store.get(created.id)).toBeNull();

    await env.waitFor(() => env.$$('tr[data-redaction-rule-id]').length === 2, {
      label: 'rows after create undo',
    });
    env.click(env.$('tr[data-redaction-rule-id="' + rule1 + '"] [data-action="edit"]'));
    await env.waitFor(() => env.$('#redaction-rule-modal'), { label: 'edit redaction modal' });
    env.type(env.$('#redaction-pattern'), 'Alpha Edited');
    env.click(env.$('#redaction-rule-save'));
    await waitToast(env, 'Redaction rule updated');
    expect(store.get(rule1).pattern).toBe('Alpha Edited');
    await clickUndo(env);
    await waitToast(env, 'Undone');
    expect(store.get(rule1)).toEqual(before1);

    env.click(env.$('tr[data-redaction-rule-id="' + rule2 + '"] [data-action="delete"]'));
    await env.waitFor(() => env.$('#redaction-delete-modal'), { label: 'delete redaction modal' });
    expect(env.$('#redaction-delete-text').textContent.trim()).toBe(
      'Delete this redaction rule? You can undo for 10 seconds.'
    );
    env.click(env.$('#redaction-delete-confirm'));
    await waitToast(env, 'Redaction rule deleted');
    expect(store.get(rule2)).toBeNull();
    await clickUndo(env);
    await waitToast(env, 'Undone');
    expect(store.get(rule2)).toEqual(before2);

    await env.waitFor(() => env.$$('tr[data-redaction-rule-id]').length === 2, {
      label: 'rows after delete undo',
    });
    env.click(env.$('tr[data-redaction-rule-id="' + rule1 + '"] [data-action="down"]'));
    await waitToast(env, 'Redaction rules reordered');
    const ordered = store
      .getAll('redaction_rule')
      .sort((a, b) => a.position - b.position)
      .map((r) => r.id);
    expect(ordered).toEqual([rule2, rule1]);
    await clickUndo(env);
    await waitToast(env, 'Undone');
    expect(store.get(rule1)).toEqual(before1);
    expect(store.get(rule2)).toEqual(before2);
    await env.waitFor(
      () => env.$('#redaction-rules-table tr[data-redaction-rule-id]').getAttribute('data-redaction-rule-id') === rule1,
      { label: 'original redaction order restored' }
    );
  });

  test('scrubbing existing titles updates the warning and offers Undo restoring persisted titles', async () => {
    const db = openDatabase(':memory:');
    const tagId = await seedTag(db, 'sensitive');
    const txId = await seedTransaction(db, {
      occurredOn: '2026-03-01',
      title: 'Payment John Smith',
      amountMinor: -4210,
      comment: 'scrub note',
    });
    await assignTag(db, txId, tagId, 'rule');
    await seedRedactionRule(db, { position: 0, match: 'word', pattern: 'John Smith' });
    const env = await createEnv({ hash: '#/redaction', db });
    await env.waitFor(() => env.$('tr[data-redaction-rule-id]'), { label: 'redaction rule row' });
    const store = storeFor(env);
    const before = clone(store.get(txId));

    env.click(env.$('#scrub-existing-button'));
    await env.waitFor(() => env.$('#scrub-preview-modal'), { label: 'scrub preview' });
    expect(env.$('#scrub-preview-modal').textContent.replace(/\s+/g, ' ')).toContain(
      'Rewriting transaction titles cannot be undone after the 10-second undo window. Only the redacted titles will be sent to the server.'
    );
    env.click(env.$('#scrub-confirm-button'));
    await env.waitFor(() => env.$('#scrub-preview-modal') === null, { label: 'scrub modal closed' });
    await waitToast(env, '1 transaction title(s) redacted');
    expect(store.get(txId).title).toBe('Payment ***');
    const writesBeforeUndo = recordWrites(env).length;

    await clickUndo(env);
    await waitToast(env, 'Undone');
    expect(store.get(txId)).toEqual(before);
    expect(recordWrites(env).length).toBeGreaterThan(writesBeforeUndo);
    const undoBatch = recordWrites(env)[recordWrites(env).length - 1];
    expect(undoBatch.method).toBe('POST');
    expect(undoBatch.url).toBe('/api/records/batch');
  });

  test('single-level replacement hides action A undo and only action B can be undone', async () => {
    const db = openDatabase(':memory:');
    const a = await seedTransaction(db, { title: 'Alpha', occurredOn: '2026-03-01' });
    const b = await seedTransaction(db, { title: 'Beta', occurredOn: '2026-03-02' });
    const env = await createEnv({ hash: '#/transactions', db });
    await waitRow(env, a);
    await waitRow(env, b);
    const store = storeFor(env);
    const undo = env.loader.load('util/undo');

    env.click(env.$('tr[data-transaction-id="' + a + '"] [data-action="edit-transaction"]'));
    await env.waitFor(() => env.$('#transaction-edit-modal'), { label: 'edit modal' });
    env.change(env.$('#edit-title'), 'Alpha Edited');
    env.click(env.$('#edit-submit'));
    await env.waitFor(() => env.$('#transaction-edit-modal') === null, { label: 'edit closed' });
    await waitToast(env, 'Transaction updated');
    const oldButton = undoButton(env);
    expect(oldButton).toBeTruthy();
    expect(store.get(a).title).toBe('Alpha Edited');

    env.click(env.$('tr[data-transaction-id="' + b + '"] [data-action="delete-transaction"]'));
    await env.waitFor(() => env.$('#transaction-delete-modal'), { label: 'delete modal' });
    env.click(env.$('#delete-confirm-button'));
    await env.waitFor(() => env.$('tr[data-transaction-id="' + b + '"]') === null, {
      label: 'b removed',
    });
    await waitToast(env, 'Transaction deleted');
    expect(undo.isPending()).toBe(true);
    expect(env.$$('#toast-container .toast')).toHaveLength(1);
    expect(undoButton(env)).not.toBe(oldButton);

    env.click(oldButton);
    await sleep(20);
    expect(store.get(a).title).toBe('Alpha Edited');
    expect(store.get(b)).toBeNull();
    expect(undo.isPending()).toBe(true);

    const currentButton = undoButton(env);
    env.click(currentButton);
    await waitToast(env, 'Undone');
    expect(store.get(b)).toBeTruthy();
    expect(store.get(a).title).toBe('Alpha Edited');
  });

  test('route change and store clear cancel pending undo and block later writes', async () => {
    const db = openDatabase(':memory:');
    const a = await seedTransaction(db, { title: 'Route Cancel', occurredOn: '2026-03-01' });
    const b = await seedTransaction(db, { title: 'Store Cancel', occurredOn: '2026-03-02' });
    const env = await createEnv({ hash: '#/transactions', db });
    await waitRow(env, a);
    await waitRow(env, b);
    const store = storeFor(env);
    const undo = env.loader.load('util/undo');

    env.click(env.$('tr[data-transaction-id="' + a + '"] [data-action="delete-transaction"]'));
    await env.waitFor(() => env.$('#transaction-delete-modal'), { label: 'delete modal a' });
    env.click(env.$('#delete-confirm-button'));
    await waitToast(env, 'Transaction deleted');
    const routeButton = undoButton(env);
    expect(undo.isPending()).toBe(true);
    const writesBeforeRoute = recordWrites(env).length;

    await env.goto('#/tags');
    await env.waitFor(() => !undo.isPending() && !undoButton(env), { label: 'route cleared undo' });
    env.click(routeButton);
    await sleep(20);
    expect(recordWrites(env).length).toBe(writesBeforeRoute);
    expect(store.get(a)).toBeNull();

    await env.goto('#/transactions');
    await waitRow(env, b);
    env.click(env.$('tr[data-transaction-id="' + b + '"] [data-action="delete-transaction"]'));
    await env.waitFor(() => env.$('#transaction-delete-modal'), { label: 'delete modal b' });
    env.click(env.$('#delete-confirm-button'));
    await waitToast(env, 'Transaction deleted');
    const storeButton = undoButton(env);
    expect(undo.isPending()).toBe(true);
    const writesBeforeClear = recordWrites(env).length;

    store.clear();
    await env.waitFor(() => !undo.isPending() && !undoButton(env), { label: 'store clear cancelled undo' });
    env.click(storeButton);
    await sleep(20);
    expect(recordWrites(env).length).toBe(writesBeforeClear);

    // The same listener also covers session expiry / vault lock paths that
    // dispatch the store-cleared event directly.
    await env.goto('#/transactions');
    const db2 = openDatabase(':memory:');
    const c = await seedTransaction(db2, { title: 'Event Cancel', occurredOn: '2026-03-03' });
    const env2 = await createEnv({ hash: '#/transactions', db: db2 });
    await waitRow(env2, c);
    const undo2 = env2.loader.load('util/undo');
    env2.click(env2.$('tr[data-transaction-id="' + c + '"] [data-action="delete-transaction"]'));
    await env2.waitFor(() => env2.$('#transaction-delete-modal'), { label: 'delete modal c' });
    env2.click(env2.$('#delete-confirm-button'));
    await waitToast(env2, 'Transaction deleted');
    const eventButton = undoButton(env2);
    const writesBeforeEvent = recordWrites(env2).length;
    expect(undo2.isPending()).toBe(true);
    env2.document.dispatchEvent(new env2.window.Event('buujai:store-cleared'));
    await env2.waitFor(() => !undo2.isPending() && !undoButton(env2), {
      label: 'store-cleared event cancelled undo',
    });
    env2.click(eventButton);
    await sleep(20);
    expect(recordWrites(env2).length).toBe(writesBeforeEvent);
  });

  test('undo failure disables Undo, clears pending state, toasts the error and keeps data deleted', async () => {
    const db = openDatabase(':memory:');
    const id = await seedTransaction(db, { title: 'Fail Undo', occurredOn: '2026-03-01' });
    const env = await createEnv({ hash: '#/transactions', db });
    await waitRow(env, id);
    const store = storeFor(env);
    const undo = env.loader.load('util/undo');

    env.click(env.$('tr[data-transaction-id="' + id + '"] [data-action="delete-transaction"]'));
    await env.waitFor(() => env.$('#transaction-delete-modal'), { label: 'delete modal' });
    env.click(env.$('#delete-confirm-button'));
    await waitToast(env, 'Transaction deleted');
    expect(store.get(id)).toBeNull();

    const api = env.loader.load('api');
    const originalBatch = api.records.batch;
    api.records.batch = function () {
      return Promise.reject({ code: 'SAVE_FAILED', message: 'Inverse write rejected' });
    };
    try {
      const button = undoButton(env);
      env.click(button);
      await waitToast(env, 'Could not undo: Inverse write rejected');
      expect(undo.isPending()).toBe(false);
      expect(undoButton(env)).toBeNull();
      expect(store.get(id)).toBeNull();
      expect(env.$('tr[data-transaction-id="' + id + '"]')).toBeNull();
    } finally {
      api.records.batch = originalBatch;
    }
  });

  test('while Undo is running the button is disabled, reads Undoing… and double click writes once', async () => {
    const db = openDatabase(':memory:');
    const id = await seedTransaction(db, { title: 'Slow Undo', occurredOn: '2026-03-01' });
    const env = await createEnv({ hash: '#/transactions', db });
    await waitRow(env, id);
    const store = storeFor(env);

    env.click(env.$('tr[data-transaction-id="' + id + '"] [data-action="delete-transaction"]'));
    await env.waitFor(() => env.$('#transaction-delete-modal'), { label: 'delete modal' });
    env.click(env.$('#delete-confirm-button'));
    await waitToast(env, 'Transaction deleted');

    const api = env.loader.load('api');
    const originalBatch = api.records.batch;
    let batchCalls = 0;
    let release = null;
    api.records.batch = function (payload) {
      batchCalls += 1;
      if (batchCalls === 1) {
        return new Promise((resolve, reject) => {
          release = function () {
            originalBatch(payload).then(resolve, reject);
          };
        });
      }
      return originalBatch(payload);
    };
    try {
      const button = undoButton(env);
      env.click(button);
      expect(button.disabled).toBe(true);
      expect(button.textContent).toBe('Undoing\u2026');
      await env.waitFor(() => typeof release === 'function', { label: 'inverse write started' });
      button.dispatchEvent(new env.window.MouseEvent('click', { bubbles: true, cancelable: true }));
      env.click(button);
      await sleep(20);
      expect(batchCalls).toBe(1);
      release();
      await waitToast(env, 'Undone');
      expect(batchCalls).toBe(1);
      expect(store.get(id)).toBeTruthy();
    } finally {
      api.records.batch = originalBatch;
    }
  });

  test('toast markup, handle and util/undo TTL/close semantics match the contract', async () => {
    const env = await createEnv({ hash: '#/tags' });
    await env.settle(20);
    const toast = env.loader.load('util/toast');
    const undo = env.loader.load('util/undo');
    expect(undo.DEFAULT_TTL_MS).toBe(10000);

    const plainHandle = toast.show('Plain toast');
    const plainToast = plainHandle.el;
    expect(plainToast.getAttribute('role')).toBe('status');
    expect(plainToast.querySelector('.toast-body').textContent).toBe('Plain toast');
    expect(plainToast.querySelector('.app-toast-action')).toBeNull();
    expect(plainToast.querySelector('.btn-close')).toBeTruthy();
    const plainOptions = env.bootstrap.Toast.instances[env.bootstrap.Toast.instances.length - 1].options;
    expect(plainOptions.delay).toBe(4000);
    expect(plainOptions.autohide).toBe(true);
    plainHandle.hide();
    expect(env.document.body.contains(plainToast)).toBe(false);

    expect(undo.offer({ run: () => Promise.resolve() })).toBeNull();
    expect(undo.offer({ message: 'Missing run' })).toBeNull();

    const token = undo.offer({ message: 'Timed undo', run: () => Promise.resolve(), ttlMs: 30 });
    expect(typeof token).toBe('number');
    expect(undo.isPending()).toBe(true);
    const timedToast = undoButton(env).closest('.toast');
    const actionButton = timedToast.querySelector('.app-toast-action.app-toast-undo');
    expect(actionButton.getAttribute('data-action')).toBe('undo');
    expect(actionButton.textContent.trim()).toBe('Undo');
    const wrapper = actionButton.parentElement;
    const buttons = Array.from(wrapper.children).filter((child) => child.tagName === 'BUTTON');
    expect(buttons.map((b) => b.className.includes('app-toast-undo') ? 'undo' : 'close')).toEqual([
      'undo',
      'close',
    ]);
    const timedOptions = env.bootstrap.Toast.instances[env.bootstrap.Toast.instances.length - 1].options;
    expect(timedOptions.delay).toBe(30);
    expect(timedOptions.autohide).toBe(true);
    await sleep(60);
    expect(undo.isPending()).toBe(false);
    expect(undoButton(env)).toBeNull();

    undo.offer({ message: 'Closed undo', run: () => Promise.resolve(), ttlMs: 5000 });
    expect(undo.isPending()).toBe(true);
    const closeToast = undoButton(env).closest('.toast');
    closeToast.dispatchEvent(new env.window.Event('hidden.bs.toast'));
    expect(undo.isPending()).toBe(false);
    expect(env.document.body.contains(closeToast)).toBe(false);
    undo.clear();
  });

  test('undo writes stay encrypted and snapshots are never stored in browser storage', async () => {
    const db = openDatabase(':memory:');
    const tagId = await seedTag(db, 'UndoSecretTag');
    const txId = await seedTransaction(db, {
      title: 'UndoSecretTitle',
      occurredOn: '2026-03-01',
      comment: 'UndoSecretComment',
    });
    await assignTag(db, txId, tagId, 'manual');
    const ruleId = await seedRedactionRule(db, {
      position: 0,
      match: 'word',
      pattern: 'UndoSecretPattern',
    });
    const env = await createEnv({ hash: '#/transactions', db });
    await waitRow(env, txId);

    env.click(env.$('tr[data-transaction-id="' + txId + '"] [data-action="delete-transaction"]'));
    await env.waitFor(() => env.$('#transaction-delete-modal'), { label: 'delete modal' });
    env.click(env.$('#delete-confirm-button'));
    await waitToast(env, 'Transaction deleted');
    await clickUndo(env);
    await waitToast(env, 'Undone');

    await env.goto('#/tags');
    await env.waitFor(() => env.$('tr[data-tag-id="' + tagId + '"]'), { label: 'tag row' });
    env.click(env.$('tr[data-tag-id="' + tagId + '"] [data-action="delete"]'));
    await env.waitFor(() => env.$('#tag-delete-confirm'), { label: 'tag delete modal' });
    env.click(env.$('#tag-delete-confirm'));
    await waitToast(env, 'Tag deleted');
    await clickUndo(env);
    await waitToast(env, 'Undone');

    await env.goto('#/redaction');
    await env.waitFor(() => env.$('tr[data-redaction-rule-id="' + ruleId + '"]'), {
      label: 'redaction row',
    });
    env.click(env.$('tr[data-redaction-rule-id="' + ruleId + '"] [data-action="delete"]'));
    await env.waitFor(() => env.$('#redaction-delete-modal'), { label: 'redaction delete modal' });
    env.click(env.$('#redaction-delete-confirm'));
    await waitToast(env, 'Redaction rule deleted');
    await clickUndo(env);
    await waitToast(env, 'Undone');

    const markers = [
      'UndoSecretTag',
      'UndoSecretTitle',
      'UndoSecretComment',
      'UndoSecretPattern',
      env.password,
      env.fixture.secretKey,
    ];
    expect(env.fetchLog.some((f) => f.method === 'POST' && f.url === '/api/records/batch')).toBe(true);
    for (const call of env.fetchLog) {
      expect(call.url, call.method + ' ' + call.url).toMatch(ALLOWED_API);
      if (call.body) {
        for (const marker of markers) expect(call.body).not.toContain(marker);
      }
    }
    const dbDump = JSON.stringify(env.db.query('SELECT * FROM encrypted_records').all());
    for (const marker of markers.slice(0, 4)) expect(dbDump).not.toContain(marker);

    const storageKeys = []
      .concat(Object.keys(env.window.localStorage), Object.keys(env.window.sessionStorage));
    expect(storageKeys.some((key) => /undo/i.test(key))).toBe(false);
    const storageDump = JSON.stringify({
      local: Object.assign({}, env.window.localStorage),
      session: Object.assign({}, env.window.sessionStorage),
    });
    for (const marker of markers.slice(0, 4)) expect(storageDump).not.toContain(marker);
    expect(storageDump).not.toContain(env.password);
    expect(storageDump).not.toContain(env.fixture.secretKey);
  });

  test('excluded preference mutation clears pending undo so stale snapshots cannot overwrite it', async () => {
    const env = await createEnv({ hash: '#/settings' });
    await env.waitFor(() => env.$('#currency-select'), { label: 'settings account card' });
    const undo = env.loader.load('util/undo');
    let ran = false;
    undo.offer({
      message: 'Pending undo',
      run: function () {
        ran = true;
        return Promise.resolve();
      },
    });
    expect(undo.isPending()).toBe(true);
    expect(undoButton(env)).toBeTruthy();

    env.change(env.$('#currency-select'), 'EUR');
    await waitToast(env, 'Currency updated');
    await env.waitFor(() => !undo.isPending() && !undoButton(env), {
      label: 'preference change cleared undo',
    });
    expect(ran).toBe(false);
  });

  test('same-view Reports filter change via pushState keeps undo and Undo refreshes current report state', async () => {
    const db = openDatabase(':memory:');
    const tagId = await seedTag(db, 'groceries');
    const txId = await seedTransaction(db, {
      occurredOn: YEAR + '-03-05',
      title: 'Report Undo',
      amountMinor: -1000,
    });
    await assignTag(db, txId, tagId, 'manual');
    const env = await createEnv({ hash: '#/reports/' + YEAR + '/03', db });
    await env.waitFor(
      () => env.$('#monthly-transactions-card tr[data-transaction-id="' + txId + '"]'),
      { label: 'monthly row' }
    );
    const store = storeFor(env);
    const undo = env.loader.load('util/undo');

    env.click(
      env.$('#monthly-transactions-card tr[data-transaction-id="' + txId + '"] [data-action="delete-transaction"]')
    );
    await env.waitFor(() => env.$('#transaction-delete-modal'), { label: 'delete modal' });
    env.click(env.$('#delete-confirm-button'));
    await waitToast(env, 'Transaction deleted');
    expect(undo.isPending()).toBe(true);
    expect(store.get(txId)).toBeNull();

    const hashBeforeFilter = env.window.location.hash;
    env.check(env.$('input[data-tag-id="' + tagId + '"]'), true);
    await env.waitFor(() => env.window.location.hash !== hashBeforeFilter, {
      label: 'same-view filter pushState changed hash',
    });
    expect(env.window.location.hash).toContain('tags=' + tagId);
    expect(undo.isPending()).toBe(true);
    expect(undoButton(env)).toBeTruthy();

    await clickUndo(env);
    await waitToast(env, 'Undone');
    await env.waitFor(
      () => env.$('#monthly-transactions-card tr[data-transaction-id="' + txId + '"]'),
      { label: 'restored row in filtered current report' }
    );
    expect(env.$('#report-month').value).toBe('3');
    expect(env.$('input[data-tag-id="' + tagId + '"]').checked).toBe(true);
    expect(store.get(txId).title).toBe('Report Undo');
  });
});
