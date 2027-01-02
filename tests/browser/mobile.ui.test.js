import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { openDatabase } from '../../src/server/db/index.js';
import { createEnv, sleep } from './env.js';
import {
  assignTag,
  seedPasskeyUser,
  seedRedactionRule,
  seedRule,
  seedTag,
  seedTransaction,
  selectedOptionValue,
  uploadCsv,
} from './fixtures.js';
import { ensureFixtureVault } from './crypto-fixtures.js';
import { createSession } from '../../src/server/services/auth.js';
import { seedUser } from '../helpers/auth.js';
import { useTestClock } from '../helpers/clock.js';

useTestClock();

const YEAR = new Date().getFullYear();
const MONTH_NAMES = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
];
const SHORT_MONTH_NAMES = [
  'Jan',
  'Feb',
  'Mar',
  'Apr',
  'May',
  'Jun',
  'Jul',
  'Aug',
  'Sep',
  'Oct',
  'Nov',
  'Dec',
];

function footerIds() {
  return ['#nav-whats-new', '#nav-about', '#nav-source-link'];
}

function footerNode(env) {
  return env.$('#nav-footer-links');
}

function setupDb() {
  return openDatabase(':memory:');
}

async function seedFullListDb() {
  const db = setupDb();
  const tag = await seedTag(db, 'groceries', '#198754');
  const rule = await seedRule(db, { tagId: tag, pattern: 'REWE' });
  const redaction = await seedRedactionRule(db, { pattern: 'Secret', replacement: '***' });
  const tx = await seedTransaction(db, {
    occurredOn: YEAR + '-10-05',
    title: 'REWE',
    amountMinor: -4210,
  });
  await assignTag(db, tx, tag, 'manual');
  return { db, tag, rule, redaction, tx };
}

describe('036 env viewport support', () => {
  test('createEnv width drives innerWidth and width-aware matchMedia, setViewportWidth fires change synchronously', async () => {
    const env = await createEnv({ hash: '#/transactions', width: 390 });
    expect(env.window.innerWidth).toBe(390);
    expect(env.window.outerWidth).toBe(390);
    expect(env.window.matchMedia('(max-width: 575.98px)').matches).toBe(true);
    expect(env.window.matchMedia('(max-width: 1000px)').matches).toBe(true);
    expect(env.window.matchMedia('(min-width: 576px)').matches).toBe(false);
    expect(env.window.matchMedia('(max-width: 991.98px) and (min-width: 576px)').matches).toBe(false);

    const viewport = env.loader.load('util/viewport');
    expect(viewport.isPhone()).toBe(true);
    expect(viewport.isNarrow()).toBe(true);
    const events = [];
    const unsubscribe = viewport.onPhoneChange((value) => events.push(value));

    env.setViewportWidth(1024);
    expect(env.window.innerWidth).toBe(1024);
    expect(env.window.outerWidth).toBe(1024);
    expect(viewport.isPhone()).toBe(false);
    expect(events).toEqual([false]);

    env.setViewportWidth(1024);
    expect(events).toEqual([false]);

    env.setViewportWidth(390);
    expect(events).toEqual([false, true]);
    unsubscribe();
    env.setViewportWidth(1024);
    expect(events).toEqual([false, true]);

    const defaultEnv = await createEnv({ hash: '#/transactions' });
    expect(defaultEnv.window.innerWidth).toBe(1024);
    expect(defaultEnv.loader.load('util/viewport').isPhone()).toBe(false);
  });
});

describe('038 shell navigation and footer links', () => {
  test('footer links live in the account dropdown at 1024 and 390, never in #app-nav', async () => {
    for (const width of [1024, 390]) {
      const env = await createEnv({ width, hash: '#/reports/' + YEAR });
      await env.waitFor(() => env.$('#app-topbar .dropdown-menu') && footerNode(env), {
        label: 'authenticated shell at ' + width,
      });

      const menu = env.$('#app-topbar .dropdown-menu');
      const item = menu.querySelector('li.app-account-footer-item');
      expect(item).toBeTruthy();
      expect(menu.lastElementChild).toBe(item);
      const footer = footerNode(env);
      expect(item.contains(footer)).toBe(true);
      expect(env.$$('#nav-footer-links').length).toBe(1);
      expect(env.$('#app-nav #nav-footer-links')).toBeNull();
      expect(Array.from(footer.children).map((el) => el.id)).toEqual([
        'nav-whats-new',
        'nav-about',
        'nav-source-link',
      ]);
      for (const id of footerIds()) expect(env.$(id)).toBeTruthy();
      expect(env.$('#nav-settings-link')).toBeTruthy();
      expect(env.$('#logout-button')).toBeTruthy();
    }
  });

  test('resizing keeps the same footer node in the account menu without a route change', async () => {
    const env = await createEnv({ width: 1024, hash: '#/reports/' + YEAR });
    await env.waitFor(() => env.$('#app-topbar .app-account-footer-item'), { label: 'account footer' });
    const footer = footerNode(env);
    const hashBefore = env.window.location.hash;
    const content = env.$('#reports-content');

    env.setViewportWidth(390);
    expect(env.$$('#nav-footer-links').length).toBe(1);
    expect(footerNode(env)).toBe(footer);
    expect(footer.closest('#app-topbar .dropdown-menu > li.app-account-footer-item')).toBeTruthy();
    expect(env.window.location.hash).toBe(hashBefore);
    expect(env.$('#reports-content')).toBe(content);

    env.setViewportWidth(1024);
    expect(env.$$('#nav-footer-links').length).toBe(1);
    expect(footerNode(env)).toBe(footer);
    expect(footer.closest('#app-topbar .dropdown-menu > li.app-account-footer-item')).toBeTruthy();
    expect(env.window.location.hash).toBe(hashBefore);
    expect(env.$('#reports-content')).toBe(content);
  });

  test('route changes keep one #nav-footer-links in the new topbar dropdown', async () => {
    const { db } = await seedFullListDb();
    const env = await createEnv({ width: 390, hash: '#/transactions', db });
    await env.waitFor(() => env.$('tr[data-transaction-id]'), { label: 'transactions list' });
    expect(env.$('#app-topbar .dropdown-menu li.app-account-footer-item #nav-footer-links')).toBeTruthy();
    await env.goto('#/tags');
    await env.waitFor(() => env.$('tr[data-tag-id]'), { label: 'tags list' });
    expect(env.$$('#nav-footer-links').length).toBe(1);
    const menu = env.$('#app-topbar .dropdown-menu');
    const item = menu.querySelector('li.app-account-footer-item');
    expect(item).toBeTruthy();
    expect(menu.lastElementChild).toBe(item);
    expect(item.contains(footerNode(env))).toBe(true);
    for (const id of footerIds()) expect(env.$(id)).toBeTruthy();
  });

  test('clicking a footer link inside the account dropdown closes it and opens the modal', async () => {
    const env = await createEnv({ width: 1024, hash: '#/reports/' + YEAR });
    await env.waitFor(() => env.$('#app-topbar .dropdown-menu'), { label: 'account menu' });
    const menu = env.$('#app-topbar .dropdown-menu');
    const menuButton = env.$('#nav-user-menu');

    menu.classList.add('show');
    menuButton.setAttribute('aria-expanded', 'true');
    env.click(env.$('#nav-about'));
    const about = await env.waitFor(() => env.$('#about-modal'), { label: 'about modal' });
    expect(menu.classList.contains('show')).toBe(false);
    expect(menuButton.getAttribute('aria-expanded')).toBe('false');
    env.click(about.querySelector('#about-close'));
    await env.waitFor(() => env.$('#about-modal') === null, { label: 'about closed' });

    menu.classList.add('show');
    menuButton.setAttribute('aria-expanded', 'true');
    env.click(env.$('#nav-whats-new'));
    const whatsNew = await env.waitFor(() => env.$('#whats-new-modal'), { label: 'whats new modal' });
    expect(menu.classList.contains('show')).toBe(false);
    expect(menuButton.getAttribute('aria-expanded')).toBe('false');
    env.click(whatsNew.querySelector('#whats-new-close'));
    await env.waitFor(() => env.$('#whats-new-modal') === null, { label: 'whats new closed' });
  });

  test('auth login page at phone width keeps #auth-footer-links as the last child of .auth-panel', async () => {
    const env = await createEnv({ width: 390, hash: '#/login', auth: false });
    await env.waitFor(() => env.$('#login-form'), { label: 'login form' });
    const panel = env.$('.auth-panel');
    const authFooter = env.$('#auth-footer-links');
    expect(authFooter).toBeTruthy();
    expect(panel.lastElementChild).toBe(authFooter);
    expect(env.$('#nav-footer-links')).toBeNull();
    expect(env.$('#app-nav').textContent.trim()).toBe('');
    expect(env.$('#app-nav #nav-footer-links')).toBeNull();
  });
});

