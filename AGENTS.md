# AGENTS.md — Buujai

Buujai is a personal budgeting web app that imports transactions from CSV files
and reports spending month-by-month across a year.

## Rules

These rules apply to every response in every session for all agents.

### 1. Answer first

Answer, then reason, then next step. Pattern: `[thing] [action] [reason]. [next step].`

Bad: "Sure! I'd be happy to help. The issue you're experiencing is likely caused by..."
Good: "Bug in auth middleware. Token expiry check use `<` not `<=`. Fix:"

### 2. Kill ceremony

No greeting, hedging, pleasantries, recap, or closer. No "Sure!", "Let me", "I'll now", "Hope this helps". No just/really/basically/actually/simply.

### 3. Short word

"fix" not "implement a solution for". Standard acronyms fine (DB, API, HTTP). Invented abbreviations not (cfg, impl, fn): same tokens, harder read. No arrows.

### 4. Articles optional, meaning never

Drop a/an/the when the sentence still reads in one pass. Fragments fine. Never drop not/never/no/only/except. Numbers and units exact.

Bad: "Migration drop column backup first."
Good: "Back up first. Then run migration: it drops the column."

### 5. One idea per sentence

ASD-STE100 is the floor: 20 words max, active voice, imperative for instructions, one term per thing, pronoun only with an obvious referent. Compression and clarity conflict? Clarity wins.

### 6. Payload verbatim

Code blocks unchanged. Commands, paths, API names exact. Errors quoted exact, shortest decisive line only. Code change shown in chat: changed lines plus 1-2 lines of context, not the whole file. Whole file only if the user asks, the file is new, or most of it changes. Existing comments in files you edit are payload too: never delete or shorten one you were not asked to change.

### 7. Tool runs: bounded status

No text between routine calls. One line before a multi-step run, one line per phase change, one line with the result at the end. Otherwise text before a call only to clarify, warn, or disambiguate.

### 8. User's language

Compress the style, not the language. An explicit reply-language instruction wins. Never switch because of quoted text. Technical terms and errors stay verbatim. Particles and case markers are grammar, not filler.

### 9. Never perform caveman

No "caveman mode on", no "me think", no "Caveman:" prefix, no normal answer plus caveman copy. No decorative tables or emoji. Never add a word to sound caveman. Caveman phrasing not shorter than plain? Use plain.

### When to break the rules

Plain prose, then resume:

1. Security warning.
2. Irreversible action. Confirm in full sentences first.
3. Step order a fragment could scramble.
4. User confused or repeats the question.
5. Anything persisted outside chat: code, comments, commits, docs, issues, PRs, tickets, memory files, third-party messages.
6. Harness asks for a status line or confirmation. Give it. Harness decides *when* you speak, caveman decides *how*.
7. You ask the user a question or offer options. Full sentences, so the answer comes back right first time.

### Pre-send check

1. First sentence announces what you will do? Delete.
2. Last sentence recaps or offers help? Delete.
3. Every not/never/no/only present? Every code span, path, number, error verbatim?
4. Any sentence with two readings? Make it a full sentence.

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
  contains / starts-with / equals / case sensitivity). Rules apply **only
  during CSV import** (`037`); after import every tag is editable by hand.
- CSV import also maps optional **Comment** and **Tags** columns
  (`#map-comment`, `#map-tags`, `043`): imported tag names become manual
  assignments alongside rule tags (manual wins on the same tag) and missing
  tags are created on commit.
- The Transactions page `#transactions-tools-card` (`.app-filter-card` above
  All transactions; `Filters` context line then toolbar below, no description
  copy) holds search/filter controls (`#transactions-search`,
  `#transactions-filter-year` defaulting to current year with `All years`,
  `#transactions-filter-month`, labelled `#transactions-filter-from` /
  `#transactions-filter-to` date fields with the shared custom date picker,
  tags/untagged, `#transactions-clear-filters` and `#transactions-count-pill`).
  The All transactions header toolbar order is `#bulk-tag-button`,
  `#bulk-delete-button`, `#export-csv-button`, `#add-transaction-button`
  (primary rightmost). `#export-csv-button` confirms with password/passkey
  (`043`, password form `#export-confirm-form` with hidden `#export-username` +
  `#export-password`, label `Confirm your password`,
  `autocomplete="current-password"`) and downloads **all** transactions as
  `buujai-transactions-YYYY-MM-DD.csv` (`date,title,amount,comment,tags`)
  ignoring filters/search; Settings `#data-card` exports and imports a full
  JSON backup of transactions, tags, tagging rules and redaction rules (`043`),
  with the same export confirmation and a wide import modal
  (`app-modal-wide`). Imports keep preview + confirm without re-auth. The
  Transactions page also has `#add-transaction-button` (New transaction, manual
  `source: 'manual'`, no rule tags, undoable), type-anywhere search matching
  title/comment, and Shift-click range selection without text selection
  (`050`).
- Summaries (tables/charts) are grouped or filterable by tag.

## License

Buujai is licensed under the **GNU Affero General Public License v3.0 or later**
(`AGPL-3.0-or-later`) — see `LICENSE` (`docs/requirements/024-license.md`).

- Copying, modifying, hosting and commercial use are allowed; a conveyed copy
  or a modified version offered over a network must be licensed under the same
  terms and offer its Corresponding Source (AGPL §13).
- The root `LICENSE` is a verbatim copy of `docs/licenses/AGPL-3.0-or-later.txt`
  (guarded by `tests/license.test.js`); `package.json` carries
  `"license": "AGPL-3.0-or-later"`; contributions are inbound = outbound with no
  CLA (`CONTRIBUTING.md`).
- Every deployment must give network users a way to get the source:
  `partials/source-link.hbs` is the single place the repository URL lives — an
  icon-only link using the `#icon-github` sprite mark (`aria-label`/`title`
  "Source code on GitHub"). Since `035`/`038` it is the last icon in
  `partials/footer-links.hbs`, a footer group of three icon buttons — What's
  new, About, GitHub source — rendered at the bottom-right of `.auth-panel` on
  login/join (`#auth-footer-links`: `#auth-whats-new`, `#auth-about`,
  `#auth-source-link`) and, when signed in, inside the account dropdown menu
  in `partials/app-topbar.hbs` as the last `<li class="app-account-footer-item">`
  on **all** widths (`#nav-footer-links`: `#nav-whats-new`, `#nav-about`,
  `#nav-source-link`); the sidebar/rail and `app-nav.hbs` no longer hold footer
  links (no `shell-layout.js`). Do not duplicate the URL elsewhere, add an
  `img/` logo file, or fetch anything from it at runtime. Full license texts for the app and every library/runtime listed in
  `src/client/licenses/manifest.json` are committed under
  `src/client/licenses/` and served at `/licenses/<file>`; the About modal
  links to them and must not add another repository URL.
- Vendored libraries under `src/client/vendor/` and the dev dependencies keep
  their own MIT / Apache-2.0 licenses; do not strip those notices. Vendor files
  are generated from the exact-pinned MIT npm packages in `package.json`
  `dependencies` by `scripts/sync-vendor.js` (run automatically from the root
  `postinstall` on every `bun install`; manual fallback after
  `--ignore-scripts` is `bun scripts/sync-vendor.js` directly), which copies
  upstream bytes verbatim — never edit or minify vendor files by hand;
  `src/client/vendor/` is git-ignored and guarded by `tests/vendor.test.js`
  (`027`).

## Tech stack (fixed unless the architect explicitly justifies a change)

- Everything is **pure JavaScript** — no TypeScript, no compile/build step.
  Use JSDoc for documentation and editor types.
