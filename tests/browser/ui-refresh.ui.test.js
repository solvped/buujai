import { describe, expect, test } from 'bun:test';
import { openDatabase } from '../../src/server/db/index.js';
import { hashPassword } from '../../src/server/services/auth.js';
import { seedUser } from '../helpers/auth.js';
import { createEnv } from './env.js';
import { assignTag, seedRule, seedTag, seedTransaction, uploadCsv } from './fixtures.js';
import { useTestClock } from '../helpers/clock.js';

useTestClock();

const YEAR = 2026;
const EMAIL = 'me@example.com';
const PASSWORD = 'test-passphrase-2026';

async function accountDb() {
  const db = openDatabase(':memory:');
  const passwordHash = await hashPassword(PASSWORD);
  seedUser(db, { email: EMAIL, passwordHash });
  return db;
}

function activeBar(env) {
  const bars = env.Chart.instances.filter((c) => c.type === 'bar' && !c.destroyed);
  return bars[bars.length - 1];
}

function activeDoughnut(env) {
  const doughnuts = env.Chart.instances.filter((c) => c.type === 'doughnut' && !c.destroyed);
  return doughnuts[doughnuts.length - 1];
}

async function reportDb() {
  const db = openDatabase(':memory:');
  const tag = await seedTag(db, 'groceries', '#198754');
  const tx = await seedTransaction(db, { occurredOn: YEAR + '-10-05', title: 'REWE', amountMinor: -4210 });
  await assignTag(db, tx, tag, 'manual');
  await seedTransaction(db, { occurredOn: YEAR + '-10-06', title: 'Salary', amountMinor: 500000 });
  return { db, tag, tx };
}

