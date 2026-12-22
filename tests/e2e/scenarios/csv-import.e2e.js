/**
 * E2E scenario `csv-import`: upload a CSV with a preamble row, map/preview step,
 * commit encrypted import, result step and transactions list.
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
    await ctx.waitFor(page.locator('#opt-header-row'), 'import map step header row', { timeout: 15000 });
    assert.equal(await page.locator('#opt-delimiter').inputValue(), ',', 'comma delimiter detected');
    assert.equal(await page.locator('#opt-header-row').inputValue(), '2', 'header row detected after preamble');
    assert.equal(await page.locator('#map-date').inputValue(), '0', 'date column mapped by default');
    assert.equal(await page.locator('#map-title').inputValue(), '1', 'title column mapped by default');
    assert.equal(await page.locator('#map-amount').inputValue(), '2', 'amount column mapped by default');

    await ctx.waitFor(
      page.locator('#commit-button:not([disabled])'),
      'import preview ready with commit enabled',
      { timeout: 15000 }
    );
    await page.click('#commit-button');

    await ctx.waitFor(page.locator('#start-over'), 'import result step', { timeout: 20000 });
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
