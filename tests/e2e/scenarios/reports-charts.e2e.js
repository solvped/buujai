/**
 * E2E scenario `reports-charts`: real Chart.js canvas pixels on the yearly and
 * monthly reports plus the monthly tag total.
 */
const MARCH_EXPENSE_MINOR = 4210 + 1250;

/**
 * Wait until a canvas has non-zero dimensions and more than 100 painted
 * (non-transparent) pixels.
 */
async function assertCanvasPainted(ctx, selector, description) {
  const { page } = ctx.state;
  await ctx.waitFor(page.locator(selector), description + ' canvas visible', { timeout: 15000 });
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
    { timeout: 20000, arg: selector }
  );
}

export default {
  id: 'reports-charts',
  title: 'Yearly and monthly reports render real Chart.js canvases and tag totals',

  /** @param {any} ctx */
  async run(ctx) {
    const { assert, state } = ctx;
    const { page, db } = state;

    await ctx.seedSession();
    const tag = await ctx.seedTag(db, 'groceries');
    const marchGroceries = await ctx.seedTransaction(db, {
      occurredOn: '2026-03-05',
      title: 'Supermarket run',
      amountMinor: -4210,
    });
    await ctx.seedTransaction(db, {
      occurredOn: '2026-03-12',
      title: 'Cafe stop',
      amountMinor: -1250,
    });
    await ctx.seedTransaction(db, {
      occurredOn: '2026-10-02',
      title: 'October bill',
      amountMinor: -100000,
    });
    await ctx.assignTag(db, marchGroceries, tag, 'manual');

    await ctx.open('#/reports/2026');
    await ctx.waitFor(page.locator('#report-context'), 'yearly report context', { timeout: 15000 });
    await assertCanvasPainted(ctx, '#monthly-bar', 'monthly bar chart');
    await assertCanvasPainted(ctx, '#tag-doughnut', 'yearly tag doughnut');
    await ctx.screenshot('yearly');

    await ctx.open('#/reports/2026/03');
    await ctx.waitFor(page.locator('#report-context'), 'monthly report context', { timeout: 15000 });
    await assertCanvasPainted(ctx, '#daily-line', 'daily line chart');
    await assertCanvasPainted(ctx, '#tag-doughnut', 'monthly tag doughnut');

    const tagTotal = ((await page.locator('#tag-total').innerText()) || '').trim();
    assert.ok(tagTotal.length > 0, '#tag-total is non-empty');
    assert.ok(
      tagTotal.includes(String(Math.floor(MARCH_EXPENSE_MINOR / 100))),
      '#tag-total contains the seeded March total integer part'
    );
    assert.ok(/[$¥€£]|CAD/.test(tagTotal), '#tag-total is currency-formatted');
    await ctx.screenshot('monthly');
  },
};
