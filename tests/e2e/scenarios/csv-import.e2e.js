/**
 * E2E scenario `csv-import`: upload a CSV with a preamble row, Map/Preview
 * steps, back to Map, commit encrypted import, result step and transactions
 * list.
 */
const CSV_CONTENT = [
  'Account statement export',
  'Date,Description,Amount',
  '2026-03-01,REWE Supermarket,-42.10',
  '2026-03-02,Cafe Central,-3.50',
  '2026-03-03,City Bus,-2.50',
  '',
].join('\n');

const TITLES = ['REWE Supermarket', 'Cafe Central', 'City Bus'];

export default {
  id: 'csv-import',
  title: 'CSV upload, map/preview, commit and imported transactions list',

  /** @param {any} ctx */
  async run(ctx) {
    const { assert, state } = ctx;
    const { page } = state;

    await ctx.seedSession();
    await ctx.open('#/import');
    await ctx.waitFor(
      () => !!document.querySelector('#file-input'),
      'import file input rendered',
      { timeout: 15000 }
    );

    await page.setInputFiles('#file-input', {
      name: 'statement.csv',
      mimeType: 'text/csv',
      buffer: Buffer.from(CSV_CONTENT),
    });

    await ctx.waitFor(page.locator('#opt-delimiter'), 'import map step delimiter', { timeout: 15000 });
    assert.equal(
      await page.locator('#opt-header-row').count(),
      0,
      'header row number input is absent'
    );
    assert.equal(
      ((await page.locator('#import-header-card .app-card-head .app-card-title').textContent()) || '').trim(),
      'Select header row',
      'header card title is Select header row'
    );
    assert.ok(
      ((await page.locator('#import-header-card').textContent()) || '').includes(
        'Rows above the selected header will be ignored.'
      ),
      'header card hint uses future tense'
    );
    assert.equal(
      await page.locator('#import-actions #to-preview').count(),
      1,
      'to-preview lives in the outside-cards action bar'
    );
    assert.equal(
      await page.locator('#to-preview').evaluate((el) => !!el.closest('.card')),
      false,
      'to-preview is not inside a card'
    );
    await ctx.waitFor(
      page.locator('#to-preview:not([disabled])'),
      'import map step continue button',
      { timeout: 15000 }
    );
    assert.equal(await page.locator('#opt-delimiter').inputValue(), ',', 'comma delimiter detected');
    assert.equal(
      await page.locator('input[name=headerRow]:checked').inputValue(),
      '2',
      'header radio detected after preamble'
    );
    assert.equal(await page.locator('#map-date').inputValue(), '0', 'date column mapped by default');
    assert.equal(await page.locator('#map-title').inputValue(), '1', 'title column mapped by default');
    assert.equal(await page.locator('#map-amount').inputValue(), '2', 'amount column mapped by default');

    await page.click('#to-preview');
    await ctx.waitFor(page.locator('#import-preview-table-card'), 'import preview step', {
      timeout: 15000,
    });
    assert.equal(
      ((await page.locator('#import-preview-summary-card .app-card-head .app-card-title').textContent()) || '').trim(),
      'Summary',
      'preview summary card has Summary title'
    );
    assert.equal(
      ((await page.locator('#import-preview-table-card .app-card-head .app-card-title').textContent()) || '').trim(),
      'Preview',
      'preview table card has Preview title'
    );
    assert.equal(
      await page.locator('#import-preview-table-card #opt-duplicates').count(),
      1,
      'duplicates switch lives in the preview table card head'
    );
    assert.equal(
      await page.locator('#import-preview-summary-card #opt-duplicates').count(),
      0,
      'duplicates switch is not in the summary card'
    );
    assert.equal(
      await page.locator('#import-preview-table-card #commit-button').count(),
      0,
      'commit button is not inside the preview table card'
    );
    assert.equal(
      await page.locator('#import-actions #back-to-map').count(),
      1,
      'back-to-map lives in the outside-cards action bar'
    );
    assert.equal(
      await page.locator('#import-actions #commit-button').count(),
      1,
      'commit button lives in the outside-cards action bar'
    );
    const previewLayout = await page.evaluate(() => {
      const step = document.querySelector('#import-step');
      const summary = document.querySelector('#import-preview-summary-card');
      const table = document.querySelector('#import-preview-table-card');
      const actions = document.querySelector('#import-actions');
      return {
        ids: Array.from(step.children).map((el) => el.id),
        actionsInCard: !!actions.closest('.card'),
        summaryTop: summary.getBoundingClientRect().top,
        tableTop: table.getBoundingClientRect().top,
        actionsTop: actions.getBoundingClientRect().top,
        tableBottom: table.getBoundingClientRect().bottom,
      };
    });
    assert.deepEqual(
      previewLayout.ids,
      ['import-preview-summary-card', 'import-preview-table-card', 'import-actions'],
      'preview renders summary, table, then actions in DOM order'
    );
    assert.equal(previewLayout.actionsInCard, false, 'preview actions sit outside the cards');
    assert.ok(
      previewLayout.summaryTop < previewLayout.tableTop &&
        previewLayout.actionsTop >= previewLayout.tableBottom,
      'preview actions sit below the cards'
    );
    const ignored = page.locator('#ignored-before-header');
    assert.ok(await ignored.isVisible(), 'hidden preamble note is visible');
    assert.equal(
      ((await ignored.textContent()) || '').trim(),
      '1 row above the header is ignored.',
      'hidden preamble note text'
    );
    assert.equal(
      await ignored.evaluate((el) => el.tagName === 'P' && !el.classList.contains('alert')),
      true,
      'hidden preamble note is a compact paragraph, not an alert'
    );

    await page.click('#back-to-map');
    await ctx.waitFor(page.locator('#to-preview'), 'import map step after back', {
      timeout: 15000,
    });
    assert.equal(
      await page.locator('input[name=headerRow]:checked').inputValue(),
      '2',
      'checked header radio preserved after back to map'
    );
    await page.click('#to-preview');

    await ctx.waitFor(
      page.locator('#commit-button:not([disabled])'),
      'import preview ready with commit enabled',
      { timeout: 15000 }
    );
    await page.click('#commit-button');

    await ctx.waitFor(page.locator('#start-over'), 'import result step', { timeout: 20000 });
    assert.equal(
      await page.locator('#import-actions #start-over').count(),
      1,
      'result start-over lives in the outside-cards action bar'
    );
    assert.equal(
      await page.locator('#start-over').evaluate((el) => !!el.closest('.card')),
      false,
      'result start-over is not inside a card'
    );
    assert.equal(
      await page.locator('#import-step a[href="#/transactions"]').count(),
      0,
      'result step has no Transactions link'
    );
    assert.equal(
      await page.locator('#import-step a[href^="#/reports/"]').count(),
      0,
      'result step has no Yearly report link'
    );
    const success = page.locator('#import-step .alert-success');
    assert.ok(await success.isVisible(), 'result step shows a success message');
    assert.ok(((await success.textContent()) || '').includes('Import complete.'), 'result success alert text');
    const firstCard = page.locator('#import-step .row .card').first();
    const importedCount = ((await firstCard.locator('.h3').textContent()) || '').trim();
    assert.equal(importedCount, '3', 'result step shows imported count 3');

    await page.click('#app-nav a[data-nav="transactions"]');
    await ctx.waitFor(
      () => document.querySelectorAll('#app table tbody tr[data-transaction-id]').length >= 3,
      'transactions table lists imported rows',
      { timeout: 15000 }
    );
    const pageText = await page.locator('#app').innerText();
    for (let i = 0; i < TITLES.length; i++) {
      assert.ok(
        pageText.includes(TITLES[i]),
        'transactions view lists imported title #' + (i + 1)
      );
    }
    const editButtons = page.locator('#app [data-action="edit-transaction"]');
    assert.ok((await editButtons.count()) >= 1, 'transaction row edit action is present');
    assert.ok(await editButtons.first().isVisible(), 'transaction row edit action is visible');
  },
};
