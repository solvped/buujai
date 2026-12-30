# 004 — Authentication & session gate

> Status: implemented
> Owner: javascript-architect
> Depends on: `001-csv-import.md`, `002-tagging-rules.md`, `003-reporting.md`
> (all endpoints defined there become authenticated)
> Related: `006-ui-refresh.md` — supersedes the visual shell/auth styling in
> §UI spec (split auth layout; `#nav-user-email`/`#logout-button` move to
> `partials/app-topbar.hbs`; ids and flows stay).
> `019-fly-io-deployment.md` — refines the `Origin` check to use the effective
> external origin when behind a trusted TLS-terminating proxy and resolves the
> `Secure`-detection deployment assumption.
>
> **Revised by `021-security-hardening.md`** — minimum account password becomes
> **15 Unicode code points** (NIST SP 800-63B-4 single-factor; max 200; code
> points; no trim/composition) with a common/context blocklist
> (`422 PASSWORD_BLOCKED`) and guidance; existing shorter passwords still log in
> (login/verify/delete/reset do not enforce the minimum). Failed password
> attempts on login/reset/verify/account endpoints are rate-limited
> (`429 TOO_MANY_ATTEMPTS` + `Retry-After`, checked before Argon2); Argon2id uses
> `memoryCost: 19456, timeCost: 2` through a 2-slot hash queue. Request bodies
> are capped and must be `application/json` (16 KiB default); unknown errors
> return generic `500` messages. Forwarded-header trust is gated behind
> `BUUJAI_TRUST_PROXY=1`; `Sec-Fetch-Site` is checked; every response carries
> CSP/security headers. `DELETE /api/vault` is replaced by public password-
> confirmed `POST /api/vault/reset`; failed post-login unlock logs out; the
> session cookie name/flags are unchanged (no `__Host-` rename). Read `021` as
> authoritative where it differs.
>
> **Superseded in part by `023-passkeys.md`** — `POST /api/session/setup`
> (password account) and password login/verify stay for `authMode: 'password'`
> accounts (including fresh setups); a passkey is **opt-in from Account
> Settings** (`POST /api/passkeys/register/options|verify`), and once registered
> (`password_hash=''`) the account authenticates via WebAuthn passwordless
> endpoints (`/api/session/passkey/options|verify`,
> `/api/session/recovery/login`); password login/verify then return `409
> PASSKEY_REQUIRED`. `GET /api/session` gains
> `authMode: null|'password'|'passkey'`; password/delete/vault-reset flows
> become mode-discriminated and sensitive passkey actions use step-up grants.
> `021` also adds persistent password lockout (5 failures → 5 min) for password
> accounts (migration 7) and `023` adds passkeys as migration 8. Read `023` as
> authoritative where it differs.
>
> **Revised by `045-login-passkey-and-account-ui-refinements.md`** — public
> password login/reset failures are always the generic
> `401 INVALID_CREDENTIALS` `Invalid email or password` (no visible
> `SETUP_REQUIRED`/`PASSKEY_REQUIRED`); the topbar account trigger is
> avatar-only (`#nav-user-menu .app-avatar`, no `#nav-user-email`); account
> setup has no currency field and starts in CAD; only the auth action in flight
> shows a spinner; recovery-code sign-in is behind a subtle `Try another way`
> link.

## Summary & motivation

`001`–`003` all assume a single implicit user and leave every endpoint open.
This spec puts a lock on the door: **one account per installation**, created
through a one-time setup screen, protected by an email + password, and proven
on every request by an **HttpOnly session cookie**. Every `/api/*` endpoint
except the four session endpoints requires a valid session; the SPA redirects
to `#/login` (or `#/setup` on first run) when it is not authenticated.

Because the app is single-account, **nothing is filtered by user**: all existing
queries keep working unchanged. `transactions.user_id` (reserved in `001`) is
filled in with the account id; no other table gains a user column.

## Goals

- One account per install: email + password, created on a first-run setup
  screen; setup closes permanently once the account exists.
- Password stored only as an **argon2id** hash via Bun's built-in
  `Bun.password` — zero new dependencies.
- Sessions stored server-side as `sha256(token)` in SQLite, proven by an
  `HttpOnly; SameSite=Lax; Path=/` cookie (plus `Secure` over HTTPS).
- The four session endpoints: `GET /api/session`, `POST /api/session/setup`,
  `POST /api/session/login`, `POST /api/session/logout`.
- A single gate in front of every other `/api/*` route returning `401
  UNAUTHENTICATED` when the session is missing, invalid, or expired.
- Same-origin CSRF protection: `SameSite=Lax` cookie + `Origin` check on
  state-changing requests.
- Frontend: `#/login` and `#/setup` views, redirect-to-login for protected
  routes, redirect back to the originally requested route after login, a
  session-expired notice, and a logout control.
- Existing tests keep passing: shared helpers authenticate route tests and the
  happy-dom harness by default.

## Non-goals

