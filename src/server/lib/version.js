import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

/**
 * The application version, read once from the root `package.json` at startup.
 * Served by `GET /api/session` so open tabs can detect a newer deployment.
 * @type {string}
 */
export const APP_VERSION = (() => {
  try {
    const pkgPath = fileURLToPath(new URL('../../../package.json', import.meta.url));
    const pkg = JSON.parse(readFileSync(pkgPath, 'utf8'));
    return pkg && typeof pkg.version === 'string' ? pkg.version : '';
  } catch {
    return '';
  }
})();
