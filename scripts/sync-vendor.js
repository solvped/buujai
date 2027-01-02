#!/usr/bin/env bun
import {
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

/**
 * Exact mapping from pinned npm packages in `package.json` `dependencies` to
 * the browser files served from `src/client/vendor/` (spec 027).
 */
export const VENDOR_FILES = [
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

/**
 * Generated `{ package: version }` map that the About panel reads, so license
 * entries never need a hand-maintained version number.
 */
export const VERSIONS_FILE = 'src/client/vendor/versions.json';

const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');

function isInside(root, target) {
  const rel = relative(root, target);
  return rel !== '' && !rel.startsWith('..') && !rel.startsWith('/');
}

function readPackageJson(root) {
  const pkgPath = join(root, 'package.json');
  let text;
  try {
    text = readFileSync(pkgPath, 'utf8');
  } catch (err) {
    throw new Error(`sync-vendor: cannot read package.json at ${pkgPath}: ${err.message}`);
  }
  let pkg;
  try {
    pkg = JSON.parse(text);
  } catch (err) {
    throw new Error(`sync-vendor: invalid package.json at ${pkgPath}: ${err.message}`);
  }
  const dependencies = pkg && typeof pkg.dependencies === 'object' && pkg.dependencies !== null
    ? pkg.dependencies
    : null;
  if (!dependencies) {
    throw new Error(`sync-vendor: package.json at ${pkgPath} has no dependencies object`);
  }
  return { pkg, dependencies };
}

function validateMapping(dependencies) {
  const mappedPackages = new Set(VENDOR_FILES.map((entry) => entry.package));
  for (const name of Object.keys(dependencies)) {
    if (!mappedPackages.has(name)) {
      throw new Error(
        `sync-vendor: unmapped dependency "${name}" in package.json dependencies (add it to VENDOR_FILES)`,
      );
    }
  }
  for (const name of mappedPackages) {
    if (!Object.prototype.hasOwnProperty.call(dependencies, name)) {
      throw new Error(
        `sync-vendor: mapped package "${name}" is missing from package.json dependencies`,
      );
    }
  }
}

/**
 * Synchronize vendored browser files from `node_modules` into
 * `src/client/vendor/`. Validates every source before writing any destination.
 *
 * @param {{ root?: string, log?: (line: string) => void }} [options]
 * @returns {{ root: string, synced: Array<{ package: string, version: string, upstream: string, vendored: string }> }}
 */
export function syncVendor({ root = REPO_ROOT, log = console.log } = {}) {
  const rootDir = resolve(root);
  const { dependencies } = readPackageJson(rootDir);
  validateMapping(dependencies);

  const plan = [];
  for (const entry of VENDOR_FILES) {
    const version = dependencies[entry.package];
    const packageDir = join(rootDir, 'node_modules', entry.package);
    if (!existsSync(packageDir) || !statSync(packageDir).isDirectory()) {
      throw new Error(
        `sync-vendor: missing package "${entry.package}" in ${join(rootDir, 'node_modules')} (run bun install)`,
      );
    }
    const sourcePath = join(packageDir, entry.upstream);
    if (!existsSync(sourcePath) || !statSync(sourcePath).isFile()) {
      throw new Error(
        `sync-vendor: missing upstream file "${entry.upstream}" for package "${entry.package}" at ${sourcePath}`,
      );
    }
    const bytes = readFileSync(sourcePath);
    if (bytes.length === 0) {
      throw new Error(
        `sync-vendor: empty upstream file "${entry.upstream}" for package "${entry.package}" at ${sourcePath}`,
      );
    }
    const destPath = join(rootDir, entry.vendored);
    if (!isInside(rootDir, destPath)) {
      throw new Error(`sync-vendor: destination escapes root: ${entry.vendored}`);
    }
    plan.push({ ...entry, version, sourcePath, destPath, bytes });
  }

  const versions = Object.fromEntries(plan.map((item) => [item.package, item.version]));
  const versionsPath = join(rootDir, VERSIONS_FILE);

  const destDirs = new Set(plan.map((item) => dirname(item.destPath)));
  for (const dir of destDirs) mkdirSync(dir, { recursive: true });

  for (const item of plan) {
    let existing = null;
    if (existsSync(item.destPath) && statSync(item.destPath).isFile()) {
      existing = readFileSync(item.destPath);
    }
    if (!existing || !existing.equals(item.bytes)) {
      writeFileSync(item.destPath, item.bytes);
    }
  }

  writeFileSync(versionsPath, `${JSON.stringify(versions, null, 2)}\n`);

  const expected = new Set([...plan.map((item) => item.destPath), versionsPath]);
  for (const dir of destDirs) {
    for (const name of readdirSync(dir)) {
      const full = join(dir, name);
      if (!expected.has(full)) {
        rmSync(full, { recursive: true, force: true });
      }
    }
  }

  for (const item of plan) {
    log(`${item.package} ${item.version} -> ${item.vendored}`);
  }

  return {
    root: rootDir,
    synced: plan.map(({ package: packageName, version, upstream, vendored }) => ({
      package: packageName,
      version,
      upstream,
      vendored,
    })),
  };
}

/**
 * CLI entry point. Parses `--root <dir>` (or `--root=<dir>`) and returns an
 * exit code (`0` success, `1` error).
 *
 * @param {string[]} [argv]
 * @param {{ log?: (line: string) => void, error?: (line: string) => void }} [deps]
 * @returns {number}
 */
export function main(argv = process.argv.slice(2), deps = {}) {
  const log = deps.log ?? console.log;
  const error = deps.error ?? console.error;
  let root = REPO_ROOT;
  try {
    for (let i = 0; i < argv.length; i += 1) {
      const arg = argv[i];
      if (arg === '--root') {
        const value = argv[i + 1];
        if (!value || value.startsWith('--')) {
          throw new Error('sync-vendor: --root requires a directory argument');
        }
        root = resolve(value);
        i += 1;
      } else if (arg.startsWith('--root=')) {
        const value = arg.slice('--root='.length);
        if (!value) throw new Error('sync-vendor: --root requires a directory argument');
        root = resolve(value);
      } else {
        throw new Error(`sync-vendor: unknown argument "${arg}"`);
      }
    }
    syncVendor({ root, log });
    return 0;
  } catch (err) {
    error(err instanceof Error ? err.message : String(err));
    return 1;
  }
}

if (import.meta.main) {
  process.exitCode = main();
}
