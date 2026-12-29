/**
 * README scene `account-settings`: deterministic demo data, Settings view with
 * the frozen README session fixture (valid Firefox UA + fixed timestamps).
 */
import { DEMO_NOW, DEMO_USER_AGENT } from '../lib/demo-data.js';

export default {
  id: 'account-settings',
  title: 'Account settings',
  seed: 'demo',
  fixedNow: DEMO_NOW,

  /** @param {any} ctx */
  async run(ctx) {
    const { page } = ctx;
    await ctx.open('#/settings');
    await ctx.waitFor(page.locator('#settings-view'), 'settings view visible', {
      timeout: ctx.timeout,
    });
    await ctx.waitFor(page.locator('#sessions-card'), 'sessions card visible', {
      timeout: ctx.timeout,
    });
    await ctx.waitFor(page.locator('#account-settings-card'), 'account settings card visible', {
      timeout: ctx.timeout,
    });
    await ctx.waitFor(page.locator('#appearance-card'), 'appearance card visible', {
      timeout: ctx.timeout,
    });
    await ctx.waitFor(page.locator('#sessions-table'), 'sessions table visible', {
      timeout: ctx.timeout,
    });
    await ctx.waitFor(
      (userAgent) => {
        const row = document.querySelector('#sessions-table tr[data-current="true"]');
        if (!row) return false;
        const agent = row.querySelector('[data-session-user-agent]');
        const text = row.textContent || '';
        return (
          !!agent &&
          (agent.textContent || '').trim() === 'Firefox on Linux' &&
          agent.getAttribute('title') === userAgent &&
          text.includes('2026-03-13 09:30') &&
          text.includes('2026-03-15 09:30')
        );
      },
      'current session row shows the friendly Firefox label and frozen timestamps',
      { timeout: ctx.timeout, arg: DEMO_USER_AGENT }
    );
    await ctx.waitFor(
      () => {
        const select = document.querySelector('#currency-select');
        return !!select && select.value === 'CAD';
      },
      'currency select value is CAD',
      { timeout: ctx.timeout }
    );
  },
};
