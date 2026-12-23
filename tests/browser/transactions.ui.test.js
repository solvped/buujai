import { describe, expect, test } from 'bun:test';
import { openDatabase } from '../../src/server/db/index.js';
import { createEnv } from './env.js';
import { seedRule, seedTag, seedTransaction, storeFor } from './fixtures.js';

function toastTexts(env) {
  return env.$$('.toast-body').map((el) => el.textContent.trim());
}

function storeForEnv(env) {
  return storeFor(env);
}

async function waitRow(env, id) {
  return env.waitFor(() => env.$('tr[data-transaction-id="' + id + '"]'), { label: 'transaction row ' + id });
}

function row(env, id) {
  return env.$('tr[data-transaction-id="' + id + '"]');
}

function editButton(env, id) {
  return env.$('tr[data-transaction-id="' + id + '"] [data-action="edit-transaction"]');
}

function deleteButton(env, id) {
  return env.$('tr[data-transaction-id="' + id + '"] [data-action="delete-transaction"]');
}

function rowCheckbox(env, id) {
  return env.$('input[data-action="select-transaction"][data-transaction-id="' + id + '"]');
}

async function openEdit(env, id) {
  env.click(editButton(env, id));
  await env.waitFor(() => env.$('#transaction-edit-modal'), { label: 'edit modal open' });
}