describe('036 phone/narrow months table', () => {
  async function seedMarchDb() {
    const db = openDatabase(':memory:');
    await seedTransaction(db, {
      occurredOn: YEAR + '-03-05',
      title: 'March groceries',
      amountMinor: -4210,
    });
    return db;
  }

  test('phone yearly report renders 12 month rows with short labels, full aria-labels and the same figures as the desktop model', async () => {
    const env = await createEnv({ width: 390, hash: '#/reports/' + YEAR, db: await seedMarchDb() });
    await env.waitFor(
      () => env.$('#months-card table.app-month-rows-table') && env.$$('tr[data-month-row]').length === 12,
      { label: 'mobile month rows' }
    );
    expect(env.$('#months-card table.app-month-table')).toBeNull();
    const headerCells = Array.from(
      env.$$('#months-card table.app-month-rows-table thead th'),
      (th) => th.textContent.trim()
    );
    expect(headerCells).toEqual(['Month', 'Expenses', 'Income', 'Net']);
    const rows = env.$$('tr[data-month-row]');
    expect(rows.length).toBe(12);
    rows.forEach((row, index) => {
      const month = index + 1;
      expect(row.getAttribute('data-month-row')).toBe(String(month));
      const th = row.querySelector('th[scope="row"][data-month="' + month + '"]');
      expect(th).toBeTruthy();
      expect(row.firstElementChild).toBe(th);
      const button = th.querySelector('button.app-month-link[data-month="' + month + '"]');
      expect(button).toBeTruthy();
      expect(button.textContent.trim()).toBe(SHORT_MONTH_NAMES[index]);
      expect(button.getAttribute('aria-label')).toBe(
        'View ' + MONTH_NAMES[index] + ' ' + YEAR + ' transactions'
      );
      const cells = Array.from(row.querySelectorAll('td')).map((cell) => cell.textContent.trim());
      expect(cells.length).toBe(3);
      if (month === 3) {
        expect(cells).toEqual(['$42.10', '$0.00', '\u2212$42.10']);
      }
    });
    expect(env.$('#months-card').textContent).not.toMatch(/\bCount\b/);
  });

  test('desktop yearly report shows only expense/income/net metrics without Count', async () => {
    const env = await createEnv({ width: 1024, hash: '#/reports/' + YEAR, db: await seedMarchDb() });
    await env.waitFor(() => env.$('#months-card table.app-month-table'), { label: 'desktop month table' });
    expect(env.$$('tr[data-metric]').map((tr) => tr.getAttribute('data-metric'))).toEqual([
      'expense',
      'income',
      'net',
    ]);
    expect(
      env.$$('tr[data-metric] th[scope="row"]').map((th) => th.textContent.trim())
    ).toEqual(['Expenses', 'Income', 'Net']);
    expect(env.$('tr[data-metric="count"]')).toBeNull();
    expect(env.$('#months-card').textContent).not.toMatch(/\bCount\b/);
    expect(env.$('tr[data-metric="expense"] td[data-month="3"]').textContent.trim()).toBe('$42.10');
    expect(env.$('tr[data-metric="income"] td[data-month="3"]').textContent.trim()).toBe('$0.00');
    expect(env.$('tr[data-metric="net"] td[data-month="3"]').textContent.trim()).toBe('\u2212$42.10');
    expect(env.$('th[data-month="3"] button.app-month-link').textContent.trim()).toBe('Mar');
    expect(env.$('th[data-month="3"] button.app-month-link').getAttribute('aria-label')).toBe(
      'View March ' + YEAR + ' transactions'
    );
  });

  test('clicking a month row link navigates to the March monthly report', async () => {
    const env = await createEnv({ width: 390, hash: '#/reports/' + YEAR, db: await seedMarchDb() });
    await env.waitFor(() => env.$('tr[data-month-row="3"] button.app-month-link'), {
      label: 'month row link',
    });
    env.click(env.$('th[data-month="3"] button.app-month-link'));
    await env.waitFor(() => env.window.location.hash === '#/reports/' + YEAR + '/03', {
      label: 'march report hash',
    });
    await env.waitFor(() => env.$('#report-context').textContent.trim() === 'March ' + YEAR, {
      label: 'march report context',
    });
    expect(env.window.location.hash).toBe('#/reports/' + YEAR + '/03');
    expect(env.$('#report-context').textContent.trim()).toBe('March ' + YEAR);
  });

  test('resizing 1024 -> 390 swaps only #months-table-host in place and keeps filter state', async () => {
    const db = openDatabase(':memory:');
    const tag = await seedTag(db, 'groceries');
    const tx = await seedTransaction(db, {
      occurredOn: YEAR + '-03-05',
      title: 'REWE',
      amountMinor: -4210,
    });
    await assignTag(db, tx, tag, 'manual');

    const env = await createEnv({ width: 1024, hash: '#/reports/' + YEAR, db });
    await env.waitFor(() => env.$('#months-card table.app-month-table'), { label: 'desktop month table' });
    expect(env.$$('#months-card table.app-month-table th[data-month]').length).toBe(12);

    env.check(env.$('input[data-tag-id="' + tag + '"]'), true);
    await env.waitFor(() => env.window.location.hash === '#/reports/' + YEAR + '?tags=' + tag, {
      label: 'tag filter applied',
    });
    const card = env.$('#months-card');
    const host = env.$('#months-table-host');
    expect(card).toBeTruthy();
    expect(host).toBeTruthy();

    env.setViewportWidth(390);
    expect(env.$('#months-card')).toBe(card);
    expect(env.$('#months-table-host')).toBe(host);
    expect(host.querySelector('table.app-month-rows-table')).toBeTruthy();
    expect(host.querySelector('table.app-month-table')).toBeNull();
    expect(env.$('input[data-tag-id="' + tag + '"]').checked).toBe(true);
    expect(selectedOptionValue(env.$('#report-month'))).toBe('all');
    expect(env.$('#report-context').textContent.trim()).toBe('Overview \u00b7 ' + YEAR);
    expect(env.$$('tr[data-month-row]').length).toBe(12);

    env.setViewportWidth(1024);
    expect(env.$('#months-card')).toBe(card);
    expect(host.querySelector('table.app-month-table')).toBeTruthy();
    expect(host.querySelector('table.app-month-rows-table')).toBeNull();
    expect(env.$('input[data-tag-id="' + tag + '"]').checked).toBe(true);
  });

  test('an empty year hides #months-card at both phone and desktop widths', async () => {
    const db = openDatabase(':memory:');
    const phone = await createEnv({ width: 390, hash: '#/reports/2030', db });
    await phone.waitFor(() => phone.$('.app-empty-state'), { label: 'empty year state' });
    expect(phone.$('#months-card')).toBeNull();
    const desktop = await createEnv({ width: 1024, hash: '#/reports/2030', db });
    await desktop.waitFor(() => desktop.$('.app-empty-state'), { label: 'desktop empty year state' });
    expect(desktop.$('#months-card')).toBeNull();
  });
});

describe('036 row action menus', () => {
  test('phone transactions rows use the row-menu scaffold with icons and exact label text', async () => {
    const { db, tx } = await seedFullListDb();
    const env = await createEnv({ width: 390, hash: '#/transactions', db });
    await env.waitFor(() => env.$('tr[data-transaction-id="' + tx + '"]'), { label: 'transaction row' });
    const row = env.$('tr[data-transaction-id="' + tx + '"]');
    expect(row.querySelectorAll('.app-row-menu').length).toBe(1);
    const menu = row.querySelector('.app-row-menu');
    const toggle = menu.querySelector('.app-row-menu-toggle');
    expect(toggle).toBeTruthy();
    expect(toggle.getAttribute('data-bs-toggle')).toBe('dropdown');
    expect(toggle.hasAttribute('data-bs-display')).toBe(false);
    expect(toggle.getAttribute('aria-label')).toBe('Transaction actions');
    expect(toggle.getAttribute('title')).toBe('Actions');
    expect(toggle.querySelector('use').getAttribute('href')).toBe('#icon-more');
    const list = menu.querySelector('.dropdown-menu.app-row-menu-list');
    expect(list).toBeTruthy();
    expect(list.querySelectorAll('.btn-group.btn-group-sm').length).toBe(1);
    const buttons = Array.from(list.querySelectorAll('.btn-group.btn-group-sm button'));
    expect(buttons.length).toBe(3);
    expect(buttons.map((b) => b.querySelector('.app-action-label').textContent)).toEqual([
      'Edit',
      'Edit tags',
      'Delete',
    ]);
    expect(buttons.map((b) => b.textContent.trim())).toEqual(['Edit', 'Edit tags', 'Delete']);
    expect(buttons.map((b) => b.getAttribute('title'))).toEqual(['Edit', 'Edit tags', 'Delete']);
    expect(buttons.map((b) => b.getAttribute('aria-label'))).toEqual(['Edit', 'Edit tags', 'Delete']);
    const icons = buttons.map((b) => b.querySelector('svg.app-action-icon use').getAttribute('href'));
    expect(icons).toEqual(['#icon-edit', '#icon-tags', '#icon-trash']);
    for (const action of ['edit-transaction', 'edit-tags', 'delete-transaction']) {
      expect(row.querySelectorAll('[data-action="' + action + '"]').length).toBe(1);
    }
    expect(row.querySelector('[data-action="delete-transaction"]').classList.contains('btn-outline-danger')).toBe(
      true
    );
    expect(row.querySelector('[data-action="edit-transaction"]').classList.contains('btn-outline-secondary')).toBe(
      true
    );
  });

  test('rules and redaction rows keep Move up/Move down/Edit/Delete labels, icons and disabled first/last', async () => {
    for (const width of [1024, 390]) {
      const db = openDatabase(':memory:');
      const tag = await seedTag(db, 'groceries');
      await seedRule(db, { tagId: tag, pattern: 'One' });
      await seedRule(db, { tagId: tag, pattern: 'Two' });
      await seedRedactionRule(db, { position: 0, pattern: 'Alpha' });
      await seedRedactionRule(db, { position: 1, pattern: 'Beta' });

      const env = await createEnv({ width, hash: '#/rules', db });
      await env.waitFor(() => env.$$('#rules-table tr[data-rule-id]').length === 2, { label: 'rules rows' });
      const rows = env.$$('#rules-table tr[data-rule-id]');
      for (const row of rows) {
        expect(row.querySelectorAll('.app-row-menu').length).toBe(1);
        expect(row.querySelectorAll('.btn-group.btn-group-sm').length).toBe(1);
        expect(row.querySelector('.app-row-menu-toggle').hasAttribute('data-bs-display')).toBe(false);
        expect(row.querySelector('.app-row-menu-toggle').getAttribute('aria-label')).toBe('Rule actions');
        const buttons = Array.from(row.querySelectorAll('.btn-group.btn-group-sm button'));
        expect(buttons.map((b) => b.querySelector('.app-action-label').textContent)).toEqual([
          'Move up',
          'Move down',
          'Edit',
          'Delete',
        ]);
        expect(buttons.map((b) => b.textContent.trim())).toEqual(['Move up', 'Move down', 'Edit', 'Delete']);
      }
      expect(rows[0].querySelector('[data-action="up"]').disabled).toBe(true);
      expect(rows[0].querySelector('[data-action="down"]').disabled).toBe(false);
      expect(rows[1].querySelector('[data-action="up"]').disabled).toBe(false);
      expect(rows[1].querySelector('[data-action="down"]').disabled).toBe(true);
      const firstUp = rows[0].querySelector('[data-action="up"]');
      expect(firstUp.getAttribute('title')).toBe('Move up');
      expect(firstUp.querySelector('svg.app-action-icon use').getAttribute('href')).toBe('#icon-arrow-up');
      expect(rows[0].querySelector('[data-action="down"] use').getAttribute('href')).toBe('#icon-arrow-down');

      await env.goto('#/redaction');
      await env.waitFor(() => env.$$('tr[data-redaction-rule-id]').length === 2, {
        label: 'redaction rows',
      });
      const redactionRows = env.$$('tr[data-redaction-rule-id]');
      for (const row of redactionRows) {
        expect(row.querySelectorAll('.app-row-menu').length).toBe(1);
        expect(row.querySelectorAll('.btn-group.btn-group-sm').length).toBe(1);
        expect(row.querySelector('.app-row-menu-toggle').hasAttribute('data-bs-display')).toBe(false);
        expect(row.querySelector('.app-row-menu-toggle').getAttribute('aria-label')).toBe(
          'Redaction rule actions'
        );
        const buttons = Array.from(row.querySelectorAll('.btn-group.btn-group-sm button'));
        expect(buttons.map((b) => b.querySelector('.app-action-label').textContent)).toEqual([
          'Move up',
          'Move down',
          'Edit',
          'Delete',
        ]);
      }
      expect(redactionRows[0].querySelector('[data-action="up"]').disabled).toBe(true);
      expect(redactionRows[0].querySelector('[data-action="down"]').disabled).toBe(false);
      expect(redactionRows[1].querySelector('[data-action="up"]').disabled).toBe(false);
      expect(redactionRows[1].querySelector('[data-action="down"]').disabled).toBe(true);
      expect(redactionRows[0].querySelector('[data-action="up"]').getAttribute('title')).toBe('Move up');
    }
  });

  test('tags rows expose Edit, Merge into…, Delete with the merge icon', async () => {
    const db = openDatabase(':memory:');
    await seedTag(db, 'groceries');
    await seedTag(db, 'travel');
    const env = await createEnv({ hash: '#/tags', db });
    await env.waitFor(() => env.$('tr[data-tag-id]'), { label: 'tag row' });
    const row = env.$('tr[data-tag-id]');
    expect(row.querySelectorAll('.btn-group.btn-group-sm').length).toBe(1);
    expect(row.querySelector('.app-row-menu-toggle').hasAttribute('data-bs-display')).toBe(false);
    expect(row.querySelector('.app-row-menu-toggle').getAttribute('aria-label')).toBe('Tag actions');
    const buttons = Array.from(row.querySelectorAll('.btn-group.btn-group-sm button'));
    expect(buttons.map((b) => b.querySelector('.app-action-label').textContent)).toEqual([
      'Edit',
      'Merge into\u2026',
      'Delete',
    ]);
    expect(buttons.map((b) => b.textContent.trim())).toEqual(['Edit', 'Merge into\u2026', 'Delete']);
    expect(buttons.map((b) => b.getAttribute('aria-label'))).toEqual(['Edit', 'Merge into\u2026', 'Delete']);
    expect(buttons.map((b) => b.getAttribute('title'))).toEqual(['Edit', 'Merge into\u2026', 'Delete']);
    expect(buttons.map((b) => b.querySelector('use').getAttribute('href'))).toEqual([
      '#icon-edit',
      '#icon-merge',
      '#icon-trash',
    ]);
  });

  test('settings sessions, trusted devices and passkeys rows expose their actions, ids and icons', async () => {
    const db = openDatabase(':memory:');
    const env = await createEnv({ hash: '#/settings/security', db });
    await env.waitFor(() => env.$('#sessions-table tr[data-session-id]'), { label: 'session row' });
    const row = env.$('#sessions-table tr[data-session-id]');
    expect(row.querySelectorAll('.btn-group.btn-group-sm').length).toBe(1);
    expect(row.querySelector('.app-row-menu-toggle').hasAttribute('data-bs-display')).toBe(false);
    expect(row.querySelector('.app-row-menu-toggle').getAttribute('aria-label')).toBe('Session actions');
    const buttons = Array.from(row.querySelectorAll('.btn-group.btn-group-sm button'));
    expect(buttons.map((b) => b.querySelector('.app-action-label').textContent)).toEqual(['Sign out']);
    expect(buttons.map((b) => b.textContent.trim())).toEqual(['Sign out']);
    expect(buttons.map((b) => b.querySelector('use').getAttribute('href'))).toEqual(['#icon-logout']);
    expect(buttons[0].getAttribute('data-action')).toBe('signout');
    expect(buttons[0].classList.contains('btn-outline-danger')).toBe(true);

    await env.waitFor(() => env.$('#trusted-devices-table tr[data-device-id]'), {
      label: 'trusted device row',
    });
    const deviceRow = env.$('#trusted-devices-table tr[data-device-id]');
    expect(deviceRow.querySelectorAll('.btn-group.btn-group-sm').length).toBe(1);
    expect(deviceRow.querySelector('.app-row-menu-toggle').getAttribute('aria-label')).toBe('Device actions');
    const deviceButtons = Array.from(deviceRow.querySelectorAll('.btn-group.btn-group-sm button'));
    expect(deviceButtons.map((b) => b.querySelector('.app-action-label').textContent)).toEqual([
      'Forget device',
    ]);
    expect(deviceButtons.map((b) => b.textContent.trim())).toEqual(['Forget device']);
    expect(deviceButtons.map((b) => b.querySelector('use').getAttribute('href'))).toEqual([
      '#icon-link-off',
    ]);
    const forget = deviceButtons[0];
    expect(forget.getAttribute('data-action')).toBe('forget-device');
    expect(forget.classList.contains('btn-outline-danger')).toBe(true);
    expect(deviceRow.hasAttribute('data-device-id')).toBe(true);

    const passkeyDb = openDatabase(':memory:');
    await seedPasskeyUser(passkeyDb, { email: 'test@example.com' });
    await ensureFixtureVault(passkeyDb, { email: 'test@example.com' });
    const passkeyEnv = await createEnv({ hash: '#/settings/security', db: passkeyDb });
    await passkeyEnv.waitFor(() => passkeyEnv.$('#passkeys-table tr[data-passkey-id]'), {
      label: 'passkey row',
    });
    const passkeyRow = passkeyEnv.$('#passkeys-table tr[data-passkey-id]');
    expect(passkeyRow.querySelectorAll('.btn-group.btn-group-sm').length).toBe(1);
    expect(passkeyRow.querySelector('.app-row-menu-toggle').hasAttribute('data-bs-display')).toBe(false);
    expect(passkeyRow.querySelector('.app-row-menu-toggle').getAttribute('aria-label')).toBe(
      'Passkey actions'
    );
    expect(passkeyRow.querySelectorAll('.btn-group.btn-group-sm').length).toBe(1);
    const passkeyButtons = Array.from(passkeyRow.querySelectorAll('.btn-group.btn-group-sm button'));
    expect(passkeyButtons.length).toBe(1);
    expect(passkeyButtons[0].querySelector('.app-action-label').textContent).toBe('Remove');
    expect(passkeyButtons[0].textContent.trim()).toBe('Remove');
    expect(passkeyButtons[0].getAttribute('title')).toBe('Remove');
    expect(passkeyButtons[0].getAttribute('aria-label')).toBe('Remove');
    expect(passkeyButtons[0].querySelector('use').getAttribute('href')).toBe('#icon-trash');
    expect(passkeyButtons[0].className).toBe('btn btn-sm btn-outline-danger');
  });

  test('clicking an action inside an open row menu closes it through the Dropdown stub', async () => {
    const { db, tx } = await seedFullListDb();
    const env = await createEnv({ hash: '#/transactions', db });
    await env.waitFor(() => env.$('tr[data-transaction-id="' + tx + '"]'), { label: 'transaction row' });
    const row = env.$('tr[data-transaction-id="' + tx + '"]');
    const menu = row.querySelector('.app-row-menu');
    const toggle = menu.querySelector('.app-row-menu-toggle');
    const list = menu.querySelector('.app-row-menu-list');
    list.classList.add('show');
    toggle.setAttribute('aria-expanded', 'true');
    const inst = env.bootstrap.Dropdown.getInstance(toggle);
    expect(inst).toBeTruthy();
    env.click(row.querySelector('[data-action="edit-transaction"]'));
    expect(inst.hideCalls).toBe(1);
    expect(list.classList.contains('show')).toBe(false);
    expect(toggle.getAttribute('aria-expanded')).toBe('false');
  });
});

