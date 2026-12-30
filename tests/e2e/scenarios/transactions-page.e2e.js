/**
 * E2E scenario `transactions-page` (050): real-browser checks for the
 * Transactions filter card at desktop and phone widths, computed amount sign
 * colours in transaction/report totals/month tables, the red expense stat icon,
 * the phone full-screen add modal saving an encrypted transaction, and
 * type-anywhere search.
 */
export default {
  id: 'transactions-page',
  title: 'Transactions page filters, colours, add modal and type-anywhere search',

  /** @param {any} ctx */
  async run(ctx) {
    const { assert, state } = ctx;
    const { page, db } = state;

    await ctx.seedSession();
    const currentYear = new Date().getFullYear();
    const neg = await ctx.seedTransaction(db, {
      occurredOn: currentYear + '-03-05',
      title: 'Coffee Shop',
      amountMinor: -4210,
      comment: 'Morning coffee note',
    });
    const pos = await ctx.seedTransaction(db, {
      occurredOn: currentYear + '-03-04',
      title: 'Salary',
      amountMinor: 5000,
    });
    const zero = await ctx.seedTransaction(db, {
      occurredOn: currentYear + '-03-03',
      title: 'Zero item',
      amountMinor: 0,
    });
    await ctx.seedTransaction(db, {
      occurredOn: currentYear + '-03-02',
      title: 'Bus ticket',
      amountMinor: -350,
    });
    await ctx.seedTransaction(db, {
      occurredOn: currentYear + '-03-01',
      title: 'Rent',
      amountMinor: -100000,
    });

    async function assertNoOverflow(label) {
      const metrics = await page.evaluate(() => ({
        scrollWidth: document.documentElement.scrollWidth,
        innerWidth: window.innerWidth,
      }));
      assert.ok(
        metrics.scrollWidth <= metrics.innerWidth,
        label +
          ': no page-level horizontal overflow (' +
          metrics.scrollWidth +
          ' <= ' +
          metrics.innerWidth +
          ')'
      );
    }

    // --- Desktop: filter card, amount cells and totals/month colours ---------
    await page.setViewportSize({ width: 1280, height: 800 });
    await ctx.open('#/transactions');
    await ctx.waitFor(
      page.locator('tr[data-transaction-id="' + neg + '"]'),
      'seeded transaction row',
      { timeout: 15000 }
    );
    await assertNoOverflow('desktop transactions');

    const desktop = await page.evaluate(
      ({ negId, posId, zeroId }) => {
        function resolveClassColor(className) {
          const probe = document.createElement('span');
          probe.className = className;
          document.body.appendChild(probe);
          const color = getComputedStyle(probe).color;
          probe.remove();
          return color;
        }
        function resolveToken(varName, prop) {
          const probe = document.createElement('span');
          probe.style[prop] = 'var(' + varName + ')';
          document.body.appendChild(probe);
          const value = getComputedStyle(probe)[prop];
          probe.remove();
          return value;
        }
        function cell(id) {
          const row = document.querySelector('tr[data-transaction-id="' + id + '"]');
          return row ? row.querySelector('.app-cell-amount') : null;
        }
        const negCell = cell(negId);
        const posCell = cell(posId);
        const zeroCell = cell(zeroId);
        const ids = [
          'transactions-search',
          'transactions-filter-year',
          'transactions-filter-month',
          'transactions-filter-from',
          'transactions-filter-to',
          'transactions-filter-tags-toggle',
          'transactions-clear-filters',
          'transactions-count-pill',
          'export-csv-button',
          'add-transaction-button',
        ];
        return {
          controls: ids.map((id) => {
            const el = document.getElementById(id);
            if (!el) return { id, exists: false, visible: false };
            const rect = el.getBoundingClientRect();
            return {
              id,
              exists: true,
              visible: rect.width > 0 && rect.height > 0,
              inTools: !!el.closest('#transactions-tools-card'),
              inHeader: !!el.closest('.app-card-head .app-toolbar'),
            };
          }),
          contextText: (
            document.querySelector('#transactions-tools-card .app-filter-context') || {}
          ).textContent
            ? document
                .querySelector('#transactions-tools-card .app-filter-context')
                .textContent.trim()
            : '',
          countPill: (
            document.querySelector('#transactions-count-pill') || {}
          ).textContent
            ? document.querySelector('#transactions-count-pill').textContent.trim()
            : '',
          yearValue: (
            document.querySelector('#transactions-filter-year') || {}
          ).value,
          monthDisabled: !!document.querySelector('#transactions-filter-month').disabled,
          headerButtons: Array.from(
            document.querySelectorAll('.app-card-head .app-toolbar button')
          ).map((b) => b.id),
          toolsHasExport: !!document.querySelector('#transactions-tools-card #export-csv-button'),
          headerHasExport: !!document.querySelector(
            '.app-card-head .app-toolbar #export-csv-button'
          ),
          headerHasAdd: !!document.querySelector(
            '.app-card-head .app-toolbar #add-transaction-button'
          ),
          dangerColor: resolveClassColor('text-danger'),
          successColor: resolveClassColor('text-success'),
          negColor: negCell ? getComputedStyle(negCell).color : null,
          negClasses: negCell ? negCell.className : '',
          posColor: posCell ? getComputedStyle(posCell).color : null,
          posClasses: posCell ? posCell.className : '',
          zeroColor: zeroCell ? getComputedStyle(zeroCell).color : null,
          zeroClasses: zeroCell ? zeroCell.className : '',
          dangerToken: resolveToken('--buu-danger', 'color'),
          dangerSoft: resolveToken('--buu-danger-soft', 'backgroundColor'),
          successToken: resolveToken('--buu-success', 'color'),
          successSoft: resolveToken('--buu-success-soft', 'backgroundColor'),
        };
      },
      { negId: neg, posId: pos, zeroId: zero }
    );

    for (const control of desktop.controls) {
      assert.equal(control.exists, true, control.id + ' exists on Transactions');
      assert.equal(control.visible, true, control.id + ' is visible on desktop');
    }
    const toolsIds = new Set([
      'transactions-search',
      'transactions-filter-year',
      'transactions-filter-month',
      'transactions-filter-from',
      'transactions-filter-to',
      'transactions-filter-tags-toggle',
      'transactions-clear-filters',
      'transactions-count-pill',
    ]);
    for (const control of desktop.controls) {
      if (toolsIds.has(control.id)) {
        assert.equal(control.inTools, true, control.id + ' lives in #transactions-tools-card');
      }
    }
    const headerExport = desktop.controls.find((c) => c.id === 'export-csv-button');
    const headerAdd = desktop.controls.find((c) => c.id === 'add-transaction-button');
    assert.equal(headerExport.inTools, false, 'Export CSV is not in the filter card');
    assert.equal(headerExport.inHeader, true, 'Export CSV lives in the All transactions header');
    assert.equal(headerAdd.inHeader, true, 'New transaction lives in the All transactions header');
    assert.equal(desktop.toolsHasExport, false, 'filter card holds no export button');
    assert.equal(desktop.headerHasExport, true, 'All transactions header holds export');
    assert.equal(desktop.headerHasAdd, true, 'All transactions header holds New transaction');
    assert.equal(desktop.contextText, 'Filters', 'filter context line');
    assert.equal(desktop.yearValue, String(currentYear), 'Year defaults to current year');
    assert.equal(desktop.countPill, '5 transaction(s)', 'count pill shows current-year total');
    assert.equal(desktop.monthDisabled, false, 'Month is enabled with default current year');
    assert.deepEqual(
      desktop.headerButtons,
      ['bulk-tag-button', 'bulk-delete-button', 'export-csv-button', 'add-transaction-button'],
      'All transactions header order is bulk tag, bulk delete, export, add'
    );
    assert.notEqual(
      desktop.dangerColor,
      desktop.successColor,
      'text-danger and text-success compute to different colours'
    );
    assert.equal(
      desktop.negColor,
      desktop.dangerColor,
      'negative transaction amount uses the computed text-danger colour'
    );
    assert.equal(
      desktop.posColor,
      desktop.successColor,
      'positive transaction amount uses the computed text-success colour'
    );
    assert.ok(
      desktop.negClasses.includes('text-danger') && !desktop.negClasses.includes('text-success'),
      'negative amount cell carries text-danger only'
    );
    assert.ok(
      desktop.posClasses.includes('text-success') && !desktop.posClasses.includes('text-danger'),
      'positive amount cell carries text-success only'
    );
    assert.ok(
      !desktop.zeroClasses.includes('text-danger') &&
        !desktop.zeroClasses.includes('text-success'),
      'zero amount cell has no sign colour'
    );

    // Real Shift+mousedown/click across row text must not select text, while
    // ordinary mouse-drag text selection must still work.
    const displayedRowIds = await page.evaluate(() =>
      Array.from(document.querySelectorAll('tr[data-transaction-id]')).map((row) =>
        row.getAttribute('data-transaction-id')
      )
    );
    const anchorRow = displayedRowIds[0];
    const shiftRow = displayedRowIds[3];
    const anchorBox = await page
      .locator('tr[data-transaction-id="' + anchorRow + '"] .app-cell-title')
      .boundingBox();
    await page.mouse.click(anchorBox.x + 10, anchorBox.y + anchorBox.height / 2);
    const shiftBox = await page
      .locator('tr[data-transaction-id="' + shiftRow + '"] .app-cell-title')
      .boundingBox();
    await page.keyboard.down('Shift');
    await page.mouse.move(shiftBox.x + 10, shiftBox.y + shiftBox.height / 2);
    await page.mouse.down();
    await page.mouse.move(shiftBox.x + shiftBox.width - 10, shiftBox.y + shiftBox.height / 2, {
      steps: 4,
    });
    await page.mouse.up();
    await page.keyboard.up('Shift');
    await ctx.waitFor(
      (expected) => {
        const selected = Array.from(
          document.querySelectorAll('tr[data-transaction-id].app-row-selected')
        ).map((row) => row.getAttribute('data-transaction-id'));
        return (
          selected.length === expected.length &&
          selected.every((id, index) => id === expected[index])
        );
      },
      'Shift-click selects the inclusive row range',
      { timeout: 5000, arg: displayedRowIds.slice(0, 4) }
    );
    const shiftSelectionText = await page.evaluate(() => window.getSelection().toString());
    assert.equal(
      shiftSelectionText,
      '',
      'Shift+mousedown/click across row text leaves no browser text selection'
    );
    assert.ok(
      ((await page.locator('#bulk-delete-button').textContent()) || '').includes('(4)'),
      'bulk delete count shows the Shift range selection'
    );

    await page.evaluate(() => window.getSelection().removeAllRanges());
    const dragBox = await page
      .locator('tr[data-transaction-id="' + anchorRow + '"] .app-cell-title')
      .boundingBox();
    await page.mouse.move(dragBox.x + 2, dragBox.y + dragBox.height / 2);
    await page.mouse.down();
    await page.mouse.move(dragBox.x + dragBox.width - 2, dragBox.y + dragBox.height / 2, {
      steps: 6,
    });
    await page.mouse.up();
    const dragSelectionText = await page.evaluate(() => window.getSelection().toString());
    assert.ok(
      dragSelectionText.length > 0,
      'ordinary mouse drag still selects row text (got "' + dragSelectionText + '")'
    );
    await page.evaluate(() => window.getSelection().removeAllRanges());

    // Type-anywhere search replaces an old query, focuses and filters.
    await page.fill('#transactions-search', 'old');
    await ctx.waitFor(
      () => (document.querySelector('#transactions-search') || {}).value === 'old',
      'old search query set',
      { timeout: 5000 }
    );
    await page.evaluate(() => {
      const active = document.activeElement;
      if (active && typeof active.blur === 'function') active.blur();
    });
    await page.keyboard.press('z');
    await ctx.waitFor(
      () => {
        const input = document.querySelector('#transactions-search');
        return (
          document.activeElement === input &&
          input &&
          input.value === 'z'
        );
      },
      'type-anywhere focuses search with z',
      { timeout: 5000 }
    );
    await ctx.waitFor(
      (zeroId) => {
        const ids = Array.from(document.querySelectorAll('tr[data-transaction-id]')).map((row) =>
          row.getAttribute('data-transaction-id')
        );
        return ids.length === 1 && ids[0] === zeroId;
      },
      'type-anywhere filters list to Zero item',
      { timeout: 5000, arg: zero }
    );
    await page.keyboard.type('e');
    await ctx.waitFor(
      () => (document.querySelector('#transactions-search') || {}).value === 'ze',
      'further typing appends to the search',
      { timeout: 5000 }
    );

    // --- Desktop report totals and month table colours ----------------------
    await page.evaluate((year) => {
      window.location.hash = '#/reports/' + year;
    }, currentYear);
    await ctx.waitFor(page.locator('table.app-month-table'), 'yearly month table', {
      timeout: 15000,
    });
    await assertNoOverflow('desktop yearly report');

    const report = await page.evaluate(() => {
      function resolveClassColor(className) {
        const probe = document.createElement('span');
        probe.className = className;
        document.body.appendChild(probe);
        const color = getComputedStyle(probe).color;
        probe.remove();
        return color;
      }
      function resolveToken(varName, prop) {
        const probe = document.createElement('span');
        probe.style[prop] = 'var(' + varName + ')';
        document.body.appendChild(probe);
        const value = getComputedStyle(probe)[prop];
        probe.remove();
        return value;
      }
      function monthCell(metric, month) {
        return document.querySelector(
          'tr[data-metric="' + metric + '"] td[data-month="' + month + '"]'
        );
      }
      const expenseDisplay = document.querySelector(
        '.stat-card[data-stat="expense"] .display-6'
      );
      const incomeDisplay = document.querySelector(
        '.stat-card[data-stat="income"] .display-6'
      );
      const netDisplay = document.querySelector('.stat-card[data-stat="net"] .display-6');
      const expenseIcon = document.querySelector(
        '.stat-card[data-stat="expense"] .stat-icon--expense'
      );
      const incomeIcon = document.querySelector(
        '.stat-card[data-stat="income"] .stat-icon--income'
      );
      const expenseStyle = expenseIcon ? getComputedStyle(expenseIcon) : null;
      const incomeStyle = incomeIcon ? getComputedStyle(incomeIcon) : null;
      const marExpense = monthCell('expense', 3);
      const marIncome = monthCell('income', 3);
      const marNet = monthCell('net', 3);
      const febExpense = monthCell('expense', 2);
      const febNet = monthCell('net', 2);
      return {
        dangerColor: resolveClassColor('text-danger'),
        successColor: resolveClassColor('text-success'),
        dangerToken: resolveToken('--buu-danger', 'color'),
        dangerSoft: resolveToken('--buu-danger-soft', 'backgroundColor'),
        successToken: resolveToken('--buu-success', 'color'),
        successSoft: resolveToken('--buu-success-soft', 'backgroundColor'),
        expenseColor: expenseDisplay ? getComputedStyle(expenseDisplay).color : null,
        expenseClasses: expenseDisplay ? expenseDisplay.className : '',
        incomeColor: incomeDisplay ? getComputedStyle(incomeDisplay).color : null,
        incomeClasses: incomeDisplay ? incomeDisplay.className : '',
        netColor: netDisplay ? getComputedStyle(netDisplay).color : null,
        netClasses: netDisplay ? netDisplay.className : '',
        expenseIcon: expenseStyle
          ? { bg: expenseStyle.backgroundColor, color: expenseStyle.color }
          : null,
        incomeIcon: incomeStyle
          ? { bg: incomeStyle.backgroundColor, color: incomeStyle.color }
          : null,
        marExpenseColor: marExpense ? getComputedStyle(marExpense).color : null,
        marIncomeColor: marIncome ? getComputedStyle(marIncome).color : null,
        marNetColor: marNet ? getComputedStyle(marNet).color : null,
        febExpenseClasses: febExpense ? febExpense.className : '',
        febExpenseColor: febExpense ? getComputedStyle(febExpense).color : null,
        febNetClasses: febNet ? febNet.className : '',
        febNetColor: febNet ? getComputedStyle(febNet).color : null,
      };
    });

    assert.ok(
      report.expenseClasses.includes('text-danger') &&
        report.expenseColor === report.dangerColor,
      'Expenses total uses the computed text-danger colour'
    );
    assert.ok(
      report.incomeClasses.includes('text-success') &&
        report.incomeColor === report.successColor,
      'Income total uses the computed text-success colour'
    );
    assert.ok(
      report.netClasses.includes('text-danger') && report.netColor === report.dangerColor,
      'negative Net total uses the computed text-danger colour'
    );
    assert.ok(
      report.expenseIcon &&
        report.expenseIcon.bg === report.dangerSoft &&
        report.expenseIcon.color === report.dangerToken,
      'Expenses stat icon matches --buu-danger-soft / --buu-danger'
    );
    assert.ok(
      report.incomeIcon &&
        report.incomeIcon.bg === report.successSoft &&
        report.incomeIcon.color === report.successToken,
      'Income stat icon matches --buu-success-soft / --buu-success'
    );
    assert.notEqual(
      report.expenseIcon.bg,
      report.incomeIcon.bg,
      'expense icon background is the red opposite of income green'
    );
    assert.notEqual(
      report.expenseIcon.color,
      report.incomeIcon.color,
      'expense icon colour is the red opposite of income green'
    );
    assert.equal(
      report.marExpenseColor,
      report.dangerColor,
      'non-empty month Expenses cell uses text-danger'
    );
    assert.equal(
      report.marIncomeColor,
      report.successColor,
      'non-empty month Income cell uses text-success'
    );
    assert.equal(report.marNetColor, report.dangerColor, 'negative month Net cell uses text-danger');
    assert.ok(
      report.febExpenseClasses.includes('text-body-tertiary') &&
        !report.febExpenseClasses.includes('text-danger') &&
        !report.febExpenseClasses.includes('text-success') &&
        report.febExpenseColor !== report.dangerColor &&
        report.febExpenseColor !== report.successColor,
      'empty month Expenses cell stays muted without sign colours'
    );
    assert.ok(
      report.febNetClasses.includes('text-body-tertiary') &&
        !report.febNetClasses.includes('text-danger') &&
        !report.febNetClasses.includes('text-success') &&
        report.febNetColor !== report.dangerColor &&
        report.febNetColor !== report.successColor,
      'empty month Net cell stays muted without sign colours'
    );

    // --- Phone: filter layout, full-screen add modal, encrypted save --------
    await page.setViewportSize({ width: 390, height: 844 });
    await ctx.open('#/transactions');
    await ctx.waitFor(page.locator('#transactions-tools-card'), 'phone tools card', {
      timeout: 15000,
    });
    await assertNoOverflow('phone transactions');
    const phoneControls = await page.evaluate(() => {
      const ids = [
        'transactions-search',
        'transactions-filter-year',
        'transactions-filter-month',
        'transactions-filter-from',
        'transactions-filter-to',
        'transactions-filter-tags-toggle',
        'transactions-clear-filters',
        'transactions-count-pill',
      ];
      return {
        contextText: (
          document.querySelector('#transactions-tools-card .app-filter-context') || {}
        ).textContent
          ? document
              .querySelector('#transactions-tools-card .app-filter-context')
              .textContent.trim()
          : '',
        toolsHasExport: !!document.querySelector('#transactions-tools-card #export-csv-button'),
        headerButtons: Array.from(
          document.querySelectorAll('.app-card-head .app-toolbar button')
        ).map((b) => b.id),
        controls: ids.map((id) => {
          const el = document.getElementById(id);
          if (!el) return { id, exists: false };
          const rect = el.getBoundingClientRect();
          return {
            id,
            exists: true,
            left: rect.left,
            right: rect.right,
            width: rect.width,
            height: rect.height,
            innerWidth: window.innerWidth,
          };
        }),
      };
    });
    assert.equal(phoneControls.contextText, 'Filters', 'phone filter context line');
    assert.equal(phoneControls.toolsHasExport, false, 'phone filter card holds no export button');
    assert.deepEqual(
      phoneControls.headerButtons,
      ['bulk-tag-button', 'bulk-delete-button', 'export-csv-button', 'add-transaction-button'],
      'phone header order is bulk tag, bulk delete, export, add'
    );
    for (const control of phoneControls.controls) {
      assert.equal(control.exists, true, control.id + ' exists on phone');
      assert.ok(control.width > 0 && control.height > 0, control.id + ' is visible on phone');
      assert.ok(
        control.left >= -1 && control.right <= control.innerWidth + 1,
        control.id + ' stays inside the phone viewport width'
      );
    }

    // From/To date picker panels open and stay inside the phone viewport.
    for (const prefix of ['transactions-filter-from', 'transactions-filter-to']) {
      await page.click('#' + prefix + '-toggle');
      await ctx.waitFor(
        (sel) => {
          const panel = document.querySelector(sel);
          return !!panel && !panel.hidden;
        },
        prefix + ' panel open',
        { timeout: 5000, arg: '#' + prefix + '-panel' }
      );
      const panelRect = await page.evaluate((sel) => {
        const panel = document.querySelector(sel);
        const rect = panel.getBoundingClientRect();
        return {
          left: rect.left,
          right: rect.right,
          top: rect.top,
          bottom: rect.bottom,
          width: rect.width,
          height: rect.height,
          innerWidth: window.innerWidth,
          innerHeight: window.innerHeight,
        };
      }, '#' + prefix + '-panel');
      assert.ok(
        panelRect.width > 0 && panelRect.height > 0,
        prefix + ' panel has a rendered size'
      );
      assert.ok(
        panelRect.left >= -1 &&
          panelRect.right <= panelRect.innerWidth + 1 &&
          panelRect.top >= -1 &&
          panelRect.bottom <= panelRect.innerHeight + 1,
        prefix +
          ' panel stays inside the viewport (' +
          [panelRect.left, panelRect.top, panelRect.right, panelRect.bottom].join(',') +
          ' vs ' +
          panelRect.innerWidth +
          'x' +
          panelRect.innerHeight +
          ')'
      );
      await page.click('#' + prefix + '-toggle');
      await ctx.waitFor(
        (sel) => {
          const panel = document.querySelector(sel);
          return !!panel && panel.hidden;
        },
        prefix + ' panel closed',
        { timeout: 5000, arg: '#' + prefix + '-panel' }
      );
    }

    const recordsBefore = db.query('SELECT COUNT(*) AS c FROM encrypted_records').get().c;
    await page.click('#add-transaction-button');
    await ctx.waitFor(page.locator('#transaction-edit-modal'), 'phone add modal', {
      timeout: 10000,
    });
    const phoneModal = await page.evaluate(() => {
      const modal = document.querySelector('#transaction-edit-modal');
      const dialog = modal.querySelector('.modal-dialog');
      const rect = dialog.getBoundingClientRect();
      return {
        title: modal.querySelector('.modal-title').textContent.trim(),
        submit: modal.querySelector('#edit-submit').textContent.trim(),
        classes: dialog.className,
        left: rect.left,
        width: rect.width,
        innerWidth: window.innerWidth,
        maxWidth: getComputedStyle(dialog).maxWidth,
      };
    });
    assert.equal(phoneModal.title, 'New transaction', 'phone add modal title');
    assert.equal(phoneModal.submit, 'Add transaction', 'phone add modal submit label');
    assert.ok(
      phoneModal.classes.includes('modal-fullscreen-sm-down'),
      'phone add modal uses the full-screen class'
    );
    assert.ok(
      Math.abs(phoneModal.left) <= 1 && Math.abs(phoneModal.width - phoneModal.innerWidth) <= 2,
      'phone add modal dialog spans the full viewport width (' +
        phoneModal.width +
        ' vs ' +
        phoneModal.innerWidth +
        ')'
    );
    assert.equal(phoneModal.maxWidth, 'none', 'phone add modal removes max-width');

    await page.fill('#edit-occurred-on', currentYear + '-03-06');
    await page.fill('#edit-title', 'Manual Entry');
    await page.fill('#edit-amount', '-12.34');
    await page.fill('#edit-comment', 'Phone add');
    await page.click('#edit-submit');
    await ctx.waitFor(
      () => !document.querySelector('#transaction-edit-modal'),
      'phone add modal closed',
      { timeout: 15000 }
    );
    await ctx.waitFor(
      () =>
        Array.from(document.querySelectorAll('tr[data-transaction-id] .app-cell-title')).some(
          (cell) => cell.textContent.includes('Manual Entry')
        ),
      'added transaction row visible on phone',
      { timeout: 15000 }
    );
    await ctx.waitFor(
      () =>
        (document.querySelector('#toast-container') || {}).textContent &&
        document.querySelector('#toast-container').textContent.includes('Transaction added'),
      'Transaction added toast on phone',
      { timeout: 5000 }
    );
    assert.equal(
      db.query('SELECT COUNT(*) AS c FROM encrypted_records').get().c,
      recordsBefore + 1,
      'manual add stores exactly one encrypted record'
    );
    const storedRows = db.query('SELECT ciphertext FROM encrypted_records').all();
    for (const record of storedRows) {
      assert.ok(
        !String(record.ciphertext).includes('Manual Entry') &&
          !String(record.ciphertext).includes('12.34') &&
          !String(record.ciphertext).includes('Phone add'),
        'stored encrypted record contains no plaintext'
      );
    }

    // --- Phone report month rows colours ------------------------------------
    await page.evaluate((year) => {
      window.location.hash = '#/reports/' + year;
    }, currentYear);
    await ctx.waitFor(page.locator('table.app-month-rows-table'), 'phone month rows', {
      timeout: 15000,
    });
    await assertNoOverflow('phone yearly report');
    const phoneReport = await page.evaluate(() => {
      function resolveClassColor(className) {
        const probe = document.createElement('span');
        probe.className = className;
        document.body.appendChild(probe);
        const color = getComputedStyle(probe).color;
        probe.remove();
        return color;
      }
      function rowCells(month) {
        const row = document.querySelector('tr[data-month-row="' + month + '"]');
        return row ? Array.from(row.querySelectorAll('td[data-month="' + month + '"]')) : [];
      }
      const mar = rowCells(3);
      const feb = rowCells(2);
      return {
        dangerColor: resolveClassColor('text-danger'),
        successColor: resolveClassColor('text-success'),
        marExpenseColor: mar[0] ? getComputedStyle(mar[0]).color : null,
        marIncomeColor: mar[1] ? getComputedStyle(mar[1]).color : null,
        marNetColor: mar[2] ? getComputedStyle(mar[2]).color : null,
        febClasses: feb.map((cell) => cell.className),
        febColors: feb.map((cell) => getComputedStyle(cell).color),
      };
    });
    assert.equal(
      phoneReport.marExpenseColor,
      phoneReport.dangerColor,
      'phone month rows Expenses uses text-danger'
    );
    assert.equal(
      phoneReport.marIncomeColor,
      phoneReport.successColor,
      'phone month rows Income uses text-success'
    );
    assert.equal(
      phoneReport.marNetColor,
      phoneReport.dangerColor,
      'phone month rows negative Net uses text-danger'
    );
    for (let i = 0; i < phoneReport.febClasses.length; i++) {
      assert.ok(
        phoneReport.febClasses[i].includes('text-body-tertiary') &&
          !phoneReport.febClasses[i].includes('text-danger') &&
          !phoneReport.febClasses[i].includes('text-success'),
        'phone empty month cell ' + i + ' stays muted without sign colours'
      );
      assert.ok(
        phoneReport.febColors[i] !== phoneReport.dangerColor &&
          phoneReport.febColors[i] !== phoneReport.successColor,
        'phone empty month cell ' + i + ' is not red/green'
      );
    }
  },
};
