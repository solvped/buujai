import { describe, expect, test } from 'bun:test';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createFetchHandler } from '../src/server/index.js';

const ROOT = fileURLToPath(new URL('../', import.meta.url));
const CLIENT = join(ROOT, 'src/client');
const LICENSE_DIR = join(CLIENT, 'licenses');
const MANIFEST_PATH = join(LICENSE_DIR, 'manifest.json');

const pkg = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8'));
const manifest = JSON.parse(readFileSync(MANIFEST_PATH, 'utf8'));
const manifestFiles = manifest.software.map((entry) => entry.licenseFile);

const BROWSER_LICENSE_SOURCES = {
  bootstrap: 'LICENSE',
  'chart.js': 'LICENSE.md',
  handlebars: 'LICENSE',
  'requirejs-text': 'LICENSE',
};

describe('035 license manifest and bundled license files', () => {
  test('manifest parses and every entry has name/role/license/licenseFile and version or appVersion', () => {
    expect(manifest && Array.isArray(manifest.software)).toBe(true);
    expect(manifest.software.length).toBeGreaterThan(0);
    const roles = ['Application', 'Frontend', 'Runtime', 'Storage'];
    let appVersionCount = 0;
    for (const entry of manifest.software) {
      expect(entry && typeof entry === 'object' && !Array.isArray(entry)).toBe(true);
      expect(typeof entry.name).toBe('string');
      expect(entry.name.trim().length).toBeGreaterThan(0);
      expect(roles).toContain(entry.role);
      expect(typeof entry.license).toBe('string');
      expect(entry.license.trim().length).toBeGreaterThan(0);
      expect(typeof entry.licenseFile).toBe('string');
      expect(entry.licenseFile.trim().length).toBeGreaterThan(0);
      const hasVersion = typeof entry.version === 'string' && entry.version.trim().length > 0;
      const hasAppVersion = entry.appVersion === true;
      expect(hasVersion && hasAppVersion).toBe(false);
      if (hasAppVersion) {
        appVersionCount++;
        expect(entry.role).toBe('Application');
        expect(entry.license).toBe('AGPL-3.0-or-later');
        expect(entry.licenseFile).toBe('agpl-3.0-or-later.txt');
      } else if (hasVersion) {
        expect(entry.version).toMatch(/^\d+\.\d+\.\d+$/);
      } else {
        expect(['Runtime', 'Storage']).toContain(entry.role);
      }
    }
    expect(appVersionCount).toBe(1);
    expect(pkg.version).toBeTruthy();
  });

  test('every package.json dependency has an entry with the pinned version and no extra package versions exist', () => {
    const dependencyNames = Object.keys(pkg.dependencies);
    const versionEntries = manifest.software.filter((entry) => entry.version !== undefined);
    expect(versionEntries.length).toBe(dependencyNames.length);
    for (const name of dependencyNames) {
      const entry = manifest.software.find((item) => item.licenseFile === name + '.txt');
      expect(entry, name + ' manifest entry').toBeTruthy();
      expect(entry.version, name + ' version').toBe(pkg.dependencies[name]);
    }
    for (const entry of versionEntries) {
      expect(
        dependencyNames.some((name) => entry.licenseFile === name + '.txt'),
        entry.licenseFile
      ).toBe(true);
    }
  });

  test('every manifest licenseFile exists, is non-empty and is the complete bundled license set', () => {
    for (const file of manifestFiles) {
      const path = join(LICENSE_DIR, file);
      expect(existsSync(path), file + ' exists').toBe(true);
      expect(readFileSync(path).length, file + ' non-empty').toBeGreaterThan(0);
      expect(readFileSync(path, 'utf8').trim().length, file + ' text').toBeGreaterThan(0);
    }
    const actualTxt = readdirSync(LICENSE_DIR)
      .filter((name) => name.endsWith('.txt'))
      .sort();
    expect(actualTxt).toEqual(manifestFiles.slice().sort());
  });

  test('agpl-3.0-or-later.txt is byte-identical to root LICENSE and the canonical docs copy', () => {
    const bundled = readFileSync(join(LICENSE_DIR, 'agpl-3.0-or-later.txt'));
    expect(Buffer.compare(bundled, readFileSync(join(ROOT, 'LICENSE')))).toBe(0);
    expect(
      Buffer.compare(bundled, readFileSync(join(ROOT, 'docs/licenses/AGPL-3.0-or-later.txt')))
    ).toBe(0);
  });

  test('browser library license files are byte-identical to the installed package license files', () => {
    for (const [name, upstreamFile] of Object.entries(BROWSER_LICENSE_SOURCES)) {
      const bundled = readFileSync(join(LICENSE_DIR, name + '.txt'));
      const upstream = readFileSync(join(ROOT, 'node_modules', name, upstreamFile));
      expect(Buffer.compare(bundled, upstream), name).toBe(0);
    }
    // requirejs@2.3.8 ships no LICENSE file in node_modules; bundle the
    // canonical upstream MIT license text and check the MIT declaration.
    const requirejsPkg = JSON.parse(
      readFileSync(join(ROOT, 'node_modules/requirejs/package.json'), 'utf8')
    );
    expect(requirejsPkg.license).toBe('MIT');
    const requirejsText = readFileSync(join(LICENSE_DIR, 'requirejs.txt'), 'utf8');
    expect(requirejsText).toContain('Copyright jQuery Foundation and other contributors');
    expect(requirejsText).toContain('Permission is hereby granted');
    expect(requirejsText).toContain('THE SOFTWARE IS PROVIDED "AS IS"');
  });

  test('bun.txt and sqlite.txt contain their expected license/public-domain text', () => {
    const bun = readFileSync(join(LICENSE_DIR, 'bun.txt'), 'utf8');
    expect(bun).toMatch(/MIT License/i);
    expect(bun).toMatch(/Copyright \(c\)/);
    expect(bun).toContain('Permission is hereby granted');
    expect(bun).toContain('THE SOFTWARE IS PROVIDED "AS IS"');

    const sqlite = readFileSync(join(LICENSE_DIR, 'sqlite.txt'), 'utf8');
    expect(sqlite).toMatch(/Public Domain/i);
    expect(sqlite).toMatch(/The author disclaims copyright/i);
    expect(sqlite).toContain('May you do good and not evil.');
  });

  test('the What\'s new icon is the megaphone glyph, not the old speaker path', () => {
    const icons = readFileSync(join(CLIENT, 'js/util/icons.js'), 'utf8');
    expect(icons).toContain('<symbol id="icon-whats-new" viewBox="0 0 24 24"');
    expect(icons).toContain('m3 11 18-5v12L3 14v-3z');
    expect(icons).toContain('M11.6 16.8a3 3 0 1 1-5.8-1.6');
    expect(icons).not.toContain('M4 10v4a1');
  });

  test('only What\'s new, About and backup import modal templates use app-modal-wide and CSS widens them responsively', () => {
    const templatesDir = join(CLIENT, 'templates');
    const allTemplates = [];
    const walkTemplates = (dir) => {
      for (const entry of readdirSync(dir, { withFileTypes: true })) {
        const full = join(dir, entry.name);
        if (entry.isDirectory()) walkTemplates(full);
        else if (entry.name.endsWith('.hbs')) allTemplates.push(full);
      }
    };
    walkTemplates(templatesDir);
    const withWide = allTemplates.filter((file) =>
      readFileSync(file, 'utf8').includes('app-modal-wide')
    );
    expect(withWide.map((file) => file.slice(templatesDir.length + 1)).sort()).toEqual([
      'about-modal.hbs',
      'backup-import-modal.hbs',
      'whats-new-modal.hbs',
    ]);
    for (const rel of ['about-modal.hbs', 'backup-import-modal.hbs', 'whats-new-modal.hbs']) {
      const source = readFileSync(join(templatesDir, rel), 'utf8');
      expect(source).toMatch(/class="modal-dialog[^"]*app-modal-wide[^"]*"/);
    }

    const css = readFileSync(join(CLIENT, 'css/app.css'), 'utf8');
    const base = /\.app-modal-wide\s*\{([^}]*)\}/.exec(css);
    expect(base).toBeTruthy();
    expect(base[1]).toMatch(/max-width\s*:\s*min\(920px,\s*calc\(100vw - 2rem\)\)/);
    const media = /@media\s*\(min-width:\s*1400px\)\s*\{[\s\S]*?\.app-modal-wide\s*\{([^}]*)\}/.exec(css);
    expect(media).toBeTruthy();
    expect(media[1]).toMatch(/max-width\s*:\s*min\(1120px,\s*calc\(100vw - 8rem\)\)/);
  });

  test('root CHANGELOG.md exists and old src/client/CHANGELOG.md is removed; Dockerfile/.dockerignore include it', () => {
    expect(existsSync(join(ROOT, 'CHANGELOG.md'))).toBe(true);
    expect(existsSync(join(CLIENT, 'CHANGELOG.md'))).toBe(false);
    const dockerfile = readFileSync(join(ROOT, 'Dockerfile'), 'utf8');
    expect(dockerfile).toMatch(/^COPY package\.json \.\/$/m);
    expect(dockerfile).toMatch(/^COPY CHANGELOG\.md \.\/$/m);
    expect(dockerfile.indexOf('COPY CHANGELOG.md ./')).toBeGreaterThan(
      dockerfile.indexOf('COPY package.json ./')
    );
    expect(dockerfile.indexOf('COPY CHANGELOG.md ./')).toBeLessThan(
      dockerfile.indexOf('COPY src ./src')
    );
    const ignoreLines = readFileSync(join(ROOT, '.dockerignore'), 'utf8')
      .split(/\r?\n/)
      .map((line) => line.trim());
    expect(ignoreLines).not.toContain('CHANGELOG.md');
    expect(ignoreLines).not.toContain('/CHANGELOG.md');
  });

  test('every licenseFile is served at /licenses/<file> with 200 text/plain, no-cache and disk content; unknown is 404', async () => {
    const handle = createFetchHandler(null);
    const get = (path) => handle(new Request('http://localhost' + path));
    for (const file of manifestFiles) {
      const res = await get('/licenses/' + file);
      expect(res.status, file).toBe(200);
      expect(res.headers.get('content-type'), file).toMatch(/^text\/plain/);
      expect(res.headers.get('cache-control'), file).toBe('no-cache');
      expect(await res.text(), file).toBe(readFileSync(join(LICENSE_DIR, file), 'utf8'));
    }
    const missing = await get('/licenses/nope.txt');
    expect(missing.status).toBe(404);
    const traversal = await get('/licenses/%2e%2e%2fpackage.json');
    expect(traversal.status).toBe(404);
  });
});
