# 021 — Server & browser security hardening

> Status: implemented
> Owner: javascript-architect
> Depends on: `004-auth.md`, `010-zero-knowledge-encryption.md`,
> `011-account-sessions-and-auth-refinements.md`,
> `017-account-settings-theme-and-session-security.md`,
> `019-fly-io-deployment.md`, `015-agent-testing-workflow.md`, `013-encryption-performance-benchmarks.md`
> Source: `docs/security-review.md` findings SEC-02, SEC-03, SEC-04, SEC-05,
> SEC-06, SEC-07, SEC-08, SEC-09 (export window), SEC-10, SEC-12 (deferred parts
> noted below).
> Supersedes: `004` §Security rules password minimum (8 → 15) and rate-limiting
> open question; `017` password-change validation; `019` forwarded-header trust
> (now gated behind `BUUJAI_TRUST_PROXY=1`); `017`/`010` vault-reset API
> (`DELETE /api/vault` → `POST /api/vault/reset` with password confirmation).
> Related: `022-trusted-device-key-storage.md` (SEC-01, separate spec).
>
> **Revised by `023-passkeys.md`** — passkey accounts (opt-in from Settings;
> `POST /api/session/setup` stays password-based) add new public/authenticated
> session and passkey endpoints, extend rate-limit scopes, split
> `POST /api/vault/reset` into the legacy password branch plus authenticated
> `POST /api/vault/reset/passkey` (step-up), add migration 8 `passkeys` after
> 021's migration 7 `auth-lockout`, and move the password blocklist data to
> shared `src/client/js/util/password-policy.json` (server
> `password-blocklist.js` reads it; client `util/password-policy.js` validates
> passkey vault passphrases locally). Password accounts keep every 021
> behaviour; read `023` as authoritative where it differs.
>
> **Revised by `045-login-passkey-and-account-ui-refinements.md`** — the public
> `POST /api/vault/reset` endpoint returns the generic
> `401 INVALID_CREDENTIALS` `Invalid email or password` for no-account,
> unknown-email, wrong-password and passkey-only accounts (no visible
> `SETUP_REQUIRED`/`PASSKEY_REQUIRED`); authenticated passkey reset keeps
> `409 PASSKEY_REQUIRED`.

## Summary & motivation

The zero-knowledge cryptography is sound, but the HTTP and authentication
surroundings have gaps found in `docs/security-review.md`: no CSP/security
headers, no rate limiting on password endpoints (an Argon2 CPU/memory DoS on the
256 MB Machine), unbounded JSON request bodies, internal error-message leakage,
conditional CSRF/proxy trust, a session-less code path that leaves a session
after a failed unlock, a vault reset that needs only a session cookie, an
unbounded legacy-plaintext export window, and no storage quota on the encrypted
record store.

This spec hardens the server boundary and a few client flows **without changing
the vault envelope, record encryption, data model, server schema or
CSV/tagging/report logic**. The trusted-device key storage change (SEC-01) is
specified separately in `022`.

NIST SP 800-63B-4 alignment for passwords (single-factor password, since the
password alone authenticates to the server): minimum **15 characters**, max 200
(≥ 64 recommended), length counted in Unicode code points, no composition rules,
no trimming, a blocklist of common/context passwords, guidance shown to the
user, and failed-attempt rate limiting. No Unicode NFC normalization is applied
(to preserve existing credentials) — accepted deviation, documented below.

## Goals

- Send a complete security-header set (CSP, nosniff, frame, referrer,
  permissions, COOP/CORP, HSTS over HTTPS) on **every** response, API and static.
- Remove the two inline scripts from `index.html` so the CSP needs no script
  hashes; document the Handlebars `'unsafe-eval'` requirement.
- Cap request bodies per route (streaming, before buffering) and require
  `Content-Type: application/json` on body-bearing JSON routes.
- Normalize error responses: no internal error text to clients; malformed
  percent-encoding and non-object JSON bodies return 4xx, not 500.
- Add a persistent **password lockout** for consecutive failed password
  verifications (5 failures → 5-minute lock, `429` + `Retry-After`, checked
  **before** Argon2 work; survives restarts/Fly auto-stop) plus an in-process
  per-client rate limiter; tune Argon2id to the 256 MB Machine; bound concurrent
  hash work. (NIST SP 800-63B-4 §3.2.2 caps consecutive failed attempts per
  authenticator at ≤100 — an upper bound with lower limits allowed — requires
  resetting the count on success, allows progressive waits/bot challenges, and
  expects failed-attempt throttling; see §Password lockout.)
- Add a **general request rate limiter** (token bucket, per client + global
  across all clients) applied to **every HTTP request** — API and static,
  authenticated and unauthenticated, successful and failed — so non-failed
  request floods, repeated successful logins, static-file scraping and API
  hammering are bounded independently of authentication outcomes
  (`429 RATE_LIMITED` + `Retry-After`). NIST §3.2.2 covers failed
  authentication; this general limiter is the complementary OWASP-style
  anti-automation/DoS control.
- Raise the password floor to 15 code points with a bundled blocklist and
  guidance for setup and password change (login of existing shorter passwords
  keeps working).
- Gate forwarded-header trust behind `BUUJAI_TRUST_PROXY=1` (set in `fly.toml`);
  add `Sec-Fetch-Site` checking; keep cookie name/flags unchanged.
- Replace `DELETE /api/vault` with a password-confirmed public
  `POST /api/vault/reset`, and log out on a failed post-login unlock (keeping the
  corrupt/unsupported card paths working).
- Bound `GET /api/migration/export` to sessions created within the last 15
  minutes.
- Enforce a total encrypted-record quota (records + ciphertext characters) in
  the records routes.
- Update existing tests, add security tests, and add one `[e2e]` scenario.

## Non-goals

- **SEC-01 trusted-device key storage** — see `022`.
- **`__Host-` cookie rename.** Deferred: it requires a secure-device-only name
  and a dev/HTTP fallback plus harness/fixture churn; recorded as accepted low
  risk in `docs/security-review.md`. Cookie remains `buujai_session` with
  `HttpOnly; Path=/; SameSite=Lax` (+ `Secure` over HTTPS).
- **Non-root container user.** Deferred: the Fly volume is root-owned at
  creation and an init-time chown adds deployment risk; recorded as accepted
  risk. `Dockerfile`/`fly.toml` changes are limited to `BUUJAI_TRUST_PROXY`.
- **Handlebars precompilation / removing `'unsafe-eval'`.** The fixed stack has
  no build step and runtime `.hbs` compilation uses `Function.apply`; CSP will
  include `'unsafe-eval'` in `script-src` and still blocks inline scripts/event
  handlers, external scripts, objects and framing.
- **Unicode NFC normalization of passwords.** Would break existing accounts
  whose passwords are not NFC; passwords are accepted exactly as entered.
- **New dependencies, frameworks, audit logs, WebAuthn, multi-user.**
- **Changing vault envelope/record payload formats or DB schema — none change.**

## User stories & flows

- As the user, I want the app to stay secure when exposed to the internet:
  scripts only from our origin, no framing, no leaks on errors.
- As the user, I want repeated wrong passwords to hit a temporary rate limit
  instead of hammering the server or guessing forever.
- As the user, I want a strong password minimum (NIST) and clear guidance when
  creating/changing my password.
- As the user who lost their Secret Key, I want to delete encrypted data from
  the login page with my password confirmation, even though a failed unlock now
  signs me out.
- As the user, I want huge/malformed requests rejected cleanly.
- As the user, I want legacy data export to require a recent sign-in.

### Flow — failed login / failed unlock

1. `POST /api/session/login` succeeds (cookie set) and the client requests the
   vault and tries to decrypt.
2. **Wrong Secret Key / wrong password-derived key** (`UNLOCK_FAILED`,
   `INVALID_SECRET_KEY`): client shows `Incorrect password or Secret Key.` in
   `#auth-error`, calls `api.session.logout()` best-effort (clears the cookie),
   and shows the reset link `#login-reset-data`. No authenticated session remains
   in this browser.
