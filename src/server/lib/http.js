import { ApiError } from './errors.js';

/**
 * HTTP response helpers implementing the Buujai envelope convention:
 * success bodies are `{ data: ... }`, errors are `{ error: { code, message } }`.
 * Every API response carries `Cache-Control: no-store`.
 */

const NO_STORE = 'no-store';

/**
 * @param {unknown} data
 * @param {number} [status=200]
 * @returns {Response}
 */
export function ok(data, status = 200) {
  return new Response(JSON.stringify({ data }), {
    status,
    headers: { 'content-type': 'application/json', 'cache-control': NO_STORE },
  });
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
  return new Response(null, { status: 204, headers: { 'cache-control': NO_STORE } });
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
  return new Response(JSON.stringify({ error }), {
    status,
    headers: { 'content-type': 'application/json', 'cache-control': NO_STORE },
  });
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

/**
 * Read a JSON request body while enforcing a maximum UTF-8 byte size.
 * @param {Request} req
 * @param {number} maxBytes
 * @param {string} tooLargeCode
 * @returns {Promise<any>}
 */
export async function readJsonLimited(req, maxBytes, tooLargeCode = 'BATCH_TOO_LARGE') {
  const text = await req.text();
  if (new TextEncoder().encode(text).length > maxBytes) {
    throw new ApiError(tooLargeCode, `Request body exceeds the ${maxBytes} byte limit`, 413);
  }
  if (text === '') return {};
  try {
    return JSON.parse(text);
  } catch {
    throw new ApiError('MALFORMED_JSON', 'Request body is not valid JSON', 400);
  }
}
