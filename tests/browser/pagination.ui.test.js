import { describe, expect, test } from 'bun:test';
import { openDatabase } from '../../src/server/db/index.js';
import { createEnv } from './env.js';
import { seedRule, seedTag, seedTransaction } from './fixtures.js';

const YEAR = new Date().getFullYear();

function listCalls(env) {
  return env.fetchLog.filter((f) => f.url.startsWith('/api/transactions?') || f.url === '/api/transactions');
}

function paramsOf(url) {
  const index = url.indexOf('?');
  return new URLSearchParams(index === -1 ? '' : url.slice(index + 1));
}

async function seedTransactions(db, count, opts = {}) {
  const ids = [];
  for (let i = 0; i < count; i++) {
    ids.push(
      seedTransaction(db, {
        occurredOn: (opts.year || YEAR) + '-' + String(opts.month || 3).padStart(2, '0') + '-01',
        title: 'Tx ' + i,
        amountMinor: -1000 - i,
      })
    );
  }
  return ids;
}

describe('008 pagination — Transactions page', () => {
  test('60 transactions paginate at 50 with footer, disabled states and limit/offset params', async () => {
    const db = openDatabase(':memory:');
    await seedTransactions(db, 60);
    const env = await createEnv({ hash: '#/transactions', db });

    await env.waitFor(() => env.$$('tr[data-transaction-id]').length === 50, { label: 'page 1 rows' });
    expect(env.$('.app-card [data-pagination]')).toBeTruthy();
    expect(env.$('.app-card [data-pagination]').textContent.replace(/\s+/g, ' ')).toContain('1–50 of 60');
    expect(env.$('#page-prev').disabled).toBe(true);
    expect(env.$('#page-next').disabled).toBe(false);

    const first = listCalls(env)[0];
    expect(first).toBeTruthy();
    const params = paramsOf(first.url);
    expect(params.get('limit')).toBe('50');
    expect(params.get('offset')).toBe('0');
  });

  test('Next loads offset 50 and shows the remaining 10 rows', async () => {
    const db = openDatabase(':memory:');
    await seedTransactions(db, 60);
    const env = await createEnv({ hash: '#/transactions', db });
    await env.waitFor(() => env.$$('tr[data-transaction-id]').length === 50, { label: 'page 1 rows' });

    env.click(env.$('#page-next'));
    await env.waitFor(
      () => listCalls(env).some((f) => paramsOf(f.url).get('offset') === '50'),
      { label: 'offset=50 request' }
    );
    await env.waitFor(() => env.$$('tr[data-transaction-id]').length === 10, { label: 'page 2 rows' });

    expect(env.$('[data-pagination]').textContent.replace(/\s+/g, ' ')).toContain('51–60 of 60');
    expect(env.$('#page-prev').disabled).toBe(false);
    expect(env.$('#page-next').disabled).toBe(true);
  });

  test('hash query filters are sent on every page request', async () => {
    const db = openDatabase(':memory:');
    await seedTransactions(db, 60, { month: 3 });
    await seedTransactions(db, 5, { month: 4 });
    const env = await createEnv({ hash: '#/transactions?year=' + YEAR + '&month=3', db });

    await env.waitFor(() => env.$$('tr[data-transaction-id]').length === 50, { label: 'filtered page 1' });
    env.click(env.$('#page-next'));
    await env.waitFor(() => env.$$('tr[data-transaction-id]').length === 10, { label: 'filtered page 2' });

    const calls = listCalls(env);
    expect(calls.length).toBeGreaterThanOrEqual(2);
    for (const call of calls) {
      const params = paramsOf(call.url);
      expect(params.get('year')).toBe(String(YEAR));
      expect(params.get('month')).toBe('3');
    }
    expect(env.$('[data-pagination]').textContent.replace(/\s+/g, ' ')).toContain('51–60 of 60');
    for (const row of env.$$('tr[data-transaction-id]')) {
      expect(row.children[1].textContent.trim()).toBe(YEAR + '-03-01');
    }
  });

  test('deleting the single row on page 2 clamps the offset back to page 1', async () => {
    const db = openDatabase(':memory:');
    const ids = await seedTransactions(db, 51);
    const oldest = ids[0];
    const env = await createEnv({ hash: '#/transactions', db });
    await env.waitFor(() => env.$$('tr[data-transaction-id]').length === 50, { label: 'page 1' });

    env.click(env.$('#page-next'));
    await env.waitFor(() => env.$$('tr[data-transaction-id]').length === 1, { label: 'page 2 single row' });
    expect(env.$('tr[data-transaction-id="' + oldest + '"]')).toBeTruthy();

    env.click(env.$('tr[data-transaction-id="' + oldest + '"] [data-action="delete-transaction"]'));
    await env.waitFor(() => env.$('#delete-confirm-button'), { label: 'delete modal' });
    env.click(env.$('#delete-confirm-button'));

    await env.waitFor(
      () => listCalls(env).some((f) => paramsOf(f.url).get('offset') === '0'),
      { label: 'clamped offset=0 refetch' }
    );
    await env.waitFor(() => env.$$('tr[data-transaction-id]').length === 50, { label: 'page 1 after clamp' });
    expect(env.$('[data-pagination]').textContent.replace(/\s+/g, ' ')).toContain('1–50 of 50');
    expect(env.$('#page-next').disabled).toBe(true);
  });

  test('changing page clears the row selection', async () => {
    const db = openDatabase(':memory:');
    await seedTransactions(db, 60);
    const env = await createEnv({ hash: '#/transactions', db });
    await env.waitFor(() => env.$$('tr[data-transaction-id]').length === 50, { label: 'page 1' });

    const boxes = env.$$('input[data-action="select-transaction"]');
    env.check(boxes[0], true);
    env.check(boxes[1], true);
    expect(env.$('#bulk-delete-button').textContent.trim()).toBe('Delete selected (2)');
    expect(env.$('#bulk-delete-button').disabled).toBe(false);

    env.click(env.$('#page-next'));
    await env.waitFor(() => env.$$('tr[data-transaction-id]').length === 10, { label: 'page 2' });

    const bulk = env.$('#bulk-delete-button');
    expect(bulk.disabled).toBe(true);
    expect(bulk.textContent.trim()).toBe('Delete selected');
    for (const box of env.$$('input[data-action="select-transaction"]')) {
      expect(box.checked).toBe(false);
    }
  });

  test('an empty transactions list renders the empty row and no pagination footer', async () => {
    const env = await createEnv({ hash: '#/transactions', db: openDatabase(':memory:') });
    await env.waitFor(
      () => env.$('#app').textContent.includes('No transactions yet. Import a CSV first.'),
      { label: 'empty row' }
    );
    expect(env.$('[data-pagination]')).toBeNull();
    expect(env.$('#page-prev')).toBeNull();
    expect(env.$('#page-next')).toBeNull();
  });
});