describe('006 UI refresh — shell, navigation & icons', () => {
  test('authenticated boot renders the shell, 6 nav links, Overview title and one h1', async () => {
    const { db } = await reportDb();
    const env = await createEnv({ hash: '#/reports/' + YEAR, db });
    await env.waitFor(() => env.$('#monthly-bar'), { label: 'yearly report rendered' });

    const shell = env.$('#app-shell');
    expect(shell).toBeTruthy();
    expect(shell.classList.contains('app-shell--auth')).toBe(false);

    const links = env.$$('#app-nav a.app-nav-link');
    expect(links.map((a) => a.getAttribute('href'))).toEqual([
      '#/reports',
      '#/transactions',
      '#/import',
      '#/tags',
      '#/rules',
      '#/redaction',
    ]);
    const privacyLink = env.$('#app-nav a.app-nav-link[data-nav="redaction"]');
    expect(privacyLink).toBeTruthy();
    expect(privacyLink.getAttribute('href')).toBe('#/redaction');
    expect(privacyLink.querySelector('svg.app-icon use[href="#icon-privacy"]')).toBeTruthy();
    expect(env.$('#app-topbar-title').textContent.trim()).toBe('Overview');

    const overview = env.$('#app-nav a.app-nav-link[data-nav="overview"]');
    expect(overview.classList.contains('app-nav-link')).toBe(true);
    expect(overview.classList.contains('active')).toBe(true);
    expect(overview.getAttribute('aria-current')).toBe('page');
    expect(overview.querySelector('svg.app-icon use[href="#icon-overview"]')).toBeTruthy();

    for (const icon of env.$$('#app-nav svg.app-icon')) {
      expect(icon.getAttribute('aria-hidden')).toBe('true');
    }

    const headings = env.$$('h1');
    expect(headings.length).toBe(1);
    expect(headings[0].id).toBe('app-topbar-title');
    expect(headings[0].textContent.trim()).toBe('Overview');
  });

  test('navigation updates the topbar title, active nav link, and keeps the account menu', async () => {
    const env = await createEnv({ hash: '#/transactions' });
    await env.waitFor(() => env.$('#transactions-alert') !== null || env.$('#bulk-delete-button'), {
      label: 'transactions view',
    });

    expect(env.$('#app-topbar-title').textContent.trim()).toBe('Transactions');
    expect(env.$$('#app-nav a.app-nav-link.active').map((a) => a.getAttribute('data-nav'))).toEqual([
      'transactions',
    ]);
    expect(env.$('#nav-user-email')).toBeNull();
    expect(env.$('#nav-user-menu .app-avatar').textContent.trim()).toBe(
      env.auth.email.charAt(0).toUpperCase()
    );
    expect(env.$('#app-topbar').textContent).not.toContain(env.auth.email);
    expect(env.$('#app-topbar #logout-button')).toBeTruthy();

    const expected = [
      ['#/import', 'Import', 'import'],
      ['#/tags', 'Tags', 'tags'],
      ['#/rules', 'Rules', 'rules'],
      ['#/redaction', 'Redaction', 'redaction'],
    ];
    for (const [hash, title, key] of expected) {
      await env.goto(hash);
      await env.waitFor(() => env.$('#app-topbar-title').textContent.trim() === title, {
        label: 'title for ' + hash,
      });
      expect(env.$$('#app-nav a.app-nav-link.active').map((a) => a.getAttribute('data-nav'))).toEqual([key]);
      expect(env.$('#app-nav')).toBeTruthy();
      expect(env.$$('#app-nav a.app-nav-link').length).toBe(6);
    }
  });

  test('unknown hash renders the shell with title Buujai and no active nav', async () => {
    const env = await createEnv({ hash: '#/does-not-exist' });
    await env.waitFor(() => env.$('#app-topbar-title'), { label: 'topbar' });
    expect(env.$('#app-topbar-title').textContent.trim()).toBe('Buujai');
    expect(env.$$('#app-nav a.app-nav-link.active').length).toBe(0);
    expect(env.$$('h1').length).toBe(1);
    expect(env.$$('h1')[0].id).toBe('app-topbar-title');
  });

  test('icon sprite is injected once with every ICON_NAMES symbol', async () => {
    const env = await createEnv({ hash: '#/reports/' + YEAR, db: openDatabase(':memory:') });
    const icons = env.loader.load('util/icons');
    const sprites = env.document.querySelectorAll('#app-icon-sprite');
    expect(sprites.length).toBe(1);
    const sprite = sprites[0];
    for (const name of icons.ICON_NAMES) {
      expect(sprite.querySelector('symbol#icon-' + name)).toBeTruthy();
    }

    icons.ensureSprite();
    expect(env.document.querySelectorAll('#app-icon-sprite').length).toBe(1);
    expect(env.document.querySelectorAll('#app-icon-sprite symbol').length).toBe(icons.ICON_NAMES.length);
  });

  test('auth routes use auth mode with empty nav and topbar', async () => {
    const db = await accountDb();
    const env = await createEnv({ hash: '#/login', db, auth: false });
    await env.waitFor(() => env.$('#login-form'), { label: 'login form' });

    expect(env.$('#app-shell').classList.contains('app-shell--auth')).toBe(true);
    expect(env.$('#app-nav').children.length).toBe(0);
    expect(env.$('#app-topbar').children.length).toBe(0);
    expect(env.$('#nav-user-menu')).toBeNull();
    expect(env.$('#nav-user-email')).toBeNull();
    expect(env.$('#logout-button')).toBeNull();
  });

  test('logout calls the API, switches to auth mode and navigates to #/login', async () => {
    const env = await createEnv({ hash: '#/import' });
    const logout = await env.waitFor(() => env.$('#logout-button'), { label: 'logout button' });
    env.click(logout);

    await env.waitFor(
      () => env.fetchLog.some((f) => f.method === 'POST' && f.url === '/api/session/logout'),
      { label: 'logout API call' }
    );
    await env.waitFor(() => env.window.location.hash === '#/login', { label: 'navigated to #/login' });
    await env.waitFor(() => env.$('#login-form'), { label: 'login form' });
    expect(env.$('#app-shell').classList.contains('app-shell--auth')).toBe(true);
    expect(env.$('#app-nav').children.length).toBe(0);
    expect(env.$('#app-topbar').children.length).toBe(0);
    expect(env.$('#nav-user-menu')).toBeNull();
    expect(env.$('#nav-user-email')).toBeNull();
    expect(env.$('#logout-button')).toBeNull();
  });
});