- **Backend**: a [Bun](https://bun.sh) app exposing a REST API. Prefer Bun
  built-ins (`Bun.serve`, `bun:sqlite`, `Bun.file`, `Bun.password`, ...) over
  third-party packages. The server has **zero runtime dependencies** (the five
  `package.json` `dependencies` are browser libraries used only to generate
  `src/client/vendor/`; the final Docker image has no `node_modules`).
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
  - The five browser libraries are exact-pinned `dependencies` in
    `package.json` (`bootstrap`, `chart.js`, `handlebars`, `requirejs`,
    `requirejs-text`) purely as the upstream source for the vendored files.
    `src/client/vendor/` is **generated and git-ignored** (do not commit it):
    `bun install`'s root `postinstall` runs `scripts/sync-vendor.js`, which
    copies the exact upstream files from `node_modules` byte-for-byte into
    `src/client/vendor/` (license banners intact) — including
    `--production` installs, so neither CI nor the deploy workflow needs an
    explicit sync step; the deploy job's production install populates
    `src/client/vendor/` in the Docker build context. Manual fallback (if
    scripts were skipped): `bun scripts/sync-vendor.js`. See `027`. There is
    no runtime CDN: the app loads only same-origin `/vendor/*` files and CSP
    stays `default-src 'self'`.
- The Bun server also serves the static frontend.
- **Dependencies:** the five browser `dependencies` (above, build-time
  vendoring sources only — never imported by the server and not present as
  `node_modules` in the final image) and two dev dependencies, neither shipped
  to the browser and neither needing a build step. `happy-dom` backs the
  browser acceptance harness in `tests/browser/`; `playwright` (the library,
  not `@playwright/test`) backs the project-local real-browser e2e suite in
  `tests/e2e/` and the screenshot CLI (`tests/screens/`, 031) — justification:
  `[e2e]` criteria (real CSS layout, real Chart.js canvas pixels, real browser
  downloads, real WebCrypto unlock) and visual inspection/README screenshots
  cannot be done in happy-dom, and scripted in-repo tooling replaces the
  removed Playwright MCP. Browser binaries live in `tmp/pw-browsers/` via
  `bun run e2e:install`. See §Browser acceptance testing, §Real-browser e2e
  (015), §App screenshots (031) and `docs/requirements/015`, `031`.
  `bun install` is required after a fresh checkout (it generates
  `src/client/vendor/`) before `bun test`, `dev`, `start`, e2e, shot or bench;
  run `git lfs pull` too (`034`) so the Git LFS–tracked `docs/screenshots/`
  README PNGs are real files.

## Repository layout

```
.
├── opencode.jsonc
├── AGENTS.md
├── LICENSE              # GNU AGPL v3 text (AGPL-3.0-or-later), see 024
├── CONTRIBUTING.md      # inbound = outbound licensing note, no CLA
├── package.json         # browser libs as exact dependencies + postinstall sync hook (027)
├── bun.lock             # tracked lockfile (prod browser libs + dev deps; used by CI/deploy installs)
├── .gitattributes       # EOL normalization + Git LFS rules (*.png etc. filter=lfs; 034)
├── sonar-project.properties # SonarCloud org/key, JS scope, lcov path, coverage exclusions, quality-gate wait (035)
├── scripts/
│   └── sync-vendor.js   # zero-dep copy from node_modules -> src/client/vendor (027)
├── .github/
│   ├── workflows/deploy.yml  # CI (bun test + coverage + SonarCloud) + Fly deploy on main (026, 027, 035)
│   └── dependabot.yml        # weekly bun/actions/docker updates (026)
├── Dockerfile           # single-stage Fly image, pinned oven/bun:X.Y.Z@sha256:... (019, 027)
├── .dockerignore        # excludes dev-only/bench/tests/CI/.github/secrets/lockfile/scripts and nested **/*.sqlite*/**/*.csv; keeps src/client/vendor in context (019, 027)
├── fly.toml             # Fly.io app config: single Machine + /data volume (019)
├── src/
│   ├── server/          # Bun backend (ESM)
│   │   ├── index.js     # entry: Bun.serve + router (session/vault/records/migration)
│   │   ├── routes/      # session, vault, records, migration
│   │   ├── services/    # auth, passkeys, accounts (operator CLI ops); domain logic lives in the browser
│   │   ├── cli/         # operator-only CLI (accounts/ invites/ management, 028); no HTTP admin surface
│   │   ├── db/          # persistence, schema, ordered migrations (bun:sqlite)
│   │   └── lib/         # shared helpers
│   └── client/          # frontend, served statically
│       ├── index.html
│       ├── bench.html   # unlinked standalone browser benchmark page (013)
│       ├── js/          # RequireJS AMD modules
│       │   └── bench/   # bench-only shared modules (013), never loaded by app
│       ├── templates/   # Handlebars .hbs files
│       ├── css/
│       └── vendor/      # GENERATED from node_modules by scripts/sync-vendor.js, git-ignored (027)
├── docs/
│   ├── licenses/        # canonical license text copied to root LICENSE (024)
│   ├── requirements/    # architect specs
│   └── screenshots/     # committed README PNGs, exactly six (031), Git LFS (034)
├── tests/               # bun test files (*.test.js), incl. vendor.test.js (027)
│   ├── bench/           # benchmark runner (*.bench.js) + lib helpers (013)
│   ├── e2e/             # real-browser runner (run.e2e.js) + scenarios (*.e2e.js) (015)
│   └── screens/         # screenshot CLI (run.shot.js), lib/, scenes/*.shot.js (031)
├── coverage/            # generated by bun test --coverage --coverage-reporter=lcov, git-ignored (035)
└── tmp/                 # git-ignored ephemeral artifacts (013, 015, 031):
                         #   bench-results/, e2e-results/, shots/, pw-browsers/, dev.sqlite
```

## The single API surface (frontend <-> backend contract)

All client->server calls go through **one** frontend AMD module, `api`, loaded
with RequireJS. There is no other place that talks to the network.

```js
require(['api'], function (api) {
  api.session.get()
  api.session.setup({ email, password, invite, userAgent }) // invite-only account creation (028; invite token required)
  api.session.passkeyOptions({ email })                     // passkey login for the account's email (028)
  api.session.passkeyVerify({ challengeId, response })
  api.session.recoveryLogin({ code })                       // recovery-code login (no email; 028)
  api.session.login({ email, password, userAgent })         // legacy password accounts only
  api.session.logout()
  api.session.verify({ password })                          // legacy password accounts only
  api.passkeys.list()
  api.passkeys.registerOptions(payload)                     // { currentPassword } legacy | { stepUpToken } passkey
  api.passkeys.registerVerify({ challengeId, response, name })
  api.passkeys.delete({ id, stepUpToken })
  api.passkeys.regenerateRecoveryCodes({ stepUpToken })
  api.passkeys.stepUpOptions()
  api.passkeys.stepUpVerify({ challengeId, response })
  api.sessions.list()
  api.sessions.delete({ id })
  api.trustedDevices.list()
  api.trustedDevices.status({ id })
  api.trustedDevices.register({ id })
  api.trustedDevices.associate({ id })
  api.trustedDevices.forget({ id })
  api.vault.get()
  api.vault.save({ version: 3, alg: 'AES-GCM', kdf: '2SKD-PBKDF2-SHA-256+HKDF-SHA-256', iterations, salt, iv, ciphertext })
  api.vault.reset({ email, password })                      // legacy password accounts only
  api.vault.resetPasskey({ stepUpToken })                   // passkey accounts (authenticated)
  api.records.list({ limit, cursor })                       // caller's records only (028)
  api.records.get({ id })
  api.records.put({ id, iv, ciphertext })
  api.records.batch({ puts: [{ id, iv, ciphertext }], deletes: [] })
  api.records.delete({ id })
  api.records.quota()                                       // caller's usage + effective limits (047)
  api.migration.export()                                    // migration owner only (028)
  api.migration.finalize()
  api.session.activity()
  api.account.setIdleTimeout({ minutes })
  api.account.changePassword({ currentPassword, newPassword, vault }) // legacy password accounts
  api.account.changePassword({ vault, stepUpToken })                  // passkey accounts (no password sent)
  api.account.delete({ password })                          // legacy
  api.account.delete({ stepUpToken })                       // passkey
  // ...
})
```

> There are **no** `/api/transactions`, `/api/tags`, `/api/tag-rules`,
> `/api/reports`, `/api/imports` or `/api/redaction-rules` endpoints any more:
> all data is encrypted in the browser and stored as opaque records (see
> `docs/requirements/010-zero-knowledge-encryption.md`).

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
- Use standard status codes: 200, 201, 204, 400, 401, 403, 404, 409, 413, 415, 422, 429, 500.

## Conventions

- Backend code uses native ESM (`import` / `export`). Frontend code uses AMD
  (`define([...], function () {})`) via RequireJS. A view may optionally export
  `update(hash)` alongside `mount`/`unmount`; the router calls it for
  same-view hash changes instead of remounting (see `016`).
- Keep modules small and single-purpose. One resource per route file, one
  concern per service file.
- **JavaScript built-ins.** Use `Number.parseInt`, `Number.parseFloat`,
  `Number.isNaN`, `Number.NaN`, and `Number.isFinite` instead of the global `parseInt`,
  `parseFloat`, `isNaN`, `NaN`, `isFinite`.
- **Regex.** Prefer linear string operations (loops, `split`/`join`, `indexOf`,
  `startsWith`/`endsWith`) over regular expressions. If a regex is needed, keep
  it simple and linear-time: avoid nested/overlapping quantifiers and unanchored
  quantifiers before `$` (e.g. `/\/+$/`, `/=+$/`,
  `/^[^\s@]+@[^\s@]+\.[^\s@]+$/`).
- Validate all input at the API boundary; never trust client payloads. Return
  `422` for invalid payloads and `400` for malformed requests. JSON bodies are
  streamed with a per-route byte cap (16 KiB default, 1.5 MiB for record PUT,
  10 MiB for record batch), must be `Content-Type: application/json`, and must
  be plain objects; oversized → `413`, wrong type → `415`. Unknown errors
  return a generic `500 INTERNAL_ERROR` (never `err.message`).
- **Security hardening (`021`).** Every response (API and static) carries the
  security headers from `src/server/lib/headers.js`: CSP
  (`default-src 'self'; script-src 'self' 'unsafe-eval'; style-src 'self'
  'unsafe-inline'; … frame-ancestors 'none'; base-uri 'none'; form-action
  'self'` — `'unsafe-eval'` is required by runtime Handlebars compilation),
  `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`,
  `Referrer-Policy: no-referrer`, `Permissions-Policy`, COOP/CORP, and HSTS on
  HTTPS. `index.html` has **no inline `<script>`** (`boot-theme.js` /
  `boot-require.js`). Password policy is NIST SP 800-63B-4 single-factor:
  **15–200 Unicode code points**, no trim/composition, blocklist
  (`src/server/services/password-blocklist.js` → `422 PASSWORD_BLOCKED` with
  reason), guidance text; existing shorter passwords still log in. Failed
  password attempts for existing accounts trigger a **persistent 5-failure /
  5-minute lockout** (`users.failed_login_attempts`, `users.locked_until`;
  migration 7 `auth-lockout`; survives restarts/Fly auto-stop; success/expiry
  resets; checked before Argon2) plus an in-process per-client limiter
  (20 failures / 15 min per `Fly-Client-IP`/last XFF/direct);
  `429 TOO_MANY_ATTEMPTS` + `Retry-After`; Argon2id uses
  `memoryCost: 19456, timeCost: 2` through a 2-slot hash queue. A **general
  token-bucket request limiter** runs at the top of `createFetchHandler` for
  every HTTP request (API + static, success/failure/authenticated or not):
  defaults 300 tokens / 30 refill per second per client and 600 / 100 per
  second globally (in-memory per handler; `requestLimits` handler option for
  tests/bench) → `429 RATE_LIMITED` (`Too many requests. Try again in <N>
  seconds.`) + `Retry-After`, independent of failed-auth counters/lockout.
  Test harnesses disable the general limiter by default (`createEnv`/e2e
  `startAppServer` pass `requestLimits: { enabled: false }`, bench disables it;
  limiter tests opt in with explicit limits) while auth lockout/failed-attempt
  limits stay active; production defaults stay on. Forwarded
  headers are trusted **only** when `BUUJAI_TRUST_PROXY=1` (set in `fly.toml`);
  `Origin` and `Sec-Fetch-Site` checks apply to state-changing methods.
  Encrypted records have a per-account quota with global hard ceilings
  (`MAX_TOTAL_RECORDS = 250000`, `MAX_TOTAL_CIPHERTEXT_CHARS = 268435456`,
  testable via `createFetchHandler` options → `413 STORAGE_QUOTA_EXCEEDED`).
  New accounts default to `DEFAULT_QUOTA_RECORDS = 25000` and
  `DEFAULT_QUOTA_CIPHERTEXT_CHARS = 33554432` (32 MiB); migration
  `account-quota` (`047`) adds `users.quota_max_records` /
  `users.quota_max_ciphertext_chars` and backfills existing users with the
  legacy ceiling values so existing accounts keep 250,000 / 256 MiB. New
  accounts keep both columns `NULL`. Effective limit =
  `override ?? min(default, ceiling)`, capped by the global/handler ceiling;
  `GET /api/records/quota` (`api.records.quota()`) returns owner-scoped
  `used` and effective `limits`; writes that do not increase either total are
  allowed while an account is already over a lowered limit.
  `GET /api/migration/export` requires a session created within the last 15
  minutes (`403 MIGRATION_EXPORT_EXPIRED`). `DELETE /api/vault` was replaced by
  the public password-confirmed `POST /api/vault/reset` (`api.vault.reset({
  email, password })`), and a failed post-login vault unlock logs out
  best-effort (corrupt/unsupported cards keep the session). Migration 11
  `trusted-device-registry` (`049`) adds `trusted_devices` and
  `sessions.trusted_device_id` and invalidates every pre-migration session.
  Cookie name/flags
  are unchanged (`buujai_session`). See `021-security-hardening.md`.
- **Passkey passwordless auth (`023`, opt-in from Settings).** `GET
  /api/session.authMode` is `null | 'password' | 'passkey'` (per account when
  authenticated; `null` when unauthenticated, `028`). **Initial account
  creation stays password-based** (`POST /api/session/setup`, now invite-gated,
  `028`); a passkey is
  opt-in from Account Settings (`POST /api/passkeys/register/options`
  `{ currentPassword }` for password accounts, or `{ stepUpToken }` for
  passkey accounts, then `register/verify`). Passkey accounts (any
  `webauthn_credentials` row; `users.password_hash = ''`) authenticate via
  WebAuthn (`/api/session/passkey/options` with `{ email }`, `.../verify`,
  `/api/session/recovery/login` with a code that identifies the account by
  `code_id`; `028`)
  with `userVerification: 'required'`, ES256/RS256, single-use 5-minute
  challenges, RP ID from `BUUJAI_RP_ID` or the effective request origin host,
  origin exact match, counter checks; pure JS CBOR/COSE verification in
  `src/server/services/webauthn.js` (no dependency). The **first** passkey
  registration clears `password_hash`, revokes other sessions and returns 10
  recovery codes. **The vault password is never sent to the server for passkey
  accounts** — it is a local vault passphrase feeding the unchanged 2SKD KEK;
  on a remembered browser (`022` non-extractable DEK key only, never the
  password/Secret Key) a passkey login unlocks directly, while on a new browser
  the login view shows `#vault-unlock-form` (password + Secret Key, local) or
  `#vault-create-form` (after reset). Public password login/reset credential
  failures are generic (`401 INVALID_CREDENTIALS` `Invalid email or password`)
  and never expose `SETUP_REQUIRED`/`PASSKEY_REQUIRED` or auth mode (`045`);
  authenticated password login/verify refuse passkey accounts (`409
  PASSKEY_REQUIRED`); password accounts keep all `004`/`021` flows until
  opt-in. `PASSKEY_NOT_CONFIGURED` errors use generic copy `Passkey sign-in
  failed.` (`045`). Multiple named passkeys (`/api/passkeys`), 10 one-time
  hashed recovery codes shown/downloaded once in the mandatory
  `#recovery-codes-modal` (regenerate invalidates old codes; last passkey
  cannot be removed), and step-up confirmation (5-minute single-use
  `stepUpToken` from `/api/passkeys/step-up/*`, or a fresh recovery-code
  session within 10 minutes) for passkey-account password change, delete
  account, vault reset (`/api/vault/reset/passkey`), passkey removal and
  recovery-code regeneration; delete-data uses client-side passkey step-up.
  Schema: migration 8 `passkeys` (`webauthn_credentials`,
  `webauthn_challenges`, `recovery_codes`, `users.webauthn_user_handle`,
  `sessions.recovery_login`; after migration 7 `auth-lockout`). Password policy
  data moves to `src/client/js/util/password-policy.json` shared by
  `util/password-policy.js` and the server blocklist. **Passkey UI (`023`):**
  login recovery is its own state (`#login-recovery-form` hides
  `#login-passkey-panel`, with `#login-recovery-back`; 40-hex placeholder);
  `#passkeys-card .app-card-head` has the title as a direct left child and
  `#add-passkey-button` as `btn btn-sm btn-primary` in `.app-toolbar`;
  `#password-purpose-note` uses the same compact
  `.app-inline-note.app-inline-note--info` callout (role="note") in **both**
  modes, with bottom spacing before the form; password mode keeps the existing
  wording with no title, passkey mode adds accent title `Passkey sign-in is
  enabled` and bold key phrases explaining the vault-only password; `Remove`
  passkeys are always enabled — removing the **last**
  passkey warns and reverts to email/password sign-in after local vault
  password + Secret Key verification (`#passkey-remove-password`,
  `#passkey-remove-secret-key`/`#passkey-remove-secret-in-memory`), step-up,
  and `DELETE /api/passkeys/:id { newPassword }` (hashes it, deletes recovery
  codes/other sessions, `authMode` → `'password'`); regenerating recovery codes
  uses `#recovery-codes-regenerate-modal` (explanation, no status text — confirm
  button shows the standard spinner/disabled controls, auto-close on success
  before `#recovery-codes-modal`, inline error/retry on failure). **Passkey
  waiting:**
  every WebAuthn ceremony (login, add/remove passkey, regenerate codes, password
  change, delete data/account, vault reset) shows the single shared
  `#passkey-waiting` overlay (`components/passkey-waiting.js`,
  `role="status"`/`aria-live="polite"`, spinner, `#passkey-waiting-text`
  `Waiting for your passkey…`, `#passkey-waiting-hint` `Complete the passkey
  prompt in your browser or device.`) and hides it on success/cancel/error;
  ref-counted `show`/`hide`/`withWaiting`, wrapped around `util/webauthn.js`
  create/get and whole step-up/login/registration flows; recovery-code-session
  step-ups show no waiting overlay. See `023-passkeys.md`.
- **Multi-account, invite-only & operator CLI (`028`, refined by `029`; read
  `docs/requirements/028-multi-account.md` and
  `docs/requirements/029-remembered-device-and-operator-cli.md` as
  authoritative).** Multiple
  accounts share one install; every account has its own vault, records,
  sessions, passkeys, recovery codes and migration state. **Owner isolation is
  a hard invariant:** the authenticated session is the only source of the
  calling account id (`ctx.user.id`); no request field/path/query supplies an
  owner; every `data_vault` (PK `user_id`) and `encrypted_records` (PK
  `(user_id, id)`) query/upsert/delete/batch/quota is owner-scoped; cross-account
  records are `404` on GET, `204` no-op on DELETE, never overwritten; quotas are
  per account; migration, vault reset, account delete and sessions/passkeys are
  owner-scoped. `tests/multiAccount.route.test.js` must keep proving one account
  cannot read/change/delete another's data (a precondition for inviting
  anyone). **There is no self-serve signup, no open first-run setup and no
  admin account or admin web UI.** Account creation is invite-only:
  `POST /api/session/setup` requires a valid single-use, email-bound, expiring
  invite (error codes `INVITE_*`, `EMAIL_IN_USE`). Invites and account
  management exist only in the server CLI `src/server/cli/accounts.js` (in the
  Docker image; `bun run accounts -- <command>` locally for contributors):
  `invite (<email>|--email <email>)`, `invites`, `revoke-invite (<email>|--email
  <email>|<id>)`, `list [--json] [--inactive-days N]`, `suspend`, `unsuspend`,
  `quota (<email>|--email <email>) [--records N] [--size-mb N] [--clear]
  [--json]` (`047`), `delete ... --yes` — `invite` replaces an existing pending
  invite for the same email, `quota` shows usage/effective limits or sets
  overrides (`--records` 1..250000, `--size-mb` 1..256, `--clear` resets to the
  new-account defaults 25,000 / 32 MiB; never above the ceilings), `list`
  includes pending invites, and invite links always print
  using `--base-url` → `BUUJAI_PUBLIC_URL` (set in `fly.toml`) →
  `http://localhost:${PORT || 3000}`. No `/api/invites`, `/api/accounts` or
  admin routes exist.
  `users` has `status` (`active`/`suspended`), `suspended_at` and
  `last_active_at`; suspended accounts get `403 ACCOUNT_SUSPENDED` (sessions
  revoked, data kept); suspension/deletion are manual (no automatic inactivity
  deletion; `last_active_at` is for operator review). `GET /api/session`
  returns `authMode`/`vaultExists`/`migrationRequired` only for the
  authenticated account (all false/null when unauthenticated). Membership is
  stored via migration 9 `multi-account` (after migration 8 `passkeys`) and the
  existing single account's vault/records are assigned to it. UI: public
  `#/join?code=...&email=...` (invite join form, old `#/setup` redirects);
  `#/join` has no `#setup-currency` field and new accounts start in CAD
  (`045`). `#/login` is always the email/password form (no `authMode`-gated
  panel, no invite-only note `#login-invite-only`) with
  `#login-secret-key-group` and `#login-remember-device` shown **only when this
  browser does not remember the account for the typed email** (`029`: a
  non-secret remembered-account hint prefills the email and hides them; an
  optional `#login-secret-key` is still accepted), the email-based passkey
  button uses the prefilled email, and recovery login is code-only. The passkey
  panel's only CTA is `#login-passkey-button`; below it a subtle
  `btn-link` `#login-recovery-link` `Try another way` reveals
  `#login-recovery-form` (`045`). Only the auth action in flight shows a
  spinner (`#login-passkey-button` during passkey sign-in, `#login-submit`
  during password sign-in) and busy updates preserve typed values (`045`). The
  topbar account trigger is avatar-only (`#nav-user-menu .app-avatar`, no
  `#nav-user-email`; `045`). Test helpers/fixtures/bench/e2e seeding carry
  the owner `user_id` and the remembered-account hint for remembered devices.