describe('036 stacked tables on phone', () => {
  test('transactions, tags, rules, redaction and settings tables carry app-stack-table and data-labels', async () => {
    const { db, tx } = await seedFullListDb();
    const transactionEnv = await createEnv({ width: 390, hash: '#/transactions', db });
    await transactionEnv.waitFor(() => transactionEnv.$('tr[data-transaction-id="' + tx + '"]'), {
      label: 'transaction row',
    });
    expect(transactionEnv.$('table.app-stack-table')).toBeTruthy();
    expect(transactionEnv.$('table.app-stack-table.app-selectable-table')).toBeTruthy();
    const txRow = transactionEnv.$('tr[data-transaction-id="' + tx + '"]');
    const txLabels = Array.from(txRow.querySelectorAll('td[data-label]')).map((td) => td.getAttribute('data-label'));
    expect(txLabels).toEqual(['Date', 'Title', 'Amount', 'Tags', '']);
    expect(txRow.querySelector('td.app-col-actions').getAttribute('data-label')).toBe('');
    expect(txRow.querySelector('td.app-col-select').hasAttribute('data-label')).toBe(false);
    for (const cls of ['app-cell-date', 'app-cell-title', 'app-cell-amount', 'app-cell-tags']) {
      expect(txRow.querySelectorAll('td.' + cls).length).toBe(1);
    }
    for (const table of transactionEnv.$$('table')) {
      expect(table.classList.contains('app-stack-table')).toBe(true);
    }

    const tagsEnv = await createEnv({ width: 390, hash: '#/tags', db });
    await tagsEnv.waitFor(() => tagsEnv.$('tr[data-tag-id]'), { label: 'tag row' });
    expect(tagsEnv.$('table.app-stack-table')).toBeTruthy();
    const tagLabels = Array.from(tagsEnv.$('tr[data-tag-id]').querySelectorAll('td[data-label]')).map((td) =>
      td.getAttribute('data-label')
    );
    expect(tagLabels).toEqual(['Name', 'Transactions', 'Rules', '']);
    expect(tagsEnv.$('tr[data-tag-id] td.app-col-color').hasAttribute('data-label')).toBe(false);
    const tagRow = tagsEnv.$('tr[data-tag-id]');
    expect(tagRow.querySelectorAll('td.app-cell-name').length).toBe(1);
    expect(tagRow.querySelectorAll('td.app-cell-count').length).toBe(2);
    expect(tagRow.querySelector('td.app-cell-sub').textContent.trim()).toBe('1 transaction \u00b7 1 rule');
    expect(tagRow.querySelector('td.app-cell-sub').hasAttribute('data-label')).toBe(false);
    for (const table of tagsEnv.$$('table')) expect(table.classList.contains('app-stack-table')).toBe(true);

    const rulesEnv = await createEnv({ width: 390, hash: '#/rules', db });
    await rulesEnv.waitFor(() => rulesEnv.$('#rules-table tr[data-rule-id]'), { label: 'rule row' });
    expect(rulesEnv.$('#rules-table').classList.contains('app-stack-table')).toBe(true);
    const ruleLabels = Array.from(
      rulesEnv.$('#rules-table tr[data-rule-id]').querySelectorAll('td[data-label]')
    ).map((td) => td.getAttribute('data-label'));
    expect(ruleLabels).toEqual(['Tag', 'Match', 'Pattern', 'Enabled', '']);
    const ruleRow = rulesEnv.$('#rules-table tr[data-rule-id]');
    for (const cls of ['app-cell-tag', 'app-cell-match', 'app-cell-pattern', 'app-cell-enabled']) {
      expect(ruleRow.querySelectorAll('td.' + cls).length).toBe(1);
    }
    for (const table of rulesEnv.$$('table')) expect(table.classList.contains('app-stack-table')).toBe(true);

    const redactionEnv = await createEnv({ width: 390, hash: '#/redaction', db });
    await redactionEnv.waitFor(() => redactionEnv.$('#redaction-rules-table tr[data-redaction-rule-id]'), {
      label: 'redaction rule row',
    });
    expect(redactionEnv.$('#redaction-rules-table').classList.contains('app-stack-table')).toBe(true);
    const redactionLabels = Array.from(
      redactionEnv.$('#redaction-rules-table tr[data-redaction-rule-id]').querySelectorAll('td[data-label]')
    ).map((td) => td.getAttribute('data-label'));
    expect(redactionLabels).toEqual(['Match', 'Pattern', 'Replacement', '']);
    const redactionRow = redactionEnv.$('#redaction-rules-table tr[data-redaction-rule-id]');
    for (const cls of ['app-cell-match', 'app-cell-pattern', 'app-cell-replacement']) {
      expect(redactionRow.querySelectorAll('td.' + cls).length).toBe(1);
    }
    for (const table of redactionEnv.$$('table')) {
      expect(table.classList.contains('app-stack-table')).toBe(true);
    }

    const passkeyDb = openDatabase(':memory:');
    await seedPasskeyUser(passkeyDb, { email: 'test@example.com' });
    await ensureFixtureVault(passkeyDb, { email: 'test@example.com' });
    const settingsEnv = await createEnv({ width: 390, hash: '#/settings/security', db: passkeyDb });
    await settingsEnv.waitFor(
      () => settingsEnv.$('#sessions-table tr[data-session-id]') && settingsEnv.$('#passkeys-table tr[data-passkey-id]'),
      { label: 'settings rows' }
    );
    expect(settingsEnv.$('#sessions-table').classList.contains('app-stack-table')).toBe(true);
    expect(settingsEnv.$('#passkeys-table').classList.contains('app-stack-table')).toBe(true);
    const sessionLabels = Array.from(
      settingsEnv.$('#sessions-table tr[data-session-id]').querySelectorAll('td[data-label]')
    ).map((td) => td.getAttribute('data-label'));
    expect(sessionLabels).toEqual(['Browser', 'Signed in', 'Last active', '']);
    const passkeyLabels = Array.from(
      settingsEnv.$('#passkeys-table tr[data-passkey-id]').querySelectorAll('td[data-label]')
    ).map((td) => td.getAttribute('data-label'));
    expect(passkeyLabels).toEqual(['Name', 'Added', 'Last used', '']);
    const sessionRow = settingsEnv.$('#sessions-table tr[data-session-id]');
    for (const cls of ['app-cell-session-browser', 'app-cell-signed-in', 'app-cell-last-active']) {
      expect(sessionRow.querySelectorAll('td.' + cls).length).toBe(1);
    }
    const passkeyRow = settingsEnv.$('#passkeys-table tr[data-passkey-id]');
    for (const cls of ['app-cell-passkey-name', 'app-cell-passkey-added', 'app-cell-passkey-used']) {
      expect(passkeyRow.querySelectorAll('td.' + cls).length).toBe(1);
    }
    for (const table of settingsEnv.$$('table')) {
      expect(table.classList.contains('app-stack-table')).toBe(true);
    }
  });

  test('empty-state rows have no data-label and import preview stays scrollable', async () => {
    const db = openDatabase(':memory:');
    const env = await createEnv({ width: 390, hash: '#/transactions', db });
    await env.waitFor(() => env.$('#transactions-alert') && env.$('td[colspan]'), {
      label: 'empty transaction row',
    });
    const emptyCell = env.$('td[colspan]');
    expect(emptyCell.hasAttribute('data-label')).toBe(false);
    expect(Array.from(emptyCell.classList).some((c) => c.indexOf('app-cell-') === 0)).toBe(false);
    expect(env.$('table.app-stack-table')).toBeTruthy();
    const importEnv = await createEnv({ width: 390, hash: '#/import', db });
    await importEnv.waitFor(() => importEnv.$('#file-input'), { label: 'import file step' });
    await uploadCsv(importEnv, 'date,title,amount\n2026-03-01,Cafe,-4.20\n');
    await importEnv.waitFor(() => importEnv.$('#to-preview'), { label: 'import map' });
    importEnv.click(importEnv.$('#to-preview'));
    await importEnv.waitFor(() => importEnv.$('#import-preview-table-card'), { label: 'import preview' });
    const previewTables = importEnv.$$('table');
    expect(previewTables.length).toBeGreaterThan(0);
    for (const table of previewTables) {
      expect(table.classList.contains('app-stack-table')).toBe(false);
    }
  });
});

