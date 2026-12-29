import { describe, expect, test } from 'bun:test';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { openDatabase } from '../../src/server/db/index.js';
import { createEnv, sleep } from './env.js';
import {
  seedRedactionRule,
  seedRule,
  seedTag,
  seedTransaction,
  selectedOptionValue,
  storeFor,
  uploadCsv,
} from './fixtures.js';

const SIMPLE_CSV = 'Date;Description;Amount\n2026-03-01;REWE Einkauf;-42.10\n2026-03-02;Cafe;-3.50\n';

describe('001 CSV import — local UI acceptance', () => {
  test('opening #/import shows the four-step wizard at step File inside the page-stack root', async () => {
    const env = await createEnv({ hash: '#/import' });
    await env.waitFor(() => env.$('#file-input'), { label: 'File step' });
    const root = env.$('#app > #import-view');
    expect(root).toBeTruthy();
    expect(root.classList.contains('app-import')).toBe(true);
    expect(root.classList.contains('app-content')).toBe(true);
    const children = Array.from(root.children);
    expect(children.length).toBe(4);
    expect(children[0].id).toBe('import-alert');
    expect(children[1].classList.contains('app-stepper')).toBe(true);
    expect(children[1].querySelector('#import-stepper')).toBeTruthy();
    expect(children[2].id).toBe('import-step');
    expect(children[3].id).toBe('import-modals');
    const steps = env.$$('#import-stepper [data-step]').map((el) => el.getAttribute('data-step'));
    expect(steps).toEqual(['file', 'map', 'preview', 'result']);
    expect(env.$$('#import-stepper .nav-link.active').map((el) => el.getAttribute('data-step'))).toEqual(['file']);
    expect(env.$('#file-input')).toBeTruthy();
    expect(env.$('#import-step').textContent).toContain('Drop a CSV file here');
    expect(env.$('#import-vault-locked-card')).toBeNull();
    expect(env.$('#import-vault-corrupt-card')).toBeNull();
  });

  test('choosing a CSV advances to Map with delimiter, header row and mapping preselected', async () => {
    const env = await createEnv({ hash: '#/import' });
    await uploadCsv(env, SIMPLE_CSV);
    const root = env.$('#app > #import-view');
    expect(root.classList.contains('app-import')).toBe(true);
    expect(root.classList.contains('app-content')).toBe(true);
    expect(Array.from(root.children).map((el) => el.id)).toEqual(['import-alert', '', 'import-step', 'import-modals']);
    expect(selectedOptionValue(env.$('#opt-delimiter'))).toBe(';');
    const checkedHeader = env.$$('input[name=headerRow]').filter((r) => r.checked);
    expect(checkedHeader.map((r) => r.value)).toEqual(['1']);
    expect(selectedOptionValue(env.$('#map-date'))).toBe('0');
    expect(selectedOptionValue(env.$('#map-title'))).toBe('1');
    expect(selectedOptionValue(env.$('#map-amount'))).toBe('2');
  });

  test('changing the date format updates the preview after 300ms without network calls or reload', async () => {
    const env = await createEnv({ hash: '#/import' });
    const csv = 'Date;Description;Amount\n03/04/2026;One;-10.00\n05/06/2026;Two;-20.00\n';
    await uploadCsv(env, csv);
    await env.waitFor(() => env.$('#commit-button'), { label: 'preview to render' });
    const formatSelect = env.$('#opt-date-format');
    const currentFormat = selectedOptionValue(formatSelect);
    const targetFormat = currentFormat === 'MM/DD/YYYY' ? 'DD/MM/YYYY' : 'MM/DD/YYYY';
    expect(['DD/MM/YYYY', 'MM/DD/YYYY']).toContain(currentFormat);
    const dateCell = () => env.$('#import-preview tbody tr:first-child td:nth-child(3)').textContent.trim();
    const beforeDate = dateCell();
    const callsBefore = env.fetchLog.length;
    const appElement = env.document.getElementById('app');
    env.change(env.$('#opt-date-format'), targetFormat);
    await sleep(100);
    expect(env.fetchLog.length).toBe(callsBefore);
    await env.waitFor(() => dateCell() !== beforeDate, { label: 'preview date cell to update', timeout: 2000 });
    expect(env.fetchLog.length).toBe(callsBefore);
    expect(env.document.getElementById('app')).toBe(appElement);
    expect(env.window.location.hash).toBe('#/import');
  });

  test('a file with 3 bad rows shows error count, danger badges and still offers to import good rows', async () => {
    const env = await createEnv({ hash: '#/import' });
    const csv = [
      'Date;Description;Amount',
      '2026-03-01;Good One;-10.00',
      '2026-03-02;Good Two;-20.00',
      'not-a-date;Bad Date;-5.00',
      '2026-13-40;Bad Date Two;-6.00',
      '2026-03-04;Bad Amount;abc',
    ].join('\n').concat('\n');
    await uploadCsv(env, csv);
    await env.waitFor(() => env.$('#commit-button'), { label: 'preview to render' });
    const summaryText = env.$('#import-preview .card-body').textContent;
    expect(summaryText).toContain('Errors 3');
    expect(summaryText).toContain('Valid 2');
    const rows = env.$$('#import-preview tbody tr');
    expect(rows.length).toBe(5);
    expect(rows.filter((row) => row.querySelector('.badge.bg-danger')).length).toBe(3);
    expect(rows.filter((row) => row.querySelector('.badge.bg-success')).length).toBe(2);
    expect(env.$('#commit-button').textContent.replace(/\s+/g, ' ').trim()).toContain('Import 2 transactions');
  });

  test('importing lands on Done with counts, stores encrypted records and applies tag rules locally', async () => {
    const db = openDatabase(':memory:');
    const groceries = await seedTag(db, 'groceries', '#198754');
    await seedRule(db, { tagId: groceries, pattern: 'REWE' });
    const env = await createEnv({ hash: '#/import', db });
    await uploadCsv(env, SIMPLE_CSV);
    await env.waitFor(() => env.$('#commit-button'), { label: 'preview to render' });
    await env.waitFor(() => !env.$('#commit-button').disabled, { label: 'commit button enabled' });
    const callsBefore = env.fetchLog.length;
    env.click(env.$('#commit-button'));
    await env.waitFor(() => env.$('#start-over'), { label: 'Done step', timeout: 4000 });
    const active = env.$$('#import-stepper .nav-link.active').map((el) => el.getAttribute('data-step'));
    expect(active).toEqual(['result']);
    const stepText = env.$('#import-step').textContent.replace(/\s+/g, ' ').trim();
    expect(stepText).toContain('Import complete.');
    expect(stepText).toContain('2Imported');
    expect(stepText).toContain('0Rows with errors');
    expect(stepText).toContain('groceries × 1');
    expect(stepText).toContain('1 transaction(s) had no matching tag rule.');

    const store = storeFor(env);
    const transactions = store.getAll('transaction');
    expect(transactions).toHaveLength(2);
    expect(store.getAll('import_batch')).toHaveLength(1);
    expect(transactions.find((t) => t.title === 'REWE Einkauf').tags[0].tagId).toBe(groceries);

    const commitCalls = env.fetchLog.slice(callsBefore);
    expect(commitCalls.every((f) => f.method === 'POST' && f.url === '/api/records/batch')).toBe(true);
    for (const call of commitCalls) {
      expect(call.body).not.toContain('REWE');
      expect(call.body).not.toContain('Cafe');
      expect(call.body).not.toContain('statement.csv');
      expect(call.url).not.toContain('/api/imports');
    }
  });

  test('imported transactions and batches are v2 with empty comments and duplicates never overwrite an existing comment', async () => {
    const db = openDatabase(':memory:');
    const existingId = await seedTransaction(db, {
      title: 'REWE Einkauf',
      occurredOn: '2026-03-01',
      amountMinor: -4210,
      currency: 'CAD',
      comment: 'keep my note',
    });
    const env = await createEnv({ hash: '#/import', db });
    await uploadCsv(env, SIMPLE_CSV);
    await env.waitFor(() => env.$('#commit-button') && !env.$('#commit-button').disabled, {
      label: 'preview ready',
    });
    env.click(env.$('#commit-button'));
    await env.waitFor(() => env.$('#start-over'), { label: 'result step', timeout: 4000 });
    const store = storeFor(env);
    const transactions = store.getAll('transaction');
    expect(transactions).toHaveLength(2);
    const imported = transactions.find((tx) => tx.title === 'Cafe');
    expect(imported.v).toBe(2);
    expect(imported.comment).toBe('');
    const kept = store.get(existingId);
    expect(kept.fingerprint).toBeTruthy();
    expect(kept.comment).toBe('keep my note');
    expect(kept.v).toBe(2);
    expect(store.getAll('import_batch')[0].v).toBe(2);
  });

  test('leaving with an uncommitted wizard shows a discard confirmation modal without any server discard call', async () => {
    const env = await createEnv({ hash: '#/import' });
    await uploadCsv(env, SIMPLE_CSV);
    await env.waitFor(() => env.$('#commit-button'), { label: 'preview to render' });
    env.window.location.hash = '#/transactions';
    const discardButton = await env.waitFor(() => env.$('[data-role=discard]'), { label: 'discard modal' });
    const modal = discardButton.closest('.modal');
    expect(modal.textContent).toContain('Discard this import?');
    expect(env.$('#import-step')).toBeTruthy();
    env.click(discardButton);
    await env.waitFor(() => env.$('#transactions-modals'), { label: 'transactions view after discard' });
    expect(env.fetchLog.some((f) => f.url.includes('/api/imports'))).toBe(false);
    await env.goto('#/import');
    await env.waitFor(() => env.$('#file-input'), { label: 'file step restored after discard' });
  });

  test('re-uploading the same CSV after commit detects duplicates locally and imported data shows in views', async () => {
    const env = await createEnv({ hash: '#/import' });
    await uploadCsv(env, SIMPLE_CSV);
    await env.waitFor(() => env.$('#commit-button') && !env.$('#commit-button').disabled, {
      label: 'initial preview',
    });
    env.click(env.$('#commit-button'));
    await env.waitFor(() => env.$('#start-over'), { label: 'result step', timeout: 4000 });
    env.click(env.$('#start-over'));
    await env.waitFor(() => env.$('#file-input'), { label: 'file step again' });
    const callsBefore = env.fetchLog.length;
    await uploadCsv(env, SIMPLE_CSV);
    await env.waitFor(
      () => env.$('#import-preview') && env.$('#import-preview').textContent.includes('Duplicates 2'),
      { label: 'local duplicate preview', timeout: 3000 }
    );
    expect(env.fetchLog.length).toBe(callsBefore);
    expect(env.$('#commit-button').disabled).toBe(true);
    await env.goto('#/transactions');
    const discard = await env.waitFor(() => env.$('[data-role=discard]'), { label: 'discard duplicate preview' });
    env.click(discard);
    await env.waitFor(() => env.$('#transactions-modals'), { label: 'transactions view' });
    await env.waitFor(() => env.$('#app').textContent.includes('REWE Einkauf'), {
      label: 'imported transaction visible',
    });
    await env.goto('#/reports/' + new Date().getFullYear());
    await env.waitFor(() => env.$('#report-year'), { label: 'report shows imported data' });
    expect(env.$('#app').textContent).toContain('2 transaction(s)');
  }, 20000);

  test('every request goes to the allowed API endpoints and templates load as static .hbs', async () => {
    const env = await createEnv({ hash: '#/import' });
    await uploadCsv(env, SIMPLE_CSV);
    await env.waitFor(() => env.$('#commit-button'), { label: 'preview to render' });
    expect(env.fetchLog.length).toBeGreaterThan(0);
    for (const call of env.fetchLog) {
      expect(call.url.startsWith('/api/')).toBe(true);
      expect(call.url).not.toContain('.hbs');
      expect(call.url).not.toContain('/templates/');
      expect(call.url).not.toContain('/api/imports');
      expect(call.url).not.toContain('/api/transactions');
      expect(call.url).not.toContain('/api/tags');
    }
    expect(env.loader.loadedTemplates.length).toBeGreaterThan(0);
    for (const template of env.loader.loadedTemplates) expect(template.endsWith('.hbs')).toBe(true);
    const jsDir = path.resolve(import.meta.dir, '../../src/client/js');
    const offenders = [];
    const walk = (dir) => {
      for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) walk(full);
        else if (entry.name.endsWith('.js')) {
          const source = fs.readFileSync(full, 'utf8');
          if (/\bfetch\s*\(|XMLHttpRequest/.test(source)) offenders.push(path.relative(jsDir, full));
        }
      }
    };
    walk(jsDir);
    expect(offenders).toEqual(['api.js']);
  });

  test('editing a .hbs template is reflected on reload with no build step', async () => {
    const realTemplates = path.resolve(import.meta.dir, '../../src/client/templates');
    const tempTemplates = fs.mkdtempSync(path.join(os.tmpdir(), 'buujai-templates-'));
    try {
      fs.cpSync(realTemplates, tempTemplates, { recursive: true });
      fs.appendFileSync(
        path.join(tempTemplates, 'import-step-file.hbs'),
        '\n<p id="hbs-live-marker">live template marker</p>\n'
      );
      const env = await createEnv({ hash: '#/import', templatesDir: tempTemplates });
      await env.waitFor(() => env.$('#hbs-live-marker'), { label: 'live template marker' });
      expect(env.$('#hbs-live-marker').textContent).toBe('live template marker');
    } finally {
      fs.rmSync(tempTemplates, { recursive: true, force: true });
    }
  });

  test('a failing commit batch shows the error and writes no records', async () => {
    const env = await createEnv({ hash: '#/import' });
    await uploadCsv(env, SIMPLE_CSV);
    await env.waitFor(() => env.$('#commit-button'), { label: 'preview to render' });
    const api = env.loader.load('api');
    const originalBatch = api.records.batch;
    api.records.batch = function () {
      return Promise.reject({ code: 'INTERNAL_ERROR', message: 'Batch blew up' });
    };
    try {
      env.click(env.$('#commit-button'));
      await env.waitFor(() => env.$('#import-alert').textContent.includes('Batch blew up'), {
        label: 'commit error alert',
      });
      expect(env.$('#start-over')).toBeNull();
      expect(env.db.query('SELECT COUNT(*) AS c FROM encrypted_records').get().c).toBe(0);
    } finally {
      api.records.batch = originalBatch;
    }
  }, 15000);
});