3. **Corrupt/unsupported vault** (`DATA_CORRUPT`, `VAULT_CORRUPT`: result
   branches in `submitLogin`): the client keeps the session and navigates to the
   global corrupt/unsupported card exactly as today; the corrupt card can reset
   via the password-confirmed modal.
4. **Rate-limited login** (`429 TOO_MANY_ATTEMPTS` from lockout/auth limiter, or
   `429 RATE_LIMITED` from the general request limiter): no password
   hash/verify is attempted; `#auth-error` shows the server message (`Too many
   attempts. Try again in N seconds.` / `Too many requests. Try again in N
   seconds.`).

### Flow — delete encrypted data with password (login page and corrupt card)

1. The user clicks `#login-reset-data` (login page) or `#reset-vault-button`
   (corrupt card) → `#vault-reset-modal` opens with `#vault-reset-email`
   (prefilled from the last login email / session user email when known) and
   `#vault-reset-password`, plus `#vault-reset-error`.
2. Confirm calls `api.vault.reset({ email, password })` →
   `POST /api/vault/reset`. The button shows a spinner and is disabled while
   busy.
3. On `204`: client clears the in-memory store/keys and trusted-device storage,
   clears session state, navigates/rerenders `#/login`, shows the notice
   `Encrypted data was deleted. Sign in to create a new vault.`
4. On `401 INVALID_CREDENTIALS`: `#vault-reset-error` shows
   `Invalid email or password`; modal stays open. On `429`: shows the server
   message. On `409 SETUP_REQUIRED`: shows the server message.
5. Migration rollback (`vault.commitMigration` failure before finalize) uses
   the same password-confirmed reset with the email/password the migration was
   prepared with (kept only in memory) and then logs out as today.

### Flow — password creation/change (NIST policy)

1. Setup validates password length in code points (≥ 15, ≤ 200) client-side,
   shows `Password must be at least 15 characters` in `#auth-error` without an
   API call if too short.
2. `POST /api/session/setup` re-validates length and the blocklist; blocked
   password → `422 PASSWORD_BLOCKED` with message
   `This password is too common or easy to guess. Choose a different password.`
3. Settings password change validates the same client-side minimum; server
   `POST /api/account/password` validates `newPassword` with the same rules
   (current password verification unchanged; `PASSWORD_UNCHANGED` unchanged).
4. Login, verify, delete-account and reset accept existing passwords of any
   non-empty length (accounts created before this change keep working).

### Flow — failed password attempts & lockout

1. **Persistent account lockout (existing accounts):** every failed password
   verification on `/api/session/login` (password account), `/api/vault/reset`
   (legacy branch), `/api/session/verify`, `/api/account/password`
   (current-password failure) and `/api/account/delete` increments
   `users.failed_login_attempts` for the account. At **5 consecutive failures**
   the account is locked for **5 minutes** (`users.locked_until = now + 5 min`);
   failures are recorded transactionally on the account row so the lock survives
   server restarts/Fly auto-stop. A successful password verification resets
   `failed_login_attempts = 0` and `locked_until = null`; after a lock expires,
   the next failed attempt starts from 0 again (lazy reset on access).
2. While locked, any password-verification endpoint returns `429` with
   `Retry-After: <ceil remaining/1000>` and
   `{ error: { code: "TOO_MANY_ATTEMPTS", message: "Too many failed password attempts. Try again in <N> seconds." } }`
   **before** running Argon2; locked requests do not increment counters or
   extend the lock. Unknown-email attempts (no account row) cannot be locked
   persistently; they still run the dummy-hash timing path and hit the client
   limit below. Passkey/recovery-code authentication (`023`) is not blocked by
   the password lockout (separate authenticators with their own limits).
3. **In-memory per-client limiter:** failed password/reset attempts are also
   counted per client key (`Fly-Client-IP`, else last `X-Forwarded-For` token
   when proxy mode is on; otherwise `direct`): **20 failures / 15 min** → `429`
   + `Retry-After` (`Too many attempts. Try again in <N> seconds.`), checked
   before Argon2. The client bucket is in-memory per `createFetchHandler`
   instance and resets on restart (supplemental to the persistent account lock).
4. Tests that create a fresh handler over the same DB still observe a
   persistent lockout; a fresh DB/handler starts unlocked. Limiter tests inject a
   clock; route tests may set `locked_until` in the past to simulate expiry.

### Flow — general request rate limiting (traditional, all requests)

1. Before path/origin/auth handling in `createFetchHandler`, every HTTP request
   (API and static; successful login/verify/write, valid session reads, failed
   validation, 404s, 429s) checks and consumes tokens from **two in-memory token
   buckets** in this order: global bucket (all clients) and per-client bucket
   (same client key extraction as above). Both buckets start full; tokens refill
   continuously (`refillPerSec`); if either bucket has fewer than 1 token the
   request is rejected **without consuming tokens from either bucket**.
2. Defaults: per-client capacity **300**, refill **30 tokens/s**; global capacity
   **600**, refill **100 tokens/s**. A full page load fetches many modules and
   templates (~120 requests), so 300 covers two immediate full loads plus normal
   API use and a 50 000-row import (≈250 batch requests in a burst) while capping
   a single client at ~30 req/s sustained and all clients together at ~100 req/s
   on the 256 MB Machine. Test harnesses (happy-dom `createEnv`, e2e
   `startAppServer`, bench) disable the general limiter by default so repeated
   reloads in tests don't need sleeps; dedicated limiter tests opt in with
   explicit `requestLimits`/`createEnv` options (the production defaults stay
   on, and auth lockout/failed-attempt limits stay enabled in tests unless a
   test targets them).
3. Response: `429` with `Retry-After: <ceil seconds until next token, min 1>`,
   security headers, `Cache-Control: no-store`, and
   `{ "error": { "code": "RATE_LIMITED", "message": "Too many requests. Try again in <N> seconds." } }`.
   No route/DB/auth/crypto work runs for a rejected request.
4. The general limiter is independent of authentication outcome: successful
   logins, valid authenticated requests, passkey assertions and static captures
   all consume tokens; a general `429` never increments failed-auth counters or
   `users.failed_login_attempts`/`locked_until`.
5. Buckets are in-memory per `createFetchHandler` instance (reset on restart),
   bounded to `maxKeys` client entries with expired entry pruning; the global
   bucket needs no keys. Fly concurrency limits (`soft_limit = 200`,
   `hard_limit = 250`), body caps, record quota and the persistent password
   lockout remain in place as outer/complementary layers. Tests/bench may pass
   `requestLimits: { enabled: false }` or custom values through
   `createFetchHandler` options; production defaults stay on.

## Domain model

No database schema or entity changes.

### Constants (server)

