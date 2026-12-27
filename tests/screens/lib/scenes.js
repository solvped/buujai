/**
 * Scene discovery for the screenshot CLI (`031`).
 *
 * Scenes live in `tests/screens/scenes/*.shot.js` (so `bun test` does not
 * collect them) and default-export:
 * `{ id, title, seed?, fullPage?, run(ctx) }`.
 */
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { UsageError } from './args.js';
import { isValidKebabName } from './paths.js';
import { ROOT } from '../../e2e/lib/artifacts.js';

export const DEFAULT_SCENES_DIR = path.join(ROOT, 'tests', 'screens', 'scenes');

const VALID_SEEDS = ['none', 'empty', 'demo'];

/**
 * Discover sorted `*.shot.js` scene modules.
 * @param {string} [dir]
 * @returns {Promise<Array<{id: string, title: string, seed: string, fullPage: boolean, run: Function, file: string}>>}
 * @throws {UsageError} invalid module, duplicate id or non-kebab id
 */
export async function discoverScenes(dir = DEFAULT_SCENES_DIR) {
  const entries = fs
    .readdirSync(dir)
    .filter((name) => name.endsWith('.shot.js'))
    .sort();
  const scenes = [];
  const seen = new Map();
  for (const name of entries) {
    const file = path.join(dir, name);
    const mod = await import(pathToFileURL(file).href);
    const scene = mod.default;
    if (
      !scene ||
      typeof scene !== 'object' ||
      typeof scene.id !== 'string' ||
      typeof scene.run !== 'function' ||
      typeof scene.title !== 'string' ||
      scene.title.trim() === ''
    ) {
      throw new UsageError('Invalid scene module: ' + name);
    }
    if (!isValidKebabName(scene.id)) {
      throw new UsageError('Scene id must be kebab-case: "' + scene.id + '" (' + name + ')');
    }
    if (seen.has(scene.id)) {
      throw new UsageError(
        'Duplicate scene id "' + scene.id + '" in ' + seen.get(scene.id) + ' and ' + name
      );
    }
    if (scene.seed !== undefined) {
      if (typeof scene.seed !== 'string' || VALID_SEEDS.indexOf(scene.seed) === -1) {
        throw new UsageError(
          'Invalid seed for scene "' + scene.id + '": "' + String(scene.seed) + '" (' + name + ')'
        );
      }
    }
    if (scene.fullPage !== undefined && typeof scene.fullPage !== 'boolean') {
      throw new UsageError('Invalid fullPage for scene "' + scene.id + '" (' + name + ')');
    }
    seen.set(scene.id, name);
    scenes.push({
      id: scene.id,
      title: scene.title.trim(),
      seed: scene.seed || 'demo',
      fullPage: scene.fullPage === true,
      run: scene.run,
      file,
    });
  }
  return scenes;
}
