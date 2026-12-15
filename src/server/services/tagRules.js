import { ApiError } from '../lib/errors.js';

/**
 * The tagging rule engine — authoritative for matching, validation, precedence
 * and re-application (see `002-tagging-rules.md`). `001`'s importer delegates
 * here so import-time tagging and re-application can never drift.
 *
 * Rule rows are DB-shaped (snake_case): `tag_id`, `case_sensitive`, `flags`,
 * `match`, `pattern`, `priority`, `enabled`, `id`.
 */

/** The five supported match types. */
export const MATCH_TYPES = ['regex', 'contains', 'starts_with', 'ends_with', 'equals'];
/** Regex flags accepted by the API (`g`/`y` are rejected). */
export const ALLOWED_FLAGS = ['i', 'm', 's', 'u'];
/** Maximum pattern length. */
export const MAX_PATTERN_LENGTH = 256;
/** Titles are truncated to this many characters before matching. */
export const MAX_TITLE_LENGTH = 512;
/** Inclusive priority bounds. */
export const MIN_PRIORITY = -10000;
export const MAX_PRIORITY = 10000;
/** Step used when auto-assigning the next priority. */
export const PRIORITY_STEP = 100;

// ---------------------------------------------------------------------------
// in-process re-apply mutex
// ---------------------------------------------------------------------------

/** @type {Promise<unknown>} */
let mutexChain = Promise.resolve();

/**
 * Serialise a function against every other re-application in this process.
 * @template T
 * @param {() => T | Promise<T>} fn
 * @returns {Promise<T>}
 */
export function withReapplyMutex(fn) {
  const run = () => Promise.resolve().then(fn);
  const result = mutexChain.then(run, run);
  mutexChain = result.then(
    () => undefined,
    () => undefined
  );
  return result;
}

// ---------------------------------------------------------------------------
// matching
// ---------------------------------------------------------------------------

/**
 * Trim and truncate a title for matching.
 * @param {unknown} title
 * @returns {string}
 */
function matchableTitle(title) {
  return String(title ?? '')
    .trim()
    .slice(0, MAX_TITLE_LENGTH);
}

/**
 * Compile a single rule row into a predicate over titles.
 * @param {object} rule DB-shaped rule row
 * @returns {(title: string) => boolean}
 * @throws {SyntaxError} when a `regex` rule's pattern does not compile
 */
export function compileRule(rule) {
  if (rule.match === 'regex') {
    const flags = rule.flags == null ? 'i' : String(rule.flags);
    const re = new RegExp(rule.pattern, flags);
    return (title) => re.test(matchableTitle(title));
  }

  const caseSensitive = rule.case_sensitive === 1 || rule.case_sensitive === true;
  const pattern = String(rule.pattern);
  const needle = caseSensitive ? pattern : pattern.toLowerCase();

  return (title) => {
    const haystack = matchableTitle(title);
    const hay = caseSensitive ? haystack : haystack.toLowerCase();
    switch (rule.match) {
      case 'contains':
        return hay.includes(needle);
      case 'starts_with':
        return hay.startsWith(needle);
      case 'ends_with':
        return hay.endsWith(needle);
      case 'equals':
        return hay === needle;
      default:
        return false;
    }
  };
}

/**
 * Convenience: does a single rule match a title?
 * @param {object} rule DB-shaped rule row
 * @param {string} title
 * @returns {boolean}
 */
export function matches(rule, title) {
  return compileRule(rule)(title);
}

/**
 * Compile a list of rules, skipping (and reporting) any whose regex is invalid.
 * Ordered by priority then id.
 * @param {Array<object>} rules
 * @returns {{ compiled: Array<{rule: object, test: (title: string) => boolean}>, invalidRuleIds: number[] }}
 */