| Constant | Location | Value |
| -------- | -------- | ----- |
| `MIN_PASSWORD_LENGTH` | `src/server/services/auth.js` | `15` (code points) |
| `MAX_PASSWORD_LENGTH` | `src/server/services/auth.js` | `200` (code points) |
| `ARGON2_OPTIONS` | `src/server/services/auth.js` | `{ algorithm: 'argon2id', memoryCost: 19456, timeCost: 2 }` (KiB / iterations) |
| `PASSWORD_HASH_CONCURRENCY` | `src/server/lib/hash-queue.js` | `2` |
| `DEFAULT_MAX_JSON_BYTES` | `src/server/lib/http.js` | `16384` |
| `MAX_RECORD_BODY_BYTES` | `src/server/routes/records.js` | `1572864` (1.5 MiB) |
| `MAX_BATCH_BODY_BYTES` | `src/server/routes/records.js` | `10485760` (10 MiB, unchanged) |
| `MAX_TOTAL_RECORDS` | `src/server/routes/records.js` | `250000` |
| `MAX_TOTAL_CIPHERTEXT_CHARS` | `src/server/routes/records.js` | `268435456` (256 MiB of chars) |
| `MIGRATION_EXPORT_WINDOW_MS` | `src/server/routes/migration.js` | `900000` (15 min) |
| `MAX_FAILED_PASSWORD_ATTEMPTS` | `src/server/services/auth.js` | `5` consecutive failures |
| `PASSWORD_LOCKOUT_MS` | `src/server/services/auth.js` | `300000` (5 min) |
| client login/reset limit | `src/server/lib/rate-limit.js` | `20` failures per `900000` ms |
| `REQUEST_LIMIT_CLIENT_CAPACITY` | `src/server/lib/rate-limit.js` | `300` tokens |
| `REQUEST_LIMIT_CLIENT_REFILL_PER_SEC` | `src/server/lib/rate-limit.js` | `30` tokens/s |
| `REQUEST_LIMIT_GLOBAL_CAPACITY` | `src/server/lib/rate-limit.js` | `600` tokens |
| `REQUEST_LIMIT_GLOBAL_REFILL_PER_SEC` | `src/server/lib/rate-limit.js` | `100` tokens/s |

### Migration 7 — `auth-lockout` (append-only in `src/server/db/migrations.js`)

Adds to `users` for persistent account password lockout (`021`):

- `failed_login_attempts INTEGER NOT NULL DEFAULT 0`
- `locked_until TEXT` (ISO-8601 UTC or NULL)

Existing rows default to 0 / NULL. `023` adds migration **8** (`passkeys`) after
this one. Account deletion removes the user row (lockout state goes with it);
legacy password accounts migrated to passkeys keep unused columns (ignored once
`password_hash = ''`).

### Handler options

`createFetchHandler(db, options)` gains optional options (all default from env /
constants; existing calls `createFetchHandler(db)` stay valid):

```js
createFetchHandler(db, {
  trustProxy: process.env.BUUJAI_TRUST_PROXY === '1', // override in tests
  recordQuota: { maxRecords: MAX_TOTAL_RECORDS, maxCiphertextChars: MAX_TOTAL_CIPHERTEXT_CHARS },
  requestLimits: {
    enabled: true,
    clientCapacity: REQUEST_LIMIT_CLIENT_CAPACITY,
    clientRefillPerSec: REQUEST_LIMIT_CLIENT_REFILL_PER_SEC,
    globalCapacity: REQUEST_LIMIT_GLOBAL_CAPACITY,
    globalRefillPerSec: REQUEST_LIMIT_GLOBAL_REFILL_PER_SEC,
  },
})
```

`ctx` passed to routes gains `trustProxy` and `recordQuota`; the general request
limiter state lives on the handler instance (see §General request rate limit).

### Security headers

New `src/server/lib/headers.js`:

```js
export function securityHeaders({ https }) // returns plain object of header name -> value
export function attachSecurityHeaders(response, { https }) // returns new Response with headers merged
```

Applied in `createFetchHandler` to **every** response (API success/error,
static files, 404, 405, origin/auth failures, 500) before returning:

| Header | Value |
| ------ | ----- |
| `Content-Security-Policy` | `default-src 'self'; script-src 'self' 'unsafe-eval'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; font-src 'self'; connect-src 'self'; object-src 'none'; frame-src 'none'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'; media-src 'none'; worker-src 'none'` |
| `X-Content-Type-Options` | `nosniff` |
| `X-Frame-Options` | `DENY` |
| `Referrer-Policy` | `no-referrer` |
| `Permissions-Policy` | `camera=(), microphone=(), geolocation=(), payment=(), usb=()` |
| `Cross-Origin-Opener-Policy` | `same-origin` |
| `Cross-Origin-Resource-Policy` | `same-origin` |
| `Strict-Transport-Security` | `max-age=31536000; includeSubDomains` — **only** when `https` is true |

`https` is `isHttpsRequest(request, { trustProxy })`. `Cache-Control:
no-store` on API responses is unchanged; static responses add `Cache-Control:
no-cache` (revised by `032`).

Client `index.html` changes:
- Move the inline theme bootstrap into `src/client/js/boot-theme.js` (plain
  script, loaded synchronously in `<head>` before stylesheets).
- Move the inline RequireJS config/start into `src/client/js/boot-require.js`
  (plain script loaded after `/vendor/require.js`).
- No other HTML/asset changes; templates stay inline-style-compatible.
- Justification for `'unsafe-eval'` in `script-src`: `util/hbs.js` compiles
  `.hbs` templates in the browser with Handlebars 4.7.8, whose compiler uses
  `Function.apply`; there is no build step. `'unsafe-eval'` does **not** allow
  inline `<script>`, inline event handlers or `javascript:` URLs, which remain
  blocked.

## API contract

No response shapes change except errors listed. `api.<resource>.<action>` remains
1:1 with endpoints.

### Headers on every response

- Success/error/static responses all include the §Security headers table.
- `HSTS` appears only for HTTPS requests (including trusted-proxy
  `X-Forwarded-Proto: https`).

### Request-body rules (all body-reading JSON routes)

- `Content-Length` greater than the route limit → `413` (`PAYLOAD_TOO_LARGE`;
  `/api/records/batch` keeps `BATCH_TOO_LARGE`) **before** reading.
- `Content-Type` present and not `application/json` (allowing
  `application/json; charset=utf-8` case-insensitively) → `415
  UNSUPPORTED_MEDIA_TYPE` before reading.
- While streaming the body, more than the route limit of UTF-8 bytes → cancel
  the stream and `413` with the same code.
- A non-empty body without a JSON `Content-Type` → `415`.
- Empty body → `{}` (as before; `logout` reads no body).
- Invalid JSON → `400 MALFORMED_JSON` (unchanged).
- A JSON value that is not a plain object (`null`, array, string, number) on
  routes that require an object → `422 INVALID_REQUEST` with message
  `Request body must be a JSON object` (instead of a 500). `POST
  /api/session/verify` keeps its existing `INVALID_PASSWORD` payload validation
  rules (`422` for non-object/extra keys/missing password).
- Limits: default 16 KiB for session/account/vault/migration routes; 1.5 MiB for
  `PUT /api/records/:id`; 10 MiB for `POST /api/records/batch`.

### Error normalization

- Unknown thrown errors: log the stack server-side (`console.error`, never
  request bodies/secrets) and respond `500
  { "error": { "code": "INTERNAL_ERROR", "message": "Internal server error" } }`.
  No `err.message` is returned to clients.
- `ApiError` responses keep their exact codes/messages/status.

### Origin / proxy / CSRF

- `effectiveRequestOrigin(request, url, { trustProxy = false } = {})`:
  - `trustProxy: false` (default): returns `url.origin`; ignores `Host`,
    `X-Forwarded-Proto`, `X-Forwarded-Host`.
  - `trustProxy: true`: existing `019` behaviour — protocol = first
    `X-Forwarded-Proto` token if `http`/`https` else request URL scheme; host =
    first `X-Forwarded-Host` token else first `Host` token else `url.host`; URL
    normalized; fallback `url.origin` if unparseable.
- `isHttpsRequest(request, { trustProxy = false } = {})`: `true` if request URL
  is `https:`, or when `trustProxy` and the first `X-Forwarded-Proto` token is
  `https`; otherwise `false`.
- `checkOrigin(request, url, trustProxy)` on `POST`/`PUT`/`DELETE` under
  `/api/*`:
  1. If `Origin` is present: normalized origin must equal the effective origin,
     else `403 FORBIDDEN_ORIGIN`.
  2. If `Sec-Fetch-Site` is present: value must be `same-origin` or `none`, else
     `403 FORBIDDEN_ORIGIN`.
  3. Missing `Origin`/`Sec-Fetch-Site` (non-browser clients) remain allowed.
  - `Origin: null` continues to be rejected.
