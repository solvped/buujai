import { ApiError } from './errors.js';

/**
 * HTTP response helpers implementing the Buujai envelope convention:
 * success bodies are `{ data: ... }`, errors are `{ error: { code, message } }`.
 */

/**
 * @param {unknown} data
 * @param {number} [status=200]
 * @returns {Response}
 */
export function ok(data, status = 200) {
  return Response.json({ data }, { status });
}

/**
 * @param {unknown} data
 * @returns {Response}
 */
export function created(data) {
  return ok(data, 201);
}

/**
 * @returns {Response}
 */
export function noContent() {
  return new Response(null, { status: 204 });
}

/**
 * @param {string} code
 * @param {string} message
 * @param {number} [status=422]
 * @param {Record<string, unknown>} [details] optional resource-specific context
 * @returns {Response}
 */
export function fail(code, message, status = 422, details = undefined) {
  /** @type {Record<string, unknown>} */
  const error = { code, message };
  if (details) error.details = details;
  return Response.json({ error }, { status });
}

/**
 * Read a JSON request body, translating a parse failure into a 400 ApiError.
 * @param {Request} req
 * @returns {Promise<any>}
 */
export async function readJson(req) {
  const text = await req.text();
  if (text === '') return {};
  try {
    return JSON.parse(text);
  } catch {
    throw new ApiError('MALFORMED_JSON', 'Request body is not valid JSON', 400);
  }
}