- **Multi-user / data isolation.** One account; no per-row ownership filtering.
- **Open registration or invitations.** Setup is one-time and then closed.
- **Password change, "log out everywhere", account deletion, profile editing.**
  Deferred (see §Open questions).
- **Password reset by email.** No mail transport exists.
- **OAuth / SSO / 2FA / passkeys.**
- **Rate limiting / lockout.** See §Open questions.
- **HTTPS termination.** The server assumes it is reached over HTTPS in
  production (reverse proxy); it only marks the cookie `Secure` when the
  request is HTTPS.
- **Remember-me / per-session naming / session listing UI.** One TTL for all
  sessions.
- **Audit log.**

## User stories & flows

- As the first user of a fresh install, I want a setup screen so that I can
  create my account without anything being pre-seeded.
- As the user, I want my data protected so that someone hitting the API
  without logging in gets nothing.
- As the user, I want to stay logged in across reloads and server restarts
  until my session expires or I log out.
- As the user, I want to be returned to the page I was trying to open after I
  sign in.
- As the user, I want to log out from the nav bar.

### Flow — first run (setup)

1. The browser opens any route. The app calls `GET /api/session` before
   rendering anything.
2. The response has `setupRequired: true` (the `users` table is empty). The
   router forces `#/setup` regardless of the requested hash.
3. The user enters **email**, **password**, **confirm password** and submits.
   Client checks email is non-empty, password ≥ 8 chars, and the two passwords
   match; mismatches show in `#auth-error` without an API call.
4. `POST /api/session/setup` creates the account, creates a session, sets the
   cookie, and returns the user. The app navigates to `#/` (or the `next` route
   if one was remembered); `#/` then resolves to `#/reports/<year>`.
5. From then on `POST /api/session/setup` returns `409 SETUP_CLOSED`.

### Flow — login

1. An unauthenticated visit to any protected hash (e.g. `#/reports/2026`) is
   redirected to `#/login?next=%2Freports%2F2026`.
2. The user submits email + password. `POST /api/session/login` returns `200`
   and sets the cookie.
3. The app navigates to the `next` route (if it is a safe internal path) or to
   `#/`, which resolves to `#/reports/<year>`.
4. Wrong credentials show `Invalid email or password` in `#auth-error` and
   stay on `#/login`.

### Flow — logout & expiry

1. The nav bar shows the account email (`#nav-user-email`) and a Log out button
   (`#logout-button`). Clicking it calls `POST /api/session/logout` and
   navigates to `#/login`.
2. If any API call later rejects with `{ code: "UNAUTHENTICATED" }` (session
   expired or revoked), the app clears its in-memory user, navigates to
   `#/login?next=<url-encoded current path>` and shows the notice "Your session
   expired. Please sign in again." in `#auth-notice`.

## Domain model

New tables, added to `src/server/db/schema.js` with `CREATE TABLE IF NOT EXISTS`
(idempotent migration, as in `001`).

### `User` — table `users`

| Field | Type | Required | Notes |
| ----- | ---- | -------- | ----- |
| `id` | integer PK | yes | autoincrement |
| `email` | text | yes | stored **trimmed and lower-cased**; `UNIQUE` |
| `password_hash` | text | yes | encoded hash from `Bun.password.hash` (argon2id) |
| `created_at` | text | yes | ISO-8601 UTC |

The single-account rule is enforced by `POST /api/session/setup` (refuses when
`SELECT COUNT(*) FROM users > 0`), not by a schema constraint.

### `Session` — table `sessions`

| Field | Type | Required | Notes |
| ----- | ---- | -------- | ----- |
| `id` | integer PK | yes | autoincrement |
| `user_id` | integer FK → `users.id` | yes | `ON DELETE CASCADE` |
| `token_hash` | text | yes | `UNIQUE`; 64-char hex `sha256(token)` |
| `created_at` | text | yes | ISO-8601 UTC |
| `expires_at` | text | yes | ISO-8601 UTC; `created_at + SESSION_TTL_DAYS` |

Indexes: `(token_hash)` (unique), `(user_id)`, `(expires_at)` for expiry GC.
The raw token is **never** stored — only its hash.

### Ownership of existing data

- `transactions.user_id` (reserved in `001`, nullable) is set:
  - **backfilled** to the account id when setup runs (`UPDATE transactions SET
    user_id = ? WHERE user_id IS NULL`), and
  - set to the account id for rows inserted afterwards (import commit).
- No other table gains a `user_id` column, and **no read query filters by
  `user_id`** — the install has exactly one account.

### Constants

| Constant | Value |
| -------- | ----- |
| `COOKIE_NAME` | `buujai_session` |
| `SESSION_TTL_DAYS` | `30` |
| `MIN_PASSWORD_LENGTH` | `8` |
| `MAX_PASSWORD_LENGTH` | `200` |
| `MAX_EMAIL_LENGTH` | `254` |
| `TOKEN_BYTES` | `32` (base64url → 43 chars) |

