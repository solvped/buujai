import { describe, expect, test } from 'bun:test';
import fs from 'node:fs';
import path from 'node:path';
import { openDatabase } from '../../src/server/db/index.js';
import { createEnv, sleep } from './env.js';
import {
  FIXTURE_PASSWORD,
  assignTag,
  clientCrypto,
  seedPasskeyUser,
  seedRedactionRule,
  seedRule,
  seedTag,
  seedTransaction,
  storeFor,
} from './fixtures.js';
import { ensureFixtureVault } from './crypto-fixtures.js';
import { useTestClock } from '../helpers/clock.js';

useTestClock();

const ROOT = path.resolve(import.meta.dir, '../..');

function toastTexts(env) {
  return env.$$('.toast-body').map((el) => el.textContent.trim());
}

function backupFileObject(overrides = {}) {
  return Object.assign(
    {
      format: 'buujai-backup',
      version: 1,
      exportedAt: '2026-12-29T10:00:00.000Z',
      tags: [
        { id: 'tag-food', name: 'Food', color: '#198754' },
        { id: 'tag-drink', name: 'Drink', color: '#0d6efd' },
      ],
      tagRules: [
        {
          tagId: 'tag-food',
          match: 'contains',
          pattern: 'coffee',
          flags: null,
          caseSensitive: false,
          priority: 100,
          enabled: true,
        },
      ],
      redactionRules: [
        {
          position: 0,
          match: 'word',
          pattern: 'Acme',
          caseSensitive: false,
          flags: null,
          replacement: '[redacted]',
        },
      ],
      transactions: [
        {
          occurredOn: '2026-03-01',
          title: 'Coffee Shop',
          amountMinor: -4210,
          comment: '  weekly\r\ncoffee  ',
          tags: ['tag-food'],
        },
      ],
    },
    overrides
  );
}

async function selectBackupFile(env, content, filename = 'backup.json') {
  const input = await env.waitFor(() => env.$('#backup-import-file'), {
    label: 'backup import file input',
  });
  const file = new env.window.File([content], filename, { type: 'application/json' });
  Object.defineProperty(input, 'files', { value: [file], configurable: true });
  input.dispatchEvent(new env.window.Event('change', { bubbles: true }));
  return input;
}

function spyDownload(env) {
  const component = env.loader.load('components/data-transfer');
  const original = component.downloadFile;
  const calls = [];
  component.downloadFile = function (opts) {
    calls.push(opts);
    return { filename: opts.filename, text: opts.text };
  };
  return {
    calls,
    restore() {
      component.downloadFile = original;
    },
  };
}

async function openBackupModal(env) {
  await env.waitFor(() => env.$('#import-backup-button'), { label: 'import backup button' });
  env.click(env.$('#import-backup-button'));
  return env.waitFor(() => env.$('#backup-import-modal'), { label: 'backup import modal' });
}

async function openExportConfirm(env, triggerSelector = '#export-csv-button') {
  await env.waitFor(() => env.$(triggerSelector), { label: 'export button ' + triggerSelector });
  env.click(env.$(triggerSelector));
  return env.waitFor(() => env.$('#export-confirm-modal'), { label: 'export confirm modal' });
}

async function confirmExportWithPassword(env, password = FIXTURE_PASSWORD) {
  const modal = env.$('#export-confirm-modal');
  const input = modal.querySelector('#export-password');
  env.type(input, password);
  const submit = modal.querySelector('#export-confirm-submit');
  await env.waitFor(() => !submit.disabled, { label: 'export submit enabled' });
  env.click(submit);
  await env.waitFor(() => env.$('#export-confirm-modal') === null, {
    label: 'export confirm modal closed',
  });
}