describe('006 UI refresh — auth layout', () => {
  test('#/login renders the split layout with hero, panel and the form ids', async () => {
    const db = await accountDb();
    const env = await createEnv({ hash: '#/login', db, auth: false });
    await env.waitFor(() => env.$('#login-form'), { label: 'login form' });

    const layout = env.$('.auth-layout');
    expect(layout).toBeTruthy();
    expect(layout.contains(env.$('#login-form'))).toBe(true);
    expect(env.$$('.auth-layout .auth-hero').length).toBe(1);
    expect(env.$('.auth-layout .auth-hero').textContent).toContain('Buujai');
    expect(env.$$('.auth-layout .auth-panel').length).toBe(1);
    expect(env.$('#login-email')).toBeTruthy();
    expect(env.$('#login-password')).toBeTruthy();
    expect(env.$('#login-submit')).toBeTruthy();
    expect(env.$$('h1').length).toBe(1);
    expect(env.$('.auth-panel h1')).toBeTruthy();
  });

  test('#/setup renders the same split structure with the setup form ids', async () => {
    const env = await createEnv({ hash: '#/setup', auth: false });
    await env.waitFor(() => env.$('#setup-form'), { label: 'setup form' });

    expect(env.$('.auth-layout')).toBeTruthy();
    expect(env.$$('.auth-layout .auth-hero').length).toBe(1);
    expect(env.$('.auth-layout .auth-hero').textContent).toContain('Buujai');
    expect(env.$$('.auth-layout .auth-panel').length).toBe(1);
    expect(env.$('#setup-email')).toBeTruthy();
    expect(env.$('#setup-password')).toBeTruthy();
    expect(env.$('#setup-password-confirm')).toBeTruthy();
    expect(env.$('#setup-submit')).toBeTruthy();
    expect(env.$$('h1').length).toBe(1);
  });

  test('failed login renders #auth-error inside .auth-card; successful login renders the shell', async () => {
    const db = await accountDb();
    const env = await createEnv({ hash: '#/login', db, auth: false });
    await env.waitFor(() => env.$('#login-form'), { label: 'login form' });
    env.type(env.$('#login-email'), EMAIL);
    env.type(env.$('#login-password'), 'wrong-password');
    env.click(env.$('#login-submit'));

    const error = await env.waitFor(() => env.$('#auth-error'), { label: 'auth error', timeout: 3000 });
    expect(error.textContent).toContain('Invalid email or password');
    expect(error.closest('.auth-card')).toBeTruthy();

    env.type(env.$('#login-email'), EMAIL);
    env.type(env.$('#login-password'), PASSWORD);
    env.click(env.$('#login-submit'));
    await env.waitFor(() => env.$('#recovery-kit-modal'), { label: 'recovery kit after first login', timeout: 12000 });
    env.click(env.$('#recovery-kit-download'));
    await env.waitFor(() => env.$('#recovery-kit-confirm').disabled === false, { label: 'Continue enabled' });
    env.click(env.$('#recovery-kit-confirm'));
    await env.waitFor(() => env.$('#nav-user-menu'), { label: 'shell after login', timeout: 12000 });
    expect(env.$('#app-nav')).toBeTruthy();
    expect(env.$('#nav-user-email')).toBeNull();
    expect(env.$('#nav-user-menu .app-avatar').textContent.trim()).toBe('M');
    expect(env.$('#app-topbar').textContent).not.toContain(EMAIL);
    expect(env.$('#app-shell').classList.contains('app-shell--auth')).toBe(false);
  });
});

