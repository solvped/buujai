/**
 * README scene `monthly-report`: deterministic demo data, March 2026.
 */
import { DEMO_NOW } from '../lib/demo-data.js';

async function waitForCanvasPainted(ctx, selector, description) {
  await ctx.waitFor(ctx.page.locator(selector), description + ' canvas visible', {
    timeout: ctx.timeout,
  });
  await ctx.waitFor(
    (sel) => {
      const canvas = document.querySelector(sel);
      if (!canvas || !(canvas.width > 0 && canvas.height > 0)) return false;
      const context2d = canvas.getContext('2d');
      if (!context2d) return false;
      const pixels = context2d.getImageData(0, 0, canvas.width, canvas.height).data;
      let painted = 0;
      for (let i = 3; i < pixels.length; i += 4) {
        if (pixels[i] > 0) {
          painted++;
          if (painted > 100) return true;
        }
      }
      return false;
    },
    description + ' canvas has more than 100 non-transparent pixels',
    { timeout: ctx.timeout, arg: selector }
  );
}

export default {
  id: 'monthly-report',
  title: 'Monthly spending report',
  seed: 'demo',
  fixedNow: DEMO_NOW,

  /** @param {any} ctx */
  async run(ctx) {
    const { page } = ctx;
    await ctx.open('#/reports/2026/03');
    await ctx.waitFor(
      page.locator('#report-context', { hasText: 'March 2026' }),
      'monthly report context "March 2026"',
      { timeout: ctx.timeout }
    );
    await waitForCanvasPainted(ctx, '#daily-line', 'daily spending line chart');
    await waitForCanvasPainted(ctx, '#tag-doughnut', 'monthly tag doughnut');
    await ctx.waitFor(
      () => {
        const el = document.querySelector('#tag-total');
        return !!el && ((el.innerText || el.textContent || '').trim().length > 0);
      },
      '#tag-total non-empty',
      { timeout: ctx.timeout }
    );
  },
};
