import { afterEach, describe, expect, test } from 'bun:test';
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

import { VENDOR_FILES, syncVendor } from '../scripts/sync-vendor.js';

const ROOT = fileURLToPath(new URL('../', import.meta.url));
const SCRIPT = join(ROOT, 'scripts/sync-vendor.js');
const CDN_HOSTS = ['unpkg.com', 'cdn.jsdelivr.net', 'cdnjs.cloudflare.com', 'esm.sh'];

const EXPECTED_DEPENDENCY_KEYS = [
  'bootstrap',
  'chart.js',
  'handlebars',
  'requirejs',
  'requirejs-text',
];
const EXACT_SEMVER = /^\d+\.\d+\.\d+(?:[-+][0-9A-Za-z.-]+)?$/;
// Arbitrary fixture versions — deliberately unrelated to the live repo
// versions so real Dependabot bumps can never affect fixture assertions.
const FIXTURE_DEPENDENCIES = {
  bootstrap: '9.8.7',
  'chart.js': '9.8.6',
  handlebars: '9.8.5',
  requirejs: '9.8.4',
  'requirejs-text': '9.8.3',
};

const EXPECTED_MAPPING = [
  {
    package: 'bootstrap',
    upstream: 'dist/js/bootstrap.bundle.min.js',
    vendored: 'src/client/vendor/bootstrap.bundle.min.js',
  },
  {
    package: 'bootstrap',
    upstream: 'dist/css/bootstrap.min.css',
    vendored: 'src/client/vendor/bootstrap.min.css',
  },
  {
    package: 'chart.js',
    upstream: 'dist/chart.umd.js',
    vendored: 'src/client/vendor/chart.umd.js',
  },
  {
    package: 'handlebars',
    upstream: 'dist/handlebars.min.js',
    vendored: 'src/client/vendor/handlebars.min.js',
  },
  {
    package: 'requirejs',
    upstream: 'require.js',
    vendored: 'src/client/vendor/require.js',
  },
  {
    package: 'requirejs-text',
    upstream: 'text.js',
    vendored: 'src/client/vendor/text.js',
  },
];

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

const tempRoots = [];
afterEach(() => {
  while (tempRoots.length) {
    rmSync(tempRoots.pop(), { recursive: true, force: true });
  }
});

function fixtureContent(packageName, upstream) {
  return `/* fixture ${packageName} ${upstream} */\n// ${'x'.repeat(64)}\n`;
}

function createFixture(options = {}) {
  const {
    missingPackage = null,
    missingFile = null,
    emptyFile = null,
    extraDependency = null,
    destSentinel = false,
  } = options;
  const root = mkdtempSync(join(tmpdir(), 'buujai-vendor-'));
  tempRoots.push(root);
  const dependencies = { ...FIXTURE_DEPENDENCIES };
  if (extraDependency) dependencies[extraDependency] = '1.0.0';
  writeFileSync(
    join(root, 'package.json'),
    `${JSON.stringify({ name: 'fixture', private: true, dependencies }, null, 2)}\n`,
  );
  mkdirSync(join(root, 'scripts'), { recursive: true });
  copyFileSync(SCRIPT, join(root, 'scripts/sync-vendor.js'));
  for (const entry of VENDOR_FILES) {
    if (entry.package === missingPackage) continue;
    const packageDir = join(root, 'node_modules', entry.package);
    mkdirSync(packageDir, { recursive: true });
    if (
      missingFile &&
      missingFile.package === entry.package &&
      missingFile.upstream === entry.upstream
    ) {
      continue;
    }
    const sourcePath = join(packageDir, entry.upstream);
    mkdirSync(join(sourcePath, '..'), { recursive: true });
    const content =
      emptyFile &&
      emptyFile.package === entry.package &&
      emptyFile.upstream === entry.upstream
        ? ''
        : fixtureContent(entry.package, entry.upstream);
    writeFileSync(sourcePath, content);
  }
  if (destSentinel) {
    mkdirSync(join(root, 'src/client/vendor'), { recursive: true });
    writeFileSync(join(root, 'src/client/vendor/sentinel.txt'), 'keep');
  }
  return root;
}

