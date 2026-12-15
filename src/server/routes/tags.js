import { ApiError } from '../lib/errors.js';
import { ok, created, noContent, readJson } from '../lib/http.js';
import { tagJson } from '../lib/serialize.js';
import { reapply, withReapplyMutex, runReapply } from '../services/tagRules.js';

const MAX_NAME_LENGTH = 64;
const DEFAULT_COLOR = '#6c757d';
const COLOR_RE = /^#[0-9a-fA-F]{6}$/;

/**
 * @param {unknown} raw
 * @returns {string}
 */
function normalizeName(raw) {
  if (typeof raw !== 'string') throw new ApiError('NAME_REQUIRED', 'name is required', 422);
  const name = raw.trim();
  if (name.length === 0) throw new ApiError('NAME_REQUIRED', 'name is required', 422);
  if (name.length > MAX_NAME_LENGTH) {
    throw new ApiError('NAME_TOO_LONG', `name must be at most ${MAX_NAME_LENGTH} characters`, 422);
  }
  return name;
}

/**
 * @param {unknown} raw
 * @param {boolean} [fallbackToDefault]
 * @returns {string|null}
 */
function normalizeColor(raw, fallbackToDefault = false) {
  if (raw === undefined || raw === null || raw === '') return fallbackToDefault ? DEFAULT_COLOR : null;
  if (typeof raw !== 'string' || !COLOR_RE.test(raw)) {
    throw new ApiError('INVALID_COLOR', 'color must be a #RRGGBB hex value', 422);
  }
  return raw;
}

/**
 * @param {import('bun:sqlite').Database} db
 * @param {number} id
 * @returns {object}
 */
function loadTag(db, id) {
  if (!Number.isInteger(id) || id < 1) throw new ApiError('TAG_NOT_FOUND', `Tag ${id} not found`, 404);
  const row = db.query('SELECT * FROM tags WHERE id = ?').get(id);
  if (!row) throw new ApiError('TAG_NOT_FOUND', `Tag ${id} not found`, 404);
  return row;
}

/**
 * @param {import('bun:sqlite').Database} db
 * @param {number} id
 * @returns {object}
 */
function tagDetail(db, id) {
  const row = loadTag(db, id);
  return {
    ...tagJson(row),
    transactionCount: db
      .query('SELECT COUNT(DISTINCT transaction_id) AS c FROM transaction_tags WHERE tag_id = ?')
      .get(id).c,
    ruleCount: db.query('SELECT COUNT(*) AS c FROM tag_rules WHERE tag_id = ?').get(id).c,
    createdAt: row.created_at,
  };
}

/**
 * @param {import('bun:sqlite').Database} db
 * @param {string} name
 * @param {number|null} excludeId
 */
function ensureNameFree(db, name, excludeId) {
  const row = db.query('SELECT id FROM tags WHERE name COLLATE NOCASE = ?').get(name);
  if (row && row.id !== excludeId) {
    throw new ApiError('DUPLICATE_TAG_NAME', `A tag named "${name}" already exists`, 409);
  }
}

/**
 * `GET /api/tags`
 * @param {Request} req
 * @param {{query: URLSearchParams, db: import('bun:sqlite').Database}} ctx
 * @returns {Promise<Response>}
 */
export async function list(req, { query, db }) {
  const withCounts = query.get('withCounts') !== 'false';
  const rows = db.query('SELECT * FROM tags ORDER BY name COLLATE NOCASE ASC').all();
  const items = rows.map((row) => {
    const item = tagJson(row);
    item.createdAt = row.created_at;
    if (withCounts) {
      item.transactionCount = db
        .query('SELECT COUNT(DISTINCT transaction_id) AS c FROM transaction_tags WHERE tag_id = ?')
        .get(row.id).c;
      item.ruleCount = db.query('SELECT COUNT(*) AS c FROM tag_rules WHERE tag_id = ?').get(row.id).c;
    }
    return item;
  });
  return ok({ items, total: items.length });
}

/**
 * `POST /api/tags`
 * @param {Request} req
 * @param {{db: import('bun:sqlite').Database}} ctx
 * @returns {Promise<Response>}
 */
export async function create(req, { db }) {
  const body = await readJson(req);
  const name = normalizeName(body.name);
  const color = normalizeColor(body.color, true);
  ensureNameFree(db, name, null);
  const now = new Date().toISOString();
  const result = db.query('INSERT INTO tags (name, color, created_at) VALUES (?, ?, ?)').run(name, color, now);
  return created(tagDetail(db, Number(result.lastInsertRowid)));
}