## API contract

Base path `/api`. Success `{ "data": ... }`; error
`{ "error": { "code": "...", "message": "..." } }`.

### Session transport

- On successful setup/login the server responds with
  `Set-Cookie: buujai_session=<token>; HttpOnly; Path=/; SameSite=Lax; Max-Age=2592000`
  and adds `; Secure` **only** when the request is HTTPS (the request URL is
  `https:` or `X-Forwarded-Proto: https`). Local `http://localhost` therefore
  works without the flag.
- The cookie value is the raw token (`base64url`, 43 chars); the DB stores only
  `sha256(token)` hex.
- The server reads the cookie from the `Cookie` request header and looks up
  `token_hash = sha256(token)`; a session is valid only if the row exists and
  `expires_at > now (UTC)`.
- `SameSite=Lax` blocks cross-site cookies on state-changing requests; as
  defence in depth, any `POST`, `PUT`, or `DELETE` under `/api/*` **whose
  `Origin` header is present** must match the request's **effective origin**,
  else `403 FORBIDDEN_ORIGIN`. The effective origin is built from the first
  `X-Forwarded-Proto` (`http`/`https` only) and `X-Forwarded-Host`/`Host`
  headers when present, falling back to `new URL(request.url).origin`
  (`019` §API contract defines the exact precedence and normalization).
  Requests without an `Origin` header (curl, tests, same-origin GETs) are not
  rejected.
- `PUT`/`DELETE` with an `Origin` mismatch is rejected the same way; `GET`
  requests are not origin-checked.

### `GET /api/session` (public)

- **Frontend call:** `api.session.get()`
- **Response `200`** — always, authenticated or not:
  ```json
  {
    "data": {
      "authenticated": true,
      "setupRequired": false,
      "user": { "id": 1, "email": "me@example.com", "createdAt": "2026-12-18T10:00:00Z" },
      "expiresAt": "2027-01-17T10:00:00Z"
    }
  }
  ```
  - `authenticated: false` → `user: null`, `expiresAt: null`.
  - No account exists yet → `setupRequired: true`, `authenticated: false`.
  - With an account and a valid cookie → `authenticated: true`,
    `setupRequired: false`.
- **Errors:** none (other than `500`).

### `POST /api/session/setup` (public, one-time)

- **Frontend call:** `api.session.setup({ email, password })`
- **Request:** `{ "email": "me@example.com", "password": "…" }`
- **Behaviour:** succeed only while `users` is empty; in one DB transaction
  create the user, create a session, backfill `transactions.user_id`, set the
  cookie. Any later call → `409 SETUP_CLOSED`.
- **Response `201`:**
  ```json
  {
    "data": {
      "user": { "id": 1, "email": "me@example.com", "createdAt": "2026-12-18T10:00:00Z" },
      "expiresAt": "2027-01-17T10:00:00Z"
    }
  }
  ```
  plus `Set-Cookie`.
- **Errors:** `422 INVALID_EMAIL` (missing, non-string, malformed, or > 254
  chars); `422 INVALID_PASSWORD` (missing, non-string, shorter than 8 or longer
  than 200 chars); `409 SETUP_CLOSED`.

### `POST /api/session/login` (public)

- **Frontend call:** `api.session.login({ email, password })`
- **Request:** `{ "email": "me@example.com", "password": "…" }`
- **Behaviour:** normalise email (trim + lower-case), look up the account,
  verify the password with `Bun.password.verify`. On success create a new
  session (a new token each time — previous sessions stay valid) and set the
  cookie.
- **Response `200`:** same shape as `setup` (`user`, `expiresAt`) plus
  `Set-Cookie`.
- **Errors:** `422 INVALID_EMAIL` / `422 INVALID_PASSWORD` for missing or
  non-string fields; `409 SETUP_REQUIRED` when no account exists yet;
  `401 INVALID_CREDENTIALS` for a wrong email **or** wrong password — identical
  code and message (`Invalid email or password`) so the response does not
  reveal which part was wrong.

### `POST /api/session/logout` (public)

- **Frontend call:** `api.session.logout()`
- **Behaviour:** if a valid session cookie is present, delete that session row
  and respond with `Set-Cookie: buujai_session=; HttpOnly; Path=/;
  SameSite=Lax; Max-Age=0`. Otherwise still succeed (idempotent).
- **Response `204`.**
- **Errors:** none.

### The gate

Applied to **every** `/api/*` request that is **not** one of the public
endpoints above (`GET /api/session`, `POST /api/session/setup`,
`POST /api/session/login`, `POST /api/session/logout`):

1. If a valid session cookie is present → continue; attach the user to the
   request context.
2. Otherwise → `401` `{ "error": { "code": "UNAUTHENTICATED", "message":
   "Authentication required" } }` **before route resolution**, so an
   unauthenticated request to an unknown `/api/nope` returns `401`, not `404`.
3. Expired sessions are treated as invalid and their row is deleted lazily
   (`DELETE FROM sessions WHERE expires_at <= now`); a startup GC does the same.
