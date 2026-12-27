# 019 — Fly.io deployment

> Status: implemented
> Owner: javascript-architect
> Depends on: `004-auth.md`, `010-zero-knowledge-encryption.md`,
> `013-encryption-performance-benchmarks.md`, `015-agent-testing-workflow.md`
> Updates: `004-auth.md` §Session transport (effective origin behind a trusted
> proxy; resolves the `Secure`-detection open question) and `AGENTS.md`
> (deployment conventions).
> Revised by: `021-security-hardening.md` — forwarded headers (`X-Forwarded-*`/
> `Host`) are trusted only when `fly.toml` sets `BUUJAI_TRUST_PROXY = "1"`;
> every response gains security headers (CSP with `'unsafe-eval'`, nosniff,
> frame/referrer/permissions/COOP/CORP, HSTS over HTTPS); `Sec-Fetch-Site` is
> checked on state-changing requests; `/api/migration/export` is limited to
> sessions created in the last 15 minutes. Fly volume snapshots retained 14 days
> can still contain pre-migration plaintext tables if taken while
> `data_migration='pending'` — documented residual privacy risk (see
> `docs/security-review.md` SEC-09). Read `021` as authoritative where it
> differs.
> Revised by: `023-passkeys.md` — WebAuthn RP ID defaults to the effective
> origin hostname (`BUUJAI_RP_ID` optional override) and the expected origin is
> the effective request origin; production must stay on its HTTPS public origin
> (`force_https = true`), and changing domain/RP ID invalidates registered
> passkeys. No Fly config change is required beyond `021`'s
> `BUUJAI_TRUST_PROXY = "1"`.
> Revised by: `026-github-actions-deploy.md` — CI/CD is now in scope.
> `.github/workflows/deploy.yml` runs `bun test` on every pull request and
> branch push and deploys on push to `main` / manual `workflow_dispatch` on
> `main` using the deploy-scoped `FLY_API_TOKEN` repository secret
> (`flyctl deploy --remote-only --ha=false`). `.github/dependabot.yml` opens
> weekly updates for the workflow action pins, `Dockerfile` base image and JS
> devDependencies. The single-Machine, `--ha=false`, volume-guard and cost
> rules below are unchanged; agents still never run `flyctl` or touch
> production (the workflow runs on GitHub, not in agent sandboxes). The first
> `fly apps create` and secret setup remain user-run.
> Revised by: `035-about-panel-and-footer-links.md` — the image also copies the
> repository-root `CHANGELOG.md` (`COPY CHANGELOG.md ./`) because `032` serves
> the release notes from an explicit allowlisted `/CHANGELOG.md` route.
> Revised by: `027-vendor-and-base-image-updates.md` — the `Dockerfile` stays
> a simple single-stage image (original `019` shape) but its `FROM` is pinned
> by exact tag **and** multi-arch index digest
> (`FROM oven/bun:1.5.0@sha256:01967713f1169462f5d7a800801b3371a1061262bb44b9425a9049cee5d8eed8`),
> so Dependabot's `docker` entry opens real PRs for new Bun releases (tested,
> never auto-merged/deployed); `tests/deployConfig.test.js` requires the exact
> tag+digest and no install in the image. The browser libraries are exact
> `dependencies` in `package.json`, and the root `postinstall`
> (`bun scripts/sync-vendor.js`) generates the git-ignored
> `src/client/vendor/`. The deploy workflow's deploy job runs a fresh checkout
> + `bun install --frozen-lockfile --production` (which generates vendor files)
> before `flyctl deploy`, and `.dockerignore` keeps `src/client/vendor` in the
> build context (restoring the `bun.lock` exclusion and adding `scripts`).
> Manual `fly deploy` runs require `bun install` first so vendor files exist in
> the context. All other single-Machine/volume/cost rules below are unchanged.
> Revised (build-context hardening, no image change): `.dockerignore` now
> excludes nested local databases/CSVs (`**/*.sqlite*`, `**/*.csv` — `*` does
> not cross `/`, so the old root-only patterns missed e.g.
> `data/statement.csv`), `.github`, `bun.lockb`, and defensive
> secret/artifact patterns (`.env*`, `*.pem`, `*.key`, `*.log`, `.DS_Store`,
> `Thumbs.db`), plus the root docs/config files the `Dockerfile` never copies
> (`README.md`, `CONTRIBUTING.md`, `LICENSE`, `fly.toml`, `.gitattributes`,
> `.gitignore`). `src/client/vendor`, `src/server/cli` and
> `src/client/js/util/password-policy.json` stay in the build context.

