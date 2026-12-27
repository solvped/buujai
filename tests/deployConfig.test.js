import { describe, expect, test } from 'bun:test';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('../', import.meta.url));
const PINNED_FROM_PATTERN = /^FROM oven\/bun:\d+\.\d+\.\d+@sha256:[0-9a-f]{64}\s*$/m;

function read(rel) {
  return readFileSync(join(ROOT, rel), 'utf8');
}

function walk(dir) {
  const out = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) out.push(...walk(full));
    else out.push(full);
  }
  return out;
}

function fromLines(dockerfile) {
  return dockerfile
    .split(/\r?\n/)
    .map((line) => line.match(/^FROM\s+(.+)$/))
    .filter(Boolean)
    .map((match) => match[1].trim());
}

describe('Dockerfile', () => {
  const dockerfile = read('Dockerfile');
  const froms = fromLines(dockerfile);

  test('has exactly one FROM line pinned by tag + index digest and no stage alias', () => {
    expect(froms.length).toBe(1);
    expect(froms[0]).toMatch(/^oven\/bun:\d+\.\d+\.\d+@sha256:[0-9a-f]{64}$/);
    expect(dockerfile).toMatch(PINNED_FROM_PATTERN);
    expect(dockerfile).not.toMatch(/\bAS\s+\w+/i);
    expect(dockerfile).not.toMatch(/\bCOPY\s+--from=/);
  });

  test('has no floating tag, variant, tag-only/digest-only or other base image', () => {
    expect(dockerfile).not.toMatch(/oven\/bun:(?:\d+(?:\.\d+)?|\d+\.x|x|latest)(?![\d.])/);
    expect(dockerfile).not.toMatch(/oven\/bun:[^\s@]*(?:-slim|-alpine)/);
    expect(dockerfile).not.toMatch(/oven\/bun@sha256:/);
    expect(dockerfile).not.toMatch(/oven\/bun:\d+\.\d+\.\d+(?![@\w])/);
    for (const line of dockerfile.split(/\r?\n/).filter((l) => /^FROM\s+/.test(l))) {
      expect(line).toMatch(PINNED_FROM_PATTERN);
    }
  });

  test('pinned FROM format accepts Dependabot version + digest bumps without test edits', () => {
    expect(`FROM oven/bun:1.6.2@sha256:${'a'.repeat(64)}`).toMatch(PINNED_FROM_PATTERN);
    expect(`FROM oven/bun:2.0.0@sha256:${'0f'.repeat(32)}`).toMatch(PINNED_FROM_PATTERN);
    expect(`FROM oven/bun:1.6.2@sha256:${'a'.repeat(64)} AS build`).not.toMatch(
      PINNED_FROM_PATTERN,
    );
    expect('FROM oven/bun:1.6.2').not.toMatch(PINNED_FROM_PATTERN);
    expect('FROM oven/bun:latest@sha256:' + 'a'.repeat(64)).not.toMatch(PINNED_FROM_PATTERN);
  });

  test('copies package.json, root CHANGELOG.md and src only; no bun.lock, scripts, node_modules or COPY --from', () => {
    expect(dockerfile).toMatch(/^COPY package\.json \.\/\s*$/m);
    expect(dockerfile).toMatch(/^COPY CHANGELOG\.md \.\/\s*$/m);
    expect(dockerfile).toMatch(/^COPY src \.\/src\s*$/m);
    expect(dockerfile).toMatch(
      /^COPY package\.json \.\/\s*\nCOPY CHANGELOG\.md \.\/\s*\nCOPY src \.\/src\s*$/m
    );
    expect(dockerfile).not.toMatch(/COPY\s+bun\.lock/);
    expect(dockerfile).not.toMatch(/COPY\s+scripts/);
    expect(dockerfile).not.toMatch(/COPY\s+--from=/);
    expect(dockerfile).not.toMatch(/node_modules/);
  });

  test('runs no package install or explicit sync and has no RUN line', () => {
    expect(dockerfile).not.toMatch(/^\s*RUN\s+/m);
    expect(dockerfile).not.toMatch(/\b(?:bun|npm|yarn|pnpm)\s+(?:install|add|ci)\b/i);
    expect(dockerfile).not.toMatch(/sync-vendor\.js|postinstall|vendor:sync|npm run|bun run\b/);
  });

  test('sets env, exposes 3000, uses /app and runs the server', () => {
    expect(dockerfile).toMatch(/^WORKDIR \/app\s*$/m);
    expect(dockerfile).toMatch(/^ENV BUUJAI_DB=\/data\/buujai\.sqlite\s*$/m);
    expect(dockerfile).toMatch(/^ENV PORT=3000\s*$/m);
    expect(dockerfile).toMatch(/^EXPOSE 3000\s*$/m);
    expect(dockerfile).toMatch(/^CMD \["bun", "src\/server\/index\.js"\]\s*$/m);
  });
});