export function compileRules(rules) {
  const compiled = [];
  const invalidRuleIds = [];
  for (const rule of rules || []) {
    try {
      compiled.push({ rule, test: compileRule(rule) });
    } catch {
      invalidRuleIds.push(rule.id);
    }
  }
  compiled.sort((a, b) => {
    const pa = a.rule.priority ?? PRIORITY_STEP;
    const pb = b.rule.priority ?? PRIORITY_STEP;
    if (pa !== pb) return pa - pb;
    return (a.rule.id ?? 0) - (b.rule.id ?? 0);
  });
  return { compiled, invalidRuleIds };
}

// ---------------------------------------------------------------------------
// validation
// ---------------------------------------------------------------------------

/** @param {object} rule @returns {boolean} */
function isEnabled(rule) {
  return rule.enabled === 1 || rule.enabled === true;
}

/**
 * The next free priority: `max(priority) + 100`, or `100` when there are none.
 * @param {import('bun:sqlite').Database} db
 * @returns {number}
 */
export function nextPriority(db) {
  const row = db.query('SELECT MAX(priority) AS max FROM tag_rules').get();
  return row && row.max != null ? row.max + PRIORITY_STEP : PRIORITY_STEP;
}

/**
 * Validate a rule payload (create or partial update) and return a normalised,
 * DB-shaped field set. Throws `ApiError` with the spec's error codes.
 *
 * @param {import('bun:sqlite').Database} db
 * @param {object} input camelCase payload
 * @param {{current?: object|null}} [opts]
 * @returns {{tag_id: number, match: string, pattern: string, flags: string|null, case_sensitive: number, priority: number, enabled: number}}
 */
export function validateRuleInput(db, input, { current = null } = {}) {
  if (input === null || typeof input !== 'object' || Array.isArray(input)) {
    throw new ApiError('INVALID_RULE', 'rule must be an object', 422);
  }

  const tagId = input.tagId !== undefined ? input.tagId : current ? current.tag_id : undefined;
  const match = input.match !== undefined ? input.match : current ? current.match : undefined;
  const pattern = input.pattern !== undefined ? input.pattern : current ? current.pattern : undefined;
  const rawFlags = input.flags !== undefined ? input.flags : current ? current.flags : undefined;
  const caseSensitive =
    input.caseSensitive !== undefined ? input.caseSensitive : current ? current.case_sensitive === 1 : false;
  const rawPriority = input.priority !== undefined ? input.priority : current ? current.priority : undefined;
  const rawEnabled = input.enabled !== undefined ? input.enabled : current ? current.enabled === 1 : true;

  if (!MATCH_TYPES.includes(match)) {
    throw new ApiError('INVALID_MATCH', `match must be one of ${MATCH_TYPES.join(', ')}`, 422);
  }

  if (typeof pattern !== 'string') {
    throw new ApiError('INVALID_PATTERN', 'pattern must be a string', 422);
  }
  const trimmedLength = pattern.trim().length;
  if (trimmedLength < 1 || trimmedLength > MAX_PATTERN_LENGTH) {
    throw new ApiError('INVALID_PATTERN', `pattern must be 1-${MAX_PATTERN_LENGTH} characters`, 422);
  }

  let flags = null;
  if (match === 'regex') {
    if (rawFlags === null || rawFlags === undefined) flags = 'i';
    else if (typeof rawFlags !== 'string') throw new ApiError('UNSUPPORTED_FLAG', 'flags must be a string', 422);
    else flags = rawFlags;
    for (const ch of flags) {
      if (!ALLOWED_FLAGS.includes(ch)) {
        throw new ApiError('UNSUPPORTED_FLAG', `Unsupported regex flag: ${ch}`, 422);
      }
    }
    try {
      new RegExp(pattern, flags);
    } catch (err) {
      throw new ApiError('INVALID_REGEX', `Invalid regular expression: ${err.message}`, 422);
    }
  }

  let priority = rawPriority;
  if (priority === undefined || priority === null) priority = nextPriority(db);
  if (!Number.isInteger(priority) || priority < MIN_PRIORITY || priority > MAX_PRIORITY) {
    throw new ApiError('INVALID_PRIORITY', `priority must be an integer in [${MIN_PRIORITY}, ${MAX_PRIORITY}]`, 422);
  }

  if (tagId === undefined || tagId === null || !Number.isInteger(tagId)) {
    throw new ApiError('INVALID_RULE', 'tagId is required and must be an integer', 422);
  }
  const tag = db.query('SELECT id FROM tags WHERE id = ?').get(tagId);
  if (!tag) throw new ApiError('TAG_NOT_FOUND', `Tag ${tagId} not found`, 404);

  return {
    tag_id: tagId,
    match,
    pattern,
    flags,
    case_sensitive: caseSensitive ? 1 : 0,
    priority,
    enabled: rawEnabled === false || rawEnabled === 0 ? 0 : 1,
  };
}

