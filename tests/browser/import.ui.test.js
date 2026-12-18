import { describe, expect, test } from 'bun:test';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createEnv, sleep } from './env.js';
import { assignTag, seedRule, seedTag, selectedOptionValue, uploadCsv } from './fixtures.js';

const SIMPLE_CSV = 'Date;Description;Amount\n2026-03-01;REWE Einkauf;-42.10\n2026-03-02;Cafe;-3.50\n';

describe('001 CSV import — UI acceptance', () => {
  test('opening #/import shows the four-step wizard at step File', async () => {
    const env = createEnv({ hash: '#/import' });
    const steps = env.$$('#import-stepper [data-step]').map((el) => el.getAttribute('data-step'));
    expect(steps).toEqual(['file', 'map', 'preview', 'result']);

    const active = env.$$('#import-stepper .nav-link.active').map((el) => el.getAttribute('data-step'));
    expect(active).toEqual(['file']);
    expect(env.$('#file-input')).toBeTruthy();
    expect(env.$('#import-step').textContent).toContain('Drop a CSV file here');
  });

  test('choosing a CSV advances to Map with delimiter, header row and mapping preselected', async () => {
    const env = createEnv({ hash: '#/import' });
    await uploadCsv(env, SIMPLE_CSV);

    expect(selectedOptionValue(env.$('#opt-delimiter'))).toBe(';');

    const checkedHeader = env.$$('input[name=headerRow]').filter((r) => r.checked);
    expect(checkedHeader.map((r) => r.value)).toEqual(['1']);

    expect(selectedOptionValue(env.$('#map-date'))).toBe('0');
    expect(selectedOptionValue(env.$('#map-title'))).toBe('1');
    expect(selectedOptionValue(env.$('#map-amount'))).toBe('2');
  });

  test('changing the date format refetches preview after 300ms without a page reload', async () => {
    const env = createEnv({ hash: '#/import' });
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
    const env = createEnv({ hash: '#/import' });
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
    const env = createEnv({ hash: '#/import' });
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
    const env = createEnv({ hash: '#/import' });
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
    const env = createEnv({ hash: '#/import' });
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

      const env = createEnv({ hash: '#/import', templatesDir: tempTemplates });
      expect(env.$('#hbs-live-marker')).toBeTruthy();
      expect(env.$('#hbs-live-marker').textContent).toBe('live template marker');
    } finally {
      fs.rmSync(tempTemplates, { recursive: true, force: true });
    }
  });

  test('a discarded batch sends the wizard back to the File step instead of a broken preview', async () => {
    const env = createEnv({ hash: '#/import' });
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
