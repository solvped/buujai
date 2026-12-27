# 026 — GitHub Actions deploy

> Status: implemented
> Owner: javascript-architect
> Depends on: `019-fly-io-deployment.md` (Fly app, `fly.toml`, `Dockerfile`,
> single-Machine/volume constraints), `015-agent-testing-workflow.md`
> (`bun test` is the default loop).
> Updates: `019-fly-io-deployment.md` (amends the "CI/CD, GitHub Actions" non-goal
> and adds an automated-deploy revision note) and `AGENTS.md` (repository
> layout, deployment section, deployment commands). Adds `.github/dependabot.yml`
> (weekly `bun` / `github-actions` / `docker` updates).
> Related: `013-encryption-performance-benchmarks.md` (bench is opt-in),
> `025-readme.md` (no README change).
> Amended (2026-12-26): the workflow display `name:` is **`Deploy`** (previously
> `CI and deploy to Fly.io`) — provider-neutral and precise, so a future hosting
> change never forces a workflow rename; the `deploy` **job** name stays
> `Deploy to Fly.io` (it names the target, not the workflow). Test guard:
> top-level `name: Deploy`.
> Revised by: `027-vendor-and-base-image-updates.md` — the `Dockerfile` stays
> single-stage and its `FROM` line is pinned by exact tag **and** multi-arch
> index digest
> (`oven/bun:1.5.0@sha256:01967713f1169462f5d7a800801b3371a1061262bb44b9425a9049cee5d8eed8`),
> so the `docker` Dependabot entry opens real PRs for new Bun releases (tests
> only). The `bun` Dependabot entry now also covers the browser libraries
> declared as exact `dependencies` in `package.json` (existing
> `dev-minor-patch` group `patterns: ["*"]`, majors separate; no
> `.github/dependabot.yml` change). The `test` job stays at its original 4
> steps (`bun install --frozen-lockfile` runs the root `postinstall`, which
> generates the git-ignored `src/client/vendor/` files, then `bun test`; no
> explicit sync step). The **deploy job** adds pinned `oven-sh/setup-bun`
> (same SHA as the test job) and `bun install --frozen-lockfile --production`
> before `setup-flyctl` / `flyctl deploy`, so the deploy job's fresh checkout
> generates `src/client/vendor/` into the Docker build context uploaded by
> `flyctl` (jobs do not share files; the Dockerfile itself never installs).
> All other workflow/Dependabot rules below (permissions, triggers, deploy
> gate, concurrency, secrets, pins, e2e/bench exclusions) are unchanged.
> Revised by: `034-readme-screenshots-git-lfs.md` — the `test` job's
> `actions/checkout` gains `with: lfs: true` so the Git LFS–tracked README
> screenshots (`docs/screenshots/*.png`, `031`/`034`) are smudged to real PNGs
> before `bun test` (the README guard reads PNG bytes); the `deploy` job's
> checkout stays plain (no LFS fetch — `docs/` is excluded from the Docker
> context and an LFS outage must not block a deploy). The PNG objects must be
> uploaded to GitHub LFS for the pointers in the pushed commit
> (`git lfs push --all origin`) or the test job's checkout fails. Everything
> else in this spec is unchanged.
> Revised by: `035-sonarcloud-ci-analysis.md` — the workflow gains a third
> `sonar` job (`needs: test`) that runs SonarCloud analysis over the `test`
> job's coverage artifact **before** deploy. The `test` job runs
> `bun test --coverage --coverage-reporter=text --coverage-reporter=lcov` and
> uploads `coverage/lcov.info` as the `coverage` artifact; the `deploy` job's
> `needs` becomes `[test, sonar]`; the workflow references two secrets
> (`FLY_API_TOKEN` and `SONAR_TOKEN`) and three more SHA-pinned actions
> (`actions/upload-artifact`, `actions/download-artifact`,
> `SonarSource/sonarqube-scan-action`); root `sonar-project.properties` holds
> the SonarCloud project config. All other `026` rules (triggers, permissions,
> concurrency, deploy `if`, `--ha=false`, no e2e/bench, agents never deploy) are
> unchanged; `035-sonarcloud-ci-analysis.md` is authoritative for the
> SonarCloud/coverage clauses.

## Summary & motivation

Spec `019` deploys Buujai to Fly.io with user-run `flyctl` commands and lists
CI/CD and GitHub Actions as a non-goal. Every change currently needs a manual
`fly deploy --ha=false` from a developer machine, and nothing runs `bun test`
automatically on pull requests.

This spec adds a single GitHub Actions workflow, `.github/workflows/deploy.yml`,
that runs the test suite on every pull request and branch push and deploys to
Fly.io on pushes to `main` (and manual `workflow_dispatch` on `main`), after
the tests pass. It also adds `.github/dependabot.yml` so the workflow action
pins, the `Dockerfile` base image and the JS devDependencies are kept current
by automated Dependabot PRs (tests only, never a deploy). The production rules
from `019` stay binding: **one Machine**, so every deploy uses
`flyctl deploy --remote-only --ha=false`; the app has no server secrets, so
the only GitHub secret is a deploy-scoped `FLY_API_TOKEN`.

No application code, runtime dependencies, API, schema, schema migrations, UI
or Docker/Fly configuration changes. The workflow and Dependabot config are
declarative YAML, the verification is a text-level unit test (no new
dependency), and agents still never run `flyctl`, deploy, or touch the
production app/volume/database — the workflow runs on GitHub-hosted runners,
not in agent sandboxes.

