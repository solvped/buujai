import { ApiError } from '../lib/errors.js';
import { tagsForTransaction } from '../lib/serialize.js';
import { CURRENCY } from './import.js';

/** Inclusive year bounds accepted by the reporting API. */
export const MIN_YEAR = 1900;
export const MAX_YEAR = 2200;

const EXPENSE_SUM = 'COALESCE(SUM(CASE WHEN amount_minor < 0 THEN -amount_minor END), 0) AS expense_minor';
const INCOME_SUM = 'COALESCE(SUM(CASE WHEN amount_minor > 0 THEN amount_minor END), 0) AS income_minor';
const NET_SUM = 'COALESCE(SUM(amount_minor), 0) AS net_minor';

// ---------------------------------------------------------------------------
// validation / parsing
// ---------------------------------------------------------------------------

/**
 * @param {unknown} raw
 * @returns {number}
 */
export function parseYear(raw) {
  const year = Number(raw);
  if (!Number.isInteger(year) || year < MIN_YEAR || year > MAX_YEAR) {
    throw new ApiError('INVALID_YEAR', `year must be an integer in ${MIN_YEAR}-${MAX_YEAR}`, 422);
  }
  return year;
}

/**
 * @param {unknown} raw
 * @returns {number}
 */
export function parseMonth(raw) {
  const month = Number(raw);
  if (!Number.isInteger(month) || month < 1 || month > 12) {
    throw new ApiError('INVALID_MONTH', 'month must be an integer in 1-12', 422);
  }
  return month;
}

/**
 * @param {URLSearchParams} query
 * @returns {{limit: number, offset: number}}
 */
export function parsePagination(query) {
  let limit = 50;
  const limitRaw = query.get('limit');
  if (limitRaw !== null && limitRaw !== '') {
    const n = Number(limitRaw);
    if (!Number.isInteger(n) || n < 1 || n > 200) {
      throw new ApiError('INVALID_PAGINATION', 'limit must be an integer in 1-200', 422);
    }
    limit = n;
  }
  let offset = 0;
  const offsetRaw = query.get('offset');
  if (offsetRaw !== null && offsetRaw !== '') {
    const n = Number(offsetRaw);
    if (!Number.isInteger(n) || n < 0) {
      throw new ApiError('INVALID_PAGINATION', 'offset must be a non-negative integer', 422);
    }
    offset = n;
  }
  return { limit, offset };
}

/**
 * Resolve the shared `tags` / `untagged` filter, validating tag ids.
 * @param {import('bun:sqlite').Database} db
 * @param {{tags?: string|number[]|null, untagged?: unknown}} raw
 * @returns {{tags: number[], untagged: boolean, noFilter: boolean}}
 */
export function resolveFilter(db, { tags, untagged } = {}) {
  /** @type {number[]} */
  const ids = [];
  if (tags !== undefined && tags !== null && tags !== '') {
    const parts = Array.isArray(tags) ? tags : String(tags).split(',');
    for (const part of parts) {
      const id = Number(String(part).trim());
      if (!Number.isInteger(id) || id < 1) {
        throw new ApiError('INVALID_TAG_FILTER', 'tags must be a comma-separated list of positive integers', 422);
      }
      if (!ids.includes(id)) ids.push(id);
    }
  }
  ids.sort((a, b) => a - b);

  if (ids.length) {
    const found = new Set(
      db
        .query(`SELECT id FROM tags WHERE id IN (${ids.map(() => '?').join(', ')})`)
        .all(...ids)
        .map((row) => row.id)
    );
    const unknown = ids.filter((id) => !found.has(id));
    if (unknown.length) {
      throw new ApiError('UNKNOWN_TAG', `Unknown tag id(s): ${unknown.join(', ')}`, 422, { tagIds: unknown });
    }
  }

  const includeUntagged = untagged === true || untagged === 'true' || untagged === '1';
  return { tags: ids, untagged: includeUntagged, noFilter: ids.length === 0 && !includeUntagged };
}

// ---------------------------------------------------------------------------
// helpers
// ---------------------------------------------------------------------------

/** @param {number} n @returns {string} */
function pad2(n) {
  return String(n).padStart(2, '0');
}

/**
 * @param {number} year
 * @param {number} month
 * @returns {{from: string, to: string}}
 */
function monthRange(year, month) {
  const from = `${year}-${pad2(month)}-01`;
  const nextYear = month === 12 ? year + 1 : year;
  const nextMonth = month === 12 ? 1 : month + 1;
  const to = `${nextYear}-${pad2(nextMonth)}-01`;
  return { from, to };
}

/**
 * Number of calendar days in a month, handling leap years.
 * @param {number} year
 * @param {number} month 1-12
 * @returns {number}
 */
