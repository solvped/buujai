import { describe, expect, test } from 'bun:test';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { createAmdLoader } from './browser/amd.js';

const ROOT = path.resolve(import.meta.dir, '..');
const CLIENT = path.join(ROOT, 'src/client');
const CSS_PATH = path.join(CLIENT, 'css/app.css');

function read(rel) {
  return readFileSync(path.join(CLIENT, rel), 'utf8');
}

function walk(dir, suffix) {
  const out = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) out.push(...walk(full, suffix));
    else if (entry.name.endsWith(suffix)) out.push(full);
  }
  return out;
}

/** Find every `@media ... { ... }` block with its condition and body. */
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

function expectRule(body, selectorPattern, propertyPattern, label) {
  const block = blockRule(body, selectorPattern);
  expect(block, label + ' rule ' + selectorPattern).toBeTruthy();
  expect(block, label + ' property').toMatch(propertyPattern);
}

function classListOf(tagSource) {
  const match = /class="([^"]*)"/.exec(tagSource);
  return match ? match[1].split(/\s+/).filter(Boolean) : [];
}

function extractTableBlock(template, id) {
  const pattern = id
    ? new RegExp('<table[^>]*id="' + id + '"[\\s\\S]*?</table>')
    : /<table[\s\S]*?<\/table>/;
  const match = pattern.exec(template);
  expect(match, 'table block ' + (id || '<single>')).toBeTruthy();
  return match[0];
}

function dataLabels(block) {
  return Array.from(block.matchAll(/data-label="([^"]*)"/g), (match) => match[1]);
}

function actionLabels(block) {
  const labels = Array.from(
    block.matchAll(/<span class="app-action-label">([^<]*)<\/span>/g),
    (match) => match[1].replace(/&hellip;/g, '\u2026').trim()
  );
  return labels.filter((label, index) => index === 0 || label !== labels[index - 1]);
}

function expectRowMenu(block, expectedLabels, expectedAriaLabel) {
  const classesWith = (name) =>
    Array.from(block.matchAll(/class="([^"]*)"/g), (match) =>
      match[1].split(/\s+/).filter(Boolean)
    ).filter((classes) => classes.includes(name));

  expect(classesWith('app-row-menu').length, block.slice(0, 40) + ' row menus').toBe(1);
  expect(classesWith('app-row-menu-toggle').length, 'row menu toggles').toBe(1);
  expect(classesWith('btn-group').length, 'btn groups').toBe(1);
  const groupClasses = classesWith('btn-group')[0];
  expect(groupClasses).toContain('btn-group-sm');
  expect(block).toContain('data-bs-toggle="dropdown"');
  expect(block).not.toContain('data-bs-display="static"');
  expect(block).toContain('aria-label="' + expectedAriaLabel + '"');
  expect(block).toContain('title="Actions"');
  expect(actionLabels(block)).toEqual(expectedLabels);
}

function requireClass(tagSource, className, label) {
  expect(classListOf(tagSource), label + ' classes').toContain(className);
}