## Goals

- Add `.github/workflows/deploy.yml` on GitHub-hosted `ubuntu-latest`.
- **Pull requests and pushes to any branch:** run tests only — install Bun
  (`oven-sh/setup-bun`), `bun install --frozen-lockfile`, `bun test`. Never
  deploy.
- **Push to `main` and manual `workflow_dispatch` on `main`:** run the same
  `test` job, then a `deploy` job (`needs: [test, sonar]` after `035`) that
  checks out the repo,
  sets up Bun, runs `bun install --frozen-lockfile --production` (`027`: its
  root `postinstall` generates `src/client/vendor/` for the Docker build
  context), installs `flyctl` (`superfly/flyctl-actions/setup-flyctl`) and
  runs `flyctl deploy --remote-only --ha=false`, authenticating with the
  repository secret `FLY_API_TOKEN` (a deploy token from
  `fly tokens create deploy --app buujai`).
- Serialize production deploys with a job-level concurrency group that does
  **not** cancel an in-progress deploy (`cancel-in-progress: false`).
- Least privilege: top-level `permissions: contents: read`; no other
  permissions; no write scopes; no GitHub token usage in steps.
- Never echo/log secrets; pass `FLY_API_TOKEN` only via step `env`, never as a
  command-line argument; never use a personal Fly account token.
- Pin every third-party action to a full 40-character commit SHA (with a
  version comment); no floating `@master`/`@main`/major tags.
- Do **not** run `bun run e2e`, `bun run e2e:install`, or `bun run bench` in
  CI; the workflow gate is `bun test` only.
- Add `.github/dependabot.yml` (version 2) with weekly updates targeting
  `main` for `bun` (`package.json` / `bun.lock` dependencies and
  devDependencies), `github-actions` (the workflow action pins) and `docker`
  (`Dockerfile` base image, pinned by tag + digest per `027`), with sensible
  `open-pull-requests-limit`s and grouped minor/patch updates (majors
  separate), zero secrets.
- Guard the workflow and Dependabot invariants with `[unit]` tests
  (`tests/deployWorkflow.test.js`).
- Update `019` and `AGENTS.md` so the automated deploy and dependency updates
  are documented and the "agents never run `flyctl`" rule remains explicit.

## Non-goals

- Staging environments, preview deployments per PR, deployment approvals, or
  GitHub Environments/protected branches configuration (may be added later;
  today the repository is single-owner and the default branch is `main`).
- Automatic rollback, smoke tests against a deployed URL, or automated
  deployment tests against the live app (still user-run `[browser-manual]`
  checklist per `019`).
- Running `bun run e2e` (needs Playwright browser downloads, slow) or
  `bun run bench` (slow/opt-in per `013`) in CI.
- Building the Docker image on the GitHub runner or publishing to a registry —
  `--remote-only` builds on Fly's remote builder from the repo context filtered
  by `.dockerignore` (unchanged from `019`).
- Changing `Dockerfile`, `.dockerignore`, `fly.toml`, `package.json`,
  `bun.lock`, or any `src/` file in this spec (Dependabot PRs propose such
  changes later; applying them is a normal reviewed PR).
- Auto-merging Dependabot PRs, configuring GitHub security alerts/code scanning,
  private registries, or multi-ecosystem groups — Dependabot config stays
  simple and zero-secret.
- Custom domains, multi-Machine/HA, zero-knowledge encryption/auth/API/schema
  changes (all still governed by prior specs; `--ha=false` is mandatory).
- Letting agents trigger the workflow (`gh workflow run`), manage secrets, or
  run `flyctl`/`fly` locally.

## User stories & flows

- As the owner, I want every pull request and branch push to run `bun test` so
  regressions are caught before merging.
- As the owner, I want merging/pushing to `main` to deploy the tested commit to
  Fly.io automatically with the same single-Machine settings as `019`.
- As the owner, I want to re-run a deploy manually from GitHub when needed
  (`workflow_dispatch` on `main`).
- As the owner, I want a push to `main` to never deploy if tests fail, and two
  rapid deploys to never run concurrently or cancel each other.
- As a security-conscious owner, I want the only deployment credential to be a
  deploy-scoped Fly token stored as a GitHub secret, never printed in logs and
  never a personal account token.
- As the owner, I want weekly Dependabot PRs for the workflow actions, the
  `Dockerfile` base image and the devDependencies so pins and packages do not
  drift, with minor/patch devDependency bumps grouped into one PR and major
  bumps kept separate.

### Flow: pull request or push to a non-`main` branch

1. GitHub triggers `.github/workflows/deploy.yml` on `pull_request` or `push`.
2. `test` job: checkout, set up Bun, `bun install --frozen-lockfile`,
   `bun test`.
3. `deploy` job exists but its `if` requires `refs/heads/main` plus a `push` or
   `workflow_dispatch` event, so it is **skipped** for PRs and other branches.
   No Fly token is exposed to the run, no Fly request is made.

### Flow: push to `main`

