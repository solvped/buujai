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
  api.session.login({ email, password })
  api.session.logout()
  api.transactions.get({ year: 2026, month: 3 })
  api.imports.create({ filename, content })
  api.imports.preview({ id, options })
  api.imports.commit({ id, options })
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
- Write tests with `bun test` for services (CSV parsing, tagging, report math).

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
