import { describe, expect, test } from 'bun:test';
import path from 'node:path';
import { readFileSync } from 'node:fs';
import { createAmdLoader } from './browser/amd.js';

const ROOT = path.resolve(import.meta.dir, '..');
const loader = createAmdLoader({
  jsDir: path.join(ROOT, 'src/client/js'),
  templatesDir: path.join(ROOT, 'src/client/templates'),
  handlebars: { compile() { throw new Error('templates not needed'); } },
});
const release = loader.load('util/release');

function makeRelease(version, extra = {}) {
  return Object.assign(
    {
      version,
      date: '2026-01-01',
      title: 'Release ' + version,
      added: ['Something new.'],
      changed: [],
      fixed: [],
      security: [],
    },
    extra
  );
}

function memoryStorage(initial = {}) {
  const map = new Map(Object.entries(initial));
  return {
    getItem(key) {
      return map.has(key) ? map.get(key) : null;
    },
    setItem(key, value) {
      map.set(key, String(value));
    },
    removeItem(key) {
      map.delete(key);
    },
    dump() {
      return Object.fromEntries(map);
    },
  };
}

describe('032 util/release', () => {
  test('compareVersions is numeric (0.10.0 > 0.9.0)', () => {
    expect(release.compareVersions('0.10.0', '0.9.0')).toBe(1);
    expect(release.compareVersions('0.9.0', '0.10.0')).toBe(-1);
    expect(release.compareVersions('1.0.0', '1.0.0')).toBe(0);
    expect(release.compareVersions('1.2.10', '1.2.9')).toBe(1);
    expect(release.compareVersions('2.0.0', '1.99.99')).toBe(1);
  });

  test('selectUnreadReleases shows newer releases newest-first capped at 5', () => {
    const releases = [];
    for (let i = 1; i <= 9; i++) releases.push(makeRelease('0.' + i + '.0'));
    releases.sort((a, b) => release.compareVersions(b.version, a.version));
    const unread = release.selectUnreadReleases(releases, '0.3.0');
    expect(unread.map((r) => r.version)).toEqual([
      '0.9.0',
      '0.8.0',
      '0.7.0',
      '0.6.0',
      '0.5.0',
    ]);
    expect(release.selectUnreadReleases(releases, '0.9.0')).toEqual([]);
    expect(release.selectUnreadReleases(releases, '0.10.0')).toEqual([]);
  });

  test('no stored value shows only the latest release; rollback shows none', () => {
    const releases = [makeRelease('0.2.0'), makeRelease('0.1.0')];
    expect(release.selectUnreadReleases(releases, null).map((r) => r.version)).toEqual(['0.2.0']);
    expect(release.selectUnreadReleases(releases, '0.2.0')).toEqual([]);
    expect(release.selectUnreadReleases(releases, '0.3.0')).toEqual([]);
    expect(release.selectUnreadReleases(releases, 'not-a-version').map((r) => r.version)).toEqual([
      '0.2.0',
    ]);
  });

  test('selectAllReleases returns all releases newest first', () => {
    const releases = [makeRelease('0.1.0'), makeRelease('0.10.0'), makeRelease('0.2.0')];
    expect(release.selectAllReleases(releases).map((r) => r.version)).toEqual([
      '0.10.0',
      '0.2.0',
      '0.1.0',
    ]);
  });

  test('parseChangelog accepts the committed file and rejects invalid JSON/schema', () => {
    const raw = readFileSync(path.join(ROOT, 'src/client/changelog.json'), 'utf8');
    const parsed = release.parseChangelog(raw);
    expect(parsed).not.toBeNull();
    expect(parsed.releases.length).toBeGreaterThan(0);
    expect(parsed.releases[0].version).toBe(release.latestVersion(parsed.releases));

    expect(release.parseChangelog('{not json')).toBeNull();
    expect(release.parseChangelog('{}')).toBeNull();
    expect(release.parseChangelog({ releases: 'nope' })).toBeNull();
    expect(release.parseChangelog({ releases: [makeRelease('bad')] })).toBeNull();
    expect(release.parseChangelog({ releases: [makeRelease('0.2.0', { date: '2026-02-30' })] })).toBeNull();
    expect(release.parseChangelog({ releases: [makeRelease('0.2.0', { title: 'x'.repeat(81) })] })).toBeNull();
    expect(
      release.parseChangelog({
        releases: [makeRelease('0.2.0', { added: [], changed: [], fixed: [], security: [] })],
      })
    ).toBeNull();
    expect(
      release.parseChangelog({
        releases: [makeRelease('0.2.0'), makeRelease('0.2.0')],
      })
    ).toBeNull();
  });

  test('seen-version storage is per account and tolerates blocked storage', () => {
    const storage = memoryStorage();
    expect(release.seenStorageKey(7)).toBe('buujai.seenRelease.v1.7');
    expect(release.readSeenVersion(storage, 7)).toBeNull();
    expect(release.writeSeenVersion(storage, 7, '0.2.0')).toBe(true);
    expect(release.readSeenVersion(storage, 7)).toBe('0.2.0');
    expect(release.readSeenVersion(storage, 8)).toBeNull();
    expect(release.writeSeenVersion(storage, 7, 'bad')).toBe(false);
    expect(storage.dump()).toEqual({ 'buujai.seenRelease.v1.7': '0.2.0' });

    const blocked = {
      getItem() {
        throw new Error('blocked');
      },
      setItem() {
        throw new Error('blocked');
      },
    };
    expect(release.readSeenVersion(blocked, 7)).toBeNull();
    expect(release.writeSeenVersion(blocked, 7, '0.2.0')).toBe(false);
    expect(release.readSeenVersion(null, 7)).toBeNull();
    expect(release.writeSeenVersion(null, 7, '0.2.0')).toBe(false);
  });
});