1. GitHub triggers the workflow on `push`.
2. `test` job runs as above; a failure stops here and the deploy is skipped.
3. `deploy` job (`needs: test`) waits for the serialization group
   `fly-deploy-buujai`, checks out the repo, sets up Bun (`bun-version: "1.x"`),
   runs `bun install --frozen-lockfile --production` (root `postinstall`
   generates `src/client/vendor/` for the build context, `027`), installs
   `flyctl`, and runs `flyctl deploy --remote-only --ha=false` with
   `FLY_API_TOKEN` in its step environment.
4. Fly uploads the build context (filtered by `.dockerignore`, which keeps
   `src/client/vendor/`), builds from `Dockerfile` via the remote builder,
   deploys one Machine on the `buujai_data` volume, and waits for the
   `GET /api/session` health check (all defined by `019`). Pending SQLite
   migrations run at startup.

### Flow: manual dispatch (`workflow_dispatch`) on `main`

- The user opens Actions → **Deploy** → **Run workflow** with
  branch `main`. The workflow runs `test` then `deploy` exactly as for a push
  to `main`. Dispatch from a non-`main` branch runs `test` only (deploy `if`
  is false).

### Flow: Dependabot PR (weekly)

1. Dependabot opens PR(s) against `main` per `.github/dependabot.yml`:
   one grouped `dev-minor-patch` PR for all `bun` dependencies (the browser
   libraries in `dependencies` + `happy-dom`/`playwright` in `devDependencies`)
   minor/patch updates (majors separate), one grouped `actions-minor-patch` PR
   for the workflow action pins (majors separate), and a `docker` PR for the
   pinned `oven/bun:<X.Y.Z>@sha256:<digest>` base image (`027`).
2. Each PR triggers the normal `pull_request` workflow: `test` runs
   (`bun install --frozen-lockfile` — whose root `postinstall` generates the
   vendor files — then `bun test`), `deploy` is skipped (no Fly token, no
   deploy).
3. The user reviews and merges; merging to `main` triggers the normal
   `test` → `deploy` flow. No secrets or extra workflow are needed for
   Dependabot.

### Flow: one-time secret setup (user-run, never an agent)

1. Create a deploy-scoped token:
   `fly tokens create deploy --app buujai` (requires the user to be logged in
   with `fly auth login`; **do not** use `fly auth token` — that is a personal
   account token).
2. Store it as the repository secret `FLY_API_TOKEN`: either
   `gh secret set FLY_API_TOKEN` (paste the token at the prompt) from the
   user's machine, or GitHub repo Settings → Secrets and variables → Actions →
   **New repository secret** named `FLY_API_TOKEN`.
3. Optionally rotate later by creating a new deploy token, updating the secret
   and revoking the old token (`fly tokens list` / `fly tokens revoke <id>`).
   No workflow change is needed.
4. The first deploy via the workflow requires the app to exist
   (`fly apps create buujai`, per `019`; `fly deploy` creates the
   `buujai_data` volume from `[[mounts]]` if absent). No other secrets are
   needed — the app has no server secrets (`019`).

## Domain model

No application data or schema changes. New/updated repository artifacts:

| Artifact | Purpose | Key contents |
| -------- | ------- | ------------ |
| `.github/workflows/deploy.yml` | CI + production deploy | triggers `push`, `pull_request`, `workflow_dispatch`; `permissions: contents: read`; `test` job; `deploy` job (`needs: test`, `if` main + push/dispatch, job-level concurrency, checkout + setup-bun + `bun install --frozen-lockfile --production` + setup-flyctl + Fly deploy, `027`) |
| `.github/dependabot.yml` | Automated dependency updates | version 2; weekly `bun`, `github-actions`, `docker` entries on `directory: "/"`, `target-branch: main`, open-PR limits, grouped minor/patch updates |
| GitHub repository secret `FLY_API_TOKEN` | Deploy auth only | user-created deploy token from `fly tokens create deploy --app buujai`; never committed, never printed |
| `tests/deployWorkflow.test.js` (new) | Workflow + Dependabot invariant guard | text-level assertions over `.github/workflows/deploy.yml`, `.github/dependabot.yml`, `AGENTS.md`, `019` |
| `docs/requirements/019-fly-io-deployment.md` | Amended spec | revised-by note for `026`; non-goal no longer excludes CI/CD/GitHub Actions |
| `AGENTS.md` | Conventions update | layout entry, deployment section bullet, commands/deploy notes (agents still never run `flyctl`) |

## API contract

No REST endpoint, request/response shape or `api.*` method changes. There is no
frontend/backend contract change.

### Workflow contract (`.github/workflows/deploy.yml`)

File `name:` is `Deploy` (provider-neutral — the workflow name must not contain
a hosting provider so changing hosts never requires a rename; the `deploy` job
is still named `Deploy to Fly.io`). Exact YAML structure the developer
implements (the test asserts these lines/tokens; keep formatting stable):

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

- **Triggers:** `push` (no branch filter — all branches, `main` included),
  `pull_request`, `workflow_dispatch`. Do not restrict `push` to `main`; PRs and
  branch pushes need the `test` job. Deploy is gated by the deploy job's `if`,
  not by the trigger.
- **Three jobs (`035`):** `test`, `sonar` and `deploy`. `sonar` has
  `needs: test`; `deploy` must have `needs: [test, sonar]` so analysis completes
  before any deploy (see `035-sonarcloud-ci-analysis.md`).
