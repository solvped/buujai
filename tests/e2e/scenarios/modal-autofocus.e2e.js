/**
 * E2E scenario `modal-autofocus` (020): the tag form modal focuses #tag-name
 * after the real Bootstrap transition and accepts typed input + Enter, and the
 * transaction edit modal focuses #edit-occurred-on while the date panel stays
 * hidden.
 */
export default {
  id: 'modal-autofocus',
  title: 'Modal open focuses the primary field in a real browser',

  /** @param {any} ctx */
  async run(ctx) {
    const { assert, state } = ctx;
    const { page, db } = state;

    await ctx.seedSession();
    const transactionId = await ctx.seedTransaction(db, {
      occurredOn: '2026-03-01',
      title: 'Modal focus fixture',
      amountMinor: -1234,
    });

    await ctx.open('#/tags');
    await ctx.waitFor(page.locator('#new-tag'), 'tags view', { timeout: 15000 });

    await page.evaluate(() => {
      window.__buujaiModalShown = false;
      document.addEventListener(
        'shown.bs.modal',
        function onShown() {
          window.__buujaiModalShown = true;
          document.removeEventListener('shown.bs.modal', onShown, true);
        },
        true
      );
    });

    await page.locator('#new-tag').click();
    await ctx.waitFor(page.locator('#tag-name'), 'tag form modal visible', { timeout: 10000 });
    await ctx.waitFor(() => window.__buujaiModalShown === true, 'tag modal transition complete', {
      timeout: 10000,
    });
    await ctx.waitFor(
      () => document.activeElement && document.activeElement.id === 'tag-name',
      'tag-name focused after modal shown',
      { timeout: 5000 }
    );

    const tagFocus = await page.evaluate(() => ({
      activeId: document.activeElement ? document.activeElement.id : null,
      closeFocused: document.activeElement === document.querySelector('#tags-modals .btn-close'),
    }));
    assert.equal(tagFocus.activeId, 'tag-name', 'tag form focuses #tag-name');
    assert.equal(tagFocus.closeFocused, false, 'tag form does not focus the close button');

    await page.keyboard.type('Groceries');
    await page.keyboard.press('Enter');
    await ctx.waitFor(
      () => {
        const rows = Array.from(document.querySelectorAll('tr[data-tag-id]'));
        return (
          rows.some((row) => (row.textContent || '').includes('Groceries')) &&
          !document.querySelector('#tag-name')
        );
      },
      'Enter creates the tag and closes the modal',
      { timeout: 10000 }
    );

    await page.evaluate(() => {
      window.location.hash = '#/transactions';
    });
    await ctx.waitFor(
      page.locator('tr[data-transaction-id="' + transactionId + '"] [data-action="edit-transaction"]'),
      'transaction edit action',
      { timeout: 15000 }
    );
    await page
      .locator('tr[data-transaction-id="' + transactionId + '"] [data-action="edit-transaction"]')
      .click();
    await ctx.waitFor(page.locator('#transaction-edit-modal'), 'edit transaction modal', {
      timeout: 10000,
    });
    await ctx.waitFor(
      () => {
        const modal = document.querySelector('#transaction-edit-modal');
        const active = document.activeElement;
        return (
          !!modal &&
          modal.classList.contains('show') &&
          !!active &&
          active.id === 'edit-occurred-on'
        );
      },
      'edit-occurred-on focused after modal shown',
      { timeout: 10000 }
    );

    const editFocus = await page.evaluate(() => ({
      activeId: document.activeElement ? document.activeElement.id : null,
      panelHidden: document.querySelector('#edit-occurred-on-panel').hidden === true,
      panelFocusContained: document
        .querySelector('#edit-occurred-on-panel')
        .contains(document.activeElement),
    }));
    assert.equal(editFocus.activeId, 'edit-occurred-on', 'edit modal focuses #edit-occurred-on');
    assert.equal(editFocus.panelHidden, true, 'focus does not open the date picker panel');
    assert.equal(editFocus.panelFocusContained, false, 'focus is not inside the hidden date panel');
  },
};
