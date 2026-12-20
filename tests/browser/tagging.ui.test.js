import { describe, expect, test } from 'bun:test';
import { openDatabase } from '../../src/server/db/index.js';
import { createEnv, sleep } from './env.js';
import { assignTag, seedRule, seedTag, seedTransaction, storeFor } from './fixtures.js';

function toastTexts(env) {
  return env.$$('.toast-body').map((el) => el.textContent.trim());
}

describe('002 tagging rules — UI acceptance', () => {
  test('typing a rule pattern shows a debounced local simulate preview with no network calls', async () => {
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
        const text = env.$('#rule-simulate') ? env.$('#rule-simulate').textContent : '';
        return text.includes('Would affect') && /Would affect\s+1\s+transaction/.test(text.replace(/\s+/g, ' '));
      },
      { label: 'simulate preview shows 1 affected transaction', timeout: 2000 }
    );
    expect(env.fetchLog.some((f) => f.url.includes('/api/tag-rules'))).toBe(false);
  });

  test('saving a rule that affects 14 transactions writes encrypted records and reports 14 retagged', async () => {
    const db = openDatabase(':memory:');
    const tagId = await seedTag(db, 'groceries');
    for (let i = 0; i < 14; i++) await seedTransaction(db, { title: 'REWE ' + i, occurredOn: '2026-03-01' });
    await seedTransaction(db, { title: 'Cafe', occurredOn: '2026-03-02' });

    const env = await createEnv({ hash: '#/rules', db });
    await env.waitFor(() => env.$('#new-rule'), { label: 'rules view' });
    const storeBefore = storeFor(env);
    const capturedTx = storeBefore.getAll('transaction').find((tx) => tx.title === 'REWE 0');
    const capturedSnapshot = JSON.stringify(capturedTx);
    env.click(env.$('#new-rule'));
    await env.waitFor(() => env.$('#rule-save'), { label: 'rule form modal' });
    await env.settle(30);

    env.change(env.$('#rule-tag'), tagId);
    env.type(env.$('#rule-pattern'), 'REWE');
    await env.waitFor(
      () => env.$('#rule-simulate') && /Would affect\s+14\s+transaction/.test(env.$('#rule-simulate').textContent.replace(/\s+/g, ' ')),
      { label: 'simulate preview shows 14', timeout: 2000 }
    );

    env.click(env.$('#rule-save'));
    await env.waitFor(
      () => toastTexts(env).some((t) => /14 transaction\(s\) retagged/.test(t)),
      { label: 'toast reporting 14 retagged', timeout: 2000 }
    );
    const store = storeFor(env);
    expect(JSON.stringify(capturedTx)).toBe(capturedSnapshot);
    const updatedView = store.get(capturedTx.id);
    expect(updatedView).not.toBe(capturedTx);
    expect(updatedView.tags.some((a) => a.tagId === tagId)).toBe(true);
    const tagged = store.getAll('transaction').filter((tx) => (tx.tags || []).some((a) => a.tagId === tagId));
    expect(tagged).toHaveLength(14);
    await env.waitFor(() => env.$('#rules-table tr[data-rule-id]'), { label: 'rule appears in list' });
    expect(env.fetchLog.some((f) => f.url.includes('/api/tag-rules'))).toBe(false);
  });

  test("toggling a rule's enable switch updates the list and reports the change count", async () => {
    const db = openDatabase(':memory:');
    const tagId = await seedTag(db, 'groceries');
    const tx1 = await seedTransaction(db, { title: 'REWE 1', occurredOn: '2026-03-01' });
    const tx2 = await seedTransaction(db, { title: 'REWE 2', occurredOn: '2026-03-02' });
    const ruleId = await seedRule(db, { tagId, pattern: 'REWE' });
    await assignTag(db, tx1, tagId, 'rule');
    await assignTag(db, tx2, tagId, 'rule');

    const env = await createEnv({ hash: '#/rules', db });
    await env.waitFor(() => env.$('tr[data-rule-id="' + ruleId + '"]'), { label: 'rule row' });
    const toggleBefore = env.$('tr[data-rule-id="' + ruleId + '"] input[data-action=toggle]');
    expect(toggleBefore.checked).toBe(true);
    env.check(toggleBefore, false);
    await env.waitFor(
      () => toastTexts(env).some((t) => /2 transaction\(s\) retagged/.test(t)),
      { label: 'toast reporting 2 retagged', timeout: 2000 }
    );
    await env.waitFor(
      () => {
        const row = env.$('tr[data-rule-id="' + ruleId + '"]');
        if (!row) return false;
        return row.querySelector('input[data-action=toggle]').checked === false;
      },
      { label: 'list refreshed with rule disabled' }
    );
    const store = storeFor(env);
    expect(store.getAll('transaction').every((tx) => (tx.tags || []).length === 0)).toBe(true);
  });

  test('re-apply shows a diff summary and writes nothing until confirmed', async () => {
    const db = openDatabase(':memory:');
    const tagId = await seedTag(db, 'groceries');
    const reweId = await seedTransaction(db, { title: 'REWE', occurredOn: '2026-03-01' });
    await seedTransaction(db, { title: 'Cafe', occurredOn: '2026-03-02' });
    await seedRule(db, { tagId, pattern: 'REWE' });
    const env = await createEnv({ hash: '#/rules', db });
    await env.waitFor(() => env.$('#reapply-button'), { label: 'rules view' });
    const store = storeFor(env);
    const captured = store.get(reweId);
    const capturedSnapshot = JSON.stringify(captured);
    env.click(env.$('#reapply-button'));
    await env.waitFor(() => env.$('#reapply-body'), { label: 're-apply dialog' });
    await env.waitFor(
      () => {
        const body = env.$('#reapply-body');
        const confirm = env.$('#reapply-confirm');
        return (
          body &&
          confirm &&
          confirm.disabled === false &&
          /Would affect\s+1\s+transaction/.test(body.textContent.replace(/\s+/g, ' '))
        );
      },
      { label: 'dry-run diff summary' }
    );
    expect(store.getAll('transaction').every((tx) => (tx.tags || []).length === 0)).toBe(true);
    const callsBefore = env.fetchLog.length;
    env.click(env.$('#reapply-confirm'));
    await env.waitFor(
      () => toastTexts(env).some((t) => /1 transaction\(s\) retagged/.test(t)),
      { label: 'toast after apply', timeout: 2000 }
    );
    // Captured view is untouched; the store now holds a new updated view.
    expect(JSON.stringify(captured)).toBe(capturedSnapshot);
    const updated = store.get(reweId);
    expect(updated).not.toBe(captured);
    expect(updated.tags.map((a) => a.tagId)).toEqual([tagId]);
    expect(store.getAll('transaction').filter((tx) => (tx.tags || []).length === 1)).toHaveLength(1);
    expect(env.fetchLog.slice(callsBefore).every((f) => f.url.startsWith('/api/records'))).toBe(true);

    // The re-applied tag appears in the transactions view DOM.
    await env.goto('#/transactions');
    await env.waitFor(
      () => {
        const span = env.$('[data-tags-for="' + reweId + '"]');
        return span && span.textContent.includes('groceries');
      },
      { label: 'reapplied tag shown in transactions view' }
    );
  });

  test('toggling a tag in a transaction row updates its chip immediately and persists after reload', async () => {
    const db = openDatabase(':memory:');
    const tagId = await seedTag(db, 'groceries');
    const txId = await seedTransaction(db, { title: 'REWE', occurredOn: '2026-03-01' });
    const env = await createEnv({ hash: '#/transactions', db });
    await env.waitFor(() => env.$('tr[data-transaction-id="' + txId + '"]'), { label: 'transactions list' });
    env.click(env.$('button[data-action=edit-tags][data-transaction-id="' + txId + '"]'));
    await env.waitFor(() => env.$('#transaction-tags-save'), { label: 'tag editor modal' });

    const checkbox = env.$('input[data-tag-id="' + tagId + '"]');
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
    expect(env.fetchLog.some((f) => f.method === 'PUT' && f.url === '/api/records/' + txId)).toBe(true);

    const env2 = await createEnv({ hash: '#/transactions', db });
    await env2.waitFor(() => env2.$('tr[data-transaction-id="' + txId + '"]'), { label: 'reloaded list' });
    expect(env2.$('[data-tags-for="' + txId + '"]').textContent).toContain('groceries');
  });

  test('rule-derived tags are shown but not editable in the manual tag editor', async () => {
    const db = openDatabase(':memory:');
    const tagA = await seedTag(db, 'groceries', '#198754');
    const tagB = await seedTag(db, 'travel', '#0d6efd');
    const txId = await seedTransaction(db, { title: 'REWE', occurredOn: '2026-03-01' });
    await assignTag(db, txId, tagA, 'rule');

    const env = await createEnv({ hash: '#/transactions', db });
    await env.waitFor(() => env.$('tr[data-transaction-id="' + txId + '"]'), { label: 'transactions list' });
    env.click(env.$('button[data-action=edit-tags][data-transaction-id="' + txId + '"]'));
    await env.waitFor(() => env.$('#transaction-tags-save'), { label: 'tag editor modal' });
    const ruleCheckbox = env.$('input[data-tag-id="' + tagA + '"]');
    expect(ruleCheckbox.checked).toBe(true);
    expect(ruleCheckbox.disabled).toBe(true);
    expect(ruleCheckbox.closest('li').textContent).toContain('rule');
    expect(env.$('input[data-tag-id="' + tagB + '"]').disabled).toBe(false);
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
    const txId = await seedTransaction(db, { title: 'REWE', occurredOn: '2026-03-01' });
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
    const store = storeFor(env);
    expect(store.getAll('tag')).toHaveLength(1);
    expect(env.$('tr[data-tag-id="' + tagId + '"]')).toBeTruthy();

    env.click(env.$('#tag-delete-confirm'));
    await env.waitFor(() => env.$('tr[data-tag-id="' + tagId + '"]') === null, { label: 'tag row removed' });
    expect(store.getAll('tag')).toHaveLength(0);
    expect(store.getAll('tag_rule')).toHaveLength(0);
  });
});
