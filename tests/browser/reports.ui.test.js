import { describe, expect, test } from 'bun:test';
import { openDatabase } from '../../src/server/db/index.js';
import { createEnv } from './env.js';
import { assignTag, seedTag, seedTransaction, selectedOptionValue } from './fixtures.js';

const YEAR = new Date().getFullYear();

function appText(env) {
  return env.document.getElementById('app').textContent;
}

function activeCharts(env) {
  return env.Chart.instances.filter((c) => !c.destroyed);
}

function transactionsTableRows(env) {
  const rows = env.$$('#monthly-transactions-card table tbody tr');
  return rows;
}

function monthTable(env) {
  return env.$('table.app-month-table');
}

function contextText(env) {
  const el = env.$('#report-context');
  return el ? el.textContent.trim() : null;
}

describe('007 report overview — yearly overview', () => {
  test('opening #/ redirects to #/reports/<year> and renders totals, transposed month table and tag breakdown', async () => {
    const db = openDatabase(':memory:');
    const tag = seedTag(db, 'groceries');
    const t1 = seedTransaction(db, { occurredOn: YEAR + '-03-05', title: 'REWE', amountMinor: -4210 });
    assignTag(db, t1, tag, 'manual');
    seedTransaction(db, { occurredOn: YEAR + '-03-06', title: 'Salary', amountMinor: 500000 });
    seedTransaction(db, { occurredOn: YEAR + '-01-10', title: 'Rent', amountMinor: -100000 });

    const env = await createEnv({ hash: '#/', db });
    await env.waitFor(() => env.$('#monthly-bar') && env.$$('th[data-month]').length === 12, {
      label: 'yearly overview',
    });

    expect(env.window.location.hash).toBe('#/reports/' + YEAR);

    expect(env.$$('.display-6').length).toBe(3);
    expect(appText(env)).toContain('3 transaction(s)');
    expect(appText(env)).toContain('42,10 €');

    const bar = env.Chart.instances.find((c) => c.type === 'bar');
    expect(bar).toBeTruthy();
    expect(bar.data.labels).toEqual(['July', 'August', 'September', 'October', 'November', 'December']);

    // Transposed month table: 12 month columns and 4 metric rows.
    expect(env.$$('th[data-month]').map((th) => Number(th.getAttribute('data-month')))).toEqual([
      1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12,
    ]);
    expect(env.$$('tr[data-metric]').map((tr) => tr.getAttribute('data-metric'))).toEqual([
      'expense',
      'income',
      'net',
      'count',
    ]);
    for (const row of env.$$('tr[data-metric]')) {
      expect(row.querySelector('th[scope="row"]')).toBeTruthy();
      expect(row.querySelectorAll('td[data-month]').length).toBe(12);
    }
    expect(
      env.$$('tr[data-metric] th[scope="row"]').map((th) => th.textContent.trim())
    ).toEqual(['Expenses', 'Income', 'Net', 'Count']);

    const doughnut = env.Chart.instances.find((c) => c.type === 'doughnut');
    expect(doughnut).toBeTruthy();
    expect(doughnut.data.labels).toContain('groceries');
    const breakdownRow = env.$$('#app table tbody tr').find((tr) => tr.hasAttribute('data-filter-tag'));
    expect(breakdownRow.textContent).toContain('groceries');
    expect(breakdownRow.querySelector('button')).toBeNull();
  });

  test('transposed month table values map correctly and empty columns are muted', async () => {
    const db = openDatabase(':memory:');
    seedTransaction(db, { occurredOn: YEAR + '-03-05', title: 'REWE', amountMinor: -4210 });

    const env = await createEnv({ hash: '#/reports/' + YEAR, db });
    await env.waitFor(() => env.$$('th[data-month]').length === 12, { label: 'month table' });

    expect(env.$('tr[data-metric="expense"] td[data-month="3"]').textContent.trim()).toBe('42,10 €');
    expect(env.$('tr[data-metric="net"] td[data-month="3"]').textContent.trim()).toBe('−42,10 €');
    expect(env.$('tr[data-metric="count"] td[data-month="3"]').textContent.trim()).toBe('1');
    expect(env.$('tr[data-metric="expense"] td[data-month="2"]').textContent.trim()).toBe('0,00 €');
    // Empty month column is muted but still clickable.
    expect(env.$('th[data-month="2"]').classList.contains('text-body-tertiary')).toBe(true);
    expect(env.$('tr[data-metric="expense"] td[data-month="2"]').classList.contains('text-body-tertiary')).toBe(true);
    expect(env.$('th[data-month="2"] button.app-month-link')).toBeTruthy();
  });

  test('clicking a month header navigates to #/reports/<year>/03 and preserves the filter query', async () => {
    const db = openDatabase(':memory:');
    const tag = seedTag(db, 'groceries');
    const tx = seedTransaction(db, { occurredOn: YEAR + '-03-05', title: 'REWE', amountMinor: -4210 });
    assignTag(db, tx, tag, 'manual');

    const env = await createEnv({ hash: '#/reports/' + YEAR + '?tags=' + tag + '&untagged=1', db });
    await env.waitFor(() => env.$$('th[data-month]').length === 12, { label: 'yearly overview' });

    env.click(env.$('th[data-month="3"] button.app-month-link'));
    await env.waitFor(
      () => env.window.location.hash === '#/reports/' + YEAR + '/03?tags=' + tag + '&untagged=1',
      { label: 'month navigation preserves filter' }
    );
    await env.waitFor(() => contextText(env) === 'March ' + YEAR && env.$('#monthly-by-tag-card'), {
      label: 'monthly view rendered',
    });

    expect(env.$('input[data-tag-id="' + tag + '"]').checked).toBe(true);
    expect(env.$('#filter-untagged').checked).toBe(true);
    expect(appText(env)).toContain('REWE');
  });

  test('yearly monthly spending and by tag cards are side by side with the expected children', async () => {
    const db = openDatabase(':memory:');
    const tag = seedTag(db, 'groceries');
    const tx = seedTransaction(db, { occurredOn: YEAR + '-03-05', title: 'REWE', amountMinor: -4210 });
    assignTag(db, tx, tag, 'manual');

    const env = await createEnv({ hash: '#/reports/' + YEAR, db });
    await env.waitFor(() => env.$('#monthly-spending-card') && env.$('#by-tag-card'), {
      label: 'side-by-side cards',
    });

    const spending = env.$('#monthly-spending-card');
    const byTag = env.$('#by-tag-card');
    for (const card of [spending, byTag]) {
      expect(card.classList.contains('app-card')).toBe(true);
      expect(card.classList.contains('h-100')).toBe(true);
      const col = card.parentElement;
      expect(col.classList.contains('col')).toBe(true);
      expect(col.parentElement.classList.contains('row')).toBe(true);
      expect(col.parentElement.classList.contains('row-cols-lg-2')).toBe(true);
    }
    expect(spending.parentElement.parentElement).toBe(byTag.parentElement.parentElement);

    expect(spending.querySelector('#monthly-bar')).toBeTruthy();
    expect(spending.querySelector('#series-toggle')).toBeTruthy();
    expect(byTag.querySelector('#tag-doughnut')).toBeTruthy();
    expect(byTag.querySelector('[data-filter-tag]')).toBeTruthy();
  });

  test('bar chart shows trailing 6 months by default and series toggle rebuilds without a fetch', async () => {
    const db = openDatabase(':memory:');
    for (let month = 7; month <= 12; month++) {
      seedTransaction(db, {
        occurredOn: YEAR + '-' + String(month).padStart(2, '0') + '-05',
        title: 'E' + month,
        amountMinor: -1000 * (month - 6),
      });
      seedTransaction(db, {
        occurredOn: YEAR + '-' + String(month).padStart(2, '0') + '-06',
        title: 'I' + month,
        amountMinor: 500 * (month - 6),
      });
    }

    const env = await createEnv({ hash: '#/reports/' + YEAR, db });
    await env.waitFor(() => env.$('#monthly-bar') && env.Chart.instances.some((c) => c.type === 'bar'), {
      label: 'bar chart rendered',
    });

    let bar = activeCharts(env).find((c) => c.type === 'bar');
    expect(bar.data.labels).toEqual(['July', 'August', 'September', 'October', 'November', 'December']);
    expect(bar.data.datasets[0].data).toEqual([1000, 2000, 3000, 4000, 5000, 6000]);

    const callsBefore = env.fetchLog.length;
    env.click(env.$('#series-toggle [data-series="income"]'));
    bar = activeCharts(env).find((c) => c.type === 'bar');
    expect(bar.data.labels).toEqual(['July', 'August', 'September', 'October', 'November', 'December']);
    expect(bar.data.datasets[0].data).toEqual([500, 1000, 1500, 2000, 2500, 3000]);
    expect(env.fetchLog.length).toBe(callsBefore);
    expect(env.$('#series-toggle [data-series="income"]').classList.contains('active')).toBe(true);
  });

  test('resizing the monthly spending card rebuilds the chart for the trailing 3 months without a fetch', async () => {
    const db = openDatabase(':memory:');
    for (let month = 7; month <= 12; month++) {
      seedTransaction(db, {
        occurredOn: YEAR + '-' + String(month).padStart(2, '0') + '-05',
        title: 'E' + month,
        amountMinor: -1000 * (month - 6),
      });
    }

    const env = await createEnv({ hash: '#/reports/' + YEAR, db });
    await env.waitFor(() => env.$('#monthly-spending-card') && activeCharts(env).some((c) => c.type === 'bar'), {
      label: 'bar chart rendered',
    });

    const card = env.$('#monthly-spending-card');
    Object.defineProperty(card, 'clientWidth', { configurable: true, value: 168 });
    const callsBefore = env.fetchLog.length;
    const previous = activeCharts(env).find((c) => c.type === 'bar');

    env.window.dispatchEvent(new env.window.Event('resize'));

    const current = activeCharts(env).find((c) => c.type === 'bar');
    expect(previous.destroyed).toBe(true);
    expect(current).not.toBe(previous);
    expect(current.data.labels).toEqual(['October', 'November', 'December']);
    expect(current.data.datasets[0].data).toEqual([4000, 5000, 6000]);
    expect(env.fetchLog.length).toBe(callsBefore);
  });

  test('compact tag table shows the top 5 tags, Others aggregate and Untagged row', async () => {
    const db = openDatabase(':memory:');
    const tags = [];
    for (let i = 1; i <= 7; i++) {
      const tagId = seedTag(db, 'tag-' + i);
      tags.push(tagId);
      const tx = seedTransaction(db, {
        occurredOn: YEAR + '-03-05',
        title: 'Tx ' + i,
        amountMinor: -1000 * i,
      });
      assignTag(db, tx, tagId, 'manual');
    }
    seedTransaction(db, { occurredOn: YEAR + '-03-06', title: 'Untagged', amountMinor: -500 });

    const env = await createEnv({ hash: '#/reports/' + YEAR, db });
    await env.waitFor(() => env.$('#by-tag-card') && env.$('#by-tag-card [data-filter-tag]'), {
      label: 'tag table',
    });

    const tagRows = env.$$('#by-tag-card tr[data-filter-tag]');
    expect(tagRows.length).toBe(5);
    // Highest expenses first: tag-7..tag-3 visible; tag-2 and tag-1 are hidden.
    expect(tagRows.map((r) => r.getAttribute('data-filter-tag'))).toEqual([
      String(tags[6]),
      String(tags[5]),
      String(tags[4]),
      String(tags[3]),
      String(tags[2]),
    ]);
    expect(env.$('#by-tag-card tr[data-filter-tag="' + tags[1] + '"]')).toBeNull();

    const others = env.$('#by-tag-card tr.app-tag-others[data-action="toggle-tags"]');
    expect(others).toBeTruthy();
    expect(others.textContent).toContain('Others');
    expect(others.children[1].textContent.trim()).toBe('30,00 €');
    expect(others.children[2].textContent.trim()).toBe('0,00 €');
    expect(others.children[3].textContent.trim()).toBe('−30,00 €');
    expect(others.children[4].textContent.trim()).toBe('2');
    expect(others.getAttribute('aria-expanded')).toBe('false');

    const untaggedRow = env.$('#by-tag-card tr[data-filter-untagged]');
    expect(untaggedRow).toBeTruthy();
    expect(untaggedRow.textContent).toContain('Untagged');
    expect(untaggedRow.textContent).toContain('5,00 €');
  });

  test('Others expands all tag rows and Show fewer collapses, with no network requests', async () => {
    const db = openDatabase(':memory:');
    for (let i = 1; i <= 7; i++) {
      const tagId = seedTag(db, 'tag-' + i);
      const tx = seedTransaction(db, {
        occurredOn: YEAR + '-03-05',
        title: 'Tx ' + i,
        amountMinor: -1000 * i,
      });
      assignTag(db, tx, tagId, 'manual');
    }

    const env = await createEnv({ hash: '#/reports/' + YEAR, db });
    await env.waitFor(() => env.$('#by-tag-card tr.app-tag-others'), { label: 'collapsed tag table' });
    const callsBefore = env.fetchLog.length;

    env.click(env.$('#by-tag-card tr.app-tag-others'));
    await env.waitFor(() => env.$$('#by-tag-card tr[data-filter-tag]').length === 7, {
      label: 'expanded tag table',
    });
    expect(env.$('#by-tag-card tr.app-tag-collapse[data-action="toggle-tags"]')).toBeTruthy();
    expect(env.$('#by-tag-card tr.app-tag-collapse').getAttribute('aria-expanded')).toBe('true');
    expect(env.$('#by-tag-card tr.app-tag-collapse').textContent).toContain('Show fewer');
    expect(env.$('#by-tag-card tr.app-tag-others')).toBeNull();

    env.click(env.$('#by-tag-card tr.app-tag-collapse'));
    await env.waitFor(() => env.$$('#by-tag-card tr[data-filter-tag]').length === 5, {
      label: 'collapsed tag table again',
    });
    expect(env.$('#by-tag-card tr.app-tag-others')).toBeTruthy();
    expect(env.$('#by-tag-card tr.app-tag-collapse')).toBeNull();
    await env.settle(20);
    expect(env.fetchLog.length).toBe(callsBefore);
  });

  test('clicking tag and untagged rows filters the report and no Filter buttons exist', async () => {
    const db = openDatabase(':memory:');
    const tag = seedTag(db, 'groceries');
    const tagged = seedTransaction(db, { occurredOn: YEAR + '-03-05', title: 'REWE', amountMinor: -4210 });
    assignTag(db, tagged, tag, 'manual');
    seedTransaction(db, { occurredOn: YEAR + '-03-06', title: 'Cash', amountMinor: -500 });

    const env = await createEnv({ hash: '#/reports/' + YEAR, db });
    await env.waitFor(() => env.$('#by-tag-card [data-filter-tag]'), { label: 'tag table' });

    for (const row of env.$$('#app [data-filter-tag]')) {
      expect(row.querySelector('button')).toBeNull();
    }
    expect(env.$('#app [data-filter-tag] button')).toBeNull();

    const callsBefore = env.fetchLog.length;
    env.click(env.$('#by-tag-card tr[data-filter-tag="' + tag + '"]'));
    await env.waitFor(() => env.window.location.hash === '#/reports/' + YEAR + '?tags=' + tag, {
      label: 'tag filter in URL',
    });
    await env.waitFor(
      () => env.fetchLog.slice(callsBefore).some((f) => f.url.includes('/api/reports/yearly') && f.url.includes('tags=' + tag)),
      { label: 'tag filter refetch' }
    );

    await env.goto('#/reports/' + YEAR);
    await env.waitFor(() => env.$('#by-tag-card tr[data-filter-untagged]'), { label: 'untagged row' });
    env.click(env.$('#by-tag-card tr[data-filter-untagged]'));
    await env.waitFor(() => env.window.location.hash === '#/reports/' + YEAR + '?untagged=1', {
      label: 'untagged filter in URL',
    });
    expect(env.window.location.hash).not.toContain('tags=');
  });

  test('the transaction count appears only once, in the filter card count pill', async () => {
    const db = openDatabase(':memory:');
    seedTransaction(db, { occurredOn: YEAR + '-03-05', title: 'A', amountMinor: -1000 });
    seedTransaction(db, { occurredOn: YEAR + '-03-06', title: 'B', amountMinor: -1000 });
    seedTransaction(db, { occurredOn: YEAR + '-03-07', title: 'C', amountMinor: -1000 });

    const env = await createEnv({ hash: '#/reports/' + YEAR, db });
    await env.waitFor(() => env.$$('th[data-month]').length === 12, { label: 'yearly report' });

    expect(env.$('.app-meta')).toBeNull();
    const text = appText(env);
    expect(text.split('3 transaction(s)').length - 1).toBe(1);
    const pill = env.$('.app-count-pill');
    expect(pill.textContent.trim()).toBe('3 transaction(s)');
    expect(pill.closest('.app-card.app-filter-card')).toBeTruthy();
  });

  test('a year with no transactions shows the transposed table, empty state and no charts', async () => {
    const env = await createEnv({ hash: '#/reports/2030', db: openDatabase(':memory:') });
    await env.waitFor(() => appText(env).includes('No transactions for 2030.'), { label: 'empty state' });

    const text = appText(env);
    expect(text).toContain('Import a CSV');
    expect(env.$('#app .alert-danger')).toBeNull();
    expect(env.Chart.instances.length).toBe(0);

    expect(env.$('#monthly-spending-card')).toBeNull();
    expect(env.$('#by-tag-card')).toBeNull();
    expect(env.$$('tr[data-metric]').length).toBe(4);
    expect(env.$$('th[data-month]').length).toBe(12);

    const empty = env.$('.app-empty-state');
    expect(empty).toBeTruthy();
    expect(empty.textContent).toContain('No transactions for 2030.');
    const link = empty.querySelector('a[href="#/import"]');
    expect(link).toBeTruthy();
    expect(link.classList.contains('btn-primary')).toBe(true);
    expect(link.textContent.trim()).toBe('Import a CSV');
  });

  test('selecting two tags updates the URL and reloading the page restores the same view', async () => {
    const db = openDatabase(':memory:');
    const tagA = seedTag(db, 'groceries');
    const tagB = seedTag(db, 'travel');
    const tx = seedTransaction(db, { occurredOn: YEAR + '-03-05', title: 'REWE', amountMinor: -4210 });
    assignTag(db, tx, tagA, 'manual');

    const env = await createEnv({ hash: '#/reports/' + YEAR, db });
    await env.waitFor(() => env.$$('th[data-month]').length === 12, { label: 'yearly overview' });

    env.check(env.$('input[data-tag-id="' + tagA + '"]'), true);
    await env.waitFor(() => env.window.location.hash === '#/reports/' + YEAR + '?tags=' + tagA, {
      label: 'first tag in URL',
    });
    await env.waitFor(() => env.$('th[data-month]') && env.$('input[data-tag-id="' + tagB + '"]'), {
      label: 'view remounted after first filter',
    });

    env.check(env.$('input[data-tag-id="' + tagB + '"]'), true);
    const expectedHash = '#/reports/' + YEAR + '?tags=' + tagA + ',' + tagB;
    await env.waitFor(() => env.window.location.hash === expectedHash, { label: 'second tag in URL' });
    await env.waitFor(
      () =>
        env.$('input[data-tag-id="' + tagA + '"]').checked && env.$('input[data-tag-id="' + tagB + '"]').checked,
      { label: 'both tags checked after remount' }
    );

    // Reload the page against the same database.
    const env2 = await createEnv({ hash: expectedHash, db });
    await env2.waitFor(() => env2.$$('th[data-month]').length === 12, { label: 'reloaded report' });
    expect(env2.window.location.hash).toBe(expectedHash);
    expect(env2.$('input[data-tag-id="' + tagA + '"]').checked).toBe(true);
    expect(env2.$('input[data-tag-id="' + tagB + '"]').checked).toBe(true);
  });

  test('toggling the bar chart to income/net re-renders without a network request', async () => {
    const db = openDatabase(':memory:');
    seedTransaction(db, { occurredOn: YEAR + '-03-05', title: 'REWE', amountMinor: -1000 });
    seedTransaction(db, { occurredOn: YEAR + '-03-06', title: 'Salary', amountMinor: 2000 });

    const env = await createEnv({ hash: '#/reports/' + YEAR, db });
    await env.waitFor(
      () => env.$('#monthly-bar') && env.Chart.instances.some((c) => c.type === 'bar' && !c.destroyed),
      { label: 'bar chart rendered' }
    );

    const barsBefore = env.Chart.instances.filter((c) => c.type === 'bar');
    const barBefore = barsBefore[barsBefore.length - 1];
    const callsBefore = env.fetchLog.length;

    env.click(env.$('#series-toggle [data-series="income"]'));

    expect(env.fetchLog.length).toBe(callsBefore);
    expect(barBefore.destroyed).toBe(true);

    const barsAfter = env.Chart.instances.filter((c) => c.type === 'bar');
    const barAfter = barsAfter[barsAfter.length - 1];
    expect(barAfter).not.toBe(barBefore);
    expect(barAfter.data.datasets[0].label).toBe('Income');
    expect(env.$('#series-toggle [data-series="income"]').classList.contains('active')).toBe(true);
  });

  test('switching years destroys the previous charts and logs no canvas errors', async () => {
    const db = openDatabase(':memory:');
    seedTransaction(db, { occurredOn: YEAR + '-03-05', title: 'This year', amountMinor: -1000 });
    seedTransaction(db, { occurredOn: YEAR - 1 + '-05-05', title: 'Last year', amountMinor: -2000 });

    const env = await createEnv({ hash: '#/reports/' + YEAR, db });
    await env.waitFor(
      () => env.$('#monthly-bar') && env.Chart.instances.some((c) => c.type === 'bar' && !c.destroyed),
      { label: 'initial charts' }
    );
    const chartsBefore = activeCharts(env);
    expect(chartsBefore.length).toBeGreaterThan(0);

    const errors = [];
    const originalError = console.error;
    console.error = (...args) => errors.push(args.join(' '));
    try {
      env.change(env.$('#report-year'), String(YEAR - 1));
      await env.waitFor(() => env.window.location.hash === '#/reports/' + (YEAR - 1), { label: 'year route' });
      await env.waitFor(
        () =>
          env.$('#monthly-bar') &&
          env.Chart.instances.some((c) => c.type === 'bar' && !c.destroyed && !chartsBefore.includes(c)),
        { label: 'new year charts' }
      );

      for (const chart of chartsBefore) expect(chart.destroyed).toBe(true);
      expect(errors.filter((message) => /canvas/i.test(message))).toEqual([]);
      expect(errors).toEqual([]);
    } finally {
      console.error = originalError;
    }
  });

  test('every chart has an equivalent table with the same figures on the page', async () => {
    const db = openDatabase(':memory:');
    const tag = seedTag(db, 'groceries');
    const tx = seedTransaction(db, { occurredOn: YEAR + '-11-05', title: 'REWE', amountMinor: -4210 });
    assignTag(db, tx, tag, 'manual');

    const env = await createEnv({ hash: '#/reports/' + YEAR, db });
    await env.waitFor(
      () => env.$('#monthly-bar') && env.Chart.instances.some((c) => c.type === 'bar'),
      { label: 'yearly report with charts' }
    );

    // Bar chart November value matches the November column of the month table.
    const bar = env.Chart.instances.find((c) => c.type === 'bar');
    const index = bar.data.labels.indexOf('November');
    expect(index).toBeGreaterThan(-1);
    expect(bar.data.datasets[0].data[index]).toBe(4210);
    const monthCell = env.$('tr[data-metric="expense"] td[data-month="11"]');
    expect(monthCell.textContent.trim()).toBe('42,10 €');

    // Doughnut labels/values match the tag breakdown table.
    const doughnut = env.Chart.instances.find((c) => c.type === 'doughnut');
    expect(doughnut.data.labels).toContain('groceries');
    const tagRow = env
      .$$('#app table tbody tr')
      .find((tr) => tr.hasAttribute('data-filter-tag') && tr.textContent.includes('groceries'));
    expect(tagRow).toBeTruthy();
    expect(tagRow.children[1].textContent.trim()).toBe('42,10 €');
  });
});

