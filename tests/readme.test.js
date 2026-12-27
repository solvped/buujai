import { describe, expect, test } from 'bun:test';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('../', import.meta.url));

const SCREENSHOT_IDS = [
  'login',
  'yearly-report',
  'monthly-report',
  'import-mapping',
  'tagging-rules',
  'account-settings',
];

const CI_BADGE =
  '[![CI](https://github.com/solvped/buujai/actions/workflows/deploy.yml/badge.svg?branch=main)](https://github.com/solvped/buujai/actions/workflows/deploy.yml)';
const SONAR_BADGE =
  '[![Quality gate status](https://sonarcloud.io/api/project_badges/measure?project=solvped_buujai&metric=alert_status)](https://sonarcloud.io/summary/new_code?id=solvped_buujai)';

const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
const LFS_POINTER_PREFIX = 'version https://git-lfs.github.com/spec/v1';

function read(rel) {
  return readFileSync(join(ROOT, rel), 'utf8');
}

function readBuffer(rel) {
  return readFileSync(join(ROOT, rel));
}

function isLfsPointer(buffer) {
  const prefix = Buffer.from(LFS_POINTER_PREFIX, 'utf8');
  return buffer.length >= prefix.length && buffer.subarray(0, prefix.length).equals(prefix);
}

describe('025 README', () => {
  test('README.md exists at the repository root, is non-empty, links LICENSE and names the license', () => {
    expect(existsSync(join(ROOT, 'README.md'))).toBe(true);
    const text = read('README.md');
    expect(text.trim().length).toBeGreaterThan(0);
    // The README links the LICENSE file (link text is the licence id).
    expect(text).toMatch(/\[[^\]]+\]\(LICENSE\)/);
    expect(existsSync(join(ROOT, 'LICENSE'))).toBe(true);
    expect(text).toContain('AGPL-3.0-or-later');
  });

  test('README.md documents the quick-start and test commands', () => {
    const text = read('README.md');
    const commands = [
      'bun install',
      'bun run dev',
      'bun run start',
      'bun test',
      'bun run e2e',
      'git lfs pull',
    ];
    for (const cmd of commands) {
      expect(text, cmd).toContain(cmd);
    }
  });

  test('README.md embeds exactly the six local screenshots as a 3-column 280px table grid with valid 1280x1200 PNGs', () => {
    const text = read('README.md');
    // Only the two leading status badges (GitHub Actions CI + SonarCloud
    // quality gate) are allowed markdown images.
    expect(text).toContain(CI_BADGE);
    expect(text).toContain(SONAR_BADGE);
    const textWithoutBadges = text.replaceAll(CI_BADGE, '').replaceAll(SONAR_BADGE, '');
    expect(textWithoutBadges).not.toContain('![');

    const imgTags = Array.from(text.matchAll(/<img\b[^>]*>/gi));
    expect(imgTags, 'exactly six <img> tags').toHaveLength(SCREENSHOT_IDS.length);
    expect(text.match(/<img\b/gi) || []).toHaveLength(SCREENSHOT_IDS.length);
    const expectedAlts = [
      'Buujai login',
      'Yearly spending report',
      'Monthly spending report',
      'CSV import column mapping',
      'Tagging rules',
      'Account settings',
    ];

    for (let i = 0; i < SCREENSHOT_IDS.length; i++) {
      const id = SCREENSHOT_IDS[i];
      const tag = imgTags[i][0];
      const index = imgTags[i].index;
      const expectedSrc = 'docs/screenshots/' + id + '.png';
      const srcMatch = /\bsrc="([^"]+)"/.exec(tag);
      const altMatch = /\balt="([^"]*)"/.exec(tag);
      const widthMatch = /\bwidth="([^"]+)"/.exec(tag);
      expect(srcMatch, 'src attribute for ' + id).toBeTruthy();
      expect(altMatch, 'alt attribute for ' + id).toBeTruthy();
      expect(widthMatch, 'width attribute for ' + id).toBeTruthy();
      const src = srcMatch[1];
      const alt = altMatch[1].trim();
      expect(src, 'image source for ' + id).toBe(expectedSrc);
      expect(alt.length, 'alt text for ' + id).toBeGreaterThan(0);
      expect(alt, 'alt text matches for ' + id).toBe(expectedAlts[i]);
      expect(widthMatch[1], 'width attribute for ' + id).toBe('280');

      // The image must be wrapped in a link to the same full-size PNG.
      const before = text.slice(0, index);
      const after = text.slice(index + tag.length);
      const linkBefore = new RegExp(
        '<a\\s+href="' + expectedSrc.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '"\\s*>\\s*$'
      );
      expect(linkBefore.test(before), 'image ' + id + ' is inside <a href="' + expectedSrc + '">').toBe(true);
      expect(/^\s*<\/a>/.test(after), 'image ' + id + ' link is closed after the image').toBe(true);

      const file = join(ROOT, src);
      expect(existsSync(file), src + ' exists').toBe(true);
      const buffer = readBuffer(src);
      expect(
        isLfsPointer(buffer),
        src + ' is a Git LFS pointer, not a PNG — run `git lfs pull` before `bun test`',
      ).toBe(false);
      for (let b = 0; b < PNG_SIGNATURE.length; b++) {
        expect(buffer[b], src + ' PNG signature byte ' + b).toBe(PNG_SIGNATURE[b]);
      }
      expect(buffer.toString('ascii', 12, 16), src + ' IHDR chunk').toBe('IHDR');
      expect(buffer.readUInt32BE(16), src + ' IHDR width').toBe(1280);
      expect(buffer.readUInt32BE(20), src + ' IHDR height').toBe(1200);
    }

    // 3-column, 2-row grid: six centred cells and no empty cell.
    expect(text.match(/<tr\b/gi) || []).toHaveLength(2);
    expect(text.match(/<td align="center">/g) || []).toHaveLength(SCREENSHOT_IDS.length);
    expect(text).not.toContain('<td></td>');
    expect(text).toContain('</table>');

    const dir = join(ROOT, 'docs', 'screenshots');
    expect(existsSync(dir)).toBe(true);
    const files = readdirSync(dir).sort();
    const expected = SCREENSHOT_IDS.map((id) => id + '.png').sort();
    expect(files).toEqual(expected);

    // No remote image URLs or badges beyond the two allowed badges.
    expect(textWithoutBadges).not.toMatch(/https?:\/\/\S+\.(?:png|jpe?g|gif|svg|webp|ico)(?:\?\S*)?/i);
    expect(textWithoutBadges).not.toMatch(/shields\.io|badgen\.net/i);
    expect(text).toContain('bun run shot -- --scene=all');
  });

  test('commands named in README.md exist in package.json scripts or are Bun built-ins', () => {
    const pkg = JSON.parse(read('package.json'));
    const scripts = pkg.scripts || {};
    for (const name of ['dev', 'start', 'test', 'e2e', 'e2e:install', 'bench', 'shot']) {
      expect(typeof scripts[name], name).toBe('string');
    }
    // `bun install` and `bun test` are Bun built-ins / package test script.
    expect(scripts.test).toContain('bun test');
    expect(scripts.shot).toContain('tests/screens/run.shot.js');
  });

  test('README documents the local contributor invite CLI and has no production Fly command steps', () => {
    const text = read('README.md');
    expect(text).toContain('bun run accounts -- invite --email');
    expect(text).toContain('BUUJAI_PUBLIC_URL');
    expect(text).not.toMatch(/fly\s+ssh/);
  });

  test('README documents the Git LFS checkout note for the screenshots', () => {
    const text = read('README.md');
    expect(text).toContain('git lfs pull');
    expect(text).toMatch(/Git LFS/i);
    expect(text).toContain('docs/screenshots');
  });
});