## Summary & motivation

Buujai is a single-account web app: one Bun process serves the static frontend
and the REST API, and all state lives in one SQLite file (`BUUJAI_DB`). We want
to host it on the **Fly.io Free plan** with as little change as possible: one
small Machine, one persistent Fly Volume holding the database, Fly's TLS proxy
in front, automatic stop/start to stay inside the $5/month usage allowance.

The architecture already fits: no build step, zero runtime dependencies, the
public health probe, configurable database path, migrations at startup. Two
small code changes are needed:

1. The same-origin CSRF check must compare `Origin` against the **effective
   external origin** derived from Fly's trusted proxy headers
   (`X-Forwarded-Proto`/`X-Forwarded-Host`/`Host`), otherwise every
   `POST`/`PUT`/`DELETE` behind the TLS-terminating proxy returns
   `403 FORBIDDEN_ORIGIN`. (`isHttpsRequest` already reads
   `X-Forwarded-Proto` for the `Secure` cookie flag.)
2. A startup guard that fails fast when the persistent data volume is not
   mounted, so a misdeployed container cannot silently create an ephemeral
   database in its root filesystem and lose data on the next restart.

## Goals

- Commit production deployment artifacts: `Dockerfile`, `.dockerignore`,
  `fly.toml`.
- Run exactly **one** `shared-cpu-1x` Machine (256 MB) with one 1 GB Fly Volume
  mounted at `/data`; `BUUJAI_DB=/data/buujai.sqlite`; `PORT=3000`.
- HTTPS-only public URL (`force_https = true`, `*.fly.dev` certificate provided
  by Fly), automatic stop when idle and start on demand.
- Fix `checkOrigin` to use the effective request origin
  (`src/server/lib/origin.js`), with pure unit tests + route tests.
- Add a fail-fast volume-mount guard active only in production
  (`BUUJAI_REQUIRE_DATA_VOLUME=1`).
- Daily volume snapshots retained 14 days.
- Keep the production image lean: no `node_modules` and no package install in
  the image, no dev-only benchmark page assets (`bench.html`, `js/bench/*`,
  `css/bench.css`). (`027` keeps the single-stage shape with a pinned
  tag+digest `FROM`; generated browser assets (`src/client/vendor/`) must be
  present in the Docker build context before the image is built.)
- Keep existing local dev/test/bench/e2e workflows byte-for-byte unchanged;
  document the user-run deployment runbook and cost guards.
- Stay comfortably inside the Free plan's $5/month usage allowance.

## Non-goals

- Multi-machine, autoscaling, or high availability. A Fly Volume and SQLite
  bind the app to **one** Machine; no Postgres/libSQL migration.
- Staging environments, preview deployments, or custom domains (the default
  `https://<app>.fly.dev` is used; a custom domain can be added later in the
  Fly dashboard with no app change). CI/CD is out of scope here and specified
  in `026-github-actions-deploy.md`: `.github/workflows/deploy.yml` tests on
  PRs/branches and deploys on push to `main`/manual dispatch on `main`, and
  `.github/dependabot.yml` handles automated dependency updates; first-time
  Fly app creation and the `FLY_API_TOKEN` secret remain user-run.
- Any change to zero-knowledge encryption, auth/session design, database
  schema, migrations, API contract, or frontend.
- A hard spending cap (Fly does not provide one). Cost is controlled by fixed
  small provisioning, auto-stop, a $5 spend alert, and optionally a limited
  virtual card managed by the user.
- Automated deployment tests against the live app. Agents never run `flyctl`
  and never touch the production app, volume, or database; live verification
  is a user-run checklist (`[browser-manual]`).
- Migrating existing local data to Fly. The first production deploy starts
  fresh (setup screen on an empty `/data/buujai.sqlite`); the local
  `buujai.sqlite` is not uploaded.

## User stories & flows

- As the owner, I want to deploy with one command so that updates ship without
  a build step or extra services.
- As the owner, I want my data to survive deploys, idle stop/start, and host
  restarts so that the budget history is durable.
- As the owner, I want usage to stay inside the Free plan's $5/month allowance
  and to be warned before crossing it.