4. Static frontend assets (`/`, `/index.html`, `/js/*`, `/css/*`, `/vendor/*`,
   `/templates/*`) are **not** gated — the login screen needs to load.
5. Non-`/api` paths are never auth-checked by the API gate.

`UNAUTHENTICATED` is the only new error code the client treats specially (it
drives the redirect to `#/login`).

### Session lifecycle

- **Create:** `setup` and `login` insert a new `sessions` row; `token_hash` is
  `sha256(randomBytes(32))`; `expires_at = now + 30 days`.
- **Validate:** cookie token → `sha256` → lookup → check `expires_at > now`.
- **Revoke:** `logout` deletes that row; a deleted/expired row is simply an
  unauthenticated request on the next call.
- **Restart-survival:** sessions live in SQLite, so a server restart does not
  log the user out.
- **Concurrency:** logging in twice creates two independent sessions; logging
  out one leaves the other valid.

## Security rules

- **Passwords:** hashed with `Bun.password.hash(password, { algorithm:
  "argon2id" })`; verified with `Bun.password.verify`. Never trimmed, never
  logged, never returned in any response. Minimum length 8, maximum 200.
- **Emails:** normalised with `email.trim().toLowerCase()` before validation
  and storage; format check is a single `^[^\s@]+@[^\s@]+\.[^\s@]+$`; max 254
  chars. The response always returns the normalised form.
- **Token:** 32 random bytes via `crypto.getRandomValues` (or
  `Bun.randomUUIDv7`? no — use `crypto.getRandomValues`), base64url-encoded;
  only `sha256(token)` is persisted.
- **Timing:** when the email does not match any account, still run a
  `Bun.password.verify` against a fixed dummy hash before returning
  `INVALID_CREDENTIALS`, so the timing does not distinguish unknown email from
  wrong password.
- **No secrets in responses:** `password_hash` and `token_hash` never appear in
  API output or logs.
- **Cookie flags:** `HttpOnly` always; `SameSite=Lax` always; `Path=/` always;
  `Secure` when HTTPS.

## UI spec

### Routes & templates

| Route | Template | Contents |
| ----- | -------- | -------- |
| `#/login` | `templates/login.hbs` | Email + password form, error alert, submit with spinner |
| `#/setup` | `templates/setup.hbs` | Email + password + confirm-password form, error alert, submit with spinner |
| shared | `templates/partials/app-nav.hbs` (sidebar after `006`) | Sidebar navigation links (no user controls) |
| shared | `templates/partials/app-topbar.hbs` (added by `006`) | `#app-topbar-title`, `#nav-user-menu`, `#nav-user-email`, `#logout-button` when authenticated |

Form DOM ids (used by the browser suite):
- login: `#login-form`, `#login-email`, `#login-password`, `#login-submit`,
  `#auth-error`, `#auth-notice`.
- setup: `#setup-form`, `#setup-email`, `#setup-password`,
  `#setup-password-confirm`, `#setup-submit`, `#auth-error`.

### RequireJS modules

| Module | Responsibility |
| ------ | -------------- |
| `js/api.js` | Add `api.session.{get,setup,login,logout}` (thin wrapper; `request()` sends same-origin credentials) |
| `js/router.js` | Auth guard before every route: resolve `#/login` / `#/setup` / protected route from the session state |
| `js/views/auth.js` | Renders `#/login` and `#/setup`, handles submit, validation, error/notice display |
| `js/util/session.js` | Client-side session state: `{ user, authenticated, setupRequired, loaded }`, `refresh()` calling `api.session.get()`, `clear()` |

### Boot & guard behaviour

1. On app start the router waits for `api.session.get()` before rendering the
   first view.
2. `setupRequired === true` → force `#/setup` for any hash.
3. `authenticated === false` and route is protected → replace hash with
   `#/login?next=<url-encoded original path>` (unless the current route is
   `#/login` or `#/setup`). The `next` value is the hash path **without** the
   leading `#` — e.g. for `#/reports/2026` the query is `next=%2Freports%2F2026`.
4. `authenticated === true` and route is `#/login` or `#/setup` → replace hash
   with `#/`.
5. After a successful login/setup: navigate to the decoded `next` **only if**
   it is an internal hash path — it starts with `/` (optionally written with a
   leading `#`), is not `//…` or an absolute URL, and is not `/login` or
   `/setup`; prepend `#` when navigating. Otherwise go to `#/` (which the
   default route then resolves to `#/reports/<year>` per `003`).
6. Any API rejection with `code === "UNAUTHENTICATED"` → `session.clear()`,
   replace hash with `#/login?next=<url-encoded current path>`, show the notice
   `Your session expired. Please sign in again.` in `#auth-notice`.
7. `#logout-button` → `api.session.logout()`, then `session.clear()` and
   navigate to `#/login`.

### Events