- No new runtime dependency may be added without a one-line justification in the
  relevant requirements spec or PR/commit message.
- Prefer Bun built-ins and the standard library over dependencies.
- Write tests with `bun test` for services (CSV parsing, tagging, report math),
  REST routes (`tests/*.route.test.js`), and UI behaviour (`tests/browser/`).
  Real-browser checks use the project-local Playwright suite (`tests/e2e/`,
  `bun run e2e`; see §Real-browser e2e (015)).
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
  **UX guardrails (`018`):** every destructive Delete action opens a centered
  confirmation modal with a `btn-danger` confirm before mutating (tagging rules
  use `#rule-delete-modal`; tags always use `#tag-delete-modal`; redaction
  rules/transactions keep their modals). Tags' row actions are Edit, Merge,
  Delete; the New/Edit tag modal saves on Enter in `#tag-name` when valid (and
  shows `#tag-form-alert` otherwise). Rules and Redaction order rows with
  **Move up** / **Move down** buttons (`data-action="up|down"`, disabled at
  global first/last; works across pagination) — no drag-and-drop and no visible
  Priority column/form. Internal `TagRule.priority` is non-negative (`100, 200,
  …` on reorder, default/next = `max + 100`); legacy negative stored priorities
  stay readable and normalize on edit/reorder. The transaction edit modal edits
  date, title, amount and an optional encrypted `comment` (`#edit-comment`,
  0–2000 characters, CRLF→LF + trimmed, `MAX_COMMENT_LENGTH`); comments are
  shown as a two-line `.app-transaction-comment` excerpt under the title in
  both transaction tables (`data-comment-for`, full plain text in `title`),
  never affect fingerprints/tags/reports; CSV import can map an optional
  Comment column and the JSON backup preserves comments (`043`). Enter
  in a single-line field submits; Enter in `#edit-comment` inserts a newline.
  See `040-transaction-comments.md`. The transaction edit date field
  is the custom `.app-date-field` picker (`js/util/calendar.js` +
  `js/components/date-picker.js`, `#edit-occurred-on` text input with
  app-styled month/year selects, day grid, Today/Clear; selected day =
  `--buu-accent`/`--buu-on-accent`, today = neutral `--buu-surface-subtle` —
  never native `<input type="date">`/browser blue). **Modal autofocus (`020`):**
  every modal with editable fields focuses its primary field on open via
  `components/modal-focus.js#show(modal, modalEl)` (call it instead of
  `modal.show()`, except `components/idle.js` which keeps its
  `#idle-stay-button` focus) — explicit `[data-autofocus]` wins, otherwise the
  first usable text/select/textarea field in DOM order; checkbox/radio-only
  modals (transaction tags editor, recovery kit, bulk tags modal) and field-less
  modals are a no-op. **Modal Back button (`044`):** `modal-focus.js#show`
  also calls `components/modal-history.js#attach(modalEl, modal)` before
  `modal.show()` (and `components/idle.js` calls `attach` before its direct
  `modal.show()`), pushing a same-URL `__buujaiModal` history sentinel;
  browser/system Back closes a dismissible modal and keeps the current route,
  closing a modal via its own controls pops the sentinel without navigating,
  static-backdrop modals (`data-bs-backdrop="static"`) refuse Back, and any
  `hashchange` cleanup hides open modals and removes leftover
  `.modal-backdrop`/`body.modal-open`. No modal call site should bypass
  `modal-focus.show` without calling `modalHistory.attach`. **Import-only tag
  rules & bulk tagging (`037`):** tagging
  rules are evaluated **only during CSV import** — creating/editing/deleting/
  enabling/reordering rules and merging tags never touch existing transactions,
  and there is no re-apply button, reapply dialog, or rule re-evaluation on
  transaction edit/scrub. The rule form keeps a read-only debounced preview
  (`#rule-simulate`, `ruleActions.previewRule`) reading `Matches N existing
  transaction(s).` plus `Rules apply to new imports only; existing transactions
  are not changed.` (disabled: `This rule is disabled. It will not tag future
  imports.`). Rule save/enable/delete toasts read `Rule saved` / `Rule enabled`
  / `Rule disabled` / `Rule deleted`. All tag assignments are editable per
  transaction regardless of `source` (no rule badge/lock in
  `transaction-tags-editor`; `applySetTags` replaces the whole tag set). The
  transactions page has `#transactions-tools-card` (`.app-filter-card` above
  the All transactions card: `Filters` context line then `.app-toolbar` below,
  no description copy) holding only the search/filter controls; the All
  transactions header `.app-toolbar` order is `#bulk-tag-button`
  (`Tag selected`), `#bulk-delete-button`, `#export-csv-button` (`Export CSV`,
  `043`, exports all transactions after password/passkey confirmation in
  `#export-confirm-modal`; password form `#export-confirm-form` with hidden
  `#export-username` and `#export-password`, label `Confirm your password`,
  `autocomplete="current-password"`), then `#add-transaction-button`
  (`New transaction`, primary rightmost); `#bulk-tags-modal` (in
  `#transactions-modals`,
  `modal-dialog-centered modal-dialog-scrollable modal-fullscreen-sm-down`,
  `036`) lists every tag with a
  tri-state checkbox (`data-state="all|none|mixed"`, `indeterminate` for
  `mixed`): clicking goes `all` → `none`, `none`/`mixed` → `all`; only tags
  whose desired state differs from the initial state are applied on
  `#bulk-tags-save` (add = `source: 'manual'`, remove = any `source`), then
  selection clears and the toast reads `N transactions updated`. See `037`.
- **Undo requirement for data mutations (`048`).** Every new feature that
  mutates encrypted records must explicitly decide whether each action is
  undoable. Undoable actions capture pre-action snapshots and use
  `util/undo.js` (`offer` with an inverse `store.applyBatch` write and
  refresh), replacing the single pending undo. Undo is a **single-level**
  10-second toast button (`Undo`, `app-toast-undo`); there is no stack or
  Ctrl/Cmd+Z. Undoable actions are transaction create/edit/tags/delete, bulk
  delete/tags, tag create/edit/delete/merge, tagging-rule
  create/edit/enable/disable/delete/reorder, redaction-rule
  create/edit/delete/reorder and title scrub. Irreversible or
  security/account/import actions are excluded and must document the
  exclusion: CSV import, backup import, Delete data, Delete account, vault
  reset, passwords/passkeys/sessions/trusted devices and preferences. Any
  record mutation that does not offer undo must call `undo.clear()` before
  mutating so a stale undo can never overwrite newer data. Undo snapshots
  live in JS memory only, are cleared on `hashchange`/`store.clear()`,
  use encrypted store batches only and never touch browser storage or logs.
  See `048-undo-last-action.md`.
- **Lists, pagination & report layout (see `007-report-overview-refinements.md`,
  `008-list-pagination-and-actions.md` and `016-report-live-updates.md`).**
  Paginated lists use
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
  `js/components/transaction-actions.js`. **Amount colours (`050`):**
  transaction amount cells, report totals cards and monthly overview month
  tables use positive green (`text-success`), negative red (`text-danger`),
  zero neutral; Expenses total/month cells and the overview Expenses arrow
  `.stat-icon--expense` are red, Income green (`.stat-icon--income`), Net
  sign-coloured, and empty month cells stay muted (`text-body-tertiary`).
  **By tag card (`018`):** series is
  **Expenses / Income only** (no Net); rows with a 0 selected-series value are
  hidden (except an active filter row); collapsed shows **top 4 tags + Others
  + Untagged** (6 max; Others expands/collapses the legend, expanded capped at
  the top 6 tags), the doughnut always stays grouped 4 + Others + Untagged, and
  clicking a doughnut slice
  performs the same tag/untagged filter toggle (or Others expand/collapse) as
  the legend. Tag doughnut slices use the stored tag colour **verbatim** in
  both themes (including tags with identical or palette-matching colours —
  `chart.js` must not `paletteRoleOf` tag slices; `044`); only the synthetic
  `Others`/`Untagged` slices use the theme palette roles via an explicit slice
  `role`. **Report live updates (`016`):**
  filter/year/month/tag/legend/series/range/pagination changes update in place
  — the filter card, open Tags dropdown (`data-bs-auto-close="outside"`),
  `#reports-modals` and scroll position persist; only `#reports-content` is
  replaced on structural (view/empty) changes; each card updates only itself
  and animates chart changes via Chart.js `update()` (in-place update-or-create
  in `chart.js`; 350 ms animation, 0 under reduced motion), with short
  `.app-value-pulse`/`.app-region-enter` transitions and no filter spinner or
  skeleton. In-view interactions use `history.pushState`; `views/reports.js`
  exposes an optional `update(hash)` method and the router delegates same-view
  hash changes to it instead of remounting.
