/**
 * Dev-only screenshot CLI (`031`, `bun run shot`).
 *
 * Modes: `--list`, `--scene=<id[,id...]>|all`, `--route=<hash>`,
 * `--script=<file>`. Self-contained: its own loopback server with a fresh
 * in-memory SQLite database and a seeded demo account/trusted device. Never
 * reads `BUUJAI_DB`, never opens a file database and never writes anything
 * other than PNG screenshots (by path, never image data).
 *
 * Named `run.shot.js` so `bun test` does not collect it.
 */
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { parseArgs, UsageError, USAGE_EXIT_CODE } from './lib/args.js';
import { discoverScenes, DEFAULT_SCENES_DIR } from './lib/scenes.js';
import {
  formatOutputPath,
  isValidKebabName,
  resolveOutDir,
  resolveRepoPath,
  routeOutputPath,
  sceneOutputPath,
  scriptIdFromFile,
} from './lib/paths.js';
import { formatShotLine, oneLineMessage, runCapture } from './lib/capture.js';
import { launchBrowser } from '../e2e/lib/browser.js';
import {
  clientCrypto,
  FIXED_SECRET_KEY,
  FIXTURE_PASSWORD,
} from '../e2e/lib/seed.js';
import { sanitizeMessage } from '../e2e/lib/artifacts.js';

export const DEFAULT_OUT_DIRS = {
  scene: 'docs/screenshots',
  route: 'tmp/shots',
  script: 'tmp/shots',
};

/**
 * Load and validate a script module for `--script=<file>`.
 * @param {string} scriptArg
 * @returns {Promise<{id: string, script: {id: string, title: string, fullPage: boolean, run: Function}, file: string}>}
 * @throws {UsageError}
 */
export async function loadScriptModule(scriptArg) {
  const file = resolveRepoPath(scriptArg);
  if (!fs.existsSync(file) || !fs.statSync(file).isFile()) {
    throw new UsageError('Script not found: ' + scriptArg);
  }
  let mod;
  try {
    mod = await import(pathToFileURL(file).href);
  } catch (err) {
    throw new UsageError('Invalid script module: ' + oneLineMessage(err));
  }
  const exported = mod && mod.default;
  if (!exported || typeof exported !== 'object' || typeof exported.run !== 'function') {
    throw new UsageError('Invalid script module: ' + path.basename(file));
  }
  let id;
  if (exported.id !== undefined) {
    if (!isValidKebabName(exported.id)) {
      throw new UsageError('Script id must be kebab-case: "' + String(exported.id) + '"');
    }
    id = exported.id;
  } else {
    id = scriptIdFromFile(file);
    if (!isValidKebabName(id)) {
      throw new UsageError('Could not derive a valid script id from ' + path.basename(file));
    }
  }
  if (exported.title !== undefined && typeof exported.title !== 'string') {
    throw new UsageError('Invalid script title in ' + path.basename(file));
  }
  if (exported.fullPage !== undefined && typeof exported.fullPage !== 'boolean') {
    throw new UsageError('Invalid script fullPage in ' + path.basename(file));
  }
  return {
    id,
    file,
    script: {
      id,
      title: typeof exported.title === 'string' ? exported.title : '',
      fullPage: exported.fullPage === true,
      run: exported.run,
    },
  };
}

/**
 * CLI entry point. Returns the process exit code: 0 all captures written,
 * 1 a capture failed, 2 usage/missing-browser error.
 * @param {string[]} argv
 * @param {{stdout?: {write: Function}, stderr?: {write: Function}, launchBrowser?: Function, scenesDir?: string}} [opts]
 * @returns {Promise<number>}
 */
