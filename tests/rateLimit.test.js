import { describe, expect, test } from 'bun:test';
import {
  createRateLimiter,
  createTokenBucketLimiter,
  createRequestLimiter,
  extractClientKey,
} from '../src/server/lib/rate-limit.js';

describe('failed-auth per-client rate limiter (021)', () => {
  test('21st failure within the 15-minute window is limited; window expiry allows attempts again', () => {
    let now = 1_000_000;
    const limiter = createRateLimiter({
      windowMs: 900000,
      loginClientMax: 20,
      maxKeys: 10000,
      now: () => now,
    });
    for (let i = 0; i < 20; i++) {
      expect(limiter.check('direct').limited).toBe(false);
      limiter.recordFailure('direct');
    }
    const limited = limiter.check('direct');
    expect(limited.limited).toBe(true);
    expect(limited.retryAfterSec).toBe(900);
    expect(limited.retryAfterSec).toBeGreaterThan(0);

    now += 900000;
    expect(limiter.check('direct').limited).toBe(false);
    limiter.recordFailure('direct');
    expect(limiter.check('direct').limited).toBe(false);
  });

  test('keys are bounded and pruned', () => {
    let now = 5_000_000;
    const limiter = createRateLimiter({ windowMs: 1000, loginClientMax: 20, maxKeys: 2, now: () => now });
    limiter.recordFailure('a');
    limiter.recordFailure('b');
    limiter.recordFailure('c');
    expect(limiter.size()).toBeLessThanOrEqual(2);
    now += 1000;
    expect(limiter.check('a').limited).toBe(false);
    limiter.recordFailure('a');
    expect(limiter.size()).toBeLessThanOrEqual(2);
  });

  test('reset clears a single key', () => {
    let now = 6_000_000;
    const limiter = createRateLimiter({ windowMs: 900000, loginClientMax: 2, now: () => now });
    limiter.recordFailure('a');
    limiter.recordFailure('a');
    expect(limiter.check('a').limited).toBe(true);
    limiter.resetKey('a');
    expect(limiter.check('a').limited).toBe(false);
  });
});

describe('general token-bucket limiter (021)', () => {
  test('allows exactly capacity per instant, rejects without consuming, refills and bypasses when disabled', () => {
    let now = 10_000;
    const limiter = createTokenBucketLimiter({
      capacity: 3,
      refillPerSec: 2,
      maxKeys: 100,
      now: () => now,
    });
    expect(limiter.check('k').allowed).toBe(true);
    expect(limiter.check('k').allowed).toBe(true);
    expect(limiter.check('k').allowed).toBe(true);
    const rejected = limiter.check('k');
    expect(rejected.allowed).toBe(false);
    expect(rejected.retryAfterSec).toBeGreaterThanOrEqual(1);
    // Rejected request consumed no token: half a second gives one token.
    now += 500;
    expect(limiter.peek('k').allowed).toBe(true);
    expect(limiter.check('k').allowed).toBe(true);
    expect(limiter.check('k').allowed).toBe(false);
    now += 2000;
    expect(limiter.check('k').allowed).toBe(true);

    const disabled = createTokenBucketLimiter({
      capacity: 1,
      refillPerSec: 1,
      enabled: false,
      now: () => now,
    });
    expect(disabled.check('k').allowed).toBe(true);
    expect(disabled.check('k').allowed).toBe(true);
  });

  test('global and per-client request buckets are independent and bounded', () => {
    let now = 20_000;
    const limiter = createRequestLimiter({
      clientCapacity: 2,
      clientRefillPerSec: 1,
      globalCapacity: 3,
      globalRefillPerSec: 1,
      maxKeys: 2,
      now: () => now,
    });
    expect(limiter.check('a').allowed).toBe(true);
    expect(limiter.check('a').allowed).toBe(true);
    expect(limiter.check('a').allowed).toBe(false); // client a exhausted, global 1 left
    expect(limiter.check('b').allowed).toBe(true); // global used last token
    expect(limiter.check('c').allowed).toBe(false); // global exhausted
    expect(limiter.size()).toBeLessThanOrEqual(2);
    now += 1000;
    expect(limiter.check('b').allowed).toBe(true);

    const disabled = createRequestLimiter({
      enabled: false,
      clientCapacity: 1,
      globalCapacity: 1,
      now: () => now,
    });
    expect(disabled.check('x').allowed).toBe(true);
    expect(disabled.check('x').allowed).toBe(true);
  });
});

describe('limiter client key extraction (021)', () => {
  function req(headers) {
    return new Request('http://localhost/api/session', { headers: headers || {} });
  }

  test('trustProxy false ignores Fly-Client-IP and X-Forwarded-For', () => {
    expect(
      extractClientKey(req({ 'fly-client-ip': '203.0.113.9', 'x-forwarded-for': '198.51.100.7' }))
    ).toBe('direct');
    expect(extractClientKey(req({ 'fly-client-ip': '203.0.113.9' }), { trustProxy: false })).toBe('direct');
  });

  test('trustProxy true prefers Fly-Client-IP, else last XFF token, else direct', () => {
    expect(
      extractClientKey(req({ 'fly-client-ip': ' 203.0.113.9 ', 'x-forwarded-for': '1.1.1.1, 2.2.2.2' }), {
        trustProxy: true,
      })
    ).toBe('203.0.113.9');
    expect(extractClientKey(req({ 'x-forwarded-for': '1.1.1.1, 2.2.2.2, 198.51.100.7' }), { trustProxy: true })).toBe(
      '198.51.100.7'
    );
    expect(extractClientKey(req({}), { trustProxy: true })).toBe('direct');
  });
});
