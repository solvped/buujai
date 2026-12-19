import { describe, expect, test } from 'bun:test';
import { openDatabase } from '../../src/server/db/index.js';
import { createEnv } from './env.js';
import { assignTag, seedTag, seedTransaction } from './fixtures.js';

const YEAR = new Date().getFullYear();

function appText(env) {
  return env.document.getElementById('app').textContent;
}

function activeCharts(env) {
  return env.Chart.instances.filter((c) => !c.destroyed);
}

function transactionsTableRows(env) {
  const table = env.$$('#app table').find((t) => t.textContent.includes('Open'));
  return table ? Array.from(table.querySelectorAll('tbody tr')) : [];
}

describe('003 reporting — UI acceptance', () => {
  test('opening #/ redirects to #/reports/<year> and renders totals, 12-bar chart, 12 month rows and tag breakdown', async () => {
    const db = openDatabase(':memory:');
    const tag = seedTag(db, 'groceries');
    const t1 = seedTransaction(db, { occurredOn: YEAR + '-03-05', title: 'REWE', amountMinor: -4210 });
    assignTag(db, t1, tag, 'manual');
    seedTransaction(db, { occurredOn: YEAR + '-03-06', title: 'Salary', amountMinor: 500000 });
    seedTransaction(db, { occurredOn: YEAR + '-01-10', title: 'Rent', amountMinor: -100000 });

    const env = await createEnv({ hash: '#/', db });
    await env.waitFor(() => env.$('#monthly-bar') && env.$$('tr[data-month]').length === 12, {
      label: 'yearly overview',
    });

    expect(env.window.location.hash).toBe('#/reports/' + YEAR);

    // Totals cards
    expect(env.$$('.display-6').length).toBe(3);
    expect(appText(env)).toContain('3 transaction(s)');
    expect(appText(env)).toContain('42,10 €');

    // 12-bar chart
    const bar = env.Chart.instances.find((c) => c.type === 'bar');
    expect(bar).toBeTruthy();
    expect(bar.data.labels.length).toBe(12);

    // 12-row month table
    expect(env.$$('tr[data-month]').length).toBe(12);

    // Tag breakdown (table + doughnut)
    const doughnut = env.Chart.instances.find((c) => c.type === 'doughnut');
    expect(doughnut).toBeTruthy();
    expect(doughnut.data.labels).toContain('groceries');
    const breakdownRow = env.$$('#app table tbody tr').find((tr) => tr.querySelector('[data-filter-tag]'));
    expect(breakdownRow.textContent).toContain('groceries');
  });

  test('clicking a month row navigates to #/reports/<year>/03 and preserves the filter', async () => {
    const db = openDatabase(':memory:');
    const tag = seedTag(db, 'groceries');
    const tx = seedTransaction(db, { occurredOn: YEAR + '-03-05', title: 'REWE', amountMinor: -4210 });
    assignTag(db, tx, tag, 'manual');

    const env = await createEnv({ hash: '#/reports/' + YEAR + '?tags=' + tag, db });
    await env.waitFor(() => env.$$('tr[data-month]').length === 12, { label: 'yearly overview' });

    env.click(env.$('tr[data-month="3"]'));
    await env.waitFor(() => env.window.location.hash === '#/reports/' + YEAR + '/03?tags=' + tag, {
      label: 'month navigation preserves filter',
    });
    await env.waitFor(
      () => {
        const crumb = env.$('.breadcrumb-item.active');
        return crumb && crumb.textContent.trim() === 'March' && env.$('#page-next');
      },
      { label: 'monthly view rendered' }
    );

    expect(env.$('input[data-tag-id="' + tag + '"]').checked).toBe(true);
    expect(appText(env)).toContain('REWE');
  });

  test('selecting two tags updates the URL and reloading the page restores the same view', async () => {
    const db = openDatabase(':memory:');
    const tagA = seedTag(db, 'groceries');
    const tagB = seedTag(db, 'travel');
    const tx = seedTransaction(db, { occurredOn: YEAR + '-03-05', title: 'REWE', amountMinor: -4210 });
    assignTag(db, tx, tagA, 'manual');

    const env = await createEnv({ hash: '#/reports/' + YEAR, db });
    await env.waitFor(() => env.$$('tr[data-month]').length === 12, { label: 'yearly overview' });

    env.check(env.$('input[data-tag-id="' + tagA + '"]'), true);
    await env.waitFor(() => env.window.location.hash === '#/reports/' + YEAR + '?tags=' + tagA, {
      label: 'first tag in URL',
    });
    await env.waitFor(() => env.$('tr[data-month]') && env.$('input[data-tag-id="' + tagB + '"]'), {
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
    await env2.waitFor(() => env2.$$('tr[data-month]').length === 12, { label: 'reloaded report' });
    expect(env2.window.location.hash).toBe(expectedHash);
    expect(env2.$('input[data-tag-id="' + tagA + '"]').checked).toBe(true);
    expect(env2.$('input[data-tag-id="' + tagB + '"]').checked).toBe(true);
  });

  test('toggling the bar chart to income re-renders it without a network request', async () => {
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
    expect(barAfter.data.datasets[0].data[2]).toBe(2000);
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

  test('a year with no transactions shows the empty state and does not create charts', async () => {
    const env = await createEnv({ hash: '#/reports/2030', db: openDatabase(':memory:') });
    await env.waitFor(() => appText(env).includes('No transactions for 2030.'), { label: 'empty state' });

    const text = appText(env);
    expect(text).toContain('Import a CSV');
    expect(env.$('#app .alert-danger')).toBeNull();
    expect(env.Chart.instances.length).toBe(0);
  });

  test('a month with 60 transactions paginates while the totals card still reflects all 60', async () => {
    const db = openDatabase(':memory:');
    for (let i = 0; i < 60; i++) {
      const day = String((i % 28) + 1).padStart(2, '0');
      seedTransaction(db, { occurredOn: YEAR + '-03-' + day, title: 'Tx ' + i, amountMinor: -100 });
    }

    const env = await createEnv({ hash: '#/reports/' + YEAR + '/03', db });
    await env.waitFor(() => env.$('#page-next') && transactionsTableRows(env).length > 0, {
      label: 'monthly view with transactions',
    });

    expect(transactionsTableRows(env).length).toBe(50);
    expect(appText(env)).toContain('1–50 of 60');
    expect(appText(env)).toContain('60 transaction(s)');

    env.click(env.$('#page-next'));
    await env.waitFor(() => transactionsTableRows(env).length === 10, { label: 'second page' });

    expect(appText(env)).toContain('51–60 of 60');
    expect(appText(env)).toContain('60 transaction(s)');
  });

  test('every chart has an equivalent table with the same figures on the page', async () => {
    const db = openDatabase(':memory:');
    const tag = seedTag(db, 'groceries');
    const tx = seedTransaction(db, { occurredOn: YEAR + '-03-05', title: 'REWE', amountMinor: -4210 });
    assignTag(db, tx, tag, 'manual');

    const env = await createEnv({ hash: '#/reports/' + YEAR, db });
    await env.waitFor(
      () => env.$('#monthly-bar') && env.Chart.instances.some((c) => c.type === 'bar'),
      { label: 'yearly report with charts' }
    );

    // Bar chart March value matches the March row of the month table.
    const bar = env.Chart.instances.find((c) => c.type === 'bar');
    expect(bar.data.datasets[0].data[2]).toBe(4210);
    const monthRow = env.$('tr[data-month="3"]');
    expect(monthRow.children[1].textContent.trim()).toBe('42,10 €');

    // Doughnut labels/values match the tag breakdown table.
    const doughnut = env.Chart.instances.find((c) => c.type === 'doughnut');
    expect(doughnut.data.labels).toContain('groceries');
    const tagRow = env
      .$$('#app table tbody tr')
      .find((tr) => tr.querySelector('[data-filter-tag]') && tr.textContent.includes('groceries'));
    expect(tagRow).toBeTruthy();
    expect(tagRow.children[1].textContent.trim()).toBe('42,10 €');
  });
});