- `fly.toml` `[env]` gains `BUUJAI_TRUST_PROXY = "1"`. Local dev/tests default
  to `false` unless the handler is created with `{ trustProxy: true }`.
- Cookie name and flags are unchanged (`buujai_session`; `HttpOnly; Path=/;
  SameSite=Lax`; `Secure` when `isHttpsRequest(..., { trustProxy })`).

### `POST /api/vault/reset` (public, replaces `DELETE /api/vault`)

- **Frontend call:** `api.vault.reset({ email, password })`
- **Request:**
  ```json
  { "email": "me@example.com", "password": "…" }
  ```
  Exactly `email` and `password` keys (any extra key → `422 INVALID_REQUEST`).
- **Behaviour:** normalises the email; if no account exists → `409 SETUP_REQUIRED`.
  Rate-limit check first (login/reset buckets); verifies the password with the
  existing dummy-hash timing equalisation for unknown email; wrong email or
  password → `401 INVALID_CREDENTIALS` (`Invalid email or password`). On success
  in one transaction: `DELETE FROM data_vault WHERE id = 1`, `DELETE FROM
  encrypted_records`, `DELETE FROM sessions`; leaves `users`, `app_meta` and any
  legacy tables untouched (same data semantics as the old `DELETE /api/vault`).
- **Response `204`** with `Cache-Control: no-store` and a clearing
  `Set-Cookie: buujai_session=; … Max-Age=0` (with `Secure` when HTTPS). No body.
- **Errors:** `413 PAYLOAD_TOO_LARGE`, `415 UNSUPPORTED_MEDIA_TYPE`, `422
  INVALID_EMAIL`/`INVALID_PASSWORD`/`INVALID_REQUEST`, `400 MALFORMED_JSON`,
  `401 INVALID_CREDENTIALS`, `409 SETUP_REQUIRED`, `429 TOO_MANY_ATTEMPTS`.
- **`DELETE /api/vault` is removed** and `isPublicApiRoute` includes
  `POST /api/vault/reset` (origin check still applies).
- `api.vault.reset(payload)` sends `POST /api/vault/reset` with
  `{ email, password }`; `components/vault.js#reset(email, password)` clears
  in-memory/store/trusted-device state and calls logout as today.

### `GET /api/migration/export`

- New check after auth: the current session's `created_at` must be within
  `MIGRATION_EXPORT_WINDOW_MS` of now; otherwise `403
  { "error": { "code": "MIGRATION_EXPORT_EXPIRED", "message": "Sign in again to migrate your legacy data." } }`.
  `409 MIGRATION_NOT_REQUIRED` remains for non-pending state. Response shape
  unchanged.

### `POST /api/records/batch` and `PUT /api/records/:id` — quota

- Body limits: batch 10 MiB streaming (existing `BATCH_TOO_LARGE` code), single
  put 1.5 MiB (`PAYLOAD_TOO_LARGE`).
- Before writing (inside the transaction for batch), compute the post-change
  totals:
  - `recordsAfter`, `charsAfter` over `encrypted_records` (deletes in the batch
    count first; overwriting an existing id replaces its ciphertext chars; new
    ids add one record and their chars).
  - If `recordsAfter > maxRecords` or `charsAfter > maxCiphertextChars` →
    `413 { "error": { "code": "STORAGE_QUOTA_EXCEEDED", "message": "Encrypted storage quota exceeded." } }`
    and **no** changes are written (for batch, the whole transaction is
    rejected).
- Quota values come from `ctx.recordQuota` (testable via handler options).

### `POST /api/session/setup` / `POST /api/account/password` — password policy

- `validatePassword(raw)` (setup) and new-password validation (`account/password`):
  - non-string or code-point length `< 15` or `> 200` → `422 INVALID_PASSWORD`
    with message `Password must be between 15 and 200 characters`.
  - blocklisted password → `422 PASSWORD_BLOCKED` with message
    `This password is too common or easy to guess. Choose a different password.`
    (checked after length; `validateNewPassword(raw, { email })`).
  - `POST /api/account/password` validates `newPassword` (length + blocklist)
    **before** the `PASSWORD_UNCHANGED` comparison; the existing unchanged test
    must use a valid ≥15-character password so it still receives
    `422 PASSWORD_UNCHANGED` (e.g. current `test-passphrase-2026`, new same).
- `src/server/services/password-blocklist.js` exports `COMMON_PASSWORDS` (frozen
  array of lowercase common/breached passwords, at least 60 entries including
  `passwordpassword`, `123456789012345`, `qwertyuiopasdfg`, `letmeinletmein`,
  `iloveyouiloveyou`; most entries are ≥ 15 chars, but entries shorter than 15
  such as `letmeinletmein` (14) may be included and are still matched by
  `isBlockedPassword` — validation rejects a candidate shorter than 15 first)
  and `isBlockedPassword(password, { email })`:
  - lowercases the candidate; matches against `COMMON_PASSWORDS` (exact whole
    password, regardless of length);
  - also matches generated context entries (exact whole password, regardless of
    length — validation rejects short candidates first): email local part
    repeated 2× and 3×, `localPart + '1234567890'`, `localPart + 'buujai'`,
    `'buujai' + localPart` (local part = normalized email before `@`).
- `POST /api/account/password` selects `email` alongside `id, password_hash`
  for the blocklist check; `PASSWORD_UNCHANGED` check stays.

### General request rate limit (all endpoints + static)

- Applied at the very top of `createFetchHandler` (before route matching,
  origin/auth checks and static file serving) using `createTokenBucketLimiter`
  from `src/server/lib/rate-limit.js` (or sibling `request-limiter.js`): global
  bucket + per-client bucket, injectable clock, bounded client map
  (`maxKeys: 10000`, expired keys pruned), rejected requests consume nothing.
- `429 RATE_LIMITED` message `Too many requests. Try again in <N> seconds.` +
  `Retry-After` + security headers/no-store; no auth counters change.
- Defaults and handler `requestLimits` option per §Constants / §Handler options.
  The limiter runs before the password lockout, failed-attempt limiter and
  Argon2/WebAuthn work; a general `429` is therefore cheap and does not lock
  accounts.

### `POST /api/session/login`, `/api/vault/reset`, `/api/session/verify`, `/api/account/password`, `/api/account/delete` — password lockout & rate limit

- **Persistent account lockout** (`src/server/services/auth.js`):
  `checkPasswordLock(db, userId, nowMs)`, `recordPasswordFailure(db, userId, nowMs)`,
  `resetPasswordFailures(db, userId)` over `users.failed_login_attempts` /
  `users.locked_until`. Check before Argon2; a locked account returns `429`
  `TOO_MANY_ATTEMPTS` (`Too many failed password attempts. Try again in <N>
  seconds.`) + `Retry-After`, no counter change, no hash work. Failures are
  recorded for existing accounts only; unknown emails follow the dummy-hash
  timing path and only the client limit. Applies to password verification
  on all five endpoints (and `account/password` / `account/delete` legacy
  branches); successful password verification resets both counters.
- **In-memory per-client limiter** (`src/server/lib/rate-limit.js`, one per
  `createFetchHandler` instance): options `{ windowMs: 900000,
  loginClientMax: 20, maxKeys: 10000 }` (+ `023` scopes); injectable clock.
  Response `429` + `Retry-After: <ceil remaining ms/1000>` + code
  `TOO_MANY_ATTEMPTS`, message `Too many attempts. Try again in <N> seconds.`
  (N same as Retry-After, minimum 1).
- Client key: when `trustProxy` and `Fly-Client-IP` header present → trimmed
  value; else when `trustProxy` and `X-Forwarded-For` present → last
  comma-separated token trimmed; else `'direct'`.
- Store only bounded metadata (count, resetAt) per key; prune expired on
  access/insert; never store passwords/emails beyond bucket keys (emails are
  already server data; buckets are in-memory only).
