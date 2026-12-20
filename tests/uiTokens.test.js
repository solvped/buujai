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
    for (const file of files) {
      const source = fs.readFileSync(file, 'utf8');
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