- As an authenticated user, I want writes (setup, login, saves, imports) to
  work through Fly's HTTPS proxy without CSRF false positives.

### Flow: first deploy (user-run, never the developer or an agent)

1. Install `flyctl` and `fly auth login`; add a payment card to the personal
   organization (required to use the $5/month Free-plan allowance).
2. `fly.toml` is committed with `app = "buujai"` and
   `primary_region = "iad"` (Ashburn, Virginia — Fly's surviving US East
   region; `yyz`/Toronto can no longer provision new resources as of the
   December 2026 region consolidation). Only if `fly apps create` reports the
   name is taken, pick another globally unique name and change `app` to match
   (e.g. `buujai-app`); the volume must stay in `iad`.
3. `fly apps create buujai`
4. `fly deploy --ha=false` — builds `Dockerfile`, creates the `buujai_data`
   volume from `[[mounts]]` (`initial_size = "1GB"`, in `primary_region` =
   `iad`) when the app has no volume yet, creates one Machine with the volume
   mounted at `/data`, sets `[env]`, and waits for the health check. (Optional:
   `fly volumes create buujai_data --region iad --size 1` beforehand if you
   want to provision the volume explicitly instead.)
5. `fly billing alert set 5` — email at 90% and 100% of $5 usage (before
   credits), plus Fly's own warning email when ≤ $1 of the allowance remains.
6. Verify with the live checklist (§Browser acceptance tests). The fresh
   deployment shows the first-run setup screen; no local data is imported.

### Flow: subsequent deploys

- Automated (`026`): once the repo has the `FLY_API_TOKEN` secret, pushing to
  `main` (or manual `workflow_dispatch` on `main`) runs `bun test`, then the
  deploy job checks out the repo, runs `bun install --frozen-lockfile
  --production` (root `postinstall` generates `src/client/vendor/` on the
  runner, `027`) and `flyctl deploy --remote-only --ha=false` from GitHub
  Actions. Dependabot PRs never deploy.
- Manual fallback (user-run): run `bun install` (or `bun install
  --frozen-lockfile --production`) first so `src/client/vendor/` exists in the
  Docker build context, then `fly deploy --ha=false`. A deploy from a bare
  checkout without an install would upload an image missing the vendor assets.
  Startup runs pending SQLite migrations against `/data/buujai.sqlite`
  (append-only, transactional, per `010`).

### Flow: restore / backup

- Fly takes daily volume snapshots (`scheduled_snapshots = true`,
  `snapshot_retention = 14`). `fly volumes snapshots list <volume-id>` shows
  them; a snapshot is restored by creating a new volume
  (`fly volumes create <name> --snapshot-id <snapshot-id> --region <region>`),
  attaching it to a new single Machine, and verifying `/api/session` before
  cutting over. Exact `flyctl` flags are verified by the user at run time.
- Free-plan caveat: snapshots are the backup story; no off-platform backup is
  automated in this spec.

## Domain model

No schema or payload changes. New configuration artifacts:

| Artifact | Purpose | Key contents |
| -------- | ------- | ------------ |
| `Dockerfile` | Runtime image (single-stage, pinned `027`) | `FROM oven/bun:<exact X.Y.Z>@sha256:<64hex>` (currently `oven/bun:1.5.0@sha256:01967713f1169462f5d7a800801b3371a1061262bb44b9425a9049cee5d8eed8`); copies `package.json` + root `CHANGELOG.md` (`032`/`035`) + `src` (including the uploaded generated `src/client/vendor/`), `EXPOSE 3000`, `CMD ["bun", "src/server/index.js"]`, `ENV BUUJAI_DB=/data/buujai.sqlite`; no install, no `node_modules` |
| `.dockerignore` | Lean build context | excludes `node_modules`, `tests`, `docs`, `tmp`, `*.sqlite*`, `.git`, `bun.lock`, `scripts`, dev-only bench assets; keeps generated `src/client/vendor` in the build context (must be generated before deploy) |
| `fly.toml` | Fly app config | single `shared-cpu-1x`/256 MB VM in `iad`, `/data` volume, `http_service` on 3000 with `force_https`, auto stop/start, `/api/session` health check, scheduled snapshots |
| `src/server/lib/origin.js` (new) | Effective-origin helper | `effectiveRequestOrigin(request, url)` |
| `src/server/lib/volume.js` (new) | Mount-point guard | `isMountPoint(path, statSync)` / `assertDataVolumeMounted(path)` |

