/**
 * In-memory rate limiters (021):
 * - failed-auth per-client limiter (20 failures / 15 min by default),
 * - general token-bucket request limiter (per-client + global) for every HTTP
 *   request, with an injectable clock for tests.
 *
 * Buckets store only bounded metadata (key + tiny counters/timestamps) and are
 * per `createFetchHandler` instance (reset on restart).
 */

export const FAILED_AUTH_WINDOW_MS = 900000;
export const FAILED_AUTH_CLIENT_MAX = 20;
export const FAILED_AUTH_MAX_KEYS = 10000;

export const REQUEST_LIMIT_CLIENT_CAPACITY = 300;
export const REQUEST_LIMIT_CLIENT_REFILL_PER_SEC = 30;
export const REQUEST_LIMIT_GLOBAL_CAPACITY = 600;
export const REQUEST_LIMIT_GLOBAL_REFILL_PER_SEC = 100;
export const REQUEST_LIMIT_MAX_KEYS = 10000;

/**
 * Extract a rate-limit client key from the request.
 * With `trustProxy`: trimmed `Fly-Client-IP`, else the last comma-separated
 * `X-Forwarded-For` token, else `direct`. Without `trustProxy`: always
 * `direct`.
 * @param {Request} request
 * @param {{trustProxy?: boolean}} [options]
 * @returns {string}
 */
export function extractClientKey(request, options = {}) {
  const trustProxy = !!(options && options.trustProxy);
  if (!trustProxy) return 'direct';
  const headers = request?.headers;
  const get = (name) => (headers && typeof headers.get === 'function' ? headers.get(name) : null);
  const fly = get('fly-client-ip');
  if (typeof fly === 'string' && fly.trim()) return fly.trim();
  const xff = get('x-forwarded-for');
  if (typeof xff === 'string' && xff.trim()) {
    const parts = xff.split(',');
    const last = parts[parts.length - 1].trim();
    if (last) return last;
  }
  return 'direct';
}

export { extractClientKey as clientKeyFromRequest, extractClientKey as getClientKey };

/**
 * Per-key failed-attempt window limiter.
 * @param {{windowMs?: number, loginClientMax?: number, maxKeys?: number, now?: () => number}} [options]
 */
export function createRateLimiter(options = {}) {
  const windowMs = Number.isFinite(options.windowMs) ? options.windowMs : FAILED_AUTH_WINDOW_MS;
  const max = Number.isFinite(options.loginClientMax)
    ? options.loginClientMax
    : Number.isFinite(options.maxFailures)
      ? options.maxFailures
      : FAILED_AUTH_CLIENT_MAX;
  const maxKeys = Number.isFinite(options.maxKeys) ? options.maxKeys : FAILED_AUTH_MAX_KEYS;
  const now = typeof options.now === 'function' ? options.now : () => Date.now();
  /** @type {Map<string, {count: number, resetAt: number}>} */
  const buckets = new Map();

  function prune(t) {
    for (const [key, entry] of buckets) {
      if (entry.resetAt <= t) buckets.delete(key);
    }
  }

  function getEntry(key, t) {
    const entry = buckets.get(key);
    if (!entry) return null;
    if (entry.resetAt <= t) {
      buckets.delete(key);
      return null;
    }
    return entry;
  }

  function limitedResult(entry, t) {
    return {
      limited: true,
      allowed: false,
      retryAfterSec: Math.max(1, Math.ceil((entry.resetAt - t) / 1000)),
    };
  }

  /**
   * Check whether `key` has reached its failure limit (does not record).
   * @param {string} key
   * @returns {{limited: boolean, allowed: boolean, retryAfterSec: number}}
   */
  function check(key) {
    const t = now();
    const entry = getEntry(key, t);
    if (entry && entry.count >= max) return limitedResult(entry, t);
    return { limited: false, allowed: true, retryAfterSec: 0 };
  }

  /**
   * Record one failure for `key`.
   * @param {string} key
   * @returns {{limited: boolean, allowed: boolean, retryAfterSec: number}}
   */
  function recordFailure(key) {
    const t = now();
    prune(t);
    let entry = getEntry(key, t);
    if (!entry) {
      if (buckets.size >= maxKeys) {
        prune(t);
        if (buckets.size >= maxKeys) {
          const oldest = buckets.keys().next().value;
          if (oldest !== undefined) buckets.delete(oldest);
        }
      }
      entry = { count: 0, resetAt: t + windowMs };
      buckets.set(key, entry);
    }
    entry.count += 1;
    if (entry.count >= max) return limitedResult(entry, t);
    return { limited: false, allowed: true, retryAfterSec: 0 };
  }

  /**
   * Clear one key's failure bucket (e.g. after a successful verification), or
   * all buckets when called without a key.
   * @param {string} [key]
   */
  function reset(key) {
    if (key === undefined) buckets.clear();
    else buckets.delete(key);
  }

  function size() {
    return buckets.size;
  }

  return {
    check,
    isLimited: check,
    recordFailure,
    record: recordFailure,
    resetKey: reset,
    reset,
    resetAll: reset,
    clear: reset,
    size,
  };
}

