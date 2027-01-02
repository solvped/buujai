import { describe, expect, test } from 'bun:test';
import { createEnv } from './env.js';

describe('browser harness', () => {
  test('history.pushState and replaceState fire no hashchange, setting the hash does', async () => {
    const env = await createEnv({ hash: '#/login', auth: false });
    await env.waitFor(() => env.$('#login-form'), { label: 'login form' });
    await env.settle(30);
    const seen = [];
    env.window.addEventListener('hashchange', () => seen.push(env.window.location.hash));

    env.window.history.pushState(null, '', '#/login?a=1');
    env.window.history.replaceState(null, '', '#/login?a=2');
    await env.settle(30);
    expect(env.window.location.hash).toBe('#/login?a=2');
    expect(seen).toEqual([]);

    env.window.location.hash = '#/login?a=3';
    await env.settle(30);
    expect(seen).toEqual(['#/login?a=3']);
  });
});
