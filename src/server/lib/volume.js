import { statSync as fsStatSync } from 'node:fs';
import { dirname } from 'node:path';

/**
 * Determine whether `path` is a mount point by comparing its device with the
 * device of its parent directory.
 * @param {string} path
 * @param {typeof fsStatSync} [statSync=fsStatSync]
 * @returns {boolean} false when the path does not exist
 */
export function isMountPoint(path, statSync = fsStatSync) {
  let stats;
  try {
    stats = statSync(path);
  } catch (err) {
    if (err && (err.code === 'ENOENT' || err.code === 'ENOTDIR')) return false;
    throw err;
  }
  let parentStats;
  try {
    parentStats = statSync(dirname(path));
  } catch (err) {
    if (err && (err.code === 'ENOENT' || err.code === 'ENOTDIR')) return false;
    throw err;
  }
  return stats.dev !== parentStats.dev;
}

/**
 * Fail fast when the persistent data volume is not mounted at `path`.
 * @param {string} path
 * @param {typeof fsStatSync} [statSync=fsStatSync]
 * @returns {void}
 */
export function assertDataVolumeMounted(path, statSync = fsStatSync) {
  if (!isMountPoint(path, statSync)) {
    throw new Error(`DATA_VOLUME_NOT_MOUNTED: data volume is not mounted at ${path}`);
  }
}