describe('038 CSS breakpoints and shell', () => {
  test('phone block makes the bottom bar icon-only, popup row menus, hidden checkbox column and keeps charts, modal and toast rules', () => {
    const css = readFileSync(CSS_PATH, 'utf8');
    const phoneBlocks = mediaBlocks(css).filter(
      (block) => /max-width:\s*575\.98px/.test(block.condition) && !/min-width/.test(block.condition)
    );
    expect(phoneBlocks.length).toBeGreaterThan(0);
    const phone = phoneBlocks.map((block) => block.body).join('\n');

    expectRule(phone, 'html,\\s*body', /height\s*:\s*100%/, 'phone');
    expectRule(phone, 'html,\\s*body', /overflow\s*:\s*hidden/, 'phone');
    expectRule(phone, 'html,\\s*body', /overscroll-behavior\s*:\s*none/, 'phone');
    expectRule(phone, '\\.app-shell', /height\s*:\s*100vh/, 'phone');
    expectRule(phone, '\\.app-shell', /height\s*:\s*100dvh/, 'phone');
    expectRule(phone, '\\.app-shell', /min-height\s*:\s*0/, 'phone');
    expectRule(phone, '\\.app-shell', /padding\s*:\s*0\s*;/, 'phone');
    expectRule(phone, '\\.app-shell', /gap\s*:\s*0\s*;/, 'phone');
    expectRule(phone, '\\.app-shell', /overflow\s*:\s*hidden/, 'phone');
    expect(phone).not.toMatch(/\.app-shell\s*\{[^}]*72px/);
    expectRule(phone, '\\.app-main', /min-height\s*:\s*0/, 'phone');
    expectRule(phone, '\\.app-main', /overflow-y\s*:\s*auto/, 'phone');
    expectRule(phone, '\\.app-main', /overflow-x\s*:\s*hidden/, 'phone');
    expectRule(phone, '\\.app-main', /overscroll-behavior-y\s*:\s*contain/, 'phone');
    expectRule(phone, '\\.app-main', /padding\s*:\s*0\s+8px\s+72px\s*;/, 'phone');
    expect(phone).not.toMatch(/safe-area-inset-bottom/);
    expectRule(phone, '\\.app-shell--auth', /height\s*:\s*100dvh/, 'phone');
    expectRule(phone, '\\.app-shell--auth', /overflow-y\s*:\s*auto/, 'phone');
    expectRule(phone, '\\.app-topbar', /margin\s*:\s*0\s+-8px/, 'phone');
    expectRule(phone, '\\.app-shell--auth \\.auth-layout', /min-height\s*:\s*100dvh/, 'phone');
    expectRule(phone, '\\.app-sidebar-host', /position\s*:\s*fixed/, 'phone');
    expectRule(phone, '\\.app-sidebar-host', /bottom\s*:\s*0/, 'phone');
    expectRule(phone, '\\.app-sidebar-host', /z-index\s*:\s*1030/, 'phone');
    expectRule(phone, '\\.app-sidebar-host', /flex-direction\s*:\s*row/, 'phone');
    expectRule(phone, '\\.app-sidebar-host', /padding\s*:\s*0\.25rem\s*;/, 'phone');
    expectRule(phone, '\\.app-nav-link', /min-height\s*:\s*48px/, 'phone');
    expectRule(phone, '\\.app-nav-link', /padding\s*:\s*0\.35rem\s+0\.25rem/, 'phone');
    expectRule(phone, '\\.app-nav-link', /gap\s*:\s*0/, 'phone');
    expectRule(phone, '\\.app-nav-label', /display\s*:\s*none/, 'phone');
    expectRule(phone, '\\.app-brand', /display\s*:\s*none/, 'phone');
    expectRule(phone, '\\.app-col-select', /display\s*:\s*none/, 'phone');
    expectRule(phone, '\\.app-row-menu-toggle', /position\s*:\s*absolute/, 'phone');
    expectRule(phone, '\\.app-row-menu-toggle', /width\s*:\s*1px/, 'phone');
    expectRule(phone, '\\.app-row-menu-toggle', /height\s*:\s*1px/, 'phone');
    expectRule(phone, '\\.app-row-menu-toggle', /clip\s*:\s*rect\(0 0 0 0\)/, 'phone');
    expectRule(phone, '\\.app-row-menu-toggle:focus-visible', /position\s*:\s*static/, 'phone');
    expectRule(phone, '\\.app-row-menu-toggle:focus-visible', /width\s*:\s*44px/, 'phone');
    expectRule(phone, '\\.app-row-menu-toggle:focus-visible', /height\s*:\s*44px/, 'phone');
    expectRule(phone, '\\.report-chart--tall', /height\s*:\s*220px/, 'phone');
    expectRule(phone, '\\.report-chart--doughnut', /height\s*:\s*180px/, 'phone');
    expectRule(phone, '#toast-container', /bottom\s*:\s*64px\s*!important\s*;/, 'phone');
    expectRule(phone, '\\.modal-fullscreen-sm-down', /max-width\s*:\s*none\s*!important/, 'phone');
    expectRule(phone, '\\.modal-fullscreen-sm-down \\.modal-footer', /padding\s*:\s*0\.75rem\s+1rem\s+1rem\s*;/, 'phone');
  });

  test('narrow (<=1000px) compact grid cards replace the data-label label/value system and style every list table', () => {
    const css = readFileSync(CSS_PATH, 'utf8');
    const narrowBlocks = mediaBlocks(css).filter(
      (block) => /max-width:\s*1000px/.test(block.condition) && !/min-width/.test(block.condition)
    );
    expect(narrowBlocks.length).toBeGreaterThan(0);
    const narrow = narrowBlocks.map((block) => block.body).join('\n');

    expect(narrow).toMatch(
      /\.app-stack-table,\s*\.app-stack-table tbody,\s*\.app-stack-table tr,\s*\.app-stack-table td\s*\{[^}]*display\s*:\s*block/
    );
    expectRule(narrow, '\\.app-stack-table thead', /display\s*:\s*none/, 'narrow');
    expectRule(narrow, '\\.app-stack-table tbody tr', /display\s*:\s*grid/, 'narrow');
    expectRule(narrow, '\\.app-stack-table tbody tr', /border\s*:\s*1px\s+solid\s+var\(--buu-border\)/, 'narrow');
    expectRule(narrow, '\\.app-stack-table tbody tr', /padding\s*:\s*0\.65rem\s+0\.75rem/, 'narrow');
    expectRule(narrow, '\\.app-stack-table tbody td::before', /content\s*:\s*none/, 'narrow');
    expect(narrow).not.toMatch(/\.app-stack-table tbody td::before\s*\{[^}]*attr\(data-label\)/);
    expectRule(
      narrow,
      '\\.app-stack-table tbody tr\\.app-row-selected,\\s*\\.app-stack-table tbody tr\\.app-row-selected:hover',
      /border-color\s*:\s*var\(--buu-accent\)/,
      'narrow'
    );
    expectRule(
      narrow,
      '\\.app-stack-table tbody tr\\.app-row-selected,\\s*\\.app-stack-table tbody tr\\.app-row-selected:hover',
      /background-color\s*:\s*var\(--buu-accent-soft\)/,
      'narrow'
    );
    expectRule(narrow, '\\.app-stack-table tbody td\\.app-col-select', /display\s*:\s*none/, 'narrow');
    expectRule(narrow, '\\.app-stack-table tbody tr\\[data-transaction-id\\]', /grid-template-areas/, 'narrow');
    expectRule(narrow, '\\.app-stack-table tbody tr\\[data-tag-id\\]', /grid-template-areas/, 'narrow');
    expectRule(narrow, '\\.app-stack-table tbody tr\\[data-rule-id\\]', /grid-template-areas/, 'narrow');
    expectRule(narrow, '\\.app-stack-table tbody tr\\[data-redaction-rule-id\\]', /grid-template-areas/, 'narrow');
    expectRule(narrow, '\\.app-stack-table tbody tr\\[data-session-id\\]', /grid-template-areas/, 'narrow');
    expectRule(narrow, '\\.app-stack-table tbody tr\\[data-passkey-id\\]', /grid-template-areas/, 'narrow');
    expectRule(narrow, '\\.app-month-rows-table th\\[scope="row"\\]', /text-align\s*:\s*left/, 'narrow');
    expectRule(narrow, '\\.app-topbar', /position\s*:\s*sticky/, 'narrow');
    expectRule(narrow, '\\.app-topbar', /top\s*:\s*0/, 'narrow');
  });

  test('1001-1499.98px icon-only row buttons have 44px targets and visually hidden labels', () => {
    const css = readFileSync(CSS_PATH, 'utf8');
    const iconBlocks = mediaBlocks(css).filter(
      (block) =>
        /max-width:\s*1499\.98px/.test(block.condition) &&
        /min-width:\s*1001px/.test(block.condition)
    );
    expect(iconBlocks.length).toBeGreaterThan(0);
    const body = iconBlocks.map((block) => block.body).join('\n');
    expectRule(body, '\\.app-row-menu \\.btn', /min-width\s*:\s*44px/, 'icon');
    expectRule(body, '\\.app-row-menu \\.btn', /min-height\s*:\s*44px/, 'icon');
    expectRule(body, '\\.app-row-menu \\.app-action-icon', /display\s*:\s*inline-block/, 'icon');
    expectRule(body, '\\.app-row-menu \\.app-action-label', /position\s*:\s*absolute/, 'icon');
    expectRule(body, '\\.app-row-menu \\.app-action-label', /clip\s*:\s*rect\(0 0 0 0\)/, 'icon');
  });

  test('account-menu footer rules are base, sidebar footer rules are gone and rail width is unchanged', () => {
    const css = readFileSync(CSS_PATH, 'utf8');

    expect(css).not.toMatch(/\.app-sidebar-host\s*>\s*\.app-footer-links/);

    const item = blockRule(css, '\\.app-account-footer-item');
    expect(item).toBeTruthy();
    expect(item).toMatch(/margin-top\s*:\s*0\.25rem/);
    expect(item).toMatch(/padding-top\s*:\s*0\.25rem/);
    expect(item).toMatch(/border-top\s*:\s*1px\s+solid\s+var\(--buu-border\)/);

    const group = blockRule(css, '\\.app-account-footer-item #nav-footer-links');
    expect(group).toBeTruthy();
    expect(group).toMatch(/margin\s*:\s*0/);
    expect(group).toMatch(/align-self\s*:\s*auto/);
    expect(group).toMatch(/justify-content\s*:\s*flex-start/);
    expect(group).toMatch(/padding\s*:\s*0\.15rem\s+0\.35rem/);

    const icons = blockRule(
      css,
      '\\.app-account-footer-item \\.app-footer-icon,\\s*\\.app-account-footer-item \\.app-source-link'
    );
    expect(icons).toBeTruthy();
    expect(icons).toMatch(/width\s*:\s*44px/);
    expect(icons).toMatch(/height\s*:\s*44px/);

    // Base (all-widths) placement: the rules must exist outside any @media block.
    const topLevel = css.replace(/@media\b[^{]*\{(?:[^{}]|\{[^{}]*\})*\}/g, '');
    expect(blockRule(topLevel, '\\.app-account-footer-item')).toBeTruthy();
    expect(blockRule(topLevel, '\\.app-account-footer-item #nav-footer-links')).toBeTruthy();
    expect(blockRule(topLevel, '\\.app-account-footer-item \\.app-footer-icon,\\s*\\.app-account-footer-item \\.app-source-link')).toBeTruthy();

    expect(css).toMatch(/--buu-rail-width\s*:\s*64px\s*;/);
  });

  test('popup menu items override button-group border/background and row selection highlight/cursor rules exist', () => {
    const css = readFileSync(CSS_PATH, 'utf8');
    const narrowBlocks = mediaBlocks(css).filter(
      (block) => /max-width:\s*1000px/.test(block.condition) && !/min-width/.test(block.condition)
    );
    const narrow = narrowBlocks.map((block) => block.body).join('\n');
    const item = blockRule(narrow, '\\.app-row-menu-list \\.btn');
    expect(item).toBeTruthy();
    expect(item).toMatch(/border\s*:\s*0/);
    expect(item).toMatch(/background\s*:\s*transparent/);

    expectRule(css, '\\.app-selectable-table tbody tr\\[data-transaction-id\\]', /cursor\s*:\s*pointer/, 'base');
    expectRule(css, '\\.app-stack-table tbody tr\\.app-row-selected > td', /background-color\s*:\s*var\(--buu-accent-soft\)\s*!important/, 'base');
    expectRule(css, '\\.app-cell-sub', /display\s*:\s*none/, 'base');
  });
});

describe('038 months templates', () => {
  test('month-table has only expense/income/net metrics and month-rows has four columns with no Count', () => {
    const table = read('templates/partials/month-table.hbs');
    expect(
      Array.from(table.matchAll(/<tr data-metric="([^"]+)">/g), (match) => match[1])
    ).toEqual(['expense', 'income', 'net']);
    expect(
      Array.from(table.matchAll(/<th scope="row">([^<]+)<\/th>/g), (match) => match[1].trim())
    ).toEqual(['Expenses', 'Income', 'Net']);
    expect(table).not.toMatch(/\bCount\b/i);
    expect(table).not.toContain('transactionCount');

    const rows = read('templates/partials/month-rows.hbs');
    const head = /<thead>([\s\S]*?)<\/thead>/.exec(rows);
    expect(head).toBeTruthy();
    const headerCells = Array.from(head[1].matchAll(/<th[^>]*>([\s\S]*?)<\/th>/g));
    expect(headerCells).toHaveLength(4);
    expect(headerCells.map((cell) => cell[1].trim())).toEqual(['Month', 'Expenses', 'Income', 'Net']);
    expect(headerCells.slice(1).every((cell) => /class="[^"]*text-end/.test(cell[0]))).toBe(true);
    expect(rows).not.toMatch(/\bCount\b/i);
    expect(rows).not.toContain('transactionCount');

    const monthRows = Array.from(rows.matchAll(/<tr data-month-row[\s\S]*?<\/tr>/g), (match) => match[0]);
    expect(monthRows.length).toBeGreaterThan(0);
    // Each month row renders one month th and exactly three td display cells.
    const templateRow = monthRows[monthRows.length - 1];
    expect(templateRow.match(/<th /g)).toHaveLength(1);
    expect(templateRow.match(/<td /g)).toHaveLength(3);
  });
});

