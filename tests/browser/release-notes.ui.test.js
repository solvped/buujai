import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { openDatabase } from '../../src/server/db/index.js';
import { createInvite } from '../../src/server/services/accounts.js';
import { hashPassword } from '../../src/server/services/auth.js';
import { seedUser } from '../helpers/auth.js';
import { createAmdLoader } from './amd.js';
import { createEnv, sleep } from './env.js';
import { useTestClock } from '../helpers/clock.js';

useTestClock();

const ROOT = path.resolve(import.meta.dir, '../..');
const loader = createAmdLoader({
  jsDir: path.join(ROOT, 'src/client/js'),
  templatesDir: path.join(ROOT, 'src/client/templates'),
  handlebars: { compile() { throw new Error('templates not needed'); } },
});
const release = loader.load('util/release');
const pkg = JSON.parse(readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
const parsedChangelog = release.parseChangelog(readFileSync(path.join(ROOT, 'CHANGELOG.md'), 'utf8'));
if (!parsedChangelog || parsedChangelog.releases.length < 2) {
  throw new Error('CHANGELOG.md must parse and contain at least two releases');
}
const RELEASES = parsedChangelog.releases;
const CURRENT_VERSION = pkg.version;
const LATEST_RELEASE = RELEASES[0];
const PREVIOUS_VERSION = RELEASES[1].version;
const EXPECTED_VERSIONS = RELEASES.map((entry) => entry.version);
const EXPECTED_HEADS = RELEASES.map((entry) => ['v' + entry.version, entry.date]);

const EMAIL = 'reader@example.com';
const PASSWORD = 'test-passphrase-2026';
const SEEN_PREFIX = 'buujai.seenRelease.v1.';

function seenKey(userId) {
  return SEEN_PREFIX + userId;
}

function userDb(email = EMAIL) {
  const db = openDatabase(':memory:');
  const user = seedUser(db, { email });
  return { db, userId: user.id };
}

function fillSetup(env, email, password, confirm) {
  env.type(env.$('#setup-email'), email);
  env.type(env.$('#setup-password'), password);
  env.type(env.$('#setup-password-confirm'), confirm);
}

function fillLogin(env, email, password) {
  env.type(env.$('#login-email'), email);
  env.type(env.$('#login-password'), password);
}

async function confirmRecoveryKit(env) {
  await env.waitFor(() => env.$('#recovery-kit-modal'), { label: 'recovery kit modal', timeout: 12000 });
  env.click(env.$('#recovery-kit-download'));
  await env.waitFor(() => env.$('#recovery-kit-confirm').disabled === false, {
    label: 'Continue enabled',
  });
  env.click(env.$('#recovery-kit-confirm'));
  await env.waitFor(() => env.$('#recovery-kit-modal') === null, {
    label: 'recovery kit closed',
    timeout: 12000,
  });
}

describe('032 versioning and What\'s new — browser acceptance', () => {
  test('older stored version shows only newer releases; closing stores current version and reload stays closed', async () => {
    const { db, userId } = userDb();
    const key = seenKey(userId);
    const env = await createEnv({
      hash: '#/reports/2026',
      db,
      localStorageData: { [key]: PREVIOUS_VERSION },
    });
    await env.waitFor(() => env.$('#report-year'), { label: 'report view' });
    const modal = await env.waitFor(() => env.$('#whats-new-modal'), {
      label: 'whats-new modal after older stored version',
    });
    expect(modal.querySelectorAll('.app-whats-new-release')).toHaveLength(1);
    const releaseEl = modal.querySelector('[data-release-version="' + CURRENT_VERSION + '"]');
    expect(releaseEl).toBeTruthy();
    expect(releaseEl.querySelector('.app-whats-new-version').textContent.trim()).toBe(
      'v' + CURRENT_VERSION
    );
    expect(releaseEl.querySelector('.app-whats-new-date').textContent.trim()).toBe(
      LATEST_RELEASE.date
    );
    expect(modal.querySelector('.app-whats-new-title')).toBeNull();
    expect(modal.textContent).not.toContain('Mobile layout, transaction comments and import wizard');

    env.click(modal.querySelector('#whats-new-close'));
    await env.waitFor(() => env.$('#whats-new-modal') === null, { label: 'whats-new closed' });
    expect(env.localStorage.getItem(key)).toBe(CURRENT_VERSION);

    const reload = await createEnv({
      hash: '#/reports/2026',
      db,
      storage: env.localStorage,
    });
    await reload.waitFor(() => reload.$('#report-year'), { label: 'reloaded report view' });
    await reload.waitFor(() => reload.$('#nav-whats-new'), { label: 'reloaded app shell' });
    await reload.settle(80);
    expect(reload.$('#whats-new-modal')).toBeNull();
  }, 30000);

  test('no stored version shows only the latest release', async () => {
    const { db } = userDb();
    const env = await createEnv({ hash: '#/reports/2026', db });
    await env.waitFor(() => env.$('#report-year'), { label: 'report view' });
    const modal = await env.waitFor(() => env.$('#whats-new-modal'), { label: 'latest release modal' });
    expect(modal.querySelectorAll('.app-whats-new-release')).toHaveLength(1);
    expect(modal.querySelector('.app-whats-new-release').getAttribute('data-release-version')).toBe(
      CURRENT_VERSION
    );
  }, 25000);

  test('a new account created through #/join stores the current version and sees no modal', async () => {
    const db = openDatabase(':memory:');
    const invite = createInvite(db, { email: EMAIL });
    const env = await createEnv({
      hash: `#/join?code=${encodeURIComponent(invite.token)}&email=${encodeURIComponent(EMAIL)}`,
      db,
      auth: false,
    });
    fillSetup(env, EMAIL, PASSWORD, PASSWORD);
    env.click(env.$('#setup-submit'));
    await confirmRecoveryKit(env);
    await env.waitFor(() => env.$('#report-year'), { label: 'report view after join', timeout: 12000 });
    const user = db.query('SELECT id FROM users WHERE email = ?').get(EMAIL);
    expect(env.localStorage.getItem(seenKey(user.id))).toBe(CURRENT_VERSION);
    await env.settle(80);
    expect(env.$('#whats-new-modal')).toBeNull();
  }, 30000);

  test('the modal waits while the recovery-kit modal is open and opens after it closes', async () => {
    const db = openDatabase(':memory:');
    const passwordHash = await hashPassword(PASSWORD);
    const user = seedUser(db, { email: EMAIL, passwordHash });
    const env = await createEnv({
      hash: '#/login',
      db,
      auth: false,
      localStorageData: { [seenKey(user.id)]: PREVIOUS_VERSION },
    });
    await env.waitFor(() => env.$('#login-form'), { label: 'login form' });
    fillLogin(env, EMAIL, PASSWORD);
    env.click(env.$('#login-submit'));
    await env.waitFor(() => env.$('#recovery-kit-modal'), {
      label: 'recovery kit modal',
      timeout: 12000,
    });
    await env.settle(80);
    expect(env.$('#whats-new-modal')).toBeNull();

    env.click(env.$('#recovery-kit-download'));
    await env.waitFor(() => env.$('#recovery-kit-confirm').disabled === false, {
      label: 'Continue enabled',
    });
    env.click(env.$('#recovery-kit-confirm'));
    await env.waitFor(() => env.$('#recovery-kit-modal') === null, {
      label: 'recovery kit closed',
      timeout: 12000,
    });
    const modal = await env.waitFor(() => env.$('#whats-new-modal'), {
      label: 'whats-new after recovery kit closes',
      timeout: 8000,
    });
    expect(modal.textContent).toContain('v' + CURRENT_VERSION);
  }, 40000);

  test('different session.version shows #update-banner; dismiss hides it; further version shows again; reload only on click', async () => {
    const { db, userId } = userDb();
    const env = await createEnv({
      hash: '#/reports/2026',
      db,
      localStorageData: { [seenKey(userId)]: CURRENT_VERSION },
    });
    await env.waitFor(() => env.$('#report-year'), { label: 'report view' });
    await env.settle(80);
    expect(env.$('#whats-new-modal')).toBeNull();
    expect(env.$('#update-banner')).toBeNull();

    let reloadCalls = 0;
    env.window.location.reload = function () {
      reloadCalls++;
    };

    const api = env.loader.load('api');
    const originalGet = api.session.get;
    let serverVersion = '99.0.0';
    api.session.get = function () {
      return originalGet().then(function (data) {
        data.version = serverVersion;
        return data;
      });
    };

    env.window.dispatchEvent(new env.window.Event('focus'));
    const banner = await env.waitFor(() => env.$('#update-banner'), { label: 'update banner' });
    expect(banner.getAttribute('role')).toBe('status');
    expect(banner.textContent.replace(/\s+/g, ' ').trim()).toContain(
      "A new version of Buujai is available. Reload when you're ready — you may need to sign in again."
    );
    expect(env.$('#update-reload')).toBeTruthy();
    expect(env.$('#update-dismiss')).toBeTruthy();
    await sleep(60);
    expect(reloadCalls).toBe(0);

    env.click(env.$('#update-dismiss'));
    await env.waitFor(() => env.$('#update-banner') === null, { label: 'banner dismissed' });
    env.window.dispatchEvent(new env.window.Event('focus'));
    await sleep(80);
    expect(env.$('#update-banner')).toBeNull();
    expect(reloadCalls).toBe(0);

    serverVersion = '99.0.1';
    env.window.dispatchEvent(new env.window.Event('focus'));
    const nextBanner = await env.waitFor(() => env.$('#update-banner'), {
      label: 'banner for further version',
    });
    expect(nextBanner.textContent).toContain('A new version of Buujai is available.');
    expect(reloadCalls).toBe(0);

    env.click(env.$('#update-reload'));
    expect(reloadCalls).toBe(1);
  }, 30000);

  test('the footer #nav-whats-new trigger opens the full release list at any time', async () => {
    const { db, userId } = userDb();
    const env = await createEnv({
      hash: '#/reports/2026',
      db,
      localStorageData: { [seenKey(userId)]: CURRENT_VERSION },
    });
    await env.waitFor(() => env.$('#report-year'), { label: 'report view' });
    await env.waitFor(() => env.$('#nav-whats-new'), { label: 'whats-new footer trigger' });
    await env.settle(80);
    expect(env.$('#whats-new-modal')).toBeNull();

    env.click(env.$('#nav-whats-new'));
    const modal = await env.waitFor(() => env.$('#whats-new-modal'), {
      label: 'whats-new modal from footer trigger',
    });
    const releases = Array.from(modal.querySelectorAll('.app-whats-new-release'));
    expect(releases.map((el) => el.getAttribute('data-release-version'))).toEqual(
      EXPECTED_VERSIONS
    );
    expect(modal.querySelector('.app-whats-new-title')).toBeNull();
    const heads = releases.map((el) => [
      el.querySelector('.app-whats-new-version').textContent.trim(),
      el.querySelector('.app-whats-new-date').textContent.trim(),
    ]);
    expect(heads).toEqual(EXPECTED_HEADS);

    env.click(modal.querySelector('.btn-close'));
    await env.waitFor(() => env.$('#whats-new-modal') === null, { label: 'whats-new closed' });
    expect(env.localStorage.getItem(seenKey(userId))).toBe(CURRENT_VERSION);
  }, 25000);

  test('rollback to an older server version shows the banner but not the popup and leaves stored value unchanged', async () => {
    const { db, userId } = userDb();
    const key = seenKey(userId);
    const env = await createEnv({
      hash: '#/reports/2026',
      db,
      localStorageData: { [key]: CURRENT_VERSION },
    });
    await env.waitFor(() => env.$('#report-year'), { label: 'report view' });
    await env.settle(80);
    expect(env.$('#whats-new-modal')).toBeNull();

    const api = env.loader.load('api');
    const originalGet = api.session.get;
    api.session.get = function () {
      return originalGet().then(function (data) {
        data.version = '0.0.1';
        return data;
      });
    };
    env.window.dispatchEvent(new env.window.Event('focus'));
    await env.waitFor(() => env.$('#update-banner'), { label: 'rollback update banner' });
    await env.settle(80);
    expect(env.$('#whats-new-modal')).toBeNull();
    expect(env.localStorage.getItem(key)).toBe(CURRENT_VERSION);
  }, 25000);

  test('blocked localStorage still shows the popup at most once per page load', async () => {
    const { db, userId } = userDb();
    const env = await createEnv({ hash: '#/reports/2026', db });
    await env.waitFor(() => env.$('#report-year'), { label: 'report view' });
    const modal = await env.waitFor(() => env.$('#whats-new-modal'), { label: 'first popup' });

    const blocked = {
      getItem: function () {
        throw new Error('blocked');
      },
      setItem: function () {
        throw new Error('blocked');
      },
      removeItem: function () {
        throw new Error('blocked');
      },
    };
    Object.defineProperty(env.window, 'localStorage', { value: blocked, configurable: true });
    env.click(modal.querySelector('#whats-new-close'));
    await env.waitFor(() => env.$('#whats-new-modal') === null, { label: 'popup closed' });
    expect(env.localStorage.getItem(seenKey(userId))).toBeNull();

    const whatsNew = env.loader.load('components/whats-new');
    whatsNew.maybeAutoOpen();
    await env.goto('#/transactions');
    await env.goto('#/reports/2026');
    await env.settle(80);
    expect(env.$('#whats-new-modal')).toBeNull();
  }, 30000);
});
