/**
 * Seeding helpers for e2e scenarios (`015`).
 *
 * Reuses the real password hashing, session seeding, client crypto fixture
 * vault and plain-database record fixtures from the existing test helpers.
 * No happy-dom browser environment is created.
 */
import { COOKIE_NAME, hashPassword } from '../../../src/server/services/auth.js';
import { seedAuth } from '../../helpers/auth.js';
import {
  clientCrypto,
  ensureFixtureVault,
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

/**
 * Seed the single account with a real password hash and session, ensure the
 * fixture v3 vault, and optionally add the browser context cookie and the
 * trusted-device localStorage init script.
 *
 * @param {{db: import('bun:sqlite').Database, context: import('playwright').BrowserContext, baseURL: string}} state
 * @param {{auth?: boolean, trustedDevice?: boolean, password?: string, email?: string}} [opts]
 * @returns {Promise<{auth: object, fixture: object}>}
 */
export async function seedSession(state, opts = {}) {
  const { db, context, baseURL } = state;
  const email = opts.email || DEFAULT_EMAIL;
  const password = opts.password || FIXTURE_PASSWORD;
  const withAuth = opts.auth !== false;
  const withTrustedDevice = opts.trustedDevice !== false;

  const passwordHash = await hashPassword(password);
  const auth = seedAuth(db, { email, passwordHash });
  const fixture = await ensureFixtureVault(db, { email: auth.email, password });
  if (!fixture) throw new Error('e2e seed: fixture vault unavailable');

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

  if (withTrustedDevice) {
    const json = JSON.stringify(fixture.trustedDevice);
    const key = clientCrypto.TRUSTED_DEVICE_STORAGE_KEY;
    await context.addInitScript(
      (payload) => {
        try {
          window.localStorage.setItem(payload.key, payload.json);
        } catch {
          /* storage unavailable on this document */
        }
      },
      { key, json }
    );
  }

  return { auth, fixture };
}