describe('038 modal templates', () => {
  test('every .modal-dialog carries modal-fullscreen-sm-down and modal-dialog-scrollable and keeps wide modal regex', () => {
    const templates = walk(path.join(CLIENT, 'templates'), '.hbs');
    let checked = 0;
    for (const file of templates) {
      const source = readFileSync(file, 'utf8');
      if (!source.includes('modal-dialog')) continue;
      const dialogs = Array.from(source.matchAll(/<div class="modal-dialog([^"]*)"/g));
      expect(dialogs.length, file + ' dialog count').toBeGreaterThan(0);
      for (const match of dialogs) {
        const classes = match[1].trim().split(/\s+/).filter(Boolean);
        expect(classes, file + ' fullscreen').toContain('modal-fullscreen-sm-down');
        expect(classes, file + ' scrollable').toContain('modal-dialog-scrollable');
        checked++;
      }
    }
    expect(checked).toBeGreaterThanOrEqual(25);
    for (const rel of ['about-modal.hbs', 'whats-new-modal.hbs']) {
      const source = read(`templates/${rel}`);
      expect(source).toMatch(/class="modal-dialog[^"]*app-modal-wide[^"]*"/);
    }
    const withWide = templates.filter((file) =>
      readFileSync(file, 'utf8').includes('app-modal-wide')
    );
    expect(withWide.map((file) => path.basename(file)).sort()).toEqual([
      'about-modal.hbs',
      'backup-import-modal.hbs',
      'whats-new-modal.hbs',
    ]);
  });
});

describe('038 shell templates and footer links', () => {
  test('footer links live only in the account dropdown and shell-layout.js is gone', () => {
    const nav = read('templates/partials/app-nav.hbs');
    expect(nav).not.toContain('footer-links');
    expect(nav).not.toContain('nav-source-link');
    expect(nav).toContain('aria-label="{{label}}"');
    expect(nav).toContain('title="{{label}}"');
    expect(nav).toContain('class="app-nav-label"');

    const topbar = read('templates/partials/app-topbar.hbs');
    const menu = /<ul class="dropdown-menu dropdown-menu-end">([\s\S]*?)<\/ul>/.exec(topbar);
    expect(menu).toBeTruthy();
    const menuBody = menu[1].trim();
    expect(menuBody).toMatch(
      /<li><button[^>]*id="nav-settings-link"[^>]*>Settings<\/button><\/li>\s*<li><button[^>]*id="logout-button"[^>]*>Log out<\/button><\/li>\s*<li class="app-account-footer-item">\{\{>\s*footer-links\s+prefix="nav"\s+sourceId="nav-source-link"\}\}<\/li>$/
    );
    expect(existsSync(path.join(CLIENT, 'js/components/shell-layout.js'))).toBe(false);
    const router = read('js/router.js');
    expect(router).not.toContain('shell-layout');
    expect(router).not.toContain('shellLayout');
    expect(router).toContain('hbs!templates/partials/footer-links');
  });
});

