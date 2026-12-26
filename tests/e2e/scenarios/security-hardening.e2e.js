/**
 * E2E scenario `security-headers`: the app shell (seeded signed-in user) and
 * the login page load in Firefox with no page/console errors or CSP violations,
 * no external requests, and document security headers on every response.
 */
const REQUIRED_HEADERS = {
  'x-content-type-options': 'nosniff',
  'x-frame-options': 'DENY',
  'referrer-policy': 'no-referrer',
  'permissions-policy': 'camera=(), microphone=(), geolocation=(), payment=(), usb=()',
  'cross-origin-opener-policy': 'same-origin',
  'cross-origin-resource-policy': 'same-origin',
};

function assertSecurityHeaders(assert, headers, label) {
  const csp = headers['content-security-policy'] || '';
  assert.ok(csp.includes("default-src 'self'"), label + ': CSP default-src self');
  assert.ok(csp.includes("script-src 'self' 'unsafe-eval'"), label + ': CSP script-src');
  assert.ok(csp.includes("style-src 'self' 'unsafe-inline'"), label + ': CSP style-src');
  assert.ok(csp.includes("object-src 'none'"), label + ': CSP object-src none');
  assert.ok(csp.includes("frame-ancestors 'none'"), label + ': CSP frame-ancestors none');
  assert.ok(csp.includes("base-uri 'none'"), label + ': CSP base-uri none');
  assert.ok(csp.includes("form-action 'self'"), label + ': CSP form-action self');
  assert.ok(csp.includes("connect-src 'self'"), label + ': CSP connect-src self');
  assert.ok(!/script-src[^;]*'unsafe-inline'/.test(csp), label + ': no unsafe-inline script');
  for (const [name, value] of Object.entries(REQUIRED_HEADERS)) {
    assert.equal(headers[name], value, label + ': ' + name);
  }
  assert.ok(!('strict-transport-security' in headers), label + ': HSTS absent over plain HTTP');
}

export default {
  id: 'security-headers',
  title: 'Security headers, CSP and clean app-shell / login page loads in Firefox',

  /** @param {any} ctx */
  async run(ctx) {
    const { assert, state } = ctx;
    const { page, context, baseURL } = state;

    await ctx.seedSession();

    const appResponse = await page.goto(baseURL + '/#/reports/2026', { waitUntil: 'load' });
    assert.ok(appResponse, 'app shell document response received');
    assertSecurityHeaders(assert, await appResponse.headers(), 'app shell');
    await ctx.waitFor(page.locator('#app-nav'), 'authenticated app sidebar', { timeout: 15000 });
    await ctx.waitFor(
      () => document.querySelectorAll('#app-nav a').length > 0,
      'authenticated navigation links',
      { timeout: 15000 }
    );

    // Clear the browser cookie so the login page loads while the account exists.
    await context.clearCookies();
    const loginResponse = await page.goto(baseURL + '/', { waitUntil: 'load' });
    assert.ok(loginResponse, 'login document response received');
    assertSecurityHeaders(assert, await loginResponse.headers(), 'login page');
    await ctx.waitFor(page.locator('#login-form'), 'login form', { timeout: 15000 });
    await ctx.waitFor(
      () => window.location.hash.startsWith('#/login'),
      'router lands on login when unauthenticated',
      { timeout: 10000 }
    );
  },
};
