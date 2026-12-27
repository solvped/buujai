# 031 — App screenshots (`bun run shot`)

> Status: ready
> Owner: javascript-architect
> Depends on: `015-agent-testing-workflow.md` (Playwright e2e harness,
> `tests/e2e/lib/*` reuse, browser install via `bun run e2e:install`, artifact
> sanitization and in-memory DB rule), `025-readme.md` (README — its no-images
> non-goal is revised here), `010-zero-knowledge-encryption.md` (artifacts must
> never leak secrets/real data), `017`/`029` (theme storage key, trusted-device
> v2 + remembered-account hint used by the seed helper).
> Related: `AGENTS.md` (updated: layout, `## App screenshots (031)`, commands,
> agent testing workflow, playwright justification), `.opencode/agents/*.md`.
>
> This spec adds **no product behaviour**, **no API change**, **no schema or
> storage change**, **no UI change** and **no dependency**. It adds a dev-only
> screenshot CLI (`bun run shot`), a deterministic demo dataset, six README
> scenes, six committed PNGs under `docs/screenshots/`, and updates the README
> and its guard test.

## Summary & motivation

We need to **look at the rendered app**: (a) to investigate visual/UX issues —
for example, when a report year has no income transactions the monthly Income
tab card looks odd — and (b) to show the app in the README. Today the only
browser automation is the e2e suite: scenarios assert state and only save a
screenshot on failure, there is no way to capture an arbitrary route or an
interactive state, and the README has no images (`025` explicitly excluded
them).

Add a small project-local CLI `bun run shot` that reuses the `015` harness
principles — its own loopback server, a fresh **in-memory** SQLite database,
the real client crypto fixture, a seeded demo account, headless Playwright from
`tmp/pw-browsers/` — and writes PNG screenshots by path only:

- **Ad-hoc capture:** `bun run shot -- --route='#/reports/2026'` with demo data
  (or `--seed=empty`), optional `--wait-for=<selector>`.
- **Scripted capture:** `--script=<file.js>` runs a small step module (same ctx
  shape as an e2e scenario) to seed a specific dataset, click/type, and take
  one or more screenshots — e.g. seed expenses only and capture the reports
  view with no income.
- **README scenes:** six named scenes rendered deterministically into
  `docs/screenshots/` and embedded in `README.md`.

It never opens `buujai.sqlite`, never reads `BUUJAI_DB`, never prints HTML,
DOM snapshots or base64, and never fails a capture because the page logged an
error — seeing a broken page is the point of investigation. Captured errors are
printed as sanitized `observed:` lines.

## Goals

- A single command, `bun run shot`, for ad-hoc route captures, scripted
  captures and the named README scenes.
- Deterministic, **uniform** README images: fixed demo dataset
  (`DEMO_YEAR = 2026`), light theme, viewport-only `1280x1200` captures for all
  six scenes (so the README grid has equal cell sizes), `en-US`/UTC, reduced
  motion, fixed browser default (headless Firefox). Route/script ad-hoc
  captures still default to `1280x800`.
- First-class investigation workflow: output under git-ignored `tmp/shots/`,
  one printed path per screenshot, optional non-fatal observed page/console/API
  problems.
- Shared deterministic fictional demo dataset (`--seed=demo`) and an empty
  account seed (`--seed=empty`) for empty states.
- README embeds exactly six local PNGs from `docs/screenshots/` and documents
  how to regenerate them; `025` and `tests/readme.test.js` are updated
  accordingly.
- Zero knowledge preserved: in-memory DB only, fictional demo data only,
  sanitized text output, file paths only (never embedded image data).
- No new dependency; reuse `playwright` (already a devDependency) and
  `tests/e2e/lib/*` helpers.

## Non-goals

- No replacement for `bun test` or `bun run e2e`; screenshots are not a test
  tier and never gate on assertions, invariants, console errors or API status.
- No interactive browser session, no Playwright MCP, no live clicking against
  `bun run start`/`bun run dev`, no `--db=<file>` option (in-memory only).
- No video/GIF capture, tracing, HAR, accessibility tree dumps, DOM snapshots
  or visual-regression diffing / baseline comparison.
- No remote/CDN images, badges or screenshots hosted outside the repo; no
  external requests at capture time (same same-origin rule as `015`).
- No change to e2e runner behaviour, scenario contract, artifacts or
  `bun run e2e` flags.
- No changes to CI/deploy workflows, Dockerfile, `.dockerignore`, or the
  server/API/UI.
- No committed `.csv` fixture files (`.gitignore` ignores `*.csv`); the import
  scene embeds its CSV text as a JS string constant.

## User stories & flows

- As an agent investigating a visual issue, I want to render an arbitrary route
  with deterministic data and look at the PNG, so I can see what the user sees
  without touching the real database.
- As an agent investigating a data-dependent state (e.g. a report year with
  expenses but no income), I want a short script that seeds exact records,
  navigates, clicks and captures, so I can reproduce and inspect it.
- As a user, I want the README to show what Buujai looks like, produced from
  fictional demo data, so I can judge the app at a glance.
- As a maintainer, I want to regenerate all README images with one command and
  have a guard test prove the referenced files exist and are valid PNGs.