describe('034 Git LFS README screenshots', () => {
  test('isLfsPointer detects a Git LFS pointer buffer and rejects a PNG signature buffer', () => {
    const pointer = Buffer.from(
      [
        LFS_POINTER_PREFIX,
        'oid sha256:9d0ca0f33f540af4c661dfebb1e540be0f5baf43c72d4c73f66d0a828bfb82c3',
        'size 192417',
        '',
      ].join('\n'),
      'utf8',
    );
    expect(isLfsPointer(pointer)).toBe(true);

    const png = Buffer.from([
      ...PNG_SIGNATURE,
      0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52,
      0x00, 0x00, 0x05, 0x00, 0x00, 0x00, 0x04, 0xb0,
    ]);
    expect(isLfsPointer(png)).toBe(false);
    expect(isLfsPointer(Buffer.from('version https://git-lfs.github.com/spec/v1\n'))).toBe(true);
    expect(isLfsPointer(Buffer.from('version https://git-lfs.github.com/spec/v1'))).toBe(true);
    expect(isLfsPointer(Buffer.alloc(0))).toBe(false);
  });

  test('.gitattributes keeps the *.png Git LFS rule', () => {
    const text = read('.gitattributes');
    const lines = text.split(/\r?\n/);
    expect(lines).toContain('*.png filter=lfs diff=lfs merge=lfs -text');
  });

  test('AGENTS.md documents Git LFS screenshots, fresh-checkout pull, commit rules and CI checkout', () => {
    const agents = read('AGENTS.md');

    // App screenshots section: tracked with Git LFS and fresh-checkout pull before bun test.
    expect(agents).toMatch(/tracked with Git LFS/i);
    expect(agents).toContain('docs/screenshots/*.png');
    expect(agents).toContain('*.png filter=lfs diff=lfs merge=lfs -text');
    expect(agents).toContain('git lfs pull');
    expect(agents).toMatch(/git lfs pull[^\n]*before `bun test`/);

    // Commit-through-LFS rule and never removing the .gitattributes LFS rules.
    expect(agents).toMatch(/commit the PNGs only on a machine with `git lfs install` done/);
    expect(agents).toMatch(/Never\s+remove\/rewrite the `\.gitattributes` LFS rules/);
    expect(agents).toMatch(/never commit raw PNG blobs/);
    expect(agents).toMatch(/never commit `docs\/screenshots\/\*\.png` from a sandbox/);

    // Deployment section: test job checkout has lfs: true and deploy job is LFS-free.
    expect(agents).toMatch(/`test` job's `actions\/checkout` step sets\s+`with: lfs: true`/);
    expect(agents).toMatch(/`deploy` job's checkout stays? plain \(no LFS/);
  });
});

describe('029 agent guideline documentation', () => {
  test('AGENTS.md §Process and both agent prompts require asking when unsure', () => {
    const files = [
      'AGENTS.md',
      '.opencode/agents/javascript-developer.md',
      '.opencode/agents/javascript-architect.md',
    ];
    for (const file of files) {
      const text = read(file).toLowerCase();
      expect(text, file).toMatch(/question`?\s+tool/);
      expect(text, file).toMatch(/unsure/);
      expect(text, file).toMatch(/ambiguous/);
      expect(text, file).toMatch(/ask/);
    }
  });
});