/**
 * Token bucket limiter over arbitrary keys.
 * @param {{capacity?: number, refillPerSec?: number, maxKeys?: number, enabled?: boolean, now?: () => number}} [options]
 */
export function createTokenBucketLimiter(options = {}) {
  const enabled = options.enabled !== false;
  const capacity = Number.isFinite(options.capacity) && options.capacity > 0 ? options.capacity : 1;
  const refillPerSec = Number.isFinite(options.refillPerSec) && options.refillPerSec >= 0
    ? options.refillPerSec
    : 1;
  const maxKeys = Number.isFinite(options.maxKeys) && options.maxKeys > 0 ? options.maxKeys : REQUEST_LIMIT_MAX_KEYS;
  const now = typeof options.now === 'function' ? options.now : () => Date.now();
  /** @type {Map<string, {tokens: number, last: number}>} */
  const buckets = new Map();

  function refill(entry, t) {
    if (t > entry.last) {
      entry.tokens = Math.min(capacity, entry.tokens + ((t - entry.last) / 1000) * refillPerSec);
      entry.last = t;
    }
    return entry;
  }

  function prune(t) {
    for (const [key, entry] of buckets) {
      refill(entry, t);
      if (entry.tokens >= capacity) buckets.delete(key);
    }
  }

  function evaluate(entry) {
    if (entry.tokens >= 1) {
      return { allowed: true, limited: false, retryAfterSec: 0, tokens: entry.tokens };
    }
    const missing = 1 - entry.tokens;
    const seconds = refillPerSec > 0 ? missing / refillPerSec : Infinity;
    const retryAfterSec = Number.isFinite(seconds) ? Math.max(1, Math.ceil(seconds)) : 60;
    return { allowed: false, limited: true, retryAfterSec, tokens: entry.tokens };
  }

  /**
   * Evaluate the bucket without consuming a token or creating an entry.
   * @param {string} key
   */
  function peek(key) {
    if (!enabled) return { allowed: true, limited: false, retryAfterSec: 0, tokens: capacity };
    const t = now();
    const existing = buckets.get(key);
    if (existing) return evaluate(refill(existing, t));
    return evaluate({ tokens: capacity, last: t });
  }

  /**
   * Consume one token if available.
   * @param {string} key
   */
  function consume(key) {
    if (!enabled) return { allowed: true, limited: false, retryAfterSec: 0, tokens: capacity };
    const t = now();
    let entry = buckets.get(key);
    if (!entry) {
      if (buckets.size >= maxKeys) {
        prune(t);
        if (buckets.size >= maxKeys) {
          const oldest = buckets.keys().next().value;
          if (oldest !== undefined) buckets.delete(oldest);
        }
      }
      entry = { tokens: capacity, last: t };
      buckets.set(key, entry);
    } else {
      refill(entry, t);
    }
    const result = evaluate(entry);
    if (!result.allowed) return result;
    entry.tokens -= 1;
    return { allowed: true, limited: false, retryAfterSec: 0, tokens: entry.tokens };
  }

  function reset(key) {
    if (key === undefined) buckets.clear();
    else buckets.delete(key);
  }

  function size() {
    return buckets.size;
  }

  return {
    peek,
    consume,
    check: consume,
    tryConsume: consume,
    take: consume,
    reset,
    prune: () => { if (enabled) prune(now()); },
    size,
  };
}

