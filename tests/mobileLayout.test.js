import { describe, expect, test } from 'bun:test';
import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';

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
  expect(block).toContain('data-bs-display="static"');
  expect(block).toContain('aria-label="' + expectedAriaLabel + '"');
  expect(actionLabels(block)).toEqual(expectedLabels);
}

describe('036 CSS breakpoints and shell', () => {
  test('phone block defines bottom bar, shell padding, visible labels, hidden brand, row menu, stacked cards, charts, toast and fullscreen modal rules', () => {
    const css = readFileSync(CSS_PATH, 'utf8');
    const phoneBlocks = mediaBlocks(css).filter(
      (block) => /max-width:\s*575\.98px/.test(block.condition) && !/min-width/.test(block.condition)
    );
    expect(phoneBlocks.length).toBeGreaterThan(0);
    const phone = phoneBlocks.map((block) => block.body).join('\n');

    expectRule(phone, '\\.app-shell', /padding\s*:\s*8px\s+8px\s+calc\(72px\s*\+\s*env\(safe-area-inset-bottom\)\)/, 'phone');
    expectRule(phone, '\\.app-sidebar-host', /position\s*:\s*fixed/, 'phone');
    expectRule(phone, '\\.app-sidebar-host', /top\s*:\s*auto/, 'phone');
    expectRule(phone, '\\.app-sidebar-host', /left\s*:\s*0/, 'phone');
    expectRule(phone, '\\.app-sidebar-host', /right\s*:\s*0/, 'phone');
    expectRule(phone, '\\.app-sidebar-host', /bottom\s*:\s*0/, 'phone');
    expectRule(phone, '\\.app-sidebar-host', /width\s*:\s*100%/, 'phone');
    expectRule(phone, '\\.app-sidebar-host', /z-index\s*:\s*1030/, 'phone');
    expectRule(phone, '\\.app-sidebar-host', /flex-direction\s*:\s*row/, 'phone');
    expectRule(phone, '\\.app-sidebar-host', /padding\s*:[^;]*env\(safe-area-inset-bottom\)/, 'phone');
    expectRule(phone, '\\.app-sidebar-host', /box-shadow\s*:\s*0\s+-2px\s+12px\s+rgba\(16,\s*24,\s*40,\s*0\.08\)/, 'phone');
    expectRule(phone, '\\.app-nav-label', /display\s*:\s*block/, 'phone');
    expectRule(phone, '\\.app-brand', /display\s*:\s*none/, 'phone');
    expectRule(phone, '\\.app-row-menu-toggle', /display\s*:\s*inline-flex/, 'phone');
    expectRule(phone, '\\.app-row-menu-toggle', /min-width\s*:\s*44px/, 'phone');
    expectRule(phone, '\\.app-row-menu-toggle', /min-height\s*:\s*44px/, 'phone');
    expectRule(phone, '\\.app-row-menu \\.app-row-menu-list', /display\s*:\s*none/, 'phone');
    expectRule(phone, '\\.app-row-menu \\.app-row-menu-list\\.show', /display\s*:\s*block/, 'phone');
    expectRule(phone, '\\.app-stack-table tbody tr', /border\s*:\s*1px\s+solid\s+var\(--buu-border\)/, 'phone');
    expectRule(phone, '\\.app-stack-table thead', /display\s*:\s*none/, 'phone');
    expectRule(phone, '\\.app-stack-table tbody td', /display\s*:\s*flex/, 'phone');
    expectRule(phone, '\\.report-chart--tall', /height\s*:\s*220px/, 'phone');
    expectRule(phone, '\\.report-chart--doughnut', /height\s*:\s*180px/, 'phone');
    expectRule(phone, '#toast-container', /bottom\s*:\s*calc\(64px\s*\+\s*env\(safe-area-inset-bottom\)\)/, 'phone');
    expectRule(phone, '\\.modal-fullscreen-sm-down', /max-width\s*:\s*none\s*!important/, 'phone');
  });

  test('narrow (<=767.98px) rules cover stacked cards, month rows, sticky topbar and statically shown row menus', () => {
    const css = readFileSync(CSS_PATH, 'utf8');
    const narrowBlocks = mediaBlocks(css).filter(
      (block) => /max-width:\s*767\.98px/.test(block.condition) && !/min-width/.test(block.condition)
    );
    expect(narrowBlocks.length).toBeGreaterThan(0);
    const narrow = narrowBlocks.map((block) => block.body).join('\n');

    expectRule(narrow, '\\.app-stack-table thead', /display\s*:\s*none/, 'narrow');
    expectRule(narrow, '\\.app-stack-table tbody tr', /border\s*:\s*1px\s+solid\s+var\(--buu-border\)/, 'narrow');
    expectRule(narrow, '\\.app-stack-table tbody td', /display\s*:\s*flex/, 'narrow');
    expectRule(narrow, '\\.app-stack-table tbody td::before', /content\s*:\s*attr\(data-label\)/, 'narrow');
    expectRule(narrow, '\\.app-month-rows-table th\\[scope="row"\\]', /text-align\s*:\s*left/, 'narrow');
    expectRule(narrow, '\\.app-topbar', /position\s*:\s*sticky/, 'narrow');
    expectRule(narrow, '\\.app-topbar', /top\s*:\s*0/, 'narrow');
    expectRule(narrow, '\\.app-row-menu', /display\s*:\s*inline-block/, 'narrow');
    expectRule(narrow, '\\.app-row-menu \\.app-row-menu-list', /display\s*:\s*block/, 'narrow');
  });

  test('576-991.98px icon-only row buttons have 44px targets and visually hidden labels', () => {
    const css = readFileSync(CSS_PATH, 'utf8');
    const iconBlocks = mediaBlocks(css).filter(
      (block) =>
        /max-width:\s*991\.98px/.test(block.condition) &&
        /min-width:\s*576px/.test(block.condition)
    );
    expect(iconBlocks.length).toBeGreaterThan(0);
    const body = iconBlocks.map((block) => block.body).join('\n');
    expectRule(body, '\\.app-row-menu \\.btn', /min-width\s*:\s*44px/, 'icon');
    expectRule(body, '\\.app-row-menu \\.btn', /min-height\s*:\s*44px/, 'icon');
    expectRule(body, '\\.app-row-menu \\.app-action-icon', /display\s*:\s*inline-block/, 'icon');
    expectRule(body, '\\.app-row-menu \\.app-action-label', /position\s*:\s*absolute/, 'icon');
    expectRule(body, '\\.app-row-menu \\.app-action-label', /clip\s*:\s*rect\(0 0 0 0\)/, 'icon');
  });

  test('existing footer-link CSS blocks and rail width stay intact', () => {
    const css = readFileSync(CSS_PATH, 'utf8');
    const blocks = Array.from(
      css.matchAll(/\.app-sidebar-host\s*>\s*\.app-footer-links,\s*#nav-footer-links\s*\{([^}]*)\}/g),
      (match) => match[1]
    );
    expect(blocks.length).toBe(2);
    expect(blocks[0]).toMatch(/margin-top\s*:\s*auto/);
    expect(blocks[0]).toMatch(/align-self\s*:\s*flex-end/);
    expect(blocks[0]).toMatch(/margin-right\s*:\s*0\.9rem/);
    for (const block of blocks) {
      expect(block).not.toMatch(/align-self\s*:\s*(center|flex-start)/);
      expect(block).not.toMatch(/margin-left\s*:/);
    }
    expect(blocks[blocks.length - 1]).toMatch(/margin-right\s*:\s*0\.35rem/);
    expect(css).toMatch(/--buu-rail-width\s*:\s*64px\s*;/);
  });
});

describe('036 icons', () => {
  test('icons.js defines the new action symbols and keeps existing names with no clip paths', () => {
    const icons = read('js/util/icons.js');
    const required = [
      'edit',
      'trash',
      'arrow-up',
      'arrow-down',
      'more',
      'merge',
      'link-off',
      'tags',
      'logout',
      'privacy',
      'github',
    ];
    const namesMatch = /var ICON_NAMES = \[([\s\S]*?)\];/.exec(icons);
    expect(namesMatch).toBeTruthy();
    for (const name of required) {
      expect(namesMatch[1]).toContain("'" + name + "'");
      expect(icons).toContain('<symbol id="icon-' + name + '"');
    }
    expect(icons).toMatch(/id="icon-arrow-up"[\s\S]*?M6 15l6-6 6 6/);
    expect(icons).toMatch(/id="icon-arrow-down"[\s\S]*?M6 9l6 6 6-6/);
    expect(icons).toMatch(/id="icon-more"[\s\S]*?cx="5"[\s\S]*?cx="12"[\s\S]*?cx="19"/);
    expect(icons).not.toContain('<clipPath');
    expect(icons).not.toContain('clip-path');
  });
});

describe('036 modal templates', () => {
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
      'whats-new-modal.hbs',
    ]);
  });
});

