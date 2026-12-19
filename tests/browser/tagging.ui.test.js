import { describe, expect, test } from 'bun:test';
import { openDatabase } from '../../src/server/db/index.js';
import { createEnv, sleep } from './env.js';
import { assignTag, seedRule, seedTag, seedTransaction } from './fixtures.js';

function toastTexts(env) {
  return env.$$('.toast-body').map((el) => el.textContent.trim());
}

function addRuleCalls(env) {
  return env.fetchLog.filter((f) => f.url === '/api/tag-rules/simulate').length;
}

describe('002 tagging rules — UI acceptance', () => {
  test('typing a rule pattern shows a debounced simulate preview of affected transactions', async () => {
    const db = openDatabase(':memory:');
    const tagId = seedTag(db, 'groceries');
    seedTransaction(db, { title: 'REWE Einkauf', occurredOn: '2026-03-01' });
    seedTransaction(db, { title: 'Cafe', occurredOn: '2026-03-02' });

    const env = await createEnv({ hash: '#/rules', db });
    await env.waitFor(() => env.$('#new-rule'), { label: 'rules view' });
    env.click(env.$('#new-rule'));
    await env.waitFor(() => env.$('#rule-save'), { label: 'rule form modal' });
    await env.settle(40); // let the initial simulate settle

    const callsBefore = addRuleCalls(env);
    env.change(env.$('#rule-tag'), String(tagId));
    env.type(env.$('#rule-pattern'), 'REWE');

    // Debounced 300ms: no simulate request in the first 100ms.
    await sleep(100);
    expect(addRuleCalls(env)).toBe(callsBefore);

    await env.waitFor(() => addRuleCalls(env) > callsBefore, { label: 'simulate request', timeout: 2000 });
    await env.waitFor(
      () => {
        const text = env.$('#rule-simulate') ? env.$('#rule-simulate').textContent : '';
        return text.includes('Would affect') && /Would affect\s+1\s+transaction/.test(text.replace(/\s+/g, ' '));
      },
      { label: 'simulate preview shows 1 affected transaction', timeout: 2000 }
    );
  });

  test('saving a rule that affects 14 transactions shows a toast reporting 14 retagged', async () => {
    const db = openDatabase(':memory:');
    const tagId = seedTag(db, 'groceries');
    for (let i = 0; i < 14; i++) seedTransaction(db, { title: 'REWE ' + i, occurredOn: '2026-03-01' });
    seedTransaction(db, { title: 'Cafe', occurredOn: '2026-03-02' });

    const env = await createEnv({ hash: '#/rules', db });
    await env.waitFor(() => env.$('#new-rule'), { label: 'rules view' });
    env.click(env.$('#new-rule'));
    await env.waitFor(() => env.$('#rule-save'), { label: 'rule form modal' });
    await env.settle(30);

    env.change(env.$('#rule-tag'), String(tagId));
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

    const count = db.query('SELECT COUNT(*) AS c FROM transaction_tags').get().c;
    expect(count).toBe(14);
    await env.waitFor(() => env.$('#rules-table tr[data-rule-id]'), { label: 'rule appears in list' });
  });

  test("toggling a rule's enable switch updates the list and reports the change count", async () => {
    const db = openDatabase(':memory:');
    const tagId = seedTag(db, 'groceries');
    const tx1 = seedTransaction(db, { title: 'REWE 1', occurredOn: '2026-03-01' });
    const tx2 = seedTransaction(db, { title: 'REWE 2', occurredOn: '2026-03-02' });
    const ruleId = seedRule(db, { tagId, pattern: 'REWE' });
    assignTag(db, tx1, tagId, 'rule');
    assignTag(db, tx2, tagId, 'rule');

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

    expect(db.query('SELECT COUNT(*) AS c FROM transaction_tags').get().c).toBe(0);
  });

  test('re-apply shows a diff summary and writes nothing until confirmed', async () => {
    const db = openDatabase(':memory:');
    const tagId = seedTag(db, 'groceries');
    seedTransaction(db, { title: 'REWE', occurredOn: '2026-03-01' });
    seedTransaction(db, { title: 'Cafe', occurredOn: '2026-03-02' });
    seedRule(db, { tagId, pattern: 'REWE' });

    const env = await createEnv({ hash: '#/rules', db });
    await env.waitFor(() => env.$('#reapply-button'), { label: 'rules view' });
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

    // Nothing written before confirming.
    expect(db.query('SELECT COUNT(*) AS c FROM transaction_tags').get().c).toBe(0);
    const dryRuns = env.fetchLog.filter((f) => f.url === '/api/tags/reapply').length;
    expect(dryRuns).toBe(1);

    env.click(env.$('#reapply-confirm'));
    await env.waitFor(
      () => toastTexts(env).some((t) => /1 transaction\(s\) retagged/.test(t)),
      { label: 'toast after apply', timeout: 2000 }
    );
    expect(db.query('SELECT COUNT(*) AS c FROM transaction_tags').get().c).toBe(1);
  });

  test('toggling a tag in a transaction row updates its chip immediately and persists after reload', async () => {
    const db = openDatabase(':memory:');
    const tagId = seedTag(db, 'groceries');
    const txId = seedTransaction(db, { title: 'REWE', occurredOn: '2026-03-01' });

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
    const row = db.query('SELECT source FROM transaction_tags WHERE transaction_id = ? AND tag_id = ?').get(txId, tagId);
    expect(row.source).toBe('manual');

    // "Reload": a fresh page load against the same database.
    const env2 = await createEnv({ hash: '#/transactions', db });
    await env2.waitFor(() => env2.$('tr[data-transaction-id="' + txId + '"]'), { label: 'reloaded list' });
    const span2 = env2.$('[data-tags-for="' + txId + '"]');
    expect(span2.textContent).toContain('groceries');
  });

  test('rule-derived tags are shown but not editable in the manual tag editor', async () => {
    const db = openDatabase(':memory:');
    const tagA = seedTag(db, 'groceries', '#198754');
    const tagB = seedTag(db, 'travel', '#0d6efd');
    const txId = seedTransaction(db, { title: 'REWE', occurredOn: '2026-03-01' });
    assignTag(db, txId, tagA, 'rule');

    const env = await createEnv({ hash: '#/transactions', db });
    await env.waitFor(() => env.$('tr[data-transaction-id="' + txId + '"]'), { label: 'transactions list' });
    env.click(env.$('button[data-action=edit-tags][data-transaction-id="' + txId + '"]'));
    await env.waitFor(() => env.$('#transaction-tags-save'), { label: 'tag editor modal' });

    const ruleCheckbox = env.$('input[data-tag-id="' + tagA + '"]');
    expect(ruleCheckbox.checked).toBe(true);
    expect(ruleCheckbox.disabled).toBe(true);
    expect(ruleCheckbox.closest('li').textContent).toContain('rule');

    const manualCheckbox = env.$('input[data-tag-id="' + tagB + '"]');
    expect(manualCheckbox.disabled).toBe(false);
  });

  test('deleting a tag used by rules warns which rules use it and requires confirmation', async () => {
    const db = openDatabase(':memory:');
    const tagId = seedTag(db, 'groceries');
    const ruleId = seedRule(db, { tagId, pattern: 'REWE' });

    const env = await createEnv({ hash: '#/tags', db });
    await env.waitFor(() => env.$('tr[data-tag-id="' + tagId + '"]'), { label: 'tags list' });
    env.click(env.$('tr[data-tag-id="' + tagId + '"] [data-action=delete]'));

    await env.waitFor(() => env.$('#tag-delete-confirm'), { label: 'delete confirmation modal' });
    const modalText = env.$('#tag-delete-confirm').closest('.modal').textContent.replace(/\s+/g, ' ');
    expect(modalText).toContain('used by 1 rule(s)');
    expect(modalText).toContain('#' + ruleId);

    // Not deleted until confirmed.
    expect(db.query('SELECT COUNT(*) AS c FROM tags').get().c).toBe(1);
    expect(env.$('tr[data-tag-id="' + tagId + '"]')).toBeTruthy();

    env.click(env.$('#tag-delete-confirm'));
    await env.waitFor(() => env.$('tr[data-tag-id="' + tagId + '"]') === null, { label: 'tag row removed' });
    expect(db.query('SELECT COUNT(*) AS c FROM tags').get().c).toBe(0);
    expect(db.query('SELECT COUNT(*) AS c FROM tag_rules').get().c).toBe(0);
  });
});