- **Runner:** `ubuntu-latest` for both jobs; no self-hosted runners.
- **Test job:** `actions/checkout` (with `with: lfs: true`, `034` — fetches the
  Git LFS–tracked `docs/screenshots/*.png` so `tests/readme.test.js` reads real
  PNG bytes) → `oven-sh/setup-bun` (`bun-version: "1.x"`,
  matching the oven/bun 1.x major of the pinned image, `027`) →
  `bun install --frozen-lockfile` (browser libraries + dev dependencies; its
  root `postinstall` generates the git-ignored `src/client/vendor/` per `027`;
  no browser install) → `bun test --coverage --coverage-reporter=text
  --coverage-reporter=lcov` (`035`) → SHA-pinned
  `actions/upload-artifact` (`name: coverage`, `path: coverage/lcov.info`,
  `if-no-files-found: error`, `retention-days: 1`, `035`). No explicit sync
  step. No other checkout options, no `with:`/`lfs: true` on the deploy job's
  checkout. No `bun run e2e`, `bun run e2e:install`, `bunx playwright install`,
  or `bun run bench`. The `sonar` job (`035`) checks out with `fetch-depth: 0`
  (no LFS), downloads the `coverage` artifact into `coverage/` and runs
  `SonarSource/sonarqube-scan-action` with `SONAR_TOKEN` in step `env` — see
  `035` for the guard/skip rules.
- **Deploy job condition:** must require both the `main` ref
  (`github.ref == 'refs/heads/main'`) and an event of `push` or
  `workflow_dispatch`. Therefore PRs, pushes to other branches, and manual
  dispatch from a non-`main` branch skip the deploy job.
- **Deploy job vendor generation (`027`):** jobs do not share files, so the
  deploy job runs its own `actions/checkout`, then SHA-pinned
  `oven-sh/setup-bun` (same SHA and `bun-version: "1.x"` as the test job),
  then `bun install --frozen-lockfile --production` (the root `postinstall`
  generates `src/client/vendor/` on the runner using its tracked
  `scripts/sync-vendor.js`) **before**
  `superfly/flyctl-actions/setup-flyctl` and `flyctl deploy --remote-only
  --ha=false`. Step order: checkout → setup-bun → production install →
  setup-flyctl → deploy. No explicit sync script invocation; the production
  install runs the `postinstall` only. `.dockerignore` must not exclude
  `src/client/vendor/` so `flyctl` uploads the generated files into the
  Docker build context; the Dockerfile never runs `bun install`.
- **Deploy command:** `flyctl deploy --remote-only --ha=false` from the repo
  root (default working directory) so `fly.toml` supplies `app = "buujai"`,
  `primary_region = "iad"`, the `Dockerfile`, and the `buujai_data` mount.
  `--ha=false` is **mandatory** (`019`: one Machine + SQLite volume).
  `--remote-only` builds on Fly's remote builder; no local Docker build or
  registry push. Do not add `--app`, `--primary-region`, `--now`, `--detach`
  or other flags that diverge from `019`.
- **Auth:** `superfly/flyctl-actions/setup-flyctl` installs `flyctl`. The deploy
  step sets `FLY_API_TOKEN: ${{ secrets.FLY_API_TOKEN }}` in its `env:` only.
  Do not echo/print the token, do not pass `--access-token` / `-t` flags, do
  not use `fly auth token`, and do not reference any other secret.
- **Concurrency (job-level, deploy only):** `group: fly-deploy-buujai`,
  `cancel-in-progress: false`. The fixed group name serializes all production
  deploys (pushes to `main` and manual dispatch). An in-progress deploy is
  never cancelled; GitHub keeps at most one pending run per group. The `test`
  job is not serialized. Do not put this concurrency block at workflow level
  (that would serialize PR test runs and could cancel test runs).
- **Permissions:** top-level `permissions: contents: read` only. No write
  scopes (`contents: write`, `packages: write`, `actions: write`, …), no
  `id-token`, no `pull_request_target`. No step uses `GITHUB_TOKEN` explicitly.
- **Pinned actions:** every `uses:` is pinned to a full 40-char lowercase hex
  commit SHA with a same-line version comment (`# vX.Y.Z` or `# 1.6`), which
  Dependabot's `github-actions` ecosystem understands and updates:
  - `actions/checkout` → `3d3c42e5aac5ba805825da76410c181273ba90b1` (`# v7.0.1`)
  - `oven-sh/setup-bun` → `0c5077e51419868618aeaa5fe8019c62421857d6` (`# v2.2.0`)
  - `superfly/flyctl-actions/setup-flyctl` →
    `ed8efb33836e8b2096c7fd3ba1c8afe303ebbff1` (`# 1.6`)
  - `actions/upload-artifact` →
    `cf430e030ddbb5b0abf93d22962f4752f3646cd9` (`# v7.0.2`, `035`)
  - `actions/download-artifact` →
    `9000827ccba6bdab643e8b6fd33ac0654aef8333` (`# v8.0.2`, `035`)
  - `SonarSource/sonarqube-scan-action` →
    `df8fcbf68e4d0aa897a60b23717c13dec6bfe079` (`# v9.0.0`, `035`)
  No floating `@v*`, `@master`, `@main` refs. A merged Dependabot PR may bump
  a pin to the newer release's SHA and comment; the unit test asserts the
  full-SHA-pin + comment *format*, not a hard-coded SHA, so such a PR passes
  CI without a spec change as long as the pins remain full SHAs and the
  `--ha=false`/secret/concurrency invariants hold. Manual pin bumps follow
  the same format rule; never fall back to a floating tag.
