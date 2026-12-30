/**
 * E2E scenario `passkey-passwordless-login` (023, Chromium CDP virtual
 * authenticator): password setup -> opt-in passkey from Settings -> recovery
 * codes download -> passkey sign-in on a remembered device -> forget device ->
 * passkey sign-in + local vault unlock (password + Secret Key) on a new
 * browser, with no password/Secret Key in any passkey-account `/api/*` body.
 */
import { installVirtualAuthenticator, completeRecoveryKit } from '../lib/webauthn.js';
import { createInvite } from '../../../src/server/services/accounts.js';

const SETUP_EMAIL = 'owner@example.com';
const SETUP_PASSWORD = 'test-passphrase-2026';
const RECOVERY_KIT_FILENAME = 'buujai-recovery-kit.txt';
const RECOVERY_CODES_FILENAME = 'buujai-recovery-codes.txt';

async function inspectPurposeNote(page) {
  return page.evaluate(() => {
    const note = document.querySelector('#password-purpose-note');
    const form = document.querySelector('#change-password-form');
    if (!note || !form) return null;
    const style = getComputedStyle(note);
    const rect = note.getBoundingClientRect();
    const formRect = form.getBoundingClientRect();
    const title = note.querySelector('#password-purpose-note-title');
    const body = note.querySelector('.app-inline-note-body');
    return {
      tag: note.tagName.toLowerCase(),
      inlineInfo:
        note.classList.contains('app-inline-note') &&
        note.classList.contains('app-inline-note--info'),
      role: note.getAttribute('role'),
      title: title ? title.textContent.trim() : null,
      bodyText: body ? body.textContent.trim() : null,
      marginBottom: parseFloat(style.marginBottom) || 0,
      gap: formRect.top - rect.bottom,
    };
  });
}