/**
 * `GET /api/tags/:id`
 * @param {Request} req
 * @param {{params: Record<string,string>, db: import('bun:sqlite').Database}} ctx
 * @returns {Promise<Response>}
 */
export async function get(req, { params, db }) {
  const id = Number(params.id);
  loadTag(db, id);
  return ok(tagDetail(db, id));
}

/**
 * `PUT /api/tags/:id` — partial update; never triggers re-application.
 * @param {Request} req
 * @param {{params: Record<string,string>, db: import('bun:sqlite').Database}} ctx
 * @returns {Promise<Response>}
 */
export async function update(req, { params, db }) {
  const id = Number(params.id);
  const existing = loadTag(db, id);
  const body = await readJson(req);
  const name = body.name !== undefined ? normalizeName(body.name) : existing.name;
  const color = body.color !== undefined ? normalizeColor(body.color, true) : existing.color;
  ensureNameFree(db, name, id);
  db.query('UPDATE tags SET name = ?, color = ? WHERE id = ?').run(name, color, id);
  return ok(tagDetail(db, id));
}

/**
 * `DELETE /api/tags/:id?force=` — deletes the tag (and, with `force`, its rules).
 * @param {Request} req
 * @param {{params: Record<string,string>, query: URLSearchParams, db: import('bun:sqlite').Database}} ctx
 * @returns {Promise<Response>}
 */
export async function remove(req, { params, query, db }) {
  const id = Number(params.id);
  loadTag(db, id);
  const force = query.get('force') === 'true';
  const rules = db.query('SELECT id FROM tag_rules WHERE tag_id = ? ORDER BY id ASC').all(id);
  if (rules.length > 0 && !force) {
    throw new ApiError('TAG_IN_USE', `Tag ${id} is referenced by ${rules.length} rule(s)`, 409, {
      ruleIds: rules.map((row) => row.id),
    });
  }
  db.transaction(() => {
    db.query('DELETE FROM tag_rules WHERE tag_id = ?').run(id);
    db.query('DELETE FROM transaction_tags WHERE tag_id = ?').run(id);
    db.query('DELETE FROM tags WHERE id = ?').run(id);
  })();
  return noContent();
}

/**
 * `POST /api/tags/reapply` — dry-run (default) or apply the saved rule set.
 * @param {Request} req
 * @param {{db: import('bun:sqlite').Database}} ctx
 * @returns {Promise<Response>}
 */
export async function reapplyAll(req, { db }) {
  const body = await readJson(req);
  const dryRun = body.dryRun === undefined ? true : body.dryRun === true;
  const summary = await reapply(db, { dryRun });
  return ok(summary);
}

/**
 * @param {unknown} value
 * @returns {number}
 */
function clampLimit(value) {
  const n = Number.isInteger(value) ? value : 50;
  return Math.min(Math.max(n, 1), 200);
}

/**
 * Move the source tag's assignments and rules onto the target, then delete the
 * source. Must be called inside a DB transaction. Returns the merge counts.
 * @param {import('bun:sqlite').Database} db
 * @param {number} sourceId
 * @param {number} targetId
 * @param {{limit: number, dryRun: boolean}} opts
 * @returns {object}
 */
