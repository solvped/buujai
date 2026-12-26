/**
 * Security headers attached to every HTTP response (API and static) (021).
 */

export const CONTENT_SECURITY_POLICY = [
  "default-src 'self'",
  "script-src 'self' 'unsafe-eval'",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data:",
  "font-src 'self'",
  "connect-src 'self'",
  "object-src 'none'",
  "frame-src 'none'",
  "frame-ancestors 'none'",
  "base-uri 'none'",
  "form-action 'self'",
  "media-src 'none'",
  "worker-src 'none'",
].join('; ');

/**
 * Return the full security-header set.
 * @param {{https?: boolean}} [opts]
 * @returns {Record<string, string>}
 */
export function securityHeaders(opts = {}) {
  const https = !!(opts && opts.https);
  /** @type {Record<string, string>} */
  const headers = {
    'Content-Security-Policy': CONTENT_SECURITY_POLICY,
    'X-Content-Type-Options': 'nosniff',
    'X-Frame-Options': 'DENY',
    'Referrer-Policy': 'no-referrer',
    'Permissions-Policy': 'camera=(), microphone=(), geolocation=(), payment=(), usb=()',
    'Cross-Origin-Opener-Policy': 'same-origin',
    'Cross-Origin-Resource-Policy': 'same-origin',
  };
  if (https) {
    headers['Strict-Transport-Security'] = 'max-age=31536000; includeSubDomains';
  }
  return headers;
}

/**
 * Return a new Response with the security headers merged in, preserving the
 * status, status text, body and existing headers (e.g. `Set-Cookie`,
 * `Cache-Control`, `Retry-After`).
 * @param {Response} response
 * @param {{https?: boolean}} [opts]
 * @returns {Response}
 */
export function attachSecurityHeaders(response, opts = {}) {
  const headers = new Headers(response.headers);
  const extra = securityHeaders(opts);
  for (const [name, value] of Object.entries(extra)) {
    headers.set(name, value);
  }
  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  });
}