describe('038 compact card details and friendly sessions', () => {
  test('tags subline uses singular and plural statsLabel values', async () => {
    const db = openDatabase(':memory:');
    const alpha = await seedTag(db, 'Alpha', '#198754');
    const beta = await seedTag(db, 'Beta', '#0d6efd');
    await seedRule(db, { tagId: alpha, pattern: 'ALPHA' });
    const a1 = await seedTransaction(db, {
      occurredOn: YEAR + '-10-01',
      title: 'ALPHA one',
      amountMinor: -100,
    });
    await assignTag(db, a1, alpha, 'manual');
    const b1 = await seedTransaction(db, {
      occurredOn: YEAR + '-10-02',
      title: 'Beta one',
      amountMinor: -200,
    });
    const b2 = await seedTransaction(db, {
      occurredOn: YEAR + '-10-03',
      title: 'Beta two',
      amountMinor: -300,
    });
    await assignTag(db, b1, beta, 'manual');
    await assignTag(db, b2, beta, 'manual');

    const env = await createEnv({ width: 390, hash: '#/tags', db });
    await env.waitFor(() => env.$$('tr[data-tag-id]').length === 2, { label: 'two tag rows' });
    expect(
      env.$('tr[data-tag-id="' + alpha + '"] .app-cell-sub').textContent.trim()
    ).toBe('1 transaction \u00b7 1 rule');
    expect(
      env.$('tr[data-tag-id="' + beta + '"] .app-cell-sub').textContent.trim()
    ).toBe('2 transactions \u00b7 0 rules');
  });

  test('sessions at phone width show friendly browser labels, raw UA title and raw UA in revoke modal', async () => {
    const otherAgent =
      'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Mobile Safari/537.36';
    const db = openDatabase(':memory:');
    const user = seedUser(db, { email: 'sessions@example.com' });
    const other = createSession(db, user.id, otherAgent);
    const env = await createEnv({ width: 390, hash: '#/settings/security', db });
    await env.waitFor(() => env.$$('#sessions-table tr[data-session-id]').length === 2, {
      label: 'two session rows',
    });
    const browserLabel = env.loader.load('util/browser-label').browserLabel;
    const currentRow = env.$('#sessions-table tr[data-current="true"]');
    const otherRow = env.$('tr[data-session-id="' + other.id + '"]');
    const rawCurrent = env.window.navigator.userAgent;
    const currentAgent = currentRow.querySelector('[data-session-user-agent]');
    expect(currentAgent.textContent.trim()).toBe(browserLabel(rawCurrent));
    expect(currentAgent.textContent.trim()).not.toBe(rawCurrent);
    expect(currentAgent.getAttribute('title')).toBe(rawCurrent);
    const otherAgentEl = otherRow.querySelector('[data-session-user-agent]');
    expect(otherAgentEl.textContent.trim()).toBe('Chrome on Android');
    expect(otherAgentEl.getAttribute('title')).toBe(otherAgent);
    expect(env.$$('#current-session-badge').length).toBe(1);
    expect(currentRow.querySelector('#current-session-badge')).toBeTruthy();
    expect(otherRow.querySelector('#current-session-badge')).toBeNull();

    env.click(otherRow.querySelector('[data-action="signout"]'));
    await env.waitFor(() => env.$('#session-revoke-modal'), { label: 'revoke modal' });
    expect(env.$('#session-revoke-target').textContent).toBe(otherAgent);
  });
});

describe('038 transaction row selection at all widths', () => {
  async function selectableEnv(width) {
    const { db, tx } = await seedFullListDb();
    const env = await createEnv({ width, hash: '#/transactions', db });
    await env.waitFor(() => env.$('tr[data-transaction-id="' + tx + '"]'), {
      label: 'transaction row at ' + width,
    });
    return { env, tx };
  }

  test('desktop row click toggles selection, checkbox toggles once, interactive targets do not toggle', async () => {
    const { env, tx } = await selectableEnv(1024);
    const row = env.$('tr[data-transaction-id="' + tx + '"]');
    const checkbox = row.querySelector('input[data-action="select-transaction"]');
    const bulk = env.$('#bulk-delete-button');

    expect(row.querySelector('td.app-col-select').contains(checkbox)).toBe(true);
    expect(row.querySelector('td.app-col-select').hasAttribute('hidden')).toBe(false);
    expect(checkbox.checked).toBe(false);
    expect(bulk.disabled).toBe(true);

    env.click(row.querySelector('.app-cell-title'));
    expect(checkbox.checked).toBe(true);
    expect(row.classList.contains('app-row-selected')).toBe(true);
    expect(bulk.disabled).toBe(false);
    expect(bulk.textContent.trim()).toBe('Delete selected (1)');

    env.click(row.querySelector('.app-cell-date'));
    expect(checkbox.checked).toBe(false);
    expect(row.classList.contains('app-row-selected')).toBe(false);
    expect(bulk.disabled).toBe(true);
    expect(bulk.textContent.trim()).toBe('Delete selected');

    env.click(checkbox);
    expect(checkbox.checked).toBe(true);
    expect(row.classList.contains('app-row-selected')).toBe(true);
    expect(bulk.textContent.trim()).toBe('Delete selected (1)');
    env.click(checkbox);
    expect(checkbox.checked).toBe(false);
    expect(row.classList.contains('app-row-selected')).toBe(false);

    env.click(row.querySelector('.app-row-menu-toggle'));
    expect(checkbox.checked).toBe(false);
    expect(row.classList.contains('app-row-selected')).toBe(false);

    env.click(row.querySelector('[data-action="edit-transaction"]'));
    await env.waitFor(() => env.$('#transaction-edit-modal'), { label: 'edit modal opened' });
    expect(checkbox.checked).toBe(false);
    expect(row.classList.contains('app-row-selected')).toBe(false);
    expect(bulk.textContent.trim()).toBe('Delete selected');
  });

  test('phone row click toggles selection the same way and keeps the checkbox input in the hidden select cell', async () => {
    const { env, tx } = await selectableEnv(390);
    const row = env.$('tr[data-transaction-id="' + tx + '"]');
    const selectCell = row.querySelector('td.app-col-select');
    const checkbox = selectCell.querySelector('input[data-action="select-transaction"]');
    expect(selectCell).toBeTruthy();
    expect(checkbox).toBeTruthy();

    env.click(row.querySelector('.app-cell-title'));
    expect(checkbox.checked).toBe(true);
    expect(row.classList.contains('app-row-selected')).toBe(true);
    expect(env.$('#bulk-delete-button').disabled).toBe(false);
    expect(env.$('#bulk-delete-button').textContent.trim()).toBe('Delete selected (1)');

    env.click(row.querySelector('.app-cell-title'));
    expect(checkbox.checked).toBe(false);
    expect(row.classList.contains('app-row-selected')).toBe(false);
    expect(env.$('#bulk-delete-button').disabled).toBe(true);
  });

  test('monthly report transaction rows have no selection state', async () => {
    const db = openDatabase(':memory:');
    await seedTransaction(db, {
      occurredOn: YEAR + '-03-05',
      title: 'March groceries',
      amountMinor: -4210,
    });
    const env = await createEnv({ width: 1024, hash: '#/reports/' + YEAR + '/03', db });
    await env.waitFor(() => env.$('#monthly-transactions-card tr[data-transaction-id]'), {
      label: 'monthly transactions row',
    });
    const row = env.$('#monthly-transactions-card tr[data-transaction-id]');
    expect(env.$('#monthly-transactions-card input[data-action="select-transaction"]')).toBeNull();
    expect(env.$('#bulk-delete-button')).toBeNull();
    env.click(row.querySelector('.app-cell-title'));
    expect(row.classList.contains('app-row-selected')).toBe(false);
    expect(env.$('#monthly-transactions-card input[type="checkbox"]')).toBeNull();
  });
});

