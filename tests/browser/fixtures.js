/**
 * Shared fixtures/helpers for browser acceptance tests.
 *
 * Seeding helpers write rows directly to the in-memory SQLite database (same
 * approach as the route tests) so tests can set up state quickly; user actions
 * always go through the real UI -> `api` module -> REST handler.
 */

import { FIXTURE_PASSWORD } from './env.js';

export { FIXTURE_PASSWORD };

let seq = 0;

export function now() {
  return new Date().toISOString();
}

export function seedTag(db, name, color = '#198754') {
  const result = db.query('INSERT INTO tags (name, color, created_at) VALUES (?, ?, ?)').run(name, color, now());
  return Number(result.lastInsertRowid);
}

export function seedRule(db, opts) {
  const rule = Object.assign(
    { match: 'contains', pattern: '', flags: null, caseSensitive: 0, priority: undefined, enabled: 1 },
    opts
  );
  let priority = rule.priority;
  if (priority === undefined) {
    const row = db.query('SELECT COALESCE(MAX(priority), 0) AS m FROM tag_rules').get();
    priority = row.m + 100;
  }
  const result = db
    .query(
      `INSERT INTO tag_rules (tag_id, match, pattern, flags, case_sensitive, priority, enabled, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
    .run(rule.tagId, rule.match, rule.pattern, rule.flags, rule.caseSensitive, priority, rule.enabled, now(), now());
  return Number(result.lastInsertRowid);
}

export function seedTransaction(db, opts) {
  const tx = Object.assign(
    { occurredOn: '2026-03-01', title: 'Test', amountMinor: -1000, currency: 'EUR', source: 'csv', fingerprint: undefined },
    opts
  );
  seq++;
  const fingerprint = tx.fingerprint || 'fp-' + seq + '-' + Math.random().toString(36).slice(2);
  const result = db
    .query(
      `INSERT INTO transactions (occurred_on, title, amount_minor, currency, fingerprint, source, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)`
    )
    .run(tx.occurredOn, tx.title, tx.amountMinor, tx.currency, fingerprint, tx.source, now());
  return Number(result.lastInsertRowid);
}

/**
 * Load the client redaction vault module for an env.
 * @param {ReturnType<import('./env.js').createEnv>} env
 */
export function vaultFor(env) {
  return env.loader.load('components/redaction-vault');
}

/**
 * Seed a password-protected redaction vault (real PBKDF2 + encrypted PUT) using
 * the fixture account password by default.
 * @param {ReturnType<import('./env.js').createEnv>} env
 * @param {Array<object>} rules
 * @param {string} [password]
 */
export async function seedVault(env, rules, password = FIXTURE_PASSWORD) {
  const vault = vaultFor(env);
  await vault.create(password, rules);
  return vault;
}

/**
 * Unlock an existing vault in an env with the fixture account password.
 * @param {ReturnType<import('./env.js').createEnv>} env
 * @param {string} [password]
 */
export async function unlockVault(env, password = FIXTURE_PASSWORD) {
  return vaultFor(env).unlock(password);
}

export function assignTag(db, transactionId, tagId, source = 'rule') {
  db.query('INSERT INTO transaction_tags (transaction_id, tag_id, source, created_at) VALUES (?, ?, ?, ?)').run(
    transactionId,
    tagId,
    source,
    now()
  );
}

/**
 * Choose a CSV through the wizard's file input and wait for the upload to stage
 * and the Map step to render.
 * @param {ReturnType<import('./env.js').createEnv>} env
 * @param {string} content
 * @param {string} [filename]
 */
export async function uploadCsv(env, content, filename = 'statement.csv') {
  const input = await env.waitFor(() => env.$('#file-input'), { label: 'File step to render' });
  const file = new env.window.File([content], filename, { type: 'text/csv' });
  Object.defineProperty(input, 'files', { value: [file], configurable: true });
  input.dispatchEvent(new env.window.Event('change', { bubbles: true }));
  await env.waitFor(function () {
    return env.$('#opt-delimiter');
  }, { label: 'Map step to render after upload' });
}

/**
 * Value of the selected `<option>` in a select (happy-dom does not sync
 * `.value` from the parsed `selected` attribute reliably).
 * @param {HTMLSelectElement|null} select
 */
export function selectedOptionValue(select) {
  if (!select) return null;
  const option = select.querySelector('option[selected]');
  return option ? option.getAttribute('value') : null;
}