| Event | Handler |
| ----- | ------- |
| `submit` on `#login-form` | validate, `api.session.login`, on success redirect per guard rule 5 |
| `submit` on `#setup-form` | validate (email non-empty, password ≥ 8, confirm matches), `api.session.setup`, on success redirect `#/` |
| `click` on `#logout-button` | `api.session.logout` → `#/login` |
| API rejection `code === "UNAUTHENTICATED"` | guard rule 6 |
| `hashchange` | router runs the guard before rendering |

### Bootstrap 5 components

After `006-ui-refresh.md` §006.2: full-screen split `.auth-layout` with a
branded `.auth-hero` panel (left) and a white `.auth-panel` / `.auth-card`
(right); `form-control` inputs with `form-label`, `btn btn-primary` submit with
`spinner-border spinner-border-sm` while busy, `alert alert-danger` for
`#auth-error`, `alert alert-warning` for `#auth-notice`. The account menu
(`dropdown`, `#nav-user-menu`, `#nav-user-email`, `#logout-button`) lives in
the app-shell topbar (`partials/app-topbar.hbs`), not the sidebar.

## Edge cases

- **Setup called twice** → `409 SETUP_CLOSED`; the second request changes
  nothing.
- **Two concurrent setup requests** → one wins (`201`); the other sees the
  user and gets `409`. The `users.email UNIQUE` constraint is the backstop.
- **Login before setup** → `409 SETUP_REQUIRED`; the UI routes to `#/setup`.
- **Wrong password vs unknown email** → identical `401 INVALID_CREDENTIALS`
  body, and verification runs against a dummy hash for the unknown email.
- **Email case/whitespace** → `" Me@Example.com "` logs in the same account as
  `me@example.com`.
- **Tampered or unknown cookie** → treated as unauthenticated (`401`); no 500.
- **Expired session** → treated as unauthenticated; the row is deleted lazily.
- **Logout with no session / bad cookie** → `204`, no error.
- **Logout in one browser** → other sessions remain valid until expiry.
- **Cookies disabled** → every request is unauthenticated; the SPA sits on
  `#/login`.
- **Server restart** → sessions survive (SQLite); still logged in.
- **API call with expired session mid-use** → first `401` triggers the guard:
  redirect to `#/login?next=…` + session-expired notice.
- **Unknown `/api/*` path while unauthenticated** → `401`, not `404`.
- **Unknown `/api/*` path while authenticated** → `404` (existing behaviour).
- **Static assets while unauthenticated** → `200` (login screen must load).
- **`Origin` mismatch on `POST`/`PUT`/`DELETE /api/*`** → `403
  FORBIDDEN_ORIGIN`; matching effective origin (including forwarded
  `X-Forwarded-Proto`/`X-Forwarded-Host` behind a trusted proxy, `019`) or
  absent `Origin` → allowed.
- **`next` is `/login`, `/setup`, an absolute URL, or protocol-relative
  (`//host/…`)**, with or without a leading `#` → ignored, redirect to `#/`.
- **Password shorter than 8 / longer than 200** → `422 INVALID_PASSWORD`.
- **Email > 254 chars or malformed** → `422 INVALID_EMAIL`.
- **Passwords are not trimmed** — leading/trailing spaces are part of the
  password.
- **Setup backfills** `transactions.user_id` for pre-existing rows (null → the
  account id); rows inserted later get the account id.
- **`GET /api/session` with `setupRequired: true`** returns `200` (not 409 or
  401), so the boot flow can decide where to route.
- **Cookie `Secure` flag** is absent on plain HTTP (localhost dev) and present
  when the request is HTTPS / `X-Forwarded-Proto: https`.

## Impact on existing tests (must be handled)

- **Route tests** (`tests/*.route.test.js`): every existing request now hits the
  gate. Add a shared test helper that seeds a user + session and returns the
  `Cookie` header; existing suites call it (or wrap the fetch handler in an
  authenticated client). No existing assertion should change.
- **Browser harness** (`tests/browser/`): `createEnv({ hash, db })` must seed a
  user + valid session and inject the `buujai_session` cookie into the
  happy-dom fetch requests by default, so `import.ui.test.js`,
  `tagging.ui.test.js`, `reports.ui.test.js`, and `network.ui.test.js` keep
  running as an authenticated user. Add an option (e.g. `auth: false`) for the
  auth suite to boot unauthenticated.

## Acceptance criteria

### Session primitives ([unit] — `tests/auth.test.js`)

- [ ] `[unit]` Given a password, when hashed with `Bun.password.hash` (argon2id)
      and verified, then `Bun.password.verify` returns `true`; a different
      password returns `false`.
- [ ] `[unit]` Given `" Me@Example.com "`, when normalised, then the result is
      `"me@example.com"`.
- [ ] `[unit]` Given `"not-an-email"` or `""`, when validated, then the result
      is invalid (`INVALID_EMAIL`).