function runCli(root, script = SCRIPT) {
  return spawnSync(process.execPath, [script, '--root', root], {
    cwd: ROOT,
    encoding: 'utf8',
  });
}

function jobBlock(workflow, name) {
  const lines = workflow.split(/\r?\n/);
  const jobsIdx = lines.findIndex((line) => /^jobs:\s*$/.test(line));
  if (jobsIdx === -1) return '';
  let start = -1;
  for (let i = jobsIdx + 1; i < lines.length; i += 1) {
    if (/^\S/.test(lines[i]) && lines[i].trim() !== '') return '';
    if (new RegExp(`^  ${name}:\\s*$`).test(lines[i])) {
      start = i;
      break;
    }
  }
  if (start === -1) return '';
  const out = [lines[start]];
  for (let i = start + 1; i < lines.length; i += 1) {
    const line = lines[i];
    if (/^\S/.test(line) && line.trim() !== '') break;
    if (/^  \S/.test(line)) break;
    out.push(line);
  }
  return out.join('\n');
}

function runLines(text) {
  return text
    .split(/\r?\n/)
    .map((line) => line.match(/^\s*(?:-\s*)?run:\s*(.*)$/))
    .filter(Boolean)
    .map((match) => match[1]);
}

function dependabotEntries(text) {
  const parts = text.split(/(?=^[ \t]*-[ \t]*package-ecosystem:)/m);
  return parts.slice(1).map((part) => {
    const match = part.match(/package-ecosystem:\s*"?([A-Za-z0-9_-]+)"?/);
    return { ecosystem: match ? match[1] : '', text: part };
  });
}

describe('package manifest', () => {
  const pkg = JSON.parse(read('package.json'));

  test('dependencies are exactly the five exact-pinned browser libraries', () => {
    expect(Object.keys(pkg.dependencies).sort()).toEqual([...EXPECTED_DEPENDENCY_KEYS].sort());
    for (const [name, value] of Object.entries(pkg.dependencies)) {
      expect(value, name).toMatch(EXACT_SEMVER);
    }
  });

  test('exact-pin semver format accepts Dependabot bumps and rejects ranges', () => {
    for (const version of ['5.3.9', '4.6.4', '4.7.10', '2.3.8', '5.4.0-beta.1']) {
      expect(version).toMatch(EXACT_SEMVER);
    }
    for (const version of ['^5.3.3', '~5.3.3', '5.3', '5.3.x', '*', 'latest', '>=5.3.3']) {
      expect(version).not.toMatch(EXACT_SEMVER);
    }
  });

  test('devDependencies still include happy-dom and playwright', () => {
    expect(pkg.devDependencies).toHaveProperty('happy-dom');
    expect(pkg.devDependencies).toHaveProperty('playwright');
  });

  test('postinstall is postinstall-only and invokes scripts/sync-vendor.js', () => {
    expect(pkg.scripts.postinstall).toBe('bun scripts/sync-vendor.js');
    expect(pkg.scripts['vendor:sync']).toBeUndefined();
    const syncScripts = Object.entries(pkg.scripts).filter(([, command]) =>
      command.includes('sync-vendor'),
    );
    expect(syncScripts).toEqual([['postinstall', 'bun scripts/sync-vendor.js']]);
  });

  test('bun.lock is text, non-empty and records the five production dependencies', () => {
    expect(existsSync(join(ROOT, 'bun.lockb'))).toBe(false);
    expect(existsSync(join(ROOT, 'bun.lock'))).toBe(true);
    const lock = read('bun.lock');
    expect(lock.trim().length).toBeGreaterThan(0);
    expect(lock.includes('\u0000')).toBe(false);
    for (const name of EXPECTED_DEPENDENCY_KEYS) {
      const version = pkg.dependencies[name];
      expect(lock).toContain(`"${name}"`);
      expect(lock).toContain(`${name}@${version}`);
    }
  });
});

