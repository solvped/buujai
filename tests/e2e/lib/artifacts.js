/**
 * Run directories, summary artifacts and console summary lines for the e2e
 * runner (`015`).
 *
 * Zero-knowledge rule: summaries, console lines and failure messages must
 * never contain Secret Keys, passwords, session tokens/cookies, vault
 * envelopes/ciphertext, seeded transaction titles or recovery-kit contents.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');

/** @param {unknown} value @returns {string} */
function pad2(value) {
  return String(value).padStart(2, '0');
}

/**
 * UTC run id like `20261222T173000Z`.
 * @param {Date} [date]
 * @returns {string}
 */
export function runIdFor(date = new Date()) {
  return (
    date.getUTCFullYear() +
    pad2(date.getUTCMonth() + 1) +
    pad2(date.getUTCDate()) +
    'T' +
    pad2(date.getUTCHours()) +
    pad2(date.getUTCMinutes()) +
    pad2(date.getUTCSeconds()) +
    'Z'
  );
}

/**
 * Allocate a run id whose directory does not exist yet. When two runs start in
 * the same UTC second, the id advances to the next free second so each run gets
 * its own directory.
 * @param {string} outDir
 * @param {Date} [now]
 * @returns {string}
 */
export function createRunId(outDir, now = new Date()) {
  let date = new Date(now.getTime());
  const base = path.resolve(outDir);
  for (let i = 0; i < 3600; i++) {
    const id = runIdFor(date);
    if (!fs.existsSync(path.join(base, id))) return id;
    date = new Date(date.getTime() + 1000);
  }
  throw new Error('Could not allocate a unique e2e run id');
}

/**
 * Create (idempotently) the run directory.
 * @param {string} outDir
 * @param {string} runId
 * @returns {string} absolute run directory path
 */
export function ensureRunDir(outDir, runId) {
  const runDir = path.join(path.resolve(outDir), runId);
  fs.mkdirSync(runDir, { recursive: true });
  return runDir;
}

/**
 * Convert a file path to a repo-relative POSIX path. Returns null for paths
 * outside the repository root.
 * @param {string|null|undefined} file
 * @returns {string|null}
 */
export function repoRelativePath(file) {
  if (!file) return null;
  const abs = path.isAbsolute(file) ? file : path.resolve(ROOT, file);
  const rel = path.relative(ROOT, abs).split(path.sep).join('/');
  if (!rel || rel.startsWith('..') || path.isAbsolute(rel)) return null;
  return rel;
}

const FORMATTED_SECRET_RE = /\b[0-9a-f]{8}(?:-[0-9a-f]{8}){3}\b/gi;
const HEX32_RE = /\b[0-9a-f]{32,}\b/gi;
const STANDARD_B64_RE = /[A-Za-z0-9+/]{40,}={0,2}/g;
const URLSAFE_B64_RE = /[A-Za-z0-9_-]{40,}/g;

/**
 * Remove known secret values and secret-shaped strings from a message before it
 * can reach stdout, stderr, summary.json or summary.md.
 * @param {unknown} message
 * @param {Iterable<string>|string[]} [secrets]
 * @returns {string}
 */
export function sanitizeMessage(message, secrets = []) {
  let text = message === undefined || message === null ? '' : String(message);
  const values = [];
  for (const raw of secrets || []) {
    if (raw === undefined || raw === null) continue;
    const value = String(raw);
    if (value.length >= 3 && values.indexOf(value) === -1) values.push(value);
  }
  values.sort((a, b) => b.length - a.length);
  for (const value of values) {
    if (text.includes(value)) text = text.split(value).join('[redacted]');
  }
  text = text.replace(FORMATTED_SECRET_RE, '[redacted]');
  text = text.replace(HEX32_RE, '[redacted]');
  text = text.replace(STANDARD_B64_RE, '[redacted]');
  text = text.replace(URLSAFE_B64_RE, '[redacted]');
  return text;
}

/**
 * Sanitize all free-text fields in a summary object.
 * @param {object} summary
 * @param {Iterable<string>|string[]} [secrets]
 * @returns {object}
 */
export function sanitizeSummary(summary, secrets = []) {
  const entries = Array.isArray(summary.scenarios) ? summary.scenarios : [];
  const scenarios = entries.map((entry) => {
    const status =
      entry.status === 'pass' ? 'pass' : entry.status === 'skip' ? 'skip' : 'fail';
    const out = {
      id: String(entry.id),
      title: String(entry.title || ''),
      status,
      durationMs: Number.isFinite(Number(entry.durationMs)) ? Math.round(Number(entry.durationMs)) : 0,
    };
    if (status === 'skip' && entry.reason) out.reason = sanitizeMessage(entry.reason, secrets);
    if (entry.error) out.error = sanitizeMessage(entry.error, secrets);
    const screenshot = repoRelativePath(entry.screenshot);
    if (screenshot) out.screenshot = screenshot;
    if (Number.isFinite(Number(entry.allowedStatuses)) && Number(entry.allowedStatuses) > 0) {
      out.allowedStatuses = Number(entry.allowedStatuses);
    }
    return out;
  });
  const passed = scenarios.filter((entry) => entry.status === 'pass').length;
  const skipped = scenarios.filter((entry) => entry.status === 'skip').length;
  const failed = scenarios.length - passed - skipped;
  return {
    runId: String(summary.runId || ''),
    browser: String(summary.browser || 'firefox'),
    startedAt: String(summary.startedAt || ''),
    finishedAt: String(summary.finishedAt || ''),
    total: scenarios.length,
    passed,
    failed,
    skipped,
    scenarios,
  };
}