- **No secret leakage:** no `echo`/`printf`/`set -x` of secrets, no
  `secrets.*`, `FLY_API_TOKEN` or `SONAR_TOKEN` inside any `run:` body (only in
  `env:` — the `sonar` job's guard message is constant text naming neither
  token), no hard-coded tokens, and no `${{ secrets.* }}` other than
  `FLY_API_TOKEN` (deploy step `env`) and `SONAR_TOKEN` (sonar job-level `env`
  and scan step `env`, `035`).
- **No CI e2e/bench:** the only test command is `bun test`. `bun test` covers
  `[unit]`, `[api]` and happy-dom `[browser]` tiers in-memory, which is the
  appropriate CI gate. `e2e` needs browser binaries and is run locally /
  before handoff per `015`; `bench` is opt-in per `013` and must not be run
  for routine changes.

## CI scope

- **In CI:** test job `bun install --frozen-lockfile` and `bun test` (unit,
  route and happy-dom browser suites; all in-memory SQLite, no server, no real
  browser); deploy job (main only) `bun install --frozen-lockfile --production`
  to generate `src/client/vendor/` for the Fly build context before deploying.
- **Not in CI (recommended and specified):**
  - `bun run e2e` / `bun run e2e:install` — requires downloading Firefox and
    Chromium (~hundreds of MB) and is not needed to gate deploys; `[e2e]`
    verification stays a local/handoff step per `015`.
  - `bun run bench` — slow and opt-in per `013`; not a routine gate.
- **No deployment smoke test** in CI: `flyctl deploy` waits for Fly's
  `GET /api/session` health check (from `fly.toml`); live functional checks
  remain the `019` `[browser-manual]` checklist.

## Dependency updates (Dependabot)

`.github/dependabot.yml` (version 2) enables GitHub Dependabot **version**
updates. Security updates, alerts, auto-merge and review settings are
repository settings, not this file; no workflow, token, registry or secret is
needed in the config (zero-secret).

Ecosystem choice: Dependabot has native **`bun`** ecosystem support
(`package-ecosystem: "bun"`, Bun ≥ v1.1.39, text-based `bun.lock` — not the
legacy binary `bun.lockb`). This repo already uses a text `bun.lock` and a
pinned `oven/bun` base image (`027`), so no `npm` fallback or convention is
needed. Grouping uses
`patterns: ["*"]` + `update-types` rather than `dependency-type: development`
because the `groups.dependency-type` option is not listed as supported for the
`bun` ecosystem (and every dependency in `package.json` is a devDependency
anyway). Dependabot PRs run the normal `pull_request` workflow: `test` only,
`deploy` skipped (PRs never deploy, and Dependabot PRs get no repository
secrets).

Exact config:

```yaml
version: 2
updates:
  - package-ecosystem: "bun"
    directory: "/"
    target-branch: "main"
    schedule:
      interval: "weekly"
    open-pull-requests-limit: 3
    groups:
      dev-minor-patch:
        patterns:
          - "*"
        update-types:
          - "minor"
          - "patch"

  - package-ecosystem: "github-actions"
    directory: "/"
    target-branch: "main"
    schedule:
      interval: "weekly"
    open-pull-requests-limit: 3
    groups:
      actions-minor-patch:
        patterns:
          - "*"
        update-types:
          - "minor"
          - "patch"

  - package-ecosystem: "docker"
    directory: "/"
    target-branch: "main"
    schedule:
      interval: "weekly"
    open-pull-requests-limit: 2
```

Rules:

- **Ecosystems:** exactly the three entries above, each with
  `directory: "/"`: `bun` (root `package.json` + `bun.lock` production
  browser-library dependencies and devDependencies), `github-actions` (the
  `uses:` pins in `.github/workflows/deploy.yml`), `docker` (root `Dockerfile`
  base image, pinned by exact tag + index digest per `027`).
- **Schedule & target:** `schedule.interval: "weekly"` for all three;
  `target-branch: "main"` for all three (no other branches).
- **Open-PR limits:** `open-pull-requests-limit: 3` for `bun`, `3` for
  `github-actions`, `2` for `docker` — small, bounded PR volume; a grouped PR
  counts as one against the limit.
- **Grouping:** `bun` groups all minor and patch updates into one PR
  (`dev-minor-patch`); major updates do not match the group and arrive as
  individual PRs. `github-actions` groups minor/patch action bumps into one PR
  (`actions-minor-patch`), with major action bumps separate. `docker` has a
  single dependency, so no group is needed.
- **Zero-secret / simple:** no `registries`, no `${{ secrets.* }}`, no
  credentials, no `multi-ecosystem-groups`, no `allow`/`ignore`/`cooldown`
  tuning, no auto-merge. Dependabot itself needs no secret; only the workflow's
  deploy job uses `FLY_API_TOKEN`, which Dependabot PR runs never receive.
- **Action pin updates:** Dependabot's `github-actions` updater updates the
  40-char SHA and the same-line `# vX.Y.Z` comment. That is why the workflow
  test checks the pin format (not a fixed SHA), so Dependabot PRs pass
  `bun test` without manual test edits; review the PR and let `bun test` run on
  it before merging.