describe('043 Transactions CSV export', () => {
  test('filters card sits above All transactions and export lives in the All transactions header', async () => {
    const env = await createEnv({ hash: '#/transactions' });
    await env.waitFor(() => env.$('#transactions-tools-card'), { label: 'transactions tools card' });
    const toolsCard = env.$('#transactions-tools-card');
    const allCard = env.$('#bulk-tag-button').closest('.app-card');
    expect(allCard).toBeTruthy();
    expect(
      toolsCard.compareDocumentPosition(allCard) & Node.DOCUMENT_POSITION_FOLLOWING
    ).toBeTruthy();
    expect(toolsCard.classList.contains('app-card')).toBe(true);
    expect(toolsCard.classList.contains('app-filter-card')).toBe(true);
    const context = toolsCard.querySelector('.app-filter-context');
    expect(context).toBeTruthy();
    expect(context.textContent.trim()).toBe('Filters');
    expect(toolsCard.querySelector('.app-card-title')).toBeNull();
    expect(toolsCard.textContent).not.toContain('Export all transactions as CSV');
    expect(toolsCard.querySelector('p')).toBeNull();
    const toolsToolbar = toolsCard.querySelector('.app-toolbar');
    expect(toolsToolbar).toBeTruthy();
    expect(context.compareDocumentPosition(toolsToolbar) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(toolsToolbar.querySelector('#transactions-search')).toBeTruthy();
    expect(toolsToolbar.querySelector('#export-csv-button')).toBeNull();
    expect(toolsCard.querySelector('#export-csv-button')).toBeNull();

    const allToolbar = allCard.querySelector('.app-card-head .app-toolbar');
    expect(Array.from(allToolbar.querySelectorAll('button')).map((b) => b.id)).toEqual([
      'bulk-tag-button',
      'bulk-delete-button',
      'export-csv-button',
      'add-transaction-button',
    ]);
    const exportButton = allToolbar.querySelector('#export-csv-button');
    expect(exportButton).toBeTruthy();
    expect(exportButton.textContent.trim()).toBe('Export CSV');
    expect(exportButton.className).toBe('btn btn-sm btn-outline-secondary');
  });

  test('CSV export confirms with password, supports cancel/X/Escape and wrong-password errors, and downloads all transactions', async () => {
    const db = openDatabase(':memory:');
    const food = await seedTag(db, 'Food', '#198754');
    const tx1 = await seedTransaction(db, {
      occurredOn: '2026-03-01',
      title: 'Coffee, "morning"',
      amountMinor: -4210,
      comment: 'line1\nline2',
      createdAt: '2026-03-01T10:00:00.000Z',
    });
    await assignTag(db, tx1, food, 'manual');
    await seedTransaction(db, {
      occurredOn: '2026-03-02',
      title: 'Lunch',
      amountMinor: -1500,
      createdAt: '2026-03-02T10:00:00.000Z',
    });
    const env = await createEnv({ hash: '#/transactions?year=1999', db });
    await env.waitFor(() => env.$('#export-csv-button'), { label: 'export csv button' });
    // Filter matches no rows, but the export still includes every transaction.
    expect(env.$$('tr[data-transaction-id]').length).toBe(0);

    const spy = spyDownload(env);
    try {
      const fetchesBefore = env.fetchLog.length;
      let modal = await openExportConfirm(env);
      expect(modal.querySelector('.modal-title').textContent.trim()).toBe('Export transactions CSV');
      expect(modal.textContent).toContain(
        'This downloads a plaintext CSV file of all transactions. Keep it somewhere safe.'
      );
      expect(modal.textContent).not.toContain('Confirm your password to export.');
      expect(modal.querySelectorAll('.form-text').length).toBe(0);
      expect(modal.querySelector('#export-confirm-password')).toBeNull();
      const form = modal.querySelector('#export-confirm-form');
      expect(form).toBeTruthy();
      expect(form.tagName).toBe('FORM');
      expect(form.hasAttribute('novalidate')).toBe(true);
      expect(form.contains(modal.querySelector('.modal-body'))).toBe(true);
      expect(form.contains(modal.querySelector('.modal-footer'))).toBe(true);
      const username = form.querySelector('#export-username');
      expect(username).toBeTruthy();
      expect(username.getAttribute('name')).toBe('username');
      expect(username.getAttribute('type')).toBe('email');
      expect(username.getAttribute('autocomplete')).toBe('username');
      expect(username.value).toBe(env.email);
      expect(username.hasAttribute('readonly')).toBe(true);
      expect(username.getAttribute('tabindex')).toBe('-1');
      expect(username.getAttribute('aria-hidden')).toBe('true');
      expect(username.classList.contains('visually-hidden')).toBe(true);
      expect(modal.querySelector('label[for="export-password"]').textContent.trim()).toBe(
        'Confirm your password'
      );
      const passwordInput = modal.querySelector('#export-password');
      expect(passwordInput).toBeTruthy();
      expect(passwordInput.getAttribute('name')).toBe('password');
      expect(passwordInput.getAttribute('type')).toBe('password');
      expect(passwordInput.getAttribute('autocomplete')).toBe('current-password');
      expect(passwordInput.hasAttribute('data-autofocus')).toBe(true);
      expect(form.contains(passwordInput)).toBe(true);
      expect(env.document.activeElement).toBe(passwordInput);
      const submit = modal.querySelector('#export-confirm-submit');
      expect(submit.disabled).toBe(true);
      expect(submit.getAttribute('type')).toBe('submit');
      expect(form.contains(submit)).toBe(true);
      expect(submit.textContent.trim()).toBe('Export');
      expect(modal.querySelector('#export-confirm-error').classList.contains('d-none')).toBe(true);
      env.click(modal.querySelector('#export-confirm-cancel'));
      await env.waitFor(() => env.$('#export-confirm-modal') === null, { label: 'cancel closed' });
      expect(spy.calls).toHaveLength(0);
      expect(env.fetchLog.length).toBe(fetchesBefore);
      expect(toastTexts(env)).not.toContain('Exported 2 transactions');

      modal = await openExportConfirm(env);
      env.click(modal.querySelector('.btn-close'));
      await env.waitFor(() => env.$('#export-confirm-modal') === null, { label: 'X closed' });
      expect(spy.calls).toHaveLength(0);
      expect(env.fetchLog.length).toBe(fetchesBefore);

      modal = await openExportConfirm(env);
      env.document.dispatchEvent(
        new env.window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true })
      );
      await env.waitFor(() => env.$('#export-confirm-modal') === null, { label: 'Escape closed' });
      expect(spy.calls).toHaveLength(0);
      expect(env.fetchLog.length).toBe(fetchesBefore);

      // Wrong password shows the inline error and keeps the modal open.
      modal = await openExportConfirm(env);
      env.type(modal.querySelector('#export-password'), 'definitely-wrong');
      expect(modal.querySelector('#export-confirm-submit').disabled).toBe(false);
      env.click(modal.querySelector('#export-confirm-submit'));
      await env.waitFor(
        () => env.$('#export-confirm-error').textContent.includes('Incorrect password'),
        { label: 'wrong password error' }
      );
      expect(env.$('#export-confirm-modal')).toBeTruthy();
      expect(env.$('#export-confirm-error').classList.contains('d-none')).toBe(false);
      expect(env.$('#export-confirm-submit').disabled).toBe(false);
      expect(env.$('#export-confirm-submit').textContent.trim()).toBe('Export');
      expect(env.$('#export-confirm-cancel').disabled).toBe(false);
      expect(env.$('#export-confirm-modal .btn-close').disabled).toBe(false);
      expect(spy.calls).toHaveLength(0);

      // Correct password verifies, closes the modal and downloads.
      env.type(env.$('#export-password'), FIXTURE_PASSWORD);
      env.click(env.$('#export-confirm-submit'));
      await env.waitFor(() => env.$('#export-confirm-modal') === null, {
        label: 'correct password closed modal',
      });
      const newCalls = env.fetchLog.slice(fetchesBefore);
      expect(newCalls).toHaveLength(2);
      expect(newCalls.every((f) => f.method === 'POST' && f.url === '/api/session/verify')).toBe(true);
      expect(JSON.parse(newCalls[1].body)).toEqual({ password: FIXTURE_PASSWORD });
      expect(spy.calls).toHaveLength(1);
      const call = spy.calls[0];
      expect(call.filename).toMatch(/^buujai-transactions-\d{4}-\d{2}-\d{2}\.csv$/);
      expect(call.mime).toBe('text/csv;charset=utf-8');
      expect(call.text).toBe(
        'date,title,amount,comment,tags\r\n' +
          '2026-03-01,"Coffee, ""morning""",-42.10,"line1\nline2",Food\r\n' +
          '2026-03-02,Lunch,-15.00,,\r\n'
      );
      expect(toastTexts(env)).toContain('Exported 2 transactions');
    } finally {
      spy.restore();
    }
  });

  test('empty store exports header-only CSV and Exported 0 transactions toast after confirmation', async () => {
    const env = await createEnv({ hash: '#/transactions' });
    await env.waitFor(() => env.$('#export-csv-button'), { label: 'export csv button' });
    const spy = spyDownload(env);
    try {
      await openExportConfirm(env);
      await confirmExportWithPassword(env);
      expect(spy.calls).toHaveLength(1);
      expect(spy.calls[0].text).toBe('date,title,amount,comment,tags\r\n');
      expect(toastTexts(env)).toContain('Exported 0 transactions');
    } finally {
      spy.restore();
    }
  });
});