function performMerge(db, sourceId, targetId, { limit, dryRun }) {
  const now = new Date().toISOString();
  const source = loadTag(db, sourceId);
  const target = loadTag(db, targetId);

  const sourceRows = db
    .query('SELECT transaction_id, source FROM transaction_tags WHERE tag_id = ? ORDER BY transaction_id ASC')
    .all(sourceId);
  const targetTxIds = new Set(
    db.query('SELECT transaction_id FROM transaction_tags WHERE tag_id = ?').all(targetId).map((r) => r.transaction_id)
  );

  let assignmentsMoved = 0;
  let assignmentsCollapsed = 0;
  const changes = [];

  const addChange = (transactionId, added, removed) => {
    if (changes.length >= limit) return;
    const tx = db.query('SELECT occurred_on, title FROM transactions WHERE id = ?').get(transactionId);
    if (!tx) return;
    changes.push({ transactionId, occurredOn: tx.occurred_on, title: tx.title, added, removed });
  };

  for (const row of sourceRows) {
    const transactionId = row.transaction_id;
    if (targetTxIds.has(transactionId)) {
      assignmentsCollapsed++;
      // manual > rule: never downgrade a manual assignment to rule
      if (row.source === 'manual') {
        db.query("UPDATE transaction_tags SET source = 'manual' WHERE transaction_id = ? AND tag_id = ?").run(
          transactionId,
          targetId
        );
      }
      db.query('DELETE FROM transaction_tags WHERE transaction_id = ? AND tag_id = ?').run(transactionId, sourceId);
      addChange(transactionId, [], [source.name]);
    } else {
      db.query('UPDATE transaction_tags SET tag_id = ? WHERE transaction_id = ? AND tag_id = ?').run(
        targetId,
        transactionId,
        sourceId
      );
      assignmentsMoved++;
      addChange(transactionId, [target.name], [source.name]);
    }
  }

  // rules: repoint, dropping exact duplicates (keeping the lowest priority, id)
  const signature = (rule) =>
    `${rule.match}\u0000${rule.pattern}\u0000${rule.flags == null ? '' : rule.flags}\u0000${rule.case_sensitive}`;
  const sourceRules = db.query('SELECT * FROM tag_rules WHERE tag_id = ?').all(sourceId);
  const targetRules = db.query('SELECT * FROM tag_rules WHERE tag_id = ?').all(targetId);
  /** @type {Map<string, object[]>} */
  const groups = new Map();
  for (const rule of [...targetRules, ...sourceRules]) {
    const key = signature(rule);
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(rule);
  }

  let rulesMoved = 0;
  let rulesDropped = 0;
  for (const group of groups.values()) {
    if (group.length === 1) {
      const rule = group[0];
      if (rule.tag_id === sourceId) {
        db.query('UPDATE tag_rules SET tag_id = ?, updated_at = ? WHERE id = ?').run(targetId, now, rule.id);
        rulesMoved++;
      }
      continue;
    }
    group.sort((a, b) => a.priority - b.priority || a.id - b.id);
    const keep = group[0];
    for (const rule of group) {
      if (rule === keep) {
        if (rule.tag_id === sourceId) {
          db.query('UPDATE tag_rules SET tag_id = ?, updated_at = ? WHERE id = ?').run(targetId, now, rule.id);
          rulesMoved++;
        }
      } else {
        db.query('DELETE FROM tag_rules WHERE id = ?').run(rule.id);
        rulesDropped++;
      }
    }
  }

  // delete the source tag (and any of its remaining rows)
  db.query('DELETE FROM transaction_tags WHERE tag_id = ?').run(sourceId);
  db.query('DELETE FROM tags WHERE id = ?').run(sourceId);

  const reapplySummary = runReapply(db, { limit: 50, dryRun });

  return {
    assignmentsMoved,
    assignmentsCollapsed,
    rulesMoved,
    rulesDropped,
    changes,
    changesTruncated: sourceRows.length > changes.length,
    reapply: reapplySummary,
  };
}

/**
 * `POST /api/tags/:id/merge`
 * @param {Request} req
 * @param {{params: Record<string,string>, db: import('bun:sqlite').Database}} ctx
 * @returns {Promise<Response>}
 */
export async function merge(req, { params, db }) {
  const sourceId = Number(params.id);
  const source = loadTag(db, sourceId);
  const body = await readJson(req);
  const targetId = body.targetId;
  const dryRun = body.dryRun === undefined ? true : body.dryRun === true;
  const limit = clampLimit(body.limit);

  if (targetId === undefined || targetId === null || !Number.isInteger(targetId)) {
    throw new ApiError('INVALID_TARGET', 'targetId must be an integer', 422);
  }
  if (targetId === sourceId) {
    throw new ApiError('MERGE_SELF', 'Cannot merge a tag into itself', 422);
  }
  const target = loadTag(db, targetId);

  const envelope = (result) => ({
    dryRun,
    source: { id: source.id, name: source.name },
    target: { id: target.id, name: target.name },
    ...result,
  });

  return withReapplyMutex(() => {
    try {
      if (dryRun) {
        // Run the whole merge in a transaction and roll it back, capturing the
        // exact counts the real merge would produce.
        const sentinel = new Error('__merge_dry_run__');
        let captured = null;
        try {
          db.transaction(() => {
            captured = performMerge(db, sourceId, targetId, { limit, dryRun: true });
            throw sentinel;
          })();
        } catch (err) {
          if (err !== sentinel) throw err;
        }
        return ok(envelope(captured));
      }
      const result = db.transaction(() => performMerge(db, sourceId, targetId, { limit, dryRun: false }))();
      return ok(envelope(result));
    } catch (err) {
      if (err instanceof ApiError) throw err;
      throw new ApiError('REAPPLY_FAILED', `Merge failed: ${err.message}`, 500);
    }
  });
}
