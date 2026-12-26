import { describe, expect, test } from 'bun:test';
import { openDatabase } from '../../src/server/db/index.js';
import { hashPassword } from '../../src/server/services/auth.js';
import { seedUser } from '../helpers/auth.js';
import { createEnv, sleep } from './env.js';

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

function expectNoGithubFetchOrImg(env) {
  expect(env.fetchLog.some((call) => /github\.com/i.test(call.url))).toBe(false);
  const imgs = Array.from(env.document.querySelectorAll('img'));
  expect(imgs.some((img) => /github/i.test(img.getAttribute('src') || ''))).toBe(false);
  expect(env.document.querySelectorAll('svg use[href="#icon-github"]').length).toBeGreaterThan(0);
}

describe('024 license — Source code links UI acceptance', () => {
  test('#/login renders #auth-source-link as the last child of .auth-panel', async () => {
    const env = await createEnv({ hash: '#/login', db: await accountDb(), auth: false });
    await env.waitFor(() => env.$('#login-form'), { label: 'login form' });

    const panel = env.$('.auth-panel');
    expect(panel).toBeTruthy();
    const link = panel.querySelector('#auth-source-link');
    expect(link).toBeTruthy();
    expect(panel.lastElementChild).toBe(link);
    expect(panel.querySelector('.auth-hero #auth-source-link')).toBeNull();
    expect(env.$('.auth-hero')?.querySelector('#auth-source-link') ?? null).toBeNull();
    expectSourceLink(env, link);
    await sleep(30);
    expectNoGithubFetchOrImg(env);
  });

  test('#/setup renders #auth-source-link as the last child of .auth-panel', async () => {
    const env = await createEnv({ hash: '#/setup', auth: false });
    await env.waitFor(() => env.$('#setup-form'), { label: 'setup form' });

    const panel = env.$('.auth-panel');
    expect(panel).toBeTruthy();
    const link = panel.querySelector('#auth-source-link');
    expect(link).toBeTruthy();
    expect(panel.lastElementChild).toBe(link);
    expect(env.$('.auth-hero')?.querySelector('#auth-source-link') ?? null).toBeNull();
    expectSourceLink(env, link);
    await sleep(30);
    expectNoGithubFetchOrImg(env);
  });

  test('authenticated shell renders #nav-source-link as the last child of #app-nav across route changes', async () => {
    const env = await createEnv({ hash: '#/reports' });
    await env.waitFor(() => env.$('#report-year'), { label: 'reports view' });
    const link = await env.waitFor(() => env.$('#app-nav #nav-source-link'), {
      label: 'nav source link',
    });
    expectSourceLink(env, link);

    const nav = env.$('#app-nav');
    const navEl = nav.querySelector('nav.app-nav');
    expect(navEl).toBeTruthy();
    expect(nav.lastElementChild).toBe(link);
    const children = Array.prototype.slice.call(nav.children);
    expect(children.indexOf(link)).toBeGreaterThan(children.indexOf(navEl));

    await env.goto('#/transactions');
    await env.waitFor(
      () =>
        env.$('#app-topbar-title') &&
        env.$('#app-topbar-title').textContent.trim() === 'Transactions',
      { label: 'transactions route rendered' }
    );
    const afterNav = await env.waitFor(() => env.$('#app-nav #nav-source-link'), {
      label: 'nav source link after route change',
    });
    expectSourceLink(env, afterNav);
    expect(env.$('#app-nav').lastElementChild).toBe(afterNav);
    await sleep(30);
    expectNoGithubFetchOrImg(env);
  });
});
