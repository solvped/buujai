/**
 * README scene `tagging-rules`: deterministic demo data, 7 tagging rules.
 */
export default {
  id: 'tagging-rules',
  title: 'Tagging rules',
  seed: 'demo',
  fullPage: false,

  /** @param {any} ctx */
  async run(ctx) {
    const { page } = ctx;
    await ctx.open('#/rules');
    await ctx.waitFor(page.locator('#rules-table'), 'tagging rules table visible', {
      timeout: ctx.timeout,
    });
    await ctx.waitFor(
      () => document.querySelectorAll('#rules-table tbody tr[data-rule-id]').length === 7,
      'seven demo tagging rule rows',
      { timeout: ctx.timeout }
    );
  },
};