describe('008 pagination — Tags page', () => {
  function seedTags(db, count) {
    const ids = [];
    for (let i = 0; i < count; i++) {
      ids.push(seedTag(db, 'tag-' + String(i).padStart(2, '0')));
    }
    return ids;
  }

  test('60 tags paginate client-side at 50', async () => {
    const db = openDatabase(':memory:');
    seedTags(db, 60);
    const env = await createEnv({ hash: '#/tags', db });
    await env.waitFor(() => env.$$('tr[data-tag-id]').length === 50, { label: 'tags page 1' });

    expect(env.$('[data-pagination]').textContent.replace(/\s+/g, ' ')).toContain('1–50 of 60');
    expect(env.$('#page-prev').disabled).toBe(true);
    expect(env.$('#page-next').disabled).toBe(false);
  });

  test('Next/Previous change pages without any API request', async () => {
    const db = openDatabase(':memory:');
    seedTags(db, 60);
    const env = await createEnv({ hash: '#/tags', db });
    await env.waitFor(() => env.$$('tr[data-tag-id]').length === 50, { label: 'tags page 1' });
    const callsBefore = env.fetchLog.length;

    env.click(env.$('#page-next'));
    await env.waitFor(() => env.$$('tr[data-tag-id]').length === 10, { label: 'tags page 2' });
    expect(env.$('[data-pagination]').textContent.replace(/\s+/g, ' ')).toContain('51–60 of 60');
    await env.settle(20);
    expect(env.fetchLog.length).toBe(callsBefore);

    env.click(env.$('#page-prev'));
    await env.waitFor(() => env.$$('tr[data-tag-id]').length === 50, { label: 'tags back to page 1' });
    expect(env.$('[data-pagination]').textContent.replace(/\s+/g, ' ')).toContain('1–50 of 60');
    await env.settle(20);
    expect(env.fetchLog.length).toBe(callsBefore);
  });

  test('merge modal offers tags from all pages', async () => {
    const db = openDatabase(':memory:');
    const ids = seedTags(db, 60);
    const env = await createEnv({ hash: '#/tags', db });
    await env.waitFor(() => env.$$('tr[data-tag-id]').length === 50, { label: 'tags page 1' });

    env.click(env.$('tr[data-tag-id] [data-action="merge"]'));
    await env.waitFor(() => env.$('#merge-target'), { label: 'merge modal' });
    const options = Array.from(env.$('#merge-target').querySelectorAll('option'))
      .map((o) => o.getAttribute('value'))
      .filter(Boolean);
    expect(options.length).toBe(59);
    expect(options).toContain(String(ids[59]));
    expect(env.$('#merge-target').textContent).toContain('tag-59');
  });

  test('deleting the single tag on page 2 clamps back to page 1', async () => {
    const db = openDatabase(':memory:');
    seedTags(db, 51);
    const env = await createEnv({ hash: '#/tags', db });
    await env.waitFor(() => env.$$('tr[data-tag-id]').length === 50, { label: 'tags page 1' });

    env.click(env.$('#page-next'));
    await env.waitFor(() => env.$$('tr[data-tag-id]').length === 1, { label: 'tags page 2' });
    env.click(env.$('tr[data-tag-id] [data-action="delete"]'));

    await env.waitFor(() => env.$$('tr[data-tag-id]').length === 50, { label: 'clamped tags page 1' });
    expect(env.$('[data-pagination]').textContent.replace(/\s+/g, ' ')).toContain('1–50 of 50');
    expect(env.$('#page-next').disabled).toBe(true);
  });

  test('an empty tags list renders the empty row and no pagination footer', async () => {
    const env = await createEnv({ hash: '#/tags', db: openDatabase(':memory:') });
    await env.waitFor(() => env.$('#app').textContent.includes('No tags yet.'), { label: 'empty tags' });
    expect(env.$('[data-pagination]')).toBeNull();
    expect(env.$('#page-next')).toBeNull();
  });
});