/**
 * Build the summary.json object (sanitized).
 * @param {{runId: string, browser: string, startedAt: string, finishedAt: string, scenarios: Array<object>, secrets?: Iterable<string>|string[]}} opts
 * @returns {object}
 */
export function buildSummary(opts) {
  return sanitizeSummary(
    {
      runId: opts.runId,
      browser: opts.browser,
      startedAt: opts.startedAt,
      finishedAt: opts.finishedAt,
      scenarios: opts.scenarios || [],
    },
    opts.secrets || []
  );
}

/** @param {unknown} text @returns {string} */
function escapeMarkdownCell(text) {
  return String(text == null ? '' : text)
    .replace(/\r?\n/g, ' ')
    .replace(/\\/g, '\\\\')
    .replace(/\|/g, '\\|');
}

/**
 * Render the small summary.md table.
 * @param {object} summary
 * @returns {string}
 */
export function renderSummaryMarkdown(summary) {
  const lines = [];
  lines.push('# Buujai e2e summary — ' + summary.runId);
  lines.push('');
  lines.push('- Browser: ' + summary.browser);
  lines.push('- Started: ' + summary.startedAt);
  lines.push('- Finished: ' + summary.finishedAt);
  lines.push(
    '- Result: ' +
      summary.passed +
      ' passed, ' +
      summary.failed +
      ' failed, ' +
      (summary.skipped || 0) +
      ' skipped'
  );
  lines.push('');
  lines.push('| Scenario | Status | Duration | Error |');
  lines.push('| --- | --- | ---: | --- |');
  for (const entry of summary.scenarios || []) {
    const statusLabel =
      entry.status === 'pass' ? 'PASS' : entry.status === 'skip' ? 'SKIP' : 'FAIL';
    lines.push(
      '| `' +
        escapeMarkdownCell(entry.id) +
        '` | ' +
        statusLabel +
        ' | ' +
        entry.durationMs +
        ' ms | ' +
        escapeMarkdownCell(entry.error || entry.reason || '') +
        ' |'
    );
  }
  lines.push('');
  return lines.join('\n');
}

/**
 * Write `summary.json`, `summary.md` and the `latest` run-id pointer under
 * `outDir/<runId>/`.
 * @param {object} summary
 * @param {{outDir: string, secrets?: Iterable<string>|string[]}} opts
 * @returns {{runDir: string, jsonPath: string, mdPath: string, latestPath: string}}
 */
export function writeArtifacts(summary, opts) {
  const outDir = path.resolve(opts.outDir || path.join(ROOT, 'tmp', 'e2e-results'));
  const safe = sanitizeSummary(summary, opts.secrets || []);
  const runDir = ensureRunDir(outDir, safe.runId);
  const jsonPath = path.join(runDir, 'summary.json');
  const mdPath = path.join(runDir, 'summary.md');
  const latestPath = path.join(outDir, 'latest');
  fs.writeFileSync(jsonPath, JSON.stringify(safe, null, 2) + '\n');
  fs.writeFileSync(mdPath, renderSummaryMarkdown(safe));
  fs.writeFileSync(latestPath, safe.runId + '\n');
  return { runDir, jsonPath, mdPath, latestPath };
}

/**
 * One console line per scenario.
 * @param {{id: string, status: string, durationMs: number, error?: string}} entry
 * @param {{secrets?: Iterable<string>|string[]}} [opts]
 * @returns {string}
 */
export function formatScenarioLine(entry, opts = {}) {
  const duration = Number.isFinite(Number(entry.durationMs)) ? Math.round(Number(entry.durationMs)) : 0;
  if (entry.status === 'pass') {
    return 'PASS ' + entry.id + ' (' + duration + ' ms)';
  }
  if (entry.status === 'skip') {
    const reason = sanitizeMessage(entry.reason || '', opts.secrets || [])
      .replace(/\s+/g, ' ')
      .trim();
    return 'SKIP ' + entry.id + (reason ? ' (' + reason + ')' : '');
  }
  const message = sanitizeMessage(entry.error || 'failed', opts.secrets || [])
    .replace(/\s+/g, ' ')
    .trim();
  return 'FAIL ' + entry.id + ': ' + (message || 'failed');
}

/**
 * Final console line: counts plus summary path.
 * @param {object} summary
 * @param {string} summaryPath
 * @returns {string}
 */
export function formatFinalLine(summary, summaryPath) {
  const rel = repoRelativePath(summaryPath);
  const shown = rel || String(summaryPath || '');
  return (
    summary.passed +
    ' passed, ' +
    summary.failed +
    ' failed, ' +
    (summary.skipped || 0) +
    ' skipped. Summary: ' +
    shown
  );
}
