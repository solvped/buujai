# AGENTS.md — Buujai

Buujai is a personal budgeting web app that imports transactions from CSV files
and reports spending month-by-month across a year.

## Product brief

- The user uploads a CSV file of transactions containing at least: **transaction
  date**, **title**, and **cost/amount**.
- CSVs vary a lot: different delimiters, different column order and names, extra
  columns, and the header row is **not always the first row**. The user must be
  able to:
  - select which CSV column maps to the date, the title, and the cost, and
  - choose which row is the header (or that there is no header).
- After import, the app shows an **overview of expenses for the year**, broken
  down **by month**.
- Transactions are assigned **tags automatically** using **user-defined rules**
  matched against the transaction title (regex and/or simpler matching such as
  contains / starts-with / equals / case sensitivity).
- Summaries (tables/charts) are grouped or filterable by tag.

## Tech stack (fixed unless the architect explicitly justifies a change)

- Everything is **pure JavaScript** — no TypeScript, no compile/build step.
  Use JSDoc for documentation and editor types.
- **Backend**: a [Bun](https://bun.sh) app exposing a REST API. Prefer Bun
  built-ins (`Bun.serve`, `bun:sqlite`, `Bun.file`, `Bun.password`, ...) over
  third-party packages. Keep the dependency list as close to zero as possible.
- **Frontend**: vanilla JS in the browser using:
  - **RequireJS** for AMD module loading,
  - **Handlebars** for templating,
  - **Bootstrap 5** for layout/styling.
  - No framework and no bundler. Vendor these three libraries locally under
    `src/client/vendor/` so the app works offline. The RequireJS **`text`
    plugin** (`vendor/text.js`) is also vendored — justification: it is the
    official RequireJS loader for non-JS resources, it is a single file with no
    npm dependency, and it lets Handlebars templates stay as real `.hbs` files
    under `src/client/templates/` with no build step and no generated artifact.
    **Chart.js** (`vendor/chart.umd.js`, 4.x UMD) is vendored too —
    justification: the product brief requires charts, the user chose Chart.js
    over hand-rolled SVG, and a single vendored UMD file keeps the app
    offline-capable with no build step and no npm dependency. It is imported only
    by `src/client/js/components/chart.js`.
- The Bun server also serves the static frontend.
- **Test-only tooling:** `happy-dom` is the single dev dependency, used by the
  browser acceptance harness in `tests/browser/` (not shipped to the browser; no
  build step). See §Browser acceptance testing.

## Repository layout

```
.
├── opencode.jsonc
├── AGENTS.md
├── package.json
├── src/
│   ├── server/          # Bun backend (ESM)
│   │   ├── index.js     # entry: Bun.serve + router
│   │   ├── routes/      # route handlers, one file per resource
│   │   ├── services/    # business logic (csv, tagging, reports)
│   │   ├── db/          # persistence + schema (bun:sqlite)
│   │   └── lib/         # shared helpers
│   └── client/          # frontend, served statically
│       ├── index.html
│       ├── js/          # RequireJS AMD modules
│       ├── templates/   # Handlebars .hbs files
│       ├── css/
│       └── vendor/      # require.js, handlebars, bootstrap
├── docs/
│   └── requirements/    # architect specs
└── tests/               # bun test files (*.test.js)
```

## The single API surface (frontend <-> backend contract)

All client->server calls go through **one** frontend AMD module, `api`, loaded
with RequireJS. There is no other place that talks to the network.

```js
require(['api'], function (api) {
  api.session.get()
  api.session.setup({ email, password })
  api.session.login({ email, password })
  api.session.logout()
  api.session.verify({ password })
  api.transactions.get({ year: 2026, month: 3 })
  api.transactions.update({ id, occurredOn, title, amountMinor })
  api.transactions.updateTitles({ updates: [{ id, title }] })
  api.transactions.delete({ id })
  api.imports.create({ filename, content })
  api.imports.preview({ id, content, options })
  api.imports.commit({ id, content, options })
  api.imports.record({ id, record, content })
  api.redactionRules.get()
  api.redactionRules.save({ version: 2, alg: 'AES-GCM', kdf: 'PBKDF2-SHA-256', iterations, salt, iv, ciphertext })
  api.redactionRules.delete({})
  api.tags.list()
  api.tags.create({ name, color })
  api.tagRules.create({ tagId, match, pattern })
  // ...
})
```

Rules:

- `api.<resource>.<action>(payload)` always returns a `Promise` that resolves to
  data or rejects with a normalized `{ code, message }` error.
- `api` is a thin HTTP wrapper only — **no business logic** lives in it.
- The resource/action names mirror the REST API 1:1.

### REST convention (backend)

- Base path: `/api`.
- `GET    /api/<resource>`       -> list / query (filters via query string)
- `GET    /api/<resource>/:id`   -> single item
- `POST   /api/<resource>`       -> create
- `PUT    /api/<resource>/:id`   -> replace/update
- `DELETE /api/<resource>/:id`   -> remove
- Action sub-paths are allowed and encouraged for verbs:
  `POST /api/session/login`, `POST /api/session/logout`,
  `POST /api/transactions/import`.
- Requests and responses are JSON. Success: `{ "data": ... }` (or `204` for no
  content). Error: `{ "error": { "code": "...", "message": "..." } }`. An error
  may carry one additional **optional** key, `details`, holding a small
  resource-specific object for structured context — e.g.
  `{ "error": { "code": "TAG_IN_USE", "message": "...", "details": { "ruleIds": [7, 9] } } }`.
  `code` and `message` are always present; `details` is never required for a
  client to handle the error correctly.
- Use standard status codes: 200, 201, 204, 400, 401, 404, 409, 413, 422, 500.

## Conventions

- Backend code uses native ESM (`import` / `export`). Frontend code uses AMD
  (`define([...], function () {})`) via RequireJS.
- Keep modules small and single-purpose. One resource per route file, one
  concern per service file.
- Validate all input at the API boundary; never trust client payloads. Return
  `422` for invalid payloads and `400` for malformed requests.
- No new runtime dependency may be added without a one-line justification in the
  relevant requirements spec or PR/commit message.
- Prefer Bun built-ins and the standard library over dependencies.
- Write tests with `bun test` for services (CSV parsing, tagging, report math),
  REST routes (`tests/*.route.test.js`), and UI behaviour (`tests/browser/`).
- **UI design system (see `docs/style-guide.md` and
  `docs/requirements/006-ui-refresh.md`).** Visual styling is centralised in
  `src/client/css/app.css` via the `--buu-*` design tokens; templates combine
  Bootstrap 5 utility/component classes with `.app-*` classes. No new CSS
  framework, build step, icon font, external font or CDN. Inline SVG icons come
  from the sprite injected by `js/util/icons.js`. Authenticated views render
  inside the app shell (`#app-nav` sidebar, `#app-topbar`, `#app` content);
  auth views use the split auth layout (hero hidden at compact widths) and hide
  the shell. Keep all existing DOM ids and `data-*` hooks stable — they are the
  browser-test contract. Follow `docs/style-guide.md` for cards, card-header
  actions, table row actions, filters, buttons, and new-view checklists.
- **Lists, pagination & report layout (see `007-report-overview-refinements.md`
  and `008-list-pagination-and-actions.md`).** Paginated lists use
  `templates/partials/pagination.hbs` (`#page-prev` / `#page-next`,
  `pageStart–pageEnd of total`, 50 rows per page; footer hidden when `total` is
  0). Transactions paginate server-side via the existing `limit`/`offset` API;
  Tags, Rules, and the Privacy redaction-rules table paginate their full
  in-memory lists client-side (so merge targets and full-order rule reorder
  keep working). List actions belong in the table card's `.app-card-head`
  `.app-toolbar` (secondary actions left of the primary action, e.g.
  `#scrub-existing-button` left of `#new-redaction-rule` on Privacy). Report views keep the
  filter card with `#report-context` (`Overview · YYYY` / `Month YYYY`) and
  `#report-month`; the yearly month table is transposed with clickable month
  column headers; the monthly report has no days table and no breadcrumb
  (it shows Daily spending + By tag side by side; `days` is restored in the
  monthly API for that chart; Daily spending is a smooth line/area chart
  `#daily-line` via `chart.line`); Monthly spending has an Expenses/Income/Net
  toggle plus a dark Last 3/6 months pill dropdown; By tag is a doughnut
  (left) + series toggle + vertical clickable DOM legend on the right
  (`#tag-legend`, no table) with the period total under the pie (`#tag-total`);
  clicking an active tag/Untagged legend button toggles that filter off; an
  empty year hides the Months card; report pill/segmented controls share
  `--buu-control-height`; monthly transaction rows reuse the same Edit / Edit
  tags / Delete row actions as the transactions list via
  `js/components/transaction-actions.js`.
- **PII redaction & raw content (see `009-pii-redaction.md`).** Raw CSV content
  is **never stored on the server**: the import wizard holds it in browser
  memory and sends `content` on `create`/`preview`/`commit`/`record`;
  `import_batches.raw_content` is gone (legacy values cleared/vacuumed with
  `secure_delete = ON`). Redaction rules are validated/applied only in the
  browser. Before storage the rule list is encrypted with AES-256-GCM under a
  key **derived from the account password** (PBKDF2-SHA-256, random per-vault
  salt, 600 000 iterations); only the derived non-extractable `CryptoKey` and
  decrypted rules live in JS memory for the page session — **no key is stored
  in browser storage**. Logging in auto-unlocks the vault from the typed
  password; a page reload with an active session locks it. While locked, only
  standalone full-yellow admonition cards are shown on `#/privacy`
  (`#vault-locked-card`) and `#/import` (`#import-vault-locked-card`; copy says
  rules are required to import) — Import is blocked until unlocked, with no
  unredacted/skip path; `#/transactions`, reports, tags and rules stay usable.
  Admonition cards (`.app-admonition--info|--warning|--danger`, see
  `docs/style-guide.md`) are standalone coloured cards with no white wrapper and
  bold key phrases only, reserved for persistent/important page states;
  transactional feedback (no-match notices, action errors, save/delete results)
  uses toasts (`util/toast.js`), never a static alert/admonition.
  `#privacy-info-admonition` sits above the rules card and `#privacy-view` uses
  `class="app-content"` so its stack spacing (1.25rem; 0.9rem mobile) matches
  the other pages. Import uses the same page-stack structure in every state:
  `#import-view.app-import.app-content` with `#import-alert` as the empty first
  child, then state content, then `#import-modals` (keeping the
  `#app > .app-import` contract). See `docs/style-guide.md` §Admonition cards
  spacing rule.
  All forms live in modals: the shared `#vault-password-modal` is the only
  unlock form on both Privacy and Import, and closes before the rule form opens
  (never stack modals). Vault creation verifies the password via
  `api.session.verify`. The server stores an opaque `redaction_vault` blob
  plus non-secret KDF params (`api.redactionRules.get/save/delete`) and never
  sees plaintext patterns; any vault row means rules exist (deleting the last
  rule deletes the row). The `#/privacy` view is one `Redaction rules` card with
  `#scrub-existing-button` left of `#new-redaction-rule`, a paginated rule table
  with plaintext patterns visible while unlocked, and hosts the client-side
  scrub of existing titles via `api.transactions.updateTitles`. Redaction is
  title-only. See `009-pii-redaction.md` (Revision 009.2).

## Browser acceptance testing

The developer environment has no real browser. UI acceptance criteria are
therefore verified by a DOM harness that runs under `bun test`:

- **Harness** (`tests/browser/`):
  - `env.js` boots the real app (AMD modules, Handlebars templates, router and
    views) inside a happy-dom window against the real Bun REST handler and an
    in-memory SQLite database. Only the browser engine (happy-dom), Bootstrap
    widgets (`Modal`/`Toast`) and Chart.js are test doubles. A fresh
    `createEnv({ hash, db })` gives each test an isolated app; reuse `db` to
    simulate a page reload.
  - `amd.js` is a minimal AMD loader that evaluates `src/client/js` and compiles
    the real `.hbs` files from disk (no build step). `chart` and `bootstrap`
    are replaced via injected module values.
  - `fixtures.js` has DB seeding helpers (`seedTag`, `seedRule`,
    `seedTransaction`, `assignTag`), `uploadCsv` and `selectedOptionValue`.
  - Suites: `import.ui.test.js`, `tagging.ui.test.js`, `reports.ui.test.js`,
    `network.ui.test.js`.
- **Run:** `bun test` (everything) or `bun run test:browser` (browser suite
  only).
- **happy-dom quirks to know:**
  - Parsed `<option selected>` does not reliably update `select.value`; assert
    preselection with `selectedOptionValue(select)` and set values through the
    env's `change()` helper.
  - `window.history.replaceState` can fire `hashchange`; start the app directly
    at the route under test with `createEnv({ hash })` to avoid default-route
    redirects.
  - `File`/`FileReader` work; `uploadCsv` sets `input.files` and dispatches
    `change`.
- **Verification tiers.** Every acceptance criterion in a spec carries one:
  - `[unit]` — pure logic, `bun test` unit tests.
  - `[api]` — REST handler integration tests (`tests/*.route.test.js`).
  - `[browser]` — UI behaviour verified by the happy-dom suite: DOM state,
    events, toasts, hash routing, and chart lifecycle via the Chart stub.
  - `[browser-manual]` — only a human in a real browser can verify it (visual
    layout/CSS, real canvas rendering, accessibility tooling). Keep these to a
    minimum and include an explicit checklist for the user.
- **Coverage rule:** the developer adds or updates a
  `tests/browser/*.ui.test.js` test for every `[browser]` criterion. Anything
  that cannot be automated is reported as `[browser-manual]` with a manual
  checklist — never silently dropped.

## Process: architect -> developer

1. The **javascript-architect** agent writes or updates a spec in
   `docs/requirements/` using `docs/requirements/_TEMPLATE.md`.
2. The **javascript-developer** agent implements that spec; the spec is the
   source of truth. Specs are **read-only for the developer**: if reality must
   diverge, the developer stops and flags the discrepancy and its proposed
   change so the architect updates the spec first.
3. If a convention in this file must change, flag it rather than silently
   diverging; the architect updates the spec (and this file) as needed.

## Commands

- `bun src/server/index.js` or `bun run dev` — start the server.
- `bun test` — run the test suite.
