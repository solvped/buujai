/**
 * E2E scenario `passkey-recovery-step-up` (023, Chromium CDP virtual
 * authenticator): recovery-code sign-in, adding a second passkey from the
 * recovery session, passkey step-up confirmations for vault password change,
 * delete data, recovery-code regeneration popup, non-last removal, and
 * removing the last passkey through the warning/vault-password/Secret-Key
 * revert flow (back to email/password sign-in).
 */
import {
  installVirtualAuthenticator,
  completeRecoveryKit,
  clearRecoveryGrant,
} from '../lib/webauthn.js';
import { createInvite } from '../../../src/server/services/accounts.js';

const SETUP_EMAIL = 'owner@example.com';
const SETUP_PASSWORD = 'test-passphrase-2026';
const NEW_PASSWORD = 'new-passphrase-2026';

export default {
  id: 'passkey-recovery-step-up',
  title: 'Recovery-code login, new passkey and passkey step-up sensitive actions',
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
    await ctx.waitFor(page.locator('#setup-form'), 'join form', { timeout: 15000 });
    await page.fill('#setup-password', SETUP_PASSWORD);
    await page.fill('#setup-password-confirm', SETUP_PASSWORD);
    await page.click('#setup-submit');
    const kit = await completeRecoveryKit(ctx, page);
    const secretText = kit.secretText;
    await ctx.waitFor(page.locator('#app-nav'), 'app nav after setup', { timeout: 20000 });
    await ctx.waitFor(page.locator('#report-context'), 'report after setup', { timeout: 15000 });

    // Opt in to the first passkey from Settings.
    await page.evaluate(() => {
      window.location.hash = '#/settings/security';
    });
    await ctx.waitFor(page.locator('#add-passkey-button'), 'add passkey button', { timeout: 15000 });
    await page.click('#add-passkey-button');
    await ctx.waitFor(page.locator('#passkey-add-modal'), 'add modal', { timeout: 10000 });
    await page.fill('#passkey-name-input', 'Laptop');
    await page.fill('#passkey-current-password', SETUP_PASSWORD);
    await page.click('#passkey-add-confirm');
    await ctx.waitFor(page.locator('#recovery-codes-modal'), 'recovery codes modal', { timeout: 25000 });
    const codes = await page.locator('#recovery-codes-list li').allTextContents();
    const recoveryCode = codes[0].trim();
    await ctx.captureDownload(() => page.click('#recovery-codes-download'));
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
    await ctx.waitFor(page.locator('#passkeys-table tr[data-passkey-id]'), 'passkey row after opt-in', {
      timeout: 15000,
    });

    // Logout and sign in with a recovery code (remembered device still valid).
    await page.click('#nav-user-menu');
    await page.click('#logout-button');
    await ctx.waitFor(page.locator('#login-recovery-link'), 'passkey login panel', { timeout: 15000 });
    await page.click('#login-recovery-link');
    await ctx.waitFor(page.locator('#login-recovery-form'), 'recovery form', { timeout: 5000 });
    await page.fill('#login-recovery-code', recoveryCode);
    await page.click('#login-recovery-submit');
    await ctx.waitFor(page.locator('#app-nav'), 'app nav after recovery login', { timeout: 25000 });
    await ctx.waitFor(page.locator('#report-context'), 'report after recovery login', { timeout: 15000 });

    // Add a second passkey from the fresh recovery session (grant satisfies step-up).
    await page.evaluate(() => {
      window.location.hash = '#/settings/security';
    });
    await ctx.waitFor(page.locator('#settings-view'), 'settings after recovery login', { timeout: 15000 });
    await ctx.waitFor(page.locator('#add-passkey-button'), 'add passkey button recovery', { timeout: 10000 });
    // A second virtual authenticator (USB) simulates a second physical key so
    // excludeCredentials does not block adding an additional passkey.
    await installVirtualAuthenticator(context, page, { transport: 'usb' });
    await page.click('#add-passkey-button');
    await ctx.waitFor(page.locator('#passkey-add-modal'), 'add modal recovery', { timeout: 10000 });
    assert.equal(
      await page.locator('#passkey-current-password').count(),
      0,
      'passkey account add modal has no current-password field'
    );
    await page.fill('#passkey-name-input', 'Phone');
    await page.click('#passkey-add-confirm');
    await ctx.waitFor(
      () => {
        const rows = document.querySelectorAll('#passkeys-table tr[data-passkey-id]');
        return rows.length === 2;
      },
      'two passkeys after recovery add',
      { timeout: 25000 }
    );

    // Expire both the client grant and the server recovery-session window so
    // subsequent sensitive actions require a real passkey assertion.
    await clearRecoveryGrant(page);
    db.query('UPDATE sessions SET created_at = ? WHERE revoked_at IS NULL').run(
      new Date(Date.now() - 11 * 60 * 1000).toISOString()
    );

    // Change vault password via passkey step-up (only vault + stepUpToken sent).
    await ctx.waitFor(page.locator('#change-password-form'), 'password form', { timeout: 10000 });
    await page.fill('#current-password', SETUP_PASSWORD);
    await page.fill('#new-password', NEW_PASSWORD);
    await page.fill('#confirm-password', NEW_PASSWORD);
    if (await page.locator('#change-password-secret-key').isVisible()) {
      await page.fill('#change-password-secret-key', secretText);
    }
    await page.click('#change-password-submit');
    await ctx.waitFor(
      () =>
        Array.from(document.querySelectorAll('.toast-body')).some((el) =>
          (el.textContent || '').includes('Password changed')
        ),
      'password changed toast after step-up',
      { timeout: 25000 }
    );
    const passwordRequests = ctx.responses.filter(
      (response) => response.method === 'POST' && response.path === '/api/account/password'
    );
    assert.ok(passwordRequests.length > 0, 'passkey password change request sent');
    assert.equal(passwordRequests[passwordRequests.length - 1].status, 200, 'passkey password change 200');

    // Seed one transaction locally (encrypted) then delete data via passkey step-up.
    const txId = await page.evaluate(async () => {
      const store = await new Promise((resolve) => require(['components/encrypted-store'], resolve));
      return store.save('transaction', {
        occurredOn: '2026-03-01',
        title: 'Step Up Data',
        amountMinor: -1000,
        comment: '',
        currency: 'CAD',
        fingerprint: 'a'.repeat(64),
        source: 'csv',
        importBatchId: null,
        sourceRow: null,
        tags: [],
        createdAt: new Date().toISOString(),
      });
    });
    assert.ok(txId, 'seeded transaction id');
    await page.evaluate(() => {
      window.location.hash = '#/settings';
    });
    await ctx.waitFor(page.locator('#delete-data-button'), 'delete data button in Account', {
      timeout: 10000,
    });
    await page.click('#delete-data-button');
    await ctx.waitFor(page.locator('#delete-data-modal'), 'delete data modal', { timeout: 5000 });
    assert.equal(await page.locator('#delete-data-password').count(), 0, 'no password field in passkey delete-data modal');
    await page.check('#delete-data-transactions');
    await ctx.waitFor(
      () => {
        const button = document.querySelector('#delete-data-confirm');
        return !!button && !button.disabled;
      },
      'delete-data confirm enabled',
      { timeout: 5000 }
    );
    await page.click('#delete-data-confirm');
    await ctx.waitFor(
      () => !document.querySelector('#delete-data-modal'),
      'delete data modal closed after step-up',
      { timeout: 25000 }
    );
    await ctx.waitFor(
      () =>
        Array.from(document.querySelectorAll('.toast-body')).some((el) =>
          (el.textContent || '').includes('Selected data deleted')
        ),
      'delete data toast',
      { timeout: 10000 }
    );

    await page.evaluate(() => {
      window.location.hash = '#/settings/security';
    });
    await ctx.waitFor(
      page.locator('#regenerate-recovery-codes-button'),
      'regenerate recovery codes button in Security',
      { timeout: 10000 }
    );
    // Regenerate recovery codes through the confirmation/status popup.
    await page.click('#regenerate-recovery-codes-button');
    await ctx.waitFor(page.locator('#recovery-codes-regenerate-modal'), 'regenerate popup', {
      timeout: 5000,
    });
    assert.ok(
      ((await page.locator('#recovery-codes-regenerate-modal').textContent()) || '').includes(
        'existing unused recovery codes will stop working'
      ),
      'regenerate popup explains old codes stop working'
    );
    await page.click('#recovery-codes-regenerate-confirm');
    await ctx.waitFor(page.locator('#recovery-codes-modal'), 'regenerated recovery codes modal', {
      timeout: 25000,
    });
    assert.equal(
      await page.locator('#recovery-codes-regenerate-modal').count(),
      0,
      'confirmation popup auto-closed before codes modal'
    );
    await ctx.captureDownload(() => page.click('#recovery-codes-download'));
    await ctx.waitFor(
      () => {
        const button = document.querySelector('#recovery-codes-confirm');
        return !!button && !button.disabled;
      },
      'regenerated codes Continue enabled',
      { timeout: 10000 }
    );
    await page.click('#recovery-codes-confirm');
    await ctx.waitFor(
      () =>
        Array.from(document.querySelectorAll('.toast-body')).some((el) =>
          (el.textContent || '').includes('Recovery codes regenerated')
        ),
      'recovery codes regenerated toast',
      { timeout: 10000 }
    );

    // Remove the Phone (USB) passkey first (non-last simple confirmation).
    const phoneRow = page.locator('#passkeys-table tr[data-passkey-id]', { hasText: 'Phone' });
    await phoneRow.locator('[data-action="remove-passkey"]').click();
    await ctx.waitFor(page.locator('#passkey-remove-modal'), 'remove passkey modal', { timeout: 5000 });
    assert.equal(
      await page.locator('#passkey-remove-last-warning').count(),
      0,
      'non-last removal has no last-passkey warning'
    );
    await page.click('#passkey-remove-confirm');
    await ctx.waitFor(
      () => document.querySelectorAll('#passkeys-table tr[data-passkey-id]').length === 1,
      'one passkey remains after non-last removal',
      { timeout: 25000 }
    );
    await ctx.waitFor(
      () => !document.querySelector('#passkey-remove-modal'),
      'non-last remove modal closed',
      { timeout: 10000 }
    );

    // Remove the last passkey: warning + vault password + Secret Key revert flow.
    const lastRow = page.locator('#passkeys-table tr[data-passkey-id]').first();
    await lastRow.locator('[data-action="remove-passkey"]').click();
    await ctx.waitFor(page.locator('#passkey-remove-modal'), 'last passkey modal', { timeout: 5000 });
    await ctx.waitFor(page.locator('#passkey-remove-last-warning'), 'last passkey warning', {
      timeout: 5000,
    });
    assert.ok(
      ((await page.locator('#passkey-remove-last-warning').textContent()) || '').includes(
        'This is your only passkey.'
      ),
      'last passkey warning shown'
    );
    assert.equal(
      await page.locator('#passkey-remove-password').isVisible(),
      true,
      'last passkey modal asks for vault password'
    );
    if (await page.locator('#passkey-remove-secret-key').isVisible()) {
      await page.fill('#passkey-remove-secret-key', secretText);
    }
    await page.fill('#passkey-remove-password', NEW_PASSWORD);
    await page.click('#passkey-remove-confirm');
    await ctx.waitFor(
      () =>
        Array.from(document.querySelectorAll('.toast-body')).some((el) =>
          (el.textContent || '').includes('Passkey removed. Password sign-in is enabled again.')
        ),
      'last passkey revert toast',
      { timeout: 30000 }
    );
    await ctx.waitFor(
      () => document.querySelectorAll('#passkeys-table tr[data-passkey-id]').length === 0,
      'no passkeys remain',
      { timeout: 15000 }
    );
    await ctx.waitFor(
      () => {
        const note = document.querySelector('#password-purpose-note');
        return !!note && note.textContent.includes('Changing your password re-encrypts your vault');
      },
      'password-mode purpose note after revert',
      { timeout: 10000 }
    );
    passkeyPhase = false;

    // Forget this device so password sign-in requires the Secret Key too.
    await ctx.waitFor(page.locator('#forget-device-button'), 'forget device button', { timeout: 10000 });
    await ctx.waitFor(
      () => {
        const button = document.querySelector('#forget-device-button');
        return !!button && !button.disabled;
      },
      'forget device enabled after revert',
      { timeout: 10000 }
    );
    await page.click('#forget-device-button');
    await ctx.waitFor(page.locator('#forget-device-modal'), 'forget device modal', { timeout: 5000 });
    await page.click('#forget-device-confirm');
    await ctx.waitFor(
      () => localStorage.getItem('buujai.trustedDevice.v2') === null,
      'device marker cleared after revert',
      { timeout: 10000 }
    );
    await ctx.waitFor(
      () => !document.querySelector('#forget-device-modal'),
      'forget device modal closed after revert',
      { timeout: 5000 }
    );

    // Logout -> email/password login form -> password + Secret Key unlock works.
    await page.click('#nav-user-menu');
    await page.click('#logout-button');
    await ctx.waitFor(page.locator('#login-form'), 'password login form after revert', {
      timeout: 15000,
    });
    assert.ok(await page.locator('#login-passkey-button').isVisible(), 'passkey login button always rendered');
    assert.ok(await page.locator('#login-email').isVisible(), 'email field visible');
    assert.ok(await page.locator('#login-password').isVisible(), 'password field visible');
    assert.equal(
      await page.inputValue('#login-email'),
      '',
      'email is not prefilled after forget device'
    );
    assert.ok(await page.locator('#login-secret-key').isVisible(), 'Secret Key field visible after forget device');
    await page.fill('#login-email', SETUP_EMAIL);
    await page.fill('#login-password', NEW_PASSWORD);
    await page.fill('#login-secret-key', secretText);
    await page.click('#login-submit');
    await ctx.waitFor(page.locator('#app-nav'), 'app nav after password revert login', {
      timeout: 25000,
    });
    await ctx.waitFor(page.locator('#report-context'), 'report after password revert login', {
      timeout: 15000,
    });

    // Zero-knowledge invariant: no passkey-account request body held a password/Secret Key,
    // except the explicit last-passkey revert DELETE newPassword.
    const trimmedSecret = secretText.replace(/-/g, '');
    const forbidden = [SETUP_PASSWORD, NEW_PASSWORD, secretText, trimmedSecret];
    assert.ok(passkeyBodies.length > 0, 'passkey-account requests were captured');
    let explicitRevertBodies = 0;
    for (const entry of passkeyBodies) {
      let allowedRevert = false;
      if (entry.method === 'DELETE' && entry.url.includes('/api/passkeys/')) {
        try {
          const parsed = JSON.parse(entry.body);
          if (parsed && parsed.newPassword === NEW_PASSWORD) allowedRevert = true;
        } catch {
          allowedRevert = false;
        }
      }
      if (allowedRevert) explicitRevertBodies += 1;
      for (const marker of forbidden) {
        if (allowedRevert && marker === NEW_PASSWORD) continue;
        assert.ok(
          !entry.body.includes(marker),
          'passkey-account request body leaked a secret: ' + entry.method + ' ' + entry.url
        );
      }
    }
    assert.equal(explicitRevertBodies, 1, 'exactly one explicit last-passkey revert newPassword body');
    assert.ok(
      ctx.responses.filter((response) => response.path === '/api/passkeys/step-up/verify').length >= 5,
      'passkey step-up assertions were used for sensitive actions'
    );
  },
};
