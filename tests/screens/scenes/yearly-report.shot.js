/**
 * README scene `yearly-report`: deterministic demo data, Overview 2026.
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
  id: 'yearly-report',
  title: 'Yearly spending report',
  seed: 'demo',
  fixedNow: DEMO_NOW,

  /** @param {any} ctx */
  async run(ctx) {
    const { page } = ctx;
    await ctx.open('#/reports/2026');
    await ctx.waitFor(
      page.locator('#report-context', { hasText: 'Overview · 2026' }),
      'yearly report context "Overview · 2026"',
      { timeout: ctx.timeout }
    );
    await waitForCanvasPainted(ctx, '#monthly-bar', 'monthly spending bar chart');
    await waitForCanvasPainted(ctx, '#tag-doughnut', 'yearly tag doughnut');
    await ctx.waitFor(
      () => !!document.querySelector('#report-month'),
      '#report-month filter present',
      { timeout: ctx.timeout }
    );
  },
};