describe('043 Settings backup card and export', () => {
  test('data-card sits before danger zone in Account with backup buttons only', async () => {
    const env = await createEnv({ hash: '#/settings' });
    await env.waitFor(() => env.$('#data-card'), { label: 'data card' });
    expect(Array.from(env.$('#settings-view').children).map((el) => el.id)).toEqual([
      'settings-alert',
      'settings-layout',
      'settings-modals',
    ]);
    const accountOrder = Array.from(
      env.$('#settings-section-account').querySelectorAll(':scope > .app-card')
    ).map((el) => el.id);
    expect(accountOrder).toEqual([
      'account-details-card',
      'account-settings-card',
      'appearance-card',
      'storage-card',
      'data-card',
      'danger-zone-card',
    ]);
    const securityOrder = Array.from(
      env.$('#settings-section-security').querySelectorAll(':scope > .app-card')
    ).map((el) => el.id);
    expect(securityOrder).toEqual(['sessions-card', 'trusted-devices-card', 'passkeys-card', 'password-card']);
    const card = env.$('#data-card');
    expect(card.querySelector('.app-card-title').textContent.trim()).toBe('Backup');
    expect(card.textContent.replace(/\s+/g, ' ')).toContain(
      'Export a full backup of your transactions, tags, tagging rules and redaction rules. Export files are not encrypted and are saved on this device. Import files are read in your browser only.'
    );
    const exportButton = card.querySelector('#export-backup-button');
    const importButton = card.querySelector('#import-backup-button');
    expect(exportButton.textContent.trim()).toBe('Export backup');
    expect(exportButton.className).toContain('btn-outline-secondary');
    expect(importButton.textContent.trim()).toBe('Import backup');
    expect(importButton.className).toContain('btn-primary');
    expect(card.querySelector('#export-csv-button')).toBeNull();
    expect(card.querySelector('#import-csv-button')).toBeNull();
    expect(card.textContent.toLowerCase()).not.toContain('csv');

    const danger = env.$('#danger-zone-card');
    const dangerButtons = Array.from(danger.querySelectorAll('button')).map((b) => b.id);
    expect(dangerButtons).toEqual(['delete-data-button', 'delete-account-button']);
  });

  test('Export backup confirms via shared modal, rejects wrong password and downloads all four data sets', async () => {
    const db = openDatabase(':memory:');
    const tagFood = await seedTag(db, 'Food', '#198754');
    await seedTag(db, 'Unused', '#6c757d');
    const tx = await seedTransaction(db, {
      occurredOn: '2026-03-01',
      title: 'Coffee Shop',
      amountMinor: -4210,
      comment: 'a note',
    });
    await assignTag(db, tx, tagFood, 'manual');
    await seedRule(db, { tagId: tagFood, pattern: 'coffee' });
    await seedRedactionRule(db, { position: 0, match: 'word', pattern: 'Acme', replacement: '[redacted]' });
    const env = await createEnv({ hash: '#/settings', db });
    await env.waitFor(() => env.$('#export-backup-button'), { label: 'export backup button' });
    await env.waitFor(() => env.$('#change-password-form'), { label: 'change-password form context' });
    expect(env.$('#new-password')).toBeTruthy();
    const spy = spyDownload(env);
    try {
      const fetchesBefore = env.fetchLog.length;
      let modal = await openExportConfirm(env, '#export-backup-button');
      expect(modal.querySelector('.modal-title').textContent.trim()).toBe('Export backup');
      expect(modal.textContent).toContain(
        'This downloads a plaintext JSON backup of your transactions, tags, tagging rules and redaction rules. Keep it somewhere safe.'
      );
      expect(modal.querySelector('label[for="export-password"]').textContent.trim()).toBe(
        'Confirm your password'
      );
      expect(modal.querySelectorAll('.form-text').length).toBe(0);
      expect(modal.querySelector('#export-confirm-password')).toBeNull();
      const form = modal.querySelector('#export-confirm-form');
      expect(form).toBeTruthy();
      expect(form.tagName).toBe('FORM');
      expect(form.hasAttribute('novalidate')).toBe(true);
      expect(env.$('#change-password-form')).toBeTruthy();
      expect(env.$('#change-password-form')).not.toBe(form);
      expect(env.$('#change-password-form').contains(modal)).toBe(false);
      expect(env.$('#change-password-form').contains(form)).toBe(false);
      const username = form.querySelector('#export-username');
      expect(username).toBeTruthy();
      expect(username.getAttribute('name')).toBe('username');
      expect(username.getAttribute('autocomplete')).toBe('username');
      expect(username.value).toBe(env.email);
      expect(username.hasAttribute('readonly')).toBe(true);
      expect(username.getAttribute('tabindex')).toBe('-1');
      expect(username.getAttribute('aria-hidden')).toBe('true');
      expect(username.classList.contains('visually-hidden')).toBe(true);
      const passwordInput = modal.querySelector('#export-password');
      expect(passwordInput).toBeTruthy();
      expect(passwordInput.getAttribute('name')).toBe('password');
      expect(passwordInput.getAttribute('autocomplete')).toBe('current-password');
      expect(passwordInput.hasAttribute('data-autofocus')).toBe(true);
      expect(env.document.activeElement).toBe(passwordInput);
      const submit = modal.querySelector('#export-confirm-submit');
      expect(submit.disabled).toBe(true);
      expect(submit.getAttribute('type')).toBe('submit');
      expect(form.contains(submit)).toBe(true);
      // Cancel downloads nothing.
      env.click(modal.querySelector('#export-confirm-cancel'));
      await env.waitFor(() => env.$('#export-confirm-modal') === null, { label: 'backup cancel closed' });
      expect(spy.calls).toHaveLength(0);
      expect(env.fetchLog.length).toBe(fetchesBefore);

      // Wrong password downloads nothing and keeps the modal open.
      modal = await openExportConfirm(env, '#export-backup-button');
      env.type(modal.querySelector('#export-password'), 'not-my-password');
      env.click(modal.querySelector('#export-confirm-submit'));
      await env.waitFor(
        () => env.$('#export-confirm-error').textContent.includes('Incorrect password'),
        { label: 'backup wrong password error' }
      );
      expect(env.$('#export-confirm-modal')).toBeTruthy();
      expect(spy.calls).toHaveLength(0);

      // Correct password verifies and downloads via form submit (preventDefault path).
      env.type(env.$('#export-password'), FIXTURE_PASSWORD);
      const exportForm = env.$('#export-confirm-form');
      const submitEvent = new env.window.Event('submit', { bubbles: true, cancelable: true });
      exportForm.dispatchEvent(submitEvent);
      await env.waitFor(() => env.$('#export-confirm-modal') === null, {
        label: 'backup confirm closed',
      });
      const calls = env.fetchLog.slice(fetchesBefore);
      expect(calls).toHaveLength(2);
      expect(calls.every((f) => f.method === 'POST' && f.url === '/api/session/verify')).toBe(true);
      expect(spy.calls).toHaveLength(1);
      const call = spy.calls[0];
      expect(call.filename).toMatch(/^buujai-backup-\d{4}-\d{2}-\d{2}\.json$/);
      expect(call.mime).toBe('application/json');
      const parsed = JSON.parse(call.text);
      expect(parsed.format).toBe('buujai-backup');
      expect(parsed.version).toBe(1);
      expect(parsed.tags).toHaveLength(2);
      expect(parsed.tagRules).toHaveLength(1);
      expect(parsed.tagRules[0].pattern).toBe('coffee');
      expect(parsed.redactionRules).toHaveLength(1);
      expect(parsed.redactionRules[0].replacement).toBe('[redacted]');
      expect(parsed.transactions).toHaveLength(1);
      expect(parsed.transactions[0].comment).toBe('a note');
      expect(parsed.transactions[0].tags).toEqual([tagFood]);
      expect(toastTexts(env)).toContain('Backup exported');
    } finally {
      spy.restore();
    }
  });
});

