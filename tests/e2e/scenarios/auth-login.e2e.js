/**
 * E2E scenario `auth-login`: unauthenticated login form with Secret Key field,
 * wrong-password error, then correct password + Secret Key real-WebCrypto
 * unlock and records load.
 */
import { clientCrypto, FIXED_SECRET_KEY, FIXTURE_PASSWORD, DEFAULT_EMAIL } from '../lib/seed.js';

export default {
  id: 'auth-login',
  title: 'Login form, wrong-password error and real WebCrypto vault unlock',

  /** @param {any} ctx */
  async run(ctx) {
    const { assert, state } = ctx;
    const { page } = state;
    const formattedSecretKey = clientCrypto.formatSecretKey(FIXED_SECRET_KEY);

    await ctx.seedSession({ auth: false, trustedDevice: false });
    await ctx.open('');
    await ctx.waitFor(page.locator('#login-form'), 'login form', { timeout: 15000 });

    assert.equal(await page.inputValue('#login-email'), '', 'email is empty on a new device');
    assert.ok(
      await page.locator('#login-secret-key').isVisible(),
      'login Secret Key field is visible without a trusted device'
    );
    assert.equal(
      await page.locator('#login-remembered-note').isVisible(),
      false,
      'remembered-device note is hidden on a new device'
    );
    assert.equal(await page.locator('#app-nav a').count(), 0, 'unauthenticated nav has no links');

    ctx.allowStatus('POST', '/api/session/login', 401);
    await page.fill('#login-email', DEFAULT_EMAIL);
    await page.fill('#login-password', 'wrong-password');
    await page.fill('#login-secret-key', formattedSecretKey);
    await page.click('#login-submit');

    await ctx.waitFor(page.locator('#auth-error'), 'login error alert', { timeout: 15000 });
    const errorText = (await page.locator('#auth-error').textContent()) || '';
    assert.ok(errorText.includes('Invalid email or password'), 'wrong password shows invalid credentials error');
    assert.ok(await page.locator('#login-form').isVisible(), 'stays on login form after wrong password');
    assert.equal(await page.locator('#app-nav a').count(), 0, 'still no nav links after failed login');

    await page.fill('#login-email', DEFAULT_EMAIL);
    await page.fill('#login-password', FIXTURE_PASSWORD);
    await page.fill('#login-secret-key', formattedSecretKey);
    await page.click('#login-submit');

    await ctx.waitFor(
      () => document.querySelectorAll('#app-nav a').length > 0,
      'authenticated navigation after unlock',
      { timeout: 25000 }
    );
    await ctx.waitFor(page.locator('#report-context'), 'authenticated report view', { timeout: 15000 });

    const hash = await page.evaluate(() => window.location.hash);
    assert.ok(
      !hash.startsWith('#/login') && !hash.startsWith('#/setup'),
      'successful login lands on an authenticated route'
    );
    const recordsOk = ctx.responses.some(
      (response) =>
        response.method === 'GET' && response.path === '/api/records' && response.status === 200
    );
    assert.ok(recordsOk, 'GET /api/records returned 200 after unlock');
  },
};
