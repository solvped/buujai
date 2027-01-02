import { describe, expect, test } from 'bun:test';
import fs from 'node:fs';
import path from 'node:path';
import { openDatabase } from '../../src/server/db/index.js';
import { createEnv } from './env.js';
import {
  assignTag,
  seedTag,
  seedTransaction,
  selectedOptionValue,
  storeFor,
} from './fixtures.js';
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

function localTodayIso() {
  const now = new Date();
  const pad = (n) => String(n).padStart(2, '0');
  return now.getFullYear() + '-' + pad(now.getMonth() + 1) + '-' + pad(now.getDate());
}

function hashParams(env) {
  const hash = env.window.location.hash || '';
  const index = hash.indexOf('?');
  return new URLSearchParams(index === -1 ? '' : hash.slice(index + 1));
}

function rowEl(env, id) {
  return env.$('tr[data-transaction-id="' + id + '"]');
}

function rowCheckbox(env, id) {
  return env.$('input[data-action="select-transaction"][data-transaction-id="' + id + '"]');
}

function selectedIds(env) {
  return env.$$('tr[data-transaction-id].app-row-selected').map((row) =>
    row.getAttribute('data-transaction-id')
  );
}

function shiftClick(env, target) {
  const event = new env.window.MouseEvent('click', {
    bubbles: true,
    cancelable: true,
    shiftKey: true,
  });
  target.dispatchEvent(event);
  return event.defaultPrevented;
}

function pressKey(env, target, key, opts = {}) {
  const event = new env.window.KeyboardEvent(
    'keydown',
    Object.assign({ key, bubbles: true, cancelable: true }, opts)
  );
  target.dispatchEvent(event);
  return event.defaultPrevented;
}

function blurActive(env) {
  const active = env.document.activeElement;
  if (active && active !== env.document.body && typeof active.blur === 'function') active.blur();
}

async function waitPage(env) {
  await env.waitFor(
    () => env.$('#transactions-tools-card') && env.$('#transactions-list-host'),
    { label: 'transactions page frame' }
  );
}

async function closeWhatsNew(env) {
  const modal = env.$('#whats-new-modal');
  if (!modal) return;
  env.click(modal.querySelector('#whats-new-close'));
  await env.waitFor(() => env.$('#whats-new-modal') === null, { label: 'whats new closed' });
}

async function seedFiveOrdered(db) {
  const ids = [];
  for (let i = 5; i >= 1; i--) {
    ids.push(
      await seedTransaction(db, {
        occurredOn: '2026-03-0' + i,
        title: 'Row ' + i,
        amountMinor: -1000 - i,
      })
    );
  }
  // Displayed newest first: ids[0] = Row 5 .. ids[4] = Row 1.
  return ids;
}

describe('050 add transaction', () => {
  test('header order is bulk tag, bulk delete, export CSV, then primary add last', async () => {
    const db = openDatabase(':memory:');
    await seedTransaction(db, { occurredOn: '2026-03-01', title: 'Seed', amountMinor: -1000 });
    const env = await createEnv({ hash: '#/transactions', db });
    await waitPage(env);
    const addButton = env.$('#add-transaction-button');
    const exportButton = env.$('#export-csv-button');
    expect(addButton).toBeTruthy();
    expect(addButton.className).toBe('btn btn-sm btn-primary');
    expect(addButton.textContent.trim()).toBe('New transaction');
    expect(exportButton).toBeTruthy();
    expect(exportButton.className).toBe('btn btn-sm btn-outline-secondary');
    expect(exportButton.textContent.trim()).toBe('Export CSV');
    const headerToolbar = addButton.closest('.app-card-head .app-toolbar');
    expect(headerToolbar).toBeTruthy();
    expect(Array.from(headerToolbar.querySelectorAll('button')).map((b) => b.id)).toEqual([
      'bulk-tag-button',
      'bulk-delete-button',
      'export-csv-button',
      'add-transaction-button',
    ]);
    expect(headerToolbar.contains(exportButton)).toBe(true);
    expect(exportButton.compareDocumentPosition(addButton) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    const toolsCard = env.$('#transactions-tools-card');
    expect(toolsCard.contains(exportButton)).toBe(false);
    expect(toolsCard.querySelector('#export-csv-button')).toBeNull();
  });

  test('clicking add opens the shared modal in add mode with today, empty fields and autofocus', async () => {
    const env = await createEnv({ hash: '#/transactions' });
    await waitPage(env);
    env.click(env.$('#add-transaction-button'));
    await env.waitFor(() => env.$('#transaction-edit-modal'), { label: 'add modal open' });
    const modal = env.$('#transaction-edit-modal');
    expect(modal.querySelector('.modal-title').textContent.trim()).toBe('New transaction');
    expect(env.$('#edit-submit').textContent.trim()).toBe('Add transaction');
    const calendar = env.loader.load('util/calendar');
    expect(env.$('#edit-occurred-on').value).toBe(calendar.todayIso());
    expect(env.$('#edit-title').value).toBe('');
    expect(env.$('#edit-amount').value).toBe('');
    expect(env.$('#edit-comment').value).toBe('');
    expect(env.document.activeElement).toBe(env.$('#edit-occurred-on'));
    expect(env.$('#transaction-edit-modal').querySelector('.modal-dialog').className).toContain(
      'modal-fullscreen-sm-down'
    );
  });

  test('empty title shows Title is required, makes no request and keeps the modal open', async () => {
    const env = await createEnv({ hash: '#/transactions' });
    await waitPage(env);
    env.click(env.$('#add-transaction-button'));
    await env.waitFor(() => env.$('#transaction-edit-modal'), { label: 'add modal open' });
    env.change(env.$('#edit-amount'), '12.50');
    const writesBefore = recordWrites(env).length;
    env.click(env.$('#edit-submit'));
    expect(env.$('#edit-error').textContent).toContain('Title is required');
    expect(recordWrites(env).length).toBe(writesBefore);
    expect(env.$('#transaction-edit-modal')).toBeTruthy();
  });

  test('valid add sends one opaque PUT, stores a manual record, closes, shows top row and offers Undo', async () => {
    const db = openDatabase(':memory:');
    const seededId = await seedTransaction(db, {
      occurredOn: '2026-03-01',
      title: 'Older',
      amountMinor: -1000,
    });
    const env = await createEnv({ hash: '#/transactions', db });
    await env.waitFor(() => rowEl(env, seededId), { label: 'seeded row' });
    env.click(env.$('#add-transaction-button'));
    await env.waitFor(() => env.$('#transaction-edit-modal'), { label: 'add modal open' });
    env.change(env.$('#edit-occurred-on'), '2026-03-05');
    env.change(env.$('#edit-title'), '  Cash breakfast  ');
    env.change(env.$('#edit-amount'), '12.50');
    env.change(env.$('#edit-comment'), '  coffee\r\nwith tip  ');
    const writesBefore = recordWrites(env).length;
    env.click(env.$('#edit-submit'));

    await env.waitFor(
      () => recordWrites(env).length - writesBefore === 1,
      { label: 'one record PUT' }
    );
    const write = recordWrites(env)[writesBefore];
    expect(write.method).toBe('PUT');
    expect(write.url.startsWith('/api/records/')).toBe(true);
    expect(write.body).not.toContain('Cash breakfast');
    expect(write.body).not.toContain('12.50');
    expect(write.body).not.toContain('coffee');
    const body = JSON.parse(write.body);
    expect(body.ciphertext).toBeTruthy();
    const createdId = write.url.slice('/api/records/'.length);

    await env.waitFor(() => env.$('#transaction-edit-modal') === null, { label: 'modal closed' });
    const store = storeFor(env);
    const all = store.getAll('transaction');
    const created = all.find((tx) => tx.id !== seededId);
    expect(created).toBeTruthy();
    expect(created.id).toBe(createdId);
    expect(created.source).toBe('manual');
    expect(created.tags).toEqual([]);
    expect(created.currency).toBe('CAD');
    expect(created.occurredOn).toBe('2026-03-05');
    expect(created.title).toBe('Cash breakfast');
    expect(created.amountMinor).toBe(1250);
    expect(created.comment).toBe('coffee\nwith tip');
    expect(created.importBatchId).toBeUndefined();
    expect(created.sourceRow).toBeUndefined();
    const importUtil = env.loader.load('util/import');
    expect(created.fingerprint).toBe(
      await importUtil.fingerprint({
        occurredOn: '2026-03-05',
        title: 'Cash breakfast',
        amountMinor: 1250,
        currency: 'CAD',
      })
    );

    await env.waitFor(() => rowEl(env, created.id), { label: 'created row rendered' });
    const displayed = env.$$('tr[data-transaction-id]');
    expect(displayed[0].getAttribute('data-transaction-id')).toBe(created.id);
    await env.waitFor(() => toastTexts(env).some((t) => t.includes('Transaction added')), {
      label: 'Transaction added toast',
    });
    const undoButton = env.$('#toast-container .app-toast-undo');
    expect(undoButton).toBeTruthy();
    expect(undoButton.textContent.trim()).toBe('Undo');
    const undo = env.loader.load('util/undo');
    expect(undo.DEFAULT_TTL_MS).toBe(10000);
    expect(undo.isPending()).toBe(true);
  });

  test('Undo deletes the created record, removes the row and shows Undone', async () => {
    const env = await createEnv({ hash: '#/transactions' });
    await waitPage(env);
    env.click(env.$('#add-transaction-button'));
    await env.waitFor(() => env.$('#transaction-edit-modal'), { label: 'add modal open' });
    env.change(env.$('#edit-occurred-on'), '2026-03-05');
    env.change(env.$('#edit-title'), 'Undo me');
    env.change(env.$('#edit-amount'), '-4.00');
    env.click(env.$('#edit-submit'));
    await env.waitFor(
      () => storeFor(env).getAll('transaction').length === 1,
      { label: 'added record in store' }
    );
    const created = storeFor(env).getAll('transaction')[0];
    await env.waitFor(() => rowEl(env, created.id), { label: 'added row' });
    await env.waitFor(() => env.$('#toast-container .app-toast-undo'), { label: 'undo button' });
    env.click(env.$('#toast-container .app-toast-undo'));
    await env.waitFor(
      () => env.fetchLog.some((f) => f.method === 'DELETE' && f.url === '/api/records/' + created.id),
      { label: 'delete request for created record' }
    );
    await env.waitFor(() => rowEl(env, created.id) === null, { label: 'created row removed' });
    await env.waitFor(() => toastTexts(env).some((t) => t === 'Undone'), { label: 'Undone toast' });
    expect(storeFor(env).get(created.id)).toBeNull();
  });

  test('Cancel writes nothing; Enter submits from title/amount but not from comment', async () => {
    const env = await createEnv({ hash: '#/transactions' });
    await waitPage(env);
    env.click(env.$('#add-transaction-button'));
    await env.waitFor(() => env.$('#transaction-edit-modal'), { label: 'add modal open' });
    const writesBefore = recordWrites(env).length;
    env.click(env.$('#edit-cancel'));
    await env.waitFor(() => env.$('#transaction-edit-modal') === null, { label: 'cancel closes modal' });
    expect(recordWrites(env).length).toBe(writesBefore);

    // Enter in title submits.
    env.click(env.$('#add-transaction-button'));
    await env.waitFor(() => env.$('#transaction-edit-modal'), { label: 'add modal open again' });
    env.change(env.$('#edit-occurred-on'), '2026-03-05');
    env.change(env.$('#edit-title'), 'Enter title');
    env.change(env.$('#edit-amount'), '1.00');
    env.change(env.$('#edit-comment'), 'typed note');
    expect(pressKey(env, env.$('#edit-comment'), 'Enter')).toBe(false);
    await env.settle(30);
    expect(recordWrites(env).length).toBe(writesBefore);
    expect(env.$('#transaction-edit-modal')).toBeTruthy();
    env.$('#edit-title').dispatchEvent(
      new env.window.KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true })
    );
    await env.waitFor(() => env.$('#transaction-edit-modal') === null, { label: 'title Enter submits' });
    expect(storeFor(env).getAll('transaction').length).toBe(1);

    // Enter in amount also submits.
    const writesAfterTitle = recordWrites(env).length;
    env.click(env.$('#add-transaction-button'));
    await env.waitFor(() => env.$('#transaction-edit-modal'), { label: 'add modal for amount enter' });
    env.change(env.$('#edit-occurred-on'), '2026-03-06');
    env.change(env.$('#edit-title'), 'Enter amount');
    env.change(env.$('#edit-amount'), '2.00');
    env.$('#edit-amount').dispatchEvent(
      new env.window.KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true })
    );
    await env.waitFor(() => env.$('#transaction-edit-modal') === null, { label: 'amount Enter submits' });
    expect(recordWrites(env).length).toBe(writesAfterTitle + 1);
    expect(storeFor(env).getAll('transaction').length).toBe(2);
  });

  test('adding replaces a previous undo toast and a failed save keeps the modal open with no new undo', async () => {
    const env = await createEnv({ hash: '#/transactions' });
    await waitPage(env);
    const undo = env.loader.load('util/undo');
    undo.offer({
      message: 'Previous action',
      run: function () {
        return Promise.resolve();
      },
    });
    expect(toastTexts(env).some((t) => t === 'Previous action')).toBe(true);

    env.click(env.$('#add-transaction-button'));
    await env.waitFor(() => env.$('#transaction-edit-modal'), { label: 'add modal open' });
    env.change(env.$('#edit-occurred-on'), '2026-03-05');
    env.change(env.$('#edit-title'), 'Save fails');
    env.change(env.$('#edit-amount'), '3.00');
    const api = env.loader.load('api');
    const originalPut = api.records.put;
    api.records.put = function () {
      return Promise.reject({ code: 'SAVE_FAILED', message: 'Could not save transaction' });
    };
    try {
      env.click(env.$('#edit-submit'));
      await env.waitFor(
        () => env.$('#edit-error').textContent.includes('Could not save transaction'),
        { label: 'save failure error' }
      );
      expect(env.$('#transaction-edit-modal')).toBeTruthy();
      expect(env.$('#edit-submit').disabled).toBe(false);
      expect(env.$('#edit-submit').querySelector('.spinner-border')).toBeNull();
      expect(undo.isPending()).toBe(false);
      expect(env.$('#toast-container .app-toast-undo')).toBeNull();
      expect(storeFor(env).getAll('transaction').length).toBe(0);
    } finally {
      api.records.put = originalPut;
    }

    env.click(env.$('#edit-submit'));
    await env.waitFor(() => env.$('#transaction-edit-modal') === null, { label: 'retry succeeds' });
    await env.waitFor(() => toastTexts(env).some((t) => t.includes('Transaction added')), {
      label: 'Transaction added toast replaced previous',
    });
    expect(toastTexts(env).some((t) => t === 'Previous action')).toBe(false);
    expect(env.$$('#toast-container .app-toast-undo').length).toBe(1);
    expect(undo.isPending()).toBe(true);
  });
});

