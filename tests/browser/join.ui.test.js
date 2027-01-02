import { describe, expect, test } from 'bun:test';
import { openDatabase } from '../../src/server/db/index.js';
import { hashPassword } from '../../src/server/services/auth.js';
import { createInvite, revokeInvite } from '../../src/server/services/accounts.js';
import { seedUser } from '../helpers/auth.js';
import { createEnv } from './env.js';
import {
  FIXED_SECRET_KEY,
  FIXTURE_PASSWORD,
  clientCrypto,
  seedTransaction,
  storeFor,
} from './fixtures.js';
import { ensureFixtureVault } from './crypto-fixtures.js';
import { useTestClock } from '../helpers/clock.js';

useTestClock();

const EMAIL = 'me@example.com';
const PASSWORD = 'test-passphrase-2026';

function fillSetup(env, email, password, confirm) {
  env.type(env.$('#setup-email'), email);
  env.type(env.$('#setup-password'), password);
  env.type(env.$('#setup-password-confirm'), confirm);
}

async function confirmRecoveryKit(env) {
  await env.waitFor(() => env.$('#recovery-kit-modal'), { label: 'recovery kit modal', timeout: 12000 });
  env.click(env.$('#recovery-kit-download'));
  await env.waitFor(() => env.$('#recovery-kit-confirm').disabled === false, { label: 'download unlocked Continue' });
  env.click(env.$('#recovery-kit-confirm'));
  await env.waitFor(() => env.$('#recovery-kit-modal') === null, { label: 'recovery kit closed', timeout: 12000 });
}

async function joinUrl(token, email = EMAIL) {
  return `#/join?code=${encodeURIComponent(token)}&email=${encodeURIComponent(email)}`;
}