describe('038 list templates — compact cards, cell classes and row action menus', () => {
  test('transactions list and monthly transactions partial carry cell classes and selectable table only on the list', () => {
    for (const rel of ['templates/partials/transactions-table-card.hbs', 'templates/partials/transactions-table.hbs']) {
      const block = extractTableBlock(read(rel), null);
      const opening = /<table[^>]*>/.exec(block)[0];
      expect(classListOf(opening), rel + ' class').toContain('app-stack-table');
      if (rel === 'templates/partials/transactions-table-card.hbs') {
        expect(classListOf(opening), rel + ' selectable').toContain('app-selectable-table');
      } else {
        expect(classListOf(opening), rel + ' selectable').not.toContain('app-selectable-table');
      }
      for (const cls of ['app-cell-date', 'app-cell-title', 'app-cell-amount', 'app-cell-tags']) {
        expect(block, rel + ' ' + cls).toContain(cls);
      }
      expect(dataLabels(block), rel + ' labels').toEqual(['Date', 'Title', 'Amount', 'Tags', '']);
      expectRowMenu(block, ['Edit', 'Edit tags', 'Delete'], 'Transaction actions');
    }
    const monthly = extractTableBlock(read('templates/partials/transactions-table.hbs'), null);
    expect(classListOf(/<table[^>]*>/.exec(monthly)[0])).not.toContain('app-selectable-table');
  });

  test('tags, rules and redaction templates carry compact classes, stats subline and row menus', () => {
    const tags = extractTableBlock(read('templates/tags-list.hbs'), null);
    expect(classListOf(/<table[^>]*>/.exec(tags)[0])).toContain('app-stack-table');
    expect(dataLabels(tags)).toEqual(['Name', 'Transactions', 'Rules', '']);
    expect(tags).toContain('app-col-color');
    expect(tags.match(/app-cell-count/g)).toHaveLength(2);
    expect(tags).toContain('app-cell-name');
    expect(tags).toContain('<td class="app-cell-sub">{{this.statsLabel}}</td>');
    expect(tags).toContain('colspan="5"');
    expectRowMenu(tags, ['Edit', 'Merge into\u2026', 'Delete'], 'Tag actions');

    const rules = extractTableBlock(read('templates/rules-list.hbs'), 'rules-table');
    expect(classListOf(/<table[^>]*>/.exec(rules)[0])).toContain('app-stack-table');
    expect(dataLabels(rules)).toEqual(['Tag', 'Match', 'Pattern', 'Enabled', '']);
    for (const cls of ['app-cell-tag', 'app-cell-match', 'app-cell-pattern', 'app-cell-enabled']) {
      expect(rules).toContain(cls);
    }
    expectRowMenu(rules, ['Move up', 'Move down', 'Edit', 'Delete'], 'Rule actions');

    const redaction = extractTableBlock(read('templates/privacy.hbs'), 'redaction-rules-table');
    expect(classListOf(/<table[^>]*>/.exec(redaction)[0])).toContain('app-stack-table');
    expect(dataLabels(redaction)).toEqual(['Match', 'Pattern', 'Replacement', '']);
    for (const cls of ['app-cell-match', 'app-cell-pattern', 'app-cell-replacement']) {
      expect(redaction).toContain(cls);
    }
    expectRowMenu(redaction, ['Move up', 'Move down', 'Edit', 'Delete'], 'Redaction rule actions');
  });

  test('settings sessions and passkeys tables carry compact classes, friendly labels and row menus', () => {
    const settings = read('templates/settings.hbs');
    const sessions = extractTableBlock(settings, 'sessions-table');
    expect(classListOf(/<table[^>]*>/.exec(sessions)[0])).toContain('app-stack-table');
    expect(dataLabels(sessions)).toEqual(['Browser', 'Signed in', 'Last active', '']);
    for (const cls of ['app-cell-session-browser', 'app-cell-signed-in', 'app-cell-last-active']) {
      expect(sessions).toContain(cls);
    }
    expect(sessions).toContain(
      'data-session-user-agent title="{{this.userAgent}}"'
    );
    expect(sessions).toContain('aria-label="Session details: {{this.browserLabel}}">{{this.browserLabel}}</button>');
    expect(sessions).toContain('id="current-session-badge"');
    expectRowMenu(sessions, ['Sign out'], 'Session actions');
    expect(sessions).not.toContain('forget-device');

    const devices = extractTableBlock(settings, 'trusted-devices-table');
    expect(classListOf(/<table[^>]*>/.exec(devices)[0])).toContain('app-stack-table');
    expect(dataLabels(devices)).toEqual(['Browser', 'Added', 'Last seen', '']);
    for (const cls of ['app-cell-device-browser', 'app-cell-device-added', 'app-cell-device-last-seen']) {
      expect(devices).toContain(cls);
    }
    expect(devices).toContain('data-device-user-agent title="{{this.userAgent}}"');
    expect(devices).toContain('id="current-device-badge"');
    expectRowMenu(devices, ['Forget device'], 'Device actions');
    expect(devices).toContain('data-action="forget-device"');
    expect(devices).toContain('data-device-id="{{this.id}}"');

    const passkeys = extractTableBlock(settings, 'passkeys-table');
    expect(classListOf(/<table[^>]*>/.exec(passkeys)[0])).toContain('app-stack-table');
    expect(dataLabels(passkeys)).toEqual(['Name', 'Added', 'Last used', '']);
    for (const cls of ['app-cell-passkey-name', 'app-cell-passkey-added', 'app-cell-passkey-used']) {
      expect(passkeys).toContain(cls);
    }
    expectRowMenu(passkeys, ['Remove'], 'Passkey actions');
  });

  test('empty-state rows have no data-label and import preview stays scrollable without app-stack-table', () => {
    for (const rel of [
      'templates/partials/transactions-table-card.hbs',
      'templates/tags-list.hbs',
      'templates/rules-list.hbs',
      'templates/privacy.hbs',
      'templates/settings.hbs',
    ]) {
      const source = read(rel);
      for (const match of source.matchAll(/<td colspan="\d+"[^>]*>/g)) {
        expect(match[0], rel + ' empty cell').not.toContain('data-label');
      }
    }
    const preview = read('templates/import-step-preview.hbs');
    expect(preview).toContain('preview-table');
    expect(preview).not.toContain('app-stack-table');
  });

  test('every row menu toggle uses dropdown without data-bs-display=static', () => {
    const files = [
      'templates/partials/transactions-table-card.hbs',
      'templates/partials/transactions-table.hbs',
      'templates/tags-list.hbs',
      'templates/rules-list.hbs',
      'templates/privacy.hbs',
      'templates/settings.hbs',
    ];
    for (const rel of files) {
      const source = read(rel);
      expect(source, rel).not.toContain('data-bs-display="static"');
      const toggles = Array.from(
        source.matchAll(/<button[^>]*app-row-menu-toggle[^>]*>/g),
        (match) => match[0]
      );
      expect(toggles.length, rel + ' toggles').toBeGreaterThan(0);
      for (const toggle of toggles) {
        expect(toggle).toContain('data-bs-toggle="dropdown"');
        expect(toggle).toContain('aria-expanded="false"');
        expect(toggle).toMatch(/aria-label="[^"]+ actions"/);
        expect(toggle).toContain('title="Actions"');
      }
    }
  });
});

