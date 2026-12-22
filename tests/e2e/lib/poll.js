/**
 * Small polling helper for e2e scenarios (`015`).
 */
import assert from 'node:assert/strict';

/** @param {number} ms @returns {Promise<void>} */
function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * Poll a predicate until it returns a truthy value or the timeout elapses.
 * Throws an assertion error containing `description` on timeout.
 * @template T
 * @param {() => T | Promise<T>} predicate
 * @param {string} description
 * @param {{timeout?: number, interval?: number}} [opts]
 * @returns {Promise<T>}
 */
export async function waitFor(predicate, description, opts = {}) {
  const timeout = opts.timeout === undefined ? 5000 : opts.timeout;
  const interval = opts.interval === undefined ? 50 : opts.interval;
  const started = Date.now();
  let lastError = null;
  for (;;) {
    try {
      const result = await predicate();
      if (result) return result;
      lastError = null;
    } catch (err) {
      lastError = err;
    }
    const elapsed = Date.now() - started;
    if (elapsed >= timeout) {
      let message = 'Timed out after ' + timeout + ' ms waiting for ' + description;
      if (lastError && lastError.message) message += ' (' + lastError.message + ')';
      assert.fail(message);
    }
    await sleep(Math.min(interval, Math.max(1, timeout - elapsed)));
  }
}
