/**
 * README scene `import-mapping`: empty account, uploaded fictional statement
 * showing the Map step with its File format, Column mapping and Select header
 * row cards (including an unused `Category` column) and the outside-cards
 * action bar.
 */
import { DEMO_NOW } from '../lib/demo-data.js';

const IMPORT_CSV = [
  'Date,Description,Category,Amount',
  '2026-03-01,Loblaws Supermarket,Groceries,-84.50',
  '2026-03-02,TTC Fare,Transport,-3.30',
  '2026-03-04,Netflix Subscription,Subscriptions,-17.99',
  '2026-03-06,Hydro One,Utilities,-142.00',
  '2026-03-08,Shoppers Pharmacy,Health,-42.30',
  '2026-03-10,Cineplex Movie Night,Entertainment,-32.00',
  '2026-03-12,Corner Bakery,Dining,-12.50',
  '2026-03-15,Rent,Housing,-1650.00',
  '2026-03-18,Farm Market,Groceries,-45.20',
  '2026-03-21,TTC Monthly Pass,Transport,-156.00',
  '2026-03-24,Spotify Premium,Subscriptions,-11.99',
  '2026-03-28,City Bike Repair,Transport,-65.00',
  '',
].join('\n');

export default {
  id: 'import-mapping',
  title: 'CSV import column mapping',
  seed: 'empty',
  fixedNow: DEMO_NOW,

  /** @param {any} ctx */
  async run(ctx) {
    const { page } = ctx;
    await ctx.open('#/import');
    await ctx.waitFor(
      () => !!document.querySelector('#file-input'),
      'import file input rendered',
      { timeout: ctx.timeout }
    );
    await page.setInputFiles('#file-input', {
      name: 'demo-statement.csv',
      mimeType: 'text/csv',
      buffer: Buffer.from(IMPORT_CSV, 'utf8'),
    });
    await ctx.waitFor(page.locator('#map-date'), 'date column mapping visible', {
      timeout: ctx.timeout,
    });
    await ctx.waitFor(page.locator('#map-title'), 'title column mapping visible', {
      timeout: ctx.timeout,
    });
    await ctx.waitFor(page.locator('#map-amount'), 'amount column mapping visible', {
      timeout: ctx.timeout,
    });
    await ctx.waitFor(
      () => {
        const date = document.querySelector('#map-date');
        const title = document.querySelector('#map-title');
        const amount = document.querySelector('#map-amount');
        return (
          !!date &&
          date.value === '0' &&
          !!title &&
          title.value === '1' &&
          !!amount &&
          amount.value === '3'
        );
      },
      'suggested mapping selected (date, title, amount)',
      { timeout: ctx.timeout }
    );
    await ctx.waitFor(page.locator('#to-preview'), 'continue to preview button visible', {
      timeout: ctx.timeout,
    });
    await ctx.waitFor(
      () => {
        const format = document.querySelector('#import-format-card');
        const mapping = document.querySelector('#import-mapping-card');
        const header = document.querySelector('#import-header-card');
        return !!format && !!mapping && !!header;
      },
      'three map cards rendered',
      { timeout: ctx.timeout }
    );
    await ctx.waitFor(
      () => {
        const title = document.querySelector('#import-header-card .app-card-head .app-card-title');
        const actions = document.querySelector('#import-actions');
        const button = actions && actions.querySelector('#to-preview');
        return (
          !!title &&
          title.textContent.trim() === 'Select header row' &&
          !!button &&
          !button.closest('.card')
        );
      },
      'header card title and outside-cards action bar rendered',
      { timeout: ctx.timeout }
    );
  },
};
