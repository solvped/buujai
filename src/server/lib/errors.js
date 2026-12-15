/**
 * A coded API error. Services and routes throw these; the router serialises them
 * into the `{ error: { code, message } }` envelope with the given HTTP status.
 */
export class ApiError extends Error {
  /**
   * @param {string} code - stable machine-readable error code (e.g. `EMPTY_FILE`)
   * @param {string} message - human-readable message
   * @param {number} [status=422] - HTTP status code
   * @param {Record<string, unknown>} [details] - extra fields merged into the error object
   */
  constructor(code, message, status = 422, details = undefined) {
    super(message);
    this.name = 'ApiError';
    this.code = code;
    this.status = status;
    if (details) this.details = details;
  }
}
