/**
 * E2E scenario `transaction-comments` (040): real-browser checks for the
 * comment excerpt in the Transactions and monthly report tables at desktop and
 * 390x844 stacked-card widths: clamped to two lines, muted, inside the title
 * cell, no horizontal overflow, full comment in `title`, and no excerpt for a
 * comment-free row.
 */
const LONG_COMMENT = [
  'Split dinner with Sam and Alex',
  'Sam owes $42, pay back next week after the trip',
  'A third line that the two-line excerpt must clamp out',
  'https://example.com/a-very-long-unbroken-comment-token-that-should-wrap',
].join('\n');

export default {
  id: 'transaction-comments',
  title: 'Transaction comment excerpts in desktop and stacked-card tables',

  /** @param {any} ctx */
  async run(ctx) {
    const { assert, state } = ctx;
    const { page, db } = state;

    await ctx.seedSession();
    const withComment = await ctx.seedTransaction(db, {
      occurredOn: '2026-03-05',
      title: 'Split dinner',
      amountMinor: -8400,
      comment: LONG_COMMENT,
    });
    const plain = await ctx.seedTransaction(db, {
      occurredOn: '2026-03-06',
      title: 'Plain row',
      amountMinor: -500,
    });

    async function collect(label, opts) {
      const root = opts.root ? page.locator(opts.root) : page;
      await ctx.waitFor(
        root.locator('tr[data-transaction-id="' + withComment + '"]'),
        label + ': commented row',
        { timeout: 15000 }
      );
      await ctx.waitFor(
        page.locator('.app-transaction-comment[data-comment-for="' + withComment + '"]'),
        label + ': comment excerpt',
        { timeout: 15000 }
      );
      const info = await page.evaluate(
        ({ withCommentId, plainId, rootSelector }) => {
          const scope = rootSelector ? document.querySelector(rootSelector) : document;
          const el = scope.querySelector('.app-transaction-comment[data-comment-for="' + withCommentId + '"]');
          if (!el) return { exists: false };
          const cell = el.closest('td.app-cell-title');
          const row = el.closest('tr');
          const style = getComputedStyle(el);
          const probe = document.createElement('span');
          probe.style.color = getComputedStyle(document.documentElement)
            .getPropertyValue('--buu-muted')
            .trim();
          document.body.appendChild(probe);
          const mutedColor = getComputedStyle(probe).color;
          probe.remove();
          const rect = el.getBoundingClientRect();
          const cellRect = cell ? cell.getBoundingClientRect() : null;
          const cellStyle = cell ? getComputedStyle(cell) : null;
          const lineHeight = parseFloat(style.lineHeight) || 0;
          const cleanRow = scope.querySelector('tr[data-transaction-id="' + plainId + '"]');
          return {
            exists: true,
            text: el.textContent,
            title: el.getAttribute('title'),
            color: style.color,
            mutedColor,
            fontWeight: style.fontWeight,
            fontSize: parseFloat(style.fontSize),
            cellFontSize: cellStyle ? parseFloat(cellStyle.fontSize) : null,
            whiteSpace: style.whiteSpace,
            overflow: style.overflow,
            lineClamp: style.webkitLineClamp || style.lineClamp || '',
            lineHeight,
            clientHeight: el.clientHeight,
            scrollHeight: el.scrollHeight,
            rectLeft: rect.left,
            rectRight: rect.right,
            cellLeft: cellRect ? cellRect.left : null,
            cellRight: cellRect ? cellRect.right : null,
            cellScrollWidth: cell ? cell.scrollWidth : null,
            cellClientWidth: cell ? cell.clientWidth : null,
            visible: rect.width > 0 && rect.height > 0,
            inTitleCell: !!cell,
            rowDisplay: row ? getComputedStyle(row).display : null,
            cleanRowFound: !!cleanRow,
            cleanExcerpt: !!scope.querySelector('.app-transaction-comment[data-comment-for="' + plainId + '"]'),
            pageScrollWidth: document.documentElement.scrollWidth,
            innerWidth: window.innerWidth,
          };
        },
        {
          withCommentId: withComment,
          plainId: plain,
          rootSelector: opts.root || null,
        }
      );
      assert.ok(info.exists, label + ': excerpt exists');
      assert.equal(info.inTitleCell, true, label + ': excerpt is inside td.app-cell-title');
      assert.equal(info.text, LONG_COMMENT, label + ': excerpt text is the full comment');
      assert.equal(info.title, LONG_COMMENT, label + ': title attribute holds the full comment');
      assert.equal(info.color, info.mutedColor, label + ': excerpt uses --buu-muted');
      assert.equal(info.fontWeight, '400', label + ': excerpt is not bold');
      assert.ok(
        info.fontSize < info.cellFontSize,
        label + ': excerpt font size is smaller than the title cell'
      );
      assert.equal(info.whiteSpace, 'pre-line', label + ': excerpt preserves line breaks');
      assert.notEqual(info.overflow, 'visible', label + ': excerpt hides overflow');
      assert.equal(String(info.lineClamp), '2', label + ': excerpt clamps to two lines');
      assert.ok(info.visible, label + ': excerpt is visible');
      assert.ok(
        info.clientHeight <= Math.ceil(info.lineHeight * 2) + 2,
        label +
          ': excerpt height ' +
          info.clientHeight +
          ' is at most two lines (' +
          info.lineHeight * 2 +
          ')'
      );
      assert.ok(
        info.scrollHeight > info.clientHeight,
        label + ': long multiline comment is actually clamped'
      );
      assert.ok(
        info.rectLeft >= info.cellLeft - 1 && info.rectRight <= info.cellRight + 1,
        label + ': excerpt stays within the title cell bounds'
      );
      assert.ok(
        info.cellScrollWidth <= info.cellClientWidth + 1,
        label + ': title cell does not overflow horizontally'
      );
      assert.ok(
        info.pageScrollWidth <= info.innerWidth,
        label +
          ': no page-level horizontal scroll (' +
          info.pageScrollWidth +
          ' <= ' +
          info.innerWidth +
          ')'
      );
      assert.equal(info.cleanRowFound, true, label + ': comment-free row exists');
      assert.equal(info.cleanExcerpt, false, label + ': comment-free row has no excerpt element');
      if (opts.stacked) {
        assert.equal(info.rowDisplay, 'grid', label + ': row renders as a stacked card');
      }
      return info;
    }

    await page.setViewportSize({ width: 1280, height: 800 });
    await ctx.open('#/transactions');
    await collect('desktop transactions', { root: null });

    await ctx.open('#/reports/2026/03');
    await collect('desktop monthly report', { root: '#monthly-transactions-card' });

    await page.setViewportSize({ width: 390, height: 844 });
    await ctx.open('#/transactions');
    await collect('phone transactions', { root: null, stacked: true });

    await ctx.open('#/reports/2026/03');
    await collect('phone monthly report', { root: '#monthly-transactions-card', stacked: true });
  },
};