**Flow — ad-hoc route capture**

1. `bun run shot -- --route='#/reports/2026'` (defaults: firefox, headless,
   `--seed=demo`, light, `1280x800`, output `tmp/shots/reports-2026.png`).
2. The CLI starts a loopback server with a fresh `:memory:` SQLite DB, seeds
   the fixture account/session + trusted device (and demo data), opens a fresh
   Playwright context, navigates to `/#/reports/2026`, waits for the app to
   settle, screenshots.
3. It prints `shot #/reports/2026 -> tmp/shots/reports-2026.png (firefox, light, 1280x800)`
   and a final count line. Exit `0`.

**Flow — scripted capture**

1. Write e.g. `tmp/shots/income-card.shot.js`:
   ```js
   export default {
     id: 'income-card',
     async run(ctx) {
       await ctx.seedTransaction(ctx.state.db, {
         occurredOn: '2026-02-10',
         title: 'Rent payment',
         amountMinor: -120000,
       });
       await ctx.open('#/reports/2026');
       await ctx.waitFor(ctx.page.locator('#report-context'), 'yearly report');
       await ctx.screenshot('yearly');
       await ctx.page.click('#report-month'); // or any stable DOM action
       await ctx.screenshot('after-month-click');
     },
   };
   ```
2. `bun run shot -- --script=tmp/shots/income-card.shot.js --seed=empty`
   writes `tmp/shots/income-card-yearly.png` and
   `tmp/shots/income-card-after-month-click.png`.
3. The agent reads the PNG file by path with its image-capable file-read tool.

**Flow — regenerate README images**

1. `bun run e2e:install` once (browsers into `tmp/pw-browsers/`).
2. `bun run shot -- --scene=all` writes `docs/screenshots/login.png`,
   `yearly-report.png`, `monthly-report.png`, `import-mapping.png`,
   `tagging-rules.png`.
3. Commit the updated PNGs (binary files) with the README if anything changed;
   `bun test tests/readme.test.js` verifies README references match the files.

## Files & layout

```
tests/screens/
├── run.shot.js                 # CLI entry (`bun run shot`), exports main(argv, opts)
├── lib/
│   ├── args.js                 # pure flag parsing + scene-id validation (unit-tested)
│   ├── paths.js                # output path / route-slug computation (unit-tested)
│   ├── demo-data.js            # DEMO_YEAR + deterministic demo dataset seeder (unit-tested)
│   ├── capture.js              # server/browser/context/seed/ctx/observer helpers
│   └── scenes.js               # scene discovery (scenes/*.shot.js), same rules as 015
├── scenes/
│   ├── account-settings.shot.js
│   ├── login.shot.js
│   ├── yearly-report.shot.js
│   ├── monthly-report.shot.js
│   ├── import-mapping.shot.js
│   └── tagging-rules.shot.js
└── shot.test.js                # unit/harness tests (no browser launched)
docs/screenshots/               # committed README PNGs (exactly the six files)
  login.png  yearly-report.png  monthly-report.png
  import-mapping.png  tagging-rules.png  account-settings.png
```

`package.json` scripts: add
`"shot": "PLAYWRIGHT_BROWSERS_PATH=tmp/pw-browsers bun tests/screens/run.shot.js"`.
Module naming matches `015`: `*.shot.js` files are not collected by `bun test`;
`tests/screens/shot.test.js` is.

`run.shot.js` mirrors `tests/e2e/run.e2e.js`:

- exports `main(argv, opts)` returning the exit code, with injectable
  `{ stdout, stderr, launchBrowser }` for tests and for the `screenshots` e2e
  scenario (which passes a non-closing wrapper around its already-launched
  browser so no second browser process starts);
- imports `playwright` only lazily through `launchBrowser`
  (`tests/e2e/lib/browser.js`), so `--list` and unit tests never load or launch
  a browser;
- runs `main` when invoked directly (`import.meta.main`), exiting with the
  returned code.

## CLI contract

Usage: `bun run shot -- <mode> [options]`.

### Modes (exactly one required; none or more than one → exit 2)

| Mode | Value | Behaviour |
| ---- | ----- | --------- |
| `--list` | — | Print `id — title` for each scene (sorted by file name), one per line, exit 0, no browser. |
| `--scene=<id[,id...]>\|all` | scene id list | Run the named scenes (or all, in discovery order). Default output dir `docs/screenshots`; each scene writes `<out-dir>/<id>.png`. |
| `--route=<hash>` | `#/...` or `/...` | Capture one route. `/x` normalises to `#/x`; empty value or a value not starting with `#/` or `/` is a usage error. Default output `<out-dir>/<route-slug>.png`. |
| `--script=<file>` | path | Run one script module (see §Script mode). Default out dir `tmp/shots`. |

### Options

