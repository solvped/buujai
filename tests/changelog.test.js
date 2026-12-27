import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';

const pkg = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
const changelog = JSON.parse(
  readFileSync(new URL('../src/client/changelog.json', import.meta.url), 'utf8')
);

const VERSION_RE = /^\d+\.\d+\.\d+$/;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const SECTIONS = ['added', 'changed', 'fixed', 'security'];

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

describe('032 changelog/version guard', () => {
  test('package.json has a valid MAJOR.MINOR.PATCH version', () => {
    expect(pkg.version).toMatch(VERSION_RE);
  });

  test('changelog document has releases', () => {
    expect(changelog && Array.isArray(changelog.releases)).toBe(true);
    expect(changelog.releases.length).toBeGreaterThan(0);
  });

  test('top changelog version equals package.json version', () => {
    expect(changelog.releases[0].version).toBe(pkg.version);
  });

  test('entries are valid, have unique strictly descending versions and at least one non-empty section', () => {
    const seen = new Set();
    let previous = null;
    for (const entry of changelog.releases) {
      expect(entry && typeof entry === 'object' && !Array.isArray(entry)).toBe(true);
      expect(entry.version).toMatch(VERSION_RE);
      expect(seen.has(entry.version)).toBe(false);
      seen.add(entry.version);
      if (previous !== null) {
        expect(compareNumeric(previous, entry.version)).toBeGreaterThan(0);
      }
      previous = entry.version;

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
});
