/**
 * E2E scenario `mobile-layout` (036, refined by 038): real-browser checks for
 * the phone, narrow and compact tiers — icon-only bottom tab bar, compact grid
 * row cards, popup row action menus, row selection at all widths, month rows,
 * account-menu footer links, friendly session labels, full-width report
 * filters, chart heights/canvas pixels, full-screen modals, toast offset and
 * tier switches.
 */
const CSV_CONTENT = ['Date,Description,Amount', '2026-03-01,REWE Supermarket,-42.10', '2026-03-02,Cafe Central,-3.50', ''].join('\n');

export default {
  id: 'mobile-layout',
  title: 'Mobile and small-screen responsive tiers layout',

  /** @param {any} ctx */
  async run(ctx) {
    const { assert, state } = ctx;
    const { page, db } = state;

    async function gotoHash(hash, selector) {
      await page.evaluate((next) => {
        window.location.hash = next;
      }, hash);
      await ctx.waitFor(page.locator(selector).first(), 'route ' + hash + ' (' + selector + ')', {
        timeout: 15000,
      });
    }

    async function assertNoOverflow(label) {
      const metrics = await page.evaluate(() => ({
        scrollWidth: document.documentElement.scrollWidth,
        innerWidth: window.innerWidth,
      }));
      assert.ok(
        metrics.scrollWidth <= metrics.innerWidth,
        label +
          ': no page-level horizontal overflow (scrollWidth ' +
          metrics.scrollWidth +
          ' <= innerWidth ' +
          metrics.innerWidth +
          ')'
      );
    }

    async function dismissWhatsNew(timeout) {
      const modal = page.locator('#whats-new-modal');
      try {
        await modal.waitFor({ state: 'visible', timeout: timeout || 5000 });
      } catch {
        return;
      }
      const close = modal.locator('#whats-new-close');
      if ((await close.count()) > 0) await close.click();
      else await modal.locator('.btn-close').click();
      await ctx.waitFor(() => !document.querySelector('#whats-new-modal'), 'whats new closed', {
        timeout: 5000,
      });
    }

    async function checkStackedRow(route, rowSelector) {
      await gotoHash(route, rowSelector);
      const info = await page.evaluate((sel) => {
        const row = document.querySelector(sel);
        if (!row) return null;
        const table = row.closest('table');
        const firstCell = row.querySelector('td');
        return {
          rowDisplay: getComputedStyle(row).display,
          theadDisplay:
            table && table.querySelector('thead')
              ? getComputedStyle(table.querySelector('thead')).display
              : null,
          pseudoContent:
            firstCell && typeof getComputedStyle(firstCell, '::before').content === 'string'
              ? getComputedStyle(firstCell, '::before').content
              : null,
          stack: table ? table.classList.contains('app-stack-table') : false,
        };
      }, rowSelector);
      assert.ok(info, route + ': row exists');
      assert.ok(info.stack, route + ': row table has app-stack-table');
      assert.equal(info.rowDisplay, 'grid', route + ': row is a grid card');
      assert.equal(info.theadDisplay, 'none', route + ': thead is hidden');
      assert.ok(
        info.pseudoContent === null ||
          info.pseudoContent === '' ||
          info.pseudoContent === 'none' ||
          info.pseudoContent === 'normal',
        route + ': td::before label pseudo-element is not rendered (' + info.pseudoContent + ')'
      );

      const row = page.locator(rowSelector).first();
      const toggle = row.locator('.app-row-menu-toggle');
      assert.ok(await toggle.isVisible(), route + ': row menu toggle is visible');
      const toggleBox = await toggle.boundingBox();
      assert.ok(
        toggleBox && toggleBox.width >= 43.5 && toggleBox.height >= 43.5,
        route +
          ': row menu toggle is at least 44x44 (' +
          (toggleBox ? toggleBox.width + 'x' + toggleBox.height : 'missing') +
          ')'
      );
      const heightBefore = (await row.boundingBox()).height;
      await toggle.click();
      const list = row.locator('.app-row-menu-list.show');
      await ctx.waitFor(list, route + ': row menu popup opens', { timeout: 5000 });
      assert.ok(await list.isVisible(), route + ': row menu list is visible');

      const popup = await page.evaluate((sel) => {
        const rowEl = document.querySelector(sel);
        const listEl = rowEl ? rowEl.querySelector('.app-row-menu-list.show') : null;
        if (!listEl) return null;
        const rect = listEl.getBoundingClientRect();
        const style = getComputedStyle(listEl);
        return {
          position: style.position,
          left: rect.left,
          top: rect.top,
          right: rect.right,
          bottom: rect.bottom,
          innerWidth: window.innerWidth,
          innerHeight: window.innerHeight,
        };
      }, rowSelector);
      assert.ok(popup, route + ': popup rendered');
      assert.equal(popup.position, 'absolute', route + ': popup is positioned absolute');
      assert.ok(
        popup.left >= -1 &&
          popup.top >= -1 &&
          popup.right <= popup.innerWidth + 1 &&
          popup.bottom <= popup.innerHeight + 1,
        route +
          ': popup stays inside the viewport (' +
          [popup.left, popup.top, popup.right, popup.bottom].join(',') +
          ')'
      );
      const heightAfter = (await row.boundingBox()).height;
      assert.ok(
        heightAfter <= heightBefore + 1,
        route +
          ': opening the popup does not increase row card height (' +
          heightAfter +
          ' <= ' +
          heightBefore +
          ')'
      );

      const items = await row.locator('.app-row-menu-list.show .btn-group .btn').all();
      assert.ok(items.length > 0, route + ': row menu has action items');
      for (const item of items) {
        const box = await item.boundingBox();
        assert.ok(
          box && box.height >= 43.5,
          route + ': row menu item is at least 44px tall (' + (box ? box.height : 'missing') + ')'
        );
      }
      await toggle.click();
      await ctx.waitFor(
        (selector) => !document.querySelector(selector + ' .app-row-menu-list.show'),
        route + ': row menu popup closes',
        { timeout: 5000, arg: rowSelector }
      );
    }

    async function accountMenuFooterInfo() {
      return page.evaluate(() => {
        const menu = document.querySelector('#app-topbar .dropdown-menu');
        const item = menu ? menu.querySelector('li.app-account-footer-item') : null;
        const links = document.querySelector('#nav-footer-links');
        const nav = document.querySelector('#app-nav');
        return {
          itemExists: !!item,
          linksInside: !!item && item.contains(links) && !!menu && menu.contains(links),
          itemLast: !!item && menu.lastElementChild === item,
          count: document.querySelectorAll('#nav-footer-links').length,
          navHasFooter: !!(nav && nav.querySelector('#nav-footer-links')),
          navHasFooterGroup: !!(nav && nav.querySelector('.app-footer-links')),
        };
      });
    }

    await page.setViewportSize({ width: 390, height: 844 });
    await ctx.seedSession();

    const tag = await ctx.seedTag(db, 'groceries');
    await ctx.seedRule(db, { tagId: tag, pattern: 'REWE' });
    const stamp = new Date().toISOString();
    await ctx.seedRecord(db, 'redaction_rule', {
      match: 'word',
      pattern: 'Secret',
      caseSensitive: false,
      flags: null,
      replacement: '***',
      position: 0,
      createdAt: stamp,
      updatedAt: stamp,
    });
    const marchTx = await ctx.seedTransaction(db, {
      occurredOn: '2026-03-05',
      title: 'March groceries',
      amountMinor: -4210,
    });
    const octTx = await ctx.seedTransaction(db, {
      occurredOn: '2026-10-05',
      title: 'October groceries',
      amountMinor: -8900,
    });
    await ctx.seedTransaction(db, {
      occurredOn: '2026-11-12',
      title: 'November bill',
      amountMinor: -15000,
    });
    const decTx = await ctx.seedTransaction(db, {
      occurredOn: '2026-12-05',
      title: 'December income',
      amountMinor: 500000,
    });
    await ctx.assignTag(db, marchTx, tag, 'manual');
    await ctx.assignTag(db, octTx, tag, 'manual');
    await ctx.assignTag(db, decTx, tag, 'manual');

    // --- Phase 1: phone shell geometry and route overflow checks -----------
    await ctx.open('#/reports/2026');
    await ctx.waitFor(page.locator('#months-card table.app-month-rows-table'), 'phone months rows', {
      timeout: 20000,
    });
    await dismissWhatsNew(5000);
    await ctx.waitFor(page.locator('#app-nav'), 'app nav', { timeout: 15000 });

    const bottomBar = await page.evaluate(() => {
      const nav = document.querySelector('#app-nav');
      const rect = nav.getBoundingClientRect();
      const style = getComputedStyle(nav);
      const shellStyle = getComputedStyle(document.querySelector('#app-shell'));
      const labels = Array.from(nav.querySelectorAll('.app-nav-label')).map((label) => {
        const lr = label.getBoundingClientRect();
        const ls = getComputedStyle(label);
        return {
          text: label.textContent.trim(),
          display: ls.display,
          width: lr.width,
          height: lr.height,
        };
      });
      const links = Array.from(nav.querySelectorAll('.app-nav-link')).map((link) => ({
        ariaLabel: link.getAttribute('aria-label'),
        title: link.getAttribute('title'),
        current: link.getAttribute('aria-current'),
      }));
      return {
        position: style.position,
        top: rect.top,
        bottom: rect.bottom,
        left: rect.left,
        right: rect.right,
        height: rect.height,
        innerWidth: window.innerWidth,
        innerHeight: window.innerHeight,
        shellPaddingBottom: parseFloat(shellStyle.paddingBottom),
        labels: labels,
        links: links,
      };
    });
    assert.equal(bottomBar.position, 'fixed', 'bottom bar is fixed');
    assert.ok(bottomBar.bottom <= bottomBar.innerHeight + 1, 'bottom bar sits at the viewport bottom');
    assert.ok(bottomBar.bottom >= bottomBar.innerHeight - 1, 'bottom bar reaches the viewport bottom');
    assert.ok(bottomBar.left <= 1 && bottomBar.right >= bottomBar.innerWidth - 1, 'bottom bar spans the viewport width');
    assert.ok(bottomBar.height >= 43.5, 'bottom bar has a usable height');
    assert.ok(
      bottomBar.shellPaddingBottom >= bottomBar.height,
      'app shell bottom padding clears the bottom bar (' +
        bottomBar.shellPaddingBottom +
        ' >= ' +
        bottomBar.height +
        ')'
    );
    assert.deepEqual(
      bottomBar.links.map((link) => link.ariaLabel),
      ['Overview', 'Transactions', 'Import', 'Tags', 'Rules', 'Redaction'],
      'six bottom bar links keep their aria-labels'
    );
    assert.deepEqual(
      bottomBar.links.map((link) => link.title),
      ['Overview', 'Transactions', 'Import', 'Tags', 'Rules', 'Redaction'],
      'six bottom bar links keep their titles'
    );
    assert.deepEqual(
      bottomBar.labels.map((label) => label.text),
      ['Overview', 'Transactions', 'Import', 'Tags', 'Rules', 'Redaction'],
      'all six nav labels remain in the DOM'
    );
    for (const label of bottomBar.labels) {
      assert.ok(
        label.display === 'none' || label.width <= 0.5 || label.height <= 0.5,
        'bottom bar label ' + label.text + ' is hidden on phones (display ' + label.display + ')'
      );
    }

    const routes = [
      ['#/reports/2026', '#report-context'],
      ['#/reports/2026/3', '#monthly-transactions-card'],
      ['#/transactions', 'tr[data-transaction-id]'],
      ['#/tags', 'tr[data-tag-id]'],
      ['#/rules', 'tr[data-rule-id]'],
      ['#/redaction', 'tr[data-redaction-rule-id]'],
      ['#/settings', '#sessions-table tr[data-session-id]'],
    ];
    for (const [hash, selector] of routes) {
      await gotoHash(hash, selector);
      await assertNoOverflow(hash);
    }

    // Import route with a seeded mapping/preview step; performed last because
    // an uncommitted staged batch prompts on route leave.
    await gotoHash('#/import', '#drop-zone');
    await page.setInputFiles('#file-input', {
      name: 'statement.csv',
      mimeType: 'text/csv',
      buffer: Buffer.from(CSV_CONTENT),
    });
    await ctx.waitFor(page.locator('#commit-button'), 'import preview ready', { timeout: 15000 });
    await ctx.waitFor(page.locator('#import-step .preview-table'), 'import preview table', {
      timeout: 15000,
    });
    await assertNoOverflow('#/import');
    // Reload to discard the in-memory staged import before continuing.
    await page.reload({ waitUntil: 'load' });
    await ctx.waitFor(page.locator('#drop-zone'), 'reloaded import file step', { timeout: 15000 });
    await dismissWhatsNew(1000);
    await gotoHash('#/reports/2026', '#months-card table.app-month-rows-table');

    // --- Phase 2: grid cards, popup row menus and phone month rows --------
    await checkStackedRow('#/transactions', 'tr[data-transaction-id]');
    await assertNoOverflow('#/transactions');
    await ctx.screenshot('transactions-390');
    await checkStackedRow('#/tags', 'tr[data-tag-id]');
    await checkStackedRow('#/rules', 'tr[data-rule-id]');

    await gotoHash('#/reports/2026', '#months-card table.app-month-rows-table');
    const monthsInfo = await page.evaluate(() => {
      const table = document.querySelector('#months-card table.app-month-rows-table');
      const headerCells = table
        ? Array.from(table.querySelectorAll('thead th'), (th) => th.textContent.trim())
        : [];
      const rows = document.querySelectorAll('#months-card tr[data-month-row]');
      const firstRow = rows[0]
        ? {
            th: rows[0].querySelectorAll('th').length,
            td: rows[0].querySelectorAll('td').length,
          }
        : null;
      const wrapper = document.querySelector('#months-card .table-responsive');
      return {
        hasRowsTable: !!table,
        headerCells: headerCells,
        rowCount: rows.length,
        firstRow: firstRow,
        hasDesktopTable: !!document.querySelector('#months-card table.app-month-table'),
        scrollWidth: wrapper ? wrapper.scrollWidth : null,
        clientWidth: wrapper ? wrapper.clientWidth : null,
      };
    });
    assert.ok(monthsInfo.hasRowsTable, 'phone months card renders table.app-month-rows-table');
    assert.deepEqual(
      monthsInfo.headerCells,
      ['Month', 'Expenses', 'Income', 'Net'],
      'phone months table has four columns'
    );
    assert.equal(monthsInfo.rowCount, 12, 'phone months table has 12 month rows');
    assert.deepEqual(monthsInfo.firstRow, { th: 1, td: 3 }, 'month rows have month th and three td cells');
    assert.ok(!monthsInfo.hasDesktopTable, 'phone months card has no transposed table');
    assert.ok(
      monthsInfo.scrollWidth <= monthsInfo.clientWidth,
      'months card scrolls without horizontal overflow (' +
        monthsInfo.scrollWidth +
        ' <= ' +
        monthsInfo.clientWidth +
        ')'
    );

    // --- Phase 3: transaction row selection on phone and desktop -----------
    await gotoHash('#/transactions', 'tr[data-transaction-id]');
    const phoneSelect = await page.evaluate(() => {
      const row = document.querySelector('#app table tbody tr[data-transaction-id]');
      const cell = row.querySelector('td.app-col-select');
      const checkbox = cell.querySelector('input[type="checkbox"]');
      return {
        cellDisplay: cell ? getComputedStyle(cell).display : null,
        checkboxExists: !!checkbox,
        checkboxWidth: checkbox ? checkbox.getBoundingClientRect().width : 0,
      };
    });
    assert.equal(phoneSelect.cellDisplay, 'none', 'phone checkbox cell is hidden');
    assert.ok(phoneSelect.checkboxExists, 'phone checkbox input still exists in td.app-col-select');
    const phoneRow = page.locator('#app table tbody tr[data-transaction-id]').first();
    await phoneRow.locator('.app-cell-title').click();
    await ctx.waitFor(
      () => {
        const row = document.querySelector('#app table tbody tr[data-transaction-id]');
        const button = document.querySelector('#bulk-delete-button');
        return (
          row &&
          row.classList.contains('app-row-selected') &&
          button &&
          !button.disabled &&
          (button.textContent || '').includes('(1)')
        );
      },
      'phone row click selects the transaction',
      { timeout: 5000 }
    );
    await phoneRow.locator('.app-cell-title').click();
    await ctx.waitFor(
      () => {
        const row = document.querySelector('#app table tbody tr[data-transaction-id]');
        const button = document.querySelector('#bulk-delete-button');
        return row && !row.classList.contains('app-row-selected') && button && button.disabled;
      },
      'phone row second click deselects the transaction',
      { timeout: 5000 }
    );

    await page.setViewportSize({ width: 1280, height: 800 });
    await page.waitForTimeout(150);
    const desktopSelect = await page.evaluate(() => {
      const row = document.querySelector('#app table tbody tr[data-transaction-id]');
      const cell = row.querySelector('td.app-col-select');
      const checkbox = cell.querySelector('input[type="checkbox"]');
      const rect = checkbox.getBoundingClientRect();
      return {
        cellDisplay: getComputedStyle(cell).display,
        checkboxVisible: rect.width > 0 && rect.height > 0 && getComputedStyle(checkbox).display !== 'none',
      };
    });
    assert.notEqual(desktopSelect.cellDisplay, 'none', 'desktop checkbox cell is visible');
    assert.ok(desktopSelect.checkboxVisible, 'desktop checkbox is visible');
    await page.locator('#app table tbody tr[data-transaction-id] .app-cell-title').first().click();
    await ctx.waitFor(
      () => {
        const row = document.querySelector('#app table tbody tr[data-transaction-id]');
        return row && row.classList.contains('app-row-selected');
      },
      'desktop row click selects the transaction',
      { timeout: 5000 }
    );

    // --- Phase 4: reports, filters, chart heights, modal, toast, footer ----
    await page.setViewportSize({ width: 390, height: 844 });
    await page.waitForTimeout(150);
    await gotoHash('#/reports/2026', '#months-card table.app-month-rows-table');
    await ctx.screenshot('yearly-390');
    await ctx.waitFor(page.locator('#monthly-bar'), 'monthly bar canvas', { timeout: 15000 });
    await ctx.waitFor(page.locator('#tag-doughnut'), 'tag doughnut canvas', { timeout: 15000 });
    const filterInfo = await page.evaluate(() => {
      const card = document.querySelector('.app-filter-card');
      const cardStyle = getComputedStyle(card);
      const innerWidth =
        card.getBoundingClientRect().width -
        parseFloat(cardStyle.paddingLeft) -
        parseFloat(cardStyle.paddingRight);
      const selectors = ['#report-year', '#report-month', '#filter-tags-toggle', '#clear-filters'];
      return {
        innerWidth: innerWidth,
        controls: selectors.map((selector) => {
          const el = document.querySelector(selector);
          return {
            selector: selector,
            width: el ? el.getBoundingClientRect().width : -1,
          };
        }),
      };
    });
    for (const control of filterInfo.controls) {
      assert.ok(
        Math.abs(control.width - filterInfo.innerWidth) <= 2,
        'filter control ' +
          control.selector +
          ' spans the card inner width (' +
          control.width +
          ' vs ' +
          filterInfo.innerWidth +
          ')'
      );
    }

    await ctx.waitFor(
      () => {
        const tall = document.querySelector('#monthly-spending-card .report-chart');
        const doughnut = document.querySelector('#tag-doughnut');
        const doughnutWrapper = doughnut ? doughnut.parentElement : null;
        const barCanvas = document.querySelector('#monthly-bar');
        if (!tall || !doughnutWrapper || !barCanvas || !doughnut) return false;
        return barCanvas.width > 0 && barCanvas.height > 0 && doughnut.width > 0 && doughnut.height > 0;
      },
      'charts rendered with canvas dimensions',
      { timeout: 15000 }
    );
    const chartInfo = await page.evaluate(() => {
      const tall = document.querySelector('#monthly-spending-card .report-chart');
      const doughnut = document.querySelector('#tag-doughnut');
      const doughnutWrapper = doughnut.parentElement;
      const tallStyle = getComputedStyle(tall);
      const doughnutStyle = getComputedStyle(doughnutWrapper);
      const tallRect = tall.getBoundingClientRect();
      const doughnutRect = doughnutWrapper.getBoundingClientRect();
      const barRect = document.querySelector('#monthly-bar').getBoundingClientRect();
      const doughnutCanvasRect = doughnut.getBoundingClientRect();
      const dpr = window.devicePixelRatio || 1;
      return {
        tallHeight: tallStyle.height,
        doughnutHeight: doughnutStyle.height,
        tallClass: tall.classList.contains('report-chart--tall'),
        doughnutClass: doughnutWrapper.classList.contains('report-chart--doughnut'),
        tallInlineHeight: tall.style.height || '',
        doughnutInlineHeight: doughnutWrapper.style.height || '',
        tallRectHeight: tallRect.height,
        doughnutRectHeight: doughnutRect.height,
        barCanvasHeight: document.querySelector('#monthly-bar').height,
        barRectHeight: barRect.height,
        doughnutCanvasHeight: doughnut.height,
        doughnutCanvasRectHeight: doughnutCanvasRect.height,
        dpr: dpr,
      };
    });
    assert.ok(chartInfo.tallClass, 'monthly spending wrapper has report-chart--tall');
    assert.ok(chartInfo.doughnutClass, 'tag doughnut wrapper has report-chart--doughnut');
    assert.equal(chartInfo.tallInlineHeight, '', 'monthly spending wrapper has no inline height');
    assert.equal(chartInfo.doughnutInlineHeight, '', 'tag doughnut wrapper has no inline height');
    assert.equal(chartInfo.tallHeight, '220px', 'monthly spending chart height is 220px on phones');
    assert.equal(chartInfo.doughnutHeight, '180px', 'tag doughnut height is 180px on phones');
    assert.ok(
      Math.abs(chartInfo.barRectHeight - chartInfo.tallRectHeight) <= 1,
      'monthly bar canvas matches its wrapper height (' +
        chartInfo.barRectHeight +
        ' vs ' +
        chartInfo.tallRectHeight +
        ')'
    );
    assert.ok(
      Math.abs(chartInfo.barCanvasHeight - chartInfo.tallRectHeight * chartInfo.dpr) <= 1,
      'monthly bar canvas pixel height matches the wrapper height'
    );
    assert.ok(
      Math.abs(chartInfo.doughnutCanvasRectHeight - chartInfo.doughnutRectHeight) <= 1,
      'doughnut canvas matches its wrapper height (' +
        chartInfo.doughnutCanvasRectHeight +
        ' vs ' +
        chartInfo.doughnutRectHeight +
        ')'
    );
    assert.ok(
      Math.abs(chartInfo.doughnutCanvasHeight - chartInfo.doughnutRectHeight * chartInfo.dpr) <= 1,
      'doughnut canvas pixel height matches the wrapper height'
    );

    // Full-screen New tag modal at phone width.
    await gotoHash('#/tags', 'tr[data-tag-id]');
    await page.click('#new-tag');
    await ctx.waitFor(page.locator('#tag-save'), 'new tag modal', { timeout: 10000 });
    await ctx.waitFor(
      () => {
        const dialog = document.querySelector('#tag-form');
        const modal = dialog ? dialog.closest('.modal') : null;
        const dialogBox = modal ? modal.querySelector('.modal-dialog') : null;
        if (!dialogBox) return false;
        const rect = dialogBox.getBoundingClientRect();
        return Math.abs(rect.width - window.innerWidth) <= 1.5 && Math.abs(rect.top) <= 1.5;
      },
      'new tag dialog fills the phone viewport',
      { timeout: 5000 }
    );
    const modalInfo = await page.evaluate(() => {
      const dialog = document.querySelector('#tag-form');
      const modal = dialog.closest('.modal');
      const dialogBox = modal.querySelector('.modal-dialog');
      const body = modal.querySelector('.modal-body');
      const rect = dialogBox.getBoundingClientRect();
      return {
        width: rect.width,
        height: rect.height,
        top: rect.top,
        innerWidth: window.innerWidth,
        innerHeight: window.innerHeight,
        classes: dialogBox.className,
        bodyOverflowY: getComputedStyle(body).overflowY,
        bodyOverflowX: getComputedStyle(body).overflowX,
      };
    });
    assert.ok(
      Math.abs(modalInfo.width - modalInfo.innerWidth) <= 1.5,
      'new tag modal width equals viewport width (' +
        modalInfo.width +
        ' vs ' +
        modalInfo.innerWidth +
        ')'
    );
    assert.ok(Math.abs(modalInfo.top) <= 1.5, 'new tag modal top is 0 (got ' + modalInfo.top + ')');
    assert.ok(
      modalInfo.classes.includes('modal-fullscreen-sm-down'),
      'new tag modal has modal-fullscreen-sm-down'
    );
    assert.ok(
      modalInfo.classes.includes('modal-dialog-scrollable'),
      'new tag modal has modal-dialog-scrollable'
    );
    assert.equal(modalInfo.bodyOverflowY, 'auto', 'modal body scrolls vertically');
    assert.ok(modalInfo.height >= modalInfo.innerHeight - 1, 'modal dialog fills the viewport height');
    await page.locator('.modal.show .btn-close').last().click();
    await ctx.waitFor(
      () => !document.querySelector('#tag-save'),
      'new tag modal closed',
      { timeout: 5000 }
    );

    // Toast sits above the phone bottom bar.
    await gotoHash('#/redaction', '#new-redaction-rule');
    await page.click('#new-redaction-rule');
    await ctx.waitFor(page.locator('#redaction-pattern'), 'redaction rule form', { timeout: 10000 });
    await page.fill('#redaction-pattern', 'Toast check');
    await page.click('#redaction-rule-save');
    await ctx.waitFor(page.locator('.toast.show .toast-body'), 'save toast', { timeout: 10000 });
    const toastInfo = await page.evaluate(() => {
      const container = document.querySelector('#toast-container');
      const toast = container.querySelector('.toast');
      const nav = document.querySelector('#app-nav').getBoundingClientRect();
      const containerRect = container.getBoundingClientRect();
      const toastRect = toast.getBoundingClientRect();
      return {
        bottomCss: parseFloat(getComputedStyle(container).bottom),
        containerBottom: containerRect.bottom,
        toastBottom: toastRect.bottom,
        navTop: nav.top,
        navHeight: nav.height,
        innerHeight: window.innerHeight,
      };
    });
    assert.ok(
      toastInfo.bottomCss >= toastInfo.navHeight - 1,
      'toast container bottom offset clears the bottom bar (' +
        toastInfo.bottomCss +
        ' >= ' +
        toastInfo.navHeight +
        ')'
    );
    assert.ok(
      toastInfo.containerBottom <= toastInfo.navTop + 1,
      'toast container sits above the bottom bar'
    );
    assert.ok(toastInfo.toastBottom <= toastInfo.navTop + 1, 'toast sits above the bottom bar');

    // Account menu footer links at 1280 (and no footer links in the nav).
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.waitForTimeout(150);
    await gotoHash('#/reports/2026', '#report-context');
    await page.click('#nav-user-menu');
    await ctx.waitFor(page.locator('#app-topbar .dropdown-menu.show'), 'account menu open', {
      timeout: 5000,
    });
    const accountFooter = await accountMenuFooterInfo();
    assert.ok(accountFooter.itemExists, 'account menu has the footer item');
    assert.ok(accountFooter.linksInside, '#nav-footer-links is inside the account dropdown');
    assert.ok(accountFooter.itemLast, 'footer item is the last account menu child');
    assert.equal(accountFooter.count, 1, 'exactly one #nav-footer-links exists');
    assert.ok(!accountFooter.navHasFooter, '#app-nav contains no footer links');
    assert.ok(!accountFooter.navHasFooterGroup, '#app-nav contains no footer group');
    for (const selector of ['#nav-whats-new', '#nav-about', '#nav-source-link']) {
      const box = await page.locator(selector).boundingBox();
      assert.ok(
        box && box.width >= 43.5 && box.height >= 43.5,
        selector + ' is at least 44x44 in the account menu (' + (box ? box.width + 'x' + box.height : 'missing') + ')'
      );
    }
    await page.keyboard.press('Escape');

    // --- Phase 5: tier switches at 576, 768 and 1280 -----------------------
    await gotoHash('#/transactions', 'tr[data-transaction-id]');
    await page.setViewportSize({ width: 576, height: 800 });
    await page.waitForTimeout(150);
    const narrowTier = await page.evaluate(() => {
      const nav = document.querySelector('#app-nav').getBoundingClientRect();
      const label = document.querySelector('#app-nav .app-nav-label');
      const row = document.querySelector('#app table tbody tr[data-transaction-id]');
      const table = row.closest('table');
      const thead = table.querySelector('thead');
      const btn = row.querySelector('.btn-group .btn');
      const toggle = row.querySelector('.app-row-menu-toggle');
      const labelSpan = btn.querySelector('.app-action-label');
      const icon = btn.querySelector('.app-action-icon');
      const footer = document.querySelector('#nav-footer-links');
      const btnRect = btn.getBoundingClientRect();
      const labelRect = labelSpan.getBoundingClientRect();
      return {
        navWidth: nav.width,
        labelDisplay: getComputedStyle(label).display,
        rowDisplay: getComputedStyle(row).display,
        theadDisplay: getComputedStyle(thead).display,
        btnWidth: btnRect.width,
        btnHeight: btnRect.height,
        toggleDisplay: getComputedStyle(toggle).display,
        labelWidth: labelRect.width,
        labelHeight: labelRect.height,
        labelPosition: getComputedStyle(labelSpan).position,
        iconDisplay: getComputedStyle(icon).display,
        iconWidth: icon.getBoundingClientRect().width,
        iconHeight: icon.getBoundingClientRect().height,
        navFooter: !!document.querySelector('#app-nav #nav-footer-links') || !!document.querySelector('#app-nav .app-footer-links'),
        footerParent: footer ? footer.parentElement.className : null,
      };
    });
    assert.ok(
      Math.abs(narrowTier.navWidth - 64) <= 1,
      '576px sidebar is the 64px rail (got ' + narrowTier.navWidth + ')'
    );
    assert.equal(narrowTier.labelDisplay, 'none', '576px rail hides nav labels');
    assert.equal(narrowTier.rowDisplay, 'grid', '576px tables are compact grid cards');
    assert.equal(narrowTier.theadDisplay, 'none', '576px table thead is hidden');
    assert.ok(
      narrowTier.btnWidth >= 43.5 && narrowTier.btnHeight >= 43.5,
      '576px row action buttons are at least 44x44 (' +
        narrowTier.btnWidth +
        'x' +
        narrowTier.btnHeight +
        ')'
    );
    assert.equal(narrowTier.toggleDisplay, 'none', '576px desktop row menu toggle is hidden');
    assert.ok(
      narrowTier.labelWidth <= 1 && narrowTier.labelHeight <= 1,
      '576px row action label text is visually hidden (' +
        narrowTier.labelWidth +
        'x' +
        narrowTier.labelHeight +
        ')'
    );
    assert.equal(narrowTier.labelPosition, 'absolute', '576px label is clipped/positioned away');
    assert.notEqual(narrowTier.iconDisplay, 'none', '576px row action icons are shown');
    assert.ok(narrowTier.iconWidth > 0 && narrowTier.iconHeight > 0, '576px row action icon has a visible size');
    assert.ok(!narrowTier.navFooter, '576px rail has no footer links');
    assert.ok(
      narrowTier.footerParent && narrowTier.footerParent.includes('app-account-footer-item'),
      '576px footer links live in the account menu item'
    );

    await page.setViewportSize({ width: 768, height: 900 });
    await page.waitForTimeout(150);
    const compactTier = await page.evaluate(() => {
      const row = document.querySelector('#app table tbody tr[data-transaction-id]');
      const table = row.closest('table');
      const thead = table.querySelector('thead');
      const btn = row.querySelector('.btn-group .btn');
      const toggle = row.querySelector('.app-row-menu-toggle');
      const labelSpan = btn.querySelector('.app-action-label');
      const icon = btn.querySelector('.app-action-icon');
      const btnRect = btn.getBoundingClientRect();
      const labelRect = labelSpan.getBoundingClientRect();
      const theadRect = thead.getBoundingClientRect();
      return {
        rowDisplay: getComputedStyle(row).display,
        theadDisplay: getComputedStyle(thead).display,
        theadHeight: theadRect.height,
        btnWidth: btnRect.width,
        btnHeight: btnRect.height,
        toggleDisplay: getComputedStyle(toggle).display,
        labelWidth: labelRect.width,
        labelHeight: labelRect.height,
        labelPosition: getComputedStyle(labelSpan).position,
        iconDisplay: getComputedStyle(icon).display,
        iconWidth: icon.getBoundingClientRect().width,
        iconHeight: icon.getBoundingClientRect().height,
        navFooter: !!document.querySelector('#app-nav #nav-footer-links') || !!document.querySelector('#app-nav .app-footer-links'),
      };
    });
    assert.equal(compactTier.rowDisplay, 'table-row', '768px table rows render as table rows');
    assert.notEqual(compactTier.theadDisplay, 'none', '768px table thead is visible');
    assert.ok(compactTier.theadHeight > 0, '768px table thead has height');
    assert.ok(
      compactTier.btnWidth >= 43.5 && compactTier.btnHeight >= 43.5,
      '768px row buttons are at least 44x44 (' + compactTier.btnWidth + 'x' + compactTier.btnHeight + ')'
    );
    assert.equal(compactTier.toggleDisplay, 'none', '768px desktop row menu toggle is hidden');
    assert.ok(
      compactTier.labelWidth <= 1 && compactTier.labelHeight <= 1,
      '768px row button labels are visually hidden'
    );
    assert.ok(
      compactTier.labelPosition === 'absolute' || compactTier.labelPosition === 'fixed',
      '768px row button label is out of flow'
    );
    assert.notEqual(compactTier.iconDisplay, 'none', '768px row action icons are shown');
    assert.ok(compactTier.iconWidth > 0 && compactTier.iconHeight > 0, '768px row action icon has a visible size');
    assert.ok(!compactTier.navFooter, '768px sidebar has no footer links');

    await page.setViewportSize({ width: 1280, height: 800 });
    await page.waitForTimeout(150);
    const desktopTier = await page.evaluate(() => {
      const row = document.querySelector('#app table tbody tr[data-transaction-id]');
      const table = row.closest('table');
      const thead = table.querySelector('thead');
      const btn = row.querySelector('.btn-group .btn');
      const toggle = row.querySelector('.app-row-menu-toggle');
      const labelSpan = btn.querySelector('.app-action-label');
      const icon = btn.querySelector('.app-action-icon');
      const labelRect = labelSpan.getBoundingClientRect();
      const theadRect = thead.getBoundingClientRect();
      return {
        rowDisplay: getComputedStyle(row).display,
        theadDisplay: getComputedStyle(thead).display,
        theadHeight: theadRect.height,
        toggleDisplay: getComputedStyle(toggle).display,
        labelWidth: labelRect.width,
        labelHeight: labelRect.height,
        labelPosition: getComputedStyle(labelSpan).position,
        labelDisplay: getComputedStyle(labelSpan).display,
        labelText: labelSpan.textContent.trim(),
        iconDisplay: getComputedStyle(icon).display,
        navFooter: !!document.querySelector('#app-nav #nav-footer-links') || !!document.querySelector('#app-nav .app-footer-links'),
      };
    });
    assert.equal(desktopTier.rowDisplay, 'table-row', '1280px table rows render as table rows');
    assert.notEqual(desktopTier.theadDisplay, 'none', '1280px table thead is visible');
    assert.ok(desktopTier.theadHeight > 0, '1280px table thead has height');
    assert.equal(desktopTier.toggleDisplay, 'none', '1280px desktop row menu toggle is hidden');
    assert.ok(
      desktopTier.labelWidth > 8 && desktopTier.labelHeight > 4,
      '1280px row action labels are visible text (' + desktopTier.labelWidth + 'x' + desktopTier.labelHeight + ')'
    );
    assert.notEqual(desktopTier.labelPosition, 'absolute', '1280px row action label is in normal flow');
    assert.notEqual(desktopTier.labelDisplay, 'none', '1280px row action label display is visible');
    assert.equal(desktopTier.labelText, 'Edit', '1280px row action label text is Edit');
    assert.equal(desktopTier.iconDisplay, 'none', '1280px row action icons are hidden');
    assert.ok(!desktopTier.navFooter, '1280px sidebar has no footer links');
  },
};