| Flag | Values | Default | Notes |
| ---- | ------ | ------- | ----- |
| `--out=<file>` | path | — | Only valid with `--route`; overrides default route filename. Usage error with any other mode. |
| `--out-dir=<dir>` | path | `docs/screenshots` (scene), `tmp/shots` (route, script) | Relative paths resolve against the repository root (not cwd); absolute paths allowed. Created recursively. |
| `--seed=demo\|empty` | — | `demo` (route, script) / scene declaration | `demo` = account/session + demo dataset; `empty` = account/session only (no transactions/tags/rules). |
| `--logged-out` | — | off | Skip account/session/device seeding (fresh context) for `#/login`, `#/join`. Conflicts with `--seed=demo` → usage error. Overrides a scene's declared seed. |
| `--theme=light\|dark` | — | `light` | Sets `localStorage['buujai.theme.v1']` to the value before app scripts run and context `colorScheme` to the same value. |
| `--viewport=<W>x<H>` | integers 320–7680 each | `1280x800` (route, script) / `1280x1200` (scene) | README scenes share one `1280x1200` viewport so every PNG has identical dimensions. |
| `--full-page` | — | off | Route and script modes only: capture the full scrollable page instead of the viewport. Usage error with `--scene` (scenes always capture the viewport). |
| `--browser=firefox\|chromium` | — | `firefox` | Same values and `tmp/pw-browsers/` location as `015` (via `launchBrowser`). |
| `--wait-for=<selector>` | CSS selector | — | Route mode only: wait until the element is visible before capture. Using it in another mode is a usage error. |
| `--wait-ms=<n>` | non-negative integer | `0` | Route mode only: extra settle delay after route readiness. |
| `--timeout=<ms>` | positive integer | `30000` | Per-capture timeout (navigation, waits, screenshot). |

Flag precedence (scenes): explicit CLI flag > scene declaration > default.
Unknown flags, missing values (`--x` without `=`), positional arguments,
invalid values, unknown scene ids (list the valid ids), `--out` outside route
mode, or conflicting mode/seed combinations → `UsageError` with exit code `2`
(prefix `shot: ` on stderr, same style as `e2e:`).

### Exit codes

- `0` — all requested captures written (even if observed page/console/API
  problems were reported). `--list` always 0.
- `1` — a capture failed: browser launch succeeded but navigation/wait/
  screenshot failed, script threw, or timeout.
- `2` — usage error, unknown scene/script path/bad args, or browser missing
  (`launchBrowser` failure prints `shot: could not launch <browser>: <message>`
  and `Run: bun run e2e:install`).

### Console output

Paths only, never image data, HTML or DOM snapshots:

```
shot yearly-report -> docs/screenshots/yearly-report.png (firefox, light, 1280x1200)
shot #/reports/2026 -> tmp/shots/reports-2026.png (firefox, light, 1280x800)
shot income-card:yearly -> tmp/shots/income-card-yearly.png (firefox, light, 1280x800)
observed: console error: boom
2 screenshot(s) -> docs/screenshots
```

- One `shot ...` line per PNG written, in creation order. Paths inside the repo
  are printed repo-relative (POSIX separators, via `repoRelativePath` from
  `tests/e2e/lib/artifacts.js`); external absolute paths print as-is.
- `observed:` lines (zero or more) have their message passed through
  `sanitizeMessage` with the tracked secret set (fixture Secret Key + formatted
  form, fixture password, and seeded plaintext fields tracked exactly like the
  e2e ctx wrappers). No `data:` URLs, no base64, no secret values.
- Final line `N screenshot(s) -> <out dir>` (repo-relative when inside repo).

## Capture pipeline

Implemented in `tests/screens/lib/capture.js`, reusing `tests/e2e/lib`:

1. **Server:** `startAppServer()` (`tests/e2e/lib/server.js`) — loopback
   `localhost`, ephemeral port, fresh `:memory:` SQLite, real
   `createFetchHandler`, general request limiter disabled as for e2e. Never
   reads `BUUJAI_DB`, never opens a file database.
2. **Browser:** one browser per CLI invocation via `launchBrowser({ browser })`;
   closed in `finally`. Only relies on `browser.newContext(...)` and
   `browser.close()` so an injected test browser works.
3. **Context (fresh per capture):**
   `{ viewport: { width, height }, locale: 'en-US', timezoneId: 'UTC',
   colorScheme: theme, reducedMotion: 'reduce', acceptDownloads: true }`.
   `reducedMotion: 'reduce'` makes chart transitions 0 ms (`016`) so captures
   settle deterministically. Theme: `context.addInitScript` (wrapped in
   try/catch) writes `localStorage['buujai.theme.v1'] = theme` for every
   document before app scripts run; `boot-theme.js` then applies it.
4. **Seeding:**
   - `--logged-out` (or a scene declaring `seed: 'none'`): no seeding at all.
   - otherwise `seedSession` from `tests/e2e/lib/seed.js` with
     `{ db, context, baseURL, page }`: password account
     (`demo@example.com`, fixture password — never printed), session cookie,
     fixture v3 vault, v2 trusted-device IndexedDB key + marker + `029`
     remembered-account hint. Opening a route is then authenticated and already
     unlocked.
   - `seed: 'demo'`: also `seedDemoData(db)` from `lib/demo-data.js` (below).
   - `seed: 'empty'`: nothing else (empty states).