- `POST /api/session/verify` failure records the persistent failure and returns
  `401 INVALID_PASSWORD`; locked returns `429`; success resets. `POST
  /api/account/password` and `/api/account/delete` behave the same on
  current-password/password failure/success (legacy branches).
- Rate-limit/lockout counters must not increment for malformed requests
  (400/413/415/422), unknown email (client limiter only), or requests where
  auth/CSRF fails before password verification; locked requests do not extend
  the lock.
- Migration 7 `auth-lockout` adds the two `users` columns; append-only in
  `src/server/db/migrations.js` (never edit migrations 1–6).

### Argon2 & hashing

- `hashPassword` uses `Bun.password.hash(password, ARGON2_OPTIONS)` with
  `{ algorithm: 'argon2id', memoryCost: 19456, timeCost: 2 }`; `verifyPassword`
  and `verifyUnknownPassword` remain `Bun.password.verify` (hash encodes its
  parameters; existing hashes keep verifying).
- All hash/verify work goes through `src/server/lib/hash-queue.js`
  (`createHashQueue(limit)`, `run(fn)`) with limit `2`, so concurrent login /
  verify / change-password requests queue instead of running unbounded Argon2
  allocations on the 256 MB Machine. The queue is FIFO; rejections propagate;
  no request is dropped.

## UI spec

### Security headers boot scripts

- `src/client/index.html` has no inline `<script>` blocks; it loads
  `/js/boot-theme.js` in `<head>` and `/vendor/require.js` then
  `/js/boot-require.js`. No DOM ids change; app boot identical.
- `src/client/bench.html` is dev-only (excluded from production image) and is
  not required to satisfy production CSP.

### Setup & password change (password policy)

- `setup.hbs`: under `#setup-password`, a `.form-text` hint:
  `Use at least 15 characters. A passphrase or password-manager phrase works well.`
  (`setup-password-confirm` unchanged).
- `views/auth.js` setup validation: code-point length `< 15` → `#auth-error`
  shows `Password must be at least 15 characters` without calling
  `/api/session/setup`.
- `settings.hbs` password card: same hint under `#new-password`; paragraph text
  updated to mention 15-character minimum? Keep concise:
  `Passwords must be at least 15 characters. Changing your password keeps your
  Secret Key and encrypted data. Other browsers will be signed out and need the
  new password.` (final wording in `022` is updated again for the Secret Key
  field; `021` updates the minimum sentence only).
- `views/settings.js` `submitPasswordChange`: code-point length check for
  `new` (`< 15 || > 200`) → `#change-password-error` shows
  `Password must be between 15 and 200 characters`; server
  `PASSWORD_BLOCKED` message shown via existing `fail(message)`. Ids unchanged.

### Vault reset modal (password confirmation)

- `templates/vault-reset-modal.hbs` gains:
  - `#vault-reset-email` — `<input type="email" … autocomplete="username">`,
    label `Email`; prefilled by callers when known;
  - `#vault-reset-password` — `<input type="password" … autocomplete="current-password">`,
    label `Confirm your password`;
  - `#vault-reset-error` — `<div class="alert alert-danger py-2 d-none">`;
  - confirm button `#vault-reset-confirm` stays `btn-danger`, starts
    **disabled** when email or password is empty (input listeners update it),
    shows spinner while busy. Cancel/close unchanged. Modal autofocus uses
    `components/modal-focus.js`.
- `views/auth.js#openResetModal`: prefills email from `#login-email` value or
  `vault.getEmail()`; on confirm calls `vault.reset(email, password)`. Handles
  errors inline (401/422/429/409) without closing the modal; success closes and
  renders login with the existing notice.
- `router.js` corrupt-card/unsupported reset modal: same fields; prefills email
  from `session.getState().user.email`; uses `vault.reset(email, password)` and
  on success navigates to `#/login` with the existing notice. `#vault-reset-modal`
  markup comes from the same template.
- `components/vault.js#reset(email, password)` calls
  `api.vault.reset({ email, password })`, clears memory/store/trusted-device
  storage, best-effort logout, clears session state; rejects with the API error
  on failure without clearing local state.
- `components/vault.js` `prepareMigration` keeps `pending.email` and
  `pending.password` in memory (cleared by `clearKeyMemory`) so
  `rollbackMigration` can call the password-confirmed reset.

### Failed-unlock logout

- `views/auth.js#submitLogin` catch handling:
  - `UNLOCK_FAILED` / `INVALID_SECRET_KEY`: show `Incorrect password or Secret
    Key.`, show reset link, call `api.session.logout().catch(() => {})` and
    `session.clear()` before re-rendering (no authenticated session remains in
    the test jar).
  - `CRYPTO_UNAVAILABLE`: show error, best-effort logout, no session remains.
  - `DATA_CORRUPT` / `VAULT_CORRUPT` with `loginData`: unchanged (set user,
    navigate to corrupt card).
  - Generic error after a successful server login (`loginData` set): best-effort
    logout before showing error; `INVALID_CREDENTIALS` (no loginData) unchanged.

### 429 display

- Existing error rendering shows the server message (`Too many attempts. Try
  again in N seconds.`) in `#auth-error` (setup/login), `#change-password-error`
  (password change), delete-data/delete-account modal error boxes, and the reset
  modal `#vault-reset-error`. No new ids.

## Edge cases

- Empty body, whitespace JSON, malformed JSON, `null`/array/number/string JSON
  body, wrong `Content-Type`, chunked body with no `Content-Length`, UTF-8
  multi-byte body crossing the byte limit.
- Malformed percent-encoding in API path (`/api/records/%E0%A4%A`) and static
  path (`/%ZZ`): after the auth gate, API returns `404` (unauthenticated returns
  `401` per the gate rule); static returns `404`; never 500.
- Missing `Origin` and/or `Sec-Fetch-Site` (curl/tests) vs `Origin: null`,
  `Origin: https://evil.example`, `Sec-Fetch-Site: cross-site`/`same-site`.
- `X-Forwarded-*` spoofing when `trustProxy` is false (ignored) and true
  (honoured as today); multiple/comma tokens; invalid protocol/host.
- Rate-limit boundary: the 5th failure succeeds as a failure response, the 6th
  is `429`; correct password while limited is still `429`; window expiry
  resets; buckets bounded (10 000 keys).
- General request limiter: burst up to capacity, sustained refill, per-client
  vs global interaction, rejected request does not consume tokens, `Retry-After`
  computed from missing tokens, successful/non-failed/unsupported-method/404 and
  static requests all consume tokens, general `429` does not lock accounts or
  touch failed-auth counters, handler restart resets in-memory buckets,
  `requestLimits.enabled: false` used only by tests/bench if needed (production
  defaults on).
- Password policy: 14 code points fails, 15 passes; 14 emoji (UTF-16 length 28)
  fails; 15 emoji passes; 201 fails; spaces/leading/trailing allowed and not
  trimmed; existing shorter passwords still log in; blocked password rejected
  with reason; context-blocked (`localPart` repeated) rejected; `PASSWORD_UNCHANGED`
  still takes precedence when new === current? Order: validate current, validate
  new (length/blocklist), then unchanged check — preserve existing
  `PASSWORD_UNCHANGED` test only when new equals current AND is valid; for
  new === current with invalid new, `INVALID_PASSWORD` acceptable (define:
  validate new first, then unchanged).
- Hash queue: failures propagate, queued tasks run FIFO, concurrency never > 2.
- Reset endpoint: unknown email vs wrong password identical `401`; no account →
  `409 SETUP_REQUIRED`; resets even when no vault/records exist (idempotent
  `204`); clears all sessions and cookie; keeps `users`, `app_meta`, legacy
  tables; origin check applies; setup still closed.
- Quota boundary: a batch that deletes and puts in one request counts deletes
  and replacements; rejected batch writes nothing atomically; `PUT` overwriting
  an existing id uses its replaced length; 250 000 / 256 MiB defaults fit the
  `extreme` bench profile (100k transactions + ~2k others).
