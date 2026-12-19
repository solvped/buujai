import { describe, expect, test } from 'bun:test';
import { openDatabase } from '../../src/server/db/index.js';
import { createEnv, sleep } from './env.js';
import { seedRule, seedTag, seedTransaction } from './fixtures.js';

describe('frontend network surface — UI acceptance', () => {
  test('rules and tags views only call /api/... endpoints', async () => {
    const db = openDatabase(':memory:');
    const tag = seedTag(db, 'groceries');
    const tx = seedTransaction(db, { title: 'REWE', occurredOn: '2026-03-01' });
    seedRule(db, { tagId: tag, pattern: 'REWE' });

    const env = await createEnv({ hash: '#/rules', db });
    await env.waitFor(() => env.$('#rules-table tr[data-rule-id]'), { label: 'rules list' });

    // Toggle the rule via the UI.
    env.check(env.$('input[data-action=toggle]'), false);
    await env.settle(40);

    env.window.location.hash = '#/tags';
    await env.waitFor(() => env.$('tr[data-tag-id="' + tag + '"]'), { label: 'tags list' });

    env.window.location.hash = '#/transactions';
    await env.waitFor(() => env.$('tr[data-transaction-id="' + tx + '"]'), { label: 'transactions list' });

    expect(env.fetchLog.length).toBeGreaterThan(0);
    for (const call of env.fetchLog) {
      expect(call.url.startsWith('/api/')).toBe(true);
      expect(call.url).not.toContain('.hbs');
      expect(call.url).not.toContain('/templates/');
    }
  });

  test('report actions only call /api/... endpoints', async () => {
    const db = openDatabase(':memory:');
    const year = new Date().getFullYear();
    seedTransaction(db, { occurredOn: year + '-03-05', title: 'REWE', amountMinor: -1000 });

    const env = await createEnv({ hash: '#/reports/' + year, db });
    await env.waitFor(() => env.$('#monthly-bar') && env.$('th[data-month="3"] button.app-month-link'), {
      label: 'yearly report',
    });

    env.click(env.$('#series-toggle [data-series="income"]'));
    env.click(env.$('th[data-month="3"] button.app-month-link'));
    await sleep(50);

    expect(env.fetchLog.length).toBeGreaterThan(0);
    for (const call of env.fetchLog) {
      expect(call.url.startsWith('/api/')).toBe(true);
      expect(call.url).not.toContain('.hbs');
    }
  });
});
