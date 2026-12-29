/**
 * Minimal AMD loader for tests.
 *
 * Evaluates the real frontend modules from `src/client/js` (the same files the
 * browser loads through RequireJS) without needing a browser or a bundler.
 * Supports the subset the app uses:
 *   - `define(deps, factory)` / `define(factory)`
 *   - relative module ids (`./x`, `../y`)
 *   - `hbs!templates/...` and `text!...` plugin resources
 *   - injected replacement modules (`chart`, `bootstrap`) via `values`
 */
import fs from 'node:fs';
import path from 'node:path';

/**
 * @param {object} opts
 * @param {string} opts.jsDir absolute path to src/client/js
 * @param {string} opts.templatesDir absolute path to src/client/templates
 * @param {object} opts.handlebars the Handlebars runtime to compile templates with
 * @param {Record<string, unknown>} [opts.values] pre-defined modules (e.g. chart stub)
 */
export function createAmdLoader(opts) {
  const { jsDir, templatesDir, handlebars } = opts;
  const values = opts.values || {};

  /** @type {Map<string, unknown>} */
  const moduleCache = new Map();
  /** @type {Map<string, Function>} */
  const templateCache = new Map();
  /** @type {string[]} */
  const loadedTemplates = [];
  /** @type {string[]} */
  const loadedModules = [];

  function normalize(p) {
    return path.posix.normalize(p).replace(/^\.\//, '');
  }

  function resolveModuleId(id, fromId) {
    if (Object.prototype.hasOwnProperty.call(values, id)) return id;
    if (id.startsWith('.')) {
      return normalize(path.posix.join(path.posix.dirname(fromId), id));
    }
    return normalize(id);
  }

  function resolveTemplateResource(resource, fromId) {
    if (resource.startsWith('.')) {
      return normalize(path.posix.join(path.posix.dirname(fromId), resource));
    }
    if (resource.startsWith('templates/')) return resource.slice('templates/'.length);
    return resource;
  }

  function loadHbs(resource, fromId) {
    const rel = resolveTemplateResource(resource, fromId);
    const filename = rel.endsWith('.hbs') ? rel : rel + '.hbs';
    const key = 'hbs!templates/' + filename;
    if (templateCache.has(key)) return templateCache.get(key);

    const file = path.join(templatesDir, filename);
    const source = fs.readFileSync(file, 'utf8');
    const fn = handlebars.compile(source, { preventIndent: true });
    templateCache.set(key, fn);
    loadedTemplates.push(filename);
    handlebars.registerPartial(path.posix.basename(filename, '.hbs'), fn);
    return fn;
  }

  function loadText(resource, fromId) {
    const rel = resolveTemplateResource(resource, fromId);
    if (path.isAbsolute(rel)) return fs.readFileSync(rel, 'utf8');
    const fromJs = path.resolve(jsDir, rel);
    if (fs.existsSync(fromJs)) return fs.readFileSync(fromJs, 'utf8');
    const fromTemplates = path.resolve(templatesDir, rel);
    if (fs.existsSync(fromTemplates)) return fs.readFileSync(fromTemplates, 'utf8');
    // `text!../../CHANGELOG.md` from js/components resolves to the repository
    // root in the real RequireJS `/js` baseUrl layout (032/035).
    const repoRoot = path.resolve(path.dirname(jsDir), '../..');
    const fromRepo = path.resolve(repoRoot, rel.replace(/^(\.\.\/)+/, ''));
    if (fs.existsSync(fromRepo)) return fs.readFileSync(fromRepo, 'utf8');
    return fs.readFileSync(path.join(templatesDir, rel), 'utf8');
  }

  function resolveDep(dep, fromId) {
    if (dep.startsWith('hbs!')) return loadHbs(dep.slice(4), fromId);
    if (dep.startsWith('text!')) return loadText(dep.slice(5), fromId);
    return loadModule(resolveModuleId(dep, fromId));
  }

  function makeLocalRequire(fromId) {
    function localRequire(deps, success, errback) {
      try {
        if (typeof deps === 'string') {
          throw new Error('Synchronous require() is not supported by the test AMD loader');
        }
        if (!Array.isArray(deps)) throw new Error('require() expects an array of dependencies');
        const resolved = deps.map(function (dep) {
          return resolveDep(dep, fromId);
        });
        if (typeof success === 'function') success.apply(null, resolved);
      } catch (err) {
        if (typeof errback === 'function') errback(err);
        else throw err;
      }
    }
    return localRequire;
  }

  function loadModule(id) {
    if (Object.prototype.hasOwnProperty.call(values, id)) return values[id];
    if (moduleCache.has(id)) return moduleCache.get(id);

    const file = path.join(jsDir, id + '.js');
    const source = fs.readFileSync(file, 'utf8');

    /** @type {{deps: string[], factory: Function}|null} */
    let captured = null;
    function define(a, b, c) {
      let deps;
      let factory;
      if (typeof a === 'function') {
        deps = [];
        factory = a;
      } else if (Array.isArray(a)) {
        deps = a;
        factory = b;
      } else {
        deps = Array.isArray(b) ? b : [];
        factory = c || b;
      }
      captured = { deps, factory };
    }
    define.amd = true;

    const moduleObj = { exports: {} };
    const fn = new Function(
      'define',
      'require',
      'exports',
      'module',
      source + '\n//# sourceURL=' + file
    );
    fn(
      define,
      function () {
        throw new Error('Synchronous require() is not supported by the test AMD loader');
      },
      moduleObj.exports,
      moduleObj
    );

    if (!captured) throw new Error('Module did not call define(): ' + id);

    const localRequire = makeLocalRequire(id);
    const args = captured.deps.map(function (dep) {
      if (dep === 'require') return localRequire;
      return resolveDep(dep, id);
    });
    const result = captured.factory.apply(null, args);
    const value = result === undefined ? moduleObj.exports : result;
    moduleCache.set(id, value);
    loadedModules.push(id);
    return value;
  }

  return {
    load: loadModule,
    loadedTemplates,
    loadedModules,
  };
}
