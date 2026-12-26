/**
 * Global password-hash work queue (021): bounds concurrent Argon2 allocations
 * on the 256 MB Machine. Tasks run FIFO; rejections propagate and never stall
 * the queue.
 */

/** Maximum concurrent password hash/verify operations. */
export const PASSWORD_HASH_CONCURRENCY = 2;

/**
 * Create a FIFO concurrency-limited task queue.
 * @param {number} [limit=PASSWORD_HASH_CONCURRENCY]
 * @returns {{run: <T>(fn: () => Promise<T>|T) => Promise<T>, limit: number}}
 */
export function createHashQueue(limit = PASSWORD_HASH_CONCURRENCY) {
  const max = Number.isFinite(limit) && limit >= 1 ? Math.floor(limit) : 1;
  let active = 0;
  /** @type {Array<{fn: Function, resolve: Function, reject: Function}>} */
  const queue = [];

  function pump() {
    while (active < max && queue.length > 0) {
      const item = queue.shift();
      active += 1;
      Promise.resolve()
        .then(() => item.fn())
        .then(
          (value) => {
            active -= 1;
            item.resolve(value);
            pump();
          },
          (err) => {
            active -= 1;
            item.reject(err);
            pump();
          }
        );
    }
  }

  /**
   * Queue `fn` and resolve/reject with its result.
   * @template T
   * @param {() => Promise<T>|T} fn
   * @returns {Promise<T>}
   */
  function run(fn) {
    return new Promise((resolve, reject) => {
      queue.push({ fn, resolve, reject });
      pump();
    });
  }

  return { run, limit: max };
}