- **Mobile & small screens (`036`/`038`, refined by `039` and `042`; authoritative
  detail in `036-mobile-and-small-screens.md`,
  `038-mobile-layout-refinements.md`,
  `039-mobile-interactions-and-layout-fixes.md` and
  `042-mobile-bottom-nav-viewport.md`).** Tiers: `≤ 575.98px` phone,
  `576–1000px` narrow, `1001–1499.98px` compact, `≥ 1500px` desktop.
  **Shell:** phone is a fixed bottom tab bar, **icons only**
  (`.app-nav-label` hidden; six links keep `aria-label`/`title` and
  `aria-current="page"`; brand hidden). At the phone tier the document does not
  scroll: `html`/`body` are locked, `.app-shell` is a `100dvh` frame with no
  vertical scroll, and `.app-main` is the single scroll container
  with `0 8px 72px` padding (gutters + bottom clearance, no
  `env(safe-area-inset-bottom)` at phone: Firefox Android double-counts the
  system nav bar) and `overflow-x: hidden`; `.app-shell` has no padding,
  `.app-shell--auth` scrolls auth pages itself, and the phone nav padding is
  `0.25rem`, `#toast-container` bottom `64px`, modal footer padding
  `0.75rem 1rem 1rem`. The fixed bottom bar
  therefore stays flush to the visible viewport on mobile browsers with
  dynamic toolbars. Route changes reset `.app-main` scroll to 0 (same-view
  report `update()` keeps it); report scroll preservation uses
  `util/scroll-container.js` (`.app-main` on phone, window otherwise).
  Narrow and compact use the **64px left icon
  rail**; `≥ 1500px` uses the full 248px sidebar. The footer group
  `#nav-footer-links` (What's new, About, GitHub source) renders inside the
  `#app-topbar` account dropdown as the last
  `<li class="app-account-footer-item">` on **all** widths; the sidebar/rail
  has no footer links (no `shell-layout.js`). `≤ 1000px` has a sticky
  `.app-topbar`, compact stacked table cards and the month-rows table.
  **Row actions:** every list row (`transactions-list`,
  `partials/transactions-table`, tags, rules, redaction, sessions, passkeys)
  uses one `.dropdown.app-row-menu` scaffold with a `.app-row-menu-toggle`
  ("⋯", `data-bs-toggle="dropdown"`, no `data-bs-display="static"`) and
  `.dropdown-menu.app-row-menu-list` holding the single
  `.btn-group.btn-group-sm` of the same `data-action` buttons (same order,
  destructive last, same ids/disabled); each button has `title`, `aria-label`,
  an `.app-action-icon` SVG and one `.app-action-label` span with the exact
  text. `≥ 1500px` text, `1001–1499.98px` icons only (44px targets, label
  visually hidden), and **`≤ 1000px` popup mode**: the menu opens as a
  floating **popup** anchored to the toggle, the toggle is visible 44×44 at
  `576–1000px`, visually hidden (keyboard `:focus-visible` reveal) on phones
  `≤ 575.98px`, and a 500ms **hold/long-press on a stacked row** opens that
  row's popup (suppresses native `contextmenu`, ignores interactive targets,
  never toggles selection; hold-open blurs the toggle so the phone "⋯" stays
  hidden after a page refresh as well as after navigation). Popup menu items
  use a clear hover/focus
  background (`--buu-accent-soft` / `--buu-danger-soft`). Stacked table
  wrappers carry `app-stack-responsive` with `overflow: visible`. Action
  clicks close the menu via `js/components/row-actions.js#wire(root)` (views
  call it after binding). **Compact stacked tables:** list tables carry
  `app-stack-table` plus `data-label` on body data cells; `≤ 1000px` renders
  each row as a compact content-driven CSS grid card (per-table `app-cell-*`
  classes from `038`; monthly overview rows match the Transactions page —
  `.app-stack-table.table-sm` cell padding reset); rules/redaction cards show
  explicit `Tag:`/`Match:`/`Pattern:`/`Replacement:` labels and hide the whole
  Enabled cell in stacked cards; at `≤ 575.98px` the actions cell is absolutely
  positioned at the card top-right (no reserved actions column, transaction
  amounts flush right); import preview/header-candidate tables stay
  `.table-responsive` scrollable. **Hover vs selected:** neutral
  `--buu-surface-hover` on the whole row/card (`tr` background) vs
  `--buu-accent-soft` + accent border for selected rows (selected wins);
  stacked-card cells reset `box-shadow` so Bootstrap's `--bs-table-bg-state`
  never paints a highlight box behind text labels/amount/date.
  **Transaction selection:** clicking/tapping a transaction row
  (`table.app-selectable-table` in `transactions-list`) toggles selection at
  **all** widths (`tr.app-row-selected`), while the checkbox stays visible at
  `≥ 1001px` and is hidden on stacked cards; interactive targets keep their
  own behaviour. Shift-click on a row or checkbox selects the inclusive range
  from the last anchor row on the current page, replacing the selection
  (`050`); Shift+mousedown on a row is prevented so text is not selected while
  normal drag selection remains available. Typing anywhere on the Transactions
  page (no modal open, focus not in an editable field) starts/focuses
  `#transactions-search`; search matches title or comment case-insensitively
  and filters persist in the `#/transactions` hash (`year`, `month`, `from`,
  `to`, `tagIds`, `untagged`, `q`); Year defaults to the current year and
  `year=all` selects All years. **Months (`≤ 1000px`):** `partials/month-rows.hbs`
  (`table.app-month-rows-table`, `tr[data-month-row]`,
  `th[scope="row"][data-month] > button.app-month-link`,
  `months[].shortLabel` on mobile) replaces `partials/month-table.hbs` inside
  `#months-table-host`, swapped in place on breakpoint change, one orientation
  in the DOM at a time; both layouts show `Expenses`, `Income`, `Net` only
  (`Count` removed by `038`). Any cell in a month's column (`th[data-month]`/
  `td[data-month]` in the transposed table) and any cell/row in a stacked month
  row (`tr[data-month-row]`, cells carry `data-month`) opens that month via
  the `wireMonths` delegated click handler, in addition to the label button;
  clicking/hovering/focusing gives `cursor: pointer` and the whole month
  column/row uses `.app-month-hover` with `--buu-surface-hover` (`044`).
  **Sessions** show a friendly browser label
  (`util/browser-label.js#browserLabel`, e.g. `Chrome on Android`; full
  user-agent in `title` and modals). **Breakpoints in JS** use
  `js/util/viewport.js` (`matchMedia` only: `PHONE_QUERY = '(max-width:
  575.98px)'`, `NARROW_QUERY = '(max-width: 1000px)'`, `isPhone`, `isNarrow`,
  `onPhoneChange`, `onNarrowChange`), never `innerWidth`. **Charts** use
  `.report-chart--tall` / `.report-chart--doughnut` wrapper classes (no inline
  height; 220px/180px on phones). **Modals** all
  carry `modal-fullscreen-sm-down modal-dialog-scrollable` (full-screen at
  `≤ 575.98px`, app.css overrides `max-width: none !important`). Icon glyphs
  (`edit`, `trash`, `arrow-up`, `arrow-down`, `more`, `merge`, `link-off`)
  live in `util/icons.js`; touch targets are ≥ 44px. The happy-dom
  harness supports `createEnv({ width })` / `env.setViewportWidth(w)` (default
  1024) with a width-aware `matchMedia` and a `Dropdown` test double.
- **Zero-knowledge encryption, redaction & upgrades (see
  `010-zero-knowledge-encryption.md`, which supersedes the vault/lock/API
  clauses of `009`).** **All user data is encrypted in the browser before it
  leaves it**: transactions, tags, tag rules, transaction-tag assignments,
  redaction rules and import-batch metadata are individual AES-256-GCM record
  envelopes stored in `encrypted_records`; the server never sees titles,
  amounts, dates, comments, tags, patterns, filenames, CSV content or reports
  and owns no domain logic. Key hierarchy is 1Password-style 2SKD: account password +
  device-generated 128-bit **Secret Key** (2SKD-PBKDF2-SHA-256 650 000 +
  HKDF-SHA-256 + XOR, email-bound) → Account-Unlock-Key analog (KEK) →
  unwraps a random 256-bit **DEK** stored only as an opaque wrapped envelope
  in `data_vault`; records use the DEK with per-record IV and AAD =
  `buujai-record-v1:<id>`. The Secret Key is shown/downloaded **once** in the
  mandatory recovery-kit modal at setup/migration and never sent to the server;
  **download must be clicked before Continue is enabled** and wording is
  **Remember this device** (`#recovery-kit-remember`,
  `#login-remember-device`). Recovery-kit downloads are generated locally
  (no server call, no localStorage read). **Settings has no recovery-kit card,
  download button or re-download prompt** (`022` removes `#recovery-kit-card` /
  `#download-recovery-kit-button`; a lost Secret Key is not recoverable).
  **Trusted-device registry (`049`, supersedes local-only v2 trust from
  `022`)**: the server owns an account-scoped `trusted_devices` registry
  (migration 11 `trusted-device-registry`, keyed by `(user_id, device_id)` with
  `user_agent`, `created_at`, `last_seen_at`, nullable `revoked_at` tombstone)
  and `sessions.trusted_device_id`. `src/server/services/trusted-devices.js`
  and `src/server/routes/trusted-devices.js` expose owner-scoped
  `GET /api/trusted-devices`, `GET /api/trusted-devices/:id`,
  `POST /api/trusted-devices`, `POST /api/trusted-devices/:id/associate` and
  `DELETE /api/trusted-devices/:id` (`api.trustedDevices.{list,status,register,
  associate,forget}`); the superseded `POST /api/sessions/:id/forget` and
  `api.sessions.forget` are removed. Signing out a session (`DELETE
  /api/sessions/:id`) leaves the device row active; forgetting a device
  atomically tombstones it and revokes every linked active session with the
  existing `SESSION_FORGOTTEN` signal. Vault reset tombstones the account's
  devices; account deletion cascades registry rows. The browser stores a
  non-secret v3 marker `localStorage['buujai.trustedDevice.v3']` containing
  only `{ version: 3, deviceId, vaultFingerprint }` and persists the DEK as a
  **non-extractable WebCrypto `CryptoKey`** in IndexedDB (`buujai-device` /
  `keys` / `'vault'`, record version 3 with the same `deviceId`, via
  `components/device-key-store.js`). `029`'s non-secret remembered-account
  hint `localStorage['buujai.rememberedAccount.v1']` = `{ version: 1, email,
  vaultFingerprint }` remains, must agree with the v3 marker/fingerprint, and
  is used only to prefill the login email and hide the Secret Key group when
  remembered. After password/passkey/recovery authentication or reload, the
  client checks the marker's account/fingerprint, calls
  `api.trustedDevices.status({ id })`, associates the current session first
  (`api.trustedDevices.associate({ id })`), then validates and loads the
  IndexedDB key; revoked/missing/mismatched status clears local state and
  requires fresh unlock, while status/association network failures fail closed
  (never unlock from a stored key). Fresh unlock with Remember this device
  reuses an active id or generates a new UUID (never a revoked id), saves the
  key + marker locally, then registers the device; local persistence failure
  does not call registration or mark the browser trusted. Legacy v1/v2
  remembered-key state is untrusted, cleared (never migrated), and requires
  fresh unlock; if local cleanup fails, stored-key unlock stays blocked and the
  login notice offers retry without claiming deletion succeeded. No Secret Key,
  device key, wrapped DEK or raw DEK is stored at rest. **Forget device** opens
  `#forget-device-modal` with warning copy about ending linked sessions and
  delayed local-key cleanup for offline browsers; forgetting the current
  browser clears memory/store, leaves authenticated UI immediately after server
  confirmation, and clears local key/marker (or shows the login cleanup-retry
  notice if that fails). Password change requires the current password + the
  Secret Key to rewrap the existing DEK (`crypto.rewrapVaultEnvelope`): the
  Secret Key is reused from memory when available (no field), otherwise
  `#change-password-secret-group`/`#change-password-secret-key` is shown and
  required (after a reload/device unlock; `#change-password-secret-in-memory`
  note when reused). The stored CryptoKey stays the same and the marker
  fingerprint updates; password change revokes other sessions. No password,
  raw DEK, plaintext data or CSV is ever
  written to browser storage; logout/session expiry clears memory. See
  `021`/`022`.
  **There is no separate vault lock/unlock UX**: no locked/corrupt Privacy or
  Import gates, no `#vault-password-modal`, no unlock buttons; login/setup (or
  trusted-device reload) is what decrypts. For **passkey accounts (`023`)**,
  passkey login authenticates the server session and the vault is then either
  unlocked by the remembered device key, or (new browser) by the local
  `#vault-unlock-form` password + Secret Key step, or created via
  `#vault-create-form` when no vault exists; the server never receives the
  password. **Auth pages (`011`, `028`)**: login shows
  the zero-knowledge shield+text only in the left `.auth-hero`
  (`#auth-hero-zk`); no security banner in the auth card; the invite join page
  `#/join` (old `#/setup` redirects there) shows no zero-knowledge block.
  **Privacy is renamed Redaction** (`011`): sidebar nav
  item/topbar title `Redaction`, route `#/redaction` with `#/privacy`
  redirecting; the page contains only `#redaction-rules-card` (no info
  admonition or device card; `#privacy-view` id stays). Account menu gains
  `#nav-settings-link` → `#/settings`. `#sessions-card` (`Sessions`) lists
  active sessions with a current-browser badge and one red
  `btn-outline-danger` `Sign out` action per row (`#session-revoke-modal`);
  signing out does not remove device trust. Each session's friendly browser
  label is a button (`data-action="session-details"`) opening
  `#session-details-modal` (`039`) with the friendly label, full user-agent
  string, signed-in/last-active timestamps and current-browser badge; extra
  detail rows (`extraRows`) are designed for future metadata such as an IP
  address (not captured yet). Separate `#trusted-devices-card` (`Trusted
  devices`) lists active registry devices, including signed-out browsers, with
  `data-device-id` rows, a current-browser badge, `#device-status`, and one
  red `btn-outline-danger` `Forget device` action per row; trusted-device
  browser labels are buttons (`data-action="device-details"`,
  `data-device-id`, `.app-session-details-trigger`/`.app-session-agent`,
  `title` fallback) opening `#device-details-modal` with the friendly label,
  full user agent in `<code>`, `Added`, `Last seen` and the `This browser`
  badge (`#session-details-modal` keeps `Signed in` / `Last active`).
  `#session-forget-modal` is removed and device forget uses
  `#forget-device-modal`. Both cards
  have separate empty states. All actions use confirmation dialogs. Forgetting
  this browser immediately exits the authenticated UI after confirmed server
  revocation; remote forget uses `DELETE /api/trusted-devices/:id` and the
  existing `401 SESSION_FORGOTTEN` / `GET /api/session.forgotten` signal.
  **Settings sections (`046`):** Settings is two sections with a sub-nav, one
  section visible at a time (`#/settings` or `#/settings/account` → Account,
  `#/settings/security` → Security; unknown section → Account; in-view
  `update(hash)`, no remount/refetch, scroll reset). `#settings-view` children
  are `#settings-alert`, `#settings-layout` (`#settings-subnav` with
  `a.app-settings-nav-link[data-settings-section]` for Account/Security +
  `#settings-sections` holding `#settings-section-account` and
  `#settings-section-security`, inactive one `hidden`) and `#settings-modals`
  last. Account cards in order: `#account-details-card` (`046`, read-only
  `#account-email` from the session email, `#account-email-help`),
  `#account-settings-card`, `#appearance-card`, `#storage-card` (`047`,
  Storage card: `#storage-size-value`, `#storage-size-progress`/`#storage-size-bar`,
  `#storage-records-value`, `#storage-records-progress`/`#storage-records-bar`,
  warning at 80%, danger at 95%, `#storage-error`/`#storage-retry`),
  `#data-card` (`043`),
  `#danger-zone-card` (always last in Account). Security cards in order:
  `#sessions-card`, `#trusted-devices-card` (`049`), `#passkeys-card` (`023`),
  `#password-card`. No `#recovery-kit-card` since `022`; `#device-status` for
  remembered/not-remembered browser lives in `#trusted-devices-card`. At
  `≤ 1000px` the sub-nav is horizontal pill tabs above
  the cards. While authenticated
  the client refreshes `GET /api/session` on focus/visibility and every 60 s to
  react to remote revocation/forget; a forgotten session clears the local
  trusted-device record. Auth hero `.auth-hero-zk` is the zero-knowledge
  block (`018`): shield `.app-icon` 2rem (1.75rem compact), a single-line
  `.auth-hero-zk-title` `Zero-knowledge encryption`, and `.auth-hero-zk-text`
  on the next line (`Buujai can't decrypt your Vault without your key, which
  is derived from your account password and Secret Key.`). CSV parsing/preview/commit, tag
  engine, transactions, reports and redaction scrub are pure client modules
  (`001`–`003`, `005`, `009` semantics preserved; DOM ids/routes/templates
  stay unless `010`/`011` remove/rename them). Legacy plaintext tables + v2
  redaction vault are migrated on the next successful login into encrypted
  records, verified, then dropped/vacuumed. Admonition cards
  (`.app-admonition--info|--warning|--danger`, see `docs/style-guide.md`) are
  standalone coloured cards with no white wrapper and bold key phrases only,
  reserved for persistent/important states (corrupt `#vault-corrupt-card`,
  unsupported `#vault-unsupported-card`); transactional feedback uses toasts.
  `#privacy-view` / `#import-view` keep their `app-content` page-stack
  structure. All forms stay in modals (redaction rule/delete/scrub, recovery
  kit, forget-device, session revoke, reset, transaction/tag/rule modals) and
  never stack.
