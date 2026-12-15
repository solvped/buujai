import { ApiError } from '../lib/errors.js';
import { ok, created, readJson } from '../lib/http.js';
import { ruleJson } from '../lib/serialize.js';
import { validateRuleInput, writeAndReapply, simulate as simulateRules, compileRule } from '../services/tagRules.js';

const RULE_SELECT =
  'SELECT r.*, t.name AS tag_name, t.color AS tag_color FROM tag_rules r JOIN tags t ON t.id = r.tag_id';

/**
 * @param {import('bun:sqlite').Database} db
 * @param {boolean|undefined} enabled
 * @returns {Array<object>}
 */
function ruleRows(db, enabled) {
  if (enabled === true) return db.query(`${RULE_SELECT} WHERE r.enabled = 1 ORDER BY r.priority ASC, r.id ASC`).all();
  if (enabled === false) return db.query(`${RULE_SELECT} WHERE r.enabled = 0 ORDER BY r.priority ASC, r.id ASC`).all();
  return db.query(`${RULE_SELECT} ORDER BY r.priority ASC, r.id ASC`).all();
}

/**
 * @param {import('bun:sqlite').Database} db
 * @param {number} id
 * @returns {object}
 */
function loadRule(db, id) {
  if (!Number.isInteger(id) || id < 1) throw new ApiError('RULE_NOT_FOUND', `Rule ${id} not found`, 404);
  const row = db.query(`${RULE_SELECT} WHERE r.id = ?`).get(id);
  if (!row) throw new ApiError('RULE_NOT_FOUND', `Rule ${id} not found`, 404);
  return row;
}

/**
 * @param {object} row
 * @param {Array<{title: string}>} transactions
 * @returns {number}
 */
function matchCount(row, transactions) {
  const test = compileRule(row);
  let count = 0;
  for (const tx of transactions) if (test(tx.title)) count++;
  return count;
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
 * `GET /api/tag-rules`
 * @param {Request} req
 * @param {{query: URLSearchParams, db: import('bun:sqlite').Database}} ctx
 * @returns {Promise<Response>}
 */
export async function list(req, { query, db }) {
  const enabledParam = query.get('enabled');
  const enabled = enabledParam === null ? undefined : enabledParam === 'true';
  const withCounts = query.get('withCounts') === 'true';
  const rows = ruleRows(db, enabled);
  const transactions = withCounts ? db.query('SELECT id, title FROM transactions').all() : null;
  const items = rows.map((row) => {
    const json = ruleJson(row);
    if (withCounts) json.matchCount = matchCount(row, transactions);
    return json;
  });
  return ok({ items, total: items.length });
}

/**
 * `GET /api/tag-rules/:id`
 * @param {Request} req
 * @param {{params: Record<string,string>, db: import('bun:sqlite').Database}} ctx
 * @returns {Promise<Response>}
 */
export async function get(req, { params, db }) {
  const row = loadRule(db, Number(params.id));
  const transactions = db.query('SELECT id, title FROM transactions').all();
  return ok({ ...ruleJson(row), matchCount: matchCount(row, transactions) });
}

/**
 * `POST /api/tag-rules`
 * @param {Request} req
 * @param {{db: import('bun:sqlite').Database}} ctx
 * @returns {Promise<Response>}
 */
export async function create(req, { db }) {
  const body = await readJson(req);
  const validated = validateRuleInput(db, body);
  const result = await writeAndReapply(db, () => {
    const now = new Date().toISOString();
    const res = db
      .query(
        `INSERT INTO tag_rules
           (tag_id, match, pattern, flags, case_sensitive, priority, enabled, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        validated.tag_id,
        validated.match,
        validated.pattern,
        validated.flags,
        validated.case_sensitive,
        validated.priority,
        validated.enabled,
        now,
        now
      );
    return { rule: ruleJson(loadRule(db, Number(res.lastInsertRowid))) };
  });
  return created(result);
}

/**
 * `PUT /api/tag-rules/:id`
 * @param {Request} req
 * @param {{params: Record<string,string>, db: import('bun:sqlite').Database}} ctx
 * @returns {Promise<Response>}
 */
export async function update(req, { params, db }) {
  const id = Number(params.id);
  const current = loadRule(db, id);
  const body = await readJson(req);
  const validated = validateRuleInput(db, body, { current });
  const result = await writeAndReapply(db, () => {
    const now = new Date().toISOString();
    db.query(
      `UPDATE tag_rules
          SET tag_id = ?, match = ?, pattern = ?, flags = ?, case_sensitive = ?,
              priority = ?, enabled = ?, updated_at = ?
        WHERE id = ?`
    ).run(
      validated.tag_id,
      validated.match,
      validated.pattern,
      validated.flags,
      validated.case_sensitive,
      validated.priority,
      validated.enabled,
      now,
      id
    );
    return { rule: ruleJson(loadRule(db, id)) };
  });
  return ok(result);
}

/**
 * `DELETE /api/tag-rules/:id`
 * @param {Request} req
 * @param {{params: Record<string,string>, db: import('bun:sqlite').Database}} ctx
 * @returns {Promise<Response>}
 */
export async function remove(req, { params, db }) {
  const id = Number(params.id);
  loadRule(db, id);
  const result = await writeAndReapply(db, () => {
    db.query('DELETE FROM tag_rules WHERE id = ?').run(id);
    return { deleted: id };
  });
  return ok(result);
}

/**
 * `POST /api/tag-rules/reorder`
 * @param {Request} req
 * @param {{db: import('bun:sqlite').Database}} ctx
 * @returns {Promise<Response>}
 */
export async function reorder(req, { db }) {
  const body = await readJson(req);
  const ids = body.ids;
  if (!Array.isArray(ids)) throw new ApiError('INVALID_ORDER', 'ids must be an array', 422);

  const existing = db.query('SELECT id FROM tag_rules').all().map((row) => row.id);
  const existingSet = new Set(existing);
  const seen = new Set();
  for (const id of ids) {
    if (!Number.isInteger(id) || !existingSet.has(id) || seen.has(id)) {
      throw new ApiError('INVALID_ORDER', 'ids must contain each existing rule id exactly once', 422);
    }
    seen.add(id);
  }
  if (seen.size !== existing.length) {
    throw new ApiError('INVALID_ORDER', 'ids must contain each existing rule id exactly once', 422);
  }

  const result = await writeAndReapply(db, () => {
    const now = new Date().toISOString();
    ids.forEach((id, index) => {
      db.query('UPDATE tag_rules SET priority = ?, updated_at = ? WHERE id = ?').run((index + 1) * 100, now, id);
    });
    return { items: ruleRows(db).map(ruleJson) };
  });
  return ok(result);
}

/**
 * `POST /api/tag-rules/simulate` — never writes.
 * @param {Request} req
 * @param {{db: import('bun:sqlite').Database}} ctx
 * @returns {Promise<Response>}
 */
export async function simulate(req, { db }) {
  const body = await readJson(req);
  const limit = clampLimit(body.limit);
  const summary = await simulateRules(db, { change: body.change, limit });
  return ok(summary);
}
