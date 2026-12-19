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