describe('038 views and browser-label utility', () => {
  test('tags view source builds the statsLabel singular/plural format', () => {
    const tagsJs = read('js/views/tags.js');
    expect(tagsJs).toContain('statsLabel:');
    expect(tagsJs).toContain("' transaction'");
    expect(tagsJs).toContain("' transactions'");
    expect(tagsJs).toContain("' rule'");
    expect(tagsJs).toContain("' rules'");
  });

  test('util/browser-label maps browsers and operating systems, handles fallbacks and truncation', () => {
    const loader = createAmdLoader({
      jsDir: path.join(CLIENT, 'js'),
      templatesDir: path.join(CLIENT, 'templates'),
      handlebars: { compile() { throw new Error('templates not needed'); } },
    });
    const { browserLabel } = loader.load('util/browser-label');

    expect(
      browserLabel(
        'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Mobile Safari/537.36'
      )
    ).toBe('Chrome on Android');
    expect(
      browserLabel('Mozilla/5.0 (X11; Linux x86_64; rv:133.0) Gecko/20100101 Firefox/133.0')
    ).toBe('Firefox on Linux');
    expect(
      browserLabel(
        'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36 Edg/130.0.0.0'
      )
    ).toBe('Edge on Windows');
    expect(
      browserLabel(
        'Mozilla/5.0 (Macintosh; Intel Mac OS X 14_0) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Safari/605.1.15'
      )
    ).toBe('Safari on macOS');
    expect(
      browserLabel(
        'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1'
      )
    ).toBe('Safari on iOS');
    expect(
      browserLabel(
        'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/130.0.0.0 Mobile/15E148 Safari/604.1'
      )
    ).toBe('Chrome on iOS');
    expect(
      browserLabel(
        'Mozilla/5.0 (Linux; Android 14; SM-S918B) AppleWebKit/537.36 (KHTML, like Gecko) SamsungBrowser/25.0 Chrome/129.0.0.0 Mobile Safari/537.36'
      )
    ).toBe('Samsung Internet on Android');
    expect(browserLabel('')).toBe('Unknown browser');
    expect(browserLabel()).toBe('Unknown browser');
    expect(browserLabel('Mozilla/5.0 Other Browser')).toBe('Mozilla/5.0 Other Browser');
    expect(browserLabel('x'.repeat(70))).toBe('x'.repeat(47) + '\u2026');
    expect(browserLabel('x'.repeat(48))).toBe('x'.repeat(48));
  });
});

describe('038 report chart wrappers', () => {
  test('yearly and monthly report chart wrappers use height classes and no inline height', () => {
    for (const rel of ['templates/reports-yearly.hbs', 'templates/reports-monthly.hbs']) {
      const source = read(rel);
      const tags = Array.from(source.matchAll(/<div class="report-chart[^"]*"[^>]*>/g), (match) => match[0]);
      expect(tags.length, rel + ' chart wrappers').toBeGreaterThanOrEqual(2);
      for (const tag of tags) {
        const classes = classListOf(tag);
        expect(
          classes.includes('report-chart--tall') || classes.includes('report-chart--doughnut'),
          rel + ' chart height class: ' + tag
        ).toBe(true);
        expect(tag, rel + ' inline height').not.toMatch(/style="[^"]*height/);
      }
      expect(source).toContain('report-chart--tall');
      expect(source).toContain('report-chart--doughnut');
      expect(source).not.toMatch(/style="height:\s*\d+px"/);
    }
    const reportsJs = read('js/views/reports.js');
    expect(reportsJs).not.toContain('style="height: 220px"');
    expect(reportsJs).toContain("'<div class=\"report-chart report-chart--doughnut\" role=\"img\" aria-label=\"'");
    expect(reportsJs).toContain('longLabel:');
    expect(reportsJs).toContain("'#months-table-host'");
  });
});

