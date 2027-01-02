import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { openDatabase } from '../../src/server/db/index.js';
import { hashPassword } from '../../src/server/services/auth.js';
import { seedUser } from '../helpers/auth.js';
import { createAmdLoader } from './amd.js';
import { createEnv, sleep } from './env.js';
import { useTestClock } from '../helpers/clock.js';

useTestClock();

const ROOT = new URL('../../', import.meta.url);
const ROOT_PATH = fileURLToPath(ROOT);
const pkg = JSON.parse(readFileSync(new URL('package.json', ROOT), 'utf8'));
const manifest = JSON.parse(readFileSync(new URL('src/client/licenses/manifest.json', ROOT), 'utf8'));
const DEPENDENCIES = JSON.parse(readFileSync(new URL('package.json', ROOT), 'utf8')).dependencies;
const CURRENT_VERSION = pkg.version;
const loader = createAmdLoader({
  jsDir: path.join(ROOT_PATH, 'src/client/js'),
  templatesDir: path.join(ROOT_PATH, 'src/client/templates'),
  handlebars: { compile() { throw new Error('templates not needed'); } },
});
const release = loader.load('util/release');
const parsedChangelog = release.parseChangelog(readFileSync(new URL('CHANGELOG.md', ROOT), 'utf8'));
if (!parsedChangelog) throw new Error('CHANGELOG.md must parse with util/release');
const RELEASE_VERSIONS = parsedChangelog.releases.map((entry) => entry.version);
const EMAIL = 'about@example.com';
const PASSWORD = 'test-passphrase-2026';
const SEEN_PREFIX = 'buujai.seenRelease.v1.';

function userDb(email = EMAIL) {
  const db = openDatabase(':memory:');
  const user = seedUser(db, { email });
  return { db, userId: user.id };
}

