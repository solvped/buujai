/**
 * Pure CLI argument parsing for the screenshot CLI (`031`, `bun run shot`).
 *
 * No filesystem or browser access: `bun test` exercises this module directly.
 */

/** Exit code for usage / missing-browser errors (031). */
export const USAGE_EXIT_CODE = 2;

/** Supported browser engines. */
export const BROWSERS = ['firefox', 'chromium'];

/** Supported themes. */
export const THEMES = ['light', 'dark'];

/** Supported seed modes. */
export const SEEDS = ['demo', 'empty'];

/** Default per-capture timeout in milliseconds. */
export const DEFAULT_TIMEOUT_MS = 30000;

/** Default capture viewport. */
export const DEFAULT_VIEWPORT = { width: 1280, height: 800 };

/** Allowed viewport dimension range. */
export const MIN_VIEWPORT_DIMENSION = 320;
export const MAX_VIEWPORT_DIMENSION = 7680;

const KEBAB_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

/**
 * Usage error carrying the runner exit code (2).
 */
export class UsageError extends Error {
  /** @param {string} message */
  constructor(message) {
    super(message);
    this.name = 'UsageError';
    this.exitCode = USAGE_EXIT_CODE;
  }
}

/** @param {string} value @returns {string} */
function normalizeRoute(value) {
  if (value === '') throw new UsageError('--route requires a hash route');
  if (value.startsWith('#/')) return value;
  if (value.startsWith('/')) return '#' + value;
  throw new UsageError('--route must start with "#/" or "/": "' + value + '"');
}

/**
 * Parse shot CLI arguments.
 *
 * Modes (exactly one required): `--list`, `--scene=<id[,id...]>|all`,
 * `--route=<hash>`, `--script=<file>`.
 *
 * Options: `--out=<file>`, `--out-dir=<dir>`, `--seed=demo|empty`,
 * `--logged-out`, `--theme=light|dark`, `--viewport=<W>x<H>`, `--full-page`,
 * `--browser=firefox|chromium`, `--wait-for=<selector>`, `--wait-ms=<n>`,
 * `--timeout=<ms>`.
 *
 * When `opts.validSceneIds` is provided, ids in `--scene` are validated against
 * it and unknown ids produce a `UsageError` listing the valid ids.
 *
 * @param {string[]} argv
 * @param {{validSceneIds?: string[]}} [opts]
 * @returns {{
 *   mode: 'list'|'scene'|'route'|'script',
 *   list: boolean,
 *   route: string|null,
 *   scene: 'all'|string[]|null,
 *   script: string|null,
 *   out: string|null,
 *   outDir: string|null,
 *   seed: 'demo'|'empty',
 *   seedExplicit: boolean,
 *   loggedOut: boolean,
 *   theme: 'light'|'dark',
 *   viewport: {width: number, height: number},
 *   fullPage: boolean,
 *   browser: string,
 *   waitFor: string|null,
 *   waitMs: number,
 *   timeout: number,
 * }}
 * @throws {UsageError}
 */