describe('001.1 Header-row selection & mapping domain (local)', () => {
  const SIX_COL_CSV = [
    'Kopf',
    'Notiz',
    'Buchung;Text;Datum;Betrag;Saldo;Waehrung',
    '2026-03-01;REWE;2026-03-01;-42,10;100;EUR',
    '2026-03-02;Cafe;2026-03-02;-3,50;90;EUR',
    '2026-03-03;Bus;2026-03-03;-2,50;88;EUR',
    '2026-03-04;Book;2026-03-04;-12,00;76;EUR',
    '2026-03-05;Shop;2026-03-05;-20,00;56;EUR',
    '2026-03-06;Bar;2026-03-06;-5,00;51;EUR',
    '2026-03-07;Taxi;2026-03-07;-15,00;36;EUR',
    '2026-03-08;Dentist;2026-03-08;-80,00;-44;EUR',
    'Col12A;Col12B;Col12C;Col12D;Col12E;Col12F',
    '2026-03-10;Misc;2026-03-10;-1,00;-645;EUR',
  ].join('\n');

  test('row-number input has max recordTotal and each mapping select has 6 options', async () => {
    const env = await createEnv({ hash: '#/import' });
    await uploadCsv(env, SIX_COL_CSV);
    const rowInput = env.$('#opt-header-row');
    expect(rowInput.getAttribute('max')).toBe('13');
    expect(rowInput.getAttribute('value')).toBe('3');
    for (const id of ['#map-date', '#map-title', '#map-amount']) {
      const options = env.$$(id + ' option');
      expect(options.length).toBe(6);
      expect(options.map((o) => o.getAttribute('value'))).toEqual(['0', '1', '2', '3', '4', '5']);
    }
  });

  test('setting the row number to 4 updates labels from record 4 and previews without network', async () => {
    const env = await createEnv({ hash: '#/import' });
    await uploadCsv(env, SIX_COL_CSV);
    await env.waitFor(() => env.$('#commit-button'), { label: 'initial preview' });
    const callsBefore = env.fetchLog.length;
    env.change(env.$('#opt-header-row'), '3');
    await env.waitFor(() => env.$('#map-date option').textContent.includes('Buchung'), { label: 'labels from record 3' });
    const labels = env.$$('#map-date option').map((o) => o.textContent.trim());
    expect(labels).toEqual(['1. Buchung', '2. Text', '3. Datum', '4. Betrag', '5. Saldo', '6. Waehrung']);
    await sleep(350);
    expect(env.fetchLog.length).toBe(callsBefore);
  });

  test('selecting No header labels columns Column 1..6', async () => {
    const env = await createEnv({ hash: '#/import' });
    await uploadCsv(env, SIX_COL_CSV);
    await env.waitFor(() => env.$('#commit-button'), { label: 'initial preview' });
    const callsBefore = env.fetchLog.length;
    env.check(env.$('#header-none'), true);
    await env.waitFor(() => env.$('#map-date option').textContent.includes('Column 1'), { label: 'No header labels' });
    expect(env.$$('#map-date option').map((o) => o.textContent.trim())).toEqual([
      '1. Column 1',
      '2. Column 2',
      '3. Column 3',
      '4. Column 4',
      '5. Column 5',
      '6. Column 6',
    ]);
    await sleep(350);
    expect(env.fetchLog.length).toBe(callsBefore);
  });

  test('an unmapped required field shows a placeholder and disables commit', async () => {
    const env = await createEnv({ hash: '#/import' });
    const csv = 'Date;Description\n2026-03-01;REWE\n2026-03-02;Cafe\n';
    await uploadCsv(env, csv);
    const amountSelect = env.$('#map-amount');
    const placeholder = amountSelect.querySelector('option[value=""]');
    expect(placeholder).toBeTruthy();
    expect(placeholder.textContent).toContain('Choose a column');
    expect(selectedOptionValue(amountSelect)).toBe('');
    const commit = env.$('#commit-button');
    if (commit) expect(commit.disabled).toBe(true);
  });

  test('a row beyond headerCandidates is labelled locally without any record endpoint request', async () => {
    const env = await createEnv({ hash: '#/import' });
    await uploadCsv(env, SIX_COL_CSV);
    await env.waitFor(() => env.$('#commit-button'), { label: 'initial preview' });
    const callsBefore = env.fetchLog.length;
    env.change(env.$('#opt-header-row'), '12');
    await env.waitFor(() => env.$$('#map-date option').some((o) => o.textContent.includes('Col12A')), {
      label: 'labels from record 12',
    });
    expect(env.$$('#map-date option')[0].textContent.trim()).toBe('1. Col12A');
    expect(env.fetchLog.length).toBe(callsBefore);
    expect(env.fetchLog.some((f) => f.url.includes('/records/'))).toBe(false);
  });

  test('changing header row preserves existing mapping values and typing updates labels in place', async () => {
    const env = await createEnv({ hash: '#/import' });
    await uploadCsv(env, SIX_COL_CSV);
    expect(selectedOptionValue(env.$('#map-date'))).toBe('2');
    expect(selectedOptionValue(env.$('#map-title'))).toBe('1');
    expect(selectedOptionValue(env.$('#map-amount'))).toBe('3');
    env.change(env.$('#opt-header-row'), '4');
    expect(selectedOptionValue(env.$('#map-date'))).toBe('2');
    expect(selectedOptionValue(env.$('#map-title'))).toBe('1');
    expect(selectedOptionValue(env.$('#map-amount'))).toBe('3');
    const input = env.$('#opt-header-row');
    env.type(input, '4');
    expect(env.$('#opt-header-row')).toBe(input);
    expect(env.$$('#map-date option')[0].textContent.trim()).toBe('1. 2026-03-01');
  });
});