describe('050 search, filters and hash state', () => {
  test('default tools card structure, current-year defaults, labels, pickers and count pill', async () => {
    const currentYear = new Date().getFullYear();
    const db = openDatabase(':memory:');
    await seedTransaction(db, { occurredOn: currentYear + '-03-01', title: 'One', amountMinor: -1000 });
    await seedTransaction(db, { occurredOn: currentYear + '-04-01', title: 'Two', amountMinor: -2000 });
    await seedTransaction(db, { occurredOn: currentYear - 1 + '-04-01', title: 'Old', amountMinor: -500 });
    const env = await createEnv({ hash: '#/transactions', db });
    await waitPage(env);
    const card = env.$('#transactions-tools-card');
    expect(card.classList.contains('app-card')).toBe(true);
    expect(card.classList.contains('app-filter-card')).toBe(true);
    expect(card.querySelector('.app-filter-context').textContent.trim()).toBe('Filters');
    const toolbar = card.querySelector('.app-toolbar');
    const ids = [
      'transactions-search',
      'transactions-filter-year',
      'transactions-filter-month',
      'transactions-filter-from',
      'transactions-filter-to',
      'transactions-filter-tags-toggle',
      'transactions-clear-filters',
      'transactions-count-pill',
    ];
    for (const id of ids) {
      expect(toolbar.querySelector('#' + id)).toBeTruthy();
    }
    expect(toolbar.querySelector('#export-csv-button')).toBeNull();
    const search = env.$('#transactions-search');
    expect(search.getAttribute('type')).toBe('search');
    expect(search.getAttribute('aria-label')).toBe('Search transactions');
    expect(search.getAttribute('placeholder')).toBe('Search transactions');

    const yearSelect = env.$('#transactions-filter-year');
    expect(yearSelect.querySelector('option').getAttribute('value')).toBe('all');
    expect(yearSelect.querySelector('option').textContent.trim()).toBe('All years');
    expect(selectedOptionValue(yearSelect)).toBe(String(currentYear));
    expect(selectedOptionValue(env.$('#transactions-filter-month'))).toBe('all');
    expect(env.$('#transactions-filter-month').disabled).toBe(false);
    expect(env.$('#transactions-filter-month').querySelectorAll('option').length).toBe(13);
    expect(env.$$('tr[data-transaction-id]').length).toBe(2);
    expect(hashParams(env).has('year')).toBe(false);

    const from = env.$('#transactions-filter-from');
    const to = env.$('#transactions-filter-to');
    for (const input of [from, to]) {
      expect(input.getAttribute('type')).toBe('text');
      expect(input.getAttribute('placeholder')).toBe('YYYY-MM-DD');
      expect(input.getAttribute('inputmode')).toBe('numeric');
      expect(input.getAttribute('maxlength')).toBe('10');
      expect(input.closest('.app-date-field')).toBeTruthy();
    }
    expect(env.$('label[for="transactions-filter-from"]').textContent.trim()).toBe('From date');
    expect(env.$('label[for="transactions-filter-to"]').textContent.trim()).toBe('To date');
    expect(env.$('label[for="transactions-filter-from"]').classList.contains('app-filter-label')).toBe(true);
    for (const prefix of ['transactions-filter-from', 'transactions-filter-to']) {
      for (const suffix of ['-toggle', '-panel', '-prev', '-month', '-year', '-next', '-grid', '-today', '-clear']) {
        expect(env.$('#' + prefix + suffix)).toBeTruthy();
      }
    }
    expect(env.$('#transactions-clear-filters').className).toBe('btn btn-outline-secondary app-pill');
    const countPill = env.$('.app-count-pill#transactions-count-pill');
    expect(countPill).toBeTruthy();
    expect(countPill.textContent.trim()).toBe('2 transaction(s)');
    expect(countPill.classList.contains('ms-auto')).toBe(true);
    expect(env.$('#transactions-filter-error').textContent).toBe('');
    expect(env.$('#transactions-filter-error').getAttribute('role')).toBe('alert');
  });

  test('search filters title or comment case-insensitively, keeps focus and uses replaceState', async () => {
    const db = openDatabase(':memory:');
    const a = await seedTransaction(db, {
      occurredOn: '2026-03-01',
      title: 'Coffee Shop',
      amountMinor: -1000,
    });
    const b = await seedTransaction(db, {
      occurredOn: '2026-03-02',
      title: 'Lunch',
      amountMinor: -2000,
      comment: 'Morning COFFEE with Sam',
    });
    const c = await seedTransaction(db, {
      occurredOn: '2026-03-03',
      title: 'Bus fare',
      amountMinor: -500,
    });
    const env = await createEnv({ hash: '#/transactions', db });
    await env.waitFor(() => rowEl(env, a) && rowEl(env, b) && rowEl(env, c), {
      label: 'seeded rows',
    });
    const search = env.$('#transactions-search');
    search.focus();
    const historyBefore = env.window.history.length;
    env.type(search, 'COFFEE');
    await env.waitFor(() => env.$$('tr[data-transaction-id]').length === 2, {
      label: 'coffee matches title and comment',
    });
    expect(env.$('tr[data-transaction-id="' + a + '"]')).toBeTruthy();
    expect(env.$('tr[data-transaction-id="' + b + '"]')).toBeTruthy();
    expect(env.$('tr[data-transaction-id="' + c + '"]')).toBeNull();
    expect(hashParams(env).get('q')).toBe('COFFEE');
    expect(env.$('#transactions-search')).toBe(search);
    expect(env.document.activeElement).toBe(search);
    expect(env.$('#transactions-count-pill').textContent.trim()).toBe('2 transaction(s)');
    expect(env.window.history.length).toBe(historyBefore);
    env.type(search, 'sam');
    await env.waitFor(() => env.$$('tr[data-transaction-id]').length === 1, {
      label: 'comment-only match',
    });
    expect(env.$('tr[data-transaction-id="' + b + '"]')).toBeTruthy();
    expect(env.$('#transactions-count-pill').textContent.trim()).toBe('1 transaction(s)');
  });

  test('search keeps focus/caret and resets pagination offset to 0', async () => {
    const db = openDatabase(':memory:');
    for (let i = 0; i < 55; i++) {
      await seedTransaction(db, {
        occurredOn: '2026-03-01',
        title: 'Match ' + i,
        amountMinor: -1000,
      });
    }
    const env = await createEnv({ hash: '#/transactions', db });
    await env.waitFor(() => env.$$('tr[data-transaction-id]').length === 50, { label: 'page 1' });
    env.click(env.$('#page-next'));
    await env.waitFor(() => env.$$('tr[data-transaction-id]').length === 5, { label: 'page 2' });
    expect(env.$('[data-pagination]').textContent.replace(/\s+/g, ' ')).toContain('51–55 of 55');
    const search = env.$('#transactions-search');
    search.focus();
    env.type(search, 'match');
    await env.waitFor(() => env.$$('tr[data-transaction-id]').length === 50, {
      label: 'search reset to page 1',
    });
    expect(env.$('[data-pagination]').textContent.replace(/\s+/g, ' ')).toContain('1–50 of 55');
    expect(env.$('#transactions-search')).toBe(search);
    expect(env.document.activeElement).toBe(search);

    // Year filter changes also reset pagination to page 1.
    env.click(env.$('#page-next'));
    await env.waitFor(() => env.$$('tr[data-transaction-id]').length === 5, { label: 'page 2 again' });
    env.change(env.$('#transactions-filter-year'), '2026');
    await env.waitFor(() => env.$$('tr[data-transaction-id]').length === 50, {
      label: 'year filter reset to page 1',
    });
  });

  test('type-anywhere starts search from body, replaces old query, focuses and appends normally', async () => {
    const db = openDatabase(':memory:');
    const coffee = await seedTransaction(db, {
      occurredOn: '2026-03-01',
      title: 'Coffee',
      amountMinor: -1000,
    });
    await seedTransaction(db, { occurredOn: '2026-03-02', title: 'Tea', amountMinor: -500 });
    const env = await createEnv({ hash: '#/transactions?q=old', db });
    await waitPage(env);
    await closeWhatsNew(env);
    const search = env.$('#transactions-search');
    expect(search.value).toBe('old');
    expect(env.$$('tr[data-transaction-id]').length).toBe(0);
    blurActive(env);
    expect(pressKey(env, env.document.body, 'c')).toBe(true);
    expect(search.value).toBe('c');
    expect(env.document.activeElement).toBe(search);
    expect(hashParams(env).get('q')).toBe('c');
    await env.waitFor(() => rowEl(env, coffee), { label: 'c filters immediately' });
    env.type(search, search.value + 'o');
    await env.waitFor(() => hashParams(env).get('q') === 'co', { label: 'further typing appends' });
    expect(search.value).toBe('co');
    expect(rowEl(env, coffee)).toBeTruthy();
    expect(env.document.activeElement).toBe(search);
  });

  test('type-anywhere ignores modals, editable focus, modifier keys and Space', async () => {
    const db = openDatabase(':memory:');
    await seedTransaction(db, { occurredOn: '2026-03-01', title: 'Seed', amountMinor: -1000 });
    const env = await createEnv({ hash: '#/transactions', db });
    await waitPage(env);
    await closeWhatsNew(env);
    const search = env.$('#transactions-search');
    blurActive(env);

    expect(pressKey(env, env.document.body, ' ')).toBe(false);
    expect(search.value).toBe('');
    for (const mod of ['ctrlKey', 'metaKey', 'altKey']) {
      const opts = {};
      opts[mod] = true;
      expect(pressKey(env, env.document.body, 'c', opts)).toBe(false);
      expect(search.value).toBe('');
    }

    search.focus();
    expect(pressKey(env, search, 'k')).toBe(false);
    expect(search.value).toBe('');
    const from = env.$('#transactions-filter-from');
    from.focus();
    expect(pressKey(env, from, 'k')).toBe(false);
    expect(search.value).toBe('');
    const year = env.$('#transactions-filter-year');
    year.focus();
    expect(pressKey(env, year, 'k')).toBe(false);
    expect(search.value).toBe('');

    blurActive(env);
    env.click(env.$('#add-transaction-button'));
    await env.waitFor(() => env.$('#transaction-edit-modal'), { label: 'add modal open' });
    blurActive(env);
    expect(pressKey(env, env.document.body, 'k')).toBe(false);
    expect(search.value).toBe('');
    expect(env.$('#transaction-edit-modal')).toBeTruthy();
    env.click(env.$('#edit-cancel'));
    await env.waitFor(() => env.$('#transaction-edit-modal') === null, { label: 'modal closed' });
  });

  test('Escape clears a non-empty search keeping focus, then blurs an empty search', async () => {
    const db = openDatabase(':memory:');
    const a = await seedTransaction(db, {
      occurredOn: '2026-03-01',
      title: 'Coffee',
      amountMinor: -1000,
    });
    const b = await seedTransaction(db, {
      occurredOn: '2026-03-02',
      title: 'Tea',
      amountMinor: -500,
    });
    const env = await createEnv({ hash: '#/transactions', db });
    await env.waitFor(() => rowEl(env, a) && rowEl(env, b), { label: 'rows' });
    const search = env.$('#transactions-search');
    search.focus();
    env.type(search, 'coffee');
    await env.waitFor(() => env.$$('tr[data-transaction-id]').length === 1, {
      label: 'filtered by search',
    });
    expect(hashParams(env).has('q')).toBe(true);
    expect(pressKey(env, search, 'Escape')).toBe(true);
    expect(search.value).toBe('');
    expect(hashParams(env).has('q')).toBe(false);
    await env.waitFor(() => env.$$('tr[data-transaction-id]').length === 2, {
      label: 'all rows returned',
    });
    expect(env.document.activeElement).toBe(search);
    pressKey(env, search, 'Escape');
    expect(env.document.activeElement).not.toBe(search);
  });

  test('a current-year month filter survives loading its own URL', async () => {
    const year = new Date().getFullYear();
    const db = openDatabase(':memory:');
    const march = await seedTransaction(db, { occurredOn: year + '-03-05', title: 'March', amountMinor: -1000 });
    const january = await seedTransaction(db, { occurredOn: year + '-01-05', title: 'January', amountMinor: -1000 });
    const env = await createEnv({ hash: '#/transactions?month=3', db });
    await env.waitFor(() => rowEl(env, march), { label: 'march row' });
    expect(rowEl(env, january)).toBeNull();
    expect(selectedOptionValue(env.$('#transactions-filter-month'))).toBe('3');
    expect(selectedOptionValue(env.$('#transactions-filter-year'))).toBe(String(year));
  });

  test('year defaults to current year, All years uses year=all and Month syncs with year', async () => {
    const currentYear = new Date().getFullYear();
    const previousYear = currentYear - 1;
    const db = openDatabase(':memory:');
    const y2026m3 = await seedTransaction(db, {
      occurredOn: currentYear + '-03-05',
      title: 'March current',
      amountMinor: -1000,
    });
    const y2026m1 = await seedTransaction(db, {
      occurredOn: currentYear + '-01-05',
      title: 'Jan current',
      amountMinor: -1000,
    });
    const y2025m3 = await seedTransaction(db, {
      occurredOn: previousYear + '-03-05',
      title: 'March previous',
      amountMinor: -1000,
    });
    const env = await createEnv({ hash: '#/transactions', db });
    await env.waitFor(
      () => rowEl(env, y2026m3) && rowEl(env, y2026m1) && !rowEl(env, y2025m3),
      { label: 'current year rows by default' }
    );
    const monthSelect = env.$('#transactions-filter-month');
    const yearSelect = env.$('#transactions-filter-year');
    expect(selectedOptionValue(yearSelect)).toBe(String(currentYear));
    expect(monthSelect.disabled).toBe(false);
    expect(selectedOptionValue(monthSelect)).toBe('all');
    expect(hashParams(env).has('year')).toBe(false);

    env.click(rowEl(env, y2026m3).querySelector('.app-cell-title'));
    expect(env.$('#bulk-delete-button').disabled).toBe(false);

    env.change(yearSelect, String(previousYear));
    await env.waitFor(() => env.$$('tr[data-transaction-id]').length === 1, {
      label: 'previous year filter applied',
    });
    expect(rowEl(env, y2025m3)).toBeTruthy();
    expect(rowEl(env, y2026m3)).toBeNull();
    expect(monthSelect.disabled).toBe(false);
    expect(selectedOptionValue(yearSelect)).toBe(String(previousYear));
    expect(hashParams(env).get('year')).toBe(String(previousYear));
    expect(env.$('#bulk-delete-button').disabled).toBe(true);

    env.change(monthSelect, '3');
    await env.waitFor(() => env.$$('tr[data-transaction-id]').length === 1, {
      label: 'month filter applied',
    });
    expect(hashParams(env).get('month')).toBe('3');

    env.change(yearSelect, String(currentYear));
    // The month filter carries over to the newly selected year.
    await env.waitFor(() => rowEl(env, y2026m3) && !rowEl(env, y2025m3), {
      label: 'current year selected again',
    });
    expect(selectedOptionValue(monthSelect)).toBe('3');
    expect(hashParams(env).has('year')).toBe(false);
    expect(env.$('#transactions-count-pill').textContent.trim()).toBe('1 transaction(s)');

    env.change(monthSelect, '1');
    await env.waitFor(() => rowEl(env, y2026m1) && !rowEl(env, y2026m3), {
      label: 'current year month filter',
    });
    expect(rowEl(env, y2026m1)).toBeTruthy();
    expect(hashParams(env).get('month')).toBe('1');

    env.change(yearSelect, 'all');
    await env.waitFor(() => env.$$('tr[data-transaction-id]').length === 3, {
      label: 'all years restored',
    });
    expect(rowEl(env, y2026m3)).toBeTruthy();
    expect(rowEl(env, y2026m1)).toBeTruthy();
    expect(rowEl(env, y2025m3)).toBeTruthy();
    expect(monthSelect.disabled).toBe(true);
    expect(selectedOptionValue(monthSelect)).toBe('all');
    expect(hashParams(env).get('year')).toBe('all');
    expect(hashParams(env).has('month')).toBe(false);
  });

  test('From/To validate inclusive ranges, combine with AND and report invalid dates/ranges', async () => {
    const db = openDatabase(':memory:');
    const before = await seedTransaction(db, {
      occurredOn: '2026-02-28',
      title: 'Before',
      amountMinor: -1000,
    });
    const start = await seedTransaction(db, {
      occurredOn: '2026-03-01',
      title: 'Start',
      amountMinor: -1000,
    });
    const middle = await seedTransaction(db, {
      occurredOn: '2026-03-15',
      title: 'Middle',
      amountMinor: -1000,
    });
    const end = await seedTransaction(db, {
      occurredOn: '2026-03-31',
      title: 'End',
      amountMinor: -1000,
    });
    const after = await seedTransaction(db, {
      occurredOn: '2026-04-01',
      title: 'After',
      amountMinor: -1000,
    });
    const env = await createEnv({ hash: '#/transactions', db });
    await env.waitFor(
      () =>
        rowEl(env, before) &&
        rowEl(env, start) &&
        rowEl(env, middle) &&
        rowEl(env, end) &&
        rowEl(env, after),
      { label: 'all rows' }
    );
    const fromInput = env.$('#transactions-filter-from');
    const toInput = env.$('#transactions-filter-to');

    env.change(fromInput, '2026-03-01');
    await env.waitFor(() => env.$$('tr[data-transaction-id]').length === 4, {
      label: 'from applied',
    });
    expect(rowEl(env, before)).toBeNull();
    expect(rowEl(env, start)).toBeTruthy();
    env.change(toInput, '2026-03-31');
    await env.waitFor(() => env.$$('tr[data-transaction-id]').length === 3, {
      label: 'inclusive range applied',
    });
    expect(rowEl(env, start)).toBeTruthy();
    expect(rowEl(env, end)).toBeTruthy();
    expect(rowEl(env, middle)).toBeTruthy();
    expect(rowEl(env, after)).toBeNull();
    expect(hashParams(env).get('from')).toBe('2026-03-01');
    expect(hashParams(env).get('to')).toBe('2026-03-31');

    env.change(env.$('#transactions-filter-year'), '2026');
    env.type(env.$('#transactions-search'), 'mid');
    await env.waitFor(() => env.$$('tr[data-transaction-id]').length === 1, {
      label: 'combined filters AND',
    });
    expect(rowEl(env, middle)).toBeTruthy();
    expect(hashParams(env).get('q')).toBe('mid');
    env.type(env.$('#transactions-search'), '');

    env.change(fromInput, '2026-04-01');
    await env.waitFor(
      () => env.$('#transactions-filter-error').textContent.trim() === 'From date must be on or before To date',
      { label: 'range error shown' }
    );
    expect(fromInput.classList.contains('is-invalid')).toBe(true);
    expect(toInput.classList.contains('is-invalid')).toBe(true);
    expect(fromInput.getAttribute('aria-invalid')).toBe('true');
    expect(toInput.getAttribute('aria-invalid')).toBe('true');
    expect(hashParams(env).get('from')).toBe('2026-03-01');
    expect(env.$$('tr[data-transaction-id]').length).toBe(3);

    env.change(fromInput, '2026-02-30');
    await env.waitFor(
      () => env.$('#transactions-filter-error').textContent.trim() === 'Enter a valid date (YYYY-MM-DD)',
      { label: 'invalid date error' }
    );
    expect(fromInput.classList.contains('is-invalid')).toBe(true);
    expect(toInput.classList.contains('is-invalid')).toBe(false);
    expect(hashParams(env).get('from')).toBe('2026-03-01');

    env.change(fromInput, '2026-03-01');
    await env.waitFor(() => env.$('#transactions-filter-error').textContent.trim() === '', {
      label: 'valid date clears error',
    });
    expect(fromInput.classList.contains('is-invalid')).toBe(false);
    expect(fromInput.hasAttribute('aria-invalid')).toBe(false);
    expect(hashParams(env).get('from')).toBe('2026-03-01');
  });

  test('From/To shared date pickers open, choose a day, Today and Clear apply through change', async () => {
    const currentYear = new Date().getFullYear();
    const todayIso = localTodayIso();
    const db = openDatabase(':memory:');
    const early = await seedTransaction(db, {
      occurredOn: currentYear + '-03-01',
      title: 'Early',
      amountMinor: -1000,
    });
    const middle = await seedTransaction(db, {
      occurredOn: currentYear + '-03-15',
      title: 'Middle',
      amountMinor: -1000,
    });
    const late = await seedTransaction(db, {
      occurredOn: currentYear + '-04-01',
      title: 'Late',
      amountMinor: -1000,
    });
    const env = await createEnv({ hash: '#/transactions', db });
    await env.waitFor(
      () => rowEl(env, early) && rowEl(env, middle) && rowEl(env, late),
      { label: 'rows for picker' }
    );
    const fromInput = env.$('#transactions-filter-from');
    const toInput = env.$('#transactions-filter-to');
    const fromPanel = env.$('#transactions-filter-from-panel');
    const toPanel = env.$('#transactions-filter-to-panel');
    expect(fromPanel.hidden).toBe(true);
    expect(toPanel.hidden).toBe(true);

    env.change(fromInput, currentYear + '-03-10');
    await env.waitFor(() => env.$$('tr[data-transaction-id]').length === 2, {
      label: 'from bound applied before picker',
    });
    env.click(env.$('#transactions-filter-from-toggle'));
    await env.waitFor(() => fromPanel.hidden === false, { label: 'from panel open' });
    expect(selectedOptionValue(env.$('#transactions-filter-from-month'))).toBe('3');
    expect(selectedOptionValue(env.$('#transactions-filter-from-year'))).toBe(String(currentYear));
    expect(env.$('#transactions-filter-from-grid .app-date-day[data-date="' + currentYear + '-03-15"]')).toBeTruthy();
    env.click(env.$('#transactions-filter-from-grid .app-date-day[data-date="' + currentYear + '-03-15"]'));
    await env.waitFor(() => fromPanel.hidden === true, { label: 'from panel closed after day' });
    expect(fromInput.value).toBe(currentYear + '-03-15');
    expect(hashParams(env).get('from')).toBe(currentYear + '-03-15');
    expect(rowEl(env, early)).toBeNull();
    expect(rowEl(env, middle)).toBeTruthy();
    expect(rowEl(env, late)).toBeTruthy();

    env.click(env.$('#transactions-filter-to-toggle'));
    await env.waitFor(() => toPanel.hidden === false, { label: 'to panel open' });
    env.click(env.$('#transactions-filter-to-today'));
    await env.waitFor(() => toPanel.hidden === true, { label: 'to panel closed after today' });
    expect(toInput.value).toBe(todayIso);
    expect(hashParams(env).get('to')).toBe(todayIso);

    env.click(toInput);
    await env.waitFor(() => toPanel.hidden === false, { label: 'to panel opens from input click' });
    env.click(env.$('#transactions-filter-to-clear'));
    await env.waitFor(() => toPanel.hidden === true, { label: 'to panel closed after clear' });
    expect(toInput.value).toBe('');
    expect(hashParams(env).has('to')).toBe(false);

    env.click(env.$('#transactions-filter-from-toggle'));
    await env.waitFor(() => fromPanel.hidden === false, { label: 'from panel reopen' });
    env.click(env.$('#transactions-filter-from-clear'));
    await env.waitFor(() => fromPanel.hidden === true, { label: 'from panel closed after clear' });
    expect(fromInput.value).toBe('');
    expect(hashParams(env).has('from')).toBe(false);
    await env.waitFor(() => env.$$('tr[data-transaction-id]').length === 3, {
      label: 'all current-year rows after clearing from',
    });
  });

  test('tags dropdown and untagged filter with sorted tagIds and stable tool card', async () => {
    const db = openDatabase(':memory:');
    const beta = await seedTag(db, 'beta', '#0d6efd');
    const alpha = await seedTag(db, 'alpha', '#198754');
    const t1 = await seedTransaction(db, {
      occurredOn: '2026-03-01',
      title: 'Alpha item',
      amountMinor: -1000,
    });
    const t2 = await seedTransaction(db, {
      occurredOn: '2026-03-02',
      title: 'Beta item',
      amountMinor: -2000,
    });
    const t3 = await seedTransaction(db, {
      occurredOn: '2026-03-03',
      title: 'Untagged item',
      amountMinor: -3000,
    });
    await assignTag(db, t1, alpha, 'manual');
    await assignTag(db, t2, beta, 'manual');
    const env = await createEnv({ hash: '#/transactions', db });
    await env.waitFor(() => rowEl(env, t1) && rowEl(env, t2) && rowEl(env, t3), {
      label: 'seeded rows',
    });
    const card = env.$('#transactions-tools-card');
    env.click(env.$('#transactions-filter-tags-toggle'));
    const menu = env.$('#transactions-filter-tags-menu');
    expect(menu.classList.contains('show')).toBe(true);

    env.check(menu.querySelector('input[data-tag-id="' + beta + '"]'), true);
    await env.waitFor(() => env.$('#transactions-filter-tags-toggle').textContent.trim() === 'Tags (1)', {
      label: 'tag count label 1',
    });
    expect(env.$('#transactions-tools-card')).toBe(card);
    expect(env.$('#transactions-filter-tags-menu')).toBe(menu);
    expect(menu.classList.contains('show')).toBe(true);
    expect(env.$$('tr[data-transaction-id]').map((r) => r.getAttribute('data-transaction-id'))).toEqual([
      t2,
    ]);
    expect(hashParams(env).get('tagIds')).toBe(beta);

    env.check(menu.querySelector('input[data-tag-id="' + alpha + '"]'), true);
    await env.waitFor(() => env.$$('tr[data-transaction-id]').length === 2, {
      label: 'both tags match',
    });
    expect(env.$('#transactions-filter-tags-toggle').textContent.trim()).toBe('Tags (2)');
    expect(hashParams(env).get('tagIds')).toBe(alpha + ',' + beta);

    env.check(env.$('#transactions-filter-untagged'), true);
    await env.waitFor(
      () => env.$('#transactions-list-host').textContent.includes('No transactions match your filters.'),
      { label: 'tags AND untagged yields no match' }
    );
    expect(hashParams(env).get('untagged')).toBe('1');
    expect(hashParams(env).get('tagIds')).toBe(alpha + ',' + beta);

    env.check(menu.querySelector('input[data-tag-id="' + beta + '"]'), false);
    env.check(menu.querySelector('input[data-tag-id="' + alpha + '"]'), false);
    await env.waitFor(() => env.$$('tr[data-transaction-id]').length === 1, {
      label: 'untagged only match',
    });
    expect(rowEl(env, t3)).toBeTruthy();
    expect(env.$('#transactions-filter-tags-toggle').textContent.trim()).toBe('Tags');
    expect(hashParams(env).has('tagIds')).toBe(false);
    expect(hashParams(env).get('untagged')).toBe('1');
  });

  test('Clear filters resets controls, error, selection, page and hash', async () => {
    const db = openDatabase(':memory:');
    const tag = await seedTag(db, 'groceries', '#198754');
    const t1 = await seedTransaction(db, {
      occurredOn: '2026-03-05',
      title: 'Clear me',
      amountMinor: -1000,
    });
    const t2 = await seedTransaction(db, {
      occurredOn: '2025-04-05',
      title: 'Other',
      amountMinor: -2000,
    });
    await assignTag(db, t1, tag, 'manual');
    const env = await createEnv({
      hash:
        '#/transactions?year=2026&month=3&from=2026-03-01&to=2026-03-31&tagIds=' +
        tag +
        '&untagged=0&q=clear',
      db,
    });
    await env.waitFor(() => rowEl(env, t1), { label: 'filtered row' });
    const fromInput = env.$('#transactions-filter-from');
    env.change(fromInput, 'bad');
    await env.waitFor(
      () => env.$('#transactions-filter-error').textContent.trim() === 'Enter a valid date (YYYY-MM-DD)',
      { label: 'error set before clear' }
    );
    env.click(rowEl(env, t1).querySelector('.app-cell-title'));
    expect(env.$('#bulk-delete-button').disabled).toBe(false);

    env.click(env.$('#transactions-clear-filters'));
    await env.waitFor(() => env.$$('tr[data-transaction-id]').length === 1 && rowEl(env, t1), {
      label: 'current-year rows after clear',
    });
    const currentYear = new Date().getFullYear();
    expect(env.window.location.hash).toBe('#/transactions');
    expect(selectedOptionValue(env.$('#transactions-filter-year'))).toBe(String(currentYear));
    expect(selectedOptionValue(env.$('#transactions-filter-month'))).toBe('all');
    expect(env.$('#transactions-filter-month').disabled).toBe(false);
    expect(fromInput.value).toBe('');
    expect(env.$('#transactions-filter-to').value).toBe('');
    expect(env.$('#transactions-search').value).toBe('');
    expect(env.$('#transactions-filter-tags-menu input[data-tag-id="' + tag + '"]').checked).toBe(false);
    expect(env.$('#transactions-filter-untagged').checked).toBe(false);
    expect(env.$('#transactions-filter-error').textContent).toBe('');
    expect(fromInput.classList.contains('is-invalid')).toBe(false);
    expect(env.$('#transactions-filter-tags-toggle').textContent.trim()).toBe('Tags');
    expect(env.$('#bulk-delete-button').disabled).toBe(true);
    expect(rowEl(env, t2)).toBeNull();
  });

  test('empty state distinguishes default current year, active filters and an empty account', async () => {
    const emptyEnv = await createEnv({ hash: '#/transactions' });
    await emptyEnv.waitFor(
      () => {
        const host = emptyEnv.$('#transactions-list-host');
        return host && host.textContent.includes('No transactions yet. Import a CSV first.');
      },
      { label: 'empty account message' }
    );
    const currentYear = new Date().getFullYear();
    const db = openDatabase(':memory:');
    await seedTransaction(db, {
      occurredOn: currentYear - 1 + '-03-01',
      title: 'Previous year only',
      amountMinor: -1000,
    });
    const defaultEnv = await createEnv({ hash: '#/transactions', db });
    await defaultEnv.waitFor(
      () => {
        const host = defaultEnv.$('#transactions-list-host');
        return host && host.textContent.includes('No transactions yet. Import a CSV first.');
      },
      { label: 'default current-year empty message' }
    );
    const allEnv = await createEnv({ hash: '#/transactions?year=all', db });
    await allEnv.waitFor(
      () => {
        const host = allEnv.$('#transactions-list-host');
        return host && host.textContent.includes('Previous year only');
      },
      { label: 'all years shows previous-year row' }
    );
    await seedTransaction(db, {
      occurredOn: currentYear + '-03-01',
      title: 'Only row',
      amountMinor: -1000,
    });
    const env = await createEnv({ hash: '#/transactions?q=nomatch', db });
    await env.waitFor(
      () => {
        const host = env.$('#transactions-list-host');
        return host && host.textContent.includes('No transactions match your filters.');
      },
      { label: 'filtered empty message' }
    );
    expect(env.$('#transactions-list-host').textContent).not.toContain('No transactions yet');
  });

  test('update(hash) applies hash changes without remounting and tolerates invalid values', async () => {
    const db = openDatabase(':memory:');
    const t2026 = await seedTransaction(db, {
      occurredOn: '2026-03-05',
      title: 'Year 2026',
      amountMinor: -1000,
    });
    const t2025 = await seedTransaction(db, {
      occurredOn: '2025-03-05',
      title: 'Year 2025',
      amountMinor: -2000,
    });
    const env = await createEnv({
      hash: '#/transactions?year=2026&month=3&from=2026-03-01&to=2026-03-31',
      db,
    });
    await env.waitFor(() => rowEl(env, t2026) && !rowEl(env, t2025), {
      label: 'mounted filtered hash',
    });
    const card = env.$('#transactions-tools-card');
    const searchNode = env.$('#transactions-search');
    expect(selectedOptionValue(env.$('#transactions-filter-year'))).toBe('2026');
    expect(selectedOptionValue(env.$('#transactions-filter-month'))).toBe('3');
    expect(env.$('#transactions-filter-month').disabled).toBe(false);
    expect(env.$('#transactions-filter-from').value).toBe('2026-03-01');
    expect(env.$('#transactions-filter-to').value).toBe('2026-03-31');

    env.change(env.$('#transactions-filter-year'), 'all');
    await env.waitFor(
      () => hashParams(env).get('year') === 'all' && !hashParams(env).has('month'),
      { label: 'UI filter pushed history' }
    );
    expect(selectedOptionValue(env.$('#transactions-filter-year'))).toBe('all');
    await env.back();
    await env.waitFor(
      () => env.window.location.hash === '#/transactions?year=2026&month=3&from=2026-03-01&to=2026-03-31',
      { label: 'back restored hash' }
    );
    expect(env.$('#transactions-tools-card')).toBe(card);
    expect(env.$('#transactions-search')).toBe(searchNode);
    expect(selectedOptionValue(env.$('#transactions-filter-year'))).toBe('2026');
    await env.waitFor(() => rowEl(env, t2026) && !rowEl(env, t2025), {
      label: 'back restored filtered list',
    });

    env.window.location.hash = '#/transactions?year=abc&month=13&from=bad&to=also-bad&q=2026';
    const currentYear = new Date().getFullYear();
    await env.waitFor(
      () =>
        hashParams(env).get('q') === '2026' &&
        env.$('#transactions-search').value === '2026' &&
        selectedOptionValue(env.$('#transactions-filter-year')) === String(currentYear),
      { label: 'external hash change applied' }
    );
    await env.waitFor(() => rowEl(env, t2026) && !rowEl(env, t2025), {
      label: 'invalid values dropped, default year and q applied',
    });
    expect(env.$('#transactions-filter-month').disabled).toBe(false);
    expect(selectedOptionValue(env.$('#transactions-filter-month'))).toBe('all');
    expect(env.$('#transactions-filter-from').value).toBe('');
    expect(env.$('#transactions-filter-to').value).toBe('');
    expect(env.$('#transactions-tools-card')).toBe(card);

    env.window.location.hash = '#/transactions?year=all&q=Year';
    await env.waitFor(
      () => hashParams(env).get('q') === 'Year' && hashParams(env).get('year') === 'all',
      { label: 'all-years hash change' }
    );
    await env.waitFor(() => rowEl(env, t2026) && rowEl(env, t2025), {
      label: 'year=all shows every year',
    });
    expect(selectedOptionValue(env.$('#transactions-filter-year'))).toBe('all');
    expect(env.$('#transactions-filter-month').disabled).toBe(true);
  });

  test('invalid from > to hash shows the range error, ignores the range and keeps other filters', async () => {
    const db = openDatabase(':memory:');
    const march = await seedTransaction(db, {
      occurredOn: '2026-03-05',
      title: 'March',
      amountMinor: -1000,
    });
    const may = await seedTransaction(db, {
      occurredOn: '2026-05-05',
      title: 'May',
      amountMinor: -2000,
    });
    const old = await seedTransaction(db, {
      occurredOn: '2025-03-05',
      title: 'Old',
      amountMinor: -3000,
    });
    const env = await createEnv({
      hash: '#/transactions?year=2026&from=2026-04-01&to=2026-03-01',
      db,
    });
    await env.waitFor(() => rowEl(env, march) && rowEl(env, may), { label: 'year filter rows' });
    expect(rowEl(env, old)).toBeNull();
    expect(env.$('#transactions-filter-error').textContent.trim()).toBe(
      'From date must be on or before To date'
    );
    expect(selectedOptionValue(env.$('#transactions-filter-year'))).toBe('2026');
    expect(env.$('#transactions-filter-from').classList.contains('is-invalid')).toBe(true);
    expect(env.$('#transactions-filter-to').classList.contains('is-invalid')).toBe(true);
  });
});

