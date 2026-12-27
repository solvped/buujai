import { describe, expect, test } from 'bun:test';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { createAmdLoader } from './browser/amd.js';

const ROOT = path.resolve(import.meta.dir, '..');
const loader = createAmdLoader({
  jsDir: path.join(ROOT, 'src/client/js'),
  templatesDir: path.join(ROOT, 'src/client/templates'),
  handlebars: { compile() { throw new Error('templates not needed'); } },
});
const release = loader.load('util/release');

const pkg = JSON.parse(readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
const changelogPath = path.join(ROOT, 'CHANGELOG.md');
const raw = readFileSync(changelogPath, 'utf8');

const VERSION_RE = /^\d+\.\d+\.\d+$/;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const SECTIONS = ['added', 'changed', 'fixed', 'security'];
const RELEASE_HEADING_RE = /^## \[(\d+\.\d+\.\d+)\] - (\d{4}-\d{2}-\d{2}) — (.+)$/;

function parseVersion(value) {
  return value.split('.').map(Number);
}

function compareNumeric(a, b) {
  const left = parseVersion(a);
  const right = parseVersion(b);
  for (let i = 0; i < 3; i++) {
    if (left[i] !== right[i]) return left[i] > right[i] ? 1 : -1;
  }
  return 0;
}

function isValidDate(value) {
  if (!DATE_RE.test(value)) return false;
  const [year, month, day] = value.split('-').map(Number);
  const date = new Date(Date.UTC(year, month - 1, day));
  return (
    date.getUTCFullYear() === year &&
    date.getUTCMonth() === month - 1 &&
    date.getUTCDate() === day
  );
}

describe('032 CHANGELOG.md/version guard', () => {
  test('package.json has a valid MAJOR.MINOR.PATCH version', () => {
    expect(pkg.version).toMatch(VERSION_RE);
  });

  test('root CHANGELOG.md parses with util/release and has a title and intro', () => {
    expect(raw.startsWith('# Changelog\n')).toBe(true);
    expect(raw).toContain('All notable user-visible changes to Buujai are recorded here, newest first.');
    const parsed = release.parseChangelog(raw);
    expect(parsed).not.toBeNull();
    expect(Array.isArray(parsed.releases)).toBe(true);
    expect(parsed.releases.length).toBeGreaterThan(0);
  });

  test('top changelog version equals package.json version', () => {
    const parsed = release.parseChangelog(raw);
    expect(parsed.releases[0].version).toBe(pkg.version);
  });

  test('raw release headings are strictly descending newest-first in file order', () => {
    const lines = raw.replace(/\r\n/g, '\n').split('\n');
    const versions = [];
    for (const line of lines) {
      if (!line.startsWith('## ')) continue;
      const match = RELEASE_HEADING_RE.exec(line);
      expect(match, `release heading: ${line}`).not.toBeNull();
      versions.push(match[1]);
    }
    expect(versions.length).toBeGreaterThan(0);
    for (let i = 1; i < versions.length; i++) {
      expect(compareNumeric(versions[i - 1], versions[i])).toBeGreaterThan(0);
    }
    const parsed = release.parseChangelog(raw);
    expect(versions).toEqual(parsed.releases.map((entry) => entry.version));
  });

  test('file omits empty sections and bullets satisfy the authoring style', () => {
    const lines = raw.replace(/\r\n/g, '\n').split('\n');
    const emptySections = [];
    let inRelease = false;
    let currentSection = null;
    let sectionBullets = 0;
    const bullets = [];

    function finishSection() {
      if (currentSection && sectionBullets === 0) emptySections.push(currentSection);
      currentSection = null;
      sectionBullets = 0;
    }

    for (const line of lines) {
      if (line.startsWith('## ')) {
        finishSection();
        inRelease = true;
        continue;
      }
      if (!inRelease) continue;
      if (line.startsWith('### ')) {
        finishSection();
        currentSection = line;
        continue;
      }
      if (line.startsWith('- ')) {
        sectionBullets++;
        bullets.push(line.slice(2).trim());
        continue;
      }
    }
    finishSection();

    expect(emptySections).toEqual([]);
    expect(bullets.length).toBeGreaterThan(0);
    for (const text of bullets) {
      expect(text).toMatch(/^[A-Z]/);
      expect(text).toMatch(/\.$/);
      expect(text).not.toMatch(/<\/?[a-z][^>]*>/i);
      expect(text).not.toMatch(/\[[^\]]+\]\([^)]+\)/);
      expect(text).not.toMatch(/[*_`]/);
    }
  });

  test('normalized entries are valid, unique and have the expected shape', () => {
    const parsed = release.parseChangelog(raw);
    const seen = new Set();
    for (const entry of parsed.releases) {
      expect(Object.keys(entry).sort()).toEqual([
        'added',
        'changed',
        'date',
        'fixed',
        'security',
        'title',
        'version',
      ]);
      expect(entry.version).toMatch(VERSION_RE);
      expect(seen.has(entry.version)).toBe(false);
      seen.add(entry.version);
      expect(typeof entry.date).toBe('string');
      expect(isValidDate(entry.date)).toBe(true);
      expect(typeof entry.title).toBe('string');
      expect(entry.title.trim().length).toBeGreaterThan(0);
      expect(entry.title.length).toBeLessThanOrEqual(80);

      let nonEmpty = 0;
      for (const section of SECTIONS) {
        expect(Array.isArray(entry[section]), `${entry.version} ${section}`).toBe(true);
        for (const item of entry[section]) {
          expect(typeof item).toBe('string');
          expect(item.trim().length).toBeGreaterThan(0);
        }
        if (entry[section].length > 0) nonEmpty++;
      }
      expect(nonEmpty).toBeGreaterThan(0);
    }
  });

  test('old changelog locations no longer exist', () => {
    expect(existsSync(path.join(ROOT, 'src/client/changelog.json'))).toBe(false);
    expect(existsSync(path.join(ROOT, 'src/client/CHANGELOG.md'))).toBe(false);
  });
});