describe('039 breakpoints, popup mode, hover and compact labels', () => {
  function narrowCss() {
    const css = readFileSync(CSS_PATH, 'utf8');
    const blocks = mediaBlocks(css).filter(
      (block) => /max-width:\s*1000px/.test(block.condition) && !/min-width/.test(block.condition)
    );
    return blocks.map((block) => block.body).join('\n');
  }

  function phoneCss() {
    const css = readFileSync(CSS_PATH, 'utf8');
    const blocks = mediaBlocks(css).filter(
      (block) => /max-width:\s*575\.98px/.test(block.condition) && !/min-width/.test(block.condition)
    );
    return blocks.map((block) => block.body).join('\n');
  }

  test('rail rules apply at <=1499.98px and desktop base keeps text row buttons', () => {
    const css = readFileSync(CSS_PATH, 'utf8');
    const railBlocks = mediaBlocks(css).filter(
      (block) => /max-width:\s*1499\.98px/.test(block.condition) && !/min-width/.test(block.condition)
    );
    expect(railBlocks.length).toBeGreaterThan(0);
    const rail = railBlocks.map((block) => block.body).join('\n');
    expectRule(rail, '\\.app-sidebar-host', /flex\s*:\s*0\s+0\s+var\(--buu-rail-width\)/, 'rail');
    expectRule(rail, '\\.app-sidebar-host', /width\s*:\s*var\(--buu-rail-width\)/, 'rail');
    expectRule(rail, '\\.app-sidebar-host', /padding\s*:\s*0\.75rem\s+0\.35rem/, 'rail');
    expectRule(rail, '\\.app-sidebar-host', /overflow-y\s*:\s*auto/, 'rail');
    expectRule(rail, '\\.app-brand-name,\\s*\\.app-nav-label', /display\s*:\s*none/, 'rail');
    expectRule(rail, '\\.app-nav-link', /width\s*:\s*44px/, 'rail');
    expectRule(rail, '\\.app-nav-link', /height\s*:\s*44px/, 'rail');

    const narrowFirst = mediaBlocks(css).filter(
      (block) => /max-width:\s*1000px/.test(block.condition) && !/min-width/.test(block.condition)
    );
    // Layout-only narrow rules remain at <=1000px.
    const narrow = narrowFirst.map((block) => block.body).join('\n');
    expectRule(narrow, '\\.app-shell', /padding\s*:\s*8px/, 'narrow layout');
    expect(css).not.toContain('.app-user-email');

    const topLevel = css.replace(/@media\b[^{]*\{(?:[^{}]|\{[^{}]*\})*\}/g, '');
    expectRule(topLevel, '\\.app-row-menu \\.app-action-icon', /display\s*:\s*none/, 'desktop base');
    expect(blockRule(topLevel, '\\.app-row-menu \\.app-action-label')).toBeNull();
    expectRule(css, '\\.app-sidebar-host', /flex\s*:\s*0\s+0\s+var\(--buu-sidebar-width\)/, 'base');
  });

  test('popup rules live at <=1000px and phones visually hide the toggle with focus reveal', () => {
    const narrow = narrowCss();
    expectRule(narrow, '\\.app-row-menu-toggle', /display\s*:\s*inline-flex/, 'popup toggle');
    expectRule(narrow, '\\.app-row-menu-toggle', /min-width\s*:\s*44px/, 'popup toggle');
    expectRule(narrow, '\\.app-row-menu-toggle', /min-height\s*:\s*44px/, 'popup toggle');
    expectRule(narrow, '\\.app-row-menu \\.app-row-menu-list', /display\s*:\s*none/, 'popup list');
    expectRule(narrow, '\\.app-row-menu \\.app-row-menu-list', /position\s*:\s*absolute/, 'popup list');
    expectRule(narrow, '\\.app-row-menu \\.app-row-menu-list', /box-shadow\s*:\s*var\(--buu-shadow-pop\)/, 'popup list');
    expectRule(narrow, '\\.app-row-menu \\.app-row-menu-list', /z-index\s*:\s*1040/, 'popup list');
    expectRule(narrow, '\\.app-row-menu \\.app-row-menu-list\\.show', /display\s*:\s*block/, 'popup show');
    expectRule(narrow, '\\.app-row-menu-list \\.btn-group', /flex-direction\s*:\s*column/, 'popup group');
    expectRule(narrow, '\\.app-row-menu-list \\.btn', /border\s*:\s*0/, 'popup item');
    expectRule(narrow, '\\.app-row-menu-list \\.app-action-icon', /display\s*:\s*inline-block/, 'popup icon');
    expectRule(narrow, '\\.app-row-menu-list \\.app-action-label', /position\s*:\s*static/, 'popup label');
    expectRule(narrow, '\\.app-row-menu-list \\.app-action-label', /white-space\s*:\s*normal/, 'popup label');

    const css = readFileSync(CSS_PATH, 'utf8');
    const phone = mediaBlocks(css)
      .filter((block) => /max-width:\s*575\.98px/.test(block.condition) && !/min-width/.test(block.condition))
      .map((block) => block.body)
      .join('\n');
    expectRule(phone, '\\.app-row-menu-toggle', /clip\s*:\s*rect\(0 0 0 0\)/, 'phone toggle');
    expectRule(phone, '\\.app-row-menu-toggle', /width\s*:\s*1px/, 'phone toggle');
    expectRule(phone, '\\.app-row-menu-toggle', /height\s*:\s*1px/, 'phone toggle');
    expect(phone).toMatch(/\.app-row-menu-toggle\s*\{[^}]*position\s*:\s*absolute/);
    expectRule(phone, '\\.app-row-menu-toggle:focus-visible', /position\s*:\s*static/, 'phone focus');
    expectRule(phone, '\\.app-row-menu-toggle:focus-visible', /width\s*:\s*44px/, 'phone focus');
    expectRule(phone, '\\.app-row-menu-toggle:focus-visible', /height\s*:\s*44px/, 'phone focus');
    // Toggle keeps inline-flex at phone width and popup list is not redefined there.
    expectRule(narrow, '\\.app-row-menu-toggle', /display\s*:\s*inline-flex/, 'phone display');
    expect(blockRule(phone, '\\.app-row-menu \\.app-row-menu-list')).toBeNull();
  });

  test('stack-table wrappers carry app-stack-responsive and overflow is visible at <=1000px', () => {
    const css = readFileSync(CSS_PATH, 'utf8');
    expectRule(narrowCss(), '\\.app-stack-responsive', /overflow\s*:\s*visible/, 'stack responsive');
    const wrappers = [
      ['templates/partials/transactions-table-card.hbs', 1],
      ['templates/partials/transactions-table.hbs', 1],
      ['templates/tags-list.hbs', 1],
      ['templates/rules-list.hbs', 1],
      ['templates/privacy.hbs', 1],
      ['templates/settings.hbs', 3],
    ];
    let count = 0;
    for (const [rel, expected] of wrappers) {
      const source = read(rel);
      const matches = Array.from(
        source.matchAll(/<div class="table-responsive app-stack-responsive">/g)
      );
      expect(matches.length, rel + ' stack responsive wrappers').toBe(expected);
      count += matches.length;
    }
    expect(count).toBe(8);
  });

  test('stacked-card hover is neutral on the card, selected wins and empty rows never highlight', () => {
    const narrow = narrowCss();
    expectRule(narrow, '\\.app-stack-table\\.table-hover > tbody > tr:hover', /background-color\s*:\s*var\(--buu-surface-hover\)/, 'hover card');
    expectRule(narrow, '\\.app-stack-table\\.table-hover > tbody > tr:hover > td', /background-color\s*:\s*transparent\s*!important/, 'hover cells');
    const selected = blockRule(
      narrow,
      '\\.app-stack-table tbody tr\\.app-row-selected,\\s*\\.app-stack-table tbody tr\\.app-row-selected:hover'
    );
    expect(selected).toBeTruthy();
    expect(selected).toMatch(/border-color\s*:\s*var\(--buu-accent\)/);
    expect(selected).toMatch(/background-color\s*:\s*var\(--buu-accent-soft\)/);
    expectRule(narrow, '\\.app-stack-table tbody tr\\.app-row-selected > td', /background-color\s*:\s*transparent\s*!important/, 'selected cells');
    expectRule(narrow, '\\.app-stack-table tbody tr:has\\(> td\\[colspan\\]\\):hover', /background-color\s*:\s*transparent/, 'empty hover');
    expect(narrow).not.toMatch(/tr:hover > \*\s*\{/);
    const css = readFileSync(CSS_PATH, 'utf8');
    expectRule(css, '\\.app-stack-table tbody tr\\.app-row-selected > td', /background-color\s*:\s*var\(--buu-accent-soft\)\s*!important/, 'desktop selected');
  });

  test('rules and redaction compact cards have labels, new grids and hide the whole Enabled cell', () => {
    const narrow = narrowCss();
    for (const [selector, label] of [
      ['\\.app-stack-table tbody tr\\[data-rule-id\\] \\.app-cell-tag::before', 'Tag'],
      ['\\.app-stack-table tbody tr\\[data-rule-id\\] \\.app-cell-match::before', 'Match'],
      ['\\.app-stack-table tbody tr\\[data-rule-id\\] \\.app-cell-pattern::before', 'Pattern'],
      ['\\.app-stack-table tbody tr\\[data-redaction-rule-id\\] \\.app-cell-match::before', 'Match'],
      ['\\.app-stack-table tbody tr\\[data-redaction-rule-id\\] \\.app-cell-pattern::before', 'Pattern'],
      ['\\.app-stack-table tbody tr\\[data-redaction-rule-id\\] \\.app-cell-replacement::before', 'Replacement'],
    ]) {
      // All label rules share the attr(data-label) declaration in one grouped rule.
      expect(narrow, label + ' label selector ' + selector).toMatch(new RegExp(selector));
    }
    expect(narrow).not.toMatch(/\.app-cell-enabled::before/);
    expect(narrow).toMatch(/content\s*:\s*attr\(data-label\)\s*": "/);
    expect(narrow).toMatch(/text-transform\s*:\s*uppercase/);
    expect(narrow).toMatch(/color\s*:\s*var\(--buu-muted\)/);

    expectRule(narrow, '\\.app-stack-table tbody tr\\[data-rule-id\\]', /grid-template-areas/, 'rule grid');
    expect(narrow).toMatch(
      /\.app-stack-table tbody tr\[data-rule-id\]\s*\{[^}]*grid-template-columns\s*:\s*minmax\(0,\s*1fr\)\s+44px[^}]*"tag actions"\s*"match actions"\s*"pattern actions"/
    );
    expectRule(narrow, '\\.app-stack-table tbody tr\\[data-rule-id\\] \\.app-cell-enabled', /display\s*:\s*none/, 'rule enabled cell');
    expect(narrow).not.toMatch(/\.app-cell-enabled \.form-check/);
    expect(narrow).not.toContain('.app-cell-state');

    expectRule(narrow, '\\.app-stack-table tbody tr\\[data-redaction-rule-id\\]', /grid-template-areas/, 'redaction grid');
    expect(narrow).toMatch(
      /\.app-stack-table tbody tr\[data-redaction-rule-id\]\s*\{[^}]*grid-template-columns\s*:\s*minmax\(0,\s*1fr\)\s+44px[^}]*"match actions"\s*"pattern actions"\s*"replacement actions"/
    );
    expect(narrow).not.toMatch(/\.app-cell-replacement::before\s*\{[^}]*\\2192/);

    const css = readFileSync(CSS_PATH, 'utf8');
    expect(css).not.toContain('.app-cell-state');
    expect(css).not.toContain('.app-cell-enabled::before');
  });

  test('phone month rows use short labels and nowrap/tabular CSS', () => {
    const rows = read('templates/partials/month-rows.hbs');
    expect(rows).toContain('aria-label="{{this.ariaLabel}}">{{this.shortLabel}}</button>');
    expect(rows).not.toContain('{{this.longLabel}}');
    const narrow = narrowCss();
    expectRule(narrow, '\\.app-month-rows-table th\\[scope="row"\\]', /white-space\s*:\s*nowrap/, 'month cell');
    expectRule(narrow, '\\.app-month-rows-table th\\[scope="row"\\]', /overflow-wrap\s*:\s*normal/, 'month cell');
    expectRule(narrow, '\\.app-month-rows-table td', /font-variant-numeric\s*:\s*tabular-nums/, 'month numbers');
  });

  test('row-actions depends on viewport, exports HOLD_MS and binds hold/contextmenu/suppression', () => {
    const source = read('js/components/row-actions.js');
    expect(source).toContain("define(['../util/viewport', 'bootstrap']");
    expect(source).toContain('var HOLD_MS = 500;');
    expect(source).toContain("'pointerdown'");
    expect(source).toContain("'pointermove'");
    expect(source).toContain("'pointerup'");
    expect(source).toContain("'pointercancel'");
    expect(source).toContain("'contextmenu'");
    expect(source).toContain('viewport.isNarrow()');
    expect(source).toContain('bootstrap.Dropdown.getOrCreateInstance(toggle).show()');
    expect(source).toContain("querySelectorAll('.app-row-menu-list.show')");
    expect(source).toContain('stopPropagation()');
    expect(source).toContain('preventDefault()');
    expect(source).toContain('function open(menu, opts)');
    expect(source).toContain('opts.fromHold');
    expect(source).toContain('function blurToggle(toggle)');
    expect(source).toContain('toggle.blur()');
    expect(source).toContain('open(menu, { fromHold: true })');
    expect(source).toMatch(/setTimeout\(function \(\) \{\s*blurToggle\(toggle\);/);
    const loader = createAmdLoader({
      jsDir: path.join(CLIENT, 'js'),
      templatesDir: path.join(CLIENT, 'templates'),
      handlebars: { compile() { throw new Error('templates not needed'); } },
      values: { bootstrap: {} },
    });
    const mod = loader.load('components/row-actions');
    expect(mod.HOLD_MS).toBe(500);
    expect(typeof mod.wire).toBe('function');
  });

  test('rules view and template have no enabledLabel/app-cell-state and keep the desktop switch', () => {
    const rulesJs = read('js/views/rules.js');
    expect(rulesJs).not.toContain('enabledLabel');
    expect(rulesJs).not.toContain("rule.enabled ? 'Yes' : 'No'");
    const rulesTpl = read('templates/rules-list.hbs');
    expect(rulesTpl).not.toContain('app-cell-state');
    expect(rulesTpl).not.toContain('enabledLabel');
    const enabledCell = /<td class="app-cell-enabled"[^>]*>([\s\S]*?)<\/td>/.exec(rulesTpl);
    expect(enabledCell).toBeTruthy();
    expect(enabledCell[1]).toContain('class="form-check form-switch"');
    expect(enabledCell[1]).toContain('data-action="toggle"');
  });

  test('util/viewport still uses matchMedia queries for phone and narrow breakpoints', () => {
    const viewport = read('js/util/viewport.js');
    expect(viewport).toContain('window.matchMedia');
    expect(viewport).toContain("'(max-width: 575.98px)'");
    expect(viewport).toContain("'(max-width: 1000px)'");
    expect(viewport).not.toContain('767.98px');
    const code = viewport.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '');
    expect(code).not.toContain('innerWidth');
  });

  test('stacked cells reset box-shadow on hover and the table-sm padding override exists at <=1000px', () => {
    const narrow = narrowCss();
    expectRule(
      narrow,
      '\\.app-stack-table tbody td,\\s*\\.app-stack-table tbody tr:hover > td',
      /box-shadow\s*:\s*none\s*!important/,
      'stacked cell box-shadow'
    );
    expectRule(
      narrow,
      '\\.app-stack-table\\.table-sm > tbody > tr > td',
      /padding\s*:\s*0/,
      'table-sm padding'
    );
  });

  test('popup menu items have strong hover/focus styles at <=1000px', () => {
    const narrow = narrowCss();
    const item = blockRule(
      narrow,
      '\\.app-row-menu-list \\.btn-group > \\.btn:hover,\\s*\\.app-row-menu-list \\.btn-group > \\.btn:focus-visible'
    );
    expect(item).toBeTruthy();
    expect(item).toMatch(/background-color\s*:\s*var\(--buu-accent-soft\)/);
    expect(item).toMatch(/color\s*:\s*var\(--buu-accent-strong\)/);
    const danger = blockRule(
      narrow,
      '\\.app-row-menu-list \\.btn-group > \\.btn-outline-danger:hover,\\s*\\.app-row-menu-list \\.btn-group > \\.btn-outline-danger:focus-visible'
    );
    expect(danger).toBeTruthy();
    expect(danger).toMatch(/background-color\s*:\s*var\(--buu-danger-soft\)/);
    const active = blockRule(narrow, '\\.app-row-menu-list \\.btn-group > \\.btn:active');
    expect(active).toBeTruthy();
    expect(active).toMatch(/background-color\s*:\s*var\(--buu-accent-soft-2\)/);
  });

  test('phone stacked cards position the actions cell absolutely and drop the actions grid column', () => {
    const phone = phoneCss();
    expectRule(phone, '\\.app-stack-table tbody tr', /position\s*:\s*relative/, 'phone row');
    const actions = blockRule(phone, '\\.app-stack-table tbody td\\.app-col-actions');
    expect(actions).toBeTruthy();
    expect(actions).toMatch(/position\s*:\s*absolute/);
    expect(actions).toMatch(/top\s*:\s*0\.5rem/);
    expect(actions).toMatch(/right\s*:\s*0\.5rem/);
    expect(actions).toMatch(/width\s*:\s*auto/);

    expect(phone).toMatch(
      /\.app-stack-table tbody tr\[data-transaction-id\]\s*\{[^}]*grid-template-columns\s*:\s*minmax\(0,\s*1fr\)\s+auto[^}]*"title amount"\s*"date date"\s*"tags tags"/
    );
    expectRule(
      phone,
      '\\.app-stack-table tbody tr\\[data-transaction-id\\] \\.app-cell-amount',
      /justify-self\s*:\s*end/,
      'phone amount'
    );
    expect(phone).toMatch(
      /\.app-stack-table tbody tr\[data-tag-id\]\s*\{[^}]*grid-template-columns\s*:\s*auto\s+minmax\(0,\s*1fr\)[^}]*"color name"\s*"color sub"/
    );
    expect(phone).toMatch(
      /\.app-stack-table tbody tr\[data-rule-id\]\s*\{[^}]*grid-template-columns\s*:\s*minmax\(0,\s*1fr\)[^}]*"tag"\s*"match"\s*"pattern"/
    );
    expect(phone).toMatch(
      /\.app-stack-table tbody tr\[data-redaction-rule-id\]\s*\{[^}]*grid-template-columns\s*:\s*minmax\(0,\s*1fr\)[^}]*"match"\s*"pattern"\s*"replacement"/
    );
    expect(phone).toMatch(
      /\.app-stack-table tbody tr\[data-session-id\]\s*\{[^}]*grid-template-columns\s*:\s*minmax\(0,\s*1fr\)[^}]*"browser"\s*"signed"\s*"active"/
    );
    expect(phone).toMatch(
      /\.app-stack-table tbody tr\[data-passkey-id\]\s*\{[^}]*grid-template-columns\s*:\s*minmax\(0,\s*1fr\)[^}]*"name"\s*"added"\s*"used"/
    );
    for (const sel of ['data-tag-id', 'data-rule-id', 'data-redaction-rule-id', 'data-session-id', 'data-passkey-id']) {
      const pattern = new RegExp(
        '\\.app-stack-table tbody tr\\[' + sel + '\\]\\s*\\{[^}]*grid-template-areas\\s*:\\s*"[^"]*"\\s*"[^"]*"(?:\\s*"[^"]*")?;'
      );
      expect(phone, sel + ' phone grid').toMatch(pattern);
    }
    // Phone grids contain no actions area anywhere.
    const phoneGrids = Array.from(phone.matchAll(/grid-template-areas\s*:\s*([^;]+);/g), (m) => m[1]);
    expect(phoneGrids.length).toBeGreaterThan(0);
    for (const areas of phoneGrids) {
      expect(areas).not.toContain('actions');
    }
  });
});