describe('050 Shift-click range selection', () => {
  test('row click then Shift-click selects the inclusive range and updates bulk counts', async () => {
    const db = openDatabase(':memory:');
    const ids = await seedFiveOrdered(db);
    const env = await createEnv({ hash: '#/transactions', db });
    await env.waitFor(() => rowEl(env, ids[4]), { label: 'five rows' });
    env.click(rowEl(env, ids[0]).querySelector('.app-cell-title'));
    shiftClick(env, rowEl(env, ids[3]).querySelector('.app-cell-title'));
    expect(selectedIds(env)).toEqual(ids.slice(0, 4));
    for (let i = 0; i < 4; i++) expect(rowCheckbox(env, ids[i]).checked).toBe(true);
    expect(rowCheckbox(env, ids[4]).checked).toBe(false);
    expect(env.$('#bulk-tag-button').textContent.trim()).toBe('Tag selected (4)');
    expect(env.$('#bulk-delete-button').textContent.trim()).toBe('Delete selected (4)');
  });

  test('Shift-click replaces previous selection with the range from the anchor', async () => {
    const db = openDatabase(':memory:');
    const ids = await seedFiveOrdered(db);
    const env = await createEnv({ hash: '#/transactions', db });
    await env.waitFor(() => rowEl(env, ids[4]), { label: 'five rows' });
    // Select rows 5 then 2 (anchor becomes row 2) -> selected rows 2 and 5.
    env.click(rowEl(env, ids[4]).querySelector('.app-cell-title'));
    env.click(rowEl(env, ids[1]).querySelector('.app-cell-title'));
    expect(selectedIds(env).sort()).toEqual([ids[1], ids[4]].sort());
    shiftClick(env, rowEl(env, ids[2]).querySelector('.app-cell-title'));
    expect(selectedIds(env)).toEqual(ids.slice(1, 3));
    expect(rowCheckbox(env, ids[4]).checked).toBe(false);
    expect(env.$('#bulk-delete-button').textContent.trim()).toBe('Delete selected (2)');
  });

  test('Shift-checkbox click is prevented and selects range; plain checkboxes and select-all work', async () => {
    const db = openDatabase(':memory:');
    const ids = await seedFiveOrdered(db);
    const env = await createEnv({ hash: '#/transactions', db });
    await env.waitFor(() => rowEl(env, ids[4]), { label: 'five rows' });
    env.click(rowEl(env, ids[0]).querySelector('.app-cell-title'));
    const prevented = shiftClick(env, rowCheckbox(env, ids[2]));
    expect(prevented).toBe(true);
    expect(selectedIds(env)).toEqual(ids.slice(0, 3));
    await env.settle(5);
    expect(rowCheckbox(env, ids[2]).checked).toBe(true);

    // Plain checkbox toggles a single row and moves the anchor.
    env.check(rowCheckbox(env, ids[4]), true);
    expect(rowCheckbox(env, ids[4]).checked).toBe(true);
    expect(selectedIds(env)).toContain(ids[4]);
    env.check(rowCheckbox(env, ids[4]), false);
    expect(selectedIds(env)).not.toContain(ids[4]);
    // Anchor is row 5 now, so Shift-clicking row 4 selects rows 4-5 only.
    shiftClick(env, rowEl(env, ids[3]).querySelector('.app-cell-title'));
    expect(selectedIds(env)).toEqual(ids.slice(3, 5));

    const selectAll = env.$('#select-all-transactions');
    env.check(selectAll, true);
    expect(env.$$('input[data-action="select-transaction"]').every((box) => box.checked)).toBe(true);
    // Select-all cleared the anchor: Shift-click now plain-toggles row 2.
    shiftClick(env, rowEl(env, ids[1]).querySelector('.app-cell-title'));
    expect(selectedIds(env)).not.toContain(ids[1]);
    env.check(selectAll, false);
    expect(env.$$('input[data-action="select-transaction"]').some((box) => box.checked)).toBe(false);
  });

  test('Shift mousedown prevents row text selection while normal mousedown stays available', async () => {
    const db = openDatabase(':memory:');
    const ids = await seedFiveOrdered(db);
    const env = await createEnv({ hash: '#/transactions', db });
    await env.waitFor(() => rowEl(env, ids[4]), { label: 'five rows' });
    env.click(rowEl(env, ids[0]).querySelector('.app-cell-title'));

    const shiftDown = new env.window.MouseEvent('mousedown', {
      bubbles: true,
      cancelable: true,
      shiftKey: true,
    });
    rowEl(env, ids[2]).querySelector('.app-cell-title').dispatchEvent(shiftDown);
    expect(shiftDown.defaultPrevented).toBe(true);

    const plainDown = new env.window.MouseEvent('mousedown', {
      bubbles: true,
      cancelable: true,
      shiftKey: false,
    });
    rowEl(env, ids[2]).querySelector('.app-cell-title').dispatchEvent(plainDown);
    expect(plainDown.defaultPrevented).toBe(false);

    shiftClick(env, rowEl(env, ids[2]).querySelector('.app-cell-title'));
    expect(selectedIds(env)).toEqual(ids.slice(0, 3));

    const css = fs.readFileSync(path.join(ROOT, 'src/client/css/app.css'), 'utf8');
    expect(css).not.toMatch(/user-select\s*:\s*none/);
  });

  test('stacked phone width supports Shift range and no-anchor Shift-click behaves like a toggle', async () => {
    const db = openDatabase(':memory:');
    const ids = await seedFiveOrdered(db);
    const env = await createEnv({ width: 390, hash: '#/transactions', db });
    await env.waitFor(() => rowEl(env, ids[4]), { label: 'stacked rows' });
    env.click(rowEl(env, ids[0]).querySelector('.app-cell-title'));
    shiftClick(env, rowEl(env, ids[3]).querySelector('.app-cell-title'));
    expect(selectedIds(env)).toEqual(ids.slice(0, 4));
    expect(env.$('#bulk-delete-button').textContent.trim()).toBe('Delete selected (4)');

    const env2 = await createEnv({ width: 390, hash: '#/transactions', db });
    await env2.waitFor(() => rowEl(env2, ids[4]), { label: 'stacked rows second env' });
    shiftClick(env2, rowEl(env2, ids[1]).querySelector('.app-cell-title'));
    expect(selectedIds(env2)).toEqual([ids[1]]);
    expect(env2.$('#bulk-delete-button').textContent.trim()).toBe('Delete selected (1)');
    shiftClick(env2, rowEl(env2, ids[3]).querySelector('.app-cell-title'));
    expect(selectedIds(env2)).toEqual(ids.slice(1, 4));
  });

  test('pagination, filter, search, add and delete reset or prune selection and anchor', async () => {
    const db = openDatabase(':memory:');
    for (let i = 0; i < 55; i++) {
      await seedTransaction(db, {
        occurredOn: '2026-03-01',
        title: 'Paged ' + i,
        amountMinor: -1000,
      });
    }
    const env = await createEnv({ hash: '#/transactions', db });
    await env.waitFor(() => env.$$('tr[data-transaction-id]').length === 50, { label: 'page 1' });
    const firstId = env.$$('tr[data-transaction-id]')[0].getAttribute('data-transaction-id');
    env.click(rowEl(env, firstId).querySelector('.app-cell-title'));
    expect(env.$('#bulk-delete-button').disabled).toBe(false);
    env.click(env.$('#page-next'));
    await env.waitFor(() => env.$$('tr[data-transaction-id]').length === 5, { label: 'page 2' });
    expect(env.$('#bulk-delete-button').disabled).toBe(true);
    const page2First = env.$('tr[data-transaction-id]');
    shiftClick(env, page2First.querySelector('.app-cell-title'));
    // Stale anchor from page 1 cannot select hidden rows: plain toggle only.
    expect(selectedIds(env)).toEqual([page2First.getAttribute('data-transaction-id')]);

    // Filter change clears selection and anchor.
    env.change(env.$('#transactions-filter-year'), '2026');
    await env.waitFor(() => env.$$('tr[data-transaction-id]').length === 50, {
      label: 'year filter reset page and selection',
    });
    expect(env.$('#bulk-delete-button').disabled).toBe(true);

    // Search clears selection.
    const row = env.$('tr[data-transaction-id]');
    env.click(row.querySelector('.app-cell-title'));
    expect(env.$('#bulk-delete-button').disabled).toBe(false);
    env.type(env.$('#transactions-search'), 'paged');
    await env.waitFor(() => env.$('#bulk-delete-button').disabled, {
      label: 'search cleared selection',
    });
    env.type(env.$('#transactions-search'), '');

    // Add transaction resets selection.
    const rowAfter = env.$('tr[data-transaction-id]');
    env.click(rowAfter.querySelector('.app-cell-title'));
    expect(env.$('#bulk-delete-button').disabled).toBe(false);
    env.click(env.$('#add-transaction-button'));
    await env.waitFor(() => env.$('#transaction-edit-modal'), { label: 'add modal' });
    env.change(env.$('#edit-occurred-on'), '2026-03-05');
    env.change(env.$('#edit-title'), 'Newest');
    env.change(env.$('#edit-amount'), '1.00');
    env.click(env.$('#edit-submit'));
    await env.waitFor(() => env.$('#transaction-edit-modal') === null, { label: 'add closed' });
    await env.waitFor(() => env.$('#bulk-delete-button').disabled, {
      label: 'add cleared selection',
    });
    await env.waitFor(() => env.$$('tr[data-transaction-id]').length === 50, {
      label: 'add reset page to 1',
    });

    // Single delete clears the anchor even when the anchor row remains visible.
    const rows = env.$$('tr[data-transaction-id]');
    const anchorId = rows[0].getAttribute('data-transaction-id');
    const deleteId = rows[1].getAttribute('data-transaction-id');
    env.click(rowEl(env, anchorId).querySelector('.app-cell-title'));
    env.click(rowEl(env, deleteId).querySelector('[data-action="delete-transaction"]'));
    await env.waitFor(() => env.$('#delete-confirm-button'), { label: 'delete modal' });
    env.click(env.$('#delete-confirm-button'));
    await env.waitFor(() => rowEl(env, deleteId) === null, { label: 'row deleted' });
    const clickedAfterDelete = rows[3].getAttribute('data-transaction-id');
    shiftClick(env, rowEl(env, clickedAfterDelete).querySelector('.app-cell-title'));
    // Anchor was cleared by delete, so this is a plain toggle, not a range.
    expect(selectedIds(env).sort()).toEqual([anchorId, clickedAfterDelete].sort());

    // Bulk delete clears selection and anchor.
    env.check(rowCheckbox(env, clickedAfterDelete), true);
    env.check(rowCheckbox(env, rows[4].getAttribute('data-transaction-id')), true);
    env.click(env.$('#bulk-delete-button'));
    await env.waitFor(() => env.$('#delete-confirm-button'), { label: 'bulk delete modal' });
    env.click(env.$('#delete-confirm-button'));
    await env.waitFor(() => rowEl(env, rows[4].getAttribute('data-transaction-id')) === null, {
      label: 'bulk deleted rows',
    });
    expect(env.$('#bulk-delete-button').disabled).toBe(true);
    const remaining = env.$('tr[data-transaction-id]');
    shiftClick(env, remaining.querySelector('.app-cell-title'));
    expect(selectedIds(env)).toEqual([remaining.getAttribute('data-transaction-id')]);
  });
});