describe('043 Settings backup import modal', () => {
  test('opens with file focused, confirm disabled, and cancel/X/Escape close without writes or requests', async () => {
    const env = await createEnv({ hash: '#/settings' });
    await env.waitFor(() => env.$('#import-backup-button'), { label: 'import backup button' });
    const fetchesBefore = env.fetchLog.length;

    let modalEl = await openBackupModal(env);
    expect(modalEl.querySelector('.modal-title').textContent.trim()).toBe('Import backup');
    const file = modalEl.querySelector('#backup-import-file');
    expect(file.getAttribute('accept')).toBe('.json,application/json');
    expect(file.hasAttribute('data-autofocus')).toBe(true);
    expect(env.document.activeElement).toBe(file);
    const confirm = modalEl.querySelector('#backup-import-confirm');
    expect(confirm.disabled).toBe(true);
    expect(confirm.textContent.trim()).toBe('Import backup');
    const dialog = modalEl.querySelector('.modal-dialog');
    expect(dialog.className).toContain('modal-dialog-centered');
    expect(dialog.className).toContain('modal-dialog-scrollable');
    expect(dialog.className).toContain('modal-fullscreen-sm-down');
    expect(dialog.className).toContain('app-modal-wide');
    // Import needs no password or passkey confirmation.
    expect(env.$('#export-confirm-modal')).toBeNull();
    expect(env.$('#export-confirm-form')).toBeNull();
    expect(env.$('#export-username')).toBeNull();
    expect(env.$('#export-password')).toBeNull();
    expect(env.$('#export-confirm-password')).toBeNull();
    expect(env.$$('#backup-import-modal')).toHaveLength(1);

    env.click(modalEl.querySelector('#backup-import-cancel'));
    await env.waitFor(() => env.$('#backup-import-modal') === null, { label: 'cancel closed modal' });

    modalEl = await openBackupModal(env);
    env.click(modalEl.querySelector('.btn-close'));
    await env.waitFor(() => env.$('#backup-import-modal') === null, { label: 'X closed modal' });

    modalEl = await openBackupModal(env);
    env.document.dispatchEvent(new env.window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    await env.waitFor(() => env.$('#backup-import-modal') === null, { label: 'Escape closed modal' });

    expect(env.fetchLog.length).toBe(fetchesBefore);
    expect(env.fetchLog.some((f) => f.url === '/api/session/verify')).toBe(false);
    expect(storeFor(env).count()).toBe(0);
    expect(toastTexts(env)).not.toContain('Backup imported');
  });

  test('valid backup previews summary and rows, imports in one batch and data appears on views', async () => {
    const db = openDatabase(':memory:');
    const env = await createEnv({ hash: '#/settings', db });
    await env.waitFor(() => env.$('#import-backup-button'), { label: 'import backup button' });
    const modalEl = await openBackupModal(env);
    await selectBackupFile(env, JSON.stringify(backupFileObject(), null, 2), 'my-backup.json');
    await env.waitFor(() => !env.$('#backup-import-confirm').disabled, {
      label: 'backup preview ready',
    });

    expect(env.$('#backup-import-summary-transactions').textContent.trim()).toBe(
      'Transactions to import: 1'
    );
    expect(env.$('#backup-import-summary-tags').textContent.trim()).toBe(
      'New tags: 2 (0 reused)'
    );
    expect(env.$('#backup-import-summary-tag-rules').textContent.trim()).toBe(
      'New tagging rules: 1 (0 duplicates skipped)'
    );
    expect(env.$('#backup-import-summary-redaction-rules').textContent.trim()).toBe(
      'New redaction rules: 1 (0 duplicates skipped)'
    );
    const previewTable = env.$('#backup-import-preview-table');
    expect(previewTable.classList.contains('table-responsive')).toBe(true);
    const previewRows = previewTable.querySelectorAll('tbody tr');
    expect(previewRows).toHaveLength(1);
    expect(previewRows[0].textContent).toContain('Coffee Shop');
    expect(env.$('#backup-import-confirm').textContent.trim()).toBe('Import backup');
    expect(env.$('#backup-import-confirm').disabled).toBe(false);

    const store = storeFor(env);
    const originals = {
      tags: store.getAll('tag').map((t) => ({ ...t })),
      transactions: store.getAll('transaction').map((t) => ({ ...t })),
      rules: store.getAll('tag_rule').map((r) => ({ ...r })),
    };
    const fetchBefore = env.fetchLog.length;
    env.click(env.$('#backup-import-confirm'));
    await env.waitFor(() => env.$('#backup-import-modal') === null, { label: 'modal closed after import' });
    await env.waitFor(() => toastTexts(env).includes('Backup imported'), { label: 'imported toast' });

    // No existing records mutated; new records came from a single applyBatch flow.
    expect(store.getAll('tag').map((t) => t.name).sort()).toEqual(['Drink', 'Food']);
    expect(store.getAll('tag').find((t) => t.name === 'Food').color).toBe('#198754');
    const transactions = store.getAll('transaction');
    expect(transactions).toHaveLength(1);
    expect(transactions[0].title).toBe('Coffee Shop');
    expect(transactions[0].comment).toBe('weekly\ncoffee');
    expect(transactions[0].currency).toBe('CAD');
    expect(transactions[0].source).toBe('manual');
    expect(transactions[0].tags).toHaveLength(1);
    expect(transactions[0].tags[0].source).toBe('manual');
    expect(store.getAll('tag_rule')).toHaveLength(1);
    expect(store.getAll('tag_rule')[0].pattern).toBe('coffee');
    expect(store.getAll('redaction_rule')).toHaveLength(1);
    expect(store.getAll('redaction_rule')[0].position).toBe(0);
    expect(store.getAll('import_batch')).toHaveLength(1);
    expect(store.getAll('import_batch')[0].filename).toBe('my-backup.json');
    expect(store.getAll('import_batch')[0].options).toEqual({ format: 'buujai-backup', version: 1 });
    expect({ ...originals }).toEqual({ tags: [], transactions: [], rules: [] });

    const calls = env.fetchLog.slice(fetchBefore);
    expect(calls.length).toBeGreaterThan(0);
    expect(calls.every((f) => f.method === 'POST' && f.url === '/api/records/batch')).toBe(true);
    const requestDump = calls.map((f) => String(f.body)).join('\n');
    const dbDump = JSON.stringify(env.db.query('SELECT * FROM encrypted_records').all());
    for (const text of [
      'Coffee Shop',
      'weekly',
      'coffee',
      'Food',
      'Drink',
      'Acme',
      '[redacted]',
      'my-backup.json',
    ]) {
      expect(requestDump).not.toContain(text);
      expect(dbDump).not.toContain(text);
    }

    // Imported data appears on its normal views.
    await env.goto('#/transactions');
    await env.waitFor(() => env.$('#app').textContent.includes('Coffee Shop'), {
      label: 'transactions view shows imported title',
    });
    expect(env.$('#app').textContent).toContain('weekly');
    await env.goto('#/tags');
    await env.waitFor(() => env.$('tr[data-tag-id]'), { label: 'tags view' });
    expect(env.$('#app').textContent).toContain('Food');
    await env.goto('#/rules');
    await env.waitFor(() => env.$('tr[data-rule-id]'), { label: 'rules view' });
    expect(env.$('#app').textContent).toContain('coffee');
    await env.goto('#/redaction');
    await env.waitFor(() => env.$('tr[data-redaction-rule-id]'), { label: 'redaction view' });
    expect(env.$('#app').textContent).toContain('Acme');
    expect(env.$('#app').textContent).toContain('[redacted]');
  });

  test('importing the same backup twice adds transactions again but reuses tags and skips duplicate rules', async () => {
    const db = openDatabase(':memory:');
    const env = await createEnv({ hash: '#/settings', db });
    await env.waitFor(() => env.$('#import-backup-button'), { label: 'import backup button' });
    const content = JSON.stringify(backupFileObject(), null, 2);

    await openBackupModal(env);
    await selectBackupFile(env, content, 'backup.json');
    await env.waitFor(() => !env.$('#backup-import-confirm').disabled, { label: 'first preview' });
    env.click(env.$('#backup-import-confirm'));
    await env.waitFor(() => env.$('#backup-import-modal') === null, { label: 'first import closed' });
    await env.waitFor(() => toastTexts(env).includes('Backup imported'), { label: 'first toast' });

    await openBackupModal(env);
    await selectBackupFile(env, content, 'backup.json');
    await env.waitFor(
      () => env.$('#backup-import-summary-tags') && env.$('#backup-import-summary-tags').textContent.includes('0 (2 reused)'),
      { label: 'second preview counts' }
    );
    expect(env.$('#backup-import-summary-transactions').textContent.trim()).toBe(
      'Transactions to import: 1'
    );
    expect(env.$('#backup-import-summary-tags').textContent.trim()).toBe(
      'New tags: 0 (2 reused)'
    );
    expect(env.$('#backup-import-summary-tag-rules').textContent.trim()).toBe(
      'New tagging rules: 0 (1 duplicates skipped)'
    );
    expect(env.$('#backup-import-summary-redaction-rules').textContent.trim()).toBe(
      'New redaction rules: 0 (1 duplicates skipped)'
    );
    expect(env.$('#backup-import-confirm').disabled).toBe(false);
    env.click(env.$('#backup-import-confirm'));
    await env.waitFor(() => env.$('#backup-import-modal') === null, { label: 'second import closed' });
    await env.waitFor(() => env.$$('.toast-body').filter((el) => el.textContent.trim() === 'Backup imported').length >= 2, {
      label: 'second toast',
    });

    const store = storeFor(env);
    expect(store.getAll('transaction')).toHaveLength(2);
    expect(store.getAll('tag')).toHaveLength(2);
    expect(store.getAll('tag_rule')).toHaveLength(1);
    expect(store.getAll('redaction_rule')).toHaveLength(1);
    expect(store.getAll('import_batch')).toHaveLength(2);
  });

  test('invalid JSON, wrong version, malformed schema and oversized files show an error and no writes', async () => {
    const env = await createEnv({ hash: '#/settings' });
    await env.waitFor(() => env.$('#import-backup-button'), { label: 'import backup button' });
    const fetchesBefore = env.fetchLog.length;
    const cases = [
      ['not-json.json', '{bad json'],
      ['wrong-version.json', JSON.stringify({ ...backupFileObject(), version: 2 })],
      ['missing-fields.json', JSON.stringify({ format: 'buujai-backup', version: 1, tags: [] })],
      [
        'bad-tag-ref.json',
        JSON.stringify({
          ...backupFileObject(),
          transactions: [
            { occurredOn: '2026-03-01', title: 'X', amountMinor: -1, comment: '', tags: ['nope'] },
          ],
        }),
      ],
    ];
    for (const [filename, content] of cases) {
      await openBackupModal(env);
      await selectBackupFile(env, content, filename);
      await env.waitFor(
        () => env.$('#backup-import-error') && !env.$('#backup-import-error').classList.contains('d-none'),
        { label: 'error shown for ' + filename }
      );
      const errorText = env.$('#backup-import-error').textContent.trim();
      expect(errorText, filename).toContain('Invalid backup file');
      expect(env.$('#backup-import-confirm').disabled, filename).toBe(true);
      expect(env.$('#backup-import-confirm').textContent.trim(), filename).toBe('Import backup');
      expect(env.$('#backup-import-summary-transactions').textContent.trim(), filename).toBe('');
      expect(env.$('#backup-import-preview-table').innerHTML, filename).toBe('');
      env.click(env.$('#backup-import-cancel'));
      await env.waitFor(() => env.$('#backup-import-modal') === null, {
        label: 'modal closed after ' + filename,
      });
    }

    const util = env.loader.load('util/data-transfer');
    const originalMax = util.MAX_DATA_IMPORT_BYTES;
    util.MAX_DATA_IMPORT_BYTES = 40;
    try {
      await openBackupModal(env);
      await selectBackupFile(env, JSON.stringify(backupFileObject()), 'too-big.json');
      await env.waitFor(
        () => env.$('#backup-import-error') && !env.$('#backup-import-error').classList.contains('d-none'),
        { label: 'oversized error' }
      );
      expect(env.$('#backup-import-error').textContent).toContain('exceeds');
      expect(env.$('#backup-import-confirm').disabled).toBe(true);
      env.click(env.$('#backup-import-cancel'));
      await env.waitFor(() => env.$('#backup-import-modal') === null, { label: 'oversized closed' });
    } finally {
      util.MAX_DATA_IMPORT_BYTES = originalMax;
    }

    expect(env.fetchLog.length).toBe(fetchesBefore);
    expect(storeFor(env).count()).toBe(0);
    expect(toastTexts(env)).not.toContain('Backup imported');
  });

  test('a failed applyBatch keeps the modal open, shows an error and leaves no partial records', async () => {
    const env = await createEnv({ hash: '#/settings' });
    await env.waitFor(() => env.$('#import-backup-button'), { label: 'import backup button' });
    await openBackupModal(env);
    await selectBackupFile(env, JSON.stringify(backupFileObject()), 'backup.json');
    await env.waitFor(() => !env.$('#backup-import-confirm').disabled, { label: 'preview ready' });

    const api = env.loader.load('api');
    const originalBatch = api.records.batch;
    api.records.batch = function () {
      return Promise.reject({ code: 'INTERNAL_ERROR', message: 'Batch failed' });
    };
    try {
      env.click(env.$('#backup-import-confirm'));
      await env.waitFor(() => env.$('#backup-import-error').textContent.includes('Batch failed'), {
        label: 'apply error shown',
      });
      expect(env.$('#backup-import-modal')).toBeTruthy();
      expect(env.$('#backup-import-confirm').disabled).toBe(false);
      expect(env.$('#backup-import-confirm').textContent.trim()).toBe('Import backup');
      expect(env.$('#backup-import-cancel').disabled).toBe(false);
      expect(storeFor(env).count()).toBe(0);
      expect(env.db.query('SELECT COUNT(*) AS c FROM encrypted_records').get().c).toBe(0);
      expect(toastTexts(env)).not.toContain('Backup imported');
    } finally {
      api.records.batch = originalBatch;
    }
    // Retrying after the failure succeeds with the same plan.
    env.click(env.$('#backup-import-confirm'));
    await env.waitFor(() => env.$('#backup-import-modal') === null, { label: 'retry closed modal' });
    await env.waitFor(() => toastTexts(env).includes('Backup imported'), { label: 'retry toast' });
    expect(storeFor(env).getAll('transaction')).toHaveLength(1);
  });

  test('planning never mutates cached store view objects and confirm is disabled when nothing is new', async () => {
    const db = openDatabase(':memory:');
    const tag = await seedTag(db, 'Food', '#111111');
    const tx = await seedTransaction(db, {
      occurredOn: '2026-03-01',
      title: 'Existing',
      amountMinor: -100,
    });
    await assignTag(db, tx, tag, 'manual');
    const existing = backupFileObject({
      tags: [{ id: 'tag-food', name: 'food', color: '#198754' }],
      tagRules: [
        {
          tagId: 'tag-food',
          match: 'contains',
          pattern: 'existing',
          flags: null,
          caseSensitive: false,
          priority: 100,
          enabled: true,
        },
      ],
      redactionRules: [],
      transactions: [],
    });
    const env = await createEnv({ hash: '#/settings', db });
    await env.waitFor(() => env.$('#import-backup-button'), { label: 'import backup button' });
    const store = storeFor(env);
    const view = store.get(tx);
    const snapshot = JSON.stringify(view);
    await openBackupModal(env);
    await selectBackupFile(
      env,
      JSON.stringify({
        ...existing,
        tagRules: existing.tagRules.map((r) => ({ ...r, pattern: 'existing' })),
      }),
      'only-rules.json'
    );
    // Existing tag is reused and no rule pattern matches an existing rule yet.
    await env.waitFor(
      () => env.$('#backup-import-summary-tags') && env.$('#backup-import-summary-tags').textContent.includes('0 (1 reused)'),
      { label: 'reused tag summary' }
    );
    // Use a backup whose rule duplicates an existing rule so nothing is new.
    env.click(env.$('#backup-import-cancel'));
    await env.waitFor(() => env.$('#backup-import-modal') === null, { label: 'closed' });
    await env.waitFor(() => env.$('#import-backup-button'), { label: 'settings again' });
    const duplicateBackup = {
      format: 'buujai-backup',
      version: 1,
      tags: [{ id: 'tag-food', name: 'food', color: '#198754' }],
      tagRules: [],
      redactionRules: [],
      transactions: [],
    };
    await openBackupModal(env);
    await selectBackupFile(env, JSON.stringify(duplicateBackup), 'empty.json');
    await env.waitFor(
      () => env.$('#backup-import-status').textContent.trim() === 'Nothing to import',
      { label: 'nothing to import status' }
    );
    expect(env.$('#backup-import-confirm').disabled).toBe(true);
    expect(env.$('#backup-import-summary-tags').textContent.trim()).toBe(
      'New tags: 0 (1 reused)'
    );
    expect(JSON.stringify(view)).toBe(snapshot);
    expect(store.get(tx)).toBe(view);
    expect(store.getAll('transaction')).toHaveLength(1);
    expect(store.getAll('tag')).toHaveLength(1);
  });
});

describe('043 data transfer mobile layout', () => {
  test('tools card, export-confirm modal and wide backup modal use wrap-safe/full-screen classes at 390', async () => {
    const db = openDatabase(':memory:');
    await seedTransaction(db, { occurredOn: '2026-03-01', title: 'Phone export', amountMinor: -100 });
    const env = await createEnv({ width: 390, hash: '#/transactions', db });
    await env.waitFor(() => env.$('#transactions-tools-card'), { label: 'phone tools card' });
    const toolsCard = env.$('#transactions-tools-card');
    expect(toolsCard.querySelector('#export-csv-button')).toBeNull();
    const exportButton = env.$('#export-csv-button');
    expect(exportButton.closest('.app-card')).not.toBe(toolsCard);
    expect(exportButton.closest('.app-card-head .app-toolbar')).toBeTruthy();
    expect(exportButton.className).toBe('btn btn-sm btn-outline-secondary');
    const exportModal = await openExportConfirm(env);
    const exportDialog = exportModal.querySelector('.modal-dialog');
    expect(exportDialog.className).toContain('modal-fullscreen-sm-down');
    expect(exportDialog.className).toContain('modal-dialog-scrollable');
    expect(exportDialog.className).not.toContain('app-modal-wide');
    expect(exportModal.querySelector('#export-confirm-form')).toBeTruthy();
    expect(exportModal.querySelector('#export-username').value).toBe(env.email);
    expect(exportModal.querySelector('#export-password')).toBeTruthy();
    expect(exportModal.querySelector('#export-confirm-password')).toBeNull();
    expect(exportModal.querySelector('.modal-footer #export-confirm-cancel')).toBeTruthy();
    expect(exportModal.querySelector('.modal-footer #export-confirm-submit')).toBeTruthy();
    env.click(exportModal.querySelector('#export-confirm-cancel'));
    await env.waitFor(() => env.$('#export-confirm-modal') === null, { label: 'export modal closed' });

    await env.goto('#/settings');
    await env.waitFor(() => env.$('#import-backup-button'), { label: 'import backup button' });
    const card = env.$('#data-card');
    expect(card).toBeTruthy();
    const actions = card.querySelector('.d-flex.flex-wrap');
    expect(actions).toBeTruthy();
    const modalEl = await openBackupModal(env);
    const dialog = modalEl.querySelector('.modal-dialog');
    expect(dialog.className).toContain('modal-fullscreen-sm-down');
    expect(dialog.className).toContain('modal-dialog-scrollable');
    expect(dialog.className).toContain('app-modal-wide');
    const footer = modalEl.querySelector('.modal-footer');
    expect(footer.querySelector('#backup-import-cancel')).toBeTruthy();
    expect(footer.querySelector('#backup-import-confirm')).toBeTruthy();
    expect(modalEl.querySelector('.modal-body').querySelector('#backup-import-preview-table').classList.contains('table-responsive')).toBe(true);
    // Toolbar wraps via shared .app-toolbar flex-wrap CSS (no fixed widths).
    const css = fs.readFileSync(path.join(ROOT, 'src/client/css/app.css'), 'utf8');
    const toolbarBlock = /^\.app-toolbar\s*\{([^}]*)\}/m.exec(css);
    expect(toolbarBlock).toBeTruthy();
    expect(toolbarBlock[1]).toContain('flex-wrap: wrap');
    const wideBlock = /\.app-modal-wide\s*\{([^}]*)\}/.exec(css);
    expect(wideBlock).toBeTruthy();
    expect(wideBlock[1]).toContain('max-width');
    env.click(modalEl.querySelector('#backup-import-cancel'));
    await env.waitFor(() => env.$('#backup-import-modal') === null, { label: 'modal closed' });
  });
});

