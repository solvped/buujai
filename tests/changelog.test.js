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
const RELEASE_HEADING_RE = /^## \[(\d+\.\d+\.\d+)\] - (\d{4}-\d{2}-\d{2})$/;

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
  test('root CHANGELOG.md parses, matches package.json.version and obeys the changelog rules', () => {
    expect(pkg.version, 'package.json version must be MAJOR.MINOR.PATCH').toMatch(VERSION_RE);

    expect(raw.startsWith('# Changelog\n'), 'CHANGELOG.md must start with "# Changelog"').toBe(true);
    expect(raw, 'CHANGELOG.md must contain its intro sentence').toContain(
      'All notable user-visible changes to Buujai are recorded here, newest first.'
    );

    const parsed = release.parseChangelog(raw);
    expect(parsed, 'CHANGELOG.md must parse with util/release').not.toBeNull();
    expect(Array.isArray(parsed.releases), 'parsed releases must be an array').toBe(true);
    expect(parsed.releases.length, 'CHANGELOG.md must contain at least one release').toBeGreaterThan(0);
    expect(
      parsed.releases[0].version,
      'top CHANGELOG.md version must equal package.json.version'
    ).toBe(pkg.version);

    const lines = raw.replace(/\r\n/g, '\n').split('\n');
    const headingVersions = [];
    for (const line of lines) {
      if (!line.startsWith('## ')) continue;
      const match = RELEASE_HEADING_RE.exec(line);
      expect(match, `invalid release heading: ${line}`).not.toBeNull();
      headingVersions.push(match[1]);
    }
    expect(headingVersions.length, 'CHANGELOG.md must contain release headings').toBeGreaterThan(0);
    for (let i = 1; i < headingVersions.length; i++) {
      expect(
        compareNumeric(headingVersions[i - 1], headingVersions[i]),
        `releases must be strictly descending newest-first: ${headingVersions[i - 1]} before ${headingVersions[i]}`
      ).toBeGreaterThan(0);
    }
    expect(
      headingVersions,
      'release headings must match parsed releases in file order'
    ).toEqual(parsed.releases.map((entry) => entry.version));

    const emptySections = [];
    const bullets = [];
    let inRelease = false;
    let currentSection = null;
    let sectionBullets = 0;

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

    expect(emptySections, 'empty sections must be omitted').toEqual([]);
    expect(bullets.length, 'CHANGELOG.md must contain bullet entries').toBeGreaterThan(0);
    for (const text of bullets) {
      expect(text, `bullet must start with a capital letter: ${text}`).toMatch(/^[A-Z]/);
      expect(text, `bullet must end with a period: ${text}`).toMatch(/\.$/);
      expect(text, `bullet must not contain HTML: ${text}`).not.toMatch(/<\/?[a-z][^>]*>/i);
      expect(text, `bullet must not contain Markdown links: ${text}`).not.toMatch(
        /\[[^\]]+\]\([^)]+\)/
      );
      expect(text, `bullet must not contain Markdown emphasis or code: ${text}`).not.toMatch(
        /[*_`]/
      );
    }

    const seen = new Set();
    for (const entry of parsed.releases) {
      expect(Object.keys(entry).sort(), `release ${entry.version} shape`).toEqual([
        'added',
        'changed',
        'date',
        'fixed',
        'security',
        'version',
      ]);
      expect(entry.version, 'release version format').toMatch(VERSION_RE);
      expect(seen.has(entry.version), `duplicate release version: ${entry.version}`).toBe(false);
      seen.add(entry.version);
      expect(
        isValidDate(entry.date),
        `release ${entry.version} has an invalid date: ${entry.date}`
      ).toBe(true);

      let nonEmpty = 0;
      for (const section of SECTIONS) {
        expect(Array.isArray(entry[section]), `${entry.version} ${section} must be an array`).toBe(
          true
        );
        for (const item of entry[section]) {
          expect(typeof item, `${entry.version} ${section} entry must be a string`).toBe('string');
          expect(
            item.trim().length,
            `${entry.version} ${section} entry must be non-empty`
          ).toBeGreaterThan(0);
        }
        if (entry[section].length > 0) nonEmpty++;
      }
      expect(nonEmpty, `release ${entry.version} must have at least one section`).toBeGreaterThan(0);
    }

    expect(
      existsSync(path.join(ROOT, 'src/client/changelog.json')),
      'src/client/changelog.json must no longer exist'
    ).toBe(false);
    expect(
      existsSync(path.join(ROOT, 'src/client/CHANGELOG.md')),
      'src/client/CHANGELOG.md must no longer exist'
    ).toBe(false);
  });
});
