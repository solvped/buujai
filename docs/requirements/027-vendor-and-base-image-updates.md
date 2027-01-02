# 027 — Vendored library and base-image updates

> Status: implemented
> Owner: javascript-architect
> Depends on: `019-fly-io-deployment.md` (`Dockerfile`, `.dockerignore`,
> `tests/deployConfig.test.js`), `026-github-actions-deploy.md`
> (`.github/workflows/deploy.yml`, `.github/dependabot.yml`, SHA-pinned action
> convention, repo-guard test style), `024-license.md` (vendored license
> notices preserved), `015-agent-testing-workflow.md` (`bun test` default loop,
> agents never trigger workflows), `025-readme.md` (`README.md` quick-start
> command).
> Updates: `019-fly-io-deployment.md` (base image pinned by tag + digest in the
> single-stage Dockerfile; `.dockerignore` restored to exclude `bun.lock` and
> `scripts` while keeping generated `src/client/vendor` in the build context;
> manual deploy runbook requires `bun install` first),
> `026-github-actions-deploy.md` (pinned base image so the `docker` Dependabot
> entry opens real PRs; the existing `bun` Dependabot entry now also updates the
> browser libraries in `dependencies`; test job stays `bun install
> --frozen-lockfile` then `bun test`; the **deploy job** gains pinned
> `setup-bun` and `bun install --frozen-lockfile --production` before
> `flyctl deploy` so `src/client/vendor/` is generated into the uploaded build
> context), `024-license.md` (vendor files generated from npm packages preserve
> license banners), `README.md`/`025-readme.md` (`bun install` also fetches the
> browser libraries and generates `src/client/vendor/`), `AGENTS.md` (repository
> layout, dependency/vendor/base-image conventions, commands).
> Related: `013-encryption-performance-benchmarks.md` (bench stays opt-in),
> `015` (`bun install` is required before tests now that vendor files are
> generated).

## Summary & motivation

Buujai ships **zero external runtime resources**: the browser libraries are
served from `/vendor/*` (same origin, CSP `default-src 'self'`, no CDN, no
build step). Today those six files are hand-copied into `src/client/vendor/`
and nothing records or automates how they relate to upstream releases. The
`Dockerfile` also starts from the floating tag `oven/bun:1`, which makes the
`docker` entry in `.github/dependabot.yml` effectively a no-op for ordinary
Bun releases: Dependabot cannot open a PR for a tag that already floats.

This spec fixes both using the existing tooling — **no custom updater workflow
and no custom manifest**:

1. **Base image:** `Dockerfile` keeps its simple single-stage shape but its
   `FROM` uses an exact **tag + index digest** —
   `oven/bun:1.5.0@sha256:01967713f1169462f5d7a800801b3371a1061262bb44b9425a9049cee5d8eed8`
   (the multi-arch OCI image index digest from Docker Hub for `oven/bun:1.5.0`).
   Dependabot's existing `docker` ecosystem entry then opens real PRs updating
   both the tag and the digest. The image still has no `bun install`, no
   `node_modules` and no dev dependencies; it copies `package.json` and `src/`
   (including the generated `src/client/vendor/`), which must therefore exist in
   the Docker build context when the image is built. The **deploy workflow**
   provides it: the deploy job checks out the repo, runs `bun install
   --frozen-lockfile --production` (whose root `postinstall` generates
   `src/client/vendor/`) and then deploys with `flyctl deploy --remote-only
   --ha=false`.
2. **Browser libraries via `package.json`:** `bootstrap` (5.3.3), `chart.js`
   (4.4.3), `handlebars` (4.7.8), `requirejs` (2.3.6) and `requirejs-text`
   (2.0.16) become exact-pinned `dependencies` in `package.json` (they are the
   upstream source for the browser files; the server never imports them and
   they are not shipped as `node_modules`). A zero-dependency Bun script
   `scripts/sync-vendor.js` copies the exact upstream files from `node_modules`
   into `src/client/vendor/` byte-for-byte (license banners intact). It runs
   automatically from `package.json`'s root `postinstall` on every `bun install`
   — normal, repeat and `--production` installs (verified with Bun), so the CI
   test job, the deploy job and local dev need **no** explicit sync step.
   `src/client/vendor/` becomes **generated and git-ignored**; the existing
   `/vendor/*` URLs and all app code stay unchanged. Dependabot's existing `bun`
   ecosystem entry updates `package.json` + `bun.lock` on PRs; PR CI runs `bun
   install --frozen-lockfile` (which syncs the new files) + `bun test` against
   them; merging to `main` runs the deploy job (which regenerates vendor files
   from the same lockfile before uploading the build context) and deploys the
   image built from those versions.

No application code, REST API, schema/migrations, UI, encryption or runtime
server dependency changes. The app keeps working offline with the same local
`/vendor/*` paths and zero runtime network access.

## Goals

- Pin the base image by **exact tag + digest** on the single `FROM` line:
  `FROM oven/bun:1.5.0@sha256:01967713f1169462f5d7a800801b3371a1061262bb44b9425a9049cee5d8eed8`.
  Forbid floating tags (`oven/bun:1`, `1.5`, `latest`, `1.x`), variants
  (`-slim`/`-alpine`), tag-only/digest-only references, extra stages, or any
  other base image.
- Keep `Dockerfile` **single-stage** (original `019` shape, pinned `FROM`):
  `WORKDIR /app`, `COPY package.json ./`, `COPY src ./src`,
  `ENV PORT=3000`, `ENV BUUJAI_DB=/data/buujai.sqlite`, `EXPOSE 3000`,
  `CMD ["bun", "src/server/index.js"]`. No `vendor` stage, no `bun install`,
  no `COPY bun.lock`, no `COPY scripts`, no `COPY --from`, no `node_modules`.
  `src/client/vendor/` must be present in the Docker build context when the
  image is built (it is generated on the runner / developer machine before
  `flyctl deploy`).
- Update `.dockerignore`: do **not** exclude `src/client/vendor` (generated
  files must be uploaded into the build context by `flyctl`); restore the
  exclusion of `bun.lock` (not needed by the Dockerfile) and add `scripts` to
  the exclusions (repo-only tooling, not needed by the Dockerfile); keep
  excluding `node_modules`, `tests`, `docs`, `AGENTS.md`, `tmp`, `*.sqlite*`,
  `*.csv`, `.git`, editor/agent state and dev-only bench assets. Leave the
  existing `.github` handling unchanged (not excluded, as in `019`).
- Add exact-pinned production `dependencies` to `package.json`:
  `"bootstrap": "5.3.3"`, `"chart.js": "4.4.3"`, `"handlebars": "4.7.8"`,
  `"requirejs": "2.3.6"`, `"requirejs-text": "2.0.16"` (initial versions match
  the currently vendored files; no upgrade in this change). Update `bun.lock`
  via `bun install` (developer). `devDependencies` stay `happy-dom` +
  `playwright`.
- Add zero-dependency `scripts/sync-vendor.js` that maps every
  `package.json` `dependencies` entry to the exact upstream files and copies
  them verbatim into `src/client/vendor/`. Fail loudly (exit `1`) on a missing
  package, missing file, empty file, or unmapped dependency. Idempotent and
  deterministic; creates directories; writes `versions.json` (`{ package:
  version }` from `dependencies`, read by the About panel, `035`); removes
  other unexpected files from `src/client/vendor/`; exposes helpers for offline unit tests.
