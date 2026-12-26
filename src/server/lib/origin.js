/**
 * Same-origin CSRF helpers. Forwarded headers are trusted only when the handler
 * is configured with `trustProxy` (`021`; `BUUJAI_TRUST_PROXY=1` in
 * production). Otherwise the effective origin comes from the request URL.
 */

/**
 * Return the first comma-separated token of a header value, trimmed.
 * @param {string|null|undefined} value
 * @returns {string}
 */
function firstToken(value) {
  if (typeof value !== 'string') return '';
  const comma = value.indexOf(',');
  return (comma === -1 ? value : value.slice(0, comma)).trim();
}

/**
 * Compute the effective external origin of a request.
 *
 * When `trustProxy` is false the request URL origin is used and `Host` /
 * `X-Forwarded-*` headers are ignored. When true, the existing `019` proxy
 * behaviour applies:
 * - Protocol: first `X-Forwarded-Proto` token when exactly `http`/`https`,
 *   else the request URL scheme.
 * - Host: first `X-Forwarded-Host` token, else `Host`, else `url.host`.
 * - The result is the URL-normalized origin of `<protocol>://<host>`. If the
 *   host cannot be parsed it falls back to `url.origin`.
 *
 * @param {Request} request
 * @param {URL} url
 * @param {{trustProxy?: boolean}} [options]
 * @returns {string}
 */
export function effectiveRequestOrigin(request, url, options = {}) {
  const trustProxy = !!(options && options.trustProxy);
  if (!trustProxy) return url.origin;

  const headers = request?.headers;
  const get = (name) => (headers && typeof headers.get === 'function' ? headers.get(name) : null);

  const forwardedProto = firstToken(get('x-forwarded-proto')).toLowerCase();
  const scheme = forwardedProto === 'http' || forwardedProto === 'https'
    ? forwardedProto
    : url.protocol.replace(/:$/, '');

  let host = firstToken(get('x-forwarded-host'));
  if (!host) host = firstToken(get('host'));
  if (!host) host = url.host;

  try {
    return new URL(`${scheme}://${host}`).origin;
  } catch {
    return url.origin;
  }
}

/**
 * Whether the request arrived over HTTPS. `X-Forwarded-Proto: https` is
 * honoured only when `trustProxy` is true.
 * @param {Request} request
 * @param {{trustProxy?: boolean}} [options]
 * @returns {boolean}
 */
export function isHttpsRequest(request, options = {}) {
  const trustProxy = !!(options && options.trustProxy);
  try {
    if (new URL(request.url).protocol === 'https:') return true;
  } catch {
    /* fall through */
  }
  if (!trustProxy) return false;
  const headers = request?.headers;
  const get = (name) => (headers && typeof headers.get === 'function' ? headers.get(name) : null);
  return firstToken(get('x-forwarded-proto')).toLowerCase() === 'https';
}
