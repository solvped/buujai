/**
 * E2E scenario `mobile-layout` (036, refined by 038 and 039): real-browser
 * checks for the phone, narrow, compact and desktop tiers — bottom tab bar or
 * icon rail, stacked row cards, hold-to-open popup row actions, hidden phone
 * toggle with keyboard reveal, popup clipping, hover vs selected, compact
 * rules/redaction labels, short month rows, row selection, account-menu footer
 * links, report filters/charts/modals/toasts and breakpoint switches.
 */
const CSV_CONTENT = ['Date,Description,Amount', '2026-03-01,REWE Supermarket,-42.10', '2026-03-02,Cafe Central,-3.50', ''].join('\n');
const MONTH_SHORT = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const MONTH_FULL = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
];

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

    async function tokenColors() {
      return page.evaluate(() => {
        function color(value) {
          const probe = document.createElement('span');
          probe.style.backgroundColor = value;
          document.body.appendChild(probe);
          const computed = getComputedStyle(probe).backgroundColor;
          probe.remove();
          return computed;
        }
        return {
          hover: color('var(--buu-surface-hover)'),
          accentSoft: color('var(--buu-accent-soft)'),
          accent: color('var(--buu-accent)'),
        };
      });
    }

    async function rowBackground(selector) {
      return page.evaluate((sel) => {
        const row = document.querySelector(sel);
        return row ? getComputedStyle(row).backgroundColor : null;
      }, selector);
    }

    async function rowBorderColor(selector) {
      return page.evaluate((sel) => {
        const row = document.querySelector(sel);
        return row ? getComputedStyle(row).borderTopColor : null;
      }, selector);
    }

    async function waitForOpenPopup(selector, label) {
      await ctx.waitFor(
        page.locator(selector + ' .app-row-menu-list.show').first(),
        label,
        { timeout: 5000 }
      );
    }

    async function waitForNoOpenPopup(selector, label) {
      await ctx.waitFor(
        (sel) => !document.querySelector(sel + ' .app-row-menu-list.show'),
        label,
        { timeout: 5000, arg: selector }
      );
    }

    async function holdRow(selector, holdMs, textSelector) {
      const row = page.locator(selector).first();
      const target = row.locator(textSelector || '.app-cell-title').first();
      await target.scrollIntoViewIfNeeded();
      const box = await target.boundingBox();
      assert.ok(box, selector + ': hold target has a bounding box');
      await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
      await page.mouse.down();
      await page.waitForTimeout(holdMs || 600);
    }

    async function phoneToggleState(selector) {
      return page.evaluate((sel) => {
        const row = document.querySelector(sel);
        const toggle = row ? row.querySelector('.app-row-menu-toggle') : null;
        if (!toggle) return null;
        const rect = toggle.getBoundingClientRect();
        const style = getComputedStyle(toggle);
        return {
          width: rect.width,
          height: rect.height,
          clip: style.clip,
          position: style.position,
          display: style.display,
          focused: document.activeElement === toggle,
          focusVisible:
            typeof toggle.matches === 'function' ? toggle.matches(':focus-visible') : false,
          ariaExpanded: toggle.getAttribute('aria-expanded'),
        };
      }, selector);
    }

    function assertPhoneToggleHidden(info, label) {
      assert.ok(info, label + ': toggle exists');
      assert.ok(
        info.width <= 2 && info.height <= 2,
        label + ': toggle stays visually hidden (' + info.width + 'x' + info.height + ')'
      );
      assert.ok(
        info.clip !== 'auto' || info.position === 'absolute',
        label + ': toggle keeps sr-only clip/position (clip ' + info.clip + ', ' + info.position + ')'
      );
      assert.notEqual(info.display, 'none', label + ': toggle remains in the DOM');
      assert.equal(info.focused, false, label + ': toggle is not focused');
      assert.equal(info.focusVisible, false, label + ': toggle is not revealed by :focus-visible');
    }

    async function remountTransactions() {
      await gotoHash('#/reports/2026', '#report-context');
      await gotoHash('#/transactions', 'tr[data-transaction-id]');
    }

    async function popupInfo(selector) {
      return page.evaluate((sel) => {
        const row = document.querySelector(sel);
        const list = row ? row.querySelector('.app-row-menu-list.show') : null;
        if (!list) return null;
        const rect = list.getBoundingClientRect();
        const style = getComputedStyle(list);
        const items = Array.from(list.querySelectorAll('.btn-group .btn')).map((item) => {
          const itemRect = item.getBoundingClientRect();
          const itemStyle = getComputedStyle(item);
          return {
            text: item.textContent.trim(),
            display: itemStyle.display,
            visibility: itemStyle.visibility,
            left: itemRect.left,
            top: itemRect.top,
            right: itemRect.right,
            bottom: itemRect.bottom,
            width: itemRect.width,
            height: itemRect.height,
          };
        });
        const wrapper = row.closest('.table-responsive');
        const card = row.closest('.app-card');
        return {
          position: style.position,
          display: style.display,
          left: rect.left,
          top: rect.top,
          right: rect.right,
          bottom: rect.bottom,
          width: rect.width,
          height: rect.height,
          innerWidth: window.innerWidth,
          innerHeight: window.innerHeight,
          wrapperOverflow: wrapper ? getComputedStyle(wrapper).overflow : null,
          cardOverflow: card ? getComputedStyle(card).overflow : null,
          ariaExpanded: row.querySelector('.app-row-menu-toggle').getAttribute('aria-expanded'),
          items: items,
        };
      }, selector);
    }

    function assertPopupComplete(popup, label) {
      assert.ok(popup, label + ': popup rendered');
      assert.equal(popup.position, 'absolute', label + ': popup is positioned absolute');
      assert.notEqual(popup.display, 'none', label + ': popup is displayed');
      assert.ok(
        popup.left >= -1 &&
          popup.top >= -1 &&
          popup.right <= popup.innerWidth + 1 &&
          popup.bottom <= popup.innerHeight + 1,
        label +
          ': popup stays inside the viewport (' +
          [popup.left, popup.top, popup.right, popup.bottom].join(',') +
          ')'
      );
      assert.ok(popup.items.length > 0, label + ': row menu has action items');
      for (const item of popup.items) {
        assert.notEqual(item.display, 'none', label + ': item displayed (' + item.text + ')');
        assert.notEqual(item.visibility, 'hidden', label + ': item visible (' + item.text + ')');
        assert.ok(
          item.height >= 43.5,
          label + ': row menu item is at least 44px tall (' + item.height + ')'
        );
        assert.ok(
          item.left >= -1 &&
            item.top >= -1 &&
            item.right <= popup.innerWidth + 1 &&
            item.bottom <= popup.innerHeight + 1,
          label + ': item ' + item.text + ' stays inside the viewport'
        );
      }
    }

    async function assertRowHoverSelectedAndEmpty() {
      const tokens = await tokenColors();
      assert.notEqual(tokens.hover, tokens.accentSoft, 'hover and selected colours are distinct');
      await remountTransactions();
      const rowSelector = 'table.app-selectable-table tbody tr[data-transaction-id]';
      const row = page.locator(rowSelector).first();
      await row.locator('.app-cell-title').hover();
      await page.waitForTimeout(120);
      const hoverBg = await rowBackground(rowSelector);
      assert.equal(hoverBg, tokens.hover, 'stacked card hover uses --buu-surface-hover');
      const hoverCells = await page.evaluate((sel) => {
        const rowEl = document.querySelector(sel);
        return Array.from(rowEl.querySelectorAll('td')).map((td) => {
          const style = getComputedStyle(td);
          return { boxShadow: style.boxShadow, backgroundColor: style.backgroundColor };
        });
      }, rowSelector);
      assert.ok(hoverCells.length > 0, 'stacked hovered row has cells');
      for (const cell of hoverCells) {
        assert.equal(
          cell.boxShadow,
          'none',
          'stacked cell resets box-shadow on hover (got ' + cell.boxShadow + ')'
        );
        assert.equal(
          cell.backgroundColor,
          'rgba(0, 0, 0, 0)',
          'stacked cell has no own hover background (got ' + cell.backgroundColor + ')'
        );
      }

      await row.locator('.app-cell-title').click();
      await ctx.waitFor(
        () => document.querySelector('tr[data-transaction-id]').classList.contains('app-row-selected'),
        'row selected for hover check',
        { timeout: 5000 }
      );
      await row.locator('.app-cell-title').hover();
      await page.waitForTimeout(120);
      const selectedBg = await rowBackground(rowSelector);
      const selectedBorder = await rowBorderColor(rowSelector);
      assert.equal(selectedBg, tokens.accentSoft, 'selected card keeps --buu-accent-soft on hover');
      assert.equal(selectedBorder, tokens.accent, 'selected card keeps the accent border on hover');

      await gotoHash('#/transactions?year=1999', 'td[colspan]');
      const emptySelector = 'table.app-stack-table tbody tr';
      const emptyRow = page.locator(emptySelector).first();
      await emptyRow.hover();
      await page.waitForTimeout(120);
      const emptyBg = await rowBackground(emptySelector);
      assert.notEqual(emptyBg, tokens.hover, 'empty row does not use the hover background');
      assert.equal(
        emptyBg,
        'rgba(0, 0, 0, 0)',
        'empty state row never highlights on hover (got ' + emptyBg + ')'
      );
    }

    async function rulesAndRedactionLabels() {
      await gotoHash('#/rules', '#rules-table tr[data-rule-id]');
      const ruleCards = await page.evaluate(() => {
        const rows = Array.from(document.querySelectorAll('#rules-table tr[data-rule-id]'));
        return rows.map((row) => {
          const cells = [
            ['tag', '.app-cell-tag', 'Tag'],
            ['match', '.app-cell-match', 'Match'],
            ['pattern', '.app-cell-pattern', 'Pattern'],
          ].map(([key, selector, label]) => {
            const cell = row.querySelector(selector);
            const before = cell ? getComputedStyle(cell, '::before') : null;
            return {
              key: key,
              label: label,
              dataLabel: cell ? cell.getAttribute('data-label') : null,
              content: before ? before.content : null,
              display: cell ? getComputedStyle(cell).display : null,
            };
          });
          const enabledCell = row.querySelector('.app-cell-enabled');
          const state = row.querySelector('.app-cell-state');
          const input = row.querySelector('.app-cell-enabled input[type="checkbox"]');
          return {
            cells: cells,
            enabledDisplay: enabledCell ? getComputedStyle(enabledCell).display : null,
            enabledBefore:
              enabledCell && getComputedStyle(enabledCell, '::before')
                ? getComputedStyle(enabledCell, '::before').content
                : null,
            enabledText: enabledCell ? enabledCell.textContent.trim() : null,
            stateExists: !!state,
            inputExists: !!input,
            inputWidth: input ? input.getBoundingClientRect().width : -1,
            rowText: row.textContent.replace(/\s+/g, ' ').trim(),
          };
        });
      });
      assert.equal(ruleCards.length, 2, 'two rule cards for label checks');
      for (const card of ruleCards) {
        for (const cell of card.cells) {
          assert.equal(cell.dataLabel, cell.label, 'rule cell data-label ' + cell.label);
          assert.notEqual(cell.display, 'none', 'rule cell displayed ' + cell.label);
          const normalized =
            typeof cell.content === 'string'
              ? cell.content.replace(/["']/g, '').replace(/\s+/g, '')
              : '';
          assert.ok(
            typeof cell.content === 'string' &&
              cell.content !== 'none' &&
              cell.content !== 'normal' &&
              cell.content !== '' &&
              (normalized.includes(cell.label + ':') || normalized.includes('attr(data-label)')),
            'rule cell ' + cell.label + ' has a visible label pseudo-element (' + cell.content + ')'
          );
        }
        assert.equal(card.enabledDisplay, 'none', 'stacked rule card hides the whole Enabled cell');
        assert.equal(
          card.enabledBefore,
          'none',
          'stacked rule card has no Enabled label pseudo-element'
        );
        assert.equal(card.enabledText, '', 'stacked rule card has no Enabled state text');
        assert.ok(!card.stateExists, 'stacked rule card has no .app-cell-state span');
        assert.ok(!/Enabled/i.test(card.rowText), 'stacked rule card shows no Enabled label');
        assert.ok(card.inputExists, 'stacked rule card keeps the switch input in the DOM');
        assert.equal(card.inputWidth, 0, 'stacked rule card switch input is not visibly rendered');
      }

      // Opening the second rule's popup near the bottom must not clip the menu.
      const secondSelector = '#rules-table tr[data-rule-id]:nth-child(2)';
      const secondRow = page.locator(secondSelector);
      const heightBefore = (await secondRow.boundingBox()).height;
      await holdRow(secondSelector, 600, '.app-cell-pattern');
      await waitForOpenPopup(secondSelector, 'second rule popup opens via hold');
      const rulePopup = await popupInfo(secondSelector);
      assertPopupComplete(rulePopup, 'second rule popup');
      assert.equal(rulePopup.wrapperOverflow, 'visible', 'stack table wrapper does not clip popups');
      assert.equal(rulePopup.cardOverflow, 'visible', 'stack table card does not clip popups');
      assert.equal(rulePopup.ariaExpanded, 'true', 'second rule toggle aria-expanded is true');
      const heightAfter = (await secondRow.boundingBox()).height;
      assert.ok(
        heightAfter <= heightBefore + 1,
        'second rule popup does not change card height (' + heightAfter + ' <= ' + heightBefore + ')'
      );
      await page.mouse.up();
      await page.waitForTimeout(80);
      assert.deepEqual(
        rulePopup.items.map((item) => item.text),
        ['Move up', 'Move down', 'Edit', 'Delete'],
        'rule popup keeps Move up/Move down/Edit/Delete actions'
      );

      await gotoHash('#/redaction', '#redaction-rules-table tr[data-redaction-rule-id]');
      const redactionCells = await page.evaluate(() => {
        const row = document.querySelector('#redaction-rules-table tr[data-redaction-rule-id]');
        return [
          ['match', '.app-cell-match', 'Match'],
          ['pattern', '.app-cell-pattern', 'Pattern'],
          ['replacement', '.app-cell-replacement', 'Replacement'],
        ].map(([key, selector, label]) => {
          const cell = row.querySelector(selector);
          const before = cell ? getComputedStyle(cell, '::before') : null;
          return {
            key: key,
            label: label,
            dataLabel: cell ? cell.getAttribute('data-label') : null,
            content: before ? before.content : null,
            display: cell ? getComputedStyle(cell).display : null,
          };
        });
      });
      for (const cell of redactionCells) {
        assert.equal(cell.dataLabel, cell.label, 'redaction cell data-label ' + cell.label);
        assert.notEqual(cell.display, 'none', 'redaction cell displayed ' + cell.label);
        const normalized =
          typeof cell.content === 'string'
            ? cell.content.replace(/["']/g, '').replace(/\s+/g, '')
            : '';
        assert.ok(
          typeof cell.content === 'string' &&
            cell.content !== 'none' &&
            cell.content !== 'normal' &&
            cell.content !== '' &&
            (normalized.includes(cell.label + ':') || normalized.includes('attr(data-label)')) &&
            !cell.content.includes('\u2192'),
          'redaction cell ' + cell.label + ' has a visible label pseudo-element (' + cell.content + ')'
        );
      }
    }

    async function assertNoOverlap(rowSelector, controlsSelector, label) {
      const result = await page.evaluate(
        ({ rowSel, ctrlSel }) => {
          const row = document.querySelector(rowSel);
          if (!row) return { error: 'row missing' };
          function textRects(root) {
            const rects = [];
            const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
            let node;
            while ((node = walker.nextNode())) {
              if (!node.nodeValue || !node.nodeValue.trim()) continue;
              const range = document.createRange();
              range.selectNodeContents(node);
              const rect = range.getBoundingClientRect();
              if (rect.width > 0 && rect.height > 0) {
                rects.push({
                  left: rect.left,
                  top: rect.top,
                  right: rect.right,
                  bottom: rect.bottom,
                  text: node.nodeValue.trim().slice(0, 30),
                });
              }
            }
            return rects;
          }
          const text = [];
          for (const cell of row.querySelectorAll('td:not(.app-col-actions)')) {
            const rect = cell.getBoundingClientRect();
            if (rect.width <= 0 || rect.height <= 0) continue;
            text.push(...textRects(cell));
          }
          const controls = Array.from(row.querySelectorAll(ctrlSel)).map((el) => {
            const rect = el.getBoundingClientRect();
            return {
              left: rect.left,
              top: rect.top,
              right: rect.right,
              bottom: rect.bottom,
              width: rect.width,
              height: rect.height,
              text: (el.getAttribute('aria-label') || el.className || '').slice(0, 30),
            };
          });
          function overlap(a, b) {
            return Math.min(a.right, b.right) - Math.max(a.left, b.left) > 1 &&
              Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) > 1;
          }
          const overlaps = [];
          for (const t of text) {
            for (const c of controls) {
              if (overlap(t, c)) {
                overlaps.push({
                  kind: 'text-control',
                  text: t.text,
                  control: c.text,
                });
              }
            }
          }
          for (let i = 0; i < controls.length; i++) {
            for (let j = i + 1; j < controls.length; j++) {
              if (overlap(controls[i], controls[j])) {
                overlaps.push({
                  kind: 'control-control',
                  text: controls[i].text,
                  control: controls[j].text,
                });
              }
            }
          }
          return {
            textCount: text.length,
            controlCount: controls.length,
            overlaps: overlaps,
          };
        },
        { rowSel: rowSelector, ctrlSel: controlsSelector }
      );
      assert.ok(!result.error, label + ': row exists');
      assert.ok(result.textCount > 0, label + ': row has visible text');
      assert.ok(result.controlCount > 0, label + ': row has visible action controls');
      assert.deepEqual(result.overlaps, [], label + ': no text/action overlap');
    }

    async function compactTierCheck(width, height, label) {
      await page.setViewportSize({ width: width, height: height });
      await page.waitForTimeout(150);
      const info = await page.evaluate(() => {
        const nav = document.querySelector('#app-nav');
        const navRect = nav.getBoundingClientRect();
        const label = document.querySelector('#app-nav .app-nav-label');
        const row = document.querySelector('#app table tbody tr[data-transaction-id]');
        const table = row.closest('table');
        const thead = table.querySelector('thead');
        const theadRect = thead.getBoundingClientRect();
        const btn = row.querySelector('.btn-group .btn');
        const toggle = row.querySelector('.app-row-menu-toggle');
        const labelSpan = btn.querySelector('.app-action-label');
        const icon = btn.querySelector('.app-action-icon');
        const btnRect = btn.getBoundingClientRect();
        const labelRect = labelSpan.getBoundingClientRect();
        const footer = document.querySelector('#nav-footer-links');
        return {
          navWidth: navRect.width,
          navLabelDisplay: getComputedStyle(label).display,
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
          footerParent: footer ? footer.parentElement.className : null,
          scrollWidth: document.documentElement.scrollWidth,
          innerWidth: window.innerWidth,
        };
      });
      assert.ok(
        Math.abs(info.navWidth - 64) <= 1,
        label + ': sidebar is the 64px rail (got ' + info.navWidth + ')'
      );
      assert.equal(info.navLabelDisplay, 'none', label + ': rail hides nav labels');
      assert.equal(info.rowDisplay, 'table-row', label + ': table rows render as table rows');
      assert.notEqual(info.theadDisplay, 'none', label + ': table thead is visible');
      assert.ok(info.theadHeight > 0, label + ': table thead has height');
      assert.ok(
        info.btnWidth >= 43.5 && info.btnHeight >= 43.5,
        label + ': row buttons are at least 44x44 (' + info.btnWidth + 'x' + info.btnHeight + ')'
      );
      assert.equal(info.toggleDisplay, 'none', label + ': row menu toggle is hidden');
      assert.ok(
        info.labelWidth <= 1 && info.labelHeight <= 1,
        label + ': row button labels are visually hidden'
      );
      assert.ok(
        info.labelPosition === 'absolute' || info.labelPosition === 'fixed',
        label + ': row button label is out of flow'
      );
      assert.notEqual(info.iconDisplay, 'none', label + ': row action icons are shown');
      assert.ok(info.iconWidth > 0 && info.iconHeight > 0, label + ': row action icon has a visible size');
      assert.ok(!info.navFooter, label + ': rail has no footer links');
      assert.ok(
        info.footerParent && info.footerParent.includes('app-account-footer-item'),
        label + ': footer links live in the account menu item'
      );
      assert.ok(
        info.scrollWidth <= info.innerWidth,
        label + ': no page horizontal overflow'
      );

      await assertNoOverlap(
        '#app table tbody tr[data-transaction-id]',
        '.app-col-actions .btn-group .btn',
        label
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
    const seeded = await ctx.seedSession();
    const sessionDetailsUa =
      'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Mobile Safari/537.36';
    db.query('UPDATE sessions SET user_agent = ? WHERE id = ?').run(
      sessionDetailsUa,
      seeded.auth.sessionId
    );

    const tag = await ctx.seedTag(db, 'groceries');
    await ctx.seedRule(db, { tagId: tag, pattern: 'REWE' });
    await ctx.seedRule(db, { tagId: tag, pattern: 'BILL', enabled: false });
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
      amountMinor: -211132,
    });
    const decTx = await ctx.seedTransaction(db, {
      occurredOn: '2026-12-05',
      title: 'December income',
      amountMinor: 500000,
    });
    await ctx.assignTag(db, marchTx, tag, 'manual');
    await ctx.assignTag(db, octTx, tag, 'manual');
    await ctx.assignTag(db, decTx, tag, 'manual');
    // Extra December rows keep the phone transactions list scrollable for the
    // 042 phone shell topbar/scroll check without changing which March row is last.
    for (let i = 1; i <= 14; i++) {
      await ctx.seedTransaction(db, {
        occurredOn: '2026-12-' + String(i + 5).padStart(2, '0'),
        title: 'December filler ' + i,
        amountMinor: -100,
      });
    }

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
      const mainStyle = getComputedStyle(document.querySelector('.app-main'));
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
        mainPaddingBottom: parseFloat(mainStyle.paddingBottom),
        mainOverflowY: mainStyle.overflowY,
        labels: labels,
        links: links,
      };
    });
    assert.equal(bottomBar.position, 'fixed', 'bottom bar is fixed');
    assert.ok(bottomBar.bottom <= bottomBar.innerHeight + 1, 'bottom bar sits at the viewport bottom');
    assert.ok(bottomBar.bottom >= bottomBar.innerHeight - 1, 'bottom bar reaches the viewport bottom');
    assert.ok(bottomBar.left <= 1 && bottomBar.right >= bottomBar.innerWidth - 1, 'bottom bar spans the viewport width');
    assert.ok(bottomBar.height >= 43.5, 'bottom bar has a usable height');
    assert.equal(
      bottomBar.mainOverflowY,
      'auto',
      'phone .app-main is the vertical scroll container'
    );
    assert.ok(
      bottomBar.mainPaddingBottom >= bottomBar.height,
      'app-main bottom padding clears the bottom bar (' +
        bottomBar.mainPaddingBottom +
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

    // --- Phase 1b: 042 phone inner-scroll shell ---------------------------
    const phoneShell = await page.evaluate(() => {
      const main = document.querySelector('.app-main');
      const mainStyle = getComputedStyle(main);
      const navRect = document.querySelector('#app-nav').getBoundingClientRect();
      const topbarRect = document.querySelector('#app-topbar').getBoundingClientRect();
      return {
        docScrollHeight: document.documentElement.scrollHeight,
        innerWidth: window.innerWidth,
        innerHeight: window.innerHeight,
        bodyOverflowY: getComputedStyle(document.body).overflowY,
        mainOverflowY: mainStyle.overflowY,
        mainScrollHeight: main.scrollHeight,
        mainClientHeight: main.clientHeight,
        mainPaddingBottom: parseFloat(mainStyle.paddingBottom),
        mainScrollTop: main.scrollTop,
        navTop: navRect.top,
        navBottom: navRect.bottom,
        navLeft: navRect.left,
        navRight: navRect.right,
        navHeight: navRect.height,
        topbarTop: topbarRect.top,
        windowScrollY: window.scrollY,
      };
    });
    assert.ok(
      phoneShell.docScrollHeight <= phoneShell.innerHeight + 1,
      'phone document is not scrollable (' +
        phoneShell.docScrollHeight +
        ' <= ' +
        phoneShell.innerHeight +
        ')'
    );
    assert.equal(phoneShell.bodyOverflowY, 'hidden', 'phone body overflow is hidden');
    assert.equal(phoneShell.mainOverflowY, 'auto', 'phone .app-main is a vertical scroll container');
    assert.ok(
      phoneShell.mainScrollHeight > phoneShell.mainClientHeight,
      'phone .app-main has scrollable content (' +
        phoneShell.mainScrollHeight +
        ' > ' +
        phoneShell.mainClientHeight +
        ')'
    );
    assert.ok(
      phoneShell.navBottom >= phoneShell.innerHeight - 1 &&
        phoneShell.navBottom <= phoneShell.innerHeight + 1,
      'phone bottom bar bottom is flush with innerHeight (' +
        phoneShell.navBottom +
        ' vs ' +
        phoneShell.innerHeight +
        ')'
    );
    assert.ok(
      phoneShell.navLeft <= 1 && phoneShell.navRight >= phoneShell.innerWidth - 1,
      'phone bottom bar spans the viewport width'
    );
    assert.ok(
      phoneShell.navTop >= -1 && phoneShell.navBottom <= phoneShell.innerHeight + 1,
      'phone bottom bar is fully visible'
    );
    assert.ok(
      phoneShell.mainPaddingBottom >= phoneShell.navHeight - 1,
      'phone .app-main bottom padding clears the bottom bar (' +
        phoneShell.mainPaddingBottom +
        ' >= ' +
        phoneShell.navHeight +
        ')'
    );
    assert.ok(
      Math.abs(phoneShell.windowScrollY) <= 0.01,
      'phone page root does not scroll (window.scrollY ' + phoneShell.windowScrollY + ')'
    );

    const halfScroll = Math.max(
      1,
      Math.floor((phoneShell.mainScrollHeight - phoneShell.mainClientHeight) / 2)
    );
    await page.evaluate((y) => {
      document.querySelector('.app-main').scrollTop = y;
    }, halfScroll);
    await ctx.waitFor(
      (y) => {
        const main = document.querySelector('.app-main');
        return !!main && Math.abs(main.scrollTop - y) <= 1;
      },
      'phone .app-main scrolled to half',
      { timeout: 5000, arg: halfScroll }
    );
    await page.waitForTimeout(150);
    const afterHalfScroll = await page.evaluate(() => {
      const main = document.querySelector('.app-main');
      const navRect = document.querySelector('#app-nav').getBoundingClientRect();
      const topbarRect = document.querySelector('#app-topbar').getBoundingClientRect();
      return {
        mainScrollTop: main.scrollTop,
        navTop: navRect.top,
        navBottom: navRect.bottom,
        topbarTop: topbarRect.top,
        windowScrollY: window.scrollY,
      };
    });
    assert.ok(afterHalfScroll.mainScrollTop > 0, 'phone .app-main scrolled down to half');
    assert.ok(
      Math.abs(afterHalfScroll.navTop - phoneShell.navTop) <= 1 &&
        Math.abs(afterHalfScroll.navBottom - phoneShell.navBottom) <= 1,
      'phone bottom bar rect is unchanged while .app-main scrolls'
    );
    assert.ok(
      Math.abs(afterHalfScroll.topbarTop) <= 1,
      'phone sticky topbar top is 0 while .app-main scrolls (' + afterHalfScroll.topbarTop + ')'
    );
    assert.ok(
      Math.abs(afterHalfScroll.windowScrollY) <= 0.01,
      'window.scrollY stays 0 while .app-main scrolls'
    );

    await page.evaluate(() => {
      const main = document.querySelector('.app-main');
      main.scrollTop = main.scrollHeight - main.clientHeight;
    });
    await ctx.waitFor(
      () => {
        const main = document.querySelector('.app-main');
        return !!main && main.scrollTop >= main.scrollHeight - main.clientHeight - 1;
      },
      'phone .app-main scrolled to max',
      { timeout: 5000 }
    );
    await page.waitForTimeout(100);
    const atMaxScroll = await page.evaluate(() => {
      const main = document.querySelector('.app-main');
      const navRect = document.querySelector('#app-nav').getBoundingClientRect();
      const content = document.querySelector('#reports-content');
      const lastContent = content ? content.lastElementChild : null;
      const lastRect = lastContent ? lastContent.getBoundingClientRect() : null;
      return {
        mainScrollTop: main.scrollTop,
        navTop: navRect.top,
        lastBottom: lastRect ? lastRect.bottom : null,
      };
    });
    assert.ok(atMaxScroll.mainScrollTop > 0, 'phone .app-main at max scroll is below the top');
    assert.ok(atMaxScroll.lastBottom !== null, 'phone report has a last content element');
    assert.ok(
      atMaxScroll.lastBottom <= atMaxScroll.navTop + 1,
      'phone last content clears the bottom bar at max scroll (' +
        atMaxScroll.lastBottom +
        ' <= ' +
        atMaxScroll.navTop +
        ')'
    );

    // Hard reload resets .app-main scroll and keeps the bottom bar flush.
    await page.reload({ waitUntil: 'load' });
    await ctx.waitFor(
      page.locator('#months-card table.app-month-rows-table'),
      'phone months rows after reload',
      { timeout: 20000 }
    );
    await dismissWhatsNew(800);
    const afterReload = await page.evaluate(() => {
      const main = document.querySelector('.app-main');
      const navRect = document.querySelector('#app-nav').getBoundingClientRect();
      return {
        mainScrollTop: main ? main.scrollTop : null,
        navBottom: navRect.bottom,
        innerHeight: window.innerHeight,
      };
    });
    assert.equal(afterReload.mainScrollTop, 0, 'hard reload resets .app-main scroll to 0');
    assert.ok(
      Math.abs(afterReload.navBottom - afterReload.innerHeight) <= 1,
      'phone bottom bar is flush after hard reload'
    );

    // Route change via a bottom-bar link resets .app-main scroll to 0.
    await page.evaluate(() => {
      const main = document.querySelector('.app-main');
      main.scrollTop = Math.min(200, main.scrollHeight - main.clientHeight);
    });
    await ctx.waitFor(
      () => {
        const main = document.querySelector('.app-main');
        return !!main && main.scrollTop > 0;
      },
      'phone .app-main scrolled before navigation',
      { timeout: 5000 }
    );
    await page.locator('#app-nav a[data-nav="transactions"]').click();
    await ctx.waitFor(
      page.locator('#app table tbody tr[data-transaction-id]').first(),
      'phone transactions route',
      { timeout: 15000 }
    );
    const afterRouteChange = await page.evaluate(() => {
      const main = document.querySelector('.app-main');
      const navRect = document.querySelector('#app-nav').getBoundingClientRect();
      return {
        mainScrollTop: main ? main.scrollTop : null,
        navBottom: navRect.bottom,
        innerHeight: window.innerHeight,
      };
    });
    assert.equal(afterRouteChange.mainScrollTop, 0, 'bottom-bar route change resets .app-main scroll to 0');
    assert.ok(
      Math.abs(afterRouteChange.navBottom - afterRouteChange.innerHeight) <= 1,
      'phone bottom bar is flush after bottom-bar navigation'
    );

    // Phone report filter change preserves .app-main scroll and never scrolls the root.
    await gotoHash('#/reports/2026', '#months-card table.app-month-rows-table');
    await ctx.waitFor(() => !!document.querySelector('#filter-untagged'), 'report untagged filter', {
      timeout: 10000,
    });
    const reportScrollTarget = await page.evaluate(() => {
      const main = document.querySelector('.app-main');
      const max = Math.max(0, main.scrollHeight - main.clientHeight);
      const target = Math.max(1, Math.min(200, Math.floor(max / 2)));
      main.scrollTop = target;
      return target;
    });
    await ctx.waitFor(
      (y) => {
        const main = document.querySelector('.app-main');
        return !!main && Math.abs(main.scrollTop - y) <= 1;
      },
      'phone report scrolled before filter change',
      { timeout: 5000, arg: reportScrollTarget }
    );
    await page.evaluate(() => {
      const box = document.querySelector('#filter-untagged');
      box.checked = true;
      box.dispatchEvent(new Event('change', { bubbles: true }));
    });
    await ctx.waitFor(
      () => window.location.hash.indexOf('untagged=1') !== -1,
      'phone report filter applied',
      { timeout: 5000 }
    );
    await page.waitForTimeout(100);
    const afterFilter = await page.evaluate(() => {
      const main = document.querySelector('.app-main');
      return {
        mainScrollTop: main ? main.scrollTop : null,
        windowScrollY: window.scrollY,
      };
    });
    assert.ok(
      Math.abs(afterFilter.mainScrollTop - reportScrollTarget) <= 1,
      'phone report filter keeps .app-main scrollTop within 1px (' +
        afterFilter.mainScrollTop +
        ' vs ' +
        reportScrollTarget +
        ')'
    );
    assert.ok(
      Math.abs(afterFilter.windowScrollY) <= 0.01,
      'phone report filter keeps window.scrollY at 0'
    );
    await gotoHash('#/reports/2026', '#months-card table.app-month-rows-table');

    const routes = [
      ['#/reports/2026', '#report-context'],
      ['#/reports/2026/3', '#monthly-transactions-card'],
      ['#/transactions', 'tr[data-transaction-id]'],
      ['#/tags', 'tr[data-tag-id]'],
      ['#/rules', 'tr[data-rule-id]'],
      ['#/redaction', 'tr[data-redaction-rule-id]'],
      ['#/settings/security', '#sessions-table tr[data-session-id]'],
    ];
    for (const [hash, selector] of routes) {
      await gotoHash(hash, selector);
      await assertNoOverflow(hash);
    }

    // --- Phase 1c: 042 shell children do not flex-shrink (topbar parity) ---
    async function measurePhoneTopbar(hash, selector, label, expectScroll) {
      await gotoHash(hash, selector);
      await assertNoOverflow(label);
      await page.evaluate(() => {
        const main = document.querySelector('.app-main');
        if (main) main.scrollTop = 0;
      });
      await ctx.waitFor(
        () => {
          const main = document.querySelector('.app-main');
          return !!main && main.scrollTop <= 1;
        },
        label + ': .app-main scrolled to top before measuring topbar',
        { timeout: 5000 }
      );
      await page.waitForTimeout(50);
      const info = await page.evaluate(() => {
        const main = document.querySelector('.app-main');
        if (!main) return { error: 'missing .app-main' };
        const mainStyle = getComputedStyle(main);
        const topbar = document.querySelector('#app-topbar');
        if (!topbar) return { error: 'missing #app-topbar' };
        const topbarStyle = getComputedStyle(topbar);
        const topbarRect = topbar.getBoundingClientRect();
        const avatar = topbar.querySelector('#nav-user-menu .app-avatar');
        const avatarRect = avatar ? avatar.getBoundingClientRect() : null;
        return {
          innerWidth: window.innerWidth,
          innerHeight: window.innerHeight,
          flexShrink: topbarStyle.flexShrink,
          topbarHeight: topbarRect.height,
          topbarTop: topbarRect.top,
          topbarBottom: topbarRect.bottom,
          topbarLeft: topbarRect.left,
          topbarRight: topbarRect.right,
          paddingTop: parseFloat(topbarStyle.paddingTop),
          paddingBottom: parseFloat(topbarStyle.paddingBottom),
          avatarRect: avatarRect
            ? {
                top: avatarRect.top,
                bottom: avatarRect.bottom,
                left: avatarRect.left,
                right: avatarRect.right,
                width: avatarRect.width,
                height: avatarRect.height,
              }
            : null,
          mainOverflowY: mainStyle.overflowY,
          mainScrollHeight: main.scrollHeight,
          mainClientHeight: main.clientHeight,
          docScrollWidth: document.documentElement.scrollWidth,
        };
      });
      assert.ok(!info.error, label + ': ' + info.error);
      assert.equal(info.flexShrink, '0', label + ': #app-topbar computed flexShrink is 0');
      assert.equal(info.mainOverflowY, 'auto', label + ': .app-main computed overflow-y is auto');
      assert.ok(
        Math.abs(info.topbarLeft) <= 1,
        label + ': #app-topbar left edge is within 1px of 0 (got ' + info.topbarLeft + ')'
      );
      assert.ok(
        Math.abs(info.topbarRight - info.innerWidth) <= 1,
        label +
          ': #app-topbar right edge is within 1px of innerWidth (' +
          info.topbarRight +
          ' vs ' +
          info.innerWidth +
          ')'
      );
      assert.ok(
        info.avatarRect && info.avatarRect.width > 0 && info.avatarRect.height > 0,
        label + ': topbar avatar button is rendered'
      );
      assert.ok(
        info.avatarRect.top >= info.topbarTop - 1 &&
          info.avatarRect.bottom <= info.topbarBottom + 1 &&
          info.avatarRect.top >= -1 &&
          info.avatarRect.bottom <= info.innerHeight + 1 &&
          info.avatarRect.left >= -1 &&
          info.avatarRect.right <= info.innerWidth + 1,
        label + ': topbar avatar button is not clipped'
      );
      assert.ok(
        info.docScrollWidth <= info.innerWidth,
        label +
          ': no page-level horizontal overflow (scrollWidth ' +
          info.docScrollWidth +
          ' <= innerWidth ' +
          info.innerWidth +
          ')'
      );
      if (expectScroll) {
        assert.ok(
          info.mainScrollHeight > info.mainClientHeight,
          label +
            ': long page .app-main is scrollable (' +
            info.mainScrollHeight +
            ' > ' +
            info.mainClientHeight +
            ')'
        );
        await page.evaluate(() => {
          const main = document.querySelector('.app-main');
          main.scrollTop = Math.min(120, main.scrollHeight - main.clientHeight);
        });
        await ctx.waitFor(
          () => {
            const main = document.querySelector('.app-main');
            return !!main && main.scrollTop > 0;
          },
          label + ': .app-main scrolled down',
          { timeout: 5000 }
        );
      }
      return info;
    }

    const scrollingTopbar = await measurePhoneTopbar(
      '#/transactions',
      'tr[data-transaction-id]',
      'phone scrolling transactions page',
      true
    );
    const shortTopbar = await measurePhoneTopbar(
      '#/rules',
      '#rules-table tr[data-rule-id]',
      'phone short rules page',
      false
    );
    for (const key of ['topbarHeight', 'paddingTop', 'paddingBottom']) {
      assert.ok(
        Math.abs(scrollingTopbar[key] - shortTopbar[key]) <= 1,
        'phone topbar ' +
          key +
          ' matches between scrolling and short pages (' +
          scrollingTopbar[key] +
          ' vs ' +
          shortTopbar[key] +
          ')'
      );
    }

    // --- Phase 1d: 042 Refinement 2 phone gutters, scrollbar edge, safe-area ---
    async function measurePhoneGutters(hash, selector, label) {
      await gotoHash(hash, selector);
      await page.evaluate(() => {
        const main = document.querySelector('.app-main');
        if (main) main.scrollTop = 0;
      });
      const info = await page.evaluate(() => {
        const main = document.querySelector('.app-main');
        if (!main) return { error: 'missing .app-main' };
        const mainStyle = getComputedStyle(main);
        const mainRect = main.getBoundingClientRect();
        const nav = document.querySelector('#app-nav');
        if (!nav) return { error: 'missing #app-nav' };
        const navStyle = getComputedStyle(nav);
        const navRect = nav.getBoundingClientRect();
        main.scrollLeft = 50;
        const navLinks = Array.from(nav.querySelectorAll('.app-nav-link')).map((link) => {
          const rect = link.getBoundingClientRect();
          return {
            top: rect.top,
            bottom: rect.bottom,
            center: (rect.top + rect.bottom) / 2,
          };
        });
        return {
          innerWidth: window.innerWidth,
          innerHeight: window.innerHeight,
          mainOverflowX: mainStyle.overflowX,
          mainScrollWidth: main.scrollWidth,
          mainClientWidth: main.clientWidth,
          mainOffsetWidth: main.offsetWidth,
          mainScrollLeft: main.scrollLeft,
          mainLeft: mainRect.left,
          mainRight: mainRect.right,
          navTop: navRect.top,
          navBottom: navRect.bottom,
          navPaddingBottom: parseFloat(navStyle.paddingBottom),
          navLinks,
        };
      });
      assert.ok(!info.error, label + ': ' + info.error);
      assert.equal(info.mainOverflowX, 'hidden', label + ': .app-main computed overflow-x is hidden');
      assert.ok(
        info.mainScrollWidth <= info.mainClientWidth + 1,
        label +
          ': .app-main has no horizontal overflow (scrollWidth ' +
          info.mainScrollWidth +
          ' <= clientWidth ' +
          info.mainClientWidth +
          ' + 1)'
      );
      assert.equal(
        info.mainScrollLeft,
        0,
        label + ': .app-main cannot pan horizontally (scrollLeft ' + info.mainScrollLeft + ')'
      );
      assert.ok(
        info.mainClientWidth <= info.mainOffsetWidth,
        label +
          ': default scrollbar behaviour preserved (clientWidth ' +
          info.mainClientWidth +
          ' <= offsetWidth ' +
          info.mainOffsetWidth +
          ')'
      );
      assert.ok(
        Math.abs(info.mainLeft) <= 1,
        label + ': .app-main left edge is within 1px of 0 (got ' + info.mainLeft + ')'
      );
      assert.ok(
        Math.abs(info.mainRight - info.innerWidth) <= 1,
        label +
          ': .app-main right edge is within 1px of innerWidth (' +
          info.mainRight +
          ' vs ' +
          info.innerWidth +
          ')'
      );
      assert.ok(
        info.navPaddingBottom <= 5 && Math.abs(info.navPaddingBottom - 4) <= 1,
        label +
          ': #app-nav computed padding-bottom is 4px without safe-area extra (' +
          info.navPaddingBottom +
          ')'
      );
      assert.ok(
        Math.abs(info.navBottom - info.innerHeight) <= 1,
        label +
          ': bottom nav bar is flush at window.innerHeight (' +
          info.navBottom +
          ' vs ' +
          info.innerHeight +
          ')'
      );
      assert.ok(info.navLinks.length === 6, label + ': bottom nav has six links');
      for (const link of info.navLinks) {
        assert.ok(
          link.center >= info.navTop - 1 && link.center <= info.navBottom + 1,
          label + ': nav link vertical center stays inside the bar'
        );
        assert.ok(
          link.bottom <= info.navBottom + 1,
          label + ': nav link bottom stays inside the bar'
        );
      }
      const lastLink = info.navLinks[info.navLinks.length - 1];
      assert.ok(
        lastLink.bottom >= info.navBottom - info.navPaddingBottom - 1.5,
        label +
          ': last nav link sits at the bar bottom without a large empty strip (gap ' +
          (info.navBottom - lastLink.bottom) +
          ')'
      );
    }

    await measurePhoneGutters(
      '#/transactions',
      'tr[data-transaction-id]',
      'phone gutters scrolling transactions page'
    );
    await measurePhoneGutters('#/import', '#drop-zone', 'phone gutters short import page');

    // Session details modal at phone width (039).
    await gotoHash('#/settings/security', '#sessions-table tr[data-session-id]');
    await page.locator('#sessions-table tr[data-current="true"] button[data-action="session-details"]').click();
    await ctx.waitFor(page.locator('#session-details-modal'), 'phone session details modal', {
      timeout: 5000,
    });
    await ctx.waitFor(
      () => {
        const modal = document.querySelector('#session-details-modal');
        const dialog = modal ? modal.querySelector('.modal-dialog') : null;
        if (!modal || !modal.classList.contains('show') || !dialog) return false;
        const rect = dialog.getBoundingClientRect();
        return Math.abs(rect.width - window.innerWidth) <= 1.5 && Math.abs(rect.top) <= 1.5;
      },
      'phone session details dialog fills the phone viewport',
      { timeout: 5000 }
    );
    const phoneDetails = await page.evaluate(() => {
      const modal = document.querySelector('#session-details-modal');
      const dialog = modal.querySelector('.modal-dialog');
      const body = modal.querySelector('.modal-body');
      const code = modal.querySelector('#session-details-user-agent');
      const rect = dialog.getBoundingClientRect();
      return {
        width: rect.width,
        top: rect.top,
        height: rect.height,
        innerWidth: window.innerWidth,
        innerHeight: window.innerHeight,
        classes: dialog.className,
        bodyOverflowY: getComputedStyle(body).overflowY,
        codeText: code.textContent,
        codeWrap: getComputedStyle(code).overflowWrap,
        codeRect: code.getBoundingClientRect().toJSON(),
        bodyRect: body.getBoundingClientRect().toJSON(),
        scrollWidth: document.documentElement.scrollWidth,
        innerWidthDoc: window.innerWidth,
        closeAutofocus: modal.querySelector('#session-details-close').hasAttribute('data-autofocus'),
      };
    });
    assert.ok(
      Math.abs(phoneDetails.width - phoneDetails.innerWidth) <= 1.5,
      'phone session details dialog fills the viewport width (' +
        phoneDetails.width +
        ' vs ' +
        phoneDetails.innerWidth +
        ')'
    );
    assert.ok(
      Math.abs(phoneDetails.top) <= 1.5,
      'phone session details dialog top is 0 (got ' + phoneDetails.top + ')'
    );
    assert.ok(
      phoneDetails.classes.includes('modal-fullscreen-sm-down'),
      'phone session details dialog has modal-fullscreen-sm-down'
    );
    assert.ok(
      phoneDetails.classes.includes('modal-dialog-scrollable'),
      'phone session details dialog is scrollable'
    );
    assert.equal(phoneDetails.bodyOverflowY, 'auto', 'phone session details body scrolls vertically');
    assert.equal(phoneDetails.codeText, sessionDetailsUa, 'session details shows the full user agent');
    assert.ok(
      phoneDetails.codeWrap === 'anywhere' || phoneDetails.codeWrap === 'break-word',
      'user agent wraps inside the details code block (' + phoneDetails.codeWrap + ')'
    );
    assert.ok(
      phoneDetails.codeRect.right <= phoneDetails.bodyRect.right + 1 &&
        phoneDetails.codeRect.left >= phoneDetails.bodyRect.left - 1,
      'user agent code block stays inside the modal body'
    );
    assert.ok(
      phoneDetails.scrollWidth <= phoneDetails.innerWidthDoc,
      'phone session details modal has no page horizontal overflow'
    );
    await page.locator('#session-details-close').click();
    await ctx.waitFor(
      () => !document.querySelector('#session-details-modal'),
      'phone session details modal closed',
      { timeout: 5000 }
    );

    // Import route with a seeded mapping/preview step; performed last because
    // an uncommitted staged batch prompts on route leave.
    await gotoHash('#/import', '#drop-zone');
    await page.setInputFiles('#file-input', {
      name: 'statement.csv',
      mimeType: 'text/csv',
      buffer: Buffer.from(CSV_CONTENT),
    });
    await ctx.waitFor(page.locator('#to-preview:not([disabled])'), 'import map ready', { timeout: 15000 });
    await page.click('#to-preview');
    await ctx.waitFor(page.locator('#commit-button'), 'import preview ready', { timeout: 15000 });
    await ctx.waitFor(page.locator('#import-step .preview-table'), 'import preview table', {
      timeout: 15000,
    });
    await assertNoOverflow('#/import');
    // Reload to discard the in-memory staged import before continuing.
    await page.reload({ waitUntil: 'load' });
    await ctx.waitFor(page.locator('#drop-zone'), 'reloaded import file step', { timeout: 15000 });
    await dismissWhatsNew(1000);

    // --- Phase 2: phone stacked cards, hidden toggle, hold popup, labels ---
    await gotoHash('#/transactions', 'tr[data-transaction-id]');
    const phoneRowSelector = 'table.app-selectable-table tbody tr[data-transaction-id]';
    const hiddenToggle = await page.evaluate((sel) => {
      const row = document.querySelector(sel);
      const toggle = row.querySelector('.app-row-menu-toggle');
      const rect = toggle.getBoundingClientRect();
      const style = getComputedStyle(toggle);
      return {
        width: rect.width,
        height: rect.height,
        clip: style.clip,
        position: style.position,
        display: style.display,
        ariaLabel: toggle.getAttribute('aria-label'),
        title: toggle.getAttribute('title'),
      };
    }, phoneRowSelector);
    assert.ok(
      hiddenToggle.width <= 2 && hiddenToggle.height <= 2,
      'phone row menu toggle is visually hidden (' + hiddenToggle.width + 'x' + hiddenToggle.height + ')'
    );
    assert.ok(
      hiddenToggle.clip !== 'auto' || hiddenToggle.position === 'absolute',
      'phone row menu toggle uses sr-only clip/position'
    );
    assert.ok(hiddenToggle.display !== 'none', 'phone row menu toggle stays in the DOM and tab order');
    assert.equal(hiddenToggle.ariaLabel, 'Transaction actions', 'phone toggle keeps aria-label');
    assert.equal(hiddenToggle.title, 'Actions', 'phone toggle keeps title');

    // Keyboard Tab focuses the hidden toggle and reveals it at 44x44.
    let focusedToggle = false;
    for (let i = 0; i < 40; i++) {
      await page.keyboard.press('Tab');
      focusedToggle = await page.evaluate((sel) => {
        const toggle = document.querySelector(sel + ' .app-row-menu-toggle');
        return document.activeElement === toggle;
      }, phoneRowSelector);
      if (focusedToggle) break;
    }
    assert.ok(focusedToggle, 'Tab reaches the hidden phone row menu toggle');
    await page.waitForTimeout(100);
    const revealedToggle = await page.locator(phoneRowSelector + ' .app-row-menu-toggle').first().boundingBox();
    assert.ok(
      revealedToggle && revealedToggle.width >= 43.5 && revealedToggle.height >= 43.5,
      'keyboard :focus-visible reveals the phone toggle at 44x44 (' +
        (revealedToggle ? revealedToggle.width + 'x' + revealedToggle.height : 'missing') +
        ')'
    );
    await page.keyboard.press('Enter');
    await waitForOpenPopup(phoneRowSelector, 'Enter on focused phone toggle opens the popup');
    assert.equal(
      await page.evaluate(
        (sel) => document.querySelector(sel + ' .app-row-menu-toggle').getAttribute('aria-expanded'),
        phoneRowSelector
      ),
      'true',
      'Enter-opened phone popup sets aria-expanded'
    );

    // Fresh route, then hold the left mouse button for 600ms on the row title.
    await remountTransactions();
    const holdRowLocator = page.locator(phoneRowSelector).first();
    const cardHeightBefore = (await holdRowLocator.boundingBox()).height;
    await holdRow(phoneRowSelector, 600, '.app-cell-title');
    await waitForOpenPopup(phoneRowSelector, 'holding a phone transaction row opens its popup');
    const holdPopup = await popupInfo(phoneRowSelector);
    assertPopupComplete(holdPopup, 'phone hold popup');
    assert.equal(holdPopup.ariaExpanded, 'true', 'hold popup toggle aria-expanded is true');
    const cardHeightAfter = (await holdRowLocator.boundingBox()).height;
    assert.ok(
      cardHeightAfter <= cardHeightBefore + 1,
      'holding a row does not change card height (' + cardHeightAfter + ' <= ' + cardHeightBefore + ')'
    );
    assert.deepEqual(
      holdPopup.items.map((item) => item.text),
      ['Edit', 'Edit tags', 'Delete'],
      'hold popup has the same transaction actions'
    );
    await page.mouse.up();
    await page.waitForTimeout(120);
    const holdSelection = await page.evaluate((sel) => {
      const row = document.querySelector(sel);
      const checkbox = row.querySelector('input[data-action="select-transaction"]');
      const bulk = document.querySelector('#bulk-delete-button');
      return {
        checked: checkbox.checked,
        selected: row.classList.contains('app-row-selected'),
        bulkDisabled: bulk.disabled,
        bulkText: bulk.textContent.trim(),
      };
    }, phoneRowSelector);
    assert.equal(holdSelection.checked, false, 'hold does not check the transaction checkbox');
    assert.equal(holdSelection.selected, false, 'hold does not select the transaction row');
    assert.equal(holdSelection.bulkDisabled, true, 'hold leaves #bulk-delete-button disabled');
    assert.equal(holdSelection.bulkText, 'Delete selected', 'hold leaves bulk delete text unchanged');

    // The hold-opened popup stays open after release; hover highlights menu items.
    const popupHover = await page.evaluate((sel) => {
      const row = document.querySelector(sel);
      const list = row.querySelector('.app-row-menu-list.show');
      const item = list ? list.querySelector('.btn-group .btn') : null;
      const surfaceProbe = document.createElement('span');
      surfaceProbe.style.backgroundColor = 'var(--buu-surface)';
      document.body.appendChild(surfaceProbe);
      const surface = getComputedStyle(surfaceProbe).backgroundColor;
      surfaceProbe.remove();
      return {
        hasList: !!list,
        menuBg: list ? getComputedStyle(list).backgroundColor : null,
        surface: surface,
        itemRect: item ? item.getBoundingClientRect().toJSON() : null,
      };
    }, phoneRowSelector);
    assert.ok(popupHover.hasList, 'hold-opened popup remains open after mouse release');
    const tokensForHover = await tokenColors();
    await page.mouse.move(
      popupHover.itemRect.left + popupHover.itemRect.width / 2,
      popupHover.itemRect.top + popupHover.itemRect.height / 2
    );
    await page.waitForTimeout(350);
    const hoveredItemBg = await page.evaluate((sel) => {
      const item = document.querySelector(sel + ' .app-row-menu-list.show .btn-group .btn');
      return item ? getComputedStyle(item).backgroundColor : null;
    }, phoneRowSelector);
    assert.equal(
      hoveredItemBg,
      tokensForHover.accentSoft,
      'hovering a hold-opened popup item uses --buu-accent-soft (got ' + hoveredItemBg + ')'
    );
    assert.notEqual(
      hoveredItemBg,
      popupHover.menuBg,
      'hovered popup item background differs from the menu surface'
    );
    assert.notEqual(
      hoveredItemBg,
      popupHover.surface,
      'hovered popup item background differs from the surface token'
    );

    // Phone card geometry: amount aligns to the card's right content edge, no reserved actions column.
    const phoneCardGeometry = await page.evaluate((sel) => {
      const row = document.querySelector(sel);
      const rowStyle = getComputedStyle(row);
      const amount = row.querySelector('.app-cell-amount');
      const actionsCell = row.querySelector('td.app-col-actions');
      const rowRect = row.getBoundingClientRect();
      const amountRect = amount.getBoundingClientRect();
      const actionsStyle = getComputedStyle(actionsCell);
      return {
        rowRight: rowRect.right,
        rowPaddingRight: parseFloat(rowStyle.paddingRight),
        amountRight: amountRect.right,
        gridAreas: rowStyle.gridTemplateAreas,
        gridColumns: rowStyle.gridTemplateColumns,
        actionsPosition: actionsStyle.position,
        actionsTop: actionsStyle.top,
        actionsRight: actionsStyle.right,
      };
    }, phoneRowSelector);
    assert.equal(
      phoneCardGeometry.actionsPosition,
      'absolute',
      'phone actions cell is absolutely positioned'
    );
    assert.ok(
      phoneCardGeometry.gridAreas.includes('title amount') &&
        !phoneCardGeometry.gridAreas.includes('actions'),
      'phone transaction grid has no actions column (' + phoneCardGeometry.gridAreas + ')'
    );
    const contentRight = phoneCardGeometry.rowRight - phoneCardGeometry.rowPaddingRight;
    assert.ok(
      Math.abs(phoneCardGeometry.amountRight - contentRight) <= 2,
      'phone amount right edge matches card content edge (' +
        phoneCardGeometry.amountRight +
        ' vs ' +
        contentRight +
        ')'
    );
    await ctx.screenshot('transactions-390');

    // Monthly overview transaction rows match the Transactions page card spacing/typography.
    const spacingTxSelector = 'table.app-selectable-table tbody tr[data-transaction-id="' + marchTx + '"]';
    const transactionSpacing = await page.evaluate((sel) => {
      const row = document.querySelector(sel);
      const rowStyle = getComputedStyle(row);
      const sample = {};
      for (const cls of ['app-cell-title', 'app-cell-amount', 'app-cell-date', 'app-cell-tags']) {
        const cell = row.querySelector('.' + cls);
        const cellStyle = getComputedStyle(cell);
        sample[cls] = {
          paddingTop: cellStyle.paddingTop,
          paddingRight: cellStyle.paddingRight,
          paddingBottom: cellStyle.paddingBottom,
          paddingLeft: cellStyle.paddingLeft,
          fontSize: cellStyle.fontSize,
          fontWeight: cellStyle.fontWeight,
          lineHeight: cellStyle.lineHeight,
        };
      }
      return {
        padding: rowStyle.padding,
        columnGap: rowStyle.columnGap,
        rowGap: rowStyle.rowGap,
        marginBottom: rowStyle.marginBottom,
        height: row.getBoundingClientRect().height,
        cells: sample,
      };
    }, spacingTxSelector);
    await gotoHash(
      '#/reports/2026/03',
      '#monthly-transactions-card tr[data-transaction-id="' + marchTx + '"]'
    );
    await ctx.waitFor(
      page.locator('#monthly-transactions-card tr[data-transaction-id="' + marchTx + '"]'),
      'monthly rows'
    );
    const overviewSpacing = await page.evaluate((txId) => {
      const row = document.querySelector('#monthly-transactions-card tr[data-transaction-id="' + txId + '"]');
      const rowStyle = getComputedStyle(row);
      const sample = {};
      for (const cls of ['app-cell-title', 'app-cell-amount', 'app-cell-date', 'app-cell-tags']) {
        const cell = row.querySelector('.' + cls);
        const cellStyle = getComputedStyle(cell);
        sample[cls] = {
          paddingTop: cellStyle.paddingTop,
          paddingRight: cellStyle.paddingRight,
          paddingBottom: cellStyle.paddingBottom,
          paddingLeft: cellStyle.paddingLeft,
          fontSize: cellStyle.fontSize,
          fontWeight: cellStyle.fontWeight,
          lineHeight: cellStyle.lineHeight,
        };
      }
      return {
        padding: rowStyle.padding,
        columnGap: rowStyle.columnGap,
        rowGap: rowStyle.rowGap,
        marginBottom: rowStyle.marginBottom,
        height: row.getBoundingClientRect().height,
        cells: sample,
      };
    }, marchTx);
    assert.equal(overviewSpacing.padding, transactionSpacing.padding, 'overview row padding matches transactions');
    assert.equal(overviewSpacing.columnGap, transactionSpacing.columnGap, 'overview row column gap matches');
    assert.equal(overviewSpacing.rowGap, transactionSpacing.rowGap, 'overview row row gap matches');
    assert.equal(overviewSpacing.marginBottom, transactionSpacing.marginBottom, 'overview row bottom margin matches');
    assert.ok(
      Math.abs(overviewSpacing.height - transactionSpacing.height) <= 1,
      'overview row card height matches Transactions page (' +
        overviewSpacing.height +
        ' vs ' +
        transactionSpacing.height +
        ')'
    );
    assert.deepEqual(
      overviewSpacing.cells,
      transactionSpacing.cells,
      'overview transaction cell padding/typography matches the Transactions page'
    );
    await ctx.screenshot('monthly-390');

    await gotoHash('#/transactions', 'tr[data-transaction-id]');
    // Hover vs selected vs empty rows.
    await assertRowHoverSelectedAndEmpty();

    // Tags compact card structure and hold popup.
    await gotoHash('#/tags', 'tr[data-tag-id]');
    const tagsStacked = await page.evaluate(() => {
      const row = document.querySelector('tr[data-tag-id]');
      const table = row.closest('table');
      const thead = table.querySelector('thead');
      return {
        rowDisplay: getComputedStyle(row).display,
        theadDisplay: getComputedStyle(thead).display,
        stack: table.classList.contains('app-stack-table'),
      };
    });
    assert.ok(tagsStacked.stack, 'tags table has app-stack-table');
    assert.equal(tagsStacked.rowDisplay, 'grid', 'tags row is a grid card');
    assert.equal(tagsStacked.theadDisplay, 'none', 'tags thead is hidden on phones');
    await holdRow('tr[data-tag-id]', 600, '.app-cell-name');
    await waitForOpenPopup('tr[data-tag-id]', 'holding a phone tag row opens its popup');
    const tagPopup = await popupInfo('tr[data-tag-id]');
    assertPopupComplete(tagPopup, 'phone tag hold popup');
    assertPhoneToggleHidden(
      await phoneToggleState('tr[data-tag-id]'),
      'phone tag toggle during hold popup'
    );
    await page.mouse.up();
    await page.waitForTimeout(80);
    await page.locator('#app-topbar-title').click();
    await waitForNoOpenPopup('tr[data-tag-id]', 'phone tag popup closes when clicking outside');
    assertPhoneToggleHidden(
      await phoneToggleState('tr[data-tag-id]'),
      'phone tag toggle after popup close'
    );

    // Hard reload at phone width (039 0.8.1): hold-open keeps the hidden toggle hidden.
    await page.reload({ waitUntil: 'load' });
    await ctx.waitFor(page.locator('tr[data-tag-id]').first(), 'tags rows after hard reload', {
      timeout: 15000,
    });
    await dismissWhatsNew(800);
    assertPhoneToggleHidden(
      await phoneToggleState('tr[data-tag-id]'),
      'tag toggle after hard reload'
    );
    await holdRow('tr[data-tag-id]', 600, '.app-cell-name');
    await waitForOpenPopup('tr[data-tag-id]', 'hard-reload hold opens the tag popup');
    const reloadTagPopup = await popupInfo('tr[data-tag-id]');
    assertPopupComplete(reloadTagPopup, 'hard-reload phone tag hold popup');
    assert.equal(
      reloadTagPopup.ariaExpanded,
      'true',
      'hard-reload hold popup toggle aria-expanded is true'
    );
    assertPhoneToggleHidden(
      await phoneToggleState('tr[data-tag-id]'),
      'tag toggle during hard-reload hold popup'
    );
    await page.mouse.up();
    await page.waitForTimeout(120);
    assertPhoneToggleHidden(
      await phoneToggleState('tr[data-tag-id]'),
      'tag toggle after hard-reload hold release'
    );
    await page.locator('#app-topbar-title').click();
    await waitForNoOpenPopup('tr[data-tag-id]', 'hard-reload tag popup closes');
    assertPhoneToggleHidden(
      await phoneToggleState('tr[data-tag-id]'),
      'tag toggle after hard-reload popup close'
    );

    // Navigating away and back shows the same hidden toggle on hold-open.
    await gotoHash('#/transactions', 'tr[data-transaction-id]');
    await gotoHash('#/tags', 'tr[data-tag-id]');
    assertPhoneToggleHidden(
      await phoneToggleState('tr[data-tag-id]'),
      'tag toggle after navigating away and back'
    );
    await holdRow('tr[data-tag-id]', 600, '.app-cell-name');
    await waitForOpenPopup('tr[data-tag-id]', 'navigate-away hold opens the tag popup');
    const navTagPopup = await popupInfo('tr[data-tag-id]');
    assert.equal(
      navTagPopup.ariaExpanded,
      'true',
      'navigate-away hold popup toggle aria-expanded is true'
    );
    assertPhoneToggleHidden(
      await phoneToggleState('tr[data-tag-id]'),
      'tag toggle during navigate-away hold popup'
    );
    await page.mouse.up();
    await page.waitForTimeout(120);
    assertPhoneToggleHidden(
      await phoneToggleState('tr[data-tag-id]'),
      'tag toggle after navigate-away hold release'
    );
    await page.locator('#app-topbar-title').click();
    await waitForNoOpenPopup('tr[data-tag-id]', 'navigate-away tag popup closes');
    assertPhoneToggleHidden(
      await phoneToggleState('tr[data-tag-id]'),
      'tag toggle after navigate-away popup close'
    );

    // Rules and redaction compact labels/layout and second-rule popup clipping.
    await rulesAndRedactionLabels();

    // --- Phase 3: phone month rows short labels and large amounts ----------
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
      const buttons = Array.from(
        document.querySelectorAll('#months-card tr[data-month-row] button.app-month-link'),
        (button) => ({
          text: button.textContent.trim(),
          ariaLabel: button.getAttribute('aria-label'),
        })
      );
      const monthCell = document.querySelector('#months-card th[scope="row"][data-month="1"]');
      const numericCell = document.querySelector('#months-card tr[data-month-row="3"] td');
      const wrapper = document.querySelector('#months-card .table-responsive');
      return {
        hasRowsTable: !!table,
        headerCells: headerCells,
        rowCount: rows.length,
        firstRow: firstRow,
        buttons: buttons,
        monthWhiteSpace: monthCell ? getComputedStyle(monthCell).whiteSpace : null,
        numericFontVariant: numericCell ? getComputedStyle(numericCell).fontVariantNumeric : null,
        tableText: table ? table.textContent : '',
        hasDesktopTable: !!document.querySelector('#months-card table.app-month-table'),
        scrollWidth: wrapper ? wrapper.scrollWidth : null,
        clientWidth: wrapper ? wrapper.clientWidth : null,
        documentScrollWidth: document.documentElement.scrollWidth,
        innerWidth: window.innerWidth,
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
    assert.deepEqual(
      monthsInfo.buttons.map((button) => button.text),
      MONTH_SHORT,
      'phone month rows show short month labels Jan through Dec'
    );
    monthsInfo.buttons.forEach((button, index) => {
      assert.equal(
        button.ariaLabel,
        'View ' + MONTH_FULL[index] + ' 2026 transactions',
        'month ' + MONTH_SHORT[index] + ' keeps its full aria-label'
      );
    });
    assert.equal(monthsInfo.monthWhiteSpace, 'nowrap', 'phone month cell is nowrap');
    assert.equal(
      monthsInfo.numericFontVariant,
      'tabular-nums',
      'phone numeric month cells use tabular numbers'
    );
    assert.ok(
      monthsInfo.tableText.includes('$2,111.32'),
      'large amount $2,111.32 is rendered in the phone month rows'
    );
    assert.ok(
      monthsInfo.scrollWidth <= monthsInfo.clientWidth,
      'months card scrolls without horizontal overflow (' +
        monthsInfo.scrollWidth +
        ' <= ' +
        monthsInfo.clientWidth +
        ')'
    );
    assert.ok(
      monthsInfo.documentScrollWidth <= monthsInfo.innerWidth,
      'phone yearly report has no page horizontal overflow'
    );

    // Hovering a stacked month row highlights the whole row with --buu-surface-hover.
    const phoneMonthTokens = await tokenColors();
    await page.locator('#months-card tr[data-month-row="3"] td[data-month="3"]').first().hover();
    await page.waitForTimeout(120);
    const phoneMonthHover = await page.evaluate(() => {
      const row = document.querySelector('#months-card tr[data-month-row="3"]');
      const cells = row ? Array.from(row.querySelectorAll('th, td')) : [];
      const read = (el) => (el ? getComputedStyle(el).backgroundColor : null);
      return {
        rowClass: row ? row.classList.contains('app-month-hover') : false,
        rowBg: read(row),
        cellClasses: cells.map((el) => el.classList.contains('app-month-hover')),
        cellBgs: cells.map(read),
        highlightedRows: document.querySelectorAll('#months-card tr.app-month-hover').length,
      };
    });
    assert.ok(phoneMonthHover.rowClass, 'hovered stacked month row has app-month-hover');
    assert.equal(phoneMonthHover.highlightedRows, 1, 'exactly one stacked month row is highlighted');
    assert.equal(
      phoneMonthHover.rowBg,
      phoneMonthTokens.hover,
      'hovered stacked month row uses --buu-surface-hover (got ' + phoneMonthHover.rowBg + ')'
    );
    assert.equal(phoneMonthHover.cellBgs.length, 4, 'stacked month row has four highlighted cells');
    phoneMonthHover.cellClasses.forEach((marked, index) => {
      assert.ok(marked, 'stacked month cell ' + index + ' has app-month-hover');
    });
    phoneMonthHover.cellBgs.forEach((bg, index) => {
      assert.equal(
        bg,
        phoneMonthTokens.hover,
        'stacked month cell ' +
          index +
          ' uses --buu-surface-hover on hover (got ' +
          bg +
          ')'
      );
    });
    await page.mouse.move(1, 1);
    await page.waitForTimeout(80);

    // --- Phase 4: transaction row selection on phone and desktop -----------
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

    // --- Phase 5: reports, filters, chart heights, modal, toast, footer ----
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

    // --- Phase 6: breakpoint tiers at 576, 766, 1000, 1001, 1200, 1499 and 1500 ---
    await gotoHash('#/transactions', 'tr[data-transaction-id]');

    // 576: narrow tier keeps the 64px rail, stacked cards and visible toggle.
    await page.setViewportSize({ width: 576, height: 800 });
    await page.waitForTimeout(150);
    const narrow576 = await page.evaluate(() => {
      const nav = document.querySelector('#app-nav').getBoundingClientRect();
      const row = document.querySelector('#app table tbody tr[data-transaction-id]');
      const table = row.closest('table');
      const thead = table.querySelector('thead');
      const toggle = row.querySelector('.app-row-menu-toggle');
      const toggleRect = toggle.getBoundingClientRect();
      const footer = document.querySelector('#nav-footer-links');
      return {
        navWidth: nav.width,
        rowDisplay: getComputedStyle(row).display,
        theadDisplay: getComputedStyle(thead).display,
        toggleDisplay: getComputedStyle(toggle).display,
        toggleWidth: toggleRect.width,
        toggleHeight: toggleRect.height,
        navFooter: !!document.querySelector('#app-nav #nav-footer-links') || !!document.querySelector('#app-nav .app-footer-links'),
        footerParent: footer ? footer.parentElement.className : null,
      };
    });
    assert.ok(
      Math.abs(narrow576.navWidth - 64) <= 1,
      '576px sidebar is the 64px rail (got ' + narrow576.navWidth + ')'
    );
    assert.equal(narrow576.rowDisplay, 'grid', '576px tables are compact grid cards');
    assert.equal(narrow576.theadDisplay, 'none', '576px table thead is hidden');
    assert.equal(narrow576.toggleDisplay, 'inline-flex', '576px row menu toggle is visible');
    assert.ok(
      narrow576.toggleWidth >= 43.5 && narrow576.toggleHeight >= 43.5,
      '576px row menu toggle is at least 44x44 (' +
        narrow576.toggleWidth +
        'x' +
        narrow576.toggleHeight +
        ')'
    );
    assert.ok(!narrow576.navFooter, '576px rail has no footer links');
    assert.ok(
      narrow576.footerParent && narrow576.footerParent.includes('app-account-footer-item'),
      '576px footer links live in the account menu item'
    );
    await page.locator('#app table tbody tr[data-transaction-id] .app-row-menu-toggle').first().click();
    await waitForOpenPopup('#app table tbody tr[data-transaction-id]', '576px toggle opens popup');
    const popup576 = await popupInfo('#app table tbody tr[data-transaction-id]');
    assertPopupComplete(popup576, '576px row popup');

    // 766: stacked cards, visible toggle, no overlap, toggle and hold open popup.
    await remountTransactions();
    await page.setViewportSize({ width: 766, height: 800 });
    await page.waitForTimeout(150);
    const at766 = await page.evaluate(() => {
      const nav = document.querySelector('#app-nav').getBoundingClientRect();
      const row = document.querySelector('#app table tbody tr[data-transaction-id]');
      const toggle = row.querySelector('.app-row-menu-toggle');
      const toggleRect = toggle.getBoundingClientRect();
      return {
        navWidth: nav.width,
        rowDisplay: getComputedStyle(row).display,
        toggleDisplay: getComputedStyle(toggle).display,
        toggleWidth: toggleRect.width,
        toggleHeight: toggleRect.height,
      };
    });
    assert.ok(Math.abs(at766.navWidth - 64) <= 1, '766px sidebar is the 64px rail');
    assert.equal(at766.rowDisplay, 'grid', '766px tables are compact grid cards');
    assert.equal(at766.toggleDisplay, 'inline-flex', '766px row menu toggle is visible');
    assert.ok(
      at766.toggleWidth >= 43.5 && at766.toggleHeight >= 43.5,
      '766px row menu toggle is at least 44x44 (' +
        at766.toggleWidth +
        'x' +
        at766.toggleHeight +
        ')'
    );
    await assertNoOverlap(
      '#app table tbody tr[data-transaction-id]',
      '.app-col-actions .app-row-menu-toggle',
      '766px stacked card'
    );
    await assertNoOverflow('766px transactions');
    const toggle766 = page.locator('#app table tbody tr[data-transaction-id] .app-row-menu-toggle').first();
    await toggle766.click();
    await waitForOpenPopup('#app table tbody tr[data-transaction-id]', '766px toggle opens popup');
    const popup766 = await popupInfo('#app table tbody tr[data-transaction-id]');
    assertPopupComplete(popup766, '766px row popup');
    await toggle766.click();
    await waitForNoOpenPopup('#app table tbody tr[data-transaction-id]', '766px toggle closes popup');
    await holdRow('#app table tbody tr[data-transaction-id]', 600, '.app-cell-title');
    await waitForOpenPopup('#app table tbody tr[data-transaction-id]', '766px hold opens popup');
    const holdPopup766 = await popupInfo('#app table tbody tr[data-transaction-id]');
    assertPopupComplete(holdPopup766, '766px hold popup');
    await page.mouse.up();
    await page.waitForTimeout(80);

    // 1000: still stacked cards with the 64px rail and visible popup toggle.
    await remountTransactions();
    await page.setViewportSize({ width: 1000, height: 800 });
    await page.waitForTimeout(150);
    const at1000 = await page.evaluate(() => {
      const nav = document.querySelector('#app-nav').getBoundingClientRect();
      const row = document.querySelector('#app table tbody tr[data-transaction-id]');
      const table = row.closest('table');
      const thead = table.querySelector('thead');
      const toggle = row.querySelector('.app-row-menu-toggle');
      const toggleRect = toggle.getBoundingClientRect();
      return {
        navWidth: nav.width,
        rowDisplay: getComputedStyle(row).display,
        theadDisplay: getComputedStyle(thead).display,
        toggleDisplay: getComputedStyle(toggle).display,
        toggleWidth: toggleRect.width,
        toggleHeight: toggleRect.height,
        navFooter: !!document.querySelector('#app-nav #nav-footer-links') || !!document.querySelector('#app-nav .app-footer-links'),
      };
    });
    assert.ok(Math.abs(at1000.navWidth - 64) <= 1, '1000px sidebar is the 64px rail (got ' + at1000.navWidth + ')');
    assert.equal(at1000.rowDisplay, 'grid', '1000px tables are compact grid cards');
    assert.equal(at1000.theadDisplay, 'none', '1000px table thead is hidden');
    assert.equal(at1000.toggleDisplay, 'inline-flex', '1000px row menu toggle is visible');
    assert.ok(
      at1000.toggleWidth >= 43.5 && at1000.toggleHeight >= 43.5,
      '1000px row menu toggle is at least 44x44 (' + at1000.toggleWidth + 'x' + at1000.toggleHeight + ')'
    );
    assert.ok(!at1000.navFooter, '1000px rail has no footer links');
    await assertNoOverflow('1000px transactions');
    const toggle1000 = page.locator('#app table tbody tr[data-transaction-id] .app-row-menu-toggle').first();
    await toggle1000.click();
    await waitForOpenPopup('#app table tbody tr[data-transaction-id]', '1000px toggle opens popup');
    const popup1000 = await popupInfo('#app table tbody tr[data-transaction-id]');
    assertPopupComplete(popup1000, '1000px row popup');

    // 1001, 1200 and 1499: 64px rail, normal tables, icon-only row buttons, no overlap.
    await remountTransactions();
    await compactTierCheck(1001, 900, '1001px');
    // Holding a table row at >= 1001px does not open a popup.
    await holdRow('#app table tbody tr[data-transaction-id]', 600, '.app-cell-title');
    await page.mouse.up();
    await page.waitForTimeout(120);
    const wideMenuOpen = await page.evaluate(
      () => !!document.querySelector('#app table tbody tr[data-transaction-id] .app-row-menu-list.show')
    );
    assert.equal(wideMenuOpen, false, '1001px hold does not open a row popup');

    await compactTierCheck(1200, 800, '1200px');
    await compactTierCheck(1499, 800, '1499px');

    // 1500: full 248px sidebar with text row buttons.
    await page.setViewportSize({ width: 1500, height: 800 });
    await page.waitForTimeout(150);
    const desktopTier = await page.evaluate(() => {
      const nav = document.querySelector('#app-nav').getBoundingClientRect();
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
        navWidth: nav.width,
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
        scrollWidth: document.documentElement.scrollWidth,
        innerWidth: window.innerWidth,
      };
    });
    assert.ok(
      Math.abs(desktopTier.navWidth - 248) <= 1,
      '1500px sidebar is the full 248px sidebar (got ' + desktopTier.navWidth + ')'
    );
    assert.equal(desktopTier.rowDisplay, 'table-row', '1500px table rows render as table rows');
    assert.notEqual(desktopTier.theadDisplay, 'none', '1500px table thead is visible');
    assert.ok(desktopTier.theadHeight > 0, '1500px table thead has height');
    assert.equal(desktopTier.toggleDisplay, 'none', '1500px desktop row menu toggle is hidden');
    assert.ok(
      desktopTier.labelWidth > 8 && desktopTier.labelHeight > 4,
      '1500px row action labels are visible text (' + desktopTier.labelWidth + 'x' + desktopTier.labelHeight + ')'
    );
    assert.notEqual(desktopTier.labelPosition, 'absolute', '1500px row action label is in normal flow');
    assert.notEqual(desktopTier.labelDisplay, 'none', '1500px row action label display is visible');
    assert.equal(desktopTier.labelText, 'Edit', '1500px row action label text is Edit');
    assert.equal(desktopTier.iconDisplay, 'none', '1500px row action icons are hidden');
    assert.ok(!desktopTier.navFooter, '1500px sidebar has no footer links');
    assert.ok(
      desktopTier.scrollWidth <= desktopTier.innerWidth,
      '1500px transactions page has no horizontal overflow'
    );

    // Session details modal at desktop width (039).
    await gotoHash('#/settings/security', '#sessions-table tr[data-session-id]');
    await page
      .locator('#sessions-table tr[data-current="true"] button[data-action="session-details"]')
      .click();
    await ctx.waitFor(page.locator('#session-details-modal'), 'desktop session details modal', {
      timeout: 5000,
    });
    await ctx.waitFor(
      () => {
        const modal = document.querySelector('#session-details-modal');
        const dialog = modal ? modal.querySelector('.modal-dialog') : null;
        if (!modal || !modal.classList.contains('show') || !dialog) return false;
        const rect = dialog.getBoundingClientRect();
        return (
          rect.width > 0 &&
          rect.left > 0 &&
          rect.top > 0 &&
          rect.width < window.innerWidth - 20
        );
      },
      'desktop session details dialog is centered after transition',
      { timeout: 5000 }
    );
    const desktopDetails = await page.evaluate(() => {
      const modal = document.querySelector('#session-details-modal');
      const dialog = modal.querySelector('.modal-dialog');
      const code = modal.querySelector('#session-details-user-agent');
      const rect = dialog.getBoundingClientRect();
      const codeRect = code.getBoundingClientRect();
      return {
        left: rect.left,
        top: rect.top,
        width: rect.width,
        height: rect.height,
        innerWidth: window.innerWidth,
        innerHeight: window.innerHeight,
        classes: dialog.className,
        codeText: code.textContent,
        codeVisible: codeRect.width > 0 && codeRect.height > 0,
        codeWrap: getComputedStyle(code).overflowWrap,
        scrollWidth: document.documentElement.scrollWidth,
      };
    });
    assert.ok(
      desktopDetails.classes.includes('modal-dialog-centered'),
      'desktop session details dialog is centered'
    );
    assert.ok(
      desktopDetails.width < desktopDetails.innerWidth - 20,
      'desktop session details dialog is narrower than the viewport'
    );
    assert.ok(desktopDetails.left > 0, 'desktop session details dialog has a left margin');
    assert.ok(desktopDetails.top > 0, 'desktop session details dialog has a top margin');
    assert.equal(
      desktopDetails.codeText,
      sessionDetailsUa,
      'desktop session details shows the full user agent'
    );
    assert.ok(desktopDetails.codeVisible, 'desktop session details user agent is visible');
    assert.ok(
      desktopDetails.codeWrap === 'anywhere' || desktopDetails.codeWrap === 'break-word',
      'desktop user agent wraps inside the details code block'
    );
    assert.ok(
      desktopDetails.scrollWidth <= desktopDetails.innerWidth,
      'desktop session details modal has no page horizontal overflow'
    );
    await page.locator('#session-details-close').click();
    await ctx.waitFor(
      () => !document.querySelector('#session-details-modal'),
      'desktop session details modal closed',
      { timeout: 5000 }
    );

    // --- Phase 7: 042 non-phone document scroll and short auth viewport ----
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.waitForTimeout(150);
    await gotoHash('#/reports/2026', '#report-context');
    await ctx.waitFor(page.locator('#months-card'), 'desktop report months card', {
      timeout: 15000,
    });
    const desktopScrollModel = await page.evaluate(() => {
      const main = document.querySelector('.app-main');
      const mainStyle = getComputedStyle(main);
      return {
        bodyOverflowY: getComputedStyle(document.body).overflowY,
        mainOverflowY: mainStyle.overflowY,
        docScrollHeight: document.documentElement.scrollHeight,
        innerHeight: window.innerHeight,
      };
    });
    assert.notEqual(
      desktopScrollModel.bodyOverflowY,
      'hidden',
      'desktop body overflow is not hidden'
    );
    assert.ok(
      desktopScrollModel.mainOverflowY !== 'auto' && desktopScrollModel.mainOverflowY !== 'scroll',
      'desktop .app-main does not become a scroll container (overflow-y ' +
        desktopScrollModel.mainOverflowY +
        ')'
    );
    assert.ok(
      desktopScrollModel.docScrollHeight > desktopScrollModel.innerHeight,
      'desktop report page still scrolls the document'
    );
    await page.evaluate(() => {
      window.scrollTo(0, 40);
    });
    await ctx.waitFor(() => window.scrollY >= 39, 'desktop document scrolled via window.scrollTo', {
      timeout: 5000,
    });
    await page.evaluate(() => {
      window.scrollTo(0, 0);
    });

    // Hovering a desktop month column highlights every cell in that column.
    await ctx.waitFor(page.locator('#months-card table.app-month-table'), 'desktop months table', {
      timeout: 15000,
    });
    const desktopMonthTokens = await tokenColors();
    await page
      .locator('#months-card table.app-month-table tr[data-metric="net"] td[data-month="3"]')
      .first()
      .hover();
    await page.waitForTimeout(120);
    const desktopMonthHover = await page.evaluate(() => {
      const table = document.querySelector('#months-card table.app-month-table');
      const cells = table
        ? Array.from(table.querySelectorAll('th[data-month="3"], td[data-month="3"]'))
        : [];
      return {
        cellClasses: cells.map((el) => el.classList.contains('app-month-hover')),
        cellBgs: cells.map((el) => getComputedStyle(el).backgroundColor),
        highlighted: document.querySelectorAll('#months-card .app-month-hover').length,
      };
    });
    assert.equal(desktopMonthHover.cellBgs.length, 4, 'desktop month column has four cells');
    assert.equal(desktopMonthHover.highlighted, 4, 'all four desktop month cells are highlighted');
    desktopMonthHover.cellClasses.forEach((marked, index) => {
      assert.ok(marked, 'desktop month cell ' + index + ' has app-month-hover');
    });
    desktopMonthHover.cellBgs.forEach((bg, index) => {
      assert.equal(
        bg,
        desktopMonthTokens.hover,
        'desktop month cell ' +
          index +
          ' uses --buu-surface-hover on hover (got ' +
          bg +
          ')'
      );
    });
    await page.mouse.move(1, 1);
    await page.waitForTimeout(80);

    // Short phone auth viewport: .app-shell--auth scrolls and footer links remain reachable.
    await state.context.clearCookies();
    await page.setViewportSize({ width: 320, height: 480 });
    await page.waitForTimeout(150);
    await page.goto('about:blank');
    await ctx.open('#/login');
    await ctx.waitFor(page.locator('#login-form'), 'short phone login form', { timeout: 15000 });
    const authShellInfo = await page.evaluate(() => {
      const shell = document.querySelector('.app-shell--auth');
      const style = shell ? getComputedStyle(shell) : null;
      return {
        hasAuthShell: !!shell,
        overflowY: style ? style.overflowY : null,
        scrollHeight: shell ? shell.scrollHeight : 0,
        clientHeight: shell ? shell.clientHeight : 0,
      };
    });
    assert.ok(authShellInfo.hasAuthShell, 'short phone login renders .app-shell--auth');
    assert.equal(
      authShellInfo.overflowY,
      'auto',
      'auth shell is a vertical scroll container on phones'
    );
    await page.evaluate(() => {
      const shell = document.querySelector('.app-shell--auth');
      shell.scrollTop = shell.scrollHeight - shell.clientHeight;
    });
    await ctx.waitFor(
      () => {
        const shell = document.querySelector('.app-shell--auth');
        const footer = document.querySelector('#auth-footer-links');
        if (!shell || !footer) return false;
        const rect = footer.getBoundingClientRect();
        return (
          shell.scrollTop > 0 &&
          rect.top >= -1 &&
          rect.bottom <= window.innerHeight + 1 &&
          rect.left >= -1 &&
          rect.right <= window.innerWidth + 1
        );
      },
      'auth footer links revealed inside the short phone viewport',
      { timeout: 5000 }
    );
    const authFooterState = await page.evaluate(() => {
      const footer = document.querySelector('#auth-footer-links');
      const rect = footer.getBoundingClientRect();
      return {
        windowScrollY: window.scrollY,
        footerVisibleInside:
          rect.top >= -1 &&
          rect.bottom <= window.innerHeight + 1 &&
          rect.left >= -1 &&
          rect.right <= window.innerWidth + 1,
      };
    });
    assert.ok(
      authFooterState.footerVisibleInside,
      '#auth-footer-links is inside the short phone viewport'
    );
    assert.ok(
      Math.abs(authFooterState.windowScrollY) <= 0.01,
      'short phone auth page keeps window.scrollY at 0'
    );
  },
};