describe('006 UI refresh — reports styling & charts', () => {
  test('stat cards, cards, toolbar and chart/doughnut structure follow the refresh', async () => {
    const { db, tag } = await reportDb();
    const env = await createEnv({ hash: '#/reports/' + YEAR, db });
    await env.waitFor(() => env.$('#monthly-bar') && env.$$('th[data-month]').length === 12, {
      label: 'yearly report',
    });

    const figures = env.$$('.display-6');
    expect(figures.length).toBe(3);
    const stats = env.$$('.stat-card[data-stat]');
    expect(stats.map((c) => c.getAttribute('data-stat'))).toEqual(['expense', 'income', 'net']);
    for (const figure of figures) {
      expect(figure.closest('.stat-card[data-stat]')).toBeTruthy();
    }
    const expense = env.$('.stat-card[data-stat="expense"] .display-6');
    expect(expense.classList.contains('text-danger')).toBe(true);
    expect(env.$('.stat-card[data-stat="income"] .display-6').classList.contains('text-success')).toBe(true);

    expect(env.$('#monthly-bar').closest('.app-card')).toBeTruthy();
    expect(env.$('table.app-month-table').closest('.app-card')).toBeTruthy();
    for (const row of env.$$('tr[data-metric]')) {
      expect(row.closest('.app-card')).toBeTruthy();
    }
    const doughnutCard = env.$('#tag-doughnut').closest('.app-card');
    expect(doughnutCard).toBeTruthy();
    const tagPill = env.$('#app #tag-legend button[data-filter-tag]');
    expect(tagPill).toBeTruthy();
    expect(doughnutCard.contains(tagPill)).toBe(true);
    expect(doughnutCard.querySelector('table')).toBeNull();

    const filterCard = env.$('.app-card.app-filter-card');
    expect(filterCard).toBeTruthy();
    expect(env.$('#app > .app-filter-card')).toBe(filterCard);
    const toolbar = filterCard.querySelector('.app-toolbar');
    expect(toolbar).toBeTruthy();
    expect(env.$('#report-year').closest('.app-filter-card')).toBe(filterCard);
    expect(env.$('input[data-tag-id="' + tag + '"]').closest('.app-filter-card')).toBe(filterCard);
    expect(env.$('#clear-filters').closest('.app-filter-card')).toBe(filterCard);
    expect(env.$('.app-count-pill').closest('.app-filter-card')).toBe(filterCard);
    expect(filterCard.querySelector('.stat-card')).toBeNull();
    expect(filterCard.querySelector('.display-6')).toBeNull();
  });

  test('bar chart uses the palette and toggling series updates it in place without a network request', async () => {
    const { db } = await reportDb();
    const env = await createEnv({ hash: '#/reports/' + YEAR, db });
    await env.waitFor(() => env.$('#monthly-bar') && activeBar(env), { label: 'bar chart' });

    const bar = activeBar(env);
    expect(bar.data.datasets[0].backgroundColor).toBe('#f26422');
    const callsBefore = env.fetchLog.length;

    env.click(env.$('#series-toggle [data-series="income"]'));
    await env.waitFor(
      () => activeBar(env) && activeBar(env).data.datasets[0].backgroundColor === '#1f9d7a',
      { label: 'income bar' }
    );
    expect(activeBar(env)).toBe(bar);
    expect(bar.destroyed).toBe(false);
    expect(bar.updateCount).toBe(1);
    expect(env.fetchLog.length).toBe(callsBefore);
    expect(env.$('#series-toggle [data-series="income"]').classList.contains('active')).toBe(true);

    env.click(env.$('#series-toggle [data-series="net"]'));
    await env.waitFor(
      () => activeBar(env) && activeBar(env).data.datasets[0].backgroundColor === '#16181d',
      { label: 'net bar' }
    );
    expect(activeBar(env)).toBe(bar);
    expect(bar.destroyed).toBe(false);
    expect(bar.updateCount).toBe(2);
    expect(env.fetchLog.length).toBe(callsBefore);
    expect(env.$('#series-toggle [data-series="net"]').classList.contains('active')).toBe(true);
  });

  test('doughnut options use the 70% cutout, white borders and no built-in legend', async () => {
    const { db } = await reportDb();
    const env = await createEnv({ hash: '#/reports/' + YEAR, db });
    await env.waitFor(() => env.$('#monthly-bar') && activeDoughnut(env), { label: 'doughnut' });

    const doughnut = activeDoughnut(env);
    expect(doughnut.options.cutout).toBe('70%');
    expect(doughnut.data.datasets[0].borderColor).toBe('#ffffff');
    expect(doughnut.data.datasets[0].borderWidth).toBe(2);
    expect(doughnut.options.plugins.legend.display).toBe(false);
    expect(env.$('#by-tag-card #tag-legend')).toBeTruthy();
  });

  test('monthly detail has the context label, cards and pagination footer, and no breadcrumb or Days card', async () => {
    const db = openDatabase(':memory:');
    const tag = await seedTag(db, 'groceries', '#198754');
    const tx = await seedTransaction(db, { occurredOn: YEAR + '-03-05', title: 'REWE', amountMinor: -4210 });
    await assignTag(db, tx, tag, 'manual');
    const env = await createEnv({ hash: '#/reports/' + YEAR + '/03', db });
    await env.waitFor(() => env.$('#page-next') && env.$('#report-context'), { label: 'monthly view' });

    expect(env.$('.breadcrumb')).toBeNull();
    expect(env.$('.breadcrumb-item')).toBeNull();
    expect(env.$('#report-context').textContent.trim()).toBe('March ' + YEAR);
    const filterCard = env.$('.app-card.app-filter-card');
    expect(filterCard).toBeTruthy();
    expect(env.$('#report-year').closest('.app-filter-card')).toBe(filterCard);
    expect(env.$('#report-month').closest('.app-filter-card')).toBe(filterCard);
    expect(filterCard.querySelector('.display-6')).toBeNull();
    expect(env.$('#tag-doughnut').closest('.app-card')).toBeTruthy();
    expect(env.$('#daily-line').closest('.app-card')).toBeTruthy();
    expect(env.$('#monthly-daily-card')).toBeTruthy();
    expect(env.$('#monthly-by-tag-card .app-tag-total')).toBeTruthy();
    expect(env.$$('.display-6').length).toBe(3);
    expect(env.$$('h2.app-card-title').some((h) => h.textContent.trim() === 'Days')).toBe(false);

    const transactionsCard = env.$('#monthly-transactions-card');
    expect(transactionsCard).toBeTruthy();
    expect(transactionsCard.querySelector('table')).toBeTruthy();
    expect(transactionsCard.contains(env.$('#page-prev'))).toBe(true);
    expect(transactionsCard.contains(env.$('#page-next'))).toBe(true);
  });

  test('empty year shows the app-empty-state, filter and totals cards with no Months card or chart', async () => {
    const env = await createEnv({ hash: '#/reports/2030', db: openDatabase(':memory:') });
    await env.waitFor(() => env.$('.app-empty-state'), { label: 'empty state' });

    const empty = env.$('.app-empty-state');
    expect(empty).toBeTruthy();
    expect(empty.textContent).toContain('No transactions for 2030.');
    expect(empty.querySelector('a[href="#/import"]')).toBeTruthy();
    expect(env.$$('.stat-card').length).toBe(3);
    expect(env.$('.app-card.app-filter-card')).toBeTruthy();
    expect(env.Chart.instances.length).toBe(0);
    expect(env.$('#months-card')).toBeNull();
    expect(env.$('table.app-month-table')).toBeNull();
    expect(env.$$('th[data-month]').length).toBe(0);
    expect(env.$$('tr[data-metric]').length).toBe(0);
  });
});

