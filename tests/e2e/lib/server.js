/**
 * Self-contained loopback app server for e2e scenarios (`015`): a fresh
 * in-memory SQLite database, the real `createFetchHandler`, and `Bun.serve` on
 * an ephemeral loopback port. Never opens `buujai.sqlite`.
 */
import { openDatabase } from '../../../src/server/db/index.js';
import { createFetchHandler } from '../../../src/server/index.js';

/**
 * Start an isolated app server on `127.0.0.1` with a fresh `:memory:` database.
 * The general request limiter is disabled by default for scenarios; pass
 * `requestLimits` to opt in or customize it (auth lockout limits remain active).
 * @param {{requestLimits?: object}} [opts]
 * @returns {Promise<{db: import('bun:sqlite').Database, server: import('bun').Server, baseURL: string, port: number, close: () => Promise<void>}>}
 */
export async function startAppServer(opts = {}) {
  const db = openDatabase(':memory:');
  const requestLimits = opts && opts.requestLimits != null ? opts.requestLimits : { enabled: false };
  const handler = createFetchHandler(db, { requestLimits: requestLimits });
  const server = Bun.serve({
    hostname: '127.0.0.1',
    port: 0,
    fetch: handler,
  });
  const port = server.port;
  // Loopback via the `localhost` hostname: Chromium WebAuthn rejects IP-address
  // RP IDs ("invalid domain"), and `localhost` is a secure context too.
  const baseURL = 'http://localhost:' + port;
  let closed = false;

  async function close() {
    if (closed) return;
    closed = true;
    try {
      await server.stop(true);
    } finally {
      try {
        db.close();
      } catch {
        /* already closed */
      }
    }
  }

  return { db, server, baseURL, port, close };
}
