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
import { useTestClock } from '../helpers/clock.js';

useTestClock();

const SIMPLE_CSV = 'Date;Description;Amount\n2026-03-01;REWE Einkauf;-42.10\n2026-03-02;Cafe;-3.50\n';

const PREAMBLE_CSV = [
  'Account statement export',
  'Date,Description,Amount',
  '2026-03-01,REWE Supermarket,-42.10',
  '2026-03-02,Cafe Central,-3.50',
  '',
].join('\n');

function activeSteps(env) {
  return env.$$('#import-stepper .nav-link.active').map((el) => el.getAttribute('data-step'));
}

async function goToPreview(env) {
  await env.waitFor(() => env.$('#to-preview'), { label: 'Map step with to-preview' });
  env.click(env.$('#to-preview'));
  await env.waitFor(() => env.$('#import-preview-table-card'), { label: 'Preview step' });
}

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
    expect(activeSteps(env)).toEqual(['file']);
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
    expect(activeSteps(env)).toEqual(['map']);
    expect(selectedOptionValue(env.$('#opt-delimiter'))).toBe(';');
    expect(env.$('#opt-delimiter').value).toBe(';');
    const checkedHeader = env.$$('input[name=headerRow]').filter((r) => r.checked);
    expect(checkedHeader.map((r) => r.value)).toEqual(['1']);
    expect(selectedOptionValue(env.$('#map-date'))).toBe('0');
    expect(selectedOptionValue(env.$('#map-title'))).toBe('1');
    expect(selectedOptionValue(env.$('#map-amount'))).toBe('2');
  });

  test('Map settles without auto-preview and shows only Map controls', async () => {
    const env = await createEnv({ hash: '#/import' });
    await uploadCsv(env, SIMPLE_CSV);
    await sleep(350);
    expect(activeSteps(env)).toEqual(['map']);
    for (const selector of [
      '#opt-delimiter',
      '#opt-date-format',
      '#opt-decimal-format',
      '#opt-amount-sign',
      '#map-date',
      '#map-title',
      '#map-amount',
      '#to-preview',
    ]) {
      expect(env.$(selector), selector).toBeTruthy();
    }
    expect(env.$$('input[name=headerRow]').length).toBeGreaterThan(0);
    expect(env.$('#commit-button')).toBeNull();
    expect(env.$('#import-preview')).toBeNull();
    expect(env.$('#opt-header-row')).toBeNull();
  });

  test('Map cards, header title and outside-cards actions render in order', async () => {
    const env = await createEnv({ hash: '#/import' });
    await uploadCsv(env, SIMPLE_CSV);
    const cards = env.$$('#import-step .card').map((card) => card.id);
    expect(cards).toEqual(['import-format-card', 'import-mapping-card', 'import-header-card']);
    expect(env.$('#import-step').children.length).toBe(4);
    expect(Array.from(env.$('#import-step').children).map((el) => el.id)).toEqual([
      'import-format-card',
      'import-mapping-card',
      'import-header-card',
      'import-actions',
    ]);
    expect(env.$('#import-header-card .app-card-head .app-card-title').textContent.trim()).toBe(
      'Select header row'
    );
    expect(env.$('#import-actions #to-preview')).toBeTruthy();
    expect(env.$('#to-preview').closest('.card')).toBeNull();
    const hint = env.$('#import-header-card').textContent;
    expect(hint).toContain('Rows above the selected header will be ignored.');
    expect(hint).not.toContain('Showing the first 10 records.');
  });

  test('Map titled cards use app-card-head with h2.app-card-title and no h6.card-title', async () => {
    const env = await createEnv({ hash: '#/import' });
    await uploadCsv(env, SIMPLE_CSV);
    const titles = ['File format', 'Column mapping', 'Select header row'];
    for (const id of ['import-format-card', 'import-mapping-card', 'import-header-card']) {
      const card = env.$('#' + id);
      const head = card.querySelector('.app-card-head');
      expect(head).toBeTruthy();
      const heading = head.querySelector('h2.app-card-title');
      expect(heading, id).toBeTruthy();
      expect(titles).toContain(heading.textContent.trim());
    }
    expect(env.$$('#import-step h6.card-title').length).toBe(0);
  });

  test('Map renders no structure warnings', async () => {
    const env = await createEnv({ hash: '#/import' });
    const csv = [
      'Preamble,one,extra,cells',
      'Date,Description,Amount',
      '2026-03-01,Shop,-10.00',
      '2026-03-02,Cafe,-5.00',
      '',
    ].join('\n');
    await uploadCsv(env, csv);
    expect(activeSteps(env)).toEqual(['map']);
    expect(env.$('#import-step .alert-warning')).toBeNull();
    expect(env.$('#import-step').textContent).not.toContain('RAGGED_ROWS');
    expect(env.$('#import-step').textContent).not.toContain('different column count');
  });

  test('completed stepper step uses accent-soft done style without text-success', async () => {
    const env = await createEnv({ hash: '#/import' });
    await uploadCsv(env, SIMPLE_CSV);
    const done = env.$('#import-stepper .nav-link[data-step="file"]');
    expect(done.classList.contains('done')).toBe(true);
    expect(done.classList.contains('text-success')).toBe(false);
    expect(env.$$('#import-stepper .nav-link.text-success').length).toBe(0);
    const wizard = fs.readFileSync(
      path.resolve(import.meta.dir, '../../src/client/templates/import-wizard.hbs'),
      'utf8'
    );
    expect(wizard).not.toContain('text-success');
    const css = fs.readFileSync(path.resolve(import.meta.dir, '../../src/client/css/app.css'), 'utf8');
    const doneBlock = /ul\.app-stepper \.nav-link\.done\s*\{([^}]*)\}/.exec(css);
    expect(doneBlock).toBeTruthy();
    expect(doneBlock[1]).toContain('background-color: var(--buu-accent-soft)');
    expect(doneBlock[1]).toContain('border-color: var(--buu-accent-soft-2)');
    expect(doneBlock[1]).toContain('color: var(--buu-accent-strong)');
    expect(doneBlock[1]).not.toContain('--buu-success');
    const badgeBlock = /ul\.app-stepper \.nav-link\.done \.badge\s*\{([^}]*)\}/.exec(css);
    expect(badgeBlock).toBeTruthy();
    expect(badgeBlock[1]).toContain('background-color: var(--buu-accent-soft-2)');
    expect(badgeBlock[1]).toContain('color: var(--buu-accent-strong)');
    expect(css).not.toContain('ul.app-stepper .nav-link.text-success');
  });

  test('header candidates cap at 10 record radios plus No header with the truncation note', async () => {
    const env = await createEnv({ hash: '#/import' });
    const lines = ['Date,Description,Amount'];
    for (let i = 1; i <= 19; i++) {
      lines.push(`2026-03-${String((i % 28) + 1).padStart(2, '0')},Row ${i},-${i}.00`);
    }
    await uploadCsv(env, lines.join('\n') + '\n');
    const radios = env.$$('input[name=headerRow]');
    const recordRadios = radios.filter((radio) => radio.id !== 'header-none');
    expect(recordRadios.length).toBe(10);
    expect(recordRadios.map((radio) => radio.value)).toEqual(['1', '2', '3', '4', '5', '6', '7', '8', '9', '10']);
    expect(env.$('#header-none')).toBeTruthy();
    const hint = env.$('#import-header-card').textContent;
    expect(hint).toContain(
      'Showing the first 10 records. Rows above the selected header will be ignored.'
    );
  });

  test('delimiter is a plain form-select labelled Delimiter without Sep addon or input group', async () => {
    const env = await createEnv({ hash: '#/import' });
    await uploadCsv(env, SIMPLE_CSV);
    const card = env.$('#import-format-card');
    const select = env.$('#opt-delimiter');
    expect(select.tagName).toBe('SELECT');
    expect(select.classList.contains('form-select')).toBe(true);
    const label = card.querySelector('label[for="opt-delimiter"]');
    expect(label).toBeTruthy();
    expect(label.textContent.trim()).toBe('Delimiter');
    expect(label.nextElementSibling).toBe(select);
    expect(card.querySelector('.input-group')).toBeNull();
    expect(card.querySelector('.input-group-text')).toBeNull();
    expect(card.textContent).not.toContain('Sep');
  });

  test('unmapped required column disables continue and shows the inline hint', async () => {
    const env = await createEnv({ hash: '#/import' });
    const csv = 'Date;Description\n2026-03-01;REWE\n2026-03-02;Cafe\n';
    await uploadCsv(env, csv);
    const amountSelect = env.$('#map-amount');
    const placeholder = amountSelect.querySelector('option[value=""]');
    expect(placeholder).toBeTruthy();
    expect(placeholder.textContent).toContain('Choose a column');
    expect(selectedOptionValue(amountSelect)).toBe('');
    expect(env.$('#to-preview').disabled).toBe(true);
    const hint = env.$('#import-mapping-card .text-danger');
    expect(hint).toBeTruthy();
    expect(hint.textContent).toContain('Choose a date, title and amount column to continue.');
  });

  test('clearing a required mapping on Map disables continue and shows the hint in place', async () => {
    const env = await createEnv({ hash: '#/import' });
    await uploadCsv(env, SIMPLE_CSV);
    expect(env.$('#to-preview').disabled).toBe(false);
    env.change(env.$('#map-amount'), '');
    expect(env.$('#to-preview').disabled).toBe(true);
    const hint = env.$('#import-mapping-card .text-danger');
    expect(hint).toBeTruthy();
    expect(hint.textContent).toContain('Choose a date, title and amount column to continue.');
    expect(activeSteps(env)).toEqual(['map']);
    expect(env.$('#commit-button')).toBeNull();
  });

  test('clicking Continue to preview enters Preview with the preview table and actions', async () => {
    const env = await createEnv({ hash: '#/import' });
    await uploadCsv(env, SIMPLE_CSV);
    env.click(env.$('#to-preview'));
    await env.waitFor(() => env.$('#import-preview-table-card'), { label: 'Preview step' });
    expect(activeSteps(env)).toEqual(['preview']);
    expect(env.$$('#import-step table.preview-table tbody tr').length).toBe(2);
    expect(env.$('#commit-button')).toBeTruthy();
    expect(env.$('#back-to-map')).toBeTruthy();
  });

  test('Back to mapping returns to Map with selected mapping and header unchanged', async () => {
    const env = await createEnv({ hash: '#/import' });
    const csv = 'Date;Description;Category;Amount\n2026-03-01;Shop;Food;-10.00\n';
    await uploadCsv(env, csv);
    env.change(env.$('#map-amount'), '3');
    env.change(env.$('#map-title'), '1');
    env.check(env.$('#header-1'), true);
    env.click(env.$('#to-preview'));
    await env.waitFor(() => env.$('#import-preview-table-card'), { label: 'Preview step' });
    expect(activeSteps(env)).toEqual(['preview']);
    env.click(env.$('#back-to-map'));
    await env.waitFor(() => env.$('#to-preview'), { label: 'Map step again' });
    expect(activeSteps(env)).toEqual(['map']);
    expect(env.$('#import-format-card')).toBeTruthy();
    expect(env.$('#import-mapping-card')).toBeTruthy();
    expect(env.$('#import-header-card')).toBeTruthy();
    expect(selectedOptionValue(env.$('#map-date'))).toBe('0');
    expect(selectedOptionValue(env.$('#map-title'))).toBe('1');
    expect(selectedOptionValue(env.$('#map-amount'))).toBe('3');
    const checked = env.$$('input[name=headerRow]').filter((r) => r.checked);
    expect(checked.map((r) => r.value)).toEqual(['1']);
  });

  test('Preview hides a preamble row above the header and shows the one-row ignored note', async () => {
    const env = await createEnv({ hash: '#/import' });
    await uploadCsv(env, PREAMBLE_CSV);
    const checked = env.$$('input[name=headerRow]').filter((r) => r.checked);
    expect(checked.map((r) => r.value)).toEqual(['2']);
    await goToPreview(env);
    const note = env.$('#ignored-before-header');
    expect(note).toBeTruthy();
    expect(note.tagName).toBe('P');
    expect(note.className).toContain('small');
    expect(note.className).toContain('text-muted');
    expect(note.className).not.toContain('alert');
    expect(note.textContent.trim()).toBe('1 row above the header is ignored.');
    expect(env.$('#import-step .app-inline-note--warning')).toBeNull();
    const rows = env.$$('#import-preview-table-card table.preview-table tbody tr');
    expect(rows.length).toBe(2);
    expect(rows[0].querySelector('td:nth-child(1)').textContent.trim()).toBe('3');
    const summaryText = env.$('#import-preview-summary-card').textContent.replace(/\s+/g, ' ').trim();
    expect(summaryText).toContain('Valid 2');
    expect(summaryText).toContain('Errors 0');
    expect(summaryText).toContain('of 2 records');
  });

  test('Preview with header row 1 has no ignored-before-header note', async () => {
    const env = await createEnv({ hash: '#/import' });
    await uploadCsv(env, PREAMBLE_CSV);
    env.check(env.$('#header-1'), true);
    await goToPreview(env);
    expect(env.$('#ignored-before-header')).toBeNull();
  });

  test('plural ignored-before-header note counts all rows above the header', async () => {
    const env = await createEnv({ hash: '#/import' });
    const csv = [
      'Preamble,one,meta',
      'Preamble,two,meta',
      'Preamble,three,meta',
      'Date,Description,Amount',
      '2026-03-01,Shop,-10.00',
      '',
    ].join('\n');
    await uploadCsv(env, csv);
    await goToPreview(env);
    expect(env.$('#ignored-before-header').textContent.trim()).toBe('3 rows above the header are ignored.');
  });

  test('invalid pre-header dates are absent from Preview and do not count as errors', async () => {
    const env = await createEnv({ hash: '#/import' });
    const csv = [
      'not-a-date,Preheader,-1.00',
      'Date,Description,Amount',
      '2026-03-01,Good,-10.00',
      '',
    ].join('\n');
    await uploadCsv(env, csv);
    await goToPreview(env);
    const table = env.$('#import-preview-table-card');
    expect(table.textContent).not.toContain('Preheader');
    const rows = env.$$('#import-preview-table-card tbody tr');
    expect(rows.length).toBe(1);
    expect(rows[0].querySelector('td:nth-child(1)').textContent.trim()).toBe('3');
    expect(env.$('#import-preview-summary-card').textContent).toContain('Errors 0');
  });

  test('Preview summary card sits before the table card with badges, note, warnings and controls', async () => {
    const env = await createEnv({ hash: '#/import' });
    const csv = [
      'Preamble',
      'Date,Description,Amount',
      '2026-03-01,One',
      '',
    ].join('\n');
    await uploadCsv(env, csv);
    await goToPreview(env);
    const cardIds = env.$$('#import-step .card').map((card) => card.id);
    expect(cardIds).toEqual(['import-preview-summary-card', 'import-preview-table-card']);
    expect(Array.from(env.$('#import-step').children).map((el) => el.id)).toEqual([
      'import-preview-summary-card',
      'import-preview-table-card',
      'import-actions',
    ]);

    const summary = env.$('#import-preview-summary-card');
    const table = env.$('#import-preview-table-card');
    const summaryHead = summary.querySelector('.app-card-head');
    expect(summaryHead).toBeTruthy();
    expect(summaryHead.querySelector('h2.app-card-title').textContent.trim()).toBe('Summary');
    expect(env.$$('#import-step h6.card-title').length).toBe(0);
    expect(summary.querySelector('.badge.bg-success')).toBeTruthy();
    expect(summary.querySelector('.badge.bg-warning')).toBeTruthy();
    expect(summary.querySelector('.badge.bg-danger')).toBeTruthy();
    expect(summary.querySelector('.alert')).toBeNull();
    expect(summary.querySelector('#opt-duplicates')).toBeNull();
    const note = summary.querySelector('#ignored-before-header');
    expect(note).toBeTruthy();
    expect(note.tagName).toBe('P');
    expect(note.classList.contains('small')).toBe(true);
    expect(note.classList.contains('text-muted')).toBe(true);
    expect(note.classList.contains('alert')).toBe(false);
    const warningNote = summary.querySelector('.app-inline-note.app-inline-note--warning');
    expect(warningNote).toBeTruthy();
    expect(warningNote.getAttribute('role')).toBe('note');
    const warningLines = warningNote.querySelectorAll('.import-warning[data-code]');
    expect(warningLines.length).toBe(1);
    expect(warningLines[0].getAttribute('data-code')).toBe('RAGGED_ROWS');
    expect(warningLines[0].querySelector('.badge')).toBeNull();
    expect(warningLines[0].textContent).not.toContain('RAGGED_ROWS');
    expect(warningLines[0].textContent).not.toContain('(1)');
    expect(env.$('#import-step .progress')).toBeNull();

    const css = fs.readFileSync(path.resolve(import.meta.dir, '../../src/client/css/app.css'), 'utf8');
    const warningBlock = /\.app-inline-note--warning\s*\{([^}]*)\}/.exec(css);
    expect(warningBlock).toBeTruthy();
    expect(warningBlock[1]).toContain('background-color: var(--buu-warning-soft)');
    expect(warningBlock[1]).toContain('border-left-color: var(--buu-warning)');

    const tableHead = table.querySelector('.app-card-head');
    expect(tableHead).toBeTruthy();
    expect(tableHead.querySelector('h2.app-card-title').textContent.trim()).toBe('Preview');
    expect(tableHead.querySelector('#opt-duplicates')).toBeTruthy();
    expect(table.querySelector('table.preview-table')).toBeTruthy();
    expect(table.querySelector('#commit-button')).toBeNull();
    expect(table.querySelector('#back-to-map')).toBeNull();

    const actions = env.$('#import-actions');
    expect(actions).toBeTruthy();
    expect(actions.closest('.card')).toBeNull();
    expect(Array.from(actions.querySelectorAll('button')).map((b) => b.id)).toEqual([
      'back-to-map',
      'commit-button',
    ]);
    expect(actions.querySelector('#back-to-map').textContent.trim()).toBe('Back to mapping');
    expect(actions.querySelector('#commit-button').textContent.replace(/\s+/g, ' ').trim()).toContain(
      'Import '
    );
  });

  test('Preview hides RAGGED_ROWS when only a pre-header row is ragged', async () => {
    const env = await createEnv({ hash: '#/import' });
    const csv = [
      'Preamble,one,extra,cells',
      'Date,Description,Amount',
      '2026-03-01,Shop,-10.00',
      '2026-03-02,Cafe,-5.00',
      '',
    ].join('\n');
    await uploadCsv(env, csv);
    const checked = env.$$('input[name=headerRow]').filter((r) => r.checked);
    expect(checked.map((r) => r.value)).toEqual(['2']);
    await goToPreview(env);
    expect(env.$('.import-warning[data-code="RAGGED_ROWS"]')).toBeNull();
    expect(env.$('#import-step').textContent).not.toContain('RAGGED_ROWS');
    expect(env.$('#import-step .app-inline-note--warning')).toBeNull();
  });

  test('Preview shows one compact singular RAGGED_ROWS warning line for a ragged post-header row', async () => {
    const env = await createEnv({ hash: '#/import' });
    const csv = [
      'Date,Description,Amount',
      '2026-03-01,Shop,-10.00',
      '2026-03-02,Cafe,-5.00',
      '2026-03-03,Extra,-1.00,oops',
      '',
    ].join('\n');
    await uploadCsv(env, csv);
    await goToPreview(env);
    const warnings = env.$$('.import-warning[data-code="RAGGED_ROWS"]');
    expect(warnings.length).toBe(1);
    expect(warnings[0].textContent.trim()).toBe(
      '1 record has a different column count than the header'
    );
    expect(warnings[0].textContent).not.toContain('RAGGED_ROWS');
    expect(warnings[0].textContent).not.toContain('(1)');
    expect(warnings[0].querySelector('.badge')).toBeNull();
    expect(env.$('#import-step .progress')).toBeNull();
  });

  test('changing the date format updates the preview only after clicking Continue to preview', async () => {
    const env = await createEnv({ hash: '#/import' });
    const csv = 'Date;Description;Amount\n03/04/2026;One;-10.00\n05/06/2026;Two;-20.00\n';
    await uploadCsv(env, csv);
    const formatSelect = env.$('#opt-date-format');
    const currentFormat = selectedOptionValue(formatSelect);
    const targetFormat = currentFormat === 'MM/DD/YYYY' ? 'DD/MM/YYYY' : 'MM/DD/YYYY';
    expect(['DD/MM/YYYY', 'MM/DD/YYYY']).toContain(currentFormat);
    const callsBefore = env.fetchLog.length;
    const appElement = env.document.getElementById('app');
    env.change(formatSelect, targetFormat);
    await sleep(350);
    expect(activeSteps(env)).toEqual(['map']);
    expect(env.$('#commit-button')).toBeNull();
    expect(env.fetchLog.length).toBe(callsBefore);
    env.click(env.$('#to-preview'));
    await env.waitFor(() => env.$('#import-preview-table-card'), { label: 'Preview after format change' });
    const firstDate = env.$('#import-preview-table-card tbody tr:first-child td:nth-child(3)').textContent.trim();
    expect(firstDate).toBe(targetFormat === 'MM/DD/YYYY' ? '2026-03-04' : '2026-04-03');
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
    await goToPreview(env);
    const summaryText = env.$('#import-preview-summary-card').textContent;
    expect(summaryText).toContain('Errors 3');
    expect(summaryText).toContain('Valid 2');
    const rows = env.$$('#import-preview-table-card tbody tr');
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
    await goToPreview(env);
    await env.waitFor(() => !env.$('#commit-button').disabled, { label: 'commit button enabled' });
    const callsBefore = env.fetchLog.length;
    env.click(env.$('#commit-button'));
    await env.waitFor(() => env.$('#start-over'), { label: 'Done step', timeout: 4000 });
    expect(activeSteps(env)).toEqual(['result']);
    const stepText = env.$('#import-step').textContent.replace(/\s+/g, ' ').trim();
    expect(stepText).toContain('Import complete.');
    expect(stepText).toContain('2Imported');
    expect(stepText).toContain('0Rows with errors');
    expect(stepText).toContain('groceries × 1');
    expect(stepText).toContain('1 transaction(s) had no matching tag rule.');
    expect(env.$('#import-step a[href="#/transactions"]')).toBeNull();
    expect(env.$('#import-step a[href^="#/reports/"]')).toBeNull();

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

  test('Preview row tags and Done tags rendered as app-tag chips with stored colors', async () => {
    const db = openDatabase(':memory:');
    const groceries = await seedTag(db, 'groceries', '#198754');
    await seedRule(db, { tagId: groceries, pattern: 'REWE' });
    const env = await createEnv({ hash: '#/import', db });
    await uploadCsv(env, SIMPLE_CSV);
    await goToPreview(env);
    const previewChip = env.$('#import-preview-table-card tbody span.badge.rounded-pill.app-tag');
    expect(previewChip).toBeTruthy();
    expect(previewChip.textContent.trim()).toBe('groceries');
    const previewDot = previewChip.querySelector('span.app-tag-dot');
    expect(previewDot).toBeTruthy();
    expect(previewDot.getAttribute('style')).toContain('#198754');
    expect(env.$('#import-preview-table-card .bg-info-subtle')).toBeNull();
    expect(env.$('#import-preview-table-card .text-info-emphasis')).toBeNull();

    await env.waitFor(() => !env.$('#commit-button').disabled, { label: 'commit enabled' });
    env.click(env.$('#commit-button'));
    await env.waitFor(() => env.$('#start-over'), { label: 'Done', timeout: 4000 });
    const doneChip = env.$('#import-step li span.badge.rounded-pill.app-tag');
    expect(doneChip).toBeTruthy();
    expect(doneChip.textContent.trim()).toBe('groceries');
    const doneDot = doneChip.querySelector('span.app-tag-dot');
    expect(doneDot).toBeTruthy();
    expect(doneDot.getAttribute('style')).toContain('#198754');
    const itemText = doneChip.closest('li').textContent.replace(/\s+/g, ' ').trim();
    expect(itemText).toContain('groceries × 1');
    expect(env.$('#import-step .bg-info-subtle')).toBeNull();
    expect(env.$('#import-step .text-info-emphasis')).toBeNull();
  });

  test('pre-header titles never receive tags or appear in commit tag counts', async () => {
    const db = openDatabase(':memory:');
    const groceries = await seedTag(db, 'groceries', '#198754');
    await seedRule(db, { tagId: groceries, pattern: 'REWE' });
    const env = await createEnv({ hash: '#/import', db });
    const csv = [
      '2026-03-01,REWE,-10.00',
      'Date,Description,Amount',
      '2026-03-02,Cafe,-5.00',
      '',
    ].join('\n');
    await uploadCsv(env, csv);
    await goToPreview(env);
    await env.waitFor(() => !env.$('#commit-button').disabled, { label: 'commit enabled' });
    env.click(env.$('#commit-button'));
    await env.waitFor(() => env.$('#start-over'), { label: 'Done', timeout: 4000 });
    const stepText = env.$('#import-step').textContent;
    expect(stepText).not.toContain('groceries');
    const txs = storeFor(env).getAll('transaction');
    expect(txs).toHaveLength(1);
    expect(txs[0].title).toBe('Cafe');
    expect(txs[0].sourceRow).toBe(3);
    expect(txs[0].tags).toEqual([]);
    const batch = storeFor(env).getAll('import_batch')[0];
    expect(batch.rowCount).toBe(1);
  });

  test('preview table shows records from the header onwards with their original record numbers', async () => {
    const env = await createEnv({ hash: '#/import' });
    await uploadCsv(env, PREAMBLE_CSV);
    await goToPreview(env);
    const rows = env.$$('#import-preview-table-card tbody tr');
    expect(rows.map((row) => row.querySelector('td:nth-child(1)').textContent.trim())).toEqual(['3', '4']);
  });

  test('toggling duplicate rows on Preview recomputes counts without leaving Preview', async () => {
    const env = await createEnv({ hash: '#/import' });
    const csv = [
      'Date,Description,Amount',
      '2026-03-01,Coffee,-4.50',
      '2026-03-01,Coffee,-4.50',
      '',
    ].join('\n');
    await uploadCsv(env, csv);
    await goToPreview(env);
    const summaryText = () =>
      env.$('#import-preview-summary-card').textContent.replace(/\s+/g, ' ').trim();
    expect(summaryText()).toContain('Valid 1');
    expect(summaryText()).toContain('Duplicates 1');
    expect(env.$('#commit-button').textContent.replace(/\s+/g, ' ').trim()).toContain('Import 1 transactions');
    env.check(env.$('#opt-duplicates'), true);
    await env.waitFor(
      () => env.$('#commit-button') && env.$('#commit-button').textContent.replace(/\s+/g, ' ').includes('Import 2 transactions'),
      { label: 'duplicate import count update' }
    );
    expect(activeSteps(env)).toEqual(['preview']);
    expect(summaryText()).toContain('Valid 1');
    expect(summaryText()).toContain('Duplicates 1');
    expect(env.$('#opt-duplicates').checked).toBe(true);
  });

  test('changing the delimiter on Map stays on Map with no preview until Continue is clicked', async () => {
    const env = await createEnv({ hash: '#/import' });
    await uploadCsv(env, SIMPLE_CSV);
    const callsBefore = env.fetchLog.length;
    env.change(env.$('#opt-delimiter'), ',');
    await sleep(350);
    expect(activeSteps(env)).toEqual(['map']);
    expect(env.$('#commit-button')).toBeNull();
    expect(env.$('#import-preview-table-card')).toBeNull();
    expect(env.fetchLog.length).toBe(callsBefore);
    expect(selectedOptionValue(env.$('#opt-delimiter'))).toBe(',');
    env.click(env.$('#to-preview'));
    await env.waitFor(() => env.$('#import-preview-table-card'), { label: 'Preview after delimiter change' });
    expect(activeSteps(env)).toEqual(['preview']);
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
    await goToPreview(env);
    await env.waitFor(() => !env.$('#commit-button').disabled, { label: 'preview ready' });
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

  test('leaving with an uncommitted Preview shows a discard modal without any server discard call', async () => {
    const env = await createEnv({ hash: '#/import' });
    await uploadCsv(env, SIMPLE_CSV);
    await goToPreview(env);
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

  test('leaving from Map shows the discard modal and discarding returns to File', async () => {
    const env = await createEnv({ hash: '#/import' });
    await uploadCsv(env, SIMPLE_CSV);
    env.window.location.hash = '#/transactions';
    const discardButton = await env.waitFor(() => env.$('[data-role=discard]'), { label: 'discard modal from map' });
    env.click(discardButton);
    await env.waitFor(() => env.$('#transactions-modals'), { label: 'transactions view' });
    await env.goto('#/import');
    await env.waitFor(() => env.$('#file-input'), { label: 'file step restored' });
    expect(activeSteps(env)).toEqual(['file']);
    expect(env.$('[data-role=discard]')).toBeNull();
  });

  test('Done shows Start over with no Transactions or Yearly report links', async () => {
    const env = await createEnv({ hash: '#/import' });
    await uploadCsv(env, SIMPLE_CSV);
    await goToPreview(env);
    await env.waitFor(() => !env.$('#commit-button').disabled, { label: 'commit enabled' });
    env.click(env.$('#commit-button'));
    await env.waitFor(() => env.$('#start-over'), { label: 'Done', timeout: 4000 });
    expect(env.$('#start-over')).toBeTruthy();
    const actions = env.$('#import-actions');
    expect(actions).toBeTruthy();
    expect(actions.closest('.card')).toBeNull();
    expect(actions.querySelector('#start-over')).toBeTruthy();
    expect(Array.from(actions.querySelectorAll('button')).map((b) => b.id)).toEqual(['start-over']);
    expect(env.$('#import-step').querySelector('a[href="#/transactions"]')).toBeNull();
    expect(env.$('#import-step').querySelector('a[href^="#/reports/"]')).toBeNull();
    expect(env.$('#import-step').textContent).not.toContain('Yearly report');
    expect(env.$('#import-step').textContent).not.toContain('Transactions');
  });

  test('navigating away from Done and back to Import renders a fresh File step with no discard modal', async () => {
    const env = await createEnv({ hash: '#/import' });
    await uploadCsv(env, SIMPLE_CSV);
    await goToPreview(env);
    await env.waitFor(() => !env.$('#commit-button').disabled, { label: 'commit enabled' });
    env.click(env.$('#commit-button'));
    await env.waitFor(() => env.$('#start-over'), { label: 'Done', timeout: 4000 });
    await env.goto('#/transactions');
    await env.waitFor(() => env.$('#transactions-modals'), { label: 'transactions view' });
    expect(env.$('[data-role=discard]')).toBeNull();
    await env.goto('#/import');
    await env.waitFor(() => env.$('#file-input'), { label: 'fresh File step' });
    expect(activeSteps(env)).toEqual(['file']);
    expect(env.$('[data-role=discard]')).toBeNull();
  });

  test('a fresh environment at #/import after a committed import renders the File step', async () => {
    const db = openDatabase(':memory:');
    const env = await createEnv({ hash: '#/import', db });
    await uploadCsv(env, SIMPLE_CSV);
    await goToPreview(env);
    await env.waitFor(() => !env.$('#commit-button').disabled, { label: 'commit enabled' });
    env.click(env.$('#commit-button'));
    await env.waitFor(() => env.$('#start-over'), { label: 'Done', timeout: 4000 });
    const refresh = await createEnv({ hash: '#/import', db });
    await refresh.waitFor(() => refresh.$('#file-input'), { label: 'File step after refresh' });
    expect(activeSteps(refresh)).toEqual(['file']);
  });

  test('Start over from Done resets to File with no completed stepper steps', async () => {
    const env = await createEnv({ hash: '#/import' });
    await uploadCsv(env, SIMPLE_CSV);
    await goToPreview(env);
    await env.waitFor(() => !env.$('#commit-button').disabled, { label: 'commit enabled' });
    env.click(env.$('#commit-button'));
    await env.waitFor(() => env.$('#start-over'), { label: 'Done', timeout: 4000 });
    env.click(env.$('#start-over'));
    await env.waitFor(() => env.$('#file-input'), { label: 'File step after Start over' });
    expect(activeSteps(env)).toEqual(['file']);
    expect(env.$$('#import-stepper .nav-link.done').length).toBe(0);
    expect(env.$$('#import-stepper .nav-link.text-success').length).toBe(0);
  });

  test('re-uploading the same CSV after commit detects duplicates locally and imported data shows in views', async () => {
    const env = await createEnv({ hash: '#/import' });
    await uploadCsv(env, SIMPLE_CSV);
    await goToPreview(env);
    await env.waitFor(() => !env.$('#commit-button').disabled, { label: 'initial preview' });
    env.click(env.$('#commit-button'));
    await env.waitFor(() => env.$('#start-over'), { label: 'result step', timeout: 4000 });
    env.click(env.$('#start-over'));
    await env.waitFor(() => env.$('#file-input'), { label: 'file step again' });
    const callsBefore = env.fetchLog.length;
    await uploadCsv(env, SIMPLE_CSV);
    env.click(env.$('#to-preview'));
    await env.waitFor(
      () =>
        env.$('#import-preview-summary-card') &&
        env.$('#import-preview-summary-card').textContent.includes('Duplicates 2'),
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
    await goToPreview(env);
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

  test('upload and preview send zero API requests', async () => {
    const env = await createEnv({ hash: '#/import' });
    await env.waitFor(() => env.$('#file-input'), { label: 'File step' });
    const callsBefore = env.fetchLog.length;
    await uploadCsv(env, SIMPLE_CSV);
    await goToPreview(env);
    expect(env.fetchLog.length).toBe(callsBefore);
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
    await goToPreview(env);
    await env.waitFor(() => !env.$('#commit-button').disabled, { label: 'commit enabled' });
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
      expect(activeSteps(env)).toEqual(['preview']);
    } finally {
      api.records.batch = originalBatch;
    }
  }, 15000);
});

describe('041 Header-row selection & mapping domain (local)', () => {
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

  test('header radios cap at 10 candidates, default to the suggested record and keep 6-column selects', async () => {
    const env = await createEnv({ hash: '#/import' });
    await uploadCsv(env, SIX_COL_CSV);
    expect(env.$('#opt-header-row')).toBeNull();
    const recordRadios = env.$$('input[name=headerRow]').filter((radio) => radio.id !== 'header-none');
    expect(recordRadios.map((radio) => radio.value)).toEqual(['1', '2', '3', '4', '5', '6', '7', '8', '9', '10']);
    expect(env.$('#header-none')).toBeTruthy();
    const checked = env.$$('input[name=headerRow]').filter((r) => r.checked);
    expect(checked.map((r) => r.value)).toEqual(['3']);
    for (const id of ['#map-date', '#map-title', '#map-amount']) {
      const options = env.$$(id + ' option');
      expect(options.length).toBe(6);
      expect(options.map((o) => o.getAttribute('value'))).toEqual(['0', '1', '2', '3', '4', '5']);
    }
  });

  test('selecting header record 4 updates labels and preserves mapping without preview or network', async () => {
    const env = await createEnv({ hash: '#/import' });
    await uploadCsv(env, SIX_COL_CSV);
    expect(selectedOptionValue(env.$('#map-date'))).toBe('2');
    expect(selectedOptionValue(env.$('#map-title'))).toBe('1');
    expect(selectedOptionValue(env.$('#map-amount'))).toBe('3');
    const callsBefore = env.fetchLog.length;
    env.check(env.$('#header-4'), true);
    await env.waitFor(() => env.$$('#map-date option').some((o) => o.textContent.includes('REWE')), {
      label: 'labels from record 4',
    });
    const labels = env.$$('#map-date option').map((o) => o.textContent.trim());
    expect(labels).toEqual([
      '1. 2026-03-01',
      '2. REWE',
      '3. 2026-03-01',
      '4. -42,10',
      '5. 100',
      '6. EUR',
    ]);
    expect(selectedOptionValue(env.$('#map-date'))).toBe('2');
    expect(selectedOptionValue(env.$('#map-title'))).toBe('1');
    expect(selectedOptionValue(env.$('#map-amount'))).toBe('3');
    const checked = env.$$('input[name=headerRow]').filter((r) => r.checked);
    expect(checked.map((r) => r.value)).toEqual(['4']);
    await sleep(350);
    expect(env.fetchLog.length).toBe(callsBefore);
    expect(activeSteps(env)).toEqual(['map']);
    expect(env.$('#commit-button')).toBeNull();
  });

  test('selecting No header labels columns Column 1..6 and preserves mapping values', async () => {
    const env = await createEnv({ hash: '#/import' });
    await uploadCsv(env, SIX_COL_CSV);
    const callsBefore = env.fetchLog.length;
    env.check(env.$('#header-none'), true);
    await env.waitFor(() => env.$('#map-date option').textContent.includes('Column 1'), {
      label: 'No header labels',
    });
    expect(env.$$('#map-date option').map((o) => o.textContent.trim())).toEqual([
      '1. Column 1',
      '2. Column 2',
      '3. Column 3',
      '4. Column 4',
      '5. Column 5',
      '6. Column 6',
    ]);
    expect(selectedOptionValue(env.$('#map-date'))).toBe('2');
    expect(selectedOptionValue(env.$('#map-title'))).toBe('1');
    expect(selectedOptionValue(env.$('#map-amount'))).toBe('3');
    await sleep(350);
    expect(env.fetchLog.length).toBe(callsBefore);
    expect(activeSteps(env)).toEqual(['map']);
    expect(env.$('#commit-button')).toBeNull();
  });

  test('a suggested header beyond the first 10 records clamps to record 1 with no record lookup request', async () => {
    const env = await createEnv({ hash: '#/import' });
    const lines = [];
    for (let i = 1; i <= 11; i++) lines.push(`P${i};foo;bar`);
    lines.push('Datum;Beschreibung;Betrag');
    lines.push('2026-03-01;REWE;-42,10');
    await uploadCsv(env, lines.join('\n') + '\n');
    const checked = env.$$('input[name=headerRow]').filter((r) => r.checked);
    expect(checked.map((r) => r.value)).toEqual(['1']);
    expect(env.$$('input[name=headerRow]').filter((r) => r.id !== 'header-none').length).toBe(10);
    expect(selectedOptionValue(env.$('#map-date'))).toBe('0');
    expect(selectedOptionValue(env.$('#map-title'))).toBe('1');
    expect(selectedOptionValue(env.$('#map-amount'))).toBe('2');
    expect(env.$$('#map-date option')[0].textContent.trim()).toBe('1. P1');
    expect(env.fetchLog.some((f) => f.url.includes('/records/'))).toBe(false);
    expect(env.fetchLog.some((f) => f.url.includes('/api/imports'))).toBe(false);
  });

  test('changing header row preserves mapping values and updates labels immediately', async () => {
    const env = await createEnv({ hash: '#/import' });
    await uploadCsv(env, SIX_COL_CSV);
    expect(selectedOptionValue(env.$('#map-date'))).toBe('2');
    expect(selectedOptionValue(env.$('#map-title'))).toBe('1');
    expect(selectedOptionValue(env.$('#map-amount'))).toBe('3');
    env.check(env.$('#header-4'), true);
    expect(selectedOptionValue(env.$('#map-date'))).toBe('2');
    expect(selectedOptionValue(env.$('#map-title'))).toBe('1');
    expect(selectedOptionValue(env.$('#map-amount'))).toBe('3');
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
    await goToPreview(env);
    expect(env.fetchLog.length).toBe(callsBefore);
    const firstRow = env.$('#import-preview-table-card tbody tr');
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
    await goToPreview(env);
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
    await goToPreview(env);
    const callsBefore = env.fetchLog.length;
    env.click(env.$('#back-to-map'));
    await env.waitFor(() => env.$('#map-title'), { label: 'Map after back' });
    env.change(env.$('#map-title'), '2');
    // The "Note" header also matches the optional comment synonym (043); clear
    // it so the title cell is not duplicated by a comment excerpt.
    env.change(env.$('#map-comment'), '');
    env.click(env.$('#to-preview'));
    await env.waitFor(() => env.$('#import-preview-table-card'), { label: 'Preview after mapping change' });
    await env.waitFor(
      () => {
        const cell = env.$('#import-preview-table-card tbody tr td:nth-child(4)');
        return cell && cell.textContent.trim() === 'Payment ***';
      },
      { label: 'preview title redacted after mapping change', timeout: 2000 }
    );
    expect(env.fetchLog.length).toBe(callsBefore);
  });

  test('empty rules render the wizard directly and leave titles unredacted', async () => {
    const env = await createEnv({ hash: '#/import' });
    await env.waitFor(() => env.$('#file-input'), { label: 'wizard' });
    await uploadCsv(env, REDACTION_CSV);
    await goToPreview(env);
    expect(env.$('#import-preview-table-card tbody tr td:nth-child(4)').textContent.trim()).toBe(
      'Payment John Smith'
    );
  });
});

describe('043 CSV import comment and tags mapping (local)', () => {
  const BUUJAI_CSV = [
    'date,title,amount,comment,tags',
    '2026-03-01,REWE Einkauf,-42.10,"  weekly\r\nshop  ",groceries;NewTag;newtag',
    '2026-03-02,Cafe,-3.50,,Extras',
    '',
  ].join('\n');

  test('map step shows six mapping fields and preselects comment/tags from header synonyms', async () => {
    const env = await createEnv({ hash: '#/import' });
    await uploadCsv(env, BUUJAI_CSV, 'buujai-transactions-2026-03-01.csv');
    for (const id of ['#map-date', '#map-title', '#map-amount', '#map-sign', '#map-comment', '#map-tags']) {
      expect(env.$(id), id).toBeTruthy();
    }
    expect(selectedOptionValue(env.$('#map-comment'))).toBe('3');
    expect(selectedOptionValue(env.$('#map-tags'))).toBe('4');
    expect(env.$('#to-preview').disabled).toBe(false);
    const labels = env.$$('#import-mapping-card label').map((l) => l.textContent.trim());
    expect(labels).toEqual([
      'Date column',
      'Title column',
      'Amount column',
      'Sign column (optional)',
      'Comment column (optional)',
      'Tags column (optional)',
    ]);
    // Each optional select includes a None choice plus every column.
    for (const id of ['#map-sign', '#map-comment', '#map-tags']) {
      const values = env.$$(id + ' option').map((o) => o.getAttribute('value'));
      expect(values).toEqual(['', '0', '1', '2', '3', '4']);
      expect(env.$(id + ' option[value=""]').textContent.trim()).toBe('None');
    }

    // Clearing optional mappings keeps Continue enabled and leaves them unset.
    env.change(env.$('#map-comment'), '');
    env.change(env.$('#map-tags'), '');
    expect(selectedOptionValue(env.$('#map-comment'))).toBe('');
    expect(selectedOptionValue(env.$('#map-tags'))).toBe('');
    expect(env.$('#to-preview').disabled).toBe(false);
    env.click(env.$('#to-preview'));
    await env.waitFor(() => env.$('#import-preview-table-card'), { label: 'preview without optional mappings' });
    const rows = env.$$('#import-preview-table-card tbody tr');
    expect(rows).toHaveLength(2);
    expect(rows[0].querySelector('.app-transaction-comment')).toBeNull();
    expect(rows[0].querySelector('td:nth-child(6)').textContent.trim()).toBe('');
    expect(env.$('#import-preview-summary-card').textContent).not.toContain('new tag(s)');
  });

  test('preview shows comments, union of rule/imported tags and the NEW_TAGS warning; commit creates tags and manual assignments', async () => {
    const db = openDatabase(':memory:');
    const groceries = await seedTag(db, 'groceries', '#198754');
    await seedRule(db, { tagId: groceries, pattern: 'REWE' });
    const env = await createEnv({ hash: '#/import', db });
    await uploadCsv(env, BUUJAI_CSV, 'buujai-transactions.csv');
    await goToPreview(env);

    const previewRows = env.$$('#import-preview-table-card tbody tr');
    expect(previewRows).toHaveLength(2);
    const commentEl = previewRows[0].querySelector('td:nth-child(4) .app-transaction-comment');
    expect(commentEl).toBeTruthy();
    expect(commentEl.textContent).toBe('weekly\nshop');
    const row1Tags = Array.from(previewRows[0].querySelectorAll('td:nth-child(6) .app-tag')).map((el) => el.textContent.trim());
    expect(row1Tags).toEqual(['groceries', 'NewTag']);
    const row2Tags = Array.from(previewRows[1].querySelectorAll('td:nth-child(6) .app-tag')).map((el) => el.textContent.trim());
    expect(row2Tags).toEqual(['Extras']);
    const warning = env.$('.import-warning[data-code="NEW_TAGS"]');
    expect(warning).toBeTruthy();
    expect(warning.textContent.trim()).toBe('2 new tag(s) will be created on import');

    // Store views captured before preview/commit are not mutated.
    const store = storeFor(env);
    const existingTagView = store.get(groceries);
    const tagSnapshot = JSON.stringify(existingTagView);

    await env.waitFor(() => !env.$('#commit-button').disabled, { label: 'commit enabled' });
    const callsBefore = env.fetchLog.length;
    env.click(env.$('#commit-button'));
    await env.waitFor(() => env.$('#start-over'), { label: 'Done step', timeout: 4000 });

    expect(JSON.stringify(store.get(groceries))).toBe(tagSnapshot);
    expect(store.get(groceries)).toBe(existingTagView);
    const tags = store.getAll('tag');
    expect(tags.map((t) => t.name).sort()).toEqual(['Extras', 'NewTag', 'groceries']);
    expect(store.get(groceries).color).toBe('#198754');
    expect(tags.find((t) => t.name === 'NewTag').color).toBe('#6c757d');
    expect(tags.find((t) => t.name === 'Extras').color).toBe('#6c757d');

    const transactions = store.getAll('transaction');
    expect(transactions).toHaveLength(2);
    const rewe = transactions.find((t) => t.title === 'REWE Einkauf');
    expect(rewe.comment).toBe('weekly\nshop');
    expect(rewe.tags).toHaveLength(2);
    expect(rewe.tags.find((a) => a.tagId === groceries).source).toBe('manual');
    expect(rewe.tags.find((a) => a.tagId === tags.find((t) => t.name === 'NewTag').id).source).toBe('manual');
    const cafe = transactions.find((t) => t.title === 'Cafe');
    expect(cafe.comment).toBe('');
    expect(cafe.tags).toHaveLength(1);
    expect(cafe.tags[0].source).toBe('manual');

    const batches = store.getAll('import_batch');
    expect(batches).toHaveLength(1);
    expect(batches[0].options.mapping).toEqual({
      date: 0,
      title: 1,
      amount: 2,
      sign: null,
      comment: 3,
      tags: 4,
    });
    expect(batches[0].warnings.some((w) => w.code === 'NEW_TAGS')).toBe(true);
    expect(batches[0].importedCount).toBe(2);

    const resultText = env.$('#import-step').textContent.replace(/\s+/g, ' ');
    expect(resultText).toContain('groceries × 1');
    expect(resultText).toContain('NewTag × 1');
    expect(resultText).toContain('Extras × 1');

    const calls = env.fetchLog.slice(callsBefore);
    expect(calls.length).toBeGreaterThan(0);
    for (const call of calls) {
      expect(call.url).toBe('/api/records/batch');
      for (const text of ['REWE', 'Cafe', 'weekly', 'groceries', 'NewTag', 'Extras', 'buujai-transactions.csv']) {
        expect(String(call.body)).not.toContain(text);
      }
    }
    const dbDump = JSON.stringify(env.db.query('SELECT * FROM encrypted_records').all());
    for (const text of ['REWE', 'Cafe', 'weekly', 'groceries', 'NewTag', 'Extras', 'buujai-transactions.csv']) {
      expect(dbDump).not.toContain(text);
    }
  });

  test('unmapped bank CSV behavior and duplicate default stay unchanged; duplicates import with comments and tags when enabled', async () => {
    const db = openDatabase(':memory:');
    const groceries = await seedTag(db, 'groceries', '#198754');
    await seedRule(db, { tagId: groceries, pattern: 'REWE' });
    const env = await createEnv({ hash: '#/import', db });
    const csv = [
      'Date;Description;Amount;Comment;Tags',
      '2026-03-01;REWE Einkauf;-42.10;bank note;"groceries;NewTag"',
      '2026-03-02;Cafe;-3.50;cafe note;Extras',
      '',
    ].join('\n');
    await uploadCsv(env, csv);
    // Semicolon-delimited: the Tags cell "groceries;NewTag" is the 5th column.
    expect(selectedOptionValue(env.$('#map-comment'))).toBe('3');
    expect(selectedOptionValue(env.$('#map-tags'))).toBe('4');
    await goToPreview(env);
    expect(env.$('#opt-duplicates').checked).toBe(false);
    await env.waitFor(() => !env.$('#commit-button').disabled, { label: 'first commit enabled' });
    env.click(env.$('#commit-button'));
    await env.waitFor(() => env.$('#start-over'), { label: 'first Done', timeout: 4000 });

    // Re-importing the same file defaults to skipping duplicates.
    env.click(env.$('#start-over'));
    await env.waitFor(() => env.$('#file-input'), { label: 'File step again' });
    await uploadCsv(env, csv);
    await goToPreview(env);
    await env.waitFor(
      () => env.$('#import-preview-summary-card').textContent.includes('Duplicates 2'),
      { label: 'duplicate preview' }
    );
    expect(env.$('#opt-duplicates').checked).toBe(false);
    expect(env.$('#commit-button').disabled).toBe(true);

    // Turning on "Import duplicate rows" imports them with comments and tags.
    env.check(env.$('#opt-duplicates'), true);
    await env.waitFor(() => !env.$('#commit-button').disabled, { label: 'duplicate commit enabled' });
    expect(env.$('#commit-button').textContent.replace(/\s+/g, ' ').trim()).toContain('Import 2 transactions');
    env.click(env.$('#commit-button'));
    await env.waitFor(
      () => env.$$('.toast-body').length >= 0 && env.$('#start-over'),
      { label: 'second Done', timeout: 4000 }
    );
    const store = storeFor(env);
    expect(store.getAll('transaction')).toHaveLength(4);
    expect(store.getAll('tag').map((t) => t.name).sort()).toEqual(['Extras', 'NewTag', 'groceries']);
    const cafeDuplicates = store.getAll('transaction').filter((t) => t.title === 'Cafe');
    expect(cafeDuplicates).toHaveLength(2);
    for (const tx of cafeDuplicates) {
      expect(tx.comment).toBe('cafe note');
      expect(tx.tags).toHaveLength(1);
      expect(tx.tags[0].source).toBe('manual');
    }
    const batches = store.getAll('import_batch');
    expect(batches).toHaveLength(2);
    expect(batches[1].options.duplicates).toBe('import');
  });

  test('invalid comment and tag cells are row errors and create no tags or transactions', async () => {
    const db = openDatabase(':memory:');
    const env = await createEnv({ hash: '#/import', db });
    const longComment = 'c'.repeat(2001);
    const longTag = 't'.repeat(65);
    const csv = [
      'date,title,amount,comment,tags',
      `2026-03-01,Too Long Comment,-1.00,${longComment},GoodTag`,
      `2026-03-02,Too Long Tag,-2.00,note,${longTag}`,
      '2026-03-03,Valid Row,-3.00,ok,ValidTag',
      '',
    ].join('\n');
    await uploadCsv(env, csv);
    await goToPreview(env);
    const rows = env.$$('#import-preview-table-card tbody tr');
    expect(rows).toHaveLength(3);
    expect(rows[0].querySelector('.badge.bg-danger')).toBeTruthy();
    expect(rows[0].textContent).toContain('COMMENT_TOO_LONG');
    expect(rows[0].textContent).toContain('more than 2000 characters long');
    expect(rows[1].querySelector('.badge.bg-danger')).toBeTruthy();
    expect(rows[1].textContent).toContain('INVALID_TAGS');
    expect(rows[2].querySelector('.badge.bg-success')).toBeTruthy();
    expect(env.$('#import-preview-summary-card').textContent).toContain('Errors 2');
    await env.waitFor(() => !env.$('#commit-button').disabled, { label: 'valid row commit enabled' });
    expect(env.$('#commit-button').textContent.replace(/\s+/g, ' ').trim()).toContain('Import 1 transactions');
    env.click(env.$('#commit-button'));
    await env.waitFor(() => env.$('#start-over'), { label: 'Done step', timeout: 4000 });
    const store = storeFor(env);
    expect(store.getAll('transaction')).toHaveLength(1);
    expect(store.getAll('transaction')[0].title).toBe('Valid Row');
    // Only ValidTag from the inserted row is created; GoodTag from the failed row is not.
    expect(store.getAll('tag').map((t) => t.name)).toEqual(['ValidTag']);
    expect(env.fetchLog.filter((f) => f.url === '/api/records/batch').length).toBeGreaterThan(0);
  });

  test('mobile-width mapping and preview cards remain usable with six mapping fields and scrollable tables', async () => {
    const env = await createEnv({ width: 390, hash: '#/import' });
    await uploadCsv(env, BUUJAI_CSV);
    expect(env.$('#map-comment')).toBeTruthy();
    expect(env.$('#map-tags')).toBeTruthy();
    expect(env.$('#import-mapping-card .row.g-3').children.length).toBe(6);
    env.click(env.$('#to-preview'));
    await env.waitFor(() => env.$('#import-preview-table-card'), { label: 'preview at phone width' });
    const card = env.$('#import-preview-table-card');
    expect(card.querySelector('.table-responsive')).toBeTruthy();
    expect(card.querySelector('table.preview-table').classList.contains('app-stack-table')).toBe(false);
    expect(card.querySelector('.table-responsive').classList.contains('app-stack-responsive')).toBe(false);
  });
});
