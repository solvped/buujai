import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { assertDataVolumeMounted, isMountPoint } from '../src/server/lib/volume.js';

function statMap(entries) {
  return (path) => {
    const entry = entries[path];
    if (!entry) {
      const err = new Error(`ENOENT: no such file or directory, stat '${path}'`);
      err.code = 'ENOENT';
      throw err;
    }
    return entry;
  };
}

describe('volume mount guard', () => {
  test('is a mount point when path dev differs from parent dev', () => {
    const statSync = statMap({ '/data': { dev: 2 }, '/': { dev: 1 } });
    expect(isMountPoint('/data', statSync)).toBe(true);
    expect(() => assertDataVolumeMounted('/data', statSync)).not.toThrow();
  });

  test('is not a mount point when dev values are equal and fails fast', () => {
    const statSync = statMap({ '/data': { dev: 1 }, '/': { dev: 1 } });
    expect(isMountPoint('/data', statSync)).toBe(false);
    expect(() => assertDataVolumeMounted('/data', statSync)).toThrow(/DATA_VOLUME_NOT_MOUNTED/);
  });

  test('returns false without throwing when the path does not exist', () => {
    const statSync = statMap({ '/': { dev: 1 } });
    expect(isMountPoint('/missing', statSync)).toBe(false);
    expect(() => assertDataVolumeMounted('/missing', statSync)).toThrow(/DATA_VOLUME_NOT_MOUNTED/);
  });

  test('server startup calls the guard only when BUUJAI_REQUIRE_DATA_VOLUME is "1", before getDb()', () => {
    const source = readFileSync(new URL('../src/server/index.js', import.meta.url), 'utf8');
    const mainIdx = source.indexOf('if (import.meta.main)');
    const envIdx = source.indexOf("process.env.BUUJAI_REQUIRE_DATA_VOLUME === '1'", mainIdx);
    const callIdx = source.indexOf('assertDataVolumeMounted(dirname(dbTarget))', mainIdx);
    const dbIdx = source.indexOf('const db = getDb()', mainIdx);
    expect(mainIdx).toBeGreaterThan(-1);
    expect(envIdx).toBeGreaterThan(mainIdx);
    expect(callIdx).toBeGreaterThan(envIdx);
    expect(dbIdx).toBeGreaterThan(callIdx);
    // The env check is the only guard around the call: no unguarded call exists.
    expect((source.match(/assertDataVolumeMounted\b/g) || []).length).toBe(2); // import + call
  });
});