- Migration export: fresh session allowed; session `created_at` older than 15
  min → 403; `data_migration=done` → 409 takes precedence over window check?
  Define: `MIGRATION_NOT_REQUIRED` first (existing), then window check.
- CSP: Handlebars compile still works (`unsafe-eval`); inline scripts absent;
  no inline event handlers added; `style` attributes allowed; blob download of
  the recovery kit still works in Firefox.
- Legacy plaintext export and Fly volume snapshots: documented residual risk in
  `010`/`019`/`docs/security-review.md` (no code change beyond export window).

## Acceptance criteria

### Password policy ([unit] — `tests/auth.test.js`, `tests/passwordBlocklist.test.js`)

- [ ] `[unit]` Given 14-character, 15-character, 200-character and
      201-character ASCII passwords, when validated, then 14 and 201 fail
      `INVALID_PASSWORD` and 15/200 pass.
- [ ] `[unit]` Given a password of 14 emoji (UTF-16 length 28) and one of 15
      emoji, when validated, then 14 code points fails and 15 code points passes.
- [ ] `[unit]` Given a 15-character password with leading/trailing spaces, then
      it is accepted unchanged (not trimmed) and hashes/verifies distinctly.
- [ ] `[unit]` Given `isBlockedPassword` with each of `passwordpassword`,
      `123456789012345`, `qwertyuiopasdfg`, `letmeinletmein`,
      `iloveyouiloveyou`, then it returns true; case-insensitive
      (`PASSWORDPASSWORD`) also true.
- [ ] `[unit]` Given email `alice@example.com`, then generated context
      passwords (`alicealice`, repeated 3×, `alice1234567890`, `alicebuujai`,
      `buujaialice`) are blocked; an unrelated 20-character passphrase is not.
- [ ] `[unit]` Given `hashPassword`, then the output PHC string contains
      `argon2id` and `m=19456`; verifyPassword accepts the correct password and
      rejects a wrong one.
- [ ] `[unit]` Given `createHashQueue(2)` and 5 queued async tasks, then all
      resolve in FIFO order and the observed maximum concurrent active tasks is
      2; a rejected task propagates its error without stalling the queue.
- [ ] `[unit]` Given `createRateLimiter` with an injected clock, then the 21st
      client failure inside a 15-minute window is limited with positive retry
      seconds, and after advancing the clock past the window attempts are
      allowed again.
- [ ] `[unit]` Given the general token-bucket limiter with an injected clock,
      then a fresh bucket allows exactly its capacity, subsequent requests in
      the same instant are rejected with `retryAfterSec >= 1`, rejected requests
      consume no tokens, tokens refill at `refillPerSec` after advancing time,
      global and per-client buckets are independent, keys are bounded/pruned,
      and `enabled: false` bypasses the limiter.
- [ ] `[unit]` Given `checkPasswordLock`/`recordPasswordFailure`/
      `resetPasswordFailures` over a fresh DB user, then 4 failures do not lock,
      the 5th sets `locked_until` to now + 5 minutes, the 6th check reports
      retry seconds with no change to counters, an expired `locked_until`
      lazily resets `failed_login_attempts` to 0 on the next check, and a
      successful reset clears attempts/lock.
- [ ] `[unit]` Given limiter key extraction with `trustProxy` true/false and
      `Fly-Client-IP`/`X-Forwarded-For` variations, then the expected key is
      produced (`Fly-Client-IP` priority, last XFF token, else `direct`).
- [ ] `[unit]` Given `effectiveRequestOrigin` with `trustProxy` false, then
      `Host`/`X-Forwarded-Proto`/`X-Forwarded-Host` are ignored and
      `url.origin` is returned; with `trustProxy` true, existing `019` cases
      pass; `isHttpsRequest` honours XFP only when `trustProxy` is true.

### Request limits & errors ([api] — `tests/httpBody.test.js`, `tests/session.route.test.js`, `tests/records.route.test.js`)

- [ ] `[api]` Given a JSON body with `Content-Length` over the route limit, when
      sent to `POST /api/session/login` (default 16 KiB), then `413` with
      `PAYLOAD_TOO_LARGE` and no password verification is attempted.
- [ ] `[api]` Given a chunked body without `Content-Length` exceeding the limit,
      then `413` (stream cancelled) and the handler keeps serving subsequent
      requests.
- [ ] `[api]` Given `Content-Type: text/plain` with a JSON body on
      `POST /api/session/login`, then `415 UNSUPPORTED_MEDIA_TYPE`; with
      `application/json; charset=utf-8` it is processed normally.
- [ ] `[api]` Given body literals `null`, `[]`, `"x"`, `42` on
      `POST /api/session/setup` and `/api/session/login`, then `422
      INVALID_REQUEST` (not 500); `POST /api/session/verify` keeps its existing
      `422 INVALID_PASSWORD` for those shapes.
- [ ] `[api]` Given a route that throws a non-`ApiError` (test-only injected
      error or invalid SQLite state), then the response is `500
      INTERNAL_ERROR` with message `Internal server error` and the body does not
      contain the thrown message.
- [ ] `[api]` Given an authenticated request to `/api/records/%E0%A4%A` and an
      unauthenticated one, then authenticated returns `404` and unauthenticated
      `401`; static `GET /%ZZ` returns `404`; none returns 500.
- [ ] `[api]` Given a cookie token longer than 256 characters, then it is
      treated as no session (`401 UNAUTHENTICATED`) without error.

### Files & headers ([api] — `tests/securityHeaders.test.js`)

- [ ] `[api]` Given `GET /api/session`, `GET /index.html`, an unknown static
      path, an unauthenticated API path, a forbidden origin response and a 500,
      then every response carries `Content-Security-Policy`,
      `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`,
      `Referrer-Policy: no-referrer`, `Permissions-Policy`,
      `Cross-Origin-Opener-Policy: same-origin`,
      `Cross-Origin-Resource-Policy: same-origin`.
- [ ] `[api]` Given the CSP value, then it contains `default-src 'self'`,
      `script-src 'self' 'unsafe-eval'` (no `'unsafe-inline'`/wildcards),
      `object-src 'none'`, `frame-ancestors 'none'`, `base-uri 'none'`,
      `form-action 'self'`, and `connect-src 'self'`.
- [ ] `[api]` Given an HTTPS request (URL https or `X-Forwarded-Proto: https`
      with `trustProxy: true`), then `Strict-Transport-Security` is present;
      given plain HTTP without trust-proxy, it is absent.
- [ ] `[api]` Given `GET /index.html`, then there are no inline `<script>`
      blocks (no `<script>` without `src`), and the document references
      `/js/boot-theme.js` and `/js/boot-require.js`.

### Rate limiting ([api] — `tests/session.route.test.js`, `tests/account.route.test.js`, `tests/vault.route.test.js`)

- [ ] `[api]` Given 5 consecutive failed logins for one account, then
      `users.failed_login_attempts = 5` and `users.locked_until` is ~5 minutes
      ahead; the 6th request (even with the correct password) returns `429
      TOO_MANY_ATTEMPTS` with `Retry-After` ≤ 300 and message `Too many failed
      password attempts. Try again in <N> seconds.` without Argon2 work.
- [ ] `[api]` Given that locked DB, a **fresh** `createFetchHandler(db)` still
      returns `429` (lockout is persistent across restarts); after setting
      `locked_until` in the past, the correct password logs in and resets
      `failed_login_attempts = 0` / `locked_until = NULL`; 4 failures + success
      + 1 failure does not lock.
- [ ] `[api]` Given 20 failed password/reset attempts for different emails or
      unknown emails from one client key, then the 21st returns `429` for that
      client key even with a new email/unknown email (in-memory client limiter).