describe('036 list templates — stacked tables and row action menus', () => {
  test('transactions list and monthly transactions partial carry stack classes, labels and row menus', () => {
    for (const rel of ['templates/transactions-list.hbs', 'templates/partials/transactions-table.hbs']) {
      const block = extractTableBlock(read(rel), null);
      const opening = /<table[^>]*>/.exec(block)[0];
      expect(classListOf(opening), rel + ' class').toContain('app-stack-table');
      expect(dataLabels(block), rel + ' labels').toEqual(['Date', 'Title', 'Amount', 'Tags', '']);
      expectRowMenu(block, ['Edit', 'Edit tags', 'Delete'], 'Transaction actions');
    }
  });

  test('tags, rules and redaction list templates carry stack classes, labels and row menus', () => {
    const tags = extractTableBlock(read('templates/tags-list.hbs'), null);
    expect(classListOf(/<table[^>]*>/.exec(tags)[0])).toContain('app-stack-table');
    expect(dataLabels(tags)).toEqual(['Name', 'Transactions', 'Rules', '']);
    expect(tags).toContain('app-col-color');
    expectRowMenu(tags, ['Edit', 'Merge into\u2026', 'Delete'], 'Tag actions');

    const rules = extractTableBlock(read('templates/rules-list.hbs'), 'rules-table');
    expect(classListOf(/<table[^>]*>/.exec(rules)[0])).toContain('app-stack-table');
    expect(dataLabels(rules)).toEqual(['Tag', 'Match', 'Pattern', 'Enabled', '']);
    expectRowMenu(rules, ['Move up', 'Move down', 'Edit', 'Delete'], 'Rule actions');

    const redaction = extractTableBlock(read('templates/privacy.hbs'), 'redaction-rules-table');
    expect(classListOf(/<table[^>]*>/.exec(redaction)[0])).toContain('app-stack-table');
    expect(dataLabels(redaction)).toEqual(['Match', 'Pattern', 'Replacement', '']);
    expectRowMenu(redaction, ['Move up', 'Move down', 'Edit', 'Delete'], 'Redaction rule actions');
  });

  test('settings sessions and passkeys tables carry stack classes, labels and row menus', () => {
    const settings = read('templates/settings.hbs');
    const sessions = extractTableBlock(settings, 'sessions-table');
    expect(classListOf(/<table[^>]*>/.exec(sessions)[0])).toContain('app-stack-table');
    expect(dataLabels(sessions)).toEqual(['Browser', 'Signed in', 'Last active', '']);
    expectRowMenu(sessions, ['Sign out', 'Forget device'], 'Session actions');
    expect(sessions).toContain('id="forget-device-button"');
    expect(sessions).toContain('data-action="forget-device"');

    const passkeys = extractTableBlock(settings, 'passkeys-table');
    expect(classListOf(/<table[^>]*>/.exec(passkeys)[0])).toContain('app-stack-table');
    expect(dataLabels(passkeys)).toEqual(['Name', 'Added', 'Last used', '']);
    expectRowMenu(passkeys, ['Remove'], 'Passkey actions');
  });

  test('import preview stays scrollable without app-stack-table', () => {
    const preview = read('templates/import-step-preview.hbs');
    expect(preview).toContain('preview-table');
    expect(preview).not.toContain('app-stack-table');
  });
});

describe('036 report chart wrappers', () => {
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
