# 035 — SonarCloud analysis and coverage in CI

> Status: implemented
> Owner: javascript-architect
> Branch: `spec/035-sonarcloud-ci`
> Depends on: `026-github-actions-deploy.md` (`.github/workflows/deploy.yml`,
> `tests/deployWorkflow.test.js`, `.github/dependabot.yml`),
> `034-readme-screenshots-git-lfs.md` (test job `actions/checkout` `lfs: true`),
> `027-vendor-and-base-image-updates.md` (vendor sync / deploy job production
> install), `015-agent-testing-workflow.md` (`bun test` is the CI gate; e2e and
> bench stay out of CI), `013-encryption-performance-benchmarks.md` (bench is
> opt-in).
> Amends: `026` (a third `sonar` job; the `test` job runs coverage and uploads
> the LCOV report; the `deploy` job requires both `test` and `sonar`; the new
> `SONAR_TOKEN` secret and three new SHA-pinned actions). Updates `AGENTS.md`
> (repository layout, deployment section, commands).
> Decisions (confirmed with the user):
> - SonarCloud organization **`solvped`**, project key **`solvped_buujai`**
>   (imported from GitHub `solvped/buujai`).
> - A failing SonarCloud **Quality Gate blocks the deploy** (`sonar.qualitygate.wait=true`).
> - SonarCloud **analyses all JS under `src` + `scripts`**, but **coverage is
>   measured for server-side JS only** (`src/client/**`, `tests/**`, `scripts/**`
>   are coverage exclusions — Bun cannot instrument the client AMD modules the
>   happy-dom harness evaluates with `new Function`).
> - The `test` job produces `coverage/lcov.info` and uploads it as an artifact;
>   a separate `sonar` job downloads it and runs the scan (tests run once).
> - When `SONAR_TOKEN` is unavailable on a `pull_request` run (fork PRs and
>   Dependabot PRs never receive repository secrets) the scan is **skipped**;
>   on any `push`/`workflow_dispatch` without the token the `sonar` job **fails
>   loudly** so `main` never deploys without analysis.
>
> **No product behaviour, API, schema, UI, runtime/dev dependency, Dockerfile,
> `fly.toml` or `package.json` change.** CI configuration, SonarCloud project
> config, tests and docs only.

## Summary & motivation

