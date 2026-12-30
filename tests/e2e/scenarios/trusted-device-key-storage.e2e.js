/**
 * E2E scenario `trusted-device-key-storage` (022): login with Secret Key +
 * Remember this device stores only a non-extractable CryptoKey in IndexedDB
 * and a v2 marker in localStorage; reload unlocks without login; Settings
 * requires the Secret Key for password change and has no recovery-kit card;
 * Forget device forces Secret Key login after reload.
 */
import {
  clientCrypto,
  FIXED_SECRET_KEY,
  FIXTURE_PASSWORD,
  DEFAULT_EMAIL,
} from '../lib/seed.js';

export default {
  id: 'trusted-device-key-storage',
  title: 'Trusted-device v2 IndexedDB key storage, reload unlock, Settings and forget device',

  /** @param {any} ctx */
  async run(ctx) {
    const { assert, state } = ctx;
    const { page } = state;
    const formattedSecretKey = clientCrypto.formatSecretKey(FIXED_SECRET_KEY);

    await ctx.seedSession({ auth: false, trustedDevice: false });
    await ctx.open('#/login');
    await ctx.waitFor(page.locator('#login-form'), 'login form', { timeout: 15000 });
    assert.ok(
      await page.locator('#login-secret-key').isVisible(),
      'login form shows Secret Key without a trusted device'
    );
    assert.ok(
      await page.locator('#login-remember-device').isChecked(),
      'Remember this device is checked by default'
    );

    await page.fill('#login-email', DEFAULT_EMAIL);
    await page.fill('#login-password', FIXTURE_PASSWORD);
    await page.fill('#login-secret-key', formattedSecretKey);
    await page.click('#login-submit');

    await ctx.waitFor(page.locator('#app-nav'), 'app nav after login', { timeout: 25000 });
    await ctx.waitFor(page.locator('#report-context'), 'report view after login', { timeout: 15000 });

    const markerKey = clientCrypto.TRUSTED_DEVICE_STORAGE_KEY;
    const rememberedKey = clientCrypto.REMEMBERED_ACCOUNT_STORAGE_KEY;
    const markerCheck = await page.evaluate(
      ({ key, hintKey }) => {
        const raw = localStorage.getItem(key);
        const hintRaw = localStorage.getItem(hintKey);
        const legacy = localStorage.getItem('buujai.trustedDevice.v1');
        if (!raw)
          return { present: false, legacy: legacy, hintPresent: !!hintRaw, hintRaw: hintRaw || null };
        const marker = JSON.parse(raw);
        const hint = hintRaw ? JSON.parse(hintRaw) : null;
        return {
          present: true,
          legacy: legacy,
          keys: Object.keys(marker).sort(),
          version: marker.version,
          fingerprint: marker.vaultFingerprint,
          raw: raw,
          hintPresent: !!hintRaw,
          hintKeys: hint ? Object.keys(hint).sort() : [],
          hint: hint,
          hintRaw: hintRaw,
        };
      },
      { key: markerKey, hintKey: rememberedKey }
    );
    assert.equal(markerCheck.present, true, 'v2 marker present after remembered login');
    assert.deepEqual(markerCheck.keys, ['vaultFingerprint', 'version'], 'marker has only version + fingerprint');
    assert.equal(markerCheck.version, 2, 'marker version is 2');
    assert.match(markerCheck.fingerprint, /^[0-9a-f]{64}$/, 'marker fingerprint is 64 lowercase hex');
    assert.equal(markerCheck.legacy, null, 'legacy v1 record absent');
    assert.ok(!markerCheck.raw.includes(formattedSecretKey), 'marker contains no formatted Secret Key');
    assert.ok(!markerCheck.raw.includes(FIXED_SECRET_KEY), 'marker contains no canonical Secret Key');
    assert.ok(!markerCheck.raw.includes(FIXTURE_PASSWORD), 'marker contains no password');
    assert.equal(markerCheck.hintPresent, true, 'remembered-account hint present after remembered login');
    assert.deepEqual(
      markerCheck.hintKeys,
      ['email', 'vaultFingerprint', 'version'],
      'hint has only version + email + fingerprint'
    );
    assert.equal(markerCheck.hint.email, DEFAULT_EMAIL, 'hint stores the account email');
    assert.equal(markerCheck.hint.vaultFingerprint, markerCheck.fingerprint, 'hint fingerprint matches marker');
    assert.equal(markerCheck.hint.version, 1, 'hint version is 1');
    assert.ok(!markerCheck.hintRaw.includes(formattedSecretKey), 'hint contains no formatted Secret Key');
    assert.ok(!markerCheck.hintRaw.includes(FIXED_SECRET_KEY), 'hint contains no canonical Secret Key');
    assert.ok(!markerCheck.hintRaw.includes(FIXTURE_PASSWORD), 'hint contains no password');

    const idbCheck = await page.evaluate(async (expectedFingerprint) => {
      const db = await new Promise((resolve, reject) => {
        const request = indexedDB.open('buujai-device', 1);
        request.onupgradeneeded = () => {};
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error || new Error('idb open failed'));
      });
      const record = await new Promise((resolve, reject) => {
        const tx = db.transaction('keys', 'readonly');
        const request = tx.objectStore('keys').get('vault');
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error || new Error('idb get failed'));
      });
      db.close();
      if (!record) return { present: false };
      const key = record.dekKey;
      let exportRejected = false;
      try {
        await crypto.subtle.exportKey('raw', key);
      } catch (err) {
        exportRejected = true;
      }
      return {
        present: true,
        version: record.version,
        fingerprintMatch: record.vaultFingerprint === expectedFingerprint,
        isCryptoKey: key instanceof CryptoKey,
        extractable: key.extractable,
        algorithm: key.algorithm ? key.algorithm.name : null,
        usages: key.usages ? Array.from(key.usages) : [],
        exportRejected: exportRejected,
      };
    }, markerCheck.fingerprint);
    assert.equal(idbCheck.present, true, 'IndexedDB buujai-device/keys/vault record exists');
    assert.equal(idbCheck.version, 2, 'IndexedDB record version is 2');
    assert.equal(idbCheck.fingerprintMatch, true, 'IndexedDB record fingerprint matches marker');
    assert.equal(idbCheck.isCryptoKey, true, 'stored record value is a CryptoKey');
    assert.equal(idbCheck.extractable, false, 'stored CryptoKey is non-extractable');
    assert.equal(idbCheck.algorithm, 'AES-GCM', 'stored CryptoKey is AES-GCM');
    assert.ok(idbCheck.usages.includes('encrypt') && idbCheck.usages.includes('decrypt'), 'key usages');
    assert.equal(idbCheck.exportRejected, true, 'crypto.subtle.exportKey rejects for stored key');

    await page.reload({ waitUntil: 'load' });
    await ctx.waitFor(page.locator('#app-nav'), 'app nav after reload', { timeout: 20000 });
    await ctx.waitFor(page.locator('#report-context'), 'report view after reload', { timeout: 15000 });
    assert.equal(await page.locator('#login-form').count(), 0, 'reload unlocks without login form');

    // Logout keeps the marker + hint; login prefills the email and hides the Secret Key field.
    await page.click('#nav-user-menu');
    await page.click('#logout-button');
    await ctx.waitFor(page.locator('#login-form'), 'login form after logout', { timeout: 15000 });
    assert.equal(
      await page.inputValue('#login-email'),
      DEFAULT_EMAIL,
      'remembered email is prefilled after logout'
    );
    assert.equal(
      await page.locator('#login-secret-key-group').isVisible(),
      false,
      'Secret Key group is hidden on a remembered device'
    );
    assert.equal(
      await page.locator('#login-remember-device').isVisible(),
      false,
      'Remember this device checkbox is hidden on a remembered device'
    );
    assert.equal(
      await page.locator('#login-remembered-note').isVisible(),
      true,
      'remembered-device note is shown'
    );
    assert.equal(
      (await page.locator('#login-remembered-note').textContent()).trim(),
      'Secret Key not needed on this remembered device.',
      'remembered-device note copy'
    );
    assert.equal(await page.locator('#login-invite-only').count(), 0, 'invite-only note is absent');

    // Password-only login succeeds using the remembered device key.
    await page.fill('#login-password', FIXTURE_PASSWORD);
    await page.click('#login-submit');
    await ctx.waitFor(page.locator('#app-nav'), 'app nav after password-only login', { timeout: 25000 });
    await ctx.waitFor(page.locator('#report-context'), 'report view after password-only login', {
      timeout: 15000,
    });
    assert.equal(await page.locator('#login-form').count(), 0, 'remembered password-only login leaves login');

    await page.evaluate(() => {
      window.location.hash = '#/settings/security';
    });
    await ctx.waitFor(page.locator('#settings-view'), 'settings view', { timeout: 15000 });
    await ctx.waitFor(
      page.locator('#sessions-table tr[data-current="true"]'),
      'settings current session row',
      { timeout: 10000 }
    );
    assert.ok(
      await page.locator('#change-password-secret-key').isVisible(),
      'password change asks for Secret Key after device unlock'
    );
    assert.equal(
      await page.locator('#change-password-secret-in-memory').count(),
      0,
      'no in-memory Secret Key note after reload unlock'
    );
    assert.equal(await page.locator('#recovery-kit-card').count(), 0, 'no Settings recovery-kit card');
    assert.equal(
      await page.locator('#download-recovery-kit-button').count(),
      0,
      'no Settings recovery-kit download button'
    );
    assert.equal(await page.locator('#recovery-kit-prompt-modal').count(), 0, 'no recovery-kit prompt modal');

    await page.click('#forget-device-button');
    await ctx.waitFor(page.locator('#forget-device-modal'), 'forget device modal', { timeout: 5000 });
    const modalText = (await page.locator('#forget-device-modal').textContent()) || '';
    assert.ok(modalText.includes('encrypted data key and device key'), 'forget modal new wording');
    await page.click('#forget-device-confirm');
    await ctx.waitFor(
      () =>
        localStorage.getItem('buujai.trustedDevice.v2') === null &&
        localStorage.getItem('buujai.rememberedAccount.v1') === null,
      'marker and remembered-account hint removed after forget device',
      { timeout: 5000 }
    );
    await ctx.waitFor(
      () => !document.querySelector('#forget-device-modal'),
      'forget device modal closed',
      { timeout: 5000 }
    );
    assert.equal(
      await page.locator('#forget-device-button').isDisabled(),
      true,
      'forget device disabled after forget'
    );

    await page.reload({ waitUntil: 'load' });
    await ctx.waitFor(page.locator('#login-form'), 'login form after forget reload', { timeout: 15000 });
    assert.equal(
      await page.locator('#login-remembered-note').isVisible(),
      false,
      'remembered-device note is hidden after forget'
    );
    assert.equal(await page.inputValue('#login-email'), '', 'email is not prefilled after forget device');
    assert.ok(
      await page.locator('#login-secret-key').isVisible(),
      'login form requires Secret Key after forget device reload'
    );
  },
};