// ---------------------------------------------------------------------------
// re-application
// ---------------------------------------------------------------------------

/**
 * Enabled rules ordered by (priority, id).
 * @param {Array<object>} rules
 * @returns {Array<object>}
 */
export function activeRules(rules) {
  return (rules || [])
    .filter(isEnabled)
    .slice()
    .sort((a, b) => (a.priority - b.priority) || (a.id - b.id));
}

/**
 * Load every rule, ordered by (priority, id).
 * @param {import('bun:sqlite').Database} db
 * @returns {Array<object>}
 */
export function loadAllRules(db) {
  return db.query('SELECT * FROM tag_rules ORDER BY priority ASC, id ASC').all();
}

/**
 * Load enabled rules, ordered by (priority, id).
 * @param {import('bun:sqlite').Database} db
 * @returns {Array<object>}
 */
export function loadEnabledRules(db) {
  return db.query('SELECT * FROM tag_rules WHERE enabled = 1 ORDER BY priority ASC, id ASC').all();
}

/**
 * Compute the diff between the current `source='rule'` assignments and what the
 * given rule set would produce. Pure read — writes nothing.
 *
 * @param {import('bun:sqlite').Database} db
 * @param {Array<object>} rules the would-be rule set (enabled ones are used)
 * @param {{limit?: number}} [opts]
 * @returns {object} internal diff (includes `added`/`removed` pair arrays)
 */
export function computeDiff(db, rules, { limit = 50 } = {}) {
  const cap = Math.min(Math.max(Number.isInteger(limit) ? limit : 50, 1), 200);

  const transactions = db.query('SELECT id, occurred_on, title FROM transactions ORDER BY id').all();

  // Two different "present" sets (see 002 §Re-application algorithm):
  //  - `existing`: every row for the transaction, any source — used for "already present"
  //  - `ruleRows`: only source='rule' rows — used for "removable"
  /** @type {Map<number, Set<number>>} */
  const existing = new Map();
  /** @type {Map<number, Set<number>>} */
  const ruleRows = new Map();
  for (const row of db.query('SELECT transaction_id, tag_id, source FROM transaction_tags').all()) {
    let all = existing.get(row.transaction_id);
    if (!all) {
      all = new Set();
      existing.set(row.transaction_id, all);
    }
    all.add(row.tag_id);
    if (row.source === 'rule') {
      let ruleSet = ruleRows.get(row.transaction_id);
      if (!ruleSet) {
        ruleSet = new Set();
        ruleRows.set(row.transaction_id, ruleSet);
      }
      ruleSet.add(row.tag_id);
    }
  }

  /** @type {Map<number, string>} */
  const names = new Map();
  for (const tag of db.query('SELECT id, name FROM tags').all()) names.set(tag.id, tag.name);

  const { compiled, invalidRuleIds } = compileRules(activeRules(rules));

  /** @type {Array<[number, number]>} */
  const added = [];
  /** @type {Array<[number, number]>} */
  const removed = [];
  const changes = [];
  let transactionsChanged = 0;

  for (const tx of transactions) {
    const desired = new Set();
    for (const { rule, test } of compiled) {
      if (test(tx.title)) desired.add(rule.tag_id);
    }
    const haveAny = existing.get(tx.id) || new Set();
    const haveRule = ruleRows.get(tx.id) || new Set();
    const txAdded = [];
    const txRemoved = [];
    for (const tag of desired) if (!haveAny.has(tag)) txAdded.push(tag);
    for (const tag of haveRule) if (!desired.has(tag)) txRemoved.push(tag);
    if (txAdded.length === 0 && txRemoved.length === 0) continue;

    transactionsChanged++;
    for (const tag of txAdded) added.push([tx.id, tag]);
    for (const tag of txRemoved) removed.push([tx.id, tag]);

    if (changes.length < cap) {
      changes.push({
        transactionId: tx.id,
        occurredOn: tx.occurred_on,
        title: tx.title,
        added: txAdded.map((tag) => names.get(tag)).filter((name) => name !== undefined),
        removed: txRemoved.map((tag) => names.get(tag)).filter((name) => name !== undefined),
      });
    }
  }

  // resulting assignment counts for tags that changed
  /** @type {Map<number, number>} */
  const counts = new Map();
  for (const row of db.query('SELECT tag_id, COUNT(*) AS c FROM transaction_tags GROUP BY tag_id').all()) {
    counts.set(row.tag_id, row.c);
  }
  const changedTags = new Set();
  for (const [, tag] of added) changedTags.add(tag);
  for (const [, tag] of removed) changedTags.add(tag);
  for (const [, tag] of added) counts.set(tag, (counts.get(tag) || 0) + 1);
  for (const [, tag] of removed) counts.set(tag, (counts.get(tag) || 0) - 1);
  /** @type {Record<string, number>} */
  const tagCounts = {};
  for (const tag of changedTags) tagCounts[tag] = counts.get(tag) || 0;

  return {
    transactionsScanned: transactions.length,
    transactionsChanged,
    assignmentsAdded: added.length,
    assignmentsRemoved: removed.length,
    tagCounts,
    changes,
    changesTruncated: transactionsChanged > changes.length,
    invalidRuleIds,
    added,
    removed,
  };
}

