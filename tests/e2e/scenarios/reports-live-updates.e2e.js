/**
 * E2E scenario `reports-live-updates` (`016`): real Bootstrap dropdown stays
 * open while filtering, scroll position and page identity survive in-place
 * report updates, and Chart.js canvases update in place with painted pixels.
 */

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
  id: 'reports-live-updates',
  title: 'Report filter and card updates keep the dropdown, scroll position and chart canvases in place',

  /** @param {any} ctx */
  async run(ctx) {
    const { assert, state } = ctx;
    const { page, db } = state;

    await ctx.seedSession();
    const groceries = await ctx.seedTag(db, 'groceries');
    const taggedExpense = await ctx.seedTransaction(db, {
      occurredOn: '2026-10-05',
      title: 'Supermarket run',
      amountMinor: -4210,
    });
    await ctx.assignTag(db, taggedExpense, groceries, 'manual');
    const taggedIncome = await ctx.seedTransaction(db, {
      occurredOn: '2026-10-10',
      title: 'Salary payment',
      amountMinor: 500000,
    });
    await ctx.assignTag(db, taggedIncome, groceries, 'manual');

    for (let month = 1; month <= 12; month++) {
      await ctx.seedTransaction(db, {
        occurredOn: '2026-' + String(month).padStart(2, '0') + '-15',
        title: 'Monthly bill ' + month,
        amountMinor: -1000 * month,
      });
    }

    await ctx.open('#/reports/2026');
    await ctx.waitFor(page.locator('#filter-tags-toggle'), 'filter tags toggle', { timeout: 15000 });
    await ctx.waitFor(page.locator('#monthly-bar'), 'yearly bar canvas', { timeout: 15000 });
    await ctx.waitFor(page.locator('#tag-doughnut'), 'yearly doughnut canvas', { timeout: 15000 });
    await assertCanvasPainted(ctx, '#monthly-bar', 'initial monthly bar chart');
    await assertCanvasPainted(ctx, '#tag-doughnut', 'initial yearly tag doughnut');

    await page.evaluate(() => {
      window.__buujaiMarker = 'alive-016';
    });

    // Open the Tags dropdown and make sure the page can scroll.
    await page.locator('#filter-tags-toggle').click();
    await ctx.waitFor(
      () => {
        const menu = document.querySelector('#filter-tags-menu');
        const toggle = document.querySelector('#filter-tags-toggle');
        return (
          !!menu &&
          menu.classList.contains('show') &&
          !!toggle &&
          toggle.getAttribute('aria-expanded') === 'true'
        );
      },
      'tags dropdown open',
      { timeout: 5000 }
    );

    const scrollInfo = await page.evaluate(() => ({
      max: Math.max(
        0,
        document.documentElement.scrollHeight - window.innerHeight
      ),
    }));
    assert.ok(scrollInfo.max >= 1, 'yearly report page has enough content to scroll');
    const targetScroll = Math.min(30, scrollInfo.max);
    await page.evaluate((y) => {
      window.scrollTo(0, y);
    }, targetScroll);
    await ctx.waitFor(
      (y) => Math.abs(window.scrollY - y) < 0.01,
      'scrolled to the target offset',
      { timeout: 5000, arg: targetScroll }
    );
    await page.waitForTimeout(150);
    const scrollBefore = await page.evaluate(() => window.scrollY);
    assert.ok(scrollBefore > 0, 'page scrolled to a non-zero scrollY');

    const apiRequests = [];
    const onRequest = (request) => {
      try {
        const url = new URL(request.url());
        if (url.pathname === '/api' || url.pathname.startsWith('/api/')) {
          apiRequests.push(request.method() + ' ' + url.pathname);
        }
      } catch {
        /* ignore malformed URLs */
      }
    };
    page.on('request', onRequest);

    const checkbox = page.locator('#filter-tags-menu input[data-tag-id="' + groceries + '"]');
    await ctx.waitFor(checkbox, 'groceries filter checkbox visible', { timeout: 5000 });
    await checkbox.check();

    await ctx.waitFor(
      () => window.location.hash.indexOf('tags=') !== -1,
      'filter hash contains tags=',
      { timeout: 5000 }
    );
    await ctx.waitFor(
      () => {
        const toggle = document.querySelector('#filter-tags-toggle');
        return !!toggle && (toggle.textContent || '').trim() === 'Tags (1)';
      },
      'tags toggle reads Tags (1)',
      { timeout: 5000 }
    );

    const afterFilter = await page.evaluate(() => {
      const menu = document.querySelector('#filter-tags-menu');
      const toggle = document.querySelector('#filter-tags-toggle');
      return {
        menuConnected: !!(menu && menu.isConnected),
        menuShow: !!(menu && menu.classList.contains('show')),
        menuVisible: !!(menu && menu.getBoundingClientRect().height > 0),
        expanded: toggle ? toggle.getAttribute('aria-expanded') : null,
        toggleText: toggle ? (toggle.textContent || '').trim() : '',
        hash: window.location.hash,
        marker: window.__buujaiMarker,
        scrollY: window.scrollY,
      };
    });

    assert.ok(afterFilter.menuConnected, 'tags menu stays connected');
    assert.ok(afterFilter.menuShow, 'tags menu stays open (.show) after checking a tag');
    assert.ok(afterFilter.menuVisible, 'tags menu remains visible after checking a tag');
    assert.equal(afterFilter.expanded, 'true', 'tags toggle keeps aria-expanded="true"');
    assert.equal(afterFilter.toggleText, 'Tags (1)', 'tags toggle label updates to Tags (1)');
    assert.ok(afterFilter.hash.indexOf('tags=') !== -1, 'hash reflects the tag filter');
    assert.equal(afterFilter.marker, 'alive-016', 'page did not reload (marker survives)');
    assert.ok(
      Math.abs(afterFilter.scrollY - scrollBefore) <= 1,
      'scrollY is unchanged after filtering (' + afterFilter.scrollY + ' vs ' + scrollBefore + ')'
    );
    assert.equal(apiRequests.length, 0, 'no /api/ request during the filter update');

    // Close the dropdown before interacting with the chart card controls.
    await page.keyboard.press('Escape');
    await ctx.waitFor(
      () => {
        const menu = document.querySelector('#filter-tags-menu');
        return !menu || !menu.classList.contains('show');
      },
      'tags dropdown closed with Escape',
      { timeout: 5000 }
    );

    await page.evaluate(() => {
      window.__buujaiTagCanvas = document.querySelector('#tag-doughnut');
      window.__buujaiBarCanvas = document.querySelector('#monthly-bar');
    });
    const scrollBeforeToggles = await page.evaluate(() => window.scrollY);

    await page.locator('#tag-series-toggle [data-tag-series="income"]').click();
    await ctx.waitFor(
      () => {
        const label = document.querySelector('#tag-total .app-tag-total-label');
        return !!label && label.textContent.trim() === 'Total Income';
      },
      'tag total label reads Total Income',
      { timeout: 5000 }
    );
    await page.waitForTimeout(550);

    const tagCanvasAfterToggle = await page.evaluate(() => {
      const canvas = document.querySelector('#tag-doughnut');
      return {
        same: !!canvas && canvas === window.__buujaiTagCanvas,
        connected: !!(canvas && canvas.isConnected),
      };
    });
    assert.ok(
      tagCanvasAfterToggle.same && tagCanvasAfterToggle.connected,
      '#tag-doughnut canvas element identity is unchanged across the tag series toggle'
    );
    await assertCanvasPainted(ctx, '#tag-doughnut', 'tag doughnut after series toggle');

    await page.locator('#series-toggle [data-series="income"]').click();
    await ctx.waitFor(
      () => {
        const button = document.querySelector('#series-toggle [data-series="income"]');
        return !!button && button.classList.contains('active');
      },
      'income monthly spending toggle active',
      { timeout: 5000 }
    );
    await page.waitForTimeout(550);

    const barCanvasAfterToggle = await page.evaluate(() => {
      const canvas = document.querySelector('#monthly-bar');
      return {
        same: !!canvas && canvas === window.__buujaiBarCanvas,
        connected: !!(canvas && canvas.isConnected),
      };
    });
    assert.ok(
      barCanvasAfterToggle.same && barCanvasAfterToggle.connected,
      '#monthly-bar canvas element identity is unchanged across the monthly spending toggle'
    );
    await assertCanvasPainted(ctx, '#monthly-bar', 'monthly bar after series toggle');

    const finalState = await page.evaluate(() => ({
      scrollY: window.scrollY,
      marker: window.__buujaiMarker,
      tagTotal: (document.querySelector('#tag-total .app-tag-total-label') || {}).textContent || '',
      tagSame: document.querySelector('#tag-doughnut') === window.__buujaiTagCanvas,
      barSame: document.querySelector('#monthly-bar') === window.__buujaiBarCanvas,
    }));

    assert.ok(
      Math.abs(finalState.scrollY - scrollBeforeToggles) <= 1,
      'scrollY is unchanged across card toggles (' +
        finalState.scrollY +
        ' vs ' +
        scrollBeforeToggles +
        ')'
    );
    assert.equal(finalState.marker, 'alive-016', 'page did not reload across card toggles');
    assert.ok(
      finalState.tagTotal.includes('Total Income'),
      '#tag-total reflects Total Income after the card toggles'
    );
    assert.ok(finalState.tagSame, '#tag-doughnut identity is unchanged at the end');
    assert.ok(finalState.barSame, '#monthly-bar identity is unchanged at the end');
    assert.equal(apiRequests.length, 0, 'no /api/ request during the card toggles');

    page.off('request', onRequest);
    await ctx.screenshot('filtered');
  },
};
