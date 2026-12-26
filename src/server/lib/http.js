import { ApiError } from './errors.js';

/**
 * HTTP response helpers implementing the Buujai envelope convention:
 * success bodies are `{ data: ... }`, errors are `{ error: { code, message } }`.
 * Every API response carries `Cache-Control: no-store`.
 */

const NO_STORE = 'no-store';

/** Default per-route JSON body byte cap (021). */
export const DEFAULT_MAX_JSON_BYTES = 16384;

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
 * Build a `429` response with a `Retry-After` header.
 * @param {string} message
 * @param {number} retryAfterSec
 * @param {string} [code='TOO_MANY_ATTEMPTS']
 * @returns {Response}
 */
export function tooManyAttempts(message, retryAfterSec, code = 'TOO_MANY_ATTEMPTS') {
  const seconds = Math.max(1, Math.ceil(Number(retryAfterSec) || 1));
  const response = fail(code, message, 429);
  response.headers.set('retry-after', String(seconds));
  return response;
}

/**
 * Whether a parsed JSON value is a plain object (not null/array/primitive).
 * @param {unknown} value
 * @returns {boolean}
 */
export function isPlainObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

/**
 * @param {string} value
 * @returns {boolean}
 */
function isJsonContentType(value) {
  if (typeof value !== 'string') return false;
  const semi = value.indexOf(';');
  const type = (semi === -1 ? value : value.slice(0, semi)).trim().toLowerCase();
  return type === 'application/json';
}

/**
 * Read the request body as valid UTF-8 text, enforcing the byte cap while
 * streaming (cancelling the stream when exceeded) and rejecting wrong or
 * missing JSON Content-Type before parsing.
 * @param {Request} req
 * @param {number} maxBytes
 * @param {string} tooLargeCode
 * @returns {Promise<{text: string, bytes: number}>}
 */
async function readBodyText(req, maxBytes, tooLargeCode) {
  const contentType = req.headers.get('content-type');
  if (contentType !== null && !isJsonContentType(contentType)) {
    throw new ApiError(
      'UNSUPPORTED_MEDIA_TYPE',
      'Content-Type must be application/json',
      415
    );
  }

  const contentLengthRaw = req.headers.get('content-length');
  if (contentLengthRaw !== null) {
    const contentLength = Number(contentLengthRaw);
    if (Number.isFinite(contentLength) && contentLength > maxBytes) {
      throw new ApiError(
        tooLargeCode,
        `Request body exceeds the ${maxBytes} byte limit`,
        413
      );
    }
  }

  if (!req.body) {
    return { text: '', bytes: 0 };
  }

  const reader = req.body.getReader();
  const decoder = new TextDecoder();
  let total = 0;
  let text = '';
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      if (value) {
        total += value.byteLength;
        if (total > maxBytes) {
          try {
            await reader.cancel();
          } catch {
            /* stream already closed */
          }
          throw new ApiError(
            tooLargeCode,
            `Request body exceeds the ${maxBytes} byte limit`,
            413
          );
        }
        text += decoder.decode(value, { stream: true });
      }
    }
    text += decoder.decode();
  } finally {
    try {
      reader.releaseLock();
    } catch {
      /* ignore */
    }
  }

  if (total > 0 && contentType === null) {
    throw new ApiError(
      'UNSUPPORTED_MEDIA_TYPE',
      'Content-Type must be application/json',
      415
    );
  }
  return { text, bytes: total };
}

/**
 * Read a JSON request body with streaming byte limits, JSON Content-Type
 * enforcement and optional plain-object validation.
 * @param {Request} req
 * @param {{maxBytes?: number, tooLargeCode?: string, requireObject?: boolean}} [options]
 * @returns {Promise<any>}
 */
export async function readJson(req, options = {}) {
  const maxBytes = Number.isFinite(options.maxBytes) ? options.maxBytes : DEFAULT_MAX_JSON_BYTES;
  const tooLargeCode = options.tooLargeCode || 'PAYLOAD_TOO_LARGE';
  const { text } = await readBodyText(req, maxBytes, tooLargeCode);
  if (text === '') return {};
  let parsed;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new ApiError('MALFORMED_JSON', 'Request body is not valid JSON', 400);
  }
  if (options.requireObject && !isPlainObject(parsed)) {
    throw new ApiError('INVALID_REQUEST', 'Request body must be a JSON object', 422);
  }
  return parsed;
}

/**
 * Backwards-compatible limited JSON reader.
 * @param {Request} req
 * @param {number} maxBytes
 * @param {string} [tooLargeCode='BATCH_TOO_LARGE']
 * @param {{requireObject?: boolean}} [options]
 * @returns {Promise<any>}
 */
export async function readJsonLimited(req, maxBytes, tooLargeCode = 'BATCH_TOO_LARGE', options = {}) {
  return readJson(req, {
    maxBytes,
    tooLargeCode,
    requireObject: !!options.requireObject,
  });
}
