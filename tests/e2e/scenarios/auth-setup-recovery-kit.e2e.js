/**
 * E2E scenario `auth-setup-recovery-kit`: fresh database setup, mandatory
 * recovery-kit modal, real browser download and authenticated shell landing.
 */
import { createInvite } from '../../../src/server/services/accounts.js';

const RECOVERY_KIT_FILENAME = 'buujai-recovery-kit.txt';
const SETUP_EMAIL = 'owner@example.com';
const SETUP_PASSWORD = 'test-passphrase-2026';

export default {
  id: 'auth-setup-recovery-kit',
  title: 'Setup flow, recovery kit Secret Key download and authenticated shell',

  /** @param {any} ctx */
  async run(ctx) {
    const { assert, state } = ctx;
    const { page } = state;

    await ctx.open('');
    await ctx.waitFor(page.locator('#login-form'), 'login form on fresh database', { timeout: 15000 });
    const freshHash = await page.evaluate(() => window.location.hash);
    assert.ok(freshHash.startsWith('#/login'), 'fresh database opens the invite-only login route');
    assert.equal(await page.locator('#setup-form').count(), 0, 'no uninvited setup form');
    assert.equal(await page.locator('#login-invite-only').count(), 0, 'no invite-only note');

    const invite = createInvite(state.db, { email: SETUP_EMAIL });
    await ctx.open(
      '#/join?code=' + encodeURIComponent(invite.token) + '&email=' + encodeURIComponent(SETUP_EMAIL)
    );
    await ctx.waitFor(page.locator('#setup-form'), 'join form from invite link', { timeout: 15000 });
    assert.equal(await page.inputValue('#setup-email'), SETUP_EMAIL, 'invite link prefills the email');
    assert.equal(await page.locator('#setup-currency').count(), 0, 'join form has no currency field');
    await page.fill('#setup-password', SETUP_PASSWORD);
    await page.fill('#setup-password-confirm', SETUP_PASSWORD);
    await page.click('#setup-submit');

    await ctx.waitFor(page.locator('#recovery-kit-modal'), 'recovery kit modal', { timeout: 25000 });
    const secretText = ((await page.locator('#recovery-kit-secret').textContent()) || '').trim();
    const secretPattern = /^[0-9a-f]{8}-[0-9a-f]{8}-[0-9a-f]{8}-[0-9a-f]{8}$/;
    assert.ok(secretPattern.test(secretText), 'recovery kit Secret Key is 8-8-8-8 lowercase hex');
    assert.ok(await page.locator('#recovery-kit-remember').isChecked(), 'Remember this device is checked by default');
    assert.equal(
      await page.locator('#recovery-kit-confirm').isDisabled(),
      true,
      'recovery kit Continue is disabled before downloading'
    );

    const download = await ctx.captureDownload(() => page.click('#recovery-kit-download'));
    assert.equal(download.suggestedFilename, RECOVERY_KIT_FILENAME, 'recovery kit download filename matches');
    const kitText = await Bun.file(download.path).text();
    assert.ok(kitText.includes(secretText), 'recovery kit file contains the displayed Secret Key');
    assert.ok(kitText.includes(SETUP_EMAIL), 'recovery kit file contains the account email');

    await ctx.waitFor(
      () => {
        const button = document.querySelector('#recovery-kit-confirm');
        return !!button && !button.disabled;
      },
      'recovery kit Continue enabled after download',
      { timeout: 10000 }
    );
    await page.click('#recovery-kit-confirm');

    await ctx.waitFor(page.locator('#app-nav'), 'authenticated app sidebar', { timeout: 20000 });
    await ctx.waitFor(
      () => document.querySelectorAll('#app-nav a').length > 0,
      'authenticated navigation links',
      { timeout: 15000 }
    );
    await ctx.waitFor(page.locator('#report-context'), 'authenticated default view', { timeout: 15000 });

    const hash = await page.evaluate(() => window.location.hash);
    assert.ok(
      !hash.startsWith('#/login') && !hash.startsWith('#/setup') && !hash.startsWith('#/join'),
      'setup lands on an authenticated route'
    );
    assert.equal(await page.locator('#setup-form').count(), 0, 'setup form is gone');
    assert.equal(await page.locator('#login-form').count(), 0, 'login form is gone');

    await page.evaluate(() => {
      window.location.hash = '#/settings';
    });
    await ctx.waitFor(page.locator('#account-settings-card'), 'account settings card', { timeout: 15000 });
    await ctx.waitFor(page.locator('#currency-select'), 'currency selector', { timeout: 10000 });
    assert.equal(
      await page.locator('#currency-select').inputValue(),
      'CAD',
      'new account starts with CAD in Settings'
    );
  },
};