- Wire generation:
  - `package.json` scripts: **only** `"postinstall": "bun scripts/sync-vendor.js"`
    (automatic: every `bun install` regenerates vendor files locally, in the
    CI test job and in the deploy job, including `--production`). There is
    **no** separate sync npm script; the manual fallback after a
    `--ignore-scripts` install is `bun scripts/sync-vendor.js` directly.
  - `.github/workflows/deploy.yml` **test job unchanged**: `actions/checkout`
    → `oven-sh/setup-bun` (`bun-version: "1.x"`) →
    `bun install --frozen-lockfile` (root `postinstall` generates vendor) →
    `bun test`; no explicit sync step.
  - `.github/workflows/deploy.yml` **deploy job** adds pinned
    `oven-sh/setup-bun` (same SHA and `bun-version: "1.x"` as the test job)
    and `bun install --frozen-lockfile --production` (root `postinstall`
    generates `src/client/vendor/` on the runner) **before**
    `superfly/flyctl-actions/setup-flyctl` and `flyctl deploy --remote-only
    --ha=false`; step order: `actions/checkout` → `oven-sh/setup-bun` →
    `bun install --frozen-lockfile --production` → `setup-flyctl` →
    `flyctl deploy --remote-only --ha=false`. The deploy job needs its own
    fresh checkout + install because GitHub Actions jobs do not share files.
  - `deploy.yml` keeps its other rules unchanged: `permissions: contents:
    read`, SHA-pinned actions, `bun-version: "1.x"`, tests on PRs/branches,
    deploy only on `main` push/dispatch, concurrency `fly-deploy-buujai` /
    `cancel-in-progress: false`, `FLY_API_TOKEN` in the deploy step `env:` only,
    no other secrets, no e2e/bench.
- Add `/src/client/vendor/` to `.gitignore` and **untrack** the six currently
  committed vendor files (they are regenerated by `bun install` /
  `postinstall`; manual fallback is `bun scripts/sync-vendor.js`). Preserve
  the `/vendor/*` URLs and local-only runtime loading.
- Keep `.github/dependabot.yml` **unchanged** (still exactly three ecosystems:
  `bun`, `github-actions`, `docker`). The existing `bun` entry's grouped
  `dev-minor-patch` group (`patterns: ["*"]`, `update-types: [minor, patch]`)
  now covers both the browser `dependencies` and the devDependencies in one
  grouped PR, with major bumps arriving separately; the existing `docker`
  entry covers the pinned base image tag + digest. No custom workflow, token
  or secret is added; no auto-merge.
- Add `tests/vendor.test.js` (unit, offline, no network): generated files exist
  and match `node_modules` bytes + banner versions vs `package.json`; every
  dependency is mapped and no unmapped extras; sync script failure cases
  (missing/empty file, unmapped dependency) tested via an exported function /
  temp root; single-stage Dockerfile/pin/no-install/no-node_modules invariants
  and no explicit sync invocation; generated vendor is ignored (`.gitignore`
  and untracked) but present in the Docker build context (`.dockerignore` does
  not exclude it); no-CDN check; `deploy.yml` test job runs only `bun install
  --frozen-lockfile` then `bun test`; deploy job runs checkout → setup-bun →
  `bun install --frozen-lockfile --production` → setup-flyctl → flyctl deploy
  and keeps its rules; Dependabot `bun` entry covers the new dependencies.
- Update `tests/deployConfig.test.js` (single-stage pinned tag+digest; no
  vendor stage, no install command, no `bun.lock`/`scripts` COPY;
  `.dockerignore` keeps `src/client/vendor` in context and excludes
  `bun.lock`/`scripts`) and
  `tests/deployWorkflow.test.js` (new deploy-job step order/install
  assertions); `026`'s test-job sketch stays at its original 4 steps (no
  explicit sync step).
- Update `AGENTS.md`, `019`, `026`, `024`, `README.md`, `025` wording
  (`postinstall` is the only sync mechanism; manual fallback is
  `bun scripts/sync-vendor.js` directly; no npm sync alias).

## Non-goals

- **No custom updater workflow, manifest or lockfile:** no
  `.github/workflows/update-vendor.yml`, no `vendor.lock.json`, no
  `scripts/update-vendor.js`, no updater-specific GitHub permissions. Dependabot
  + `package.json`/`bun.lock` + `scripts/sync-vendor.js` are the whole update
  mechanism.
- **No runtime CDN and no bundler/build step.** The app loads only same-origin
  `/vendor/*` files; CSP stays `default-src 'self'`; no import maps, no
  transpilation, no npm module served from `node_modules`.
- **No server/runtime dependency:** the five `dependencies` are build-time
  vendoring sources only — the Bun server never imports them, the final image
  contains no `node_modules`, and runtime code keeps using Bun/Node built-ins.
- **No automatic upgrading of vendored files in this spec.** Initial
  `package.json` versions and generated files match today's vendored content
  (bootstrap 5.3.3, chart.js 4.4.3, handlebars 4.7.8, requirejs 2.3.6,
  requirejs-text 2.0.16). Dependabot opens the upgrade PRs afterwards.
- **No major-version automation or auto-merge.** Major bumps arrive as separate
  Dependabot PRs and are reviewed by the user; if a major release changes an
  upstream file path or browser API, a follow-up spec/PR updates the mapping
  and app code.