/**
 * Scoped failed-attempt limits for passkey/recovery/step-up/register/challenge
 * issuance (023). Each scope has an optional per-account and per-client cap in
 * a shared 15-minute window. `check` returns whether either bucket is limited;
 * `recordFailure` increments both configured buckets; `reset` clears the
 * account bucket (and optionally the client bucket) after success.
 */
export const SCOPED_LIMIT_WINDOW_MS = 900000;
export const SCOPED_LIMITS = Object.freeze({
  'passkey-login': Object.freeze({ accountMax: 10, clientMax: 30, windowMs: SCOPED_LIMIT_WINDOW_MS }),
  'recovery-login': Object.freeze({ accountMax: 5, clientMax: 20, windowMs: SCOPED_LIMIT_WINDOW_MS }),
  'step-up': Object.freeze({ accountMax: 5, clientMax: 0, windowMs: SCOPED_LIMIT_WINDOW_MS }),
  'passkey-register': Object.freeze({ accountMax: 5, clientMax: 0, windowMs: SCOPED_LIMIT_WINDOW_MS }),
  'challenge-issue': Object.freeze({ accountMax: 0, clientMax: 30, windowMs: SCOPED_LIMIT_WINDOW_MS }),
});

/**
 * Create the passkey/recovery scoped limiters for one fetch handler.
 * @param {{now?: () => number, windowMs?: number}} [options]
 */
export function createScopedLimits(options = {}) {
  const now = typeof options.now === 'function' ? options.now : () => Date.now();
  /** @type {Map<string, {account: any, client: any, config: object}>} */
  const scopes = new Map();
  for (const [name, config] of Object.entries(SCOPED_LIMITS)) {
    const windowMs = config.windowMs;
    scopes.set(name, {
      config,
      account:
        config.accountMax > 0
          ? createRateLimiter({ windowMs, loginClientMax: config.accountMax, now })
          : null,
      client:
        config.clientMax > 0
          ? createRateLimiter({ windowMs, loginClientMax: config.clientMax, now })
          : null,
    });
  }

  function accountKey(userId) {
    return 'acct:' + String(userId);
  }
  function clientOnlyKey(clientKey) {
    return 'client:' + String(clientKey || 'direct');
  }

  /**
   * Check whether the scope is limited for this account/client.
   * @param {string} scope
   * @param {{userId?: number|null, clientKey?: string}} subject
   * @returns {{limited: boolean, retryAfterSec: number, clientLimitedOnly?: boolean}}
   */
  function check(scope, subject = {}) {
    const entry = scopes.get(scope);
    if (!entry) return { limited: false, retryAfterSec: 0 };
    const results = [];
    if (entry.account && subject.userId !== undefined && subject.userId !== null) {
      const result = entry.account.check(accountKey(subject.userId));
      if (result.limited) results.push({ ...result, kind: 'account' });
    }
    if (entry.client) {
      const result = entry.client.check(clientOnlyKey(subject.clientKey));
      if (result.limited) results.push({ ...result, kind: 'client' });
    }
    if (results.length === 0) return { limited: false, retryAfterSec: 0 };
    results.sort((a, b) => b.retryAfterSec - a.retryAfterSec);
    return {
      limited: true,
      retryAfterSec: results[0].retryAfterSec,
      clientLimitedOnly: results.every((r) => r.kind === 'client'),
    };
  }

  /**
   * Record one failure (or one issuance count) for the scope.
   * @param {string} scope
   * @param {{userId?: number|null, clientKey?: string}} subject
   * @returns {{limited: boolean, retryAfterSec: number}}
   */
  function recordFailure(scope, subject = {}) {
    const entry = scopes.get(scope);
    if (!entry) return { limited: false, retryAfterSec: 0 };
    let limited = false;
    let retryAfterSec = 0;
    if (entry.account && subject.userId !== undefined && subject.userId !== null) {
      const result = entry.account.recordFailure(accountKey(subject.userId));
      if (result.limited) {
        limited = true;
        retryAfterSec = Math.max(retryAfterSec, result.retryAfterSec);
      }
    }
    if (entry.client) {
      const result = entry.client.recordFailure(clientOnlyKey(subject.clientKey));
      if (result.limited) {
        limited = true;
        retryAfterSec = Math.max(retryAfterSec, result.retryAfterSec);
      }
    }
    return { limited, retryAfterSec };
  }

  /**
   * Clear the matching account bucket (default) and/or client bucket.
   * @param {string} scope
   * @param {{userId?: number|null, clientKey?: string, client?: boolean}} subject
   */
  function reset(scope, subject = {}) {
    const entry = scopes.get(scope);
    if (!entry) return;
    if (entry.account && subject.userId !== undefined && subject.userId !== null) {
      entry.account.resetKey(accountKey(subject.userId));
    }
    if (entry.client && subject.client !== false && subject.clientKey !== undefined) {
      entry.client.resetKey(clientOnlyKey(subject.clientKey));
    }
  }

  return { check, recordFailure, reset };
}

