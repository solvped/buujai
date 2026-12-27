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
];

const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];

function read(rel) {
  return readFileSync(join(ROOT, rel), 'utf8');
}

function readBuffer(rel) {
  return readFileSync(join(ROOT, rel));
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
    ];
    for (const cmd of commands) {
      expect(text, cmd).toContain(cmd);
    }
  });

  test('README.md embeds exactly the five local screenshots in order, with valid PNGs of width 1280', () => {
    const text = read('README.md');
    const matches = Array.from(text.matchAll(/!\[([^\]]*)\]\(([^)]+)\)/g));
    expect(matches).toHaveLength(SCREENSHOT_IDS.length);

    for (let i = 0; i < SCREENSHOT_IDS.length; i++) {
      const id = SCREENSHOT_IDS[i];
      const match = matches[i];
      const alt = match[1].trim();
      const src = match[2].trim();
      expect(alt.length, 'alt text for ' + id).toBeGreaterThan(0);
      expect(src, 'image source for ' + id).toBe('docs/screenshots/' + id + '.png');
      const file = join(ROOT, src);
      expect(existsSync(file), src + ' exists').toBe(true);
      const buffer = readBuffer(src);
      for (let b = 0; b < PNG_SIGNATURE.length; b++) {
        expect(buffer[b], src + ' PNG signature byte ' + b).toBe(PNG_SIGNATURE[b]);
      }
      expect(buffer.toString('ascii', 12, 16), src + ' IHDR chunk').toBe('IHDR');
      expect(buffer.readUInt32BE(16), src + ' IHDR width').toBe(1280);
    }

    const dir = join(ROOT, 'docs', 'screenshots');
    expect(existsSync(dir)).toBe(true);
    const files = readdirSync(dir).sort();
    const expected = SCREENSHOT_IDS.map((id) => id + '.png').sort();
    expect(files).toEqual(expected);

    // No other images, inline <img>, remote image URLs or badges.
    expect(text.match(/!\[/g) || []).toHaveLength(SCREENSHOT_IDS.length);
    expect(text).not.toMatch(/<img\b/i);
    expect(text).not.toMatch(/https?:\/\/\S+\.(?:png|jpe?g|gif|svg|webp|ico)(?:\?\S*)?/i);
    expect(text).not.toMatch(/shields\.io|badgen\.net|badge/i);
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
