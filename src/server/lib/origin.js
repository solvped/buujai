/**
 * Same-origin CSRF helpers. The effective origin is derived from the request
 * URL and the trusted proxy headers (`019`).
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
 * Compute the effective external origin of a request behind a trusted
 * TLS-terminating proxy.
 *
 * - Protocol: first `X-Forwarded-Proto` token when exactly `http`/`https`,
 *   else the request URL scheme.
 * - Host: first `X-Forwarded-Host` token, else `Host`, else `url.host`.
 * - The result is the URL-normalized origin of `<protocol>://<host>`. If the
 *   host cannot be parsed it falls back to `url.origin`.
 *
 * @param {Request} request
 * @param {URL} url
 * @returns {string}
 */
export function effectiveRequestOrigin(request, url) {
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
