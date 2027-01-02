import { describe, expect, test } from 'bun:test';
import { openDatabase } from '../../src/server/db/index.js';
import { createEnv } from './env.js';
import { assignTag, seedTag, seedTransaction, selectedOptionValue } from './fixtures.js';
import { useTestClock } from '../helpers/clock.js';

useTestClock();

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
    const tag = await seedTag(db, 'groceries');
    const t1 = await seedTransaction(db, { occurredOn: YEAR + '-10-05', title: 'REWE', amountMinor: -4210 });
    await assignTag(db, t1, tag, 'manual');
    await seedTransaction(db, { occurredOn: YEAR + '-11-06', title: 'Salary', amountMinor: 500000 });
    await seedTransaction(db, { occurredOn: YEAR + '-07-10', title: 'Rent', amountMinor: -100000 });

    const env = await createEnv({ hash: '#/', db });
    await env.waitFor(() => env.$('#monthly-bar') && env.$$('th[data-month]').length === 12, {
      label: 'yearly overview',
    });

    expect(env.window.location.hash).toBe('#/reports/' + YEAR);

    expect(env.$$('.display-6').length).toBe(3);
    expect(appText(env)).toContain('3 transaction(s)');
    expect(appText(env)).toContain('$42.10');

    const bar = env.Chart.instances.find((c) => c.type === 'bar');
    expect(bar).toBeTruthy();
    expect(bar.data.labels).toEqual(['July', 'August', 'September', 'October', 'November', 'December']);

    // Transposed month table: 12 month columns and 3 metric rows.
    expect(env.$$('th[data-month]').map((th) => Number(th.getAttribute('data-month')))).toEqual([
      1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12,
    ]);
    expect(env.$$('tr[data-metric]').map((tr) => tr.getAttribute('data-metric'))).toEqual([
      'expense',
      'income',
      'net',
    ]);
    expect(env.$('tr[data-metric="count"]')).toBeNull();
    expect(env.$('#months-card')).toBeTruthy();
    expect(env.$('#months-card table.app-month-table')).toBeTruthy();
    for (const row of env.$$('tr[data-metric]')) {
      expect(row.querySelector('th[scope="row"]')).toBeTruthy();
      expect(row.querySelectorAll('td[data-month]').length).toBe(12);
    }
    expect(
      env.$$('tr[data-metric] th[scope="row"]').map((th) => th.textContent.trim())
    ).toEqual(['Expenses', 'Income', 'Net']);

    const doughnut = env.Chart.instances.find((c) => c.type === 'doughnut');
    expect(doughnut).toBeTruthy();
    expect(doughnut.data.labels).toContain('groceries');
    expect(doughnut.options.plugins.legend.display).toBe(false);
    const legendButton = env.$('#by-tag-card #tag-legend button[data-filter-tag]');
    expect(legendButton).toBeTruthy();
    expect(legendButton.textContent).toContain('groceries');
    expect(legendButton.textContent).toContain('$42.10');
    expect(env.$('#by-tag-card table')).toBeNull();
  });

  test('transposed month table values map correctly and empty columns are muted', async () => {
    const db = openDatabase(':memory:');
    await seedTransaction(db, { occurredOn: YEAR + '-03-05', title: 'REWE', amountMinor: -4210 });

    const env = await createEnv({ hash: '#/reports/' + YEAR, db });
    await env.waitFor(() => env.$$('th[data-month]').length === 12, { label: 'month table' });

    expect(env.$('tr[data-metric="expense"] td[data-month="3"]').textContent.trim()).toBe('$42.10');
    expect(env.$('tr[data-metric="net"] td[data-month="3"]').textContent.trim()).toBe('−$42.10');
    expect(env.$('tr[data-metric="expense"] td[data-month="2"]').textContent.trim()).toBe('$0.00');
    // Empty month column is muted but still clickable.
    expect(env.$('th[data-month="2"]').classList.contains('text-body-tertiary')).toBe(true);
    expect(env.$('tr[data-metric="expense"] td[data-month="2"]').classList.contains('text-body-tertiary')).toBe(true);
    expect(env.$('th[data-month="2"] button.app-month-link')).toBeTruthy();
  });

  test('clicking a month header navigates to #/reports/<year>/03 and preserves the filter query', async () => {
    const db = openDatabase(':memory:');
    const tag = await seedTag(db, 'groceries');
    const tx = await seedTransaction(db, { occurredOn: YEAR + '-03-05', title: 'REWE', amountMinor: -4210 });
    await assignTag(db, tx, tag, 'manual');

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
    const tag = await seedTag(db, 'groceries');
    const tx = await seedTransaction(db, { occurredOn: YEAR + '-10-05', title: 'REWE', amountMinor: -4210 });
    await assignTag(db, tx, tag, 'manual');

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
    expect(spending.querySelector('#range-toggle')).toBeTruthy();
    expect(byTag.querySelector('#tag-doughnut')).toBeTruthy();
    expect(byTag.querySelector('#tag-series-toggle')).toBeTruthy();
    expect(byTag.querySelector('#tag-legend [data-filter-tag]')).toBeTruthy();
  });

  test('bar chart shows the last 6 months by default and explicit range/series toggles rebuild without a fetch', async () => {
    const db = openDatabase(':memory:');
    for (let month = 7; month <= 12; month++) {
      await seedTransaction(db, {
        occurredOn: YEAR + '-' + String(month).padStart(2, '0') + '-05',
        title: 'E' + month,
        amountMinor: -1000 * (month - 6),
      });
      await seedTransaction(db, {
        occurredOn: YEAR + '-' + String(month).padStart(2, '0') + '-06',
        title: 'I' + month,
        amountMinor: 500 * (month - 6),
      });
    }

    const env = await createEnv({ hash: '#/reports/' + YEAR, db });
    await env.waitFor(() => env.$('#monthly-bar') && env.Chart.instances.some((c) => c.type === 'bar'), {
      label: 'bar chart rendered',
    });

    expect(env.$('#range-toggle').textContent.trim()).toBe('Last 6 months');
    expect(env.$('#range-menu [data-range="3"]')).toBeTruthy();
    expect(env.$('#range-menu [data-range="6"]')).toBeTruthy();
    expect(env.$('#range-menu [data-range="6"]').classList.contains('active')).toBe(true);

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

    env.click(env.$('#range-menu [data-range="3"]'));
    bar = activeCharts(env).find((c) => c.type === 'bar');
    expect(env.$('#range-toggle').textContent.trim()).toBe('Last 3 months');
    expect(env.$('#range-menu [data-range="3"]').classList.contains('active')).toBe(true);
    expect(env.$('#range-menu [data-range="6"]').classList.contains('active')).toBe(false);
    expect(bar.data.labels).toEqual(['October', 'November', 'December']);
    expect(bar.data.datasets[0].data).toEqual([2000, 2500, 3000]);
    expect(env.fetchLog.length).toBe(callsBefore);

    env.click(env.$('#series-toggle [data-series="expense"]'));
    bar = activeCharts(env).find((c) => c.type === 'bar');
    expect(bar.data.labels).toEqual(['October', 'November', 'December']);
    expect(bar.data.datasets[0].data).toEqual([4000, 5000, 6000]);
    expect(env.$('#range-toggle').textContent.trim()).toBe('Last 3 months');
    expect(env.fetchLog.length).toBe(callsBefore);
  });

  test('range pill is dark and report filter/header controls use the unified pill classes', async () => {
    const db = openDatabase(':memory:');
    await seedTransaction(db, { occurredOn: YEAR + '-03-05', title: 'REWE', amountMinor: -1000 });
    const env = await createEnv({ hash: '#/reports/' + YEAR, db });
    await env.waitFor(() => env.$('#range-toggle') && env.$('#series-toggle'), { label: 'report controls' });

    const range = env.$('#range-toggle');
    expect(range.classList.contains('btn')).toBe(true);
    expect(range.classList.contains('app-pill')).toBe(true);
    expect(range.classList.contains('app-pill--dark')).toBe(true);
    expect(range.classList.contains('dropdown-toggle')).toBe(true);
    expect(range.classList.contains('btn-outline-secondary')).toBe(false);

    const series = env.$('#series-toggle');
    expect(series.classList.contains('app-segmented')).toBe(true);
    expect(series.parentElement.contains(range)).toBe(true);

    const filterCard = env.$('.app-card.app-filter-card');
    for (const selector of ['#report-year', '#report-month']) {
      const select = env.$(selector);
      expect(select.classList.contains('form-select')).toBe(true);
      expect(select.classList.contains('app-filter-select')).toBe(true);
      expect(filterCard.contains(select)).toBe(true);
    }
    const tagsButton = filterCard.querySelector('.dropdown .dropdown-toggle');
    expect(tagsButton).toBeTruthy();
    expect(tagsButton.classList.contains('btn')).toBe(true);
    expect(tagsButton.classList.contains('app-pill')).toBe(true);
    const clear = env.$('#clear-filters');
    expect(clear.classList.contains('btn')).toBe(true);
    expect(clear.classList.contains('app-pill')).toBe(true);
    const countPill = env.$('.app-count-pill');
    expect(countPill).toBeTruthy();
    expect(filterCard.contains(countPill)).toBe(true);
  });

  test('compact tag legend shows the top 4 tags, Others aggregate and Untagged button with slices matching', async () => {
    const db = openDatabase(':memory:');
    const tags = [];
    for (let i = 1; i <= 7; i++) {
      const tagId = await seedTag(db, 'tag-' + i);
      tags.push(tagId);
      const tx = await seedTransaction(db, {
        occurredOn: YEAR + '-03-05',
        title: 'Tx ' + i,
        amountMinor: -1000 * i,
      });
      await assignTag(db, tx, tagId, 'manual');
    }
    await seedTransaction(db, { occurredOn: YEAR + '-03-06', title: 'Untagged', amountMinor: -500 });

    const env = await createEnv({ hash: '#/reports/' + YEAR, db });
    await env.waitFor(() => env.$('#by-tag-card') && env.$('#by-tag-card #tag-legend [data-filter-tag]'), {
      label: 'tag legend',
    });

    const card = env.$('#by-tag-card');
    expect(card.querySelector('table')).toBeNull();
    expect(card.querySelector('tr[data-filter-tag]')).toBeNull();
    const seriesButtons = Array.from(card.querySelectorAll('#tag-series-toggle [data-tag-series]'));
    expect(seriesButtons.map((b) => b.textContent.trim())).toEqual(['Expenses', 'Income']);
    expect(card.querySelector('#tag-series-toggle [data-tag-series="net"]')).toBeNull();
    const doughnut = activeCharts(env).find((c) => c.type === 'doughnut');
    expect(doughnut.options.plugins.legend.display).toBe(false);

    const pills = env.$$('#by-tag-card #tag-legend button[data-filter-tag]');
    expect(pills.length).toBe(4);
    // Highest expenses first: tag-7..tag-4 visible; tag-3..tag-1 are hidden.
    expect(pills.map((p) => p.getAttribute('data-filter-tag'))).toEqual([
      String(tags[6]),
      String(tags[5]),
      String(tags[4]),
      String(tags[3]),
    ]);
    expect(env.$('#by-tag-card #tag-legend button[data-filter-tag="' + tags[2] + '"]')).toBeNull();

    for (const pill of pills) {
      expect(pill.querySelector('.app-tag-legend-icon')).toBeTruthy();
      expect(pill.querySelector('.app-tag-legend-name')).toBeTruthy();
      expect(pill.querySelector('.app-tag-legend-value')).toBeTruthy();
      expect(pill.querySelector('.app-tag')).toBeNull();
    }

    const others = env.$('#by-tag-card #tag-legend button[data-action="toggle-tags"]');
    expect(others).toBeTruthy();
    expect(others.textContent).toContain('Others');
    expect(others.textContent).toContain('$60.00');
    expect(others.getAttribute('aria-expanded')).toBe('false');
    expect(others.querySelector('.app-tag-legend-icon--other')).toBeTruthy();
    expect(others.querySelector('.app-tag-legend-name').textContent.trim()).toBe('Others');

    const untagged = env.$('#by-tag-card #tag-legend button[data-filter-untagged="true"]');
    expect(untagged).toBeTruthy();
    expect(untagged.textContent).toContain('Untagged');
    expect(untagged.textContent).toContain('$5.00');
    expect(untagged.querySelector('.app-tag-legend-icon--untagged')).toBeTruthy();
    expect(untagged.querySelector('.app-tag-legend-name').textContent.trim()).toBe('Untagged');

    expect(doughnut.data.labels).toEqual(['tag-7', 'tag-6', 'tag-5', 'tag-4', 'Others', 'Untagged']);
    expect(doughnut.data.datasets[0].data).toEqual([7000, 6000, 5000, 4000, 6000, 500]);
    expect(doughnut.data.labels.length).toBe(6);
  });

  test('by tag card places doughnut left of the vertical legend with the period total under the pie', async () => {
    const db = openDatabase(':memory:');
    for (let i = 1; i <= 7; i++) {
      const tagId = await seedTag(db, 'tag-' + i, '#11223' + i);
      const tx = await seedTransaction(db, {
        occurredOn: YEAR + '-03-05',
        title: 'Tx ' + i,
        amountMinor: -1000 * i,
      });
      await assignTag(db, tx, tagId, 'manual');
    }
    await seedTransaction(db, { occurredOn: YEAR + '-03-06', title: 'Untagged', amountMinor: -500 });

    const yearlyEnv = await createEnv({ hash: '#/reports/' + YEAR, db });
    await yearlyEnv.waitFor(() => yearlyEnv.$('#by-tag-card #tag-legend button[data-filter-tag]'), {
      label: 'yearly by tag layout',
    });
    const yearlyCard = yearlyEnv.$('#by-tag-card');
    const yearlyRow = yearlyCard.querySelector('.row.g-3.align-items-center');
    expect(yearlyRow).toBeTruthy();
    const yearlyCols = Array.from(yearlyRow.children);
    expect(yearlyCols.length).toBe(2);
    expect(yearlyCols[0].classList.contains('col-12')).toBe(true);
    expect(yearlyCols[0].classList.contains('col-sm-5')).toBe(true);
    expect(yearlyCols[1].classList.contains('col-12')).toBe(true);
    expect(yearlyCols[1].classList.contains('col-sm-7')).toBe(true);
    expect(yearlyCols[0].querySelector('#tag-doughnut')).toBeTruthy();
    expect(yearlyCols[1].querySelector('#tag-legend')).toBeTruthy();
    const yearlyTotal = yearlyCols[0].querySelector('#tag-total');
    expect(yearlyTotal).toBeTruthy();
    expect(yearlyTotal.querySelector('.app-tag-total-label').textContent.trim()).toBe('Total Expenses');
    const yearlyTotalValue = yearlyTotal.querySelector('.app-tag-total-value');
    expect(yearlyTotalValue).toBeTruthy();
    expect(yearlyTotalValue.classList.contains('display-6')).toBe(false);
    expect(yearlyTotalValue.textContent.trim()).toBe(
      yearlyEnv.$('.stat-card[data-stat="expense"] .display-6').textContent.trim()
    );
    expect(yearlyEnv.$$('.display-6').length).toBe(3);
    // Total sits below the doughnut wrapper in the left column.
    const yearlyLeftOrder = Array.from(yearlyCols[0].children);
    expect(yearlyLeftOrder.indexOf(yearlyCols[0].querySelector('.report-chart'))).toBeLessThan(
      yearlyLeftOrder.indexOf(yearlyTotal)
    );

    const monthlyEnv = await createEnv({ hash: '#/reports/' + YEAR + '/03', db });
    await monthlyEnv.waitFor(() => monthlyEnv.$('#monthly-by-tag-card #tag-legend button[data-filter-tag]'), {
      label: 'monthly by tag layout',
    });
    const monthlyCard = monthlyEnv.$('#monthly-by-tag-card');
    const monthlyRow = monthlyCard.querySelector('.row.g-3.align-items-center');
    expect(monthlyRow).toBeTruthy();
    const monthlyCols = Array.from(monthlyRow.children);
    expect(monthlyCols.length).toBe(2);
    expect(monthlyCols[0].classList.contains('col-12')).toBe(true);
    expect(monthlyCols[0].classList.contains('col-sm-5')).toBe(true);
    expect(monthlyCols[1].classList.contains('col-12')).toBe(true);
    expect(monthlyCols[1].classList.contains('col-sm-7')).toBe(true);
    expect(monthlyCols[0].querySelector('#tag-doughnut')).toBeTruthy();
    expect(monthlyCols[1].querySelector('#tag-legend')).toBeTruthy();
    const monthlyTotal = monthlyCols[0].querySelector('#tag-total');
    expect(monthlyTotal.querySelector('.app-tag-total-label').textContent.trim()).toBe('Total Expenses');
    expect(monthlyTotal.querySelector('.app-tag-total-value').textContent.trim()).toBe(
      monthlyEnv.$('.stat-card[data-stat="expense"] .display-6').textContent.trim()
    );
    expect(monthlyEnv.$$('.display-6').length).toBe(3);
  });

  test('Others expands to the top 6 tag pills with Show fewer and collapses back to 4 + Others, with no network requests', async () => {
    const db = openDatabase(':memory:');
    for (let i = 1; i <= 7; i++) {
      const tagId = await seedTag(db, 'tag-' + i);
      const tx = await seedTransaction(db, {
        occurredOn: YEAR + '-03-05',
        title: 'Tx ' + i,
        amountMinor: -1000 * i,
      });
      await assignTag(db, tx, tagId, 'manual');
    }

    const env = await createEnv({ hash: '#/reports/' + YEAR, db });
    await env.waitFor(() => env.$('#by-tag-card #tag-legend button[data-action="toggle-tags"]'), {
      label: 'collapsed tag legend',
    });
    expect(env.$$('#by-tag-card #tag-legend button[data-filter-tag]').length).toBe(4);
    const callsBefore = env.fetchLog.length;
    const doughnutBefore = activeCharts(env).find((c) => c.type === 'doughnut');
    const chartsBefore = env.Chart.instances.length;

    env.click(env.$('#by-tag-card #tag-legend button[data-action="toggle-tags"]'));
    await env.waitFor(() => env.$$('#by-tag-card #tag-legend button[data-filter-tag]').length === 6, {
      label: 'expanded tag legend capped at 6',
    });
    const collapse = env.$('#by-tag-card #tag-legend button[data-action="toggle-tags"]');
    expect(collapse).toBeTruthy();
    expect(collapse.getAttribute('aria-expanded')).toBe('true');
    expect(collapse.textContent).toContain('Show fewer');
    expect(env.$$('#by-tag-card #tag-legend button[data-filter-tag]').map((b) => b.textContent)).not.toContainEqual(
      expect.stringContaining('tag-1')
    );

    env.click(env.$('#by-tag-card #tag-legend button[data-action="toggle-tags"]'));
    await env.waitFor(() => env.$$('#by-tag-card #tag-legend button[data-filter-tag]').length === 4, {
      label: 'collapsed tag legend again',
    });
    const others = env.$('#by-tag-card #tag-legend button[data-action="toggle-tags"]');
    expect(others.textContent).toContain('Others');
    expect(others.getAttribute('aria-expanded')).toBe('false');
    expect(doughnutBefore.destroyed).toBe(false);
    expect(doughnutBefore.updateCount).toBe(0);
    expect(activeCharts(env).find((c) => c.type === 'doughnut')).toBe(doughnutBefore);
    expect(env.Chart.instances.length).toBe(chartsBefore);
    await env.settle(20);
    expect(env.fetchLog.length).toBe(callsBefore);
  });

  test('clicking tag and untagged legend buttons filters the report', async () => {
    const db = openDatabase(':memory:');
    const tag = await seedTag(db, 'groceries');
    const tagged = await seedTransaction(db, { occurredOn: YEAR + '-03-05', title: 'REWE', amountMinor: -4210 });
    await assignTag(db, tagged, tag, 'manual');
    await seedTransaction(db, { occurredOn: YEAR + '-03-06', title: 'Cash', amountMinor: -500 });

    const env = await createEnv({ hash: '#/reports/' + YEAR, db });
    await env.waitFor(() => env.$('#by-tag-card #tag-legend button[data-filter-tag]'), {
      label: 'tag legend',
    });

    expect(env.$('#by-tag-card tr[data-filter-tag]')).toBeNull();
    expect(env.$('#by-tag-card table')).toBeNull();

    const callsBefore = env.fetchLog.length;
    env.click(env.$('#by-tag-card #tag-legend button[data-filter-tag="' + tag + '"]'));
    await env.waitFor(() => env.window.location.hash === '#/reports/' + YEAR + '?tags=' + tag, {
      label: 'tag filter in URL',
    });
    await env.waitFor(
      () => env.$('#tag-total .app-tag-total-value') && env.$('#tag-total .app-tag-total-value').textContent.includes('$42.10'),
      { label: 'tag filter applied locally' }
    );
    expect(env.fetchLog.length).toBe(callsBefore);

    await env.goto('#/reports/' + YEAR);
    await env.waitFor(() => env.$('#by-tag-card #tag-legend button[data-filter-untagged="true"]'), {
      label: 'untagged button',
    });
    env.click(env.$('#by-tag-card #tag-legend button[data-filter-untagged="true"]'));
    await env.waitFor(() => env.window.location.hash === '#/reports/' + YEAR + '?untagged=1', {
      label: 'untagged filter in URL',
    });
    expect(env.window.location.hash).not.toContain('tags=');
  });

  test('clicking a legend tag button toggles the filter off on a second click with active state', async () => {
    const db = openDatabase(':memory:');
    const tag = await seedTag(db, 'groceries');
    const tx = await seedTransaction(db, { occurredOn: YEAR + '-03-05', title: 'REWE', amountMinor: -4210 });
    await assignTag(db, tx, tag, 'manual');

    const env = await createEnv({ hash: '#/reports/' + YEAR, db });
    await env.waitFor(() => env.$('#by-tag-card #tag-legend button[data-filter-tag="' + tag + '"]'), {
      label: 'tag legend',
    });
    const initial = env.$('#by-tag-card #tag-legend button[data-filter-tag="' + tag + '"]');
    expect(initial.classList.contains('active')).toBe(false);
    expect(initial.getAttribute('aria-pressed')).toBe('false');

    env.click(initial);
    await env.waitFor(() => env.window.location.hash === '#/reports/' + YEAR + '?tags=' + tag, {
      label: 'tag filter on',
    });
    await env.waitFor(
      () => {
        const button = env.$('#by-tag-card #tag-legend button[data-filter-tag="' + tag + '"]');
        return button && button.classList.contains('active') && button.getAttribute('aria-pressed') === 'true';
      },
      { label: 'tag legend active state' }
    );

    env.click(env.$('#by-tag-card #tag-legend button[data-filter-tag="' + tag + '"]'));
    await env.waitFor(() => env.window.location.hash === '#/reports/' + YEAR, {
      label: 'tag filter cleared by second click',
    });
    await env.waitFor(
      () => {
        const button = env.$('#by-tag-card #tag-legend button[data-filter-tag="' + tag + '"]');
        return button && !button.classList.contains('active') && button.getAttribute('aria-pressed') === 'false';
      },
      { label: 'tag legend inactive state' }
    );
  });

  test('legend tag click replaces another filter and only exact single-tag active filter toggles off', async () => {
    const db = openDatabase(':memory:');
    const tagA = await seedTag(db, 'alpha');
    const tagB = await seedTag(db, 'beta');
    const tx = await seedTransaction(db, { occurredOn: YEAR + '-03-05', title: 'Both tags', amountMinor: -1000 });
    await assignTag(db, tx, tagA, 'manual');
    await assignTag(db, tx, tagB, 'manual');
    await seedTransaction(db, { occurredOn: YEAR + '-03-06', title: 'Cash', amountMinor: -500 });

    // A union filter is not the exact single-tag filter, so clicking tagA selects only tagA.
    const env = await createEnv({ hash: '#/reports/' + YEAR + '?tags=' + tagA + ',' + tagB, db });
    await env.waitFor(() => env.$('#by-tag-card #tag-legend button[data-filter-tag="' + tagA + '"]'), {
      label: 'union filter legend',
    });
    env.click(env.$('#by-tag-card #tag-legend button[data-filter-tag="' + tagA + '"]'));
    await env.waitFor(() => env.window.location.hash === '#/reports/' + YEAR + '?tags=' + tagA, {
      label: 'single-tag filter replaces union',
    });
    await env.waitFor(
      () => {
        const button = env.$('#by-tag-card #tag-legend button[data-filter-tag="' + tagA + '"]');
        return button && button.classList.contains('active') && button.getAttribute('aria-pressed') === 'true';
      },
      { label: 'tagA active' }
    );

    // Clicking another legend tag replaces the filter with only the new id.
    env.click(env.$('#by-tag-card #tag-legend button[data-filter-tag="' + tagB + '"]'));
    await env.waitFor(() => env.window.location.hash === '#/reports/' + YEAR + '?tags=' + tagB, {
      label: 'different tag replaces filter',
    });
    await env.waitFor(
      () => {
        const button = env.$('#by-tag-card #tag-legend button[data-filter-tag="' + tagB + '"]');
        return button && button.classList.contains('active') && button.getAttribute('aria-pressed') === 'true';
      },
      { label: 'tagB active' }
    );

    // Clicking the active tag clears tags and untagged.
    env.click(env.$('#by-tag-card #tag-legend button[data-filter-tag="' + tagB + '"]'));
    await env.waitFor(() => env.window.location.hash === '#/reports/' + YEAR, {
      label: 'active tag clears filter',
    });

    const env2 = await createEnv({ hash: '#/reports/' + YEAR + '?tags=' + tagA + '&untagged=1', db });
    await env2.waitFor(() => env2.$('#by-tag-card #tag-legend button[data-filter-tag="' + tagA + '"]'), {
      label: 'tag plus untagged legend',
    });
    // tags=[tagA] + untagged is not an exact single-tag filter: click selects tagA only.
    env2.click(env2.$('#by-tag-card #tag-legend button[data-filter-tag="' + tagA + '"]'));
    await env2.waitFor(() => env2.window.location.hash === '#/reports/' + YEAR + '?tags=' + tagA, {
      label: 'untagged cleared when selecting tag',
    });
    await env2.waitFor(
      () => {
        const button = env2.$('#by-tag-card #tag-legend button[data-filter-tag="' + tagA + '"]');
        return button && button.classList.contains('active');
      },
      { label: 'tagA exact active' }
    );
    env2.click(env2.$('#by-tag-card #tag-legend button[data-filter-tag="' + tagA + '"]'));
    await env2.waitFor(() => env2.window.location.hash === '#/reports/' + YEAR, {
      label: 'tagA toggles off',
    });
  });

  test('Untagged legend button toggles on/off and preserves the month path', async () => {
    const db = openDatabase(':memory:');
    const tag = await seedTag(db, 'groceries');
    const tx = await seedTransaction(db, { occurredOn: YEAR + '-03-05', title: 'REWE', amountMinor: -4210 });
    await assignTag(db, tx, tag, 'manual');
    await seedTransaction(db, { occurredOn: YEAR + '-03-06', title: 'Cash', amountMinor: -500 });

    const env = await createEnv({ hash: '#/reports/' + YEAR, db });
    await env.waitFor(() => env.$('#by-tag-card #tag-legend button[data-filter-untagged="true"]'), {
      label: 'yearly untagged legend',
    });
    env.click(env.$('#by-tag-card #tag-legend button[data-filter-untagged="true"]'));
    await env.waitFor(() => env.window.location.hash === '#/reports/' + YEAR + '?untagged=1', {
      label: 'yearly untagged on',
    });
    await env.waitFor(
      () => {
        const button = env.$('#by-tag-card #tag-legend button[data-filter-untagged="true"]');
        return button && button.classList.contains('active') && button.getAttribute('aria-pressed') === 'true';
      },
      { label: 'yearly untagged active' }
    );
    env.click(env.$('#by-tag-card #tag-legend button[data-filter-untagged="true"]'));
    await env.waitFor(() => env.window.location.hash === '#/reports/' + YEAR, {
      label: 'yearly untagged off',
    });
    await env.waitFor(
      () => {
        const button = env.$('#by-tag-card #tag-legend button[data-filter-untagged="true"]');
        return button && !button.classList.contains('active') && button.getAttribute('aria-pressed') === 'false';
      },
      { label: 'yearly untagged inactive' }
    );

    const monthly = await createEnv({ hash: '#/reports/' + YEAR + '/03', db });
    await monthly.waitFor(() => monthly.$('#monthly-by-tag-card #tag-legend button[data-filter-untagged="true"]'), {
      label: 'monthly untagged legend',
    });
    monthly.click(monthly.$('#monthly-by-tag-card #tag-legend button[data-filter-untagged="true"]'));
    await monthly.waitFor(() => monthly.window.location.hash === '#/reports/' + YEAR + '/03?untagged=1', {
      label: 'monthly untagged on preserves month',
    });
    await monthly.waitFor(
      () => {
        const button = monthly.$('#monthly-by-tag-card #tag-legend button[data-filter-untagged="true"]');
        return button && button.classList.contains('active') && button.getAttribute('aria-pressed') === 'true';
      },
      { label: 'monthly untagged active' }
    );
    monthly.click(monthly.$('#monthly-by-tag-card #tag-legend button[data-filter-untagged="true"]'));
    await monthly.waitFor(() => monthly.window.location.hash === '#/reports/' + YEAR + '/03', {
      label: 'monthly untagged off preserves month',
    });
    await monthly.waitFor(
      () => {
        const button = monthly.$('#monthly-by-tag-card #tag-legend button[data-filter-untagged="true"]');
        return button && !button.classList.contains('active') && button.getAttribute('aria-pressed') === 'false';
      },
      { label: 'monthly untagged inactive' }
    );
  });

  test('By tag series toggle has Expenses/Income only, hides zero rows and re-renders in place from cached data', async () => {
    const db = openDatabase(':memory:');
    const tagA = await seedTag(db, 'alpha');
    const tagB = await seedTag(db, 'beta');
    const txA = await seedTransaction(db, { occurredOn: YEAR + '-03-05', title: 'A expense', amountMinor: -1000 });
    await assignTag(db, txA, tagA, 'manual');
    const txA2 = await seedTransaction(db, { occurredOn: YEAR + '-03-06', title: 'A income', amountMinor: 2000 });
    await assignTag(db, txA2, tagA, 'manual');
    const txB = await seedTransaction(db, { occurredOn: YEAR + '-03-07', title: 'B expense', amountMinor: -500 });
    await assignTag(db, txB, tagB, 'manual');

    const env = await createEnv({ hash: '#/reports/' + YEAR, db });
    await env.waitFor(() => env.$('#by-tag-card #tag-legend button[data-filter-tag]'), { label: 'legend' });
    expect(env.$('#by-tag-card #tag-total .app-tag-total-label').textContent.trim()).toBe('Total Expenses');
    expect(env.$('#by-tag-card #tag-total .app-tag-total-value').textContent.trim()).toBe('$15.00');
    const callsBefore = env.fetchLog.length;
    expect(env.$('#by-tag-card [data-tag-series="net"]')).toBeNull();

    env.click(env.$('#by-tag-card [data-tag-series="income"]'));
    await env.waitFor(
      () => env.$('#by-tag-card [data-tag-series="income"]').classList.contains('active'),
      { label: 'income tag series active' }
    );
    expect(env.fetchLog.length).toBe(callsBefore);
    let doughnut = activeCharts(env).find((c) => c.type === 'doughnut');
    expect(doughnut).toBeTruthy();
    const legendValues = env.$$('#by-tag-card #tag-legend button[data-filter-tag]').map((b) => b.textContent);
    expect(legendValues.some((t) => t.includes('alpha') && t.includes('$20.00'))).toBe(true);
    expect(legendValues.some((t) => t.includes('beta') && t.includes('$0.00'))).toBe(false);
    expect(legendValues.some((t) => t.includes('beta'))).toBe(false);
    expect(env.$('#by-tag-card #tag-total .app-tag-total-label').textContent.trim()).toBe('Total Income');
    expect(env.$('#by-tag-card #tag-total .app-tag-total-value').textContent.trim()).toBe('$20.00');
    expect(doughnut.data.labels).toEqual(['alpha']);
    expect(doughnut.data.datasets[0].data).toEqual([2000]);

    const previous = doughnut;
    env.click(env.$('#by-tag-card [data-tag-series="expense"]'));
    await env.waitFor(
      () => env.$('#by-tag-card [data-tag-series="expense"]').classList.contains('active'),
      { label: 'expense tag series active again' }
    );
    expect(env.fetchLog.length).toBe(callsBefore);
    expect(previous.destroyed).toBe(false);
    expect(previous.updateCount).toBeGreaterThan(0);
    const expenseDoughnut = activeCharts(env).find((c) => c.type === 'doughnut');
    expect(expenseDoughnut).toBe(previous);
    expect(expenseDoughnut.data.labels).toEqual(['alpha', 'beta']);
    expect(expenseDoughnut.data.datasets[0].data).toEqual([1000, 500]);
    const expenseLabels = env.$$('#by-tag-card #tag-legend button[data-filter-tag]').map((b) => b.textContent);
    expect(expenseLabels.some((t) => t.includes('alpha') && t.includes('$10.00'))).toBe(true);
    expect(expenseLabels.some((t) => t.includes('beta') && t.includes('$5.00'))).toBe(true);
    expect(env.$('#by-tag-card #tag-total .app-tag-total-label').textContent.trim()).toBe('Total Expenses');
    expect(env.$('#by-tag-card #tag-total .app-tag-total-value').textContent.trim()).toBe('$15.00');

    const otherDb = openDatabase(':memory:');
    const onlyExpense = await seedTransaction(otherDb, {
      occurredOn: YEAR + '-03-05',
      title: 'Only expense',
      amountMinor: -1000,
    });
    const expenseTag = await seedTag(otherDb, 'expense-only');
    await assignTag(otherDb, onlyExpense, expenseTag, 'manual');
    const incomeOnlyEnv = await createEnv({
      hash: '#/reports/' + YEAR,
      db: otherDb,
    });
    await incomeOnlyEnv.waitFor(() => incomeOnlyEnv.$('#by-tag-card [data-tag-series="income"]'), {
      label: 'zero-series env',
    });
    const zeroCalls = incomeOnlyEnv.fetchLog.length;
    incomeOnlyEnv.click(incomeOnlyEnv.$('#by-tag-card [data-tag-series="income"]'));
    await incomeOnlyEnv.waitFor(() => incomeOnlyEnv.$('#tag-series-empty'), { label: 'tag series empty' });
    expect(incomeOnlyEnv.$('#by-tag-card .report-empty.report-empty--tag')).toBeTruthy();
    expect(incomeOnlyEnv.$('#tag-series-empty').textContent.trim()).toBe('No income in ' + YEAR + '.');
    expect(incomeOnlyEnv.$('#tag-total')).toBeNull();
    expect(incomeOnlyEnv.$('#tag-legend')).toBeNull();
    expect(incomeOnlyEnv.$('#tag-doughnut')).toBeNull();
    expect(incomeOnlyEnv.$('#by-tag-card .row')).toBeNull();
    expect(
      incomeOnlyEnv.Chart.instances.filter((c) => c.type === 'doughnut' && !c.destroyed).length
    ).toBe(0);
    expect(incomeOnlyEnv.fetchLog.length).toBe(zeroCalls);
  });

  test('the transaction count appears only once, in the filter card count pill', async () => {
    const db = openDatabase(':memory:');
    await seedTransaction(db, { occurredOn: YEAR + '-03-05', title: 'A', amountMinor: -1000 });
    await seedTransaction(db, { occurredOn: YEAR + '-03-06', title: 'B', amountMinor: -1000 });
    await seedTransaction(db, { occurredOn: YEAR + '-03-07', title: 'C', amountMinor: -1000 });

    const env = await createEnv({ hash: '#/reports/' + YEAR, db });
    await env.waitFor(() => env.$$('th[data-month]').length === 12, { label: 'yearly report' });

    expect(env.$('.app-meta')).toBeNull();
    const text = appText(env);
    expect(text.split('3 transaction(s)').length - 1).toBe(1);
    const pill = env.$('.app-count-pill');
    expect(pill.textContent.trim()).toBe('3 transaction(s)');
    expect(pill.closest('.app-card.app-filter-card')).toBeTruthy();
  });

  test('a year with no transactions hides the Months card and shows only filter, totals and empty state', async () => {
    const env = await createEnv({ hash: '#/reports/2030', db: openDatabase(':memory:') });
    await env.waitFor(() => appText(env).includes('No transactions for 2030.'), { label: 'empty state' });

    const text = appText(env);
    expect(text).toContain('Import a CSV');
    expect(env.$('#app .alert-danger')).toBeNull();
    expect(env.Chart.instances.length).toBe(0);

    expect(env.$('#monthly-spending-card')).toBeNull();
    expect(env.$('#by-tag-card')).toBeNull();
    expect(env.$('#months-card')).toBeNull();
    expect(env.$('table.app-month-table')).toBeNull();
    expect(env.$$('tr[data-metric]').length).toBe(0);
    expect(env.$$('th[data-month]').length).toBe(0);

    const filterCard = env.$('.app-card.app-filter-card');
    expect(filterCard).toBeTruthy();
    expect(filterCard.contains(env.$('#report-year'))).toBe(true);
    expect(filterCard.contains(env.$('#report-month'))).toBe(true);
    expect(env.$$('.stat-card').length).toBe(3);
    expect(env.$$('.display-6').length).toBe(3);

    const empty = env.$('.app-empty-state');
    expect(empty).toBeTruthy();
    expect(empty.textContent).toContain('No transactions for 2030.');
    const link = empty.querySelector('a[href="#/import"]');
    expect(link).toBeTruthy();
    expect(link.classList.contains('btn-primary')).toBe(true);
    expect(link.textContent.trim()).toBe('Import a CSV');
  });

  test('filtering a year down to no matching transactions also hides the Months card', async () => {
    const db = openDatabase(':memory:');
    const tag = await seedTag(db, 'groceries');
    const tx = await seedTransaction(db, { occurredOn: YEAR + '-03-05', title: 'REWE', amountMinor: -1000 });
    await assignTag(db, tx, tag, 'manual');

    const env = await createEnv({ hash: '#/reports/' + YEAR + '?tags=' + tag, db });
    await env.waitFor(() => env.$('#months-card'), { label: 'filtered non-empty year' });

    await env.goto('#/reports/' + YEAR + '?untagged=1');
    await env.waitFor(() => env.$('.app-empty-state'), { label: 'filtered empty year' });
    expect(env.$('#months-card')).toBeNull();
    expect(env.$$('tr[data-metric]').length).toBe(0);
    expect(env.$('#monthly-spending-card')).toBeNull();
    expect(env.$('#by-tag-card')).toBeNull();
  });

  test('selecting two tags updates the URL and reloading the page restores the same view', async () => {
    const db = openDatabase(':memory:');
    const tagA = await seedTag(db, 'groceries');
    const tagB = await seedTag(db, 'travel');
    const tx = await seedTransaction(db, { occurredOn: YEAR + '-03-05', title: 'REWE', amountMinor: -4210 });
    await assignTag(db, tx, tagA, 'manual');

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

  test('toggling the bar chart to income/net updates in place without a network request', async () => {
    const db = openDatabase(':memory:');
    await seedTransaction(db, { occurredOn: YEAR + '-10-05', title: 'REWE', amountMinor: -1000 });
    await seedTransaction(db, { occurredOn: YEAR + '-10-06', title: 'Salary', amountMinor: 2000 });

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
    expect(barBefore.destroyed).toBe(false);
    expect(barBefore.updateCount).toBe(1);

    const barsAfter = env.Chart.instances.filter((c) => c.type === 'bar');
    expect(barsAfter.length).toBe(barsBefore.length);
    expect(barsAfter[0]).toBe(barBefore);
    expect(barBefore.data.datasets[0].label).toBe('Income');
    expect(barBefore.data.datasets[0].backgroundColor).toBe('#1f9d7a');
    expect(barBefore.data.datasets[0].data).toEqual([0, 0, 0, 2000, 0, 0]);
    expect(env.$('#series-toggle [data-series="income"]').classList.contains('active')).toBe(true);

    env.click(env.$('#series-toggle [data-series="net"]'));
    expect(env.fetchLog.length).toBe(callsBefore);
    expect(barBefore.destroyed).toBe(false);
    expect(barBefore.updateCount).toBe(2);
    expect(barBefore.data.datasets[0].label).toBe('Net');
    expect(barBefore.data.datasets[0].data).toEqual([0, 0, 0, 1000, 0, 0]);
    expect(env.$('#series-toggle [data-series="net"]').classList.contains('active')).toBe(true);
  });

  test('switching years between non-empty years updates charts in place and empty years destroy/create charts', async () => {
    const db = openDatabase(':memory:');
    await seedTransaction(db, { occurredOn: YEAR + '-10-05', title: 'This year', amountMinor: -1000 });
    await seedTransaction(db, { occurredOn: YEAR - 1 + '-10-05', title: 'Last year', amountMinor: -2000 });

    const env = await createEnv({ hash: '#/reports/' + YEAR, db });
    await env.waitFor(
      () => env.$('#monthly-bar') && env.Chart.instances.some((c) => c.type === 'bar' && !c.destroyed),
      { label: 'initial charts' }
    );
    const barBefore = activeCharts(env).find((c) => c.type === 'bar');
    const doughnutBefore = activeCharts(env).find((c) => c.type === 'doughnut');
    expect(barBefore).toBeTruthy();
    expect(doughnutBefore).toBeTruthy();

    const errors = [];
    const originalError = console.error;
    console.error = (...args) => errors.push(args.join(' '));
    try {
      env.change(env.$('#report-year'), String(YEAR - 1));
      await env.waitFor(() => env.window.location.hash === '#/reports/' + (YEAR - 1), { label: 'year route' });
      await env.waitFor(
        () =>
          contextText(env) === 'Overview · ' + (YEAR - 1) &&
          env.$('tr[data-metric="expense"] td[data-month="10"]').textContent.trim() === '$20.00',
        { label: 'previous year month table and context' }
      );

      // Same structure: both charts are updated in place, never destroyed.
      expect(barBefore.destroyed).toBe(false);
      expect(barBefore.updateCount).toBe(1);
      expect(doughnutBefore.destroyed).toBe(false);
      expect(doughnutBefore.updateCount).toBe(1);
      expect(activeCharts(env).filter((c) => c.type === 'bar')).toEqual([barBefore]);
      expect(activeCharts(env).filter((c) => c.type === 'doughnut')).toEqual([doughnutBefore]);
      expect(env.$('.stat-card[data-stat="expense"] .display-6').textContent.trim()).toBe('$20.00');
      expect(env.$('#tag-total .app-tag-total-value').textContent.trim()).toBe('$20.00');
      expect(errors.filter((message) => /canvas/i.test(message))).toEqual([]);

      // Non-empty -> empty year is structural: charts are destroyed.
      await env.goto('#/reports/2030');
      await env.waitFor(() => env.$('.app-empty-state'), { label: 'empty year state' });
      expect(activeCharts(env).length).toBe(0);
      expect(barBefore.destroyed).toBe(true);
      expect(doughnutBefore.destroyed).toBe(true);
      expect(env.$('#monthly-spending-card')).toBeNull();
      expect(env.$('#by-tag-card')).toBeNull();

      // Back to a non-empty year creates fresh chart instances.
      await env.goto('#/reports/' + YEAR);
      await env.waitFor(
        () => env.$('#monthly-bar') && activeCharts(env).some((c) => c.type === 'bar'),
        { label: 'recreated charts' }
      );
      const newBar = activeCharts(env).find((c) => c.type === 'bar');
      expect(newBar).not.toBe(barBefore);
      expect(newBar.destroyed).toBe(false);
      expect(errors.filter((message) => /canvas/i.test(message))).toEqual([]);
      expect(errors).toEqual([]);
    } finally {
      console.error = originalError;
    }
  });

  test('every chart has an equivalent table or legend with the same figures on the page', async () => {
    const db = openDatabase(':memory:');
    const tag = await seedTag(db, 'groceries');
    const tx = await seedTransaction(db, { occurredOn: YEAR + '-11-05', title: 'REWE', amountMinor: -4210 });
    await assignTag(db, tx, tag, 'manual');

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
    expect(monthCell.textContent.trim()).toBe('$42.10');

    // Doughnut labels/values match the compact tag legend.
    const doughnut = env.Chart.instances.find((c) => c.type === 'doughnut');
    expect(doughnut.data.labels).toContain('groceries');
    const legendButton = env.$('#by-tag-card #tag-legend button[data-filter-tag]');
    expect(legendButton).toBeTruthy();
    expect(legendButton.textContent).toContain('groceries');
    expect(legendButton.textContent).toContain('$42.10');
  });
});

