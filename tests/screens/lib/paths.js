/**
 * Output path and route-slug helpers for the screenshot CLI (`031`).
 *
 * Pure path computation; no filesystem writes and no browser access.
 */
import path from 'node:path';
import { ROOT, repoRelativePath } from '../../e2e/lib/artifacts.js';

/** Default output directory (repo-relative) for README scenes. */
export const DEFAULT_SCENE_OUT_DIR_REL = 'docs/screenshots';

/** Default output directory (repo-relative) for route/script captures. */
export const DEFAULT_TMP_OUT_DIR_REL = 'tmp/shots';

/** Absolute default README scene output directory. */
export const DEFAULT_SCENE_OUT_DIR = path.join(ROOT, 'docs', 'screenshots');

/** Absolute default route/script output directory. */
export const DEFAULT_TMP_OUT_DIR = path.join(ROOT, 'tmp', 'shots');

/** Kebab-case name pattern for scene ids, script ids and screenshot names. */
export const KEBAB_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

/**
 * Whether a string is a valid kebab-case shot id/name.
 * @param {unknown} value
 * @returns {boolean}
 */
export function isValidKebabName(value) {
  return typeof value === 'string' && KEBAB_RE.test(value);
}

/**
 * Reject invalid kebab-case names.
 * @param {unknown} value
 * @param {string} [label]
 * @returns {string}
 */
export function validateKebabName(value, label = 'name') {
  if (!isValidKebabName(value)) {
    throw new Error('Invalid ' + label + ' (must be kebab-case): "' + String(value) + '"');
  }
  return value;
}

/**
 * Convert a route hash to its output filename slug.
 * Strips `#`, strips leading `/`, lowercases, collapses runs of non
 * `[a-z0-9]` to `-`, trims `-`, truncates to 60 chars; empty becomes `home`.
 * @param {string} route
 * @returns {string}
 */
export function routeSlug(route) {
  let text = String(route === undefined || route === null ? '' : route);
  text = text.replace(/^#/, '');
  text = text.replace(/^\/+/, '');
  text = text.toLowerCase();
  text = text.replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
  if (text.length > 60) text = text.slice(0, 60).replace(/-+$/g, '');
  return text || 'home';
}

/**
 * Resolve a path against the repository root unless it is already absolute.
 * @param {string} input
 * @param {string} [root]
 * @returns {string}
 */
export function resolveRepoPath(input, root = ROOT) {
  const value = String(input);
  if (path.isAbsolute(value)) return path.normalize(value);
  return path.resolve(root, value);
}

/**
 * Default output directory for a mode (`scene` → docs/screenshots,
 * `route`/`script` → tmp/shots).
 * @param {'scene'|'route'|'script'} mode
 * @returns {string} absolute path
 */
export function defaultOutDir(mode) {
  return mode === 'scene' ? DEFAULT_SCENE_OUT_DIR : DEFAULT_TMP_OUT_DIR;
}

/**
 * Resolve the effective output directory for a mode.
 * @param {{mode: 'scene'|'route'|'script', outDir?: string|null}} opts
 * @returns {string} absolute path
 */
export function resolveOutDir(opts) {
  if (opts.outDir) return resolveRepoPath(opts.outDir);
  return defaultOutDir(opts.mode);
}

/**
 * Compute the output file for route mode (honouring `--out`).
 * @param {{route: string, out?: string|null, outDir?: string|null}} opts
 * @returns {string} absolute path
 */
export function routeOutputPath(opts) {
  if (opts.out) return resolveRepoPath(opts.out);
  const dir = resolveOutDir({ mode: 'route', outDir: opts.outDir });
  return path.join(dir, routeSlug(opts.route) + '.png');
}

/**
 * Compute a scene's canonical README screenshot path.
 * @param {{sceneId: string, outDir?: string|null}} opts
 * @returns {string} absolute path
 */
export function sceneOutputPath(opts) {
  validateKebabName(opts.sceneId, 'scene id');
  const dir = resolveOutDir({ mode: 'scene', outDir: opts.outDir });
  return path.join(dir, opts.sceneId + '.png');
}

/**
 * Compute an extra scene screenshot path (`<sceneId>-<name>.png`).
 * @param {{sceneId: string, name: string, outDir?: string|null}} opts
 * @returns {string} absolute path
 */
export function sceneExtraShotPath(opts) {
  validateKebabName(opts.sceneId, 'scene id');
  validateKebabName(opts.name, 'screenshot name');
  const dir = resolveOutDir({ mode: 'scene', outDir: opts.outDir });
  return path.join(dir, opts.sceneId + '-' + opts.name + '.png');
}

/**
 * Compute a script screenshot path (`<scriptId>-<name>.png`).
 * @param {{scriptId: string, name: string, outDir?: string|null}} opts
 * @returns {string} absolute path
 */
export function scriptShotPath(opts) {
  validateKebabName(opts.scriptId, 'script id');
  validateKebabName(opts.name, 'screenshot name');
  const dir = resolveOutDir({ mode: 'script', outDir: opts.outDir });
  return path.join(dir, opts.scriptId + '-' + opts.name + '.png');
}

/**
 * Derive a default script id from a script file path: basename without
 * `.shot`/`.js`, sanitized to kebab-case (max 60 chars).
 * @param {string} file
 * @returns {string}
 */
export function scriptIdFromFile(file) {
  let base = path.basename(String(file === undefined || file === null ? '' : file));
  base = base.replace(/\.js$/i, '').replace(/\.shot$/i, '');
  base = base
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
  if (base.length > 60) base = base.slice(0, 60).replace(/-+$/g, '');
  return base;
}

/**
 * Format an output path for console output: repo-relative POSIX when inside
 * the repository, absolute as-is otherwise.
 * @param {string} file
 * @returns {string}
 */
export function formatOutputPath(file) {
  const relative = repoRelativePath(file);
  if (relative) return relative;
  const absolute = path.isAbsolute(file) ? file : path.resolve(file);
  return absolute.split(path.sep).join('/');
}