/**
 * Combined general request limiter: global bucket + per-client bucket.
 * A request is allowed only when both have at least one token; rejected
 * requests consume no tokens from either bucket.
 * @param {{enabled?: boolean, clientCapacity?: number, clientRefillPerSec?: number, globalCapacity?: number, globalRefillPerSec?: number, maxKeys?: number, now?: () => number}} [options]
 */
export function createRequestLimiter(options = {}) {
  const enabled = options.enabled !== false;
  const now = typeof options.now === 'function' ? options.now : () => Date.now();
  const clientLimiter = createTokenBucketLimiter({
    capacity:
      Number.isFinite(options.clientCapacity) ? options.clientCapacity : REQUEST_LIMIT_CLIENT_CAPACITY,
    refillPerSec:
      Number.isFinite(options.clientRefillPerSec)
        ? options.clientRefillPerSec
        : REQUEST_LIMIT_CLIENT_REFILL_PER_SEC,
    maxKeys: Number.isFinite(options.maxKeys) ? options.maxKeys : REQUEST_LIMIT_MAX_KEYS,
    enabled,
    now,
  });
  const globalLimiter = createTokenBucketLimiter({
    capacity:
      Number.isFinite(options.globalCapacity) ? options.globalCapacity : REQUEST_LIMIT_GLOBAL_CAPACITY,
    refillPerSec:
      Number.isFinite(options.globalRefillPerSec)
        ? options.globalRefillPerSec
        : REQUEST_LIMIT_GLOBAL_REFILL_PER_SEC,
    maxKeys: 1,
    enabled,
    now,
  });

  /**
   * Check and consume one request token for `key`.
   * @param {string} key
   * @returns {{allowed: boolean, limited: boolean, retryAfterSec: number}}
   */
  function check(key) {
    if (!enabled) return { allowed: true, limited: false, retryAfterSec: 0 };
    const globalPeek = globalLimiter.peek('global');
    const clientPeek = clientLimiter.peek(key);
    if (!globalPeek.allowed || !clientPeek.allowed) {
      const retry = Math.max(
        1,
        globalPeek.allowed ? 0 : globalPeek.retryAfterSec,
        clientPeek.allowed ? 0 : clientPeek.retryAfterSec
      );
      return { allowed: false, limited: true, retryAfterSec: retry };
    }
    globalLimiter.consume('global');
    clientLimiter.consume(key);
    return { allowed: true, limited: false, retryAfterSec: 0 };
  }

  function reset() {
    clientLimiter.reset();
    globalLimiter.reset();
  }

  function size() {
    return clientLimiter.size();
  }

  return { check, tryConsume: check, reset, size, clientLimiter, globalLimiter };
}
