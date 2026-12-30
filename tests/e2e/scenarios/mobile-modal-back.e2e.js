/**
 * E2E scenario `mobile-modal-back` (044): at a 390x844 phone viewport, browser
 * Back closes a dismissible modal without changing the route or leaving a
 * backdrop/body lock; closing the modal via Cancel then pressing Back resumes
 * normal history navigation to the previous route.
 */
export default {
  id: 'mobile-modal-back',
  title: 'Browser Back closes an open modal on a phone and Cancel cleanup resumes navigation',

  /** @param {any} ctx */
  async run(ctx) {
    const { assert, state } = ctx;
    const { page, db } = state;

    await page.setViewportSize({ width: 390, height: 844 });
    await ctx.seedSession();
    const transactionId = await ctx.seedTransaction(db, {
      occurredOn: '2026-03-01',
      title: 'Mobile modal back fixture',
      amountMinor: -1234,
    });

    await ctx.open('#/transactions');
    await ctx.waitFor(
      page.locator('tr[data-transaction-id="' + transactionId + '"]'),
      'transactions view',
      { timeout: 15000 }
    );
    await page.evaluate(() => {
      window.location.hash = '#/tags';
    });
    await ctx.waitFor(page.locator('#new-tag'), 'tags view', { timeout: 15000 });
    const tagsUrl = page.url();
    assert.equal(new URL(tagsUrl).hash, '#/tags', 'tags route is active');

    // Opening the dismissible tag modal pushes a same-URL history sentinel.
    await page.locator('#new-tag').click();
    await ctx.waitFor(page.locator('#tag-form'), 'tag form modal', { timeout: 10000 });
    await ctx.waitFor(
      () => {
        const modal = document.querySelector('#tags-modals .modal');
        return (
          !!modal &&
          modal.classList.contains('show') &&
          typeof history.state === 'object' &&
          history.state !== null &&
          typeof history.state.__buujaiModal === 'string'
        );
      },
      'tag modal shown with history sentinel',
      { timeout: 5000 }
    );

    await page.goBack();
    await ctx.waitFor(
      () => {
        const modal = document.querySelector('#tags-modals .modal');
        return (
          !modal &&
          document.querySelectorAll('.modal-backdrop').length === 0 &&
          document.body.classList.contains('modal-open') === false
        );
      },
      'Back closed the modal and cleaned up the backdrop',
      { timeout: 10000 }
    );
    assert.equal(page.url(), tagsUrl, 'Back leaves the current route URL unchanged');
    assert.equal(await page.evaluate(() => window.location.hash), '#/tags', 'hash stays on #/tags');
    await ctx.waitFor(page.locator('#new-tag'), 'tags view still rendered', { timeout: 5000 });

    const afterBack = await page.evaluate(() => ({
      backdrops: document.querySelectorAll('.modal-backdrop').length,
      modalOpen: document.body.classList.contains('modal-open'),
      token:
        history.state && typeof history.state === 'object'
          ? history.state.__buujaiModal
          : undefined,
    }));
    assert.equal(afterBack.backdrops, 0, 'no modal backdrop remains after Back');
    assert.equal(afterBack.modalOpen, false, 'body does not carry modal-open after Back');
    assert.equal(afterBack.token, undefined, 'sentinel state is consumed after Back');
    await ctx.screenshot('modal-back-closed');

    // Reopen, close via Cancel (sentinel must be popped), then Back navigates.
    await page.locator('#new-tag').click();
    await ctx.waitFor(page.locator('#tag-form'), 'tag form modal reopened', { timeout: 10000 });
    await page
      .locator('#tags-modals .modal .modal-footer button[data-bs-dismiss="modal"]')
      .click();
    await ctx.waitFor(
      () => {
        const modal = document.querySelector('#tags-modals .modal');
        return (
          !modal &&
          document.querySelectorAll('.modal-backdrop').length === 0 &&
          document.body.classList.contains('modal-open') === false
        );
      },
      'Cancel closed the modal and cleaned up the backdrop',
      { timeout: 10000 }
    );
    await ctx.waitFor(
      () => {
        const stateValue = history.state;
        return !stateValue || typeof stateValue !== 'object' || !stateValue.__buujaiModal;
      },
      'Cancel removed the history sentinel',
      { timeout: 5000 }
    );
    assert.equal(page.url(), tagsUrl, 'Cancel leaves the current route URL unchanged');

    await page.goBack();
    await ctx.waitFor(
      (id) =>
        window.location.hash === '#/transactions' &&
        !!document.querySelector('tr[data-transaction-id="' + id + '"]'),
      'Back after Cancel navigates to the previous route',
      { timeout: 15000, arg: transactionId }
    );
    assert.equal(new URL(page.url()).hash, '#/transactions', 'Back reaches #/transactions');
    const finalState = await page.evaluate(() => ({
      backdrops: document.querySelectorAll('.modal-backdrop').length,
      modalOpen: document.body.classList.contains('modal-open'),
      modal: !!document.querySelector('#tags-modals .modal'),
    }));
    assert.equal(finalState.backdrops, 0, 'no backdrop after navigating Back');
    assert.equal(finalState.modalOpen, false, 'no modal-open class after navigating Back');
    assert.equal(finalState.modal, false, 'no modal remains after navigating Back');
  },
};
