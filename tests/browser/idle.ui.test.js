import { describe, expect, test } from 'bun:test';
import { openDatabase } from '../../src/server/db/index.js';
import { createEnv, sleep } from './env.js';
import {
  clientCrypto,
  seedAccountSettings,
  seedTransaction,
  setUserIdleTimeout,
  storeFor,
} from './fixtures.js';
import { useTestClock } from '../helpers/clock.js';

useTestClock();

const TRUSTED = clientCrypto.TRUSTED_DEVICE_STORAGE_KEY;
const REMEMBERED = clientCrypto.REMEMBERED_ACCOUNT_STORAGE_KEY;

function activityCalls(env) {
  return env.fetchLog.filter(
    (f) => f.method === 'POST' && f.url === '/api/session/activity'
  ).length;
}

function setupClock(env) {
  const idle = env.loader.load('components/idle');
  const state = idle.getState();
  let now = state.lastActivityAt;
  idle.setClock(function () {
    return now;
  });
  return {
    idle: idle,
    get now() {
      return now;
    },
    setNow(value) {
      now = value;
    },
    base: state.lastActivityAt,
  };
}

async function waitApp(env, hash) {
  await env.waitFor(() => env.$('#transactions-modals') || env.$('#app') && env.$('#app').children.length > 0, {
    label: 'app mounted at ' + hash,
  });
  await env.waitFor(() => env.$('#app').textContent.trim().length > 0, { label: 'app content' });
  await sleep(20);
}