5. **Observer:** attach `attachInvariants(page, { baseURL })`
   (`tests/e2e/lib/browser.js`) and keep the recorder; at capture end collect
   `recorder.check()` (page errors, console errors, external requests, failed
   statuses). These are printed as `observed:` lines and **never** fail the
   capture or change the exit code. The same-origin rule still holds in
   practice because the app makes no external requests.
6. **Context object (`ctx`) — same shape as the e2e scenario ctx** (implemented
   locally, not exported from `run.e2e.js`):
   `state` (`{ db, baseURL, page, context, browser }`), `page`, `context`,
   `browser`, `seedSession(opts?)`, `seedTag`, `seedRule`, `seedTransaction`,
   `assignTag`, `seedRecord` (the same tracking wrappers as `015`, recording
   seeded plaintext for sanitization), `open(hash)` (`page.goto(baseURL + '/'
   + hash, { waitUntil: 'load' })`), `waitFor(target, description, opts?)`
   (locator | selector | page predicate, poll every 50 ms, default timeout
   5000 ms), `screenshot(name, opts?)` (script mode: writes
   `<out-dir>/<scriptId>-<name>.png`; `name` must match
   `^[a-z0-9]+(?:-[a-z0-9]+)*$`; optional `{ fullPage }` overrides the
   invocation default; returns the file path), `assert`
   (`node:assert/strict`).
7. **Route mode sequence:**
   - seed per §Seeding;
   - `goto(baseURL + '/' + hash, { waitUntil: 'load' })`;
   - wait for `#app, .auth-panel` to be visible (10 s);
   - best-effort `page.waitForLoadState('networkidle', { timeout: 10000 })`
     (timeout ignored — investigation must still capture a stalled page);
   - two `requestAnimationFrame`s (evaluate);
   - if `--wait-for`: wait for that selector to be visible;
   - if `--wait-ms`: sleep that long;
   - screenshot (full page when `--full-page`) to the output file.
8. **Script mode sequence:** seed per §Seeding, then call `run(ctx)` with the
   overall timeout; script controls navigation/waits/screenshots.
9. **Scene mode sequence:** each scene receives the same `ctx` (default
   viewport `1280x1200`, viewport-only capture); `run(ctx)` performs its waits
   (and any extra `ctx.screenshot(name)` calls); after `run` resolves the
   runner takes the canonical viewport screenshot to `<out-dir>/<id>.png`. All
   six scene PNGs therefore have identical `1280x1200` dimensions.

## Demo dataset (`tests/screens/lib/demo-data.js`)

Deterministic, fictional, domestic-CAD demo data exported as pure data plus
`seedDemoData(db)` (uses the plain-DB `tests/browser/fixtures.js` helpers:
`seedTag`, `seedRule`, `seedTransaction`, `assignTag`, `seedRecord`).

- `DEMO_YEAR = 2026` exported constant; scenes and route docs use it
  (`#/reports/2026`, `#/reports/2026/03`). Bumping the constant in a later year
  is a normal follow-up edit (regenerate scenes afterwards).
- Account: `demo@example.com`, fixture password (never printed, never in docs).
  Seed `account_settings` via `seedRecord(db, 'account_settings', { currency:
  'CAD', idleTimeoutMinutes: 30, updatedAt: <ISO timestamp> })` (the record
  codec requires `updatedAt`; a fixed demo timestamp keeps it deterministic) so
  captures do not depend on defaults.
- Tags (8): `Groceries`, `Dining`, `Transport`, `Utilities`, `Rent`,
  `Entertainment`, `Health`, `Subscriptions` — fixed names and fixed colours
  from the app's tag palette (or fixed hex strings); deterministic order.
- Tag rules (7), stored with `priority` `100, 200, …` in order, covering every
  match type and the case/flag variants (record `match` enum values; the UI
  label for `starts_with` is "starts-with"):
  1. `contains` / `loblaws` (case-insensitive) → `Groceries`
  2. `starts_with` / `TTC` (case-insensitive) → `Transport`
  3. `regex` / `netflix|spotify` flags `i` → `Subscriptions`
  4. `contains` / `Pharmacy` (case-insensitive) → `Health`
  5. `contains` / `Cineplex` (case-insensitive) → `Entertainment`
  6. `equals` / `Hydro One` (case-insensitive) → `Utilities`
  7. `equals` / `Rent` (case-insensitive) → `Rent`