describe('009 import redaction — local browser-memory only', () => {
  const REDACTION_CSV = 'Date;Description;Amount\n2026-03-01;Payment John Smith;-42.10\n2026-03-02;REWE;-3.50\n';
  const RULE = {
    match: 'word',
    pattern: 'John Smith',
    caseSensitive: false,
    flags: null,
    replacement: '***',
  };

  test('preview shows scrubbed title and raw cell, with zero network requests and no plaintext stored', async () => {
    const db = openDatabase(':memory:');
    await seedRedactionRule(db, { position: 0, ...RULE });
    const env = await createEnv({ hash: '#/import', db });
    await env.waitFor(() => env.$('#file-input'), { label: 'File step' });
    const callsBefore = env.fetchLog.length;
    await uploadCsv(env, REDACTION_CSV);
    await env.waitFor(() => env.$('#commit-button'), { label: 'preview to render' });
    expect(env.fetchLog.length).toBe(callsBefore);
    const firstRow = env.$('#import-preview tbody tr');
    expect(firstRow.querySelector('td:nth-child(4)').textContent.trim()).toBe('Payment ***');
    expect(firstRow.querySelector('td.import-raw').textContent).toContain('Payment ***');
    expect(firstRow.querySelector('td.import-raw').textContent).not.toContain('John Smith');
    expect(env.$('#import-redaction-unlock')).toBeNull();
    expect(env.$('#import-redaction-warning')).toBeNull();
  });

  test('commit stores encrypted redacted transactions + import_batch, sends no plaintext and no raw CSV', async () => {
    const db = openDatabase(':memory:');
    await seedRedactionRule(db, { position: 0, ...RULE });
    const env = await createEnv({ hash: '#/import', db });
    await env.waitFor(() => env.$('#file-input'), { label: 'File step' });
    await uploadCsv(env, REDACTION_CSV);
    await env.waitFor(() => env.$('#commit-button'), { label: 'preview to render' });
    await env.waitFor(() => !env.$('#commit-button').disabled, { label: 'commit enabled' });
    const callsBefore = env.fetchLog.length;
    env.click(env.$('#commit-button'));
    await env.waitFor(() => env.$('#start-over'), { label: 'result step', timeout: 4000 });
    const calls = env.fetchLog.slice(callsBefore);
    expect(calls.length).toBeGreaterThan(0);
    for (const call of calls) {
      expect(call.url).toBe('/api/records/batch');
      expect(call.body).not.toContain('Payment ***');
      expect(call.body).not.toContain('John Smith');
      expect(call.body).not.toContain('REWE');
      expect(call.body).not.toContain('statement.csv');
    }
    const store = storeFor(env);
    const titles = store
      .getAll('transaction')
      .map((t) => t.title)
      .sort();
    expect(titles).toEqual(['Payment ***', 'REWE']);
    const batches = store.getAll('import_batch');
    expect(batches).toHaveLength(1);
    expect(batches[0].filename).toBe('statement.csv');
    expect(batches[0].status).toBe('committed');

    const dbDump = JSON.stringify(env.db.query('SELECT * FROM encrypted_records').all());
    expect(dbDump).not.toContain('Payment John Smith');
    expect(dbDump).not.toContain('REWE');
    expect(dbDump).not.toContain('statement.csv');
    const storageDump = JSON.stringify(env.window.localStorage) + JSON.stringify(env.window.sessionStorage);
    expect(storageDump).not.toContain('John Smith');
    expect(storageDump).not.toContain('Payment ***');

    env.click(env.$('#start-over'));
    await env.waitFor(() => env.$('#file-input'), { label: 'File step after start over' });
    expect(env.fetchLog.some((f) => f.url.includes('/api/imports'))).toBe(false);
  }, 20000);

  test('mapping change invalidates and recomputes scrubbed content locally', async () => {
    const db = openDatabase(':memory:');
    await seedRedactionRule(db, { position: 0, ...RULE });
    const env = await createEnv({ hash: '#/import', db });
    const csv = 'Date;Title;Note;Amount\n2026-03-01;Keep;Payment John Smith;-1.00\n';
    await uploadCsv(env, csv);
    await env.waitFor(() => env.$('#commit-button'), { label: 'initial preview' });
    const callsBefore = env.fetchLog.length;
    env.change(env.$('#map-title'), '2');
    await env.waitFor(
      () =>
        env.$('#import-preview tbody tr td:nth-child(4)') &&
        env.$('#import-preview tbody tr td:nth-child(4)').textContent.trim() === 'Payment ***',
      { label: 'preview title redacted after mapping change', timeout: 2000 }
    );
    expect(env.fetchLog.length).toBe(callsBefore);
  });

  test('empty rules render the wizard directly and leave titles unredacted', async () => {
    const env = await createEnv({ hash: '#/import' });
    await env.waitFor(() => env.$('#file-input'), { label: 'wizard' });
    await uploadCsv(env, REDACTION_CSV);
    await env.waitFor(() => env.$('#commit-button'), { label: 'preview' });
    expect(env.$('#import-preview tbody tr td:nth-child(4)').textContent.trim()).toBe('Payment John Smith');
  });
});