- **Docker base image:** since `027` the `Dockerfile` is a single-stage build
  whose `FROM` line is pinned to an exact `oven/bun:<X.Y.Z>@sha256:<digest>`
  tag + multi-arch index digest (e.g.
  `oven/bun:1.5.0@sha256:01967713f1169462f5d7a800801b3371a1061262bb44b9425a9049cee5d8eed8`),
  so Dependabot's `docker` entry opens real PRs on new Bun releases (updating
  tag and digest; `tests/deployConfig.test.js` asserts the
  `oven/bun:<X.Y.Z>@sha256:<64hex>` **format only**, never the literal current
  digest/version, so Dependabot bumps pass without test edits; dropping the
  digest/tag or using a floating tag fails the format test). Any Dockerfile PR
  still runs `bun test`
  (PR run, no deploy) and is reviewed/merged by the user. Updating the base
  image inside the same major does not change `BUUJAI_DB`/`CMD`/bench
  exclusions; do not change the `oven/bun` image name.

## Edge cases

- **Pull request from a fork:** `pull_request` runs `test` only; `deploy` is
  skipped by its `if`, and GitHub does not expose repository secrets to
  fork PR runs. No token reaches untrusted code.
- **Push to a non-`main` branch:** `test` runs, `deploy` skipped.
- **Failing tests on `main`:** `deploy` has `needs: test` and is skipped; the
  production app stays on the previous version.
- **Two rapid pushes to `main`:** both workflows run tests; their deploy jobs
  share concurrency group `fly-deploy-buujai`. At most one deploy runs and an
  in-progress deploy is never cancelled (`cancel-in-progress: false`). GitHub
  retains at most one pending run per group, so the newest pending deploy runs
  after the active one finishes.
- **Manual dispatch from a feature branch:** `if` requires
  `github.ref == 'refs/heads/main'`, so the run is tests-only. Dispatch from
  `main` deploys.
- **`FLY_API_TOKEN` missing or expired:** PR/branch runs are unaffected; the
  deploy step fails with a Fly auth error and the workflow is red. The user
  creates/rotates the token and updates the secret — no code change, and the
  token is never printed (GitHub masks secrets in logs).
- **`bun.lock` out of sync with `package.json`:** `bun install
  --frozen-lockfile` fails the test job; fix the lockfile locally.
- **Concurrency and active deploy cancelled?** No: `cancel-in-progress` is
  `false`; GitHub must never cancel a running deploy. Only a *pending* run can
  be superseded by a newer pending run.
- **`--ha=false` accidental removal:** the unit test asserts
  `flyctl deploy --remote-only --ha=false`; removing it fails `bun test`.
- **Docker context leakage:** `.dockerignore` (from `019`) already excludes
  `*.sqlite*`, `*.csv`, `tmp`, `tests`, `docs`, `.git` and bench assets, so the
  `--remote-only` upload from the checked-out repo cannot send local databases
  or CSV statements.
- **App name not `buujai`:** if `fly.toml`'s `app` is renamed, the deploy
  command needs no change (it reads `fly.toml`); the user must create the token
  for the actual app (`fly tokens create deploy --app <name>`). No hard-coded
  `--app` flag is added.
- **Action pin drift:** Dependabot's weekly `github-actions` entry opens a PR
  with the new full SHA + same-line version comment; minor/patch action bumps
  are grouped, major bumps are separate. The workflow test asserts pin format
  (40-hex SHA + comment), not exact SHAs, so the PR passes `bun test`; never
  fall back to a floating tag manually.
- **Dependabot `bun` ecosystem:** requires text `bun.lock` (supported since
  Bun 1.1.39) and fails/flags if the repo switches to the legacy binary
  `bun.lockb`; keep `bun.lock`. `bun.lock` must match `package.json` because
  CI runs `bun install --frozen-lockfile`.
- **Dependabot grouped vs major updates:** a grouped `dev-minor-patch` PR may
  update both `happy-dom` and `playwright` together; a major bump arrives as
  its own individual PR (open-PR limit still applies). `github-actions`
  minor/patch bumps arrive grouped as `actions-minor-patch`; a major action
  bump is separate.
- **Dependabot PR security:** Dependabot PRs never receive `FLY_API_TOKEN`,
  run only the `test` job (deploy `if` is false), and cannot deploy; the
  `permissions: contents: read` workflow needs no write scope. Dependabot's
  own config contains no secret.
- **Dependabot config syntax:** the config is YAML `version: 2` with three
  `updates` entries; invalid keys silently do nothing, so
  `tests/deployWorkflow.test.js` asserts the ecosystem, schedule, target
  branch, limits and grouping keys as text. Changing ecosystem/directory names
  or removing an entry is a spec change.

## Acceptance criteria

Tag every criterion with its verification tier. All automated checks below are
`[unit]` and live in `tests/deployWorkflow.test.js` (plain text/regex parsing,
no YAML dependency, no network). There are no `[api]`, `[browser]`, `[e2e]` or
`[bench]` criteria; live deployment confirmation is `[browser-manual]`.

### Workflow file & triggers ([unit] — `tests/deployWorkflow.test.js`)

- [ ] `[unit]` Given the repository, when the test reads
      `.github/workflows/deploy.yml`, then the file exists, is non-empty, and
      declares the top-level workflow `name:` exactly `Deploy` (provider-neutral:
      the workflow name contains no hosting provider such as `Fly.io`; the
      `deploy` job keeps `name: Deploy to Fly.io`).