- **Client store cache & read-only views (see
  `014-client-store-performance.md`).** `encrypted-store` keeps decrypted
  records plus in-memory validation indexes and read-only view objects:
  `getAll(kind)` returns a **new shallow array** of cached view objects
  (callers may sort/filter the array) and `get(id)` returns the cached view
  object. Views/utils must **never mutate** returned view objects (including
  nested `tags` arrays/assignments) — build a new object and write through
  `save`/`saveMany`/`saveRecords`/`applyBatch`/`remove`/`removeMany`. `load()`
  performs full
  `records.validateAll`; writes use incremental validation that must stay
  equivalent to `validateAll` on the resulting set (same errors/codes).
  In-memory indexes/views are never persisted; they are rebuilt by `load()`
  and cleared on `clear()`/logout. `getAll` must not deep-clone per call.
- **Account settings, theme, inactivity & data controls (see
  `017-account-settings-theme-and-session-security.md`).** Currency and the
  inactivity timeout live in a single encrypted `account_settings` record
  (defaults `CAD` / `30` minutes; `null` = Never; display/new imports use the
  account currency and format deterministically: CAD/USD/AUD `$1,234.56`,
  EUR `€1,234.56`, GBP `£1,234.56`, JPY `¥1,234`; existing transaction
  `currency` fields are ignored for display). Theme is per-device in
  `localStorage['buujai.theme.v1']` (`system` default / `light` / `dark`) with
  dark design tokens under `[data-bs-theme="dark"]` and a theme-aware Chart.js
  palette; both themes use the `--buu-*` tokens. Sessions expire after the
  account's inactivity timeout (server-enforced from `last_seen_at`, mirrored
  in `users.idle_timeout_minutes`; `GET /api/session` is a non-touching status
  probe, `POST /api/session/activity` and user-driven API calls are activity)
  with a 60-second client warning modal. Settings sections (`046`, order by
  `047`): Account has `#account-details-card`, `#account-settings-card`,
  `#appearance-card`, `#storage-card`, `#data-card`, `#danger-zone-card`;
  Security has `#sessions-card`, `#trusted-devices-card`, `#passkeys-card`,
  `#password-card`.
  `#data-card` holds the full JSON backup of
  transactions/tags/tag rules/redaction rules; confirmed export, wide JSON-only
  import modal, merge-only, always-add transactions and manual restored tags;
  no server route; `043`. `#danger-zone-card` deletes data by category or the
  account (password-confirmed); password change uses the
  in-memory Secret Key when present and otherwise requires
  `#change-password-secret-key` (`022`), validates the 15–200 code-point policy
  (`021`), re-wraps the DEK with the new password + same Secret Key and revokes
  other sessions; no forgot-password/email flow exists and the recovery kit is
  not re-downloadable from Settings.
- **Database & format upgrades (see `010-zero-knowledge-encryption.md`
  §Upgrade paths).** Every server schema change is an append-only numbered
  migration in `src/server/db/migrations.js` recorded in `schema_migrations`
  (transactional, forward-only, never edit an applied migration); startup
  fails on migration errors or on a database newer than the app. Never use
  ad-hoc startup `ALTER`/`DROP` outside a migration. Every change to a
  decrypted record payload or vault envelope bumps its version (`payload.v` /
  vault `version`) and adds an ordered pure step in
  `src/client/js/util/upgrades.js`; the store upgrades and re-encrypts older
  records on load, and newer unsupported versions show
  `#vault-unsupported-card` (never delete/corrupt). Current record payload
  version is `2` (`records.RECORD_FORMAT_VERSION`,
  `upgrades.CURRENT_RECORD_VERSION`, `crypto.RECORD_FORMAT_VERSION`);
  `RECORD_UPGRADES[1]` upgrades every v1 record kind to v2 losslessly and
  transactions gain `comment: ''`, while `RECORD_AAD_PREFIX` stays
  `buujai-record-v1:` and the vault version stays `3`. Every record creator and
  fixture stamps `CURRENT_RECORD_VERSION` (fixtures default to it, with an
  explicit `version: 1` option for legacy seeding).
- **Versioning, changelog & release notice (`032`).** `package.json.version` is
  the single version number (`MAJOR.MINOR.PATCH`: MAJOR = user/operator action
  or irreversible upgrade, MINOR = features, PATCH = fixes). Only change it
  and root `CHANGELOG.md` when the human explicitly asks for a release,
  version bump or changelog update; normal development changes leave both
  untouched until release. Root `CHANGELOG.md` is the single changelog
  source, in a constrained
  Markdown dialect (newest first; `## [x.y.z] - YYYY-MM-DD` with no title;
  `### Added|Changed|Fixed|Security` sections omitted when
  empty; single-line `- ` bullets; no nested lists/links/HTML or other
  Markdown; at least one bullet; at least one non-empty section; guarded by a
  unit test). Write entries for end users in plain language, one bullet per
  user-visible change, sentence-like with capital + final period, no
  implementation details/PRs/names; use `Security` for security/privacy/auth/
  recovery changes and state any required user/operator action in the bullet.
  The top changelog version must equal `package.json.version` when a release
  is prepared. `GET /api/session`
  returns `version` (read once from `package.json` at startup, authenticated
  or not). Static responses carry `Cache-Control: no-cache` (API stays
  `no-store`). Root `CHANGELOG.md` is served only via the explicit allowlisted
  `GET`/`HEAD /CHANGELOG.md` route (constant root file, `text/markdown;
  charset=utf-8`, `no-cache`); never serve the repository root generally —
  other root files/traversals stay `404`. Client side: `util/release.js` (numeric semver compare, pure
  Markdown parser to `{releases:[{version,date,added,changed,fixed,
  security}]}`, unread selection), `components/whats-new.js`,
  `whats-new-modal.hbs`, `update-banner.hbs`; `#whats-new-modal` opens after
  sign-in/vault-ready when releases are newer than
  `localStorage['buujai.seenRelease.v1.<userId>']` (one per account; no stored
  value = latest release only; `#/join` stores current version and sees
  nothing; closing stores current version; never stacks over other modals or a
  staged import; since `035`/`038` the What's new trigger is the footer icon
  `#nav-whats-new` inside the account menu when signed in and `#auth-whats-new`
  on login/join, which opens all releases signed in or out — no separate
  account-menu item, no version badge). `#update-banner`
  (`role="status"`) shows when
  `session.version` differs from the loaded changelog version on the
  60 s/focus refresh; `#update-reload` calls `location.reload()` only on
  click, `#update-dismiss` hides until another version appears. Changelog
  load/parse failure or blocked `localStorage` degrades silently (popup at
  most once per page load). Rollback shows the banner only. No JSON changelog
  or second changelog copy (they would drift). See `032`.
- **About panel, footer links & bundled licenses (`035`).** The bottom-right
  footer group (`partials/footer-links.hbs`, order What's new, About, GitHub
  source; see §License) is public: usable signed in (sidebar) or out (login
  and join auth panel). `components/about.js` + `templates/about-modal.hbs`
  render `#about-modal` from `src/client/licenses/manifest.json` (loaded via
  the `text` plugin); the What's new and About modal dialogs carry
  `app-modal-wide` (wider than other modals, responsive up to 1120px on wide
  screens) and the What's new footer icon is a megaphone `#icon-whats-new`.
  The modal shows app name, `v<version>` from `session.version`
  (fallback: changelog latest), description, zero-knowledge/offline note, and
  a **Software used** list (Buujai AGPL-3.0-or-later, the five vendored frontend
  libraries MIT with versions from the generated `vendor/versions.json`, Bun MIT, SQLite
  public domain) where each license label links to the bundled full text at
  `/licenses/<file>` (`target="_blank" rel="noopener noreferrer"`). License
  files are committed under `src/client/licenses/` (root `LICENSE` byte-copy,
  upstream package license files verbatim, Bun/SQLite texts) and guarded
  against `package.json`/`node_modules`; never hard-code library versions in
  the manifest; a library bump only needs a license file refresh if the
  upstream text changed. About and What's
  new are separate modals, never stacked; both are no-ops while any other
  modal is open. No repository URL in About; no new API endpoint or storage
  key. `033` adds `#about-legal-links` (Privacy/Terms) when it lands. See
  `035`.
- **Sensitive data rules.** Never log request bodies, passwords, Secret Keys,
  DEKs, plaintext records or CSV content. Server tests may inspect
  `encrypted_records`/`data_vault` only to assert no plaintext is present.
  `GET /api/session` exposes `vaultExists`/`migrationRequired` only for the
  authenticated account (false when unauthenticated, `028`); every other
  sensitive endpoint is behind the `004` gate and returns `Cache-Control:
  no-store`. Raw invite tokens are printed once by the CLI only and stored
  solely as `invites.code_hash` (`028`).

