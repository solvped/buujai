import { describe, expect, test } from 'bun:test';
import fs from 'node:fs';
import path from 'node:path';

const ROOT = path.resolve(import.meta.dir, '..');
const CLIENT = path.join(ROOT, 'src/client');

function read(rel) {
  return fs.readFileSync(path.join(CLIENT, rel), 'utf8');
}

function listTemplates(dir) {
  const out = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) out.push(...listTemplates(full));
    else if (entry.name.endsWith('.hbs')) out.push(full);
  }
  return out;
}

describe('006 UI refresh — design tokens & offline assets', () => {
  test('app.css defines the required --buu-* design tokens', () => {
    const css = read('css/app.css');
    const expected = {
      '--buu-bg': '#f4f5f7',
      '--buu-surface': '#ffffff',
      '--buu-accent': '#f26422',
      '--buu-accent-strong': '#c94812',
      '--buu-radius-card': '20px',
      '--buu-control-height': '2.375rem',
      '--buu-info-soft': '#eaf2ff',
      '--buu-sidebar-width': '248px',
      '--buu-rail-width': '64px',
    };
    for (const [token, value] of Object.entries(expected)) {
      const pattern = new RegExp(token.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '\\s*:\\s*' + value + '\\s*;');
      expect(pattern.test(css)).toBe(true);
    }
  });

  test('007.3 app.css styles .app-pill--dark with the ink background and white text', () => {
    const css = read('css/app.css');
    const match = /\.app-pill--dark\s*\{([^}]*)\}/.exec(css);
    expect(match).toBeTruthy();
    const block = match[1];
    expect(block).toMatch(/background-color\s*:\s*var\(--buu-ink\)/);
    expect(block).toMatch(/border-color\s*:\s*var\(--buu-ink\)/);
    expect(block).toMatch(/color\s*:\s*#fff(?:fff)?\b/i);
  });

  test('007.3 report controls share the unified pill control height contract', () => {
    const css = read('css/app.css');
    expect(css).toMatch(/\.app-filter-select\s*\{[^}]*height\s*:\s*var\(--buu-control-height\)/);
    expect(css).toMatch(/\.app-count-pill\s*\{[^}]*height\s*:\s*var\(--buu-control-height\)/);
    expect(css).toMatch(/\.app-segmented\s*\{[^}]*height\s*:\s*var\(--buu-control-height\)/);
    expect(css).toMatch(/\.app-card-head \.app-pill[^{]*\{[^}]*height\s*:\s*var\(--buu-control-height\)/);
  });

  test('009.3 app.css defines standalone admonition cards with info/warning/danger modifiers', () => {
    const css = read('css/app.css');
    const base = /\.app-admonition\s*\{([^}]*)\}/.exec(css);
    expect(base).toBeTruthy();
    expect(base[1]).toMatch(/border-radius\s*:\s*var\(--buu-radius-card\)/);
    expect(base[1]).toMatch(/padding\s*:\s*1\.25rem\s+1\.5rem/);
    expect(base[1]).toMatch(/box-shadow\s*:\s*var\(--buu-shadow-card\)/);
    const info = /\.app-admonition--info\s*\{([^}]*)\}/.exec(css);
    expect(info).toBeTruthy();
    expect(info[1]).toMatch(/background-color\s*:\s*var\(--buu-info-soft\)/);
    const warning = /\.app-admonition--warning\s*\{([^}]*)\}/.exec(css);
    expect(warning).toBeTruthy();
    expect(warning[1]).toMatch(/background-color\s*:\s*var\(--buu-warning-soft\)/);
    expect(css).toMatch(/\.app-admonition--warning\s+strong\s*\{[^}]*color\s*:\s*var\(--buu-warning\)/);
    const danger = /\.app-admonition--danger\s*\{([^}]*)\}/.exec(css);
    expect(danger).toBeTruthy();
    expect(danger[1]).toMatch(/background-color\s*:\s*var\(--buu-danger-soft\)/);
    expect(css).toMatch(/\.app-admonition--danger\s+strong\s*\{[^}]*color\s*:\s*var\(--buu-danger\)/);
  });

  test('009.4 .app-content defines the shared stacked page gap and mobile gap', () => {
    const css = read('css/app.css');
    const match = /\.app-content\s*\{([^}]*)\}/.exec(css);
    expect(match).toBeTruthy();
    expect(match[1]).toMatch(/display\s*:\s*flex/);
    expect(match[1]).toMatch(/flex-direction\s*:\s*column/);
    expect(match[1]).toMatch(/gap\s*:\s*1\.25rem/);
    expect(css).toMatch(/@media\s*\(max-width:\s*767\.98px\)[\s\S]*?\.app-content\s*\{[^}]*gap\s*:\s*0\.9rem/);
  });

  test('018 hero zero-knowledge title is single-line block with description below', () => {
    const css = read('css/app.css');
    const title = /\.auth-hero-zk-title\s*\{([^}]*)\}/.exec(css);
    expect(title).toBeTruthy();
    expect(title[1]).toMatch(/display\s*:\s*block/);
    expect(title[1]).toMatch(/white-space\s*:\s*nowrap/);
    const body = /\.auth-hero-zk-body\s*\{([^}]*)\}/.exec(css);
    expect(body).toBeTruthy();
    expect(body[1]).toMatch(/min-width\s*:\s*0/);
    const text = /\.auth-hero-zk-text\s*\{([^}]*)\}/.exec(css);
    expect(text).toBeTruthy();
    expect(text[1]).toMatch(/display\s*:\s*block/);
  });

  test('018 date picker CSS uses tokens for selected/today/select/panel with no native blue', () => {
    const css = read('css/app.css');
    const panelHidden = /\.app-date-panel\[hidden\]\s*\{([^}]*)\}/.exec(css);
    expect(panelHidden).toBeTruthy();
    expect(panelHidden[1]).toMatch(/display\s*:\s*none/);
    const selected = /\.app-date-day\.selected\s*\{([^}]*)\}/.exec(css);
    expect(selected).toBeTruthy();
    expect(selected[1]).toMatch(/background-color\s*:\s*var\(--buu-accent\)/);
    expect(selected[1]).toMatch(/color\s*:\s*var\(--buu-on-accent,\s*#ffffff\)/);
    const today = /\.app-date-day\.today\s*\{([^}]*)\}/.exec(css);
    expect(today).toBeTruthy();
    expect(today[1]).toMatch(/background-color\s*:\s*var\(--buu-surface-subtle\)/);
    expect(today[1]).toMatch(/var\(--buu-border-strong\)/);
    const select = /\.app-date-select\s*\{([^}]*)\}/.exec(css);
    expect(select).toBeTruthy();
    expect(select[1]).toMatch(/var\(--buu-surface-subtle\)/);
    expect(select[1]).toMatch(/var\(--buu-ink\)/);
    expect(select[1]).toMatch(/var\(--buu-border\)/);
    expect(select[1]).not.toMatch(/#0d6efd|blue/i);
    expect(css).not.toMatch(/\.app-date-day[^{]*\{[^}]*(#0d6efd|\bblue\b)/i);
  });

  test('no template contains a native date input', () => {
    for (const file of listTemplates(path.join(CLIENT, 'templates'))) {
      const source = fs.readFileSync(file, 'utf8');
      expect(source, path.relative(ROOT, file)).not.toMatch(/<input[^>]+type=["']date["']/i);
    }
  });

  test('012 hero zero-knowledge icon is explicitly constrained (2rem desktop / 1.75rem compact)', () => {
    const css = read('css/app.css');
    const zk = /\.auth-hero-zk\s*\{([^}]*)\}/.exec(css);
    expect(zk).toBeTruthy();
    expect(zk[1]).toMatch(/display\s*:\s*flex/);
    expect(zk[1]).toMatch(/align-items\s*:\s*flex-start/);
    expect(zk[1]).toMatch(/gap\s*:\s*0\.65rem/);
    const icon = /\.auth-hero-zk\s+\.app-icon\s*\{([^}]*)\}/.exec(css);
    expect(icon).toBeTruthy();
    expect(icon[1]).toMatch(/width\s*:\s*2rem\s*;/);
    expect(icon[1]).toMatch(/height\s*:\s*2rem\s*;/);
    const compact = /@media\s*\(max-width:\s*767\.98px\)\s*\{[\s\S]*?\.auth-hero-zk\s+\.app-icon\s*\{([^}]*)\}/.exec(css);
    expect(compact).toBeTruthy();
    expect(compact[1]).toMatch(/width\s*:\s*1\.75rem\s*;/);
    expect(compact[1]).toMatch(/height\s*:\s*1\.75rem\s*;/);
  });

  test('no external http/https stylesheet, script, font, or @import URL exists', () => {
    const files = [
      path.join(CLIENT, 'css/app.css'),
      path.join(CLIENT, 'index.html'),
      ...listTemplates(path.join(CLIENT, 'templates')),
    ];
    const sourceLink = path.join(CLIENT, 'templates/partials/source-link.hbs');
    for (const file of files) {
      const source = fs.readFileSync(file, 'utf8');
      if (file === sourceLink) {
        // 024: the AGPL §13 "Source code" link is a plain navigation anchor —
        // nothing is fetched from it. No resource-loading tags may live here.
        expect(source, path.relative(ROOT, file)).not.toMatch(
          /<(?:link|script|style|img|iframe)\b|\b(?:src|srcset|poster)\s*=|@import\b/i
        );
        for (const match of source.matchAll(/https?:\/\//gi)) {
          const before = source.slice(0, match.index);
          expect(before, path.relative(ROOT, file)).toMatch(/<a\b[^>]*\bhref="$/);
        }
        continue;
      }
      expect(source, path.relative(ROOT, file)).not.toMatch(/https?:\/\//i);
      if (file.endsWith('.css')) {
        expect(source, path.relative(ROOT, file)).not.toMatch(/@import\b/i);
      }
    }
  });

  test('index.html loads app.css after Bootstrap and declares the light theme', () => {
    const html = read('index.html');
    expect(html).toMatch(/<html\s+lang="en"\s+data-bs-theme="light"/);
    const bootstrapIndex = html.indexOf('/vendor/bootstrap.min.css');
    const appIndex = html.indexOf('/css/app.css');
    expect(bootstrapIndex).toBeGreaterThan(-1);
    expect(appIndex).toBeGreaterThan(bootstrapIndex);
  });
});

describe('016 report live updates — tokens, templates & docs', () => {
  test('app.css defines --buu-motion-fast, .app-report-content and reduced-motion-guarded animations', () => {
    const css = read('css/app.css');
    expect(css).toMatch(/--buu-motion-fast\s*:\s*180ms\s*;/);

    const content = /\.app-report-content\s*\{([^}]*)\}/.exec(css);
    expect(content).toBeTruthy();
    expect(content[1]).toMatch(/display\s*:\s*flex/);
    expect(content[1]).toMatch(/flex-direction\s*:\s*column/);
    expect(content[1]).toMatch(/gap\s*:\s*1\.25rem/);
    expect(content[1]).toMatch(/min-width\s*:\s*0/);
    expect(css).toMatch(/@media\s*\(max-width:\s*767\.98px\)[\s\S]*?\.app-report-content\s*\{[^}]*gap\s*:\s*0\.9rem/);

    const pulse = /\.app-value-pulse\s*\{([^}]*)\}/.exec(css);
    expect(pulse).toBeTruthy();
    expect(pulse[1]).toMatch(/animation\s*:\s*app-value-pulse\s+var\(--buu-motion-fast\)\s+ease-out/);
    expect(css).toMatch(/@keyframes\s+app-value-pulse\s*\{[\s\S]*?opacity[\s\S]*?translateY/);

    const enter = /\.app-region-enter\s*\{([^}]*)\}/.exec(css);
    expect(enter).toBeTruthy();
    expect(enter[1]).toMatch(/animation\s*:\s*app-region-enter\s+150ms\s+ease-out/);
    expect(css).toMatch(/@keyframes\s+app-region-enter\s*\{[\s\S]*?opacity\s*:\s*0\.6/);

    expect(css).toMatch(
      /@media\s*\(prefers-reduced-motion:\s*reduce\)[\s\S]*?\.app-value-pulse,\s*\.app-region-enter\s*\{[^}]*animation\s*:\s*none/
    );
  });

  test('report templates wrap totals/content in #reports-content between the filter card and modals', () => {
    for (const file of ['templates/reports-yearly.hbs', 'templates/reports-monthly.hbs']) {
      const src = read(file);
      expect(src).toMatch(
        /<div id="reports-alert"><\/div>\s*\{\{> report-filters\}\}\s*<div id="reports-content" class="app-report-content">[\s\S]*<\/div>\s*<div id="reports-modals"><\/div>/
      );
      const alertIdx = src.indexOf('<div id="reports-alert"></div>');
      const filterIdx = src.indexOf('{{> report-filters}}');
      const contentIdx = src.indexOf('<div id="reports-content" class="app-report-content">');
      const modalsIdx = src.indexOf('<div id="reports-modals"></div>');
      expect(alertIdx).toBeGreaterThanOrEqual(0);
      expect(filterIdx).toBeGreaterThan(alertIdx);
      expect(contentIdx).toBeGreaterThan(filterIdx);
      expect(modalsIdx).toBeGreaterThan(contentIdx);
      // The filter card remains a direct child (no wrapper introduced around it).
      const between = src.slice(alertIdx + '<div id="reports-alert"></div>'.length, filterIdx);
      expect(between.trim()).toBe('');
      expect(src.slice(filterIdx, contentIdx)).not.toContain('<div');
    }
  });

  test('report-filters.hbs exposes the persistent Tags dropdown hooks', () => {
    const src = read('templates/partials/report-filters.hbs');
    expect(src).toMatch(/<button[^>]*id="filter-tags-toggle"[^>]*data-bs-toggle="dropdown"[^>]*data-bs-auto-close="outside"/);
    expect(src).toMatch(/<div[^>]*class="dropdown-menu[^"]*"[^>]*id="filter-tags-menu"/);
    expect(src).toContain('data-tag-id="{{this.id}}"');
    expect(src).toContain('id="filter-untagged"');
    expect(src).toContain('id="clear-filters"');
    expect(src).toContain('id="report-year"');
    expect(src).toContain('id="report-month"');
  });

  test('reports-monthly.hbs wraps the transactions table and pagination in #monthly-transactions-body', () => {
    const src = read('templates/reports-monthly.hbs');
    const match = /<section class="app-card" id="monthly-transactions-card">([\s\S]*?)<\/section>/.exec(src);
    expect(match).toBeTruthy();
    const card = match[1];
    expect(card).toContain('id="monthly-transactions-body"');
    expect((card.match(/id="monthly-transactions-body"/g) || []).length).toBe(1);
    const bodyIdx = card.indexOf('<div id="monthly-transactions-body">');
    expect(bodyIdx).toBeGreaterThan(-1);
    expect(card.indexOf('{{> transactions-table}}')).toBeGreaterThan(bodyIdx);
    expect(card.indexOf('{{> pagination}}')).toBeGreaterThan(bodyIdx);
    expect(card).toContain('app-card-head');
    expect(read('templates/partials/transactions-table.hbs')).toContain('table-responsive');
    expect(read('templates/partials/pagination.hbs')).toContain('data-pagination');
  });

  test('017 app.css defines light + dark tokens, --buu-on-accent and Bootstrap mappings', () => {
    const css = read('css/app.css');
    expect(css).toMatch(/:root\s*\{[\s\S]*--buu-on-accent:\s*#ffffff\s*;/);
    const dark = /\[data-bs-theme="dark"\]\s*\{([\s\S]*?)\n\}/.exec(css);
    expect(dark).toBeTruthy();
    const block = dark[1];
    for (const expected of [
      ['--buu-bg', '#121418'],
      ['--buu-surface', '#1b1e24'],
      ['--buu-surface-subtle', '#232730'],
      ['--buu-surface-hover', '#2b2420'],
      ['--buu-border', '#2c313a'],
      ['--buu-border-strong', '#3a414d'],
      ['--buu-ink', '#f2f4f7'],
      ['--buu-ink-soft', '#c3c9d4'],
      ['--buu-muted', '#8f98a8'],
      ['--buu-accent', '#ff7a45'],
      ['--buu-accent-strong', '#f06a2e'],
      ['--buu-accent-hover', '#ff814f'],
      ['--buu-accent-soft', '#3a2419'],
      ['--buu-accent-soft-2', '#4d2c1c'],
      ['--buu-on-accent', '#16181d'],
    ]) {
      const pattern = new RegExp(expected[0].replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '\\s*:\\s*' + expected[1] + '\\s*;');
      expect(pattern.test(block), expected[0]).toBe(true);
    }
    expect(block).toMatch(/color-scheme\s*:\s*dark/);
    expect(block).toMatch(/--bs-body-bg\s*:\s*var\(--buu-bg\)/);
    expect(block).toMatch(/--bs-body-color\s*:\s*var\(--buu-ink\)/);
  });

  test('017 index.html keeps the light fallback and loads the early theme script before CSS', () => {
    const html = read('index.html');
    const themeScript = read('js/boot-theme.js');
    expect(html).toMatch(/<html\s+lang="en"\s+data-bs-theme="light"/);
    const scriptIndex = html.indexOf('/js/boot-theme.js');
    const bootstrapIndex = html.indexOf('/vendor/bootstrap.min.css');
    const appIndex = html.indexOf('/css/app.css');
    expect(scriptIndex).toBeGreaterThan(-1);
    expect(scriptIndex).toBeLessThan(bootstrapIndex);
    expect(bootstrapIndex).toBeLessThan(appIndex);
    expect(themeScript).toContain('buujai.theme.v1');
    expect(themeScript).toContain('prefers-color-scheme: dark');
  });

  test('docs/style-guide.md and AGENTS.md document live report updates, update(hash) and in-place charts', () => {
    const agents = fs.readFileSync(path.join(ROOT, 'AGENTS.md'), 'utf8');
    const style = fs.readFileSync(path.join(ROOT, 'docs/style-guide.md'), 'utf8');
    expect(agents).toContain('016');
    expect(agents).toMatch(/update\(hash\)/);
    expect(agents).toContain('Report live updates');
    expect(agents).toContain('in-place');
    expect(agents).toContain('data-bs-auto-close="outside"');
    expect(style).toContain('Live report updates (`016`)');
    expect(style).toContain('--buu-motion-fast');
    expect(style).toContain('Update-or-create lifecycle (`016`)');
    expect(style).toContain('#reports-content');
  });
});