Spec `026` runs `bun test` on every pull request and branch push and deploys to
Fly.io on pushes to `main` (after `deploy`'s `needs: test`). There is no static
analysis of the codebase and no coverage measurement: regressions in code quality,
duplicated code, security hotspots or untested new server code are invisible until
review, and nothing measures how much of the code the test suite covers.

This spec integrates **SonarQube Cloud (SonarCloud)** into the existing
`.github/workflows/deploy.yml` workflow and feeds it **Bun's built-in test
coverage**:

- the `test` job runs `bun test --coverage --coverage-reporter=text --coverage-reporter=lcov`
  (same suite, plus a text summary in the log and `coverage/lcov.info`) and
  uploads `coverage/lcov.info` as the `coverage` artifact;
- a new `sonar` job (`needs: test`) checks out the full git history, downloads
  the coverage artifact and runs the SHA-pinned official
  `SonarSource/sonarqube-scan-action`, authenticating with the repository secret
  `SONAR_TOKEN`; the scan waits for the SonarCloud **Quality Gate** and fails if
  it fails;
- the `deploy` job now has `needs: [test, sonar]`, so **analysis (and its
  quality gate, including coverage on new code) always completes successfully
  before a deploy** on `main`.

No new package dependency is added: SonarCloud is a GitHub Actions workflow
service, and `sonarqube-scan-action` is a SHA-pinned workflow action (like
`actions/checkout` and `superfly/flyctl-actions/setup-flyctl`, covered by the
existing Dependabot `github-actions` entry). `package.json`, `bun.lock`,
`Dockerfile`, `fly.toml`, `.dockerignore` runtime behaviour and `src/` are
unchanged. Agents still never trigger workflows, manage secrets or deploy.

## Goals

- Extend the `test` job to measure coverage:
  `bun test --coverage --coverage-reporter=text --coverage-reporter=lcov`, and
  upload `coverage/lcov.info` as the artifact `coverage`
  (`if-no-files-found: error`, `retention-days: 1`) with SHA-pinned
  `actions/upload-artifact`.
- Add a third workflow job `sonar` (`name: SonarCloud`, `needs: test`,
  `runs-on: ubuntu-latest`, `timeout-minutes: 15`) that:
  1. fails loudly when `SONAR_TOKEN` is empty and the event is not
     `pull_request` (guard step);
  2. checks out the repo with `fetch-depth: 0` (full history for SonarCloud
     new-code/blame detection) — no LFS;
  3. downloads the `coverage` artifact into `coverage/`;
  4. runs the SHA-pinned `SonarSource/sonarqube-scan-action` with `SONAR_TOKEN`
     passed only via step `env`, only when `SONAR_TOKEN` is non-empty
     (`if: env.SONAR_TOKEN != ''`).
- Add root `sonar-project.properties` targeting organization `solvped`, project
  key `solvped_buujai`: analyse JavaScript under `src` and `scripts`, index
  `tests/**/*.js` as tests, read coverage from `coverage/lcov.info`, exclude
  `src/client/vendor/**` from analysis, exclude `src/client/**`, `tests/**` and
  `scripts/**` from coverage, and set `sonar.qualitygate.wait=true` with a
  300-second timeout.
- Make `deploy` wait for analysis: `needs: [test, sonar]` (the deploy `if`,
  job-level concurrency group `fly-deploy-buujai`/`cancel-in-progress: false`,
  checkout/setup-bun/production-install/setup-flyctl/deploy steps and
  `FLY_API_TOKEN` handling from `026`/`027` stay unchanged).
- Keep least privilege: top-level `permissions: contents: read` only; no
  `write` scopes, no `id-token`, no `GITHUB_TOKEN` usage in any step (SonarCloud
  PR decoration is provided by the SonarQube Cloud GitHub App, not by the
  workflow token).
- Keep every `uses:` pinned to a full 40-char lowercase commit SHA with a
  same-line version comment, including the three new actions.
- Never run `bun run e2e`, `bun run e2e:install`, `bunx playwright install` or
  `bun run bench` in CI (unchanged from `026`/`013`/`015`).
- Git-ignore coverage output: add `coverage/` to `.gitignore` and `coverage` to
  `.dockerignore` (so a local coverage run never reaches the Fly build context).
- Update `tests/deployWorkflow.test.js` to assert the three-job workflow, the
  coverage command/artifact, the sonar job/guard/scan wiring, the deploy
  `needs`, the two allowed secrets, and the `sonar-project.properties`
  contents.
- Update `026-github-actions-deploy.md` and `AGENTS.md` so the workflow contract
  and conventions stay consistent with this spec.

## Non-goals

- No application code, API, schema, migration, UI, template, CSS, Dockerfile,
  `fly.toml`, `package.json`, `bun.lock` or dependency change.
- No SonarCloud web UI configuration automation: creating the organization /
  project, disabling Automatic Analysis, generating the `SONAR_TOKEN`, installing
  the SonarQube Cloud GitHub App and tuning the Quality Gate are **one-time
  user-run steps** (flows below). Agents never create accounts, tokens or
  secrets.
- No change to the Quality Gate definition (`Sonar way` default is used, which
  requires ≥ 80% coverage on new code, etc.). Changing thresholds is a
  SonarCloud project setting, not a repository change.
- No client-side (happy-dom / browser) coverage instrumentation: Bun cannot
  instrument the AMD modules evaluated with `new Function` by
  `tests/browser/amd.js`, and `[e2e]`/`[browser-manual]` coverage stays out of
  CI. Client JS is **analysed** statically but excluded from coverage
  computation (see §Coverage scope).
- No new coverage tool (no c8/istanbul/Codecov/Codeclimate), no `bunfig.toml`,
  no `coverageThreshold` gate inside Bun, no `package.json` script alias; CI
  invokes `bun test` with coverage flags directly.
- No HTML/CSS/Handlebars analysis (`sonar.inclusions=**/*.js`).
- No change to `.github/dependabot.yml`: the existing `github-actions` ecosystem
  entry already keeps the new action pins updated; no Dependabot secret is
  required (Dependabot PRs skip the scan).
- No change to triggers, deploy conditions, concurrency, or e2e/bench policy
  from `026`.

## User stories & flows

- As the owner, I want every pull request and branch push to measure test
  coverage and send the analysis to SonarCloud so quality and coverage
  regressions are visible on the PR.
- As the owner, I want a failing SonarCloud Quality Gate (including "coverage on
  new code") to stop a production deploy, because analysis must succeed before
  deploy.
- As the owner, I want the coverage report SonarCloud uses to come from the same
  `bun test` run that gates the PR — not a second test run.
- As a security-conscious owner, I want the SonarCloud token stored only as a
  GitHub secret, passed only to the scan step's environment, never printed and
  never committed in `sonar-project.properties`.
- As the owner, I want fork and Dependabot pull requests to still run tests
  (green when tests pass) even though they never receive the repository secret.
- As the owner, I want a missing/expired SonarCloud token on `main` to fail the
  workflow visibly rather than silently skipping analysis and deploying.

### Flow: pull request (same-repository branch) or push to any branch

1. `test` job: checkout (`lfs: true`) → `oven-sh/setup-bun` (`bun-version:
   "1.x"`) → `bun install --frozen-lockfile` →
   `bun test --coverage --coverage-reporter=text --coverage-reporter=lcov` →
   upload `coverage/lcov.info` as artifact `coverage`.
2. `sonar` job (`needs: test`): `SONAR_TOKEN` is available; the guard step is
   skipped; checkout (`fetch-depth: 0`), download the `coverage` artifact into
   `coverage/`, then run `SonarSource/sonarqube-scan-action` with `SONAR_TOKEN`
   in the step `env`. The scanner reads `sonar-project.properties`, ingests
   `coverage/lcov.info`, and waits up to 300 s for the Quality Gate; exit code
   is non-zero on scanner error or a failing gate → the `sonar` job fails.
3. `deploy` job is skipped (its `if` requires `refs/heads/main` plus `push` or
   `workflow_dispatch`).

### Flow: fork or Dependabot pull request (no repository secrets)

1. `test` job runs and uploads the coverage artifact as usual.
2. `sonar` job: `SONAR_TOKEN` is empty. The guard step is skipped (event is
   `pull_request`); the checkout, download-artifact and scan steps are skipped
   by their `if: env.SONAR_TOKEN != ''` condition. The job completes green
   without contacting SonarCloud.
3. `deploy` job is skipped.

### Flow: push to `main` (or manual `workflow_dispatch` on `main`)

1. `test` runs with coverage and uploads the artifact.
2. `sonar` runs the scan and waits for the Quality Gate. If the gate fails or
   the scanner errors, the `sonar` job fails.
3. `deploy` (`needs: [test, sonar]`) runs only when both succeeded: serialized
   by `fly-deploy-buujai`, checkout → setup-bun →
   `bun install --frozen-lockfile --production` → `setup-flyctl` →
   `flyctl deploy --remote-only --ha=false` with `FLY_API_TOKEN` in step `env`.
4. If `SONAR_TOKEN` is missing or expired on a `push`/`workflow_dispatch`, the
   guard step fails with `SonarCloud secret is not configured; analysis is
   required before deploy.` (constant text, no secret), so `sonar` is red and
   `deploy` is skipped — production stays on the previous version.

### Flow: one-time SonarCloud setup (user-run, never an agent)

1. Sign in to <https://sonarcloud.io> with GitHub and import the `solvped/buujai`
   repository into organization `solvped`. Confirm the project key is
   `solvped_buujai` (edit the key if SonarCloud generated a different one, and
   keep `sonar-project.properties` in sync).
2. In the project's **Administration → Analysis Method**, disable **Automatic
   Analysis** (CI-based analysis is required to supply coverage; the two cannot
   be mixed).
3. Generate a token (My Account → Security → Generate token, or a project
   analysis token) and store it as the repository secret `SONAR_TOKEN`:
   `gh secret set SONAR_TOKEN` or GitHub repo Settings → Secrets and variables →
   Actions → **New repository secret**. Never commit it; never add
   `sonar.login`/`sonar.token` to `sonar-project.properties`.
4. Ensure the **SonarQube Cloud GitHub App** is installed for the repository so
   pull requests receive SonarCloud checks/decoration (`permissions:
   contents: read` on the workflow needs no write scope for this).
5. (Optional) To analyse Dependabot PRs too, add the same value as a
   **Dependabot** secret named `SONAR_TOKEN` (Settings → Secrets and variables →
   Dependabot). Without it, Dependabot PRs run tests only and skip the scan.
6. Push a branch/PR and confirm the `SonarCloud` job runs and the project's
   overview shows the coverage percentage for server-side JS.

## Domain model

No application entities or schema changes. Repository artifacts touched:

| Artifact | Purpose | Key contents |
| -------- | ------- | ------------ |
| `.github/workflows/deploy.yml` | CI + analysis + deploy | 3 jobs: `test` (adds coverage flags + `upload-artifact`), `sonar` (new, `needs: test`, guard + checkout `fetch-depth: 0` + `download-artifact` + `sonarqube-scan-action`), `deploy` (`needs: [test, sonar]`, unchanged steps/concurrency/`FLY_API_TOKEN`) |
| `sonar-project.properties` (new, repo root) | SonarCloud project config | org `solvped`, key `solvped_buujai`, sources `src,scripts` with `sonar.inclusions=**/*.js`, tests `tests/**/*.js`, lcov path `coverage/lcov.info`, coverage exclusions, `sonar.qualitygate.wait=true` (300 s) |
| `.gitignore` | Ignore local coverage output | add `coverage/` |
| `.dockerignore` | Keep coverage out of the Fly build context | add `coverage` |
| `tests/deployWorkflow.test.js` | CI invariant guard | update existing assertions (3 jobs, test command, deploy `needs`, allowed secrets, pins) + new `sonar job` and `sonar-project.properties` suites |
| GitHub repository secret `SONAR_TOKEN` | SonarCloud analysis auth only | user-created token; never committed, never printed; optional Dependabot secret copy |
| `docs/requirements/026-github-actions-deploy.md` | Amended spec | revision note + workflow contract/rules/criteria updated for the `sonar` job |
| `AGENTS.md` | Conventions update | layout (`sonar-project.properties`, `coverage/`), deployment section (SonarCloud CI), commands/coverage note |

## API contract

No REST endpoint, request/response shape or `api.*` method change. There is no
frontend/backend contract change.

### Workflow contract (`.github/workflows/deploy.yml`)

Exact target YAML (the unit test asserts these lines/tokens; keep formatting
stable, structure identical to this sketch):

```yaml
name: Deploy

on:
  push:
  pull_request:
  workflow_dispatch:

permissions:
  contents: read

jobs:
  test:
    name: Test
    runs-on: ubuntu-latest
    timeout-minutes: 15
    steps:
      - uses: actions/checkout@3d3c42e5aac5ba805825da76410c181273ba90b1 # v7.0.1
        with:
          lfs: true
      - uses: oven-sh/setup-bun@0c5077e51419868618aeaa5fe8019c62421857d6 # v2.2.0
        with:
          bun-version: "1.x"
      - run: bun install --frozen-lockfile
      - run: bun test --coverage --coverage-reporter=text --coverage-reporter=lcov
      - uses: actions/upload-artifact@cf430e030ddbb5b0abf93d22962f4752f3646cd9 # v7.0.2
        with:
          name: coverage
          path: coverage/lcov.info
          if-no-files-found: error
          retention-days: 1

  sonar:
    name: SonarCloud
    needs: test
    runs-on: ubuntu-latest
    timeout-minutes: 15
    env:
      SONAR_TOKEN: ${{ secrets.SONAR_TOKEN }}
    steps:
      - name: Require SonarCloud secret outside pull requests
        if: env.SONAR_TOKEN == '' && github.event_name != 'pull_request'
        run: |
          echo "SonarCloud secret is not configured; analysis is required before deploy." >&2
          exit 1
      - uses: actions/checkout@3d3c42e5aac5ba805825da76410c181273ba90b1 # v7.0.1
        if: env.SONAR_TOKEN != ''
        with:
          fetch-depth: 0
      - uses: actions/download-artifact@9000827ccba6bdab643e8b6fd33ac0654aef8333 # v8.0.2
        if: env.SONAR_TOKEN != ''
        with:
          name: coverage
          path: coverage
      - name: SonarCloud scan
        if: env.SONAR_TOKEN != ''
        uses: SonarSource/sonarqube-scan-action@df8fcbf68e4d0aa897a60b23717c13dec6bfe079 # v9.0.0
        env:
          SONAR_TOKEN: ${{ secrets.SONAR_TOKEN }}

  deploy:
    name: Deploy to Fly.io
    needs: [test, sonar]
    if: github.ref == 'refs/heads/main' && (github.event_name == 'push' || github.event_name == 'workflow_dispatch')
    runs-on: ubuntu-latest
    timeout-minutes: 20
    concurrency:
      group: fly-deploy-buujai
      cancel-in-progress: false
    steps:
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

Rules:

- **Three jobs:** `test`, `sonar`, `deploy` (in that order). `sonar` has
  `needs: test`; `deploy` has `needs: [test, sonar]` (flow-style YAML list
  exactly as in the sketch). Triggers, `permissions: contents: read`, runners
  (`ubuntu-latest`, no self-hosted) and timeouts (`test` 15, `sonar` 15,
  `deploy` 20) as shown.
- **Test job coverage:** the only change to `test` is the test command
  `bun test --coverage --coverage-reporter=text --coverage-reporter=lcov` (text
  summary in the log + `coverage/lcov.info` in the default coverage dir
  `coverage/`) and the appended `actions/upload-artifact` step. Keep checkout
  `lfs: true` (`034`), `oven-sh/setup-bun` `bun-version: "1.x"`, and
  `bun install --frozen-lockfile` (its `postinstall` generates vendor files).
  The artifact is named `coverage`, path `coverage/lcov.info`,
  `if-no-files-found: error`, `retention-days: 1`. No `bunfig.toml` and no
  coverage threshold in Bun (the SonarCloud Quality Gate is the gate).
- **Sonar job env & token:** `SONAR_TOKEN: ${{ secrets.SONAR_TOKEN }}` is set in
  the **sonar job's** `env` so the step `if` expressions can test
  `env.SONAR_TOKEN != ''`/`== ''` (GitHub does not allow `secrets.*` directly in
  `if`). The scan step also sets `SONAR_TOKEN: ${{ secrets.SONAR_TOKEN }}` in its
  step `env`. Never pass the token in `run:` bodies, `with:` inputs or command
  arguments, never `echo`/`printf` it, never add `sonar.login`/`sonar.token` to
  `sonar-project.properties`, and reference no other secret than
  `FLY_API_TOKEN` and `SONAR_TOKEN`.
- **Missing-token semantics:** the guard step
  (`Require SonarCloud secret outside pull requests`) runs when
  `env.SONAR_TOKEN == '' && github.event_name != 'pull_request'`, prints only
  the fixed message `SonarCloud secret is not configured; analysis is required
  before deploy.` to stderr and exits 1. All three token-dependent steps
  (checkout, download-artifact, scan) carry `if: env.SONAR_TOKEN != ''`. So:
  - any `push` or `workflow_dispatch` without the secret → guard fails → sonar
    red → deploy skipped;
  - a `pull_request` without the secret (fork/Dependabot) → guard skipped,
    token-dependent steps skipped → sonar green without contacting SonarCloud.
- **Sonar job steps/order:** guard step → `actions/checkout` (`fetch-depth: 0`,
  **no** `lfs: true`, no other `with:` keys) → `actions/download-artifact`
  (`name: coverage`, `path: coverage`) → `SonarSource/sonarqube-scan-action`.
  Do not add `oven-sh/setup-bun` or `bun install` to the `sonar` job (it only
  consumes the artifact; `src/client/vendor/` is deliberately absent and
  excluded). Do not pass scan `args`/`projectBaseDir`/`scannerVersion` — the
  project config lives in `sonar-project.properties`. No `SONAR_HOST_URL`
  (not needed for SonarQube Cloud per the action's documentation) and no
  `setup-java` (the GitHub-hosted `ubuntu-latest` image provides Java for the
  scanner).
- **Sonar job concurrency:** none (only `deploy` keeps the job-level
  `fly-deploy-buujai` group with `cancel-in-progress: false`; keep exactly one
  `concurrency:` block in the workflow).
- **Deploy job:** unchanged from `026`/`027` except `needs: [test, sonar]`. Its
  `if`, concurrency, steps (checkout, setup-bun, production install,
  setup-flyctl, `flyctl deploy --remote-only --ha=false`) and
  `FLY_API_TOKEN: ${{ secrets.FLY_API_TOKEN }}` step env stay exactly as they
  are. No `lfs:` on its checkout, no analysis/e2e/bench commands.
- **Pinned actions:** every `uses:` matches `@[0-9a-f]{40}\s+#\s+v?\d[\w.-]*`
  (full lowercase SHA + same-line version comment). New pins:
  - `actions/upload-artifact` → `cf430e030ddbb5b0abf93d22962f4752f3646cd9` (`# v7.0.2`)
  - `actions/download-artifact` → `9000827ccba6bdab643e8b6fd33ac0654aef8333` (`# v8.0.2`)
  - `SonarSource/sonarqube-scan-action` → `df8fcbf68e4d0aa897a60b23717c13dec6bfe079` (`# v9.0.0`)
  Existing pins (checkout, setup-bun, setup-flyctl) stay as in `026`. The test
  asserts the pin **format** (and that no floating `@v*`/`@master`/`@main` ref
  exists), never a hard-coded SHA, so Dependabot `github-actions` PRs pass
  `bun test` without test edits.
- **No CI e2e/bench:** unchanged — the workflow must not contain
  `bun run e2e`, `bun run e2e:install`, `playwright install`, `bunx playwright`
  or `bun run bench`.
- **No token leakage patterns:** no `set -x`, no `--access-token`, no
  hard-coded token literal, no `${{ secrets.* }}` in any `run:` body, and no
  `run:` line mentioning `FLY_API_TOKEN`, `SONAR_TOKEN` or `secrets.`. (The
  guard message is constant text and deliberately avoids the token name.)
- **Least privilege:** every `permissions:` entry is `contents: read`; no
  `write` scope anywhere, no `id-token`, no `pull_request_target`.

### SonarCloud project config (`sonar-project.properties`)

Exact file content (root, LF, UTF-8; comments may be kept as shown — an
`org.sonar.api.config` `.properties` file uses `key=value` with `#` comments):

```properties
# SonarQube Cloud (SonarCloud) project configuration — 035.
# The analysis token is never stored here: the workflow passes SONAR_TOKEN
# to the scan action via environment only.
sonar.organization=solvped
sonar.projectKey=solvped_buujai
sonar.projectName=buujai

sonar.sourceEncoding=UTF-8

# JavaScript sources only (HTML/CSS/Handlebars templates are not indexed).
sonar.sources=src,scripts
sonar.inclusions=**/*.js
sonar.exclusions=src/client/vendor/**

# Tests are indexed as tests, not as production sources.
sonar.tests=tests
sonar.test.inclusions=tests/**/*.js

# Coverage from the test job's Bun LCOV reporter (coverage/lcov.info artifact).
sonar.javascript.lcov.reportPaths=coverage/lcov.info

# Bun only instruments modules loaded through its own loader. The happy-dom
# harness evaluates client AMD modules with new Function, so client JS would
# report 0% coverage; coverage is measured for server-side JS only.
sonar.coverage.exclusions=src/client/**,tests/**,scripts/**

# Wait for the SonarQube Cloud Quality Gate so a failing gate fails the sonar
# job and blocks deploy on main (5-minute wait).
sonar.qualitygate.wait=true
sonar.qualitygate.timeout=300
```

Rules:

- **Identity:** `sonar.organization=solvped`, `sonar.projectKey=solvped_buujai`
  exactly (both single-valued, no spaces around `=`). No `sonar.host.url`
  (SonarQube Cloud default).
- **Analysis scope:** `sonar.sources=src,scripts`,
  `sonar.inclusions=**/*.js` (only JavaScript is indexed; HTML, CSS, JSON and
  `.hbs` templates are skipped), `sonar.exclusions=src/client/vendor/**`
  (generated, git-ignored vendor files — absent in the `sonar` job anyway),
  `sonar.tests=tests`, `sonar.test.inclusions=tests/**/*.js` (covers
  `tests/**/*.test.js`, fixtures and helpers as test code; excluded from
  coverage).
- **Coverage:** `sonar.javascript.lcov.reportPaths=coverage/lcov.info` (the
  artifact downloaded to `coverage/lcov.info`);
  `sonar.coverage.exclusions=src/client/**,tests/**,scripts/**` — server JS
  under `src/server/**` is the measured coverage scope. Do not exclude
  `src/server`.
- **Quality gate:** `sonar.qualitygate.wait=true` and
  `sonar.qualitygate.timeout=300` (seconds). Combined with `deploy`'s
  `needs: [test, sonar]`, a failing Quality Gate (including "Coverage on New
  Code") fails the `sonar` job and blocks the deploy.
- **No secrets in file:** no `sonar.login`, no `sonar.token`, no token-like
  literal; authentication is only the `SONAR_TOKEN` environment variable passed
  by the workflow.

## Coverage scope

- **Command:** `bun test --coverage --coverage-reporter=text --coverage-reporter=lcov`
  in the `test` job. Bun prints the text table to the job log and writes
  `coverage/lcov.info` (default `coverageDir`). No `bunfig.toml` and no
  `coverageThreshold`: Bun exits 0 on coverage alone; the SonarCloud Quality
  Gate is the coverage gate.
- **What Bun can instrument:** modules loaded through Bun's test loader —
  `src/server/**` (server, routes, services, db, lib, cli) and test helpers.
  The happy-dom browser harness (`tests/browser/amd.js`) reads client AMD
  modules from disk and evaluates them with `new Function(... //# sourceURL=...)`,
  which Bun's coverage does not instrument, so `src/client/**` would always
  report 0%. Tests themselves are excluded by Bun by default
  (`coverageSkipTestFiles` default true) and again by
  `sonar.coverage.exclusions=tests/**`.
- **Measured scope:** server-side JS (`src/server/**`) contributes to
  SonarCloud "coverage" and "coverage on new code". Client JS (`src/client/**`)
  and `scripts/**` are analysed for issues/duplication but excluded from
  coverage. `src/client/vendor/**` is excluded from analysis entirely.
- **Local equivalent:** developers may run the same command locally; the
  `coverage/` output directory is git-ignored and Docker-ignored. Routine local
  testing stays plain `bun test` (`015`).

## UI spec

None. No view, template, RequireJS module, CSS, event or Bootstrap component
changes.

## Edge cases

- **Fork pull request / Dependabot pull request (no secrets):** `test` runs and
  uploads the artifact; `sonar`'s guard is skipped (event is `pull_request`) and
  the checkout/download/scan steps are skipped (`env.SONAR_TOKEN != ''` is
  false); the `sonar` job is green without contacting SonarCloud; `deploy` is
  skipped. No token reaches untrusted code.
- **Missing or expired `SONAR_TOKEN` on a `push`/`workflow_dispatch`:** the
  guard step fails with the fixed message; `sonar` is red; `deploy`
  (`needs: [test, sonar]`) is skipped; production is untouched. Fix by updating
  the repository secret (no code change). Never rely on `sonar.projectKey` /
  secrets being visible in logs (GitHub masks secrets).
- **Quality Gate fails or does not finish within 300 s:** the scanner exits
  non-zero (failing gate or `sonar.qualitygate.timeout=300` exceeded), the
  `sonar` job fails, and on `main` the deploy is skipped. Re-run after fixing
  the issue or re-run the workflow; a transient SonarCloud outage also blocks
  deploys by design (analysis must succeed before deploy).
- **Failing tests on `main`:** `test` fails, so `sonar` (needs `test`) and
  `deploy` (needs `test` and `sonar`) are skipped — no scan, no deploy.
- **Coverage report missing:** the upload step has `if-no-files-found: error`,
  so a missing `coverage/lcov.info` fails the `test` job before `sonar` runs.
- **LCOV path resolution:** both jobs run on GitHub-hosted runners with the
  same workspace path (`/home/runner/work/buujai/buujai`), so the absolute
  `SF:` paths Bun writes resolve under the SonarCloud project base directory,
  and `sonar.javascript.lcov.reportPaths=coverage/lcov.info` is relative to
  the repo root. If coverage shows 0% on SonarCloud, check that the artifact
  downloaded to `coverage/lcov.info` and that `SF:` entries are under the
  workspace root.
- **`bun test --coverage` performance:** coverage instrumentation adds some
  runtime to the `test` job (within its 15-minute timeout); the `sonar` job
  does not re-run tests.
- **Large git history / shallow clone:** the `sonar` job checks out with
  `fetch-depth: 0` so SonarCloud can attribute new code accurately; the `test`
  and `deploy` checkouts stay shallow (`deploy` plain, `test` with `lfs: true`).
- **`.github/dependabot.yml`:** unchanged; the `github-actions` entry covers
  the new `upload-artifact`, `download-artifact` and
  `sonarqube-scan-action` pins automatically (grouped minor/patch PRs). The
  `bun`/`docker` entries are unaffected and no Dependabot secret is needed.
- **`src/client/vendor` absent in the `sonar` job:** the job never runs
  `bun install`, so `src/client/vendor/` does not exist; it is listed in
  `sonar.exclusions` defensively so a future change cannot index generated
  vendor code.
- **`sonar-project.properties` in the Docker build context:** the Dockerfile
  copies only `package.json` and `src`; `coverage` is added to `.dockerignore`
  so local coverage output never uploads to the Fly remote builder. The
  properties file is harmless in the context.
- **`bun.lock` out of sync / lockfile test:** unchanged; no packages added.
- **SonarCloud Automatic Analysis left enabled:** CI-based scans fail or are
  rejected; the setup flow requires disabling it before the first CI run.
- **Sonar Scanner Java runtime:** the scan action downloads the SonarScanner
  CLI, which needs Java; GitHub-hosted `ubuntu-latest` includes it, so no
  `setup-java` step is added. (If GitHub removes Java from the image, add a
  SHA-pinned `actions/setup-java` — a spec change.)
- **Deploy on main with sonar skipped?:** impossible on `main` — on
  `push`/`workflow_dispatch` without a token the guard fails (never silently
  skipped), and on pull requests `deploy`'s `if` is false.
- **`fly-deploy-buujai` concurrency:** unchanged; the `sonar` job is not in the
  concurrency group and may run concurrently with other runs' scans.

## Acceptance criteria

Every criterion below is `[unit]` (in `tests/deployWorkflow.test.js`, plain
text/regex parsing, no YAML library, no network) unless tagged otherwise. No
`[api]`, `[browser]`, `[e2e]` or `[bench]` criteria. Live SonarCloud
confirmation is the user-run `[browser-manual]` checklist.

### Workflow structure ([unit] — `tests/deployWorkflow.test.js`)

- [ ] `[unit]` Given `.github/workflows/deploy.yml`, when the test parses its
      `jobs:` keys, then they are exactly `['test', 'sonar', 'deploy']` in that
      order, each with `runs-on: ubuntu-latest`; top-level `permissions:` has
      exactly `contents: read`, with no `write` scope, `id-token` or
      `pull_request_target` anywhere.
- [ ] `[unit]` Given the workflow, then it still triggers on `push` (no branch
      filter), `pull_request` and `workflow_dispatch`, and declares the
      top-level `name: Deploy`.
- [ ] `[unit]` Given the workflow, then every `uses:` is pinned to a 40-char
      lowercase hex SHA with a same-line version comment
      (`@[0-9a-f]{40}\s+#\s+v?\d[\w.-]*`), no `@v*`/`@master`/`@main` ref
      exists, and the `uses:` list includes `actions/upload-artifact`,
      `actions/download-artifact` and `SonarSource/sonarqube-scan-action`
      (format-only pins — never hard-coded SHAs).
- [ ] `[unit]` Given the workflow, then it contains no `bun run e2e`,
      `bun run e2e:install`, `playwright install`, `bunx playwright` or
      `bun run bench`.

### Test job (coverage) ([unit] — `tests/deployWorkflow.test.js`)

- [ ] `[unit]` Given the `test` job, then its `run:` lines are exactly
      `['bun install --frozen-lockfile', 'bun test --coverage --coverage-reporter=text --coverage-reporter=lcov']`;
      checkout still has `lfs: true`, setup-bun sets `bun-version: "1.x"`, and
      the job has no `concurrency:` block.
- [ ] `[unit]` Given the `test` job, then it ends with an
      `actions/upload-artifact` step (SHA-pinned) whose `with:` sets
      `name: coverage`, `path: coverage/lcov.info`, `if-no-files-found: error`
      and `retention-days: 1`.
- [ ] `[unit]` Given the repository, then no `bunfig.toml` exists and
      `package.json` scripts are unchanged (no coverage threshold configured in
      Bun).

### Sonar job ([unit] — `tests/deployWorkflow.test.js`)

- [ ] `[unit]` Given the `sonar` job, then it declares `needs: test`,
      `runs-on: ubuntu-latest`, `timeout-minutes: 15`, has no `concurrency:`
      block, and sets `SONAR_TOKEN: ${{ secrets.SONAR_TOKEN }}` in its job-level
      `env:`.
- [ ] `[unit]` Given the `sonar` job, then its first step is the guard
      (`Require SonarCloud secret outside pull requests`) with
      `if: env.SONAR_TOKEN == '' && github.event_name != 'pull_request'`, whose
      `run:` block prints `SonarCloud secret is not configured; analysis is
      required before deploy.` to stderr and executes `exit 1`.
- [ ] `[unit]` Given the `sonar` job, then its steps run in order: guard →
      `actions/checkout` (SHA-pinned, `with:` contains `fetch-depth: 0` and no
      `lfs:` key, with `if: env.SONAR_TOKEN != ''`) →
      `actions/download-artifact` (SHA-pinned, `if: env.SONAR_TOKEN != ''`,
      `with:` sets `name: coverage` and `path: coverage`) →
      `SonarSource/sonarqube-scan-action` (SHA-pinned,
      `if: env.SONAR_TOKEN != ''`, step `env:` sets
      `SONAR_TOKEN: ${{ secrets.SONAR_TOKEN }}`).
- [ ] `[unit]` Given the `sonar` job, then it contains no `oven-sh/setup-bun`,
      no `bun install`, no `bun test`, no `SONAR_HOST_URL`, no `setup-java`, and
      the scan action has no `args:`/`projectBaseDir:`/`scannerVersion:` inputs.
- [ ] `[unit]` Given the `sonar` job, then the workflow contains exactly one
      `concurrency:` block (on `deploy`, `group: fly-deploy-buujai`,
      `cancel-in-progress: false`, no `cancel-in-progress: true`) and it sits
      inside the `deploy` job only.

### Deploy job ([unit] — `tests/deployWorkflow.test.js`)

- [ ] `[unit]` Given the `deploy` job, then it declares
      `needs: [test, sonar]` (flow-style list, both names present), keeps its
      `if:` requiring `refs/heads/main` plus `push` or `workflow_dispatch`, and
      keeps the `fly-deploy-buujai` concurrency block with
      `cancel-in-progress: false`.
- [ ] `[unit]` Given the `deploy` job, then its steps/order are unchanged:
      `actions/checkout` → `oven-sh/setup-bun` (`bun-version: "1.x"`, same pin
      as the test job) → `bun install --frozen-lockfile --production` →
      `superfly/flyctl-actions/setup-flyctl` → `flyctl deploy --remote-only
      --ha=false`; no `lfs:`, no e2e/bench and no analysis commands; the deploy
      command appears exactly once in the workflow.

### Secrets & leakage ([unit] — `tests/deployWorkflow.test.js`)

- [ ] `[unit]` Given the workflow, then the only `secrets.*` references are
      `FLY_API_TOKEN` and `SONAR_TOKEN`, each on an `env:` line in the form
      `KEY: ${{ secrets.<NAME> }}`; no `run:` body contains `secrets.`,
      `${{`, `FLY_API_TOKEN` or `SONAR_TOKEN`; there is no `set -x`,
      `--access-token`, hard-coded token literal or inline `run:` echo/printf of
      a secret.
- [ ] `[unit]` Given `sonar-project.properties`, then it contains no
      `sonar.login`, no `sonar.token`, no `${{`, and no token-like literal.

### Sonar config ([unit] — `tests/deployWorkflow.test.js`)

- [ ] `[unit]` Given root `sonar-project.properties`, then it exists, is
      non-empty, is UTF-8 with `key=value` lines, and declares exactly
      `sonar.organization=solvped` and `sonar.projectKey=solvped_buujai`, with
      no `sonar.host.url`.
- [ ] `[unit]` Given `sonar-project.properties`, then it declares
      `sonar.sources=src,scripts`, `sonar.inclusions=**/*.js`,
      `sonar.exclusions=src/client/vendor/**`, `sonar.tests=tests`,
      `sonar.test.inclusions=tests/**/*.js` and
      `sonar.javascript.lcov.reportPaths=coverage/lcov.info`.
- [ ] `[unit]` Given `sonar-project.properties`, then
      `sonar.coverage.exclusions` contains `src/client/**`, `tests/**` and
      `scripts/**` and does not contain `src/server`.
- [ ] `[unit]` Given `sonar-project.properties`, then it declares
      `sonar.qualitygate.wait=true` and `sonar.qualitygate.timeout=300`.

### Repository hygiene & docs ([unit] — `tests/deployWorkflow.test.js`)

- [ ] `[unit]` Given `.gitignore`, then it contains `coverage/`; given
      `.dockerignore`, then it contains `coverage` (as a line); no
      `coverage/lcov.info` is tracked or committed.
- [ ] `[unit]` Given `.github/dependabot.yml`, then it is unchanged (three
      ecosystems `bun`, `github-actions`, `docker`; the existing
      `github-actions` entry covers the new action pins; no secrets).
- [ ] `[unit]` Given `AGENTS.md`, then it mentions `sonar-project.properties`,
      `SONAR_TOKEN`, `SonarCloud` and `035`, documents the coverage command and
      still states that agents never run `flyctl`/trigger workflows/manage
      secrets.
- [ ] `[unit]` Given `docs/requirements/026-github-actions-deploy.md`, then it
      has a `Revised by: \`035-sonarcloud-ci-analysis.md\`` note and no longer
      asserts a two-job workflow (the `sonar` job, coverage command and deploy
      `needs` are reflected).
- [ ] `[unit]` `bun test tests/deployWorkflow.test.js` passes, and then full
      `bun test` passes (no e2e or bench run needed — CI config/docs only).

### Live SonarCloud verification ([browser-manual] — user-run, not an agent)

Agents never create SonarCloud projects/tokens, set GitHub secrets, trigger
workflows or deploy. After the one-time setup flow and pushing the change:

- [ ] `[browser-manual]` The `main` branch run in GitHub Actions shows `Test`
      green with the coverage table in its log, then `SonarCloud` green, then
      `Deploy to Fly.io` green (analysis completes before deploy).
- [ ] `[browser-manual]` On a pull request from a same-repository branch, the
      `SonarCloud` job runs and the PR shows the SonarCloud check/decoration;
      the SonarCloud project `solvped_buujai` shows a non-zero coverage
      percentage for `src/server/**` (client JS excluded).
- [ ] `[browser-manual]` A Dependabot (or fork) pull request shows `Test`
      green, `SonarCloud` green with its scan steps skipped, and `Deploy`
      skipped; no SonarCloud request is made.
- [ ] `[browser-manual]` Temporarily deleting the `SONAR_TOKEN` secret and
      pushing to `main` leaves the `SonarCloud` job red with the
      "SonarCloud secret is not configured" guard message and the `Deploy` job
      skipped; restore the secret afterwards. (Optionally induce a failing
      Quality Gate to confirm it blocks the deploy.)
- [ ] `[browser-manual]` After a deploy, the existing `019`/`026` live checks
      still pass (`GET /api/session` 200, one Machine, `/bench.html` 404).

## Browser acceptance tests

- None. No UI change and no `[browser]` or `[e2e]` criteria. All automated
  coverage is the `[unit]` suite `tests/deployWorkflow.test.js`; no e2e
  scenario, screenshot scene or bench change. Live SonarCloud verification is
  the user-run `[browser-manual]` checklist above.

## Task breakdown

1. **Sonar project config:** create root `sonar-project.properties` exactly per
   the §SonarCloud project config sketch (org `solvped`, key
   `solvped_buujai`, JS-only sources, tests, lcov path, coverage exclusions,
   quality-gate wait 300 s, no secrets).
2. **Workflow:** update `.github/workflows/deploy.yml` per the §Workflow
   contract sketch:
   - `test` job: change the test step to
     `bun test --coverage --coverage-reporter=text --coverage-reporter=lcov` and
     append the SHA-pinned `actions/upload-artifact` step (`coverage`,
     `coverage/lcov.info`, `if-no-files-found: error`, `retention-days: 1`);
   - add the `sonar` job (`needs: test`, job-level `SONAR_TOKEN` env, guard
     step, checkout `fetch-depth: 0` without LFS, `download-artifact`, scan
     action — all three steps with `if: env.SONAR_TOKEN != ''`);
   - `deploy` job: change only `needs:` to `[test, sonar]`;
   - keep every `uses:` SHA-pinned with a same-line version comment and the
     permissions/concurrency/trigger/e2e-bench rules from `026`.
3. **Ignore coverage output:** add `coverage/` to `.gitignore` and `coverage` to
   `.dockerignore` (append; do not disturb existing entries).
4. **Tests:** update `tests/deployWorkflow.test.js` for every `[unit]`
   criterion above: change the existing "two jobs"/"test job runs"/"deploy
   needs test"/"only FLY_API_TOKEN secret"/"uses length" expectations, and add
   `describe('sonar job', …)` and `describe('sonar config', …)` groups plus
   updated documentation assertions (`AGENTS.md`, `026`). Do not add a YAML
   dependency; keep text/regex parsing and format-only pin checks.
5. **Verify:** run `bun test tests/deployWorkflow.test.js`, then full
   `bun test`. No bench run (no benchmarked path changed); no e2e run (no
   UI/CSS/chart/download/auth path changed; CI config/docs only).
6. **User hand-out:** the user performs the one-time SonarCloud setup flow
   (import project, disable Automatic Analysis, create `SONAR_TOKEN`, install
   the SonarCloud GitHub App; optionally the Dependabot secret), pushes the
   branch, merges to `main`, and works through the `[browser-manual]`
   checklist.

(`026-github-actions-deploy.md` and `AGENTS.md` are updated by the architect in
this spec change; the developer implements `sonar-project.properties`, the
workflow, ignore-file additions and the test updates.)

## Open questions

- None. The Quality Gate definition (thresholds, new-code rules) is left at the
  SonarQube Cloud default and can be tuned in the SonarCloud UI later; the
  Dependabot-secret copy of `SONAR_TOKEN` is optional per the setup flow.
