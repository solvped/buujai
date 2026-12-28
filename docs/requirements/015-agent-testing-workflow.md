# 015 — Agent testing workflow

> **Revised by `023-passkeys.md`** — e2e scenarios may declare
> `browsers: ['chromium']`; the runner reports them `SKIP` (with a skipped
> count in summaries) when the active browser is not listed; `bun run e2e:install`
> installs Firefox and Chromium; passkey scenarios use Chromium CDP virtual
> authenticators (passkey scenarios create a password account via the unchanged
> setup and opt in from Settings); happy-dom injects a real-crypto fake WebAuthn
> authenticator (`tests/browser/webauthn-fixtures.js`) on
> `navigator.credentials`; `auth-setup-recovery-kit` stays on password setup and
> Firefox. & project-local browser e2e
>
> **Revised by `031-app-screenshots.md`** — the `bun run shot` screenshot CLI
> lives in `tests/screens/` and reuses `tests/e2e/lib/*` helpers (server,
> `launchBrowser`, `attachInvariants`, `seedSession`, polling, sanitization)
> without changing the e2e runner, its flags, scenarios or artifacts. Agents may
> capture screenshots with `bun run shot` and inspect the saved PNG files by
> path with an image-capable file-read tool; they still never paste screenshots
> or DOM snapshots into the conversation and never use an interactive browser
> MCP.
>
> **Revised by `038-mobile-layout-refinements.md`** — `tests/e2e/lib/seed.js#seedSession`
> registers a context init script that stores
> `localStorage['buujai.seenRelease.v1.<userId>'] = <current version>` for the
> seeded account (when absent) before the app boots, so the automatic What's
> new modal from `032` no longer blocks clicks in unrelated e2e scenarios;
> scenarios that test the modal can override storage in their own context.
>
> **Revised by `034-readme-screenshots-git-lfs.md`** — the six committed README
> screenshots (`docs/screenshots/*.png`) are Git LFS–tracked. A fresh checkout
> needs `git lfs install` once and `git lfs pull` before `bun test`; the CI
> `test` job checks out with `with: lfs: true`. In an agent sandbox without LFS
> objects/network, `tests/readme.test.js` fails with the actionable pointer
> message (`git lfs pull`, naming the file) — agents run the rest of the suite,
> report the readme guard as pending, and never overwrite, stage or commit
> `docs/screenshots/*.png` or edit `.gitattributes`.

> Status: implemented
> Owner: javascript-architect
> Depends on: `AGENTS.md` (updated by this spec: test layers, `[e2e]` tier,
> `dev`/`start` DB separation, layout, commands), `013` (the bench-runner
> pattern this mirrors: `*.bench.js` + custom Bun runner + artifacts under
> `tmp/`), `tests/browser/` happy-dom harness (`001`–`014` acceptance tests).
> Related: `docs/style-guide.md`, `docs/requirements/010-zero-knowledge-encryption.md`
> (zero-knowledge invariants apply to test artifacts).
>
> This spec adds **no product behaviour**, **no API change**, **no storage
> format change** and **no UI change**. It defines how the AI agents test the
> app, separates disposable databases from the user's real database, and adds
> a small **project-local Playwright e2e suite** that replaces the ad-hoc
> Playwright MCP browser.

## Summary & motivation

The agents had Playwright MCP access to a browser attached to
`http://localhost:3000`, which is a server the user runs against the user's
**real** database (`buujai.sqlite`). That is the wrong testing loop:

- **Shared, destructive state.** Every agent action mutates real user data.
- **Expensive in tokens.** Each MCP action returns an accessibility snapshot
  (2–10k tokens) and/or a screenshot; a 15–20 step interactive flow costs tens
  of thousands of tokens and pollutes the agent's context.
- **Non-reproducible.** Interactive exploration leaves no artifact, cannot be
  re-run, and depends on the user having started the server.
- **Unnecessary.** `bun test` already boots the real AMD modules, real `.hbs`,
  real router/views against the real `createFetchHandler` and an in-memory
  SQLite database in happy-dom, with no server, no port and isolated per-test
  state. The only gap is the real browser engine: real CSS layout, real
  Chart.js canvas pixels and real Firefox behaviour.

This spec makes the automated suite the agent's test loop and moves
real-browser verification **into the repository** as a scripted Playwright
suite run by Bun (`bun run e2e`) that:

- starts its own server on an ephemeral loopback port with a fresh **in-memory**
  database per scenario — the user does not need to run `dev`;
- runs headless Firefox (default) or Chromium, one fresh browser context per
  scenario, and asserts DOM state, real canvas pixels, downloads, console/page
  errors and the same-origin/no-external-request rule;