function daysInMonth(year, month) {
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

/**
 * SQL predicate for the resolved filter, expressed against a table alias.
 * @param {string} alias
 * @param {{tags: number[], untagged: boolean, noFilter: boolean}} filter
 * @returns {string}
 */
function filterSql(alias, filter) {
  if (filter.noFilter) return '1 = 1';
  const parts = [];
  if (filter.tags.length) {
    parts.push(
      `EXISTS (SELECT 1 FROM transaction_tags tt WHERE tt.transaction_id = ${alias}.id AND tt.tag_id IN (${filter.tags
        .map(() => '?')
        .join(', ')}))`
    );
  }
  if (filter.untagged) {
    parts.push(`NOT EXISTS (SELECT 1 FROM transaction_tags tt WHERE tt.transaction_id = ${alias}.id)`);
  }
  return `(${parts.join(' OR ')})`;
}

/** @param {{tags: number[]}} filter @returns {number[]} */
function filterParams(filter) {
  return filter.tags;
}

/** @param {object} row @returns {object} */
function totalsJson(row) {
  return {
    expenseMinor: row.expense_minor,
    incomeMinor: row.income_minor,
    netMinor: row.net_minor,
    transactionCount: row.transaction_count,
  };
}

/** @param {object} row @returns {object} */
function tagTotalJson(row) {
  return {
    tagId: row.tag_id,
    name: row.name,
    color: row.color,
    expenseMinor: row.expense_minor,
    incomeMinor: row.income_minor,
    netMinor: row.net_minor,
    transactionCount: row.transaction_count,
  };
}

/**
 * @param {import('bun:sqlite').Database} db
 * @param {string} from
 * @param {string} to
 * @param {object} filter
 * @returns {object}
 */
function totalsFor(db, from, to, filter) {
  const row = db
    .query(
      `SELECT COUNT(*) AS transaction_count, ${EXPENSE_SUM}, ${INCOME_SUM}, ${NET_SUM}
         FROM transactions
        WHERE occurred_on >= ? AND occurred_on < ? AND ${filterSql('transactions', filter)}`
    )
    .get(from, to, ...filterParams(filter));
  return totalsJson(row);
}

/**
 * @param {import('bun:sqlite').Database} db
 * @param {string} from
 * @param {string} to
 * @param {object} filter
 * @returns {Array<object>}
 */
function tagTotalsFor(db, from, to, filter) {
  return db
    .query(
      `SELECT t.id AS tag_id, t.name, t.color,
              COUNT(DISTINCT tx.id) AS transaction_count,
              COALESCE(SUM(CASE WHEN tx.amount_minor < 0 THEN -tx.amount_minor END), 0) AS expense_minor,
              COALESCE(SUM(CASE WHEN tx.amount_minor > 0 THEN tx.amount_minor END), 0) AS income_minor,
              COALESCE(SUM(tx.amount_minor), 0) AS net_minor
         FROM transaction_tags tt
         JOIN tags t ON t.id = tt.tag_id
         JOIN transactions tx ON tx.id = tt.transaction_id
        WHERE tx.occurred_on >= ? AND tx.occurred_on < ? AND ${filterSql('tx', filter)}
        GROUP BY t.id
        ORDER BY expense_minor DESC, t.name COLLATE NOCASE ASC`
    )
    .all(from, to, ...filterParams(filter))
    .map(tagTotalJson);
}

/**
 * @param {import('bun:sqlite').Database} db
 * @param {string} from
 * @param {string} to
 * @param {object} filter
 * @returns {object}
 */
function untaggedTotalsFor(db, from, to, filter) {
  const row = db
    .query(
      `SELECT COUNT(*) AS transaction_count, ${EXPENSE_SUM}, ${INCOME_SUM}, ${NET_SUM}
         FROM transactions
        WHERE occurred_on >= ? AND occurred_on < ? AND ${filterSql('transactions', filter)}
          AND NOT EXISTS (SELECT 1 FROM transaction_tags tt WHERE tt.transaction_id = transactions.id)`
    )
    .get(from, to, ...filterParams(filter));
  return totalsJson(row);
}

/**
 * Per-day totals for a month, zero-filled across every calendar day.
 * @param {import('bun:sqlite').Database} db
 * @param {number} year
 * @param {number} month
 * @param {string} from
 * @param {string} to
 * @param {object} filter
 * @returns {Array<object>}
 */
function dayTotalsFor(db, year, month, from, to, filter) {
  const rows = db
    .query(
      `SELECT occurred_on, COUNT(*) AS transaction_count, ${EXPENSE_SUM}, ${INCOME_SUM}, ${NET_SUM}
         FROM transactions
        WHERE occurred_on >= ? AND occurred_on < ? AND ${filterSql('transactions', filter)}
        GROUP BY occurred_on`
    )
    .all(from, to, ...filterParams(filter));
  const byDate = new Map(rows.map((row) => [row.occurred_on, row]));
  const totalDays = daysInMonth(year, month);
  const days = [];
  for (let day = 1; day <= totalDays; day++) {
    const date = `${year}-${pad2(month)}-${pad2(day)}`;
    const row = byDate.get(date);
    days.push({
      day,
      date,
      expenseMinor: row ? row.expense_minor : 0,
      incomeMinor: row ? row.income_minor : 0,
      netMinor: row ? row.net_minor : 0,
      transactionCount: row ? row.transaction_count : 0,
    });
  }
  return days;
}

// ---------------------------------------------------------------------------
// reports
// ---------------------------------------------------------------------------

/**
 * @param {import('bun:sqlite').Database} db
 * @returns {{years: number[], default: number, current: number}}
 */
export function availableYears(db) {
  const years = db
    .query("SELECT DISTINCT substr(occurred_on, 1, 4) AS year FROM transactions ORDER BY year DESC")
    .all()
    .map((row) => Number(row.year));
  const current = new Date().getFullYear();
  const fallback = years.includes(current) ? current : years.length ? years[0] : current;
  return { years, default: fallback, current };
}

/**
 * The yearly overview.
 * @param {import('bun:sqlite').Database} db
 * @param {{year: number, filter: object}} opts
 * @returns {object}
 */
export function yearlyReport(db, { year, filter }) {
  return db.transaction(() => {
    const from = `${year}-01-01`;
    const to = `${year + 1}-01-01`;

    const rows = db
      .query(
        `SELECT substr(occurred_on, 1, 7) AS month_key, COUNT(*) AS transaction_count,
                ${EXPENSE_SUM}, ${INCOME_SUM}, ${NET_SUM}
           FROM transactions
          WHERE occurred_on >= ? AND occurred_on < ? AND ${filterSql('transactions', filter)}
          GROUP BY month_key`
      )
      .all(from, to, ...filterParams(filter));
    const byKey = new Map(rows.map((row) => [row.month_key, row]));

    const months = [];
    const totals = { expenseMinor: 0, incomeMinor: 0, netMinor: 0, transactionCount: 0 };
    for (let month = 1; month <= 12; month++) {
      const monthKey = `${year}-${pad2(month)}`;
      const row = byKey.get(monthKey);
      const expenseMinor = row ? row.expense_minor : 0;
      const incomeMinor = row ? row.income_minor : 0;
      const netMinor = row ? row.net_minor : 0;
      const transactionCount = row ? row.transaction_count : 0;
      months.push({ month, monthKey, expenseMinor, incomeMinor, netMinor, transactionCount });
      totals.expenseMinor += expenseMinor;
      totals.incomeMinor += incomeMinor;
      totals.netMinor += netMinor;
      totals.transactionCount += transactionCount;
    }

    const maxMonthExpenseMinor = months.reduce((max, entry) => Math.max(max, entry.expenseMinor), 0);

    return {
      year,
      currency: CURRENCY,
      filter: { tags: filter.tags, untagged: filter.untagged },
      months,
      totals,
      tagTotals: tagTotalsFor(db, from, to, filter),
      untagged: untaggedTotalsFor(db, from, to, filter),
      maxMonthExpenseMinor,
    };
  })();
}

/**
 * The monthly detail.
 * @param {import('bun:sqlite').Database} db
 * @param {{year: number, month: number, filter: object, limit: number, offset: number}} opts
 * @returns {object}
 */
export function monthlyReport(db, { year, month, filter, limit, offset }) {
  return db.transaction(() => {
    const { from, to } = monthRange(year, month);

    const where = `occurred_on >= ? AND occurred_on < ? AND ${filterSql('transactions', filter)}`;
    const txRows = db
      .query(`SELECT * FROM transactions WHERE ${where} ORDER BY occurred_on DESC, id DESC LIMIT ? OFFSET ?`)
      .all(from, to, ...filterParams(filter), limit, offset);
    const transactionsTotal = db.query(`SELECT COUNT(*) AS c FROM transactions WHERE ${where}`).get(from, to, ...filterParams(filter)).c;

    const transactions = txRows.map((row) => {
      const tags = tagsForTransaction(db, row.id);
      return {
        id: row.id,
        occurredOn: row.occurred_on,
        title: row.title,
        amountMinor: row.amount_minor,
        currency: row.currency,
        tags,
      };
    });

    return {
      year,
      month,
      monthKey: `${year}-${pad2(month)}`,
      currency: CURRENCY,
      filter: { tags: filter.tags, untagged: filter.untagged },
      totals: totalsFor(db, from, to, filter),
      byTag: tagTotalsFor(db, from, to, filter),
      untagged: untaggedTotalsFor(db, from, to, filter),
      days: dayTotalsFor(db, year, month, from, to, filter),
      transactions,
      transactionsTotal,
      transactionsOffset: offset,
      transactionsTruncated: offset + transactions.length < transactionsTotal,
    };
  })();
}