describe('017 idle session — browser acceptance', () => {
  test('warning at 29 minutes: countdown 60, Stay signed in resets and heartbeats', async () => {
    const db = openDatabase(':memory:');
    await seedTransaction(db, { title: 'Idle Secret', occurredOn: '2026-03-05', amountMinor: -1000 });
    const env = await createEnv({ hash: '#/transactions', db });
    await waitApp(env, '#/transactions');
    const clock = setupClock(env);

    clock.setNow(clock.base + 29 * 60000);
    clock.idle.tick(clock.now);
    await env.waitFor(() => env.$('#idle-warning-modal'), { label: 'warning modal at 29 min' });
    expect(env.document.activeElement).toBe(env.$('#idle-stay-button'));
    expect(env.$('#idle-warning-countdown').textContent).toBe('60');
    expect(env.$('#idle-warning-modal').textContent).toContain('Are you still there?');
    expect(env.$('#idle-warning-modal').textContent).toContain('Stay signed in');

    const beforeActivity = activityCalls(env);
    env.click(env.$('#idle-stay-button'));
    await env.waitFor(() => env.$('#idle-warning-modal') === null, { label: 'stay hides modal' });
    expect(clock.idle.getState().lastActivityAt).toBe(clock.now);
    expect(clock.idle.getState().warningOpen).toBe(false);
    await env.waitFor(() => activityCalls(env) === beforeActivity + 1, {
      label: 'stay sends immediate activity heartbeat',
    });
    expect(env.localStorage.getItem('buujai.activity.v1')).toBe(String(clock.now));
  });

  test('2-minute timeout warns at 60 s with countdown 60 and signs out at 120 s', async () => {
    const db = openDatabase(':memory:');
    await seedTransaction(db, { title: 'Short Idle Secret', occurredOn: '2026-03-05', amountMinor: -1000 });
    await seedAccountSettings(db, { currency: 'CAD', idleTimeoutMinutes: 2 });
    setUserIdleTimeout(db, 2);
    const env = await createEnv({ hash: '#/transactions', db });
    await waitApp(env, '#/transactions');
    const idle = env.loader.load('components/idle');
    await env.waitFor(() => idle.getState().timeoutMinutes === 2, { label: '2-minute timeout applied' });
    const clock = setupClock(env);

    clock.setNow(clock.base + 60000);
    clock.idle.tick(clock.now);
    await env.waitFor(() => env.$('#idle-warning-modal'), { label: 'warning at 60 s' });
    expect(env.$('#idle-warning-countdown').textContent).toBe('60');
    expect(env.$('#idle-warning-modal').textContent).toContain('Are you still there?');

    clock.setNow(clock.base + 120000);
    clock.idle.tick(clock.now);
    await env.waitFor(
      () => env.fetchLog.some((f) => f.method === 'POST' && f.url === '/api/session/logout'),
      { label: 'logout called at 120 s' }
    );
    await env.waitFor(() => env.window.location.hash.indexOf('#/login?next=') === 0, {
      label: 'redirect to login with next',
    });
    await env.waitFor(() => env.$('#auth-notice'), { label: 'idle notice' });
    expect(env.$('#auth-notice').textContent).toBe(
      'Your session expired due to inactivity. Please sign in again.'
    );
    expect(env.localStorage.getItem('buujai.idleLogout.v1')).toBe(String(clock.base + 120000));
    expect(storeFor(env).count()).toBe(0);
    expect(env.$('#app').textContent).not.toContain('Short Idle Secret');
  });

  test('expiry at 30 minutes logs out, clears memory/store/DOM, keeps trusted device and redirects with notice', async () => {
    const db = openDatabase(':memory:');
    await seedTransaction(db, { title: 'Idle Secret', occurredOn: '2026-03-05', amountMinor: -1000 });
    const env = await createEnv({ hash: '#/transactions', db });
    await waitApp(env, '#/transactions');
    expect(env.$('#app').textContent).toContain('Idle Secret');
    expect(env.localStorage.getItem(TRUSTED)).toBeTruthy();
    const clock = setupClock(env);

    clock.setNow(clock.base + 29 * 60000);
    clock.idle.tick(clock.now);
    await env.waitFor(() => env.$('#idle-warning-modal'), { label: 'warning open' });
    clock.setNow(clock.base + 30 * 60000);
    clock.idle.tick(clock.now);

    await env.waitFor(
      () => env.fetchLog.some((f) => f.method === 'POST' && f.url === '/api/session/logout'),
      { label: 'logout called' }
    );
    await env.waitFor(() => env.window.location.hash.indexOf('#/login?next=') === 0, {
      label: 'redirect to login with next',
    });
    await env.waitFor(() => env.$('#auth-notice'), { label: 'idle notice' });
    expect(env.$('#auth-notice').textContent).toBe(
      'Your session expired due to inactivity. Please sign in again.'
    );
    expect(env.window.location.hash).toBe('#/login?next=%2Ftransactions');
    expect(env.localStorage.getItem(TRUSTED)).toBeTruthy();
    expect(env.localStorage.getItem(REMEMBERED)).toBeTruthy();
    expect(env.deviceStore.getRecord()).toBeTruthy();
    expect(env.localStorage.getItem('buujai.idleLogout.v1')).toBe(String(clock.base + 30 * 60000));
    expect(storeFor(env).count()).toBe(0);
    expect(env.$('#app').textContent).not.toContain('Idle Secret');
    expect(env.$('#login-email').value).toBe(env.email);
    expect(env.$('#login-secret-key-group').classList.contains('d-none')).toBe(true);
  });

  test('warning ignores activity events and counts down each tick; Never never warns or calls activity', async () => {
    const env = await createEnv({ hash: '#/transactions' });
    await waitApp(env, '#/transactions');
    const clock = setupClock(env);
    clock.setNow(clock.base + 29 * 60000);
    clock.idle.tick(clock.now);
    await env.waitFor(() => env.$('#idle-warning-modal'), { label: 'warning open' });
    expect(env.$('#idle-warning-countdown').textContent).toBe('60');
    const lastActivity = clock.idle.getState().lastActivityAt;

    for (const type of ['keydown', 'pointerdown', 'click', 'scroll']) {
      env.document.dispatchEvent(new env.window.Event(type, { bubbles: true }));
    }
    await sleep(10);
    expect(env.$('#idle-warning-modal')).toBeTruthy();
    expect(env.$('#idle-warning-countdown').textContent).toBe('60');
    expect(clock.idle.getState().lastActivityAt).toBe(lastActivity);

    clock.setNow(clock.base + 29 * 60000 + 15000);
    clock.idle.tick(clock.now);
    expect(env.$('#idle-warning-countdown').textContent).toBe('45');
    clock.setNow(clock.base + 29 * 60000 + 30000);
    clock.idle.tick(clock.now);
    expect(env.$('#idle-warning-countdown').textContent).toBe('30');
    expect(env.$('#idle-warning-modal')).toBeTruthy();

    // Never: no warning and no activity heartbeat.
    const db = openDatabase(':memory:');
    await seedAccountSettings(db, { currency: 'CAD', idleTimeoutMinutes: null });
    setUserIdleTimeout(db, null);
    const neverEnv = await createEnv({ hash: '#/transactions', db });
    await waitApp(neverEnv, '#/transactions');
    const idle = neverEnv.loader.load('components/idle');
    await neverEnv.waitFor(() => idle.getState().timeoutMinutes === null, { label: 'Never timeout applied' });
    let now = idle.getState().lastActivityAt + 24 * 3600 * 1000;
    idle.setClock(function () {
      return now;
    });
    const callsBefore = activityCalls(neverEnv);
    neverEnv.document.dispatchEvent(new neverEnv.window.Event('keydown', { bubbles: true }));
    idle.tick(now);
    await sleep(20);
    expect(neverEnv.$('#idle-warning-modal')).toBeNull();
    expect(idle.getState().warningOpen).toBe(false);
    expect(activityCalls(neverEnv)).toBe(callsBefore);
  });

  test('activity resets the timer, heartbeats at most once per 10 s and GET /api/session does not reset', async () => {
    const env = await createEnv({ hash: '#/transactions' });
    await waitApp(env, '#/transactions');
    const idle = env.loader.load('components/idle');
    const clock = setupClock(env);
    const router = env.loader.load('router');
    const api = env.loader.load('api');

    clock.setNow(Math.max(idle.getState().lastActivityAt, idle.getState().lastHeartbeatAt || 0) + 10000);
    const before = activityCalls(env);
    env.document.dispatchEvent(new env.window.Event('keydown', { bubbles: true }));
    await env.waitFor(() => activityCalls(env) === before + 1, { label: 'heartbeat after activity' });
    expect(idle.getState().lastActivityAt).toBe(clock.now);
    env.document.dispatchEvent(new env.window.Event('keydown', { bubbles: true }));
    await sleep(20);
    expect(activityCalls(env)).toBe(before + 1);

    // Activity via API call resets the timer.
    clock.setNow(clock.now + 5000);
    await api.records.list();
    expect(idle.getState().lastActivityAt).toBe(clock.now);

    // Hash navigation counts as activity.
    clock.setNow(clock.now + 5000);
    env.window.dispatchEvent(new env.window.Event('hashchange'));
    expect(idle.getState().lastActivityAt).toBe(clock.now);

    // Server watcher GET /api/session must not reset the client idle timer.
    const lastActivityBefore = idle.getState().lastActivityAt;
    clock.setNow(clock.now + 5000);
    await router.checkSession();
    expect(idle.getState().lastActivityAt).toBe(lastActivityBefore);

    // Resetting at 5 min means the old 30 min deadline does not warn.
    const freshBase = idle.getState().lastActivityAt;
    clock.setNow(freshBase + 5 * 60000);
    env.document.dispatchEvent(new env.window.Event('click', { bubbles: true }));
    expect(idle.getState().lastActivityAt).toBe(clock.now);
    clock.setNow(freshBase + 30 * 60000);
    idle.tick(clock.now);
    expect(env.$('#idle-warning-modal')).toBeNull();
    expect(idle.getState().warningOpen).toBe(false);
  });

  test('cross-tab idleLogout storage event clears memory/store/DOM and redirects to login with notice', async () => {
    const db = openDatabase(':memory:');
    await seedTransaction(db, { title: 'Cross Tab Secret', occurredOn: '2026-03-05', amountMinor: -1000 });
    const env = await createEnv({ hash: '#/transactions', db });
    await waitApp(env, '#/transactions');
    expect(env.$('#app').textContent).toContain('Cross Tab Secret');
    expect(env.localStorage.getItem(TRUSTED)).toBeTruthy();
    expect(storeFor(env).count()).toBeGreaterThan(0);

    env.localStorage.setItem('buujai.idleLogout.v1', String(Date.now()));
    env.window.dispatchEvent(
      new env.window.StorageEvent('storage', {
        key: 'buujai.idleLogout.v1',
        newValue: env.localStorage.getItem('buujai.idleLogout.v1'),
      })
    );
    await env.waitFor(() => env.window.location.hash.indexOf('#/login?next=') === 0, {
      label: 'cross-tab login redirect',
    });
    await env.waitFor(() => env.$('#auth-notice'), { label: 'cross-tab notice' });
    expect(env.$('#auth-notice').textContent).toBe(
      'Your session expired due to inactivity. Please sign in again.'
    );
    expect(env.fetchLog.filter((f) => f.method === 'POST' && f.url === '/api/session/logout')).toHaveLength(0);
    expect(storeFor(env).count()).toBe(0);
    expect(env.$('#app').textContent).not.toContain('Cross Tab Secret');
    expect(env.localStorage.getItem(TRUSTED)).toBeTruthy();
    expect(env.localStorage.getItem(REMEMBERED)).toBeTruthy();
    expect(env.deviceStore.getRecord()).toBeTruthy();
    expect(env.$('#login-email').value).toBe(env.email);
    expect(env.$('#login-secret-key-group').classList.contains('d-none')).toBe(true);
  });

  test('server-side idle expiry triggers login redirect via API 401 and watcher authenticated:false', async () => {
    const db1 = openDatabase(':memory:');
    await seedTransaction(db1, { title: 'Expired Secret', occurredOn: '2026-03-05', amountMinor: -1000 });
    const env1 = await createEnv({ hash: '#/transactions', db: db1 });
    await waitApp(env1, '#/transactions');
    const old = new Date(Date.now() - 31 * 60000).toISOString();
    env1.db.query('UPDATE sessions SET last_seen_at = ?').run(old);
    const api = env1.loader.load('api');
    const err = await api.records.list().catch(function (e) {
      return e;
    });
    expect(err && err.code).toBe('UNAUTHENTICATED');
    await env1.waitFor(() => env1.$('#login-form'), { label: 'API 401 redirects to login' });
    await env1.waitFor(() => env1.$('#auth-notice'), { label: 'expired notice' });
    expect(env1.$('#auth-notice').textContent).toBe('Your session expired. Please sign in again.');
    expect(storeFor(env1).count()).toBe(0);
    expect(env1.$('#app').textContent).not.toContain('Expired Secret');
    expect(env1.localStorage.getItem(TRUSTED)).toBeTruthy();
    expect(env1.localStorage.getItem(REMEMBERED)).toBeTruthy();
    expect(env1.$('#login-email').value).toBe(env1.email);
    expect(env1.$('#login-secret-key-group').classList.contains('d-none')).toBe(true);

    const db2 = openDatabase(':memory:');
    await seedTransaction(db2, { title: 'Watcher Secret', occurredOn: '2026-03-05', amountMinor: -1000 });
    const env2 = await createEnv({ hash: '#/transactions', db: db2 });
    await waitApp(env2, '#/transactions');
    env2.db.query('UPDATE sessions SET last_seen_at = ?').run(old);
    const router = env2.loader.load('router');
    await router.checkSession();
    await env2.waitFor(() => env2.$('#login-form'), { label: 'watcher redirects to login' });
    await env2.waitFor(() => env2.$('#auth-notice'), { label: 'watcher notice' });
    expect(env2.$('#auth-notice').textContent).toContain('Your session ended. Please sign in again.');
    expect(env2.window.location.hash).toBe('#/login?next=%2Ftransactions');
    expect(storeFor(env2).count()).toBe(0);
    expect(env2.$('#app').textContent).not.toContain('Watcher Secret');
    expect(env2.localStorage.getItem(TRUSTED)).toBeTruthy();
    expect(env2.localStorage.getItem(REMEMBERED)).toBeTruthy();
    expect(env2.$('#login-email').value).toBe(env2.email);
    expect(env2.$('#login-secret-key-group').classList.contains('d-none')).toBe(true);
  });

  test('idle warning modal has static backdrop, no close button and ignores Escape/backdrop dismissal', async () => {
    const env = await createEnv({ hash: '#/transactions' });
    await waitApp(env, '#/transactions');
    const clock = setupClock(env);
    clock.setNow(clock.base + 29 * 60000);
    clock.idle.tick(clock.now);
    await env.waitFor(() => env.$('#idle-warning-modal'), { label: 'warning modal' });
    const modal = env.$('#idle-warning-modal');
    expect(modal.getAttribute('data-bs-backdrop')).toBe('static');
    expect(modal.getAttribute('data-bs-keyboard')).toBe('false');
    expect(modal.getAttribute('role')).toBe('dialog');
    expect(modal.getAttribute('aria-modal')).toBe('true');
    expect(modal.querySelector('.btn-close')).toBeNull();
    expect(modal.querySelector('#idle-stay-button').textContent.trim()).toBe('Stay signed in');
    expect(modal.classList.contains('show')).toBe(true);

    env.document.dispatchEvent(
      new env.window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true })
    );
    modal.dispatchEvent(new env.window.MouseEvent('click', { bubbles: true }));
    await sleep(20);
    expect(env.$('#idle-warning-modal')).toBeTruthy();
    expect(env.$('#idle-warning-modal').classList.contains('show')).toBe(true);
  });
});