- **No change to `.github/dependabot.yml`** (grouping/schedule/limits/three
  ecosystems stay as in `026`) and no change to `deploy.yml`'s permission,
  trigger, concurrency, deploy-gate or secret handling; the only workflow
  change is the deploy job's `setup-bun` + `bun install --frozen-lockfile
  --production` steps. The test job stays `bun install --frozen-lockfile` then
  `bun test` (root `postinstall` generates vendor files).
- **No change to app screens, routes, DOM ids, templates, CSS, API, encryption,
  schema or migrations.** No `[api]`, `[browser]`, `[e2e]` or `[bench]`
  criteria; e2e/bench are unaffected once `bun install` has generated vendor.
- **No license relicensing**: upstream bytes are copied verbatim with their
  license banners intact (`024`).
- **No agent-run GitHub Actions dispatch, secret management, branch pushing or
  `flyctl`.** Agents never trigger workflows or touch production.

## User stories & flows

- As the owner, I want the Docker base image pinned by exact tag and digest so
  it is reproducible and Dependabot opens a real, tested PR whenever Bun
  publishes a new release.
- As the owner, I want the browser libraries declared as ordinary pinned npm
  dependencies so Dependabot updates them with the same reviewed PR flow as
  everything else, without a custom workflow.
- As a developer, I want `bun install` to generate `src/client/vendor/`
  automatically via `postinstall` (manual fallback `bun scripts/sync-vendor.js`
  if scripts were skipped), so the repo carries no hand-copied vendor files and
  the served files always match the pinned package versions.
- As the owner, I want the production image to stay lean: the Dockerfile stays
  single-stage, copies only `package.json` + `src` (with the generated
  `src/client/vendor/`), and has no `node_modules` and no dev dependencies;
  the deploy workflow generates the vendor files on the runner before
  `flyctl deploy`.
- As a security-conscious owner, I want no CDN at runtime, no extra GitHub
  permissions/secrets, no auto-merge and no deploy from dependency PRs.

### Flow: base-image update (Dependabot, weekly)

1. `Dockerfile` pins its single `FROM` to
   `oven/bun:1.5.0@sha256:01967713f1169462f5d7a800801b3371a1061262bb44b9425a9049cee5d8eed8`
   (multi-arch index digest).
2. `.github/dependabot.yml`'s existing `docker` entry (weekly, `directory: "/"`,
   `target-branch: main`, open-PR limit 2) detects a newer `oven/bun` release
   and opens a PR updating the tag and digest in the `Dockerfile`.
   Dependabot's docker updater supports digest pinning.
3. The PR triggers the normal `deploy.yml` `pull_request` workflow: `test`
   runs, `deploy` is skipped (no Fly token). Merging to `main` runs `test` then
   the deploy job (checkout → setup-bun → production install → setup-flyctl →
   `flyctl deploy`), rebuilding the image from the new Bun release.
4. If a Dependabot PR drops the digest or tag (or changes it to a floating
   tag), `tests/deployConfig.test.js` fails and the user fixes/recreates the
   PR.

### Flow: browser-library update (Dependabot, weekly)

1. Dependabot's existing `bun` entry detects a newer `bootstrap`, `chart.js`,
   `handlebars`, `requirejs` or `requirejs-text` version.
   - Minor/patch bumps (same major) arrive in the grouped
     `dev-minor-patch` bun PR (`patterns: ["*"]` covers all `dependencies` +
     `devDependencies`; `open-pull-requests-limit: 3`).
   - Major bumps do not match the group and arrive as separate PRs.
2. The PR updates `package.json` and `bun.lock` (generated vendor files are
   git-ignored and not in the diff).
3. The PR's `deploy.yml` `pull_request` run: `bun install --frozen-lockfile`
   (root `postinstall` runs `scripts/sync-vendor.js`), then `bun test` against
   the newly generated vendor bytes. If an upstream file path changed and the
   sync script fails loudly, or banner/version assertions fail, the PR is red
   and the user fixes the mapping in a follow-up change (spec update if the
   vendored path itself changes). `deploy` is skipped; no secrets are
   available.
4. The user reviews and merges. The merge to `main` runs `bun test` then the
   deploy job: its fresh checkout + `bun install --frozen-lockfile
   --production` regenerates the new `src/client/vendor/` on the runner, and
   `flyctl deploy` uploads it in the build context. Never auto-merged.

### Flow: local development / tests

1. `bun install` installs the five browser `dependencies` + two devDependencies
   and runs the root `postinstall` (`bun scripts/sync-vendor.js`), writing the
   six files to `src/client/vendor/` (git-ignored).
2. Manual fallback: `bun scripts/sync-vendor.js` re-copies the exact upstream
   bytes from `node_modules` (idempotent; use after editing the mapping,
   verifying clean output, or after a `--ignore-scripts` install — there is no
   npm alias script for this).
3. `bun run dev`, `bun run start`, `bun test`, `bun run e2e` and `bun run bench`
   require vendor files to be present (i.e. `bun install` has run). CI runs
   `bun install --frozen-lockfile` then `bun test`; no explicit sync step.
4. **Manual deploy:** run `bun install` (or `bun install --frozen-lockfile
   --production`) before `fly deploy --ha=false` so `src/client/vendor/`
   exists in the uploaded build context; a deploy from a bare checkout without
   an install would ship an image missing the vendor assets.

### Flow: Docker build (Fly remote builder)

1. `.dockerignore` excludes `node_modules`, `bun.lock`, `scripts`, `tests`,
   `docs`, `AGENTS.md`, `tmp`, etc., and **keeps** the generated
   `src/client/vendor/` (do not exclude it — `flyctl` must upload it).
2. On the runner (deploy job) or developer machine, `bun install --frozen-lockfile
   --production` (deploy job; or `bun install` locally) runs the root
   `postinstall`, writing the six files to `src/client/vendor/`.
3. `flyctl deploy --remote-only --ha=false` uploads the build context
   (including `src/client/vendor/`) to Fly's remote builder.
4. The single-stage `Dockerfile`
   (`FROM oven/bun:1.5.0@sha256:0196…`) runs `WORKDIR /app`,
   `COPY package.json ./`, `COPY src ./src` (which copies the uploaded
   `src/client/vendor/`), `ENV PORT=3000`, `ENV BUUJAI_DB=/data/buujai.sqlite`,
   `EXPOSE 3000`, `CMD ["bun", "src/server/index.js"]`. No `bun install` in the
   image, no `node_modules`, no devDeps; `package.json` is copied for
   `"type": "module"`.
5. `src/client/vendor/*` is served at the unchanged `/vendor/*` URLs.

## Domain model

No application data or database schema changes. New/updated repository
artifacts:

| Artifact | Purpose | Key contents |
| -------- | ------- | ------------ |
| `package.json` (updated) | Browser libraries + sync hook | exact `dependencies` (`bootstrap` 5.3.3, `chart.js` 4.4.3, `handlebars` 4.7.8, `requirejs` 2.3.6, `requirejs-text` 2.0.16); `postinstall` only (automatic sync via `bun scripts/sync-vendor.js`); no separate sync script; devDependencies unchanged |
| `bun.lock` (updated) | Lockfile | includes the five production dependencies (generated by `bun install`; tracked, used by CI/deploy `bun install --frozen-lockfile`; excluded from the Docker build context) |
| `scripts/sync-vendor.js` (new) | Vendor sync CLI/helpers | Bun/Node built-ins only; maps every `package.json` dependency to upstream/destination files; copies bytes verbatim; fails on missing/empty/unmapped; `--root`/exports for tests |
| `src/client/vendor/` (generated, git-ignored) | Served browser files | six files generated from `node_modules`; currently tracked files are untracked/removed from git |
| `.gitignore` (updated) | Ignore generated vendor | add `/src/client/vendor/` |
| `Dockerfile` (updated) | Single-stage image | one pinned `FROM oven/bun:X.Y.Z@sha256:<64hex>`; copies `package.json` + `src` (incl. uploaded generated `src/client/vendor`); ENV/EXPOSE/CMD; no install, no vendor stage, no `bun.lock`/`scripts`/`node_modules` |
| `.dockerignore` (updated) | Build context filtering | keep `src/client/vendor` **in** the context (not excluded); restore `bun.lock` exclusion; add `scripts` exclusion; keep existing exclusions |
| `.github/workflows/deploy.yml` (updated) | CI test job + deploy job | test job unchanged (install → test; postinstall generates vendor). Deploy job adds pinned `oven-sh/setup-bun` + `bun install --frozen-lockfile --production` before `setup-flyctl` / `flyctl deploy --remote-only --ha=false`, so the fresh checkout generates `src/client/vendor/` for the uploaded context; permissions/concurrency/token unchanged |
| `tests/deployConfig.test.js` (updated) | Deployment config guard | single pinned `FROM oven/bun:X.Y.Z@sha256:<64hex>`; no install/vendor stage/`bun.lock`/`scripts` COPY; ENV/EXPOSE/CMD; `.dockerignore` does NOT exclude `src/client/vendor` and excludes `node_modules`/`bun.lock`/`scripts` etc. |
| `tests/deployWorkflow.test.js` (updated) | Workflow guard | test job install→test; deploy job checkout→setup-bun→production install→setup-flyctl→fly deploy order; pins/permissions/concurrency/token rules retained |
| `tests/vendor.test.js` (new) | Vendor/sync/CI/Dependabot guard | offline unit tests (no network); single-stage Dockerfile + context inclusion + postinstall-only |
| `AGENTS.md`, `019`, `026`, `024`, `README.md`, `025` (updated) | Docs/conventions | pinned tag+digest single-stage image, deploy-job vendor generation, package.json-driven vendor sync, revised-by notes |

### Sync mapping (`scripts/sync-vendor.js`)

Exact mapping the script applies (all exact-pinned in `package.json`
`dependencies`; initial versions are today's vendored versions):

| Package | `package.json` version | Upstream path in `node_modules/<pkg>/` | Vendored destination |
| ------- | ---------------------- | -------------------------------------- | -------------------- |
| `bootstrap` | `5.3.3` | `dist/js/bootstrap.bundle.min.js` | `src/client/vendor/bootstrap.bundle.min.js` |
| `bootstrap` | `5.3.3` | `dist/css/bootstrap.min.css` | `src/client/vendor/bootstrap.min.css` |
| `chart.js` | `4.4.3` | `dist/chart.umd.js` | `src/client/vendor/chart.umd.js` |
| `handlebars` | `4.7.8` | `dist/handlebars.min.js` | `src/client/vendor/handlebars.min.js` |
| `requirejs` | `2.3.6` | `require.js` | `src/client/vendor/require.js` |
| `requirejs-text` | `2.0.16` | `text.js` | `src/client/vendor/text.js` |

Rules:

- The script reads `<root>/package.json` `dependencies`: every dependency key
  must be covered by the mapping (unmapped dependency → error), and every
  mapped package must exist in `dependencies` (missing → error). The mapping is
  fixed: six destination paths, no `vendor.lock.json`, no manifest, no hashes
  recorded in the repo (artifacts are compared directly against `node_modules`
  in tests; the lockfile pins versions + integrity). Versions are read from
  `package.json` at run time — the script and tests never hard-code current
  package versions, so Dependabot version bumps flow through automatically.
- Upstream paths must be verified at implementation time against the installed
  packages for the pinned versions, and checked against the npm `latest`
  versions at authoring time (Dec 2026: `bootstrap` 5.3.9, `chart.js` 4.6.4,
  `handlebars` 4.7.10, `requirejs` 2.3.8, `requirejs-text` 2.0.16) so the first
  Dependabot PRs do not fail on a moved file. Known standard locations are in
  the table above (`chart.js` 4.x publishes `dist/chart.umd.js`); if a real
  package lacks the path, use the actual upstream path in the mapping and flag
  the discrepancy. The `package.json` version column in the table is the
  initial pin only; tests read the live `package.json` values dynamically.
- Source == destination bytes: copy raw bytes with no prettifying, minifying,
  newline normalization or banner editing. License banners remain intact.
- Source missing or 0 bytes → error naming package + path, exit `1`, no partial
  "success". Create the destination directory if needed. Remove any file in
  `src/client/vendor/` that is not one of the six destinations so the generated
  directory is deterministic.
- Idempotent: running twice produces identical bytes and no file churn.

## API contract

No REST endpoint, `api.*` method, request/response shape or server route
changes. There is no frontend/backend contract change. The "contracts" below
are the script/package/Dockerfile/workflow shapes and test expectations the
developer implements.

### Script contract (`scripts/sync-vendor.js`)

- **Runtime/imports:** Bun; only Node/Bun built-ins (`node:fs`, `node:path`,
  `node:url`); no npm packages, no network, no `api`/server imports.
- **Root resolution:** default repo root = parent of `scripts/` (resolved from
  `import.meta.url`/`import.meta.dir`, independent of `process.cwd()`); CLI
  `--root <dir>` overrides for tests/fixtures; `syncVendor({ root, log })`
  accepts a temp root. Never reads/writes outside the root.
- **Exports:**
  - `VENDOR_FILES` — array/table of the six mapping entries
    (`package`, `upstream`, `vendored`).
  - `syncVendor({ root = repoRoot, log = console.log } = {})` — performs the
    sync and returns a summary (e.g. `{ synced: [...] }`); throws an `Error`
    with a clear message on any failure (missing package/file, empty file,
    unmapped dependency, unreadable package.json). No writes before
    validation of all six sources succeeds (validate all sources first, then
    write all destinations).
  - `main(argv, deps)` — parses `--root <dir>`; returns exit code (`0` success,
    `1` error with message on stderr). CLI runs under `import.meta.main` and
    sets `process.exitCode`.
- **Output:** concise lines like
  `bootstrap 5.3.3 -> src/client/vendor/bootstrap.bundle.min.js`; no secrets,
  no env dumps, no network.
- **CLI acceptance:** `bun scripts/sync-vendor.js` from the repo root works;
  `bun scripts/sync-vendor.js --root <tempdir>` works for fixture tests; exit
  code `1` on missing/empty/unmapped cases.

### `package.json` shape

```json
{
  "name": "buujai",
  "version": "0.1.0",
  "private": true,
  "license": "AGPL-3.0-or-later",
  "type": "module",
  "description": "Personal budgeting web app: CSV transaction import and yearly expense reports.",
  "scripts": {
    "dev": "BUUJAI_DB=tmp/dev.sqlite bun src/server/index.js",
    "start": "bun src/server/index.js",
    "dev:reset": "rm -f tmp/dev.sqlite",
    "postinstall": "bun scripts/sync-vendor.js",
    "test": "bun test",
    "test:browser": "bun test tests/browser",
    "bench": "bun tests/bench/run.bench.js",
    "e2e": "PLAYWRIGHT_BROWSERS_PATH=tmp/pw-browsers bun tests/e2e/run.e2e.js",
    "e2e:install": "PLAYWRIGHT_BROWSERS_PATH=tmp/pw-browsers bunx playwright install firefox"
  },
  "dependencies": {
    "bootstrap": "5.3.3",
    "chart.js": "4.4.3",
    "handlebars": "4.7.8",
    "requirejs": "2.3.6",
    "requirejs-text": "2.0.16"
  },
  "devDependencies": {
    "happy-dom": "^21.0.4",
    "playwright": "^1.66.1"
  }
}
```

- Dependencies are **exact** (`X.Y.Z`, no `^`/`~`/`*`); devDependencies stay
  unchanged.
- `postinstall` is the **single automatic sync mechanism**: it runs
  `bun scripts/sync-vendor.js` so every `bun install` regenerates vendor
  files — normal, repeated and `--production` installs (verified with Bun).
  The CI test job (`bun install --frozen-lockfile`) and the deploy job (`bun
  install --frozen-lockfile --production`) therefore need **no** explicit sync
  step. There is **no separate npm sync script** in `package.json`. If
  scripts are skipped (e.g. `--ignore-scripts`), run `bun
  scripts/sync-vendor.js` directly before testing/building.
- `bun.lock` is regenerated with `bun install` and committed; it stays tracked
  for CI/deploy `--frozen-lockfile` installs and is excluded from the Docker
  build context (`.dockerignore`), since the Dockerfile never runs `bun
  install`.

### Workflow contract (`.github/workflows/deploy.yml` — deploy job updated)

The `test` job **stays `026`'s original four steps** — checkout, SHA-pinned
`oven-sh/setup-bun` (`bun-version: "1.x"`), `bun install --frozen-lockfile`
(whose root `postinstall` generates `src/client/vendor/`) and `bun test` —
with **no explicit sync step**:

```yaml
      - run: bun install --frozen-lockfile
      - run: bun test
```

The **deploy job** adds SHA-pinned `oven-sh/setup-bun` (same SHA and
`bun-version: "1.x"` as the test job) and a production install before
`setup-flyctl` / `flyctl deploy`, so its own fresh checkout generates
`src/client/vendor/` for the uploaded build context (jobs do not share files):

```yaml
      - uses: actions/checkout@3d3c42e5aac5ba805825da76410c181273ba90b1 # v7.0.1
      - uses: oven-sh/setup-bun@0c5077e51419868618aeaa5fe8019c62421857d6 # v2.2.0
        with:
          bun-version: "1.x"
      - run: bun install --frozen-lockfile --production
      - uses: superfly/flyctl-actions/setup-flyctl@ed8efb33836e8b2096c7fd3ba1c8afe303ebbff1 # 1.6
      - run: flyctl deploy --remote-only --ha=false
        env:
          FLY_API_TOKEN: ${{ secrets.FLY_API_TOKEN }}
```

Everything else in `deploy.yml` stays exactly as specified in `026`: triggers
(`push`, `pull_request`, `workflow_dispatch`), top-level
`permissions: contents: read`, two jobs (`test`, `deploy`), `runs-on:
ubuntu-latest`, SHA-pinned `actions/checkout` + `oven-sh/setup-bun`
(`bun-version: "1.x"`), no e2e/bench, `deploy` `needs: test`,
main+push/dispatch `if`, job-level concurrency `fly-deploy-buujai` /
`cancel-in-progress: false`, `FLY_API_TOKEN` via the deploy step `env` only, no
other secrets. `tests/vendor.test.js` asserts the test job has only `bun
install --frozen-lockfile` then `bun test`, and the deploy job runs
checkout → setup-bun → `bun install --frozen-lockfile --production` →
setup-flyctl → `flyctl deploy --remote-only --ha=false` with no explicit sync
script invocation (the production install's root `postinstall` generates the
vendor files).

### Dependabot contract (`.github/dependabot.yml` — unchanged)

No edit to `.github/dependabot.yml`. It keeps version 2 and exactly three
entries on `directory: "/"`, `target-branch: "main"`, weekly:

- `bun`: `open-pull-requests-limit: 3`, group `dev-minor-patch` with
  `patterns: ["*"]` and `update-types: ["minor", "patch"]`. Dependabot's `bun`
  ecosystem scans both `dependencies` and `devDependencies` by default, so the
  five browser libraries are covered by the same group; major bumps stay
  separate. (Group name is historical; no config change needed.)
- `github-actions`: groups minor/patch action pin updates
  (`actions-minor-patch`), majors separate.
- `docker`: `open-pull-requests-limit: 2`, no group; now updates the pinned
  `oven/bun:<tag>@sha256:<digest>` line in the single-stage `Dockerfile`.

No secrets/registries/auto-merge; Dependabot PRs never receive
`FLY_API_TOKEN` and never deploy.

## CSV import

N/A — no change to CSV import/parsing.

## Tagging rule engine

N/A.

## Reporting

N/A.

## UI spec

- No view, template, RequireJS module, client state, CSS or Bootstrap component
  changes. `src/client/index.html` and `src/client/js/boot-require.js` keep
  loading the same local `/vendor/*` paths; the generated files are identical
  in name and content to today's vendored files (initial versions unchanged).
- No CDN or external URL is added anywhere in client code; CSP stays
  `default-src 'self'`. The generated `src/client/vendor/` is served by the
  existing static route; `node_modules` is never served or shipped in the
  final image.

## Edge cases

- **Fresh checkout / missing `src/client/vendor/`:** vendor files are generated
  and git-ignored; `bun test`, `bun run dev`, e2e, bench and manual deploys
  require `bun install` first. CI runs `bun install --frozen-lockfile` then
  `bun test` (the install's `postinstall` generates vendor); the deploy job
  runs a fresh checkout + `bun install --frozen-lockfile --production` (its
  `postinstall` generates vendor) before `flyctl deploy` uploads the build
  context. The manual fallback is `bun scripts/sync-vendor.js` directly.
  `tests/vendor.test.js` should fail with a clear message telling the user to
  run `bun install` when a destination is missing.
- **`bun install` lifecycle behaviour:** the root `postinstall` runs on
  normal, repeat and `--production`/`--omit=dev` installs (verified with Bun),
  so the explicit sync steps previously proposed for `deploy.yml`/the
  Dockerfile were removed as redundant, and no separate npm sync script is
  defined. **Caveat:** if an install is run with `--ignore-scripts` (or
  lifecycle scripts are disabled by configuration) the sync does not run —
  run `bun scripts/sync-vendor.js` directly before testing or deploying. The
  sync is idempotent, so running it again is harmless.
- **`bun install --production` / `--omit=dev`:** the deploy job runs this to
  omit devDependencies (neither `happy-dom` nor `playwright` installed) while
  still installing the five browser `dependencies` and running the root
  `postinstall`; `bun.lock` must be tracked and match `package.json`
  (`--frozen-lockfile`). The Dockerfile itself never runs `bun install`.
- **Upstream file missing or empty:** `scripts/sync-vendor.js` validates all
  sources first and fails with exit `1` (clear package + path message); no
  destination is partially written; `bun test` / Docker build fail loudly.
- **Upstream path changes in a new version (e.g. Chart.js major):** the
  Dependabot PR's CI install/sync fails; the PR stays red until a reviewed
  change updates the mapping (and spec if the vendored path changes). No silent
  success with stale files.
- **Upstream banner format changes:** sync copies bytes verbatim; the banner
  version assertion in `tests/vendor.test.js` fails if a banner is missing or
  has a different format, flagging the PR for review. License text is never
  stripped/rewritten.
- **Package added to `dependencies` without a mapping:** sync fails with an
  unmapped-dependency error; `tests/vendor.test.js` also asserts the mapping
  covers every `dependencies` key and no unmapped extras. A new browser library
  requires a mapping addition (spec/PR).
- **Unwanted files in `src/client/vendor/`:** sync removes files not in the
  mapping (deterministic six-file directory). Generated files are not tracked,
  so no git churn.
- **Dependabot bun PR:** updates `package.json` + `bun.lock` only; CI installs
  the new versions, sync regenerates vendor files, and `bun test` runs against
  them. No secrets/Fly token on PR runs; `deploy` job skipped. Major bumps
  arrive as separate PRs (not in `dev-minor-patch`).
- **Dependabot docker PR:** must update the single `FROM` line to an exact
  `oven/bun:<X.Y.Z>@sha256:<64hex>` (multi-arch index digest, not a per-arch
  digest like the amd64/arm64 `images[].digest` values from Docker Hub).
  `tests/deployConfig.test.js` asserts the tag+digest **format** only (never
  the literal current digest/version), so a valid Dependabot bump passes
  `bun test` without test edits. If it drops the digest/tag or uses a floating
  tag, the format test fails; fix before merge. If a new tag is missing from
  Docker Hub or the digest is wrong, the Fly build fails at image pull.
- **Base image digest vs tag:** both tag and digest are mandatory; tag-only
  (`oven/bun:1.5.0`) floats on the tag's moving digest, digest-only
  (`oven/bun@sha256:…`) loses human-readable version and Dependabot tag
  updates, floating tags (`oven/bun:1`, `1.x`, `latest`) or variants
  (`-slim`/`-alpine`) are forbidden. Exactly one `FROM` line (single-stage).
- **Docker context and vendor presence:** `src/client/vendor/` must **not** be
  excluded by `.dockerignore` and must exist on disk before `flyctl deploy`
  uploads the context. The deploy workflow guarantees this by running
  `bun install --frozen-lockfile --production` (root `postinstall` generates
  vendor) on a fresh checkout before `flyctl deploy`. Manual `fly deploy`
  requires `bun install` (or a direct `bun scripts/sync-vendor.js`) first; a
  deploy from a bare checkout would build an image without vendor assets
  (broken UI, `/vendor/*` 404s). `.dockerignore` still excludes `bun.lock` and
  `scripts` because the Dockerfile never installs packages or runs the sync
  script.
- **Image contents:** the single-stage image runs no package install and
  copies no `node_modules`; it contains `package.json` (for `"type": "module"`),
  `src/` and the uploaded generated `src/client/vendor/`, plus ENV/EXPOSE/CMD.
  Dev-only bench assets stay excluded (`019`).
- **`bun.lock` out of sync:** `bun install --frozen-lockfile` fails the CI test
  job and deploy job; developer regenerates `bun.lock` with `bun install` after
  changing `package.json`. The Docker build does not read `bun.lock`.
- **No network in tests:** `tests/vendor.test.js` compares generated files with
  local `node_modules` and uses temp directories/fixtures; it never contacts
  npm or Docker Hub. The sync script itself never uses the network.
- **Agents:** never run `gh workflow run`, never manage secrets, never run
  `flyctl`. Agents may run `bun install` locally (which generates vendor via
  `postinstall`; manual fallback `bun scripts/sync-vendor.js`) and commit
  `package.json`/`bun.lock`/`scripts/sync-vendor.js`; they never commit
  generated `src/client/vendor/` files (git-ignored).
- **Dependabot PRs must remain mergeable without test edits:** Dependabot
  legitimately bumps package versions (`package.json` + `bun.lock`), the
  Docker base-image tag + digest, and workflow action SHAs/comments. All
  assertions in `tests/deployConfig.test.js`, `tests/deployWorkflow.test.js`
  and `tests/vendor.test.js` must check **format/presence and dynamic
  consistency** (one `FROM oven/bun:<X.Y.Z>@sha256:<64hex>` line with no
  floating tag; exact semver strings in `package.json`; lockfile/banner match
  the version derived from `package.json`; 40-hex action SHA + version
  comment), never a literal current version, digest or SHA. A Dependabot PR
  must pass `bun test` as-is; for base-image and action bumps the tests stay
  format-only. Docs (`AGENTS.md`, `019`, `026`, `027`) may lag behind a merged
  bump until a follow-up doc update by the architect; documentation assertions
  in tests therefore accept the pinned tag+digest **format/placeholder** rather
  than the literal current digest/version.

## Acceptance criteria

Tag every criterion with its verification tier. All automated checks below are
`[unit]` (`bun test`, offline) and live in `tests/deployConfig.test.js` /
`tests/vendor.test.js` (except existing tests kept passing). There are no
`[api]`, `[browser]`, `[e2e]` or `[bench]` criteria; live GitHub/Dependabot and
Fly build confirmation is `[browser-manual]`.

### Base image & Dockerfile ([unit] — `tests/deployConfig.test.js`)

- [ ] `[unit]` Given `Dockerfile`, then it has exactly one `FROM` line
      matching `^FROM oven\/bun:\d+\.\d+\.\d+@sha256:[0-9a-f]{64}\s*$`
      (format only — tests must **not** assert the literal current version or
      digest, so Dependabot tag/digest bumps pass `bun test` without test
      edits; the current pin in this spec is informational), with no `AS`
      stage alias and no second `FROM`.
- [ ] `[unit]` Given `Dockerfile`, then it contains no floating tag
      (`oven/bun:1`, `:1.5`, `:1.x`, `:latest`), no variant suffix
      (`-slim`/`-alpine`), no tag-only or digest-only `oven/bun` reference, and
      no other base image.
- [ ] `[unit]` Given `Dockerfile`, then it copies `package.json` (`COPY
      package.json ./`) and `src` (`COPY src ./src`), and contains **no**
      `COPY bun.lock`, **no** `COPY scripts`, **no** `COPY --from=...`, and no
      `node_modules` reference.
- [ ] `[unit]` Given `Dockerfile`, then it runs no package-install command
      (`bun install`, `bun add`, `npm install/ci/add`, `yarn`, `pnpm`), has no
      `RUN` line at all (or no install/sync invocation), and contains no
      explicit sync invocation (`sync-vendor.js`, `postinstall`, npm run
      script).
- [ ] `[unit]` Given `Dockerfile`, then it sets
      `ENV BUUJAI_DB=/data/buujai.sqlite` and `ENV PORT=3000`, `EXPOSE 3000`,
      runs `CMD ["bun", "src/server/index.js"]`, and otherwise matches the
      original `019` single-stage shape (`WORKDIR /app`).
- [ ] `[unit]` Given `.dockerignore`, then it does **not** contain
      `src/client/vendor` (or `src/client`), so generated vendor files are
      uploaded into the build context; and it contains `node_modules`,
      `tests`, `docs`, `AGENTS.md`, `tmp`, `*.sqlite*`, `*.csv`, `.git`,
      `.opencode`, `.idea`, `.playwright-mcp`, `bun.lock`, `scripts`,
      `src/client/bench.html`, `src/client/css/bench.css`,
      `src/client/js/bench`.

### Package manifest & sync script ([unit] — `tests/vendor.test.js`)

- [ ] `[unit]` Given `package.json`, then `dependencies` keys are exactly the
      five browser packages (`bootstrap`, `chart.js`, `handlebars`,
      `requirejs`, `requirejs-text`), each value is an exact semver string
      matching `^\d+\.\d+\.\d+$` (no `^`/`~`/`*`/range/`latest`), and versions
      are read **dynamically** from `package.json` — tests must not hard-code
      the current version numbers (the versions listed in this spec are only
      the initial values), so Dependabot `bun` PRs pass `bun test` without
      test edits. `devDependencies` still contains `happy-dom` and `playwright`,
      and `scripts["postinstall"]` is exactly `bun scripts/sync-vendor.js` (the
      only automatic sync mechanism). There is no separate manual-sync npm
      script key in `package.json` (only `postinstall`; tests assert no sync
      alias is defined or required), and nothing in `deploy.yml` or the
      `Dockerfile` invokes one.
- [ ] `[unit]` Given `bun.lock`, then it exists as text, is non-empty, and for
      each of the five production dependency packages derived from
      `package.json` it records `<name>@<version>` for the current
      `package.json` version (so a Dependabot lockfile bump stays consistent
      without hard-coded versions; `bun install --frozen-lockfile` succeeds).
- [ ] `[unit]` Given `scripts/sync-vendor.js`, then it exists, is non-empty,
      imports only Node/Bun built-ins (`node:` imports; no npm package
      specifiers), makes no network calls, and contains no CDN URLs
      (`unpkg.com`, `cdn.jsdelivr.net`, `cdnjs.cloudflare.com`, `esm.sh`).
- [ ] `[unit]` Given the script's exported mapping, then it covers every key
      in `package.json` `dependencies` (no unmapped dependency, no mapping
      package missing from `dependencies`) and maps exactly the six
      upstream→`src/client/vendor/*` destinations listed in §Sync mapping.
- [ ] `[unit]` Given a temp root with a fixture `package.json` (using arbitrary
      fixture version strings, not the live repo versions), a `scripts/` copy
      and fixture `node_modules` packages, when `syncVendor({ root })` (or
      CLI `--root <dir>`) runs, then: it creates `src/client/vendor/` if
      absent; copies each source file's bytes verbatim (destination bytes ===
      source bytes); removes an extra unexpected file in the destination dir;
      and running it twice produces identical bytes (idempotent).
- [ ] `[unit]` Given the same fixture where a mapped package is absent from
      `node_modules`, a mapped source file is missing, a source file is
      0 bytes, or `package.json` has an unmapped dependency, when `syncVendor`
      / CLI runs, then it fails (throws / exit code `1`, error message names
      the package/path) and the destination directory is not partially
      updated.
- [ ] `[unit]` Given the real repository after `bun install`, then all six
      `src/client/vendor/` destination files exist, each file's bytes equal
      the corresponding `node_modules/<pkg>/<upstream>` bytes, and the banner
      version matches the version read dynamically from the `package.json`
      dependency entry (never a hard-coded version) where banners exist:
      - `bootstrap.bundle.min.js` / `bootstrap.min.css`:
        `/Bootstrap\s+v(\d+\.\d+\.\d+)/`
      - `chart.umd.js`: `/Chart\.js\s+v(\d+\.\d+\.\d+)/`
      - `handlebars.min.js`: `/handlebars\s+v(\d+\.\d+\.\d+)/i`
      - `require.js`: `/RequireJS\s+(\d+\.\d+\.\d+)/`
      - `text.js`: `/@license\s+text\s+(\d+\.\d+\.\d+)/`
      Each file's leading banner (first 2048 bytes) also contains a license
      notice (`/@license|Licensed under MIT|Released under the MIT/i`).
      If a destination file is missing, the test fails with a message telling
      the user to run `bun install`.

### Generated vendor directory & `.gitignore` ([unit] — `tests/vendor.test.js`)

- [ ] `[unit]` Given `.gitignore`, then it contains `/src/client/vendor/` (or
      `src/client/vendor/`); and `.dockerignore` does **not** exclude
      `src/client/vendor` (the generated files stay in the Docker build
      context).
- [ ] `[unit]` Given the repository, then no file under `src/client/vendor/`
      is tracked by git (`git ls-files src/client/vendor` is empty; skip
      gracefully only if `.git` is unavailable), i.e. the previously
      committed vendor files were removed from the index and the directory is
      generated, not source.
- [ ] `[unit]` Given the client app files (excluding `src/client/vendor/` and
      `src/client/js/bench/`), then `src/client/index.html`,
      `src/client/js/**/*.js`, `src/client/css/app.css` and
      `src/client/templates/**/*.hbs` contain no vendor CDN hosts
      (`unpkg.com`, `cdn.jsdelivr.net`, `cdnjs.cloudflare.com`, `esm.sh`);
      `index.html` and `boot-require.js` still load `/vendor/*` locally, and
      existing `tests/uiTokens.test.js` external-URL guard passes.

### CI workflow & Dependabot ([unit] — `tests/vendor.test.js` + existing tests)

- [ ] `[unit]` Given `.github/workflows/deploy.yml`, then the `test` job runs
      `bun install --frozen-lockfile` then `bun test` (in that order) only —
      it contains no sync script/step (restored to `026`'s original 4 test
      steps; `postinstall` generates vendor files during install) — and still
      contains no e2e/bench commands.
- [ ] `[unit]` Given the `deploy` job, then its steps run in order:
      `actions/checkout` → `oven-sh/setup-bun` (same SHA-pinned ref and
      `bun-version: "1.x"` as the test job) → `bun install --frozen-lockfile
      --production` → `superfly/flyctl-actions/setup-flyctl` → `flyctl deploy
      --remote-only --ha=false`; it contains no explicit sync script
      invocation (`bun scripts/sync-vendor.js` / any vendor npm script) —
      the production install's root `postinstall` generates
      `src/client/vendor/` on the runner.
- [ ] `[unit]` Given `.github/workflows/deploy.yml`, then it still has
      top-level `permissions: contents: read` only, all actions SHA-pinned
      with version comments, `bun-version: "1.x"` in both jobs, deploy only on
      `main` push/dispatch with `needs: test` and the main+event `if`,
      `flyctl deploy --remote-only --ha=false` exactly once, concurrency
      `fly-deploy-buujai` / `cancel-in-progress: false` on the deploy job only,
      and `FLY_API_TOKEN` only in the deploy step `env:` (no other secrets, no
      e2e/bench); `tests/deployWorkflow.test.js` is updated with these
      assertions and passes.
- [ ] `[unit]` Given `.github/dependabot.yml`, then it still has exactly the
      three `bun`, `github-actions`, `docker` ecosystems (weekly, `main`,
      limits 3/3/2), the `bun` entry has no `dependency-type`/`allow`
      restriction (so production `dependencies` are covered), its
      `dev-minor-patch` group matches `patterns: ["*"]` with `minor`/`patch`
      update-types (majors separate), the `docker` entry has no group, and
      there are no secrets/registries/auto-merge; no
      `.github/workflows/update-vendor.yml` and no `vendor.lock.json` exist in
      the repository.

### Documentation ([unit] — `tests/vendor.test.js`)

- [ ] `[unit]` Given `AGENTS.md`, then it mentions the pinned
      `oven/bun:<X.Y.Z>@sha256:<digest>` base-image format and single-stage
      Dockerfile (asserted as format/placeholder — regex
      `oven/bun:\d+\.\d+\.\d+@sha256:[0-9a-f]{64}` or the placeholder — **not**
      a literal current digest/version, so docs assertions keep passing after
      Dependabot bumps), the deploy job's production install generating vendor
      files for the Docker build context (`.dockerignore` keeps
      `src/client/vendor`), `scripts/sync-vendor.js`, `postinstall` (manual
      fallback `bun scripts/sync-vendor.js`), git-ignored generated
      `src/client/vendor/`, the five browser `dependencies` being build-time
      vendoring sources only (final image has no `node_modules`), manual deploy
      runs `bun install` first, `027`, and still states agents never run
      `flyctl`/trigger workflows/touch production.
- [ ] `[unit]` Given `docs/requirements/019-fly-io-deployment.md`, then it has
      a revised-by note for `027-vendor-and-base-image-updates.md`, its
      Dockerfile code/table/acceptance text shows the pinned tag+digest
      single-stage image format (no install/vendor stage; assertions check the
      `oven/bun:<X.Y.Z>@sha256:<digest>` format, not a literal digest), its
      `.dockerignore` listing excludes `bun.lock`/`scripts` and does **not**
      exclude `src/client/vendor`, and its manual deploy runbook says to run
      `bun install` before `fly deploy`.
- [ ] `[unit]` Given `docs/requirements/026-github-actions-deploy.md`, then it
      has a revised-by note for `027-vendor-and-base-image-updates.md`, its
      Docker-base-image/Dependabot wording describes the pinned
      `oven/bun:<X.Y.Z>@sha256:<digest>` tag/digest single-stage image format
      (asserted as format, not a literal digest) and the `bun` entry covering
      the browser libraries in `dependencies`; its test-job sketch stays at the
      original 4 steps; and its deploy-job sketch includes pinned `setup-bun` +
      `bun install --frozen-lockfile --production` before `setup-flyctl` /
      `flyctl deploy`.
- [ ] `[unit]` Given `docs/requirements/024-license.md`, then it has a
      revised-by/related note for `027` stating vendor files are generated
      from the MIT-licensed npm packages by `scripts/sync-vendor.js`, copied
      verbatim with license banners preserved, and guarded by
      `tests/vendor.test.js`.
- [ ] `[unit]` Given `README.md` (per `docs/requirements/025-readme.md`'s
      revised-by note), then the `bun install` quick-start line no longer says
      "dev/test dependencies only" and reflects that install also fetches the
      browser libraries and generates `src/client/vendor/`;
      `tests/readme.test.js` still passes.
- [ ] `[unit]` Given `docs/requirements/027-vendor-and-base-image-updates.md`,
      then it exists and is non-empty.

### Full suite ([unit])

- [ ] `[unit]` After `bun install` (`src/client/vendor/` generated),
      `bun test tests/vendor.test.js tests/deployConfig.test.js
      tests/deployWorkflow.test.js tests/readme.test.js tests/uiTokens.test.js`
      passes, and then full `bun test` passes (all offline, in-memory SQLite).

### Live verification ([browser-manual] — user-run, not an agent)

Agents never trigger workflows, manage secrets, or touch production/Fly. After
the change lands on `main`:

- [ ] `[browser-manual]` GitHub **Insights → Dependency graph → Dependabot**
      shows `bun`, `github-actions` and `docker` active. When a browser library
      update is available, a Dependabot PR updates `package.json` + `bun.lock`
      (no vendor files in the diff) and its PR run shows `test` green with
      `bun install --frozen-lockfile` (its `postinstall` generating the vendor
      files) then `bun test`, and `deploy` skipped.
- [ ] `[browser-manual]` Merging a library update PR to `main` runs `test` →
      `deploy`; the deployed app serves the new files from `/vendor/*` with no
      external requests in the browser network panel, `/api/session` returns
      `200`, and the `019` live checklist still passes.
- [ ] `[browser-manual]` When Bun publishes a new tag, a Dependabot `docker` PR
      updates the single `FROM` line's tag + digest; its PR run is tests-only
      and `deploy` skipped; merged to `main`, the deploy job runs setup-bun +
      production install (generating vendor for the context) and deploys the
      image built from the pinned single-stage Dockerfile to one Machine on the
      existing volume.
- [ ] `[browser-manual]` A local checkout after `bun install` has
      `git status` clean (vendor files ignored), the six `src/client/vendor/`
      files present, and `bun test` passes; the manual fallback
      `bun scripts/sync-vendor.js` also reports the six synced files.

## Browser acceptance tests

- None. No UI change and no `[browser]` or `[e2e]` criteria. The sync script,
  generated files, Dockerfile and workflow/dependabot invariants are covered by
  the offline `[unit]` tests (`tests/vendor.test.js`, updated
  `tests/deployConfig.test.js`). The GitHub/Fly/Dependabot behaviour is the
  user-run `[browser-manual]` checklist above. Existing `tests/browser/` and
  `tests/e2e/` suites stay unchanged; the browser harness loads the generated
  `src/client/vendor/handlebars.min.js`, so `bun install` must have run. No
  bench change (no benchmarked path touched).

## Task breakdown

1. **`package.json` + lockfile:** add exact `dependencies` (`bootstrap` 5.3.3,
   `chart.js` 4.4.3, `handlebars` 4.7.8, `requirejs` 2.3.6, `requirejs-text`
   2.0.16) and `"postinstall": "bun scripts/sync-vendor.js"` as the only sync
   script (no separate sync alias); run `bun install` to update `bun.lock`
   (and generate vendor via `postinstall`).
2. **`scripts/sync-vendor.js`:** implement the zero-dependency mapping/copy
   CLI + exports (`VENDOR_FILES`, `syncVendor`, `main`, `--root`); verify the
   six upstream paths against the installed packages (and the current npm
   `latest` versions as of Dec 2026) per §Sync mapping; validate-all-then-write,
   verbatim bytes, missing/empty/unmapped failure with exit `1`, remove
   unexpected files from `src/client/vendor/`, create dir as needed,
   idempotent.
3. **Generated vendor directory:** add `/src/client/vendor/` to `.gitignore`;
   untrack the six files (`git rm -r --cached src/client/vendor`, files stay
   generated on disk after `bun install`); keep the `/vendor/*` paths and app
   code unchanged.
4. **Dockerfile (single-stage, pinned):** restore the `019` shape with the
   pinned `FROM oven/bun:1.5.0@sha256:01967713f1169462f5d7a800801b3371a1061262bb44b9425a9049cee5d8eed8`
   (no alias/stages), `WORKDIR /app`, `COPY package.json ./`, `COPY src ./src`,
   `ENV PORT=3000`, `ENV BUUJAI_DB=/data/buujai.sqlite`, `EXPOSE 3000`,
   `CMD ["bun", "src/server/index.js"]`. No install, no `bun.lock`/`scripts`
   COPY, no `node_modules`.
5. **`.dockerignore`:** do **not** exclude `src/client/vendor` (must be
   uploaded in the build context); restore the `bun.lock` exclusion and add
   `scripts`; keep existing exclusions.
6. **`.github/workflows/deploy.yml`:** leave the test job unchanged; update
   the deploy job steps to checkout → pinned `oven-sh/setup-bun`
   (`bun-version: "1.x"`) → `bun install --frozen-lockfile --production` →
   `setup-flyctl` → `flyctl deploy --remote-only --ha=false` (token via step
   `env` only; permissions/concurrency/pins unchanged). Leave
   `.github/dependabot.yml` unchanged.
7. **`tests/deployConfig.test.js`:** update the Dockerfile tests to the
   single-stage pinned tag+digest rules (no install/vendor stage/
   `bun.lock`/`scripts` COPY, no `node_modules`, ENV/EXPOSE/CMD) and update
   `.dockerignore` expectations (`src/client/vendor` NOT excluded;
   `node_modules`/`bun.lock`/`scripts`/tests/docs etc. excluded). Update
   `tests/deployWorkflow.test.js` for the deploy-job step order (setup-bun +
   production install before setup-flyctl/fly deploy; no explicit sync).
8. **`tests/vendor.test.js`:** implement all `[unit]` criteria in the
   "Package manifest & sync script", "Generated vendor directory & no-CDN",
   "CI workflow & Dependabot" and "Documentation" groups (offline; temp-dir
   fixtures; no network).
9. **Docs:** update `README.md`'s quick-start `bun install` comment (the
   README is outside the architect's write scope; see `025`'s revised-by note:
   no longer "dev/test dependencies only", install also fetches the browser
   libraries and generates `src/client/vendor/`). The architect has updated
   `AGENTS.md`, `019`, `026`, `024` and `025`; verify the doc assertions in
   `tests/vendor.test.js` pass without further edits (flag any discrepancy
   instead of diverging).
10. **Verify:** run `bun install` (vendor generated), then
    `bun test tests/vendor.test.js tests/deployConfig.test.js
    tests/deployWorkflow.test.js tests/readme.test.js tests/uiTokens.test.js`,
    then full `bun test`. No `bun run e2e` (no UI/CSS/chart/download/auth path
    changed; vendor bytes stay the same initial versions) and no `bun run
    bench` (no benchmarked path changed). Note in the handoff that neither was
    run and why.
11. **User hand-out:** after merging to `main`, the user confirms the
    `[browser-manual]` checklist (Dependabot bun/docker PRs, tests-only PR
    runs, deploy job generating vendor files before `flyctl deploy`, Fly build
    from the pinned single-stage image, existing deploy flow and `019` live
    checklist).

(`AGENTS.md`, `019`, `026`, `024` and `025` updates are made by the architect
in this spec change; the developer implements `package.json` + `bun.lock`,
`scripts/sync-vendor.js`, `.gitignore`/untracking, `Dockerfile`,
`.dockerignore`, `deploy.yml`, `README.md` quick-start comment, and tests.)

## Open questions

- None. Decisions locked: single-stage Dockerfile with the pinned base image
  tag + multi-arch index digest
  (`oven/bun:1.5.0@sha256:01967713f1169462f5d7a800801b3371a1061262bb44b9425a9049cee5d8eed8`,
  Dependabot `docker` entry unchanged); browser libraries declared as exact
  `dependencies` in `package.json` (initial versions match current vendored
  files); zero-dependency `scripts/sync-vendor.js` invoked automatically by
  the root `postinstall` on every `bun install` (normal, repeat and
  `--production` — verified with Bun), so the CI test job (`bun install
  --frozen-lockfile` then `bun test`) needs no explicit sync step; the deploy
  job runs its own pinned `setup-bun` + `bun install --frozen-lockfile
  --production` before `flyctl deploy` so `src/client/vendor/` exists in the
  uploaded Docker build context; the manual fallback is `bun
  scripts/sync-vendor.js` directly (no npm sync alias); generated
  `src/client/vendor/` is git-ignored but **not** excluded from the Docker
  build context (`.dockerignore` excludes `bun.lock`/`scripts` and existing
  dev/test paths); manual `fly deploy` requires `bun install` first; no custom
  workflow/manifest/lockfile; `.github/dependabot.yml` unchanged (bun group
  covers prod+dev minor/patch; majors separate); no auto-merge, no CDN, no new
  runtime deps in the image.
