/**
 * E2E scenario `layout-shell`: real CSS app shell layout, design tokens, no
 * horizontal overflow and the yearly report context.
 */
export default {
  id: 'layout-shell',
  title: 'Authenticated app shell layout, real CSS tokens and yearly report context',

  /** @param {any} ctx */
  async run(ctx) {
    const { assert, state } = ctx;
    const { page, db } = state;

    await ctx.seedSession();
    await ctx.seedTransaction(db, {
      occurredOn: '2026-03-05',
      title: 'Monthly groceries',
      amountMinor: -4210,
    });
    await ctx.seedTransaction(db, {
      occurredOn: '2026-03-12',
      title: 'Cafe visit',
      amountMinor: -1250,
    });
    await ctx.seedTransaction(db, {
      occurredOn: '2026-04-02',
      title: 'Utility bill',
      amountMinor: -8900,
    });

    await page.setViewportSize({ width: 1500, height: 800 });
    await ctx.open('#/reports/2026');
    await ctx.waitFor(page.locator('#app-nav'), 'app sidebar shell', { timeout: 15000 });
    await ctx.waitFor(page.locator('#app'), 'app content root', { timeout: 15000 });
    await ctx.waitFor(page.locator('#report-context'), 'report context header', { timeout: 15000 });

    const shellClass = (await page.locator('#app-shell').getAttribute('class')) || '';
    assert.ok(shellClass.includes('app-shell'), 'app shell class is present');
    assert.ok(!shellClass.includes('app-shell--auth'), 'authenticated shell is not the auth layout');

    const nav = page.locator('#app-nav');
    const navBox = await nav.boundingBox();
    assert.ok(navBox && navBox.width > 100, 'sidebar nav is wider than 100 px');
    assert.ok(await nav.isVisible(), 'sidebar nav is visible');

    const topbarBox = await page.locator('#app-topbar').boundingBox();
    assert.ok(topbarBox && topbarBox.height > 0, 'topbar has a non-zero height');

    const styles = await page.evaluate(() => ({
      accent: getComputedStyle(document.documentElement).getPropertyValue('--buu-accent').trim(),
      bgToken: getComputedStyle(document.documentElement).getPropertyValue('--buu-bg').trim(),
      bodyBackground: getComputedStyle(document.body).backgroundColor,
      noOverflow: document.documentElement.scrollWidth <= window.innerWidth,
      scrollWidth: document.documentElement.scrollWidth,
      innerWidth: window.innerWidth,
    }));
    assert.equal(styles.accent, '#f26422', '--buu-accent computed token is #f26422');
    assert.equal(styles.bgToken, '#f4f5f7', '--buu-bg computed token is #f4f5f7');
    assert.ok(
      styles.bodyBackground && styles.bodyBackground !== 'transparent' && styles.bodyBackground !== 'rgba(0, 0, 0, 0)',
      'body background is not transparent'
    );
    assert.equal(styles.bodyBackground, 'rgb(244, 245, 247)', 'body background is token-derived');
    assert.ok(
      styles.noOverflow,
      'no horizontal overflow at 1500x800 (scrollWidth ' + styles.scrollWidth + ' vs innerWidth ' + styles.innerWidth + ')'
    );

    const vendor = await page.evaluate(
      () =>
        new Promise((resolve) => {
          if (typeof window.require !== 'function') {
            resolve({ requireJs: false, handlebars: false });
            return;
          }
          window.require(
            ['handlebars'],
            (hb) => resolve({ requireJs: true, handlebars: !!(hb && typeof hb.compile === 'function') }),
            () => resolve({ requireJs: true, handlebars: false })
          );
        })
    );
    assert.ok(vendor.requireJs, 'RequireJS is loaded from local vendor');
    assert.ok(vendor.handlebars, 'Handlebars is loaded from local vendor');

    assert.equal(await page.locator('#report-context').count(), 1, 'report context is present');
    await ctx.screenshot('shell');
  },
};
