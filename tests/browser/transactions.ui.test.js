import { describe, expect, test } from 'bun:test';
import { openDatabase } from '../../src/server/db/index.js';
import { createEnv } from './env.js';
import { seedRule, seedTag, seedTransaction, selectedOptionValue, storeFor } from './fixtures.js';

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
    expect(env.fetchLog.filter((f) => f.method === 'DELETE').length).toBe(0);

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
    expect(
      env.fetchLog.filter((f) => f.method === 'POST' && f.url === '/api/records/batch').length
    ).toBe(0);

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

  test('edit modal uses a themed date field (no native date input) and opens a Monday-first picker', async () => {
    const db = openDatabase(':memory:');
    const id = await seedTransaction(db, { title: 'Cafe', occurredOn: '2026-03-01', amountMinor: -1000 });
    const env = await createEnv({ hash: '#/transactions', db });
    await waitRow(env, id);
    await openEdit(env, id);
    expect(env.$('input[type="date"]')).toBeNull();
    const input = env.$('#edit-occurred-on');
    expect(input.getAttribute('type')).toBe('text');
    expect(input.value).toBe('2026-03-01');
    expect(env.$('#edit-occurred-on-toggle')).toBeTruthy();
    const panel = env.$('#edit-occurred-on-panel');
    expect(panel).toBeTruthy();
    expect(panel.hidden).toBe(true);
    expect(env.$('#edit-occurred-on-toggle').getAttribute('aria-expanded')).toBe('false');

    const callsBefore = env.fetchLog.length;
    env.click(env.$('#edit-occurred-on-toggle'));
    await env.waitFor(() => panel.hidden === false, { label: 'date panel open' });
    expect(env.$('#edit-occurred-on-toggle').getAttribute('aria-expanded')).toBe('true');
    expect(env.fetchLog.length).toBe(callsBefore);

    const monthSelect = env.$('#edit-occurred-on-month');
    const yearSelect = env.$('#edit-occurred-on-year');
    expect(monthSelect.querySelectorAll('option')).toHaveLength(12);
    expect(Array.from(monthSelect.querySelectorAll('option')).map((o) => o.textContent.trim())).toEqual([
      'Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec',
    ]);
    expect(selectedOptionValue(monthSelect)).toBe('3');
    expect(monthSelect.value).toBe('3');
    expect(selectedOptionValue(yearSelect)).toBe('2026');
    expect(yearSelect.value).toBe('2026');
    expect(env.$$('#edit-occurred-on-grid .app-date-blank').length).toBe(6);
    expect(env.$$('#edit-occurred-on-grid .app-date-day').length).toBe(31);
    const selectedDay = env.$('#edit-occurred-on-grid .app-date-day[data-date="2026-03-01"]');
    expect(selectedDay).toBeTruthy();
    expect(selectedDay.classList.contains('selected')).toBe(true);
    expect(selectedDay.getAttribute('aria-pressed')).toBe('true');
    expect(selectedDay.getAttribute('aria-label')).toBe('1 March 2026');

    const calendar = env.loader.load('util/calendar');
    const today = calendar.parseIsoDate(calendar.todayIso());
    env.change(yearSelect, String(today.year));
    env.change(env.$('#edit-occurred-on-month'), String(today.month));
    await env.waitFor(
      () => env.$('#edit-occurred-on-grid .app-date-day.today[aria-current="date"]'),
      { label: 'today cell marked' }
    );
    expect(env.$('#edit-occurred-on-grid .app-date-day.today').getAttribute('data-date')).toBe(
      calendar.todayIso()
    );
    void input;
  });

  test('date picker navigation re-renders the grid without changing input, and clicking a day persists on Save', async () => {
    const db = openDatabase(':memory:');
    const id = await seedTransaction(db, { title: 'Cafe', occurredOn: '2026-03-01', amountMinor: -1000 });
    const env = await createEnv({ hash: '#/transactions', db });
    await waitRow(env, id);
    await openEdit(env, id);
    env.click(env.$('#edit-occurred-on-toggle'));
    await env.waitFor(() => env.$('#edit-occurred-on-panel').hidden === false, { label: 'panel open' });
    const input = env.$('#edit-occurred-on');

    env.change(env.$('#edit-occurred-on-month'), '2');
    env.change(env.$('#edit-occurred-on-year'), '2028');
    await env.waitFor(
      () =>
        env.$$('#edit-occurred-on-grid .app-date-day').length === 29 &&
        env.$('#edit-occurred-on-grid .app-date-day[data-date="2028-02-29"]'),
      { label: 'Feb 2028 has 29 days' }
    );
    expect(input.value).toBe('2026-03-01');
    expect(selectedOptionValue(env.$('#edit-occurred-on-month'))).toBe('2');
    expect(selectedOptionValue(env.$('#edit-occurred-on-year'))).toBe('2028');

    env.click(env.$('#edit-occurred-on-next'));
    await env.waitFor(
      () => selectedOptionValue(env.$('#edit-occurred-on-month')) === '3' && env.$('#edit-occurred-on-grid .app-date-day[data-date="2028-03-01"]'),
      { label: 'next month renders March 2028' }
    );
    expect(input.value).toBe('2026-03-01');

    env.change(env.$('#edit-occurred-on-month'), '12');
    env.change(env.$('#edit-occurred-on-year'), '2026');
    env.click(env.$('#edit-occurred-on-next'));
    await env.waitFor(
      () => selectedOptionValue(env.$('#edit-occurred-on-month')) === '1' && selectedOptionValue(env.$('#edit-occurred-on-year')) === '2027',
      { label: 'December next crosses to January 2027' }
    );

    env.change(env.$('#edit-occurred-on-year'), '2026');
    env.change(env.$('#edit-occurred-on-month'), '3');
    await env.waitFor(() => env.$('#edit-occurred-on-grid .app-date-day[data-date="2026-03-15"]'), {
      label: 'March 2026 grid again',
    });
    env.click(env.$('#edit-occurred-on-grid .app-date-day[data-date="2026-03-15"]'));
    await env.waitFor(() => env.$('#edit-occurred-on-panel').hidden === true, { label: 'panel closed after day click' });
    expect(input.value).toBe('2026-03-15');
    expect(env.$('#edit-occurred-on-toggle').getAttribute('aria-expanded')).toBe('false');
    expect(env.document.activeElement).toBe(input);

    const callsBefore = env.fetchLog.length;
    env.click(env.$('#edit-submit'));
    await env.waitFor(
      () => env.fetchLog.slice(callsBefore).some((f) => f.method === 'PUT' && f.url === '/api/records/' + id),
      { label: 'PUT after date change' }
    );
    await env.waitFor(() => env.$('#transaction-edit-modal') === null, { label: 'modal closed' });
    expect(storeFor(env).get(id).occurredOn).toBe('2026-03-15');
    const call = env.fetchLog.slice(callsBefore).find((f) => f.method === 'PUT' && f.url === '/api/records/' + id);
    expect(call.body).not.toContain('2026-03-15');
  });

  test('date picker Clear requires Date, Today sets local today, typing invalid date shows format error and no write', async () => {
    const db = openDatabase(':memory:');
    const id = await seedTransaction(db, { title: 'Cafe', occurredOn: '2026-03-01', amountMinor: -1000 });
    const env = await createEnv({ hash: '#/transactions', db });
    const calendar = env.loader.load('util/calendar');
    await waitRow(env, id);
    await openEdit(env, id);
    const input = env.$('#edit-occurred-on');
    env.click(env.$('#edit-occurred-on-toggle'));
    await env.waitFor(() => env.$('#edit-occurred-on-panel').hidden === false, { label: 'panel open' });
    env.click(env.$('#edit-occurred-on-clear'));
    await env.waitFor(() => env.$('#edit-occurred-on-panel').hidden === true, { label: 'panel closed after clear' });
    expect(input.value).toBe('');
    const putsBefore = env.fetchLog.filter((f) => f.method === 'PUT').length;
    env.click(env.$('#edit-submit'));
    await env.waitFor(() => env.$('#edit-error').textContent.includes('Date is required'), {
      label: 'Date is required error',
    });
    expect(env.fetchLog.filter((f) => f.method === 'PUT').length).toBe(putsBefore);
    expect(env.$('#transaction-edit-modal')).toBeTruthy();

    env.click(env.$('#edit-occurred-on-toggle'));
    await env.waitFor(() => env.$('#edit-occurred-on-panel').hidden === false, { label: 'panel open on today' });
    const today = calendar.parseIsoDate(calendar.todayIso());
    expect(selectedOptionValue(env.$('#edit-occurred-on-month'))).toBe(String(today.month));
    expect(selectedOptionValue(env.$('#edit-occurred-on-year'))).toBe(String(today.year));
    env.click(env.$('#edit-occurred-on-today'));
    await env.waitFor(() => env.$('#edit-occurred-on-panel').hidden === true, { label: 'panel closed after today' });
    expect(input.value).toBe(calendar.todayIso());

    env.type(input, '2026-02-30');
    env.click(env.$('#edit-submit'));
    await env.waitFor(() => env.$('#edit-error').textContent.includes('Enter a valid date (YYYY-MM-DD)'), {
      label: 'invalid date format error',
    });
    expect(env.fetchLog.filter((f) => f.method === 'PUT').length).toBe(putsBefore);
    expect(env.$('#transaction-edit-modal')).toBeTruthy();

    env.type(input, '2027-04-09');
    env.click(env.$('#edit-occurred-on-toggle'));
    await env.waitFor(() => env.$('#edit-occurred-on-panel').hidden === false, { label: 'panel open for typed date' });
    expect(selectedOptionValue(env.$('#edit-occurred-on-month'))).toBe('4');
    expect(selectedOptionValue(env.$('#edit-occurred-on-year'))).toBe('2027');
    expect(
      env.$('#edit-occurred-on-grid .app-date-day[data-date="2027-04-09"]').classList.contains('selected')
    ).toBe(true);
  });

  test('date picker closes on Escape and outside click', async () => {
    const db = openDatabase(':memory:');
    const id = await seedTransaction(db, { title: 'Cafe', occurredOn: '2026-03-01', amountMinor: -1000 });
    const env = await createEnv({ hash: '#/transactions', db });
    await waitRow(env, id);
    await openEdit(env, id);
    env.click(env.$('#edit-occurred-on-toggle'));
    await env.waitFor(() => env.$('#edit-occurred-on-panel').hidden === false, { label: 'panel open' });
    env.document.dispatchEvent(new env.window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    await env.waitFor(() => env.$('#edit-occurred-on-panel').hidden === true, { label: 'panel closed by Escape' });
    expect(env.$('#edit-occurred-on-toggle').getAttribute('aria-expanded')).toBe('false');

    env.click(env.$('#edit-occurred-on-toggle'));
    await env.waitFor(() => env.$('#edit-occurred-on-panel').hidden === false, { label: 'panel open again' });
    env.click(env.$('#edit-title'));
    await env.waitFor(() => env.$('#edit-occurred-on-panel').hidden === true, {
      label: 'panel closed by outside click',
    });
  });
});