describe('005 transaction editing & deletion — UI acceptance', () => {
  test('clicking Edit opens the modal prefilled from the row (amount as -42.10)', async () => {
    const db = openDatabase(':memory:');
    const id = await seedTransaction(db, { title: 'REWE Einkauf', occurredOn: '2026-03-01', amountMinor: -4210 });
    const env = await createEnv({ hash: '#/transactions', db });
    await waitRow(env, id);

    await openEdit(env, id);
    expect(env.$('#edit-occurred-on').value).toBe('2026-03-01');
    expect(env.$('#edit-title').value).toBe('REWE Einkauf');
    expect(env.$('#edit-amount').value).toBe('-42.10');
  });

  test('saving an edit encrypts and PUTs the record, closes the modal, updates the row and toasts', async () => {
    const db = openDatabase(':memory:');
    const id = await seedTransaction(db, { title: 'Cafe', occurredOn: '2026-03-01', amountMinor: -1000 });
    const env = await createEnv({ hash: '#/transactions', db });
    await waitRow(env, id);

    await openEdit(env, id);
    env.change(env.$('#edit-title'), 'REWE Markt');
    env.change(env.$('#edit-amount'), '-42.30');
    env.click(env.$('#edit-submit'));

    await env.waitFor(
      () => env.fetchLog.some((f) => f.method === 'PUT' && f.url === '/api/records/' + id),
      { label: 'PUT record request' }
    );
    const call = env.fetchLog.find((f) => f.method === 'PUT' && f.url === '/api/records/' + id);
    expect(JSON.parse(call.body).ciphertext).toBeTruthy();
    expect(call.body).not.toContain('REWE Markt');
    expect(call.body).not.toContain('42.30');

    await env.waitFor(() => env.$('#transaction-edit-modal') === null, { label: 'modal closed' });
    await env.waitFor(
      () => {
        const tr = row(env, id);
        return tr && tr.textContent.includes('REWE Markt') && tr.textContent.includes('$42.30');
      },
      { label: 'row updated' }
    );
    await env.waitFor(() => toastTexts(env).some((t) => t.includes('Transaction updated')), {
      label: 'updated toast',
    });
  });

  test('editing and deleting replace the store view without mutating previously captured views', async () => {
    const db = openDatabase(':memory:');
    const id = await seedTransaction(db, { title: 'Cafe', occurredOn: '2026-03-01', amountMinor: -1000 });
    const env = await createEnv({ hash: '#/transactions', db });
    await waitRow(env, id);
    const store = storeForEnv(env);
    const originalView = store.get(id);
    const originalSnapshot = JSON.stringify(originalView);

    await openEdit(env, id);
    env.change(env.$('#edit-title'), 'Updated 014');
    env.click(env.$('#edit-submit'));
    await env.waitFor(
      () => {
        const tr = row(env, id);
        return tr && tr.textContent.includes('Updated 014');
      },
      { label: 'row updated' }
    );
    expect(JSON.stringify(originalView)).toBe(originalSnapshot);
    const updatedView = store.get(id);
    expect(updatedView).not.toBe(originalView);
    expect(updatedView.title).toBe('Updated 014');
    expect(store.getAll('transaction')[0]).toBe(updatedView);

    const updatedSnapshot = JSON.stringify(updatedView);
    env.click(deleteButton(env, id));
    await env.waitFor(() => env.$('#delete-confirm-button'), { label: 'delete modal' });
    env.click(env.$('#delete-confirm-button'));
    await env.waitFor(() => row(env, id) === null, { label: 'row removed' });
    expect(JSON.stringify(updatedView)).toBe(updatedSnapshot);
    expect(store.get(id)).toBeNull();
    expect(store.getAll('transaction').some((tx) => tx.id === id)).toBe(false);
  });

  test('an invalid amount shows the edit error and makes no request', async () => {
    const db = openDatabase(':memory:');
    const id = await seedTransaction(db, { title: 'Cafe', occurredOn: '2026-03-01', amountMinor: -1000 });
    const env = await createEnv({ hash: '#/transactions', db });
    await waitRow(env, id);

    await openEdit(env, id);
    const putsBefore = env.fetchLog.filter((f) => f.method === 'PUT').length;
    env.change(env.$('#edit-amount'), 'abc');
    env.click(env.$('#edit-submit'));

    expect(env.$('#edit-error').textContent).toContain('Enter an amount like -42.10');
    expect(env.fetchLog.filter((f) => f.method === 'PUT').length).toBe(putsBefore);
    expect(env.$('#transaction-edit-modal')).toBeTruthy();
  });

  test('an edit whose title now matches a rule shows the new tag chip after refetch', async () => {
    const db = openDatabase(':memory:');
    const tagId = await seedTag(db, 'groceries', '#198754');
    await seedRule(db, { tagId, match: 'contains', pattern: 'REWE' });
    const id = await seedTransaction(db, { title: 'Cafe', occurredOn: '2026-03-01', amountMinor: -1000 });
    const env = await createEnv({ hash: '#/transactions', db });
    await waitRow(env, id);

    await openEdit(env, id);
    env.change(env.$('#edit-title'), 'REWE Markt');
    env.click(env.$('#edit-submit'));

    await env.waitFor(
      () => {
        const span = env.$('[data-tags-for="' + id + '"]');
        return span && span.textContent.includes('groceries');
      },
      { label: 'rule tag chip shown' }
    );
  });

  test('single delete shows the confirmation text, calls DELETE, removes the row and toasts', async () => {
    const db = openDatabase(':memory:');
    const id = await seedTransaction(db, { title: 'Delete Me', occurredOn: '2026-03-01' });
    const env = await createEnv({ hash: '#/transactions', db });
    await waitRow(env, id);

    env.click(deleteButton(env, id));
    await env.waitFor(() => env.$('#transaction-delete-modal'), { label: 'delete modal' });
    expect(env.$('#delete-confirm-text').textContent.trim()).toBe(
      'Delete this transaction? This cannot be undone.'
    );

    env.click(env.$('#delete-confirm-button'));
    await env.waitFor(
      () => env.fetchLog.some((f) => f.method === 'DELETE' && f.url === '/api/records/' + id),
      { label: 'DELETE request' }
    );
    await env.waitFor(() => row(env, id) === null, { label: 'row removed' });
    await env.waitFor(() => toastTexts(env).some((t) => t.includes('Transaction deleted')), {
      label: 'deleted toast',
    });
    expect(db.query('SELECT COUNT(*) AS c FROM encrypted_records WHERE id = ?').get(id).c).toBe(0);
  });

  test('cancelling the delete confirmation makes no request and keeps the row', async () => {
    const db = openDatabase(':memory:');
    const id = await seedTransaction(db, { title: 'Keep Me', occurredOn: '2026-03-01' });
    const env = await createEnv({ hash: '#/transactions', db });
    await waitRow(env, id);

    env.click(deleteButton(env, id));
    await env.waitFor(() => env.$('#transaction-delete-modal'), { label: 'delete modal' });
    const deletesBefore = env.fetchLog.filter((f) => f.method === 'DELETE').length;
    env.click(env.$('#delete-cancel-button'));
    await env.waitFor(() => env.$('#transaction-delete-modal') === null, { label: 'modal closed' });
    expect(env.fetchLog.filter((f) => f.method === 'DELETE').length).toBe(deletesBefore);
    expect(row(env, id)).toBeTruthy();
  });

  test('bulk button is disabled with none selected and reads "Delete selected (2)" with two selected', async () => {
    const db = openDatabase(':memory:');
    const a = await seedTransaction(db, { title: 'One', occurredOn: '2026-03-01' });
    const b = await seedTransaction(db, { title: 'Two', occurredOn: '2026-03-01' });
    const env = await createEnv({ hash: '#/transactions', db });
    await waitRow(env, a);
    await waitRow(env, b);

    expect(env.$('#bulk-delete-button').disabled).toBe(true);
    expect(env.$('#bulk-delete-button').textContent.trim()).toBe('Delete selected');
    env.check(rowCheckbox(env, a), true);
    env.check(rowCheckbox(env, b), true);
    expect(env.$('#bulk-delete-button').disabled).toBe(false);
    expect(env.$('#bulk-delete-button').textContent.trim()).toBe('Delete selected (2)');
  });

  test('bulk delete confirms, batch deletes encrypted records and removes the rows', async () => {
    const db = openDatabase(':memory:');
    const a = await seedTransaction(db, { title: 'One', occurredOn: '2026-03-01' });
    const b = await seedTransaction(db, { title: 'Two', occurredOn: '2026-03-01' });
    const env = await createEnv({ hash: '#/transactions', db });
    await waitRow(env, a);
    await waitRow(env, b);

    env.check(rowCheckbox(env, a), true);
    env.check(rowCheckbox(env, b), true);
    env.click(env.$('#bulk-delete-button'));
    await env.waitFor(() => env.$('#transaction-delete-modal'), { label: 'bulk delete modal' });
    expect(env.$('#delete-confirm-text').textContent.trim()).toBe(
      'Delete 2 transactions? This cannot be undone.'
    );

    env.click(env.$('#delete-confirm-button'));
    await env.waitFor(
      () => env.fetchLog.some((f) => f.method === 'POST' && f.url === '/api/records/batch'),
      { label: 'batch delete request' }
    );
    const call = env.fetchLog.find((f) => f.method === 'POST' && f.url === '/api/records/batch');
    expect(JSON.parse(call.body).deletes.slice().sort()).toEqual([a, b].sort());
    expect(call.body).not.toContain('One');
    expect(call.body).not.toContain('Two');

    await env.waitFor(() => row(env, a) === null && row(env, b) === null, { label: 'rows removed' });
    expect(db.query('SELECT COUNT(*) AS c FROM encrypted_records').get().c).toBe(0);
    await env.waitFor(() => toastTexts(env).some((t) => t.includes('2 transactions deleted')), {
      label: 'bulk toast',
    });
  });

  test('select-all checks and clears every visible row', async () => {
    const db = openDatabase(':memory:');
    const a = await seedTransaction(db, { title: 'One', occurredOn: '2026-03-01' });
    const b = await seedTransaction(db, { title: 'Two', occurredOn: '2026-03-01' });
    const env = await createEnv({ hash: '#/transactions', db });
    await waitRow(env, a);
    await waitRow(env, b);
    const selectAll = env.$('#select-all-transactions');
    env.check(selectAll, true);
    expect(env.$$('input[data-action="select-transaction"]').every((box) => box.checked)).toBe(true);
    env.check(selectAll, false);
    expect(env.$$('input[data-action="select-transaction"]').some((box) => box.checked)).toBe(false);
    env.check(rowCheckbox(env, a), true);
    expect(selectAll.checked).toBe(false);
    expect(selectAll.indeterminate).toBe(true);
  });

  test('deleting the last remaining transaction shows the empty-state row', async () => {
    const db = openDatabase(':memory:');
    const id = await seedTransaction(db, { title: 'Only One', occurredOn: '2026-03-01' });
    const env = await createEnv({ hash: '#/transactions', db });
    await waitRow(env, id);
    env.click(deleteButton(env, id));
    await env.waitFor(() => env.$('#delete-confirm-button'), { label: 'delete modal' });
    env.click(env.$('#delete-confirm-button'));
    await env.waitFor(() => row(env, id) === null, { label: 'row removed' });
    await env.waitFor(
      () => env.$('#app').textContent.includes('No transactions yet. Import a CSV first.'),
      { label: 'empty state row' }
    );
  });
});
