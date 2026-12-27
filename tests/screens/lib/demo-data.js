/**
 * Deterministic, fictional demo dataset for the screenshot CLI (`031`).
 *
 * Domestic-CAD demo data: 8 tags, 7 tagging rules covering every match type,
 * and 35 transactions across January–November of `DEMO_YEAR` (expenses that
 * match the rules, untagged expenses, monthly payroll income and one positive
 * tagged refund). All names are fictional.
 */
import {
  assignTag,
  seedRecord,
  seedRule,
  seedTag,
  seedTransaction,
} from '../../browser/fixtures.js';
import {
  fixtureForDb,
  readEncryptedRecord,
  updateEncryptedRecord,
} from '../../browser/crypto-fixtures.js';

/** Fixed year used by the demo data and README scenes. */
export const DEMO_YEAR = 2026;

/** Demo account email (fixture password never printed or documented). */
export const DEMO_EMAIL = 'demo@example.com';

/** Fixed timestamp used where fixture helpers allow it (keeps records stable). */
export const DEMO_CREATED_AT = '2026-01-01T00:00:00.000Z';

/** Frozen process/browser clock for README scene captures (`last_seen_at`). */
export const DEMO_NOW = '2026-03-15T09:30:00.000Z';

/** Demo session `created_at` (two days before `DEMO_NOW`). */
export const DEMO_SESSION_SIGNED_IN = '2026-03-13T09:30:00.000Z';

/** Valid Firefox-on-Linux user agent stored on the README demo session. */
export const DEMO_USER_AGENT =
  'Mozilla/5.0 (X11; Linux x86_64; rv:133.0) Gecko/20100101 Firefox/133.0';

/** Fixed tag palette (first 8 colors of the app palette). */
export const DEMO_TAGS = [
  { name: 'Groceries', color: '#198754' },
  { name: 'Dining', color: '#0d6efd' },
  { name: 'Transport', color: '#dc3545' },
  { name: 'Utilities', color: '#fd7e14' },
  { name: 'Rent', color: '#6f42c1' },
  { name: 'Entertainment', color: '#20c997' },
  { name: 'Health', color: '#ffc107' },
  { name: 'Subscriptions', color: '#0dcaf0' },
];

/** Seven rules in priority order (100, 200, …), covering every match type. */
export const DEMO_RULES = [
  {
    tag: 'Groceries',
    match: 'contains',
    pattern: 'loblaws',
    flags: null,
    caseSensitive: false,
    priority: 100,
  },
  {
    tag: 'Transport',
    match: 'starts_with',
    pattern: 'TTC',
    flags: null,
    caseSensitive: false,
    priority: 200,
  },
  {
    tag: 'Subscriptions',
    match: 'regex',
    pattern: 'netflix|spotify',
    flags: 'i',
    caseSensitive: false,
    priority: 300,
  },
  {
    tag: 'Health',
    match: 'contains',
    pattern: 'Pharmacy',
    flags: null,
    caseSensitive: false,
    priority: 400,
  },
  {
    tag: 'Entertainment',
    match: 'contains',
    pattern: 'Cineplex',
    flags: null,
    caseSensitive: false,
    priority: 500,
  },
  {
    tag: 'Utilities',
    match: 'equals',
    pattern: 'Hydro One',
    flags: null,
    caseSensitive: false,
    priority: 600,
  },
  {
    tag: 'Rent',
    match: 'equals',
    pattern: 'Rent',
    flags: null,
    caseSensitive: false,
    priority: 700,
  },
];

/**
 * 35 fictional transactions (January–November 2026, 2–5 per month).
 * `tag` is the assigned tag name; `tagSource` defaults to `'rule'` (titles
 * match the rule for that tag) and the one manual case is explicit.
 */