describe('007 report overview — filter card, month filter & context', () => {
  test('yearly filter card has 13 month options, All months selected and the context label', async () => {
    const db = openDatabase(':memory:');
    seedTransaction(db, { occurredOn: YEAR + '-03-05', title: 'REWE', amountMinor: -1000 });
    const env = await createEnv({ hash: '#/reports/' + YEAR, db });
    await env.waitFor(() => env.$('#report-month') && env.$('#report-context'), { label: 'filter card' });

    const select = env.$('#report-month');
    expect(select.querySelectorAll('option').length).toBe(13);
    expect(select.querySelector('option').getAttribute('value')).toBe('all');
    expect(selectedOptionValue(select)).toBe('all');
    const filterCard = env.$('.app-card.app-filter-card');
    expect(filterCard.contains(select)).toBe(true);
    expect(filterCard.contains(env.$('#report-context'))).toBe(true);
    expect(contextText(env)).toBe('Overview · ' + YEAR);
  });

  test('monthly filter card preselects the month, shows Month Year context and no breadcrumb', async () => {
    const db = openDatabase(':memory:');
    seedTransaction(db, { occurredOn: YEAR + '-03-05', title: 'REWE', amountMinor: -1000 });
    const env = await createEnv({ hash: '#/reports/' + YEAR + '/03', db });
    await env.waitFor(() => env.$('#report-context') && env.$('#report-month'), { label: 'monthly filter card' });

    expect(selectedOptionValue(env.$('#report-month'))).toBe('3');
    const filterCard = env.$('.app-card.app-filter-card');
    expect(filterCard.contains(env.$('#report-context'))).toBe(true);
    expect(contextText(env)).toBe('March ' + YEAR);
    expect(env.$('.breadcrumb')).toBeNull();
    expect(env.$('.breadcrumb-item')).toBeNull();
  });

  test('changing the month select preserves the filter query and navigates to the month', async () => {
    const db = openDatabase(':memory:');
    const tag = seedTag(db, 'groceries');
    const tx = seedTransaction(db, { occurredOn: YEAR + '-03-05', title: 'REWE', amountMinor: -4210 });
    assignTag(db, tx, tag, 'manual');
    const env = await createEnv({ hash: '#/reports/' + YEAR + '?tags=' + tag, db });
    await env.waitFor(() => env.$('#report-month'), { label: 'yearly filter card' });

    env.change(env.$('#report-month'), '3');
    await env.waitFor(() => env.window.location.hash === '#/reports/' + YEAR + '/03?tags=' + tag, {
      label: 'month route with filter',
    });
    await env.waitFor(() => contextText(env) === 'March ' + YEAR, { label: 'monthly context' });
    expect(env.$('input[data-tag-id="' + tag + '"]').checked).toBe(true);
    expect(env.$('#monthly-transactions-card')).toBeTruthy();
  });

  test('changing the month select to All months returns to the yearly overview preserving filters', async () => {
    const db = openDatabase(':memory:');
    const tag = seedTag(db, 'groceries');
    const tx = seedTransaction(db, { occurredOn: YEAR + '-03-05', title: 'REWE', amountMinor: -4210 });
    assignTag(db, tx, tag, 'manual');
    const env = await createEnv({ hash: '#/reports/' + YEAR + '/03?tags=' + tag + '&untagged=1', db });
    await env.waitFor(() => env.$('#report-month'), { label: 'monthly filter card' });

    env.change(env.$('#report-month'), 'all');
    await env.waitFor(() => env.window.location.hash === '#/reports/' + YEAR + '?tags=' + tag + '&untagged=1', {
      label: 'yearly route with filter',
    });
    await env.waitFor(() => contextText(env) === 'Overview · ' + YEAR, { label: 'yearly context' });
    expect(env.$('input[data-tag-id="' + tag + '"]').checked).toBe(true);
    expect(env.$('#filter-untagged').checked).toBe(true);
  });

  test('Clear filters from a monthly view resets tags, untagged and month while keeping the year', async () => {
    const db = openDatabase(':memory:');
    const tag = seedTag(db, 'groceries');
    const tx = seedTransaction(db, { occurredOn: YEAR + '-03-05', title: 'REWE', amountMinor: -4210 });
    assignTag(db, tx, tag, 'manual');
    const env = await createEnv({ hash: '#/reports/' + YEAR + '/03?tags=' + tag + '&untagged=1', db });
    await env.waitFor(() => env.$('#clear-filters'), { label: 'monthly filter card' });

    env.click(env.$('#clear-filters'));
    await env.waitFor(() => env.window.location.hash === '#/reports/' + YEAR, { label: 'yearly route' });
    await env.waitFor(() => contextText(env) === 'Overview · ' + YEAR, { label: 'yearly context' });
    expect(env.$('#monthly-transactions-card')).toBeNull();
  });

  test('Clear filters on the yearly view resets the month select and tag checkboxes', async () => {
    const db = openDatabase(':memory:');
    const tag = seedTag(db, 'groceries');
    const tx = seedTransaction(db, { occurredOn: YEAR + '-03-05', title: 'REWE', amountMinor: -4210 });
    assignTag(db, tx, tag, 'manual');
    const env = await createEnv({ hash: '#/reports/' + YEAR + '?tags=' + tag, db });
    await env.waitFor(() => env.$('#clear-filters'), { label: 'yearly filter card' });

    env.click(env.$('#clear-filters'));
    await env.waitFor(() => env.window.location.hash === '#/reports/' + YEAR, { label: 'cleared route' });
    await env.waitFor(
      () => {
        const box = env.$('input[data-tag-id="' + tag + '"]');
        return env.$('#report-month') && box && box.checked === false;
      },
      { label: 'remounted filter card with cleared tags' }
    );
    expect(selectedOptionValue(env.$('#report-month'))).toBe('all');
    expect(env.$('input[data-tag-id="' + tag + '"]').checked).toBe(false);
  });
});

