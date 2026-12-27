/**
 * E2E scenario `report-empty-series` (`034`): real CSS layout of empty report
 * series states on the yearly and monthly reports (centered messages, equal
 * sibling card heights, no canvases/legend/total).
 */

/**
 * Assert a `.report-empty-message` is centered in its `.report-empty` body box
 * (within ±2px), the empty box does not overflow the card content box, and the
 * message sits inside the card.
 * @param {any} ctx
 * @param {string} cardSelector
 * @param {string} messageSelector
 * @param {string} label
 */
async function assertCenteredMessage(ctx, cardSelector, messageSelector, label) {
  const { page } = ctx.state;
  const metrics = await page.evaluate(
    ({ cardSelector, messageSelector }) => {
      const card = document.querySelector(cardSelector);
      const message = document.querySelector(messageSelector);
      const empty = message && message.closest('.report-empty');
      if (!card || !message || !empty) return null;
      const cs = getComputedStyle(card);
      const paddingTop = parseFloat(cs.paddingTop) || 0;
      const paddingBottom = parseFloat(cs.paddingBottom) || 0;
      const borderTop = parseFloat(cs.borderTopWidth) || 0;
      const borderBottom = parseFloat(cs.borderBottomWidth) || 0;
      const cr = card.getBoundingClientRect();
      const mr = message.getBoundingClientRect();
      const er = empty.getBoundingClientRect();
      return {
        card: { left: cr.left, right: cr.right, top: cr.top, bottom: cr.bottom },
        contentTop: cr.top + paddingTop + borderTop,
        contentBottom: cr.bottom - paddingBottom - borderBottom,
        message: { left: mr.left, right: mr.right, top: mr.top, bottom: mr.bottom },
        empty: { left: er.left, right: er.right, top: er.top, bottom: er.bottom },
      };
    },
    { cardSelector, messageSelector }
  );
  ctx.assert.ok(metrics, label + ' empty message and container exist');
  const msgCenterX = (metrics.message.left + metrics.message.right) / 2;
  const emptyCenterX = (metrics.empty.left + metrics.empty.right) / 2;
  const msgCenterY = (metrics.message.top + metrics.message.bottom) / 2;
  const emptyCenterY = (metrics.empty.top + metrics.empty.bottom) / 2;
  ctx.assert.ok(
    metrics.message.right - metrics.message.left > 0 &&
      metrics.message.bottom - metrics.message.top > 0,
    label + ' message has a non-zero bounding box'
  );
  ctx.assert.ok(
    Math.abs(msgCenterX - emptyCenterX) <= 2,
    label + ' message is horizontally centered (delta ' + Math.abs(msgCenterX - emptyCenterX) + 'px)'
  );
  ctx.assert.ok(
    Math.abs(msgCenterY - emptyCenterY) <= 2,
    label + ' message is vertically centered (delta ' + Math.abs(msgCenterY - emptyCenterY) + 'px)'
  );
  ctx.assert.ok(
    metrics.message.left >= metrics.card.left - 1 &&
      metrics.message.right <= metrics.card.right + 1 &&
      metrics.message.top >= metrics.card.top - 1 &&
      metrics.message.bottom <= metrics.card.bottom + 1,
    label + ' message is inside the card'
  );
  ctx.assert.ok(
    metrics.empty.top >= metrics.contentTop - 0.5,
    label + ' empty box starts inside the card content box (' + metrics.empty.top + ' vs ' + metrics.contentTop + ')'
  );
  ctx.assert.ok(
    metrics.empty.bottom <= metrics.contentBottom + 0.5,
    label +
      ' empty box does not overflow the card content box (' +
      metrics.empty.bottom +
      ' > ' +
      metrics.contentBottom +
      ')'
  );
}

/**
 * @param {any} ctx
 * @param {string} firstSelector
 * @param {string} secondSelector
 * @param {string} label
 */
async function assertEqualCardHeights(ctx, firstSelector, secondSelector, label) {
  const { page } = ctx.state;
  const heights = await page.evaluate(
    ({ firstSelector, secondSelector }) => {
      const first = document.querySelector(firstSelector);
      const second = document.querySelector(secondSelector);
      if (!first || !second) return null;
      return {
        first: first.getBoundingClientRect().height,
        second: second.getBoundingClientRect().height,
      };
    },
    { firstSelector, secondSelector }
  );
  ctx.assert.ok(heights, label + ' sibling cards exist');
  ctx.assert.ok(
    Math.abs(heights.first - heights.second) <= 2,
    label +
      ' sibling cards have equal heights (' +
      heights.first.toFixed(1) +
      ' vs ' +
      heights.second.toFixed(1) +
      ')'
  );
}

