import { describe, expect, test } from 'bun:test';
import { createHashQueue, PASSWORD_HASH_CONCURRENCY } from '../src/server/lib/hash-queue.js';

const tick = () => new Promise((resolve) => setTimeout(resolve, 5));

describe('password hash queue (021)', () => {
  test('PASSWORD_HASH_CONCURRENCY is 2', () => {
    expect(PASSWORD_HASH_CONCURRENCY).toBe(2);
  });

  test('runs queued tasks FIFO with at most 2 concurrent active tasks', async () => {
    const queue = createHashQueue(2);
    const order = [];
    let active = 0;
    let maxActive = 0;
    const tasks = [];
    for (let i = 0; i < 5; i++) {
      tasks.push(
        queue.run(async () => {
          active += 1;
          maxActive = Math.max(maxActive, active);
          order.push('start-' + i);
          await tick();
          active -= 1;
          order.push('end-' + i);
          return i * 2;
        })
      );
    }
    const results = await Promise.all(tasks);
    expect(results).toEqual([0, 2, 4, 6, 8]);
    expect(maxActive).toBe(2);
    expect(order).toEqual([
      'start-0',
      'start-1',
      'end-0',
      'start-2',
      'end-1',
      'start-3',
      'end-2',
      'start-4',
      'end-3',
      'end-4',
    ]);
  });

  test('a rejected task propagates without stalling the queue', async () => {
    const queue = createHashQueue(2);
    const first = queue.run(async () => {
      await tick();
      throw new Error('boom');
    });
    const second = queue.run(async () => 'ok');
    const third = queue.run(async () => 'later');
    await expect(first).rejects.toThrow('boom');
    expect(await second).toBe('ok');
    expect(await third).toBe('later');
  });
});