/**
 * Write a computed diff. Must be called inside a DB transaction.
 * @param {import('bun:sqlite').Database} db
 * @param {object} diff
 * @param {string} [now]
 */
export function applyDiff(db, diff, now = new Date().toISOString()) {
  const insert = db.query(
    "INSERT OR IGNORE INTO transaction_tags (transaction_id, tag_id, source, created_at) VALUES (?, ?, 'rule', ?)"
  );
  for (const [transactionId, tagId] of diff.added) insert.run(transactionId, tagId, now);
  const remove = db.query(
    "DELETE FROM transaction_tags WHERE transaction_id = ? AND tag_id = ? AND source = 'rule'"
  );
  for (const [transactionId, tagId] of diff.removed) remove.run(transactionId, tagId);
}

/**
 * Strip the internal fields from a diff and attach the run metadata.
 * @param {object} diff
 * @param {{dryRun: boolean, durationMs: number}} meta
 * @returns {object}
 */
export function toSummary(diff, { dryRun, durationMs }) {
  return {
    dryRun,
    transactionsScanned: diff.transactionsScanned,
    transactionsChanged: diff.transactionsChanged,
    assignmentsAdded: diff.assignmentsAdded,
    assignmentsRemoved: diff.assignmentsRemoved,
    tagCounts: diff.tagCounts,
    changes: diff.changes,
    changesTruncated: diff.changesTruncated,
    durationMs,
  };
}

/**
 * Compute + (optionally) apply a re-apply without opening a transaction or
 * taking the mutex. Callers that need atomicity wrap this in a transaction.
 * @param {import('bun:sqlite').Database} db
 * @param {{rules?: Array<object>, limit?: number, dryRun?: boolean}} [opts]
 * @returns {object} public summary
 */
export function runReapply(db, { rules, limit = 50, dryRun = false } = {}) {
  const started = Date.now();
  const ruleRows = rules || loadEnabledRules(db);
  const diff = computeDiff(db, ruleRows, { limit });
  if (!dryRun) applyDiff(db, diff);
  const durationMs = Date.now() - started;
  if (durationMs > 2000) {
    console.warn(
      `[tagRules] slow re-apply: ${durationMs}ms for ${ruleRows.length} rules and ${diff.transactionsScanned} transactions`
    );
  }
  return toSummary(diff, { dryRun, durationMs });
}