export default {
  id: 'passkey-passwordless-login',
  title: 'Passkey opt-in, passwordless login (remembered/new browser) and vault unlock',
  browsers: ['chromium'],

  /** @param {any} ctx */
  async run(ctx) {
    const { assert, state } = ctx;
    const { page, context, db } = state;

    await installVirtualAuthenticator(context, page);

    let passkeyPhase = false;
    /** @type {Array<{method: string, url: string, body: string}>} */
    const passkeyBodies = [];
    page.on('request', (request) => {
      if (!passkeyPhase) return;
      const url = request.url();
      if (!url.includes('/api/')) return;
      const body = request.postData();
      if (typeof body === 'string' && body.length > 0) {
        passkeyBodies.push({ method: request.method(), url, body });
      }
    });

    const invite = createInvite(db, { email: SETUP_EMAIL });
    await ctx.open(
      '#/join?code=' + encodeURIComponent(invite.token) + '&email=' + encodeURIComponent(SETUP_EMAIL)
    );
    await ctx.waitFor(page.locator('#setup-form'), 'join form on fresh database', { timeout: 15000 });
    await page.fill('#setup-password', SETUP_PASSWORD);
    await page.fill('#setup-password-confirm', SETUP_PASSWORD);
    await page.click('#setup-submit');

    const kit = await completeRecoveryKit(ctx, page);
    assert.equal(kit.download.suggestedFilename, RECOVERY_KIT_FILENAME, 'recovery kit download filename');
    const secretText = kit.secretText;
    assert.match(secretText, /^[0-9a-f]{8}(-[0-9a-f]{8}){3}$/, 'recovery kit shows Secret Key');
    await ctx.waitFor(page.locator('#app-nav'), 'app nav after setup', { timeout: 20000 });
    await ctx.waitFor(page.locator('#report-context'), 'report view after setup', { timeout: 15000 });

    await page.evaluate(() => {
      window.location.hash = '#/settings/security';
    });
    await ctx.waitFor(page.locator('#passkeys-card'), 'passkeys card', { timeout: 15000 });
    await ctx.waitFor(page.locator('#add-passkey-button'), 'add passkey button', { timeout: 10000 });
    await ctx.waitFor(page.locator('#password-purpose-note'), 'password purpose note', { timeout: 10000 });
    const passwordModeNote = await inspectPurposeNote(page);
    assert.ok(passwordModeNote, 'password mode purpose note present');
    assert.equal(passwordModeNote.tag, 'div', 'password mode note is a callout div');
    assert.equal(passwordModeNote.inlineInfo, true, 'password mode note has inline-note info classes');
    assert.equal(passwordModeNote.role, 'note', 'password mode note role=note');
    assert.equal(passwordModeNote.title, null, 'password mode note has no title');
    assert.ok(
      (passwordModeNote.bodyText || '').startsWith('Passwords must be at least 15 characters.'),
      'password mode note keeps existing wording'
    );
    assert.ok(
      passwordModeNote.marginBottom >= 12,
      'password mode note has bottom spacing margin'
    );
    assert.ok(
      passwordModeNote.gap >= 12,
      'password mode note has at least 12px gap before the password form'
    );
    await page.click('#add-passkey-button');
    await ctx.waitFor(page.locator('#passkey-add-modal'), 'add passkey modal', { timeout: 10000 });
    assert.ok(
      await page.locator('#passkey-current-password').isVisible(),
      'password account prompts for current password when adding first passkey'
    );
    await page.fill('#passkey-name-input', 'Laptop');
    await page.fill('#passkey-current-password', SETUP_PASSWORD);
    await page.click('#passkey-add-confirm');

    await ctx.waitFor(page.locator('#recovery-codes-modal'), 'recovery codes modal', { timeout: 25000 });
    const codeTexts = await page.locator('#recovery-codes-list li').allTextContents();
    assert.equal(codeTexts.length, 10, '10 recovery codes shown once');
    assert.equal(
      await page.locator('#recovery-codes-confirm').isDisabled(),
      true,
      'recovery codes Continue disabled before download'
    );
    const codesDownload = await ctx.captureDownload(() => page.click('#recovery-codes-download'));
    assert.equal(codesDownload.suggestedFilename, RECOVERY_CODES_FILENAME, 'recovery codes download filename');
    const codesFile = await Bun.file(codesDownload.path).text();
    assert.ok(codesFile.includes(codeTexts[0].trim()), 'downloaded recovery codes file has the displayed codes');
    await ctx.waitFor(
      () => {
        const button = document.querySelector('#recovery-codes-confirm');
        return !!button && !button.disabled;
      },
      'recovery codes Continue enabled',
      { timeout: 10000 }
    );
    passkeyPhase = true;
    await page.click('#recovery-codes-confirm');

    await ctx.waitFor(page.locator('#passkeys-table tr[data-passkey-id]'), 'passkey row', { timeout: 15000 });
    await ctx.waitFor(
      () => {
        const status = document.querySelector('#passkeys-mode-status');
        return !!status && status.textContent.includes('Passkeys are enabled');
      },
      'passkey mode status',
      { timeout: 10000 }
    );
    await ctx.waitFor(page.locator('#password-purpose-note-title'), 'passkey purpose note title', {
      timeout: 10000,
    });
    const passkeyModeNote = await inspectPurposeNote(page);
    assert.ok(passkeyModeNote, 'passkey mode purpose note present');
    assert.equal(passkeyModeNote.tag, 'div', 'passkey mode note is a callout div');
    assert.equal(passkeyModeNote.inlineInfo, true, 'passkey mode note has inline-note info classes');
    assert.equal(passkeyModeNote.role, 'note', 'passkey mode note role=note');
    assert.equal(
      passkeyModeNote.title,
      'Passkey sign-in is enabled',
      'passkey mode note title is exact'
    );
    assert.ok(
      (passkeyModeNote.bodyText || '').includes('only used to unlock your vault'),
      'passkey mode note explains vault-only password'
    );
    assert.ok(passkeyModeNote.gap >= 12, 'passkey mode note has at least 12px gap before the form');
    assert.equal(
      await page.locator('#passkeys-table tr[data-passkey-id]').count(),
      1,
      'one passkey registered'
    );
    const storedHash = db.query('SELECT password_hash FROM users').get().password_hash;
    assert.equal(storedHash, '', 'first passkey cleared password hash');

    // Logout -> passkey login panel.
    await page.click('#nav-user-menu');
    await page.click('#logout-button');
    await ctx.waitFor(page.locator('#login-passkey-button'), 'passkey login panel', { timeout: 15000 });
    assert.ok(await page.locator('#login-form').isVisible(), 'login form is always rendered');
    assert.ok(await page.locator('#login-email').isVisible(), 'email field is always rendered');
    assert.equal(
      await page.inputValue('#login-email'),
      SETUP_EMAIL,
      'remembered email is prefilled after logout'
    );
    assert.equal(
      await page.locator('#login-secret-key-group').isVisible(),
      false,
      'Secret Key group is hidden on a remembered device'
    );
    assert.equal(
      await page.locator('#login-remembered-note').isVisible(),
      true,
      'remembered-device note is shown'
    );

    // Remembered device: passkey login with the prefilled email unlocks directly, no password prompt.
    await page.click('#login-passkey-button');
    await ctx.waitFor(page.locator('#app-nav'), 'app nav after passkey login', { timeout: 25000 });
    await ctx.waitFor(page.locator('#report-context'), 'report view after passkey login', { timeout: 15000 });
    assert.equal(await page.locator('#vault-unlock-form').count(), 0, 'remembered device needs no vault unlock');
    assert.equal(await page.locator('#login-password').count(), 0, 'no password prompt on remembered device');

    // Forget device and reload -> passkey login asks for local vault unlock.
    await page.evaluate(() => {
      window.location.hash = '#/settings/security';
    });
    await ctx.waitFor(page.locator('#forget-device-button'), 'forget device button', { timeout: 15000 });
    await ctx.waitFor(
      () => {
        const button = document.querySelector('#forget-device-button');
        return !!button && !button.disabled;
      },
      'forget device enabled',
      { timeout: 10000 }
    );
    await page.click('#forget-device-button');
    await ctx.waitFor(page.locator('#forget-device-modal'), 'forget device modal', { timeout: 5000 });
    await page.click('#forget-device-confirm');
    await ctx.waitFor(
      () => localStorage.getItem('buujai.trustedDevice.v2') === null,
      'device marker cleared',
      { timeout: 10000 }
    );
    await ctx.waitFor(
      () => !document.querySelector('#forget-device-modal'),
      'forget device modal closed',
      { timeout: 5000 }
    );

    await page.reload({ waitUntil: 'load' });
    await ctx.waitFor(page.locator('#login-passkey-button'), 'passkey login after forget+reload', {
      timeout: 20000,
    });
    assert.equal(
      await page.inputValue('#login-email'),
      '',
      'email is not prefilled after forget device'
    );
    assert.equal(
      await page.locator('#login-remembered-note').isVisible(),
      false,
      'remembered-device note is hidden after forget device'
    );
    await page.fill('#login-email', SETUP_EMAIL);
    await page.click('#login-passkey-button');
    await ctx.waitFor(page.locator('#vault-unlock-form'), 'vault unlock form on new browser', { timeout: 25000 });
    assert.ok(await page.locator('#vault-unlock-secret-key').isVisible(), 'Secret Key field visible');
    await page.fill('#vault-unlock-password', SETUP_PASSWORD);
    await page.fill('#vault-unlock-secret-key', secretText);
    await page.click('#vault-unlock-submit');
    await ctx.waitFor(page.locator('#app-nav'), 'app nav after local vault unlock', { timeout: 25000 });
    await page.evaluate(() => {
      window.location.hash = '#/';
    });
    await ctx.waitFor(page.locator('#report-context'), 'report view after local unlock', { timeout: 15000 });
    assert.equal(await page.locator('#login-form').count(), 0, 'logged in with passkey + local unlock');

    // Zero-knowledge invariant: no passkey-account request body held password/Secret Key.
    const trimmedSecret = secretText.replace(/-/g, '');
    const forbidden = [SETUP_PASSWORD, secretText, trimmedSecret];
    assert.ok(passkeyBodies.length > 0, 'passkey-account requests were captured');
    for (const entry of passkeyBodies) {
      for (const marker of forbidden) {
        assert.ok(
          !entry.body.includes(marker),
          'passkey-account request body leaked a secret: ' + entry.method + ' ' + entry.url
        );
      }
    }
  },
};