describe('006 UI refresh — transactions, tags, rules', () => {
  test('transactions list uses cards, has no in-content h1, and keeps bulk delete text/state', async () => {
    const db = openDatabase(':memory:');
    const a = await seedTransaction(db, { title: 'One', occurredOn: YEAR + '-03-01' });
    const b = await seedTransaction(db, { title: 'Two', occurredOn: YEAR + '-03-02' });
    const env = await createEnv({ hash: '#/transactions', db });
    await env.waitFor(() => env.$('tr[data-transaction-id="' + a + '"]'), { label: 'transactions list' });

    const row = env.$('tr[data-transaction-id="' + a + '"]');
    const card = row.closest('.app-card');
    expect(card).toBeTruthy();
    const head = card.querySelector('.app-card-head');
    expect(head).toBeTruthy();
    expect(head.querySelector('.app-card-title').textContent.trim()).toBe('All transactions');
    expect(env.$('#app h1')).toBeNull();
    expect(env.$$('h1').length).toBe(1);
    expect(env.$$('#app > .app-toolbar').length).toBe(0);
    expect(Array.from(env.$('#app').children).some((el) => el.classList.contains('app-toolbar'))).toBe(false);

    const bulk = env.$('#bulk-delete-button');
    expect(head.contains(bulk)).toBe(true);
    expect(bulk.classList.contains('btn')).toBe(true);
    expect(bulk.classList.contains('btn-sm')).toBe(true);
    expect(bulk.classList.contains('btn-outline-danger')).toBe(true);
    expect(bulk.classList.contains('btn-danger')).toBe(false);
    expect(bulk.disabled).toBe(true);
    expect(bulk.textContent.trim()).toBe('Delete selected');

    env.check(env.$('input[data-action="select-transaction"][data-transaction-id="' + a + '"]'), true);
    env.check(env.$('input[data-action="select-transaction"][data-transaction-id="' + b + '"]'), true);
    expect(bulk.disabled).toBe(false);
    expect(bulk.textContent.trim()).toBe('Delete selected (2)');
  });

  test('transaction tag chips use the new markup and editing still works', async () => {
    const db = openDatabase(':memory:');
    const tagA = await seedTag(db, 'groceries', '#ffffff');
    const tagB = await seedTag(db, 'travel', '#2b7fff');
    const tx = await seedTransaction(db, { title: 'REWE', occurredOn: YEAR + '-03-01' });
    await assignTag(db, tx, tagA, 'manual');
    const env = await createEnv({ hash: '#/transactions', db });
    await env.waitFor(() => env.$('tr[data-transaction-id="' + tx + '"]'), { label: 'transactions list' });

    const row = env.$('tr[data-transaction-id="' + tx + '"]');
    const chip = row.querySelector('[data-tags-for="' + tx + '"] span.badge.rounded-pill.app-tag');
    expect(chip).toBeTruthy();
    expect(chip.textContent).toContain('groceries');
    const dot = chip.querySelector('span.app-tag-dot[style*="background-color"]');
    expect(dot).toBeTruthy();
    const tagsCell = chip.closest('td');
    expect(tagsCell).toBeTruthy();
    expect(tagsCell.querySelector('button')).toBeNull();
    expect(tagsCell.querySelector('[data-tags-for="' + tx + '"]')).toBeTruthy();

    const actionButtons = Array.from(row.querySelectorAll('.btn-group button'));
    expect(actionButtons.map((b) => b.getAttribute('data-action'))).toEqual([
      'edit-transaction',
      'edit-tags',
      'delete-transaction',
    ]);
    expect(actionButtons.map((b) => b.textContent.trim())).toEqual(['Edit', 'Edit tags', 'Delete']);
    expect(actionButtons.map((b) => b.getAttribute('data-transaction-id'))).toEqual([
      String(tx),
      String(tx),
      String(tx),
    ]);
    expect(actionButtons[0].classList.contains('btn-outline-secondary')).toBe(true);
    expect(actionButtons[1].classList.contains('btn-outline-secondary')).toBe(true);
    expect(actionButtons[2].classList.contains('btn-outline-danger')).toBe(true);

    env.click(row.querySelector('[data-action="edit-tags"]'));
    await env.waitFor(() => env.$('#transaction-tags-save'), { label: 'tag editor' });
    const modalEl = env.$('#transaction-tags-save').closest('.modal');
    expect(modalEl.querySelector('.modal-dialog').classList.contains('modal-dialog-centered')).toBe(true);
    env.check(modalEl.querySelector('input[data-tag-id="' + tagB + '"]'), true);
    env.click(env.$('#transaction-tags-save'));

    await env.waitFor(
      () => env.$('[data-tags-for="' + tx + '"]').textContent.includes('travel'),
      { label: 'chip updated after save' }
    );
  });

  test('tags and rules lists have toolbars, card-wrapped tables, no in-content h1, and working modals', async () => {
    const db = openDatabase(':memory:');
    const tag = await seedTag(db, 'groceries', '#198754');
    await seedRule(db, { tagId: tag, pattern: 'REWE' });

    const tagsEnv = await createEnv({ hash: '#/tags', db });
    await tagsEnv.waitFor(() => tagsEnv.$('tr[data-tag-id="' + tag + '"]'), { label: 'tags list' });
    const tagRow = tagsEnv.$('tr[data-tag-id="' + tag + '"]');
    const tagCard = tagRow.closest('.app-card');
    const tagHead = tagCard.querySelector('.app-card-head');
    expect(tagHead).toBeTruthy();
    expect(tagHead.querySelector('.app-card-title').textContent.trim()).toBe('All tags');
    const newTag = tagsEnv.$('#new-tag');
    expect(tagHead.contains(newTag)).toBe(true);
    expect(newTag.classList.contains('btn')).toBe(true);
    expect(newTag.classList.contains('btn-sm')).toBe(true);
    expect(newTag.classList.contains('btn-primary')).toBe(true);
    expect(tagsEnv.$$('#app > .app-toolbar').length).toBe(0);
    expect(tagsEnv.$('#app h1')).toBeNull();

    tagsEnv.click(tagsEnv.$('#new-tag'));
    await tagsEnv.waitFor(() => tagsEnv.$('#tag-save'), { label: 'tag form modal' });
    const tagDialog = tagsEnv.$('#tag-save').closest('.modal').querySelector('.modal-dialog');
    expect(tagDialog.classList.contains('modal-dialog-centered')).toBe(true);
    tagsEnv.change(tagsEnv.$('#tag-name'), 'newtag');
    tagsEnv.click(tagsEnv.$('#tag-save'));
    await tagsEnv.waitFor(() => tagsEnv.$$('tr[data-tag-id]').some((r) => r.textContent.includes('newtag')), {
      label: 'tag saved',
    });

    const rulesEnv = await createEnv({ hash: '#/rules', db });
    await rulesEnv.waitFor(() => rulesEnv.$('#rules-table tr[data-rule-id]'), { label: 'rules list' });
    const rulesCard = rulesEnv.$('#rules-table').closest('.app-card');
    const rulesHead = rulesCard.querySelector('.app-card-head');
    expect(rulesHead).toBeTruthy();
    expect(rulesHead.querySelector('.app-card-title').textContent.trim()).toBe('Tagging rules');
    const reapply = rulesEnv.$('#reapply-button');
    const newRule = rulesEnv.$('#new-rule');
    expect(reapply).toBeNull();
    expect(rulesHead.contains(newRule)).toBe(true);
    expect(newRule.classList.contains('btn-sm')).toBe(true);
    expect(newRule.classList.contains('btn-primary')).toBe(true);
    const ruleButtons = Array.from(rulesHead.querySelectorAll('.app-toolbar button'));
    expect(ruleButtons.map((b) => b.id)).toEqual(['new-rule']);
    expect(rulesEnv.$$('#app > .app-toolbar').length).toBe(0);
    expect(rulesEnv.$('#app h1')).toBeNull();

    rulesEnv.click(rulesEnv.$('#new-rule'));
    await rulesEnv.waitFor(() => rulesEnv.$('#rule-save'), { label: 'rule form modal' });
    const ruleDialog = rulesEnv.$('#rule-save').closest('.modal').querySelector('.modal-dialog');
    expect(ruleDialog.classList.contains('modal-dialog-centered')).toBe(true);
    rulesEnv.change(rulesEnv.$('#rule-tag'), String(tag));
    rulesEnv.type(rulesEnv.$('#rule-pattern'), 'Cafe');
    rulesEnv.click(rulesEnv.$('#rule-save'));
    await rulesEnv.waitFor(
      () => rulesEnv.$$('#rules-table tr[data-rule-id]').some((r) => r.textContent.includes('Cafe')),
      { label: 'rule saved' }
    );
  });
  test('row action groups and buttons use identical classes across all three tables', async () => {
    const db = openDatabase(':memory:');
    const tag = await seedTag(db, 'groceries', '#198754');
    await seedRule(db, { tagId: tag, pattern: 'REWE' });
    await seedTransaction(db, { title: 'REWE', occurredOn: YEAR + '-03-01' });

    function assertRowActions(row, label) {
      const groups = Array.from(row.querySelectorAll('.btn-group'));
      expect(groups.length, label + ' has an action group').toBeGreaterThan(0);
      for (const group of groups) {
        expect(group.classList.contains('btn-group'), label + ' group').toBe(true);
        expect(group.classList.contains('btn-group-sm'), label + ' small group').toBe(true);
      }
      const buttons = Array.from(row.querySelectorAll('.btn-group button'));
      expect(buttons.length, label + ' has row buttons').toBeGreaterThan(0);
      for (const button of buttons) {
        const classes = button.className.split(/\s+/).filter(Boolean).sort();
        if (classes.includes('btn-outline-danger')) {
          expect(classes, label + ' delete button').toEqual(['btn', 'btn-outline-danger', 'btn-sm']);
        } else {
          expect(classes, label + ' action button').toEqual(['btn', 'btn-outline-secondary', 'btn-sm']);
        }
      }
    }

    const transactionsEnv = await createEnv({ hash: '#/transactions', db });
    await transactionsEnv.waitFor(() => transactionsEnv.$('tr[data-transaction-id]'), {
      label: 'transactions list',
    });
    assertRowActions(transactionsEnv.$('tr[data-transaction-id]'), 'transactions');

    const tagsEnv = await createEnv({ hash: '#/tags', db });
    await tagsEnv.waitFor(() => tagsEnv.$('tr[data-tag-id]'), { label: 'tags list' });
    assertRowActions(tagsEnv.$('tr[data-tag-id]'), 'tags');

    const rulesEnv = await createEnv({ hash: '#/rules', db });
    await rulesEnv.waitFor(() => rulesEnv.$('tr[data-rule-id]'), { label: 'rules list' });
    assertRowActions(rulesEnv.$('tr[data-rule-id]'), 'rules');
  });
});