describe('036 chart wrappers', () => {
  test('phone yearly report uses height classes with no inline height and keeps wrapper identity across updates', async () => {
    const db = openDatabase(':memory:');
    const tag = await seedTag(db, 'groceries');
    // The chart defaults to the year's last six months, so seed inside them.
    const occurredOn = YEAR + '-09-05';
    const tx = await seedTransaction(db, { occurredOn: occurredOn, title: 'Groceries', amountMinor: -4210 });
    await seedTransaction(db, { occurredOn: occurredOn, title: 'Income', amountMinor: 2000 });
    await assignTag(db, tx, tag, 'manual');
    const env = await createEnv({ width: 390, hash: '#/reports/' + YEAR, db });
    await env.waitFor(() => env.$('#monthly-bar') && env.$('#tag-doughnut'), { label: 'yearly charts' });

    const barWrapper = env.$('#monthly-spending-card .report-chart');
    const doughnutWrapper = env.$('#by-tag-card .report-chart');
    expect(barWrapper.classList.contains('report-chart--tall')).toBe(true);
    expect(doughnutWrapper.classList.contains('report-chart--doughnut')).toBe(true);
    expect(barWrapper.style.height || '').toBe('');
    expect(doughnutWrapper.style.height || '').toBe('');
    expect(barWrapper.hasAttribute('style')).toBe(false);
    expect(doughnutWrapper.hasAttribute('style')).toBe(false);
    expect(barWrapper.getAttribute('role')).toBe('img');
    expect(barWrapper.getAttribute('aria-label')).toBeTruthy();
    expect(doughnutWrapper.getAttribute('role')).toBe('img');
    expect(doughnutWrapper.getAttribute('aria-label')).toBeTruthy();
    expect(env.$('#monthly-bar')).toBeTruthy();
    expect(env.$('#tag-doughnut')).toBeTruthy();

    env.click(env.$('#series-toggle [data-series="income"]'));
    expect(env.$('#monthly-spending-card .report-chart')).toBe(barWrapper);
    expect(env.$('#by-tag-card .report-chart')).toBe(doughnutWrapper);
    env.click(env.$('#tag-series-toggle [data-tag-series="income"]'));
    expect(env.$('#monthly-spending-card .report-chart')).toBe(barWrapper);
    expect(env.$('#by-tag-card .report-chart')).toBe(doughnutWrapper);
    expect(barWrapper.classList.contains('report-chart--tall')).toBe(true);
    expect(doughnutWrapper.classList.contains('report-chart--doughnut')).toBe(true);
  });

  test('monthly report chart wrappers also use the height classes without inline heights', async () => {
    const db = openDatabase(':memory:');
    await seedTransaction(db, {
      occurredOn: YEAR + '-03-05',
      title: 'March groceries',
      amountMinor: -4210,
    });
    const env = await createEnv({ width: 390, hash: '#/reports/' + YEAR + '/03', db });
    await env.waitFor(() => env.$('#daily-line') && env.$('#tag-doughnut'), { label: 'monthly charts' });
    const dailyWrapper = env.$('#monthly-daily-card .report-chart');
    const doughnutWrapper = env.$('#monthly-by-tag-card .report-chart');
    expect(dailyWrapper.classList.contains('report-chart--tall')).toBe(true);
    expect(doughnutWrapper.classList.contains('report-chart--doughnut')).toBe(true);
    expect(dailyWrapper.hasAttribute('style')).toBe(false);
    expect(doughnutWrapper.hasAttribute('style')).toBe(false);
  });
});

describe('039 hold-to-open popup and compact rule labels', () => {
  function pointerEvent(env, type, opts) {
    return new env.window.MouseEvent(
      type,
      Object.assign(
        { bubbles: true, cancelable: true, button: 0, clientX: 10, clientY: 10 },
        opts || {}
      )
    );
  }

  async function seededListEnv(width) {
    const { db, tx } = await seedFullListDb();
    const tx2 = await seedTransaction(db, {
      occurredOn: YEAR + '-10-06',
      title: 'Second transaction',
      amountMinor: -1200,
    });
    const env = await createEnv({ width, hash: '#/transactions', db });
    await env.waitFor(() => env.$$('tr[data-transaction-id]').length === 2, {
      label: 'two transaction rows at ' + width,
    });
    return { env, db, tx, tx2 };
  }

  test('holding a stacked transaction row opens its popup, closes other menus and suppresses the following click', async () => {
    const { env, tx, tx2 } = await seededListEnv(390);
    const { HOLD_MS } = env.loader.load('components/row-actions');
    expect(HOLD_MS).toBe(500);

    const row = env.$('tr[data-transaction-id="' + tx + '"]');
    const otherRow = env.$('tr[data-transaction-id="' + tx2 + '"]');
    const title = row.querySelector('.app-cell-title');
    const toggle = row.querySelector('.app-row-menu-toggle');
    const list = row.querySelector('.app-row-menu-list');
    const otherToggle = otherRow.querySelector('.app-row-menu-toggle');
    const otherList = otherRow.querySelector('.app-row-menu-list');

    env.click(otherToggle);
    expect(otherList.classList.contains('show')).toBe(true);
    expect(otherToggle.getAttribute('aria-expanded')).toBe('true');

    title.dispatchEvent(pointerEvent(env, 'pointerdown'));
    await sleep(HOLD_MS + 60);

    expect(list.classList.contains('show')).toBe(true);
    expect(toggle.getAttribute('aria-expanded')).toBe('true');
    expect(otherList.classList.contains('show')).toBe(false);
    expect(otherToggle.getAttribute('aria-expanded')).toBe('false');

    title.dispatchEvent(pointerEvent(env, 'pointerup'));
    env.click(title);
    const checkbox = row.querySelector('input[data-action="select-transaction"]');
    expect(checkbox.checked).toBe(false);
    expect(row.classList.contains('app-row-selected')).toBe(false);
    expect(env.$('#bulk-delete-button').disabled).toBe(true);
    expect(env.$('#bulk-delete-button').textContent.trim()).toBe('Delete selected');
  });

  test('hold-open blurs the hidden phone toggle while normal toggle open keeps focus', async () => {
    const { env, tx } = await seededListEnv(390);
    const { HOLD_MS, open, close } = env.loader.load('components/row-actions');
    const row = env.$('tr[data-transaction-id="' + tx + '"]');
    const menu = row.querySelector('.app-row-menu');
    const title = row.querySelector('.app-cell-title');
    const toggle = row.querySelector('.app-row-menu-toggle');
    const list = row.querySelector('.app-row-menu-list');
    const Dropdown = env.bootstrap.Dropdown;
    const originalShow = Dropdown.prototype.show;

    // Simulate real Bootstrap show() focusing the toggle on a later task too.
    Dropdown.prototype.show = function () {
      originalShow.call(this);
      var el = this.el;
      setTimeout(function () {
        if (el && typeof el.focus === 'function') el.focus();
      }, 0);
    };
    try {
      toggle.focus();
      expect(env.document.activeElement).toBe(toggle);
      open(menu, { fromHold: true });
      expect(list.classList.contains('show')).toBe(true);
      expect(toggle.getAttribute('aria-expanded')).toBe('true');
      expect(env.document.activeElement).not.toBe(toggle);
      await sleep(20);
      expect(env.document.activeElement).not.toBe(toggle);
    } finally {
      Dropdown.prototype.show = originalShow;
    }
    close(menu);
    expect(list.classList.contains('show')).toBe(false);

    // Normal toggle click/keyboard open keeps focus on the toggle.
    toggle.focus();
    expect(env.document.activeElement).toBe(toggle);
    open(menu);
    expect(list.classList.contains('show')).toBe(true);
    expect(toggle.getAttribute('aria-expanded')).toBe('true');
    expect(env.document.activeElement).toBe(toggle);
    await sleep(20);
    expect(env.document.activeElement).toBe(toggle);
    close(menu);
    toggle.focus();
    env.click(toggle);
    expect(list.classList.contains('show')).toBe(true);
    expect(env.document.activeElement).toBe(toggle);
    close(menu);

    // The hold timer itself opens with fromHold and never leaves the toggle focused.
    toggle.focus();
    expect(env.document.activeElement).toBe(toggle);
    title.dispatchEvent(pointerEvent(env, 'pointerdown'));
    await sleep(HOLD_MS + 60);
    expect(list.classList.contains('show')).toBe(true);
    expect(toggle.getAttribute('aria-expanded')).toBe('true');
    expect(env.document.activeElement).not.toBe(toggle);
    await sleep(20);
    expect(env.document.activeElement).not.toBe(toggle);
  });

  test('moving more than 10px or releasing before the hold threshold cancels the hold and normal selection still works', async () => {
    const { env, tx } = await seededListEnv(390);
    const { HOLD_MS } = env.loader.load('components/row-actions');
    const row = env.$('tr[data-transaction-id="' + tx + '"]');
    const title = row.querySelector('.app-cell-title');
    const list = row.querySelector('.app-row-menu-list');
    const checkbox = row.querySelector('input[data-action="select-transaction"]');

    title.dispatchEvent(pointerEvent(env, 'pointerdown', { clientX: 10, clientY: 10 }));
    title.dispatchEvent(pointerEvent(env, 'pointermove', { clientX: 25, clientY: 10 }));
    await sleep(HOLD_MS + 60);
    expect(list.classList.contains('show')).toBe(false);
    env.click(title);
    expect(checkbox.checked).toBe(true);

    env.click(title);
    expect(checkbox.checked).toBe(false);

    title.dispatchEvent(pointerEvent(env, 'pointerdown'));
    await sleep(120);
    title.dispatchEvent(pointerEvent(env, 'pointerup'));
    await sleep(HOLD_MS + 60);
    expect(list.classList.contains('show')).toBe(false);
    env.click(title);
    expect(checkbox.checked).toBe(true);
  });

  test('pointerdown on row buttons, checkboxes and the menu toggle never starts a hold', async () => {
    const { env, tx } = await seededListEnv(390);
    const { HOLD_MS } = env.loader.load('components/row-actions');
    const row = env.$('tr[data-transaction-id="' + tx + '"]');
    const list = row.querySelector('.app-row-menu-list');
    const targets = [
      row.querySelector('input[data-action="select-transaction"]'),
      row.querySelector('.app-row-menu-toggle'),
      row.querySelector('[data-action="edit-transaction"]'),
    ];
    for (const target of targets) {
      expect(target).toBeTruthy();
      target.dispatchEvent(pointerEvent(env, 'pointerdown'));
      await sleep(HOLD_MS + 60);
      expect(list.classList.contains('show')).toBe(false);
    }
    env.click(row.querySelector('.app-row-menu-toggle'));
    expect(list.classList.contains('show')).toBe(true);
  });

  test('contextmenu is prevented on stacked rows only and wide widths do not hold or change inline labels', async () => {
    const { env, tx } = await seededListEnv(390);
    const narrowRow = env.$('tr[data-transaction-id="' + tx + '"]');
    const narrowEvent = pointerEvent(env, 'contextmenu');
    narrowRow.querySelector('.app-cell-title').dispatchEvent(narrowEvent);
    expect(narrowEvent.defaultPrevented).toBe(true);

    const wide = await seededListEnv(1024);
    const wideRow = wide.env.$('tr[data-transaction-id="' + wide.tx + '"]');
    const title = wideRow.querySelector('.app-cell-title');
    const list = wideRow.querySelector('.app-row-menu-list');
    const { HOLD_MS } = wide.env.loader.load('components/row-actions');

    const wideEvent = pointerEvent(wide.env, 'contextmenu');
    title.dispatchEvent(wideEvent);
    expect(wideEvent.defaultPrevented).toBe(false);

    title.dispatchEvent(pointerEvent(wide.env, 'pointerdown'));
    await sleep(HOLD_MS + 60);
    expect(list.classList.contains('show')).toBe(false);
    expect(
      Array.from(wideRow.querySelectorAll('.btn-group .btn .app-action-label'), (el) =>
        el.textContent.trim()
      )
    ).toEqual(['Edit', 'Edit tags', 'Delete']);
    expect(wideRow.querySelector('.app-row-menu-toggle').getAttribute('data-bs-toggle')).toBe(
      'dropdown'
    );
  });

  test('rules and redaction rows at 390 have no Enabled state text, keep hidden switches and open the same row actions', async () => {
    const db = openDatabase(':memory:');
    const tag = await seedTag(db, 'groceries');
    const enabledRule = await seedRule(db, { tagId: tag, pattern: 'One', enabled: true });
    const disabledRule = await seedRule(db, { tagId: tag, pattern: 'Two', enabled: false });
    await seedRedactionRule(db, { position: 0, match: 'regex', pattern: '\\d+', replacement: '***' });
    await seedRedactionRule(db, { position: 1, match: 'word', pattern: 'Secret', replacement: '[x]' });

    const env = await createEnv({ width: 390, hash: '#/rules', db });
    await env.waitFor(() => env.$$('#rules-table tr[data-rule-id]').length === 2, {
      label: 'rules rows at 390',
    });
    const enabledRow = env.$('tr[data-rule-id="' + enabledRule + '"]');
    const disabledRow = env.$('tr[data-rule-id="' + disabledRule + '"]');
    expect(enabledRow.querySelector('.app-cell-state')).toBeNull();
    expect(disabledRow.querySelector('.app-cell-state')).toBeNull();
    expect(enabledRow.textContent).not.toMatch(/\bYes\b/);
    expect(disabledRow.textContent).not.toMatch(/\bNo\b/);
    const enabledSwitch = enabledRow.querySelector('input[data-action="toggle"]');
    const disabledSwitch = disabledRow.querySelector('input[data-action="toggle"]');
    expect(enabledSwitch).toBeTruthy();
    expect(enabledSwitch.checked).toBe(true);
    expect(disabledSwitch).toBeTruthy();
    expect(disabledSwitch.checked).toBe(false);
    expect(enabledRow.querySelector('.app-cell-enabled .form-check')).toBeTruthy();

    const ruleToggle = enabledRow.querySelector('.app-row-menu-toggle');
    env.click(ruleToggle);
    expect(enabledRow.querySelector('.app-row-menu-list').classList.contains('show')).toBe(true);
    expect(
      Array.from(enabledRow.querySelectorAll('.app-row-menu-list .app-action-label'), (el) =>
        el.textContent.trim()
      )
    ).toEqual(['Move up', 'Move down', 'Edit', 'Delete']);

    await env.goto('#/redaction');
    await env.waitFor(() => env.$$('tr[data-redaction-rule-id]').length === 2, {
      label: 'redaction rows at 390',
    });
    const redactionRow = env.$('tr[data-redaction-rule-id]');
    const actions = Array.from(
      redactionRow.querySelectorAll('.app-row-menu-list [data-action]'),
      (el) => el.getAttribute('data-action')
    );
    expect(actions).toEqual(['up', 'down', 'edit', 'delete']);
    env.click(redactionRow.querySelector('.app-row-menu-toggle'));
    expect(redactionRow.querySelector('.app-row-menu-list').classList.contains('show')).toBe(true);
    expect(
      Array.from(redactionRow.querySelectorAll('.app-row-menu-list .app-action-label'), (el) =>
        el.textContent.trim()
      )
    ).toEqual(['Move up', 'Move down', 'Edit', 'Delete']);
  });

  test('shell DOM ids and routes stay stable across 390, 576, 766, 1000, 1001, 1200, 1499 and 1500 widths', async () => {
    const db = openDatabase(':memory:');
    await seedTransaction(db, {
      occurredOn: YEAR + '-03-05',
      title: 'March groceries',
      amountMinor: -4210,
    });
    for (const width of [390, 576, 766, 1000, 1001, 1200, 1499, 1500]) {
      const env = await createEnv({ width, hash: '#/reports/' + YEAR, db });
      await env.waitFor(() => env.$('#report-year') && env.$('#app-shell'), {
        label: 'shell at ' + width,
      });
      expect(env.$('#app-shell')).toBeTruthy();
      expect(env.$('#app-nav')).toBeTruthy();
      expect(env.$('#app-topbar')).toBeTruthy();
      expect(env.$('#app')).toBeTruthy();
      expect(env.window.location.hash).toBe('#/reports/' + YEAR);
      expect(env.$$('#app-nav .app-nav-link').length).toBe(6);
      expect(env.$('#report-context').textContent.trim()).toBe('Overview \u00b7 ' + YEAR);
      const viewport = env.loader.load('util/viewport');
      expect(viewport.isPhone()).toBe(width <= 575.98);
      expect(viewport.isNarrow()).toBe(width <= 1000);
    }
  });

  test('monthly overview and Transactions page rows share cell classes and phone card structure at 390', async () => {
    const db = openDatabase(':memory:');
    await seedTransaction(db, {
      occurredOn: YEAR + '-03-05',
      title: 'March groceries',
      amountMinor: -4210,
    });
    const transactionsEnv = await createEnv({ width: 390, hash: '#/transactions', db });
    await transactionsEnv.waitFor(() => transactionsEnv.$('tr[data-transaction-id]'), {
      label: 'transactions row',
    });
    const txRow = transactionsEnv.$('tr[data-transaction-id]');
    const txCells = Array.from(txRow.querySelectorAll('td'))
      .map((td) => td.className.split(/\s+/).filter((c) => c.indexOf('app-cell-') === 0 || c === 'app-col-actions').sort().join(' '))
      .filter(Boolean);

    const monthlyEnv = await createEnv({ width: 390, hash: '#/reports/' + YEAR + '/03', db });
    await monthlyEnv.waitFor(() => monthlyEnv.$('#monthly-transactions-card tr[data-transaction-id]'), {
      label: 'monthly transactions row',
    });
    const overviewTable = monthlyEnv.$('#monthly-transactions-card table.app-stack-table');
    expect(overviewTable.classList.contains('table-sm')).toBe(true);
    const overviewRow = monthlyEnv.$('#monthly-transactions-card tr[data-transaction-id]');
    const overviewCells = Array.from(overviewRow.querySelectorAll('td'))
      .map((td) => td.className.split(/\s+/).filter((c) => c.indexOf('app-cell-') === 0 || c === 'app-col-actions').sort().join(' '))
      .filter(Boolean);
    expect(overviewCells).toEqual(txCells);
    expect(overviewRow.querySelector('td.app-col-actions')).toBeTruthy();
    expect(overviewRow.querySelector('.app-cell-amount')).toBeTruthy();
    for (const cls of ['app-cell-title', 'app-cell-amount', 'app-cell-date', 'app-cell-tags']) {
      expect(overviewRow.querySelector('td.' + cls), 'overview ' + cls).toBeTruthy();
    }
  });
});

