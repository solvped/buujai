import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { openDatabase } from '../../src/server/db/index.js';
import { createSession } from '../../src/server/services/auth.js';
import { seedUser } from '../helpers/auth.js';
import { createEnv } from './env.js';
import { useTestClock } from '../helpers/clock.js';

useTestClock();

const require = createRequire(import.meta.url);
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const HANDLEBARS = require(path.join(ROOT, 'src/client/vendor/handlebars.min.js'));
const CURRENT_VERSION = JSON.parse(readFileSync(path.join(ROOT, 'package.json'), 'utf8')).version;

const OTHER_UA =
  'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Mobile Safari/537.36';

async function sessionsDb() {
  const db = openDatabase(':memory:');
  const user = seedUser(db, { email: 'details@example.com' });
  const other = createSession(db, user.id, OTHER_UA);
  return { db, other, userId: user.id };
}

function settingsEnv(opts) {
  var seen = {};
  seen['buujai.seenRelease.v1.' + opts.userId] = CURRENT_VERSION;
  return createEnv({
    width: opts.width,
    hash: '#/settings/security',
    db: opts.db,
    localStorageData: seen,
  });
}

function detailsTrigger(row) {
  return row.querySelector('button[data-action="session-details"]');
}

describe('039 session details modal — browser acceptance', () => {
  for (const width of [1024, 390]) {
    test('session browser cells render details buttons with friendly label, raw UA title and aria-label at ' + width, async () => {
      const { db, other, userId } = await sessionsDb();
      const env = await settingsEnv({ width: width, db: db, userId: userId });
      await env.waitFor(() => env.$$('#sessions-table tr[data-session-id]').length === 2, {
        label: 'two session rows',
      });
      const browserLabel = env.loader.load('util/browser-label').browserLabel;
      const rows = env.$$('#sessions-table tr[data-session-id]');
      for (const row of rows) {
        const trigger = detailsTrigger(row);
        expect(trigger).toBeTruthy();
        expect(trigger.tagName).toBe('BUTTON');
        expect(trigger.getAttribute('type')).toBe('button');
        expect(trigger.classList.contains('app-session-details-trigger')).toBe(true);
        expect(trigger.classList.contains('app-session-agent')).toBe(true);
        expect(trigger.getAttribute('data-session-id')).toBe(row.getAttribute('data-session-id'));
        expect(trigger.hasAttribute('data-session-user-agent')).toBe(true);
        expect(trigger.getAttribute('title')).toBeTruthy();
        expect(trigger.getAttribute('aria-label')).toBe(
          'Session details: ' + trigger.textContent.trim()
        );
      }
      const rawCurrent = env.window.navigator.userAgent;
      const currentRow = env.$('#sessions-table tr[data-current="true"]');
      expect(detailsTrigger(currentRow).textContent.trim()).toBe(browserLabel(rawCurrent));
      expect(detailsTrigger(currentRow).getAttribute('title')).toBe(rawCurrent);
      expect(currentRow.querySelector('#current-session-badge').textContent.trim()).toBe('This browser');
      const otherRow = env.$('tr[data-session-id="' + other.id + '"]');
      expect(detailsTrigger(otherRow).textContent.trim()).toBe('Chrome on Android');
      expect(detailsTrigger(otherRow).getAttribute('title')).toBe(OTHER_UA);
      expect(detailsTrigger(otherRow).getAttribute('aria-label')).toBe(
        'Session details: Chrome on Android'
      );
      expect(otherRow.querySelector('#current-session-badge')).toBeNull();
    });
  }

  test('opening a session details modal shows label, raw UA, timestamps, current badge and focuses Close', async () => {
    const { db, userId } = await sessionsDb();
    const env = await settingsEnv({ db: db, userId: userId });
    await env.waitFor(() => env.$$('#sessions-table tr[data-session-id]').length === 2, {
      label: 'two session rows',
    });
    const browserLabel = env.loader.load('util/browser-label').browserLabel;
    const row = env.$('#sessions-table tr[data-current="true"]');
    const trigger = detailsTrigger(row);
    const rawCurrent = env.window.navigator.userAgent;
    const fetchesBefore = env.fetchLog.length;

    env.click(trigger);
    await env.waitFor(() => env.$('#session-details-modal'), { label: 'session details modal' });
    const modal = env.$('#session-details-modal');
    expect(modal.closest('#settings-modals')).toBeTruthy();
    expect(modal.querySelector('#session-details-browser').textContent.trim()).toBe(
      browserLabel(rawCurrent)
    );
    expect(modal.querySelector('#session-details-user-agent').textContent).toBe(rawCurrent);
    expect(modal.querySelector('#session-details-created').textContent.trim()).toBe(
      row.querySelectorAll('td')[1].textContent.trim()
    );
    expect(modal.querySelector('#session-details-last-seen').textContent.trim()).toBe(
      row.querySelectorAll('td')[2].textContent.trim()
    );
    const badge = modal.querySelector('#session-details-current');
    expect(badge).toBeTruthy();
    expect(badge.textContent.trim()).toBe('This browser');
    const close = modal.querySelector('#session-details-close');
    expect(close.hasAttribute('data-autofocus')).toBe(true);
    expect(env.document.activeElement).toBe(close);
    expect(env.fetchLog.length).toBe(fetchesBefore);
  });

  test('closing via footer Close and header X hides and removes the modal with hidden cleanup', async () => {
    const { db, userId } = await sessionsDb();
    const env = await settingsEnv({ db: db, userId: userId });
    await env.waitFor(() => env.$$('#sessions-table tr[data-session-id]').length === 2, {
      label: 'two session rows',
    });
    const row = env.$('#sessions-table tr[data-current="true"]');

    env.click(detailsTrigger(row));
    await env.waitFor(() => env.$('#session-details-modal'), { label: 'details modal' });
    env.click(env.$('#session-details-close'));
    await env.waitFor(() => env.$('#session-details-modal') === null, {
      label: 'modal removed after Close',
    });
    expect(env.$('#settings-modals').children.length).toBe(0);

    env.click(detailsTrigger(row));
    await env.waitFor(() => env.$('#session-details-modal'), { label: 'details modal reopened' });
    env.click(env.$('#session-details-modal .btn-close'));
    await env.waitFor(() => env.$('#session-details-modal') === null, {
      label: 'modal removed after header X',
    });
    expect(env.$('#settings-modals').children.length).toBe(0);
  });

  test('non-current session modal omits the current badge and renders no extra rows', async () => {
    const { db, other, userId } = await sessionsDb();
    const env = await settingsEnv({ db: db, userId: userId });
    await env.waitFor(() => env.$$('#sessions-table tr[data-session-id]').length === 2, {
      label: 'two session rows',
    });
    const row = env.$('tr[data-session-id="' + other.id + '"]');
    env.click(detailsTrigger(row));
    await env.waitFor(() => env.$('#session-details-modal'), { label: 'non-current details modal' });
    const modal = env.$('#session-details-modal');
    expect(modal.querySelector('#session-details-browser').textContent.trim()).toBe('Chrome on Android');
    expect(modal.querySelector('#session-details-user-agent').textContent).toBe(OTHER_UA);
    expect(modal.querySelector('#session-details-created').textContent.trim()).toBe(
      row.querySelectorAll('td')[1].textContent.trim()
    );
    expect(modal.querySelector('#session-details-last-seen').textContent.trim()).toBe(
      row.querySelectorAll('td')[2].textContent.trim()
    );
    expect(modal.querySelector('#session-details-current')).toBeNull();
    expect(modal.querySelectorAll('.app-details-row--extra').length).toBe(0);
    expect(modal.querySelector('#session-details-list').children.length).toBe(4);
  });

  test('browser-name button does not open row actions; Sign out still opens the revoke modal', async () => {
    const { db, other, userId } = await sessionsDb();
    const env = await settingsEnv({ db: db, userId: userId });
    await env.waitFor(() => env.$$('#sessions-table tr[data-session-id]').length === 2, {
      label: 'two session rows',
    });
    const row = env.$('tr[data-session-id="' + other.id + '"]');
    env.click(detailsTrigger(row));
    await env.waitFor(() => env.$('#session-details-modal'), { label: 'details modal' });
    expect(row.querySelector('.app-row-menu-list.show')).toBeNull();
    expect(row.querySelector('.app-row-menu-toggle').getAttribute('aria-expanded')).toBe('false');

    env.click(env.$('#session-details-close'));
    await env.waitFor(() => env.$('#session-details-modal') === null, { label: 'details closed' });
    env.click(row.querySelector('[data-action="signout"]'));
    await env.waitFor(() => env.$('#session-revoke-modal'), { label: 'revoke modal' });
    expect(env.$('#session-revoke-target').textContent).toBe(OTHER_UA);
  });

  test('split Sessions and Trusted devices cards keep session details and current-device indication', async () => {
    const { db, userId } = await sessionsDb();
    const env = await settingsEnv({ db: db, userId: userId });
    await env.waitFor(() => env.$$('#sessions-table tr[data-session-id]').length === 2, {
      label: 'two session rows',
    });
    await env.waitFor(() => env.$('#trusted-devices-table tr[data-current="true"]'), {
      label: 'current trusted device',
    });
    expect(env.$('#sessions-card .app-card-title').textContent.trim()).toBe('Sessions');
    expect(env.$('#trusted-devices-card .app-card-title').textContent.trim()).toBe('Trusted devices');
    expect(env.$('#trusted-devices-table tr[data-current="true"] #current-device-badge').textContent.trim()).toBe(
      'This browser'
    );
    const row = env.$('#sessions-table tr[data-current="true"]');
    env.click(detailsTrigger(row));
    await env.waitFor(() => env.$('#session-details-modal'), { label: 'session details modal' });
    expect(env.$('#session-details-modal').closest('#settings-modals')).toBeTruthy();
    expect(env.$('#session-details-current').textContent.trim()).toBe('This browser');
  });

  test('future extraRows render as appended detail rows', async () => {
    const source = readFileSync(
      path.join(ROOT, 'src/client/templates/session-details-modal.hbs'),
      'utf8'
    );
    const html = HANDLEBARS.compile(source)({
      browserLabel: 'Chrome on Android',
      userAgent: OTHER_UA,
      createdAtDisplay: '2026-01-01 10:00',
      lastSeenAtDisplay: '2026-01-02 10:00',
      current: true,
      extraRows: [{ label: 'IP address', value: '203.0.113.7' }],
    });
    const host = document.createElement('div');
    host.innerHTML = html;
    const rows = host.querySelectorAll('.app-details-row--extra');
    expect(rows.length).toBe(1);
    expect(rows[0].querySelector('dt').textContent.trim()).toBe('IP address');
    expect(rows[0].querySelector('dd').textContent.trim()).toBe('203.0.113.7');
    const empty = HANDLEBARS.compile(source)({
      browserLabel: 'Chrome on Android',
      userAgent: OTHER_UA,
      createdAtDisplay: '2026-01-01 10:00',
      lastSeenAtDisplay: '2026-01-01 10:00',
      current: false,
      extraRows: [],
    });
    const emptyHost = document.createElement('div');
    emptyHost.innerHTML = empty;
    expect(emptyHost.querySelectorAll('.app-details-row--extra').length).toBe(0);
  });
});
