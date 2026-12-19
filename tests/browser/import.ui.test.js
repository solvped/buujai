import { describe, expect, test } from 'bun:test';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { openDatabase } from '../../src/server/db/index.js';
import { createEnv, sleep } from './env.js';
import {
  FIXTURE_PASSWORD,
  assignTag,
  seedRule,
  seedTag,
  seedVault,
  selectedOptionValue,
  uploadCsv,
} from './fixtures.js';

const SIMPLE_CSV = 'Date;Description;Amount\n2026-03-01;REWE Einkauf;-42.10\n2026-03-02;Cafe;-3.50\n';

describe('001 CSV import — UI acceptance', () => {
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
    expect(env.$$('#import-alert').length).toBe(1);
    expect(env.$('#app').children.length).toBe(1);

    const steps = env.$$('#import-stepper [data-step]').map((el) => el.getAttribute('data-step'));
    expect(steps).toEqual(['file', 'map', 'preview', 'result']);

    const active = env.$$('#import-stepper .nav-link.active').map((el) => el.getAttribute('data-step'));
    expect(active).toEqual(['file']);
    expect(env.$('#file-input')).toBeTruthy();
    expect(env.$('#import-step').textContent).toContain('Drop a CSV file here');
  });

  test('choosing a CSV advances to Map with delimiter, header row and mapping preselected', async () => {
    const env = await createEnv({ hash: '#/import' });
    await uploadCsv(env, SIMPLE_CSV);
    const root = env.$('#app > #import-view');
    expect(root.classList.contains('app-import')).toBe(true);
    expect(root.classList.contains('app-content')).toBe(true);
    expect(Array.from(root.children).map((el) => el.id)).toEqual([
      'import-alert',
      '',
      'import-step',
      'import-modals',
    ]);
    expect(root.children[1].querySelector('#import-stepper')).toBeTruthy();
    expect(env.$$('#import-alert').length).toBe(1);

    expect(selectedOptionValue(env.$('#opt-delimiter'))).toBe(';');

    const checkedHeader = env.$$('input[name=headerRow]').filter((r) => r.checked);
    expect(checkedHeader.map((r) => r.value)).toEqual(['1']);

    expect(selectedOptionValue(env.$('#map-date'))).toBe('0');
    expect(selectedOptionValue(env.$('#map-title'))).toBe('1');
    expect(selectedOptionValue(env.$('#map-amount'))).toBe('2');
  });

  test('changing the date format refetches preview after 300ms without a page reload', async () => {
    const env = await createEnv({ hash: '#/import' });
    // Ambiguous dates: both DD/MM/YYYY and MM/DD/YYYY parse them as valid.
    const csv = 'Date;Description;Amount\n03/04/2026;One;-10.00\n05/06/2026;Two;-20.00\n';
    await uploadCsv(env, csv);
    await env.waitFor(() => env.$('#commit-button'), { label: 'preview to render' });

    const formatSelect = env.$('#opt-date-format');
    const currentFormat = selectedOptionValue(formatSelect);
    const targetFormat = currentFormat === 'MM/DD/YYYY' ? 'DD/MM/YYYY' : 'MM/DD/YYYY';
    expect(['DD/MM/YYYY', 'MM/DD/YYYY']).toContain(currentFormat);

    const dateCell = () => env.$('#import-preview tbody tr:first-child td:nth-child(3)').textContent.trim();
    const beforeDate = dateCell();
    const previewCalls = () => env.fetchLog.filter((f) => /\/preview$/.test(f.url)).length;
    const callsBefore = previewCalls();
    const appElement = env.document.getElementById('app');

    env.change(env.$('#opt-date-format'), targetFormat);

    // Debounced: no request immediately after the change.
    await sleep(100);
    expect(previewCalls()).toBe(callsBefore);

    await env.waitFor(() => previewCalls() > callsBefore, { label: 'debounced preview request' });
    await env.waitFor(() => dateCell() !== beforeDate, { label: 'preview date cell to update' });

    // Still the same document (no full page reload) and same route.
    expect(env.document.getElementById('app')).toBe(appElement);
    expect(env.window.location.hash).toBe('#/import');
  });

  test('a file with 3 bad rows shows error count, danger badges, and still imports good rows', async () => {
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
    const badRows = rows.filter((row) => row.querySelector('.badge.bg-danger'));
    expect(badRows.length).toBe(3);
    const goodRows = rows.filter((row) => row.querySelector('.badge.bg-success'));
    expect(goodRows.length).toBe(2);

    const commit = env.$('#commit-button');
    expect(commit.disabled).toBe(false);
    expect(commit.textContent.replace(/\s+/g, ' ').trim()).toContain('Import 2 transactions');
  });

  test('importing lands on Done with counts and applied tag counts', async () => {
    const env = await createEnv({ hash: '#/import' });
    const groceries = seedTag(env.db, 'groceries', '#198754');
    seedRule(env.db, { tagId: groceries, pattern: 'REWE' });

    await uploadCsv(env, SIMPLE_CSV);
    await env.waitFor(() => env.$('#commit-button'), { label: 'preview to render' });
    await env.waitFor(() => !env.$('#commit-button').disabled, { label: 'commit button enabled' });

    env.click(env.$('#commit-button'));
    await env.waitFor(() => env.$('#start-over'), { label: 'Done step' });

    const active = env.$$('#import-stepper .nav-link.active').map((el) => el.getAttribute('data-step'));
    expect(active).toEqual(['result']);

    const stepText = env.$('#import-step').textContent.replace(/\s+/g, ' ').trim();
    expect(stepText).toContain('Import complete.');
    expect(stepText).toContain('2Imported');
    expect(stepText).toContain('0Rows with errors');
    expect(stepText).toContain('groceries × 1');
    expect(stepText).toContain('1 transaction(s) had no matching tag rule.');

    const stored = env.db.query('SELECT COUNT(*) AS c FROM transactions').get().c;
    expect(stored).toBe(2);
  });

  test('leaving with an uncommitted batch shows a discard confirmation modal', async () => {
    const env = await createEnv({ hash: '#/import' });
    await uploadCsv(env, SIMPLE_CSV);
    await env.waitFor(() => env.$('#commit-button'), { label: 'preview to render' });

    // Try to leave the wizard while the batch is still staged.
    env.window.location.hash = '#/transactions';
    const discardButton = await env.waitFor(() => env.$('[data-role=discard]'), { label: 'discard modal' });

    const modal = discardButton.closest('.modal');
    expect(modal.textContent).toContain('Discard this import?');
    // Still on the import view until a choice is made.
    expect(env.$('#import-step')).toBeTruthy();

    env.click(discardButton);
    await env.waitFor(() => env.$('#transactions-modals'), { label: 'transactions view after discard' });
    await env.waitFor(() => env.fetchLog.some((f) => f.method === 'DELETE' && /^\/api\/imports\//.test(f.url)), {
      label: 'staged batch discarded via API',
    });

    // Discarded batch is gone from the database.
    expect(env.db.query("SELECT COUNT(*) AS c FROM import_batches WHERE status = 'committed'").get().c).toBe(0);
  });

  test('every API request goes to /api/... and templates are loaded as static .hbs', async () => {
    const env = await createEnv({ hash: '#/import' });
    await uploadCsv(env, SIMPLE_CSV);
    await env.waitFor(() => env.$('#commit-button'), { label: 'preview to render' });

    expect(env.fetchLog.length).toBeGreaterThan(0);
    for (const call of env.fetchLog) {
      expect(call.url.startsWith('/api/')).toBe(true);
      expect(call.url).not.toContain('.hbs');
      expect(call.url).not.toContain('/templates/');
    }

    expect(env.loader.loadedTemplates.length).toBeGreaterThan(0);
    for (const template of env.loader.loadedTemplates) {
      expect(template.endsWith('.hbs')).toBe(true);
    }

    // Only the `api` module is allowed to touch the network.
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
      expect(env.$('#hbs-live-marker')).toBeTruthy();
      expect(env.$('#hbs-live-marker').textContent).toBe('live template marker');
    } finally {
      fs.rmSync(tempTemplates, { recursive: true, force: true });
    }
  });

  test('a discarded batch sends the wizard back to the File step instead of a broken preview', async () => {
    const env = await createEnv({ hash: '#/import' });
    await uploadCsv(env, SIMPLE_CSV);
    await env.waitFor(() => env.$('#commit-button'), { label: 'preview to render' });

    const importId = env.db.query('SELECT id FROM import_batches ORDER BY id DESC LIMIT 1').get().id;
    await env.apiCall('DELETE', '/api/imports/' + importId);

    // Next preview attempt hits the discarded batch -> view resets to File step.
    env.change(env.$('#opt-amount-sign'), 'invert');
    await env.waitFor(() => env.$('#file-input'), { label: 'wizard reset to File step', timeout: 2000 });

    const active = env.$$('#import-stepper .nav-link.active').map((el) => el.getAttribute('data-step'));
    expect(active).toEqual(['file']);
    expect(env.$('#import-alert').textContent).toContain('IMPORT_DISCARDED');
    expect(env.$('#commit-button')).toBeNull();
  });
});