- [ ] `[api]` Given a handler with `requestLimits: { clientCapacity: 3,
      clientRefillPerSec: 1, globalCapacity: 10, globalRefillPerSec: 10 }`, then
      3 mixed successful requests (`GET /api/session`, static `/index.html`,
      valid authenticated API call) succeed and the 4th returns `429
      RATE_LIMITED` with `Retry-After >= 1`, message `Too many requests. Try
      again in <N> seconds.` and security headers; after advancing the clock
      the next request succeeds.
- [ ] `[api]` Given two client keys where the global bucket has one token left,
      then the first client's request succeeds and the other gets `429
      RATE_LIMITED` even though its own client bucket has tokens (the rejected
      request consumes neither bucket's token, so a retry after refill succeeds).
- [ ] `[api]` Given a general-limiter `429`, then `users.failed_login_attempts`/
      `locked_until` and failed-auth client buckets are unchanged; successful
      login, valid authenticated writes, passkey login assertions and static
      requests all consume general tokens (non-failed attempts are limited).
- [ ] `[api]` Given the default constants, then client capacity/refill are
      300/30 and global 600/100; `requestLimits.enabled: false` disables only
      the general limiter (password lockout and failed-auth limits still run).
- [ ] `[api]` Given 5 failed `POST /api/session/verify`, legacy
      `/api/account/password`, legacy `/api/account/delete`, or legacy
      `/api/vault/reset` password checks for the account, then the next password
      check is `429` from the persistent lockout without hashing; a successful
      password check resets the counter.
- [ ] `[api]` Given malformed JSON, wrong `Content-Type`, oversized bodies and
      CSRF-forbidden requests, then they do not consume rate-limit/lockout
      attempts; locked requests do not extend `locked_until`.
- [ ] `[api]` Given migrations applied to an existing DB, then migration 7
      (`auth-lockout`) adds `users.failed_login_attempts` (default 0) and
      `users.locked_until` (null) without losing users/sessions, and schema
      versions 1–6 remain untouched.
- [ ] `[api]` Given `POST /api/session/setup` with a blocklisted password, then
      `422 PASSWORD_BLOCKED` with the reason message; with a 14-code-point
      password then `422 INVALID_PASSWORD` (`15 and 200 accepted, 201 fails`);
      with a 20-char good passphrase then `201`.
- [ ] `[api]` Given a pre-existing account whose password is the literal
      `password123` (seeded hash), when `POST /api/session/login` is called with
      it, then `200` (existing shorter passwords still log in).
- [ ] `[api]` Given `POST /api/account/password` with a 14-char new password →
      `422 INVALID_PASSWORD`; with a blocklisted new password → `422
      PASSWORD_BLOCKED`; with valid new password → `200` and vault/hash updated
      as before.

### Proxy / Origin ([api] — `tests/origin.test.js`, `tests/session.route.test.js`)

- [ ] `[api]` Given `createFetchHandler(db)` without `trustProxy`, when a
      request carries `X-Forwarded-Host`/`X-Forwarded-Proto` and an `Origin`
      matching the forwarded origin but not the request URL, then `403
      FORBIDDEN_ORIGIN`, and the session cookie has no `Secure` from forwarded
      proto.
- [ ] `[api]` Given `createFetchHandler(db, { trustProxy: true })`, then the
      existing `019` proxy tests pass (`https://app.example` forwarded origin
      accepted; `http://` rejected; evil/null rejected; no-Origin allowed;
      forwarded HTTPS login sets `Secure`).
- [ ] `[api]` Given `Sec-Fetch-Site: cross-site` or `same-site` with matching
      or absent Origin, then `403 FORBIDDEN_ORIGIN`; `same-origin` or `none`
      with matching origin/no origin succeeds; absent header keeps existing
      behaviour.
- [ ] `[api]` Given `fly.toml`, then `[env]` contains
      `BUUJAI_TRUST_PROXY = "1"` (asserted in `tests/deployConfig.test.js`).

### Vault reset & failed-unlock session ([api] — `tests/vault.route.test.js`, `tests/session.route.test.js`)

- [ ] `[api]` Given an account with vault/sessions/records, when
      `POST /api/vault/reset` with the correct email/password, then `204`,
      `Set-Cookie` clears the session, all `data_vault`/`encrypted_records`/
      `sessions` rows are gone, `users`/`app_meta`/legacy tables remain, and the
      origin check applies.
- [ ] `[api]` Given `POST /api/vault/reset` with wrong password or unknown email,
      then `401 INVALID_CREDENTIALS` with identical message and no rows changed;
      with no account → `409 SETUP_REQUIRED`; with valid creds and no vault →
      `204` (idempotent).
- [ ] `[api]` Given `DELETE /api/vault`, then `404` (route removed) for an
      authenticated request.
- [ ] `[api]` Given 5 failed reset attempts for one email, then the 6th reset
      attempt is `429` and shares the login account/client limit (a subsequent
      login for that email is also limited).

### Migration export window ([api] — `tests/migration.route.test.js`)

- [ ] `[api]` Given `data_migration='pending'` and a session created now, when
      `GET /api/migration/export`, then `200` with the existing snapshot shape.
- [ ] `[api]` Given `data_migration='pending'` and a session whose `created_at`
      is 16 minutes old, then `403 MIGRATION_EXPORT_EXPIRED` and no snapshot
      data.
- [ ] `[api]` Given `data_migration='done'`, then `409 MIGRATION_NOT_REQUIRED`
      (unchanged, takes precedence).

### Record quota ([api] — `tests/records.route.test.js`)

- [ ] `[api]` Given `createFetchHandler(db, { recordQuota: { maxRecords: 2,
      maxCiphertextChars: 100 } })`, then a third distinct record put returns
      `413 STORAGE_QUOTA_EXCEEDED` and writes nothing; overwriting an existing
      id at the limit succeeds; a batch that deletes one and puts two new
      records (net +1 over an initial 1) results in 2 records and succeeds.
- [ ] `[api]` Given a batch whose ciphertext chars would exceed the cap, then
      the whole batch is rejected `413` atomically (no puts, no deletes applied).
- [ ] `[api]` Given the default quota constants, then `MAX_TOTAL_RECORDS` is
      250000 and `MAX_TOTAL_CIPHERTEXT_CHARS` is 268435456.
- [ ] `[api]` Given `PUT /api/records/:id` with a body over 1.5 MiB, then
      `413 PAYLOAD_TOO_LARGE`; over-1 MiB ciphertext still `413 RECORD_TOO_LARGE`
      (existing validation order: body limit first).

### UI ([browser])

- [ ] `[browser]` Given `#/setup` with a 14-character password, when submitted,
      then `#auth-error` shows `Password must be at least 15 characters` and no
      `/api/session/setup` request is made (`tests/browser/auth.ui.test.js`).
- [ ] `[browser]` Given `#/setup` with a 20-character blocklisted password
      (e.g. `passwordpassword`), when submitted, then `#auth-error` shows
      `This password is too common or easy to guess. Choose a different password.`
      (`tests/browser/security.ui.test.js`).
- [ ] `[browser]` Given `#/login` with wrong credentials after a successful
      password check but wrong Secret Key, when submitted, then
      `#auth-error` shows `Incorrect password or Secret Key.`, a
      `POST /api/session/logout` request is made and the API jar has no session
      (`GET /api/session` via `apiCall` reports `authenticated: false`), and
      `#login-reset-data` is visible (`tests/browser/vault.ui.test.js`).
- [ ] `[browser]` Given `#/login` with a server `429` login response (client
      limit `Too many attempts…`, account lockout `Too many failed password
      attempts…`, or general limiter `Too many requests…`), then `#auth-error`
      displays the server's message (`tests/browser/security.ui.test.js`,
      mock/real limiter).