describe('007 report overview — monthly view & empty month', () => {
  test('non-empty month has no Days card, renders both cards and paginates transactions', async () => {
    const db = openDatabase(':memory:');
    for (let i = 0; i < 60; i++) {
      const day = String((i % 28) + 1).padStart(2, '0');
      seedTransaction(db, { occurredOn: YEAR + '-03-' + day, title: 'Tx ' + i, amountMinor: -100 });
    }

    const env = await createEnv({ hash: '#/reports/' + YEAR + '/03', db });
    await env.waitFor(() => env.$('#page-next') && transactionsTableRows(env).length > 0, {
      label: 'monthly view with transactions',
    });

    expect(env.$$('h2.app-card-title').some((h) => h.textContent.trim() === 'Days')).toBe(false);
    expect(env.$('#monthly-by-tag-card')).toBeTruthy();
    expect(env.$('#monthly-transactions-card')).toBeTruthy();
    expect(transactionsTableRows(env).length).toBe(50);
    expect(appText(env)).toContain('1–50 of 60');
    expect(appText(env)).toContain('60 transaction(s)');

    env.click(env.$('#page-next'));
    await env.waitFor(() => transactionsTableRows(env).length === 10, { label: 'second page' });

    expect(appText(env)).toContain('51–60 of 60');
    expect(appText(env)).toContain('60 transaction(s)');
  });

  test('an empty month hides the by-tag and transactions cards, shows totals and a primary Import CTA', async () => {
    const db = openDatabase(':memory:');
    seedTransaction(db, { occurredOn: YEAR + '-03-05', title: 'March tx', amountMinor: -1000 });

    const env = await createEnv({ hash: '#/reports/' + YEAR + '/04', db });
    await env.waitFor(() => env.$('.app-empty-state'), { label: 'empty month state' });

    const filterCard = env.$('.app-card.app-filter-card');
    expect(filterCard).toBeTruthy();
    expect(filterCard.querySelector('#report-year')).toBeTruthy();
    expect(filterCard.querySelector('#report-month')).toBeTruthy();
    expect(selectedOptionValue(filterCard.querySelector('#report-month'))).toBe('4');
    expect(filterCard.querySelector('#clear-filters')).toBeTruthy();

    expect(env.$$('.stat-card').length).toBe(3);
    expect(env.$$('.display-6').map((el) => el.textContent.trim())).toEqual(['0,00 €', '0,00 €', '0,00 €']);

    const empty = env.$('.app-empty-state');
    expect(empty.textContent).toContain('No transactions in April ' + YEAR + '.');
    const link = empty.querySelector('a[href="#/import"]');
    expect(link).toBeTruthy();
    expect(link.classList.contains('btn-primary')).toBe(true);
    expect(link.textContent.trim()).toBe('Import a CSV');

    expect(env.$('#monthly-by-tag-card')).toBeNull();
    expect(env.$('#monthly-transactions-card')).toBeNull();
    expect(env.$('#page-next')).toBeNull();
    expect(env.Chart.instances.length).toBe(0);
  });

  test('Clear filters from an empty month returns to the yearly overview', async () => {
    const db = openDatabase(':memory:');
    seedTransaction(db, { occurredOn: YEAR + '-03-05', title: 'March tx', amountMinor: -1000 });
    const env = await createEnv({ hash: '#/reports/' + YEAR + '/04', db });
    await env.waitFor(() => env.$('.app-empty-state'), { label: 'empty month state' });

    env.click(env.$('#clear-filters'));
    await env.waitFor(() => env.window.location.hash === '#/reports/' + YEAR, { label: 'yearly route' });
    await env.waitFor(() => contextText(env) === 'Overview · ' + YEAR, { label: 'yearly overview' });
  });

  test('changing the month from an empty month to a populated month renders its cards', async () => {
    const db = openDatabase(':memory:');
    seedTransaction(db, { occurredOn: YEAR + '-03-05', title: 'March tx', amountMinor: -1000 });
    const env = await createEnv({ hash: '#/reports/' + YEAR + '/04', db });
    await env.waitFor(() => env.$('.app-empty-state'), { label: 'empty month state' });

    env.change(env.$('#report-month'), '3');
    await env.waitFor(() => env.window.location.hash === '#/reports/' + YEAR + '/03', { label: 'march route' });
    await env.waitFor(
      () => env.$('#monthly-transactions-card') && env.$('#monthly-by-tag-card') && env.$('#page-next'),
      { label: 'populated month cards' }
    );
    expect(appText(env)).toContain('March tx');
  });
});

