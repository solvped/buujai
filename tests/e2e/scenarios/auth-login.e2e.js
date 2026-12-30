/**
 * E2E scenario `auth-login`: unauthenticated login form with Secret Key field,
 * passkey button outline/busy behavior, subtle recovery link, wrong-password
 * error, then correct password + Secret Key real-WebCrypto unlock and records
 * load with an avatar-only topbar.
 */
import { clientCrypto, FIXED_SECRET_KEY, FIXTURE_PASSWORD, DEFAULT_EMAIL } from '../lib/seed.js';

export default {
  id: 'auth-login',
  title: 'Login form, passkey busy styling, wrong-password error and real WebCrypto vault unlock',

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

    const initialControls = await page.evaluate(() => {
      const button = document.querySelector('#login-passkey-button');
      const link = document.querySelector('#login-recovery-link');
      const panel = document.querySelector('#login-passkey-panel');
      return {
        buttonClass: button ? button.className : null,
        buttonLabel: button ? button.textContent.trim() : null,
        linkClass: link ? link.className : null,
        linkLabel: link ? link.textContent.trim() : null,
        linkInPanel: !!(panel && link && panel.contains(link)),
        linkWidth: link ? link.getBoundingClientRect().width : 0,
        panelWidth: panel ? panel.getBoundingClientRect().width : 0,
      };
    });
    assert.equal(
      initialControls.buttonClass,
      'btn btn-outline-primary w-100',
      'passkey button is always an outline button'
    );
    assert.equal(initialControls.buttonLabel, 'Sign in with passkey', 'passkey button label');
    assert.equal(
      initialControls.linkClass,
      'btn btn-link btn-sm p-0 mt-2',
      'recovery link is a subtle btn-link'
    );
    assert.equal(initialControls.linkLabel, 'Try another way', 'recovery link label');
    assert.ok(initialControls.linkInPanel, 'recovery link is inside the passkey panel');
    assert.ok(
      initialControls.linkWidth > 0 && initialControls.linkWidth < initialControls.panelWidth - 20,
      'recovery link is not a full-width button'
    );

    // Hold the passkey options request to inspect the in-flight passkey state.
    ctx.allowStatus('POST', '/api/session/passkey/options', 409);
    let releasePasskeyRequest;
    const passkeyRequestGate = new Promise((resolve) => {
      releasePasskeyRequest = resolve;
    });
    await page.route('**/api/session/passkey/options', async (route) => {
      await passkeyRequestGate;
      await route.continue();
    });
    await page.fill('#login-email', DEFAULT_EMAIL);
    await page.fill('#login-password', 'typed-password-123');
    await page.fill('#login-secret-key', formattedSecretKey);
    await page.click('#login-passkey-button');
    await ctx.waitFor(
      () => {
        const button = document.querySelector('#login-passkey-button');
        return !!button && button.getAttribute('aria-busy') === 'true';
      },
      'passkey sign-in busy state',
      { timeout: 5000 }
    );

    const busyState = await page.evaluate(() => {
      const passkeyButton = document.querySelector('#login-passkey-button');
      const submit = document.querySelector('#login-submit');
      const recoveryLink = document.querySelector('#login-recovery-link');
      return {
        passkeyDisabled: passkeyButton.disabled,
        passkeyBusy: passkeyButton.getAttribute('aria-busy'),
        passkeySpinners: passkeyButton.querySelectorAll('.spinner-border').length,
        passkeyClass: passkeyButton.className,
        passkeyLabel: passkeyButton.textContent.trim(),
        submitDisabled: submit.disabled,
        submitSpinners: submit.querySelectorAll('.spinner-border').length,
        submitLabel: submit.textContent.trim(),
        recoveryDisabled: recoveryLink.disabled,
        email: document.querySelector('#login-email').value,
        password: document.querySelector('#login-password').value,
        secretKey: document.querySelector('#login-secret-key').value,
      };
    });
    assert.equal(busyState.passkeyDisabled, true, 'passkey button is disabled while waiting');
    assert.equal(busyState.passkeyBusy, 'true', 'passkey button has aria-busy');
    assert.equal(busyState.passkeySpinners, 1, 'only passkey button has one spinner');
    assert.equal(
      busyState.passkeyClass,
      'btn btn-outline-primary w-100',
      'passkey button stays outlined while busy'
    );
    assert.equal(busyState.passkeyLabel, 'Sign in with passkey', 'passkey busy label stays present');
    assert.equal(busyState.submitDisabled, true, 'password submit is disabled while passkey waits');
    assert.equal(busyState.submitSpinners, 0, 'password submit has no spinner during passkey sign-in');
    assert.equal(busyState.submitLabel, 'Sign in', 'password submit label stays Sign in');
    assert.equal(busyState.recoveryDisabled, true, 'recovery link is disabled while busy');
    assert.equal(busyState.email, DEFAULT_EMAIL, 'typed email is preserved');
    assert.equal(busyState.password, 'typed-password-123', 'typed password is preserved');
    assert.equal(busyState.secretKey, formattedSecretKey, 'typed Secret Key is preserved');

    const box = await page.locator('#login-passkey-button').boundingBox();
    assert.ok(box && box.width > 0 && box.height > 0, 'passkey button has a layout box');
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await page.waitForTimeout(100);
    const disabledStyle = await page.evaluate(() => {
      const button = document.querySelector('#login-passkey-button');
      const style = getComputedStyle(button);
      return {
        backgroundColor: style.backgroundColor,
        borderColor: style.borderColor,
        borderStyle: style.borderStyle,
        outlineColor: style.color,
        opacity: parseFloat(style.opacity),
      };
    });
    const transparentBackground =
      disabledStyle.backgroundColor === 'rgba(0, 0, 0, 0)' ||
      /,\s*0\)$/.test(disabledStyle.backgroundColor);
    assert.ok(
      transparentBackground,
      'disabled hovered passkey button background is transparent (got ' +
        disabledStyle.backgroundColor +
        ')'
    );
    assert.notEqual(
      disabledStyle.borderColor,
      'rgba(0, 0, 0, 0)',
      'disabled passkey button keeps its outline border'
    );
    assert.equal(disabledStyle.borderStyle, 'solid', 'disabled passkey button keeps outline style');
    assert.ok(disabledStyle.opacity < 1, 'disabled outline button is dimmed');

    releasePasskeyRequest();
    await ctx.waitFor(page.locator('#auth-error'), 'passkey generic error', { timeout: 15000 });
    assert.equal(
      (await page.locator('#auth-error').textContent()).trim(),
      'Passkey sign-in failed.',
      'unknown/password-only passkey attempt shows generic copy'
    );
    await page.unroute('**/api/session/passkey/options');
    await ctx.waitFor(
      () => {
        const button = document.querySelector('#login-passkey-button');
        const submit = document.querySelector('#login-submit');
        return !!button && !button.disabled && !!submit && !submit.disabled;
      },
      'passkey busy state cleared',
      { timeout: 5000 }
    );
    assert.equal(await page.inputValue('#login-email'), DEFAULT_EMAIL, 'email survives passkey error');
    assert.equal(await page.inputValue('#login-password'), 'typed-password-123', 'password survives passkey error');
    assert.equal(await page.inputValue('#login-secret-key'), formattedSecretKey, 'Secret Key survives passkey error');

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

    const topbar = await page.evaluate(() => {
      const bar = document.querySelector('#app-topbar');
      const menu = document.querySelector('#nav-user-menu');
      const avatar = menu ? menu.querySelector('.app-avatar') : null;
      return {
        hasEmailElement: !!document.querySelector('#nav-user-email'),
        hasAvatar: !!avatar,
        avatarText: avatar ? avatar.textContent.trim() : '',
        menuLabel: menu ? menu.getAttribute('aria-label') : null,
        topbarText: bar ? bar.textContent : '',
      };
    });
    assert.equal(topbar.hasEmailElement, false, 'topbar has no #nav-user-email element');
    assert.ok(topbar.hasAvatar, 'topbar account trigger has .app-avatar');
    assert.equal(
      topbar.avatarText,
      DEFAULT_EMAIL.charAt(0).toUpperCase(),
      'avatar shows the email initial'
    );
    assert.equal(topbar.menuLabel, 'Account menu', 'avatar-only account trigger keeps accessible name');
    assert.ok(!topbar.topbarText.includes(DEFAULT_EMAIL), 'topbar text contains no account email address');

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

    // Logout returns to the remembered-device login where the note is visible.
    await page.click('#nav-user-menu');
    await page.click('#logout-button');
    await ctx.waitFor(page.locator('#login-form'), 'login form after logout', { timeout: 15000 });
    await ctx.waitFor(page.locator('#login-remembered-note'), 'remembered-device note visible', {
      timeout: 10000,
    });
    const rememberedNote = await page.evaluate(() => {
      const note = document.querySelector('#login-remembered-note');
      const submit = document.querySelector('#login-submit');
      const secretGroup = document.querySelector('#login-secret-key-group');
      const rememberGroup = document.querySelector('#login-remember-device-group');
      if (!note || !submit) return { error: 'missing note or submit' };
      const noteStyle = getComputedStyle(note);
      const noteRect = note.getBoundingClientRect();
      const submitRect = submit.getBoundingClientRect();
      return {
        text: note.textContent.trim(),
        className: note.className,
        visible:
          !note.classList.contains('d-none') &&
          noteStyle.display !== 'none' &&
          noteRect.height > 0,
        secretHidden: !!secretGroup && secretGroup.classList.contains('d-none'),
        rememberHidden: !!rememberGroup && rememberGroup.classList.contains('d-none'),
        marginBottom: parseFloat(noteStyle.marginBottom) || 0,
        gap: submitRect.top - noteRect.bottom,
      };
    });
    assert.ok(!rememberedNote.error, 'remembered-device note geometry available: ' + rememberedNote.error);
    assert.equal(rememberedNote.visible, true, 'remembered-device note is visible after logout');
    assert.equal(
      rememberedNote.text,
      'Secret Key not needed on this remembered device.',
      'remembered-device note text unchanged'
    );
    assert.ok(rememberedNote.className.split(/\s+/).includes('mb-3'), 'note carries bottom spacing class');
    assert.equal(rememberedNote.secretHidden, true, 'Secret Key group is hidden on remembered device');
    assert.equal(rememberedNote.rememberHidden, true, 'remember-device group is hidden on remembered device');
    assert.ok(rememberedNote.marginBottom >= 12, 'note has form-field bottom margin');
    assert.ok(
      rememberedNote.gap >= 12,
      'remembered-device note has at least 12px gap before #login-submit (got ' +
        rememberedNote.gap +
        'px)'
    );
  },
};