- [ ] `[browser]` Given the login-page reset modal, when opened then
      `#vault-reset-email` is prefilled from `#login-email`/known email,
      `#vault-reset-confirm` is disabled until both email and password are
      non-empty, wrong password keeps the modal open with
      `#vault-reset-error` showing `Invalid email or password`, and correct
      password sends `POST /api/vault/reset` with `{ email, password }`, closes
      the modal, clears trusted-device storage, shows the deleted notice and
      leaves `data_vault`/`encrypted_records` empty
      (`tests/browser/vault.ui.test.js`).
- [ ] `[browser]` Given the corrupt-card reset modal (`#reset-vault-button`),
      when password-confirmed, then it uses `POST /api/vault/reset`, shows the
      spinner while busy, and on success navigates to `#/login` with the deleted
      notice and all data cleared; wrong password shows the error in the modal
      and keeps the modal open (`tests/browser/vault.ui.test.js`).
- [ ] `[browser]` Given Settings password change with a 14-character new
      password, then `#change-password-error` shows the minimum message and no
      `/api/account/password` request is made; with a blocklisted new password
      the server message is shown (`tests/browser/account-settings.ui.test.js`).
- [ ] `[browser]` Given the app booted under the new handler, then all existing
      browser suites pass with updated ≥15-character test passwords and reset
      flows (no inline-script assumptions in happy-dom); `createEnv` disables
      the general request limiter by default (opt-in via `createEnv({
      requestLimits })` for limiter UI tests) while auth lockout/failed-auth
      limits remain active.
- [ ] `[browser-manual]` None.

### Real-browser ([e2e])

- [ ] `[e2e]` Given the app in Firefox, when the login page and the app shell
      load with a seeded signed-in user, then there are no `pageerror`s, no
      console errors/CSP violations, no external requests, and the document
      response carries the security headers (scenario `security-headers` in
      `tests/e2e/scenarios/security-hardening.e2e.js`).
- [ ] `[e2e]` Given the existing `auth-setup-recovery-kit` scenario, then the
      local recovery-kit blob download still works under the CSP and no CSP
      violation is logged.

### Performance ([bench] — smoke profile only)

- [ ] `[bench]` Given the records route changes (quota checks and general
      request limiter), when running the scoped **smoke** scenarios
      `bun run bench -- --profile=smoke --only=api.records.put.single,api.records.batch.200puts,api.records.list.page1000`,
      then all pass their existing budgets (no budget changes). Only the
      `--profile=smoke` profile may be run for this spec; do not run
      year/heavy/extreme/scaling or full-profile benches. Keep quota/limiter
      checks cheap (parameterized SQL over affected ids; O(1) token-bucket/
      limiter checks); the bench harness passes `requestLimits: { enabled:
      false }` so measurements are not distorted, while production defaults
      stay on.

## Browser acceptance tests

- New `tests/browser/security.ui.test.js`: setup min-length/blocklist UI,
  429 login message (inject limiter or stub `api.session.login`), reset-modal
  password flow (or extend `vault.ui.test.js`), settings min-length validation.
- Update `tests/browser/auth.ui.test.js`, `vault.ui.test.js`,
  `account-settings.ui.test.js`, `modal-focus.ui.test.js`, `ui-refresh.ui.test.js`
  and any other suite using `password123` or asserting the old reset/session
  behaviour or old password error strings.
- Update `tests/browser/env.js` `FIXTURE_PASSWORD` and
  `tests/browser/crypto-fixtures.js` `FIXTURE_PASSWORD_DEFAULT` to the shared
  ≥15-char value `test-passphrase-2026`; update route-test literals and
  `tests/e2e/scenarios/auth-setup-recovery-kit.e2e.js`.
- Harness does not enforce CSP in happy-dom; real CSP is covered by the
  `security-headers` e2e scenario.

## Task breakdown

1. **Password policy (server):** add `password-blocklist.js`; update
   `MIN_PASSWORD_LENGTH=15`, code-point counting, `validateNewPassword`, Argon2
   options, `setup`/`account/password`; update `tests/auth.test.js` and add
   `tests/passwordBlocklist.test.js`.
2. **Hash queue, persistent password lockout, client rate limiter & general
   request limiter:** add migration 7 `auth-lockout`; add `lib/hash-queue.js`,
   `lib/rate-limit.js` (failed-attempt limiter, `createTokenBucketLimiter`,
   client-key extraction) and lockout helpers in `services/auth.js`
   (`checkPasswordLock`, `recordPasswordFailure`,
   `resetPasswordFailures`); wire general request limiter at the top of
   `createFetchHandler` (`requestLimits` option, defaults 300/30 client and
   600/100 global); disable the general limiter by default in the happy-dom
   `createEnv` harness and e2e `startAppServer` (with opt-in overrides for
   limiter tests) and keep the bench harness disabled; wire failed-auth limits +
   lockout into login/reset/verify/
   password/delete routes with pre-Argon2 checks and 429 responses; add unit +
   route tests (including restart persistence, expiry/reset, non-failed
   request limiting); update `tests/helpers/auth.js` / bench harness only if
   their request volume legitimately exceeds defaults (prefer tuning the
   scoped test/bench handler option, never production defaults).
3. **HTTP body handling & errors:** refactor `lib/http.js` streaming reader with
   `Content-Length` + stream cap + content-type + plain-object helper; update
   `readJson` call sites (16 KiB default, 1.5 MiB records PUT, 10 MiB batch);
   generic 500 in `index.js`; safe URI decode in `matchPath`/`serveStatic`;
   cookie token cap; add route/unit tests.
4. **Headers & CSP:** add `lib/headers.js`; wrap all responses in
   `createFetchHandler`; move `index.html` inline scripts to
   `js/boot-theme.js`/`js/boot-require.js`; add `tests/securityHeaders.test.js`.
5. **Proxy/Origin:** refactor `lib/origin.js` (`trustProxy` option for origin +
   HTTPS), thread through `createFetchHandler`/routes, add `Sec-Fetch-Site`
   check, add `BUUJAI_TRUST_PROXY = "1"` to `fly.toml`, update
   `tests/origin.test.js`, `tests/session.route.test.js` proxy tests,
   `tests/account.route.test.js`, `tests/deployConfig.test.js`.
6. **Vault reset & failed unlock:** replace `DELETE /api/vault` with public
   `POST /api/vault/reset` (login/reset rate-limit buckets, password verify,
   sessions/data delete, cookie clear); update `api.vault.reset`, `vault.reset`,
   reset modal template + `views/auth.js` + `router.js`; failed-unlock logout in
   `views/auth.js`; migration rollback password/email in `vault.js`; update
   `tests/vault.route.test.js`, `tests/vaultCrypto.test.js` (if affected),
   browser vault/auth tests.
7. **Migration export window:** add 15-minute session check + `403
   MIGRATION_EXPORT_EXPIRED`; update `tests/migration.route.test.js`.
8. **Record quota:** add quota computation in `put`/`batch` using
   `ctx.recordQuota`; error `413 STORAGE_QUOTA_EXCEEDED`; tests via handler
   options; run the scoped smoke bench gate (smoke profile only).
9. **Client password UI:** update `views/auth.js`, `views/settings.js`,
   `setup.hbs`, `settings.hbs` min/guidance messages; update all password
   fixtures/tests/e2e to `test-passphrase-2026` (and other ≥15 literals).
10. **E2E:** update seeded passwords; add
    `tests/e2e/scenarios/security-hardening.e2e.js` (`security-headers`);
    update `auth-setup-recovery-kit.e2e.js` password; run scenarios.
11. **Docs:** update `AGENTS.md` (security headers/CSP, `BUUJAI_TRUST_PROXY`,
    password policy, persistent password lockout + client rate limits, request
    limits, quota, `api.vault.reset`, migration export window, reset/failed-
    unlock conventions, migration 7); add supersession notes to `004`, `010`,
    `017`, `019`; note resolutions in `docs/security-review.md`.

## Open questions

- None for this spec. Deferred items are listed in §Non-goals (`__Host-` cookie,
  non-root container, NFC normalization, removing `'unsafe-eval'`).