## API contract

No endpoint, method, request, or response shape changes. All `004`/`010`/`011`/
`012`/`017` behaviour is unchanged. One rule is clarified (see `004` §Session
transport):

### Effective request origin (CSRF check)

Every `POST`, `PUT`, or `DELETE` under `/api/*` with an `Origin` header must
match the **effective request origin**:

- **Protocol:** first comma-separated token of `X-Forwarded-Proto`, trimmed and
  lowercased, if it is exactly `http` or `https`; otherwise the request URL
  scheme.
- **Host:** first comma-separated token of `X-Forwarded-Host` when present and
  non-empty; else the `Host` request header when present and non-empty; else
  `url.host`.
- The effective origin is the URL-normalized origin of
  `<protocol>://<host>` (lowercase host, default port omitted, e.g.
  `https://app.fly.dev`). If the host cannot be parsed, fall back to
  `url.origin`.
- `Origin` must equal that normalized origin, else `403 FORBIDDEN_ORIGIN`
  (`Origin: null` therefore fails). Requests without an `Origin` header remain
  allowed. `GET`/`HEAD` are not origin-checked.
- **Trust assumption:** forwarded headers are trusted because the deployment
  puts a proxy in front that overwrites/sets them (Fly's edge proxy sends
  `X-Forwarded-Proto: https` and the public `Host`). Exposing the container
  directly to untrusted traffic is out of scope; `SameSite=Lax` remains the
  primary CSRF defense.
- **Cookie `Secure`:** unchanged — `isHttpsRequest` already honours
  `X-Forwarded-Proto: https`, so Fly requests get `Secure` cookies.

### `GET /api/session` as health check

- Fly's HTTP check calls `GET /api/session` every 30 s; it always returns
  `200`, is public, and uses `findSession(..., { touch: false })`, so it never
  extends idle timeouts (`017`) or creates sessions. Do **not** point the
  health check at `/api/session/activity`.

## Deployment spec

### Container image (`Dockerfile`)

```dockerfile
FROM oven/bun:1.5.0@sha256:01967713f1169462f5d7a800801b3371a1061262bb44b9425a9049cee5d8eed8
WORKDIR /app
COPY package.json ./
COPY CHANGELOG.md ./
COPY src ./src
ENV PORT=3000
ENV BUUJAI_DB=/data/buujai.sqlite
EXPOSE 3000
CMD ["bun", "src/server/index.js"]
```

- **Single-stage, pinned (`027`):** no `bun install`, no `node_modules`, no
  dev dependencies, no `bun.lock`/`scripts` COPY, no vendor stage; runtime
  code uses Bun/Node built-ins only. `package.json` is copied for
  `"type": "module"`. `src/client/vendor/` is generated
  (`scripts/sync-vendor.js`, run automatically by `bun install`'s root
  `postinstall` — or `bun install --frozen-lockfile --production` in the
  deploy job) and git-ignored, but it **must be present in the Docker build
  context** when the image is built: the deploy workflow runs the production
  install before `flyctl deploy`, and a manual deploy requires `bun install`
  first. The Dockerfile `COPY src ./src` uploads those generated files into
  the image; a deploy without them would ship missing `/vendor/*` assets.
- The image runs as the base image's default user (root), so it can read/write
  the root-owned Fly volume at `/data`. This is a single-purpose personal
  image and an explicit trade-off; do not add other services to it.
- `src/client` inside the image serves the full app; excluded bench files
  naturally return `404` from `serveStatic`.
- `Bun.serve` binds `0.0.0.0` by default and reads `PORT`; no listen change.
- Migrations run at startup on `/data/buujai.sqlite`; the volume is the only
  writable persistent path. The container filesystem is otherwise ephemeral.

### `.dockerignore`

```
.git
.github
.opencode
.idea
.playwright-mcp
.env*
node_modules
tmp
tests
docs
AGENTS.md
README.md
CONTRIBUTING.md
LICENSE
fly.toml
.gitattributes
.gitignore
bun.lock
bun.lockb
scripts
**/*.sqlite*
**/*.csv
*.pem
*.key
*.log
.DS_Store
Thumbs.db
opencode.jsonc
src/client/bench.html
src/client/css/bench.css
src/client/js/bench
```