describe('.dockerignore', () => {
  const lines = read('.dockerignore').split(/\r?\n/).map((line) => line.trim()).filter(Boolean);

  test('excludes dev-only, test, database, lockfile, scripts and bench assets', () => {
    for (const entry of [
      '.opencode',
      '.idea',
      '.playwright-mcp',
      '.github',
      '.env*',
      'node_modules',
      'tests',
      'docs',
      'AGENTS.md',
      'README.md',
      'CONTRIBUTING.md',
      'LICENSE',
      'fly.toml',
      '.gitattributes',
      '.gitignore',
      'tmp',
      '**/*.sqlite*',
      '**/*.csv',
      '*.pem',
      '*.key',
      '*.log',
      '.DS_Store',
      'Thumbs.db',
      'bun.lock',
      'bun.lockb',
      'scripts',
      'src/client/bench.html',
      'src/client/css/bench.css',
      'src/client/js/bench',
      '.git',
      'opencode.jsonc',
    ]) {
      expect(lines).toContain(entry);
    }
  });

  test('uses nested **/ patterns for databases and CSVs, not root-only forms', () => {
    expect(lines).toContain('**/*.sqlite*');
    expect(lines).toContain('**/*.csv');
    expect(lines).not.toContain('*.sqlite*');
    expect(lines).not.toContain('*.csv');
  });

  test('does not exclude src/client/vendor so generated files are uploaded in the build context', () => {
    expect(lines).not.toContain('src/client/vendor');
    expect(lines).not.toContain('src/client/vendor/');
    expect(lines).not.toContain('/src/client/vendor');
    expect(lines).not.toContain('src/client');
    expect(lines).not.toContain('vendor');
  });

  test('keeps src/server/cli and the shared password policy in the build context', () => {
    expect(lines).not.toContain('src/server/cli');
    expect(lines).not.toContain('src/server/cli/');
    expect(lines).not.toContain('src/server');
    expect(lines).not.toContain('src/client/js/util/password-policy.json');
    expect(lines).not.toContain('src/client/js/util');
    expect(lines).not.toContain('src/client/js');
  });

  test('keeps the root CHANGELOG.md in the build context', () => {
    expect(lines).not.toContain('CHANGELOG.md');
    expect(lines).not.toContain('/CHANGELOG.md');
    expect(lines).not.toContain('CHANGELOG');
  });
});

describe('fly.toml', () => {
  const fly = read('fly.toml');

  test('configures app, region and environment', () => {
    expect(fly).toMatch(/^app = "buujai"/m);
    expect(fly).toMatch(/^primary_region = "iad"/m);
    expect(fly).toMatch(/^\s*BUUJAI_DB = "\/data\/buujai\.sqlite"\s*$/m);
    expect(fly).toMatch(/^\s*PORT = "3000"\s*$/m);
    expect(fly).toMatch(/^\s*BUUJAI_REQUIRE_DATA_VOLUME = "1"\s*$/m);
    expect(fly).toMatch(/^\s*BUUJAI_TRUST_PROXY = "1"\s*$/m);
  });

  test('sets an https BUUJAI_PUBLIC_URL for operator CLI invite links', () => {
    const envSection = fly.match(/\[env\]\n([\s\S]*?)\n\[/);
    expect(envSection).toBeTruthy();
    const match = envSection[1].match(/^\s*BUUJAI_PUBLIC_URL = "(https:\/\/[^"]+)"\s*$/m);
    expect(match).toBeTruthy();
    expect(match[1]).toMatch(/^https:\/\/[^/\s]+/);
  });

  test('configures one small shared-cpu-1x VM', () => {
    expect((fly.match(/^\[\[vm\]\]\s*$/m) || []).length).toBe(1);
    expect(fly).toMatch(/^\s*size = "shared-cpu-1x"\s*$/m);
    expect(fly).toMatch(/^\s*memory = "256mb"\s*$/m);
  });

  test('configures the HTTPS HTTP service with auto stop/start and concurrency limits', () => {
    expect(fly).toMatch(/^\s*internal_port = 3000\s*$/m);
    expect(fly).toMatch(/^\s*force_https = true\s*$/m);
    expect(fly).toMatch(/^\s*auto_stop_machines = "stop"\s*$/m);
    expect(fly).toMatch(/^\s*auto_start_machines = true\s*$/m);
    expect(fly).toMatch(/^\s*min_machines_running = 0\s*$/m);
    expect(fly).toMatch(/^\s*type = "requests"\s*$/m);
    expect(fly).toMatch(/^\s*soft_limit = 200\s*$/m);
    expect(fly).toMatch(/^\s*hard_limit = 250\s*$/m);
  });

  test('defines exactly one GET /api/session health check', () => {
    expect((fly.match(/^\s*\[\[http_service\.checks\]\]\s*$/gm) || []).length).toBe(1);
    expect(fly).toMatch(/^\s*method = "GET"\s*$/m);
    expect(fly).toMatch(/^\s*path = "\/api\/session"\s*$/m);
    expect(fly).toMatch(/^\s*interval = "30s"\s*$/m);
  });

  test('configures the persistent volume with scheduled snapshots', () => {
    expect(fly).toMatch(/^\s*source = "buujai_data"\s*$/m);
    expect(fly).toMatch(/^\s*destination = "\/data"\s*$/m);
    expect(fly).toMatch(/^\s*initial_size = "1GB"\s*$/m);
    expect(fly).toMatch(/^\s*scheduled_snapshots = true\s*$/m);
    expect(fly).toMatch(/^\s*snapshot_retention = 14\s*$/m);
  });

  test('does not configure multiple Machines or processes', () => {
    expect(fly).not.toMatch(/\[processes\]/);
    const scale = fly.match(/\[scale\]([\s\S]*?)(?=\n\[|$)/);
    if (scale) {
      const count = scale[1].match(/^\s*count\s*=\s*(\d+)/m);
      expect(count ? Number(count[1]) : 1).toBeLessThanOrEqual(1);
    }
    expect(fly).not.toMatch(/^\s*count\s*=\s*(?:[2-9]|[1-9]\d+)\s*$/m);
  });
});

describe('app shell does not depend on bench modules', () => {
  test('no file outside src/client/js/bench requires js/bench/', () => {
    const clientDir = join(ROOT, 'src/client');
    const files = walk(join(clientDir, 'js'))
      .filter((file) => !file.includes(`${join('js', 'bench')}`))
      .concat([join(clientDir, 'index.html')]);
    for (const file of files) {
      const source = readFileSync(file, 'utf8');
      expect(source).not.toMatch(/['"](?:\.\.?\/|\/)?(?:js\/)?bench\//);
    }
  });
});
