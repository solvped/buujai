/**
 * README scene `account-settings`: deterministic demo data, Settings view.
 */
export default {
  id: 'account-settings',
  title: 'Account settings',
  seed: 'demo',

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
    await ctx.waitFor(page.locator('#sessions-table'), 'sessions table loaded', {
      timeout: ctx.timeout,
    });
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