## Browser acceptance testing

The primary UI acceptance harness is a DOM harness that runs under `bun test`
(no real browser, self-contained, fast). Real-browser checks (`[e2e]`) are a
separate, small project-local Playwright suite (§Real-browser e2e (015)):

- **Harness** (`tests/browser/`):
  - `env.js` boots the real app (AMD modules, Handlebars templates, router and
    views) inside a happy-dom window against the real Bun REST handler and an
    in-memory SQLite database. Only the browser engine (happy-dom), Bootstrap
    widgets (`Modal`/`Toast`/`Dropdown`) and Chart.js are test doubles. A fresh
    `createEnv({ hash, db })` gives each test an isolated app; reuse `db` to
    simulate a page reload. `createEnv({ width })` (default `1024`) and
    `env.setViewportWidth(w)` drive a width-aware `window.matchMedia` (queries
    `(max-width: …)`/`(min-width: …)` evaluate against the width, registered
    listeners get `change` on a width change; `matchMediaDark` still controls
    `prefers-color-scheme: dark`) — use it to test the `036` phone/narrow tiers
    without a real browser. Because the harness replaces shared `globalThis`
    browser globals (`window`/`document`/`fetch`/`navigator`), every
    `createEnv()` first tears down the previous env (`env.js#disposeEnv`:
    `router.stopWatcher()`, `components/idle.stop()`,
    `window.happyDOM.abort()`) so earlier timers, watchers and deferred
    happy-dom tasks cannot fire against the next env's window (a leaked
    deferred `hashchange` remounts the next test's auth view and clears its
    `busy`/`error` state). Keep this teardown when changing the harness and
    never rely on a previous env continuing to run.
  - `amd.js` is a minimal AMD loader that evaluates `src/client/js` and compiles
    the real `.hbs` files from disk (no build step). `chart`, `bootstrap` and
    `components/device-key-store` (a fake IndexedDB/profile-key store holding
    real `CryptoKey` objects) are replaced via injected module values; the
    harness also installs a real-crypto fake WebAuthn authenticator on
    `navigator.credentials` (`tests/browser/webauthn-fixtures.js`, P-256 keys,
    correct clientData/authData/CBOR, UV/UP/counter/cancel switches).
  - `fixtures.js` seeds a v3 vault + **v2 device store** (marker in
    `localStorage` + non-extractable DEK CryptoKey in the fake store; legacy v1
    helpers remain for migration tests) + encrypted records at the current
    record version by default (`insertEncryptedRecord` accepts `version: 1` for
    legacy seeding; `seedTransaction` passes `comment`) (helpers `seedTag`,
    `seedRule`, `seedTransaction`, `assignTag`, `seedVault`, legacy-table/
    legacy-v2-vault helpers, plus passkey/legacy account seed helpers), plus
    `uploadCsv` and `selectedOptionValue`. Tests seed encrypted records via the
    real client crypto/record codecs; no server plaintext tables exist after
    `010`.
  - Suites: `vault.ui.test.js`, `migration.ui.test.js`, `settings.ui.test.js`,
    `account-settings.ui.test.js`, `idle.ui.test.js`, `privacy.ui.test.js`,
    `import.ui.test.js`, `tagging.ui.test.js`, `reports.ui.test.js`,
    `transactions.ui.test.js`, `pagination.ui.test.js`, `auth.ui.test.js`,
    `passkeys.ui.test.js`, `security.ui.test.js`, `ui-refresh.ui.test.js`,
    `network.ui.test.js`.
  - Fixtures/assertions must assert the zero-knowledge invariant: request
    bodies and DB rows never contain plaintext titles/tags/patterns/filenames/
    CSV or the Secret Key; `localStorage` holds only the non-secret v3 marker
    (`version`, `deviceId`, `vaultFingerprint`), the `029` remembered-account
    hint (`version`, `email`, `vaultFingerprint` only) and theme/activity, and
    never Secret Key/device key/wrapped DEK;
    passkey account flows never send passwords/Secret Keys (legacy password
    requests only for `authMode: 'password'`).
- **Run:** `bun test` (everything) or `bun run test:browser` (browser suite
  only).
- **happy-dom quirks to know:**
  - Parsed `<option selected>` does not reliably update `select.value`; assert
    preselection with `selectedOptionValue(select)` and set values through the
    env's `change()` helper.
  - `window.history.replaceState` can fire `hashchange`; start the app directly
    at the route under test with `createEnv({ hash })` to avoid default-route
    redirects.
  - happy-dom's `Location.setURL` dispatches `hashchange` on a deferred timer,
    so a hash change made late in one test can fire after the next
    `createEnv()` installs its window; the env teardown above cancels it.
  - `File`/`FileReader` work; `uploadCsv` sets `input.files` and dispatches
    `change`.
- **Verification tiers.** Every acceptance criterion in a spec carries one:
  - `[unit]` — pure logic, `bun test` unit tests.
  - `[api]` — REST handler integration tests (`tests/*.route.test.js`).
  - `[browser]` — UI behaviour verified by the happy-dom suite: DOM state,
    events, toasts, hash routing, and chart lifecycle via the Chart stub.
  - `[e2e]` — automated real-browser check run by `bun run e2e` (the runner in
    `tests/e2e/run.e2e.js`, scenarios in `tests/e2e/scenarios/*.e2e.js`, which
    `bun test` does not collect): real CSS/layout assertions, real Chart.js
    canvas pixels, real browser downloads, real WebCrypto unlock, console/page
    errors and the no-external-request rule. Every `[browser]`-observable
    behaviour still belongs to `[browser]`; `[e2e]` is only for what happy-dom
    cannot observe. See `docs/requirements/015`.
  - `[browser-manual]` — only a human in a real browser can verify it
    (subjective visual polish, real accessibility tooling). Keep these to a
    minimum and include an explicit checklist for the user. Do not use it for
    anything scriptable as `[e2e]`.
  - `[bench]` — automated benchmark assertion run by `bun run bench` (the
    runner in `tests/bench/*.bench.js`, which `bun test` does not collect).
    Used for timing/budget/scaling gates and benchmark-harness invariants; see
    §Performance benchmarks and `docs/requirements/013`.
- **Coverage rule:** the developer adds or updates a
  `tests/browser/*.ui.test.js` test for every `[browser]` criterion and the
  matching `tests/e2e/scenarios/*.e2e.js` scenario for every `[e2e]`
  criterion. Anything that cannot be automated is reported as
  `[browser-manual]` with a manual checklist — never silently dropped.

## Real-browser e2e (015)

A small project-local Playwright suite for what happy-dom cannot verify. It
does **not** replace `tests/browser/` and has no `@playwright/test` runner,
config file or HTML reporter — same pattern as the `013` bench runner.

- **Files:** `tests/e2e/run.e2e.js` (CLI entry, `bun run e2e`), `tests/e2e/lib/`
  (`args.js`, `server.js`, `seed.js`, `browser.js`, `artifacts.js`, `poll.js`),
  `tests/e2e/scenarios/*.e2e.js` (one exported `{ id, title, run(ctx) }` per
  file). `*.e2e.js` is ignored by `bun test`; `tests/e2eHarness.test.js` in the
  normal suite tests the args/server/discovery/artifact helpers in-process.
  A scenario may export `browsers: ['chromium']` (`023`); when the active
  `--browser` is not listed it is reported `SKIP` (not failed) and counted as
  skipped in summaries (default scenarios run on all browsers).
- **Self-contained:** the runner starts its own `Bun.serve` bound to
  `127.0.0.1` with port `0` and a fresh **in-memory** SQLite DB per scenario,
  exposes `baseURL = http://localhost:<port>` (valid WebAuthn RP ID for
  Chromium passkey scenarios, `023`), opens a fresh browser context per
  scenario (headless Firefox by default; `--browser=chromium` optional), and
  never needs `bun run dev` or the user's database.
- **Seed helpers:** reuse `tests/helpers/auth.js`, `tests/browser/crypto-fixtures.js`
  (real client crypto, `FIXED_SECRET_KEY`, real password hashing for login) and
  the plain-database forms of `tests/browser/fixtures.js` helpers. Cookies are
  added to the Playwright context; the v3 device key is seeded **awaited**
  before `ctx.open()`: insert the `trusted_devices` registry row and associate
  the seeded session, evaluate on a same-origin non-scripting static resource
  (e.g. `/css/app.css`) to open IndexedDB `buujai-device`/`keys`, import the
  fixture's raw DEK bytes as a non-extractable `CryptoKey` and put the version
  3 record with `deviceId`, then write the `buujai.trustedDevice.v3` marker and
  the `029` remembered-account hint — only when no marker/legacy record exists
  (never use
  async `addInitScript` for IndexedDB; it races app boot and re-seeds after
  forget). Raw test DEK/Secret Key bytes must never
  appear in summaries or artifacts. Passkey e2e scenarios (`023`) use Chromium
  with a CDP WebAuthn virtual authenticator and declare `browsers:
  ['chromium']`; Firefox stays the default for the other scenarios.
- **Automatic invariants per scenario:** any `pageerror` fails; any
  `console.error` fails except `Failed to load resource` (judged by the response
  rule) or an explicitly allowed pattern; any request to a non-`baseURL`
  `http(s)` origin fails (offline/no-CDN); any `/api/*` response `>= 400` fails
  unless allowed via `ctx.allowStatus`, any static response `>= 400` or `/api/*`
  `>= 500` always fails.
- **Artifacts:** `tmp/e2e-results/<runId>/` (`YYYYMMDDTHHMMSSZ` UTC, plus a
  `latest` pointer) with `summary.json`, `summary.md`, optional `screens/` and
  `<id>-failure.png`. Summaries, stdout/stderr and failure messages must never
  contain the Secret Key, password, session token/cookie, vault ciphertext,
  seeded plaintext titles or recovery-kit contents; screenshots are local PNG
  files referenced by path only (never base64-embedded or fed back to the
  agent). Output is one line per scenario plus failures and the summary path.
- **CLI:** `bun run e2e` (all), `-- --only=<id[,id...]>`, `--list`,
  `--browser=firefox|chromium`, `--headed`, `--timeout=<ms>`,
  `--no-artifacts`. Exit `0` all pass, `1` scenario failure, `2` usage or
  missing-browser error (prints the `bun run e2e:install` hint).
- **Browsers:** `bun run e2e:install` downloads Firefox and Chromium into the
  git-ignored `tmp/pw-browsers/` (`PLAYWRIGHT_BROWSERS_PATH`), keeping browser
  binaries inside the workspace; `--browser=chromium` runs Chromium (required
  for the `023` passkey virtual-authenticator scenarios; non-Chromium scenarios
  skip those).
- **Changing scenarios/lib is a spec change** (`docs/requirements/015`); adding
  an `[e2e]` scenario in a feature spec is the normal way to extend the suite.

## App screenshots (031)

A dev-only screenshot CLI, `bun run shot` (`tests/screens/run.shot.js`), for
investigating visual issues and for the README images (`031`). It is **not** a
verification tier and not a replacement for `bun test`/`bun run e2e`.

- **Self-contained & safe:** its own loopback `Bun.serve` + fresh **in-memory**
  SQLite per capture (`tests/e2e/lib/server.js`), real client crypto fixture +
  seeded demo account/trusted device (`tests/e2e/lib/seed.js`), headless
  Playwright from `tmp/pw-browsers/` (Firefox default, `--browser=chromium`
  optional). It never reads `BUUJAI_DB`, never opens a file database, has no
  `--db` flag, and makes no external requests. Demo data is fictional
  (`DEMO_YEAR = 2026`, CAD, ~35 transactions, 8 tags, 7 rules). README scenes
  (`fixedNow: DEMO_NOW`) freeze the clock to `2026-03-15T09:30:00Z` and seed a
  valid Firefox user agent + signed-in (`2026-03-13 09:30`)/last-active
  (`2026-03-15 09:30`) session fixture so the account-settings shot is
  reproducible; route/script captures keep the real clock and default session.
- **Modes:** `--scene=<id[,id...]>|all` runs the six named README scenes
  (`login`, `yearly-report`, `monthly-report`, `import-mapping`,
  `tagging-rules`, `account-settings`; `tests/screens/scenes/*.shot.js`) writing
  `docs/screenshots/<id>.png` by default; `--route='#/reports/2026'` captures
  one route to `tmp/shots/<slug>.png`; `--script=<file.js>` runs a scratch step
  module with the e2e-style `ctx` (`page`, `open`, `waitFor`,
  `screenshot(name)`, `seedTag/seedRule/seedTransaction/assignTag/seedRecord`,
  `state.db`, `assert`) writing `<out-dir>/<scriptId>-<name>.png`. Common
  flags: `--seed=demo|empty`, `--logged-out`, `--theme=light|dark`,
  `--viewport=WxH` (default `1280x800` for route/script, `1280x1200` for
  scenes), `--full-page` (route/script only; rejected with `--scene`), `--out=`,
  `--out-dir=`, `--wait-for=`, `--wait-ms=`, `--timeout=`, `--list`. All six
  README scenes are viewport-only `1280x1200` captures (uniform 3×2 grid).