describe('006 UI refresh — import wizard', () => {
  test('#/import has the stepper, dropzone icon, no in-content h1, and preview badges', async () => {
    const env = await createEnv({ hash: '#/import' });
    await env.waitFor(() => env.$('#file-input'), { label: 'file step' });

    expect(env.$('.app-stepper #import-stepper')).toBeTruthy();
    expect(env.$$('#import-stepper [data-step]').length).toBe(4);
    expect(env.$$('#import-stepper .nav-link.active').map((el) => el.getAttribute('data-step'))).toEqual([
      'file',
    ]);
    const importRoot = env.$('#app > .app-import');
    expect(importRoot).toBeTruthy();
    expect(importRoot.id).toBe('import-view');
    expect(importRoot.classList.contains('app-import')).toBe(true);
    expect(importRoot.classList.contains('app-content')).toBe(true);
    expect(importRoot.children[0].id).toBe('import-alert');
    expect(importRoot.children[importRoot.children.length - 1].id).toBe('import-modals');
    expect(env.$$('#import-alert').length).toBe(1);
    expect(env.$('.col-xl-10')).toBeNull();
    expect(importRoot.querySelector('.row.justify-content-center')).toBeNull();
    expect(env.$$('#app > .row.justify-content-center').length).toBe(0);
    expect(env.$('#app h1')).toBeNull();
    expect(env.$$('h1').length).toBe(1);

    const dropZone = env.$('#drop-zone');
    expect(dropZone.classList.contains('app-dropzone')).toBe(true);
    expect(dropZone.querySelector('svg.app-icon use[href="#icon-upload"]')).toBeTruthy();

    await uploadCsv(env, 'Date;Description;Amount\n2026-03-01;REWE Einkauf;-42.10\n2026-03-02;Cafe;-3.50\n');
    await env.waitFor(() => env.$('#to-preview'), { label: 'map step' });
    env.click(env.$('#to-preview'));
    await env.waitFor(() => env.$('#commit-button'), { label: 'preview step' });

    const summary = env.$('#import-preview-summary-card .card-body');
    expect(summary).toBeTruthy();
    expect(summary.querySelector('.badge.bg-success')).toBeTruthy();
    expect(summary.querySelector('.badge.bg-danger')).toBeTruthy();
    const table = env.$('#import-preview-table-card');
    expect(table.querySelector('table.preview-table')).toBeTruthy();
    expect(table.querySelector('#opt-duplicates')).toBeTruthy();
    const actions = env.$('#import-actions');
    expect(actions.querySelector('#commit-button')).toBeTruthy();
    expect(actions.querySelector('#back-to-map')).toBeTruthy();
    expect(actions.closest('.card')).toBeNull();
  });
});

describe('006 UI refresh — network surface regression', () => {
  test('UI interactions only issue /api/... requests', async () => {
    const { db } = await reportDb();
    const env = await createEnv({ hash: '#/reports/' + YEAR, db });
    await env.waitFor(() => env.$('#monthly-bar') && env.$$('th[data-month]').length === 12, {
      label: 'yearly report',
    });

    env.click(env.$('#series-toggle [data-series="income"]'));
    env.click(env.$('#series-toggle [data-series="net"]'));
    await env.goto('#/transactions');
    await env.waitFor(() => env.$('#bulk-delete-button'), { label: 'transactions' });
    await env.goto('#/tags');
    await env.waitFor(() => env.$('#new-tag'), { label: 'tags' });
    await env.goto('#/rules');
    await env.waitFor(() => env.$('#new-rule'), { label: 'rules' });
    await env.goto('#/import');
    await env.waitFor(() => env.$('#file-input'), { label: 'import' });

    expect(env.fetchLog.length).toBeGreaterThan(0);
    for (const call of env.fetchLog) {
      expect(call.url.startsWith('/api/')).toBe(true);
    }
  });
});