describe('043 passkey export confirmation', () => {
  async function passkeyExportEnv(hash = '#/transactions') {
    const db = openDatabase(':memory:');
    await seedPasskeyUser(db, { email: 'test@example.com' });
    await ensureFixtureVault(db, { email: 'test@example.com', password: FIXTURE_PASSWORD });
    const txId = await seedTransaction(db, {
      occurredOn: '2026-03-01',
      title: 'Passkey export',
      amountMinor: -4210,
    });
    const env = await createEnv({ hash, db });
    return { env, db, txId };
  }

  test('passkey account hides password, shows cancellation, exports CSV/backup and honours a recovery grant', async () => {
    const { env, txId } = await passkeyExportEnv('#/transactions');
    await env.waitFor(() => env.$('tr[data-transaction-id="' + txId + '"]'), {
      label: 'passkey transaction row',
    });
    const spy = spyDownload(env);
    try {
      let modal = await openExportConfirm(env);
      expect(modal.querySelector('.modal-title').textContent.trim()).toBe('Export transactions CSV');
      expect(modal.querySelector('#export-confirm-form')).toBeNull();
      expect(modal.querySelector('#export-username')).toBeNull();
      expect(modal.querySelector('#export-password')).toBeNull();
      expect(modal.querySelector('#export-confirm-password')).toBeNull();
      expect(modal.textContent).toContain('Confirm with your passkey to export.');
      expect(modal.querySelectorAll('.form-text').length).toBe(0);
      const submit = modal.querySelector('#export-confirm-submit');
      expect(submit.getAttribute('type')).toBe('button');
      expect(submit.hasAttribute('data-autofocus')).toBe(true);
      expect(env.document.activeElement).toBe(submit);
      expect(submit.disabled).toBe(false);

      // Cancelled passkey prompt shows the cancelled message and downloads nothing.
      env.authenticator.set({ cancel: true });
      env.click(submit);
      await env.waitFor(
        () =>
          env.$('#export-confirm-error') &&
          env.$('#export-confirm-error').textContent.includes('Passkey confirmation was cancelled.'),
        { label: 'passkey cancelled error', timeout: 4000 }
      );
      expect(env.$('#export-confirm-modal')).toBeTruthy();
      expect(env.$('#export-confirm-submit').disabled).toBe(false);
      expect(env.$('#export-confirm-submit').textContent.trim()).toBe('Export');
      expect(env.$('#export-confirm-cancel').disabled).toBe(false);
      expect(spy.calls).toHaveLength(0);
      expect(toastTexts(env)).not.toContain('Exported 1 transactions');
      expect(env.loader.load('components/passkey-waiting').isVisible()).toBe(false);

      // Real fake-authenticator confirmation downloads without any password verify.
      env.authenticator.set({ cancel: false });
      env.click(env.$('#export-confirm-submit'));
      await env.waitFor(() => env.$('#export-confirm-modal') === null, {
        label: 'passkey csv export closed',
        timeout: 5000,
      });
      expect(spy.calls).toHaveLength(1);
      expect(spy.calls[0].filename).toMatch(/^buujai-transactions-\d{4}-\d{2}-\d{2}\.csv$/);
      expect(toastTexts(env)).toContain('Exported 1 transactions');
      expect(env.fetchLog.some((f) => f.url === '/api/session/verify')).toBe(false);
      for (const call of env.fetchLog) {
        if (call.body) expect(String(call.body)).not.toContain('password');
      }
      expect(env.loader.load('components/passkey-waiting').isVisible()).toBe(false);

      // Recovery grant: no extra step-up prompt/options call on Settings backup export.
      const stepUp = env.loader.load('components/step-up');
      stepUp.noteRecoveryLogin();
      const stepUpOptionsBefore = env.fetchLog.filter(
        (f) => f.url === '/api/passkeys/step-up/options'
      ).length;
      await env.goto('#/settings');
      await env.waitFor(() => env.$('#export-backup-button'), { label: 'passkey settings data card' });
      modal = await openExportConfirm(env, '#export-backup-button');
      expect(modal.querySelector('.modal-title').textContent.trim()).toBe('Export backup');
      expect(modal.querySelector('#export-confirm-form')).toBeNull();
      expect(modal.querySelector('#export-username')).toBeNull();
      expect(modal.querySelector('#export-password')).toBeNull();
      expect(modal.querySelector('#export-confirm-password')).toBeNull();
      expect(modal.textContent).toContain('Confirm with your passkey to export.');
      env.click(modal.querySelector('#export-confirm-submit'));
      await env.waitFor(() => env.$('#export-confirm-modal') === null, {
        label: 'passkey backup export closed',
        timeout: 4000,
      });
      expect(spy.calls).toHaveLength(2);
      expect(spy.calls[1].filename).toMatch(/^buujai-backup-\d{4}-\d{2}-\d{2}\.json$/);
      expect(toastTexts(env)).toContain('Backup exported');
      expect(
        env.fetchLog.filter((f) => f.url === '/api/passkeys/step-up/options').length
      ).toBe(stepUpOptionsBefore);
      expect(env.fetchLog.some((f) => f.url === '/api/session/verify')).toBe(false);
    } finally {
      spy.restore();
    }
  });
});
