import { describe, expect, test } from 'bun:test';
import { createEnv, sleep } from './env.js';
import { useTestClock } from '../helpers/clock.js';

useTestClock();

function isHidden(el) {
  return !!el && el.hasAttribute('hidden');
}

function isVisibleInSections(env, el) {
  if (!el) return false;
  let node = el;
  while (node && node !== env.$('#settings-sections')) {
    if (node.hasAttribute && node.hasAttribute('hidden')) return false;
    node = node.parentElement;
  }
  return true;
}

function cardIds(section) {
  return Array.from(section.querySelectorAll(':scope > .app-card')).map((el) => el.id);
}

function link(env, section) {
  return env.$('#settings-subnav a[data-settings-section="' + section + '"]');
}

async function waitLoaded(env) {
  await env.waitFor(() => env.$('#settings-view'), { label: 'settings view' });
  await env.waitFor(() => env.$('#sessions-table tr[data-session-id]'), {
    label: 'settings sessions loaded',
    timeout: 5000,
  });
}

describe('046 Settings sections — structure and routing', () => {
  test('settings view, layout and sub-nav structure with section order', async () => {
    const env = await createEnv({ hash: '#/settings' });
    await waitLoaded(env);

    expect(Array.from(env.$('#settings-view').children).map((el) => el.id)).toEqual([
      'settings-alert',
      'settings-layout',
      'settings-modals',
    ]);
    expect(Array.from(env.$('#settings-layout').children).map((el) => el.id)).toEqual([
      'settings-subnav',
      'settings-sections',
    ]);

    const nav = env.$('#settings-subnav nav[aria-label="Settings sections"]');
    expect(nav).toBeTruthy();
    const links = env.$$('#settings-subnav a.app-settings-nav-link');
    expect(links).toHaveLength(2);
    expect(links.map((a) => a.getAttribute('href'))).toEqual([
      '#/settings/account',
      '#/settings/security',
    ]);
    expect(links.map((a) => a.getAttribute('data-settings-section'))).toEqual([
      'account',
      'security',
    ]);
    expect(links.map((a) => a.querySelector('use').getAttribute('href'))).toEqual([
      '#icon-account',
      '#icon-lock',
    ]);
    expect(links.map((a) => a.querySelector('.app-settings-nav-label').textContent.trim())).toEqual([
      'Account',
      'Security',
    ]);

    const account = env.$('#settings-section-account');
    const security = env.$('#settings-section-security');
    expect(isHidden(account)).toBe(false);
    expect(isHidden(security)).toBe(true);
    expect(env.$('#settings-section-account-title').classList.contains('app-settings-section-title')).toBe(true);
    expect(env.$('#settings-section-account-title').textContent.trim()).toBe('Account');
    expect(env.$('#settings-section-security-title').textContent.trim()).toBe('Security');
    expect(cardIds(account)).toEqual([
      'account-details-card',
      'account-settings-card',
      'appearance-card',
      'storage-card',
      'data-card',
      'danger-zone-card',
    ]);
    expect(cardIds(security)).toEqual(['sessions-card', 'trusted-devices-card', 'passkeys-card', 'password-card']);

    expect(link(env, 'account').classList.contains('active')).toBe(true);
    expect(link(env, 'account').getAttribute('aria-current')).toBe('page');
    expect(link(env, 'security').classList.contains('active')).toBe(false);
    expect(link(env, 'security').hasAttribute('aria-current')).toBe(false);
    expect(env.window.location.hash).toBe('#/settings');
  });

  test('Basic details card shows read-only email immediately and has no other controls', async () => {
    const env = await createEnv({ hash: '#/transactions' });
    await env.waitFor(() => env.$('#nav-user-menu'), { label: 'shell' });
    const api = env.loader.load('api');
    const originalSessions = api.sessions.list;
    const originalPasskeys = api.passkeys.list;
    let release;
    const gate = new Promise((resolve) => {
      release = resolve;
    });
    api.sessions.list = function () {
      return gate.then(() => originalSessions.call(api.sessions));
    };
    api.passkeys.list = function () {
      return gate.then(() => originalPasskeys.call(api.passkeys));
    };
    await env.goto('#/settings');
    await env.waitFor(() => env.$('#account-details-card'), { label: 'basic details immediate' });

    // Still loading sessions/passkeys while the card is already rendered.
    expect(env.$('#sessions-card .spinner-border')).toBeTruthy();
    const card = env.$('#account-details-card');
    expect(card.querySelector('.app-card-title').textContent.trim()).toBe('Basic details');
    const label = card.querySelector('label[for="account-email"]');
    expect(label.textContent.trim()).toBe('Email address');
    const input = env.$('#account-email');
    expect(input.hasAttribute('readonly')).toBe(true);
    expect(input.readOnly).toBe(true);
    expect(input.disabled).toBe(false);
    expect(input.value).toBe(env.loader.load('util/session').getState().user.email);
    expect(input.getAttribute('aria-describedby')).toBe('account-email-help');
    expect(env.$('#account-email-help').textContent.trim()).toBe(
      'Your email address is used to sign in and cannot be changed in the app.'
    );
    expect(card.querySelectorAll('button, input, select, textarea')).toHaveLength(1);

    release();
    await waitLoaded(env);
    expect(env.$('#account-email').value).toBe(env.loader.load('util/session').getState().user.email);
  });

  test('clicking Security and Account switches in place without refetch or remount', async () => {
    const env = await createEnv({ hash: '#/settings' });
    await waitLoaded(env);
    const dataCard = env.$('#data-card');
    const account = env.$('#settings-section-account');
    const security = env.$('#settings-section-security');
    const countCalls = () =>
      env.fetchLog.filter(
        (f) =>
          (f.method === 'GET' && f.url === '/api/sessions') ||
          (f.method === 'GET' && f.url === '/api/trusted-devices') ||
          (f.method === 'GET' && f.url === '/api/passkeys') ||
          (f.method === 'GET' && f.url === '/api/session')
      ).length;
    const before = countCalls();

    env.click(link(env, 'security'));
    await env.waitFor(() => env.window.location.hash === '#/settings/security', {
      label: 'security hash',
    });
    await env.waitFor(() => isVisibleInSections(env, env.$('#sessions-card')), {
      label: 'security visible',
    });
    expect(isHidden(account)).toBe(true);
    expect(isHidden(security)).toBe(false);
    expect(link(env, 'security').classList.contains('active')).toBe(true);
    expect(link(env, 'security').getAttribute('aria-current')).toBe('page');
    expect(link(env, 'account').classList.contains('active')).toBe(false);
    expect(link(env, 'account').hasAttribute('aria-current')).toBe(false);

    env.click(link(env, 'account'));
    await env.waitFor(() => env.window.location.hash === '#/settings/account', {
      label: 'account hash',
    });
    await env.waitFor(() => isVisibleInSections(env, env.$('#data-card')), {
      label: 'account visible again',
    });
    expect(isHidden(account)).toBe(false);
    expect(isHidden(security)).toBe(true);
    expect(link(env, 'account').classList.contains('active')).toBe(true);
    expect(link(env, 'account').getAttribute('aria-current')).toBe('page');
    expect(link(env, 'security').classList.contains('active')).toBe(false);
    expect(link(env, 'security').hasAttribute('aria-current')).toBe(false);

    expect(env.$('#data-card')).toBe(dataCard);
    expect(countCalls()).toBe(before);
  });

  test('direct loads parse section hash: security variants, account variants, unknown falls back to account', async () => {
    const cases = [
      { hash: '#/settings/security', section: 'security' },
      { hash: '#/settings/security/', section: 'security' },
      { hash: '#/settings/security?x=1', section: 'security' },
      { hash: '#/settings/account/', section: 'account' },
      { hash: '#/settings/bogus', section: 'account' },
    ];
    for (const item of cases) {
      const env = await createEnv({ hash: item.hash });
      await env.waitFor(() => env.$('#settings-section-' + item.section) && env.$('#settings-section-account'), {
        label: 'settings mounted for ' + item.hash,
      });
      const account = env.$('#settings-section-account');
      const security = env.$('#settings-section-security');
      if (item.section === 'security') {
        expect(isHidden(security)).toBe(false);
        expect(isHidden(account)).toBe(true);
        expect(link(env, 'security').classList.contains('active')).toBe(true);
        expect(link(env, 'account').classList.contains('active')).toBe(false);
      } else {
        expect(isHidden(account)).toBe(false);
        expect(isHidden(security)).toBe(true);
        expect(link(env, 'account').classList.contains('active')).toBe(true);
        expect(link(env, 'security').classList.contains('active')).toBe(false);
      }
      expect(env.window.location.hash).toBe(item.hash);
    }
  });

  test('Security stays active while sessions/passkeys are still loading, then completes', async () => {
    const env = await createEnv({ hash: '#/transactions' });
    await env.waitFor(() => env.$('#nav-user-menu'), { label: 'shell' });
    const api = env.loader.load('api');
    const originalSessions = api.sessions.list;
    api.sessions.list = function () {
      return new Promise((resolve, reject) => {
        setTimeout(() => {
          originalSessions.call(api.sessions).then(resolve, reject);
        }, 120);
      });
    };
    await env.goto('#/settings/security');
    await env.waitFor(() => env.$('#settings-section-security'), { label: 'security mount' });
    expect(isHidden(env.$('#settings-section-security'))).toBe(false);
    expect(isHidden(env.$('#settings-section-account'))).toBe(true);
    expect(env.$('#sessions-card .spinner-border')).toBeTruthy();
    await waitLoaded(env);
    expect(isHidden(env.$('#settings-section-security'))).toBe(false);
    expect(isHidden(env.$('#settings-section-account'))).toBe(true);
    expect(link(env, 'security').classList.contains('active')).toBe(true);
    expect(link(env, 'security').getAttribute('aria-current')).toBe('page');
  });

  test('load failure shows error and Retry above layout, keeps account/details/subnav, Retry keeps active section', async () => {
    const env = await createEnv({ hash: '#/transactions' });
    await env.waitFor(() => env.$('#nav-user-menu'), { label: 'shell' });
    const api = env.loader.load('api');
    const originalSessions = api.sessions.list;
    api.sessions.list = function () {
      return Promise.reject({ code: 'ERROR', message: 'Load failed' });
    };
    await env.goto('#/settings/security');
    await env.waitFor(() => env.$('#settings-retry'), { label: 'settings error' });
    const alert = env.$('#settings-alert');
    expect(alert.textContent).toContain('Load failed');
    expect(Array.from(env.$('#settings-view').children).map((el) => el.id)).toEqual([
      'settings-alert',
      'settings-layout',
      'settings-modals',
    ]);
    expect(env.$('#account-details-card')).toBeTruthy();
    expect(env.$('#settings-subnav')).toBeTruthy();
    expect(isHidden(env.$('#settings-section-security'))).toBe(false);
    expect(isHidden(env.$('#settings-section-account'))).toBe(true);

    api.sessions.list = originalSessions;
    env.click(env.$('#settings-retry'));
    await waitLoaded(env);
    expect(env.$('#settings-alert').textContent.trim()).toBe('');
    expect(isHidden(env.$('#settings-section-security'))).toBe(false);
    expect(isHidden(env.$('#settings-section-account'))).toBe(true);
    expect(link(env, 'security').classList.contains('active')).toBe(true);
  });

  test('switching sections resets the active scroll container on phone and calls window.scrollTo on desktop', async () => {
    const phone = await createEnv({ width: 390, hash: '#/settings' });
    await waitLoaded(phone);
    const main = phone.$('.app-main');
    main.scrollTop = 420;
    phone.click(link(phone, 'security'));
    await phone.waitFor(() => phone.window.location.hash === '#/settings/security', {
      label: 'phone security hash',
    });
    await phone.waitFor(() => isHidden(phone.$('#settings-section-account')), {
      label: 'phone account hidden',
    });
    expect(main.scrollTop).toBe(0);

    const desktop = await createEnv({ width: 1280, hash: '#/settings' });
    await waitLoaded(desktop);
    const calls = [];
    desktop.window.scrollTo = function (x, y) {
      calls.push([x, y]);
    };
    desktop.click(link(desktop, 'security'));
    await desktop.waitFor(() => desktop.window.location.hash === '#/settings/security', {
      label: 'desktop security hash',
    });
    await desktop.waitFor(() => isHidden(desktop.$('#settings-section-account')), {
      label: 'desktop account hidden',
    });
    expect(calls).toEqual([[0, 0]]);
  });

  test('existing controls remain usable in their respective sections', async () => {
    const env = await createEnv({ hash: '#/settings' });
    await waitLoaded(env);
    expect(env.$('#account-details-card').contains(env.$('#account-email'))).toBe(true);
    expect(env.$('#settings-section-account').contains(env.$('#export-backup-button'))).toBe(true);
    expect(env.$('#settings-section-account').contains(env.$('#delete-data-button'))).toBe(true);
    expect(env.$('#settings-section-security').contains(env.$('#add-passkey-button'))).toBe(true);
    expect(env.$('#settings-section-security').contains(env.$('#change-password-form'))).toBe(true);
    expect(isVisibleInSections(env, env.$('#export-backup-button'))).toBe(true);
    expect(isVisibleInSections(env, env.$('#change-password-form'))).toBe(false);

    env.click(link(env, 'security'));
    await env.waitFor(() => isVisibleInSections(env, env.$('#change-password-form')), {
      label: 'password form visible in security',
    });
    expect(isVisibleInSections(env, env.$('#export-backup-button'))).toBe(false);
    env.click(env.$('#add-passkey-button'));
    await env.waitFor(() => env.$('#passkey-add-modal'), { label: 'add passkey modal' });
    expect(env.$('#passkey-add-modal').closest('#settings-modals')).toBeTruthy();

    env.click(link(env, 'account'));
    await env.waitFor(() => isVisibleInSections(env, env.$('#export-backup-button')), {
      label: 'export backup visible in account',
    });
    env.click(env.$('#delete-data-button'));
    await env.waitFor(() => env.$('#delete-data-modal'), { label: 'delete data modal' });
    expect(env.$('#delete-data-modal').closest('#settings-modals')).toBeTruthy();
    await sleep(10);
  });

  test('icon sprite includes account and lock symbols', async () => {
    const env = await createEnv({ hash: '#/settings' });
    await waitLoaded(env);
    const icons = env.loader.load('util/icons');
    expect(icons.ICON_NAMES).toContain('account');
    expect(icons.ICON_NAMES).toContain('lock');
    const sprite = env.document.querySelector('#app-icon-sprite');
    expect(sprite.querySelector('symbol#icon-account')).toBeTruthy();
    expect(sprite.querySelector('symbol#icon-lock')).toBeTruthy();
  });
});