describe('007 report overview — filter card, month filter & context', () => {
  test('yearly filter card has 13 month options, All months selected and the context label', async () => {
    const db = openDatabase(':memory:');
    await seedTransaction(db, { occurredOn: YEAR + '-03-05', title: 'REWE', amountMinor: -1000 });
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
    await seedTransaction(db, { occurredOn: YEAR + '-03-05', title: 'REWE', amountMinor: -1000 });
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
    const tag = await seedTag(db, 'groceries');
    const tx = await seedTransaction(db, { occurredOn: YEAR + '-03-05', title: 'REWE', amountMinor: -4210 });
    await assignTag(db, tx, tag, 'manual');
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
    const tag = await seedTag(db, 'groceries');
    const tx = await seedTransaction(db, { occurredOn: YEAR + '-03-05', title: 'REWE', amountMinor: -4210 });
    await assignTag(db, tx, tag, 'manual');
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
    const tag = await seedTag(db, 'groceries');
    const tx = await seedTransaction(db, { occurredOn: YEAR + '-03-05', title: 'REWE', amountMinor: -4210 });
    await assignTag(db, tx, tag, 'manual');
    const env = await createEnv({ hash: '#/reports/' + YEAR + '/03?tags=' + tag + '&untagged=1', db });
    await env.waitFor(() => env.$('#clear-filters'), { label: 'monthly filter card' });

    env.click(env.$('#clear-filters'));
    await env.waitFor(() => env.window.location.hash === '#/reports/' + YEAR, { label: 'yearly route' });
    await env.waitFor(() => contextText(env) === 'Overview · ' + YEAR, { label: 'yearly context' });
    expect(env.$('#monthly-transactions-card')).toBeNull();
  });

  test('Clear filters on the yearly view resets the month select and tag checkboxes', async () => {
    const db = openDatabase(':memory:');
    const tag = await seedTag(db, 'groceries');
    const tx = await seedTransaction(db, { occurredOn: YEAR + '-03-05', title: 'REWE', amountMinor: -4210 });
    await assignTag(db, tx, tag, 'manual');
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
  test('non-empty month has no Days card, renders daily + by-tag cards and paginates transactions', async () => {
    const db = openDatabase(':memory:');
    for (let i = 0; i < 60; i++) {
      const day = String((i % 28) + 1).padStart(2, '0');
      await seedTransaction(db, { occurredOn: YEAR + '-03-' + day, title: 'Tx ' + i, amountMinor: -100 });
    }

    const env = await createEnv({ hash: '#/reports/' + YEAR + '/03', db });
    await env.waitFor(() => env.$('#page-next') && transactionsTableRows(env).length > 0, {
      label: 'monthly view with transactions',
    });

    expect(env.$$('h2.app-card-title').some((h) => h.textContent.trim() === 'Days')).toBe(false);
    expect(env.$('#monthly-daily-card')).toBeTruthy();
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

  test('daily spending and by tag cards sit side by side; daily line chart uses days and toggles without a fetch', async () => {
    const db = openDatabase(':memory:');
    const tag = await seedTag(db, 'groceries');
    const day1 = await seedTransaction(db, { occurredOn: YEAR + '-03-01', title: 'Exp 1', amountMinor: -1000 });
    await assignTag(db, day1, tag, 'manual');
    await seedTransaction(db, { occurredOn: YEAR + '-03-02', title: 'Exp 2', amountMinor: -2500 });
    await seedTransaction(db, { occurredOn: YEAR + '-03-02', title: 'Inc 2', amountMinor: 4000 });

    const env = await createEnv({ hash: '#/reports/' + YEAR + '/03', db });
    await env.waitFor(
      () =>
        env.$('#monthly-daily-card') &&
        env.$('#monthly-by-tag-card') &&
        env.Chart.instances.some((c) => c.type === 'line'),
      { label: 'monthly charts rendered' }
    );

    const daily = env.$('#monthly-daily-card');
    const byTag = env.$('#monthly-by-tag-card');
    for (const card of [daily, byTag]) {
      expect(card.classList.contains('app-card')).toBe(true);
      expect(card.classList.contains('h-100')).toBe(true);
      const col = card.parentElement;
      expect(col.classList.contains('col')).toBe(true);
      expect(col.parentElement.classList.contains('row')).toBe(true);
      expect(col.parentElement.classList.contains('row-cols-lg-2')).toBe(true);
    }
    expect(daily.parentElement.parentElement).toBe(byTag.parentElement.parentElement);
    expect(env.$('#monthly-transactions-card')).toBeTruthy();
    expect(env.$('#tag-series-toggle').querySelectorAll('button').length).toBe(2);
    expect(env.$('#monthly-by-tag-card #tag-legend [data-filter-tag]')).toBeTruthy();
    expect(env.$('#monthly-by-tag-card #tag-total')).toBeTruthy();

    const reportsUtil = env.loader.load('util/reports');
    const store = env.loader.load('components/encrypted-store');
    const apiData = reportsUtil.monthlyReport(store.getAll('transaction'), store.getAll('tag'), {
      year: YEAR,
      month: 3,
      filter: reportsUtil.resolveFilter(store.getAll('tag'), {}),
    });
    expect(apiData.days).toHaveLength(31);
    expect(env.$('#daily-bar')).toBeNull();
    const dailyCanvas = env.$('#daily-line');
    expect(dailyCanvas).toBeTruthy();
    let dailyChart = env.Chart.instances.filter((c) => c.type === 'line').slice(-1)[0];
    expect(dailyChart.data.labels.length).toBe(31);
    expect(dailyChart.data.labels.slice(0, 3)).toEqual([1, 2, 3]);
    expect(dailyChart.data.datasets[0].data.length).toBe(31);
    expect(dailyChart.data.datasets[0].data).toEqual(apiData.days.map((d) => d.expenseMinor));
    expect(dailyChart.data.datasets[0].borderColor).toBe('#f26422');
    expect(dailyChart.data.datasets[0].fill).toBe(true);
    expect(dailyChart.data.datasets[0].tension).toBe(0.35);
    expect(dailyChart.data.datasets[0].cubicInterpolationMode).toBe('monotone');
    expect(dailyChart.data.datasets[0].pointRadius).toBe(3);
    expect(dailyCanvas.closest('[role="img"]').getAttribute('aria-label')).toBe(
      'Expenses by day for March ' + YEAR
    );

    const callsBefore = env.fetchLog.length;
    const doughnutBefore = activeCharts(env).find((c) => c.type === 'doughnut');
    env.click(env.$('#daily-series-toggle [data-daily-series="income"]'));
    await env.waitFor(
      () => env.$('#daily-series-toggle [data-daily-series="income"]').classList.contains('active'),
      { label: 'income daily series active' }
    );
    expect(dailyChart.destroyed).toBe(false);
    expect(dailyChart.updateCount).toBe(1);
    expect(env.Chart.instances.filter((c) => c.type === 'line').slice(-1)[0]).toBe(dailyChart);
    expect(doughnutBefore.destroyed).toBe(false);
    expect(doughnutBefore.updateCount).toBe(0);
    expect(activeCharts(env).find((c) => c.type === 'doughnut')).toBe(doughnutBefore);
    expect(dailyChart.data.datasets[0].label).toBe('Income');
    expect(dailyChart.data.datasets[0].borderColor).toBe('#1f9d7a');
    expect(dailyChart.data.datasets[0].data).toEqual(apiData.days.map((d) => d.incomeMinor));
    expect(env.$('#daily-line').closest('[role="img"]').getAttribute('aria-label')).toBe(
      'Income by day for March ' + YEAR
    );
    expect(env.fetchLog.length).toBe(callsBefore);

    env.click(env.$('#daily-series-toggle [data-daily-series="net"]'));
    await env.waitFor(
      () => env.$('#daily-series-toggle [data-daily-series="net"]').classList.contains('active'),
      { label: 'net daily series active' }
    );
    const netChart = env.Chart.instances.filter((c) => c.type === 'line').slice(-1)[0];
    expect(netChart.data.datasets[0].label).toBe('Net');
    expect(netChart.data.datasets[0].borderColor).toBe('#16181d');
    expect(netChart.data.datasets[0].data).toEqual(apiData.days.map((d) => d.netMinor));
    expect(env.$('#daily-series-empty')).toBeNull();
    expect(netChart.options.scales.y.beginAtZero).toBe(false);
    expect(env.fetchLog.length).toBe(callsBefore);
  });

  test('daily spending shows an empty message for a series with no data and recreates the line chart on return', async () => {
    const db = openDatabase(':memory:');
    await seedTransaction(db, { occurredOn: YEAR + '-03-01', title: 'Only expense', amountMinor: -1000 });

    const env = await createEnv({ hash: '#/reports/' + YEAR + '/03', db });
    await env.waitFor(() => env.$('#daily-line') && env.Chart.instances.some((c) => c.type === 'line'), {
      label: 'expense line chart',
    });
    const callsBefore = env.fetchLog.length;

    env.click(env.$('#daily-series-toggle [data-daily-series="income"]'));
    await env.waitFor(() => env.$('#daily-series-empty'), { label: 'daily series empty' });
    expect(env.$('#daily-series-empty').textContent.trim()).toBe('No income in March ' + YEAR + '.');
    expect(env.$('#daily-series-empty').closest('.report-empty').getAttribute('role')).toBe('status');
    expect(env.$('#monthly-daily-card .report-chart').hasAttribute('role')).toBe(false);
    expect(env.$('#monthly-daily-card .report-chart').hasAttribute('aria-label')).toBe(false);
    expect(env.$('#daily-line')).toBeNull();
    expect(env.Chart.instances.filter((c) => c.type === 'line' && !c.destroyed).length).toBe(0);
    expect(env.fetchLog.length).toBe(callsBefore);

    env.click(env.$('#daily-series-toggle [data-daily-series="expense"]'));
    await env.waitFor(() => env.$('#daily-line') && env.Chart.instances.some((c) => c.type === 'line' && !c.destroyed), {
      label: 'expense line chart recreated',
    });
    expect(env.$('#daily-series-empty')).toBeNull();
    expect(env.Chart.instances.filter((c) => c.type === 'line' && !c.destroyed)[0].data.datasets[0].data).toEqual(
      Array.from({ length: 31 }, (_, i) => (i === 0 ? 1000 : 0))
    );
    expect(env.fetchLog.length).toBe(callsBefore);
  });

  test('an empty month hides the daily, by-tag and transactions cards, shows totals and a primary Import CTA', async () => {
    const db = openDatabase(':memory:');
    await seedTransaction(db, { occurredOn: YEAR + '-03-05', title: 'March tx', amountMinor: -1000 });

    const env = await createEnv({ hash: '#/reports/' + YEAR + '/04', db });
    await env.waitFor(() => env.$('.app-empty-state'), { label: 'empty month state' });

    const filterCard = env.$('.app-card.app-filter-card');
    expect(filterCard).toBeTruthy();
    expect(filterCard.querySelector('#report-year')).toBeTruthy();
    expect(filterCard.querySelector('#report-month')).toBeTruthy();
    expect(selectedOptionValue(filterCard.querySelector('#report-month'))).toBe('4');
    expect(filterCard.querySelector('#clear-filters')).toBeTruthy();

    expect(env.$$('.stat-card').length).toBe(3);
    expect(env.$$('.display-6').map((el) => el.textContent.trim())).toEqual(['$0.00', '$0.00', '$0.00']);

    const empty = env.$('.app-empty-state');
    expect(empty.textContent).toContain('No transactions in April ' + YEAR + '.');
    const link = empty.querySelector('a[href="#/import"]');
    expect(link).toBeTruthy();
    expect(link.classList.contains('btn-primary')).toBe(true);
    expect(link.textContent.trim()).toBe('Import a CSV');

    expect(env.$('#monthly-daily-card')).toBeNull();
    expect(env.$('#monthly-by-tag-card')).toBeNull();
    expect(env.$('#monthly-transactions-card')).toBeNull();
    expect(env.$('#page-next')).toBeNull();
    expect(env.Chart.instances.length).toBe(0);
  });

  test('Clear filters from an empty month returns to the yearly overview', async () => {
    const db = openDatabase(':memory:');
    await seedTransaction(db, { occurredOn: YEAR + '-03-05', title: 'March tx', amountMinor: -1000 });
    const env = await createEnv({ hash: '#/reports/' + YEAR + '/04', db });
    await env.waitFor(() => env.$('.app-empty-state'), { label: 'empty month state' });

    env.click(env.$('#clear-filters'));
    await env.waitFor(() => env.window.location.hash === '#/reports/' + YEAR, { label: 'yearly route' });
    await env.waitFor(() => contextText(env) === 'Overview · ' + YEAR, { label: 'yearly overview' });
  });

  test('changing the month from an empty month to a populated month renders its cards', async () => {
    const db = openDatabase(':memory:');
    await seedTransaction(db, { occurredOn: YEAR + '-03-05', title: 'March tx', amountMinor: -1000 });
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
    const tag = await seedTag(db, 'groceries');
    const id = await seedTransaction(db, { occurredOn: YEAR + '-03-05', title: 'REWE', amountMinor: -4210 });
    await assignTag(db, id, tag, 'manual');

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
    const id = await seedTransaction(db, { occurredOn: YEAR + '-03-05', title: 'REWE', amountMinor: -1000 });
    const env = await createEnv({ hash: '#/reports/' + YEAR + '/03', db });
    await waitMonthlyRow(env, id);

    env.click(env.$('tr[data-transaction-id="' + id + '"] [data-action="edit-transaction"]'));
    await env.waitFor(() => env.$('#transaction-edit-modal'), { label: 'edit modal' });
    expect(env.$('#edit-amount').value).toBe('-10.00');
    expect(env.$('#edit-title').value).toBe('REWE');

    env.change(env.$('#edit-amount'), '-42.30');
    env.click(env.$('#edit-submit'));

    await env.waitFor(
      () => env.fetchLog.some((f) => f.method === 'PUT' && f.url === '/api/records/' + id),
      { label: 'PUT record request' }
    );
    const call = env.fetchLog.find((f) => f.method === 'PUT' && f.url === '/api/records/' + id);
    expect(call.body).not.toContain('REWE');
    expect(JSON.parse(call.body).ciphertext).toBeTruthy();

    await env.waitFor(() => env.$('#transaction-edit-modal') === null, { label: 'modal closed' });
    await env.waitFor(() => toastTexts(env).some((t) => t.includes('Transaction updated')), {
      label: 'updated toast',
    });
    await env.waitFor(
      () => {
        const row = env.$('#monthly-transactions-card tr[data-transaction-id="' + id + '"]');
        return row && row.textContent.includes('$42.30');
      },
      { label: 'row updated' }
    );
    await env.waitFor(
      () => env.$('.stat-card[data-stat="expense"] .display-6').textContent.trim() === '$42.30',
      { label: 'totals refreshed' }
    );
  });

  test('monthly rows show comment excerpts and editing a comment keeps filter/card state and open dropdowns', async () => {
    const db = openDatabase(':memory:');
    const id = await seedTransaction(db, {
      occurredOn: YEAR + '-03-05',
      title: 'Split dinner',
      amountMinor: -8400,
      comment: 'Sam owes $42\npay back next week',
    });
    await seedTransaction(db, { occurredOn: YEAR + '-03-06', title: 'Plain row', amountMinor: -500 });
    const env = await createEnv({ hash: '#/reports/' + YEAR + '/03', db });
    await waitMonthlyRow(env, id);
    const excerpt = env.$('#monthly-transactions-card .app-transaction-comment[data-comment-for="' + id + '"]');
    expect(excerpt).toBeTruthy();
    expect(excerpt.textContent).toBe('Sam owes $42\npay back next week');
    expect(excerpt.getAttribute('title')).toBe('Sam owes $42\npay back next week');
    expect(env.$$('#monthly-transactions-card .app-transaction-comment').length).toBe(1);

    const filterCard = env.$('.app-filter-card');
    const toggle = env.$('#filter-tags-toggle');
    const menu = env.$('#filter-tags-menu');
    const contextBefore = contextText(env);
    menu.classList.add('show');

    env.click(env.$('tr[data-transaction-id="' + id + '"] [data-action="edit-transaction"]'));
    await env.waitFor(() => env.$('#transaction-edit-modal'), { label: 'edit modal' });
    expect(env.$('#edit-comment').value).toBe('Sam owes $42\npay back next week');
    env.change(env.$('#edit-comment'), 'Updated note');
    env.click(env.$('#edit-submit'));
    await env.waitFor(
      () => env.fetchLog.some((f) => f.method === 'PUT' && f.url === '/api/records/' + id),
      { label: 'PUT record request' }
    );
    await env.waitFor(() => env.$('#transaction-edit-modal') === null, { label: 'modal closed' });
    await env.waitFor(
      () => {
        const el = env.$('#monthly-transactions-card .app-transaction-comment[data-comment-for="' + id + '"]');
        return el && el.textContent === 'Updated note';
      },
      { label: 'monthly excerpt updated' }
    );
    expect(env.$('.app-filter-card')).toBe(filterCard);
    expect(env.$('#filter-tags-toggle')).toBe(toggle);
    expect(menu.classList.contains('show')).toBe(true);
    expect(contextText(env)).toBe(contextBefore);

    const yearlyEnv = await createEnv({ hash: '#/reports/' + YEAR, db });
    await yearlyEnv.waitFor(() => yearlyEnv.$('#reports-content'), { label: 'yearly overview' });
    expect(yearlyEnv.$('#monthly-transactions-card')).toBeNull();
    expect(yearlyEnv.$('.app-transaction-comment')).toBeNull();
  });

  test('invalid amount in the monthly edit modal shows #edit-error and makes no request', async () => {
    const db = openDatabase(':memory:');
    const id = await seedTransaction(db, { occurredOn: YEAR + '-03-05', title: 'REWE', amountMinor: -1000 });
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
    const tag = await seedTag(db, 'travel');
    const id = await seedTransaction(db, { occurredOn: YEAR + '-03-05', title: 'Trip', amountMinor: -1000 });
    const env = await createEnv({ hash: '#/reports/' + YEAR + '/03', db });
    await waitMonthlyRow(env, id);

    env.click(env.$('tr[data-transaction-id="' + id + '"] [data-action="edit-tags"]'));
    await env.waitFor(() => env.$('#transaction-tags-save'), { label: 'tag editor modal' });
    const tagModal = env.$('#transaction-tags-save').closest('.modal');
    env.check(tagModal.querySelector('input[data-tag-id="' + tag + '"]'), true);
    env.click(env.$('#transaction-tags-save'));

    await env.waitFor(
      () => env.fetchLog.some((f) => f.method === 'PUT' && f.url === '/api/records/' + id),
      { label: 'encrypted tag update request' }
    );
    const call = env.fetchLog.find((f) => f.method === 'PUT' && f.url === '/api/records/' + id);
    expect(call.body).not.toContain('travel');
    expect(JSON.parse(call.body).ciphertext).toBeTruthy();

    await env.waitFor(() => env.$('#transaction-tags-save') === null, { label: 'tag modal closed' });
    await env.waitFor(
      () => {
        const span = env.$('[data-tags-for="' + id + '"]');
        return span && span.textContent.includes('travel');
      },
      { label: 'row chip refreshed' }
    );
    await env.waitFor(
      () => env.$('#monthly-by-tag-card #tag-legend button[data-filter-tag="' + tag + '"]'),
      { label: 'tag breakdown refreshed' }
    );
  });

  test('deleting the last monthly transaction confirms, deletes, toasts and shows the empty-month state', async () => {
    const db = openDatabase(':memory:');
    const id = await seedTransaction(db, { occurredOn: YEAR + '-03-05', title: 'Only', amountMinor: -1000 });
    const env = await createEnv({ hash: '#/reports/' + YEAR + '/03', db });
    await waitMonthlyRow(env, id);

    env.click(env.$('tr[data-transaction-id="' + id + '"] [data-action="delete-transaction"]'));
    await env.waitFor(() => env.$('#transaction-delete-modal'), { label: 'delete modal' });
    expect(env.$('#delete-confirm-text').textContent.trim()).toBe(
      'Delete this transaction? You can undo for 10 seconds.'
    );
    env.click(env.$('#delete-confirm-button'));

    await env.waitFor(
      () => env.fetchLog.some((f) => f.method === 'DELETE' && f.url === '/api/records/' + id),
      { label: 'DELETE record request' }
    );
    await env.waitFor(() => env.$('#transaction-delete-modal') === null, { label: 'modal closed' });
    await env.waitFor(() => toastTexts(env).some((t) => t.includes('Transaction deleted')), {
      label: 'deleted toast',
    });
    await env.waitFor(() => env.$('.app-empty-state'), { label: 'empty-month state' });
    expect(env.$('#monthly-transactions-card')).toBeNull();
    expect(env.$('#monthly-by-tag-card')).toBeNull();
    expect(env.$('#monthly-daily-card')).toBeNull();
    expect(env.$('.app-empty-state').textContent).toContain('No transactions in March ' + YEAR + '.');
  });

  test('cancelling the monthly delete modal makes no request and keeps the row', async () => {
    const db = openDatabase(':memory:');
    const id = await seedTransaction(db, { occurredOn: YEAR + '-03-05', title: 'Keep', amountMinor: -1000 });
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
      ids.push(await seedTransaction(db, { occurredOn: YEAR + '-03-05', title: 'Tx ' + i, amountMinor: -100 }));
    }
    const env = await createEnv({ hash: '#/reports/' + YEAR + '/03', db });
    await env.waitFor(() => transactionsTableRows(env).length === 50 && env.$('#page-next'), {
      label: 'monthly page 1',
    });
    expect(env.$('#monthly-transactions-card [data-pagination]').textContent.replace(/\s+/g, ' ')).toContain(
      '1–50 of 51'
    );

    env.click(env.$('#page-next'));
    await env.waitFor(() => transactionsTableRows(env).length === 1, { label: 'monthly page 2' });
    const onlyRow = env.$('#monthly-transactions-card tr[data-transaction-id]');
    const oldest = onlyRow.getAttribute('data-transaction-id');
    expect(oldest).toBeTruthy();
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
    const id = await seedTransaction(db, { occurredOn: YEAR + '-03-05', title: 'Keep', amountMinor: -1000 });
    const env = await createEnv({ hash: '#/reports/' + YEAR + '/03', db });
    await waitMonthlyRow(env, id);

    env.click(env.$('tr[data-transaction-id="' + id + '"] [data-action="delete-transaction"]'));
    await env.waitFor(() => env.$('#delete-confirm-button'), { label: 'delete modal' });

    const originalFetch = globalThis.fetch;
    globalThis.fetch = function (input, init) {
      if (init && init.method === 'DELETE' && String(input).includes('/api/records/')) {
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

describe('014 reports single-read cache', () => {
  test('monthly report load reads getAll once and paging reuses the cached arrays', async () => {
    const db = openDatabase(':memory:');
    for (let i = 0; i < 51; i++) {
      await seedTransaction(db, {
        occurredOn: YEAR + '-03-05',
        title: 'Row ' + i,
        amountMinor: -1000,
      });
    }
    const env = await createEnv({ hash: '#/transactions', db });
    await env.waitFor(() => env.$$('tr[data-transaction-id]').length > 0, { label: 'transactions view' });
    const store = env.loader.load('components/encrypted-store');
    const originalGetAll = store.getAll;
    const calls = [];
    store.getAll = function (kind) {
      calls.push(kind || '*');
      return originalGetAll.apply(store, arguments);
    };
    try {
      await env.goto('#/reports/' + YEAR + '/03');
      await env.waitFor(
        () => env.$('#monthly-transactions-card') && env.$$('#monthly-transactions-card table tbody tr').length === 50,
        { label: 'monthly page 1' }
      );
      expect(calls.filter((kind) => kind === 'transaction').length).toBe(1);
      expect(calls.filter((kind) => kind === 'tag').length).toBe(1);

      const callsBeforePaging = calls.length;
      env.click(env.$('#page-next'));
      await env.waitFor(
        () => env.$$('#monthly-transactions-card table tbody tr').length === 1,
        { label: 'monthly page 2' }
      );
      expect(calls.length).toBe(callsBeforePaging);
      expect(env.$('#monthly-transactions-card tr[data-transaction-id]').textContent).toContain('Row');
    } finally {
      store.getAll = originalGetAll;
    }
  });
});

describe('016 report live updates — persistent shell & in-place updates', () => {
  function activeByType(env, type) {
    return activeCharts(env).filter((c) => c.type === type);
  }

  function filterCard(env) {
    return env.$('.app-card.app-filter-card');
  }

  test('checking a tag filter updates in place without remount, spinner or API request', async () => {
    const db = openDatabase(':memory:');
    const tag = await seedTag(db, 'groceries');
    const tagged = await seedTransaction(db, {
      occurredOn: YEAR + '-12-05',
      title: 'REWE',
      amountMinor: -4210,
    });
    await assignTag(db, tagged, tag, 'manual');
    await seedTransaction(db, { occurredOn: YEAR + '-12-06', title: 'Cash', amountMinor: -500 });

    const env = await createEnv({ hash: '#/reports/' + YEAR, db });
    await env.waitFor(
      () =>
        env.$('#monthly-bar') &&
        activeByType(env, 'bar').length === 1 &&
        activeByType(env, 'doughnut').length === 1,
      { label: 'initial yearly charts' }
    );

    const before = {
      filterCard: filterCard(env),
      content: env.$('#reports-content'),
      spending: env.$('#monthly-spending-card'),
      byTag: env.$('#by-tag-card'),
      modals: env.$('#reports-modals'),
      bar: activeByType(env, 'bar')[0],
      doughnut: activeByType(env, 'doughnut')[0],
    };
    const callsBefore = env.fetchLog.length;

    env.check(env.$('input[data-tag-id="' + tag + '"]'), true);
    await env.waitFor(
      () => env.window.location.hash === '#/reports/' + YEAR + '?tags=' + tag,
      { label: 'filter hash updated' }
    );

    expect(filterCard(env)).toBe(before.filterCard);
    expect(env.$('#reports-content')).toBe(before.content);
    expect(env.$('#monthly-spending-card')).toBe(before.spending);
    expect(env.$('#by-tag-card')).toBe(before.byTag);
    expect(env.$('#reports-modals')).toBe(before.modals);
    expect(env.$('.spinner-border')).toBeNull();
    expect(env.fetchLog.length).toBe(callsBefore);

    expect(before.bar.destroyed).toBe(false);
    expect(before.bar.updateCount).toBe(1);
    expect(activeByType(env, 'bar')).toEqual([before.bar]);
    const barValues = before.bar.data.datasets[0].data;
    const decemberIndex = before.bar.data.labels.indexOf('December');
    expect(decemberIndex).toBeGreaterThan(-1);
    expect(barValues[decemberIndex]).toBe(4210);
    expect(barValues.reduce((sum, value) => sum + value, 0)).toBe(4210);

    expect(before.doughnut.destroyed).toBe(false);
    expect(before.doughnut.updateCount).toBe(1);
    expect(activeByType(env, 'doughnut')).toEqual([before.doughnut]);
    expect(before.doughnut.data.labels).toEqual(['groceries']);
    expect(before.doughnut.data.datasets[0].data).toEqual([4210]);

    expect(env.$('.stat-card[data-stat="expense"] .display-6').textContent.trim()).toBe('$42.10');
    expect(appText(env)).toContain('1 transaction(s)');
    expect(env.$('input[data-tag-id="' + tag + '"]').checked).toBe(true);
    const legendButton = env.$('#tag-legend button[data-filter-tag="' + tag + '"]');
    expect(legendButton).toBeTruthy();
    expect(legendButton.classList.contains('active')).toBe(true);
    expect(legendButton.getAttribute('aria-pressed')).toBe('true');
  });

  test('same-structure filter changes do not scroll the page or call window.scrollTo(0, 0)', async () => {
    const db = openDatabase(':memory:');
    const tag = await seedTag(db, 'groceries');
    const tx = await seedTransaction(db, {
      occurredOn: YEAR + '-12-05',
      title: 'REWE',
      amountMinor: -4210,
    });
    await assignTag(db, tx, tag, 'manual');

    const env = await createEnv({ hash: '#/reports/' + YEAR, db });
    await env.waitFor(() => env.$('#monthly-bar') && env.$('#reports-content'), {
      label: 'yearly report',
    });

    const calls = [];
    env.window.scrollTo = function (x, y) {
      calls.push([x, y]);
    };
    Object.defineProperty(env.window, 'scrollY', { value: 420, configurable: true, writable: true });
    Object.defineProperty(env.window, 'pageYOffset', { value: 420, configurable: true, writable: true });

    env.check(env.$('input[data-tag-id="' + tag + '"]'), true);
    await env.waitFor(() => env.window.location.hash.includes('tags='), { label: 'filter applied' });

    expect(calls).toEqual([]);
    expect(calls.some(([x, y]) => x === 0 && y === 0)).toBe(false);
  });

  test('the open Tags dropdown stays open and focused while checking tags and untagged', async () => {
    const db = openDatabase(':memory:');
    const tag = await seedTag(db, 'groceries');
    const tx = await seedTransaction(db, {
      occurredOn: YEAR + '-12-05',
      title: 'REWE',
      amountMinor: -4210,
    });
    await assignTag(db, tx, tag, 'manual');
    await seedTransaction(db, { occurredOn: YEAR + '-12-06', title: 'Cash', amountMinor: -500 });

    const env = await createEnv({ hash: '#/reports/' + YEAR, db });
    await env.waitFor(() => env.$('#filter-tags-toggle') && env.$('#filter-tags-menu'), {
      label: 'filter card',
    });

    const menu = env.$('#filter-tags-menu');
    const toggle = env.$('#filter-tags-toggle');
    const checkbox = env.$('input[data-tag-id="' + tag + '"]');
    const untagged = env.$('#filter-untagged');
    expect(toggle.getAttribute('data-bs-auto-close')).toBe('outside');

    menu.classList.add('show');
    toggle.setAttribute('aria-expanded', 'true');
    checkbox.focus();

    env.check(checkbox, true);
    await env.waitFor(
      () => env.window.location.hash === '#/reports/' + YEAR + '?tags=' + tag,
      { label: 'tag filter hash' }
    );

    expect(env.$('#filter-tags-menu')).toBe(menu);
    expect(menu.isConnected).toBe(true);
    expect(menu.classList.contains('show')).toBe(true);
    expect(env.$('#filter-tags-toggle')).toBe(toggle);
    expect(toggle.getAttribute('aria-expanded')).toBe('true');
    expect(toggle.textContent.trim()).toBe('Tags (1)');
    expect(env.$('input[data-tag-id="' + tag + '"]')).toBe(checkbox);
    expect(env.document.activeElement).toBe(checkbox);

    env.check(untagged, true);
    await env.waitFor(
      () => env.window.location.hash === '#/reports/' + YEAR + '?tags=' + tag + '&untagged=1',
      { label: 'untagged filter hash' }
    );

    expect(env.$('#filter-tags-menu')).toBe(menu);
    expect(menu.isConnected).toBe(true);
    expect(menu.classList.contains('show')).toBe(true);
    expect(toggle.getAttribute('aria-expanded')).toBe('true');
    expect(toggle.textContent.trim()).toBe('Tags (1)');
    expect(env.document.activeElement).toBe(checkbox);
    expect(env.$('.spinner-border')).toBeNull();
  });

  test('a zero-result filter swaps only #reports-content and clearing restores cards with the same filter card', async () => {
    const db = openDatabase(':memory:');
    const tagA = await seedTag(db, 'groceries');
    const emptyTag = await seedTag(db, 'unused');
    const tagged = await seedTransaction(db, {
      occurredOn: YEAR + '-12-05',
      title: 'REWE',
      amountMinor: -4210,
    });
    await assignTag(db, tagged, tagA, 'manual');
    await seedTransaction(db, { occurredOn: YEAR + '-12-06', title: 'Cash', amountMinor: -500 });

    const env = await createEnv({ hash: '#/reports/' + YEAR, db });
    await env.waitFor(
      () => env.$('#monthly-bar') && activeByType(env, 'bar').length === 1 && activeByType(env, 'doughnut').length === 1,
      { label: 'initial charts' }
    );
    const cardBefore = filterCard(env);
    const modalsBefore = env.$('#reports-modals');
    const menu = env.$('#filter-tags-menu');
    const toggle = env.$('#filter-tags-toggle');
    const oldCharts = activeCharts(env);
    const callsBefore = env.fetchLog.length;
    menu.classList.add('show');
    toggle.setAttribute('aria-expanded', 'true');

    env.check(env.$('input[data-tag-id="' + emptyTag + '"]'), true);
    await env.waitFor(() => env.$('#reports-content .app-empty-state'), { label: 'empty filter state' });

    expect(env.$('#reports-content .app-empty-state')).toBeTruthy();
    expect(env.$('#monthly-spending-card')).toBeNull();
    expect(env.$('#by-tag-card')).toBeNull();
    expect(filterCard(env)).toBe(cardBefore);
    expect(env.$('#reports-modals')).toBe(modalsBefore);
    expect(env.$('#filter-tags-menu')).toBe(menu);
    expect(menu.classList.contains('show')).toBe(true);
    expect(env.$('#filter-tags-toggle')).toBe(toggle);
    expect(toggle.getAttribute('aria-expanded')).toBe('true');
    expect(activeCharts(env).length).toBe(0);
    for (const chart of oldCharts) expect(chart.destroyed).toBe(true);
    expect(env.$('.app-count-pill').textContent.trim()).toBe('0 transaction(s)');
    expect(env.fetchLog.length).toBe(callsBefore);

    env.click(env.$('#clear-filters'));
    await env.waitFor(
      () => env.window.location.hash === '#/reports/' + YEAR && env.$('#monthly-spending-card') && env.$('#by-tag-card'),
      { label: 'cards restored after clear' }
    );
    await env.waitFor(() => activeByType(env, 'bar').length === 1 && activeByType(env, 'doughnut').length === 1, {
      label: 'charts recreated after clear',
    });

    expect(filterCard(env)).toBe(cardBefore);
    expect(env.$('#reports-modals')).toBe(modalsBefore);
    expect(env.$('input[data-tag-id="' + emptyTag + '"]').checked).toBe(false);
    expect(env.$('.app-count-pill').textContent.trim()).toBe('2 transaction(s)');
    expect(env.fetchLog.length).toBe(callsBefore);
  });

  test('year/month/clear updates keep the filter card and modals mounted and replace only #reports-content on structure changes', async () => {
    const db = openDatabase(':memory:');
    const tag = await seedTag(db, 'groceries');
    const thisYear = await seedTransaction(db, {
      occurredOn: YEAR + '-03-05',
      title: 'This year',
      amountMinor: -1000,
    });
    await assignTag(db, thisYear, tag, 'manual');
    await seedTransaction(db, { occurredOn: YEAR - 1 + '-03-05', title: 'Last year', amountMinor: -2000 });

    const env = await createEnv({ hash: '#/reports/' + YEAR, db });
    await env.waitFor(() => env.$('#monthly-spending-card') && env.$('#reports-content'), { label: 'yearly report' });
    const cardBefore = filterCard(env);
    const modalsBefore = env.$('#reports-modals');
    const contentBefore = env.$('#reports-content');

    env.change(env.$('#report-year'), String(YEAR - 1));
    await env.waitFor(() => contextText(env) === 'Overview · ' + (YEAR - 1), { label: 'year switch context' });
    expect(env.window.location.hash).toBe('#/reports/' + (YEAR - 1));
    expect(filterCard(env)).toBe(cardBefore);
    expect(env.$('#reports-modals')).toBe(modalsBefore);
    expect(env.$('#reports-content')).toBe(contentBefore);
    expect(selectedOptionValue(env.$('#report-month'))).toBe('all');

    env.change(env.$('#report-month'), '3');
    await env.waitFor(() => contextText(env) === 'March ' + (YEAR - 1), { label: 'month switch context' });
    expect(env.window.location.hash).toBe('#/reports/' + (YEAR - 1) + '/03');
    expect(filterCard(env)).toBe(cardBefore);
    expect(env.$('#reports-modals')).toBe(modalsBefore);
    const monthlyContent = env.$('#reports-content');
    expect(monthlyContent).not.toBe(contentBefore);
    expect(monthlyContent.classList.contains('app-region-enter')).toBe(true);
    expect(selectedOptionValue(env.$('#report-month'))).toBe('3');

    env.change(env.$('#report-month'), 'all');
    await env.waitFor(() => contextText(env) === 'Overview · ' + (YEAR - 1), { label: 'back to yearly context' });
    expect(env.window.location.hash).toBe('#/reports/' + (YEAR - 1));
    expect(filterCard(env)).toBe(cardBefore);
    expect(env.$('#reports-modals')).toBe(modalsBefore);
    expect(env.$('#reports-content')).not.toBe(monthlyContent);
    expect(selectedOptionValue(env.$('#report-month'))).toBe('all');

    env.check(env.$('input[data-tag-id="' + tag + '"]'), true);
    await env.waitFor(() => env.window.location.hash.includes('tags='), { label: 'tag filter on' });
    expect(filterCard(env)).toBe(cardBefore);
    env.click(env.$('#clear-filters'));
    await env.waitFor(() => env.window.location.hash === '#/reports/' + (YEAR - 1), { label: 'clear filters' });
    expect(filterCard(env)).toBe(cardBefore);
    expect(env.$('#reports-modals')).toBe(modalsBefore);
    expect(env.$('input[data-tag-id="' + tag + '"]').checked).toBe(false);
  });

  test('pagination replaces only #monthly-transactions-body and leaves charts untouched', async () => {
    const db = openDatabase(':memory:');
    for (let i = 0; i < 60; i++) {
      const day = String((i % 28) + 1).padStart(2, '0');
      await seedTransaction(db, { occurredOn: YEAR + '-03-' + day, title: 'Tx ' + i, amountMinor: -100 });
    }

    const env = await createEnv({ hash: '#/reports/' + YEAR + '/03', db });
    await env.waitFor(
      () => env.$('#page-next') && transactionsTableRows(env).length === 50 && activeByType(env, 'line').length === 1,
      { label: 'monthly page 1' }
    );

    const before = {
      filterCard: filterCard(env),
      transactionsCard: env.$('#monthly-transactions-card'),
      dailyCard: env.$('#monthly-daily-card'),
      byTagCard: env.$('#monthly-by-tag-card'),
      line: activeByType(env, 'line')[0],
      doughnut: activeByType(env, 'doughnut')[0],
      calls: env.fetchLog.length,
    };

    env.click(env.$('#page-next'));
    await env.waitFor(() => transactionsTableRows(env).length === 10, { label: 'monthly page 2' });

    expect(filterCard(env)).toBe(before.filterCard);
    expect(env.$('#monthly-transactions-card')).toBe(before.transactionsCard);
    expect(env.$('#monthly-daily-card')).toBe(before.dailyCard);
    expect(env.$('#monthly-by-tag-card')).toBe(before.byTagCard);
    expect(env.$('#monthly-transactions-body').textContent.replace(/\s+/g, ' ')).toContain('51–60 of 60');
    expect(before.line.destroyed).toBe(false);
    expect(before.line.updateCount).toBe(0);
    expect(before.doughnut.destroyed).toBe(false);
    expect(before.doughnut.updateCount).toBe(0);
    expect(activeByType(env, 'line')).toEqual([before.line]);
    expect(activeByType(env, 'doughnut')).toEqual([before.doughnut]);
    expect(env.fetchLog.length).toBe(before.calls);
  });

  test('Back/hashchange applies a previous filter state in place and navigating away unmounts reports', async () => {
    const db = openDatabase(':memory:');
    const tagA = await seedTag(db, 'alpha');
    const tagB = await seedTag(db, 'beta');
    const txA = await seedTransaction(db, {
      occurredOn: YEAR + '-12-05',
      title: 'A',
      amountMinor: -1000,
    });
    await assignTag(db, txA, tagA, 'manual');
    const txB = await seedTransaction(db, {
      occurredOn: YEAR + '-12-06',
      title: 'B',
      amountMinor: -2000,
    });
    await assignTag(db, txB, tagB, 'manual');

    const env = await createEnv({ hash: '#/reports/' + YEAR, db });
    await env.waitFor(
      () => env.$('#monthly-bar') && activeByType(env, 'bar').length === 1 && activeByType(env, 'doughnut').length === 1,
      { label: 'initial report' }
    );
    const cardBefore = filterCard(env);
    const bar = activeByType(env, 'bar')[0];
    const doughnut = activeByType(env, 'doughnut')[0];

    env.check(env.$('input[data-tag-id="' + tagA + '"]'), true);
    await env.waitFor(
      () => env.window.location.hash === '#/reports/' + YEAR + '?tags=' + tagA,
      { label: 'first filter state' }
    );
    env.check(env.$('input[data-tag-id="' + tagB + '"]'), true);
    await env.waitFor(
      () => env.window.location.hash === '#/reports/' + YEAR + '?tags=' + tagA + ',' + tagB,
      { label: 'second filter state' }
    );
    expect(bar.updateCount).toBe(2);
    expect(doughnut.updateCount).toBe(2);

    await env.goto('#/reports/' + YEAR + '?tags=' + tagA);
    await env.waitFor(
      () =>
        env.$('input[data-tag-id="' + tagA + '"]').checked &&
        !env.$('input[data-tag-id="' + tagB + '"]').checked &&
        activeByType(env, 'bar')[0] === bar,
      { label: 'previous filter state applied in place' }
    );
    expect(filterCard(env)).toBe(cardBefore);
    expect(bar.destroyed).toBe(false);
    expect(doughnut.destroyed).toBe(false);
    expect(bar.updateCount).toBeGreaterThan(2);

    await env.goto('#/transactions');
    await env.waitFor(() => env.$('#bulk-delete-button'), { label: 'transactions view' });
    expect(env.$('#report-context')).toBeNull();
    expect(env.$('#report-year')).toBeNull();
    expect(env.$('#reports-content')).toBeNull();
    expect(bar.destroyed).toBe(true);
    expect(doughnut.destroyed).toBe(true);
  });

  test('changed totals, tag total and rebuilt legend pulse and the class clears', async () => {
    const db = openDatabase(':memory:');
    const tag = await seedTag(db, 'groceries');
    const tagged = await seedTransaction(db, {
      occurredOn: YEAR + '-12-05',
      title: 'REWE',
      amountMinor: -4210,
    });
    await assignTag(db, tagged, tag, 'manual');
    await seedTransaction(db, { occurredOn: YEAR + '-12-06', title: 'Cash', amountMinor: -1000 });

    const env = await createEnv({ hash: '#/reports/' + YEAR, db });
    await env.waitFor(() => env.$('#monthly-bar') && env.$('#tag-legend'), { label: 'yearly report' });

    env.check(env.$('input[data-tag-id="' + tag + '"]'), true);
    await env.waitFor(() => env.window.location.hash.includes('tags='), { label: 'filter applied' });

    expect(env.$$('.display-6.app-value-pulse').length).toBeGreaterThan(0);
    const tagTotalValue = env.$('#tag-total .app-tag-total-value');
    expect(tagTotalValue.textContent.trim()).toBe('$42.10');
    expect(tagTotalValue.classList.contains('app-value-pulse')).toBe(true);
    expect(env.$('#tag-legend').classList.contains('app-value-pulse')).toBe(true);

    await env.settle(260);
    expect(env.$('#tag-total .app-tag-total-value').classList.contains('app-value-pulse')).toBe(false);
    expect(env.$('#tag-legend').classList.contains('app-value-pulse')).toBe(false);
    expect(env.$$('.display-6.app-value-pulse').length).toBe(0);
  });

  test('structural swaps add .app-region-enter to #reports-content and same-structure updates do not', async () => {
    const db = openDatabase(':memory:');
    const tag = await seedTag(db, 'groceries');
    const tx = await seedTransaction(db, {
      occurredOn: YEAR + '-03-05',
      title: 'REWE',
      amountMinor: -4210,
    });
    await assignTag(db, tx, tag, 'manual');

    const env = await createEnv({ hash: '#/reports/' + YEAR, db });
    await env.waitFor(() => env.$('#monthly-spending-card') && env.$('#reports-content'), { label: 'yearly report' });
    const contentBefore = env.$('#reports-content');
    expect(contentBefore.classList.contains('app-region-enter')).toBe(false);

    env.check(env.$('input[data-tag-id="' + tag + '"]'), true);
    await env.waitFor(() => env.window.location.hash.includes('tags='), { label: 'filter applied' });
    expect(env.$('#reports-content')).toBe(contentBefore);
    expect(contentBefore.classList.contains('app-region-enter')).toBe(false);

    env.change(env.$('#report-month'), '3');
    await env.waitFor(() => contextText(env) === 'March ' + YEAR, { label: 'monthly view' });
    const contentAfter = env.$('#reports-content');
    expect(contentAfter).not.toBe(contentBefore);
    expect(contentAfter.classList.contains('app-region-enter')).toBe(true);
  });
});

describe('016 report live updates — self-animating cards', () => {
  function activeByType(env, type) {
    return activeCharts(env).filter((c) => c.type === type);
  }

  async function seedSixMonths(db) {
    for (let month = 7; month <= 12; month++) {
      await seedTransaction(db, {
        occurredOn: YEAR + '-' + String(month).padStart(2, '0') + '-05',
        title: 'E' + month,
        amountMinor: -1000 * (month - 6),
      });
      await seedTransaction(db, {
        occurredOn: YEAR + '-' + String(month).padStart(2, '0') + '-06',
        title: 'I' + month,
        amountMinor: 500 * (month - 6),
      });
    }
  }

  test('series and range toggles update only the bar chart instance in place', async () => {
    const db = openDatabase(':memory:');
    await seedSixMonths(db);

    const env = await createEnv({ hash: '#/reports/' + YEAR, db });
    await env.waitFor(
      () => env.$('#monthly-bar') && activeByType(env, 'bar').length === 1 && activeByType(env, 'doughnut').length === 1,
      { label: 'yearly charts' }
    );
    const spendingCard = env.$('#monthly-spending-card');
    const byTagCard = env.$('#by-tag-card');
    const bar = activeByType(env, 'bar')[0];
    const doughnut = activeByType(env, 'doughnut')[0];
    const callsBefore = env.fetchLog.length;

    env.click(env.$('#series-toggle [data-series="income"]'));
    expect(bar.destroyed).toBe(false);
    expect(bar.updateCount).toBe(1);
    expect(activeByType(env, 'bar')[0]).toBe(bar);
    expect(bar.data.datasets[0].label).toBe('Income');
    expect(bar.data.datasets[0].backgroundColor).toBe('#1f9d7a');
    expect(bar.data.labels).toEqual(['July', 'August', 'September', 'October', 'November', 'December']);
    expect(bar.data.datasets[0].data).toEqual([500, 1000, 1500, 2000, 2500, 3000]);
    expect(doughnut.destroyed).toBe(false);
    expect(doughnut.updateCount).toBe(0);
    expect(activeByType(env, 'doughnut')[0]).toBe(doughnut);
    expect(env.$('#monthly-spending-card')).toBe(spendingCard);
    expect(env.$('#by-tag-card')).toBe(byTagCard);
    expect(env.fetchLog.length).toBe(callsBefore);

    env.click(env.$('#range-menu [data-range="3"]'));
    expect(bar.destroyed).toBe(false);
    expect(bar.updateCount).toBe(2);
    expect(activeByType(env, 'bar')[0]).toBe(bar);
    expect(env.$('#range-toggle').textContent.trim()).toBe('Last 3 months');
    expect(bar.data.labels).toEqual(['October', 'November', 'December']);
    expect(bar.data.datasets[0].data).toEqual([2000, 2500, 3000]);
    expect(doughnut.destroyed).toBe(false);
    expect(doughnut.updateCount).toBe(0);
    expect(env.fetchLog.length).toBe(callsBefore);
  });

  test('by-tag series toggle updates only the doughnut instance, legend and total on yearly and monthly views', async () => {
    const db = openDatabase(':memory:');
    const tagA = await seedTag(db, 'alpha', '#112233');
    const tagB = await seedTag(db, 'beta', '#445566');
    const txA = await seedTransaction(db, { occurredOn: YEAR + '-10-05', title: 'A expense', amountMinor: -1000 });
    await assignTag(db, txA, tagA, 'manual');
    const txA2 = await seedTransaction(db, { occurredOn: YEAR + '-10-06', title: 'A income', amountMinor: 2000 });
    await assignTag(db, txA2, tagA, 'manual');
    const txB = await seedTransaction(db, { occurredOn: YEAR + '-10-07', title: 'B expense', amountMinor: -500 });
    await assignTag(db, txB, tagB, 'manual');

    const env = await createEnv({ hash: '#/reports/' + YEAR, db });
    await env.waitFor(
      () => env.$('#by-tag-card #tag-legend button') && activeByType(env, 'bar').length === 1 && activeByType(env, 'doughnut').length === 1,
      { label: 'yearly by-tag charts' }
    );
    const spendingCard = env.$('#monthly-spending-card');
    const bar = activeByType(env, 'bar')[0];
    const doughnut = activeByType(env, 'doughnut')[0];
    const callsBefore = env.fetchLog.length;

    env.click(env.$('#by-tag-card [data-tag-series="income"]'));
    expect(doughnut.destroyed).toBe(false);
    expect(doughnut.updateCount).toBe(1);
    expect(activeByType(env, 'doughnut')[0]).toBe(doughnut);
    expect(doughnut.data.labels).toEqual(['alpha']);
    expect(doughnut.data.datasets[0].data).toEqual([2000]);
    expect(doughnut.data.datasets[0].backgroundColor).toEqual(['#112233']);
    expect(bar.destroyed).toBe(false);
    expect(bar.updateCount).toBe(0);
    expect(activeByType(env, 'bar')[0]).toBe(bar);
    expect(env.$('#monthly-spending-card')).toBe(spendingCard);
    expect(env.$('#by-tag-card [data-tag-series="income"]').classList.contains('active')).toBe(true);
    expect(env.$('#by-tag-card [data-tag-series="net"]')).toBeNull();
    expect(env.$('#tag-total .app-tag-total-label').textContent.trim()).toBe('Total Income');
    expect(env.$('#tag-total .app-tag-total-value').textContent.trim()).toBe('$20.00');
    const incomeLegend = env.$$('#by-tag-card #tag-legend button[data-filter-tag]').map((b) => b.textContent);
    expect(incomeLegend.some((t) => t.includes('alpha') && t.includes('$20.00'))).toBe(true);
    expect(incomeLegend.some((t) => t.includes('beta'))).toBe(false);
    expect(env.fetchLog.length).toBe(callsBefore);

    env.click(env.$('#by-tag-card [data-tag-series="expense"]'));
    expect(doughnut.destroyed).toBe(false);
    expect(doughnut.updateCount).toBe(2);
    expect(doughnut.data.labels).toEqual(['alpha', 'beta']);
    expect(doughnut.data.datasets[0].data).toEqual([1000, 500]);
    expect(doughnut.data.datasets[0].backgroundColor).toEqual(['#112233', '#445566']);
    expect(env.$('#tag-total .app-tag-total-label').textContent.trim()).toBe('Total Expenses');
    expect(env.$('#tag-total .app-tag-total-value').textContent.trim()).toBe('$15.00');
    expect(bar.updateCount).toBe(0);
    expect(env.fetchLog.length).toBe(callsBefore);

    const monthlyEnv = await createEnv({ hash: '#/reports/' + YEAR + '/10', db });
    await monthlyEnv.waitFor(
      () =>
        monthlyEnv.$('#monthly-by-tag-card #tag-legend button') &&
        activeByType(monthlyEnv, 'line').length === 1 &&
        activeByType(monthlyEnv, 'doughnut').length === 1,
      { label: 'monthly by-tag charts' }
    );
    const dailyCard = monthlyEnv.$('#monthly-daily-card');
    const byTagCard = monthlyEnv.$('#monthly-by-tag-card');
    const line = activeByType(monthlyEnv, 'line')[0];
    const monthlyDoughnut = activeByType(monthlyEnv, 'doughnut')[0];
    const monthlyCalls = monthlyEnv.fetchLog.length;

    expect(monthlyEnv.$('#monthly-by-tag-card [data-tag-series="net"]')).toBeNull();
    monthlyEnv.click(monthlyEnv.$('#monthly-by-tag-card [data-tag-series="income"]'));
    expect(monthlyDoughnut.destroyed).toBe(false);
    expect(monthlyDoughnut.updateCount).toBe(1);
    expect(monthlyDoughnut.data.labels).toEqual(['alpha']);
    expect(monthlyDoughnut.data.datasets[0].data).toEqual([2000]);
    expect(line.destroyed).toBe(false);
    expect(line.updateCount).toBe(0);
    expect(monthlyEnv.$('#monthly-daily-card')).toBe(dailyCard);
    expect(monthlyEnv.$('#monthly-by-tag-card')).toBe(byTagCard);
    expect(monthlyEnv.$('#tag-total .app-tag-total-label').textContent.trim()).toBe('Total Income');
    expect(monthlyEnv.$('#tag-total .app-tag-total-value').textContent.trim()).toBe('$20.00');
    expect(monthlyEnv.$('#monthly-by-tag-card [data-tag-series="income"]').classList.contains('active')).toBe(true);
    const monthlyLegend = monthlyEnv.$$('#monthly-by-tag-card #tag-legend button[data-filter-tag]').map((b) => b.textContent);
    expect(monthlyLegend.some((t) => t.includes('alpha') && t.includes('$20.00'))).toBe(true);
    expect(monthlyLegend.some((t) => t.includes('beta'))).toBe(false);
    expect(monthlyEnv.fetchLog.length).toBe(monthlyCalls);
  });

  test('zero series destroy only their own chart, show the empty message in the persistent wrapper and recreate on return', async () => {
    const db = openDatabase(':memory:');
    const tag = await seedTag(db, 'expense-only');
    const tx = await seedTransaction(db, {
      occurredOn: YEAR + '-10-05',
      title: 'Only expense',
      amountMinor: -1000,
    });
    await assignTag(db, tx, tag, 'manual');

    const env = await createEnv({ hash: '#/reports/' + YEAR, db });
    await env.waitFor(
      () => activeByType(env, 'bar').length === 1 && activeByType(env, 'doughnut').length === 1,
      { label: 'yearly charts' }
    );
    const bar = activeByType(env, 'bar')[0];
    const oldDoughnut = activeByType(env, 'doughnut')[0];
    const callsBefore = env.fetchLog.length;

    env.click(env.$('#by-tag-card [data-tag-series="income"]'));
    await env.waitFor(() => env.$('#tag-series-empty'), { label: 'tag series empty' });
    expect(env.$('#tag-doughnut')).toBeNull();
    expect(env.$('#by-tag-card .report-chart')).toBeNull();
    expect(env.$('#by-tag-card .row')).toBeNull();
    expect(env.$('#by-tag-card .report-empty.report-empty--tag')).toBeTruthy();
    expect(env.$('#tag-series-empty').textContent.trim()).toBe('No income in ' + YEAR + '.');
    expect(env.$('#tag-total')).toBeNull();
    expect(env.$('#tag-legend')).toBeNull();
    expect(oldDoughnut.destroyed).toBe(true);
    expect(activeByType(env, 'doughnut').length).toBe(0);
    expect(bar.destroyed).toBe(false);
    expect(bar.updateCount).toBe(0);
    expect(env.fetchLog.length).toBe(callsBefore);

    env.click(env.$('#by-tag-card [data-tag-series="expense"]'));
    await env.waitFor(() => env.$('#tag-doughnut'), { label: 'doughnut recreated' });
    expect(env.$('#tag-series-empty')).toBeNull();
    expect(env.$('#by-tag-card .report-empty--tag')).toBeNull();
    expect(env.$('#by-tag-card #tag-legend')).toBeTruthy();
    expect(env.$('#by-tag-card #tag-total')).toBeTruthy();
    const recreatedDoughnut = activeByType(env, 'doughnut')[0];
    expect(recreatedDoughnut).toBeTruthy();
    expect(recreatedDoughnut).not.toBe(oldDoughnut);
    expect(recreatedDoughnut.destroyed).toBe(false);
    expect(bar.updateCount).toBe(0);
    expect(env.fetchLog.length).toBe(callsBefore);

    const monthlyEnv = await createEnv({ hash: '#/reports/' + YEAR + '/10', db });
    await monthlyEnv.waitFor(
      () => activeByType(monthlyEnv, 'line').length === 1 && activeByType(monthlyEnv, 'doughnut').length === 1,
      { label: 'monthly charts' }
    );
    const dailyWrapper = monthlyEnv.$('#monthly-daily-card .report-chart');
    const line = activeByType(monthlyEnv, 'line')[0];
    const doughnut = activeByType(monthlyEnv, 'doughnut')[0];
    const monthlyCalls = monthlyEnv.fetchLog.length;

    monthlyEnv.click(monthlyEnv.$('#daily-series-toggle [data-daily-series="income"]'));
    await monthlyEnv.waitFor(() => monthlyEnv.$('#daily-series-empty'), { label: 'daily series empty' });
    expect(monthlyEnv.$('#daily-line')).toBeNull();
    expect(monthlyEnv.$('#monthly-daily-card .report-chart')).toBe(dailyWrapper);
    expect(dailyWrapper.querySelector('.report-empty #daily-series-empty')).toBeTruthy();
    expect(monthlyEnv.$('#daily-series-empty').textContent.trim()).toBe(
      'No income in October ' + YEAR + '.'
    );
    expect(line.destroyed).toBe(true);
    expect(activeByType(monthlyEnv, 'line').length).toBe(0);
    expect(doughnut.destroyed).toBe(false);
    expect(doughnut.updateCount).toBe(0);
    expect(monthlyEnv.fetchLog.length).toBe(monthlyCalls);

    monthlyEnv.click(monthlyEnv.$('#daily-series-toggle [data-daily-series="expense"]'));
    await monthlyEnv.waitFor(() => monthlyEnv.$('#daily-line'), { label: 'daily line recreated' });
    expect(monthlyEnv.$('#daily-series-empty')).toBeNull();
    expect(monthlyEnv.$('#monthly-daily-card .report-chart')).toBe(dailyWrapper);
    const recreatedLine = activeByType(monthlyEnv, 'line')[0];
    expect(recreatedLine).toBeTruthy();
    expect(recreatedLine).not.toBe(line);
    expect(recreatedLine.destroyed).toBe(false);
    expect(doughnut.updateCount).toBe(0);
    expect(monthlyEnv.fetchLog.length).toBe(monthlyCalls);
  });

  test('charts include the 350 ms easeOutQuart animation and 0 ms under reduced motion', async () => {
    const db = openDatabase(':memory:');
    const tag = await seedTag(db, 'groceries');
    const tx = await seedTransaction(db, {
      occurredOn: YEAR + '-10-05',
      title: 'REWE',
      amountMinor: -4210,
    });
    await assignTag(db, tx, tag, 'manual');
    await seedTransaction(db, {
      occurredOn: YEAR + '-10-06',
      title: 'Salary',
      amountMinor: 2000,
    });

    const env = await createEnv({ hash: '#/reports/' + YEAR, db });
    await env.waitFor(
      () => env.$('#monthly-bar') && activeByType(env, 'bar').length === 1 && activeByType(env, 'doughnut').length === 1,
      { label: 'yearly charts' }
    );
    const bar = activeByType(env, 'bar')[0];
    const doughnut = activeByType(env, 'doughnut')[0];
    expect(bar.options.animation.duration).toBe(350);
    expect(bar.options.animation.easing).toBe('easeOutQuart');
    expect(doughnut.options.animation.duration).toBe(350);
    expect(doughnut.options.animation.easing).toBe('easeOutQuart');

    env.window.matchMedia = function (query) {
      return {
        matches: String(query).indexOf('prefers-reduced-motion') !== -1,
        media: String(query),
        onchange: null,
        addListener: function () {},
        removeListener: function () {},
        addEventListener: function () {},
        removeEventListener: function () {},
        dispatchEvent: function () {
          return false;
        },
      };
    };

    env.click(env.$('#series-toggle [data-series="income"]'));
    expect(bar.options.animation.duration).toBe(0);
    expect(bar.options.animation.easing).toBe('easeOutQuart');

    env.change(env.$('#report-month'), '10');
    await env.waitFor(() => contextText(env) === 'October ' + YEAR, { label: 'monthly view' });
    const line = activeByType(env, 'line')[0];
    const monthlyDoughnut = activeByType(env, 'doughnut')[0];
    expect(line).toBeTruthy();
    expect(monthlyDoughnut).toBeTruthy();
    expect(line.options.animation.duration).toBe(0);
    expect(line.options.animation.easing).toBe('easeOutQuart');
    expect(monthlyDoughnut.options.animation.duration).toBe(0);
    expect(monthlyDoughnut.options.animation.easing).toBe('easeOutQuart');
  });
});

describe('018 by tag card refinements', () => {
  async function seedSevenTagMonth(db, includeUntagged = true) {
    const tags = [];
    for (let i = 1; i <= 7; i++) {
      const tagId = await seedTag(db, 'tag-' + i);
      tags.push(tagId);
      const tx = await seedTransaction(db, {
        occurredOn: YEAR + '-03-05',
        title: 'Tx ' + i,
        amountMinor: -1000 * i,
      });
      await assignTag(db, tx, tagId, 'manual');
    }
    if (includeUntagged) {
      await seedTransaction(db, { occurredOn: YEAR + '-03-06', title: 'Untagged', amountMinor: -500 });
    }
    return tags;
  }

  test('doughnut slice clicks toggle tag/untagged filters and Others expansion like the legend', async () => {
    const db = openDatabase(':memory:');
    const tags = await seedSevenTagMonth(db);
    const env = await createEnv({ hash: '#/reports/' + YEAR, db });
    await env.waitFor(
      () => env.$('#by-tag-card #tag-legend button[data-filter-tag]') && activeCharts(env).some((c) => c.type === 'doughnut'),
      { label: 'yearly tag card' }
    );
    const doughnut = activeCharts(env).find((c) => c.type === 'doughnut');
    expect(doughnut.data.labels).toEqual(['tag-7', 'tag-6', 'tag-5', 'tag-4', 'Others', 'Untagged']);
    const callsBefore = env.fetchLog.length;
    const updatesBefore = doughnut.updateCount;

    doughnut.options.onClick({}, [{ index: 4 }], doughnut);
    await env.waitFor(
      () =>
        env.$$('#by-tag-card #tag-legend button[data-filter-tag]').length === 6 &&
        env.$('#by-tag-card #tag-legend button[data-action="toggle-tags"]') &&
        env.$('#by-tag-card #tag-legend button[data-action="toggle-tags"]').textContent.includes('Show fewer'),
      { label: 'Others slice expands legend' }
    );
    expect(env.window.location.hash).toBe('#/reports/' + YEAR);
    expect(env.fetchLog.length).toBe(callsBefore);
    expect(doughnut.updateCount).toBe(updatesBefore);
    expect(activeCharts(env).find((c) => c.type === 'doughnut')).toBe(doughnut);

    doughnut.options.onClick({}, [{ index: 4 }], doughnut);
    await env.waitFor(() => env.$$('#by-tag-card #tag-legend button[data-filter-tag]').length === 4, {
      label: 'Others slice collapses legend',
    });
    expect(env.window.location.hash).toBe('#/reports/' + YEAR);
    expect(env.fetchLog.length).toBe(callsBefore);
    expect(doughnut.updateCount).toBe(updatesBefore);

    doughnut.options.onClick({}, [{ index: 0 }], doughnut);
    await env.waitFor(() => env.window.location.hash === '#/reports/' + YEAR + '?tags=' + tags[6], {
      label: 'tag slice sets filter',
    });
    const activeDoughnut = activeCharts(env).find((c) => c.type === 'doughnut');
    const activeIndex = activeDoughnut.data.labels.indexOf('tag-7');
    expect(activeIndex).toBeGreaterThan(-1);
    activeDoughnut.options.onClick({}, [{ index: activeIndex }], activeDoughnut);
    await env.waitFor(() => env.window.location.hash === '#/reports/' + YEAR, {
      label: 'second tag slice click clears filter',
    });

    const untaggedDoughnut = activeCharts(env).find((c) => c.type === 'doughnut');
    const untaggedIndex = untaggedDoughnut.data.labels.indexOf('Untagged');
    expect(untaggedIndex).toBeGreaterThan(-1);
    untaggedDoughnut.options.onClick({}, [{ index: untaggedIndex }], untaggedDoughnut);
    await env.waitFor(() => env.window.location.hash === '#/reports/' + YEAR + '?untagged=1', {
      label: 'untagged slice toggles filter',
    });
    expect(env.fetchLog.length).toBe(callsBefore);

    const hoverCanvas = env.$('#tag-doughnut');
    untaggedDoughnut.options.onHover({}, [{ index: untaggedIndex }], untaggedDoughnut);
    expect(hoverCanvas.style.cursor).toBe('pointer');
    untaggedDoughnut.options.onHover({}, [], untaggedDoughnut);
    expect(hoverCanvas.style.cursor).toBe('');
  });

  test('a filter with no selected-series data shows the empty tag card until the filter is cleared', async () => {
    const db = openDatabase(':memory:');
    const incomeTag = await seedTag(db, 'income-only');
    const expenseTag = await seedTag(db, 'expense-tag');
    const incomeTx = await seedTransaction(db, {
      occurredOn: YEAR + '-03-05',
      title: 'Salary',
      amountMinor: 200000,
    });
    await assignTag(db, incomeTx, incomeTag, 'manual');
    const expenseTx = await seedTransaction(db, {
      occurredOn: YEAR + '-03-06',
      title: 'Shop',
      amountMinor: -1000,
    });
    await assignTag(db, expenseTx, expenseTag, 'manual');

    const env = await createEnv({ hash: '#/reports/' + YEAR + '?tags=' + incomeTag, db });
    await env.waitFor(() => env.$('#by-tag-card #tag-series-empty'), {
      label: 'empty tag card for filtered expense series',
    });
    expect(env.$('#by-tag-card .report-empty.report-empty--tag')).toBeTruthy();
    expect(env.$('#by-tag-card #tag-series-empty').textContent.trim()).toBe('No expenses in ' + YEAR + '.');
    expect(env.$('#tag-legend')).toBeNull();
    expect(env.$('#tag-total')).toBeNull();
    expect(env.$('#tag-doughnut')).toBeNull();
    expect(activeCharts(env).filter((c) => c.type === 'doughnut').length).toBe(0);
    // The active zero-selected-series filter row rules only apply when the card is non-empty.
    expect(env.$('#by-tag-card #tag-legend button[data-filter-tag]')).toBeNull();

    env.check(env.$('input[data-tag-id="' + incomeTag + '"]'), false);
    await env.waitFor(() => env.window.location.hash === '#/reports/' + YEAR, {
      label: 'filter cleared',
    });
    await env.waitFor(() => env.$('#by-tag-card #tag-legend button[data-filter-tag="' + expenseTag + '"]'), {
      label: 'expense tag visible after clearing filter',
    });
    expect(env.$('#by-tag-card #tag-series-empty')).toBeNull();
    expect(env.$('#by-tag-card #tag-legend button[data-filter-tag="' + incomeTag + '"]')).toBeNull();
    expect(env.$('#tag-doughnut')).toBeTruthy();
    expect(env.$('#tag-total .app-tag-total-label').textContent.trim()).toBe('Total Expenses');
  });

  test('monthly By tag card shares the 4 + Others + Untagged limit, two-series toggle and slice clicks', async () => {
    const db = openDatabase(':memory:');
    const tags = await seedSevenTagMonth(db);
    const env = await createEnv({ hash: '#/reports/' + YEAR + '/03', db });
    await env.waitFor(
      () =>
        env.$('#monthly-by-tag-card #tag-legend button[data-filter-tag]') &&
        activeCharts(env).some((c) => c.type === 'doughnut'),
      { label: 'monthly by tag card' }
    );
    const card = env.$('#monthly-by-tag-card');
    const seriesButtons = Array.from(card.querySelectorAll('#tag-series-toggle [data-tag-series]'));
    expect(seriesButtons.map((b) => b.textContent.trim())).toEqual(['Expenses', 'Income']);
    expect(card.querySelector('[data-tag-series="net"]')).toBeNull();
    expect(card.querySelectorAll('#tag-legend button[data-filter-tag]').length).toBe(4);
    expect(card.querySelector('#tag-legend button[data-action="toggle-tags"]').textContent).toContain('Others');
    expect(card.querySelector('#tag-legend button[data-filter-untagged="true"]')).toBeTruthy();

    const doughnut = activeCharts(env).find((c) => c.type === 'doughnut');
    expect(doughnut.data.labels).toEqual(['tag-7', 'tag-6', 'tag-5', 'tag-4', 'Others', 'Untagged']);
    const callsBefore = env.fetchLog.length;
    const updatesBefore = doughnut.updateCount;
    doughnut.options.onClick({}, [{ index: 0 }], doughnut);
    await env.waitFor(() => env.window.location.hash === '#/reports/' + YEAR + '/03?tags=' + tags[6], {
      label: 'monthly tag slice sets filter preserving month',
    });
    expect(env.fetchLog.length).toBe(callsBefore);
    const updatedDoughnut = activeCharts(env).find((c) => c.type === 'doughnut');
    expect(updatedDoughnut).toBe(doughnut);
    expect(doughnut.updateCount).toBeGreaterThan(updatesBefore);
    expect(card.querySelector('#tag-legend button[data-filter-tag="' + tags[6] + '"]').classList.contains('active')).toBe(true);

    env.click(card.querySelector('#tag-series-toggle [data-tag-series="income"]'));
    await env.waitFor(() => env.$('#tag-series-empty'), { label: 'monthly income empty' });
    expect(env.$('#tag-series-empty').textContent.trim()).toBe('No income in March ' + YEAR + '.');
    expect(card.querySelector('.report-empty.report-empty--tag')).toBeTruthy();
    expect(card.querySelector('#tag-total')).toBeNull();
    expect(card.querySelector('#tag-legend')).toBeNull();
    expect(card.querySelector('#tag-doughnut')).toBeNull();
    expect(card.querySelector('.row')).toBeNull();
    expect(env.fetchLog.length).toBe(callsBefore);
  });
});

describe('034 empty report series states', () => {
  test('yearly Monthly spending shows a centered empty state for an empty selected series', async () => {
    const db = openDatabase(':memory:');
    await seedTransaction(db, {
      occurredOn: YEAR + '-10-05',
      title: 'Groceries',
      amountMinor: -1200,
    });
    const env = await createEnv({ hash: '#/reports/' + YEAR, db });
    await env.waitFor(
      () => env.$('#monthly-bar') && activeCharts(env).some((c) => c.type === 'bar'),
      { label: 'expense bar chart' }
    );
    const oldBar = activeCharts(env).find((c) => c.type === 'bar');
    const card = env.$('#monthly-spending-card');
    const wrapper = card.querySelector('.report-chart');
    const callsBefore = env.fetchLog.length;

    env.click(env.$('#series-toggle [data-series="income"]'));
    await env.waitFor(() => env.$('#monthly-series-empty'), { label: 'monthly empty state' });

    expect(card.querySelector('.report-chart')).toBe(wrapper);
    expect(wrapper.querySelector('.report-empty')).toBeTruthy();
    expect(wrapper.querySelector('.report-empty').getAttribute('role')).toBe('status');
    expect(env.$('#monthly-series-empty').textContent.trim()).toBe('No income in ' + YEAR + '.');
    expect(card.querySelector('#monthly-bar')).toBeNull();
    expect(wrapper.hasAttribute('role')).toBe(false);
    expect(wrapper.hasAttribute('aria-label')).toBe(false);
    expect(oldBar.destroyed).toBe(true);
    expect(activeCharts(env).filter((c) => c.type === 'bar').length).toBe(0);
    expect(env.fetchLog.length).toBe(callsBefore);
  });

  test('yearly window-empty messages follow the trailing range and the bar chart returns when the window has data', async () => {
    const db = openDatabase(':memory:');
    await seedTransaction(db, {
      occurredOn: YEAR + '-01-10',
      title: 'January income',
      amountMinor: 50000,
    });
    const env = await createEnv({ hash: '#/reports/' + YEAR, db });
    await env.waitFor(() => env.$('#monthly-spending-card'), { label: 'yearly report' });

    env.click(env.$('#series-toggle [data-series="income"]'));
    await env.waitFor(
      () =>
        env.$('#monthly-series-empty') &&
        env.$('#monthly-series-empty').textContent.includes('last 6 months'),
      { label: '6-month window empty' }
    );
    expect(env.$('#monthly-series-empty').textContent.trim()).toBe(
      'No income in the last 6 months of ' + YEAR + '.'
    );
    expect(env.$('#monthly-bar')).toBeNull();

    env.click(env.$('#range-menu [data-range="3"]'));
    await env.waitFor(
      () =>
        env.$('#monthly-series-empty') &&
        env.$('#monthly-series-empty').textContent.includes('last 3 months'),
      { label: '3-month window empty' }
    );
    expect(env.$('#monthly-series-empty').textContent.trim()).toBe(
      'No income in the last 3 months of ' + YEAR + '.'
    );
    expect(env.$('#monthly-bar')).toBeNull();

    const db2 = openDatabase(':memory:');
    await seedTransaction(db2, {
      occurredOn: YEAR + '-11-05',
      title: 'November income',
      amountMinor: 50000,
    });
    const env2 = await createEnv({ hash: '#/reports/' + YEAR, db: db2 });
    await env2.waitFor(() => env2.$('#monthly-spending-card'), { label: 'window with income' });
    env2.click(env2.$('#series-toggle [data-series="income"]'));
    await env2.waitFor(
      () => env2.$('#monthly-bar') && activeCharts(env2).some((c) => c.type === 'bar'),
      { label: 'bar chart rendered for window with income' }
    );
    expect(env2.$('#monthly-series-empty')).toBeNull();
    expect(env2.$('#monthly-spending-card .report-chart').getAttribute('role')).toBe('img');
    expect(env2.$('#monthly-spending-card .report-chart').getAttribute('aria-label')).toBe(
      'Income by month for ' + YEAR
    );
  });

  test('yearly By tag card switches between doughnut/legend/total and the centered empty state', async () => {
    const db = openDatabase(':memory:');
    const tag = await seedTag(db, 'groceries');
    const tx = await seedTransaction(db, {
      occurredOn: YEAR + '-10-05',
      title: 'Groceries',
      amountMinor: -1000,
    });
    await assignTag(db, tx, tag, 'manual');
    const env = await createEnv({ hash: '#/reports/' + YEAR, db });
    await env.waitFor(
      () =>
        env.$('#by-tag-card #tag-doughnut') &&
        activeCharts(env).some((c) => c.type === 'doughnut'),
      { label: 'by-tag doughnut' }
    );
    const oldDoughnut = activeCharts(env).find((c) => c.type === 'doughnut');

    env.click(env.$('#by-tag-card [data-tag-series="income"]'));
    await env.waitFor(() => env.$('#tag-series-empty'), { label: 'tag empty state' });
    const empty = env.$('#by-tag-card .report-empty');
    expect(empty).toBeTruthy();
    expect(empty.classList.contains('report-empty--tag')).toBe(true);
    expect(empty.getAttribute('role')).toBe('status');
    expect(env.$('#tag-series-empty').textContent.trim()).toBe('No income in ' + YEAR + '.');
    expect(env.$('#tag-doughnut')).toBeNull();
    expect(env.$('#tag-legend')).toBeNull();
    expect(env.$('#tag-total')).toBeNull();
    expect(env.$('#by-tag-card .row')).toBeNull();
    expect(oldDoughnut.destroyed).toBe(true);
    expect(activeCharts(env).filter((c) => c.type === 'doughnut').length).toBe(0);

    env.click(env.$('#by-tag-card [data-tag-series="expense"]'));
    await env.waitFor(
      () => env.$('#tag-doughnut') && env.$('#tag-legend') && env.$('#tag-total'),
      { label: 'by-tag content restored' }
    );
    expect(env.$('#tag-series-empty')).toBeNull();
    expect(env.$('#by-tag-card .report-empty--tag')).toBeNull();
    expect(activeCharts(env).filter((c) => c.type === 'doughnut').length).toBe(1);
    expect(env.$('#tag-total .app-tag-total-label').textContent.trim()).toBe('Total Expenses');
    expect(env.$('#tag-total .app-tag-total-value').textContent.trim()).toBe('$10.00');
    expect(env.$('#tag-legend').textContent).toContain('groceries');

    env.click(env.$('#by-tag-card [data-tag-series="income"]'));
    await env.waitFor(() => env.$('#tag-series-empty'), { label: 'tag empty state again' });
    expect(env.$('#tag-doughnut')).toBeNull();
    expect(env.$('#tag-legend')).toBeNull();
    expect(env.$('#tag-total')).toBeNull();
    expect(activeCharts(env).filter((c) => c.type === 'doughnut').length).toBe(0);
  });

  test('income-only year renders both cards empty for the default Expenses series on first paint', async () => {
    const db = openDatabase(':memory:');
    await seedTransaction(db, {
      occurredOn: YEAR + '-11-05',
      title: 'Salary',
      amountMinor: 500000,
    });
    const env = await createEnv({ hash: '#/reports/' + YEAR, db });
    await env.waitFor(
      () => env.$('#monthly-series-empty') && env.$('#tag-series-empty'),
      { label: 'initial empty cards' }
    );

    expect(env.$('#monthly-series-empty').textContent.trim()).toBe('No expenses in ' + YEAR + '.');
    expect(env.$('#tag-series-empty').textContent.trim()).toBe('No expenses in ' + YEAR + '.');
    expect(env.$('#by-tag-card .report-empty.report-empty--tag')).toBeTruthy();
    expect(env.$('#monthly-spending-card .report-chart').hasAttribute('role')).toBe(false);
    expect(env.$('#monthly-spending-card .report-chart').hasAttribute('aria-label')).toBe(false);
    expect(env.$('#monthly-bar')).toBeNull();
    expect(env.$('#tag-doughnut')).toBeNull();
    expect(env.$('#tag-legend')).toBeNull();
    expect(env.$('#tag-total')).toBeNull();
    expect(activeCharts(env).length).toBe(0);
    expect(env.$('.stat-card[data-stat="expense"] .display-6').textContent.trim()).toBe('$0.00');
    expect(env.$('.stat-card[data-stat="income"] .display-6').textContent.trim()).toBe('$5,000.00');
    expect(env.$('.stat-card[data-stat="net"] .display-6').textContent).toContain('5,000.00');
  });

  test('net zero shows the net-activity empty state and selecting Expenses restores the bar chart', async () => {
    const db = openDatabase(':memory:');
    await seedTransaction(db, {
      occurredOn: YEAR + '-10-05',
      title: 'Expense',
      amountMinor: -1000,
    });
    await seedTransaction(db, {
      occurredOn: YEAR + '-10-06',
      title: 'Income',
      amountMinor: 1000,
    });
    const env = await createEnv({ hash: '#/reports/' + YEAR, db });
    await env.waitFor(
      () => env.$('#monthly-bar') && activeCharts(env).some((c) => c.type === 'bar'),
      { label: 'expense bar chart' }
    );
    const oldBar = activeCharts(env).find((c) => c.type === 'bar');

    env.click(env.$('#series-toggle [data-series="net"]'));
    await env.waitFor(() => env.$('#monthly-series-empty'), { label: 'net empty state' });
    expect(env.$('#monthly-series-empty').textContent.trim()).toBe(
      'No net activity in ' + YEAR + '.'
    );
    expect(env.$('#monthly-bar')).toBeNull();
    expect(oldBar.destroyed).toBe(true);
    expect(activeCharts(env).filter((c) => c.type === 'bar').length).toBe(0);

    env.click(env.$('#series-toggle [data-series="expense"]'));
    await env.waitFor(
      () => env.$('#monthly-bar') && activeCharts(env).some((c) => c.type === 'bar'),
      { label: 'expense bar chart restored' }
    );
    expect(env.$('#monthly-series-empty')).toBeNull();
    expect(activeCharts(env).filter((c) => c.type === 'bar').length).toBe(1);
    expect(activeCharts(env).find((c) => c.type === 'bar').data.datasets[0].data).toEqual([
      0, 0, 0, 1000, 0, 0,
    ]);
  });

  test('monthly Daily spending and By tag cards show month-year empty states and restore their charts', async () => {
    const db = openDatabase(':memory:');
    const tag = await seedTag(db, 'groceries');
    const tx = await seedTransaction(db, {
      occurredOn: YEAR + '-03-05',
      title: 'Groceries',
      amountMinor: -1000,
    });
    await assignTag(db, tx, tag, 'manual');
    const env = await createEnv({ hash: '#/reports/' + YEAR + '/03', db });
    await env.waitFor(
      () =>
        env.$('#daily-line') &&
        env.$('#tag-doughnut') &&
        activeCharts(env).some((c) => c.type === 'line') &&
        activeCharts(env).some((c) => c.type === 'doughnut'),
      { label: 'monthly charts' }
    );
    const oldLine = activeCharts(env).find((c) => c.type === 'line');
    const oldDoughnut = activeCharts(env).find((c) => c.type === 'doughnut');
    const dailyWrapper = env.$('#monthly-daily-card .report-chart');

    env.click(env.$('#monthly-daily-card [data-daily-series="income"]'));
    await env.waitFor(() => env.$('#daily-series-empty'), { label: 'daily monthly empty' });
    expect(env.$('#daily-series-empty').textContent.trim()).toBe('No income in March ' + YEAR + '.');
    expect(dailyWrapper.querySelector('.report-empty')).toBeTruthy();
    expect(env.$('#daily-line')).toBeNull();
    expect(dailyWrapper.hasAttribute('role')).toBe(false);
    expect(dailyWrapper.hasAttribute('aria-label')).toBe(false);
    expect(oldLine.destroyed).toBe(true);

    env.click(env.$('#monthly-by-tag-card [data-tag-series="income"]'));
    await env.waitFor(() => env.$('#tag-series-empty'), { label: 'monthly tag empty' });
    expect(env.$('#monthly-by-tag-card .report-empty.report-empty--tag')).toBeTruthy();
    expect(env.$('#tag-series-empty').textContent.trim()).toBe('No income in March ' + YEAR + '.');
    expect(env.$('#tag-doughnut')).toBeNull();
    expect(env.$('#tag-legend')).toBeNull();
    expect(env.$('#tag-total')).toBeNull();
    expect(oldDoughnut.destroyed).toBe(true);
    expect(activeCharts(env).filter((c) => c.type === 'doughnut').length).toBe(0);

    env.click(env.$('#monthly-daily-card [data-daily-series="expense"]'));
    await env.waitFor(
      () => env.$('#daily-line') && activeCharts(env).some((c) => c.type === 'line'),
      { label: 'daily line restored' }
    );
    expect(env.$('#daily-series-empty')).toBeNull();
    expect(env.$('#monthly-daily-card .report-chart')).toBe(dailyWrapper);
    expect(dailyWrapper.getAttribute('role')).toBe('img');
    expect(dailyWrapper.getAttribute('aria-label')).toBe('Expenses by day for March ' + YEAR);

    env.click(env.$('#monthly-by-tag-card [data-tag-series="expense"]'));
    await env.waitFor(
      () => env.$('#tag-doughnut') && env.$('#tag-legend') && env.$('#tag-total'),
      { label: 'monthly by-tag restored' }
    );
    expect(env.$('#tag-series-empty')).toBeNull();
    expect(env.$('#monthly-by-tag-card .row')).toBeTruthy();
    expect(activeCharts(env).filter((c) => c.type === 'doughnut').length).toBe(1);
    expect(env.$('#tag-total .app-tag-total-value').textContent.trim()).toBe('$10.00');
  });

  test('a tag filter that removes the selected tag series shows the empty By tag card until cleared', async () => {
    const db = openDatabase(':memory:');
    const expenseTag = await seedTag(db, 'expense-tag');
    const incomeTag = await seedTag(db, 'income-tag');
    const expenseTx = await seedTransaction(db, {
      occurredOn: YEAR + '-10-05',
      title: 'Shop',
      amountMinor: -1000,
    });
    await assignTag(db, expenseTx, expenseTag, 'manual');
    const incomeTx = await seedTransaction(db, {
      occurredOn: YEAR + '-10-06',
      title: 'Salary',
      amountMinor: 2000,
    });
    await assignTag(db, incomeTx, incomeTag, 'manual');
    const env = await createEnv({ hash: '#/reports/' + YEAR, db });
    await env.waitFor(() => env.$('#by-tag-card #tag-doughnut'), { label: 'tag doughnut' });

    env.check(env.$('input[data-tag-id="' + incomeTag + '"]'), true);
    await env.waitFor(
      () => env.window.location.hash.includes('tags=' + incomeTag) && env.$('#tag-series-empty'),
      { label: 'filtered empty tag card' }
    );
    expect(env.$('#tag-series-empty').textContent.trim()).toBe('No expenses in ' + YEAR + '.');
    expect(env.$('#monthly-by-tag-card')).toBeNull();
    expect(env.$('#by-tag-card .report-empty.report-empty--tag')).toBeTruthy();
    expect(env.$('#tag-total')).toBeNull();
    expect(env.$('#tag-legend')).toBeNull();
    expect(env.$('#tag-doughnut')).toBeNull();
    expect(env.$('#by-tag-card').textContent).not.toContain('Total Expenses');

    env.check(env.$('input[data-tag-id="' + incomeTag + '"]'), false);
    await env.waitFor(() => env.window.location.hash === '#/reports/' + YEAR, { label: 'filter cleared' });
    await env.waitFor(
      () => env.$('#by-tag-card #tag-doughnut') && env.$('#by-tag-card #tag-legend'),
      { label: 'tag card restored' }
    );
    expect(env.$('#tag-series-empty')).toBeNull();
    expect(env.$('#tag-total .app-tag-total-value').textContent.trim()).toBe('$10.00');
    expect(env.$('#tag-legend').textContent).toContain('expense-tag');
  });

  test('yearly empty-series updates stay in place without replacing the shell, dropdown or scroll and leave no stale charts', async () => {
    const db = openDatabase(':memory:');
    const tag = await seedTag(db, 'groceries');
    const expense = await seedTransaction(db, {
      occurredOn: YEAR + '-10-05',
      title: 'Groceries',
      amountMinor: -1000,
    });
    await assignTag(db, expense, tag, 'manual');
    await seedTransaction(db, {
      occurredOn: YEAR + '-01-10',
      title: 'January income',
      amountMinor: 2000,
    });
    const env = await createEnv({ hash: '#/reports/' + YEAR, db });
    await env.waitFor(
      () => env.$('#monthly-bar') && activeCharts(env).some((c) => c.type === 'bar'),
      { label: 'yearly bar chart' }
    );
    const filterCard = env.$('.app-card.app-filter-card');
    const content = env.$('#reports-content');
    const menu = env.$('#filter-tags-menu');
    const toggle = env.$('#filter-tags-toggle');
    menu.classList.add('show');
    toggle.setAttribute('aria-expanded', 'true');
    const scrollCalls = [];
    env.window.scrollTo = function (x, y) {
      scrollCalls.push([x, y]);
    };
    Object.defineProperty(env.window, 'scrollY', { value: 420, configurable: true, writable: true });
    Object.defineProperty(env.window, 'pageYOffset', { value: 420, configurable: true, writable: true });
    const oldBar = activeCharts(env).find((c) => c.type === 'bar');
    const callsBefore = env.fetchLog.length;

    env.click(env.$('#series-toggle [data-series="income"]'));
    await env.waitFor(
      () => env.$('#monthly-series-empty') && env.$('#monthly-series-empty').textContent.includes('last 6 months'),
      { label: 'window empty income' }
    );
    expect(oldBar.destroyed).toBe(true);
    expect(env.$('#monthly-series-empty').textContent.trim()).toBe(
      'No income in the last 6 months of ' + YEAR + '.'
    );
    expect(env.$('#monthly-bar')).toBeNull();
    expect(activeCharts(env).filter((c) => c.type === 'bar').length).toBe(0);

    env.click(env.$('#range-menu [data-range="3"]'));
    await env.waitFor(
      () => env.$('#monthly-series-empty') && env.$('#monthly-series-empty').textContent.includes('last 3 months'),
      { label: '3-month window empty income' }
    );
    expect(env.$('#monthly-series-empty').textContent.trim()).toBe(
      'No income in the last 3 months of ' + YEAR + '.'
    );

    env.check(env.$('input[data-tag-id="' + tag + '"]'), true);
    await env.waitFor(
      () => env.window.location.hash.includes('tags=' + tag) && env.$('#monthly-series-empty').textContent.trim() === 'No income in ' + YEAR + '.',
      { label: 'filter removes income from year' }
    );
    expect(env.$('#monthly-series-empty').textContent.trim()).toBe('No income in ' + YEAR + '.');
    expect(env.$('#monthly-bar')).toBeNull();

    env.check(env.$('input[data-tag-id="' + tag + '"]'), false);
    await env.waitFor(
      () => env.window.location.hash === '#/reports/' + YEAR && env.$('#monthly-series-empty').textContent.includes('last 3 months'),
      { label: 'filter cleared restores window message' }
    );
    expect(env.$('#monthly-series-empty').textContent.trim()).toBe(
      'No income in the last 3 months of ' + YEAR + '.'
    );

    env.click(env.$('#series-toggle [data-series="expense"]'));
    await env.waitFor(
      () => env.$('#monthly-bar') && activeCharts(env).some((c) => c.type === 'bar'),
      { label: 'bar chart restored' }
    );
    expect(env.$('#monthly-series-empty')).toBeNull();
    expect(env.$('#monthly-spending-card').querySelectorAll('#monthly-bar').length).toBe(1);
    expect(activeCharts(env).filter((c) => c.type === 'bar').length).toBe(1);
    expect(activeCharts(env).find((c) => c.type === 'bar')).not.toBe(oldBar);
    expect(env.$('#reports-content')).toBe(content);
    expect(env.$('.app-card.app-filter-card')).toBe(filterCard);
    expect(env.$('#filter-tags-menu')).toBe(menu);
    expect(menu.classList.contains('show')).toBe(true);
    expect(env.$('#filter-tags-toggle')).toBe(toggle);
    expect(toggle.getAttribute('aria-expanded')).toBe('true');
    expect(scrollCalls).toEqual([]);
    expect(env.window.scrollY).toBe(420);
    expect(env.fetchLog.length).toBe(callsBefore);
  });

  test('whole-report empty state stays unchanged and totals stat cards remain visible in empty-series cases', async () => {
    const emptyDb = openDatabase(':memory:');
    const emptyEnv = await createEnv({ hash: '#/reports/' + YEAR, db: emptyDb });
    await emptyEnv.waitFor(() => emptyEnv.$('.app-empty-state'), { label: 'empty year' });
    expect(emptyEnv.$('.app-empty-state').textContent).toContain('No transactions for ' + YEAR + '.');
    expect(emptyEnv.$('#monthly-spending-card')).toBeNull();
    expect(emptyEnv.$('#by-tag-card')).toBeNull();
    expect(emptyEnv.$$('.stat-card').length).toBe(3);
    expect(emptyEnv.$$('.stat-card .display-6').map((el) => el.textContent.trim())).toEqual([
      '$0.00',
      '$0.00',
      '$0.00',
    ]);

    const monthEmptyEnv = await createEnv({ hash: '#/reports/' + YEAR + '/03', db: emptyDb });
    await monthEmptyEnv.waitFor(() => monthEmptyEnv.$('.app-empty-state'), { label: 'empty month' });
    expect(monthEmptyEnv.$('.app-empty-state').textContent).toContain(
      'No transactions in March ' + YEAR + '.'
    );
    expect(monthEmptyEnv.$('#monthly-daily-card')).toBeNull();
    expect(monthEmptyEnv.$('#monthly-by-tag-card')).toBeNull();
    expect(monthEmptyEnv.$$('.stat-card').length).toBe(3);

    const db = openDatabase(':memory:');
    await seedTransaction(db, {
      occurredOn: YEAR + '-10-05',
      title: 'Only expense',
      amountMinor: -1000,
    });
    const env = await createEnv({ hash: '#/reports/' + YEAR, db });
    await env.waitFor(() => env.$('#monthly-bar'), { label: 'expense chart' });
    env.click(env.$('#series-toggle [data-series="income"]'));
    await env.waitFor(() => env.$('#monthly-series-empty'), { label: 'income empty series' });
    expect(env.$('.stat-card[data-stat="expense"] .display-6').textContent.trim()).toBe('$10.00');
    expect(env.$('.stat-card[data-stat="income"] .display-6').textContent.trim()).toBe('$0.00');
    expect(env.$('.stat-card[data-stat="net"] .display-6').textContent).toContain('10.00');
  });
});

describe('044 clickable month cells and exact tag doughnut colours', () => {
  async function seedFilteredYear() {
    const db = openDatabase(':memory:');
    const tag = await seedTag(db, 'groceries', '#198754');
    const tx = await seedTransaction(db, {
      occurredOn: YEAR + '-03-05',
      title: 'REWE',
      amountMinor: -4210,
    });
    await assignTag(db, tx, tag, 'manual');
    return { db, tag };
  }

  test('desktop month metric cells navigate to the month while preserving filters', async () => {
    const { db, tag } = await seedFilteredYear();
    for (const metric of ['expense', 'income', 'net']) {
      const env = await createEnv({
        hash: '#/reports/' + YEAR + '?tags=' + tag + '&untagged=1',
        db,
      });
      await env.waitFor(() => env.$$('th[data-month]').length === 12, {
        label: 'yearly month table for ' + metric,
      });
      env.click(env.$('tr[data-metric="' + metric + '"] td[data-month="3"]'));
      await env.waitFor(
        () => env.window.location.hash === '#/reports/' + YEAR + '/03?tags=' + tag + '&untagged=1',
        { label: 'month navigation from ' + metric + ' cell preserves filter' }
      );
      await env.waitFor(
        () => contextText(env) === 'March ' + YEAR && env.$('#monthly-by-tag-card'),
        { label: 'monthly view rendered from ' + metric + ' cell' }
      );
      expect(env.$('input[data-tag-id="' + tag + '"]').checked).toBe(true);
      expect(env.$('#filter-untagged').checked).toBe(true);
    }
  });

  test('desktop month header cells and empty month cells navigate with filters preserved', async () => {
    const db = openDatabase(':memory:');
    const tag = await seedTag(db, 'groceries', '#198754');
    const tx = await seedTransaction(db, {
      occurredOn: YEAR + '-10-05',
      title: 'October',
      amountMinor: -1000,
    });
    await assignTag(db, tx, tag, 'manual');

    for (const selector of [
      'th[data-month="2"]',
      'tr[data-metric="expense"] td[data-month="2"]',
    ]) {
      const env = await createEnv({ hash: '#/reports/' + YEAR + '?tags=' + tag, db });
      await env.waitFor(() => env.$$('th[data-month]').length === 12, {
        label: 'yearly month table for ' + selector,
      });
      env.click(env.$(selector));
      await env.waitFor(
        () => env.window.location.hash === '#/reports/' + YEAR + '/02?tags=' + tag,
        { label: 'empty February navigation from ' + selector }
      );
      await env.waitFor(() => contextText(env) === 'February ' + YEAR, {
        label: 'February monthly context from ' + selector,
      });
      expect(env.$('.app-empty-state').textContent).toContain('No transactions in February ' + YEAR + '.');
      expect(env.$('input[data-tag-id="' + tag + '"]').checked).toBe(true);
    }
  });

  test('month table headers and invalid data-month targets do not navigate', async () => {
    const { db } = await seedFilteredYear();
    const env = await createEnv({ hash: '#/reports/' + YEAR, db });
    await env.waitFor(() => env.$$('th[data-month]').length === 12, { label: 'yearly month table' });
    const hashBefore = env.window.location.hash;

    env.click(env.$('table.app-month-table thead th:not([data-month])'));
    env.click(env.$('tr[data-metric="expense"] th[scope="row"]'));
    const invalid = env.document.createElement('span');
    invalid.setAttribute('data-month', '99');
    invalid.textContent = 'invalid';
    env.$('#months-table-host').appendChild(invalid);
    env.click(invalid);
    const missing = env.document.createElement('span');
    missing.textContent = 'missing';
    env.$('#months-table-host').appendChild(missing);
    env.click(missing);

    expect(env.window.location.hash).toBe(hashBefore);
    expect(contextText(env)).toBe('Overview \u00b7 ' + YEAR);
    expect(env.$('#months-card table.app-month-table')).toBeTruthy();
  });

  test('Enter and Space on the month label button navigate once', async () => {
    const { db } = await seedFilteredYear();
    for (const key of ['Enter', ' ']) {
      const env = await createEnv({ hash: '#/reports/' + YEAR, db });
      await env.waitFor(() => env.$$('th[data-month]').length === 12, { label: 'yearly month table' });
      const button = env.$('th[data-month="3"] button.app-month-link');
      button.focus();
      expect(env.document.activeElement).toBe(button);
      const event = new env.window.KeyboardEvent('keydown', {
        key: key,
        bubbles: true,
        cancelable: true,
      });
      button.dispatchEvent(event);
      expect(event.defaultPrevented).toBe(true);
      await env.waitFor(() => env.window.location.hash === '#/reports/' + YEAR + '/03', {
        label: 'month navigation via ' + (key === ' ' ? 'Space' : key),
      });
      await env.waitFor(() => contextText(env) === 'March ' + YEAR, {
        label: 'March view via ' + (key === ' ' ? 'Space' : key),
      });
    }
  });

  test('desktop month cells highlight the whole month column on hover and clear when leaving', async () => {
    const { db } = await seedFilteredYear();
    const env = await createEnv({ hash: '#/reports/' + YEAR, db });
    await env.waitFor(() => env.$$('th[data-month]').length === 12, {
      label: 'yearly month table',
    });
    const table = env.$('table.app-month-table');
    const monthCells = (month) =>
      env.$$('th[data-month="' + month + '"], td[data-month="' + month + '"]', table);
    const hover = (node) =>
      node.dispatchEvent(new env.window.MouseEvent('mouseover', { bubbles: true }));
    const out = (node, related) =>
      node.dispatchEvent(
        new env.window.MouseEvent('mouseout', { bubbles: true, relatedTarget: related || null })
      );

    expect(monthCells(3).length).toBe(4);
    hover(env.$('tr[data-metric="expense"] td[data-month="3"]'));
    for (const cell of monthCells(3)) {
      expect(cell.classList.contains('app-month-hover')).toBe(true);
    }
    expect(env.$$('.app-month-hover').length).toBe(4);

    hover(env.$('th[data-month="3"] button.app-month-link'));
    expect(env.$$('.app-month-hover').length).toBe(4);

    hover(env.$('tr[data-metric="income"] td[data-month="4"]'));
    for (const cell of monthCells(3)) {
      expect(cell.classList.contains('app-month-hover')).toBe(false);
    }
    for (const cell of monthCells(4)) {
      expect(cell.classList.contains('app-month-hover')).toBe(true);
    }
    expect(env.$$('.app-month-hover').length).toBe(4);

    hover(env.$('table.app-month-table thead th:not([data-month])'));
    expect(env.$$('.app-month-hover').length).toBe(0);

    const cell5 = env.$('tr[data-metric="net"] td[data-month="5"]');
    hover(cell5);
    expect(env.$$('.app-month-hover').length).toBe(4);
    out(cell5, null);
    expect(env.$$('.app-month-hover').length).toBe(0);
  });

  test('desktop month label focus highlights the column and blur clears it', async () => {
    const { db } = await seedFilteredYear();
    const env = await createEnv({ hash: '#/reports/' + YEAR, db });
    await env.waitFor(() => env.$$('th[data-month]').length === 12, {
      label: 'yearly month table',
    });
    const table = env.$('table.app-month-table');
    const button = env.$('th[data-month="3"] button.app-month-link');
    button.dispatchEvent(new env.window.FocusEvent('focusin', { bubbles: true }));
    const cells = env.$$('th[data-month="3"], td[data-month="3"]', table);
    expect(cells.length).toBe(4);
    for (const cell of cells) {
      expect(cell.classList.contains('app-month-hover')).toBe(true);
    }
    expect(env.$$('.app-month-hover').length).toBe(4);
    button.dispatchEvent(
      new env.window.FocusEvent('focusout', { bubbles: true, relatedTarget: null })
    );
    expect(env.$$('.app-month-hover').length).toBe(0);

    env.$('table.app-month-table thead th:not([data-month])').dispatchEvent(
      new env.window.MouseEvent('mouseover', { bubbles: true })
    );
    expect(env.$$('.app-month-hover').length).toBe(0);
  });

  async function seedColourReport(db) {
    const defs = [
      ['dup-a', '#f26422', -6000],
      ['dup-b', '#f26422', -5000],
      ['gray', '#9aa1ac', -4000],
      ['ink', '#16181d', -3000],
      ['mist', '#d1d5db', -2000],
      ['blue', '#112233', -1000],
    ];
    const ids = {};
    let day = 1;
    for (const [name, color, amountMinor] of defs) {
      const tagId = await seedTag(db, name, color);
      ids[name] = tagId;
      const tx = await seedTransaction(db, {
        occurredOn: YEAR + '-03-' + String(day).padStart(2, '0'),
        title: name + ' purchase',
        amountMinor: amountMinor,
      });
      day += 1;
      await assignTag(db, tx, tagId, 'manual');
    }
    await seedTransaction(db, {
      occurredOn: YEAR + '-03-20',
      title: 'Untagged purchase',
      amountMinor: -500,
    });
    return ids;
  }

  test('yearly By tag doughnut uses exact stored tag colours in light and dark themes', async () => {
    const db = openDatabase(':memory:');
    await seedColourReport(db);
    const env = await createEnv({ hash: '#/reports/' + YEAR, db });
    await env.waitFor(
      () => env.$('#by-tag-card #tag-legend button[data-filter-tag]') && activeCharts(env).some((c) => c.type === 'doughnut'),
      { label: 'yearly By tag doughnut' }
    );
    const doughnut = activeCharts(env).find((c) => c.type === 'doughnut');
    expect(doughnut.data.labels).toEqual(['dup-a', 'dup-b', 'gray', 'ink', 'Others', 'Untagged']);
    expect(doughnut.data.datasets[0].backgroundColor).toEqual([
      '#f26422',
      '#f26422',
      '#9aa1ac',
      '#16181d',
      '#d1d5db',
      '#9aa1ac',
    ]);
    const legendButtons = env.$$('#by-tag-card #tag-legend button[data-filter-tag]');
    expect(legendButtons.map((b) => b.querySelector('.app-tag-legend-name').textContent.trim())).toEqual([
      'dup-a',
      'dup-b',
      'gray',
      'ink',
    ]);
    const expectedTagColours = ['#f26422', '#f26422', '#9aa1ac', '#16181d'];
    legendButtons.forEach((button, index) => {
      expect(button.querySelector('.app-tag-legend-icon').style.backgroundColor).toBe(
        expectedTagColours[index]
      );
    });

    const theme = env.loader.load('util/theme');
    const updatesBefore = doughnut.updateCount;
    theme.setPreference('dark');
    expect(doughnut.destroyed).toBe(false);
    expect(activeCharts(env).filter((c) => c.type === 'doughnut')).toEqual([doughnut]);
    expect(doughnut.updateCount).toBeGreaterThan(updatesBefore);
    expect(doughnut.data.datasets[0].backgroundColor).toEqual([
      '#f26422',
      '#f26422',
      '#9aa1ac',
      '#16181d',
      '#4b5260',
      '#98a2b3',
    ]);
  });

  test('monthly By tag doughnut keeps exact colours across Expenses and Income series', async () => {
    const db = openDatabase(':memory:');
    const defs = [
      ['dup-a', '#f26422', -5000, 1000],
      ['dup-b', '#f26422', -4000, 800],
      ['gray', '#9aa1ac', -3000, 600],
      ['blue', '#112233', -2000, 400],
    ];
    let day = 1;
    for (const [name, color, expense, income] of defs) {
      const tagId = await seedTag(db, name, color);
      const expenseTx = await seedTransaction(db, {
        occurredOn: YEAR + '-03-' + String(day++).padStart(2, '0'),
        title: name + ' expense',
        amountMinor: expense,
      });
      await assignTag(db, expenseTx, tagId, 'manual');
      const incomeTx = await seedTransaction(db, {
        occurredOn: YEAR + '-03-' + String(day++).padStart(2, '0'),
        title: name + ' income',
        amountMinor: income,
      });
      await assignTag(db, incomeTx, tagId, 'manual');
    }
    await seedTransaction(db, {
      occurredOn: YEAR + '-03-20',
      title: 'Untagged',
      amountMinor: -500,
    });

    const env = await createEnv({ hash: '#/reports/' + YEAR + '/03', db });
    await env.waitFor(
      () => env.$('#monthly-by-tag-card #tag-legend button[data-filter-tag]') && activeCharts(env).some((c) => c.type === 'doughnut'),
      { label: 'monthly By tag doughnut' }
    );
    const doughnut = activeCharts(env).find((c) => c.type === 'doughnut');
    expect(doughnut.data.labels).toEqual(['dup-a', 'dup-b', 'gray', 'blue', 'Untagged']);
    expect(doughnut.data.datasets[0].backgroundColor).toEqual([
      '#f26422',
      '#f26422',
      '#9aa1ac',
      '#112233',
      '#9aa1ac',
    ]);
    let legendButtons = env.$$('#monthly-by-tag-card #tag-legend button[data-filter-tag]');
    ['#f26422', '#f26422', '#9aa1ac', '#112233'].forEach((color, index) => {
      expect(legendButtons[index].querySelector('.app-tag-legend-icon').style.backgroundColor).toBe(color);
    });

    env.click(env.$('#monthly-by-tag-card [data-tag-series="income"]'));
    await env.waitFor(
      () => doughnut.data.labels.length === 4 && doughnut.data.labels[0] === 'dup-a' && doughnut.data.datasets[0].data[0] === 1000,
      { label: 'monthly income series doughnut' }
    );
    expect(doughnut.data.labels).toEqual(['dup-a', 'dup-b', 'gray', 'blue']);
    expect(doughnut.data.datasets[0].backgroundColor).toEqual([
      '#f26422',
      '#f26422',
      '#9aa1ac',
      '#112233',
    ]);
    legendButtons = env.$$('#monthly-by-tag-card #tag-legend button[data-filter-tag]');
    ['#f26422', '#f26422', '#9aa1ac', '#112233'].forEach((color, index) => {
      expect(legendButtons[index].querySelector('.app-tag-legend-icon').style.backgroundColor).toBe(color);
    });
  });
});