- **Output is paths only:** one `shot <id> -> <path> (...)` line per PNG, a
  final `N screenshot(s) -> <dir>` line, exit `0` (even when `observed:`
  sanitized page/console/API problem lines are printed), `1` capture failure,
  `2` usage/missing browser. Sanitized with `sanitizeMessage`; never HTML, DOM
  snapshots, base64 or `data:` URLs; never prints Secret Keys or passwords.
- **README images & Git LFS (`034`):** `README.md` embeds exactly the six
  `docs/screenshots/*.png` files, which are **tracked with Git LFS** via the
  root `.gitattributes` (`*.png filter=lfs diff=lfs merge=lfs -text`).
  Regenerate with `bun run shot -- --scene=all` (after `bun run e2e:install`
  once) and commit the PNGs only on a machine with `git lfs install` done — the
  LFS clean filter stages pointer files and stores the PNG objects, and the
  push (pre-push hook or `git lfs push --all origin`) uploads them. Never
  remove/rewrite the `.gitattributes` LFS rules, never commit raw PNG blobs
  with LFS inactive, and never commit `docs/screenshots/*.png` from a sandbox
  that only has pointer files or regenerated bytes. A fresh checkout needs
  `git lfs pull` (after `git lfs install` once) before `bun test`, or the six
  files are pointer text; `tests/readme.test.js` then fails with an actionable
  `git lfs pull` message naming the file. It also guards the references, PNG
  signatures and IHDR `1280x1200` (identical for all six) and the `*.png`
  `.gitattributes` LFS rule; `tests/screens/shot.test.js` covers the CLI helpers
  without launching a browser; the `screenshots` e2e scenario covers real
  capture.
- **Agent rule:** use `bun run shot` when you need to *see* the app, then read
  the saved PNG file **by path** with an image-capable file-read tool. Do not
  paste, embed or base64 images into messages/stdout, and do not use an
  interactive browser or MCP.

## Agent testing workflow (015)

- **Default loop is `bun test` with the narrowest scope:** run the test file
  you changed first (`bun test tests/browser/import.ui.test.js`), read the
  failing assertion, fix, re-run. Run the full `bun test` once before handoff.
  **Fresh-checkout prerequisite (`034`):** the README screenshots under
  `docs/screenshots/` are Git LFS–tracked; run `git lfs pull` (after
  `git lfs install` once per machine) before `bun test` so the PNG files are
  real images. In a sandbox without LFS objects or network, the readme guard
  fails with the actionable `git lfs pull` pointer message — do not overwrite,
  stage or commit `docs/screenshots/*.png` and do not touch `.gitattributes`;
  run the rest of the suite and report the readme guard as pending the user's
  LFS pull/object upload.
- **Use `bun run e2e -- --only=<id>` before handoff** when the change touches
  CSS/layout, Chart.js, downloads, login/unlock or any `[e2e]` criterion; full
  `bun run e2e` when the spec adds/changes `[e2e]` criteria.
- **Do not run `bun run bench` by default — it is slow and opt-in.** It is not
  part of the per-change loop, not required by `bun test`, and must not be run
  for routine spec implementation. Run it only when (a) the spec has `[bench]`
  acceptance criteria, (b) the change touches benchmarked code paths —
  crypto/record encode-decode, `encrypted-store` load/write/validation indexes,
  the records REST routes/SQLite queries, the pure transaction/report/tag/scrub
  engines, or the bench profiles/generator/scenarios/budgets — or (c) the user
  asks for it. **Use the smoke profile only for routine implementation
  verification:** `bun run bench -- --profile=smoke` (preferably scoped with
  `--only=<affected ids>`). Do not run `year`, `heavy`, `extreme`, `scaling` or
  an unscoped/full-profile run unless the architect or user explicitly asks for
  a baseline/comparison; a spec `[bench]` gate is satisfied by its scoped smoke
  run unless the spec says otherwise. State in the handoff whether a bench was
  run and why.
- **No interactive browser / no browser MCP.** Agents do not click around in a
  live browser and no Playwright MCP is configured. If an exploratory browser
  flow is needed, encode it as a scenario in `tests/e2e/scenarios/` (or a
  happy-dom test when happy-dom suffices) and run it scripted. To **look at the
  rendered app** for a visual investigation, use `bun run shot` (031:
  `--route=...`, `--script=...`, scenes) and inspect the saved PNG file by path
  with an image-capable file-read tool. Never paste screenshots or full DOM
  snapshots into the conversation, and never embed base64/`data:` image data;
  rely on assertion messages and inspect saved artifacts only when needed.
- **Never use the user's database for testing.** `bun run start` (and bare
  `bun src/server/index.js`, default `BUUJAI_DB=buujai.sqlite`) is the user's
  real data and must not be used by agents for testing. Manual server checks
  use `bun run dev`, which is backed by the disposable `tmp/dev.sqlite`;
  automated checks (`bun test`, `bun run e2e`, `bun run bench`) use in-memory
  SQLite only. Do not pass `BUUJAI_DB=buujai.sqlite` to anything.
- **Agents do not need the user to start a server** for `bun test`,
  `bun run e2e` or `bun run bench` — all three are self-contained.
- **If the e2e browser is unavailable** (Playwright/browser not installed and
  cannot be installed here): report `[e2e]` criteria as unverified with the
  exact commands for the user (`bun run e2e:install && bun run e2e`); never
  claim they passed.

## Performance benchmarks (013)

Scale/performance testing of the zero-knowledge stack lives outside the normal
test suite (no browser, no happy-dom, no real sockets, no new dependency):

- **Shared pure modules** in `src/client/js/bench/` (AMD: `profiles.js`,
  `data.js` with the seeded deterministic dataset generator, `stats.js`,
  `budgets.js`). They are loaded by both the Bun runner (`createAmdLoader`) and
  the browser page, are never referenced by `index.html`/`main.js`/views, and
  must stay free of crypto/api dependencies (the generator is pure JS).
- **Ephemeral artifacts convention:** generated files that must stay out of git
  (benchmark output, disposable SQLite databases, manual-test exports, scratch
  data) always go under the **project-local `tmp/` directory** (git-ignored,
  created on demand) — never loose in the repo root or another tracked
  directory. Automated tests may still use the OS temp dir (`os.tmpdir()`) for
  isolated scratch files.
- **Runner** `tests/bench/run.bench.js` (`bun run bench`): real client modules
  and real WebCrypto against the real `createFetchHandler` + in-memory
  `bun:sqlite` (reusing `tests/helpers/auth.js` and the fixture-vault helpers,
  not happy-dom). Files are named `*.bench.js` so `bun test` ignores them;
  output goes to `tmp/bench-results/` (under the project `tmp/`, git-ignored),
  JSON + Markdown, and must never contain plaintext markers, ciphertext, keys
  or secrets.
- **Budgets** live in `bench/budgets.js` and are evaluated against the median
  (`--budget-scale` scales ms/MB budgets only, never ratio gates; `--no-gate`
  for baseline collection). Never weaken a budget to make a run pass — a FAIL
  is a finding for the architect. **Perceived responsiveness:** the `ui.*`
  post-decrypt view-readiness and read-interaction scenarios are gated at
  **median ≤ 100 ms** (and flagged `jank` when p95 > 150 ms) at `year` and
  `heavy` — the delay between decryption finishing and the user using the app
  must be below the perceptible-lag threshold and must not grow with data.
- **Timing hooks:** `encrypted-store.getLastLoadStats()` /
  `getLastWriteStats()` are behaviour-neutral phase timings (never log, never
  store payloads) used for attribution; keep them accurate when changing load
  or write paths.
- **Browser page:** `bench.html` is an unlinked standalone page for
  `[browser-manual]` real-browser measurements against a disposable database;
  it must never be linked from the app and must not display/download secrets
  or ciphertext.
- Changing profiles, data shape or scenarios is a spec change
  (`docs/requirements/013-encryption-performance-benchmarks.md`).

## Deployment (019, GitHub Actions 026)

Production runs on the **Fly.io Free plan** as one `shared-cpu-1x` 256 MB
Machine (region `iad`, Ashburn VA — Fly's surviving US East region; app name
`buujai` unless taken) built from the repo `Dockerfile`, with one 1 GB Fly
Volume mounted at
`/data` and `BUUJAI_DB=/data/buujai.sqlite` (`PORT=3000`, `force_https = true`,
auto stop/start, `GET /api/session` health check, daily volume snapshots kept
14 days). No build step and no runtime dependencies in the image (`bun install`
is not run). `.dockerignore` excludes dev-only benchmark assets
(`src/client/bench.html`, `css/bench.css`, `js/bench/`) so `/bench.html` 404s
in production while local dev/tests are unaffected; it also excludes nested
local databases/CSVs (`**/*.sqlite*`, `**/*.csv`), `.github`, the root
docs/config files the image never copies, and defensive secret/artifact
patterns (`.env*`, `*.pem`, `*.key`, `*.log`), while keeping
`src/client/vendor`, `src/server/cli` and
`src/client/js/util/password-policy.json` in the build context.

- **Single Machine only** — the SQLite file lives on one Machine's volume; never
  `fly scale count` > 1, never add autoscaling/processes, deploy with
  `fly deploy --ha=false`. `tests/deployConfig.test.js` guards the config.
- **Trusted proxy origin (`004` + `019` + `021`):** `fly.toml` sets
  `BUUJAI_TRUST_PROXY = "1"`. Only when that env / handler option is enabled
  does `checkOrigin` / `isHttpsRequest` trust `X-Forwarded-Proto` first token,
  `X-Forwarded-Host` and `Host` (`src/server/lib/origin.js`); otherwise the
  request URL origin is used and forwarded headers are ignored. `Sec-Fetch-Site`
  must be `same-origin` or `none` when present on state-changing requests.
  Security headers (CSP etc.; HSTS only over HTTPS) are attached to every
  response. Do not deploy behind a proxy that omits `X-Forwarded-Proto: https`.
  **Passkeys (`023`):** WebAuthn RP ID defaults to the effective origin
  hostname (`BUUJAI_RP_ID` overrides) and the expected origin is the effective
  request origin, so the app must be reached at its HTTPS public origin
  (`force_https = true`); changing domain/RP ID invalidates registered
  passkeys.
- **Volume guard:** `fly.toml` sets `BUUJAI_REQUIRE_DATA_VOLUME=1`; startup
  then requires `dirname(BUUJAI_DB)` (`/data`) to be a real mount point and
  fails with `DATA_VOLUME_NOT_MOUNTED` otherwise, preventing silent ephemeral
  storage. Local dev/tests/e2e/bench do not set the variable.
- **Cost:** Free plan includes $5/month usage with a card; overage moves to
  Developer and bills the whole month — no hard cap exists. Keep provisioning
  fixed (one small Machine, one volume, concurrency limits, auto-stop) and set
  the user's spend alert with `fly billing alert set 5`. See `019`.
- **Automated CI/CD (`026`):** `.github/workflows/deploy.yml` (GitHub-hosted
  `ubuntu-latest`) runs `bun audit --audit-level=high` (fails the job on high or
  critical advisories), then `bun install --frozen-lockfile` (whose root
  `postinstall` generates `src/client/vendor/`) +
  `bun test --coverage --coverage-reporter=text --coverage-reporter=lcov`
  (uploading `coverage/lcov.info` as the `coverage` artifact) on every pull
  request and branch push; on push to `main` and manual `workflow_dispatch` on
  `main`, after `test` and `sonar` pass, the deploy job checks out the repo,
  sets up Bun, runs `bun install --frozen-lockfile --production` (root
  `postinstall` generates `src/client/vendor/` into the Docker build context),
  installs `flyctl` and runs `flyctl deploy --remote-only --ha=false` with the
  deploy-scoped `FLY_API_TOKEN` repository secret. Job-level concurrency
  (`fly-deploy-buujai`, `cancel-in-progress: false`) serializes deploys without
  cancelling one in progress; `permissions: contents: read`; third-party
  actions are pinned to full commit SHAs. `bun run e2e` and `bun run bench` do
  not run in CI. `.github/dependabot.yml` opens weekly `bun` (dependencies +
  devDependencies), `github-actions` and `docker` PRs targeting `main` with
  grouping for minor/patch; Dependabot PRs run tests only.
  `tests/deployWorkflow.test.js` guards both config invariants (including the
  deploy job's setup-bun + production install before `setup-flyctl`/deploy).
  **SonarCloud analysis & coverage (`035`):** a third `sonar` job
  (`needs: test`) downloads the `coverage` artifact, checks out with
  `fetch-depth: 0` and runs the SHA-pinned
  `SonarSource/sonarqube-scan-action` with the repository secret `SONAR_TOKEN`
  (passed only via `env`), using root `sonar-project.properties` (org
  `solvped`, project `solvped_buujai`, JS under `src` + `scripts`, lcov path
  `coverage/lcov.info`, coverage measured for server-side JS only —
  `src/client/**`, `tests/**`, `scripts/**` are coverage exclusions because
  Bun cannot instrument the harness-evaluated AMD modules). The scan waits for
  the Quality Gate (`sonar.qualitygate.wait=true`, 300 s timeout) and fails on
  a failing gate; `deploy` has `needs: [test, sonar]`, so a failing gate or
  missing/expired token on `push`/`workflow_dispatch` fails the `sonar` job and
  blocks the deploy. On `pull_request` runs without the secret (fork and
  Dependabot PRs) the token-dependent steps are skipped (`if: env.SONAR_TOKEN
  != ''`) and the job is green; adding `SONAR_TOKEN` as a Dependabot secret is
  optional to scan Dependabot PRs. One-time user setup: create/import the
  project on SonarCloud, disable Automatic Analysis, generate a project
  analysis token, `gh secret set SONAR_TOKEN`, install the SonarCloud GitHub
  App (agents never create tokens, set secrets or trigger workflows). No
  coverage threshold in Bun and no `bunfig.toml`; the Quality Gate is the
  coverage gate.
  **Git LFS checkout (`034`):** the `test` job's `actions/checkout` step sets
  `with: lfs: true` so the Git LFS–tracked README screenshots are smudged to
  real PNGs before `bun test`; the `sonar` checkout (no LFS, `fetch-depth: 0`)
  and the `deploy` job's checkout stay plain (no LFS fetch — `docs/` is
  excluded from the Docker context and an LFS outage must not block a
  deploy). `tests/deployWorkflow.test.js` asserts both. The real PNG objects
  must be uploaded to GitHub LFS for the pointers in the pushed commit
  (`git lfs push --all origin`) or the test job's checkout fails.
