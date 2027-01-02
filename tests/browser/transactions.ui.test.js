import { describe, expect, test } from 'bun:test';
import fs from 'node:fs';
import path from 'node:path';
import { openDatabase } from '../../src/server/db/index.js';
import { createEnv } from './env.js';
import {
  assignTag,
  clientCrypto,
  seedRecord,
  seedRule,
  seedTag,
  seedTransaction,
  selectedOptionValue,
  storeFor,
} from './fixtures.js';
import { readEncryptedRecord } from './crypto-fixtures.js';
import { useTestClock } from '../helpers/clock.js';

useTestClock();

const ROOT = path.resolve(import.meta.dir, '../..');

function toastTexts(env) {
  return env.$$('.toast-body').map((el) => el.textContent.trim());
}

function recordWrites(env) {
  return env.fetchLog.filter(
    (f) =>
      (f.method === 'PUT' && f.url.startsWith('/api/records/')) ||
      (f.method === 'POST' && f.url === '/api/records/batch') ||
      (f.method === 'DELETE' && f.url.startsWith('/api/records/'))
  );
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

  test('editing a title to match an enabled rule adds no tag chip', async () => {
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
        const tr = row(env, id);
        return tr && tr.textContent.includes('REWE Markt');
      },
      { label: 'row updated' }
    );
    const span = env.$('[data-tags-for="' + id + '"]');
    expect(span.textContent).not.toContain('groceries');
    expect(span.querySelectorAll('.app-tag').length).toBe(0);
    const stored = storeFor(env).get(id);
    expect(stored.tags).toEqual([]);
  });

  test('single delete shows the confirmation text, calls DELETE, removes the row and toasts', async () => {
    const db = openDatabase(':memory:');
    const id = await seedTransaction(db, { title: 'Delete Me', occurredOn: '2026-03-01' });
    const env = await createEnv({ hash: '#/transactions', db });
    await waitRow(env, id);

    env.click(deleteButton(env, id));
    await env.waitFor(() => env.$('#transaction-delete-modal'), { label: 'delete modal' });
    expect(env.$('#delete-confirm-text').textContent.trim()).toBe(
      'Delete this transaction? You can undo for 10 seconds.'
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

  test('bulk buttons are disabled with none selected and show counts with two selected', async () => {
    const db = openDatabase(':memory:');
    const a = await seedTransaction(db, { title: 'One', occurredOn: '2026-03-01' });
    const b = await seedTransaction(db, { title: 'Two', occurredOn: '2026-03-01' });
    const env = await createEnv({ hash: '#/transactions', db });
    await waitRow(env, a);
    await waitRow(env, b);

    const exportButton = env.$('#export-csv-button');
    const addButton = env.$('#add-transaction-button');
    const tagButton = env.$('#bulk-tag-button');
    const deleteButton = env.$('#bulk-delete-button');
    const toolbar = tagButton.closest('.app-toolbar');
    expect(Array.from(toolbar.querySelectorAll('button')).map((b) => b.id)).toEqual([
      'bulk-tag-button',
      'bulk-delete-button',
      'export-csv-button',
      'add-transaction-button',
    ]);
    expect(toolbar.contains(addButton)).toBe(true);
    const toolsCard = env.$('#transactions-tools-card');
    expect(toolsCard).toBeTruthy();
    expect(toolsCard.classList.contains('app-filter-card')).toBe(true);
    expect(toolsCard.querySelector('.app-filter-context').textContent.trim()).toBe('Filters');
    expect(toolsCard.contains(exportButton)).toBe(false);
    expect(toolsCard.textContent).not.toContain('Export all transactions as CSV');
    expect(exportButton.textContent.trim()).toBe('Export CSV');
    expect(exportButton.className).toBe('btn btn-sm btn-outline-secondary');
    expect(addButton.textContent.trim()).toBe('New transaction');
    expect(addButton.compareDocumentPosition(exportButton) & Node.DOCUMENT_POSITION_PRECEDING).toBeTruthy();
    expect(exportButton.compareDocumentPosition(addButton) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(tagButton.compareDocumentPosition(deleteButton) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(tagButton.classList.contains('btn-sm')).toBe(true);
    expect(deleteButton.classList.contains('btn-sm')).toBe(true);
    expect(tagButton.classList.contains('btn-outline-secondary')).toBe(true);
    expect(tagButton.disabled).toBe(true);
    expect(tagButton.textContent.trim()).toBe('Tag selected');
    expect(deleteButton.disabled).toBe(true);
    expect(deleteButton.textContent.trim()).toBe('Delete selected');
    env.check(rowCheckbox(env, a), true);
    env.check(rowCheckbox(env, b), true);
    expect(tagButton.disabled).toBe(false);
    expect(tagButton.textContent.trim()).toBe('Tag selected (2)');
    expect(deleteButton.disabled).toBe(false);
    expect(deleteButton.textContent.trim()).toBe('Delete selected (2)');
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
      'Delete 2 transactions? You can undo for 10 seconds.'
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

  test('bulk tag modal opens with tri-state tag checkboxes and disabled Save', async () => {
    const db = openDatabase(':memory:');
    const groceries = await seedTag(db, 'groceries', '#198754');
    const home = await seedTag(db, 'home', '#0d6efd');
    const travel = await seedTag(db, 'travel', '#6c757d');
    const a = await seedTransaction(db, { title: 'One', occurredOn: '2026-03-01' });
    const b = await seedTransaction(db, { title: 'Two', occurredOn: '2026-03-02' });
    await assignTag(db, a, groceries, 'manual');
    await assignTag(db, a, home, 'rule');
    await assignTag(db, b, home, 'manual');
    const env = await createEnv({ hash: '#/transactions', db });
    await waitRow(env, a);
    await waitRow(env, b);
    env.check(rowCheckbox(env, a), true);
    env.check(rowCheckbox(env, b), true);
    env.click(env.$('#bulk-tag-button'));
    await env.waitFor(() => env.$('#bulk-tags-modal'), { label: 'bulk tag modal' });

    const modal = env.$('#bulk-tags-modal');
    expect(env.$('#transactions-modals').contains(modal)).toBe(true);
    expect(modal.querySelector('.modal-title').textContent.trim()).toBe('Tag 2 transactions');
    const dialog = modal.querySelector('.modal-dialog');
    expect(dialog.classList.contains('modal-dialog-centered')).toBe(true);
    expect(dialog.classList.contains('modal-dialog-scrollable')).toBe(true);
    expect(dialog.classList.contains('modal-fullscreen-sm-down')).toBe(true);
    const rows = env.$$('#bulk-tags-modal li[data-tag-id]');
    expect(rows.map((li) => li.getAttribute('data-tag-id'))).toEqual([groceries, home, travel]);
    const groceriesBox = env.$('#bulk-tags-modal input[data-tag-id="' + groceries + '"]');
    const homeBox = env.$('#bulk-tags-modal input[data-tag-id="' + home + '"]');
    const travelBox = env.$('#bulk-tags-modal input[data-tag-id="' + travel + '"]');
    expect(groceriesBox.getAttribute('data-state')).toBe('mixed');
    expect(groceriesBox.getAttribute('data-initial-state')).toBe('mixed');
    expect(groceriesBox.indeterminate).toBe(true);
    expect(groceriesBox.checked).toBe(false);
    expect(groceriesBox.getAttribute('aria-checked')).toBe('mixed');
    expect(travelBox.getAttribute('data-state')).toBe('none');
    expect(travelBox.checked).toBe(false);
    expect(travelBox.indeterminate).toBe(false);
    expect(travelBox.getAttribute('aria-checked')).toBe('false');
    expect(homeBox.getAttribute('data-state')).toBe('all');
    expect(homeBox.checked).toBe(true);
    expect(homeBox.getAttribute('aria-checked')).toBe('true');
    expect(env.$('#bulk-tags-save').disabled).toBe(true);
  });

  test('bulk tag save applies only changed tags, keeps selection, reloads chips and writes only changed transactions', async () => {
    const db = openDatabase(':memory:');
    const groceries = await seedTag(db, 'groceries', '#198754');
    const home = await seedTag(db, 'home', '#0d6efd');
    const travel = await seedTag(db, 'travel', '#6c757d');
    const a = await seedTransaction(db, { title: 'One', occurredOn: '2026-03-01' });
    const b = await seedTransaction(db, { title: 'Two', occurredOn: '2026-03-02' });
    await assignTag(db, a, groceries, 'rule');
    await assignTag(db, a, home, 'rule');
    await assignTag(db, b, home, 'manual');
    const env = await createEnv({ hash: '#/transactions', db });
    await waitRow(env, a);
    await waitRow(env, b);
    env.check(rowCheckbox(env, a), true);
    env.check(rowCheckbox(env, b), true);
    env.click(env.$('#bulk-tag-button'));
    await env.waitFor(() => env.$('#bulk-tags-modal'), { label: 'bulk tag modal' });

    const groceriesBox = env.$('#bulk-tags-modal input[data-tag-id="' + groceries + '"]');
    env.check(groceriesBox, true);
    expect(groceriesBox.getAttribute('data-state')).toBe('all');
    expect(groceriesBox.checked).toBe(true);
    expect(groceriesBox.indeterminate).toBe(false);
    expect(env.$('#bulk-tags-save').disabled).toBe(false);

    const writesBefore = recordWrites(env).length;
    env.click(env.$('#bulk-tags-save'));
    await env.waitFor(() => env.$('#bulk-tags-modal') === null, { label: 'bulk tag modal closed' });
    await env.waitFor(
      () => toastTexts(env).some((t) => t === '1 transaction updated'),
      { label: '1 transaction updated toast' }
    );
    const newWrites = recordWrites(env).slice(writesBefore);
    expect(newWrites.length).toBe(1);
    expect(newWrites[0].url).toBe('/api/records/batch');
    const payload = JSON.parse(newWrites[0].body);
    expect(payload.puts.map((p) => p.id)).toEqual([b]);
    const store = storeFor(env);
    expect(store.get(a).tags.find((t) => t.tagId === groceries).source).toBe('rule');
    const bGroceries = store.get(b).tags.find((t) => t.tagId === groceries);
    expect(bGroceries.source).toBe('manual');
    expect(store.getAll('transaction').every((tx) => !tx.tags.some((t) => t.tagId === travel))).toBe(true);
    await env.waitFor(
      () => env.$('[data-tags-for="' + b + '"]').textContent.includes('groceries'),
      { label: 'new chips rendered' }
    );
    expect(rowCheckbox(env, a).checked).toBe(true);
    expect(rowCheckbox(env, b).checked).toBe(true);
    expect(env.$('#bulk-tag-button').disabled).toBe(false);
    expect(env.$('#bulk-tag-button').textContent.trim()).toBe('Tag selected (2)');
    expect(env.$$('input[data-action="select-transaction"]').every((box) => box.checked)).toBe(true);
    void travel;
  });

  test('bulk modal mixed checkbox is indeterminate with mixed ARIA and app.css accents it', async () => {
    const db = openDatabase(':memory:');
    const groceries = await seedTag(db, 'groceries', '#198754');
    const a = await seedTransaction(db, { title: 'One', occurredOn: '2026-03-01' });
    const b = await seedTransaction(db, { title: 'Two', occurredOn: '2026-03-02' });
    await assignTag(db, a, groceries, 'manual');
    const env = await createEnv({ hash: '#/transactions', db });
    await waitRow(env, a);
    await waitRow(env, b);
    env.check(rowCheckbox(env, a), true);
    env.check(rowCheckbox(env, b), true);
    env.click(env.$('#bulk-tag-button'));
    await env.waitFor(() => env.$('#bulk-tags-modal'), { label: 'bulk tag modal' });
    const box = env.$('#bulk-tags-modal input[data-tag-id="' + groceries + '"]');
    expect(box.indeterminate).toBe(true);
    expect(box.getAttribute('aria-checked')).toBe('mixed');
    expect(box.getAttribute('data-state')).toBe('mixed');

    const css = fs.readFileSync(path.join(ROOT, 'src/client/css/app.css'), 'utf8');
    const rule = /(?:^|\n)\.form-check-input\[type="checkbox"\]:indeterminate\s*\{([^}]*)\}/.exec(css);
    expect(rule).toBeTruthy();
    expect(rule[1]).toContain('background-color: var(--buu-accent-soft-2)');
    expect(rule[1]).toContain('border-color: var(--buu-accent-strong)');
    expect(rule[1]).not.toContain('background-color: var(--buu-accent);');
    expect(rule[1]).toContain('--bs-form-check-bg-image');
    expect(rule[1]).toContain("stroke='%23c94812'");
    expect(rule[1]).not.toContain('#0d6efd');
    const darkRule = /\[data-bs-theme="dark"\]\s+\.form-check-input\[type="checkbox"\]:indeterminate\s*\{([^}]*)\}/.exec(css);
    expect(darkRule).toBeTruthy();
    expect(darkRule[1]).toContain('--bs-form-check-bg-image');
    expect(darkRule[1]).toContain("stroke='%23f06a2e'");
  });

  test('bulk tag removal removes assignments regardless of source', async () => {
    const db = openDatabase(':memory:');
    const groceries = await seedTag(db, 'groceries', '#198754');
    const a = await seedTransaction(db, { title: 'One', occurredOn: '2026-03-01' });
    const b = await seedTransaction(db, { title: 'Two', occurredOn: '2026-03-02' });
    await assignTag(db, a, groceries, 'rule');
    await assignTag(db, b, groceries, 'manual');
    const env = await createEnv({ hash: '#/transactions', db });
    await waitRow(env, a);
    await waitRow(env, b);
    env.check(rowCheckbox(env, a), true);
    env.check(rowCheckbox(env, b), true);
    env.click(env.$('#bulk-tag-button'));
    await env.waitFor(() => env.$('#bulk-tags-modal'), { label: 'bulk tag modal' });
    const box = env.$('#bulk-tags-modal input[data-tag-id="' + groceries + '"]');
    expect(box.checked).toBe(true);
    env.check(box, false);
    expect(box.getAttribute('data-state')).toBe('none');
    expect(env.$('#bulk-tags-save').disabled).toBe(false);
    env.click(env.$('#bulk-tags-save'));
    await env.waitFor(
      () => toastTexts(env).some((t) => t === '2 transactions updated'),
      { label: '2 transactions updated toast' }
    );
    const store = storeFor(env);
    expect(store.get(a).tags).toEqual([]);
    expect(store.get(b).tags).toEqual([]);
    await env.waitFor(
      () => !env.$('[data-tags-for="' + a + '"]').textContent.includes('groceries') &&
        !env.$('[data-tags-for="' + b + '"]').textContent.includes('groceries'),
      { label: 'chips removed' }
    );
  });

  test('bulk tag tri-state clicks toggle desired state and Save enabled only while changed', async () => {
    const db = openDatabase(':memory:');
    const groceries = await seedTag(db, 'groceries', '#198754');
    const home = await seedTag(db, 'home', '#0d6efd');
    const a = await seedTransaction(db, { title: 'One', occurredOn: '2026-03-01' });
    const b = await seedTransaction(db, { title: 'Two', occurredOn: '2026-03-02' });
    await assignTag(db, a, groceries, 'manual');
    await assignTag(db, a, home, 'manual');
    await assignTag(db, b, home, 'manual');
    const env = await createEnv({ hash: '#/transactions', db });
    await waitRow(env, a);
    await waitRow(env, b);
    env.check(rowCheckbox(env, a), true);
    env.check(rowCheckbox(env, b), true);
    env.click(env.$('#bulk-tag-button'));
    await env.waitFor(() => env.$('#bulk-tags-modal'), { label: 'bulk tag modal' });

    const groceriesBox = env.$('#bulk-tags-modal input[data-tag-id="' + groceries + '"]');
    const homeBox = env.$('#bulk-tags-modal input[data-tag-id="' + home + '"]');
    expect(env.$('#bulk-tags-save').disabled).toBe(true);
    // Initially all -> none -> all returns to initial state and disables Save.
    env.check(homeBox, false);
    expect(homeBox.getAttribute('data-state')).toBe('none');
    expect(env.$('#bulk-tags-save').disabled).toBe(false);
    env.check(homeBox, true);
    expect(homeBox.getAttribute('data-state')).toBe('all');
    expect(env.$('#bulk-tags-save').disabled).toBe(true);
    // Mixed -> all -> none stays changed for both clicks.
    env.check(groceriesBox, true);
    expect(groceriesBox.getAttribute('data-state')).toBe('all');
    expect(groceriesBox.checked).toBe(true);
    expect(env.$('#bulk-tags-save').disabled).toBe(false);
    env.check(groceriesBox, false);
    expect(groceriesBox.getAttribute('data-state')).toBe('none');
    expect(groceriesBox.checked).toBe(false);
    expect(env.$('#bulk-tags-save').disabled).toBe(false);
  });

  test('bulk tag Cancel writes nothing and keeps the row selection', async () => {
    const db = openDatabase(':memory:');
    const groceries = await seedTag(db, 'groceries', '#198754');
    const home = await seedTag(db, 'home', '#0d6efd');
    const a = await seedTransaction(db, { title: 'One', occurredOn: '2026-03-01' });
    const b = await seedTransaction(db, { title: 'Two', occurredOn: '2026-03-02' });
    await assignTag(db, a, home, 'manual');
    await assignTag(db, b, home, 'manual');
    const env = await createEnv({ hash: '#/transactions', db });
    await waitRow(env, a);
    await waitRow(env, b);
    env.check(rowCheckbox(env, a), true);
    env.check(rowCheckbox(env, b), true);
    const writesBefore = recordWrites(env).length;
    env.click(env.$('#bulk-tag-button'));
    await env.waitFor(() => env.$('#bulk-tags-modal'), { label: 'bulk tag modal' });
    env.check(env.$('#bulk-tags-modal input[data-tag-id="' + groceries + '"]'), true);
    env.click(env.$('#bulk-tags-cancel'));
    await env.waitFor(() => env.$('#bulk-tags-modal') === null, { label: 'bulk tag modal canceled' });
    expect(recordWrites(env).length).toBe(writesBefore);
    expect(rowCheckbox(env, a).checked).toBe(true);
    expect(rowCheckbox(env, b).checked).toBe(true);
    expect(env.$('#bulk-tag-button').textContent.trim()).toBe('Tag selected (2)');
  });

  test('bulk tag modal with no tags shows the empty row and disables Save', async () => {
    const db = openDatabase(':memory:');
    const a = await seedTransaction(db, { title: 'One', occurredOn: '2026-03-01' });
    const env = await createEnv({ hash: '#/transactions', db });
    await waitRow(env, a);
    env.check(rowCheckbox(env, a), true);
    env.click(env.$('#bulk-tag-button'));
    await env.waitFor(() => env.$('#bulk-tags-modal'), { label: 'bulk tag modal' });
    expect(env.$('#bulk-tags-modal .modal-title').textContent.trim()).toBe('Tag 1 transaction');
    expect(env.$('#bulk-tags-modal .modal-body').textContent).toContain('No tags defined yet.');
    expect(env.$('#bulk-tags-modal input[data-tag-id]')).toBeNull();
    expect(env.$('#bulk-tags-save').disabled).toBe(true);
  });

  test('bulk tag save failure shows an inline error, keeps the modal open and re-enables Save', async () => {
    const db = openDatabase(':memory:');
    const groceries = await seedTag(db, 'groceries', '#198754');
    const a = await seedTransaction(db, { title: 'One', occurredOn: '2026-03-01' });
    const env = await createEnv({ hash: '#/transactions', db });
    await waitRow(env, a);
    env.check(rowCheckbox(env, a), true);
    env.click(env.$('#bulk-tag-button'));
    await env.waitFor(() => env.$('#bulk-tags-modal'), { label: 'bulk tag modal' });
    const box = env.$('#bulk-tags-modal input[data-tag-id="' + groceries + '"]');
    env.check(box, true);
    const api = env.loader.load('api');
    const originalBatch = api.records.batch;
    api.records.batch = function () {
      return Promise.reject({ code: 'SAVE_FAILED', message: 'Could not save tags' });
    };
    try {
      env.click(env.$('#bulk-tags-save'));
      await env.waitFor(
        () => env.$('#bulk-tags-alert').textContent.includes('Could not save tags'),
        { label: 'inline bulk tag error' }
      );
      expect(env.$('#bulk-tags-modal')).toBeTruthy();
      expect(env.$('#bulk-tags-save').disabled).toBe(false);
      expect(env.$('#bulk-tags-save').textContent.trim()).toBe('Save');
      expect(storeFor(env).get(a).tags).toEqual([]);
    } finally {
      api.records.batch = originalBatch;
    }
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

describe('040 transaction comments — UI acceptance', () => {
  test('edit modal adds the Comment textarea after Amount with empty value, maxlength, help and Date autofocus', async () => {
    const db = openDatabase(':memory:');
    const id = await seedTransaction(db, { title: 'Cafe', occurredOn: '2026-03-01', amountMinor: -1000 });
    const env = await createEnv({ hash: '#/transactions', db });
    await waitRow(env, id);
    await openEdit(env, id);

    const amount = env.$('#edit-amount');
    const comment = env.$('#edit-comment');
    expect(comment).toBeTruthy();
    expect(comment.tagName).toBe('TEXTAREA');
    expect(amount.compareDocumentPosition(comment) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(comment.value).toBe('');
    expect(comment.getAttribute('rows')).toBe('3');
    expect(comment.getAttribute('maxlength')).toBe('2000');
    expect(comment.getAttribute('aria-describedby')).toBe('edit-comment-help');
    const help = env.$('#edit-comment-help');
    expect(help).toBeTruthy();
    expect(help.classList.contains('form-text')).toBe(true);
    expect(help.textContent.trim()).toBe('Optional. Up to 2,000 characters.');
    expect(env.$('label[for="edit-comment"]').textContent.trim()).toBe('Comment');
    expect(env.document.activeElement).toBe(env.$('#edit-occurred-on'));
  });

  test('edit modal prefills the full stored multiline comment', async () => {
    const db = openDatabase(':memory:');
    const stored = 'line one\nline two\n\nline four';
    const id = await seedTransaction(db, {
      title: 'Cafe',
      occurredOn: '2026-03-01',
      amountMinor: -1000,
      comment: stored,
    });
    const env = await createEnv({ hash: '#/transactions', db });
    await waitRow(env, id);
    await openEdit(env, id);
    expect(env.$('#edit-comment').value).toBe(stored);
  });

  test('adding a comment sends one opaque PUT, closes, toasts, renders the excerpt and survives a reload', async () => {
    const db = openDatabase(':memory:');
    const id = await seedTransaction(db, { title: 'Split dinner', occurredOn: '2026-03-01', amountMinor: -8400 });
    const env = await createEnv({ hash: '#/transactions', db });
    await waitRow(env, id);
    const store = storeForEnv(env);
    const originalView = store.get(id);
    const originalSnapshot = JSON.stringify(originalView);
    const comment = 'Sam owes $42\npay back next week';

    await openEdit(env, id);
    env.change(env.$('#edit-comment'), comment);
    const writesBefore = recordWrites(env).length;
    env.click(env.$('#edit-submit'));
    await env.waitFor(
      () => env.fetchLog.some((f) => f.method === 'PUT' && f.url === '/api/records/' + id),
      { label: 'comment PUT request' }
    );
    const put = env.fetchLog.find((f) => f.method === 'PUT' && f.url === '/api/records/' + id);
    expect(JSON.parse(put.body).ciphertext).toBeTruthy();
    expect(put.body).not.toContain(comment);
    expect(put.body).not.toContain('Sam owes');
    expect(put.body).not.toContain('Split dinner');
    expect(recordWrites(env).length - writesBefore).toBe(1);

    await env.waitFor(() => env.$('#transaction-edit-modal') === null, { label: 'edit modal closed' });
    await env.waitFor(() => toastTexts(env).some((t) => t.includes('Transaction updated')), {
      label: 'Transaction updated toast',
    });
    const excerpt = await env.waitFor(
      () => env.$('.app-transaction-comment[data-comment-for="' + id + '"]'),
      { label: 'comment excerpt rendered' }
    );
    expect(excerpt.textContent).toBe(comment);
    expect(excerpt.getAttribute('title')).toBe(comment);
    expect(JSON.stringify(originalView)).toBe(originalSnapshot);
    expect(store.get(id)).not.toBe(originalView);
    expect(store.get(id).comment).toBe(comment);

    const reloaded = await createEnv({ hash: '#/transactions', db });
    await waitRow(reloaded, id);
    expect(storeForEnv(reloaded).get(id).comment).toBe(comment);
    const reloadedExcerpt = reloaded.$('.app-transaction-comment[data-comment-for="' + id + '"]');
    expect(reloadedExcerpt).toBeTruthy();
    expect(reloadedExcerpt.textContent).toBe(comment);
    expect(reloadedExcerpt.getAttribute('title')).toBe(comment);
  });

  test('clearing or whitespace-only comment stores empty, removes the excerpt and toasts', async () => {
    const db = openDatabase(':memory:');
    const id = await seedTransaction(db, {
      title: 'Cafe',
      occurredOn: '2026-03-01',
      amountMinor: -1000,
      comment: 'initial note',
    });
    const env = await createEnv({ hash: '#/transactions', db });
    await waitRow(env, id);
    expect(env.$('.app-transaction-comment[data-comment-for="' + id + '"]').textContent).toBe('initial note');

    await openEdit(env, id);
    env.change(env.$('#edit-comment'), '   \n\t ');
    env.click(env.$('#edit-submit'));
    await env.waitFor(() => env.$('#transaction-edit-modal') === null, { label: 'modal closed' });
    await env.waitFor(() => !env.$('.app-transaction-comment[data-comment-for="' + id + '"]'), {
      label: 'excerpt removed',
    });
    expect(storeForEnv(env).get(id).comment).toBe('');
    expect(toastTexts(env).some((t) => t.includes('Transaction updated'))).toBe(true);

    // An explicit empty string also clears a comment.
    await openEdit(env, id);
    env.change(env.$('#edit-comment'), 'second note');
    env.click(env.$('#edit-submit'));
    await env.waitFor(
      () => env.$('.app-transaction-comment[data-comment-for="' + id + '"]'),
      { label: 'second note rendered' }
    );
    await openEdit(env, id);
    expect(env.$('#edit-comment').value).toBe('second note');
    env.change(env.$('#edit-comment'), '');
    env.click(env.$('#edit-submit'));
    await env.waitFor(() => env.$('#transaction-edit-modal') === null, { label: 'modal closed second' });
    await env.waitFor(() => !env.$('.app-transaction-comment[data-comment-for="' + id + '"]'), {
      label: 'excerpt removed second',
    });
    expect(storeForEnv(env).get(id).comment).toBe('');
  });

  test('a comment longer than 2000 characters shows #edit-error, keeps the modal and resets busy with no request', async () => {
    const db = openDatabase(':memory:');
    const id = await seedTransaction(db, { title: 'Cafe', occurredOn: '2026-03-01', amountMinor: -1000 });
    const env = await createEnv({ hash: '#/transactions', db });
    await waitRow(env, id);
    await openEdit(env, id);
    const writesBefore = recordWrites(env).length;
    env.change(env.$('#edit-comment'), 'x'.repeat(2001));
    env.click(env.$('#edit-submit'));

    expect(env.$('#edit-error').textContent).toContain('comment is more than 2000 characters long');
    expect(env.$('#transaction-edit-modal')).toBeTruthy();
    expect(recordWrites(env).length).toBe(writesBefore);
    expect(env.$('#edit-submit').disabled).toBe(false);
    expect(env.$('#edit-submit').querySelector('.spinner-border')).toBeNull();
    expect(storeForEnv(env).get(id).comment).toBe('');
  });

  test('HTML-looking comments are escaped as text and never create elements', async () => {
    const db = openDatabase(':memory:');
    const hostile = '<img src=x onerror="window.__xss=1"> {{title}} & <b>bold</b>';
    const id = await seedTransaction(db, {
      title: 'Cafe',
      occurredOn: '2026-03-01',
      amountMinor: -1000,
      comment: hostile,
    });
    const env = await createEnv({ hash: '#/transactions', db });
    await waitRow(env, id);
    const excerpt = env.$('.app-transaction-comment[data-comment-for="' + id + '"]');
    expect(excerpt).toBeTruthy();
    expect(excerpt.textContent).toBe(hostile);
    expect(excerpt.getAttribute('title')).toBe(hostile);
    expect(excerpt.querySelector('img')).toBeNull();
    expect(excerpt.querySelector('b')).toBeNull();
    expect(row(env, id).querySelector('img')).toBeNull();
    expect(env.$('#app img')).toBeNull();
    expect(excerpt.innerHTML).not.toContain('<img');
    expect(env.window.__xss).toBeUndefined();
  });

  test('comment-only edit preserves metadata and tags; title edit preserves the comment and tags', async () => {
    const db = openDatabase(':memory:');
    const groceries = await seedTag(db, 'groceries', '#198754');
    const home = await seedTag(db, 'home', '#0d6efd');
    await seedRule(db, { tagId: groceries, match: 'contains', pattern: 'REWE' });
    const id = await seedTransaction(db, {
      title: 'Cafe',
      occurredOn: '2026-03-01',
      amountMinor: -1000,
      currency: 'CAD',
      comment: 'initial',
      importBatchId: null,
      sourceRow: 4,
    });
    await assignTag(db, id, groceries, 'rule');
    await assignTag(db, id, home, 'manual');
    const env = await createEnv({ hash: '#/transactions', db });
    await waitRow(env, id);
    const store = storeForEnv(env);
    const before = JSON.parse(JSON.stringify(store.get(id)));

    await openEdit(env, id);
    env.change(env.$('#edit-comment'), 'updated note');
    env.click(env.$('#edit-submit'));
    await env.waitFor(
      () => env.fetchLog.some((f) => f.method === 'PUT' && f.url === '/api/records/' + id),
      { label: 'comment PUT' }
    );
    await env.waitFor(() => env.$('#transaction-edit-modal') === null, { label: 'modal closed' });
    const afterComment = store.get(id);
    expect(afterComment.comment).toBe('updated note');
    expect(afterComment.fingerprint).toBe(before.fingerprint);
    expect(afterComment.occurredOn).toBe(before.occurredOn);
    expect(afterComment.title).toBe(before.title);
    expect(afterComment.amountMinor).toBe(before.amountMinor);
    expect(afterComment.currency).toBe(before.currency);
    expect(afterComment.source).toBe(before.source);
    expect(afterComment.sourceRow).toBe(before.sourceRow);
    expect(afterComment.importBatchId).toBe(before.importBatchId);
    expect(afterComment.tags).toEqual(before.tags);

    await openEdit(env, id);
    env.change(env.$('#edit-title'), 'REWE Markt');
    env.click(env.$('#edit-submit'));
    await env.waitFor(
      () => {
        const tr = row(env, id);
        return tr && tr.textContent.includes('REWE Markt');
      },
      { label: 'title updated' }
    );
    const afterTitle = store.get(id);
    expect(afterTitle.title).toBe('REWE Markt');
    expect(afterTitle.comment).toBe('updated note');
    expect(afterTitle.tags).toEqual(before.tags);
    expect(afterTitle.tags.some((tag) => tag.tagId === groceries)).toBe(true);
    expect(afterTitle.tags.some((tag) => tag.tagId === home)).toBe(true);
  });

  test('Enter inside the comment textarea does not submit; Enter in the title input still submits', async () => {
    const db = openDatabase(':memory:');
    const id = await seedTransaction(db, { title: 'Cafe', occurredOn: '2026-03-01', amountMinor: -1000 });
    const env = await createEnv({ hash: '#/transactions', db });
    await waitRow(env, id);
    await openEdit(env, id);
    env.change(env.$('#edit-comment'), 'typed note');
    const writesBefore = recordWrites(env).length;
    env.$('#edit-comment').dispatchEvent(
      new env.window.KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true })
    );
    await env.settle(40);
    expect(recordWrites(env).length).toBe(writesBefore);
    expect(env.$('#transaction-edit-modal')).toBeTruthy();

    env.$('#edit-title').dispatchEvent(
      new env.window.KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true })
    );
    await env.waitFor(
      () => env.fetchLog.some((f) => f.method === 'PUT' && f.url === '/api/records/' + id),
      { label: 'Enter in title submits' }
    );
    await env.waitFor(() => env.$('#transaction-edit-modal') === null, { label: 'modal closed by Enter' });
    expect(storeForEnv(env).get(id).comment).toBe('typed note');
  });

  test('a seeded v1 transaction upgrades on load with no excerpt and saves a new comment as v2', async () => {
    const db = openDatabase(':memory:');
    const fingerprint = await clientCrypto.sha256Hex('legacy-note');
    const id = await seedRecord(
      db,
      'transaction',
      {
        occurredOn: '2026-03-01',
        title: 'Legacy note',
        amountMinor: -1000,
        currency: 'CAD',
        fingerprint,
        source: 'csv',
        importBatchId: null,
        sourceRow: null,
        tags: [],
        createdAt: '2026-03-01T10:00:00.000Z',
      },
      { version: 1 }
    );
    const env = await createEnv({ hash: '#/transactions', db });
    await waitRow(env, id);
    expect(env.$('.app-transaction-comment[data-comment-for="' + id + '"]')).toBeNull();
    expect(storeForEnv(env).get(id).v).toBe(2);
    expect(storeForEnv(env).get(id).comment).toBe('');
    await openEdit(env, id);
    expect(env.$('#edit-comment').value).toBe('');
    env.change(env.$('#edit-comment'), 'Added later');
    env.click(env.$('#edit-submit'));
    await env.waitFor(() => env.$('#transaction-edit-modal') === null, { label: 'modal closed' });
    await env.waitFor(
      () => storeForEnv(env).get(id).comment === 'Added later',
      { label: 'comment stored' }
    );
    const stored = await readEncryptedRecord(db, env.fixture, id);
    expect(stored.v).toBe(2);
    expect(stored.comment).toBe('Added later');
    const excerpt = env.$('.app-transaction-comment[data-comment-for="' + id + '"]');
    expect(excerpt.textContent).toBe('Added later');
  });

  test('bulk delete removes transactions together with their comments', async () => {
    const db = openDatabase(':memory:');
    const a = await seedTransaction(db, {
      title: 'Note one',
      occurredOn: '2026-03-01',
      comment: 'secret note a',
    });
    const b = await seedTransaction(db, { title: 'Plain two', occurredOn: '2026-03-02' });
    const env = await createEnv({ hash: '#/transactions', db });
    await waitRow(env, a);
    await waitRow(env, b);
    env.check(rowCheckbox(env, a), true);
    env.check(rowCheckbox(env, b), true);
    env.click(env.$('#bulk-delete-button'));
    await env.waitFor(() => env.$('#delete-confirm-button'), { label: 'bulk delete modal' });
    env.click(env.$('#delete-confirm-button'));
    await env.waitFor(() => row(env, a) === null && row(env, b) === null, { label: 'rows removed' });
    expect(storeForEnv(env).get(a)).toBeNull();
    expect(db.query('SELECT COUNT(*) AS c FROM encrypted_records').get().c).toBe(0);
    expect(JSON.stringify(db.query('SELECT * FROM encrypted_records').all())).not.toContain('secret note a');
  });
});
