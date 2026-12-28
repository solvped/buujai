import { describe, expect, test } from 'bun:test';
import { openDatabase } from '../../src/server/db/index.js';
import { createEnv } from './env.js';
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
    expect(env.window.matchMedia('(max-width: 767.98px)').matches).toBe(true);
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

describe('036 shell navigation and footer relocation', () => {
  test('phone bottom bar keeps six labelled tabs and moves #nav-footer-links into the account dropdown', async () => {
    const env = await createEnv({ width: 390, hash: '#/reports/' + YEAR });
    await env.waitFor(() => env.$('#app-topbar .dropdown-menu') && footerNode(env), {
      label: 'authenticated shell',
    });

    const menu = env.$('#app-topbar .dropdown-menu');
    const item = menu.querySelector('li.app-account-footer-item');
    expect(item).toBeTruthy();
    expect(menu.lastElementChild).toBe(item);
    const footer = footerNode(env);
    expect(item.contains(footer)).toBe(true);
    expect(env.$$('#nav-footer-links').length).toBe(1);
    for (const id of footerIds()) expect(env.$(id)).toBeTruthy();

    expect(env.$('#app-nav .app-brand')).toBeTruthy();
    const links = env.$$('#app-nav .app-nav-link');
    expect(links.length).toBe(6);
    expect(links.map((link) => link.querySelector('.app-nav-label').textContent.trim())).toEqual([
      'Overview',
      'Transactions',
      'Import',
      'Tags',
      'Rules',
      'Redaction',
    ]);
    expect(links.every((link) => link.getAttribute('aria-label') && link.getAttribute('title'))).toBe(
      true
    );
  });

  test('resizing 390 -> 1024 -> 390 moves the single footer node back and forth without a route change', async () => {
    const env = await createEnv({ width: 390, hash: '#/reports/' + YEAR });
    await env.waitFor(() => env.$('#app-topbar .app-account-footer-item'), { label: 'phone footer' });
    const footer = footerNode(env);
    const hashBefore = env.window.location.hash;
    const content = env.$('#reports-content');

    env.setViewportWidth(1024);
    expect(env.$$('#nav-footer-links').length).toBe(1);
    expect(footerNode(env)).toBe(footer);
    expect(footer.parentElement.id).toBe('app-nav');
    expect(env.$('#app-nav').lastElementChild).toBe(footer);
    expect(env.$('.app-account-footer-item')).toBeNull();
    expect(env.window.location.hash).toBe(hashBefore);
    expect(env.$('#reports-content')).toBe(content);

    env.setViewportWidth(390);
    expect(env.$$('#nav-footer-links').length).toBe(1);
    expect(footerNode(env)).toBe(footer);
    const menu = env.$('#app-topbar .dropdown-menu');
    const item = menu.querySelector('li.app-account-footer-item');
    expect(item).toBeTruthy();
    expect(menu.lastElementChild).toBe(item);
    expect(item.contains(footer)).toBe(true);
    expect(env.window.location.hash).toBe(hashBefore);
    expect(env.$('#reports-content')).toBe(content);
  });

  test('desktop width keeps #nav-footer-links at the end of #app-nav and has no account footer item', async () => {
    const env = await createEnv({ width: 1024, hash: '#/reports/' + YEAR });
    await env.waitFor(() => env.$('#app-topbar .dropdown-menu') && footerNode(env), {
      label: 'desktop shell',
    });
    const footer = footerNode(env);
    expect(footer.parentElement.id).toBe('app-nav');
    expect(env.$('#app-nav').lastElementChild).toBe(footer);
    expect(env.$('.app-account-footer-item')).toBeNull();
    expect(env.$$('#nav-footer-links').length).toBe(1);
  });

  test('route changes on a phone re-apply the footer relocation without duplicating the node', async () => {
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

  test('auth login page at phone width keeps #auth-footer-links untouched and has no account footer item', async () => {
    const env = await createEnv({ width: 390, hash: '#/login', auth: false });
    await env.waitFor(() => env.$('#login-form'), { label: 'login form' });
    const authFooter = env.$('#auth-footer-links');
    expect(authFooter).toBeTruthy();
    expect(authFooter.closest('.auth-panel')).toBeTruthy();
    expect(env.$('.app-account-footer-item')).toBeNull();
    expect(env.$('#nav-footer-links')).toBeNull();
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

  test('phone yearly report renders 12 month rows with full names and the same figures as the desktop model', async () => {
    const env = await createEnv({ width: 390, hash: '#/reports/' + YEAR, db: await seedMarchDb() });
    await env.waitFor(
      () => env.$('#months-card table.app-month-rows-table') && env.$$('tr[data-month-row]').length === 12,
      { label: 'mobile month rows' }
    );
    expect(env.$('#months-card table.app-month-table')).toBeNull();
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
      expect(button.textContent.trim()).toBe(MONTH_NAMES[index]);
      expect(button.getAttribute('aria-label')).toContain(MONTH_NAMES[index] + ' ' + YEAR);
      const cells = Array.from(row.querySelectorAll('td')).map((cell) => cell.textContent.trim());
      expect(cells.length).toBe(4);
      if (month === 3) {
        expect(cells).toEqual(['$42.10', '$0.00', '\u2212$42.10', '1']);
      }
    });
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
    expect(toggle.getAttribute('data-bs-display')).toBe('static');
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

  test('settings sessions and passkeys rows expose their actions, ids, disabled state and icons', async () => {
    const db = openDatabase(':memory:');
    const env = await createEnv({ hash: '#/settings', db });
    await env.waitFor(() => env.$('#sessions-table tr[data-session-id]'), { label: 'session row' });
    const row = env.$('#sessions-table tr[data-session-id]');
    expect(row.querySelector('.app-row-menu-toggle').getAttribute('aria-label')).toBe('Session actions');
    const buttons = Array.from(row.querySelectorAll('.btn-group.btn-group-sm button'));
    expect(buttons.map((b) => b.querySelector('.app-action-label').textContent)).toEqual([
      'Sign out',
      'Forget device',
    ]);
    expect(buttons.map((b) => b.textContent.trim())).toEqual(['Sign out', 'Forget device']);
    expect(buttons.map((b) => b.querySelector('use').getAttribute('href'))).toEqual([
      '#icon-logout',
      '#icon-link-off',
    ]);
    const forget = env.$('#forget-device-button');
    expect(forget).toBeTruthy();
    expect(forget === buttons[1]).toBe(true);
    expect(forget.getAttribute('data-action')).toBe('forget-device');
    expect(typeof forget.disabled).toBe('boolean');
    expect(forget.classList.contains('btn-outline-danger')).toBe(true);

    const passkeyDb = openDatabase(':memory:');
    await seedPasskeyUser(passkeyDb, { email: 'test@example.com' });
    await ensureFixtureVault(passkeyDb, { email: 'test@example.com' });
    const passkeyEnv = await createEnv({ hash: '#/settings', db: passkeyDb });
    await passkeyEnv.waitFor(() => passkeyEnv.$('#passkeys-table tr[data-passkey-id]'), {
      label: 'passkey row',
    });
    const passkeyRow = passkeyEnv.$('#passkeys-table tr[data-passkey-id]');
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
    const txRow = transactionEnv.$('tr[data-transaction-id="' + tx + '"]');
    const txLabels = Array.from(txRow.querySelectorAll('td[data-label]')).map((td) => td.getAttribute('data-label'));
    expect(txLabels).toEqual(['Date', 'Title', 'Amount', 'Tags', '']);
    expect(txRow.querySelector('td.app-col-actions').getAttribute('data-label')).toBe('');
    expect(txRow.querySelector('td.app-col-select').hasAttribute('data-label')).toBe(false);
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
    for (const table of tagsEnv.$$('table')) expect(table.classList.contains('app-stack-table')).toBe(true);

    const rulesEnv = await createEnv({ width: 390, hash: '#/rules', db });
    await rulesEnv.waitFor(() => rulesEnv.$('#rules-table tr[data-rule-id]'), { label: 'rule row' });
    expect(rulesEnv.$('#rules-table').classList.contains('app-stack-table')).toBe(true);
    const ruleLabels = Array.from(
      rulesEnv.$('#rules-table tr[data-rule-id]').querySelectorAll('td[data-label]')
    ).map((td) => td.getAttribute('data-label'));
    expect(ruleLabels).toEqual(['Tag', 'Match', 'Pattern', 'Enabled', '']);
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
    for (const table of redactionEnv.$$('table')) {
      expect(table.classList.contains('app-stack-table')).toBe(true);
    }

    const passkeyDb = openDatabase(':memory:');
    await seedPasskeyUser(passkeyDb, { email: 'test@example.com' });
    await ensureFixtureVault(passkeyDb, { email: 'test@example.com' });
    const settingsEnv = await createEnv({ width: 390, hash: '#/settings', db: passkeyDb });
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
    expect(env.$('table.app-stack-table')).toBeTruthy();
    const importEnv = await createEnv({ width: 390, hash: '#/import', db });
    await importEnv.waitFor(() => importEnv.$('#file-input'), { label: 'import file step' });
    await uploadCsv(importEnv, 'date,title,amount\n2026-03-01,Cafe,-4.20\n');
    const previewTables = importEnv.$$('table');
    expect(previewTables.length).toBeGreaterThan(0);
    for (const table of previewTables) {
      expect(table.classList.contains('app-stack-table')).toBe(false);
    }
  });
});

describe('036 chart wrappers', () => {
  test('phone yearly report uses height classes with no inline height and keeps wrapper identity across updates', async () => {
    const db = openDatabase(':memory:');
    const tag = await seedTag(db, 'groceries');
    const now = new Date();
    const occurredOn =
      now.getFullYear() + '-' + String(now.getMonth() + 1).padStart(2, '0') + '-05';
    const tx = await seedTransaction(db, { occurredOn: occurredOn, title: 'Groceries', amountMinor: -4210 });
    await seedTransaction(db, { occurredOn: occurredOn, title: 'Income', amountMinor: 2000 });
    await assignTag(db, tx, tag, 'manual');
    const numericYear = now.getFullYear();
    const env = await createEnv({ width: 390, hash: '#/reports/' + numericYear, db });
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
