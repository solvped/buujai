import { ok } from '../lib/http.js';
import {
  parseYear,
  parseMonth,
  parsePagination,
  resolveFilter,
  availableYears,
  yearlyReport,
  monthlyReport,
} from '../services/reports.js';

/**
 * `GET /api/reports/years`
 * @param {Request} req
 * @param {{db: import('bun:sqlite').Database}} ctx
 * @returns {Promise<Response>}
 */
export async function years(req, { db }) {
  return ok(availableYears(db));
}

/**
 * `GET /api/reports/yearly?year=&tags=&untagged=`
 * @param {Request} req
 * @param {{query: URLSearchParams, db: import('bun:sqlite').Database}} ctx
 * @returns {Promise<Response>}
 */
export async function yearly(req, { query, db }) {
  const year = parseYear(query.get('year'));
  const filter = resolveFilter(db, { tags: query.get('tags'), untagged: query.get('untagged') });
  return ok(yearlyReport(db, { year, filter }));
}

/**
 * `GET /api/reports/monthly?year=&month=&tags=&untagged=&limit=&offset=`
 * @param {Request} req
 * @param {{query: URLSearchParams, db: import('bun:sqlite').Database}} ctx
 * @returns {Promise<Response>}
 */
export async function monthly(req, { query, db }) {
  const year = parseYear(query.get('year'));
  const month = parseMonth(query.get('month'));
  const filter = resolveFilter(db, { tags: query.get('tags'), untagged: query.get('untagged') });
  const { limit, offset } = parsePagination(query);
  return ok(monthlyReport(db, { year, month, filter, limit, offset }));
}