- [ ] `[unit]` Given the workflow, then it triggers on `push` (with no branch
      filter restricting it to `main`), `pull_request`, and
      `workflow_dispatch`.
- [ ] `[unit]` Given the workflow, then it defines exactly three jobs, `test`,
      `sonar` and `deploy` (`035`), all with `runs-on: ubuntu-latest`, and
      declares top-level `permissions: contents: read` with no other permission
      entries.
- [ ] `[unit]` Given the workflow, then there is no `pull_request_target`, no
      `permissions:` scope containing `write`, and no `contents: write`,
      `packages: write`, `actions: write` or `id-token` entry.
- [ ] `[unit]` Given the workflow, then every `uses:` is pinned to a
      40-character lowercase hex SHA (`@[0-9a-f]{40}`) with a same-line
      version comment (`# v…`/`# 1.6`); no floating `@v*`, `@master` or `@main`
      ref is present. (Format-only — never a fixed SHA — so a Dependabot
      `github-actions` PR passes `bun test` without manual test edits; tests
      should not hard-code the current SHAs/versions.)

### Test job ([unit] — `tests/deployWorkflow.test.js`)

- [ ] `[unit]` Given the `test` job, then it uses `actions/checkout` and
      `oven-sh/setup-bun`, each pinned to a 40-character lowercase hex commit
      SHA (`@[0-9a-f]{40}`) and not a floating `@v*`/`@master`/`@main` ref.
- [ ] `[unit]` Given the `test` job, then its `actions/checkout` step has
      `with:` / `lfs: true` (`034`), and the `deploy` job block contains no
      `lfs:` key.
- [ ] `[unit]` Given the `test` job, then `setup-bun` sets `bun-version: "1.x"`
      and the job runs `bun install --frozen-lockfile` and
      `bun test --coverage --coverage-reporter=text --coverage-reporter=lcov`,
      then uploads the `coverage` artifact (`035`).
- [ ] `[unit]` Given the workflow, then it does not run `bun run e2e`,
      `bun run e2e:install`, `playwright install`, `bunx playwright`, or
      `bun run bench`.

### Deploy job ([unit] — `tests/deployWorkflow.test.js`)

- [ ] `[unit]` Given the `deploy` job, then it declares `needs: [test, sonar]`
      (`035`) and an `if:` that requires `refs/heads/main` and an event of
      `push` or `workflow_dispatch` (so PRs and other branches skip it).
- [ ] `[unit]` Given the `deploy` job, then it has a `concurrency:` block with
      a fixed `group:` (`fly-deploy-buujai`) and `cancel-in-progress: false`;
      the workflow contains no `cancel-in-progress: true`, and the `test` job
      has no concurrency block.
- [ ] `[unit]` Given the `deploy` job, then its steps run in order:
      `actions/checkout` → `oven-sh/setup-bun` (SHA-pinned, `bun-version:
      "1.x"`, same pin as the test job) → `bun install --frozen-lockfile
      --production` → `superfly/flyctl-actions/setup-flyctl` (SHA-pinned) →
      `flyctl deploy --remote-only --ha=false`; no explicit sync script
      invocation is present (the production install's `postinstall` generates
      `src/client/vendor/`).
- [ ] `[unit]` Given the `deploy` job, then
      `flyctl deploy --remote-only --ha=false` (matched as
      `fly(?:ctl)? deploy --remote-only --ha=false`) runs exactly once across
      the workflow, and the deploy job contains no e2e/bench commands.
- [ ] `[unit]` Given the deploy step, then `FLY_API_TOKEN:
      ${{ secrets.FLY_API_TOKEN }}` is set in its `env:` block; the workflow
      references no other `secrets.*` value except `SONAR_TOKEN` in the `sonar`
      job (`035`); and no `run:` line references `FLY_API_TOKEN`,
      `SONAR_TOKEN` or `secrets.` (tokens never on a command line).
- [ ] `[unit]` Given the workflow text, then it contains no `fly auth token`,
      no `echo`/`printf` line mentioning a token/secret, no `set -x`, and no
      hard-coded token-like literal (`FlyV1 ` or a long opaque secret string).

### Dependabot config ([unit] — `tests/deployWorkflow.test.js`)

- [ ] `[unit]` Given the repository, when the test reads
      `.github/dependabot.yml`, then the file exists, is non-empty, starts
      with `version: 2` and has an `updates:` list.
- [ ] `[unit]` Given the Dependabot config, then it contains exactly three
      `package-ecosystem` entries — `bun`, `github-actions` and `docker` — each
      with `directory: "/"`, `target-branch: "main"` and
      `schedule.interval: "weekly"`, and no other ecosystem is configured.
- [ ] `[unit]` Given the Dependabot config, then each entry has an integer
      `open-pull-requests-limit` between 1 and 5 (`bun`: 3,
      `github-actions`: 3, `docker`: 2), and there are no values of `0` or
      greater than 5.
- [ ] `[unit]` Given the `bun` entry, then it has a `groups:` entry
      (`dev-minor-patch`) with `patterns: ["*"]` and `update-types` containing
      `minor` and `patch` (so minor/patch devDependency updates are grouped
      and major updates remain separate). Given the `github-actions` entry,
      then it likewise groups `minor`/`patch` (`actions-minor-patch`) and the
      `docker` entry has no group.
