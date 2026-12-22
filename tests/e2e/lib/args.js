/**
 * Pure CLI argument parsing for the project-local e2e runner (`015`).
 *
 * No filesystem or browser access: `bun test` exercises this module directly.
 */

/** Exit code for usage / missing-browser errors (015). */
export const USAGE_EXIT_CODE = 2;

/** Supported browser engines. */
export const BROWSERS = ['firefox', 'chromium'];

/** Default per-scenario timeout in milliseconds. */
export const DEFAULT_TIMEOUT_MS = 30000;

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

/**
 * Parse e2e CLI arguments.
 *
 * Flags: `--only=<id[,id...]>`, `--browser=firefox|chromium`, `--headed`,
 * `--list`, `--timeout=<ms>`, `--no-artifacts`.
 *
 * When `opts.validIds` is provided, ids in `--only` are validated against it
 * and unknown ids produce a `UsageError` listing the valid ids.
 *
 * @param {string[]} argv
 * @param {{validIds?: string[]}} [opts]
 * @returns {{browser: string, headless: boolean, timeout: number, only: string[]|null, list: boolean, noArtifacts: boolean}}
 * @throws {UsageError}
 */
export function parseArgs(argv, opts = {}) {
  const config = {
    browser: 'firefox',
    headless: true,
    timeout: DEFAULT_TIMEOUT_MS,
    only: null,
    list: false,
    noArtifacts: false,
  };
  const validIds = Array.isArray(opts.validIds) ? opts.validIds : null;

  for (const arg of argv) {
    if (arg === '--headed') {
      config.headless = false;
      continue;
    }
    if (arg === '--list') {
      config.list = true;
      continue;
    }
    if (arg === '--no-artifacts') {
      config.noArtifacts = true;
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

    if (key === 'only') {
      if (value === '') throw new UsageError('--only requires at least one scenario id');
      const parts = value.split(',');
      const seen = new Set();
      const ids = [];
      for (const raw of parts) {
        const id = raw.trim();
        if (!id) throw new UsageError('--only contains an empty scenario id');
        if (validIds && validIds.indexOf(id) === -1) {
          throw new UsageError(
            'Unknown scenario id in --only: "' + id + '". Valid scenario ids: ' + validIds.join(', ')
          );
        }
        if (!seen.has(id)) {
          seen.add(id);
          ids.push(id);
        }
      }
      config.only = ids;
    } else if (key === 'browser') {
      if (BROWSERS.indexOf(value) === -1) {
        throw new UsageError(
          'Unknown browser: "' + value + '" (valid: ' + BROWSERS.join(', ') + ')'
        );
      }
      config.browser = value;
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

  return config;
}
