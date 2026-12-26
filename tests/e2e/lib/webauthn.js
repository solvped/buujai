/**
 * Chromium CDP WebAuthn virtual authenticator helper for passkey e2e scenarios
 * (023). Requires `browsers: ['chromium']`.
 */

/**
 * Install a UV-capable CTAP2 virtual authenticator on a Chromium page via CDP
 * and return the session/authenticator id. Chromium allows only one `internal`
 * authenticator per environment; a `usb` virtual authenticator can be added to
 * simulate a second physical security key (e.g. to add an additional passkey
 * while `excludeCredentials` excludes the first credential on the internal
 * authenticator).
 * @param {import('playwright').BrowserContext} context
 * @param {import('playwright').Page} page
 * @param {{transport?: 'internal'|'usb'|'nfc'|'ble'}} [opts]
 * @returns {Promise<{client: any, authenticatorId: string}>}
 */
export async function installVirtualAuthenticator(context, page, opts = {}) {
  const client = await context.newCDPSession(page);
  await client.send('WebAuthn.enable', { enableUI: false });
  const added = await client.send('WebAuthn.addVirtualAuthenticator', {
    options: {
      protocol: 'ctap2',
      ctap2Version: 'ctap2_1',
      transport: opts.transport || 'internal',
      hasResidentKey: true,
      hasUserVerification: true,
      isUserVerified: true,
      automaticPresenceSimulation: true,
    },
  });
  return { client, authenticatorId: added.authenticatorId };
}

/**
 * Clear the client-side in-memory recovery-code step-up grant (simulates the
 * 10-minute recovery session window expiring without waiting).
 * @param {import('playwright').Page} page
 */
export async function clearRecoveryGrant(page) {
  await page.evaluate(
    () =>
      new Promise((resolve, reject) => {
        try {
          require(['components/step-up'], function (stepUp) {
            stepUp.clearRecoveryGrant();
            resolve();
          });
        } catch (err) {
          reject(err);
        }
      })
  );
}

/**
 * Fill the recovery-kit modal download + Continue and wait for the app shell.
 * @param {any} ctx
 * @param {import('playwright').Page} page
 * @param {string} [email]
 */
export async function completeRecoveryKit(ctx, page) {
  await ctx.waitFor(page.locator('#recovery-kit-modal'), 'recovery kit modal', { timeout: 25000 });
  const secretText = ((await page.locator('#recovery-kit-secret').textContent()) || '').trim();
  const download = await ctx.captureDownload(() => page.click('#recovery-kit-download'));
  await ctx.waitFor(
    () => {
      const button = document.querySelector('#recovery-kit-confirm');
      return !!button && !button.disabled;
    },
    'recovery kit Continue enabled after download',
    { timeout: 10000 }
  );
  await page.click('#recovery-kit-confirm');
  return { secretText, download };
}
