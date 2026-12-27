/**
 * README scene `login`: fresh logged-out sign-in page (Secret Key field shown).
 */
import { DEMO_NOW } from '../lib/demo-data.js';

export default {
  id: 'login',
  title: 'Sign-in page',
  seed: 'none',
  fixedNow: DEMO_NOW,

  /** @param {any} ctx */
  async run(ctx) {
    const { page } = ctx;
    await ctx.open('#/login');
    await ctx.waitFor(page.locator('#login-form'), 'login form visible', {
      timeout: ctx.timeout,
    });
    await ctx.waitFor(page.locator('#login-secret-key-group'), 'Secret Key field visible', {
      timeout: ctx.timeout,
    });
  },
};
