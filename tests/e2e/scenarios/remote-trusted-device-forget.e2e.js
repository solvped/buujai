/**
 * E2E scenario `remote-trusted-device-forget` (049): two separate browser
 * contexts share one account. Forgetting the remote trusted device revokes its
 * sessions immediately, does not claim to erase its offline local key before
 * contact, and clears that browser's key/marker when it next contacts the app;
 * the remote browser cannot auto-unlock or re-register without fresh unlock.
 */
import { attachInvariants, createScenarioContext } from '../lib/browser.js';
import {
  clientCrypto,
  FIXED_SECRET_KEY,
  FIXTURE_PASSWORD,
  DEFAULT_EMAIL,
  seedSession,
} from '../lib/seed.js';

export default {
  id: 'remote-trusted-device-forget',
  title: 'Remote trusted-device forget revokes sessions and clears the remote key on next contact',
  browsers: ['firefox', 'chromium'],

  /** @param {any} ctx */
  async run(ctx) {
    const { assert, state } = ctx;
    const { page, db, baseURL } = state;
    const formattedSecretKey = clientCrypto.formatSecretKey(FIXED_SECRET_KEY);
    const markerKey = clientCrypto.TRUSTED_DEVICE_STORAGE_KEY;
    const hintKey = clientCrypto.REMEMBERED_ACCOUNT_STORAGE_KEY;

    await ctx.seedSession();

    const second = await createScenarioContext(state.browser);
    const secondRecorder = attachInvariants(second.page, { baseURL });
    try {
      await seedSession(
        {
          db,
          context: second.context,
          baseURL,
          page: second.page,
        },
        { auth: true, trustedDevice: true }
      );

      // Main browser opens Settings and sees both trusted devices.
      await ctx.open('#/settings/security');
      await ctx.waitFor(
        () => document.querySelectorAll('#trusted-devices-table tr[data-device-id]').length === 2,
        'two trusted devices listed',
        { timeout: 15000 }
      );
      const remoteDeviceId = await page.evaluate(() => {
        const rows = Array.from(document.querySelectorAll('#trusted-devices-table tr[data-device-id]'));
        const remote = rows.find((row) => row.getAttribute('data-current') !== 'true');
        return remote ? remote.getAttribute('data-device-id') : null;
      });
      assert.ok(remoteDeviceId, 'remote trusted device row is listed');
      const remoteRow = db
        .query('SELECT * FROM trusted_devices WHERE device_id = ?')
        .get(remoteDeviceId);
      assert.ok(remoteRow && remoteRow.revoked_at === null, 'remote device starts active');
      const remoteSessions = db
        .query('SELECT id FROM sessions WHERE trusted_device_id = ? AND revoked_at IS NULL')
        .all(remoteDeviceId);
      assert.equal(remoteSessions.length, 1, 'remote device has one active linked session');

      // Remote browser is signed in and auto-unlocked with its local key.
      await second.page.goto(baseURL + '/#/reports/2026', { waitUntil: 'load' });
      await ctx.waitFor(second.page.locator('#app-nav'), 'remote app nav', { timeout: 20000 });
      await ctx.waitFor(second.page.locator('#report-context'), 'remote report view', { timeout: 15000 });
      const remoteBefore = await second.page.evaluate(async (key) => {
        const marker = JSON.parse(localStorage.getItem(key) || 'null');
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
        return {
          markerVersion: marker ? marker.version : null,
          markerDeviceId: marker ? marker.deviceId : null,
          hasKey: !!record && record.version === 3,
        };
      }, markerKey);
      assert.equal(remoteBefore.markerVersion, 3, 'remote browser has a v3 marker');
      assert.equal(remoteBefore.markerDeviceId, remoteDeviceId, 'remote marker matches its device id');
      assert.equal(remoteBefore.hasKey, true, 'remote browser has its IndexedDB key');

      // Main browser forgets the remote device.
      const forgetSelector =
        '#trusted-devices-table tr[data-device-id="' + remoteDeviceId + '"] [data-action="forget-device"]';
      await page.click(forgetSelector);
      await ctx.waitFor(page.locator('#forget-device-modal'), 'forget device modal', { timeout: 5000 });
      const modalText = ((await page.locator('#forget-device-modal').textContent()) || '').replace(/\s+/g, ' ');
      assert.ok(modalText.includes('signs out all sessions linked to it'), 'modal explains linked sessions end');
      assert.ok(modalText.includes('offline'), 'modal mentions offline browser');
      assert.ok(modalText.includes('next connects'), 'modal explains delayed local-key cleanup');
      assert.ok(!modalText.includes('This is this browser'), 'remote forget does not warn about current browser');
      await page.click('#forget-device-confirm');
      await ctx.waitFor(
        () => document.querySelectorAll('#trusted-devices-table tr[data-device-id]').length === 1,
        'remote device row removed after server confirmation',
        { timeout: 10000 }
      );
      assert.equal(
        await page.locator('#login-form').count(),
        0,
        'forgetting a remote device keeps the current browser signed in'
      );
      const revokedRow = db
        .query('SELECT revoked_at FROM trusted_devices WHERE device_id = ?')
        .get(remoteDeviceId);
      assert.ok(revokedRow && revokedRow.revoked_at, 'remote device row is tombstoned');
      const revokedSessions = db
        .query('SELECT revoked_at, revoked_forget FROM sessions WHERE trusted_device_id = ?')
        .all(remoteDeviceId);
      assert.ok(
        revokedSessions.length > 0 &&
          revokedSessions.every((row) => row.revoked_at && row.revoked_forget === 1),
        'remote linked sessions are revoked with the forgotten signal'
      );

      // Before it contacts the app, the remote browser still has its local key:
      // the server never claims offline storage was erased.
      const remoteOffline = await second.page.evaluate(async (key) => {
        const marker = JSON.parse(localStorage.getItem(key) || 'null');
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
        return { markerPresent: !!marker, keyPresent: !!record };
      }, markerKey);
      assert.equal(remoteOffline.markerPresent, true, 'remote marker still present while offline');
      assert.equal(remoteOffline.keyPresent, true, 'remote key still present while offline');

      // Next contact (focus) delivers the forgotten signal and clears local key/marker.
      await second.page.evaluate(() => {
        window.dispatchEvent(new Event('focus'));
      });
      await ctx.waitFor(second.page.locator('#login-form'), 'remote browser redirected to login', {
        timeout: 15000,
      });
      const remoteNotice = ((await second.page.locator('#auth-notice').textContent()) || '').trim();
      assert.equal(
        remoteNotice,
        'This device was forgotten by another session. Sign in with your recovery kit.',
        'remote browser shows the forgotten notice'
      );
      const remoteAfter = await second.page.evaluate(async (keys) => {
        const marker = localStorage.getItem(keys.markerKey);
        const hint = localStorage.getItem(keys.hintKey);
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
        return { marker: marker, hint: hint, keyPresent: !!record };
      }, { markerKey, hintKey });
      assert.equal(remoteAfter.marker, null, 'remote marker cleared on next contact');
      assert.equal(remoteAfter.hint, null, 'remote remembered-account hint cleared on next contact');
      assert.equal(remoteAfter.keyPresent, false, 'remote IndexedDB key cleared on next contact');
      assert.equal(
        await second.page.locator('#login-secret-key-group').isVisible(),
        true,
        'remote browser requires the Secret Key after forget'
      );

      // Fresh unlock can re-register with a new device id, never the revoked id.
      await second.page.fill('#login-email', DEFAULT_EMAIL);
      await second.page.fill('#login-password', FIXTURE_PASSWORD);
      await second.page.fill('#login-secret-key', formattedSecretKey);
      await second.page.click('#login-submit');
      await ctx.waitFor(second.page.locator('#app-nav'), 'remote app nav after fresh unlock', {
        timeout: 25000,
      });
      const freshMarker = await second.page.evaluate(
        (key) => JSON.parse(localStorage.getItem(key) || 'null'),
        markerKey
      );
      assert.ok(freshMarker && freshMarker.version === 3, 'fresh unlock writes a v3 marker');
      assert.notEqual(freshMarker.deviceId, remoteDeviceId, 'fresh unlock uses a new device id');
      const freshRow = db
        .query('SELECT * FROM trusted_devices WHERE device_id = ?')
        .get(freshMarker.deviceId);
      assert.ok(freshRow && freshRow.revoked_at === null, 'fresh device row is active');

      assert.deepEqual(secondRecorder.check(), [], 'remote browser has no page/console/network violations');
    } finally {
      await second.context.close();
    }
  },
};