- Transactions: ~35 fictional entries across January–November of `DEMO_YEAR`
  (2–5 per month), integer minor-unit amounts, ISO `YYYY-MM-DD` dates:
  - negative expense entries whose titles match the rules above (so the
    assigned tags are consistent with the rules), plus a few untagged
    expenses (merchant names matching no rule) so `Untagged` appears;
  - one positive `Payroll` salary entry per month on the 1st (untagged, so the
    reports' Income series is non-empty);
  - one positive refund (`Loblaws Refund`, tagged `Groceries`) so positive
    tagged amounts exist;
  - March (`2026-03`) has several entries across tags for the monthly scene.
  - Tags are assigned with `assignTag(db, txId, tagId, 'rule'|'manual')` using
    the same values the tagging engine/fixtures use; no tag assignment exists
    without a matching rule except the explicitly untagged/manual cases.
- `seedDemoData(db)` returns `{ tags, rules, transactions }` counts (for
  tests). Deterministic: seeding two fresh in-memory DBs produces identical
  record contents/counts. All names are fictional; no real people/merchants'
  private data, no seeded `*.csv` file.

## README scenes

Each `tests/screens/scenes/<id>.shot.js` exports
`{ id, title, seed?: 'none'|'empty'|'demo', async run(ctx) }`
with id = kebab-case equal to the README image basename (validated at discovery
like `015`: invalid module, duplicate id or bad id → `UsageError` exit 2).
Scenes do not declare `fullPage`: every scene is a viewport capture at the
scene-mode default `1280x1200` (revised — uniform resolution so the README
grid has equal rows/columns).

| id / file | seed | route / flow | waits (all with default `--timeout`) |
| --------- | ---- | ------------ | ------------------------------------ |
| `login` / `docs/screenshots/login.png` | `none` (logged-out fresh context, no remembered hint) | `#/login` | `#login-form` visible; `#login-secret-key-group` visible (fresh browser shows the Secret Key field) |
| `yearly-report` / `docs/screenshots/yearly-report.png` | `demo` | `#/reports/2026` | `#report-context` visible with text `Overview · 2026`; `#monthly-bar` and `#tag-doughnut` canvases have non-zero size and >100 non-transparent pixels (same predicate as `reports-charts`); `#report-month` present |
| `monthly-report` / `docs/screenshots/monthly-report.png` | `demo` | `#/reports/2026/03` | `#report-context` visible with text `March 2026`; `#daily-line`, `#tag-doughnut` painted canvases; `#tag-total` non-empty |
| `import-mapping` / `docs/screenshots/import-mapping.png` | `empty` | `#/import`; `page.setInputFiles('#file-input', { name: 'demo-statement.csv', mimeType: 'text/csv', buffer })` with an inline JS string constant (header row 1: `Date,Description,Category,Amount`; ~12 fictional rows; extra `Category` column so the mapping cards show an unused column) | `#map-date`, `#map-title`, `#map-amount` visible with the suggested mapping selected; `#import-preview` has rendered content |
| `tagging-rules` / `docs/screenshots/tagging-rules.png` | `demo` | `#/rules` | `#rules-table` visible with the 7 demo rule rows |
| `account-settings` / `docs/screenshots/account-settings.png` | `demo` | `#/settings` | `#settings-view` visible; `#sessions-card`, `#account-settings-card` and `#appearance-card` visible; `#currency-select` selected value is `CAD` |

Notes:

- All six scenes render light theme, viewport-only, in the same `1280x1200`
  viewport, so every committed PNG has identical dimensions (the README grid
  displays them all at 280px wide = equal cell heights). Scene declarations
  supply defaults; CLI flags (`--seed`, `--theme`, `--viewport`, `--browser`)
  override them for previews; `--full-page` is rejected in scene mode (usage
  error).
- The import scene's CSV is a JS string constant (never a `.csv` file:
  `.gitignore` ignores `*.csv`).
- Scene captures must not write outside `--out-dir`; `--scene=all` with the
  default out dir writes exactly the six `docs/screenshots/<id>.png` files.

## Script mode contract

`--script=<file>` dynamically imports the module (relative paths resolve
against the repository root; absolute allowed). It must default-export an
object with:

```js
export default {
  id: 'income-card',        // optional, kebab-case; default = file basename without .shot/.js, sanitized to kebab-case
  title: '...',             // optional
  fullPage: false,          // optional default for ctx.screenshot calls
  async run(ctx) { /* required; may be async */ },
};
```

- Missing file, invalid export or invalid `id` → exit `2` (`UsageError`);
  exceptions thrown from `run` → exit `1` with a sanitized one-line message.
- Screenshots are written to `<out-dir>/<scriptId>-<name>.png`; `ctx.screenshot`
  is the only supported way to capture (keeps naming/printing consistent).
- Scripts are scratch tooling (normally under git-ignored `tmp/shots/`); they
  are not committed unless a spec says so, and they must not write outside
  `--out-dir` or read the user's database.

## README, docs & guard test changes

- `README.md`: add a `## Screenshots` section after `## Features` with a
  **3-column grid** (revised: the original full-width markdown list made the
  1280px screenshots hard to read). Use a small HTML table, one image per cell
  rendered at `width="280"`, each wrapped in a link to its full-size PNG and
  followed by a short caption; keep the alt text. Two full rows (3×2):
  `login`, `yearly-report`, `monthly-report`; then `import-mapping`,
  `tagging-rules`, `account-settings`. Exact markup:
  ```html
  ## Screenshots

  <table>
  <tr>
  <td align="center">
  <a href="docs/screenshots/login.png"><img src="docs/screenshots/login.png" alt="Buujai login" width="280"></a><br>
  Login
  </td>
  <td align="center">
  <a href="docs/screenshots/yearly-report.png"><img src="docs/screenshots/yearly-report.png" alt="Yearly spending report" width="280"></a><br>
  Yearly report
  </td>
  <td align="center">
  <a href="docs/screenshots/monthly-report.png"><img src="docs/screenshots/monthly-report.png" alt="Monthly spending report" width="280"></a><br>
  Monthly report
  </td>
  </tr>
  <tr>
  <td align="center">
  <a href="docs/screenshots/import-mapping.png"><img src="docs/screenshots/import-mapping.png" alt="CSV import column mapping" width="280"></a><br>
  CSV import mapping
  </td>
  <td align="center">
  <a href="docs/screenshots/tagging-rules.png"><img src="docs/screenshots/tagging-rules.png" alt="Tagging rules" width="280"></a><br>
  Tagging rules
  </td>
  <td align="center">
  <a href="docs/screenshots/account-settings.png"><img src="docs/screenshots/account-settings.png" alt="Account settings" width="280"></a><br>
  Account settings
  </td>
  </tr>
  </table>
  ```
  Under `## Tests`, after the command block, add one short line:
  `` `bun run shot -- --scene=all` regenerates the README screenshots (run `bun run e2e:install` once first); `bun run shot -- --route='#/reports/2026'` saves an ad-hoc screenshot to `tmp/shots/` for investigating UI issues. ``