export const DEMO_TRANSACTIONS = [
  // January
  { occurredOn: '2026-01-01', title: 'Payroll', amountMinor: 250000 },
  { occurredOn: '2026-01-05', title: 'Loblaws Grocery Run', amountMinor: -8450, tag: 'Groceries' },
  { occurredOn: '2026-01-15', title: 'Corner Bakery', amountMinor: -1250, tag: 'Dining', tagSource: 'manual' },
  // February
  { occurredOn: '2026-02-01', title: 'Payroll', amountMinor: 250000 },
  { occurredOn: '2026-02-05', title: 'Netflix Subscription', amountMinor: -1799, tag: 'Subscriptions' },
  { occurredOn: '2026-02-10', title: 'Shoppers Pharmacy', amountMinor: -4230, tag: 'Health' },
  // March
  { occurredOn: '2026-03-01', title: 'Payroll', amountMinor: 250000 },
  { occurredOn: '2026-03-03', title: 'Loblaws Supermarket', amountMinor: -11250, tag: 'Groceries' },
  { occurredOn: '2026-03-06', title: 'TTC Fare', amountMinor: -330, tag: 'Transport' },
  { occurredOn: '2026-03-12', title: 'Rent', amountMinor: -165000, tag: 'Rent' },
  { occurredOn: '2026-03-17', title: 'Cineplex Movie Night', amountMinor: -3200, tag: 'Entertainment' },
  // April
  { occurredOn: '2026-04-01', title: 'Payroll', amountMinor: 250000 },
  { occurredOn: '2026-04-03', title: 'Hydro One', amountMinor: -14200, tag: 'Utilities' },
  { occurredOn: '2026-04-15', title: 'Loblaws Refund', amountMinor: 1250, tag: 'Groceries' },
  // May
  { occurredOn: '2026-05-01', title: 'Payroll', amountMinor: 250000 },
  { occurredOn: '2026-05-06', title: 'TTC Monthly Pass', amountMinor: -15600, tag: 'Transport' },
  { occurredOn: '2026-05-12', title: 'Spotify Premium', amountMinor: -1199, tag: 'Subscriptions' },
  // June
  { occurredOn: '2026-06-01', title: 'Payroll', amountMinor: 250000 },
  { occurredOn: '2026-06-07', title: 'Cineplex Movie Night', amountMinor: -3100, tag: 'Entertainment' },
  { occurredOn: '2026-06-14', title: 'Farm Market', amountMinor: -4520 },
  // July
  { occurredOn: '2026-07-01', title: 'Payroll', amountMinor: 250000 },
  { occurredOn: '2026-07-04', title: 'Loblaws Grocery Run', amountMinor: -7650, tag: 'Groceries' },
  { occurredOn: '2026-07-10', title: 'Hydro One', amountMinor: -12100, tag: 'Utilities' },
  // August
  { occurredOn: '2026-08-01', title: 'Payroll', amountMinor: 250000 },
  { occurredOn: '2026-08-12', title: 'Shoppers Pharmacy', amountMinor: -3350, tag: 'Health' },
  { occurredOn: '2026-08-22', title: 'City Bike Repair', amountMinor: -6500 },
  // September
  { occurredOn: '2026-09-01', title: 'Payroll', amountMinor: 250000 },
  { occurredOn: '2026-09-06', title: 'Rent', amountMinor: -165000, tag: 'Rent' },
  { occurredOn: '2026-09-14', title: 'Netflix Subscription', amountMinor: -1799, tag: 'Subscriptions' },
  // October
  { occurredOn: '2026-10-01', title: 'Payroll', amountMinor: 250000 },
  { occurredOn: '2026-10-04', title: 'Loblaws Grocery Run', amountMinor: -8900, tag: 'Groceries' },
  { occurredOn: '2026-10-19', title: 'TTC Fare', amountMinor: -330, tag: 'Transport' },
  // November
  { occurredOn: '2026-11-01', title: 'Payroll', amountMinor: 250000 },
  { occurredOn: '2026-11-13', title: 'Shoppers Pharmacy', amountMinor: -4440, tag: 'Health' },
  { occurredOn: '2026-11-21', title: 'Cineplex Movie Night', amountMinor: -3000, tag: 'Entertainment' },
];

/**
 * Pin tag/rule createdAt/updatedAt fields to `DEMO_CREATED_AT` so demo records
 * are reproducible across fresh databases (the shared fixture helpers stamp
 * `new Date()`).
 * @param {import('bun:sqlite').Database} db
 * @param {string[]} ids
 */
async function pinTimestamps(db, ids) {
  const fixture = await fixtureForDb(db);
  if (!fixture) return;
  for (const id of ids) {
    const record = await readEncryptedRecord(db, fixture, id);
    if (!record) continue;
    const payload = Object.assign({}, record);
    delete payload.id;
    payload.createdAt = DEMO_CREATED_AT;
    if (Object.prototype.hasOwnProperty.call(payload, 'updatedAt')) {
      payload.updatedAt = DEMO_CREATED_AT;
    }
    await updateEncryptedRecord(db, fixture, id, payload);
  }
}

/**
 * Seed the deterministic demo dataset into an in-memory database that already
 * has the fixture vault/owner (or on a fresh database, which creates the
 * default fixture owner automatically). Returns record counts.
 * @param {import('bun:sqlite').Database} db
 * @returns {Promise<{tags: number, rules: number, transactions: number}>}
 */
export async function seedDemoData(db) {
  await seedRecord(db, 'account_settings', {
    currency: 'CAD',
    idleTimeoutMinutes: 30,
    updatedAt: DEMO_CREATED_AT,
  });

  const tagIdByName = {};
  const tagRecordIds = [];
  for (const tag of DEMO_TAGS) {
    const id = await seedTag(db, tag.name, tag.color);
    tagIdByName[tag.name] = id;
    tagRecordIds.push(id);
  }

  const ruleRecordIds = [];
  for (const rule of DEMO_RULES) {
    const id = await seedRule(db, {
      tagId: tagIdByName[rule.tag],
      match: rule.match,
      pattern: rule.pattern,
      flags: rule.flags,
      caseSensitive: rule.caseSensitive,
      priority: rule.priority,
      enabled: true,
    });
    ruleRecordIds.push(id);
  }

  for (const tx of DEMO_TRANSACTIONS) {
    const transactionId = await seedTransaction(db, {
      occurredOn: tx.occurredOn,
      title: tx.title,
      amountMinor: tx.amountMinor,
      currency: 'CAD',
      createdAt: DEMO_CREATED_AT,
    });
    if (tx.tag) {
      await assignTag(
        db,
        transactionId,
        tagIdByName[tx.tag],
        tx.tagSource === 'manual' ? 'manual' : 'rule',
        DEMO_CREATED_AT
      );
    }
  }

  await pinTimestamps(db, tagRecordIds.concat(ruleRecordIds));

  return {
    tags: DEMO_TAGS.length,
    rules: DEMO_RULES.length,
    transactions: DEMO_TRANSACTIONS.length,
  };
}
