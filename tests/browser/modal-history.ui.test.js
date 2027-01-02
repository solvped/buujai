import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { openDatabase } from '../../src/server/db/index.js';
import { seedUser } from '../helpers/auth.js';
import { createEnv } from './env.js';
import { useTestClock } from '../helpers/clock.js';

useTestClock();

const APP_VERSION = JSON.parse(readFileSync(new URL('../../package.json', import.meta.url), 'utf8')).version;
const SEEN_PREFIX = 'buujai.seenRelease.v1.';

/** Fresh db with a seeded user so the What's new popup stays suppressed. */
function seededDb() {
  const db = openDatabase(':memory:');
  const user = seedUser(db, { email: 'modal-history@example.com' });
  return { db, userId: user.id };
}

async function historyEnv(hash) {
  const { db, userId } = seededDb();
  return createEnv({
    hash,
    db,
    localStorageData: { [SEEN_PREFIX + userId]: APP_VERSION },
  });
}

async function openNewTagModal(env) {
  await env.waitFor(() => env.$('#new-tag'), { label: 'tags view' });
  env.click(env.$('#new-tag'));
  await env.waitFor(() => env.$('#tag-name'), { label: 'new tag modal' });
  return env.$('#tag-name').closest('.modal');
}

function modalToken(env) {
  const state = env.window.history.state;
  if (!state || typeof state !== 'object') return undefined;
  return state.__buujaiModal;
}

async function waitTransactions(env) {
  await env.waitFor(
    () => env.$('#bulk-delete-button') && env.window.location.hash === '#/transactions',
    { label: 'transactions view' }
  );
}