describe('040 transaction comments at phone width', () => {
  function pointerEvent(env, type, opts) {
    return new env.window.MouseEvent(
      type,
      Object.assign(
        { bubbles: true, cancelable: true, button: 0, clientX: 10, clientY: 10 },
        opts || {}
      )
    );
  }

  test('stacked card excerpt sits under the title, toggles selection, keeps hold-open popup and opens full-screen edit with the full comment', async () => {
    const db = openDatabase(':memory:');
    const comment = 'Sam owes $42\npay back next week';
    const id = await seedTransaction(db, {
      occurredOn: YEAR + '-03-05',
      title: 'Split dinner',
      amountMinor: -8400,
      comment,
    });
    const env = await createEnv({ width: 390, hash: '#/transactions', db });
    await env.waitFor(() => env.$('tr[data-transaction-id="' + id + '"]'), { label: 'transaction row' });
    const row = env.$('tr[data-transaction-id="' + id + '"]');
    const cell = row.querySelector('td.app-cell-title');
    const excerpt = cell.querySelector('.app-transaction-comment[data-comment-for="' + id + '"]');
    expect(excerpt).toBeTruthy();
    expect(excerpt.closest('td')).toBe(cell);
    expect(cell.textContent.indexOf('Split dinner')).toBeLessThan(cell.textContent.indexOf(comment));
    expect(excerpt.textContent).toBe(comment);

    env.click(excerpt);
    expect(row.classList.contains('app-row-selected')).toBe(true);
    expect(row.querySelector('input[data-action="select-transaction"]').checked).toBe(true);
    expect(env.$('#transaction-edit-modal')).toBeNull();
    env.click(excerpt);
    expect(row.classList.contains('app-row-selected')).toBe(false);
    expect(env.$('#transaction-edit-modal')).toBeNull();

    const { HOLD_MS } = env.loader.load('components/row-actions');
    const list = row.querySelector('.app-row-menu-list');
    excerpt.dispatchEvent(pointerEvent(env, 'pointerdown'));
    await sleep(HOLD_MS + 60);
    expect(list.classList.contains('show')).toBe(true);
    excerpt.dispatchEvent(pointerEvent(env, 'pointerup'));
    await sleep(750);

    env.click(row.querySelector('[data-action="edit-transaction"]'));
    await env.waitFor(() => env.$('#transaction-edit-modal'), { label: 'edit modal opened' });
    const dialog = env.$('#transaction-edit-modal .modal-dialog');
    expect(dialog.classList.contains('modal-fullscreen-sm-down')).toBe(true);
    expect(dialog.classList.contains('modal-dialog-scrollable')).toBe(true);
    expect(env.$('#edit-comment').value).toBe(comment);
  });
});

