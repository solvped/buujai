import { describe, expect, test } from 'bun:test';
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('../', import.meta.url));
const REPO_URL = 'https://github.com/solvped/buujai';

function read(rel) {
  return readFileSync(join(ROOT, rel), 'utf8');
}

function walk(dir) {
  const out = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) out.push(...walk(full));
    else if (entry.isFile()) out.push(full);
  }
  return out;
}

function rule(css, selectorPattern) {
  const match = new RegExp(selectorPattern + '\\s*\\{([^}]*)\\}').exec(css);
  expect(match, selectorPattern).toBeTruthy();
  return match[1];
}

describe('024 license files', () => {
  test('LICENSE is a byte-identical copy of docs/licenses/AGPL-3.0-or-later.txt', () => {
    const root = readFileSync(join(ROOT, 'LICENSE'));
    const canonical = readFileSync(join(ROOT, 'docs/licenses/AGPL-3.0-or-later.txt'));
    expect(Buffer.compare(root, canonical)).toBe(0);

    const text = root.toString('utf8');
    const lines = text.split(/\r?\n/);
    expect(lines[0]).toBe('GNU AFFERO GENERAL PUBLIC LICENSE');
    expect(lines[1]).toBe('Version 3, 19 November 2007');
    expect(text).toContain('TERMS AND CONDITIONS');
    expect(text).toContain('Remote Network Interaction');
  });

  test('package.json records AGPL-3.0-or-later and stays private', () => {
    const pkg = JSON.parse(read('package.json'));
    expect(pkg.license).toBe('AGPL-3.0-or-later');
    expect(pkg.private).toBe(true);
  });

  test('CONTRIBUTING.md states inbound = outbound licensing with no CLA and links LICENSE', () => {
    const text = read('CONTRIBUTING.md');
    expect(text).toContain('AGPL-3.0-or-later');
    expect(text.toLowerCase()).toContain('same terms');
    expect(text).toContain('inbound = outbound');
    expect(text).toMatch(/no\s+CLA/i);
    expect(text).toMatch(/\]\(LICENSE\)/);
  });

  test('source-link partial is icon-only and the single place the repository URL lives in src/', () => {
    const partial = read('src/client/templates/partials/source-link.hbs');
    expect(partial).toContain('href="' + REPO_URL + '"');
    expect(partial).toContain('target="_blank"');
    expect(partial).toContain('rel="noopener noreferrer"');
    expect(partial).toContain('aria-label="Source code on GitHub"');
    expect(partial).toContain('title="Source code on GitHub"');
    expect(partial).toMatch(/<use\s+href="#icon-github"\s*>\s*<\/use>/);
    expect(partial).toMatch(/<svg[^>]*class="app-icon"[^>]*width="20"[^>]*height="20"/);

    // The anchor has no visible text content — only the SVG mark.
    const visible = partial.replace(/<[^>]*>/g, '').trim();
    expect(visible).toBe('');
    expect(partial).not.toMatch(/>\s*Source code\s*</);

    const partialPath = join(ROOT, 'src/client/templates/partials/source-link.hbs');
    const otherFiles = walk(join(ROOT, 'src')).filter((file) => file !== partialPath);
    expect(otherFiles.length).toBeGreaterThan(0);
    for (const file of otherFiles) {
      if (!statSync(file).isFile()) continue;
      const content = readFileSync(file, 'utf8');
      expect(content.includes(REPO_URL), file).toBe(false);
    }
  });

  test('source link is placed at the bottom of the auth panel and the sidebar nav', () => {
    const hero = read('src/client/templates/partials/auth-hero.hbs');
    expect(hero).not.toContain('source-link');
    expect(hero).not.toContain('#auth-source-link');

    for (const rel of ['src/client/templates/login.hbs', 'src/client/templates/setup.hbs']) {
      const source = read(rel);
      const panel = /<section class="auth-panel">([\s\S]*?)<\/section>/.exec(source);
      expect(panel, rel).toBeTruthy();
      const body = panel[1].trim();
      expect(body, rel).toMatch(/\{\{>\s*source-link id="auth-source-link"\}\}$/);
      // The partial include follows the auth card and is the last child.
      expect(body.indexOf('class="auth-card"')).toBeGreaterThan(-1);
      expect(body.lastIndexOf('{{> source-link')).toBeGreaterThan(body.indexOf('class="auth-card"'));
    }

    const nav = read('src/client/templates/partials/app-nav.hbs').trim();
    expect(nav).toMatch(/<\/nav>\s*\{\{>\s*source-link id="nav-source-link"\}\}$/);
  });

  test('icons.js defines the icon-github sprite symbol and old img SVGs are removed', () => {
    const icons = read('src/client/js/util/icons.js');
    expect(icons).toMatch(/ICON_NAMES\s*=\s*\[[\s\S]*?'github'[\s\S]*?\]/);
    expect(icons).toContain('<symbol id="icon-github" viewBox="0 0 98 96">');
    expect(icons).toMatch(/SYMBOLS\s*=\s*\{[\s\S]*?github:\s*[\s\S]*?fill="currentColor"/);
    expect(icons).toContain('M41.4395 69.3848C28.8066');
    expect(icons).not.toContain('<clipPath');
    expect(icons).not.toContain('clip-path');

    expect(existsSync(join(ROOT, 'src/client/img/github_white.svg'))).toBe(false);
    expect(existsSync(join(ROOT, 'src/client/img/github_black.svg'))).toBe(false);
    expect(existsSync(join(ROOT, 'src/client/img'))).toBe(false);
    const svgs = walk(join(ROOT, 'src')).filter((file) =>
      /github_(?:white|black)\.svg$/i.test(file)
    );
    expect(svgs).toEqual([]);
  });

  test('app.css pins the sidebar link to the bottom-right and right-aligns the auth-panel footer', () => {
    const css = read('src/client/css/app.css');

    const sidebar = rule(css, '\\.app-sidebar-host');
    expect(sidebar).toMatch(/display\s*:\s*flex/);
    expect(sidebar).toMatch(/flex-direction\s*:\s*column/);

    const sidebarLink = rule(css, '\\.app-sidebar-host\\s*>\\s*\\.app-source-link,\\s*#nav-source-link');
    expect(sidebarLink).toMatch(/margin-top\s*:\s*auto/);
    expect(sidebarLink).toMatch(/align-self\s*:\s*flex-end/);
    expect(sidebarLink).toMatch(/margin-right\s*:\s*0\.9rem/);
    expect(sidebarLink).not.toMatch(/margin-left\s*:/);

    const sidebarLinkBlocks = Array.from(
      css.matchAll(
        /\.app-sidebar-host\s*>\s*\.app-source-link,\s*#nav-source-link\s*\{([^}]*)\}/g
      ),
      (match) => match[1]
    );
    expect(sidebarLinkBlocks.length).toBeGreaterThanOrEqual(2);
    for (const block of sidebarLinkBlocks) {
      expect(block).not.toMatch(/align-self\s*:\s*center/);
      expect(block).not.toMatch(/align-self\s*:\s*flex-start/);
      expect(block).not.toMatch(/margin-left\s*:/);
    }
    const railBlock = sidebarLinkBlocks[sidebarLinkBlocks.length - 1];
    expect(railBlock).toMatch(/margin-right\s*:\s*0\.35rem/);

    const panel = rule(css, '\\.auth-panel');
    expect(panel).toMatch(/position\s*:\s*relative/);
    expect(panel).toMatch(/padding-bottom\s*:\s*3\.5rem/);

    const panelLink = rule(css, '\\.auth-panel\\s*>\\s*\\.app-source-link,\\s*#auth-source-link');
    expect(panelLink).toMatch(/position\s*:\s*absolute/);
    expect(panelLink).toMatch(/bottom\s*:\s*1rem/);
    expect(panelLink).toMatch(/right\s*:\s*1rem/);
    expect(panelLink).not.toMatch(/left\s*:/);
    expect(panelLink).not.toMatch(/translateX/);

    const link = rule(css, '\\.app-source-link');
    expect(link).toMatch(/display\s*:\s*inline-flex/);
    expect(link).toMatch(/align-items\s*:\s*center/);
    expect(link).toMatch(/justify-content\s*:\s*center/);
    expect(link).toMatch(/width\s*:\s*36px/);
    expect(link).toMatch(/height\s*:\s*36px/);
    expect(link).toMatch(/border-radius\s*:\s*10px/);
    expect(link).toMatch(/color\s*:\s*var\(--buu-muted\)/);

    expect(css).toMatch(/\.app-source-link:hover[^{]*\{[^}]*var\(--buu-accent-strong\)/);
    expect(css).toMatch(/\.app-source-link:hover[^{]*\{[^}]*var\(--buu-accent-soft\)/);
    expect(css).not.toMatch(/\.auth-hero\s+\.app-source-link/);
  });

  test('AGENTS.md has a License section with the AGPL-3.0-or-later and source-link convention', () => {
    const lines = read('AGENTS.md').split(/\r?\n/);
    const start = lines.findIndex((line) => line.trim() === '## License');
    expect(start).toBeGreaterThan(-1);
    const rest = lines.slice(start + 1);
    const next = rest.findIndex((line) => /^## /.test(line));
    const section = (next === -1 ? rest : rest.slice(0, next)).join('\n');
    expect(section).toContain('AGPL-3.0-or-later');
    expect(section).toContain('LICENSE');
    expect(section).toContain('§13');
    expect(section).toContain('partials/source-link.hbs');
    expect(section).toContain('#auth-source-link');
    expect(section).toContain('#nav-source-link');
    expect(section).toContain('icon-only');
    expect(section).toContain('#icon-github');
    expect(section).toContain('.auth-panel');
    expect(section.toLowerCase()).toContain('sidebar');
  });
});