describe('008 monthly report — transaction row actions', () => {
  function toastTexts(env) {
    return env.$$('.toast-body').map((el) => el.textContent.trim());
  }

  async function waitMonthlyRow(env, id) {
    return env.waitFor(() => env.$('#monthly-transactions-card tr[data-transaction-id="' + id + '"]'), {
      label: 'monthly transaction row ' + id,
    });
  }

  test('monthly rows have tag chips and Edit / Edit tags / Delete actions with no Open link or bulk controls', async () => {
    const db = openDatabase(':memory:');
    const tag = seedTag(db, 'groceries');
    const id = seedTransaction(db, { occurredOn: YEAR + '-03-05', title: 'REWE', amountMinor: -4210 });
    assignTag(db, id, tag, 'manual');

    const env = await createEnv({ hash: '#/reports/' + YEAR + '/03', db });
    await waitMonthlyRow(env, id);

    const card = env.$('#monthly-transactions-card');
    const row = env.$('#monthly-transactions-card tr[data-transaction-id="' + id + '"]');
    expect(row).toBeTruthy();
    expect(card.querySelector('[data-tags-for="' + id + '"]').textContent).toContain('groceries');
    expect(card.querySelector('[data-tags-for="' + id + '"] span.badge.rounded-pill.app-tag')).toBeTruthy();

    const buttons = Array.from(row.querySelectorAll('.btn-group.btn-group-sm button'));
    expect(buttons.map((b) => b.getAttribute('data-action'))).toEqual([
      'edit-transaction',
      'edit-tags',
      'delete-transaction',
    ]);
    expect(buttons.map((b) => b.textContent.trim())).toEqual(['Edit', 'Edit tags', 'Delete']);
    expect(buttons[0].className.trim()).toBe('btn btn-sm btn-outline-secondary');
    expect(buttons[1].className.trim()).toBe('btn btn-sm btn-outline-secondary');
    expect(buttons[2].className.trim()).toBe('btn btn-sm btn-outline-danger');

    expect(card.querySelector('a[href^="#/transactions"]')).toBeNull();
    expect(card.textContent).not.toContain('Open');
    expect(card.querySelector('input[type="checkbox"]')).toBeNull();
    expect(card.querySelector('#select-all-transactions')).toBeNull();
    expect(card.querySelector('#bulk-delete-button')).toBeNull();
  });

  test('editing a monthly row saves via PUT, toasts and refreshes rows and totals', async () => {
    const db = openDatabase(':memory:');
    const id = seedTransaction(db, { occurredOn: YEAR + '-03-05', title: 'REWE', amountMinor: -1000 });
    const env = await createEnv({ hash: '#/reports/' + YEAR + '/03', db });
    await waitMonthlyRow(env, id);

    env.click(env.$('tr[data-transaction-id="' + id + '"] [data-action="edit-transaction"]'));
    await env.waitFor(() => env.$('#transaction-edit-modal'), { label: 'edit modal' });
    expect(env.$('#edit-amount').value).toBe('-10.00');
    expect(env.$('#edit-title').value).toBe('REWE');

    env.change(env.$('#edit-amount'), '-42.30');
    env.click(env.$('#edit-submit'));

    await env.waitFor(
      () => env.fetchLog.some((f) => f.method === 'PUT' && f.url === '/api/transactions/' + id),
      { label: 'PUT request' }
    );
    const call = env.fetchLog.find((f) => f.method === 'PUT' && f.url === '/api/transactions/' + id);
    expect(JSON.parse(call.body).amountMinor).toBe(-4230);

    await env.waitFor(() => env.$('#transaction-edit-modal') === null, { label: 'modal closed' });
    await env.waitFor(() => toastTexts(env).some((t) => t.includes('Transaction updated')), {
      label: 'updated toast',
    });
    await env.waitFor(
      () => {
        const row = env.$('#monthly-transactions-card tr[data-transaction-id="' + id + '"]');
        return row && row.textContent.includes('42,30');
      },
      { label: 'row updated' }
    );
    await env.waitFor(
      () => env.$('.stat-card[data-stat="expense"] .display-6').textContent.trim() === '42,30 €',
      { label: 'totals refreshed' }
    );
  });

  test('invalid amount in the monthly edit modal shows #edit-error and makes no request', async () => {
    const db = openDatabase(':memory:');
    const id = seedTransaction(db, { occurredOn: YEAR + '-03-05', title: 'REWE', amountMinor: -1000 });
    const env = await createEnv({ hash: '#/reports/' + YEAR + '/03', db });
    await waitMonthlyRow(env, id);

    env.click(env.$('tr[data-transaction-id="' + id + '"] [data-action="edit-transaction"]'));
    await env.waitFor(() => env.$('#transaction-edit-modal'), { label: 'edit modal' });
    const putsBefore = env.fetchLog.filter((f) => f.method === 'PUT').length;
    env.change(env.$('#edit-amount'), 'abc');
    env.click(env.$('#edit-submit'));

    expect(env.$('#edit-error').textContent).toContain('Enter an amount like -42.10');
    expect(env.fetchLog.filter((f) => f.method === 'PUT').length).toBe(putsBefore);
    expect(env.$('#transaction-edit-modal')).toBeTruthy();
  });

  test('editing tags from the monthly report saves and refreshes the chips and breakdown', async () => {
    const db = openDatabase(':memory:');
    const tag = seedTag(db, 'travel');
    const id = seedTransaction(db, { occurredOn: YEAR + '-03-05', title: 'Trip', amountMinor: -1000 });
    const env = await createEnv({ hash: '#/reports/' + YEAR + '/03', db });
    await waitMonthlyRow(env, id);

    env.click(env.$('tr[data-transaction-id="' + id + '"] [data-action="edit-tags"]'));
    await env.waitFor(() => env.$('#transaction-tags-save'), { label: 'tag editor modal' });
    const tagModal = env.$('#transaction-tags-save').closest('.modal');
    env.check(tagModal.querySelector('input[data-tag-id="' + tag + '"]'), true);
    env.click(env.$('#transaction-tags-save'));

    await env.waitFor(
      () => env.fetchLog.some((f) => f.method === 'PUT' && f.url === '/api/transactions/' + id + '/tags'),
      { label: 'set tags request' }
    );
    const call = env.fetchLog.find((f) => f.method === 'PUT' && f.url === '/api/transactions/' + id + '/tags');
    expect(JSON.parse(call.body).tagIds).toEqual([tag]);

    await env.waitFor(() => env.$('#transaction-tags-save') === null, { label: 'tag modal closed' });
    await env.waitFor(
      () => {
        const span = env.$('[data-tags-for="' + id + '"]');
        return span && span.textContent.includes('travel');
      },
      { label: 'row chip refreshed' }
    );
    await env.waitFor(
      () => env.$('#monthly-by-tag-card tr[data-filter-tag="' + tag + '"]'),
      { label: 'tag breakdown refreshed' }
    );
  });

  test('deleting the last monthly transaction confirms, deletes, toasts and shows the empty-month state', async () => {
    const db = openDatabase(':memory:');
    const id = seedTransaction(db, { occurredOn: YEAR + '-03-05', title: 'Only', amountMinor: -1000 });
    const env = await createEnv({ hash: '#/reports/' + YEAR + '/03', db });
    await waitMonthlyRow(env, id);

    env.click(env.$('tr[data-transaction-id="' + id + '"] [data-action="delete-transaction"]'));
    await env.waitFor(() => env.$('#transaction-delete-modal'), { label: 'delete modal' });
    expect(env.$('#delete-confirm-text').textContent.trim()).toBe(
      'Delete this transaction? This cannot be undone.'
    );
    env.click(env.$('#delete-confirm-button'));

    await env.waitFor(
      () => env.fetchLog.some((f) => f.method === 'DELETE' && f.url === '/api/transactions/' + id),
      { label: 'DELETE request' }
    );
    await env.waitFor(() => env.$('#transaction-delete-modal') === null, { label: 'modal closed' });
    await env.waitFor(() => toastTexts(env).some((t) => t.includes('Transaction deleted')), {
      label: 'deleted toast',
    });
    await env.waitFor(() => env.$('.app-empty-state'), { label: 'empty-month state' });
    expect(env.$('#monthly-transactions-card')).toBeNull();
    expect(env.$('#monthly-by-tag-card')).toBeNull();
    expect(env.$('.app-empty-state').textContent).toContain('No transactions in March ' + YEAR + '.');
  });

  test('cancelling the monthly delete modal makes no request and keeps the row', async () => {
    const db = openDatabase(':memory:');
    const id = seedTransaction(db, { occurredOn: YEAR + '-03-05', title: 'Keep', amountMinor: -1000 });
    const env = await createEnv({ hash: '#/reports/' + YEAR + '/03', db });
    await waitMonthlyRow(env, id);

    env.click(env.$('tr[data-transaction-id="' + id + '"] [data-action="delete-transaction"]'));
    await env.waitFor(() => env.$('#transaction-delete-modal'), { label: 'delete modal' });
    const deletesBefore = env.fetchLog.filter((f) => f.method === 'DELETE').length;
    env.click(env.$('#delete-cancel-button'));

    await env.waitFor(() => env.$('#transaction-delete-modal') === null, { label: 'modal closed' });
    expect(env.fetchLog.filter((f) => f.method === 'DELETE').length).toBe(deletesBefore);
    expect(env.$('#monthly-transactions-card tr[data-transaction-id="' + id + '"]')).toBeTruthy();
  });

  test('monthly report page 2 actions work and deleting its last row clamps to page 1', async () => {
    const db = openDatabase(':memory:');
    const ids = [];
    for (let i = 0; i < 51; i++) {
      ids.push(seedTransaction(db, { occurredOn: YEAR + '-03-05', title: 'Tx ' + i, amountMinor: -100 }));
    }
    const oldest = ids[0];
    const env = await createEnv({ hash: '#/reports/' + YEAR + '/03', db });
    await env.waitFor(() => transactionsTableRows(env).length === 50 && env.$('#page-next'), {
      label: 'monthly page 1',
    });
    expect(env.$('#monthly-transactions-card [data-pagination]').textContent.replace(/\s+/g, ' ')).toContain(
      '1–50 of 51'
    );

    env.click(env.$('#page-next'));
    await env.waitFor(
      () => transactionsTableRows(env).length === 1 && env.$('tr[data-transaction-id="' + oldest + '"]'),
      { label: 'monthly page 2' }
    );
    expect(env.$('#monthly-transactions-card [data-pagination]').textContent.replace(/\s+/g, ' ')).toContain(
      '51–51 of 51'
    );

    env.click(env.$('tr[data-transaction-id="' + oldest + '"] [data-action="delete-transaction"]'));
    await env.waitFor(() => env.$('#delete-confirm-button'), { label: 'delete modal' });
    env.click(env.$('#delete-confirm-button'));

    await env.waitFor(
      () => transactionsTableRows(env).length === 50,
      { label: 'clamped monthly page 1' }
    );
    expect(env.$('#monthly-transactions-card [data-pagination]').textContent.replace(/\s+/g, ' ')).toContain(
      '1–50 of 50'
    );
    expect(env.$('tr[data-transaction-id="' + oldest + '"]')).toBeNull();
  });

  test('a monthly delete API failure shows #reports-alert and leaves the row', async () => {
    const db = openDatabase(':memory:');
    const id = seedTransaction(db, { occurredOn: YEAR + '-03-05', title: 'Keep', amountMinor: -1000 });
    const env = await createEnv({ hash: '#/reports/' + YEAR + '/03', db });
    await waitMonthlyRow(env, id);

    env.click(env.$('tr[data-transaction-id="' + id + '"] [data-action="delete-transaction"]'));
    await env.waitFor(() => env.$('#delete-confirm-button'), { label: 'delete modal' });

    const originalFetch = globalThis.fetch;
    globalThis.fetch = function (input, init) {
      if (init && init.method === 'DELETE' && String(input).includes('/api/transactions/')) {
        return Promise.resolve(
          new Response(JSON.stringify({ error: { code: 'INTERNAL_ERROR', message: 'Delete blew up' } }), {
            status: 500,
            headers: { 'content-type': 'application/json' },
          })
        );
      }
      return originalFetch(input, init);
    };
    try {
      env.click(env.$('#delete-confirm-button'));
      await env.waitFor(
        () => {
          const alert = env.$('#reports-alert');
          return alert && alert.textContent.includes('Delete blew up');
        },
        { label: 'reports alert error' }
      );
      await env.waitFor(() => env.$('#transaction-delete-modal') === null, { label: 'modal closed' });
      expect(env.$('#monthly-transactions-card tr[data-transaction-id="' + id + '"]')).toBeTruthy();
    } finally {
      globalThis.fetch = originalFetch;
    }
  });
});
