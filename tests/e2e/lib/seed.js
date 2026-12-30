/**
 * Seeding helpers for e2e scenarios (`015`).
 *
 * Reuses the real password hashing, session seeding, client crypto fixture
 * vault and plain-database record fixtures from the existing test helpers.
 * No happy-dom browser environment is created.
 */
import { readFileSync } from 'node:fs';
import { COOKIE_NAME, hashPassword } from '../../../src/server/services/auth.js';
import { seedAuth } from '../../helpers/auth.js';
import {
  clientCrypto,
  ensureFixtureVault,
  seedTrustedDeviceRow,
  FIXED_SECRET_KEY,
  FIXTURE_PASSWORD_DEFAULT,
} from '../../browser/crypto-fixtures.js';
import {
  assignTag,
  seedRecord,
  seedRule,
  seedTag,
  seedTransaction,
} from '../../browser/fixtures.js';

export {
  assignTag,
  clientCrypto,
  FIXED_SECRET_KEY,
  seedRecord,
  seedRule,
  seedTag,
  seedTransaction,
};

export const FIXTURE_PASSWORD = FIXTURE_PASSWORD_DEFAULT;
export const DEFAULT_EMAIL = 'test@example.com';

const APP_VERSION = JSON.parse(
  readFileSync(new URL('../../../package.json', import.meta.url), 'utf8')
).version;

/**
 * Seed the single account with a real password hash and session, ensure the
 * fixture v3 vault, and optionally add the browser context cookie and seed the
 * v3 trusted-device registry row + IndexedDB key + marker (awaited before the
 * app boots).
 *
 * @param {{db: import('bun:sqlite').Database, context: import('playwright').BrowserContext, baseURL: string, page: import('playwright').Page}} state
 * @param {{auth?: boolean, trustedDevice?: boolean, password?: string, email?: string}} [opts]
 * @returns {Promise<{auth: object, fixture: object}>}
 */
export async function seedSession(state, opts = {}) {
  const { db, context, baseURL, page } = state;
  const email = opts.email || DEFAULT_EMAIL;
  const password = opts.password || FIXTURE_PASSWORD;
  const withAuth = opts.auth !== false;
  const withTrustedDevice = opts.trustedDevice !== false;

  const passwordHash = await hashPassword(password);
  const auth = seedAuth(db, { email, passwordHash });
  const fixture = await ensureFixtureVault(db, {
    email: auth.email,
    password,
    userId: auth.userId,
  });
  if (!fixture) throw new Error('e2e seed: fixture vault unavailable');

  // Seed the seen-release key (032/038) so the automatic What's new modal does
  // not block unrelated scenarios; scenarios that test it can override storage.
  await context.addInitScript(
    (payload) => {
      try {
        if (window.localStorage && window.localStorage.getItem(payload.key) === null) {
          window.localStorage.setItem(payload.key, payload.version);
        }
      } catch {
        /* storage unavailable on this document */
      }
    },
    { key: 'buujai.seenRelease.v1.' + auth.userId, version: APP_VERSION }
  );

  if (withAuth) {
    await context.addCookies([
      {
        name: COOKIE_NAME,
        value: auth.token,
        url: baseURL,
        httpOnly: true,
        sameSite: 'Lax',
      },
    ]);
  }

  if (withTrustedDevice && page) {
    const markerKey = clientCrypto.TRUSTED_DEVICE_STORAGE_KEY;
    const legacyKey = clientCrypto.LEGACY_TRUSTED_DEVICE_STORAGE_KEY;
    const legacyV2Key = clientCrypto.LEGACY_TRUSTED_DEVICE_V2_STORAGE_KEY;
    const rememberedKey = clientCrypto.REMEMBERED_ACCOUNT_STORAGE_KEY;
    const deviceId = clientCrypto.generateDeviceId();
    seedTrustedDeviceRow(db, {
      userId: auth.userId,
      email: auth.email,
      deviceId: deviceId,
      userAgent: 'Mozilla/5.0 (X11; Linux x86_64; rv:128.0) Gecko/20100101 Firefox/128.0',
      sessionId: withAuth ? auth.sessionId : undefined,
    });
    if (!page.url().startsWith(baseURL)) {
      await page.goto(baseURL + '/css/app.css', { waitUntil: 'load' });
    }
    await page.evaluate(
      async (payload) => {
        try {
          if (
            localStorage.getItem(payload.markerKey) ||
            localStorage.getItem(payload.legacyKey) ||
            localStorage.getItem(payload.legacyV2Key)
          ) {
            return false;
          }
          const binary = atob(payload.dekBase64);
          const bytes = new Uint8Array(binary.length);
          for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
          const dekKey = await crypto.subtle.importKey(
            'raw',
            bytes,
            { name: 'AES-GCM' },
            false,
            ['encrypt', 'decrypt']
          );
          bytes.fill(0);
          const db = await new Promise((resolve, reject) => {
            const request = indexedDB.open('buujai-device', 1);
            request.onupgradeneeded = () => {
              const idb = request.result;
              if (!idb.objectStoreNames.contains('keys')) idb.createObjectStore('keys');
            };
            request.onsuccess = () => resolve(request.result);
            request.onerror = () => reject(request.error || new Error('idb open failed'));
            request.onblocked = () => reject(new Error('idb open blocked'));
          });
          await new Promise((resolve, reject) => {
            const tx = db.transaction('keys', 'readwrite');
            tx.objectStore('keys').put(
              {
                version: 3,
                deviceId: payload.deviceId,
                vaultFingerprint: payload.fingerprint,
                dekKey: dekKey,
              },
              'vault'
            );
            tx.oncomplete = () => resolve();
            tx.onerror = () => reject(tx.error || new Error('idb put failed'));
            tx.onabort = () => reject(tx.error || new Error('idb put aborted'));
          });
          db.close();
          localStorage.setItem(
            payload.markerKey,
            JSON.stringify({
              version: 3,
              deviceId: payload.deviceId,
              vaultFingerprint: payload.fingerprint,
            })
          );
          localStorage.setItem(
            payload.rememberedKey,
            JSON.stringify({
              version: 1,
              email: payload.email,
              vaultFingerprint: payload.fingerprint,
            })
          );
          return true;
        } catch {
          return false;
        }
      },
      {
        markerKey,
        legacyKey,
        legacyV2Key,
        rememberedKey,
        deviceId,
        fingerprint: fixture.fingerprint,
        email: fixture.email || auth.email,
        dekBase64: fixture.dekBytes,
      }
    );
  }

  return { auth, fixture };
}