export async function main(argv, opts = {}) {
  const stdout = opts.stdout || process.stdout;
  const stderr = opts.stderr || process.stderr;
  const baseSecrets = [
    FIXED_SECRET_KEY,
    clientCrypto.formatSecretKey(FIXED_SECRET_KEY),
    FIXTURE_PASSWORD,
  ];

  let scenes;
  let config;
  try {
    scenes = await discoverScenes(opts.scenesDir || DEFAULT_SCENES_DIR);
    config = parseArgs(argv, { validSceneIds: scenes.map((scene) => scene.id) });
  } catch (err) {
    if (err instanceof UsageError) {
      stderr.write('shot: ' + err.message + '\n');
      return USAGE_EXIT_CODE;
    }
    stderr.write(
      'shot: ' + sanitizeMessage(oneLineMessage(err), baseSecrets) + '\n'
    );
    return USAGE_EXIT_CODE;
  }

  if (config.mode === 'list') {
    for (const scene of scenes) {
      stdout.write(scene.id + ' — ' + scene.title + '\n');
    }
    return 0;
  }

  let targets;
  let outDirForLine;
  try {
    if (config.mode === 'scene') {
      const selected =
        config.scene === 'all'
          ? scenes
          : scenes.filter((scene) => config.scene.indexOf(scene.id) !== -1);
      if (selected.length === 0) throw new UsageError('No scenes selected');
      const outDir = resolveOutDir({ mode: 'scene', outDir: config.outDir });
      outDirForLine = outDir;
      targets = selected.map((scene) => ({
        mode: 'scene',
        scene,
        outDir,
        canonicalPath: sceneOutputPath({ sceneId: scene.id, outDir }),
        fullPage: config.fullPage || scene.fullPage === true,
      }));
    } else if (config.mode === 'route') {
      const outFile = routeOutputPath({
        route: config.route,
        out: config.out,
        outDir: config.outDir,
      });
      outDirForLine = config.out
        ? path.dirname(outFile)
        : resolveOutDir({ mode: 'route', outDir: config.outDir });
      targets = [
        {
          mode: 'route',
          hash: config.route,
          label: config.route,
          outFile,
          fullPage: config.fullPage,
        },
      ];
    } else {
      const loaded = await loadScriptModule(config.script);
      const outDir = resolveOutDir({ mode: 'script', outDir: config.outDir });
      outDirForLine = outDir;
      targets = [
        {
          mode: 'script',
          script: loaded.script,
          scriptId: loaded.id,
          outDir,
          fullPage: config.fullPage || loaded.script.fullPage,
        },
      ];
    }
  } catch (err) {
    if (err instanceof UsageError) {
      stderr.write('shot: ' + err.message + '\n');
      return USAGE_EXIT_CODE;
    }
    stderr.write(
      'shot: ' + sanitizeMessage(oneLineMessage(err), baseSecrets) + '\n'
    );
    return USAGE_EXIT_CODE;
  }

  let browser = null;
  const launch = opts.launchBrowser || launchBrowser;
  try {
    browser = await launch({ browser: config.browser });
  } catch (err) {
    stderr.write(
      'shot: could not launch ' +
        config.browser +
        ': ' +
        sanitizeMessage(oneLineMessage(err), baseSecrets) +
        '\n'
    );
    stderr.write('Run: bun run e2e:install\n');
    return USAGE_EXIT_CODE;
  }

  let shotCount = 0;
  let failed = false;
  const onShot = (info) => {
    shotCount += 1;
    stdout.write(
      formatShotLine(Object.assign({}, info, { printPath: formatOutputPath(info.file) })) + '\n'
    );
  };
  const onObserved = (line) => {
    stdout.write(line + '\n');
  };

  try {
    for (const target of targets) {
      try {
        await runCapture({ browser, config, target, onShot, onObserved });
      } catch (err) {
        failed = true;
        stderr.write(
          'shot: ' + sanitizeMessage(oneLineMessage(err), baseSecrets) + '\n'
        );
      }
    }
  } finally {
    try {
      await browser.close();
    } catch {
      /* ignore close errors */
    }
  }

  stdout.write(
    shotCount + ' screenshot(s) -> ' + formatOutputPath(outDirForLine) + '\n'
  );
  return failed ? 1 : 0;
}

if (import.meta.main) {
  main(process.argv.slice(2)).then(
    (code) => process.exit(code),
    (err) => {
      process.stderr.write('shot: ' + oneLineMessage(err) + '\n');
      process.exit(USAGE_EXIT_CODE);
    }
  );
}