describe('050 amount colours and report presentation', () => {
  function amountCellClasses(env, id) {
    const cell = rowEl(env, id).querySelector('.app-cell-amount');
    return {
      danger: cell.classList.contains('text-danger'),
      success: cell.classList.contains('text-success'),
    };
  }

  test('transaction tables colour negative red, positive green and zero neutral', async () => {
    const db = openDatabase(':memory:');
    const neg = await seedTransaction(db, {
      occurredOn: '2026-03-05',
      title: 'Negative',
      amountMinor: -4210,
    });
    const pos = await seedTransaction(db, {
      occurredOn: '2026-03-04',
      title: 'Positive',
      amountMinor: 5000,
    });
    const zero = await seedTransaction(db, {
      occurredOn: '2026-03-03',
      title: 'Zero',
      amountMinor: 0,
    });
    const env = await createEnv({ hash: '#/transactions', db });
    await env.waitFor(() => rowEl(env, neg) && rowEl(env, pos) && rowEl(env, zero), {
      label: 'transactions rows',
    });
    expect(amountCellClasses(env, neg)).toEqual({ danger: true, success: false });
    expect(amountCellClasses(env, pos)).toEqual({ danger: false, success: true });
    expect(amountCellClasses(env, zero)).toEqual({ danger: false, success: false });

    const reportEnv = await createEnv({ hash: '#/reports/2026/03', db });
    await reportEnv.waitFor(
      () =>
        reportEnv.$('#monthly-transactions-card tr[data-transaction-id="' + neg + '"]') &&
        reportEnv.$('#monthly-transactions-card tr[data-transaction-id="' + pos + '"]') &&
        reportEnv.$('#monthly-transactions-card tr[data-transaction-id="' + zero + '"]'),
      { label: 'monthly rows' }
    );
    expect(amountCellClasses(reportEnv, neg)).toEqual({ danger: true, success: false });
    expect(amountCellClasses(reportEnv, pos)).toEqual({ danger: false, success: true });
    expect(amountCellClasses(reportEnv, zero)).toEqual({ danger: false, success: false });
  });

  test('totals cards colour expenses red, income green and net by sign; CSS expense icon mirrors income', async () => {
    const db = openDatabase(':memory:');
    await seedTransaction(db, {
      occurredOn: '2026-03-05',
      title: 'Expense',
      amountMinor: -4210,
    });
    const income = await seedTransaction(db, {
      occurredOn: '2026-03-04',
      title: 'Income',
      amountMinor: 1000,
    });
    const env = await createEnv({ hash: '#/reports/2026/03', db });
    await env.waitFor(() => env.$('.stat-card[data-stat="net"] .display-6'), { label: 'totals' });
    expect(env.$('.stat-card[data-stat="expense"] .display-6').classList.contains('text-danger')).toBe(true);
    expect(env.$('.stat-card[data-stat="income"] .display-6').classList.contains('text-success')).toBe(true);
    expect(env.$('.stat-card[data-stat="net"] .display-6').classList.contains('text-danger')).toBe(true);
    expect(env.$('.stat-card[data-stat="expense"] .stat-icon--expense')).toBeTruthy();
    expect(env.$('.stat-card[data-stat="income"] .stat-icon--income')).toBeTruthy();

    const css = fs.readFileSync(path.join(ROOT, 'src/client/css/app.css'), 'utf8');
    const expenseRule = /\.stat-icon--expense\s*\{([^}]*)\}/.exec(css);
    const incomeRule = /\.stat-icon--income\s*\{([^}]*)\}/.exec(css);
    expect(expenseRule).toBeTruthy();
    expect(expenseRule[1]).toContain('background-color: var(--buu-danger-soft)');
    expect(expenseRule[1]).toContain('color: var(--buu-danger)');
    expect(incomeRule).toBeTruthy();
    expect(incomeRule[1]).toContain('background-color: var(--buu-success-soft)');
    expect(incomeRule[1]).toContain('color: var(--buu-success)');

    // Editing the income flips net sign and syncTotals updates the class in place.
    const netNode = env.$('.stat-card[data-stat="net"] .display-6');
    const row = env.$('#monthly-transactions-card tr[data-transaction-id="' + income + '"]');
    env.click(row.querySelector('[data-action="edit-transaction"]'));
    await env.waitFor(() => env.$('#transaction-edit-modal'), { label: 'edit modal' });
    env.change(env.$('#edit-amount'), '50.00');
    env.click(env.$('#edit-submit'));
    await env.waitFor(() => env.$('#transaction-edit-modal') === null, { label: 'edit closed' });
    await env.waitFor(
      () => netNode.classList.contains('text-success') && !netNode.classList.contains('text-danger'),
      { label: 'net class updated to positive' }
    );
    expect(env.$('.stat-card[data-stat="net"] .display-6')).toBe(netNode);
    expect(netNode.textContent).toContain('+$7.90');

    const zeroDb = openDatabase(':memory:');
    await seedTransaction(zeroDb, { occurredOn: '2026-03-05', title: 'Out', amountMinor: -1000 });
    await seedTransaction(zeroDb, { occurredOn: '2026-03-04', title: 'In', amountMinor: 1000 });
    const zeroEnv = await createEnv({ hash: '#/reports/2026', db: zeroDb });
    await zeroEnv.waitFor(() => zeroEnv.$('.stat-card[data-stat="net"] .display-6'), {
      label: 'zero net totals',
    });
    const zeroNet = zeroEnv.$('.stat-card[data-stat="net"] .display-6');
    expect(zeroNet.classList.contains('text-success')).toBe(false);
    expect(zeroNet.classList.contains('text-danger')).toBe(false);
  });

  test('yearly overview month tables colour non-empty cells by sign and keep empty cells muted', async () => {
    const db = openDatabase(':memory:');
    // March: expense -100, income 50 -> net -50 (red).
    await seedTransaction(db, { occurredOn: '2026-03-05', title: 'Mar out', amountMinor: -10000 });
    await seedTransaction(db, { occurredOn: '2026-03-06', title: 'Mar in', amountMinor: 5000 });
    // April: income only -> net +20 (green).
    await seedTransaction(db, { occurredOn: '2026-04-05', title: 'Apr in', amountMinor: 2000 });
    // May: offsetting -> net 0 (neutral).
    await seedTransaction(db, { occurredOn: '2026-05-05', title: 'May out', amountMinor: -1000 });
    await seedTransaction(db, { occurredOn: '2026-05-06', title: 'May in', amountMinor: 1000 });

    const env = await createEnv({ hash: '#/reports/2026', db });
    await env.waitFor(() => env.$('table.app-month-table'), { label: 'desktop month table' });
    const cell = (metric, month) => env.$('tr[data-metric="' + metric + '"] td[data-month="' + month + '"]');
    expect(cell('expense', '3').classList.contains('text-danger')).toBe(true);
    expect(cell('income', '3').classList.contains('text-success')).toBe(true);
    expect(cell('net', '3').classList.contains('text-danger')).toBe(true);
    expect(cell('expense', '4').classList.contains('text-danger')).toBe(true);
    expect(cell('income', '4').classList.contains('text-success')).toBe(true);
    expect(cell('net', '4').classList.contains('text-success')).toBe(true);
    expect(cell('net', '5').classList.contains('text-success')).toBe(false);
    expect(cell('net', '5').classList.contains('text-danger')).toBe(false);
    expect(cell('expense', '2').classList.contains('text-body-tertiary')).toBe(true);
    expect(cell('expense', '2').classList.contains('text-danger')).toBe(false);
    expect(cell('income', '2').classList.contains('text-success')).toBe(false);
    expect(cell('net', '2').classList.contains('text-body-tertiary')).toBe(true);
    expect(cell('net', '2').classList.contains('text-danger')).toBe(false);
    expect(cell('net', '2').classList.contains('text-success')).toBe(false);

    const narrowEnv = await createEnv({ width: 390, hash: '#/reports/2026', db });
    await narrowEnv.waitFor(() => narrowEnv.$('table.app-month-rows-table'), {
      label: 'narrow month rows table',
    });
    const rowCells = (month) => {
      const row = narrowEnv.$('tr[data-month-row="' + month + '"]');
      return Array.from(row.querySelectorAll('td[data-month="' + month + '"]'));
    };
    const mar = rowCells(3);
    expect(mar[0].classList.contains('text-danger')).toBe(true);
    expect(mar[1].classList.contains('text-success')).toBe(true);
    expect(mar[2].classList.contains('text-danger')).toBe(true);
    const apr = rowCells(4);
    expect(apr[0].classList.contains('text-danger')).toBe(true);
    expect(apr[1].classList.contains('text-success')).toBe(true);
    expect(apr[2].classList.contains('text-success')).toBe(true);
    const may = rowCells(5);
    expect(may[2].classList.contains('text-success')).toBe(false);
    expect(may[2].classList.contains('text-danger')).toBe(false);
    const feb = rowCells(2);
    for (const td of feb) {
      expect(td.classList.contains('text-body-tertiary')).toBe(true);
      expect(td.classList.contains('text-danger')).toBe(false);
      expect(td.classList.contains('text-success')).toBe(false);
    }
  });

  test('existing export/bulk controls remain in their required header toolbar', async () => {
    const db = openDatabase(':memory:');
    await seedTransaction(db, { occurredOn: '2026-03-01', title: 'Seed', amountMinor: -1000 });
    const env = await createEnv({ hash: '#/transactions', db });
    await waitPage(env);
    const toolsToolbar = env.$('#transactions-tools-card .app-toolbar');
    expect(toolsToolbar.querySelector('#export-csv-button')).toBeNull();
    const allToolbar = env.$('#add-transaction-button').closest('.app-toolbar');
    const exportButton = allToolbar.querySelector('#export-csv-button');
    expect(exportButton).toBeTruthy();
    expect(exportButton.className).toBe('btn btn-sm btn-outline-secondary');
    expect(exportButton.textContent.trim()).toBe('Export CSV');
    expect(Array.from(allToolbar.querySelectorAll('button')).map((b) => b.id)).toEqual([
      'bulk-tag-button',
      'bulk-delete-button',
      'export-csv-button',
      'add-transaction-button',
    ]);
  });
});