- `tests/readme.test.js`: keep the screenshots guard but adapt it to the grid:
  README contains **no** markdown images (`![`), and exactly six `<img>`
  tags in the order `login`, `yearly-report`, `monthly-report`,
  `import-mapping`, `tagging-rules`, `account-settings`, each with `src` = the
  repo-relative `docs/screenshots/<id>.png`, non-empty `alt`, and
  `width="280"`; each image is wrapped in an `<a href>` pointing at the same
  `docs/screenshots/<id>.png`; no other `<img>`, no external image URLs or
  badges; every referenced file exists, starts with the PNG signature
  `89 50 4E 47 0D 0A 1A 0A`, and its IHDR is `1280x1200` (identical dimensions
  for all six — the grid relies on uniform aspect ratios); `docs/screenshots/`
  contains exactly those six files. Keep the `shot` package.json scripts check.
- `docs/requirements/025-readme.md`: add a "Revised by 031" note (README now
  has six local screenshots; remote image/badge ban stays) and mark the
  no-images non-goal superseded.
- `docs/requirements/015-agent-testing-workflow.md`: add a "Revised by 031"
  note (the `bun run shot` tool lives in `tests/screens/` and reuses
  `tests/e2e/lib` without changing the e2e runner; saved PNGs may be inspected
  by path with an image-capable file-read tool, never embedded in text output).
- `AGENTS.md`: add `## App screenshots (031)` (tool, scenes, demo data,
  safety, agent image-inspection rule), update layout
  (`docs/screenshots/`, `tests/screens/`, `tmp/shots/`), commands
  (`bun run shot`), the playwright justification line, and the §Agent testing
  workflow "no interactive browser" bullet (allow `bun run shot` capture +
  viewing the saved PNG by path; never paste/embed image data or DOM
  snapshots).
- `.opencode/agents/javascript-architect.md` and
  `javascript-developer.md`: update the "Never paste screenshots" sentence to
  mention `bun run shot` and path-based PNG inspection; keep the existing
  ask-when-unsure wording (guarded by `tests/readme.test.js`).

## Edge cases

- **Browser not installed:** exit 2 with the `bun run e2e:install` hint text
  (same as e2e); developer may report README PNG generation as blocked with
  the exact commands if the browser cannot be installed here. The committed
  PNGs must still exist for `bun test` to pass.
- **Page errors / failed API calls / console errors:** capture still succeeds
  and writes the PNG; each is a sanitized `observed:` line; exit 0.
- **Uniform README grid:** all six README scenes capture the viewport at
  `1280x1200` (no `fullPage`), so the committed PNGs share one resolution and
  the 280px grid cells have equal heights; ad-hoc route/script captures remain
  `1280x800` by default and may opt into `--full-page`.
- **Charts:** `reducedMotion: 'reduce'` plus scene canvas-painted waits make
  report captures deterministic without arbitrary sleeps.
- **Route slug:** strip `#`, strip leading `/`, lowercase, collapse runs of
  non-`[a-z0-9]` to `-`, trim `-`, truncate to 60 chars; empty → `home`.
  `#/reports/2026` → `reports-2026.png`, `#/reports/2026/03` →
  `reports-2026-03.png`, `#/join?code=a&email=b` → `join-code-a-email-b.png`,
  `#/` → `home.png`.
- **Route with auth required but `--logged-out`:** app redirects to `#/login`;
  the captured PNG shows the login view (not an error).
- **Network idle timeout:** ignored (stalled page still captured); `--wait-for`
  timeout still fails the capture (exit 1).
- **Output dirs:** created recursively; existing files overwritten (named
  outputs are deterministic); `tmp/shots/` is covered by the existing `tmp/`
  git-ignore rule. Two simultaneous `--scene=all` runs race on the same files
  (last writer wins) — acceptable.
- **Paths outside the repo:** printed absolute, never converted or embedded.
- **Locale/timezone:** fixed `en-US`/UTC so currency/date text is stable
  regardless of the host.
- **Year rollover:** `DEMO_YEAR` is a fixed constant; scenes do not depend on
  the current date. Regenerating in a new year may bump it in a follow-up.
- **Script id/name rules:** kebab-case only; invalid names are usage errors
  before any browser launch.