describe('044 modal browser Back history handling', () => {
  test('Back closes a dismissible modal, keeps the route and leaves no backdrop or body lock', async () => {
    const env = await historyEnv('#/tags');
    await env.waitFor(() => env.$('#new-tag'), { label: 'tags view' });
    const newTagButton = env.$('#new-tag');
    await openNewTagModal(env);

    expect(env.window.location.hash).toBe('#/tags');
    expect(env.$$('.modal-backdrop').length).toBe(1);
    expect(env.document.body.classList.contains('modal-open')).toBe(true);
    const token = modalToken(env);
    expect(typeof token).toBe('string');

    await env.back();
    await env.waitFor(
      () => env.$('#tag-name') === null && env.$('#tags-modals').children.length === 0,
      { label: 'modal hidden after Back' }
    );

    expect(env.window.location.hash).toBe('#/tags');
    expect(env.$('#new-tag')).toBe(newTagButton);
    expect(env.$('#app-topbar-title').textContent.trim()).toBe('Tags');
    expect(env.$$('.modal-backdrop').length).toBe(0);
    expect(env.document.body.classList.contains('modal-open')).toBe(false);
    expect(modalToken(env)).toBeUndefined();
  });

  test('closing a modal via its own X removes the sentinel and the next Back reaches the previous route', async () => {
    const env = await historyEnv('#/transactions');
    await waitTransactions(env);
    await env.goto('#/tags');
    await env.waitFor(() => env.$('#new-tag'), { label: 'tags view' });
    const lengthBeforeOpen = env.window.history.length;

    env.click(env.$('#nav-about'));
    await env.waitFor(() => env.$('#about-modal'), { label: 'about modal' });
    expect(typeof modalToken(env)).toBe('string');
    expect(env.$$('.modal-backdrop').length).toBe(1);
    expect(env.document.body.classList.contains('modal-open')).toBe(true);

    env.click(env.$('#about-modal .btn-close'));
    await env.waitFor(() => env.$('#about-modal') === null, { label: 'about modal closed via X' });
    await env.settle(20);

    expect(env.window.location.hash).toBe('#/tags');
    expect(modalToken(env)).toBeUndefined();
    expect(env.window.history.length).toBeLessThanOrEqual(lengthBeforeOpen + 1);
    expect(env.$$('.modal-backdrop').length).toBe(0);
    expect(env.document.body.classList.contains('modal-open')).toBe(false);

    await env.back();
    await waitTransactions(env);
    expect(env.window.location.hash).toBe('#/transactions');
    expect(env.$('#about-modal')).toBeNull();
    expect(env.$$('.modal-backdrop').length).toBe(0);
    expect(env.document.body.classList.contains('modal-open')).toBe(false);
  });

  test('Back closes the modal once and a second Back renders the previous route normally', async () => {
    const env = await historyEnv('#/transactions');
    await waitTransactions(env);
    await env.goto('#/tags');
    await env.waitFor(() => env.$('#new-tag'), { label: 'tags view' });

    await openNewTagModal(env);
    expect(typeof modalToken(env)).toBe('string');

    await env.back();
    await env.waitFor(() => env.$('#tag-name') === null, { label: 'modal closed by first Back' });
    expect(env.window.location.hash).toBe('#/tags');
    expect(modalToken(env)).toBeUndefined();

    await env.back();
    await waitTransactions(env);
    expect(env.window.location.hash).toBe('#/transactions');
    expect(env.$$('.modal-backdrop').length).toBe(0);
    expect(env.document.body.classList.contains('modal-open')).toBe(false);
  });

  test('a static-backdrop modal refuses Back and re-arms the sentinel', async () => {
    const env = await historyEnv('#/transactions');
    await waitTransactions(env);
    const idle = env.loader.load('components/idle');
    await env.waitFor(() => idle.getState().active && idle.getState().lastActivityAt > 0, {
      label: 'idle tracker active',
    });
    let now = idle.getState().lastActivityAt;
    idle.setClock(function () {
      return now;
    });
    now += 29 * 60000;
    idle.tick(now);
    await env.waitFor(() => env.$('#idle-warning-modal'), { label: 'idle warning modal' });

    const modalEl = env.$('#idle-warning-modal');
    expect(modalEl.getAttribute('data-bs-backdrop')).toBe('static');
    expect(modalEl.classList.contains('show')).toBe(true);
    const token = modalToken(env);
    expect(typeof token).toBe('string');
    expect(env.$$('.modal-backdrop').length).toBe(1);
    expect(env.document.body.classList.contains('modal-open')).toBe(true);

    await env.back();
    expect(env.$('#idle-warning-modal')).toBe(modalEl);
    expect(env.$('#idle-warning-modal').classList.contains('show')).toBe(true);
    expect(env.window.location.hash).toBe('#/transactions');
    expect(modalToken(env)).toBe(token);
    expect(env.$$('.modal-backdrop').length).toBe(1);
    expect(env.document.body.classList.contains('modal-open')).toBe(true);

    await env.back();
    expect(env.$('#idle-warning-modal')).toBe(modalEl);
    expect(env.$('#idle-warning-modal').classList.contains('show')).toBe(true);
    expect(env.window.location.hash).toBe('#/transactions');
    expect(modalToken(env)).toBe(token);
  });

  test('a route change while a tracked modal is open hides it and cleans up the backdrop', async () => {
    const env = await historyEnv('#/tags');
    const modalEl = await openNewTagModal(env);
    expect(env.$$('.modal-backdrop').length).toBe(1);
    expect(env.document.body.classList.contains('modal-open')).toBe(true);

    await env.goto('#/transactions');
    await waitTransactions(env);

    expect(env.window.location.hash).toBe('#/transactions');
    expect(env.$('#tag-name')).toBeNull();
    expect(modalEl.classList.contains('show')).toBe(false);
    expect(modalEl.isConnected).toBe(false);
    expect(env.$$('.modal-backdrop').length).toBe(0);
    expect(env.document.body.classList.contains('modal-open')).toBe(false);
  });

  test('the happy-dom Modal double appends/removes the backdrop and body modal-open class', async () => {
    const env = await historyEnv('#/tags');
    await env.waitFor(() => env.$('#new-tag'), { label: 'tags view' });
    const modalEl = env.document.createElement('div');
    modalEl.className = 'modal';
    env.document.body.appendChild(modalEl);
    let hiddenCount = 0;
    modalEl.addEventListener('hidden.bs.modal', function () {
      hiddenCount += 1;
    });
    const modal = new env.bootstrap.Modal(modalEl);

    modal.show();
    expect(env.$$('.modal-backdrop').length).toBe(1);
    expect(env.document.body.classList.contains('modal-open')).toBe(true);

    modal.hide();
    expect(env.$$('.modal-backdrop').length).toBe(0);
    expect(env.document.body.classList.contains('modal-open')).toBe(false);
    expect(hiddenCount).toBe(1);
    modalEl.parentNode.removeChild(modalEl);
  });
});