- [ ] `[unit]` Given an email of 255 characters, then validation fails.
- [ ] `[unit]` Given a password of 7 characters, then validation fails
      (`INVALID_PASSWORD`); 8 and 200 are accepted; 201 fails.
- [ ] `[unit]` Given a generated token, then it is 43 base64url characters, and
      `sha256(token)` is 64 lowercase hex characters that does not equal the
      token.
- [ ] `[unit]` Given cookie serialisation over HTTP, then the header contains
      `HttpOnly`, `Path=/`, `SameSite=Lax`, `Max-Age=2592000`, and **no**
      `Secure`; over HTTPS it includes `Secure`.
- [ ] `[unit]` Given `Cookie: other=1; buujai_session=abc.def; x=2`, when
      parsed, then the session token is `abc.def`.

### API ([api] — `tests/session.route.test.js`)

- [ ] `[api]` Given a fresh database, when `GET /api/session`, then `200` with
      `authenticated: false`, `setupRequired: true`, `user: null`.
- [ ] `[api]` Given a fresh database, when `POST /api/session/setup` with a
      valid email and password, then `201`, a `Set-Cookie` header with
      `HttpOnly`/`SameSite=Lax`/`Path=/`, and the body contains `user` and
      `expiresAt`.
- [ ] `[api]` Given an existing account, when `POST /api/session/setup` again,
      then `409 SETUP_CLOSED`.
- [ ] `[api]` Given a malformed email, when `POST /api/session/setup`, then
      `422 INVALID_EMAIL`.
- [ ] `[api]` Given a 7-char password, when `POST /api/session/setup`, then
      `422 INVALID_PASSWORD`.
- [ ] `[api]` Given a fresh database, when `POST /api/session/login`, then
      `409 SETUP_REQUIRED`.
- [ ] `[api]` Given an account, when `POST /api/session/login` with the right
      password, then `200` and a new session cookie; the previous session (if
      any) still works.
- [ ] `[api]` Given an account, when `POST /api/session/login` with the wrong
      password, then `401 INVALID_CREDENTIALS`.
- [ ] `[api]` Given an account, when `POST /api/session/login` with an unknown
      email, then `401 INVALID_CREDENTIALS` with the **same** `message` as the
      wrong-password case.
- [ ] `[api]` Given `" ME@EXAMPLE.COM "` as the login email, then login
      succeeds against the stored `me@example.com`.
- [ ] `[api]` Given a valid session cookie, when `GET /api/session`, then
      `authenticated: true`, `setupRequired: false`, and the `user` object.
- [ ] `[api]` Given a valid session cookie, when `POST /api/session/logout`,
      then `204`, the `Set-Cookie` clears the session (`Max-Age=0`), and a
      following `GET /api/session` with that cookie reports
      `authenticated: false`.
- [ ] `[api]` Given no cookie, when `POST /api/session/logout`, then `204`.
- [ ] `[api]` Given no cookie, when `GET /api/tags`, then `401 UNAUTHENTICATED`.
- [ ] `[api]` Given a valid session cookie, when `GET /api/tags`, then `200`.
- [ ] `[api]` Given a session row whose `expires_at` is in the past, when
      `GET /api/tags` with that cookie, then `401 UNAUTHENTICATED`.
- [ ] `[api]` Given no cookie, when `GET /api/does-not-exist`, then `401`
      (gate runs before route resolution).
- [ ] `[api]` Given a valid cookie, when `GET /api/does-not-exist`, then `404`.
- [ ] `[api]` Given no cookie, when `GET /`, then `200` (static frontend is
      public).
- [ ] `[api]` Given a valid cookie, when `POST /api/tag-rules` with
      `Origin: https://evil.example`, then `403 FORBIDDEN_ORIGIN`; with the
      request's effective origin (own origin, or the forwarded origin behind a
      trusted proxy — see `019`), then it succeeds normally.
- [ ] `[api]` Given a fresh database with no account, when `POST
      /api/session/setup` runs, then existing `transactions` rows have
      `user_id` set to the new account id.
- [ ] `[api]` Given an authenticated user, when an import commit inserts
      transactions, then their `user_id` equals the account id.

### UI ([browser] — `tests/browser/auth.ui.test.js`)

- [ ] `[browser]` Given a fresh database, when the app boots at any hash, then
      it renders `#setup-form` and the hash is `#/setup`.
- [ ] `[browser]` Given `#setup-form` with a matching email and passwords,
      when submitted, then the app calls `POST /api/session/setup`, renders the
      app shell, and `#nav-user-email` shows the account email. The hash is `#/`
      or `#/reports/<year>` (the default route resolves `#/` to the report).
- [ ] `[browser]` Given `#setup-form` with mismatching passwords, when
      submitted, then `#auth-error` shows "Passwords do not match" and **no**
      `/api/session/setup` request is made.
- [ ] `[browser]` Given an unauthenticated visit to `#/reports/2026`, then the
      hash becomes `#/login?next=%2Freports%2F2026` and `#login-form` is
      rendered.