- **No browser in `bun test`:** `tests/screens/shot.test.js` only imports pure
  modules and exercises `main(['--list'])` / usage-error paths; any path that
  would launch a browser is injected/not reached.
- **Parallel with `bun run e2e`:** both use `tmp/pw-browsers/` read-only and
  independent loopback ports; no conflict.

## Acceptance criteria

- [ ] `[unit]` Given the shot CLI argument parser, when invoked with no mode,
      two modes, an unknown flag, a positional argument, `--out` outside
      `--route`, `--wait-for`/`--wait-ms` outside `--route`, an unknown scene
      id, an invalid `--theme`/`--browser`/`--seed`/`--viewport`/`--timeout`/
      `--wait-ms`, `--full-page` with `--scene`, or `--logged-out --seed=demo`,
      then it throws a `UsageError` with exit code `2`; valid invocations parse
      to the documented defaults (firefox, light, 1280x800 for route/script and
      1280x1200 for scenes, seed demo, timeout 30000).
      (covered by `tests/screens/shot.test.js`)
- [ ] `[unit]` Given `main(['--list'], { stdout })`, when called, then it
      returns `0`, prints the six scene `id — title` lines in sorted order,
      and never imports/launches Playwright or starts a server.
      (covered by `tests/screens/shot.test.js`)
- [ ] `[unit]` Given `tests/screens/scenes/`, when discovering scenes, then it
      returns the six ids `account-settings`, `import-mapping`, `login`,
      `monthly-report`, `tagging-rules`, `yearly-report` (sorted by file name)
      with non-empty titles and `run`
      functions; invalid modules, duplicate ids or non-kebab ids raise a usage
      error.
      (covered by `tests/screens/shot.test.js`)
- [ ] `[unit]` Given `demo-data.js`, when `seedDemoData(db)` runs on two fresh
      in-memory databases, then both yield identical `{ tags: 8, rules: 7,
      transactions }` counts and record sets; every transaction date is within
      `DEMO_YEAR` (`2026`), amounts are integer minor units, there is at least
      one positive income entry, one positive tagged refund, at least one
      untagged entry, and the seven rules cover `contains`, `starts_with`,
      `equals` and `regex`; `account_settings` is `CAD`/`30`.
      (covered by `tests/screens/shot.test.js`)
- [ ] `[unit]` Given route/output helpers, when computing output paths, then
      `#/reports/2026` → `reports-2026.png`, `#/reports/2026/03` →
      `reports-2026-03.png`, `#/` → `home.png`, `#/join?code=a&email=b` →
      `join-code-a-email-b.png`; scene default dir is `docs/screenshots` and
      route/script default dir is `tmp/shots`; `--out` overrides route output;
      script shots are `<scriptId>-<name>.png`; relative paths resolve against
      the repo root; names not matching kebab-case are rejected.
      (covered by `tests/screens/shot.test.js`)
- [ ] `[unit]` Given an observed-error formatter, when given text containing
      the fixture Secret Key (raw and formatted), fixture password or a seeded
      plaintext title, then the formatted `observed:` line contains
      `[redacted]` and never the secret value; the formatter never emits
      `data:image` or base64 payloads.
      (covered by `tests/screens/shot.test.js`)
- [ ] `[unit]` Given `README.md`, `docs/screenshots/` and
      `package.json`, then `package.json.scripts.shot` exists; README
      contains no markdown images and exactly the six
      `docs/screenshots/<id>.png` `<img>` tags in a 3-column HTML table, in
      order (`login`, `yearly-report`, `monthly-report`, `import-mapping`,
      `tagging-rules`, `account-settings`), each with non-empty alt text and
      `width="280"`, each
      wrapped in a link to the same full-size PNG; no other `<img>`, no remote
      image URLs or badge references; every referenced file exists, starts
      with the PNG signature and has IHDR `1280x1200` (identical dimensions for
      all six — the grid relies on uniform aspect ratios); `docs/screenshots/`
      contains exactly those six files; README mentions
      `bun run shot -- --scene=all`.
      (covered by `tests/readme.test.js`)
- [ ] `[unit]` Given the shot CLI, when given `--db=...` or any unknown flag,
      then it exits with usage code `2` and never opens `BUUJAI_DB` or a file
      database; the unit tests do not create or modify `buujai.sqlite`.
      (covered by `tests/screens/shot.test.js`)
- [ ] `[e2e]` Given the `screenshots` scenario, when it runs the shot CLI with
      `--route=#/reports/2026 --seed=demo --out-dir=<runDir>/shots`, then exit
      code is `0`, `reports-2026.png` exists with PNG signature and IHDR width
      `1280`, stdout has one `shot #/reports/2026 -> ...` line and a final
      `1 screenshot(s) ->` line, and stdout contains no Secret Key, password,
      `data:image` or base64 secret-shaped string.
      (covered by scenario `screenshots` in `tests/e2e/scenarios/`)
- [ ] `[e2e]` Given the `screenshots` scenario, when it runs
      `--logged-out --route=#/login --out=...` and `--scene=login
      --out-dir=...`, then both exit `0`, the PNGs are written (the scene PNG
      has IHDR `1280x1200`; the scene run writes `login.png` into the given out
      dir and leaves `docs/screenshots/login.png` mtime unchanged).
      (covered by scenario `screenshots`)
