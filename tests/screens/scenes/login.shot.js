/**
 * README scene `login`: fresh logged-out sign-in page (Secret Key field shown).
 */
export default {
  id: 'login',
  title: 'Sign-in page',
  seed: 'none',
  fullPage: false,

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