describe('008 pagination — Rules page', () => {
  function seedRules(db, count) {
    const tag = seedTag(db, 'groceries');
    const ids = [];
    for (let i = 0; i < count; i++) {
      ids.push(seedRule(db, { tagId: tag, pattern: 'rule-' + String(i).padStart(2, '0') }));
    }
    return ids;
  }

  test('60 rules paginate client-side at 50', async () => {
    const db = openDatabase(':memory:');
    seedRules(db, 60);
    const env = await createEnv({ hash: '#/rules', db });
    await env.waitFor(() => env.$$('#rules-table tr[data-rule-id]').length === 50, { label: 'rules page 1' });

    expect(env.$('[data-pagination]').textContent.replace(/\s+/g, ' ')).toContain('1–50 of 60');
    expect(env.$('#page-prev').disabled).toBe(true);
    expect(env.$('#page-next').disabled).toBe(false);
  });

  test('Next changes pages without any API request', async () => {
    const db = openDatabase(':memory:');
    seedRules(db, 60);
    const env = await createEnv({ hash: '#/rules', db });
    await env.waitFor(() => env.$$('#rules-table tr[data-rule-id]').length === 50, { label: 'rules page 1' });
    const callsBefore = env.fetchLog.length;

    env.click(env.$('#page-next'));
    await env.waitFor(() => env.$$('#rules-table tr[data-rule-id]').length === 10, { label: 'rules page 2' });
    expect(env.$('[data-pagination]').textContent.replace(/\s+/g, ' ')).toContain('51–60 of 60');
    await env.settle(20);
    expect(env.fetchLog.length).toBe(callsBefore);
  });

  test('reordering page 2 sends all 60 ids in the new global order', async () => {
    const db = openDatabase(':memory:');
    const ids = seedRules(db, 60);
    const env = await createEnv({ hash: '#/rules', db });
    await env.waitFor(() => env.$$('#rules-table tr[data-rule-id]').length === 50, { label: 'rules page 1' });

    env.click(env.$('#page-next'));
    await env.waitFor(() => env.$$('#rules-table tr[data-rule-id]').length === 10, { label: 'rules page 2' });
    const rows = env.$$('#rules-table tr[data-rule-id]');
    const sourceId = Number(rows[0].getAttribute('data-rule-id'));
    const targetId = Number(rows[1].getAttribute('data-rule-id'));

    rows[0].dispatchEvent(new env.window.Event('dragstart', { bubbles: true }));
    rows[1].dispatchEvent(new env.window.Event('dragover', { bubbles: true, cancelable: true }));
    rows[1].dispatchEvent(new env.window.Event('drop', { bubbles: true, cancelable: true }));

    await env.waitFor(
      () => env.fetchLog.some((f) => f.method === 'POST' && f.url === '/api/tag-rules/reorder'),
      { label: 'reorder request' }
    );
    const call = env.fetchLog.find((f) => f.method === 'POST' && f.url === '/api/tag-rules/reorder');
    const body = JSON.parse(call.body);
    expect(body.ids.length).toBe(60);
    expect(body.ids.slice().sort((a, b) => a - b)).toEqual(ids.slice().sort((a, b) => a - b));
    expect(body.ids.indexOf(targetId)).toBeLessThan(body.ids.indexOf(sourceId));

    await env.waitFor(() => env.$$('#rules-table tr[data-rule-id]').length === 10, {
      label: 'still on a valid page after reload',
    });
    expect(env.$('[data-pagination]').textContent.replace(/\s+/g, ' ')).toContain('51–60 of 60');
  });

  test('deleting the single rule on page 2 clamps back to page 1', async () => {
    const db = openDatabase(':memory:');
    seedRules(db, 51);
    const env = await createEnv({ hash: '#/rules', db });
    await env.waitFor(() => env.$$('#rules-table tr[data-rule-id]').length === 50, { label: 'rules page 1' });

    env.click(env.$('#page-next'));
    await env.waitFor(() => env.$$('#rules-table tr[data-rule-id]').length === 1, { label: 'rules page 2' });
    env.click(env.$('#rules-table tr[data-rule-id] [data-action="delete"]'));

    await env.waitFor(() => env.$$('#rules-table tr[data-rule-id]').length === 50, {
      label: 'clamped rules page 1',
    });
    expect(env.$('[data-pagination]').textContent.replace(/\s+/g, ' ')).toContain('1–50 of 50');
    expect(env.$('#page-next').disabled).toBe(true);
  });

  test('an empty rules list renders the empty row and no pagination footer', async () => {
    const env = await createEnv({ hash: '#/rules', db: openDatabase(':memory:') });
    await env.waitFor(() => env.$('#app').textContent.includes('No rules yet.'), { label: 'empty rules' });
    expect(env.$('[data-pagination]')).toBeNull();
    expect(env.$('#page-next')).toBeNull();
  });
});