describe('001.1 Header-row selection & mapping domain', () => {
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

  function previewRequests(env) {
    return env.fetchLog.filter((f) => /\/api\/imports\/\d+\/preview$/.test(f.url));
  }

  function lastPreviewOptions(env) {
    const calls = previewRequests(env);
    const last = calls[calls.length - 1];
    if (!last || !last.body) return null;
    const payload = JSON.parse(last.body);
    return payload.options || null;
  }

  test('the row-number input has max recordTotal and each mapping select has 6 options', async () => {
    const env = await createEnv({ hash: '#/import' });
    await uploadCsv(env, SIX_COL_CSV);

    const rowInput = env.$('#opt-header-row');
    expect(rowInput).toBeTruthy();
    expect(rowInput.getAttribute('max')).toBe('13');
    expect(rowInput.getAttribute('value')).toBe('3');

    for (const id of ['#map-date', '#map-title', '#map-amount']) {
      const options = env.$$(id + ' option');
      expect(options.length).toBe(6);
      expect(options.map((o) => o.getAttribute('value'))).toEqual(['0', '1', '2', '3', '4', '5']);
    }
  });

  test('setting the row number to 3 labels options from record 3 and previews headerRow 3', async () => {
    const env = await createEnv({ hash: '#/import' });
    await uploadCsv(env, SIX_COL_CSV);
    await env.waitFor(() => env.$('#commit-button'), { label: 'initial preview' });

    const before = previewRequests(env).length;
    env.change(env.$('#opt-header-row'), '3');
    await env.waitFor(() => previewRequests(env).length > before, { label: 'preview after header row change' });

    const labels = env.$$('#map-date option').map((o) => o.textContent.trim());
    expect(labels.some((label) => label.includes('Datum'))).toBe(true);
    expect(labels).toEqual([
      '1. Buchung',
      '2. Text',
      '3. Datum',
      '4. Betrag',
      '5. Saldo',
      '6. Waehrung',
    ]);
    expect(lastPreviewOptions(env).headerRow).toBe(3);
  });

  test('selecting No header labels columns Column 1..6 and previews headerRow null', async () => {
    const env = await createEnv({ hash: '#/import' });
    await uploadCsv(env, SIX_COL_CSV);
    await env.waitFor(() => env.$('#commit-button'), { label: 'initial preview' });

    const before = previewRequests(env).length;
    env.check(env.$('#header-none'), true);
    await env.waitFor(() => previewRequests(env).length > before, { label: 'preview after No header' });

    const labels = env.$$('#map-date option').map((o) => o.textContent.trim());
    expect(labels).toEqual([
      '1. Column 1',
      '2. Column 2',
      '3. Column 3',
      '4. Column 4',
      '5. Column 5',
      '6. Column 6',
    ]);
    expect(lastPreviewOptions(env).headerRow).toBeNull();
  });

  test('an unmapped required field shows a placeholder and disables commit', async () => {
    const env = await createEnv({ hash: '#/import' });
    const csv = 'Date;Description\n2026-03-01;REWE\n2026-03-02;Cafe\n';
    await uploadCsv(env, csv);

    const amountSelect = env.$('#map-amount');
    expect(amountSelect).toBeTruthy();
    const placeholder = amountSelect.querySelector('option[value=""]');
    expect(placeholder).toBeTruthy();
    expect(placeholder.textContent).toContain('Choose a column');
    expect(selectedOptionValue(amountSelect)).toBe('');

    const commit = env.$('#commit-button');
    expect(commit).toBeTruthy();
    expect(commit.disabled).toBe(true);
  });

  test('a row beyond headerCandidates is fetched from the records endpoint', async () => {
    const env = await createEnv({ hash: '#/import' });
    await uploadCsv(env, SIX_COL_CSV);
    await env.waitFor(() => env.$('#commit-button'), { label: 'initial preview' });

    env.change(env.$('#opt-header-row'), '12');
    await env.waitFor(
      () => env.fetchLog.some((f) => f.method === 'POST' && /\/api\/imports\/\d+\/records\/12$/.test(f.url)),
      { label: 'record 12 fetch' }
    );
    const recordCall = env.fetchLog.find((f) => f.method === 'POST' && /\/records\/12$/.test(f.url));
    expect(JSON.parse(recordCall.body).content).toContain('Col12A');
    await env.waitFor(() => env.$$('#map-date option').some((o) => o.textContent.includes('Col12A')), {
      label: 'labels from record 12',
    });

    const labels = env.$$('#map-date option').map((o) => o.textContent.trim());
    expect(labels[0]).toBe('1. Col12A');
  });

  test('changing the header row preserves existing mapping values', async () => {
    const env = await createEnv({ hash: '#/import' });
    await uploadCsv(env, SIX_COL_CSV);

    expect(selectedOptionValue(env.$('#map-date'))).toBe('2');
    expect(selectedOptionValue(env.$('#map-title'))).toBe('1');
    expect(selectedOptionValue(env.$('#map-amount'))).toBe('3');

    env.change(env.$('#opt-header-row'), '4');

    expect(selectedOptionValue(env.$('#map-date'))).toBe('2');
    expect(selectedOptionValue(env.$('#map-title'))).toBe('1');
    expect(selectedOptionValue(env.$('#map-amount'))).toBe('3');
  });

  test('typing into the row-number input updates labels on input', async () => {
    const env = await createEnv({ hash: '#/import' });
    await uploadCsv(env, SIX_COL_CSV);

    const input = env.$('#opt-header-row');
    env.type(input, '4');
    // The input is updated in place (not replaced), so typing keeps focus.
    expect(env.$('#opt-header-row')).toBe(input);

    const labels = env.$$('#map-date option').map((o) => o.textContent.trim());
    expect(labels[0]).toBe('1. 2026-03-01');
  });
});