- [ ] `[browser]` Given `#/login?next=%2Freports%2F2026`, when the correct
      credentials are submitted, then the app navigates to `#/reports/2026`
      and renders the report view.
- [ ] `[browser]` Given the wrong password on `#/login`, then `#auth-error`
      shows "Invalid email or password" and the app stays on `#/login`.
- [ ] `[browser]` Given an authenticated session, when `#logout-button` is
      clicked, then `POST /api/session/logout` is called, the app navigates to
      `#/login`, and a subsequent visit to `#/tags` redirects to `#/login`.
- [ ] `[browser]` Given an authenticated session, when the session is revoked
      server-side and the next API call returns `401 UNAUTHENTICATED`, then the
      hash starts with `#/login` (it carries a `next` parameter for the current
      route) and `#auth-notice` shows "Your session expired. Please sign in
      again."
- [ ] `[browser]` Given an account already exists, when the app boots at
      `#/setup`, then it redirects to `#/login` (or `#/` if already logged in)
      and does not render `#setup-form`.
- [ ] `[browser]` Given an authenticated user on `#/login`, then the app
      redirects to `#/`.
- [ ] `[browser]` Given `#/login`, when a submit is in flight, then
      `#login-submit` is disabled and shows a `spinner-border`.

## Task breakdown

1. **Backend — schema.** Add `users` and `sessions` tables + indexes to
   `src/server/db/schema.js` (`CREATE TABLE IF NOT EXISTS`).
2. **Backend — auth service.** `src/server/services/auth.js`:
   `normalizeEmail`, `validateEmail`, `validatePassword`, `hashPassword`,
   `verifyPassword` (with dummy-hash path), `generateToken`, `hashToken`,
   `createSession`, `findSession`, `deleteSession`, `deleteExpiredSessions`,
   `cookieHeader` / `parseSessionCookie`, `userCount`.
3. **Backend — session routes.** `src/server/routes/session.js` implementing
   `GET /api/session`, `POST /api/session/setup`, `POST /api/session/login`,
   `POST /api/session/logout`; register in `src/server/index.js`.
4. **Backend — gate.** In the router: allowlist the four session routes;
   authenticate every other `/api/*` via cookie; `401 UNAUTHENTICATED` before
   route resolution; `Origin` check on `POST`/`PUT`/`DELETE`; startup + lazy
   expiry GC.
5. **Backend — ownership.** Backfill `transactions.user_id` in setup; set it on
   import commit inserts.
6. **Backend — tests.** `tests/auth.test.js` and
   `tests/session.route.test.js` per the criteria; update existing route test
   files with the shared authenticated-request helper.
7. **Frontend — api module.** Add `api.session.{get,setup,login,logout}` to
   `src/client/js/api.js`; ensure same-origin credentials.
8. **Frontend — state & guard.** `js/util/session.js` + the router guard
   (boot wait, `#/setup`/`#/login` redirection, `next` handling, 401 expiry
   redirect).
9. **Frontend — views.** `js/views/auth.js`, `templates/login.hbs`,
   `templates/setup.hbs`, nav `#nav-user-email` / `#logout-button` in
   `partials/app-nav.hbs`.
10. **Frontend — harness & tests.** Extend `tests/browser/env.js` to seed a
    user + session by default (with an `auth: false` opt-out for the new
    suite); add `tests/browser/auth.ui.test.js` for the criteria above.
11. **Docs — architect.** Update the `AGENTS.md` `api` snippet to include
    `api.session.get()` and `api.session.setup(...)`, and mark
    `004-auth.md` as written in the headers of `001`–`003`.

## Revision 004.1 — password verification endpoint (009 revision 009.1)

Status: ready.

- Adds a fifth session endpoint, **`POST /api/session/verify`**, callable only
  with a valid session cookie (not public): request `{ "password": "…" }`;
  `200 { "data": { "valid": true } }` on the correct account password;
  `401 INVALID_PASSWORD` on a wrong password **without** deleting or rotating
  the session and without being treated as `UNAUTHENTICATED`; `422
  INVALID_PASSWORD` for a missing/non-string password or unknown keys; `400
  MALFORMED_JSON`; `401 UNAUTHENTICATED` when the session is missing/invalid.
  Frontend `api.session.verify({ password })`.
- Purpose: the privacy redaction vault (`009`) derives its AES-256-GCM key
  from the account password (PBKDF2-SHA-256 + per-vault salt). Vault creation
  calls this endpoint first so a mistyped password is rejected before any
  ciphertext is written; unlocking needs no endpoint (wrong password simply
  fails AES-GCM decryption). No session state is created or extended, and the
  password is never logged or persisted.
- All other `004` behaviour (gate, CSRF origin check, smoke tests) is unchanged
  and applies to the new route (authenticated, origin-checked for `POST`).

## Revision 004.2 — zero-knowledge data integration (`010`)

Status: ready.