- [ ] `[unit]` Given `.github/dependabot.yml`, then it contains no secrets or
      credentials: no `${{ secrets.`, no `registries:`, no `password`/`token`
      key, and no hard-coded token/secret literal.
- [ ] `[unit]` Given the repository, then `bun.lock` exists as text (not
      binary `bun.lockb`), so Dependabot's `bun` ecosystem can update the
      devDependencies.

### Documentation ([unit] — `tests/deployWorkflow.test.js`)

- [ ] `[unit]` Given `AGENTS.md`, then it mentions
      `.github/workflows/deploy.yml`, `.github/dependabot.yml` and `026`, and
      still states that agents never run `flyctl`/deploy/touch production.
- [ ] `[unit]` Given `docs/requirements/019-fly-io-deployment.md`, then its
      non-goals no longer exclude GitHub Actions/CI-CD unconditionally and it
      references `026-github-actions-deploy.md`.

### Full suite ([unit])

- [ ] `[unit]` `bun test tests/deployWorkflow.test.js` passes, and then full
      `bun test` passes.

### Live verification ([browser-manual] — user-run, not an agent)

Agents never run `flyctl`, trigger the workflow, manage secrets, or touch the
production app/volume/database. After the user sets up `FLY_API_TOKEN` and
pushes to `main` (having created the app per `019`), confirm in the GitHub UI:

- [ ] `[browser-manual]` A pull request run shows the `test` job green and the
      `deploy` job skipped; the Actions log shows no Fly deploy call.
- [ ] `[browser-manual]` A push to `main` runs `test` then `deploy` (in that
      order); the deploy log shows `flyctl deploy --remote-only --ha=false`
      and the token value is masked/not printed; the workflow is green.
- [ ] `[browser-manual]` A manual **Run workflow** (`workflow_dispatch`) on
      `main` also runs `test` then `deploy`.
- [ ] `[browser-manual]` `https://<app>.fly.dev/api/session` returns `200`
      after the workflow deploy, `fly machine list` still shows exactly one
      Machine, and the `019` live checklist (setup, Secure cookie, data
      persistence, `/bench.html` 404) still passes.
- [ ] `[browser-manual]` Pushing a commit with a failing test to `main` leaves
      the `deploy` job skipped (or red workflow with no deploy) and the live app
      unchanged. (Restore the test afterwards.)
- [ ] `[browser-manual]` GitHub's **Insights → Dependency graph → Dependabot**
      shows the `bun`, `github-actions` and `docker` configurations active
      after the config lands on `main`; a Dependabot PR (when one opens) shows
      only the `test` job run and `deploy` skipped.

## Browser acceptance tests

- None. No UI change and no `[browser]` or `[e2e]` criteria. The workflow and
  Dependabot config are covered by the `[unit]` test
  `tests/deployWorkflow.test.js`; the live checks are the user-run
  `[browser-manual]` checklist above (an agent never triggers a real deploy or
  touches production). No e2e scenario or bench change.

## Task breakdown

1. **Workflow:** create `.github/workflows/deploy.yml` exactly per the
   §Workflow contract sketch (triggers, `permissions: contents: read`, `test`
   job with SHA-pinned `actions/checkout` + `oven-sh/setup-bun` and
   `bun install --frozen-lockfile` / `bun test`, `deploy` job with
   `needs: test`, main+push/dispatch `if`, job-level concurrency
   `fly-deploy-buujai`/`cancel-in-progress: false`, SHA-pinned
   `actions/checkout` + `oven-sh/setup-bun` + `bun install --frozen-lockfile
   --production` (`027`) before SHA-pinned
   `superfly/flyctl-actions/setup-flyctl` and `flyctl deploy --remote-only
   --ha=false`, `FLY_API_TOKEN` via step `env` only).
2. **Dependabot config:** create `.github/dependabot.yml` exactly per the
   §Dependency updates sketch (version 2; weekly `bun`, `github-actions`,
   `docker` entries with `directory: "/"`, `target-branch: "main"`,
   open-PR limits 3/3/2, grouped minor/patch for `bun` and
   `github-actions`, zero secrets).
3. **Tests:** add `tests/deployWorkflow.test.js` covering every `[unit]`
   criterion in the "Workflow file & triggers", "Test job", "Deploy job",
   "Dependabot config" and "Documentation" groups (text/regex parsing, no new
   dependency).
4. **Verify:** run `bun test tests/deployWorkflow.test.js`, then full `bun
   test`. No bench run (no benchmarked path changed); no e2e run (no UI/CSS/
   chart/download/auth path changed; workflow/CI config only).
5. **User hand-out:** the user creates `FLY_API_TOKEN` from
   `fly tokens create deploy --app buujai` (`gh secret set FLY_API_TOKEN` or
   GitHub UI), ensures the Fly app exists per `019`, pushes to `main`, and
   works through the `[browser-manual]` checklist (including confirming
   Dependabot picks up the config).

(`019`/`AGENTS.md` updates are made by the architect in this spec change; the
developer only implements the two `.github/` config files and the test.)

## Open questions

- None. Branch protection/deployment approval and per-PR preview apps are
  deliberately out of scope and can become a later spec if wanted.
