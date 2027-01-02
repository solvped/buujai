import { describe, expect, test } from 'bun:test';
import { openDatabase } from '../../src/server/db/index.js';
import { hashPassword } from '../../src/server/services/auth.js';
import { seedUser } from '../helpers/auth.js';
import { createEnv, sleep } from './env.js';
import { useTestClock } from '../helpers/clock.js';

useTestClock();

const EMAIL = 'me@example.com';
const PASSWORD = 'test-passphrase-2026';
const REPO_URL = 'https://github.com/solvped/buujai';

async function accountDb() {
  const db = openDatabase(':memory:');
  const passwordHash = await hashPassword(PASSWORD);
  seedUser(db, { email: EMAIL, passwordHash });
  return db;
}

function expectIconMark(env, link) {
  const svg = link.querySelector('svg.app-icon');
  expect(svg).toBeTruthy();
  expect(svg.getAttribute('width')).toBe('20');
  expect(svg.getAttribute('height')).toBe('20');
  expect(svg.getAttribute('aria-hidden')).toBe('true');
  expect(svg.getAttribute('focusable')).toBe('false');
  const use = svg.querySelector('use');
  expect(use).toBeTruthy();
  expect(use.getAttribute('href')).toBe('#icon-github');

  const symbol = env.document.querySelector('#app-icon-sprite #icon-github');
  expect(symbol).toBeTruthy();
  expect(symbol.getAttribute('viewBox')).toBe('0 0 98 96');
  const path = symbol.querySelector('path[fill="currentColor"]');
  expect(path).toBeTruthy();
}

function expectSourceLink(env, link) {
  expect(link).toBeTruthy();
  expect(link.tagName).toBe('A');
  expect(link.textContent.trim()).toBe('');
  expect(link.classList.contains('app-source-link')).toBe(true);
  expect(link.getAttribute('href')).toBe(REPO_URL);
  expect(link.getAttribute('target')).toBe('_blank');
  expect(link.getAttribute('rel')).toBe('noopener noreferrer');
  expect(link.getAttribute('aria-label')).toBe('Source code on GitHub');
  expect(link.getAttribute('title')).toBe('Source code on GitHub');
  expectIconMark(env, link);
}

function expectFooterIcon(env, button, id, action, label, iconHref) {
  expect(button, id).toBeTruthy();
  expect(button.tagName).toBe('BUTTON');
  expect(button.id).toBe(id);
  expect(button.classList.contains('app-footer-icon')).toBe(true);
  expect(button.getAttribute('data-footer-action')).toBe(action);
  expect(button.getAttribute('aria-label')).toBe(label);
  expect(button.getAttribute('title')).toBe(label);
  expect(button.textContent.trim()).toBe('');
  const svg = button.querySelector('svg.app-icon');
  expect(svg).toBeTruthy();
  expect(svg.getAttribute('width')).toBe('20');
  expect(svg.getAttribute('height')).toBe('20');
  expect(svg.getAttribute('aria-hidden')).toBe('true');
  expect(svg.getAttribute('focusable')).toBe('false');
  const use = svg.querySelector('use');
  expect(use).toBeTruthy();
  expect(use.getAttribute('href')).toBe(iconHref);
  expect(env.document.querySelector('#app-icon-sprite ' + iconHref)).toBeTruthy();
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
  expectFooterIcon(
    env,
    group.querySelector('#' + prefix + '-whats-new'),
    prefix + '-whats-new',
    'whats-new',
    "What's new",
    '#icon-whats-new'
  );
  expectFooterIcon(
    env,
    group.querySelector('#' + prefix + '-about'),
    prefix + '-about',
    'about',
    'About Buujai',
    '#icon-info'
  );
  expectSourceLink(env, group.querySelector('#' + prefix + '-source-link'));
}

function expectNoGithubFetchOrImg(env) {
  expect(env.fetchLog.some((call) => /github\.com/i.test(call.url))).toBe(false);
  const imgs = Array.from(env.document.querySelectorAll('img'));
  expect(imgs.some((img) => /github/i.test(img.getAttribute('src') || ''))).toBe(false);
  expect(env.document.querySelectorAll('svg use[href="#icon-github"]').length).toBeGreaterThan(0);
}

describe('024/035 license — footer links and Source code UI acceptance', () => {
  test('#/login renders #auth-footer-links as the last child of .auth-panel', async () => {
    const env = await createEnv({ hash: '#/login', db: await accountDb(), auth: false });
    await env.waitFor(() => env.$('#login-form'), { label: 'login form' });

    const panel = env.$('.auth-panel');
    expect(panel).toBeTruthy();
    const group = panel.querySelector('#auth-footer-links');
    expect(group).toBeTruthy();
    expect(panel.lastElementChild).toBe(group);
    expect(panel.querySelector('.auth-hero #auth-footer-links')).toBeNull();
    expect(env.$('.auth-hero')?.querySelector('#auth-source-link') ?? null).toBeNull();
    expectFooterGroup(env, group, 'auth');
    await sleep(30);
    expectNoGithubFetchOrImg(env);
  });

  test('#/setup redirects to #/join and renders #auth-footer-links as the last child of .auth-panel', async () => {
    const env = await createEnv({ hash: '#/setup', auth: false });
    await env.waitFor(() => env.$('#setup-form'), { label: 'setup form' });

    const panel = env.$('.auth-panel');
    expect(panel).toBeTruthy();
    const group = panel.querySelector('#auth-footer-links');
    expect(group).toBeTruthy();
    expect(panel.lastElementChild).toBe(group);
    expect(env.$('.auth-hero')?.querySelector('#auth-source-link') ?? null).toBeNull();
    expectFooterGroup(env, group, 'auth');
    await sleep(30);
    expectNoGithubFetchOrImg(env);
  });

  test('authenticated shell renders #nav-footer-links in the account dropdown across route changes', async () => {
    const env = await createEnv({ hash: '#/reports' });
    await env.waitFor(() => env.$('#report-year'), { label: 'reports view' });
    const group = await env.waitFor(
      () => env.$('#app-topbar .dropdown-menu > li.app-account-footer-item #nav-footer-links'),
      { label: 'account menu footer links' }
    );
    expectFooterGroup(env, group, 'nav');

    const menu = env.$('#app-topbar .dropdown-menu');
    const item = group.closest('li.app-account-footer-item');
    expect(menu.lastElementChild).toBe(item);
    expect(env.$('#app-nav').textContent).not.toContain('Source code on GitHub');
    expect(env.$('#app-nav #nav-footer-links')).toBeNull();
    expect(env.$$('#nav-footer-links').length).toBe(1);

    await env.goto('#/transactions');
    await env.waitFor(
      () =>
        env.$('#app-topbar-title') &&
        env.$('#app-topbar-title').textContent.trim() === 'Transactions',
      { label: 'transactions route rendered' }
    );
    const afterGroup = await env.waitFor(
      () => env.$('#app-topbar .dropdown-menu > li.app-account-footer-item #nav-footer-links'),
      { label: 'account menu footer links after route change' }
    );
    expectFooterGroup(env, afterGroup, 'nav');
    expect(env.$('#app-topbar .dropdown-menu').lastElementChild).toBe(
      afterGroup.closest('li.app-account-footer-item')
    );
    expect(env.$$('#nav-footer-links').length).toBe(1);
    await sleep(30);
    expectNoGithubFetchOrImg(env);
  });
});