describe('046 settings sections layout', () => {
  test('side sub-nav at wide widths and horizontal pill tabs at <=1000px use tokens only', () => {
    const css = readFileSync(CSS_PATH, 'utf8');
    expectRule(
      css,
      '\\.app-settings-layout',
      /display\s*:\s*grid/,
      'settings layout'
    );
    expectRule(
      css,
      '\\.app-settings-layout',
      /grid-template-columns\s*:\s*200px minmax\(0,\s*1fr\)/,
      'settings layout'
    );
    expectRule(css, '\\.app-settings-subnav', /position\s*:\s*sticky/, 'settings subnav');
    expectRule(css, '\\.app-settings-nav-list', /flex-direction\s*:\s*column/, 'settings nav list');
    expectRule(
      css,
      '\\.app-settings-nav-link',
      /border-radius\s*:\s*var\(--buu-radius-control\)/,
      'settings nav link'
    );
    expectRule(
      css,
      '\\.app-settings-nav-link\\.active',
      /background\s*:\s*var\(--buu-accent-soft\)/,
      'settings nav active'
    );
    expectRule(
      css,
      '\\.app-settings-nav-link\\.active',
      /color\s*:\s*var\(--buu-accent-strong\)/,
      'settings nav active'
    );
    expectRule(
      css,
      '\\.app-settings-section\\[hidden\\]',
      /display\s*:\s*none\s*!important/,
      'settings hidden section'
    );
    expectRule(
      css,
      '\\.app-readonly-field',
      /background\s*:\s*var\(--buu-surface-subtle\)/,
      'readonly field'
    );

    const narrow = mediaBlocks(css)
      .filter(
        (block) => /max-width:\s*1000px/.test(block.condition) && !/min-width/.test(block.condition)
      )
      .map((block) => block.body)
      .join('\n');
    expectRule(
      narrow,
      '\\.app-settings-layout',
      /grid-template-columns\s*:\s*minmax\(0,\s*1fr\)/,
      'narrow settings layout'
    );
    expectRule(narrow, '\\.app-settings-subnav', /position\s*:\s*static/, 'narrow subnav');
    expectRule(
      narrow,
      '\\.app-settings-nav-list',
      /flex-direction\s*:\s*row/,
      'narrow settings nav list'
    );
    expectRule(
      narrow,
      '\\.app-settings-nav-list',
      /overflow-x\s*:\s*auto/,
      'narrow settings nav list'
    );
    expectRule(
      narrow,
      '\\.app-settings-nav-link',
      /min-height\s*:\s*44px/,
      'narrow settings nav link'
    );
    expectRule(
      narrow,
      '\\.app-settings-section',
      /gap\s*:\s*0\.9rem/,
      'narrow settings section'
    );

    const settingsCss = css.slice(css.indexOf('/* Settings sections (046) */'));
    const layoutPart = settingsCss.slice(0, settingsCss.indexOf('/* Responsive'));
    expect(layoutPart).not.toMatch(/#[0-9a-fA-F]{3,8}\b/);
  });
});