`src/client/vendor` is intentionally **not** excluded: it is generated
(git-ignored) and must be uploaded in the build context so `COPY src ./src`
puts the browser files into the image (`027`). It must exist before
`flyctl deploy` — the deploy workflow runs `bun install --frozen-lockfile
--production` (root `postinstall` generates vendor) on the runner first, and
manual deploys must run `bun install` (or `bun scripts/sync-vendor.js`) first.
`bun.lock` (and the legacy `bun.lockb`) and `scripts` are excluded because the
Dockerfile never runs `bun install` or the sync script; `node_modules` is
excluded so local dependencies are never uploaded. `src/server/cli` (operator
CLI shipped in the image, `028`) and `src/client/js/util/password-policy.json`
(shared by server and client) must also stay in the context.

Rationale: `fly deploy` uploads the **entire build context** (filtered by
`.dockerignore`) to Fly's remote builder, even though the `Dockerfile` only
`COPY`s `package.json` and `src`. `**/*.sqlite*` and `**/*.csv` (with `**`,
because in `.dockerignore` a leading `*` does not cross `/`) keep local
databases and personal CSV statements — e.g. git-ignored `statement.csv` or a
nested `data/statement.csv` — off the builder. `.env*`, `*.pem`, `*.key` and
`*.log` are defensive: no such files exist in the repo today, but a stray local
secret must never leave the machine. `.opencode`, `.idea`, `.playwright-mcp`,
`.github/`, `docs/`, `tests/`, `AGENTS.md` and the root docs/config files
(`README.md`, `CONTRIBUTING.md`, `LICENSE`, `fly.toml`, `.gitattributes`,
`.gitignore`) are local editor/agent state, CI config and project docs with no
reason to be uploaded (they remain tracked in git and are never `COPY`ed). The
list also keeps the context small and removes the dev-only benchmark page
(which writes synthetic records into the signed-in account's vault) from
production. Local `bun run dev`/`bun test`/bench/e2e still serve/load these
files from the repo.

### `fly.toml`

```toml
app = "buujai"                 # change only if this name is taken on Fly
primary_region = "iad"         # Ashburn, VA (surviving US East region)

[build]
  dockerfile = "Dockerfile"

[env]
  BUUJAI_DB = "/data/buujai.sqlite"
  PORT = "3000"
  BUUJAI_REQUIRE_DATA_VOLUME = "1"

[[vm]]
  size = "shared-cpu-1x"
  memory = "256mb"

[http_service]
  internal_port = 3000
  force_https = true
  auto_stop_machines = "stop"
  auto_start_machines = true
  min_machines_running = 0

  [http_service.concurrency]
    type = "requests"
    soft_limit = 200
    hard_limit = 250

  [[http_service.checks]]
    interval = "30s"
    timeout = "5s"
    grace_period = "10s"
    method = "GET"
    path = "/api/session"

[[mounts]]
  source = "buujai_data"
  destination = "/data"
  initial_size = "1GB"
  scheduled_snapshots = true
  snapshot_retention = 14
```

Rules:

- **Region `iad`:** Fly's December 2026 region consolidation retires `yyz`
  (Toronto) and stops new resource provisioning there; `iad` (Ashburn, VA) is
  the surviving US East region. Do not change `primary_region` to a closing
  region.
- **Exactly one Machine.** The volume is attached to one Machine; a second
  Machine would either lack `/data` or diverge. Deploy with
  `fly deploy --ha=false`; never add `[scale] count > 1`, processes, or
  autoscaling. The runbook checks `fly machine list` shows one Machine.
- **Auto-stop/start** keeps usage tiny: the Machine stops when idle and Fly
  starts it (~1 s) on the next request; SQLite state is on the volume.
- **Health check** must be `GET /api/session` (non-touching, always 200). A
  stopped Machine is not health-checked, so checks do not keep it awake.
- **No server secrets:** zero-knowledge means there are no app secrets or
  extra env vars beyond the database path and the volume guard flag.
- **Snapshots:** daily, 14-day retention; the DB is tiny, so this is well
  within the free snapshot allowance.

### Failure guard: persistent volume required

- Add `src/server/lib/volume.js`:
  - `isMountPoint(path, statSync = fs.statSync)` — returns `false` when
    `path` does not exist or throws `ENOENT`, otherwise `statSync(path).dev !==
    statSync(dirname(path)).dev` (a mounted filesystem has a different device
    from its parent directory).
  - `assertDataVolumeMounted(path, statSync = fs.statSync)` — throws
    `Error('DATA_VOLUME_NOT_MOUNTED: ...')` when `isMountPoint` is false.
- In `src/server/index.js` (`import.meta.main` block, before `getDb()`): when
  `process.env.BUUJAI_REQUIRE_DATA_VOLUME === '1'`, call
  `assertDataVolumeMounted(dirname(dbTarget))`. On failure the process exits
  non-zero, so Fly's deploy/health check fails loudly instead of creating an
  ephemeral `/data/buujai.sqlite` inside the container filesystem.
- `BUUJAI_REQUIRE_DATA_VOLUME` is set only in `fly.toml`; local dev, tests,
  e2e and bench do not set it and are unaffected.

### Cost guards (Free plan, no hard cap)

- Fly's Free plan gives $5 of usage per month once a card is attached; going
  over auto-moves the org to the Developer plan and bills the whole month at
  standard rates. Fly offers a spend alert only (warning email, no stop).
- Controls required by this spec: one `shared-cpu-1x` 256 MB Machine (not a
  performance Machine), one 1 GB volume, auto-stop with
  `min_machines_running = 0`, request concurrency limits above, no managed
  Postgres, no extra Machines/Sprites/volumes.
- The runbook sets `fly billing alert set 5` and checks `fly billing` /
  `fly billing usage --by app` after the first deploy. The user may
  additionally use a limited virtual card as an issuer-enforced cap (user
  choice, not automated).
- Health-check reads are a handful of SQLite reads every 30 s while running,
  far below any meaningful cost.

## UI spec

No UI changes. The app is served from the same origin over HTTPS; all views,
templates, RequireJS modules and `api.*` calls are unchanged.

## Edge cases

- **`X-Forwarded-Proto` lists** (`https, http`): use the first token only;
  ignore unknown values (`ftp` → fall back to request URL scheme).
- **`X-Forwarded-Host` missing/empty**: fall back to `Host` header, then
  `url.host`. A malformed host must not throw (fall back to `url.origin` and
  let the comparison fail closed to `403` when it differs).
- **Default ports** (`https://app.fly.dev:443`) normalize to the same origin.
- **`Origin: null`** on a state-changing request → `403 FORBIDDEN_ORIGIN`.
- **No `Origin` header** (curl/tests) → allowed, unchanged.
- **Missing volume mount**: `BUUJAI_REQUIRE_DATA_VOLUME=1` makes startup fail
  with `DATA_VOLUME_NOT_MOUNTED` instead of using ephemeral storage.
- **Idle stop/start**: an in-flight request wakes the Machine; SQLite
  migrations are idempotent; sessions live in SQLite so they survive restarts.
- **Accidental second Machine**: config test forbids count > 1; runbook checks
  `fly machine list`.
- **Rollback**: migrations are forward-only; an older image against a newer DB
  fails at startup per `010` rather than corrupting data. Restore a snapshot
  to roll back data.
- **Volume size**: 1 GB is ample for encrypted records; no auto-extend is
  configured (out of scope).
- **Bench page**: excluded from the image; `/bench.html` returns `404` in
  production while local development keeps working.
- **Free-plan pause/stop**: Fly stops idle Machines via our config (data on
  volume persists); unlike some free hosts, pausing does not delete data.

## Acceptance criteria

Tag every criterion with its verification tier.

### Effective origin ([unit] — `tests/origin.test.js`)

- [ ] `[unit]` Given `http://localhost/api/vault` and no forwarded headers,
      when `effectiveRequestOrigin` runs, then it returns `http://localhost`.
- [ ] `[unit]` Given request URL `http://app.fly.dev/api/vault` with
      `X-Forwarded-Proto: https`, when it runs, then it returns
      `https://app.fly.dev`.
- [ ] `[unit]` Given request URL `http://internal:3000/api/vault` with
      `X-Forwarded-Proto: https, http` and
      `X-Forwarded-Host: app.example, internal`, when it runs, then it returns
      `https://app.example`.
- [ ] `[unit]` Given `X-Forwarded-Host: app.example:443` and
      `X-Forwarded-Proto: https`, then it returns `https://app.example`
      (default port normalized) and `X-Forwarded-Proto: ftp` is ignored.
- [ ] `[unit]` Given an unparseable `X-Forwarded-Host` (e.g. contains a
      space), when it runs, then it does not throw and falls back to
      `url.origin`.
- [ ] `[unit]` Given a `Host` header and no `X-Forwarded-Host`, then `Host` is
      used; without either header, `url.host` is used.

### Origin check behind the proxy ([api] — `tests/session.route.test.js`)

- [ ] `[api]` Given `POST /api/session/setup` (or login) at
      `http://app.example` with `X-Forwarded-Proto: https` and
      `Origin: https://app.example`, when it runs, then it succeeds (not
      `403`).
- [ ] `[api]` Given the same forwarded request with
      `Origin: http://app.example`, then `403 FORBIDDEN_ORIGIN`.
- [ ] `[api]` Given a forwarded HTTPS request with
      `Origin: https://evil.example`, then `403 FORBIDDEN_ORIGIN`; with
      `Origin: https://app.example:443`, then it succeeds; with
      `Origin: null`, then `403`.
- [ ] `[api]` Given a forwarded HTTPS request with no `Origin` header, then it
      is allowed (existing behaviour), and direct
      `http://localhost` requests with `Origin: http://localhost` still
      succeed (existing test unchanged).
- [ ] `[api]` Given `X-Forwarded-Proto: https`, when setup/login responds, then
      `Set-Cookie` includes `Secure` (existing test retained).

### Volume guard ([unit] — `tests/volume.test.js`)

- [ ] `[unit]` Given a fake `statSync` where `path` has a different `dev` from
      its parent directory, when `isMountPoint` runs, then it returns `true`
      and `assertDataVolumeMounted` does not throw.
- [ ] `[unit]` Given equal `dev` values, then `isMountPoint` returns `false`
      and `assertDataVolumeMounted` throws an error whose message contains
      `DATA_VOLUME_NOT_MOUNTED`.
- [ ] `[unit]` Given a `statSync` that throws `ENOENT` for `path`, then
      `isMountPoint` returns `false` (no throw from `isMountPoint`).
- [ ] `[unit]` Given `BUUJAI_REQUIRE_DATA_VOLUME` is unset, then server startup
      does not call the guard (the guard is only wired when the env var is
      `"1"`; verified by the implementation calling it inside the
      `import.meta.main` block guarded by the env check).

### Deployment config ([unit] — `tests/deployConfig.test.js`)

- [ ] `[unit]` `Dockerfile` has exactly one `FROM` line matching the pinned
      tag + multi-arch index digest **format**
      `^FROM oven\/bun:\d+\.\d+\.\d+@sha256:[0-9a-f]{64}\s*$` (no floating
      tag/variant, no tag-only/digest-only reference, no stage alias — see
      `027`; tests assert the format only, never the literal current
      version/digest, so Dependabot bumps pass without test edits); it copies
      `package.json` and `src` (not `bun.lock`/`scripts`), sets
      `BUUJAI_DB=/data/buujai.sqlite` and `PORT=3000`, exposes `3000`, runs
      `CMD ["bun", "src/server/index.js"]`, and contains no package-install
      command, no vendor stage and no `node_modules`.
- [ ] `[unit]` `.dockerignore` contains `.opencode`, `.idea`,
      `.playwright-mcp`, `.github`, `.env*`, `node_modules`, `tests`, `docs`,
      `AGENTS.md`, `README.md`, `CONTRIBUTING.md`, `LICENSE`, `fly.toml`,
      `.gitattributes`, `.gitignore`, `tmp`, `**/*.sqlite*`, `**/*.csv`,
      `*.pem`, `*.key`, `*.log`, `.DS_Store`, `Thumbs.db`, `bun.lock`,
      `bun.lockb`, `scripts`, `src/client/bench.html`, `src/client/css/bench.css`
      and `src/client/js/bench`, and does **not** exclude `src/client/vendor`
      (it must be uploaded in the build context, `027`), `src/server/cli` or
      `src/client/js/util/password-policy.json`.
- [ ] `[unit]` `.dockerignore` uses `**/*.sqlite*` and `**/*.csv` (not only the
      root-level `*.sqlite*`/`*.csv` forms), so a nested local database or CSV
      is excluded from the build context.
- [ ] `[unit]` `fly.toml` sets `BUUJAI_DB = "/data/buujai.sqlite"`,
      `PORT = "3000"`, `BUUJAI_REQUIRE_DATA_VOLUME = "1"`, `internal_port =
      3000`, `force_https = true`, `auto_stop_machines = "stop"`,
      `auto_start_machines = true`, `min_machines_running = 0`, VM size
      `shared-cpu-1x` with `memory = "256mb"`, a mount with
      `source = "buujai_data"`, `destination = "/data"`,
      `initial_size = "1GB"`, `scheduled_snapshots = true`, and
      `snapshot_retention = 14`.
- [ ] `[unit]` `fly.toml` defines one HTTP health check with
      `method = "GET"` and `path = "/api/session"`, and does not configure
      multiple Machines/processes (`[scale]` count > 1, `[processes]`).
- [ ] `[unit]` No app-shell file outside `src/client/js/bench` requires a
      module under `js/bench/` (so excluding it from the image cannot break
      the app).

### Live deployment ([browser-manual] — user-run, not an agent)

Agents must not run `flyctl`, deploy, or touch the production app, volume, or
database. After the user deploys, confirm:

- [ ] `[browser-manual]` `https://<app>.fly.dev/api/session` returns `200` with
      `cache-control: no-store`, and the plain-HTTP URL redirects to HTTPS.
- [ ] `[browser-manual]` In a real browser at `https://<app>.fly.dev`, setup
      completes, the recovery-kit download works, a page reload stays signed
      in, and saving a transaction (or a login) succeeds — proving the origin
      check accepts the proxy's HTTPS origin. The session cookie shows
      `Secure` in browser devtools.
- [ ] `[browser-manual]` After `fly apps restart <app>` (or idle stop + wake),
      the user is still signed in and previously saved data is still present.
- [ ] `[browser-manual]` `https://<app>.fly.dev/bench.html` returns `404`.
- [ ] `[browser-manual]` `fly machine list` shows exactly one Machine and
      `fly volumes list` shows the `buujai_data` volume in the same region;
      `fly volumes snapshots list` shows the daily snapshot schedule.
- [ ] `[browser-manual]` `fly billing` shows the Free plan, a configured $5
      spend alert, and usage well below the $5 allowance
      (`fly billing usage --by app`).

## Browser acceptance tests

- No new `tests/browser/*.ui.test.js` or `tests/e2e/scenarios/*.e2e.js`
  scenarios: there is no UI change, and the existing harnesses run
  in-process/self-contained and must not talk to a deployed server.
- The `[browser-manual]` checklist above covers the live deployment and is
  performed manually by the user.

## Task breakdown

1. **Backend (origin):** add `src/server/lib/origin.js` with
   `effectiveRequestOrigin`; update `checkOrigin` in `src/server/index.js` to
   compare `origin` against it.
2. **Backend (volume guard):** add `src/server/lib/volume.js`
   (`isMountPoint`, `assertDataVolumeMounted`) and wire it into the
   `import.meta.main` startup block when `BUUJAI_REQUIRE_DATA_VOLUME === '1'`.
3. **Backend tests:** add `tests/origin.test.js`, `tests/volume.test.js`, and
   extend `tests/session.route.test.js` with the forwarded-origin cases.
4. **Deployment files:** add `Dockerfile`, `.dockerignore`, `fly.toml` exactly
   as specified; add `tests/deployConfig.test.js` asserting the config
   invariants.
5. **Docs:** update `004-auth.md` (effective origin wording, resolve the
   `Secure` open question, link `019`); update `AGENTS.md` (repository layout,
   deployment section, deployment commands, agent prohibition on `flyctl`).
6. **Verification:** run `bun test` (full suite) and
   `bun run e2e -- --only=<affected>` only if any `[e2e]` path changed (none
   expected); no bench run is required (no benchmarked path changed).
7. **User hand-off:** the user runs the deploy runbook and the
   `[browser-manual]` checklist.

## Open questions

- **App name availability:** `app = "buujai"` and `primary_region = "iad"`
  are fixed. If Fly reports the app name as already taken at
  `fly apps create buujai`, change only the `app` value in `fly.toml` to the
  chosen alternative before deploying.
- **Off-platform backups:** snapshots cover host/deploy mistakes, but the Free
  plan has no automated export. Decide later whether to add a manual
  `fly sftp` download routine or an encrypted export endpoint (separate spec).
- **Custom domain:** out of scope; can be added later in Fly's dashboard
  without app changes.
