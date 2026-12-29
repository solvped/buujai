/**
 * E2E scenario `bulk-tags-mobile` (037): at a 390x844 phone viewport the
 * transactions toolbar bulk buttons stay visible and 44px tall, the bulk tags
 * modal fills the screen with a scrollable body, and Save is reachable.
 */
export default {
  id: 'bulk-tags-mobile',
  title: 'Bulk tags modal layout on a phone viewport',

  /** @param {any} ctx */
  async run(ctx) {
    const { assert, state } = ctx;
    const { page, db } = state;

    await page.setViewportSize({ width: 390, height: 844 });
    await ctx.seedSession();

    const tags = [];
    for (let i = 1; i <= 20; i++) {
      const name = 'tag-' + String(i).padStart(2, '0');
      tags.push(await ctx.seedTag(db, name, i % 2 === 0 ? '#198754' : '#0d6efd'));
    }
    const firstTx = await ctx.seedTransaction(db, {
      occurredOn: '2026-03-01',
      title: 'Mobile one',
      amountMinor: -1234,
    });
    const secondTx = await ctx.seedTransaction(db, {
      occurredOn: '2026-03-02',
      title: 'Mobile two',
      amountMinor: -2345,
    });
    await ctx.assignTag(db, firstTx, tags[0], 'manual');
    await ctx.assignTag(db, firstTx, tags[1], 'manual');
    await ctx.assignTag(db, secondTx, tags[1], 'manual');

    await ctx.open('#/transactions');
    await ctx.waitFor(page.locator('tr[data-transaction-id="' + firstTx + '"]'), 'transactions list', {
      timeout: 15000,
    });
    await ctx.waitFor(page.locator('tr[data-transaction-id="' + secondTx + '"]'), 'second transaction row', {
      timeout: 15000,
    });
    // A newer release opens the What's new modal on first sign-in; close it so
    // it does not intercept toolbar clicks.
    const whatsNew = page.locator('#whats-new-modal');
    try {
      await whatsNew.waitFor({ state: 'visible', timeout: 1500 });
    } catch {
      /* no release popup */
    }
    if (await whatsNew.isVisible()) {
      await page.locator('#whats-new-close').click();
      await ctx.waitFor(() => document.querySelector('#whats-new-modal') === null, 'whats new modal closed', {
        timeout: 5000,
      });
    }

    const pageMetricsBefore = await page.evaluate(() => ({
      scrollWidth: document.documentElement.scrollWidth,
      innerWidth: window.innerWidth,
    }));
    assert.ok(
      pageMetricsBefore.scrollWidth <= pageMetricsBefore.innerWidth,
      'transactions page has no horizontal overflow at 390px (' +
        pageMetricsBefore.scrollWidth +
        ' vs ' +
        pageMetricsBefore.innerWidth +
        ')'
    );

    // Checkboxes are hidden on stacked cards at phone widths; tapping the row
    // content toggles selection.
    await page.locator('tr[data-transaction-id="' + firstTx + '"] .app-cell-title').click();
    await page.locator('tr[data-transaction-id="' + secondTx + '"] .app-cell-title').click();
    await ctx.waitFor(
      () => {
        const button = document.querySelector('#bulk-tag-button');
        return !!button && !button.disabled;
      },
      'bulk tag button enabled after selecting rows',
      { timeout: 5000 }
    );

    const toolbarMetrics = await page.evaluate(() => {
      function measure(selector) {
        const el = document.querySelector(selector);
        if (!el) return null;
        const rect = el.getBoundingClientRect();
        const style = getComputedStyle(el);
        return {
          visible: style.display !== 'none' && style.visibility !== 'hidden' && rect.width > 0 && rect.height > 0,
          left: rect.left,
          right: rect.right,
          top: rect.top,
          bottom: rect.bottom,
          height: rect.height,
          width: rect.width,
        };
      }
      return {
        tag: measure('#bulk-tag-button'),
        del: measure('#bulk-delete-button'),
        innerWidth: window.innerWidth,
        innerHeight: window.innerHeight,
        scrollWidth: document.documentElement.scrollWidth,
      };
    });
    assert.ok(toolbarMetrics.tag && toolbarMetrics.tag.visible, '#bulk-tag-button is visible');
    assert.ok(toolbarMetrics.del && toolbarMetrics.del.visible, '#bulk-delete-button is visible');
    for (const [name, box] of [
      ['#bulk-tag-button', toolbarMetrics.tag],
      ['#bulk-delete-button', toolbarMetrics.del],
    ]) {
      assert.ok(box.left >= 0, name + ' is inside the left viewport edge');
      assert.ok(box.right <= toolbarMetrics.innerWidth + 0.5, name + ' is inside the right viewport edge');
      assert.ok(box.top >= 0, name + ' is below the top viewport edge');
      assert.ok(box.bottom <= toolbarMetrics.innerHeight + 0.5, name + ' is above the bottom viewport edge');
      assert.ok(box.height >= 44, name + ' is at least 44px tall (' + box.height + ')');
    }

    await page.locator('#bulk-tag-button').click();
    await ctx.waitFor(page.locator('#bulk-tags-modal'), 'bulk tags modal', { timeout: 10000 });
    await ctx.waitFor(page.locator('#bulk-tags-modal.show'), 'bulk tags modal shown', { timeout: 5000 });
    await page.waitForFunction(
      () => {
        const dialog = document.querySelector('#bulk-tags-modal .modal-dialog');
        if (!dialog) return false;
        const rect = dialog.getBoundingClientRect();
        return Math.abs(rect.top) <= 0.5 && Math.abs(rect.width - window.innerWidth) <= 1;
      },
      null,
      { timeout: 5000 }
    );
    await page.waitForTimeout(400);

    const modalMetrics = await page.evaluate(() => {
      const modal = document.querySelector('#bulk-tags-modal');
      const dialog = modal.querySelector('.modal-dialog');
      const content = modal.querySelector('.modal-content');
      const body = modal.querySelector('.modal-body');
      const save = modal.querySelector('#bulk-tags-save');
      const dialogRect = dialog.getBoundingClientRect();
      const contentRect = content.getBoundingClientRect();
      const bodyRect = body.getBoundingClientRect();
      const saveRect = save.getBoundingClientRect();
      const bodyStyle = getComputedStyle(body);
      const mixedBox = modal.querySelector('input[type="checkbox"][data-initial-state="mixed"]');
      const checkedBox = modal.querySelector('input[type="checkbox"][data-initial-state="all"]');
      function resolveToken(name) {
        const probe = document.createElement('span');
        probe.style.backgroundColor = 'var(' + name + ')';
        document.body.appendChild(probe);
        const color = getComputedStyle(probe).backgroundColor;
        probe.remove();
        return color;
      }
      return {
        innerWidth: window.innerWidth,
        innerHeight: window.innerHeight,
        scrollWidth: document.documentElement.scrollWidth,
        mixedBg: mixedBox ? getComputedStyle(mixedBox).backgroundColor : null,
        checkedBg: checkedBox ? getComputedStyle(checkedBox).backgroundColor : null,
        mixedBorder: mixedBox ? getComputedStyle(mixedBox).borderColor : null,
        accentSoft2: resolveToken('--buu-accent-soft-2'),
        accentStrong: resolveToken('--buu-accent-strong'),
        accent: resolveToken('--buu-accent'),
        dialog: {
          left: dialogRect.left,
          top: dialogRect.top,
          width: dialogRect.width,
          height: dialogRect.height,
        },
        content: {
          left: contentRect.left,
          top: contentRect.top,
          width: contentRect.width,
          height: contentRect.height,
        },
        body: {
          scrollHeight: body.scrollHeight,
          clientHeight: body.clientHeight,
          overflowY: bodyStyle.overflowY,
        },
        save: {
          left: saveRect.left,
          right: saveRect.right,
          top: saveRect.top,
          bottom: saveRect.bottom,
          height: saveRect.height,
          disabled: save.disabled,
        },
        tagCount: modal.querySelectorAll('li[data-tag-id]').length,
      };
    });
    assert.ok(
      modalMetrics.scrollWidth <= modalMetrics.innerWidth,
      'page has no horizontal overflow with the bulk modal open'
    );
    assert.ok(modalMetrics.tagCount >= 12, 'bulk modal lists at least 12 tags (' + modalMetrics.tagCount + ')');
    assert.ok(
      Math.abs(modalMetrics.dialog.width - modalMetrics.innerWidth) <= 1,
      'modal dialog spans the viewport width (' +
        modalMetrics.dialog.width +
        ' vs ' +
        modalMetrics.innerWidth +
        ')'
    );
    assert.ok(
      Math.abs(modalMetrics.dialog.top) <= 1,
      'modal dialog is flush with the top of the viewport (' + modalMetrics.dialog.top + ')'
    );
    assert.ok(
      modalMetrics.dialog.left <= 0.5,
      'modal dialog starts at the left edge (' + modalMetrics.dialog.left + ')'
    );
    assert.ok(
      modalMetrics.body.scrollHeight > modalMetrics.body.clientHeight,
      'modal body content is taller than the body (scrollable)'
    );
    assert.ok(
      modalMetrics.body.overflowY === 'auto' || modalMetrics.body.overflowY === 'scroll',
      '.modal-body is vertically scrollable (' + modalMetrics.body.overflowY + ')'
    );
    assert.ok(
      modalMetrics.save.left >= 0 && modalMetrics.save.right <= modalMetrics.innerWidth + 0.5,
      '#bulk-tags-save is reachable without horizontal scrolling'
    );
    assert.ok(
      modalMetrics.save.height >= 44,
      '#bulk-tags-save is at least 44px tall (' + modalMetrics.save.height + ')'
    );
    assert.ok(
      modalMetrics.mixedBg && modalMetrics.checkedBg,
      'mixed and checked tag checkboxes are present in the bulk modal'
    );
    assert.equal(
      modalMetrics.mixedBg,
      modalMetrics.accentSoft2,
      'mixed tag checkbox uses the tinted --buu-accent-soft-2 fill (' +
        modalMetrics.mixedBg +
        ' vs ' +
        modalMetrics.accentSoft2 +
        ')'
    );
    assert.equal(
      modalMetrics.checkedBg,
      modalMetrics.accent,
      'checked tag checkbox uses the solid --buu-accent fill'
    );
    assert.notEqual(
      modalMetrics.mixedBg,
      modalMetrics.checkedBg,
      'mixed tag checkbox is visually distinct from the solid checked checkbox'
    );
    assert.equal(
      modalMetrics.mixedBorder,
      modalMetrics.accentStrong,
      'mixed tag checkbox uses the --buu-accent-strong border (' +
        modalMetrics.mixedBorder +
        ' vs ' +
        modalMetrics.accentStrong +
        ')'
    );
    assert.notEqual(
      modalMetrics.mixedBg,
      'rgb(13, 110, 253)',
      'mixed tag checkbox is not Bootstrap blue'
    );

    await ctx.screenshot('bulk-tags-mobile');
  },
};