function expectFooterGroup(env, group, prefix) {
  expect(group, prefix + ' footer group').toBeTruthy();
  expect(group.id).toBe(prefix + '-footer-links');
  expect(group.classList.contains('app-footer-links')).toBe(true);
  const children = Array.prototype.slice.call(group.children);
  expect(children.map((el) => el.id)).toEqual([
    prefix + '-whats-new',
    prefix + '-about',
    prefix + '-source-link',
  ]);
  const whatsNew = group.querySelector('#' + prefix + '-whats-new');
  const about = group.querySelector('#' + prefix + '-about');
  const source = group.querySelector('#' + prefix + '-source-link');
  expect(whatsNew.tagName).toBe('BUTTON');
  expect(whatsNew.getAttribute('data-footer-action')).toBe('whats-new');
  expect(whatsNew.getAttribute('aria-label')).toBe("What's new");
  expect(whatsNew.getAttribute('title')).toBe("What's new");
  expect(whatsNew.textContent.trim()).toBe('');
  expect(whatsNew.querySelector('svg.app-icon use').getAttribute('href')).toBe('#icon-whats-new');
  expect(about.tagName).toBe('BUTTON');
  expect(about.getAttribute('data-footer-action')).toBe('about');
  expect(about.getAttribute('aria-label')).toBe('About Buujai');
  expect(about.getAttribute('title')).toBe('About Buujai');
  expect(about.textContent.trim()).toBe('');
  expect(about.querySelector('svg.app-icon use').getAttribute('href')).toBe('#icon-info');
  expect(source.tagName).toBe('A');
  expect(source.getAttribute('href')).toBe('https://github.com/solvped/buujai');
  expect(source.getAttribute('target')).toBe('_blank');
  expect(source.getAttribute('rel')).toBe('noopener noreferrer');
  expect(source.getAttribute('aria-label')).toBe('Source code on GitHub');
  expect(source.getAttribute('title')).toBe('Source code on GitHub');
  expect(source.textContent.trim()).toBe('');
  const whatsNewSymbol = env.document.querySelector('#app-icon-sprite #icon-whats-new');
  expect(whatsNewSymbol).toBeTruthy();
  const megaphonePaths = Array.from(whatsNewSymbol.querySelectorAll('path')).map((path) =>
    path.getAttribute('d')
  );
  expect(megaphonePaths).toContain('m3 11 18-5v12L3 14v-3z');
  expect(megaphonePaths).toContain('M11.6 16.8a3 3 0 1 1-5.8-1.6');
  expect(megaphonePaths).not.toContain('M4 10v4a1 1 0 0 0 1 1h2l7 4V5L7 9H5a1 1 0 0 0-1 1z');
  expect(env.document.querySelector('#app-icon-sprite #icon-info')).toBeTruthy();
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

describe('035 About panel and footer links — browser acceptance', () => {
  test('signed-out #/login and #/join render #auth-footer-links as the last .auth-panel child', async () => {
    const loginEnv = await createEnv({ hash: '#/login', db: userDb().db, auth: false });
    await loginEnv.waitFor(() => loginEnv.$('#login-form'), { label: 'login form' });
    const loginPanel = loginEnv.$('.auth-panel');
    const loginGroup = loginPanel.querySelector('#auth-footer-links');
    expect(loginPanel.lastElementChild).toBe(loginGroup);
    expectFooterGroup(loginEnv, loginGroup, 'auth');

    const joinEnv = await createEnv({ hash: '#/join', auth: false });
    await joinEnv.waitFor(() => joinEnv.$('#setup-form'), { label: 'join form' });
    const joinPanel = joinEnv.$('.auth-panel');
    const joinGroup = joinPanel.querySelector('#auth-footer-links');
    expect(joinPanel.lastElementChild).toBe(joinGroup);
    expectFooterGroup(joinEnv, joinGroup, 'auth');
  });

  test('signed-in shell renders #nav-footer-links in the account dropdown across routes', async () => {
    const env = await createEnv({ hash: '#/reports' });
    await env.waitFor(() => env.$('#report-year'), { label: 'reports view' });
    const group = await env.waitFor(
      () => env.$('#app-topbar .dropdown-menu > li.app-account-footer-item #nav-footer-links'),
      { label: 'account menu footer group' }
    );
    expectFooterGroup(env, group, 'nav');
    expect(env.$('#nav-whats-new').closest('#nav-footer-links')).toBe(group);
    expect(env.$('#app-nav #nav-footer-links')).toBeNull();
    expect(env.$('#app-topbar .dropdown-menu').lastElementChild).toBe(
      group.closest('li.app-account-footer-item')
    );
    expect(env.$('#app-topbar #nav-whats-new-version')).toBeNull();
    const menuItems = env.$$('#app-topbar .dropdown-menu .dropdown-item').map((el) => el.id);
    expect(menuItems).toEqual(['nav-settings-link', 'logout-button']);
    expect(env.$$('#nav-footer-links').length).toBe(1);

    await env.goto('#/transactions');
    await env.waitFor(
      () => env.$('#app-topbar-title') && env.$('#app-topbar-title').textContent.trim() === 'Transactions',
      { label: 'transactions title' }
    );
    const after = await env.waitFor(
      () => env.$('#app-topbar .dropdown-menu > li.app-account-footer-item #nav-footer-links'),
      { label: 'account menu footer after route' }
    );
    expectFooterGroup(env, after, 'nav');
    expect(env.$('#app-topbar .dropdown-menu').lastElementChild).toBe(
      after.closest('li.app-account-footer-item')
    );
    expect(env.$$('#nav-footer-links').length).toBe(1);
  });

  test('clicking #auth-about signed out opens #about-modal with version, description and software rows; closing removes it', async () => {
    const env = await createEnv({ hash: '#/login', db: userDb().db, auth: false });
    await env.waitFor(() => env.$('#login-form'), { label: 'login form' });
    const beforeKeys = Object.keys(env.localStorage).sort();

    env.click(env.$('#auth-about'));
    const modal = await env.waitFor(() => env.$('#about-modal'), { label: 'about modal' });
    expect(modal.querySelector('#about-title').textContent.trim()).toBe('About Buujai');
    expect(modal.querySelector('#about-version').textContent.trim()).toBe('v' + CURRENT_VERSION);
    expect(modal.querySelector('#about-app').textContent).toContain('Buujai');
    expect(modal.querySelector('.app-about-description').textContent.trim()).toBe(
      'Buujai is a personal budgeting web app. Import transactions from a CSV statement, tag them automatically with rules, and see your spending month by month across the year.'
    );
    expect(modal.querySelector('.app-about-zk').textContent.trim()).toBe(
      'Your data is encrypted in your browser before it is sent to the server. Buujai works offline with no external fonts, CDNs or trackers.'
    );
    expect(modal.textContent).not.toContain('github.com');
    expect(modal.querySelector('#about-software').textContent).toContain('Software used');
    const legal = modal.querySelector('#about-legal-links');
    expect(legal).toBeTruthy();
    expect(legal.children.length).toBe(0);

    const rows = Array.from(modal.querySelectorAll('.app-about-software-row'));
    expect(rows.length).toBe(manifest.software.length);
    for (let i = 0; i < manifest.software.length; i++) {
      const entry = manifest.software[i];
      const row = rows[i];
      expect(row.querySelector('.app-about-software-name').textContent.trim()).toBe(entry.name);
      expect(row.querySelector('.app-about-software-role').textContent.trim()).toBe(entry.role);
      const versionEl = row.querySelector('.app-about-software-version');
      if (entry.appVersion) {
        expect(versionEl.textContent.trim()).toBe('v' + CURRENT_VERSION);
      } else if (entry.package) {
        expect(versionEl.textContent.trim()).toBe(DEPENDENCIES[entry.package]);
      } else {
        expect(versionEl).toBeNull();
      }
      const link = row.querySelector('.app-about-software-license');
      expect(link.tagName).toBe('A');
      expect(link.textContent.trim()).toBe(entry.license);
      expect(link.getAttribute('href')).toBe('/licenses/' + entry.licenseFile);
      expect(link.getAttribute('target')).toBe('_blank');
      expect(link.getAttribute('rel')).toBe('noopener noreferrer');
    }

    env.click(modal.querySelector('#about-close'));
    await env.waitFor(() => env.$('#about-modal') === null, { label: 'about closed via footer button' });
    expect(Object.keys(env.localStorage).sort()).toEqual(beforeKeys);
    expect(env.fetchLog.some((call) => /^https?:\/\//.test(call.url))).toBe(false);

    env.click(env.$('#auth-about'));
    const modal2 = await env.waitFor(() => env.$('#about-modal'), { label: 'about reopened' });
    env.click(modal2.querySelector('.btn-close'));
    await env.waitFor(() => env.$('#about-modal') === null, { label: 'about closed via header button' });
  }, 25000);

  test('clicking #nav-about signed in opens #about-modal with the session version', async () => {
    const { db, userId } = userDb();
    const env = await createEnv({
      hash: '#/reports',
      db,
      localStorageData: { [SEEN_PREFIX + userId]: CURRENT_VERSION },
    });
    await env.waitFor(() => env.$('#report-year'), { label: 'reports view' });
    await env.settle(80);
    expect(env.$('#whats-new-modal')).toBeNull();
    env.click(env.$('#nav-about'));
    const modal = await env.waitFor(() => env.$('#about-modal'), { label: 'about modal signed in' });
    expect(modal.querySelector('#about-version').textContent.trim()).toBe('v' + CURRENT_VERSION);
    expect(modal.querySelectorAll('.app-about-software-row').length).toBe(manifest.software.length);
    env.click(modal.querySelector('#about-close'));
    await env.waitFor(() => env.$('#about-modal') === null, { label: 'about closed' });
  }, 25000);

  test('About and What\'s new never stack over each other; About does not open over the recovery kit', async () => {
    const env = await createEnv({ hash: '#/login', db: userDb().db, auth: false });
    await env.waitFor(() => env.$('#login-form'), { label: 'login form' });
    env.click(env.$('#auth-whats-new'));
    const whatsNew = await env.waitFor(() => env.$('#whats-new-modal'), { label: 'whats new open' });
    env.click(env.$('#auth-about'));
    await sleep(40);
    expect(env.$('#about-modal')).toBeNull();
    env.click(whatsNew.querySelector('#whats-new-close'));
    await env.waitFor(() => env.$('#whats-new-modal') === null, { label: 'whats new closed' });

    env.click(env.$('#auth-about'));
    const about = await env.waitFor(() => env.$('#about-modal'), { label: 'about open' });
    env.click(env.$('#auth-whats-new'));
    await sleep(40);
    expect(env.$('#whats-new-modal')).toBeNull();
    env.click(about.querySelector('#about-close'));
    await env.waitFor(() => env.$('#about-modal') === null, { label: 'about closed' });

    const db = openDatabase(':memory:');
    const passwordHash = await hashPassword(PASSWORD);
    seedUser(db, { email: EMAIL, passwordHash });
    const kitEnv = await createEnv({ hash: '#/login', db, auth: false });
    await kitEnv.waitFor(() => kitEnv.$('#login-form'), { label: 'kit login form' });
    fillLogin(kitEnv, EMAIL, PASSWORD);
    kitEnv.click(kitEnv.$('#login-submit'));
    await kitEnv.waitFor(() => kitEnv.$('#recovery-kit-modal'), {
      label: 'recovery kit modal',
      timeout: 12000,
    });
    kitEnv.click(kitEnv.$('#auth-about'));
    await sleep(40);
    expect(kitEnv.$('#about-modal')).toBeNull();
    await confirmRecoveryKit(kitEnv);
  }, 40000);

  test('What\'s new and About modal dialogs use app-modal-wide; a tag modal does not', async () => {
    const { db, userId } = userDb();
    const env = await createEnv({
      hash: '#/reports/2026',
      db,
      localStorageData: { [SEEN_PREFIX + userId]: CURRENT_VERSION },
    });
    await env.waitFor(() => env.$('#report-year'), { label: 'report view' });
    await env.settle(80);

    env.click(env.$('#nav-whats-new'));
    const whatsNew = await env.waitFor(() => env.$('#whats-new-modal'), {
      label: 'whats new modal',
    });
    const whatsDialog = whatsNew.querySelector('.modal-dialog');
    expect(whatsDialog.classList.contains('app-modal-wide')).toBe(true);
    expect(whatsDialog.classList.contains('modal-dialog-centered')).toBe(true);
    expect(whatsDialog.classList.contains('modal-dialog-scrollable')).toBe(true);
    env.click(whatsNew.querySelector('#whats-new-close'));
    await env.waitFor(() => env.$('#whats-new-modal') === null, { label: 'whats new closed' });

    env.click(env.$('#nav-about'));
    const about = await env.waitFor(() => env.$('#about-modal'), { label: 'about modal' });
    const aboutDialog = about.querySelector('.modal-dialog');
    expect(aboutDialog.classList.contains('app-modal-wide')).toBe(true);
    expect(aboutDialog.classList.contains('modal-dialog-centered')).toBe(true);
    expect(aboutDialog.classList.contains('modal-dialog-scrollable')).toBe(true);
    env.click(about.querySelector('#about-close'));
    await env.waitFor(() => env.$('#about-modal') === null, { label: 'about closed' });

    await env.goto('#/tags');
    await env.waitFor(() => env.$('#new-tag'), { label: 'tags view' });
    env.click(env.$('#new-tag'));
    await env.waitFor(() => env.$('#tag-name'), { label: 'tag modal' });
    const tagDialog = env.$('#tag-name').closest('.modal').querySelector('.modal-dialog');
    expect(tagDialog.classList.contains('app-modal-wide')).toBe(false);
  }, 25000);

  test('signed-out #auth-whats-new opens all releases, writes no storage key, and auto popup never appears signed out', async () => {
    const env = await createEnv({ hash: '#/login', auth: false });
    await env.waitFor(() => env.$('#login-form'), { label: 'login form' });
    await env.settle(80);
    expect(env.$('#whats-new-modal')).toBeNull();
    const beforeKeys = Object.keys(env.localStorage).sort();

    env.click(env.$('#auth-whats-new'));
    const modal = await env.waitFor(() => env.$('#whats-new-modal'), {
      label: 'signed-out whats new modal',
    });
    const versions = Array.from(modal.querySelectorAll('.app-whats-new-release')).map((el) =>
      el.getAttribute('data-release-version')
    );
    expect(versions).toEqual(RELEASE_VERSIONS);
    env.click(modal.querySelector('#whats-new-close'));
    await env.waitFor(() => env.$('#whats-new-modal') === null, { label: 'signed-out whats new closed' });
    expect(Object.keys(env.localStorage).sort()).toEqual(beforeKeys);
    expect(
      Object.keys(env.localStorage).filter((key) => key.indexOf(SEEN_PREFIX) === 0)
    ).toEqual([]);
    expect(env.fetchLog.some((call) => /^https?:\/\//.test(call.url))).toBe(false);
  }, 25000);
});
