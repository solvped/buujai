/**
 * Browser/context factory and per-scenario invariant listeners (`015`).
 *
 * `playwright` is imported dynamically after `PLAYWRIGHT_BROWSERS_PATH` has
 * been defaulted to `<repo>/tmp/pw-browsers`, so `--list` and the unit-test
 * harness never load or launch a browser.
 */
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');

/** Absolute default browser install directory (git-ignored `tmp/`). */
export function defaultBrowsersPath() {
  return path.join(ROOT, 'tmp', 'pw-browsers');
}

/**
 * Ensure `PLAYWRIGHT_BROWSERS_PATH` is set before `playwright` is loaded.
 * @returns {string}
 */
export function ensureBrowsersPath() {
  if (!process.env.PLAYWRIGHT_BROWSERS_PATH) {
    process.env.PLAYWRIGHT_BROWSERS_PATH = defaultBrowsersPath();
  }
  return process.env.PLAYWRIGHT_BROWSERS_PATH;
}

/**
 * Launch the selected Playwright browser (headless by default).
 * @param {{browser?: string, headed?: boolean}} [opts]
 * @returns {Promise<import('playwright').Browser>}
 */
export async function launchBrowser(opts = {}) {
  ensureBrowsersPath();
  const browserName = opts.browser || 'firefox';
  const playwright = await import('playwright');
  const browserType = playwright[browserName];
  if (!browserType || typeof browserType.launch !== 'function') {
    throw new Error('Unsupported browser: ' + browserName);
  }
  return browserType.launch({ headless: !opts.headed });
}

/**
 * Whether a launch error looks like a missing browser executable/install.
 * @param {unknown} err
 * @returns {boolean}
 */
export function isMissingBrowserError(err) {
  const text = String((err && err.message) || err || '');
  return /Executable doesn't exist|Please run the following command to download new browsers|playwright install|Looks like Playwright was just installed|Failed to launch/i.test(
    text
  );
}

/**
 * Create a fresh browser context (1280x800, en-US, UTC, light, downloads on)
 * and a new page.
 * @param {import('playwright').Browser} browser
 * @param {{timeout?: number}} [opts]
 * @returns {Promise<{context: import('playwright').BrowserContext, page: import('playwright').Page}>}
 */
export async function createScenarioContext(browser, opts = {}) {
  const context = await browser.newContext({
    viewport: { width: 1280, height: 800 },
    locale: 'en-US',
    timezoneId: 'UTC',
    colorScheme: 'light',
    acceptDownloads: true,
  });
  const page = await context.newPage();
  if (opts.timeout) page.setDefaultTimeout(opts.timeout);
  return { context, page };
}

/**
 * Match an allowed-status path pattern (exact pathname, `*` suffix prefix, or
 * RegExp).
 * @param {string|RegExp} pattern
 * @param {string} pathname
 * @returns {boolean}
 */
function matchesPathPattern(pattern, pathname) {
  if (pattern instanceof RegExp) return pattern.test(pathname);
  const text = String(pattern);
  if (text.endsWith('*')) return pathname.startsWith(text.slice(0, -1));
  return pathname === text;
}

/**
 * Attach automatic per-scenario invariants:
 * - `pageerror` always fails;
 * - `console.error` fails unless it is a `Failed to load resource` message or
 *   matched by an `allowConsole` pattern;
 * - every request must be same-origin as `baseURL` (blob:/data:/about: are
 *   allowed for downloads);
 * - same-origin `/api/*` responses >= 400 fail unless allowed via
 *   `allowStatus`, `/api/*` >= 500 always fail, and static responses >= 400
 *   always fail.
 *
 * @param {import('playwright').Page} page
 * @param {{baseURL: string}} opts
 * @returns {{
 *   violations: string[],
 *   responses: Array<{method: string, url: string, path: string, status: number}>,
 *   allowedStatusEntries: Array<{method: string, pattern: string|RegExp, status: number}>,
 *   allowedConsolePatterns: Array<string|RegExp>,
 *   allowedStatusMatches: number,
 *   allowStatus: (method: string, pattern: string|RegExp, status: number) => void,
 *   allowConsole: (pattern: string|RegExp) => void,
 *   check: () => string[],
 * }}
 */
export function attachInvariants(page, opts) {
  const baseBaseURL = opts.baseURL;
  const baseOrigin = new URL(baseBaseURL).origin;
  const violations = [];
  const responses = [];
  const allowedStatusEntries = [];
  const allowedConsolePatterns = [];
  const recorder = {
    violations,
    responses,
    allowedStatusEntries,
    allowedConsolePatterns,
    allowedStatusMatches: 0,
    allowStatus(method, pattern, status) {
      allowedStatusEntries.push({
        method: String(method || 'GET').toUpperCase(),
        pattern,
        status: Number(status),
      });
    },
    allowConsole(pattern) {
      allowedConsolePatterns.push(pattern);
    },
    check() {
      return violations.slice();
    },
  };

  function consoleAllowed(text) {
    for (const pattern of allowedConsolePatterns) {
      if (pattern instanceof RegExp) {
        if (pattern.test(text)) return true;
      } else if (text.includes(String(pattern))) {
        return true;
      }
    }
    return false;
  }

  page.on('pageerror', (err) => {
    violations.push('page error: ' + (err && err.message ? err.message : String(err)));
  });

  page.on('console', (msg) => {
    if (msg.type() !== 'error') return;
    const text = msg.text();
    if (text.startsWith('Failed to load resource')) return;
    if (consoleAllowed(text)) return;
    violations.push('console error: ' + text);
  });

  page.on('request', (request) => {
    const url = request.url();
    if (url.startsWith('blob:') || url.startsWith('data:') || url.startsWith('about:')) return;
    let parsed;
    try {
      parsed = new URL(url);
    } catch {
      violations.push('invalid request URL');
      return;
    }
    if (parsed.origin !== baseOrigin) {
      violations.push('external request: ' + url);
    }
  });

  page.on('response', (response) => {
    const url = response.url();
    let parsed;
    try {
      parsed = new URL(url);
    } catch {
      return;
    }
    if (parsed.origin !== baseOrigin) return;
    const request = response.request();
    const method = request.method();
    const pathname = parsed.pathname;
    const status = response.status();
    responses.push({ method, url, path: pathname, status });

    if (status < 400) return;
    if (pathname === '/api' || pathname.startsWith('/api/')) {
      if (status >= 500) {
        violations.push('api ' + method + ' ' + pathname + ' failed with ' + status);
        return;
      }
      const allowed = allowedStatusEntries.some(
        (entry) =>
          entry.method === method.toUpperCase() &&
          entry.status === status &&
          matchesPathPattern(entry.pattern, pathname)
      );
      if (allowed) {
        recorder.allowedStatusMatches += 1;
      } else {
        violations.push('api ' + method + ' ' + pathname + ' failed with ' + status);
      }
      return;
    }
    violations.push('static ' + method + ' ' + pathname + ' failed with ' + status);
  });

  return recorder;
}