- writes failure screenshots and a JSON/Markdown summary under
  `tmp/e2e-results/<runId>/`, and prints only one line per scenario plus
  failure messages (no snapshots, no page HTML);
- never touches `buujai.sqlite` and never prints secrets/plaintext into its
  text output.

The Playwright MCP is removed from `opencode.jsonc` (user action: agents may
not edit that file). Agents do not use any interactive browser tool.

## Goals

- Define the test layers (`bun test`, `bun run e2e`, `bun run bench`,
  `[browser-manual]`) and the decision rule for which tier a criterion gets.
- Add the verification tier **`[e2e]`**: automated real-browser acceptance
  checks run by `bun run e2e`; keep `[browser-manual]` for genuinely human
  judgement (subjective visual polish, accessibility tooling).
- Separate databases by command and make accidental use of the real database
  by agents/tests impossible by convention and default:
  - `start` → `buujai.sqlite` (the user's real data),
  - `dev` → `tmp/dev.sqlite` (disposable, reset by deleting the file),
  - `bun test` / `bun run e2e` / `bun run bench` → in-memory SQLite only.
- Add a minimal project-local Playwright suite (`playwright` devDependency,
  no `@playwright/test` runner) mirroring the `013` bench-runner layout and
  artifact conventions.
- Define token-efficient agent behaviour: scoped test runs, failure-first
  reading, artifacts as files, no interactive browser loops.
- Update `AGENTS.md`, `docs/requirements/_TEMPLATE.md` and the two agent prompt
  files to match.

## Non-goals

- No change to application UI, routes, DOM ids, API, crypto, records, storage,
  or migrations.
- No replacement or duplication of the happy-dom `tests/browser/*.ui.test.js`
  suite. `[browser]` remains the default UI tier and runs under `bun test`.
- No CI pipeline definition (the e2e runner is CI-friendly — exit codes and
  artifacts — but wiring CI is out of scope).
- No `@playwright/test` runner, HTML report, trace viewer or Playwright
  component testing.
- No change to `bench` profiles, budgets or scenarios (`013`).
- No multi-user/remote test environment.

## Testing layers & decision rules

| Layer | Command | Runs | Tiers it proves |
| ----- | ------- | ---- | --------------- |
| Unit + route + happy-dom UI | `bun test` (scoped: `bun test <file>`) | In-process; real handler + in-memory SQLite + happy-dom; no socket, no browser | `[unit]`, `[api]`, `[browser]` |
| Real-browser e2e | `bun run e2e` (scoped: `-- --only=<id>`) | Project-local Playwright; own Bun server + in-memory DB per scenario | `[e2e]` |
| Performance benchmarks | `bun run bench` | Real client modules + handler + in-memory SQLite | `[bench]` |
| Human check | — | User in a real browser | `[browser-manual]` |

Decision rules for spec authors:

1. If behaviour is observable in the DOM/state/network log, it is `[browser]`
   and **must** have a `tests/browser/*.ui.test.js` test. Do not use `[e2e]` to
   avoid writing happy-dom coverage.
2. `[e2e]` is only for checks a happy-dom test cannot make: real CSS/layout,
   real chart canvas pixels, real browser download behaviour, real WebCrypto
   + vault unlock in a browser page, real console/page errors and
   no-external-request enforcement. Use it sparingly — one scenario can cover
   several related criteria.
3. `[browser-manual]` is only for human judgement (aesthetic polish, real
   screen-reader/keyboard inspection). Provide a short checklist.
4. Every `[e2e]` criterion names the scenario id from `tests/e2e/scenarios/`.

## Database selection & safety

- `src/server/db/index.js` default stays `buujai.sqlite` (`BUUJAI_DB` env
  override). `openDatabase(path)` must create the parent directory for
  non-`:memory:` paths (`mkdirSync(dirname, { recursive: true })`) so
  `tmp/dev.sqlite` works on a fresh clone.
- `package.json` scripts:
  - `"start": "bun src/server/index.js"` — the user's real database; the only
    command that should touch `buujai.sqlite`.
  - `"dev": "BUUJAI_DB=tmp/dev.sqlite bun src/server/index.js"` — disposable
    manual dev database under git-ignored `tmp/`; reset by deleting the file.
  - `"dev:reset": "rm -f tmp/dev.sqlite"`.
  - `"test": "bun test"`, `"test:browser": "bun test tests/browser"`,
    `"bench": "bun tests/bench/run.bench.js"` unchanged.
  - `"e2e": "PLAYWRIGHT_BROWSERS_PATH=tmp/pw-browsers bun tests/e2e/run.e2e.js"`.
  - `"e2e:install": "PLAYWRIGHT_BROWSERS_PATH=tmp/pw-browsers bunx playwright install firefox"`.
  (POSIX shell syntax is acceptable; Linux is the target platform.)
- `src/server/index.js` logs the listening URL and, on startup, the database
  target (`:memory:` or the file path). The DB path is not sensitive; no other
  server env/secret is logged.
- `bun test`, `bun run bench` and `bun run e2e` use only
  `openDatabase(':memory:')` (or an OS temp dir for isolated unit tests).
  They must never reference `buujai.sqlite` — no test file, fixture, bench or
  e2e runner may open that file, and no agent command may run the app with the
  default DB for testing. If a manual check is needed, use `bun run dev` on
  `tmp/dev.sqlite` (optionally `PORT=3100`).
- Agents do **not** require the user to start a server: `bun test`, `bun run
  e2e` and `bun run bench` are self-contained.

## Playwright dependency

- One new **devDependency**: `playwright` (the library, not `@playwright/test`).
  Justification: `[e2e]` requires driving a real browser; it is test-only, not
  shipped to the browser, and a single library under Bun needs no second test
  runner. Assertions use `node:assert/strict` plus a small polling helper.
- Browser binaries: `bun run e2e:install` installs **Firefox** into
  `tmp/pw-browsers/` (`PLAYWRIGHT_BROWSERS_PATH`), keeping ~90 MB of browser
  data inside the git-ignored workspace instead of the user's home cache, so
  agents can run without reaching outside the workspace. Chromium is optional
  (`PLAYWRIGHT_BROWSERS_PATH=tmp/pw-browsers bunx playwright install chromium`
  then `bun run e2e -- --browser=chromium`).
- The runner sets `process.env.PLAYWRIGHT_BROWSERS_PATH` to
  `<repo>/tmp/pw-browsers` when it is unset **before** loading `playwright`, so
  `bun tests/e2e/run.e2e.js` behaves like the script.
- If launching the browser fails with a missing-executable error, the runner
  prints an actionable message (`Run: bun run e2e:install`) and exits `2` —
  no stack trace, no silent skip.

## E2E harness design

```
tests/e2e/
├── run.e2e.js            # CLI entry (bun run e2e)
├── lib/
│   ├── args.js           # pure CLI parsing (unit-testable)
│   ├── server.js         # startAppServer(): in-memory DB + handler + Bun.serve(port 0)
│   ├── seed.js           # seed user/session/vault/records using existing test helpers
│   ├── browser.js        # launch browser, context/page factory, listeners
│   ├── artifacts.js      # run dir, summary.json/md, screenshots
│   └── poll.js           # waitFor(predicate, description, opts)
└── scenarios/
    ├── layout-shell.e2e.js
    ├── auth-setup-recovery-kit.e2e.js
    ├── auth-login.e2e.js
    ├── csv-import.e2e.js
    └── reports-charts.e2e.js
```

Files are named `*.e2e.js` so `bun test` does not collect them (same pattern as
`*.bench.js`). Runner-level helpers that should be unit-tested live in
`tests/e2eHarness.test.js` in the normal suite.

### Scenario contract

Each file in `tests/e2e/scenarios/` exports one default object:

```js
export default {
  /** @type {string} unique, kebab-case */
  id: 'reports-charts',
  /** @type {string} one-line human title */
  title: 'Reports render real Chart.js canvases',
  /** @param {E2eContext} ctx */
  async run(ctx) { /* ... */ },
};
```

`ctx` provides:

- `state`: `{ db, baseURL, page, context, browser, runDir }`.
- `seedSession(opts)` — `{ auth?: boolean = true, trustedDevice?: boolean = true,
  password?: string = FIXTURE_PASSWORD, email?: string = 'test@example.com' }`:
  - creates the user with a **real password hash** (`hashPassword` from
    `src/server/services/auth.js`) and a real session (`seedAuth` from
    `tests/helpers/auth.js`);
  - ensures the fixture v3 vault via `ensureFixtureVault`
    (`tests/browser/crypto-fixtures.js`), which uses the real client crypto
    modules with `FIXED_SECRET_KEY`;
  - when `auth`: adds the session cookie to the browser context for `baseURL`
    (`httpOnly: true`, `sameSite: 'Lax'`);
  - when `trustedDevice`: registers an init script that writes
    `fixture.trustedDevice` JSON to `localStorage` under
    `clientCrypto.TRUSTED_DEVICE_STORAGE_KEY` before page scripts run;
  - returns `{ auth, fixture }` for scenarios that need identifiers.
- `seed` helpers: the plain-database forms of `seedTag`, `seedRule`,
  `seedTransaction`, `assignTag`, `seedRecord` are re-exported from
  `tests/browser/fixtures.js` (they accept a `db` target directly — no
  happy-dom env is created).
- `open(hash = '')` — `page.goto(baseURL + '/' + hash)` (e.g. `ctx.open('#/import')`)
  and waits for the document to be ready.
- `waitFor(target, description, { timeout = 5000, interval = 50 })` — accepts a
  locator (waits for visible) or a predicate evaluated in the page; throws an
  assertion error including the description on timeout.
- `screenshot(name)` — saves `tmp/e2e-results/<runId>/screens/<scenario-id>-<name>.png`;
  returns the absolute path. Never reads the image into output.
- `captureDownload(action)` — runs `action()` expecting one download and returns
  `{ suggestedFilename, path }`. For the recovery kit, read the file with
  `Bun.file(path).text()` inside the scenario only for the assertions; never
  log or write its contents into artifacts.
- `allowStatus(method, pathPattern, status)` — marks an expected non-2xx API
  response (e.g. `('POST', '/api/session/login', 401)`).
- `allowConsole(pattern)` — allow a specific expected `console.error` text
  (should be unused in the initial suite).
- `assert` — `node:assert/strict`.

### Runner behaviour

CLI (`tests/e2e/run.e2e.js`):

- Flags: `--only=<id[,id...]>`, `--browser=firefox|chromium` (default
  `firefox`), `--headed`, `--list`, `--timeout=<ms>` (default `30000`),
  `--no-artifacts` (skips screenshots for a fast local loop; summary still
  written). Unknown flag, unknown `--only` id, unknown browser → error on
  stderr and exit `2` **without launching a browser**. `--list` prints
  `<id> — <title>` lines and exits `0`.
- Discovery: sorted `tests/e2e/scenarios/*.e2e.js`; duplicate ids → exit `2`.
- Per scenario (isolated, in order):
  1. `startAppServer()`: `openDatabase(':memory:')`,
     `createFetchHandler(db)`, `Bun.serve({ hostname: '127.0.0.1', port: 0,
     fetch })`; `baseURL = 'http://localhost:' + server.port` (loopback stays
     `127.0.0.1`; `localhost` is used as the URL/RP ID so Chromium WebAuthn
     accepts passkey ceremonies, `023`).
  2. Fresh `browser.newContext({ viewport: { width: 1280, height: 800 },
     locale: 'en-US', timezoneId: 'UTC', colorScheme: 'light' })` and new page.
  3. Attach listeners:
     - `pageerror` → always fails the scenario with the error text.
     - `console` `error` → fails unless the text starts with
       `Failed to load resource` (network failures are judged precisely by the
       response rule) or matches an `allowConsole` pattern.
     - `request` → every URL must have origin `baseURL`; `blob:`, `data:` and
       `about:` are allowed (downloads). Any other `http(s)` origin fails the
       scenario (enforces offline/no-CDN).
     - `response` → any same-origin `/api/*` response with status `>= 400`
       fails unless allowed via `allowStatus`; any static (non-`/api`) response
       `>= 400` always fails; any `/api/*` `>= 500` always fails.
  4. Run `scenario.run(ctx)` under `--timeout`; then run the post-checks
     (no page errors, no unexpected console errors, no external requests, no
     unexpected failed responses, no pending allowed-status entries unused? —
     unused `allowStatus` entries are allowed).
  5. On failure/timeout: save `<id>-failure.png` (unless `--no-artifacts`),
     record message.
  6. Always close the context and the server; invalidate `localStorage`/cookies
     with the context (fresh context per scenario guarantees isolation).
- Browser launched once per run after arg/install validation; closed in
  `finally`.
- Artifacts: `tmp/e2e-results/<runId>/` where `<runId>` is
  `YYYYMMDDTHHMMSSZ` (UTC) — same convention as bench. Also update
  `tmp/e2e-results/latest` pointer file containing the latest runId.
  - `summary.json`: `{ runId, browser, startedAt, finishedAt, total, passed,
    failed, scenarios: [{ id, title, status: 'pass'|'fail', durationMs,
    error?: string, screenshot?: string /* repo-relative path */,
    allowedStatuses?: number }] }`.
  - `summary.md`: a small table of id/status/duration and failure messages.
  - **Zero-knowledge/secret rule for artifacts:** `summary.json`,
    `summary.md`, stdout and stderr must never contain the Secret Key,
    password, session token/cookie, vault envelope/ciphertext, seeded
    transaction titles or the recovery-kit file contents. Failure messages use
    assertion descriptions and selectors, not page content. Screenshots are
    local PNGs under `tmp/` referenced by path only — never base64-embedded in
    summaries or output.
- Output: one line per scenario (`PASS <id> (<ms> ms)` /
  `FAIL <id>: <message>`) and a final `N passed, M failed` line plus the
  summary path. Exit `0` all pass, `1` any scenario failure, `2` usage/install
  error.
- `tests/e2eHarness.test.js` (normal `bun test`) covers arg parsing, the
  in-memory server start/close, scenario discovery/collision, and the
  no-secrets/no-real-DB invariants of artifacts and summarisation by invoking
  the pure/exported helpers directly (no browser).

### Seeding & auth notes

- Login flow (`auth-login`): the fixture vault uses
  `FIXTURE_PASSWORD = 'password123'` and `FIXED_SECRET_KEY`, formatted for the
  login form with `clientCrypto.formatSecretKey` (`8-8-8-8` hex groups). The
  login form shows `#login-email`, `#login-password`, `#login-secret-key`,
  `#login-remember-device`, `#login-submit`.
- Setup flow (`auth-setup-recovery-kit`): empty DB → `#/setup` with
  `#setup-email`, `#setup-password`, `#setup-password-confirm` and
  `#setup-submit`; then `#recovery-kit-modal` with `#recovery-kit-secret`
  (32 hex chars formatted `8-8-8-8`), `#recovery-kit-download` (real browser
  download; filename constant from `components/recovery-kit.js`),
  `#recovery-kit-confirm` disabled until the download is clicked, and
  `#recovery-kit-remember` checked by default.
- Authenticated scenarios (import, reports, layout) call `seedSession()`, then
  `ctx.open('<hash>')`. Trusted-device unlock happens through the real client
  crypto on load; if it did not, the view would redirect to `#/login` and the
  scenario's selector wait fails.
- The server must not require `BUUJAI_DB`; in-memory DB uses the same
  migrations and handlers as the app.

## Initial scenarios

Concrete selectors below are the existing DOM test contract; scenarios use
Playwright locators (`page.locator('#id')`, `getByRole` where practical).

1. **`layout-shell`** — authenticated, seeded data (a few transactions so the
   reports view is populated).
   - `seedSession()`, `ctx.open('#/reports/2026')`.
   - Wait for `#app-nav` and `#app`; assert app shell classes
     (`#app-shell` is not `app-shell--auth`), `#app-nav` has a bounding box
     with width > 100 px and is visible, `#app-topbar` has non-zero height.
   - Assert real CSS loaded: `getComputedStyle(document.documentElement)
     .getPropertyValue('--buu-accent').trim()` equals `#f26422`, and
     `getComputedStyle(document.body).backgroundColor` is not transparent
     / is the token-derived background (`var(--buu-bg)` → `rgb(...)`).
   - Assert no horizontal overflow at 1280×800:
     `document.documentElement.scrollWidth <= window.innerWidth`.
   - Assert RouterJS/Handlebars loaded from local vendor (no external request
     — enforced by runner) and `#report-context` is present.
   - Save a screenshot `shell`. (Human can review it as a visual check.)
2. **`auth-setup-recovery-kit`** — fresh empty DB, no session.
   - `ctx.open('')`; app shows setup (`#setup-form`; hash `#/setup`).
   - Fill email `owner@example.com`, password `password123`, confirm; click
     `#setup-submit`.
   - Assert `#recovery-kit-modal` visible; `#recovery-kit-secret` text matches
     `/^[0-9a-f]{8}-[0-9a-f]{8}-[0-9a-f]{8}-[0-9a-f]{8}$/`;
     `#recovery-kit-confirm` is disabled.
   - Click `#recovery-kit-download` inside `ctx.captureDownload`; assert one
     download occurs, its filename matches the recovery-kit filename and its
     text contains the displayed Secret Key and `owner@example.com` (assert in
     memory; do not write contents anywhere).
   - Assert `#recovery-kit-confirm` is now enabled; click it; wait for
     `#app-nav`; assert hash is an authenticated route and the setup/login UI
     is gone.
   - Assert no server request body contained plaintext email-transaction data
     is out of scope here (covered by server tests); the e2e run only checks
     no console/page errors and same-origin requests.
3. **`auth-login`** — seeded user (real password hash) + fixture vault, fresh
   context (no trusted device, no cookie).
   - `seedSession({ auth: false, trustedDevice: false })` then
     `ctx.open('')`; wait for `#login-form`; assert `#login-secret-key` is
     visible and `#app-nav` has no nav links.
   - Wrong password: fill email + wrong password + formatted Secret Key, click
     `#login-submit`; `allowStatus('POST', '/api/session/login', 401)`; wait
     for `#auth-error`; assert still on login form (no `#app-nav` links).
   - Correct password: replace password with `password123`, submit; wait for
     `#app-nav` (trusted-device/unlock completes) and assert an authenticated
     view rendered (e.g. `#report-context` or app-nav links visible) and that
     `GET /api/records` returned `200` (runner records responses; expose
     `ctx.responses` for assertions).
4. **`csv-import`** — authenticated with trusted device, empty transaction set
   except none.
   - `seedSession()`, `ctx.open('#/import')`; wait for `#file-input`.
   - `page.setInputFiles('#file-input', { name: 'statement.csv', mimeType:
     'text/csv', buffer: Buffer.from(CSV) })` where CSV has a preamble row
     before the header (to exercise automatic header detection), columns
     `Date,Description,Amount`, 3 rows in 2026-03.
   - Wait for map step (`#opt-delimiter`, `#opt-header-row`); assert detected
     defaults; the preview auto-renders after the upload (there is no separate
     next button — same flow as `import.ui.test.js`), so wait for
     `#commit-button:not([disabled])`.
   - Click `#commit-button`; wait for `#start-over` (result step); assert a
     success message and imported count 3 are visible.
   - Navigate `#/transactions` (or click the nav link); wait for a table row
     containing the first CSV title; assert all 3 titles appear (or paginated
     first page). At least one row edit action button is present
     (`transaction-actions` contract).
5. **`reports-charts`** — authenticated, seeded transactions across two months
   and a tag assigned to at least one transaction.
   - Seed via `seedSession()` + `seedTag` + `seedTransaction` x3 +
     `assignTag` using `fixture`.
   - `ctx.open('#/reports/2026')`: wait for `#monthly-bar` and `#tag-doughnut`;
     wait until each canvas has `width > 0 && height > 0` and its 2D context
     `getImageData` contains more than 100 pixels with alpha > 0 (poll via
     `waitFor`; the chart animations finish within the timeout). Assert the
     canvas is not blank.
   - Open `#/reports/2026/03`: wait for `#daily-line` and `#tag-doughnut`;
     same non-blank pixel assertion for `#daily-line`; assert `#tag-total` has
     a currency-formatted total matching the seeded March sum (string from the
     app's own formatter contract: non-empty and contains the integer part).
   - Save screenshots `yearly` and `monthly`.

(Human visual review remains `[browser-manual]`: run
`bun run e2e -- --headed` and/or inspect the saved screenshots under
`tmp/e2e-results/latest/`.)

## Agent workflow & token discipline

This becomes the `AGENTS.md` §Agent testing workflow:

1. **Inner loop:** run the narrowest test file first, e.g.
   `bun test tests/browser/import.ui.test.js` or
   `bun test tests/import.unit.test.js`. Read the failing assertion output, fix,
   re-run. Do not run the whole suite after every edit; run `bun test` once
   before handoff.
2. **Real-browser check:** when a change touches CSS/layout, Chart.js,
   downloads, or a `[e2e]` criterion, run `bun run e2e -- --only=<id>` (or the
   relevant scenario ids) before handoff; full `bun run e2e` when the spec has
   `[e2e]` criteria. If the browser is missing, run `bun run e2e:install` once.
3. **Benchmarks are opt-in, never routine.** `bun run bench` is slow and is
   not part of the per-change loop or of `bun test`. Run it only when the spec
   has `[bench]` criteria, when the change touches a benchmarked path (crypto
   encode/decode, `encrypted-store` load/write/validation indexes, records REST
   routes/SQLite queries, pure transaction/report/tag/scrub engines, or the
   bench profiles/generator/scenarios/budgets), or when the user asks. Prefer
   scoped runs (`--profile=smoke`, `--only=<ids>`); full runs only for
   `[bench]` gates or an architect-requested baseline/comparison, and report in
   the handoff whether bench was run and why.
4. **No interactive browser.** Agents do not use a Playwright MCP or click
   around manually. If an exploratory UI flow is needed, encode it as a
   scenario in `tests/e2e/scenarios/` (or a happy-dom test when possible) and
   run it scripted; the script becomes the durable artifact.
5. **Do not spend tokens on snapshots/screenshots.** Never paste images or
   full DOM dumps into the conversation; rely on assertion messages, and only
   inspect a saved artifact file when a scenario failure is otherwise
   unexplained. `tmp/e2e-results` and `tmp/pw-browsers` are git-ignored.
6. **Never point anything at the real database.** Do not run `bun run start`
   or the bare `bun src/server/index.js` during testing, and never pass
   `BUUJAI_DB=buujai.sqlite`. Manual server checks use `bun run dev`
   (`tmp/dev.sqlite`); automated checks use in-memory databases.
7. **Zero-knowledge artifacts:** summaries, logs and error messages contain no
   Secret Key, password, token, cookie, ciphertext or plaintext seeded data.
8. **If the browser cannot run** (Playwright/browser not installed and install
   not possible in the environment): report `[e2e]` criteria as unverified,
   state the exact command for the user (`bun run e2e:install && bun run e2e`),
   and continue to report `browser-manual` items — never claim they passed.

## Changes to AGENTS.md (applied by this spec)

- Tech stack / test-only tooling: dev dependencies are `happy-dom`
  (`tests/browser` harness) and `playwright` (project-local `[e2e]` suite,
  test-only, never shipped; see `015`).
- Repository layout: add `tests/e2e/` (`run.e2e.js`, `lib/`, `scenarios/*.e2e.js`)
  and note ephemeral `tmp/e2e-results/` and `tmp/pw-browsers/`.
- Commands: `bun run dev` uses `tmp/dev.sqlite`; `bun run start` uses
  `buujai.sqlite`; add `bun run e2e`, `bun run e2e -- --only=<id>`,
  `bun run e2e:install`, `bun run dev:reset`.
- Browser acceptance testing: add the `[e2e]` tier, the project-local
  Playwright suite, isolation/no-real-DB invariant, artifacts/secret rules, and
  the agent workflow above (including the rule that `bun run bench` is opt-in
  and not run for routine changes). State that happy-dom remains the primary UI
  tier.
- Remove the assumption that "the dev environment has no real browser" for
  `[e2e]` (real Firefox is available via the project-local suite); keep it for
  `[browser-manual]` human checks.

## Changes outside `docs/` and `AGENTS.md` (not editable by agents)

- **User action (cannot be done by agents — `opencode.jsonc` is protected):**
  remove the `mcp.servers.playwright` block from `opencode.jsonc` (and the
  `mcp` wrapper if empty). No MCP browser stays configured.
- **Developer task:** `bun add -d playwright` (requires user approval per the
  developer's `bun add` ask rule; `bun.lock` updated).
- **Agent prompt files** (`.opencode/agents/javascript-developer.md`,
  `.opencode/agents/javascript-architect.md`): update the verification tiers
  to include `[e2e]` and replace "the environment has no real browser" with the
  `bun test` + `bun run e2e` workflow from this spec. (Architect applies these
  with user approval.)

## Acceptance criteria

- [ ] `[unit]` `openDatabase('tmp/x/y.sqlite')` creates the missing parent
      directory and opens the file; `openDatabase(':memory:')` still works;
      tests clean up their temp files.
- [ ] `[unit]` `tests/e2eHarness.test.js` covers `lib/args.js`: defaults
      (`browser=firefox`, headless, `timeout=30000`, `only=null`,
      `noArtifacts=false`), `--only=a,b`, `--browser=chromium`, `--headed`,
      `--list`, `--timeout=5000`, `--no-artifacts`, and that invalid values
      return a usage error (exit 2) for unknown flag/browser/timeout/id.
- [ ] `[unit]` `tests/e2eHarness.test.js` covers the in-memory server helper:
      starting it listens on `127.0.0.1` with port > 0, `GET /api/session`
      returns `200` JSON with `{ data }`, `close()` releases the port, and
      repeated starts get fresh databases (no shared state). It asserts no
      file named `buujai.sqlite` is created or modified by the helper (compare
      mtime/existence around the call).
- [ ] `[unit]` `tests/e2eHarness.test.js` covers artifact summarisation: a
      synthetic run with seeded plaintext markers (`'TEST-MARKER-TITLE'`),
      `FIXED_SECRET_KEY`, `FIXTURE_PASSWORD`, and a session token produces
      `summary.json`/`summary.md` and a console summary line that contain none
      of those strings, no ciphertext/base64 envelope, and only repo-relative
      screenshot paths.
- [ ] `[unit]` scenario discovery finds the five initial scenario ids sorted,
      rejects duplicate ids with a usage error, and `--list` needs no browser
      (no launch attempt).
- [ ] `[api]` no server route/response changes; existing `tests/*.route.test.js`
      suite is unchanged and green.
- [ ] `[browser]` no changes to existing happy-dom tests; `bun test` (all
      suites) passes.
- [ ] `[e2e]` `bun run e2e` starts its own loopback server with an in-memory
      DB, needs no running `dev` server, launches Firefox headless from
      `tmp/pw-browsers` (after `bun run e2e:install`), and all five scenarios
      pass with exit code 0.
- [ ] `[e2e]` In `layout-shell`: `#app-nav` visible with width > 100 px,
      `--buu-accent` computed value is `#f26422`, `document.documentElement
      .scrollWidth <= window.innerWidth` at 1280×800, `#report-context` is
      present, and no external-origin request or console/page error occurs.
- [ ] `[e2e]` In `auth-setup-recovery-kit`: setup form → recovery kit modal
      shows a `8-8-8-8` hex Secret Key; `#recovery-kit-confirm` is disabled
      before the download and enabled after a real browser download whose file
      contains the same Secret Key and the account email; confirming lands on
      the authenticated shell with `#app-nav` and no console/page errors.
- [ ] `[e2e]` In `auth-login`: without a cookie or trusted device the login
      form is shown with `#login-secret-key`; wrong password yields
      `#auth-error` and stays on the login form; the correct password + secret
      key unlocks and renders an authenticated view with a `200`
      `GET /api/records` response.
- [ ] `[e2e]` In `csv-import`: choosing a CSV file through `#file-input`
      renders the map step; committing the import shows the result step with
      `#start-over`, and the transactions view lists the imported titles.
- [ ] `[e2e]` In `reports-charts`: `#monthly-bar` and `#tag-doughnut` on
      `#/reports/2026` and `#daily-line` + `#tag-doughnut` on
      `#/reports/2026/03` are rendered with non-zero size and more than 100
      non-transparent canvas pixels each; `#tag-total` shows a non-empty
      total; no console/page errors or external requests occur.
- [ ] `[e2e]` A deliberately failing scenario (temporary fixture in the test,
      or an injected flag/invalid expectation in a unit-tested path) produces
      exit code 1, writes `summary.json` with `status: "fail"` and a failure
      message, and (unless `--no-artifacts`) writes a failure PNG under
      `tmp/e2e-results/<runId>/`.
- [ ] `[e2e]` Passing runs write `summary.json`, `summary.md` and
      `latest` pointing at the runId under `tmp/e2e-results/`; a second run
      creates a new `runId` directory and updates `latest`.
- [ ] `[e2e]` Running `--only=does-not-exist` exits 2 and prints the valid ids
      without launching a browser; running `--browser=chromium` when only
      Firefox is installed exits 2 with the `bun run e2e:install` hint (or runs
      Chromium if installed).
- [ ] `[browser-manual]` Run `bun run e2e -- --headed --only=layout-shell` and
      confirm the app shell, sidebar, topbar and report layout look correct;
      open the screenshots in `tmp/e2e-results/<runId>/screens/` for the runId
      named in `tmp/e2e-results/latest` and confirm they match
      `docs/style-guide.md` (spacing, accent colour, card/table layout).
- [ ] `[browser-manual]` `bun run dev` starts the app on
      `http://localhost:3000` backed by `tmp/dev.sqlite` (not
      `buujai.sqlite`), and `bun run start` is unchanged and uses
      `buujai.sqlite`; `bun run dev:reset` removes the disposable DB after
      stopping the server.

## Task breakdown

1. **Package & scripts (developer):** add `playwright` devDependency
   (`bun add -d playwright`); update `package.json` scripts (`dev`, `start`,
   `dev:reset`, `e2e`, `e2e:install`) per §Database selection; `bun.lock`
   updated. (Requires user approval for `bun add`.)
2. **DB helper (developer):** make `openDatabase(path)` create the parent
   directory for file DBs; startup log of the DB target in `src/server/index.js`
   (`db: :memory:|<path>`); unit test for parent-directory creation.
3. **E2E lib (developer):** `tests/e2e/lib/{args,server,seed,browser,artifacts,poll}.js`
   per §E2E harness design; expose pure functions for unit testing. Set
   `PLAYWRIGHT_BROWSERS_PATH` default to `tmp/pw-browsers` before importing
   `playwright`.
4. **E2E runner (developer):** `tests/e2e/run.e2e.js` CLI, discovery, per-scenario
   isolation, listeners/assertions, timeouts, screenshots, summaries, exit
   codes, missing-browser hint.
5. **Scenarios (developer):** the five scenarios in §Initial scenarios with the
   specified selectors (reuse existing wizard/report ids; do not rename DOM
   ids or templates to make tests easier).
6. **Harness unit tests (developer):** `tests/e2eHarness.test.js` covering
   args, in-memory server, discovery/`--list`, and artifact no-secrets/no-real-DB
   invariants.
7. **Run & verify (developer):** `bun run e2e:install`; `bun run e2e`;
   `bun test`; record the summary path in the handoff report. If Firefox
   cannot be installed in the environment, report the exact pending commands
   and do not claim `[e2e]` passed.
8. **Housekeeping (user):** remove the Playwright MCP block from
   `opencode.jsonc`; approve the agent prompt updates (`.opencode/agents/*.md`)
   and the new devDependency; optionally add `tmp/e2e-results/` and
   `tmp/pw-browsers/` remains covered by the existing `tmp/` git-ignore entry.

## Open questions

- None blocking. Optional future: add a Chromium e2e run in CI; add a
  `--seed=<n>` failure-injection flag for runner self-tests if the temporary
  failing-scenario test proves awkward.
