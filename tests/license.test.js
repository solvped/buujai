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

  test('footer-links partial renders What\'s new, About and source link in order inside login, setup and nav', () => {
    const footer = read('src/client/templates/partials/footer-links.hbs');
    expect(footer).toContain('id="{{prefix}}-footer-links"');
    expect(footer).toContain('class="app-footer-links"');
    const whatsNewIndex = footer.indexOf('id="{{prefix}}-whats-new"');
    const aboutIndex = footer.indexOf('id="{{prefix}}-about"');
    const sourceIndex = footer.indexOf('{{> source-link id=sourceId}}');
    expect(whatsNewIndex).toBeGreaterThan(-1);
    expect(aboutIndex).toBeGreaterThan(whatsNewIndex);
    expect(sourceIndex).toBeGreaterThan(aboutIndex);
    expect(footer).toContain('data-footer-action="whats-new"');
    expect(footer).toContain('data-footer-action="about"');
    expect(footer).toContain('aria-label="What\'s new"');
    expect(footer).toContain('title="What\'s new"');
    expect(footer).toContain('aria-label="About Buujai"');
    expect(footer).toContain('title="About Buujai"');
    expect(footer).toContain('href="#icon-whats-new"');
    expect(footer).toContain('href="#icon-info"');
    expect(footer).toMatch(/<button[^>]*id="\{\{prefix\}\}-whats-new"[\s\S]*?<\/button>/);
    expect(footer).toMatch(/<button[^>]*id="\{\{prefix\}\}-about"[\s\S]*?<\/button>/);

    const hero = read('src/client/templates/partials/auth-hero.hbs');
    expect(hero).not.toContain('footer-links');
    expect(hero).not.toContain('source-link');
    expect(hero).not.toContain('#auth-source-link');

    for (const rel of ['src/client/templates/login.hbs', 'src/client/templates/setup.hbs']) {
      const source = read(rel);
      const panel = /<section class="auth-panel">([\s\S]*?)<\/section>/.exec(source);
      expect(panel, rel).toBeTruthy();
      const body = panel[1].trim();
      expect(body, rel).toMatch(
        /\{\{>\s*footer-links\s+prefix="auth"\s+sourceId="auth-source-link"\}\}$/
      );
      expect(body.indexOf('class="auth-card"')).toBeGreaterThan(-1);
      expect(body.lastIndexOf('{{> footer-links')).toBeGreaterThan(body.indexOf('class="auth-card"'));
      expect(body).not.toContain('{{> source-link');
    }

    const nav = read('src/client/templates/partials/app-nav.hbs').trim();
    expect(nav).not.toContain('footer-links');
    expect(nav).not.toContain('{{> source-link');

    const topbar = read('src/client/templates/partials/app-topbar.hbs');
    const menu = /<ul class="dropdown-menu dropdown-menu-end">([\s\S]*?)<\/ul>/.exec(topbar);
    expect(menu).toBeTruthy();
    expect(menu[1].trim()).toMatch(
      /<li><button[^>]*id="nav-settings-link"[^>]*>Settings<\/button><\/li>\s*<li><button[^>]*id="logout-button"[^>]*>Log out<\/button><\/li>\s*<li class="app-account-footer-item">\{\{>\s*footer-links\s+prefix="nav"\s+sourceId="nav-source-link"\}\}<\/li>$/
    );
    expect(topbar).not.toContain('nav-whats-new-version');
  });

  test('icons.js defines the github, info and whats-new sprite symbols and old img SVGs are removed', () => {
    const icons = read('src/client/js/util/icons.js');
    expect(icons).toMatch(/ICON_NAMES\s*=\s*\[[\s\S]*?'info'[\s\S]*?'whats-new'[\s\S]*?'github'[\s\S]*?\]/);
    expect(icons).toContain('<symbol id="icon-github" viewBox="0 0 98 96">');
    expect(icons).toMatch(/SYMBOLS\s*=\s*\{[\s\S]*?github:\s*[\s\S]*?fill="currentColor"/);
    expect(icons).toContain('M41.4395 69.3848C28.8066');
    expect(icons).toContain('<symbol id="icon-info" viewBox="0 0 24 24"');
    expect(icons).toContain('<symbol id="icon-whats-new" viewBox="0 0 24 24"');
    expect(icons).toContain('m3 11 18-5v12L3 14v-3z');
    expect(icons).toContain('M11.6 16.8a3 3 0 1 1-5.8-1.6');
    expect(icons).not.toContain('M4 10v4a1');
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

  test('app.css places footer links in the account menu at all widths and pins auth footer links bottom-right', () => {
    const css = read('src/client/css/app.css');

    const sidebar = rule(css, '\\.app-sidebar-host');
    expect(sidebar).toMatch(/display\s*:\s*flex/);
    expect(sidebar).toMatch(/flex-direction\s*:\s*column/);

    // 038: footer links are in the account dropdown at every width; no sidebar footer rules remain.
    expect(css).not.toMatch(/\.app-sidebar-host\s*>\s*\.app-footer-links/);

    const accountItem = rule(css, '\\.app-account-footer-item');
    expect(accountItem).toMatch(/margin-top\s*:\s*0\.25rem/);
    expect(accountItem).toMatch(/padding-top\s*:\s*0\.25rem/);
    expect(accountItem).toMatch(/border-top\s*:\s*1px\s+solid\s+var\(--buu-border\)/);

    const accountGroup = rule(css, '\\.app-account-footer-item #nav-footer-links');
    expect(accountGroup).toMatch(/margin\s*:\s*0/);
    expect(accountGroup).toMatch(/align-self\s*:\s*auto/);
    expect(accountGroup).toMatch(/justify-content\s*:\s*flex-start/);
    expect(accountGroup).toMatch(/padding\s*:\s*0\.15rem\s+0\.35rem/);

    const accountIcons = rule(
      css,
      '\\.app-account-footer-item \\.app-footer-icon,\\s*\\.app-account-footer-item \\.app-source-link'
    );
    expect(accountIcons).toMatch(/width\s*:\s*44px/);
    expect(accountIcons).toMatch(/height\s*:\s*44px/);

    // Base (all-widths) placement: the account-menu rules live outside any @media block.
    const topLevel = css.replace(/@media\b[^{]*\{(?:[^{}]|\{[^{}]*\})*\}/g, '');
    expect(rule(topLevel, '\\.app-account-footer-item')).toBeTruthy();
    expect(rule(topLevel, '\\.app-account-footer-item #nav-footer-links')).toBeTruthy();

    const panel = rule(css, '\\.auth-panel');
    expect(panel).toMatch(/position\s*:\s*relative/);
    expect(panel).toMatch(/padding-bottom\s*:\s*3\.5rem/);

    const panelGroup = rule(
      css,
      '\\.auth-panel\\s*>\\s*\\.app-footer-links,\\s*#auth-footer-links'
    );
    expect(panelGroup).toMatch(/position\s*:\s*absolute/);
    expect(panelGroup).toMatch(/bottom\s*:\s*1rem/);
    expect(panelGroup).toMatch(/right\s*:\s*1rem/);
    expect(panelGroup).not.toMatch(/left\s*:/);
    expect(panelGroup).not.toMatch(/translateX/);

    const footerGroup = rule(css, '\\.app-footer-links');
    expect(footerGroup).toMatch(/display\s*:\s*flex/);
    expect(footerGroup).toMatch(/gap\s*:\s*0\.15rem/);

    const icon = rule(css, '\\.app-footer-icon,\\s*\\.app-source-link');
    expect(icon).toMatch(/display\s*:\s*inline-flex/);
    expect(icon).toMatch(/align-items\s*:\s*center/);
    expect(icon).toMatch(/justify-content\s*:\s*center/);
    expect(icon).toMatch(/width\s*:\s*36px/);
    expect(icon).toMatch(/height\s*:\s*36px/);
    expect(icon).toMatch(/border\s*:\s*0/);
    expect(icon).toMatch(/border-radius\s*:\s*10px/);
    expect(icon).toMatch(/padding\s*:\s*0/);
    expect(icon).toMatch(/color\s*:\s*var\(--buu-muted\)/);
    expect(icon).toMatch(/background-color\s*:\s*transparent/);

    const hover = rule(
      css,
      '\\.app-footer-icon:hover,\\s*\\.app-footer-icon:focus-visible,\\s*\\.app-source-link:hover,\\s*\\.app-source-link:focus-visible'
    );
    expect(hover).toMatch(/color\s*:\s*var\(--buu-accent-strong\)/);
    expect(hover).toMatch(/background-color\s*:\s*var\(--buu-accent-soft\)/);
    expect(css).not.toMatch(/\.auth-hero\s+\.app-source-link/);
  });

  test('AGENTS.md has a License section with the AGPL-3.0-or-later and account-menu footer source-link convention', () => {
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
    expect(section).toContain('partials/footer-links.hbs');
    expect(section).toContain('src/client/licenses/manifest.json');
    expect(section).toContain('#auth-source-link');
    expect(section).toContain('#nav-source-link');
    expect(section).toContain('icon-only');
    expect(section).toContain('#icon-github');
    expect(section).toContain('.auth-panel');
    expect(section).toContain('account dropdown');
    expect(section).toContain('partials/app-topbar.hbs');
    expect(section).toContain('app-account-footer-item');
    expect(section).toContain('sidebar/rail');
    expect(section).toContain('shell-layout.js');
  });

});
