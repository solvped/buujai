import { describe, expect, test } from 'bun:test';
import { openDatabase } from '../../src/server/db/index.js';
import { createEnv, sleep } from './env.js';
import { assignTag, seedRule, seedTag, seedTransaction, storeFor } from './fixtures.js';
import { useTestClock } from '../helpers/clock.js';

useTestClock();

function toastTexts(env) {
  return env.$$('.toast-body').map((el) => el.textContent.trim());
}

function recordWrites(env) {
  return env.fetchLog.filter(
    (f) =>
      (f.method === 'PUT' && f.url.startsWith('/api/records/')) ||
      (f.method === 'POST' && f.url === '/api/records/batch')
  );
}

function pressEnter(env, el) {
  el.dispatchEvent(new env.window.KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
}

describe('002 tagging rules — UI acceptance', () => {
  test('typing a rule pattern shows a debounced local read-only match preview with no network calls', async () => {
    const db = openDatabase(':memory:');
    const tagId = await seedTag(db, 'groceries');
    await seedTransaction(db, { title: 'REWE Einkauf', occurredOn: '2026-03-01' });
    await seedTransaction(db, { title: 'Cafe', occurredOn: '2026-03-02' });

    const env = await createEnv({ hash: '#/rules', db });
    await env.waitFor(() => env.$('#new-rule'), { label: 'rules view' });
    env.click(env.$('#new-rule'));
    await env.waitFor(() => env.$('#rule-save'), { label: 'rule form modal' });
    await env.settle(40);
    const callsBefore = env.fetchLog.length;

    env.change(env.$('#rule-tag'), tagId);
    env.type(env.$('#rule-pattern'), 'REWE');
    await sleep(100);
    // Preview is local: no new requests at all.
    expect(env.fetchLog.length).toBe(callsBefore);

    await env.waitFor(
      () => {
        const box = env.$('#rule-simulate');
        if (!box) return false;
        const text = box.textContent.replace(/\s+/g, ' ').trim();
        return (
          text.includes('Matches 1 existing transaction.') &&
          text.includes('Rules apply to new imports only; existing transactions are not changed.')
        );
      },
      { label: 'read-only preview shows 1 matching transaction', timeout: 2000 }
    );
    expect(env.fetchLog.length).toBe(callsBefore);
    expect(env.fetchLog.some((f) => f.url.includes('/api/tag-rules'))).toBe(false);
  });

  test('rule preview with the Enabled switch off shows the disabled note and no match count', async () => {
    const db = openDatabase(':memory:');
    const tagId = await seedTag(db, 'groceries');
    await seedTransaction(db, { title: 'REWE Einkauf', occurredOn: '2026-03-01' });

    const env = await createEnv({ hash: '#/rules', db });
    await env.waitFor(() => env.$('#new-rule'), { label: 'rules view' });
    env.click(env.$('#new-rule'));
    await env.waitFor(() => env.$('#rule-save'), { label: 'rule form modal' });
    env.change(env.$('#rule-tag'), tagId);
    env.type(env.$('#rule-pattern'), 'REWE');
    await env.waitFor(
      () => env.$('#rule-simulate') && env.$('#rule-simulate').textContent.includes('Matches 1 existing transaction.'),
      { label: 'enabled preview', timeout: 2000 }
    );

    env.check(env.$('#rule-enabled'), false);
    await env.waitFor(
      () => {
        const text = env.$('#rule-simulate') ? env.$('#rule-simulate').textContent.replace(/\s+/g, ' ') : '';
        return text.trim() === 'This rule is disabled. It will not tag future imports.';
      },
      { label: 'disabled rule preview note', timeout: 2000 }
    );
    const text = env.$('#rule-simulate').textContent.replace(/\s+/g, ' ');
    expect(text).not.toContain('Matches');
    expect(text).not.toMatch(/\b1\b/);
  });

  test('rule preview with an invalid regex shows an inline error and writes nothing', async () => {
    const db = openDatabase(':memory:');
    const tagId = await seedTag(db, 'groceries');
    const env = await createEnv({ hash: '#/rules', db });
    await env.waitFor(() => env.$('#new-rule'), { label: 'rules view' });
    env.click(env.$('#new-rule'));
    await env.waitFor(() => env.$('#rule-save'), { label: 'rule form modal' });
    const writesBefore = recordWrites(env).length;
    env.change(env.$('#rule-tag'), tagId);
    env.change(env.$('#rule-match'), 'regex');
    env.type(env.$('#rule-pattern'), '[');
    await env.waitFor(
      () => {
        const box = env.$('#rule-simulate');
        return box && box.querySelector('.alert.alert-danger') && box.textContent.includes('Invalid regular expression');
      },
      { label: 'inline invalid regex error', timeout: 2000 }
    );
    expect(env.fetchLog.some((f) => f.url.includes('/api/tag-rules'))).toBe(false);
    expect(recordWrites(env).length).toBe(writesBefore);
    expect(env.$('tr[data-rule-id]')).toBeNull();
  });

  test('saving a rule that matches 14 transactions writes only the rule, toasts Rule saved and leaves tags unchanged', async () => {
    const db = openDatabase(':memory:');
    const tagId = await seedTag(db, 'groceries');
    for (let i = 0; i < 14; i++) await seedTransaction(db, { title: 'REWE ' + i, occurredOn: '2026-03-01' });
    await seedTransaction(db, { title: 'Cafe', occurredOn: '2026-03-02' });

    const env = await createEnv({ hash: '#/rules', db });
    await env.waitFor(() => env.$('#new-rule'), { label: 'rules view' });
    const storeBefore = storeFor(env);
    const txSnapshot = JSON.stringify(storeBefore.getAll('transaction'));
    const capturedTx = storeBefore.getAll('transaction').find((tx) => tx.title === 'REWE 0');
    env.click(env.$('#new-rule'));
    await env.waitFor(() => env.$('#rule-save'), { label: 'rule form modal' });
    await env.settle(30);

    env.change(env.$('#rule-tag'), tagId);
    env.type(env.$('#rule-pattern'), 'REWE');
    await env.waitFor(
      () => {
        const box = env.$('#rule-simulate') && env.$('#rule-simulate').textContent.replace(/\s+/g, ' ');
        return box && box.includes('Matches 14 existing transactions.');
      },
      { label: 'preview shows 14 matching transactions', timeout: 2000 }
    );
    const writesBefore = recordWrites(env).length;
    env.click(env.$('#rule-save'));
    await env.waitFor(
      () => toastTexts(env).some((t) => t === 'Rule saved'),
      { label: 'Rule saved toast', timeout: 2000 }
    );
    await env.waitFor(() => env.$('#rules-table tr[data-rule-id]'), { label: 'rule appears in list' });
    const newWrites = recordWrites(env).slice(writesBefore);
    expect(newWrites).toHaveLength(1);
    expect(newWrites[0].method).toBe('PUT');
    expect(newWrites[0].url.startsWith('/api/records/')).toBe(true);
    expect(env.fetchLog.some((f) => f.url.includes('/api/tag-rules'))).toBe(false);
    const store = storeFor(env);
    expect(JSON.stringify(store.getAll('transaction'))).toBe(txSnapshot);
    expect(store.get(capturedTx.id)).toBe(capturedTx);
    expect(store.getAll('tag_rule')).toHaveLength(1);
  });

  test("toggling a rule's enable switch toasts Rule enabled/Rule disabled and leaves transactions unchanged", async () => {
    const db = openDatabase(':memory:');
    const tagId = await seedTag(db, 'groceries');
    const tx1 = await seedTransaction(db, { title: 'REWE 1', occurredOn: '2026-03-01' });
    const tx2 = await seedTransaction(db, { title: 'REWE 2', occurredOn: '2026-03-02' });
    const ruleId = await seedRule(db, { tagId, pattern: 'REWE' });
    await assignTag(db, tx1, tagId, 'rule');
    await assignTag(db, tx2, tagId, 'rule');

    const env = await createEnv({ hash: '#/rules', db });
    await env.waitFor(() => env.$('tr[data-rule-id="' + ruleId + '"]'), { label: 'rule row' });
    const store = storeFor(env);
    const txSnapshot = JSON.stringify(store.getAll('transaction'));
    const toggleBefore = env.$('tr[data-rule-id="' + ruleId + '"] input[data-action=toggle]');
    expect(toggleBefore.checked).toBe(true);
    env.check(toggleBefore, false);
    await env.waitFor(
      () => toastTexts(env).some((t) => t === 'Rule disabled'),
      { label: 'Rule disabled toast', timeout: 2000 }
    );
    await env.waitFor(
      () => {
        const row = env.$('tr[data-rule-id="' + ruleId + '"]');
        if (!row) return false;
        return row.querySelector('input[data-action=toggle]').checked === false;
      },
      { label: 'list refreshed with rule disabled' }
    );
    expect(store.get(ruleId).enabled).toBe(false);
    expect(JSON.stringify(store.getAll('transaction'))).toBe(txSnapshot);
    expect(store.getAll('transaction').every((tx) => tx.tags.length === 1)).toBe(true);

    env.check(env.$('tr[data-rule-id="' + ruleId + '"] input[data-action=toggle]'), true);
    await env.waitFor(
      () => toastTexts(env).some((t) => t === 'Rule enabled'),
      { label: 'Rule enabled toast', timeout: 2000 }
    );
    expect(store.get(ruleId).enabled).toBe(true);
    expect(JSON.stringify(store.getAll('transaction'))).toBe(txSnapshot);
  });

  test('#/rules has no reapply button and its toolbar holds only #new-rule', async () => {
    const db = openDatabase(':memory:');
    const tagId = await seedTag(db, 'groceries');
    await seedRule(db, { tagId, pattern: 'REWE' });
    const env = await createEnv({ hash: '#/rules', db });
    await env.waitFor(() => env.$('#rules-table tr[data-rule-id]'), { label: 'rules view' });
    expect(env.$('#reapply-button')).toBeNull();
    const toolbar = env.$('.app-card-head .app-toolbar');
    expect(toolbar).toBeTruthy();
    const buttons = Array.from(toolbar.querySelectorAll('button'));
    expect(buttons.map((b) => b.id)).toEqual(['new-rule']);
    expect(buttons[0].classList.contains('btn')).toBe(true);
    expect(buttons[0].classList.contains('btn-sm')).toBe(true);
    expect(buttons[0].classList.contains('btn-primary')).toBe(true);
  });

  test('toggling a tag in a transaction row updates its chip immediately and persists after reload', async () => {
    const db = openDatabase(':memory:');
    const tagId = await seedTag(db, 'groceries');
    const txId = await seedTransaction(db, { title: 'REWE', occurredOn: '2026-03-01', comment: 'tag note' });
    const env = await createEnv({ hash: '#/transactions', db });
    await env.waitFor(() => env.$('tr[data-transaction-id="' + txId + '"]'), { label: 'transactions list' });
    env.click(env.$('button[data-action=edit-tags][data-transaction-id="' + txId + '"]'));
    await env.waitFor(() => env.$('#transaction-tags-save'), { label: 'tag editor modal' });

    const modal = env.$('#transaction-tags-save').closest('.modal');
    const checkbox = modal.querySelector('input[data-tag-id="' + tagId + '"]');
    expect(checkbox.checked).toBe(false);
    env.check(checkbox, true);
    env.click(env.$('#transaction-tags-save'));
    await env.waitFor(
      () => {
        const span = env.$('[data-tags-for="' + txId + '"]');
        return span && span.textContent.includes('groceries');
      },
      { label: 'chip updated immediately' }
    );
    const stored = storeFor(env).get(txId);
    expect(stored.tags.find((a) => a.tagId === tagId).source).toBe('manual');
    expect(stored.comment).toBe('tag note');
    expect(stored.v).toBe(2);
    expect(env.fetchLog.some((f) => f.method === 'PUT' && f.url === '/api/records/' + txId)).toBe(true);

    const env2 = await createEnv({ hash: '#/transactions', db });
    await env2.waitFor(() => env2.$('tr[data-transaction-id="' + txId + '"]'), { label: 'reloaded list' });
    expect(env2.$('[data-tags-for="' + txId + '"]').textContent).toContain('groceries');
  });

  test('rule-sourced tags are editable in the tag editor with no rule badge or note', async () => {
    const db = openDatabase(':memory:');
    const tagA = await seedTag(db, 'groceries', '#198754');
    const tagB = await seedTag(db, 'travel', '#0d6efd');
    const txId = await seedTransaction(db, { title: 'REWE', occurredOn: '2026-03-01' });
    await assignTag(db, txId, tagA, 'rule');

    const env = await createEnv({ hash: '#/transactions', db });
    await env.waitFor(() => env.$('tr[data-transaction-id="' + txId + '"]'), { label: 'transactions list' });
    env.click(env.$('button[data-action=edit-tags][data-transaction-id="' + txId + '"]'));
    await env.waitFor(() => env.$('#transaction-tags-save'), { label: 'tag editor modal' });
    const modal = env.$('#transaction-tags-save').closest('.modal');
    const ruleCheckbox = modal.querySelector('input[data-tag-id="' + tagA + '"]');
    const otherCheckbox = modal.querySelector('input[data-tag-id="' + tagB + '"]');
    expect(ruleCheckbox.checked).toBe(true);
    expect(ruleCheckbox.disabled).toBe(false);
    expect(otherCheckbox.disabled).toBe(false);
    expect(modal.querySelector('.badge.bg-secondary')).toBeNull();
    expect(modal.textContent).not.toContain('rule');
    expect(modal.textContent).not.toContain('Rule-derived');
    expect(modal.textContent).not.toContain('cannot be edited');
  });

  test('unchecking a rule-sourced tag removes it, persists and stays removed after reload', async () => {
    const db = openDatabase(':memory:');
    const tagA = await seedTag(db, 'groceries', '#198754');
    const tagB = await seedTag(db, 'travel', '#0d6efd');
    const txId = await seedTransaction(db, { title: 'REWE', occurredOn: '2026-03-01' });
    await assignTag(db, txId, tagA, 'rule');

    const env = await createEnv({ hash: '#/transactions', db });
    await env.waitFor(() => env.$('tr[data-transaction-id="' + txId + '"]'), { label: 'transactions list' });
    expect(env.$('[data-tags-for="' + txId + '"]').textContent).toContain('groceries');
    env.click(env.$('button[data-action=edit-tags][data-transaction-id="' + txId + '"]'));
    await env.waitFor(() => env.$('#transaction-tags-save'), { label: 'tag editor modal' });
    const modal = env.$('#transaction-tags-save').closest('.modal');
    const ruleCheckbox = modal.querySelector('input[data-tag-id="' + tagA + '"]');
    expect(ruleCheckbox.checked).toBe(true);
    expect(ruleCheckbox.disabled).toBe(false);
    env.check(ruleCheckbox, false);
    env.click(env.$('#transaction-tags-save'));
    await env.waitFor(
      () => !env.$('[data-tags-for="' + txId + '"]').textContent.includes('groceries'),
      { label: 'rule-sourced chip removed' }
    );
    expect(storeFor(env).get(txId).tags.some((a) => a.tagId === tagA)).toBe(false);

    const env2 = await createEnv({ hash: '#/transactions', db });
    await env2.waitFor(() => env2.$('tr[data-transaction-id="' + txId + '"]'), { label: 'reloaded list' });
    expect(env2.$('[data-tags-for="' + txId + '"]').textContent).not.toContain('groceries');
    expect(storeFor(env2).get(txId).tags.some((a) => a.tagId === tagA)).toBe(false);
    void tagB;
  });

  test('tags view renders counts on copies without adding properties to cached tag views', async () => {
    const db = openDatabase(':memory:');
    const tagA = await seedTag(db, 'groceries');
    const tagB = await seedTag(db, 'travel');
    const tx = await seedTransaction(db, { title: 'REWE', occurredOn: '2026-03-01' });
    await assignTag(db, tx, tagA, 'manual');
    await seedRule(db, { tagId: tagA, pattern: 'REWE' });
    const env = await createEnv({ hash: '#/tags', db });
    await env.waitFor(() => env.$('tr[data-tag-id="' + tagA + '"]') && env.$('tr[data-tag-id="' + tagB + '"]'), {
      label: 'tags view rows',
    });
    const rowA = env.$('tr[data-tag-id="' + tagA + '"]');
    const rowB = env.$('tr[data-tag-id="' + tagB + '"]');
    expect(rowA.querySelectorAll('td')[2].textContent.trim()).toBe('1');
    expect(rowA.querySelectorAll('td')[3].textContent.trim()).toBe('1');
    expect(rowB.querySelectorAll('td')[2].textContent.trim()).toBe('0');
    expect(rowB.querySelectorAll('td')[3].textContent.trim()).toBe('0');
    const store = storeFor(env);
    for (const tag of store.getAll('tag')) {
      expect(Object.prototype.hasOwnProperty.call(tag, 'transactionCount')).toBe(false);
      expect(Object.prototype.hasOwnProperty.call(tag, 'ruleCount')).toBe(false);
    }
  });

  test('merging a tag moves assignments/rules to the target, deletes the source and toasts', async () => {
    const db = openDatabase(':memory:');
    const source = await seedTag(db, 'oldtag');
    const target = await seedTag(db, 'newtag');
    const txId = await seedTransaction(db, { title: 'REWE', occurredOn: '2026-03-01', comment: 'merge note' });
    await assignTag(db, txId, source, 'manual');
    await seedRule(db, { tagId: source, pattern: 'REWE' });
    const env = await createEnv({ hash: '#/tags', db });
    await env.waitFor(() => env.$('tr[data-tag-id="' + source + '"]'), { label: 'tags list' });
    env.click(env.$('tr[data-tag-id="' + source + '"] [data-action="merge"]'));
    await env.waitFor(() => env.$('#merge-target'), { label: 'merge modal' });
    env.change(env.$('#merge-target'), target);
    await env.waitFor(() => env.$('#merge-confirm') && !env.$('#merge-confirm').disabled, {
      label: 'merge preview',
    });
    env.click(env.$('#merge-confirm'));
    await env.waitFor(() => env.$('tr[data-tag-id="' + source + '"]') === null, {
      label: 'source tag removed',
    });
    await env.waitFor(() => toastTexts(env).some((t) => t.includes('Merged — 1 assignment(s) moved')), {
      label: 'merge toast',
    });
    const store = storeFor(env);
    expect(store.getAll('tag').map((t) => t.id)).toEqual([target]);
    expect(store.getAll('transaction')[0].tags[0].tagId).toBe(target);
    expect(store.getAll('transaction')[0].comment).toBe('merge note');
    expect(store.getAll('transaction')[0].v).toBe(2);
    expect(store.getAll('tag_rule')[0].tagId).toBe(target);
  });

  test('deleting a tag used by rules warns which rules use it and requires confirmation', async () => {
    const db = openDatabase(':memory:');
    const tagId = await seedTag(db, 'groceries');
    const ruleId = await seedRule(db, { tagId, pattern: 'REWE' });
    const env = await createEnv({ hash: '#/tags', db });
    await env.waitFor(() => env.$('tr[data-tag-id="' + tagId + '"]'), { label: 'tags list' });
    env.click(env.$('tr[data-tag-id="' + tagId + '"] [data-action=delete]'));

    await env.waitFor(() => env.$('#tag-delete-confirm'), { label: 'delete confirmation modal' });
    const modalText = env.$('#tag-delete-confirm').closest('.modal').textContent.replace(/\s+/g, ' ');
    expect(modalText).toContain('used by 1 rule(s)');
    expect(modalText).toContain('#' + ruleId);
    expect(env.$('#tag-delete-confirm').textContent.trim()).toBe('Delete and its rules');
    const store = storeFor(env);
    const writesBefore = recordWrites(env).length;
    expect(store.getAll('tag')).toHaveLength(1);
    expect(env.$('tr[data-tag-id="' + tagId + '"]')).toBeTruthy();
    expect(recordWrites(env).length).toBe(writesBefore);

    env.click(env.$('#tag-delete-confirm'));
    await env.waitFor(() => env.$('tr[data-tag-id="' + tagId + '"]') === null, { label: 'tag row removed' });
    expect(store.getAll('tag')).toHaveLength(0);
    expect(store.getAll('tag_rule')).toHaveLength(0);
  });

  test('deleting a tag with two rules lists both rule ids, confirms once and removes tag, rules and assignments', async () => {
    const db = openDatabase(':memory:');
    const tagId = await seedTag(db, 'groceries');
    const ruleA = await seedRule(db, { tagId, pattern: 'REWE' });
    const ruleB = await seedRule(db, { tagId, pattern: 'Markt' });
    const txId = await seedTransaction(db, { title: 'REWE', occurredOn: '2026-03-01', comment: 'delete note' });
    await assignTag(db, txId, tagId, 'rule');
    const env = await createEnv({ hash: '#/tags', db });
    await env.waitFor(() => env.$('tr[data-tag-id="' + tagId + '"]'), { label: 'tags list' });
    env.click(env.$('tr[data-tag-id="' + tagId + '"] [data-action=delete]'));
    await env.waitFor(() => env.$('#tag-delete-confirm'), { label: 'tag delete modal' });
    const modal = env.$('#tag-delete-confirm').closest('.modal');
    expect(modal.textContent).toContain('used by 2 rule(s)');
    expect(modal.textContent).toContain('#' + ruleA);
    expect(modal.textContent).toContain('#' + ruleB);
    expect(env.$('#tag-delete-confirm').textContent.trim()).toBe('Delete and its rules');
    env.click(env.$('#tag-delete-confirm'));
    await env.waitFor(() => env.$('tr[data-tag-id="' + tagId + '"]') === null, { label: 'tag row removed' });
    const store = storeFor(env);
    expect(store.getAll('tag')).toHaveLength(0);
    expect(store.getAll('tag_rule')).toHaveLength(0);
    expect(store.getAll('transaction')[0].tags).toEqual([]);
    expect(store.getAll('transaction')[0].comment).toBe('delete note');
    expect(store.getAll('transaction')[0].v).toBe(2);
  });

  test('deleting a tag with no rules always opens the delete modal with no-rules copy; cancel writes nothing and confirm deletes assignments', async () => {
    const db = openDatabase(':memory:');
    const tagId = await seedTag(db, 'unused');
    const txId = await seedTransaction(db, { title: 'Shop', occurredOn: '2026-03-01' });
    await assignTag(db, txId, tagId, 'manual');
    const env = await createEnv({ hash: '#/tags', db });
    await env.waitFor(() => env.$('tr[data-tag-id="' + tagId + '"]'), { label: 'tags list' });
    const store = storeFor(env);
    const writesBefore = recordWrites(env).length;
    env.click(env.$('tr[data-tag-id="' + tagId + '"] [data-action=delete]'));
    await env.waitFor(() => env.$('#tag-delete-confirm'), { label: 'tag delete modal' });
    const modal = env.$('#tag-delete-confirm').closest('.modal');
    expect(modal.querySelector('.alert-warning')).toBeNull();
    expect(modal.textContent.replace(/\s+/g, ' ')).toContain('Delete unused? You can undo for 10 seconds.');
    expect(modal.textContent).toContain('Any transactions tagged with it will lose this tag.');
    expect(env.$('#tag-delete-confirm').textContent.trim()).toBe('Delete');
    expect(recordWrites(env).length).toBe(writesBefore);
    expect(store.getAll('tag')).toHaveLength(1);

    env.click(modal.querySelector('.modal-footer .btn-secondary'));
    await env.waitFor(() => env.$('#tag-delete-confirm') === null, { label: 'tag delete canceled' });
    expect(recordWrites(env).length).toBe(writesBefore);
    expect(store.getAll('tag')).toHaveLength(1);
    expect(env.$('tr[data-tag-id="' + tagId + '"]')).toBeTruthy();

    env.click(env.$('tr[data-tag-id="' + tagId + '"] [data-action=delete]'));
    await env.waitFor(() => env.$('#tag-delete-confirm'), { label: 'tag delete modal again' });
    env.click(env.$('#tag-delete-confirm'));
    await env.waitFor(() => env.$('tr[data-tag-id="' + tagId + '"]') === null, { label: 'tag row removed' });
    expect(store.getAll('tag')).toHaveLength(0);
    expect(store.getAll('transaction')[0].tags).toEqual([]);
  });

  test('tag delete error shows inline in #tag-delete-alert and keeps the modal and tag', async () => {
    const db = openDatabase(':memory:');
    const tagId = await seedTag(db, 'groceries');
    const env = await createEnv({ hash: '#/tags', db });
    await env.waitFor(() => env.$('tr[data-tag-id="' + tagId + '"]'), { label: 'tags list' });
    const api = env.loader.load('api');
    const originalBatch = api.records.batch;
    api.records.batch = function () {
      return Promise.reject({ code: 'SAVE_FAILED', message: 'Could not delete tag' });
    };
    try {
      env.click(env.$('tr[data-tag-id="' + tagId + '"] [data-action=delete]'));
      await env.waitFor(() => env.$('#tag-delete-confirm'), { label: 'tag delete modal' });
      env.click(env.$('#tag-delete-confirm'));
      await env.waitFor(
        () => env.$('#tag-delete-alert').textContent.includes('Could not delete tag'),
        { label: 'inline tag delete error' }
      );
      expect(env.$('#tag-delete-confirm').disabled).toBe(false);
      expect(env.$('#tag-delete-confirm').textContent.trim()).toBe('Delete');
      expect(storeFor(env).getAll('tag')).toHaveLength(1);
      expect(env.$('tr[data-tag-id="' + tagId + '"]')).toBeTruthy();
    } finally {
      api.records.batch = originalBatch;
    }
  });

  test('tag form Enter saves a valid new tag, duplicate/empty keep the modal open, and edit Enter saves', async () => {
    const db = openDatabase(':memory:');
    const existing = await seedTag(db, 'groceries');
    const env = await createEnv({ hash: '#/tags', db });
    await env.waitFor(() => env.$('tr[data-tag-id="' + existing + '"]'), { label: 'tags list' });

    env.click(env.$('#new-tag'));
    await env.waitFor(() => env.$('#tag-save'), { label: 'new tag modal' });
    const writesBefore = recordWrites(env).length;
    pressEnter(env, env.$('#tag-name'));
    await env.waitFor(() => env.$('#tag-form-alert').textContent.includes('name is required'), {
      label: 'empty name alert',
    });
    expect(env.$('#tag-save')).toBeTruthy();
    expect(recordWrites(env).length).toBe(writesBefore);

    env.type(env.$('#tag-name'), 'GROCERIES');
    pressEnter(env, env.$('#tag-name'));
    await env.waitFor(() => env.$('#tag-form-alert').textContent.includes('already exists'), {
      label: 'duplicate name alert',
    });
    expect(env.$('#tag-save')).toBeTruthy();
    expect(recordWrites(env).length).toBe(writesBefore);
    expect(storeFor(env).getAll('tag')).toHaveLength(1);

    env.type(env.$('#tag-name'), 'entered-tag');
    pressEnter(env, env.$('#tag-name'));
    await env.waitFor(() => env.$$('tr[data-tag-id]').some((row) => row.textContent.includes('entered-tag')), {
      label: 'entered tag saved',
    });
    await env.waitFor(() => env.$('#tag-save') === null, { label: 'new tag modal closed' });
    expect(recordWrites(env).length).toBe(writesBefore + 1);
    const savedTag = storeFor(env)
      .getAll('tag')
      .find((tag) => tag.name === 'entered-tag');
    expect(savedTag).toBeTruthy();
    for (const call of recordWrites(env)) {
      expect(call.body).not.toContain('entered-tag');
    }

    env.click(env.$('tr[data-tag-id="' + existing + '"] [data-action=edit]'));
    await env.waitFor(() => env.$('#tag-save'), { label: 'edit tag modal' });
    env.type(env.$('#tag-name'), 'renamed');
    pressEnter(env, env.$('#tag-name'));
    await env.waitFor(() => env.$$('tr[data-tag-id]').some((row) => row.textContent.includes('renamed')), {
      label: 'edited tag saved',
    });
    await env.waitFor(() => env.$('#tag-save') === null, { label: 'edit tag modal closed' });
    expect(storeFor(env).get(existing).name).toBe('renamed');
  });

  test('rules table has no drag/priority UI, Move up/down action groups and disabled global first/last', async () => {
    const db = openDatabase(':memory:');
    const tagId = await seedTag(db, 'groceries');
    const first = await seedRule(db, { tagId, pattern: 'One' });
    const second = await seedRule(db, { tagId, pattern: 'Two' });
    const env = await createEnv({ hash: '#/rules', db });
    await env.waitFor(() => env.$$('#rules-table tr[data-rule-id]').length === 2, { label: 'rules rows' });
    const headers = Array.from(env.$$('#rules-table thead th')).map((th) => th.textContent.trim());
    expect(headers).toEqual(['Tag', 'Match', 'Pattern', 'Enabled', 'Actions']);
    for (const row of env.$$('#rules-table tr[data-rule-id]')) {
      expect(row.getAttribute('draggable')).toBeNull();
      expect(row.children.length).toBe(5);
      const buttons = Array.from(row.querySelectorAll('.btn-group.btn-group-sm button'));
      expect(buttons.map((b) => b.textContent.trim())).toEqual(['Move up', 'Move down', 'Edit', 'Delete']);
      expect(buttons.map((b) => b.getAttribute('data-action'))).toEqual(['up', 'down', 'edit', 'delete']);
      expect(buttons[0].classList.contains('btn-outline-secondary')).toBe(true);
      expect(buttons[1].classList.contains('btn-outline-secondary')).toBe(true);
      expect(buttons[2].classList.contains('btn-outline-secondary')).toBe(true);
      expect(buttons[3].classList.contains('btn-outline-danger')).toBe(true);
    }
    const rows = env.$$('#rules-table tr[data-rule-id]');
    expect(rows[0].getAttribute('data-rule-id')).toBe(first);
    expect(rows[0].querySelector('[data-action="up"]').disabled).toBe(true);
    expect(rows[0].querySelector('[data-action="down"]').disabled).toBe(false);
    expect(rows[1].getAttribute('data-rule-id')).toBe(second);
    expect(rows[1].querySelector('[data-action="up"]').disabled).toBe(false);
    expect(rows[1].querySelector('[data-action="down"]').disabled).toBe(true);

    const singleDb = openDatabase(':memory:');
    const singleTag = await seedTag(singleDb, 'groceries');
    await seedRule(singleDb, { tagId: singleTag, pattern: 'Only' });
    const singleEnv = await createEnv({ hash: '#/rules', db: singleDb });
    await singleEnv.waitFor(() => singleEnv.$('#rules-table tr[data-rule-id]'), { label: 'single rule row' });
    expect(singleEnv.$('#rules-table [data-action="up"]').disabled).toBe(true);
    expect(singleEnv.$('#rules-table [data-action="down"]').disabled).toBe(true);
  });

  test('Move down swaps two rules, writes one encrypted batch with no unrelated changes and no retagged toast', async () => {
    const db = openDatabase(':memory:');
    const tagId = await seedTag(db, 'groceries');
    const first = await seedRule(db, { tagId, pattern: 'One' });
    const second = await seedRule(db, { tagId, pattern: 'Two' });
    const txId = await seedTransaction(db, { title: 'Shop', occurredOn: '2026-03-01' });
    const env = await createEnv({ hash: '#/rules', db });
    await env.waitFor(() => env.$$('#rules-table tr[data-rule-id]').length === 2, { label: 'rules rows' });
    const store = storeFor(env);
    const txSnapshot = JSON.stringify(store.getAll('transaction'));
    const callsBefore = env.fetchLog.length;
    env.click(env.$('tr[data-rule-id="' + first + '"] [data-action="down"]'));
    await env.waitFor(
      () => env.fetchLog.slice(callsBefore).some((f) => f.method === 'POST' && f.url === '/api/records/batch'),
      { label: 'encrypted reorder batch' }
    );
    const batches = env.fetchLog
      .slice(callsBefore)
      .filter((f) => f.method === 'POST' && f.url === '/api/records/batch');
    expect(batches).toHaveLength(1);
    const payload = JSON.parse(batches[0].body);
    expect(payload.puts).toHaveLength(2);
    expect(payload.deletes).toEqual([]);
    expect(batches[0].body).not.toContain('One');
    expect(batches[0].body).not.toContain('Two');
    expect(env.fetchLog.slice(callsBefore).some((f) => f.url.includes('/api/tag-rules'))).toBe(false);
    await env.waitFor(
      () => env.$('#rules-table tr[data-rule-id]') && env.$('#rules-table tr[data-rule-id]').getAttribute('data-rule-id') === second,
      { label: 'rows swapped in DOM' }
    );
    const rules = store.getAll('tag_rule').sort((a, b) => a.priority - b.priority);
    expect(rules.map((r) => r.id)).toEqual([second, first]);
    expect(rules.map((r) => r.priority)).toEqual([100, 200]);
    expect(JSON.stringify(store.getAll('transaction'))).toBe(txSnapshot);
    expect(toastTexts(env).some((t) => /retagged/.test(t))).toBe(false);
    void txId;
  });

  test('rule New/Edit modals have no priority field, preview matches and saving toasts Rule saved', async () => {
    const db = openDatabase(':memory:');
    const tagId = await seedTag(db, 'groceries');
    const existing = await seedRule(db, { tagId, pattern: 'Existing' });
    await seedTransaction(db, { title: 'REWE Shop', occurredOn: '2026-03-01' });
    const env = await createEnv({ hash: '#/rules', db });
    await env.waitFor(() => env.$('tr[data-rule-id="' + existing + '"]'), { label: 'existing rule row' });
    const store = storeFor(env);
    const txSnapshot = JSON.stringify(store.getAll('transaction'));
    env.click(env.$('#new-rule'));
    await env.waitFor(() => env.$('#rule-save'), { label: 'new rule modal' });
    expect(env.$('#rule-priority')).toBeNull();
    env.change(env.$('#rule-tag'), tagId);
    env.type(env.$('#rule-pattern'), 'REWE');
    await env.waitFor(
      () => {
        const box = env.$('#rule-simulate') && env.$('#rule-simulate').textContent.replace(/\s+/g, ' ');
        return box && box.includes('Matches 1 existing transaction.');
      },
      { label: 'preview works without priority field', timeout: 2000 }
    );
    env.click(env.$('#rule-save'));
    await env.waitFor(
      () => toastTexts(env).some((t) => t === 'Rule saved'),
      { label: 'new rule saved toast' }
    );
    const newRules = storeFor(env)
      .getAll('tag_rule')
      .sort((a, b) => a.priority - b.priority);
    expect(newRules).toHaveLength(2);
    expect(newRules[0].id).toBe(existing);
    expect(newRules[0].priority).toBe(100);
    expect(newRules[1].priority).toBe(200);
    expect(newRules[1].pattern).toBe('REWE');
    expect(JSON.stringify(store.getAll('transaction'))).toBe(txSnapshot);

    await env.waitFor(() => env.$('tr[data-rule-id="' + existing + '"]'), { label: 'rule row refreshed' });
    env.click(env.$('tr[data-rule-id="' + existing + '"] [data-action="edit"]'));
    await env.waitFor(() => env.$('#rule-save'), { label: 'edit rule modal' });
    expect(env.$('#rule-priority')).toBeNull();
    env.type(env.$('#rule-pattern'), 'Changed');
    await env.waitFor(
      () => {
        const box = env.$('#rule-simulate') && env.$('#rule-simulate').textContent;
        return box && (box.includes('Matches 0 existing transactions.') || box.includes('Matches'));
      },
      { label: 'edit preview runs' }
    );
    env.click(env.$('#rule-save'));
    await env.waitFor(() => env.$('#rule-save') === null, { label: 'edit rule modal closed' });
    await env.waitFor(() => toastTexts(env).filter((t) => t === 'Rule saved').length === 1, {
      label: 'edit saved toast',
    });
    const updated = storeFor(env).get(existing);
    expect(updated.pattern).toBe('Changed');
    expect(updated.priority).toBe(100);
    expect(JSON.stringify(store.getAll('transaction'))).toBe(txSnapshot);
  });

  test('rule delete opens a confirmation modal, cancel writes nothing, confirm deletes and toasts Rule deleted', async () => {
    const db = openDatabase(':memory:');
    const tagId = await seedTag(db, 'groceries');
    const ruleId = await seedRule(db, { tagId, pattern: 'REWE' });
    const txId = await seedTransaction(db, { title: 'REWE Shop', occurredOn: '2026-03-01' });
    await assignTag(db, txId, tagId, 'rule');
    const env = await createEnv({ hash: '#/rules', db });
    await env.waitFor(() => env.$('tr[data-rule-id="' + ruleId + '"]'), { label: 'rule row' });
    const store = storeFor(env);
    const txSnapshot = JSON.stringify(store.getAll('transaction'));
    const writesBefore = recordWrites(env).length;
    env.click(env.$('tr[data-rule-id="' + ruleId + '"] [data-action="delete"]'));
    await env.waitFor(() => env.$('#rule-delete-modal'), { label: 'rule delete modal' });
    const modal = env.$('#rule-delete-modal');
    expect(modal.querySelector('.modal-title').textContent.trim()).toBe('Delete rule');
    expect(modal.textContent.replace(/\s+/g, ' ')).toContain('Delete this rule? You can undo for 10 seconds.');
    expect(modal.querySelector('.app-tag').textContent).toContain('groceries');
    expect(modal.querySelectorAll('code')[0].textContent).toBe('contains');
    expect(modal.querySelectorAll('code')[1].textContent).toBe('REWE');
    expect(recordWrites(env).length).toBe(writesBefore);
    env.click(env.$('#rule-delete-cancel'));
    await env.waitFor(() => env.$('#rule-delete-modal') === null, { label: 'rule delete canceled' });
    expect(recordWrites(env).length).toBe(writesBefore);
    expect(storeFor(env).getAll('tag_rule')).toHaveLength(1);
    expect(env.$('tr[data-rule-id="' + ruleId + '"]')).toBeTruthy();

    const api = env.loader.load('api');
    const originalDelete = api.records.delete;
    let release = null;
    let holdFirst = true;
    api.records.delete = function (payload) {
      if (holdFirst) {
        holdFirst = false;
        return new Promise((resolve, reject) => {
          release = () => originalDelete(payload).then(resolve, reject);
        });
      }
      return originalDelete(payload);
    };
    try {
      env.click(env.$('tr[data-rule-id="' + ruleId + '"] [data-action="delete"]'));
      await env.waitFor(() => env.$('#rule-delete-confirm'), { label: 'rule delete modal again' });
      env.click(env.$('#rule-delete-confirm'));
      expect(env.$('#rule-delete-confirm').disabled).toBe(true);
      expect(env.$('#rule-delete-confirm').querySelector('.spinner-border')).toBeTruthy();
      await env.waitFor(() => typeof release === 'function', { label: 'delete request started' });
      release();
      await env.waitFor(() => env.$('#rule-delete-modal') === null, { label: 'rule delete modal closed' });
      await env.waitFor(() => env.$('tr[data-rule-id="' + ruleId + '"]') === null, { label: 'rule row removed' });
      await env.waitFor(
        () => toastTexts(env).some((t) => t === 'Rule deleted'),
        { label: 'Rule deleted toast' }
      );
      expect(store.getAll('tag_rule')).toHaveLength(0);
      expect(JSON.stringify(store.getAll('transaction'))).toBe(txSnapshot);
      expect(env.fetchLog.slice(writesBefore).some((f) => f.method === 'POST' && f.url === '/api/records/batch')).toBe(false);
      expect(env.fetchLog.slice(writesBefore).some((f) => f.method === 'DELETE' && f.url === '/api/records/' + ruleId)).toBe(true);
    } finally {
      api.records.delete = originalDelete;
    }
  });

  test('rule delete failure shows the error in #rule-delete-alert and keeps the modal and rule intact', async () => {
    const db = openDatabase(':memory:');
    const tagId = await seedTag(db, 'groceries');
    const ruleId = await seedRule(db, { tagId, pattern: 'REWE' });
    const env = await createEnv({ hash: '#/rules', db });
    await env.waitFor(() => env.$('tr[data-rule-id="' + ruleId + '"]'), { label: 'rule row' });
    const api = env.loader.load('api');
    const originalDelete = api.records.delete;
    api.records.delete = function () {
      return Promise.reject({ code: 'SAVE_FAILED', message: 'Delete blew up' });
    };
    try {
      env.click(env.$('tr[data-rule-id="' + ruleId + '"] [data-action="delete"]'));
      await env.waitFor(() => env.$('#rule-delete-confirm'), { label: 'rule delete modal' });
      env.click(env.$('#rule-delete-confirm'));
      await env.waitFor(
        () => env.$('#rule-delete-alert') && env.$('#rule-delete-alert').textContent.includes('Delete blew up'),
        { label: 'inline rule delete error' }
      );
      expect(env.$('#rule-delete-modal')).toBeTruthy();
      expect(env.$('#rule-delete-confirm').disabled).toBe(false);
      expect(storeFor(env).getAll('tag_rule')).toHaveLength(1);
      expect(env.$('tr[data-rule-id="' + ruleId + '"]')).toBeTruthy();
    } finally {
      api.records.delete = originalDelete;
    }
  });
});
