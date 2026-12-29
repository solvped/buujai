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

function releaseDoc(body, preamble = '# Changelog\n\nIntro text.\n\n') {
  return preamble + body;
}

const VALID_RELEASE =
  '## [0.2.0] - 2026-12-26 — Accounts and release notes\n\n' +
  '### Added\n\n' +
  '- Something new.\n';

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

  test('parseChangelog parses the committed Markdown file into the normalized shape', () => {
    const raw = readFileSync(path.join(ROOT, 'CHANGELOG.md'), 'utf8');
    const parsed = release.parseChangelog(raw);
    expect(parsed).not.toBeNull();
    expect(parsed.releases.length).toBeGreaterThan(0);
    expect(parsed.releases[0].version).toBe(release.latestVersion(parsed.releases));
    expect(parsed.releases[0].version).toBe('0.9.0');
    expect(parsed.releases[0].added.length).toBe(1);
    expect(parsed.releases[0].changed.length).toBe(3);
    expect(parsed.releases[1].version).toBe('0.8.1');
    expect(parsed.releases[1].fixed.length).toBe(1);
    expect(parsed.releases[2].version).toBe('0.8.0');
    expect(parsed.releases[2].changed.length).toBe(5);
    expect(parsed.releases[3].version).toBe('0.7.0');
    expect(parsed.releases[3].added.length).toBe(1);
    expect(parsed.releases[4].version).toBe('0.6.0');
    expect(parsed.releases[4].added.length).toBe(2);
    expect(parsed.releases[4].changed.length).toBe(3);
    expect(parsed.releases[4].fixed.length).toBe(3);
    expect(parsed.releases[5].version).toBe('0.5.0');
    expect(parsed.releases[5].added.length).toBe(2);
    expect(parsed.releases[5].changed.length).toBe(3);
    expect(parsed.releases[6].version).toBe('0.4.0');
    expect(parsed.releases[6].added.length).toBe(3);
    expect(parsed.releases[7].version).toBe('0.3.0');
    expect(parsed.releases[7].added.length).toBe(2);
    expect(parsed.releases[8].version).toBe('0.2.0');
    expect(parsed.releases[8].added.length).toBe(3);
  });

  test('parseChangelog normalizes omitted sections to arrays, ignores preamble, and sorts newest-first', () => {
    const parsed = release.parseChangelog(
      releaseDoc(
        '## [0.1.0] - 2026-01-01 — Older release\n\n' +
          '### Fixed\n\n' +
          '- Fixed a problem.\n\n' +
          '## [0.10.0] - 2026-02-01 — Newest release\n\n' +
          '### Added\n\n' +
          '- Added a feature.\n\n' +
          '### Security\n\n' +
          '- Hardened a flow.\n'
      )
    );
    expect(parsed).not.toBeNull();
    expect(parsed.releases.map((r) => r.version)).toEqual(['0.10.0', '0.1.0']);
    expect(parsed.releases[0]).toEqual({
      version: '0.10.0',
      date: '2026-02-01',
      title: 'Newest release',
      added: ['Added a feature.'],
      changed: [],
      fixed: [],
      security: ['Hardened a flow.'],
    });
    expect(parsed.releases[1]).toEqual({
      version: '0.1.0',
      date: '2026-01-01',
      title: 'Older release',
      added: [],
      changed: [],
      fixed: ['Fixed a problem.'],
      security: [],
    });
  });

  test('parseChangelog rejects bad release headings, dates and titles', () => {
    const badHeadings = [
      '## 0.2.0 - 2026-12-26 — Missing brackets\n\n### Added\n\n- Bullet.\n',
      '## [0.2.0] - 2026-12-26 - Hyphen dash\n\n### Added\n\n- Bullet.\n',
      '## [0.2.0] - 2026-12-26 — \n\n### Added\n\n- Bullet.\n',
      '## [0.2.0] - 2026-12-26 — ' + 'x'.repeat(81) + '\n\n### Added\n\n- Bullet.\n',
      '## [0.2.0] - 2026-02-30 — Not a real date\n\n### Added\n\n- Bullet.\n',
      '## [0.2.0] - 2026-13-01 — Not a real month\n\n### Added\n\n- Bullet.\n',
      '## [0.2.0] - 26-12-2026 — Wrong date format\n\n### Added\n\n- Bullet.\n',
    ];
    for (const body of badHeadings) {
      expect(release.parseChangelog(releaseDoc(body)), body).toBeNull();
    }
  });

  test('parseChangelog rejects unknown or duplicate section headings, bullets before sections and stray lines', () => {
    const malformed = [
      releaseDoc(VALID_RELEASE + '\n### Features\n\n- Unknown section.\n'),
      releaseDoc(
        '## [0.2.0] - 2026-12-26 — Duplicate section\n\n' +
          '### Added\n\n- First bullet.\n\n' +
          '### Added\n\n- Second bullet.\n'
      ),
      releaseDoc(
        '## [0.2.0] - 2026-12-26 — Bullet before section\n\n' +
          '- Orphan bullet.\n\n' +
          '### Added\n\n- Real bullet.\n'
      ),
      releaseDoc(
        '## [0.2.0] - 2026-12-26 — Wrapped bullet\n\n' +
          '### Added\n\n' +
          '- First line.\n' +
          '  Continuation line.\n'
      ),
      releaseDoc(
        '## [0.2.0] - 2026-12-26 — Stray line\n\n' +
          '### Added\n\n' +
          '- First line.\n' +
          'Stray line.\n'
      ),
      releaseDoc(
        '## [0.2.0] - 2026-12-26 — Nested bullet\n\n' +
          '### Added\n\n' +
          '- First line.\n' +
          '  - Nested item.\n'
      ),
      releaseDoc(
        '## [0.2.0] - 2026-12-26 — Empty bullet\n\n' +
          '### Added\n\n' +
          '- \n'
      ),
    ];
    for (const doc of malformed) {
      expect(release.parseChangelog(doc), doc).toBeNull();
    }
  });

  test('parseChangelog rejects empty releases and duplicate versions', () => {
    const malformed = [
      releaseDoc('## [0.2.0] - 2026-12-26 — Empty release\n'),
      releaseDoc(
        '## [0.2.0] - 2026-12-26 — Empty section\n\n### Added\n'
      ),
      releaseDoc(
        '## [0.2.0] - 2026-12-26 — Empty release before next\n\n' +
          '## [0.1.0] - 2026-01-01 — Next release\n\n' +
          '### Added\n\n- Bullet.\n'
      ),
      releaseDoc(
        '## [0.2.0] - 2026-12-26 — First\n\n### Added\n\n- One.\n\n' +
          '## [0.2.0] - 2026-12-25 — Duplicate\n\n### Fixed\n\n- Two.\n'
      ),
      '',
      null,
      { releases: [] },
    ];
    for (const doc of malformed) {
      expect(release.parseChangelog(doc), String(doc)).toBeNull();
    }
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