export function parseArgs(argv, opts = {}) {
  const validSceneIds = Array.isArray(opts.validSceneIds) ? opts.validSceneIds : null;
  const seenFlags = new Set();

  const config = {
    mode: null,
    list: false,
    route: null,
    scene: null,
    script: null,
    out: null,
    outDir: null,
    seed: 'demo',
    seedExplicit: false,
    loggedOut: false,
    theme: 'light',
    viewport: { width: DEFAULT_VIEWPORT.width, height: DEFAULT_VIEWPORT.height },
    fullPage: false,
    browser: 'firefox',
    waitFor: null,
    waitMs: 0,
    timeout: DEFAULT_TIMEOUT_MS,
  };

  for (const arg of argv) {
    if (arg === '--list') {
      if (seenFlags.has('list')) throw new UsageError('Duplicate flag: --list');
      seenFlags.add('list');
      config.list = true;
      continue;
    }
    if (arg === '--logged-out') {
      seenFlags.add('logged-out');
      config.loggedOut = true;
      continue;
    }
    if (arg === '--full-page') {
      seenFlags.add('full-page');
      config.fullPage = true;
      continue;
    }
    if (!arg.startsWith('--')) {
      throw new UsageError('Unexpected argument: ' + arg);
    }
    const eq = arg.indexOf('=');
    if (eq === -1) {
      throw new UsageError('Unknown flag or missing value: ' + arg);
    }
    const key = arg.slice(2, eq);
    const value = arg.slice(eq + 1);
    seenFlags.add(key);

    if (key === 'list' || key === 'logged-out' || key === 'full-page') {
      throw new UsageError('Flag --' + key + ' does not take a value');
    }
    if (value === '') {
      throw new UsageError('--' + key + ' requires a value');
    }

    if (key === 'scene') {
      if (value === 'all') {
        config.scene = 'all';
      } else {
        const parts = value.split(',');
        const seen = new Set();
        const ids = [];
        for (const raw of parts) {
          const id = raw.trim();
          if (!id) throw new UsageError('--scene contains an empty scene id');
          if (validSceneIds) {
            if (validSceneIds.indexOf(id) === -1) {
              throw new UsageError(
                'Unknown scene id: "' + id + '". Valid scene ids: ' + validSceneIds.join(', ')
              );
            }
          } else if (!KEBAB_RE.test(id)) {
            throw new UsageError('Scene id must be kebab-case: "' + id + '"');
          }
          if (!seen.has(id)) {
            seen.add(id);
            ids.push(id);
          }
        }
        config.scene = ids;
      }
    } else if (key === 'route') {
      config.route = normalizeRoute(value);
    } else if (key === 'script') {
      config.script = value;
    } else if (key === 'out') {
      config.out = value;
    } else if (key === 'out-dir') {
      config.outDir = value;
    } else if (key === 'seed') {
      if (SEEDS.indexOf(value) === -1) {
        throw new UsageError('Unknown seed: "' + value + '" (valid: ' + SEEDS.join(', ') + ')');
      }
      config.seed = value;
      config.seedExplicit = true;
    } else if (key === 'theme') {
      if (THEMES.indexOf(value) === -1) {
        throw new UsageError('Unknown theme: "' + value + '" (valid: ' + THEMES.join(', ') + ')');
      }
      config.theme = value;
    } else if (key === 'viewport') {
      const match = /^(\d+)x(\d+)$/.exec(value);
      if (!match) {
        throw new UsageError('--viewport must be <width>x<height>: "' + value + '"');
      }
      const width = Number(match[1]);
      const height = Number(match[2]);
      if (
        !Number.isSafeInteger(width) ||
        !Number.isSafeInteger(height) ||
        width < MIN_VIEWPORT_DIMENSION ||
        width > MAX_VIEWPORT_DIMENSION ||
        height < MIN_VIEWPORT_DIMENSION ||
        height > MAX_VIEWPORT_DIMENSION
      ) {
        throw new UsageError(
          '--viewport dimensions must be integers between ' +
            MIN_VIEWPORT_DIMENSION +
            ' and ' +
            MAX_VIEWPORT_DIMENSION +
            ': "' +
            value +
            '"'
        );
      }
      config.viewport = { width, height };
    } else if (key === 'browser') {
      if (BROWSERS.indexOf(value) === -1) {
        throw new UsageError(
          'Unknown browser: "' + value + '" (valid: ' + BROWSERS.join(', ') + ')'
        );
      }
      config.browser = value;
    } else if (key === 'wait-for') {
      config.waitFor = value;
    } else if (key === 'wait-ms') {
      if (!/^\d+$/.test(value)) {
        throw new UsageError('--wait-ms must be a non-negative integer: "' + value + '"');
      }
      const waitMs = Number(value);
      if (!Number.isSafeInteger(waitMs)) {
        throw new UsageError('--wait-ms must be a safe integer: "' + value + '"');
      }
      config.waitMs = waitMs;
    } else if (key === 'timeout') {
      if (!/^[1-9]\d*$/.test(value)) {
        throw new UsageError('--timeout must be a positive integer: "' + value + '"');
      }
      const timeout = Number(value);
      if (!Number.isSafeInteger(timeout)) {
        throw new UsageError('--timeout must be a safe integer: "' + value + '"');
      }
      config.timeout = timeout;
    } else {
      throw new UsageError('Unknown flag: --' + key);
    }
  }

  const modes = [];
  if (config.list) modes.push('--list');
  if (config.scene !== null) modes.push('--scene');
  if (config.route !== null) modes.push('--route');
  if (config.script !== null) modes.push('--script');
  if (modes.length === 0) {
    throw new UsageError('Exactly one mode is required: --list, --scene, --route or --script');
  }
  if (modes.length > 1) {
    throw new UsageError('Modes are mutually exclusive: ' + modes.join(', '));
  }
  config.mode =
    modes[0] === '--list' ? 'list' : modes[0] === '--scene' ? 'scene' : modes[0] === '--route' ? 'route' : 'script';

  // README scenes share a uniform 1280x1200 viewport unless overridden.
  if (config.mode === 'scene' && !seenFlags.has('viewport')) {
    config.viewport = { width: 1280, height: 1200 };
  }

  if (config.mode !== 'route') {
    if (seenFlags.has('out')) {
      throw new UsageError('--out is only valid with --route');
    }
    if (seenFlags.has('wait-for')) {
      throw new UsageError('--wait-for is only valid with --route');
    }
    if (seenFlags.has('wait-ms')) {
      throw new UsageError('--wait-ms is only valid with --route');
    }
  }

  if (config.mode !== 'route' && config.mode !== 'script' && seenFlags.has('full-page')) {
    throw new UsageError('--full-page is only valid with --route or --script');
  }

  if (config.loggedOut && config.seedExplicit && config.seed === 'demo') {
    throw new UsageError('--logged-out conflicts with --seed=demo');
  }

  return config;
}