- Account login/setup/logout/verify keep their request/response/cookie/CSRF
  behaviour and argon2 password hashing, and remain the only server-side
  authentication. Password is still sent over TLS (see `010` non-goals and
  threat model).
- `GET /api/session` response gains two non-secret booleans:
  `vaultExists` (a v3 `data_vault` row exists) and `migrationRequired`
  (`app_meta.data_migration === 'pending'`), always present (also when
  `authenticated: false` / `setupRequired: true`), so `#/login` can show the
  Secret Key field and reload/migration guards can route correctly.
- Login/setup orchestrate browser-side vault decryption/creation (`010`); a
  failed data decryption after a successful server login shows
  `Incorrect password or Secret Key.` on `#/login` and supports a
  password-verified data reset. Session expiry/logout clears in-memory keys
  and decrypted records via `vault.lock()`; all other `004` behaviour stays.

## Revision 004.3 — account sessions & user agent (`011`)

Status: ready.

- Migration `4 — account-sessions` adds `sessions.user_agent` (default
  `Unknown browser`, max 512 chars) and `sessions.last_seen_at` (backfilled to
  `created_at`), appended to `src/server/db/migrations.js` without editing
  migrations 1–3. Existing sessions are preserved.
- `POST /api/session/setup` and `POST /api/session/login` accept optional
  `userAgent` (string ≤ 512, else `422 INVALID_USER_AGENT`); effective agent
  falls back to the `User-Agent` header, then `Unknown browser`. `last_seen_at`
  is updated lazily at most once per 60 s on authenticated requests.
- New authenticated endpoints:
  - `GET /api/sessions` → `{ items: [{ id, current, userAgent, createdAt,
    lastSeenAt, expiresAt }], total }`, current first then `last_seen_at DESC,
    id DESC`; expired rows lazily deleted; no token hashes/cookies.
  - `DELETE /api/sessions/:id` → `200 { id, current }`; deletes that account's
    session row and clears the cookie (`Max-Age=0`) when it is the current
    session; `404 SESSION_NOT_FOUND`, `422 INVALID_SESSION_ID`, `401
    UNAUTHENTICATED`, origin check applies.
- All other `004` behavior (cookie flags, argon2 hashing, CSRF, verify,
  `/api/session` flags) stays. Frontend `api.sessions.list/delete` and
  `api.session.setup/login` send `userAgent`; UI in `011` Settings page.

## Revision 004.4 — forgotten-session signal (`012`)

Status: ready.

- Migration `5 — session-forget` adds `sessions.revoked_at` (nullable) and
  `sessions.revoked_forget` (0/1 default 0). `POST /api/sessions/:id/forget`
  soft-revokes a session and marks it forgotten (tombstone kept until
  `expires_at`); `DELETE /api/sessions/:id` stays a hard delete.
- The gate returns `401` with `code: "SESSION_FORGOTTEN"` (message `This device
  was forgotten`) when the request cookie matches an active forgotten
  tombstone; missing/expired/plain-revoked/unknown cookies remain `401
  UNAUTHENTICATED`.
- `GET /api/session` always includes `forgotten: boolean` (`true` only for a
  forgotten-tombstone cookie, with `authenticated: false, user: null,
  expiresAt: null`; `false` otherwise).
- All other `004` behavior (cookies, argon2, CSRF, verify) unchanged; client
  consumes `SESSION_FORGOTTEN` to clear local trusted-device storage.

## Open questions

- **Rate limiting / lockout.** Any authenticated request is cheap, but login is
  unthrottled. A simple in-process counter (e.g. after 5 failed logins, delay
  or return a `429 TOO_MANY_ATTEMPTS` for 60 s) is the obvious next step.
  Deferred here to keep the gate small — confirm that is acceptable.
- **Password change & "log out everywhere".** Deliberately out of scope. The
  natural follow-up is `PUT /api/session/password` (current password +
  new password) which also deletes all other sessions; worth a `004.1`?
- **Email verification / password reset.** No mail transport exists; a
  password reset would need a local-only story (e.g. CLI reset). Confirm it is
  out of scope.
- **Session TTL.** 30 days, fixed (no sliding renewal). Should using the app
  slide the expiry forward (e.g. renew when < 7 days remain)?
- **`Secure` detection.** Uses request URL scheme or `X-Forwarded-Proto`.
  Resolved by `019`: the Fly.io deployment terminates TLS at Fly's proxy,
  which sends `X-Forwarded-Proto: https`; `isHttpsRequest` reads it, so the
  `Secure` flag is set in production. A proxy that omits the header would
  suppress `Secure` — do not deploy behind one without it.
- **`transactions.user_id` backfill.** On setup we fill nulls with the account
  id. If an import batch is ever discarded, the rows remain owned by the
  account — fine, but worth confirming no "undo" feature expects the column to
  stay null.
- **`#/setup` guard wording.** The spec says visiting `#/setup` after setup
  redirects to `#/login` (or `#/` if logged in). Confirm that is the preferred
  behaviour over showing a "setup is closed" message.