describe('028 join page and multi-account browser flows', () => {
  test('fresh install uses #/login and #/setup redirects to #/join; invite link prefills email without a ZK card', async () => {
    const env1 = await createEnv({ hash: '#/reports/2026', auth: false });
    expect(env1.window.location.hash).toBe('#/login?next=%2Freports%2F2026');
    expect(env1.$('#login-form')).toBeTruthy();
    expect(env1.$('#login-invite-only')).toBeNull();
    expect(env1.$('#setup-form')).toBeNull();

    const env2 = await createEnv({ hash: '#/setup', auth: false });
    expect(env2.window.location.hash).toBe('#/join');
    expect(env2.$('#setup-form')).toBeTruthy();
    expect(env2.$('#login-form')).toBeNull();

    const db = openDatabase(':memory:');
    const invite = createInvite(db, { email: EMAIL });
    const env3 = await createEnv({ hash: await joinUrl(invite.token), db, auth: false });
    expect(env3.$('#setup-form')).toBeTruthy();
    expect(env3.$('#setup-email').value).toBe(EMAIL);
    expect(env3.$('#setup-password')).toBeTruthy();
    expect(env3.$('#setup-password-confirm')).toBeTruthy();
    expect(env3.$('#setup-currency')).toBeNull();
    expect(env3.$('#setup-zk-note')).toBeNull();
    expect(env3.$('#auth-hero-zk')).toBeNull();
    expect(env3.$('.auth-card').textContent).toContain('Join Buujai');
  });

  test('submitting a valid invite creates the account, saves the vault for that user and lands in the app', async () => {
    const db = openDatabase(':memory:');
    const invite = createInvite(db, { email: EMAIL });
    const env = await createEnv({ hash: await joinUrl(invite.token), db, auth: false });
    fillSetup(env, EMAIL, PASSWORD, PASSWORD);
    env.click(env.$('#setup-submit'));

    await env.waitFor(() => env.$('#recovery-kit-modal'), { label: 'recovery kit modal', timeout: 12000 });
    expect(env.$('#recovery-kit-secret').textContent).toMatch(/^[0-9a-f]{8}(-[0-9a-f]{8}){3}$/);
    expect(env.$('#recovery-kit-remember').checked).toBe(true);
    expect(env.$('#recovery-kit-confirm').disabled).toBe(true);

    env.click(env.$('#recovery-kit-download'));
    await env.waitFor(() => env.$('#recovery-kit-confirm').disabled === false, { label: 'Continue enabled' });
    env.click(env.$('#recovery-kit-confirm'));
    await env.waitFor(() => env.$('#nav-user-menu'), { label: 'nav user email', timeout: 12000 });
    await env.waitFor(() => env.$('#report-year'), { label: 'report view rendered', timeout: 8000 });

    const setupCall = env.fetchLog.find((f) => f.method === 'POST' && f.url === '/api/session/setup');
    expect(setupCall).toBeTruthy();
    const body = JSON.parse(setupCall.body);
    expect(body.invite).toBe(invite.token);
    expect(body.userAgent).toBe(env.window.navigator.userAgent);
    expect(env.fetchLog.some((f) => f.method === 'PUT' && f.url === '/api/vault')).toBe(true);

    const user = db.query('SELECT * FROM users').get();
    expect(user.email).toBe(EMAIL);
    expect(user.status).toBe('active');
    expect(user.last_active_at).toBeTruthy();
    const vault = db.query('SELECT * FROM data_vault').get();
    expect(vault.user_id).toBe(user.id);
    const inviteRow = db.query('SELECT * FROM invites').get();
    expect(inviteRow.used_at).toBeTruthy();
    expect(inviteRow.used_by_user_id).toBe(user.id);
    expect(JSON.stringify(inviteRow)).not.toContain(invite.token);
    expect(env.db.query('SELECT COUNT(*) AS c FROM users').get().c).toBe(1);
    expect(env.$('#nav-user-email')).toBeNull();
    expect(env.$('#nav-user-menu .app-avatar').textContent.trim()).toBe('M');
    expect(env.$('#app-topbar').textContent).not.toContain(EMAIL);
    const settings = storeFor(env).getAll('account_settings');
    expect(settings).toHaveLength(1);
    expect(settings[0].currency).toBe('CAD');
    expect(settings[0].idleTimeoutMinutes).toBe(30);
    const hash = env.window.location.hash;
    expect(hash === '#/' || hash.indexOf('#/reports/') === 0).toBe(true);
    const marker = JSON.parse(env.window.localStorage.getItem(clientCrypto.TRUSTED_DEVICE_STORAGE_KEY));
    expect(marker).toEqual({
      version: 3,
      deviceId: expect.stringMatching(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/),
      vaultFingerprint: expect.stringMatching(/^[0-9a-f]{64}$/),
    });
    expect(env.deviceStore.getRecord().dekKey.extractable).toBe(false);
  }, 30000);

  test('join errors (missing/unknown/used/expired/revoked/mismatch) show #auth-error and create no account or session', async () => {
    const cases = [
      {
        name: 'missing code',
        setup(db) {
          return { hash: '#/join', email: EMAIL, expected: 'invite' };
        },
      },
      {
        name: 'unknown code',
        setup(db) {
          return { hash: '#/join?code=unknown&email=' + encodeURIComponent(EMAIL), email: EMAIL, expected: 'invalid' };
        },
      },
      {
        name: 'used code',
        setup(db) {
          const invite = createInvite(db, { email: EMAIL });
          db.query('UPDATE invites SET used_at = ? WHERE id = ?').run(new Date().toISOString(), invite.id);
          return { hash: `#/join?code=${encodeURIComponent(invite.token)}&email=${encodeURIComponent(EMAIL)}`, email: EMAIL, expected: 'used' };
        },
      },
      {
        name: 'expired code',
        setup(db) {
          const invite = createInvite(db, {
            email: EMAIL,
            days: 1,
            now: Date.now() - 2 * 86400000,
          });
          return { hash: `#/join?code=${encodeURIComponent(invite.token)}&email=${encodeURIComponent(EMAIL)}`, email: EMAIL, expected: 'expired' };
        },
      },
      {
        name: 'revoked code',
        setup(db) {
          const invite = createInvite(db, { email: EMAIL });
          revokeInvite(db, invite.id);
          return { hash: `#/join?code=${encodeURIComponent(invite.token)}&email=${encodeURIComponent(EMAIL)}`, email: EMAIL, expected: 'invalid' };
        },
      },
      {
        name: 'email mismatch',
        setup(db) {
          const invite = createInvite(db, { email: 'other@example.com' });
          return { hash: `#/join?code=${encodeURIComponent(invite.token)}&email=${encodeURIComponent(EMAIL)}`, email: EMAIL, expected: 'different email' };
        },
      },
    ];

    for (const testCase of cases) {
      const db = openDatabase(':memory:');
      const spec = testCase.setup(db);
      const env = await createEnv({ hash: spec.hash, db, auth: false });
      expect(env.window.location.hash.indexOf('#/join')).toBe(0);
      fillSetup(env, spec.email, PASSWORD, PASSWORD);
      env.click(env.$('#setup-submit'));
      const error = await env.waitFor(() => env.$('#auth-error'), {
        label: `auth error for ${testCase.name}`,
        timeout: 3000,
      });
      expect(error.textContent.toLowerCase()).toContain(spec.expected);
      expect(env.window.location.hash.indexOf('#/join')).toBe(0);
      expect(db.query('SELECT COUNT(*) AS c FROM users').get().c).toBe(0);
      expect(db.query('SELECT COUNT(*) AS c FROM sessions').get().c).toBe(0);
      expect(env.$('#recovery-kit-modal')).toBeNull();
    }
  });

  test('mismatching passwords and short passwords stay client-side on #/join', async () => {
    const db = openDatabase(':memory:');
    const invite = createInvite(db, { email: EMAIL });
    const env = await createEnv({ hash: await joinUrl(invite.token), db, auth: false });
    fillSetup(env, EMAIL, PASSWORD, 'password456');
    env.click(env.$('#setup-submit'));
    let error = await env.waitFor(() => env.$('#auth-error'), { label: 'mismatch error' });
    expect(error.textContent).toContain('Passwords do not match');
    expect(env.fetchLog.filter((f) => f.url === '/api/session/setup')).toHaveLength(0);

    fillSetup(env, EMAIL, 'x'.repeat(14), 'x'.repeat(14));
    env.click(env.$('#setup-submit'));
    error = await env.waitFor(() => env.$('#auth-error'), { label: 'min length error' });
    expect(error.textContent.trim()).toBe('Password must be between 15 and 200 characters');
    expect(env.fetchLog.filter((f) => f.url === '/api/session/setup')).toHaveLength(0);
  });

  test('two accounts sequentially on one browser keep their data and vaults isolated', async () => {
    const db = openDatabase(':memory:');
    const passwordHash = await hashPassword(FIXTURE_PASSWORD);
    const a = seedUser(db, { email: 'a@example.com', passwordHash });
    const b = seedUser(db, { email: 'b@example.com', passwordHash });
    await ensureFixtureVault(db, { email: a.email, password: FIXTURE_PASSWORD, userId: a.id });
    await ensureFixtureVault(db, { email: b.email, password: FIXTURE_PASSWORD, userId: b.id });
    await seedTransaction(db, { userId: a.id, title: 'A secret', amountMinor: -111, currency: 'CAD' });
    await seedTransaction(db, { userId: b.id, title: 'B secret', amountMinor: -222, currency: 'CAD' });

    const env = await createEnv({ hash: '#/login', db, auth: false });
    const login = (email, password, secretKey) => {
      env.type(env.$('#login-email'), email);
      env.type(env.$('#login-password'), password);
      env.type(env.$('#login-secret-key'), secretKey);
      env.click(env.$('#login-submit'));
    };

    login('a@example.com', FIXTURE_PASSWORD, FIXED_SECRET_KEY);
    await env.waitFor(() => env.$('#nav-user-menu'), { label: 'A logged in', timeout: 15000 });
    await env.waitFor(() => storeFor(env).getAll('transaction').some((tx) => tx.title === 'A secret'), {
      label: 'A record in store',
    });
    expect(storeFor(env).getAll('transaction').map((tx) => tx.title)).toEqual(['A secret']);
    expect(env.deviceStore.hasMarker()).toBe(true);

    // Logout A.
    env.click(env.$('#logout-button'));
    await env.waitFor(() => env.window.location.hash === '#/login' && env.$('#login-form'), {
      label: 'back to login after logout',
    });

    // B's vault must not be unlocked by A's remembered device marker.
    login('b@example.com', FIXTURE_PASSWORD, '');
    const error = await env.waitFor(() => env.$('#auth-error'), { label: 'B blank secret key error', timeout: 8000 });
    expect(error.textContent).toContain('Incorrect password or Secret Key.');
    expect(env.$('#login-reset-data')).toBeTruthy();
    expect(env.deviceStore.hasMarker()).toBe(false);
    expect(env.window.location.hash.indexOf('#/login')).toBe(0);

    // Entering B's Secret Key succeeds and shows only B data.
    login('b@example.com', FIXTURE_PASSWORD, FIXED_SECRET_KEY);
    await env.waitFor(() => env.$('#nav-user-menu'), { label: 'B logged in', timeout: 15000 });
    await env.waitFor(() => storeFor(env).getAll('transaction').some((tx) => tx.title === 'B secret'), {
      label: 'B record in store',
    });
    expect(storeFor(env).getAll('transaction').map((tx) => tx.title)).toEqual(['B secret']);
    await env.goto('#/transactions');
    await env.waitFor(() => env.$('#transactions-table') || env.$('#app').textContent.includes('B secret'), {
      label: 'transactions view',
    });
    expect(env.$('#app').textContent).not.toContain('A secret');

    // Logout B and log back in as A.
    env.click(env.$('#logout-button'));
    await env.waitFor(() => env.window.location.hash === '#/login' && env.$('#login-form'), {
      label: 'back to login after B logout',
    });
    login('a@example.com', FIXTURE_PASSWORD, FIXED_SECRET_KEY);
    await env.waitFor(() => env.$('#nav-user-menu'), { label: 'A logged in again', timeout: 15000 });
    await env.waitFor(() => storeFor(env).getAll('transaction').some((tx) => tx.title === 'A secret'), {
      label: 'A record in store again',
    });
    expect(storeFor(env).getAll('transaction').map((tx) => tx.title)).toEqual(['A secret']);
  }, 40000);

  test('authenticated users on auth routes are redirected and session.clear resets authMode', async () => {
    const env = await createEnv({ hash: '#/login' });
    expect(env.window.location.hash === '#/' || env.window.location.hash.indexOf('#/reports/') === 0).toBe(true);
    await env.goto('#/join?code=x');
    expect(env.window.location.hash === '#/' || env.window.location.hash.indexOf('#/reports/') === 0).toBe(true);
    await env.goto('#/setup');
    expect(env.window.location.hash === '#/' || env.window.location.hash.indexOf('#/reports/') === 0).toBe(true);

    const session = env.loader.load('util/session');
    session.setAuthMode('passkey');
    session.setVaultFlags({ vaultExists: true, migrationRequired: true });
    expect(session.getState().authMode).toBe('passkey');
    session.clear();
    expect(session.getState().authMode).toBeNull();
    expect(session.getState().vaultExists).toBe(false);
    expect(session.getState().migrationRequired).toBe(false);
  });
});