describe('009.1 import redaction & client-side content', () => {
  const REDACTION_CSV = 'Date;Description;Amount\n2026-03-01;Payment John Smith;-42.10\n2026-03-02;REWE;-3.50\n';
  const RULE = {
    id: 'rr-1',
    match: 'word',
    pattern: 'John Smith',
    caseSensitive: false,
    flags: null,
    replacement: '***',
  };

  function previewCalls(env) {
    return env.fetchLog.filter((f) => f.method === 'POST' && /\/api\/imports\/\d+\/preview$/.test(f.url));
  }

  function commitCalls(env) {
    return env.fetchLog.filter((f) => f.method === 'POST' && /\/api\/imports\/\d+\/commit$/.test(f.url));
  }

  test('preview uses scrubbed content: redacted title and raw title cell, no plaintext in request', async () => {
    const env = await createEnv({ hash: '#/import' });
    await env.waitFor(() => env.$('#file-input'), { label: 'File step' });
    await seedVault(env, [
      {
        id: 'rr-1',
        match: 'word',
        pattern: 'John Smith',
        caseSensitive: false,
        flags: null,
        replacement: '***',
      },
    ]);
    await uploadCsv(env, REDACTION_CSV);
    await env.waitFor(() => env.$('#commit-button'), { label: 'preview to render' });
    expect(env.$('#import-redaction-unlock')).toBeNull();
    expect(env.$('#import-redaction-warning')).toBeNull();

    const firstRow = env.$('#import-preview tbody tr');
    expect(firstRow.querySelector('td:nth-child(4)').textContent.trim()).toBe('Payment ***');
    expect(firstRow.querySelector('td.import-raw').textContent).toContain('|Payment ***');
    expect(firstRow.querySelector('td.import-raw').textContent).not.toContain('John Smith');

    const preview = previewCalls(env).pop();
    const payload = JSON.parse(preview.body);
    expect(payload.content).toContain('Payment ***');
    expect(payload.content).not.toContain('John Smith');

    // The create request still receives the original content (structure detection).
    const create = env.fetchLog.find((f) => f.method === 'POST' && f.url === '/api/imports');
    expect(JSON.parse(create.body).content).toContain('John Smith');
  });

  test('commit stores the redacted title, sends scrubbed content, and stores no raw CSV', async () => {
    const env = await createEnv({ hash: '#/import' });
    await env.waitFor(() => env.$('#file-input'), { label: 'File step' });
    await seedVault(env, [
      {
        id: 'rr-1',
        match: 'word',
        pattern: 'John Smith',
        caseSensitive: false,
        flags: null,
        replacement: '***',
      },
    ]);
    await uploadCsv(env, REDACTION_CSV);
    await env.waitFor(() => env.$('#commit-button'), { label: 'preview to render' });
    await env.waitFor(() => !env.$('#commit-button').disabled, { label: 'commit enabled' });
    env.click(env.$('#commit-button'));
    await env.waitFor(() => env.$('#start-over'), { label: 'result step' });

    const commit = commitCalls(env).pop();
    const payload = JSON.parse(commit.body);
    expect(payload.content).toContain('Payment ***');
    expect(payload.content).not.toContain('John Smith');

    const titles = env.db.query('SELECT title FROM transactions ORDER BY occurred_on').all().map((r) => r.title);
    expect(titles).toEqual(['Payment ***', 'REWE']);

    const columns = env.db.query('PRAGMA table_info(import_batches)').all().map((c) => c.name);
    expect(columns).not.toContain('raw_content');
    const batch = env.db.query('SELECT * FROM import_batches ORDER BY id DESC LIMIT 1').get();
    expect(JSON.stringify(batch)).not.toContain('Payment John Smith');
    expect(JSON.stringify(batch)).not.toContain('REWE');

    // In-memory content is cleared after commit and start-over reshows the File step.
    env.click(env.$('#start-over'));
    await env.waitFor(() => env.$('#file-input'), { label: 'File step after start over' });
    expect(env.fetchLog.some((f) => f.url.includes('discard') && f.method === 'DELETE')).toBe(false);
    const previewsAfter = previewCalls(env).length;
    await sleep(350);
    expect(previewCalls(env).length).toBe(previewsAfter);

    // Raw CSV is never in browser storage.
    const storageDump = JSON.stringify(env.window.localStorage) + JSON.stringify(env.window.sessionStorage);
    expect(storageDump).not.toContain('John Smith');
    expect(storageDump).not.toContain('Payment ***');
  });

  test('an option/mapping change invalidates and recomputes scrubbed content', async () => {
    const env = await createEnv({ hash: '#/import' });
    await env.waitFor(() => env.$('#file-input'), { label: 'File step' });
    await seedVault(env, [
      {
        id: 'rr-1',
        match: 'word',
        pattern: 'John Smith',
        caseSensitive: false,
        flags: null,
        replacement: '***',
      },
    ]);
    const csv = 'Date;Title;Note;Amount\n2026-03-01;Keep;Payment John Smith;-1.00\n';
    await uploadCsv(env, csv);
    await env.waitFor(() => previewCalls(env).length > 0, { label: 'initial preview request' });
    await env.waitFor(() => env.$('#commit-button'), { label: 'initial preview' });
    const before = previewCalls(env).length;
    expect(JSON.parse(previewCalls(env).pop().body).content).toContain('John Smith');

    env.change(env.$('#map-title'), '2');
    await env.waitFor(() => previewCalls(env).length > before, { label: 'preview after mapping change' });
    const payload = JSON.parse(previewCalls(env).pop().body);
    expect(payload.options.mapping.title).toBe(2);
    expect(payload.content).toContain('2026-03-01;Keep;Payment ***;-1.00');
    expect(payload.content).not.toContain('John Smith');
    await env.waitFor(
      () => env.$('#import-preview tbody tr td:nth-child(4)') &&
        env.$('#import-preview tbody tr td:nth-child(4)').textContent.trim() === 'Payment ***',
      { label: 'preview title redacted after mapping change' }
    );
  });

  test('locked vault gates Import with a standalone warning admonition; Unlock opens the shared modal; wrong password errors in modal; unlock renders wizard and redacted preview', async () => {
    const db = openDatabase(':memory:');
    const env1 = await createEnv({ hash: '#/transactions', db });
    await seedVault(env1, [RULE], FIXTURE_PASSWORD);

    const env2 = await createEnv({ hash: '#/import', db });
    await env2.waitFor(() => env2.$('#import-vault-locked-card'), { label: 'import locked card' });
    const lockedRoot = env2.$('#app > #import-view');
    expect(lockedRoot).toBeTruthy();
    expect(lockedRoot.classList.contains('app-import')).toBe(true);
    expect(lockedRoot.classList.contains('app-content')).toBe(true);
    expect(Array.from(lockedRoot.children).map((el) => el.id)).toEqual([
      'import-alert',
      'import-vault-locked-card',
      'import-modals',
    ]);
    expect(env2.$$('#import-alert').length).toBe(1);
    expect(env2.$('#app').children.length).toBe(1);
    const card = env2.$('#import-vault-locked-card');
    expect(card.classList.contains('app-admonition')).toBe(true);
    expect(card.classList.contains('app-admonition--warning')).toBe(true);
    expect(card.classList.contains('app-card')).toBe(false);
    expect(card.closest('.app-card')).toBeNull();
    expect(card.querySelector('.app-card')).toBeNull();
    expect(card.querySelector('.alert')).toBeNull();
    const alertEl = env2.$('#import-vault-locked-alert');
    expect(alertEl.textContent).toContain(
      'Your redaction rules are required to import transactions and are stored in a private vault that only you can access.'
    );
    expect(alertEl.textContent).toContain('Reloading the page locks the vault.');
    const strongTexts = env2.$$('#import-vault-locked-alert strong').map((el) => el.textContent);
    expect(strongTexts).toContain('Vault locked.');
    expect(strongTexts).toContain('required to import');
    expect(strongTexts).toContain('Reloading the page locks the vault.');
    expect(env2.$('#import-unlock-password')).toBeNull();
    expect(env2.$('#import-unlock-error')).toBeNull();
    expect(env2.$('#import-unlock-button')).toBeTruthy();
    expect(env2.$('#file-input')).toBeNull();
    expect(env2.$('#import-stepper')).toBeNull();
    expect(env2.$('#import-redaction-warning')).toBeNull();
    expect(env2.$('#import-redaction-skip')).toBeNull();
    expect(env2.$('#import-redaction-unlock')).toBeNull();
    const callsWhileLocked = env2.fetchLog.length;
    expect(
      env2.fetchLog.every(
        (f) =>
          f.method === 'GET' &&
          (f.url === '/api/redaction-rules' || f.url === '/api/session' || f.url === '/api/imports')
      )
    ).toBe(true);
    expect(env2.fetchLog.some((f) => /\/api\/imports\/(\d+)\/(preview|commit|records)/.test(f.url))).toBe(false);
    await sleep(50);
    expect(env2.fetchLog.length).toBe(callsWhileLocked);
    expect(previewCalls(env2).length).toBe(0);
    expect(env2.fetchLog.some((f) => f.url === '/api/imports')).toBe(false);

    env2.click(env2.$('#import-unlock-button'));
    await env2.waitFor(() => env2.$('#vault-password-modal'), { label: 'unlock modal from import' });
    expect(env2.$('#vault-password-title').textContent.trim()).toBe('Unlock redaction rules');
    expect(env2.$('#vault-password-input')).toBeTruthy();
    env2.type(env2.$('#vault-password-input'), 'wrong-password');
    env2.click(env2.$('#vault-password-submit'));
    await env2.waitFor(() => env2.$('#vault-password-error').textContent.includes('Incorrect password.'), {
      label: 'wrong password error in modal',
      timeout: 8000,
    });
    expect(env2.$('#vault-password-input').value).toBe('');
    expect(env2.$('#vault-password-modal')).toBeTruthy();
    expect(env2.$('#import-vault-locked-card')).toBeTruthy();
    expect(env2.$('#file-input')).toBeNull();
    expect(env2.fetchLog.some((f) => f.url === '/api/imports')).toBe(false);

    env2.type(env2.$('#vault-password-input'), FIXTURE_PASSWORD);
    env2.click(env2.$('#vault-password-submit'));
    await env2.waitFor(() => env2.$('#file-input'), { label: 'wizard after unlock', timeout: 10000 });
    expect(env2.$('#vault-password-modal')).toBeNull();
    expect(env2.$('#import-vault-locked-card')).toBeNull();
    await uploadCsv(env2, REDACTION_CSV);
    await env2.waitFor(() => env2.$('#commit-button'), { label: 'preview to render' });
    expect(env2.$('#import-preview tbody tr td:nth-child(4)').textContent.trim()).toBe('Payment ***');
    const payload = JSON.parse(previewCalls(env2).pop().body);
    expect(payload.content).toContain('Payment ***');
    expect(payload.content).not.toContain('John Smith');
  }, 25000);

  test('corrupt vault gates Import with a standalone danger admonition and Go to Privacy link', async () => {
    const db = openDatabase(':memory:');
    const now = new Date().toISOString();
    db.query(
      `INSERT INTO redaction_vault (id, version, alg, kdf, iterations, salt, iv, ciphertext, created_at, updated_at)
       VALUES (1, 1, 'AES-GCM', 'PBKDF2-SHA-256', 600000, ?, ?, ?, ?, ?)`
    ).run('AAAAAAAAAAAAAAAAAAAAAA==', 'AAAAAAAAAAAAAAAA', btoa('legacy'), now, now);
    const env = await createEnv({ hash: '#/import', db });
    await env.waitFor(() => env.$('#import-vault-corrupt-card'), { label: 'import corrupt card' });
    const corruptRoot = env.$('#app > #import-view');
    expect(corruptRoot).toBeTruthy();
    expect(corruptRoot.classList.contains('app-import')).toBe(true);
    expect(corruptRoot.classList.contains('app-content')).toBe(true);
    expect(Array.from(corruptRoot.children).map((el) => el.id)).toEqual([
      'import-alert',
      'import-vault-corrupt-card',
      'import-modals',
    ]);
    expect(env.$$('#import-alert').length).toBe(1);
    const card = env.$('#import-vault-corrupt-card');
    expect(card.classList.contains('app-admonition')).toBe(true);
    expect(card.classList.contains('app-admonition--danger')).toBe(true);
    expect(card.classList.contains('app-card')).toBe(false);
    expect(card.closest('.app-card')).toBeNull();
    expect(card.querySelector('.app-card')).toBeNull();
    expect(card.querySelector('.alert')).toBeNull();
    expect(env.$('#import-vault-corrupt-alert').textContent).toContain(
      'Your redaction rules cannot be unlocked. Reset them on the Privacy page before importing.'
    );
    expect(env.$$('#import-vault-corrupt-alert strong').map((el) => el.textContent)).toContain('Vault damaged.');
    const link = env.$('#import-vault-privacy-link');
    expect(link).toBeTruthy();
    expect(link.getAttribute('href')).toBe('#/privacy');
    expect(link.textContent.trim()).toBe('Go to Privacy');
    expect(env.$('#import-vault-locked-card')).toBeNull();
    expect(env.$('#file-input')).toBeNull();
    expect(env.$('#import-stepper')).toBeNull();
    expect(env.$('#import-unlock-button')).toBeNull();
    expect(env.$('#vault-password-input')).toBeNull();
    expect(env.fetchLog.some((f) => f.url === '/api/imports')).toBe(false);
  }, 15000);

  test('empty vault and ready vault render the wizard directly with no gate card or warning', async () => {
    const envEmpty = await createEnv({ hash: '#/import' });
    await envEmpty.waitFor(() => envEmpty.$('#file-input'), { label: 'empty wizard' });
    expect(envEmpty.$('#import-vault-locked-card')).toBeNull();
    expect(envEmpty.$('#import-vault-corrupt-card')).toBeNull();
    expect(envEmpty.$('#import-redaction-warning')).toBeNull();
    await uploadCsv(envEmpty, REDACTION_CSV);
    await envEmpty.waitFor(() => envEmpty.$('#commit-button'), { label: 'empty preview' });
    expect(envEmpty.$('#import-preview tbody tr td:nth-child(4)').textContent.trim()).toBe('Payment John Smith');

    const envReady = await createEnv({ hash: '#/import' });
    await envReady.waitFor(() => envReady.$('#file-input'), { label: 'file step' });
    await seedVault(envReady, [RULE], FIXTURE_PASSWORD);
    await uploadCsv(envReady, REDACTION_CSV);
    await envReady.waitFor(() => envReady.$('#commit-button'), { label: 'ready preview' });
    expect(envReady.$('#import-vault-locked-card')).toBeNull();
    expect(envReady.$('#import-vault-corrupt-card')).toBeNull();
    expect(envReady.$('#import-preview tbody tr td:nth-child(4)').textContent.trim()).toBe('Payment ***');
  }, 20000);

  test('vault memory clearing mid-wizard aborts preview and shows the lock gate, then unlock restores wizard state', async () => {
    const env = await createEnv({ hash: '#/import' });
    await env.waitFor(() => env.$('#file-input'), { label: 'File step' });
    await seedVault(env, [RULE], FIXTURE_PASSWORD);
    await uploadCsv(env, REDACTION_CSV);
    await env.waitFor(() => env.$('#commit-button'), { label: 'initial preview' });
    const previewsBefore = previewCalls(env).length;

    const vault = env.loader.load('components/redaction-vault');
    vault.clearMemory();
    env.change(env.$('#opt-date-format'), 'YYYY-MM-DD');
    await env.waitFor(() => env.$('#import-vault-locked-card'), { label: 'locked gate mid-wizard' });
    const gateRoot = env.$('#app > #import-view');
    expect(gateRoot.classList.contains('app-import')).toBe(true);
    expect(gateRoot.classList.contains('app-content')).toBe(true);
    expect(Array.from(gateRoot.children).map((el) => el.id)).toEqual([
      'import-alert',
      'import-vault-locked-card',
      'import-modals',
    ]);
    expect(previewCalls(env).length).toBe(previewsBefore);
    expect(env.$('#file-input')).toBeNull();

    env.click(env.$('#import-unlock-button'));
    await env.waitFor(() => env.$('#vault-password-modal'), { label: 'unlock modal from mid-wizard gate' });
    env.type(env.$('#vault-password-input'), FIXTURE_PASSWORD);
    env.click(env.$('#vault-password-submit'));
    await env.waitFor(() => env.$('#commit-button'), { label: 'restored preview after unlock', timeout: 12000 });
    expect(env.$('#vault-password-modal')).toBeNull();
    expect(env.$('#import-vault-locked-card')).toBeNull();
    await env.waitFor(() => previewCalls(env).length > previewsBefore, { label: 'preview after re-unlock' });
    const payload = JSON.parse(previewCalls(env).pop().body);
    expect(payload.content).toContain('Payment ***');
  }, 30000);

  test('redacted import keeps all network requests on /api/... and loads templates as .hbs', async () => {
    const env = await createEnv({ hash: '#/import' });
    await env.waitFor(() => env.$('#file-input'), { label: 'File step' });
    await seedVault(env, [
      {
        id: 'rr-1',
        match: 'word',
        pattern: 'John Smith',
        caseSensitive: false,
        flags: null,
        replacement: '***',
      },
    ]);
    await uploadCsv(env, REDACTION_CSV);
    await env.waitFor(() => env.$('#commit-button'), { label: 'preview to render' });
    await env.waitFor(() => !env.$('#commit-button').disabled, { label: 'commit enabled' });
    env.click(env.$('#commit-button'));
    await env.waitFor(() => env.$('#start-over'), { label: 'result step' });

    for (const call of env.fetchLog) {
      expect(call.url.startsWith('/api/')).toBe(true);
      expect(call.url).not.toContain('.hbs');
      expect(call.url).not.toContain('/templates/');
    }
  });
});