describe('042 phone inner-scroll shell', () => {
  function mediaBlocks(css) {
    const blocks = [];
    const re = /@media\b/g;
    let match;
    while ((match = re.exec(css))) {
      const start = match.index;
      const open = css.indexOf('{', start);
      if (open === -1) break;
      const condition = css.slice(start + '@media'.length, open).trim();
      let depth = 0;
      let end = -1;
      for (let i = open; i < css.length; i++) {
        if (css[i] === '{') depth++;
        else if (css[i] === '}') {
          depth--;
          if (depth === 0) {
            end = i;
            break;
          }
        }
      }
      if (end === -1) break;
      blocks.push({ condition, body: css.slice(open + 1, end) });
      re.lastIndex = end + 1;
    }
    return blocks;
  }

  function blockRule(body, selectorPattern) {
    const match = new RegExp(selectorPattern + '\\s*\\{([^}]*)\\}').exec(body);
    return match ? match[1] : null;
  }

  test('app.css phone block locks the document and makes .app-main the scroll container', () => {
    const css = readFileSync(new URL('../../src/client/css/app.css', import.meta.url), 'utf8');
    const phone = mediaBlocks(css)
      .filter(
        (block) => /max-width:\s*575\.98px/.test(block.condition) && !/min-width/.test(block.condition)
      )
      .map((block) => block.body)
      .join('\n');

    const docRule = blockRule(phone, 'html,\\s*body');
    expect(docRule).toBeTruthy();
    expect(docRule).toMatch(/height\s*:\s*100%/);
    expect(docRule).toMatch(/overflow\s*:\s*hidden/);
    expect(docRule).toMatch(/overscroll-behavior\s*:\s*none/);
    expect(phone).toMatch(/(?:^|\n)\s*body\s*\{\s*min-height\s*:\s*0\s*;/);

    const shell = blockRule(phone, '\\.app-shell');
    expect(shell).toBeTruthy();
    expect(shell).toMatch(/height\s*:\s*100vh;[\s\S]*height\s*:\s*100dvh/);
    expect(shell).toMatch(/min-height\s*:\s*0/);
    expect(shell).toMatch(/padding\s*:\s*0\s*;/);
    expect(shell).toMatch(/gap\s*:\s*0\s*;/);
    expect(shell).toMatch(/overflow\s*:\s*hidden/);
    expect(shell).not.toMatch(/72px/);

    const authShell = blockRule(phone, '\\.app-shell--auth');
    expect(authShell).toBeTruthy();
    expect(authShell).toMatch(/padding\s*:\s*0/);
    expect(authShell).toMatch(/height\s*:\s*100vh;[\s\S]*height\s*:\s*100dvh/);
    expect(authShell).toMatch(/overflow-y\s*:\s*auto/);
    expect(authShell).toMatch(/overscroll-behavior-y\s*:\s*contain/);

    const main = blockRule(phone, '\\.app-main');
    expect(main).toBeTruthy();
    expect(main).toMatch(/flex\s*:\s*1 1 auto/);
    expect(main).toMatch(/min-height\s*:\s*0/);
    expect(main).toMatch(/overflow-y\s*:\s*auto/);
    expect(main).toMatch(/overflow-x\s*:\s*hidden/);
    expect(main).toMatch(/overscroll-behavior-y\s*:\s*contain/);
    expect(main).toMatch(/padding\s*:\s*0\s+8px\s+72px\s*;/);

    const mainChildren = blockRule(phone, '\\.app-main\\s*>\\s*\\*');
    expect(mainChildren).toBeTruthy();
    expect(mainChildren).toMatch(/flex-shrink\s*:\s*0/);

    // Scrollbars stay visible by default on the phone scroll containers.
    expect(phone).not.toMatch(/scrollbar-width\s*:\s*none/);
    expect(phone).not.toMatch(/::-webkit-scrollbar/);
    // No phone safe-area padding (Firefox Android double-counts the system bar).
    expect(phone).not.toMatch(/safe-area-inset-bottom/);

    const topbar = blockRule(phone, '\\.app-topbar');
    expect(topbar).toBeTruthy();
    expect(topbar).toMatch(/margin\s*:\s*0\s+-8px/);

    const authLayout = blockRule(phone, '\\.app-shell--auth \\.auth-layout');
    expect(authLayout).toBeTruthy();
    expect(authLayout).toMatch(/min-height\s*:\s*100vh;[\s\S]*min-height\s*:\s*100dvh/);

    const sidebar = blockRule(phone, '\\.app-sidebar-host');
    expect(sidebar).toBeTruthy();
    expect(sidebar).toMatch(/position\s*:\s*fixed/);
    expect(sidebar).toMatch(/bottom\s*:\s*0/);
    expect(sidebar).toMatch(/z-index\s*:\s*1030/);
    expect(sidebar).toMatch(/padding\s*:\s*0\.25rem\s*;/);

    const toast = blockRule(phone, '#toast-container');
    expect(toast).toBeTruthy();
    expect(toast).toMatch(/bottom\s*:\s*64px\s*!important\s*;/);

    const modalFooter = blockRule(phone, '\\.modal-fullscreen-sm-down \\.modal-footer');
    expect(modalFooter).toBeTruthy();
    expect(modalFooter).toMatch(/padding\s*:\s*0\.75rem\s+1rem\s+1rem\s*;/);

    // The inner-scroll rules stay inside the phone media query.
    const topLevel = css.replace(/@media\b[^{]*\{(?:[^{}]|\{[^{}]*\})*\}/g, '');
    const baseDoc = blockRule(topLevel, 'html,\\s*body');
    expect(baseDoc).not.toMatch(/height\s*:\s*100%|overflow\s*:\s*hidden/);
    const baseMain = blockRule(topLevel, '\\.app-main');
    expect(baseMain).not.toMatch(/overflow-y\s*:\s*auto|72px/);
    const baseAuthShell = blockRule(topLevel, '\\.app-shell--auth');
    expect(baseAuthShell).toMatch(/display\s*:\s*block/);
    expect(baseAuthShell).not.toMatch(/overflow-y\s*:\s*auto|height\s*:\s*100dvh/);
    const baseTopbar = blockRule(topLevel, '\\.app-topbar');
    expect(baseTopbar).not.toMatch(/margin\s*:\s*0\s+-8px/);
    expect(topLevel).not.toMatch(/scrollbar-width\s*:\s*none/);
    expect(topLevel).not.toMatch(/::-webkit-scrollbar/);
  });

  test('scroll-container uses .app-main on phone and the window/document fallback on desktop', async () => {
    const db = openDatabase(':memory:');
    await seedTransaction(db, {
      occurredOn: YEAR + '-03-05',
      title: 'March groceries',
      amountMinor: -4210,
    });
    const env = await createEnv({ width: 390, hash: '#/reports/' + YEAR, db });
    await env.waitFor(() => env.$('#reports-content') && env.$('.app-main'), {
      label: 'phone report shell',
    });
    const scrollContainer = env.loader.load('util/scroll-container');
    const main = env.$('.app-main');
    const windowCalls = [];
    env.window.scrollTo = function (x, y) {
      windowCalls.push([x, y]);
    };
    main.scrollTop = 0;
    expect(scrollContainer.getTop()).toBe(0);
    scrollContainer.setTop(420);
    expect(main.scrollTop).toBe(420);
    expect(scrollContainer.getTop()).toBe(420);
    scrollContainer.reset();
    expect(main.scrollTop).toBe(0);
    expect(windowCalls).toEqual([]);

    main.remove();
    expect(scrollContainer.getTop()).toBe(0);
    expect(() => scrollContainer.setTop(120)).not.toThrow();
    expect(() => scrollContainer.reset()).not.toThrow();
    expect(windowCalls).toEqual([]);

    const desktop = await createEnv({ width: 1024, hash: '#/reports/' + YEAR, db });
    await desktop.waitFor(() => desktop.$('#reports-content') && desktop.$('.app-main'), {
      label: 'desktop report shell',
    });
    const desktopScroll = desktop.loader.load('util/scroll-container');
    const desktopCalls = [];
    desktop.window.scrollTo = function (x, y) {
      desktopCalls.push([x, y]);
    };
    Object.defineProperty(desktop.window, 'scrollY', { value: 0, configurable: true, writable: true });
    Object.defineProperty(desktop.window, 'pageYOffset', { value: 0, configurable: true, writable: true });
    desktopScroll.setTop(420);
    expect(desktopCalls).toEqual([[0, 420]]);

    Object.defineProperty(desktop.window, 'scrollY', { value: 55, configurable: true, writable: true });
    expect(desktopScroll.getTop()).toBe(55);
    Object.defineProperty(desktop.window, 'scrollY', { value: 0, configurable: true, writable: true });
    Object.defineProperty(desktop.window, 'pageYOffset', { value: 77, configurable: true, writable: true });
    expect(desktopScroll.getTop()).toBe(77);
    Object.defineProperty(desktop.window, 'pageYOffset', { value: 0, configurable: true, writable: true });
    desktop.document.documentElement.scrollTop = 33;
    expect(desktopScroll.getTop()).toBe(33);
    desktop.document.documentElement.scrollTop = 0;
    desktop.document.body.scrollTop = 11;
    expect(desktopScroll.getTop()).toBe(11);
    desktop.document.body.scrollTop = 0;

    desktop.$('.app-main').remove();
    expect(() => desktopScroll.setTop(5)).not.toThrow();
    expect(desktopScroll.getTop()).toBe(0);
    expect(desktopCalls).toEqual([[0, 420], [0, 5]]);
    desktop.window.scrollTo = undefined;
    expect(() => desktopScroll.setTop(10)).not.toThrow();
  });

  test('route changes reset the active scroller, same-view report updates keep it and auth routes do not throw without .app-main', async () => {
    const db = openDatabase(':memory:');
    const tag = await seedTag(db, 'groceries');
    const tx = await seedTransaction(db, {
      occurredOn: YEAR + '-10-05',
      title: 'REWE',
      amountMinor: -4210,
    });
    await assignTag(db, tx, tag, 'manual');
    const env = await createEnv({ width: 390, hash: '#/transactions', db });
    await env.waitFor(() => env.$('tr[data-transaction-id]'), { label: 'transactions view' });
    const main = env.$('.app-main');
    main.scrollTop = 300;
    await env.goto('#/reports/' + YEAR);
    await env.waitFor(() => env.$('#report-context'), { label: 'reports view' });
    expect(main.scrollTop).toBe(0);

    main.scrollTop = 420;
    const scrollContainer = env.loader.load('util/scroll-container');
    let resetCalls = 0;
    const originalReset = scrollContainer.reset;
    scrollContainer.reset = function () {
      resetCalls++;
      return originalReset.apply(this, arguments);
    };
    const windowCalls = [];
    env.window.scrollTo = function (x, y) {
      windowCalls.push([x, y]);
    };
    await env.goto('#/reports/' + YEAR + '?tags=' + tag);
    await env.waitFor(() => env.window.location.hash.includes('tags=' + tag), {
      label: 'same-view filter hash applied',
    });
    expect(resetCalls).toBe(0);
    expect(main.scrollTop).toBe(420);
    expect(windowCalls).toEqual([]);
    scrollContainer.reset = originalReset;

    const authEnv = await createEnv({ width: 390, hash: '#/login', auth: false });
    await authEnv.waitFor(() => authEnv.$('#login-form'), { label: 'login form' });
    expect(authEnv.$('#app-shell').classList.contains('app-shell--auth')).toBe(true);
    authEnv.$('.app-main').classList.remove('app-main');
    await authEnv.goto('#/login?next=%2F');
    await authEnv.waitFor(() => authEnv.$('#login-form'), { label: 'login form after rerender' });
    expect(authEnv.$('#app-shell').classList.contains('app-shell--auth')).toBe(true);
  });

  test('phone report live updates keep .app-main.scrollTop through in-place and structural swaps', async () => {
    const db = openDatabase(':memory:');
    const tag = await seedTag(db, 'groceries');
    const tx = await seedTransaction(db, {
      occurredOn: YEAR + '-12-05',
      title: 'REWE',
      amountMinor: -4210,
    });
    await assignTag(db, tx, tag, 'manual');
    const env = await createEnv({ width: 390, hash: '#/reports/' + YEAR, db });
    await env.waitFor(() => env.$('#monthly-bar') && env.$('#reports-content'), {
      label: 'phone yearly report',
    });
    const main = env.$('.app-main');
    main.scrollTop = 420;
    const windowCalls = [];
    env.window.scrollTo = function (x, y) {
      windowCalls.push([x, y]);
    };

    env.check(env.$('input[data-tag-id="' + tag + '"]'), true);
    await env.waitFor(() => env.window.location.hash.includes('tags=' + tag), {
      label: 'same-structure tag filter',
    });
    expect(main.scrollTop).toBe(420);

    env.check(env.$('input[data-tag-id="' + tag + '"]'), false);
    await env.waitFor(() => env.window.location.hash === '#/reports/' + YEAR, {
      label: 'tag filter cleared',
    });
    env.check(env.$('#filter-untagged'), true);
    await env.waitFor(() => env.$('.app-empty-state'), {
      label: 'structural swap to empty report',
    });
    expect(main.scrollTop).toBe(420);
    expect(windowCalls).toEqual([]);
  });
});

describe('043 mobile toolbar, import mapping and backup modal', () => {
  test('phone transactions toolbar wraps headers and backup modal is full-screen scrollable', async () => {
    const db = openDatabase(':memory:');
    await seedTransaction(db, { occurredOn: YEAR + '-03-05', title: 'Phone export', amountMinor: -4210 });
    const env = await createEnv({ width: 390, hash: '#/transactions', db });
    await env.waitFor(() => env.$('tr[data-transaction-id]'), { label: 'phone transactions row' });
    const toolsCard = env.$('#transactions-tools-card');
    expect(toolsCard).toBeTruthy();
    expect(toolsCard.classList.contains('app-filter-card')).toBe(true);
    expect(toolsCard.querySelector('.app-filter-context').textContent.trim()).toBe('Filters');
    expect(toolsCard.textContent).not.toContain('Export all transactions as CSV');
    const toolsToolbar = toolsCard.querySelector('.app-toolbar');
    expect(toolsToolbar).toBeTruthy();
    expect(toolsToolbar.querySelector('#export-csv-button')).toBeNull();
    const allToolbar = env.$('#bulk-tag-button').closest('.app-toolbar');
    expect(Array.from(allToolbar.querySelectorAll('button')).map((b) => b.id)).toEqual([
      'bulk-tag-button',
      'bulk-delete-button',
      'export-csv-button',
      'add-transaction-button',
    ]);
    expect(allToolbar.querySelector('#export-csv-button').className).toBe(
      'btn btn-sm btn-outline-secondary'
    );
    env.click(allToolbar.querySelector('#export-csv-button'));
    const confirmModal = await env.waitFor(() => env.$('#export-confirm-modal'), {
      label: 'phone export confirm modal',
    });
    const confirmDialog = confirmModal.querySelector('.modal-dialog');
    expect(confirmDialog.className).toContain('modal-fullscreen-sm-down');
    expect(confirmDialog.className).toContain('modal-dialog-scrollable');
    expect(confirmModal.querySelector('.modal-footer #export-confirm-submit')).toBeTruthy();
    env.click(confirmModal.querySelector('#export-confirm-cancel'));
    await env.waitFor(() => env.$('#export-confirm-modal') === null, {
      label: 'phone export confirm closed',
    });

    await env.goto('#/settings');
    await env.waitFor(() => env.$('#import-backup-button'), { label: 'phone settings data card' });
    env.click(env.$('#import-backup-button'));
    const modalEl = await env.waitFor(() => env.$('#backup-import-modal'), {
      label: 'phone backup import modal',
    });
    const dialog = modalEl.querySelector('.modal-dialog');
    expect(dialog.className).toContain('modal-fullscreen-sm-down');
    expect(dialog.className).toContain('modal-dialog-scrollable');
    expect(dialog.className).toContain('app-modal-wide');
    expect(modalEl.querySelector('.modal-footer #backup-import-confirm')).toBeTruthy();
    const preview = modalEl.querySelector('#backup-import-preview-table');
    expect(preview.classList.contains('table-responsive')).toBe(true);
    env.click(modalEl.querySelector('#backup-import-cancel'));
    await env.waitFor(() => env.$('#backup-import-modal') === null, { label: 'phone modal closed' });
  });
});

describe('044 clickable stacked month rows and cells', () => {
  async function seedMonthDb() {
    const db = openDatabase(':memory:');
    const tag = await seedTag(db, 'groceries', '#198754');
    const tx = await seedTransaction(db, {
      occurredOn: YEAR + '-03-05',
      title: 'March groceries',
      amountMinor: -4210,
    });
    await assignTag(db, tx, tag, 'manual');
    return { db, tag };
  }

  test('clicking any stacked month cell or row header navigates to that month with filters preserved', async () => {
    const { db, tag } = await seedMonthDb();
    const targets = ['th', 'td-0', 'td-1', 'td-2', 'button'];
    for (const target of targets) {
      const env = await createEnv({ width: 390, hash: '#/reports/' + YEAR + '?tags=' + tag, db });
      await env.waitFor(
        () => env.$('#months-card table.app-month-rows-table') && env.$$('tr[data-month-row]').length === 12,
        { label: 'stacked month rows for ' + target }
      );
      const row = env.$('tr[data-month-row="3"]');
      let clickTarget;
      if (target === 'th') clickTarget = row.querySelector('th[scope="row"]');
      else if (target === 'button') clickTarget = row.querySelector('button.app-month-link');
      else clickTarget = row.querySelectorAll('td')[Number(target.slice(3))];

      env.click(clickTarget);
      await env.waitFor(
        () => env.window.location.hash === '#/reports/' + YEAR + '/03?tags=' + tag,
        { label: 'stacked month navigation from ' + target }
      );
      await env.waitFor(() => env.$('#report-context').textContent.trim() === 'March ' + YEAR, {
        label: 'March monthly view from ' + target,
      });
      expect(env.$('input[data-tag-id="' + tag + '"]').checked).toBe(true);
    }
  });

  test('breakpoint swaps keep month clicks working in both orientations without duplicate navigation', async () => {
    const { db, tag } = await seedMonthDb();
    const phoneEnv = await createEnv({ width: 390, hash: '#/reports/' + YEAR + '?tags=' + tag, db });
    await phoneEnv.waitFor(() => phoneEnv.$('#months-card table.app-month-rows-table'), {
      label: 'stacked month rows',
    });
    const host = phoneEnv.$('#months-table-host');
    phoneEnv.setViewportWidth(1024);
    await phoneEnv.waitFor(() => phoneEnv.$('#months-card table.app-month-table'), {
      label: 'transposed month table after resize',
    });
    expect(phoneEnv.$('#months-table-host')).toBe(host);
    phoneEnv.setViewportWidth(390);
    await phoneEnv.waitFor(() => phoneEnv.$('#months-table-host table.app-month-rows-table'), {
      label: 'stacked month rows after resize back',
    });
    phoneEnv.click(phoneEnv.$('tr[data-month-row="3"] td[data-month="3"]'));
    await phoneEnv.waitFor(
      () => phoneEnv.window.location.hash === '#/reports/' + YEAR + '/03?tags=' + tag &&
        phoneEnv.$('#report-context').textContent.trim() === 'March ' + YEAR,
      { label: 'navigate from stacked cell after swaps' }
    );

    const desktopEnv = await createEnv({ width: 390, hash: '#/reports/' + YEAR + '?tags=' + tag, db });
    await desktopEnv.waitFor(() => desktopEnv.$('#months-card table.app-month-rows-table'), {
      label: 'stacked month rows before desktop swap',
    });
    desktopEnv.setViewportWidth(1024);
    await desktopEnv.waitFor(() => desktopEnv.$('#months-card table.app-month-table'), {
      label: 'transposed month table',
    });
    desktopEnv.click(desktopEnv.$('tr[data-metric="net"] td[data-month="3"]'));
    await desktopEnv.waitFor(
      () => desktopEnv.window.location.hash === '#/reports/' + YEAR + '/03?tags=' + tag &&
        desktopEnv.$('#report-context').textContent.trim() === 'March ' + YEAR,
      { label: 'navigate from transposed cell after swap' }
    );
  });

  test('stacked month rows highlight the whole row on hover and clear on leave or swap', async () => {
    const { db } = await seedMonthDb();
    const env = await createEnv({ width: 390, hash: '#/reports/' + YEAR, db });
    await env.waitFor(() => env.$('#months-card table.app-month-rows-table'), {
      label: 'stacked month rows',
    });
    const host = env.$('#months-table-host');
    const row = env.$('tr[data-month-row="3"]');
    const hover = (node) =>
      node.dispatchEvent(new env.window.MouseEvent('mouseover', { bubbles: true }));
    const out = (node, related) =>
      node.dispatchEvent(
        new env.window.MouseEvent('mouseout', { bubbles: true, relatedTarget: related || null })
      );

    hover(row.querySelector('td[data-month="3"]'));
    expect(env.$$('tr.app-month-hover').length).toBe(1);
    expect(row.classList.contains('app-month-hover')).toBe(true);
    expect(row.querySelectorAll('.app-month-hover').length).toBe(4);
    expect(row.querySelector('th[scope="row"]').classList.contains('app-month-hover')).toBe(true);
    expect(row.querySelectorAll('td.app-month-hover').length).toBe(3);

    hover(env.$('tr[data-month-row="4"] td'));
    expect(env.$$('tr.app-month-hover').length).toBe(1);
    expect(row.classList.contains('app-month-hover')).toBe(false);
    expect(env.$('tr[data-month-row="4"]').classList.contains('app-month-hover')).toBe(true);

    hover(env.$('#months-card table.app-month-rows-table thead th'));
    expect(env.$$('.app-month-hover').length).toBe(0);

    const cell3 = env.$('tr[data-month-row="3"] td[data-month="3"]');
    hover(cell3);
    expect(env.$$('tr.app-month-hover').length).toBe(1);
    out(cell3, null);
    expect(env.$$('.app-month-hover').length).toBe(0);

    hover(cell3);
    expect(env.$$('.app-month-hover').length).toBe(5);
    expect(env.$$('tr.app-month-hover').length).toBe(1);
    env.setViewportWidth(1024);
    await env.waitFor(() => env.$('#months-card table.app-month-table'), {
      label: 'transposed month table after swap',
    });
    expect(env.$$('.app-month-hover').length).toBe(0);
    expect(host.querySelectorAll('.app-month-hover').length).toBe(0);
  });

  test('stacked month label focus highlights the row and blur clears it', async () => {
    const { db } = await seedMonthDb();
    const env = await createEnv({ width: 390, hash: '#/reports/' + YEAR, db });
    await env.waitFor(() => env.$('#months-card table.app-month-rows-table'), {
      label: 'stacked month rows',
    });
    const row = env.$('tr[data-month-row="3"]');
    const button = row.querySelector('button.app-month-link');
    button.dispatchEvent(new env.window.FocusEvent('focusin', { bubbles: true }));
    expect(row.classList.contains('app-month-hover')).toBe(true);
    expect(row.querySelectorAll('.app-month-hover').length).toBe(4);
    button.dispatchEvent(
      new env.window.FocusEvent('focusout', { bubbles: true, relatedTarget: null })
    );
    expect(env.$$('.app-month-hover').length).toBe(0);
  });

  test('stacked month table headers and invalid data-month targets do not navigate', async () => {
    const { db } = await seedMonthDb();
    const env = await createEnv({ width: 390, hash: '#/reports/' + YEAR, db });
    await env.waitFor(() => env.$('#months-card table.app-month-rows-table'), {
      label: 'stacked month rows',
    });
    const hashBefore = env.window.location.hash;
    for (const th of env.$$('#months-card table.app-month-rows-table thead th')) {
      env.click(th);
      expect(env.window.location.hash).toBe(hashBefore);
    }
    const invalid = env.document.createElement('span');
    invalid.setAttribute('data-month', '0');
    invalid.textContent = 'invalid';
    env.$('tr[data-month-row="3"] td').appendChild(invalid);
    env.click(invalid);
    expect(env.window.location.hash).toBe(hashBefore);
    expect(env.$('#report-context').textContent.trim()).toBe('Overview \u00b7 ' + YEAR);
  });
});