- [ ] `[e2e]` Given the `screenshots` scenario, when it runs a temporary
      script (`--script=... --seed=empty`) that seeds one expense-only
      transaction, opens `#/reports/2026`, waits for `#report-context` and
      captures, then exit code is `0` and the script PNG exists (the motivating
      no-income investigation path).
      (covered by scenario `screenshots`)
- [ ] `[e2e]` Given the `screenshots` scenario, when a temporary script logs a
      console error and captures, then exit code is `0`, the PNG exists, and
      stdout includes an `observed:` line containing the error text (the
      capture does not fail on page problems).
      (covered by scenario `screenshots`)
- [ ] `[e2e]` Given the `screenshots` scenario, when all shot invocations have
      run, then the repository `buujai.sqlite` existence/mtime/size is
      unchanged and `docs/screenshots/` files are unchanged.
      (covered by scenario `screenshots`)
- [ ] `[browser-manual]` Given the README rendered locally/GitHub, the human
      confirms the six screenshots display as a readable, evenly aligned 3×2
      grid (280px-wide thumbnails of identical 1280x1200 images, with captions;
      clicking opens the full-size PNG) and clearly show the login form, yearly
      report (charts + month table), monthly report, CSV import mapping,
      tagging rules, and account settings, with only fictional demo data.
- [ ] `[unit]` Full `bun test` passes.

## Browser acceptance tests

- **`tests/screens/shot.test.js`** (runs under `bun test`, no browser):
  argument parsing/usage errors, `--list`, scene discovery, demo-data
  determinism/shape, output path/slug helpers, observed-error sanitization,
  README/screenshots guard updates in `tests/readme.test.js`.
- **`tests/e2e/scenarios/screenshots.e2e.js`** (scenario id `screenshots`,
  Firefox default; injects a non-closing wrapper around its own launched
  browser via `main(argv, { launchBrowser })` so no second browser starts):
  route+seed capture, logged-out login capture, scene capture to the scenario
  output dir, script capture (expense-only report + console-error-observed
  script), PNG signature/width checks, stdout format and secret checks,
  and `buujai.sqlite` untouched. Assertions must not read the PNG pixels —
  the scenario is about the capture pipeline, not image content.
- **Manual checklist (`[browser-manual]`):** open `README.md` rendered and
  confirm the six images appear as an even 3×2 grid with the captions/alt text
  and show the expected screens with fictional data only.

## Task breakdown

1. **CLI core & helpers**
   - Add `tests/screens/lib/args.js` (flag parsing/validation, mode exclusivity,
     scene-id validation), `lib/paths.js` (route slug, output path resolution,
     repo-relative formatting), `lib/scenes.js` (discovery, same errors as
     `015`), and `run.shot.js` (`main(argv, opts)` with injectable
     stdout/stderr/launchBrowser, lazy browser import, exit codes `0/1/2`,
     console formatting via `sanitizeMessage`).
   - Add `tests/screens/lib/demo-data.js` (`DEMO_YEAR`, tags/rules/transactions,
     `seedDemoData(db)`).
   - Add `tests/screens/lib/capture.js` (server/browser/context/seed/observer/
     ctx, route ready sequence, script/scene execution) reusing
     `tests/e2e/lib/server.js`, `lib/browser.js` (`launchBrowser`,
     `attachInvariants`), `lib/seed.js` (`seedSession`), `lib/poll.js`
     (`waitFor`), `lib/artifacts.js` (`repoRelativePath`, `sanitizeMessage`),
     without modifying `015` runner behaviour.
   - Add `package.json` script `shot`.
2. **Scenes & README images**
   - Add the six `tests/screens/scenes/*.shot.js` modules (waits per §README
     scenes, inline CSV string for `import-mapping`).
   - Run `bun run shot -- --scene=all` (browsers via `bun run e2e:install` if
     needed) and commit the six PNGs under `docs/screenshots/`.
3. **Docs & guards**
   - Update `README.md` (`## Screenshots`, Tests note), `tests/readme.test.js`
     (screenshots guard, `shot` script check), `docs/requirements/025-readme.md`
     (revised-by note), `docs/requirements/015-agent-testing-workflow.md`
     (revised-by note), `AGENTS.md` (§App screenshots (031), layout, commands,
     workflow, justification), and both `.opencode/agents/*.md` prompts.
4. **Tests**
   - Add `tests/screens/shot.test.js` for the `[unit]` criteria.
   - Add `tests/e2e/scenarios/screenshots.e2e.js` for the `[e2e]` criteria;
     run `bun run e2e -- --only=screenshots`, then `bun test` (full) and
     `bun run e2e` (full, since an `[e2e]` scenario is added).
   - Handoff: state whether `bun run shot -- --scene=all` was run and the
     browser availability; list the `[browser-manual]` README checklist.

## Open questions

- None. (Decisions confirmed with the user: `bun run shot` CLI with route +
  optional script; six README shots committed under `docs/screenshots/`;
  deterministic fictional demo dataset; script mode for interactive
  investigation.)