describe('scripts/sync-vendor.js', () => {
  const source = read('scripts/sync-vendor.js');

  test('exists, is non-empty, imports only node: built-ins and makes no network calls', () => {
    expect(source.trim().length).toBeGreaterThan(0);
    const imports = [...source.matchAll(/from\s+['"]([^'"]+)['"]/g)].map((m) => m[1]);
    expect(imports.length).toBeGreaterThan(0);
    for (const specifier of imports) {
      expect(specifier).toMatch(/^node:/);
    }
    expect(source).not.toMatch(/\brequire\s*\(/);
    expect(source).not.toMatch(/\bfetch\s*\(/);
    expect(source).not.toMatch(/\bhttps?\.(?:request|get)\b/);
    expect(source).not.toMatch(/import\s*\(\s*['"]https?:/);
    for (const host of CDN_HOSTS) {
      expect(source).not.toContain(host);
    }
  });

  test('mapping covers every dependency key and exactly the six expected destinations', () => {
    const pkg = JSON.parse(read('package.json'));
    const mappedPackages = new Set(VENDOR_FILES.map((entry) => entry.package));
    expect([...mappedPackages].sort()).toEqual(Object.keys(pkg.dependencies).sort());
    expect(VENDOR_FILES).toEqual(EXPECTED_MAPPING);
    for (const entry of VENDOR_FILES) {
      expect(pkg.dependencies[entry.package]).toBeDefined();
      expect(entry.vendored).toMatch(/^src\/client\/vendor\/[^/]+$/);
    }
  });
});

describe('vendor sync fixture behaviour', () => {
  test('creates destination, copies bytes verbatim, removes unexpected files, is idempotent', () => {
    const root = createFixture();
    mkdirSync(join(root, 'src/client/vendor'), { recursive: true });
    writeFileSync(join(root, 'src/client/vendor/unexpected.txt'), 'stale');

    const output = [];
    const result = syncVendor({ root, log: (line) => output.push(line) });
    expect(result.synced.length).toBe(6);
    expect(existsSync(join(root, 'src/client/vendor/unexpected.txt'))).toBe(false);
    expect(
      JSON.parse(readFileSync(join(root, 'src/client/vendor/versions.json'), 'utf8')),
    ).toEqual(FIXTURE_DEPENDENCIES);
    expect(output).toContain(
      `bootstrap ${FIXTURE_DEPENDENCIES.bootstrap} -> src/client/vendor/bootstrap.bundle.min.js`,
    );

    const firstBytes = new Map();
    for (const entry of VENDOR_FILES) {
      const sourceBytes = readFileSync(join(root, 'node_modules', entry.package, entry.upstream));
      const destBytes = readFileSync(join(root, entry.vendored));
      expect(destBytes.equals(sourceBytes)).toBe(true);
      firstBytes.set(entry.vendored, destBytes);
    }

    const second = syncVendor({ root, log: () => {} });
    expect(second.synced.length).toBe(6);
    for (const entry of VENDOR_FILES) {
      expect(readFileSync(join(root, entry.vendored)).equals(firstBytes.get(entry.vendored))).toBe(
        true,
      );
    }
  });

  test('CLI --root succeeds with exit code 0 and syncs the fixture', () => {
    const root = createFixture();
    const script = join(root, 'scripts/sync-vendor.js');
    const result = runCli(root, script);
    expect(result.status).toBe(0);
    expect(result.stdout).toContain(
      `chart.js ${FIXTURE_DEPENDENCIES['chart.js']} -> src/client/vendor/chart.umd.js`,
    );
    for (const entry of VENDOR_FILES) {
      expect(existsSync(join(root, entry.vendored))).toBe(true);
    }
  });

  test('fails when a mapped package is absent from node_modules', () => {
    const root = createFixture({ missingPackage: 'chart.js', destSentinel: true });
    expect(() => syncVendor({ root, log: () => {} })).toThrow(/chart\.js/);
    expect(existsSync(join(root, 'src/client/vendor/sentinel.txt'))).toBe(true);
    expect(existsSync(join(root, 'src/client/vendor/chart.umd.js'))).toBe(false);
    const result = runCli(root);
    expect(result.status).toBe(1);
    expect(result.stderr).toContain('chart.js');
  });

  test('fails when a mapped source file is missing', () => {
    const root = createFixture({
      missingFile: { package: 'handlebars', upstream: 'dist/handlebars.min.js' },
      destSentinel: true,
    });
    expect(() => syncVendor({ root, log: () => {} })).toThrow(/handlebars/);
    expect(() => syncVendor({ root, log: () => {} })).toThrow(/dist\/handlebars\.min\.js/);
    expect(existsSync(join(root, 'src/client/vendor/sentinel.txt'))).toBe(true);
    expect(existsSync(join(root, 'src/client/vendor/handlebars.min.js'))).toBe(false);
  });

  test('fails when a mapped source file is 0 bytes', () => {
    const root = createFixture({
      emptyFile: { package: 'bootstrap', upstream: 'dist/css/bootstrap.min.css' },
      destSentinel: true,
    });
    expect(() => syncVendor({ root, log: () => {} })).toThrow(/bootstrap/);
    expect(() => syncVendor({ root, log: () => {} })).toThrow(/dist\/css\/bootstrap\.min\.css/);
    expect(existsSync(join(root, 'src/client/vendor/sentinel.txt'))).toBe(true);
    expect(existsSync(join(root, 'src/client/vendor/bootstrap.min.css'))).toBe(false);
  });

  test('fails when package.json has an unmapped dependency', () => {
    const root = createFixture({ extraDependency: 'left-pad', destSentinel: true });
    expect(() => syncVendor({ root, log: () => {} })).toThrow(/left-pad/);
    expect(existsSync(join(root, 'src/client/vendor/sentinel.txt'))).toBe(true);
    const result = runCli(root);
    expect(result.status).toBe(1);
    expect(result.stderr).toContain('left-pad');
  });

  test('failing sync does not partially update existing destination files', () => {
    const root = createFixture({ missingPackage: 'requirejs' });
    mkdirSync(join(root, 'src/client/vendor'), { recursive: true });
    writeFileSync(join(root, 'src/client/vendor/bootstrap.bundle.min.js'), 'old-bytes');
    expect(() => syncVendor({ root, log: () => {} })).toThrow();
    expect(readFileSync(join(root, 'src/client/vendor/bootstrap.bundle.min.js'), 'utf8')).toBe(
      'old-bytes',
    );
    expect(readdirSync(join(root, 'src/client/vendor'))).toEqual(['bootstrap.bundle.min.js']);
  });
});

describe('generated vendor files in the repository', () => {
  const pkg = JSON.parse(read('package.json'));

  test('all six destinations exist and equal node_modules bytes', () => {
    for (const entry of VENDOR_FILES) {
      const dest = join(ROOT, entry.vendored);
      expect(
        existsSync(dest),
        `${entry.vendored} is missing — run bun install (or bun scripts/sync-vendor.js)`,
      ).toBe(true);
      const sourceBytes = readFileSync(join(ROOT, 'node_modules', entry.package, entry.upstream));
      const destBytes = readFileSync(dest);
      expect(destBytes.length).toBeGreaterThan(0);
      expect(destBytes.equals(sourceBytes), entry.vendored).toBe(true);
    }
  });

  test('leading banners carry the pinned version and a license notice', () => {
    const bannerRules = [
      {
        vendored: 'src/client/vendor/bootstrap.bundle.min.js',
        dep: 'bootstrap',
        version: /Bootstrap\s+v(\d+\.\d+\.\d+)/,
      },
      {
        vendored: 'src/client/vendor/bootstrap.min.css',
        dep: 'bootstrap',
        version: /Bootstrap\s+v(\d+\.\d+\.\d+)/,
      },
      {
        vendored: 'src/client/vendor/chart.umd.js',
        dep: 'chart.js',
        version: /Chart\.js\s+v(\d+\.\d+\.\d+)/,
      },
      {
        vendored: 'src/client/vendor/handlebars.min.js',
        dep: 'handlebars',
        version: /handlebars\s+v(\d+\.\d+\.\d+)/i,
      },
      {
        vendored: 'src/client/vendor/require.js',
        dep: 'requirejs',
        version: /RequireJS\s+(\d+\.\d+\.\d+)/,
      },
      {
        vendored: 'src/client/vendor/text.js',
        dep: 'requirejs-text',
        version: /@license\s+text\s+(\d+\.\d+\.\d+)/,
      },
    ];
    for (const rule of bannerRules) {
      const path = join(ROOT, rule.vendored);
      expect(existsSync(path), `${rule.vendored} is missing — run bun install`).toBe(true);
      const bytes = readFileSync(path);
      const banner = bytes.subarray(0, 2048).toString('utf8');
      const match = rule.version.exec(banner);
      expect(match, `${rule.vendored} version banner`).not.toBeNull();
      expect(match[1], rule.vendored).toBe(pkg.dependencies[rule.dep]);
      expect(banner, `${rule.vendored} license notice`).toMatch(
        /@license|Licensed under MIT|Released under the MIT/i,
      );
    }
  });
});

describe('generated vendor directory & no CDN', () => {
  test('.gitignore ignores generated vendor and .dockerignore keeps it in the build context', () => {
    const gitignore = read('.gitignore');
    expect(gitignore).toMatch(/^\s*\/?src\/client\/vendor\/\s*$/m);
    const dockerignoreLines = read('.dockerignore')
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter(Boolean);
    expect(dockerignoreLines).not.toContain('src/client/vendor');
    expect(dockerignoreLines).not.toContain('src/client/vendor/');
    expect(dockerignoreLines).not.toContain('/src/client/vendor');
    expect(dockerignoreLines).not.toContain('src/client');
    expect(dockerignoreLines).toContain('bun.lock');
    expect(dockerignoreLines).toContain('scripts');
  });

  test('no file under src/client/vendor is tracked by git', () => {
    const result = spawnSync('git', ['ls-files', '--', 'src/client/vendor'], {
      cwd: ROOT,
      encoding: 'utf8',
    });
    if (result.error || result.status !== 0) {
      // Skip gracefully only if git/.git is unavailable.
      return;
    }
    expect(result.stdout.trim()).toBe('');
  });

  test('client app files contain no vendor CDN hosts and still load local /vendor/*', () => {
    const clientDir = join(ROOT, 'src/client');
    const files = [
      join(clientDir, 'index.html'),
      join(clientDir, 'css/app.css'),
      ...walk(join(clientDir, 'js')).filter(
        (file) => !file.includes(`${join('js', 'bench')}${'/'}`),
      ),
      ...walk(join(clientDir, 'templates')).filter((file) => file.endsWith('.hbs')),
    ];
    for (const file of files) {
      const source = readFileSync(file, 'utf8');
      for (const host of CDN_HOSTS) {
        expect(source, `${file} references ${host}`).not.toContain(host);
      }
    }
    const indexHtml = read('src/client/index.html');
    expect(indexHtml).toContain('/vendor/bootstrap.min.css');
    expect(indexHtml).toContain('/vendor/require.js');
    const bootRequire = read('src/client/js/boot-require.js');
    expect(bootRequire).toContain('/vendor/handlebars.min');
    expect(bootRequire).toContain('/vendor/bootstrap.bundle.min');
    expect(bootRequire).toContain('/vendor/text');
    expect(bootRequire).toContain('/vendor/chart.umd');
  });
});

describe('CI workflow & Dependabot', () => {
  const workflow = read('.github/workflows/deploy.yml');
  const deployJob = jobBlock(workflow, 'deploy');

  test('test job runs bun install --frozen-lockfile then coverage bun test (no explicit sync step)', () => {
    const testJob = jobBlock(workflow, 'test');
    const runs = runLines(testJob);
    expect(runs).toEqual([
      'bun audit --audit-level=high',
      'bun install --frozen-lockfile',
      'bun test --coverage --coverage-reporter=text --coverage-reporter=lcov',
    ]);
    expect(testJob).not.toMatch(/vendor:sync|sync-vendor\.js|postinstall/);
    expect(workflow).not.toMatch(/bun run e2e\b/);
    expect(workflow).not.toMatch(/bun run bench\b/);
  });

  test('deploy job runs checkout, setup-bun, production install, setup-flyctl, deploy in order', () => {
    const testJob = jobBlock(workflow, 'test');
    const testSetupBun = [...testJob.matchAll(/^\s*(?:-\s*)?uses:\s*(oven-sh\/setup-bun@\S+).*$/gm)].map(
      (m) => m[1],
    );
    expect(testSetupBun.length).toBe(1);
    const deploySetupBun = [...deployJob.matchAll(/^\s*(?:-\s*)?uses:\s*(oven-sh\/setup-bun@\S+).*$/gm)].map(
      (m) => m[1],
    );
    expect(deploySetupBun).toEqual(testSetupBun);
    expect(deployJob).toMatch(/^\s+bun-version:\s*"1\.x"\s*$/m);
    expect(runLines(deployJob)).toEqual([
      'bun install --frozen-lockfile --production',
      'flyctl deploy --remote-only --ha=false',
    ]);
    expect(deployJob).not.toMatch(/vendor:sync|sync-vendor\.js|postinstall/);
    const order = [
      'actions/checkout@',
      'oven-sh/setup-bun@',
      'bun install --frozen-lockfile --production',
      'superfly/flyctl-actions/setup-flyctl@',
      'flyctl deploy --remote-only --ha=false',
    ].map((needle) => {
      const index = deployJob.indexOf(needle);
      expect(index, `deploy job missing ${needle}`).toBeGreaterThanOrEqual(0);
      return index;
    });
    for (let i = 1; i < order.length; i += 1) {
      expect(order[i]).toBeGreaterThan(order[i - 1]);
    }
  });

  test('workflow keeps least-privilege permissions, pinned actions and deploy rules', () => {
    expect(workflow).toMatch(/^permissions:\s*$/m);
    expect(workflow).toMatch(/^\s+contents: read\s*$/m);
    expect(workflow).not.toMatch(/permissions:[^\n]*write/);
    expect(workflow).not.toMatch(/contents:\s*write|packages:\s*write|actions:\s*write|id-token/);
    for (const line of workflow.split(/\r?\n/)) {
      const match = line.match(/^\s*(?:-\s*)?uses:\s*(.+?)\s*$/);
      if (match) expect(match[1]).toMatch(/^[^@\s]+@[0-9a-f]{40}\s+#\s+v?\d[\w.-]*$/);
    }
    expect(workflow).toMatch(/^\s+bun-version:\s*"1\.x"\s*$/m);
    expect(deployJob).toMatch(/^\s+needs:\s*\[test,\s*sonar\]\s*$/m);
    expect(deployJob).toMatch(/^\s+if:.*github\.ref == 'refs\/heads\/main'.*github\.event_name == 'push'.*github\.event_name == 'workflow_dispatch'.*$/m);
    expect(deployJob).toMatch(/^\s+group:\s*fly-deploy-buujai\s*$/m);
    expect(deployJob).toMatch(/^\s+cancel-in-progress:\s*false\s*$/m);
    expect(workflow).not.toMatch(/cancel-in-progress:\s*true/);
    expect(runLines(deployJob)).toContain('flyctl deploy --remote-only --ha=false');
    expect((workflow.match(/fly(?:ctl)? deploy --remote-only --ha=false/g) || []).length).toBe(1);
    expect(deployJob).toMatch(
      /^\s+FLY_API_TOKEN:\s*\$\{\{\s*secrets\.FLY_API_TOKEN\s*\}\}\s*$/m,
    );
    const refs = [...workflow.matchAll(/secrets\.([A-Za-z0-9_]+)/g)].map((m) => m[1]);
    expect(new Set(refs)).toEqual(new Set(['FLY_API_TOKEN', 'SONAR_TOKEN']));
    for (const run of runLines(workflow)) {
      expect(run).not.toMatch(/FLY_API_TOKEN|SONAR_TOKEN|secrets\./);
    }
  });

  test('Dependabot keeps three ecosystems, limits, grouping and no secrets', () => {
    const dependabot = read('.github/dependabot.yml');
    const entries = dependabotEntries(dependabot);
    const byEco = new Map(entries.map((entry) => [entry.ecosystem, entry]));
    expect(entries.map((entry) => entry.ecosystem).sort()).toEqual([
      'bun',
      'docker',
      'github-actions',
    ]);
    expect((dependabot.match(/package-ecosystem:/g) || []).length).toBe(3);
    for (const entry of entries) {
      expect(entry.text).toMatch(/^\s+directory:\s*"\/"\s*$/m);
      expect(entry.text).toMatch(/^\s+target-branch:\s*"main"\s*$/m);
      expect(entry.text).toMatch(/^\s+interval:\s*"weekly"\s*$/m);
    }
    const limits = Object.fromEntries(
      entries.map((entry) => [
        entry.ecosystem,
        Number((entry.text.match(/open-pull-requests-limit:\s*(\d+)/) || [])[1]),
      ]),
    );
    expect(limits).toEqual({ bun: 3, 'github-actions': 3, docker: 2 });

    const bun = byEco.get('bun');
    expect(bun.text).not.toMatch(/\bdependency-type\s*:/);
    expect(bun.text).not.toMatch(/^\s+allow:\s*$/m);
    expect(bun.text).toMatch(/^\s+dev-minor-patch:\s*$/m);
    expect(bun.text).toMatch(/^\s+patterns:\s*$/m);
    expect(bun.text).toMatch(/^\s+-\s+"\*"\s*$/m);
    expect(bun.text).toMatch(/^\s+-\s+"minor"\s*$/m);
    expect(bun.text).toMatch(/^\s+-\s+"patch"\s*$/m);

    expect(byEco.get('docker').text).not.toMatch(/groups:/);
    expect(dependabot).not.toMatch(/\$\{\{\s*secrets\./);
    expect(dependabot).not.toMatch(/^\s*registries:\s*$/m);
    expect(dependabot).not.toMatch(/multi-ecosystem-groups|auto-merge/i);
    expect(dependabot).not.toMatch(/^\s*(?:password|token)\s*:/im);
  });

  test('no custom updater workflow, vendor lockfile or updater script exists', () => {
    expect(existsSync(join(ROOT, '.github/workflows/update-vendor.yml'))).toBe(false);
    expect(existsSync(join(ROOT, 'vendor.lock.json'))).toBe(false);
    expect(existsSync(join(ROOT, 'scripts/update-vendor.js'))).toBe(false);
  });
});

describe('documentation', () => {
  test('AGENTS.md documents pinned single-stage image, generated vendor sync and deploy rules', () => {
    const agents = read('AGENTS.md');
    expect(agents).toContain('027');
    expect(agents).toMatch(/oven\/bun:<X\.Y\.Z>@sha256:/);
    expect(agents).toMatch(/single-stage/i);
    expect(agents).not.toMatch(/two-stage/i);
    expect(agents).toContain('Dockerfile');
    expect(agents).toContain('scripts/sync-vendor.js');
    expect(agents).toContain('postinstall');
    expect(agents).not.toContain('vendor:sync');
    expect(agents).toContain('src/client/vendor/');
    expect(agents).toMatch(/git-ignored/);
    expect(agents).toMatch(/five[^\n]*browser|browser[^\n]*five/i);
    expect(agents).toMatch(/build-time\s+vendoring sources/i);
    expect(agents).toMatch(/final (?:Docker )?image has no `node_modules`/);
    expect(agents).toMatch(/deploy job[^\n]*(?:production install|--production)/i);
    expect(agents).toMatch(/requires\s+`bun install` first/i);
    expect(agents).toMatch(/never run `flyctl`/i);
    expect(agents).toMatch(/gh workflow run|trigger the workflow/);
    expect(agents).toMatch(/Agents never deploy or touch production/);
  });

  test('019 has the 027 revised-by note, pinned single-stage Dockerfile and updated .dockerignore', () => {
    const spec = read('docs/requirements/019-fly-io-deployment.md');
    expect(spec).toMatch(/Revised by: `027-vendor-and-base-image-updates\.md`/);
    // Docs may lag behind a Dependabot bump: assert the pinned tag+digest
    // format/placeholder, never a literal current version or digest.
    expect(spec).toMatch(
      /FROM oven\/bun:(?:<[^>]+>|\d+\.\d+\.\d+)@sha256:(?:<[^>]+>|[0-9a-f]{64})/,
    );
    expect(spec).toMatch(/single-stage/i);
    expect(spec).not.toMatch(/AS vendor/);
    expect(spec).not.toMatch(/RUN bun install --frozen-lockfile --production/);
    expect(spec).not.toMatch(/COPY --from=vendor/);
    expect(spec).not.toMatch(/no explicit sync/i);
    expect(spec).toMatch(/no `bun install`, no `node_modules`/i);
    expect(spec).toMatch(/no\s+dev dependencies/i);
    expect(spec).toMatch(/no vendor stage/i);
    expect(spec).toMatch(/manual deploy requires `bun install`/i);
    const dockerignoreSectionMatch = spec.match(/### `\.dockerignore`\s*\n\s*```\n([\s\S]*?)```/);
    expect(dockerignoreSectionMatch).not.toBeNull();
    const listing = dockerignoreSectionMatch[1]
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter(Boolean);
    expect(listing).not.toContain('src/client/vendor');
    expect(listing).not.toContain('src/client/vendor/');
    expect(listing).toContain('bun.lock');
    expect(listing).toContain('scripts');
  });

  test('026 has the 027 revised-by note, pinned image wording, original test steps and deploy-job install', () => {
    const spec = read('docs/requirements/026-github-actions-deploy.md');
    expect(spec).toMatch(/Revised by: `027-vendor-and-base-image-updates\.md`/);
    // Assert the pinned tag+digest format/placeholder, not a literal digest or
    // version, so docs may lag behind a Dependabot bump without failing tests.
    expect(spec).toMatch(/oven\/bun:(?:<X\.Y\.Z>|<[^>]+>|\d+\.\d+\.\d+)@sha256:(?:<digest>|<[^>]+>|[0-9a-f]{64})/);
    expect(spec).toMatch(/browser\s+libraries[\s\S]{0,120}`dependencies`/);
    expect(spec).toMatch(
      /-\s*run:\s*bun install --frozen-lockfile\s*\n\s*-\s*run:\s*bun test\b/,
    );
    expect(spec).toMatch(
      /-\s*run:\s*bun install --frozen-lockfile --production\s*\n\s*-\s*uses:\s*superfly\/flyctl-actions\/setup-flyctl@/,
    );
    expect(spec).not.toMatch(/bun run vendor:sync/);
  });

  test('024 notes generated verbatim vendor files with license banners guarded by tests', () => {
    const spec = read('docs/requirements/024-license.md');
    expect(spec).toMatch(/Revised by: `027-vendor-and-base-image-updates\.md`/);
    expect(spec).toMatch(/MIT-licensed npm packages/);
    expect(spec).toContain('scripts/sync-vendor.js');
    expect(spec).toMatch(/copies upstream bytes verbatim/);
    expect(spec).toMatch(/license banners/);
    expect(spec).toContain('tests/vendor.test.js');
  });

  test('README quick-start reflects browser libraries and generated src/client/vendor/', () => {
    const readme = read('README.md');
    expect(readme).not.toContain('dev/test dependencies only');
    const installLine = readme
      .split(/\r?\n/)
      .find((line) => line.includes('bun install'));
    expect(installLine).toBeDefined();
    expect(installLine).toContain('src/client/vendor/');
    expect(installLine).toMatch(/browser librar/i);
  });

  test('027 spec exists and is non-empty', () => {
    const spec = read('docs/requirements/027-vendor-and-base-image-updates.md');
    expect(spec.trim().length).toBeGreaterThan(0);
  });
});
