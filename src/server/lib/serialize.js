/**
 * Shared JSON serialisers. The API is camelCase; the DB is snake_case.
 */

/**
 * A tag as embedded anywhere.
 * @param {object} row
 * @returns {{id: number, name: string, color: string|null}}
 */
export function tagJson(row) {
  return { id: row.id, name: row.name, color: row.color };
}

/**
 * A transaction tag fragment.
 * @param {object} row must carry `id`, `name`, `color`, `source`
 * @returns {{id: number, name: string, color: string|null, source: string}}
 */
export function transactionTagJson(row) {
  return { id: row.id, name: row.name, color: row.color, source: row.source };
}

/**
 * A rule as returned by the API.
 * @param {object} row must carry `tag_id`, `tag_name`, `tag_color`
 * @returns {object}
 */
export function ruleJson(row) {
  return {
    id: row.id,
    tag: { id: row.tag_id, name: row.tag_name, color: row.tag_color },
    match: row.match,
    pattern: row.pattern,
    flags: row.flags,
    caseSensitive: row.case_sensitive === 1,
    priority: row.priority,
    enabled: row.enabled === 1,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

/**
 * A transaction's tag fragments, ordered by name.
 * @param {import('bun:sqlite').Database} db
 * @param {number} transactionId
 * @returns {Array<object>}
 */
export function tagsForTransaction(db, transactionId) {
  return db
    .query(
      `SELECT t.id, t.name, t.color, tt.source
         FROM transaction_tags tt
         JOIN tags t ON t.id = tt.tag_id
        WHERE tt.transaction_id = ?
        ORDER BY t.name COLLATE NOCASE ASC`
    )
    .all(transactionId)
    .map(transactionTagJson);
}

/**
 * A transaction with its tag fragment.
 * @param {object} row
 * @param {Array<object>} tags
 * @returns {object}
 */
export function transactionJson(row, tags) {
  return {
    id: row.id,
    occurredOn: row.occurred_on,
    title: row.title,
    amountMinor: row.amount_minor,
    currency: row.currency,
    source: row.source,
    importBatchId: row.import_batch_id,
    sourceRow: row.source_row,
    createdAt: row.created_at,
    tags,
  };
}
