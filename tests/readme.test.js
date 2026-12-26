import { describe, expect, test } from 'bun:test';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('../', import.meta.url));

function read(rel) {
  return readFileSync(join(ROOT, rel), 'utf8');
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

  test('README.md has no markdown images or remote/badge image URLs', () => {
    const text = read('README.md');
    expect(text).not.toContain('![');
    expect(text).not.toMatch(/<img\b/i);
    expect(text).not.toMatch(/https?:\/\/\S+\.(?:png|jpe?g|gif|svg|webp|ico)(?:\?\S*)?/i);
    expect(text).not.toMatch(/shields\.io|badgen\.net|badge/i);
  });

  test('commands named in README.md exist in package.json scripts or are Bun built-ins', () => {
    const pkg = JSON.parse(read('package.json'));
    const scripts = pkg.scripts || {};
    for (const name of ['dev', 'start', 'test', 'e2e', 'e2e:install', 'bench']) {
      expect(typeof scripts[name], name).toBe('string');
    }
    // `bun install` and `bun test` are Bun built-ins / package test script.
    expect(scripts.test).toContain('bun test');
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