/**
 * Public re-apply: mutex-serialised, single DB transaction, `dryRun` supported.
 * @param {import('bun:sqlite').Database} db
 * @param {{dryRun?: boolean, rules?: Array<object>, limit?: number}} [opts]
 * @returns {Promise<object>}
 */
export function reapply(db, { dryRun = false, rules, limit = 50 } = {}) {
  return withReapplyMutex(() => {
    try {
      if (dryRun) return runReapply(db, { rules, limit, dryRun: true });
      const tx = db.transaction(() => runReapply(db, { rules, limit, dryRun: false }));
      return tx();
    } catch (err) {
      if (err instanceof ApiError && err.status !== 500) throw err;
      throw new ApiError('REAPPLY_FAILED', `Re-apply failed: ${err.message}`, 500);
    }
  });
}

/**
 * Run a rule mutation and a re-apply in one mutex-serialised DB transaction.
 * A failed re-apply rolls back the mutation too.
 * @param {import('bun:sqlite').Database} db
 * @param {() => object} mutate returns extra fields to merge into the result
 * @param {{limit?: number}} [opts]
 * @returns {Promise<object>}
 */
export function writeAndReapply(db, mutate, { limit = 50 } = {}) {
  return withReapplyMutex(() => {
    try {
      const tx = db.transaction(() => {
        const extra = mutate() || {};
        const reapplySummary = runReapply(db, { limit, dryRun: false });
        return { ...extra, reapply: reapplySummary };
      });
      return tx();
    } catch (err) {
      if (err instanceof ApiError) throw err;
      throw new ApiError('REAPPLY_FAILED', `Re-apply failed: ${err.message}`, 500);
    }
  });
}

// ---------------------------------------------------------------------------
// simulate
// ---------------------------------------------------------------------------

/**
 * Build the would-be rule set for a pending change.
 * @param {import('bun:sqlite').Database} db
 * @param {object} change `{ op, rule }`
 * @returns {Array<object>}
 */
export function buildSimulatedRules(db, change) {
  if (!change || typeof change !== 'object' || Array.isArray(change)) {
    throw new ApiError('INVALID_CHANGE', 'change is required', 422);
  }
  const op = change.op;
  if (op !== 'create' && op !== 'update' && op !== 'delete') {
    throw new ApiError('INVALID_CHANGE', 'change.op must be create, update or delete', 422);
  }

  const all = loadAllRules(db);

  if (op === 'create') {
    const validated = validateRuleInput(db, change.rule || {});
    return [...all, { id: Number.MAX_SAFE_INTEGER, ...validated }];
  }

  const id = change.rule && change.rule.id !== undefined ? change.rule.id : change.id;
  if (!Number.isInteger(id)) {
    throw new ApiError('INVALID_CHANGE', 'change.rule.id is required for update/delete', 422);
  }
  const current = all.find((rule) => rule.id === id);
  if (!current) throw new ApiError('RULE_NOT_FOUND', `Rule ${id} not found`, 404);

  if (op === 'delete') return all.filter((rule) => rule.id !== id);

  const validated = validateRuleInput(db, change.rule || {}, { current });
  return all.map((rule) => (rule.id === id ? { id, ...validated } : rule));
}

/**
 * Dry-run a pending rule change. Writes nothing.
 * @param {import('bun:sqlite').Database} db
 * @param {{change: object, limit?: number}} opts
 * @returns {Promise<object>}
 */
export function simulate(db, { change, limit = 50 } = {}) {
  return withReapplyMutex(() => {
    const started = Date.now();
    const rules = buildSimulatedRules(db, change);
    const diff = computeDiff(db, rules, { limit });
    return toSummary(diff, { dryRun: true, durationMs: Date.now() - started });
  });
}