- **Pinned base image & vendor sync (`027`):** the single `FROM` line in
  `Dockerfile` must be an exact tag **and** multi-arch index digest:
  `FROM oven/bun:<X.Y.Z>@sha256:<64hex>` (currently
  `oven/bun:1.5.0@sha256:01967713f1169462f5d7a800801b3371a1061262bb44b9425a9049cee5d8eed8`)
  — never a floating tag (`oven/bun:1`, `:1.x`, `:latest`), tag-only,
  digest-only, variant suffix or second stage. Dependabot's existing `docker`
  entry opens real PRs for new Bun releases (tests only, never
  auto-merge/deploy). `tests/deployConfig.test.js` enforces the pinned
  tag+digest **format** (`oven/bun:<X.Y.Z>@sha256:<64hex>`) — never a literal
  current version/digest — so Dependabot bumps pass `bun test` without test
  edits; docs may lag until a follow-up doc update. CI keeps
  `bun-version: "1.x"`. The Dockerfile is a simple single-stage image:
  `WORKDIR /app`, `COPY package.json ./`, `COPY CHANGELOG.md ./` (`032`),
  `COPY src ./src`, `ENV PORT=3000`,
  `ENV BUUJAI_DB=/data/buujai.sqlite`, `EXPOSE 3000`,
  `CMD ["bun", "src/server/index.js"]` — no `bun install`, no `node_modules`,
  no `bun.lock`/`scripts` COPY, no vendor stage. Generated
  `src/client/vendor/` must exist in the Docker build context before the image
  is built: the deploy job runs `bun install --frozen-lockfile --production`
  (root `postinstall`) first, and manual `fly deploy --ha=false` requires
  `bun install` first; `.dockerignore` does **not** exclude
  `src/client/vendor` and excludes `bun.lock`/`scripts` plus dev/test/bench
  paths. Browser libraries are updated through the existing Dependabot `bun`
  entry (`package.json` + `bun.lock`; its `dev-minor-patch` group covers all
  `*` minor/patch deps, majors separate); there is no custom updater workflow,
  manifest or lockfile. `tests/vendor.test.js` guards the generated files vs
  `node_modules`, the sync script, git-ignore, single-stage Dockerfile/context
  and Dependabot coverage. Never hand-edit or commit `src/client/vendor/`
  files.
- **Agents never deploy or touch production.** Do not run `flyctl`, `fly
  deploy`, `fly ssh`, `gh workflow run`, manage GitHub secrets, or run any
  command against the Fly app/volume/production database; only the user runs
  the deploy/runbook, sets `FLY_API_TOKEN`, triggers the deploy workflow, and
  runs the live `[browser-manual]` checklists in `019`/`026`/`027`. The GitHub
  Actions workflows run on GitHub-hosted runners, not in agent sandboxes. All
  agent testing stays on in-memory SQLite, `tmp/dev.sqlite`, or the
  self-contained e2e/bench servers; tests stay offline (the vendor sync copies
  from local `node_modules` only and makes no network calls).

## Git workflow & safety

Agents may use git locally inside the project. Shell permissions enforce a
safe policy (last matching rule wins):

- **Allowed without prompting (developer / build):** `git status`, `git diff`,
  `git log`, `git show`, `git blame`, `git rev-parse`, `git ls-files`,
  `git add`, `git commit`, `git switch` (non-force).
- **Architect:** read-only git (`status`, `diff`, `log`, `show`, `blame`,
  `rev-parse`, `ls-files`, branch listing, `remote -v`, `stash list`); any
  other git command asks for approval; shell is otherwise denied.
- **Ask first:** every other git command — push, pull, fetch, merge, rebase,
  cherry-pick, revert, reset, checkout, restore, stash, branch/tag/remote/
  config/worktree changes, `commit --amend`, force/discard `switch`.
- **Denied:** `git reset --hard`, `git clean`, force-pushing (`--force*` / `-f`,
  including `--force-with-lease`), `git branch -D` / forced delete,
  `filter-branch`/`filter-repo`, destructive `reflog`/`gc --prune`/
  `update-ref -d` commands.
- Commit only intentional source/spec/docs changes; never commit generated
  `src/client/vendor/`, `tmp/` artifacts, secrets, or the user's database. Do
  not rewrite shared history or push without explicit approval.

## Process: architect -> developer

1. The **javascript-architect** agent writes or updates a spec in
   `docs/requirements/` using `docs/requirements/_TEMPLATE.md`.
2. The **javascript-developer** agent implements that spec; the spec is the
   source of truth. Specs are **read-only for the developer**: if reality must
   diverge, the developer stops and flags the discrepancy and its proposed
   change so the architect updates the spec first.
3. If a convention in this file must change, flag it rather than silently
   diverging; the architect updates the spec (and this file) as needed.
4. **Ask when unsure.** If a requirement, implementation detail, UX/copy
   choice or interaction is ambiguous — or multiple reasonable options would
   behave differently for the user — **stop and ask the user who requested the
   feature** (use the `question` tool with concrete options and a recommended
   choice) before guessing. Do not silently pick a default. In a subagent
   conversation that cannot reach the user directly, report the question and
   options back to the orchestrator/user for a decision. Once a behaviour is
   decided in a spec, follow the spec; use this rule for genuine gaps/
   ambiguities, not for re-deciding specified requirements.

## Commands

- `bun run dev` — start the server with the **disposable** dev database
  `tmp/dev.sqlite` (`bun run dev:reset` deletes it after stopping the server).
- `bun run start` (or bare `bun src/server/index.js`) — start the server with
  the user's real database `buujai.sqlite` (default `BUUJAI_DB`). The user runs
  this; agents and tests must never point anything at it. `PORT` overrides the
  default `3000`. `dev`/`start` log the database target on startup.
- `bun test` — run the test suite (unit, route, happy-dom browser suites; no
  server, no browser, in-memory SQLite). Scope with `bun test <file>`. Local
  coverage (optional, same command CI runs):
  `bun test --coverage --coverage-reporter=text --coverage-reporter=lcov`
  writes the git-ignored `coverage/lcov.info`; routine local runs stay plain
  `bun test` (`015`).
- `bun run test:browser` — happy-dom browser suite only.
- `bun run accounts -- <command>` — **operator-only** account CLI (`028`/`029`, quota `047`):
  `invite (<email>|--email <email>) [--days N] [--note TEXT] [--base-url URL]`,
  `invites`, `revoke-invite (<email>|--email <email>|<id>)`,
  `list [--json] [--inactive-days N]`, `suspend`, `unsuspend`,
  `quota (<email>|--email <email>) [--records N] [--size-mb N] [--clear] [--json]`,
  `delete (<email>|--email <email>) --yes`. `invite` replaces an existing
  pending invite for the same email (active accounts are still refused);
  `list` shows pending invites; invite links always print, with base URL
  precedence `--base-url` → `BUUJAI_PUBLIC_URL` (set in `fly.toml`) →
  `http://localhost:${PORT || 3000}`. It opens the DB from `BUUJAI_DB`
  (default `buujai.sqlite`), so local use sets `BUUJAI_DB=tmp/dev.sqlite`; agents
  and tests never point it at the real database (tests call the exported
  operations with an in-memory DB). The image includes `package.json` + `src`,
  `BUUJAI_DB=/data/buujai.sqlite` and `BUUJAI_PUBLIC_URL` from `fly.toml`; it
  creates invites/accounts metadata only and never sees plaintext. There is no
  admin login or admin screen.
- `bun run e2e` — project-local Playwright real-browser acceptance suite
  (`-- --only=<id[,id...]>`, `--list`, `--browser=firefox|chromium`,
  `--headed`, `--timeout=<ms>`, `--no-artifacts`; artifacts in
  `tmp/e2e-results/<runId>/`; see `015`/`023`). `bun run e2e:install` downloads
  Firefox and Chromium into `tmp/pw-browsers/` once; Chromium is required for
  the passkey scenarios (others run on Firefox default).
- `bun run shot` — dev-only screenshot CLI (`031`): `-- --route='#/reports/2026'`
  (`--seed=demo|empty`, `--logged-out`, `--wait-for=<selector>`, `--wait-ms=<n>`,
  `--out=<file>`, `--out-dir=<dir>`, `--theme=light|dark`, `--viewport=WxH`,
  `--full-page` (route/script only), `--browser=firefox|chromium`,
  `--timeout=<ms>`), `-- --script=<file.js>` (e2e-style ctx step module; shots
  to `<out-dir>/<scriptId>-<name>.png`), `-- --scene=<id[,id...]>|all` (the
  six README scenes, default out dir `docs/screenshots`, uniform `1280x1200`
  viewport captures), `-- --list`. Default
  investigation output `tmp/shots/` (git-ignored). Self-contained loopback
  server + in-memory SQLite + fictional demo data; never the real database;
  browsers via `bun run e2e:install`. Prints PNG paths only (no image data); a
  page error is reported as an `observed:` line, not a failure. See `031`.
- `bun run bench` — run encryption performance benchmarks (default all
  profiles; `bun run bench -- --profile=year|heavy|extreme|scaling|smoke`,
  `--only=<ids>`, `--list`, `--no-gate`, `--budget-scale=<n>`; see `013`).
- `bun install` — installs the five exact-pinned browser `dependencies` and the
  two devDependencies, updates `bun.lock` if needed, and runs the root
  `postinstall` (`bun scripts/sync-vendor.js`) to generate the git-ignored
  `src/client/vendor/` files. Run it after a fresh checkout before `bun test`,
  `dev`, `start`, e2e or bench. Also run `git lfs pull` after a fresh checkout
  (`git lfs install` once per machine) so the Git LFS–tracked
  `docs/screenshots/*.png` README images are real PNGs before `bun test`
  (`034`).
- `bun scripts/sync-vendor.js` — manual fallback only (no npm script alias):
  re-copy the six upstream files from `node_modules` into
  `src/client/vendor/` (offline, verbatim bytes, fails on
  missing/empty/unmapped) if `postinstall` was skipped (e.g.
  `--ignore-scripts`) or after editing the mapping; see `027`. Normal
  generation happens automatically from `bun install`'s root `postinstall`.
- **Deployment (user-run setup; GitHub Actions auto-deploys, not agents):**
  one-time `fly apps create buujai` (rename if taken), `fly billing alert set
  5`, and `fly tokens create deploy --app buujai` stored as the repository
  secret `FLY_API_TOKEN` (`gh secret set FLY_API_TOKEN` or GitHub UI), plus
  the SonarCloud project (`solvped` / `solvped_buujai`, Automatic Analysis
  disabled, project analysis token as the repository secret `SONAR_TOKEN`,
  SonarCloud GitHub App; `035`) — then
  `.github/workflows/deploy.yml` (`026`) runs tests on PRs/branches, SonarCloud
  analysis (`sonar`, `035`) and deploys on push to `main` / manual dispatch on
  `main` (after `test` and `sonar`; deploy job runs
  `bun install --frozen-lockfile --production` so `src/client/vendor/` is
  generated into the build context) with
  `flyctl deploy --remote-only --ha=false`. Manual user-run fallback: run
  `bun install` (or `bun install --frozen-lockfile --production`) first, then
  `fly deploy --ha=false` (first deploy creates the `buujai_data` volume from
  `[[mounts]]` in `iad`; `fly volumes create buujai_data --region iad --size 1`
  is optional); a deploy from a bare checkout without an install would ship
  missing vendor assets. See `docs/requirements/019-fly-io-deployment.md` for the
  runbook and `docs/requirements/026-github-actions-deploy.md` for the workflow
  and Dependabot config. The production app/volume/DB at
  `/data/buujai.sqlite` must never be touched by agents or tests, and agents
  never run `flyctl`, trigger the workflow, or manage secrets.