export default {
  id: 'report-empty-series',
  title: 'Empty report series render centered messages with equal-height sibling cards and no charts',

  /** @param {any} ctx */
  async run(ctx) {
    const { assert, state } = ctx;
    const { page, db } = state;

    await ctx.seedSession();
    const groceries = await ctx.seedTag(db, 'groceries');
    const marchExpense = await ctx.seedTransaction(db, {
      occurredOn: '2026-03-05',
      title: 'Supermarket run',
      amountMinor: -4210,
    });
    await ctx.seedTransaction(db, {
      occurredOn: '2026-03-12',
      title: 'Cafe stop',
      amountMinor: -1250,
    });
    const octoberExpense = await ctx.seedTransaction(db, {
      occurredOn: '2026-10-02',
      title: 'Autumn bill',
      amountMinor: -5000,
    });
    await ctx.assignTag(db, marchExpense, groceries, 'manual');
    await ctx.assignTag(db, octoberExpense, groceries, 'manual');

    await ctx.open('#/reports/2026');
    await ctx.waitFor(page.locator('#report-context'), 'yearly report context', { timeout: 15000 });
    await ctx.waitFor(page.locator('#monthly-bar'), 'initial yearly bar chart', { timeout: 15000 });
    await ctx.waitFor(page.locator('#tag-doughnut'), 'initial yearly tag doughnut', { timeout: 15000 });

    await page.locator('#monthly-spending-card #series-toggle [data-series="income"]').click();
    await page.locator('#by-tag-card #tag-series-toggle [data-tag-series="income"]').click();
    await ctx.waitFor(page.locator('#monthly-series-empty'), 'yearly monthly empty message', {
      timeout: 10000,
    });
    await ctx.waitFor(page.locator('#tag-series-empty'), 'yearly tag empty message', {
      timeout: 10000,
    });

    const yearlyTexts = await page.evaluate(() => ({
      monthly: (document.querySelector('#monthly-series-empty') || {}).textContent || '',
      tag: (document.querySelector('#tag-series-empty') || {}).textContent || '',
    }));
    assert.equal(yearlyTexts.monthly.trim(), 'No income in 2026.');
    assert.equal(yearlyTexts.tag.trim(), 'No income in 2026.');

    const yearlyDom = await page.evaluate(() => ({
      monthlyCanvas: !!document.querySelector('#monthly-spending-card #monthly-bar'),
      monthlyCanvasCount: document.querySelectorAll('#monthly-spending-card canvas').length,
      tagDoughnut: !!document.querySelector('#by-tag-card #tag-doughnut'),
      tagCanvasCount: document.querySelectorAll('#by-tag-card canvas').length,
      tagTotal: !!document.querySelector('#by-tag-card #tag-total'),
      tagLegend: !!document.querySelector('#by-tag-card #tag-legend'),
      monthlyRole: document.querySelector('#monthly-spending-card .report-chart').getAttribute('role'),
      monthlyLabel: document
        .querySelector('#monthly-spending-card .report-chart')
        .getAttribute('aria-label'),
    }));
    assert.ok(!yearlyDom.monthlyCanvas, 'yearly monthly spending has no #monthly-bar canvas');
    assert.equal(yearlyDom.monthlyCanvasCount, 0, 'yearly monthly spending card has no canvas');
    assert.ok(!yearlyDom.tagDoughnut, 'yearly by tag card has no #tag-doughnut canvas');
    assert.equal(yearlyDom.tagCanvasCount, 0, 'yearly by tag card has no canvas');
    assert.ok(!yearlyDom.tagTotal, 'yearly by tag card has no #tag-total');
    assert.ok(!yearlyDom.tagLegend, 'yearly by tag card has no #tag-legend');
    assert.equal(yearlyDom.monthlyRole, null, 'empty monthly spending wrapper has no role');
    assert.equal(yearlyDom.monthlyLabel, null, 'empty monthly spending wrapper has no aria-label');

    await assertCenteredMessage(
      ctx,
      '#monthly-spending-card',
      '#monthly-series-empty',
      'yearly monthly spending'
    );
    await assertCenteredMessage(ctx, '#by-tag-card', '#tag-series-empty', 'yearly by tag');
    await assertEqualCardHeights(
      ctx,
      '#monthly-spending-card',
      '#by-tag-card',
      'yearly report'
    );
    await ctx.screenshot('yearly-empty');

    await ctx.open('#/reports/2026/03');
    await ctx.waitFor(page.locator('#report-context'), 'monthly report context', { timeout: 15000 });
    // The same-view hash update preserves the selected series from the yearly
    // view, so switch both monthly cards back to Expenses first.
    await page
      .locator('#monthly-daily-card #daily-series-toggle [data-daily-series="expense"]')
      .click();
    await page
      .locator('#monthly-by-tag-card #tag-series-toggle [data-tag-series="expense"]')
      .click();
    await ctx.waitFor(page.locator('#daily-line'), 'initial monthly line chart', { timeout: 15000 });
    await ctx.waitFor(page.locator('#tag-doughnut'), 'initial monthly tag doughnut', {
      timeout: 15000,
    });

    await page
      .locator('#monthly-daily-card #daily-series-toggle [data-daily-series="income"]')
      .click();
    await page
      .locator('#monthly-by-tag-card #tag-series-toggle [data-tag-series="income"]')
      .click();
    await ctx.waitFor(page.locator('#daily-series-empty'), 'monthly daily empty message', {
      timeout: 10000,
    });
    await ctx.waitFor(page.locator('#tag-series-empty'), 'monthly tag empty message', {
      timeout: 10000,
    });

    const monthlyTexts = await page.evaluate(() => ({
      daily: (document.querySelector('#daily-series-empty') || {}).textContent || '',
      tag: (document.querySelector('#tag-series-empty') || {}).textContent || '',
    }));
    assert.equal(monthlyTexts.daily.trim(), 'No income in March 2026.');
    assert.equal(monthlyTexts.tag.trim(), 'No income in March 2026.');

    const monthlyDom = await page.evaluate(() => ({
      dailyLine: !!document.querySelector('#monthly-daily-card #daily-line'),
      dailyCanvasCount: document.querySelectorAll('#monthly-daily-card canvas').length,
      tagDoughnut: !!document.querySelector('#monthly-by-tag-card #tag-doughnut'),
      tagCanvasCount: document.querySelectorAll('#monthly-by-tag-card canvas').length,
      tagTotal: !!document.querySelector('#monthly-by-tag-card #tag-total'),
      tagLegend: !!document.querySelector('#monthly-by-tag-card #tag-legend'),
      dailyRole: document.querySelector('#monthly-daily-card .report-chart').getAttribute('role'),
      dailyLabel: document
        .querySelector('#monthly-daily-card .report-chart')
        .getAttribute('aria-label'),
    }));
    assert.ok(!monthlyDom.dailyLine, 'monthly daily spending has no #daily-line canvas');
    assert.equal(monthlyDom.dailyCanvasCount, 0, 'monthly daily spending card has no canvas');
    assert.ok(!monthlyDom.tagDoughnut, 'monthly by tag card has no #tag-doughnut canvas');
    assert.equal(monthlyDom.tagCanvasCount, 0, 'monthly by tag card has no canvas');
    assert.ok(!monthlyDom.tagTotal, 'monthly by tag card has no #tag-total');
    assert.ok(!monthlyDom.tagLegend, 'monthly by tag card has no #tag-legend');
    assert.equal(monthlyDom.dailyRole, null, 'empty daily spending wrapper has no role');
    assert.equal(monthlyDom.dailyLabel, null, 'empty daily spending wrapper has no aria-label');

    await assertCenteredMessage(
      ctx,
      '#monthly-daily-card',
      '#daily-series-empty',
      'monthly daily spending'
    );
    await assertCenteredMessage(ctx, '#monthly-by-tag-card', '#tag-series-empty', 'monthly by tag');
    await assertEqualCardHeights(
      ctx,
      '#monthly-daily-card',
      '#monthly-by-tag-card',
      'monthly report'
    );
    await ctx.screenshot('monthly-empty');
  },
};
