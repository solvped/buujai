# Buujai security review

- **Date:** 2026-12-22 (original review); **2026-12-26 (Review 2 — post-021/022/023 implementation)**
- **Author:** JavaScript Architect
- **Type:** Static security/architecture review (no live penetration test, no dynamic scan;
  no test suite or e2e/bench run was executed for this review pass)
- **Scope:** `src/server/**`, `src/client/**`, `src/client/vendor/**` (versions checked),
  `package.json`, `Dockerfile`, `.dockerignore`, `fly.toml`, `.github/workflows/deploy.yml`,
  `.github/dependabot.yml`, `scripts/sync-vendor.js`, `AGENTS.md`, and the
  security-relevant requirement specs (`004`, `010`, `011`, `012`, `015`, `017`, `019`,
  `021`, `022`, `023`, `024`, `026`, `027`).
- **Assumption:** Production is one Fly.io Machine on the Free plan (`auto_stop_machines =
  "stop"`, `min_machines_running = 0`), TLS terminated at Fly's edge (`force_https = true`,
  `BUUJAI_TRUST_PROXY = "1"`), `/data/buujai.sqlite` on a single volume, single account,
  zero-knowledge client-side encryption.

> No production systems, databases, credentials or Fly resources were accessed.
> Findings are ranked **High / Medium / Low**. "High" means a realistic path to full
> data/key compromise, account takeover, or loss of availability on the deployed box.
>
> **Resolution (2026-12-23):** SEC-01 is specified in
> `docs/requirements/022-trusted-device-key-storage.md` (IndexedDB
> non-extractable DEK key + non-secret marker; v1 migration). SEC-02..SEC-10 are
> specified in `docs/requirements/021-security-hardening.md` (headers/CSP, NIST
> 15-char password policy + blocklist, rate limiting + Argon2 tuning, streaming
> body limits, error normalization, proxy/Origin hardening, password-confirmed
> vault reset + failed-unlock logout, migration export window, record quota).
> SEC-11 (client ReDoS), SEC-13 (server rollback/omission) and SEC-14 (public
> session flags) remain accepted/documented; `__Host-` cookie prefix and
> non-root container (parts of SEC-06/SEC-12) are deferred and documented in
> `021` §Non-goals.
>
> **Follow-up (2026-12-23):** `docs/requirements/023-passkeys.md` removes the
> online password/Argon2 login surface for passkey accounts by separating server
> account authentication (WebAuthn passkeys + recovery codes + step-up) from the
> unchanged local vault passphrase/Secret Key KEK (password never sent to the
> server for passkey accounts), complementing 021's rate limiting and Argon2
> tuning for legacy password accounts.
>
> **Review 2 (2026-12-26):** Re-reviewed the actual implemented code after `021`,
> `022`, `023`, `024`, `026` and `027`, and added new findings **SEC-15..SEC-23**
> (see §9). SEC-01..SEC-10 are implemented and verified in code with the noted
> residuals; SEC-11..SEC-14 remain accepted. Findings needing attention:
> **SEC-23 (High)** — the reviewed `serveStatic` implementation was vulnerable to
> arbitrary file read via URL-scheme injection (`file:`), and the current working
> tree contains a filesystem path-containment fix plus `tests/staticFiles.test.js`;
> **SEC-15** — unauthenticated first-run setup claim on a fresh/upgrading deploy
> (pre-existing `004` gap surfaced by the public auto-deploy setup in `026`).

---

## 1. Executive summary

The zero-knowledge architecture is sound in its core cryptography and data flow:
AES-256-GCM per record with random IVs and id-bound AAD, 2SKD key derivation
(PBKDF2-SHA-256 650 000 + HKDF-SHA-256 + XOR), an Argon2id-hashed account password,
32-byte session tokens stored only as SHA-256 hashes, server-side parameterized SQL,
an `HttpOnly`/`SameSite=Lax` cookie, an Origin-based CSRF check with no CORS, and a
client that never sends plaintext records, CSV content, tags, rules or keys to the
server. No SQL injection, stored XSS, path traversal or plaintext-in-transit issue
was found in the reviewed paths.

The main risks are **not** in the cipher design; they are in the *browser/server
environment around it*:

1. **The trusted-device `localStorage` record stores the Secret Key and the device
   key that unwraps the DEK side-by-side**, so its "device-wrapped DEK" is
   obfuscation, not protection. Any XSS, malicious extension, or local profile read
   yields both key factors and the DEK.
2. **No Content-Security-Policy or other security headers are sent at all.** For an
   app holding the DEK/Secret Key in JS memory and key material in `localStorage`,
   missing CSP removes the single strongest defense-in-depth control against XSS
   and clickjacking.
3. **No rate limiting or lockout on `/api/session/login` / `/api/session/verify`.**
   On a 256 MB shared-CPU Machine, unauthenticated Argon2id verification attempts
   are a cheap CPU/memory DoS, and online password guessing is unbounded.
4. **Unbounded request bodies** are read fully into memory before any size check on
   most routes (and the limit on `/records/batch` is applied *after* reading),
   enabling memory-exhaustion DoS on the 256 MB Machine.
5. **Forwarded-header trust and an optional Origin check** make CSRF protection
   environment-dependent; `SameSite=Lax` currently covers modern browsers, but the
   server should not rely on that alone.
6. **Metadata and legacy-migration leakage**: plaintext email/user-agent/timestamps,
   record counts/sizes; while a legacy migration is pending the API serves plaintext
   rows and Fly volume snapshots (14-day retention) can retain pre-purge plaintext.

### Findings at a glance

| ID | Severity | Area | Finding | Status after Review 2 (2026-12-26) |
|----|----------|------|---------|--------|
| SEC-01 | High | Client keys | Trusted-device `localStorage` stores Secret Key + device key + wrapped DEK together | **Resolved (022)** — non-extractable DEK in IndexedDB + non-secret v2 marker; v1 migrated/deleted. Residual same-origin script/extension and profile/OS boundary (§9.1) |
| SEC-02 | High | HTTP hardening | No CSP, frame, sniff, referrer, permissions or HSTS headers | **Resolved (021)** — all responses, inline scripts moved to files; `'unsafe-eval'`/style inline documented (§9.1) |
| SEC-03 | High | Auth / DoS | No rate limiting on login/verify; weak password floor; Argon2 CPU/memory DoS | **Resolved with residual (021/023)** — persistent lockout, client + general + scoped limits, Argon2 19 MiB/2 + 2-slot queue, 15–200 code-point policy. Residual SEC-16/17/18 |
| SEC-04 | Medium | Input handling | Unbounded JSON bodies and post-read size checks | **Resolved (021)** — streaming byte caps, Content-Type, per-route limits; global Bun ceiling absent (SEC-22) |
| SEC-05 | Medium | Errors/robustness | Internal error message leakage; malformed URI/body shapes produce 500s | **Resolved (021)** — generic 500 + server log, safe decode/plain-object validation, cookie token cap |
| SEC-06 | Medium | CSRF/proxy | Unconditional `X-Forwarded-*`/Host trust; missing Origin allowed; cookie lacks `__Host-` | **Resolved; `__Host-` deferred (021)** — `BUUJAI_TRUST_PROXY=1` gate, Origin + `Sec-Fetch-Site`, unchanged cookie flags. Per-client IP trust assumption SEC-18 |
| SEC-07 | Medium | Availability | Vault reset needs only a session; password-only account delete / vault overwrite | **Resolved with residual (021/023)** — password-confirmed public reset, passkey reset/delete authenticated + step-up; records/vault-save/idle-timeout remain session-only and passkey/recovery alone can destroy data (SEC-20) |
| SEC-08 | Medium | Session | Login session issued before client unlock; failed unlock leaves valid server session | **Resolved (021/023)** — failed password unlock logs out best-effort; passkey new-browser session is intentional and step-up protects sensitive actions |
| SEC-09 | Medium | Privacy | Metadata leakage; legacy plaintext export window and volume snapshots | **Mitigated / accepted (021)** — export bound to 15-minute session; metadata + Fly volume snapshots still accepted |
| SEC-10 | Medium | Quotas | No record-count/size quota on encrypted store; volume can be filled | **Resolved (021)** — transactional record/character quota (`413 STORAGE_QUOTA_EXCEEDED`) |
| SEC-11 | Low | Client | User-defined regex can hang the UI (ReDoS, client-only) | **Accepted** (unchanged) |
| SEC-12 | Low | Supply chain | Vendored library versions untracked; container runs as root | **Partly resolved (027/026)** — exact pins, lockfile, generated vendor from npm, pinned base image digest, pinned Actions, Dependabot; non-root user still deferred/accepted |
| SEC-13 | Low | Integrity | Malicious/misbehaving server can omit or roll back records undetected | **Accepted** (zero-knowledge limit) |
| SEC-14 | Low | Info | Public `GET /api/session` reveals setup/vault/migration state | **Accepted**; now also returns public `authMode` (023) |

---

## 2. Threat model and assets

**Protected assets**

- Plaintext transactions (titles, dates, amounts), tags, tag rules, redaction rules,
  import metadata, reports.
- Key material: account **Secret Key** (128-bit, device-generated), **DEK** (256-bit),
  **KEK** (derived, never persisted), account password.
- Availability and recoverability of the encrypted vault and the SQLite database.

**Adversaries considered**

1. **Unauthenticated internet attacker** — can reach `/api/session*` and static files.
2. **Server/DB compromise or curious operator** — sees `users`, `sessions`,
   `data_vault`, `encrypted_records`, logs and Fly volume snapshots.
3. **Password-only attacker** — knows the account password but not the Secret Key
   (or vice-versa).
4. **Same-origin script execution (XSS / malicious browser extension)** — can read
   `localStorage`, JS memory and call the app's own API with the session cookie.
5. **Network attacker** — TLS is terminated at Fly; Headers are respected for the
   `Secure` cookie flag (`isHttpsRequest`).

**Explicit trust assumptions**

- The server cannot decrypt records; it can, however, return altered ciphertext,
  omit records, roll records back to older valid ciphertext, or lie about state.
- The browser is trusted while the app is open; the Secret Key is shown once and
  stored only in memory and (optionally) the trusted-device `localStorage` record.

---

## 3. Controls verified as sound

- **Record encryption** (`src/client/js/util/crypto.js`): AES-256-GCM with a fresh
  12-byte random IV per record, AAD `buujai-record-v1:<id>` binding ciphertext to
  the record id, JSON payload inside ciphertext only.
- **Vault envelope** (`crypto.js`, `routes/vault.js`): KEK = PBKDF2(password, salt =
  HKDF(storedSalt, salt=email)) XOR HKDF(SecretKey, salt=email); DEK 256-bit wrapped
  with AES-GCM + AAD `buujai-vault-dek-v3`; salt 16 bytes, IV 12 bytes, ciphertext
  48 bytes; server validates shape, canonical base64 and iteration bounds
  (100 000–2 000 000). A server-database thief without the 128-bit Secret Key cannot
  derive the KEK.
- **Account auth** (`src/server/services/auth.js`): Argon2id password hash; unknown
  email runs a dummy verification for timing equalisation; 32-byte random session
  token stored only as SHA-256 hex; `HttpOnly; SameSite=Lax; Path=/` cookie with
  `Secure` when the request is HTTPS (including `X-Forwarded-Proto`); absolute 30-day
  expiry and server-enforced idle timeout; 60 s lazy touch and non-touching
  `GET /api/session` status probe; password change atomically re-wraps the vault,
  updates the hash and deletes other sessions; account deletion wipes records,
  vault, sessions, legacy tables and sets `PRAGMA secure_delete = ON`.
- **SQL safety**: every statement is parameterized or uses internal constant table
  names; no user string is interpolated into SQL (`routes/*.js`, `db/*.js`).
- **Static serving**: `..` traversal is rejected after percent-decoding; only files
  under `src/client/` are reachable; `.dockerignore` excludes `tests`, `docs`,
  `tmp`, `*.sqlite*`, `*.csv` and bench assets from the production image.
- **XSS posture**: no `{{{triple-stash}}}` in any `.hbs`; Handlebars auto-escapes;
  dynamic `innerHTML` uses escaped values (`escapeHtml`) or Handlebars templates; no
  `eval`/`new Function`/`document.write`; no external CDN/font requests; no
  `console.log` of data in the client.
- **Transport/CSRF basics**: API responses are `Cache-Control: no-store`; no CORS
  headers and no `OPTIONS` handler; state-changing methods are checked against the
  effective origin; `Origin: null` is rejected; no state-changing `GET` endpoints.
- **Deployment**: single Machine, volume mount asserted (`BUUJAI_REQUIRE_DATA_VOLUME`),
  `force_https = true`, `GET /api/session` health check, migrations append-only and
  fail-closed on newer schema; legacy purge does `DROP TABLE`, `secure_delete`,
  `VACUUM` and WAL truncate.
- **Data deletion flows**: Settings delete-data verifies the account password with
  `POST /api/session/verify` first; account delete requires the password server-side.

---

## 4. Findings

### SEC-01 (High) — Trusted-device record stores full key material reversibly

**Where:** `src/client/js/util/crypto.js` (`createTrustedDeviceRecord`,
`isValidTrustedDeviceRecord`, `unwrapTrustedDek`),
`src/client/js/components/vault.js` (`readTrustedDevice`, `writeTrustedDevice`),
`AGENTS.md` §Zero-knowledge encryption.

**What:** `localStorage['buujai.trustedDevice.v1']` is a single JSON object:

```json
{
  "version": 1,
  "secretKey": "<32 hex chars>",
  "deviceKey": "<base64 32 bytes>",
  "iv": "...",
  "wrappedDek": "...",
  "vaultFingerprint": "..."
}
```

The device key that unwraps `wrappedDek` is stored in the same object, and the
canonical Secret Key is stored in plaintext beside it. `unwrapTrustedDek` needs no
password: it uses `deviceKey` from the same record. The "wrapping" therefore only
prevents accidental plaintext exposure of the DEK; it does not protect against
anyone who can read `localStorage` — which is exactly the XSS/extension threat
model that CSP is meant to defend.

**Impact:** Any XSS, malicious browser extension with `localStorage`/host access,
shared-profile user, or backup/profile sync leak gives the attacker the Secret Key,
the device key, the wrapped DEK and thus full decryption of every record. The
attacker can also mint valid `data_vault` updates and change the account password
if they also know the password (or simply decrypt offline). This is the highest-value
target in the app.

**Mitigation / recommendation:**

- Short term (must): pair with SEC-02 (strict CSP) so script injection is
  substantially harder; keep no dynamic HTML sinks; document the residual risk in
  `docs/requirements/010` and the user-facing security note.
- Medium term (design decision): eliminate the recoverable key bundle at rest. Options:
  - Store a **non-extractable** WebCrypto `CryptoKey` in IndexedDB (structured
    clone) for the device wrap and keep only the wrapped DEK/fingerprint in
    `localStorage`; note a same-origin XSS can still *use* the key, but a
    `localStorage`/JSON exfiltration or extension scrape no longer exports raw key
    bytes, and the Secret Key would need to be re-entered (or encrypted under a
    derive-only key) rather than stored in the clear.
  - If the Secret Key must be kept for password-change/rewrap flows, derive the
    Secret Key again from a device-held Secret Key or require re-entry on
    password change instead of persisting `secretKey` in plaintext.
  - Add "Remember this device" default off vs on policy decision and expiry /
    fingerprint binding (already bound to vault fingerprint).
- Add an `[e2e]` scenario asserting the trusted-device record never contains the
  raw DEK and documents which fields are present, and a browser test asserting
  logout/forget-device removes it.

---

### SEC-02 (High) — No security headers and no Content-Security-Policy

**Where:** `src/server/index.js` (`createFetchHandler`, `serveStatic`),
`src/client/index.html`, `src/server/lib/http.js`, `fly.toml`.

**What:** No response anywhere sets `Content-Security-Policy`,
`X-Content-Type-Options`, `X-Frame-Options` / `frame-ancestors`,
`Referrer-Policy`, `Permissions-Policy`, `Cross-Origin-Opener-Policy`,
`Cross-Origin-Resource-Policy`, or `Strict-Transport-Security` (Fly sets HTTPS
redirect, but HSTS is not set by the app).

The page includes two inline `<script>` blocks (`index.html` lines 9–23 and
37–52), so a strict CSP requires moving them to files or using hashes. There is a
chart canvas, some inline `style=` attributes, and `data:`/JSON usage; the CSP
should be designed against the actual app rather than a generic template.

**Impact:**

- No CSP means any future XSS (a Handlebars mis-use, a DOM sink, a compromised
  vendored script) executes with full access to the DEK/Secret Key in memory and
  `localStorage` (see SEC-01) and can exfiltrate decrypted data or modify records.
- No frame protection allows clickjacking: the app can be embedded in a hostile
  page to trick the user into destructive actions (delete data, change password,
  forget device), especially since several destructive modals are click-driven.
- No `nosniff` allows MIME-type confusion on static files; no `Referrer-Policy`
  can leak internal URLs to external links (there are no external links, but
  defense-in-depth).

**Recommendation:**

- Send a single security-header helper for **all** responses (API and static):
  - `Content-Security-Policy` hardening baseline:
    `default-src 'self'; script-src 'self' 'sha256-<theme-script>' 'sha256-<require-config-script>'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self'; font-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'; object-src 'none'`
    (or move inline scripts to `/js/theme-boot.js` and `/js/require-config.js`,
    then drop the hashes). Note Chart.js may require `'unsafe-inline'` for styles
    only, never for scripts.
  - `X-Content-Type-Options: nosniff`
  - `X-Frame-Options: DENY` (plus CSP `frame-ancestors 'none'`)
  - `Referrer-Policy: no-referrer`
  - `Permissions-Policy: camera=(), microphone=(), geolocation=(), payment=()`
  - `Cross-Origin-Opener-Policy: same-origin`
  - `Cross-Origin-Resource-Policy: same-origin`
  - `Strict-Transport-Security: max-age=31536000; includeSubDomains` when HTTPS
    (or unconditionally behind Fly; guard for local HTTP).
- Add `[api]` tests asserting headers on `/api/session`, an authenticated route
  and `/index.html`; add an `[e2e]` scenario asserting no console/CSP violations,
  no external requests, and that the app boots under the CSP.
- Consider `sourceMappingURL`/source files are not served for production assets.

---

### SEC-03 (High) — No rate limiting, brute-force protection, or strong password floor

**Where:** `src/server/routes/session.js` (`login`, `verify`, `setup`),
`src/server/services/auth.js` (`hashPassword`, `verifyPassword`, `MIN_PASSWORD_LENGTH`),
`fly.toml` (256 MB, `shared-cpu-1x`).

**What:**

- `POST /api/session/login` is public. Every attempt with a known email runs
  Argon2id verification; every attempt with an unknown email runs Argon2id against
  a cached dummy hash. There is no per-IP/per-account throttle, delay, lockout or
  `429`.
- `POST /api/session/verify` (authenticated) also performs Argon2id verification
  with no limit; it is used by vault creation and the delete-data confirmation.
- `POST /api/account/password` and `POST /api/account/delete` perform password
  verification/hashing with no limit.
- `MIN_PASSWORD_LENGTH = 8` with no complexity or breached-password guidance;
  the password is both the server login secret and one factor of the KEK.
- Argon2id is invoked with Bun defaults; the Machine has 256 MB total and the Fly
  proxy allows up to 250 concurrent requests. Parallel unauthenticated login
  attempts can consume all CPU/memory (in addition to slowing legitimate logins),
  and auto-stop/auto-start does not help while requests are arriving.
- Unknown-email timing equalisation exists (good) but does not prevent resource
  exhaustion or guessing.

**Impact:**

- Online password guessing against a publicly reachable single account.
- Unauthenticated denial of service of the whole app (including health-check
  `GET /api/session`, which is cheap, but the server process becomes CPU/memory
  starved) with a trivial loop of login requests.
- If an attacker has the session cookie (XSS), `verify` / password change endpoints
  allow unbounded password guesses to obtain the password, which combined with
  SEC-01's Secret Key gives full permanent compromise.

**Recommendation:**

- Add an in-process fixed-window/sliding-window limiter (single Machine makes
  in-memory acceptable; document that it resets on restart):
  - keyed by client IP (from `X-Forwarded-For` only when trusted-proxy mode is on,
    see SEC-06; otherwise socket/peer) and by normalized email for login;
  - limits e.g. 10 attempts / 15 min for login, stricter for failures, with
    exponential `Retry-After`; return `429 RATE_LIMITED`;
  - also limit `verify`, `account/password`, `account/delete` (e.g. 5/min).
- Tune Argon2id explicitly to the 256 MB box (`memoryCost`, `timeCost` via
  `Bun.password.hash` options) and cap concurrent hash operations with a small
  queue/semaphore so the process cannot be OOM-killed; consider 32–64 MB Argon2
  memory and document the chosen parameters.
- Raise the password floor to 12–16 characters (or zxcvbn-style guidance) and show
  guidance at setup/change; this is a product decision — record in spec/`017`.
- Add `[api]` tests for 429 behavior and `Retry-After`; document rate-limit reset
  semantics as accepted.

---

### SEC-04 (Medium) — Unbounded request bodies and post-read size limits

**Where:** `src/server/lib/http.js` (`readJson`, `readJsonLimited`),
`src/server/routes/session.js`, `routes/vault.js`, `routes/account.js`,
`routes/records.js`, `routes/migration.js`.

**What:**

- `readJson(req)` calls `await req.text()` with no size cap, then `JSON.parse`.
  It is used by `/api/session/setup`, `/api/session/login`, `/api/session/logout`,
  `/api/vault` PUT, `/api/records/:id` PUT, `/api/account/*`, `/api/migration/finalize`.
- `readJsonLimited` (only `/api/records/batch`) also reads the entire body into a
  string first and only then checks `TextEncoder().encode(text).length > maxBytes`.
  The 10 MiB limit therefore does not prevent a 100 MB+ body from being buffered.
- `Bun.serve` may apply its own (large) default request-body limit (current Bun
  versions allow up to 128 MiB unless configured); 128 MiB per request on a 256 MB
  Machine with concurrency is a memory-exhaustion vector, and `req.text()` +
  `JSON.parse()` temporarily doubles memory.
- No `Content-Type` check: requests with `text/plain` or other types are accepted
  and parsed as JSON.
- No plain-object/shape validation in `login`/`setup` before property access
  (`body === null` or an array/string produces a `TypeError` path → 500, see
  SEC-05).

**Impact:** Unauthenticated or authenticated memory-exhaustion DoS; oversized
bodies can crash the Machine or trigger restarts. Malformed JSON shapes leak
internal errors.

**Recommendation:**

- Before reading any body, check `Content-Length` when present against a per-route
  limit and reject with `413`; wrap reading in a streaming byte counter so chunked
  requests cannot exceed the cap. Apply `Bun.serve` `maxRequestBodySize` as a
  defense-in-depth global ceiling (e.g. 12 MiB; the batch endpoint needs 10 MiB).
- Per-route limits: session/account/vault ≈ 8 KiB (vault ciphertext is fixed size;
  4 KiB is enough), records PUT ≤ ~1.5 MiB (1 MiB ciphertext base64), batch 10 MiB.
- Enforce `Content-Type: application/json` (or allow absent for `logout`) and
  return `415` otherwise.
- Add a shared `requirePlainObject(body, code)` helper used by every body-reading
  route; return `422` not 500.
- Add `[api]` tests for 413 on oversized/chunked bodies and malformed content types.

---

### SEC-05 (Medium) — Internal error leakage and uncaught URI/body errors

**Where:** `src/server/index.js` (catch block line 178), `matchPath` line 64,
`serveStatic` line 132, `routes/session.js` `login`/`setup`.

**What:**

- On an unexpected throw the handler returns
  `fail('INTERNAL_ERROR', err?.message || 'Internal server error', 500)`. Internal
  messages (SQLite errors, stack-derived details, file paths, Node/Bun errors) can
  reach any client. Even for a single-user app, this is avoidable information
  disclosure and can reveal database/schema details to an unauthenticated attacker
  who can trigger errors.
- `matchPath` calls `decodeURIComponent(pathParts[i])` and `serveStatic` calls
  `decodeURIComponent(pathname)` with no `try/catch`. A malformed percent-encoded
  path such as `/api/records/%E0%A4%A` or `/%ZZ` throws `URIError`; `matchRoute`
  is called outside the handler `try`, so the exception escapes the fetch handler
  (Bun turns it into a 500/connection error; behavior depends on Bun version). It
  should deterministically return `400` (`MALFORMED_PATH`) or `404`.
- `login` and `setup` read `body.email` after `readJson` without checking the body
  is a plain object: JSON `null`/`[]`/`"x"`/`123` triggers a `TypeError`
  (`body.email` is undefined on strings/arrays, but null throws; `body.email`
  access on `null` throws). This also becomes a 500 with the TypeError message.
- `setIdleTimeoutRoute` has a branch `if (!isPlainObject(body)) validateIdleTimeout(undefined);`
  which always throws `INVALID_IDLE_TIMEOUT` before the keys check — behaviorally
  fine (422) but convoluted.
- `logout` is public and idempotent, but `parseSessionCookie` on an arbitrarily
  large Cookie header will `sha256` the huge value; header size is bounded by the
  proxy, but adding a max token length is trivial.

**Recommendation:**

- Return a generic message for any non-`ApiError` (`'Internal server error'`) and
  log the full error server-side (without request bodies or secrets, per AGENTS).
- Wrap `decodeURIComponent` in a helper returning `400 MALFORMED_PATH` (API) or
  `404` (static), or avoid decoding route params until after matching and reject
  invalid encodings.
- Validate body shape (`plain object`) consistently in all routes before field
  access; return `422 INVALID_REQUEST` (or route-specific code).
- Cap session token length in the cookie parser (e.g. <= 128 chars) and reject
  early.
- Add `[api]` tests for malformed paths, JSON `null`, arrays, non-object bodies,
  and that 500s never echo internal text.

---

### SEC-06 (Medium) — Forwarded-header trust, optional Origin, cookie prefix

**Where:** `src/server/lib/origin.js`, `src/server/index.js` (`checkOrigin`),
`src/server/services/auth.js` (`cookieHeader`, `isHttpsRequest`).

**What:**

- `effectiveRequestOrigin` trusts `X-Forwarded-Proto` and `X-Forwarded-Host`
  unconditionally, falling back to `Host` and `url.host`. `isHttpsRequest` also
  trusts `X-Forwarded-Proto`. There is no way to say "I am behind a trusted proxy"
  (e.g. `BUUJAI_TRUST_PROXY=1`); local `bun run dev` has the same behavior.
- `checkOrigin` allows requests with **no** `Origin` header. Modern browsers send
  `Origin` on cross-origin `POST` (including forms) and `SameSite=Lax` prevents
  the session cookie from being sent on cross-site `POST`/`PUT`/`DELETE`, and
  there is no CORS, so practical CSRF risk today is **low**. But this relies on
  browser behavior and cookie semantics rather than an explicit server policy.
  A cross-site fetch with a custom header (e.g. `X-Forwarded-Host: attacker`) would
  trigger a preflight which the server does not answer (no CORS), so a browser
  cannot make that combination reach the handler — but the header spoof is still
  possible for non-browser clients or if another service/proxy in front forwards
  arbitrary headers.
- Cookie is `buujai_session` without the `__Host-` prefix (`Secure; Path=/; no
  Domain`). If the app is ever hosted on a shared parent domain (or with a sibling
  subdomain / on `*.fly.dev` if shared), a sibling origin can overwrite/toss a
  cookie of the same name (fixation/DoS). On the default `buujai.fly.dev` single
  app this is theoretical.
- `checkOrigin` returns `403` for wrong origin on all state-changing `/api/*`
  routes including public login/logout; that is good. Requests without `Origin`
  are allowed (curl, tests, older clients) — keep allowed for non-browser clients
  only if paired with `Sec-Fetch-Site` or an explicit proxy mode.

**Recommendation:**

- Add explicit proxy mode: `BUUJAI_TRUST_PROXY=1` (set in `fly.toml`) gates
  `X-Forwarded-Proto`/`X-Forwarded-Host`/`X-Forwarded-For`; default off so local
  and direct exposure derive from `url`/`Host` only. In proxy mode, optionally
  accept only configured hostnames (`BUUJAI_PUBLIC_HOST`) to reject Host-header
  poisoning and cross-host requests.
- On state-changing requests, if `Sec-Fetch-Site` is present require
  `same-origin` (or `none`); reject `cross-site`/`same-site`. Continue the Origin
  comparison; consider rejecting missing Origin for browser-identified requests
  (`Sec-Fetch-Mode` present) while allowing non-browser clients without both
  headers.
- Adopt `__Host-buujai_session` in production (requires `Secure`, `Path=/`, no
  `Domain`), with a dev fallback (plain name or `Secure` over localhost) or test
  setup update; document in `004`/`017`/AGENTS.
- Do not rely on `Host` for cookie `Secure`; in proxy mode use
  `X-Forwarded-Proto` (already) and always set `Secure` in production.

---

### SEC-07 (Medium) — Destructive operations protected only by session or password

**Where:** `src/server/routes/vault.js` (`remove`),
`src/server/routes/account.js` (`changePassword`, `deleteAccount`),
`src/client/js/components/vault.js` (`reset`), `views/settings.js`.

**What:**

- `DELETE /api/vault` deletes the vault envelope and every encrypted record with
  only a valid session cookie. The UI reset modal (`#vault-reset-confirm`) has no
  password confirmation and the server has no extra check. A stolen session
  cookie (XSS/device theft) or accidental click permanently destroys all data.
- `POST /api/account/delete` requires only the account password (not the Secret
  Key). `POST /api/account/password` requires the current password and a
  shape-valid vault envelope, but the server cannot verify the envelope unwraps
  the existing DEK (it cannot decrypt). Therefore an attacker who knows the
  password but not the Secret Key can delete the account/data or replace the
  vault envelope with one wrapping a new DEK, making existing records permanently
  undecryptable while leaving ciphertext on the server.
- The client keeps the server session after a failed unlock (see SEC-08), which
  increases exposure of these endpoints to a password-only attacker.

**Impact:** Availability/integrity loss under credential compromise; not a
confidentiality break in the zero-knowledge model (without Secret Key/DEK the
records stay encrypted), but data can be irreversibly lost. This is partly an
inherent limitation of a server that cannot verify key material; it should be an
explicit accepted risk with mitigations.

**Recommendation:**

- Require password re-verification before `DELETE /api/vault` (client already has
  `POST /api/session/verify`; add a server-side proof: e.g. a short-lived
  re-auth token or a `password` field verified in the reset route). At minimum,
  make the UI modal require typing a confirmation, and log the action.
- Rate-limit destructive/credential endpoints (SEC-03) and require a recent
  re-authentication for password change/delete.
- Document the password-only account deletion/vault replacement as an accepted
  residual risk in `017`/`010`, and consider requiring the Secret Key (client-side
  verification against the vault fingerprint can't prove key knowledge to the
  server without a zero-knowledge proof; simpler: client-side gate + explicit
  "I have my recovery kit" confirmation — still not server-enforceable).
- Add `[api]` tests for re-auth and 429s; browser tests for the reset confirmation.

---

### SEC-08 (Medium) — Server session created before client unlock; failed unlock keeps it

**Where:** `src/client/js/views/auth.js` (`submitLogin`),
`src/client/js/components/vault.js` (`afterLogin`, `loadStoreForExisting`),
`src/server/routes/session.js` (`login`).

**What:** `submitLogin` calls `POST /api/session/login` first, which creates a
session and sets the cookie. The client then attempts to derive/unwrap the DEK
with `password + Secret Key`. If the Secret Key is wrong (or the trusted-device
record mismatches), the UI shows "Incorrect password or Secret Key", but the
server session remains valid. The user is not signed in client-side, yet the
cookie authenticates API calls; the page reload path eventually calls
`logoutToLogin`, but until then (and for any non-UI caller) the session exists.
This also means a password-only attacker obtains an authenticated session (needed
to call `/api/session/verify`, vault/record APIs) even though they cannot decrypt;
see SEC-07.

**Impact:** Session exists without demonstrated key possession; enables the
password-only destruction/overwrite paths, and leaves a stray active session in
the server session list when the user thinks login failed (confusing session
management/UI).

**Recommendation:**

- On any post-login unlock failure (wrong Secret Key, corrupt/unsupported, or
  migration failure), call `api.session.logout()` (best effort) and clear the
  cookie before showing the error, so no authenticated session survives an
  unsuccessful unlock. Add a browser test.
- Keep the server login separate from unlock if desired, but make the session
  lifecycle explicit: session is only considered "signed in" after unlock; UI and
  server session list should not show a session created by a failed unlock.
- Consider a short-lived "pre-auth" step for vault fetch/verify before issuing the
  full session cookie if the product spec wants stronger semantics; document the
  tradeoff (more round trips).

---

### SEC-09 (Medium) — Metadata leakage, migration plaintext window, volume snapshots

**Where:** `src/server/db/migrations.js` (`baselineUp`, `zeroKnowledgeStoreUp`),
`routes/migration.js` (`exportSnapshot`), `routes/session.js` (`getSession`),
`services/auth.js` (sessions), `fly.toml` (snapshots), `docs/requirements/010`.

**What:**

- The server still stores in plaintext: account **email** (`users.email`), user
  agents (`sessions.user_agent`), timestamps, session metadata, record ids (random),
  ciphertext sizes, `data_vault` iteration/salt/iv/ciphertext metadata, and record
  count. Fly logs will include client IPs. This is inherent to the current design
  but means "zero-knowledge" is about content, not metadata; make that explicit.
- While `data_migration = 'pending'`, legacy plaintext tables remain and
  `GET /api/migration/export` returns the entire plaintext snapshot (transactions,
  titles, amounts, tags, rules, import filenames) to **any authenticated session**.
  If migration is never completed (user never logs in, crashes mid-way, or a bug),
  plaintext persists indefinitely. `finalize` drops tables, uses `secure_delete`,
  `VACUUM` and WAL truncate — good for the live file.
- Fly scheduled volume snapshots are retained 14 days; a snapshot taken while
  `pending` (or before a purge/cleanup) can preserve plaintext data even after
  finalize. Snapshots are not controlled by the app.
- `GET /api/session` is public and reveals `setupRequired`, `vaultExists`,
  `migrationRequired`, `idleTimeoutMinutes`, and (if a valid cookie is sent)
  `user.email`, `authenticated`, `expiresAt`; `forgotten` reflects a revoked
  session tombstone. This is minor state disclosure (useful for the SPA, not a
  credential leak) but worth noting.
- `import_batches` legacy rows include `raw_content` in old databases until
  `piiRedactionUp` nulls/drops it (migration handles this on upgrade).

**Recommendation:**

- Document the plaintext metadata list and retention in `010`/`011`/`019` and the
  product privacy note; avoid logging email/IP where possible in app code (Fly
  logs are outside the app).
- For migration: make the pending state time-bounded or require explicit user
  action; consider refusing `GET /api/migration/export` for sessions that did not
  just complete `POST /api/session/login` (e.g., short-lived export token bound to
  the login) or encrypting legacy export at rest; ensure failure paths roll back
  cleanly (`vault.commitMigration` does) and that rollback doesn't leave
  `pending` forever. Document that snapshots taken pre-purge may contain plaintext
  and advise taking a post-migration snapshot / expiring old ones if the user
  controls backups.
- Keep the public session flags minimal; do not add new sensitive fields without
  a spec.

---

### SEC-10 (Medium) — No quota on the encrypted store / volume exhaustion

**Where:** `src/server/routes/records.js` (`MAX_CIPHERTEXT_CHARS = 1 MiB`,
`MAX_BATCH_PUTS = 200`, `MAX_BATCH_DELETES = 500`), `fly.toml` (1 GB volume).

**What:** An authenticated client can PUT arbitrary records (ids are 32 hex
chars, ciphertext up to ~1 MiB) with no count or total-size quota. A compromised
session, a buggy client loop, or a malicious server-side caller can fill the 1 GB
volume or drive up record count; once SQLite cannot write, all writes fail and
the database may be damaged/restarted. `MAX_BATCH_BODY_BYTES` limits a single
request to 10 MiB but not cumulative storage.

**Impact:** Availability (disk full) and cost/cleanup pain; low likelihood on a
personal single-user app, but easy to guard.

**Recommendation:**

- Track per-record kind and a soft total quota (e.g. max records / max ciphertext
  bytes) enforced in `POST /api/records/batch` / `PUT` before writing; return
  `413`/`507` with a clear code. Since records are opaque, a coarse total byte cap
  is enough; expose remaining capacity only if needed by the UI.
- Monitor the volume size in `019` runbook; document the 1 GB limit and how to
  recover from a full disk.
- Add `[api]` tests for quota enforcement.

---

### SEC-11 (Low) — User-defined regex can hang the UI (client-side ReDoS)

**Where:** `src/client/js/util/tag-rules.js` (`compileRule`, `MAX_PATTERN_LENGTH = 256`),
`src/client/js/util/redaction.js` (same pattern style).

**What:** Tag and redaction rules accept arbitrary regular expressions (flags
`i m s u`, pattern up to 256 chars) evaluated in the browser against up to 50 000
titles. Catastrophic backtracking can freeze the main thread (client-side DoS)
and block the UI. The user authors the rules (single-user), so this is mostly
self-inflicted, but rules could be imported from decrypted data created on another
device.

**Recommendation:** Accept as a low-risk limitation; consider a length/step
heuristic or running matching in a Web Worker with a timeout if this becomes a
problem. No server-side risk.

---

### SEC-12 (Low) — Vendored dependency currency and container privileges

**Where:** `src/client/vendor/` (RequireJS 2.3.6, Handlebars 4.7.8, Bootstrap
5.3.3, Chart.js 4.4.3), `Dockerfile` (no `USER`, runs as image default).

**What:** Libraries are vendored, pinned and served locally (good for offline and
supply-chain surface), but there is no documented policy/check for known CVEs
against these specific versions, and the container runs as root inside the Fly
Machine. `bench.html`/bench assets are excluded from the production image by
`.dockerignore` (good).

**Recommendation:** Keep a small `docs/vendor-versions.md` (or comment in
AGENTS) listing versions and review advisories on upgrade; run the container as a
non-root `bun` user if the base image provides one (verify volume permissions on
`/data`), so a future RCE has less privilege. No change to the no-dependency
constraint.

---

### SEC-13 (Low) — Malicious server can omit or roll back records

**Where:** `src/client/js/components/encrypted-store.js` (`load`),
`src/server/routes/records.js` (list/get/put).

**What:** Encryption authenticates each envelope's contents and binds it to its
record id, but no client-authenticated version/sequence, Merkle root or signed
manifest exists. A compromised or malicious server can:

- return an older valid ciphertext for the same id (rollback; AAD still matches,
  decrypts successfully) — e.g. restore an old transaction amount/tag;
- omit records from `GET /api/records` (client treats them as deleted; no way to
  distinguish missing from deleted) or replay a deleted record;
- reorder/replace metadata (`updatedAt` is not authenticated).

**Impact:** Integrity/availability against a malicious server; confidentiality is
preserved. This is an inherent limit of a stateless opaque record store.

**Recommendation:** Record as an accepted limitation in `010`; if future trust
requirements demand it, add client-side authenticated manifests/version stamps
(e.g. record payload contains a monotonically increasing vault sequence or
HMAC-signed checkpoint stored in the vault). Do not block current release.

---

### SEC-14 (Low) — Public session status disclosure

**Where:** `src/server/routes/session.js` (`getSession`).

**What:** Public `GET /api/session` exposes `setupRequired`, `vaultExists`,
`migrationRequired`, `idleTimeoutMinutes`, `authenticated`, `forgotten` and (with
cookie) user email. This is expected for the SPA boot flow; the setup/vault flags
reveal that an instance exists and has a vault. No secret is exposed.

**Recommendation:** Accept; ensure future fields follow the "non-secret flags
only" rule in `010`.

---

## 5. Edge-case / non-findings checked

- **Path traversal:** **Correction (Review 2):** the original `serveStatic`
  string check (`rel.includes('..')`) was insufficient — `new URL(rel, CLIENT_DIR)`
  accepted an absolute `file:` URL after the leading-slash strip and allowed
  arbitrary file read. The current tree uses a filesystem path-containment check
  (`resolve` + `CLIENT_DIR + sep`, NUL rejection); see **SEC-23** in §9.2 and
  `tests/staticFiles.test.js`. No symlinks in `src/client`.
- **SQL injection:** all values are bound parameters; dynamic table names are
  constants (`LEGACY_ACCOUNT_TABLES`, migration tables, `PRAGMA table_info`).
- **XSS:** all templates use `{{ }}` (no triple-stash); dynamic HTML uses
  `escapeHtml`/Handlebars; there are no external scripts, fonts, CDNs or
  `eval`/`new Function`; `console.*` is absent from client modules. The only
  unescaped CSS-ish value is the tag color in an inline `style` attribute
  (`tag-chips.js` `chipHtml`) — user-controlled tag color only, escaped for HTML
  but not CSS; treat as self-only cosmetic risk (validate color format at tag
  validation if desired).
- **CSV import:** parsed entirely client-side with 10 MiB/50k-row limits; titles
  truncated to 512 chars; no export path, so CSV formula injection is not
  applicable; rendered through Handlebars.
- **Crypto:** per-record random 12-byte IV via `crypto.getRandomValues`; AES-GCM
  tag verified by WebCrypto; AAD ties ciphertext to id; vault envelope fixed
  sizes and base64 canonicalization validated both client and server; wrong
  email/password/secret key yields uniform `UNLOCK_FAILED`; legacy v2 helpers are
  migration-only; `secretKey` never sent over the wire (verified by review and
  existing tests). Note JS cannot reliably zeroize immutable strings/keys; the
  raw DEK is held in a `WeakMap` keyed by a non-extractable `CryptoKey` and
  best-effort `.fill(0)` is used — acceptable but not a guarantee.
- **Sessions:** 30-day absolute expiry, server-side idle expiry, non-touching
  status probe, lazy touch, revoked/forgotten tombstones, password change revokes
  other sessions and changes vault fingerprint (invalidating trusted-device
  records), account deletion clears all rows and legacy tables.
- **Deployment:** single Machine and volume guard are enforced in config/tests;
  `force_https` and `X-Forwarded-Proto` handling are correct behind Fly. Agents
  are prohibited from touching production; no secret material in repo
  (`*.sqlite`, `tmp/`, `.env` absent/ignored).
- **Agent/test invariants:** browser fixtures assert no plaintext/Secret Key in
  request bodies or DB rows; e2e enforces no external requests and console/page
  error failure.

---

## 6. Residual / accepted risks

1. **Password-only versus Secret-Key-only compromise** — With the password
   alone, an attacker can authenticate and destroy data (account delete, vault
   overwrite) but cannot decrypt; with the Secret Key alone (e.g., trusted-device
   record) but no password, an attacker with a live session can decrypt and use
   the app; if they stole the localStorage record they need no password at all.
   SEC-01 and SEC-07/08 define the mitigations.
2. **Malicious server integrity** — server can omit/roll back records (SEC-13).
3. **Metadata visibility** — email, user-agent, timestamps, record count/sizes,
   and pre-migration plaintext snapshots (SEC-09).
4. **Client-side ReDoS** — user-authored regex (SEC-11).
5. **JS memory hygiene** — decrypted data/keys exist in JS memory while unlocked;
   the trusted device keeps the app unlocked across reloads while the session is
   valid. This is the product design; SEC-01 reduces at-rest exposure if adopted.

---

## 7. Prioritized remediation plan (proposed follow-up spec `021-security-hardening`)

Ordered for the developer; each item should land with its tests and a spec
update where behavior/contract changes.

1. **Security headers + CSP** (SEC-02) — server header helper for API/static;
   move inline `index.html` scripts to files (or CSP hashes); add `[api]`,
   `[browser]` (app boots, no console violations) and `[e2e]` (real browser CSP,
   no external requests) coverage; update `AGENTS.md` §security/UX conventions if
   cookie/headers change.
2. **Request limits + body validation + error normalization** (SEC-04, SEC-05) —
   per-route size caps checked before/while reading, `Content-Type` check,
   `requirePlainObject`, generic 500s, safe `decodeURIComponent` handling;
   `[api]` tests for 413/400/422/500.
3. **Rate limiting + Argon2 tuning + password policy** (SEC-03) — in-memory
   limiter on login/verify/account endpoints, 429 + `Retry-After`, configurable
   Argon2 parameters safe for 256 MB, password minimum decision (12+); `[api]`
   tests; document reset-on-restart acceptance.
4. **Origin/proxy hardening + cookie prefix** (SEC-06) — `BUUJAI_TRUST_PROXY`
   gate (enabled in `fly.toml`), Host allowlist, `Sec-Fetch-Site` check, optional
   `__Host-` cookie in prod; update `004`/`019` tests.
5. **Session lifecycle on failed unlock + reset re-auth** (SEC-07, SEC-08) —
   logout on unlock failure, password verification on vault reset, recent
   re-auth for destructive endpoints; `[browser]`/`[api]` tests; update `017`.
6. **Trusted-device key-storage decision and docs** (SEC-01) — decide between
   status quo + CSP/extension guidance vs IndexedDB non-extractable device key /
   no plaintext Secret Key; update `010`/`011`; add `[browser]` assertion that
   logout/forget removes the record and an `[e2e]` note if storage shape changes.
7. **Quota + metadata/migration documentation** (SEC-09, SEC-10) — record/size
   quota in records routes, migration export bound to recent login or time-boxed,
   document metadata and Fly snapshot caveat in `010`/`019`; `[api]` tests.
8. **Supply-chain/deployment hygiene** (SEC-12) — vendor version note, non-root
   container user where compatible; `[browser-manual]` or config test only.

---

## 8. Open questions for the product owner

1. Is the Fly app intended for **personal use only** (publicly reachable with a
   single account) or will it be shared/multi-user? The rate-limit and account
   model recommendations assume single-user.
2. Should account deletion / vault reset require a **recent password
   confirmation** (and should failed unlock proactively log out)? This changes
   UX in `017`.
3. Is the **trusted-device `localStorage` key bundle** acceptable as a documented
   risk (e.g., "do not install untrusted extensions; device compromise = vault
   compromise"), or should we invest in the IndexedDB non-extractable device key /
   re-entry design in SEC-01?
4. Should the **legacy migration export** be time-boxed / bound to a fresh
   login, and are pre-migration **volume snapshots** acceptable (could advise the
   user to rotate snapshots after migrating)?
5. Is raising the **password minimum** to 12–16 characters acceptable?
6. Are we ready for the **CSP** work (moving the two inline scripts) and
   cookie rename (`__Host-`) with the associated test updates?

---

## 9. Review 2 — 2026-12-26 (post-021/022/023 implementation)

- **Method:** static read-through of the implemented server, client, templates, schema,
  CI/deploy/vendor config and test lists. No live browser, no test execution, no dynamic
  scan, no production access. The original findings (§4) are retained above as history;
  this section records the current implementation status and new findings.
- **Files examined:** `src/server/index.js`; `src/server/lib/{http,origin,headers,rate-limit,
  password-attempts,hash-queue,step-up,errors,volume}.js`; `src/server/routes/{session,
  passkeys,account,vault,sessions,records,migration}.js`; `src/server/services/{auth,passkeys,
  webauthn,recovery-codes,password-blocklist}.js`; `src/server/db/{index,migrations}.js`;
  `src/client/js/{api,router}.js`; `src/client/js/util/{crypto,webauthn,password-policy}.js`;
  `src/client/js/components/{vault,device-key-store,step-up,passkey-waiting,recovery-kit,
  recovery-codes-modal,vault-reset-modal,idle}.js`; `src/client/js/views/{auth,settings}.js`;
  `src/client/templates/{login,settings,recovery-kit-modal,recovery-codes-modal,
  passkey-add-modal,passkey-remove-modal,delete-data-modal}.hbs`; `src/client/index.html`;
  `package.json`, `Dockerfile`, `.dockerignore`, `fly.toml`,
  `.github/workflows/deploy.yml`, `.github/dependabot.yml`, `scripts/sync-vendor.js`.

### 9.1 Verification of the original findings (SEC-01..SEC-14)

| ID | Result | Implementation evidence | Remaining caveat |
|----|--------|-------------------------|------------------|
| SEC-01 | Resolved | `crypto.js` imports the DEK with `extractable: false` (`importDekKey`, `unwrapDek`); `device-key-store.js` stores only `{ version: 2, vaultFingerprint, dekKey }` in IndexedDB and `{ version: 2, vaultFingerprint }` in `localStorage['buujai.trustedDevice.v2']`; validates AES-GCM/256/non-extractable/usages; clears on mismatch/unavailable; `vault.js` migrates legacy v1 records once and deletes `buujai.trustedDevice.v1`; Settings recovery-kit re-download removed (`022`) | Same-origin script can still *use* the stored non-extractable key while a session is live; extension/profile/OS compromise can use the app; CSP/escaping is the control (`022` non-goals). No raw key at rest (verified for v2; legacy v1 only transiently until first load) |
| SEC-02 | Resolved | `headers.js` emits CSP, `nosniff`, `X-Frame-Options: DENY`, `Referrer-Policy: no-referrer`, `Permissions-Policy`, COOP/CORP, HSTS when HTTPS; `index.js` wraps every response; `index.html` has no inline scripts (`boot-theme.js`, `boot-require.js`) | `script-src 'unsafe-eval'` (Handlebars runtime compile) and `style-src 'unsafe-inline'` are documented accepted CSP relaxations (`021`); no inline scripts/event handlers/CDN |
| SEC-03 | Resolved with residual | Persistent SQLite lockout (`users.failed_login_attempts`/`locked_until`, migration 7; 5 failures → 5 min; lazily expires; success resets); in-memory per-client limit 20/15 min; general token-bucket limiter 300/30 per client + 600/100 global on every request; Argon2id 19 MiB/time 2 via a 2-slot `createHashQueue`; 15–200 code-point password policy + blocklist + NIST guidance; dummy-hash timing equalisation; auth gates check limits/lockout before Argon2 | In-memory scopes reset on restart/Fly auto-stop (SEC-17); per-client key relies on proxy headers (SEC-18); attacker can burn per-account failure budgets to cause temporary login lockout (SEC-16) |
| SEC-04 | Resolved | `http.js` `readBodyText` streams with per-route byte cap (cancels stream), checks `Content-Length` early, requires JSON Content-Type for non-empty bodies; route caps 16 KiB default / 1.5 MiB record PUT / 10 MiB batch; `requireObject`; non-object bodies → 4xx | `Bun.serve` global `maxRequestBodySize` not set (SEC-22); current body routes are bounded by streaming caps |
| SEC-05 | Resolved | `index.js` catches unknown errors → logs `console.error(err)` server-side and returns generic `500 INTERNAL_ERROR`; `matchPath`/`serveStatic` catch malformed percent-encoding (404/route miss); all body routes validate plain object; `parseSessionCookie` caps token length at 256 and `auth.js` `validateEmail`/`parseSessionId` etc. validate shapes | Logging an unexpected error object is server-side only; no request bodies/secrets logged in reviewed paths |
| SEC-06 | Resolved (with accepted deferral) | `origin.js` ignores `Host`/`X-Forwarded-*` unless `trustProxy` (`BUUJAI_TRUST_PROXY=1` in `fly.toml`); `checkOrigin` on `POST`/`PUT`/`DELETE /api/*` checks `Origin` when present + rejects `Sec-Fetch-Site` values other than `same-origin`/`none`; no CORS; cookie `HttpOnly; Path=/; SameSite=Lax; Secure` over HTTPS | Cookie remains `buujai_session` (no `__Host-`; accepted in `021`); missing Origin/`Sec-Fetch-Site` still allowed for non-browser clients (by design) |
| SEC-07 | Resolved with residual | `POST /api/vault/reset` password-confirmed (legacy) and public; `POST /api/vault/reset/passkey` authenticated + step-up; account delete password-confirmed (legacy) or step-up (passkey); password change password-checked (legacy) or step-up + vault shape (passkey); passkey add/remove/regenerate/step-up require step-up (fresh assertion or ≤10 min recovery session); all destructive UI modals are `btn-danger` confirm modals | Records write/delete (`PUT/DELETE /api/records/:id`, `POST /api/records/batch`), `PUT /api/vault`, and `PUT /api/account/idle-timeout` remain session-only because they are normal sync/settings operations; a stolen session cookie can still destroy/overwrite ciphertext (no confidentiality loss) and extend idle timeout up to the 30-day absolute limit. Passkey/recovery alone can also destroy data (SEC-20) |
| SEC-08 | Resolved | `views/auth.js` `submitLogin` logs out best-effort on `UNLOCK_FAILED`/`INVALID_SECRET_KEY`/`CRYPTO_UNAVAILABLE` (and generic post-login failure) and clears session state; corrupt/unsupported cards keep the session intentionally; passkey new-browser login keeps the passkey session and requires local password+Secret Key to unlock, while destructive account/vault/passkey operations still require step-up | Passkey login creates a legitimate session before local vault unlock (by design in `023`); the browser session can read only ciphertext/vault metadata until unlock, and step-up protects sensitive server actions |
| SEC-09 | Mitigated / accepted | `routes/migration.js` requires `session.createdAt` within 15 min for `GET /api/migration/export`; `migration.finalize` drops legacy tables with `secure_delete`, `VACUUM`, WAL checkpoint; metadata remains as accepted | Email, user-agent, timestamps, record counts/sizes, challenge/recovery metadata remain plaintext; Fly volume snapshots (14-day retention) can still retain pre-purge/legacy pages; `GET /api/session` still exposes non-secret state flags + `authMode` |
| SEC-10 | Resolved | `records.js` computes post-change totals inside the write transaction for PUT and batch (deletes first, overwrite replaces chars) and rejects above `MAX_TOTAL_RECORDS`/`MAX_TOTAL_CIPHERTEXT_CHARS` with `413 STORAGE_QUOTA_EXCEEDED`; handler option `recordQuota` for tests | Quota is characters/record count, not actual disk bytes; 1 GB volume remains the hard limit |
| SEC-11 | Accepted | User-authored tag/redaction regex runs client-side; no server evaluation | Unchanged; client-only ReDoS possible |
| SEC-12 | Partly resolved | `package.json` exact-pinned browser deps; `bun.lock`; `src/client/vendor/` generated verbatim by `scripts/sync-vendor.js` from local `node_modules` (postinstall) and git-ignored; Docker image `oven/bun:1.5.0@sha256:…` single-stage; CI `bun install --frozen-lockfile[--production]`; Actions pinned to SHAs; Dependabot for bun/actions/docker; `.dockerignore` excludes bench/tests/docs/tmp/scripts/lockfile/sqlite/csv | Container still runs as root (accepted in `021`); no CVE scanning/automated advisory check beyond Dependabot; vendor sync trusts local `node_modules` (lockfile integrity is the root of trust) |
| SEC-13 | Accepted | Record AES-GCM AAD binds ciphertext to record id, but no authenticated manifest/sequence; server can omit/roll back | Inherent to opaque-record zero-knowledge design |
| SEC-14 | Accepted | Public `GET /api/session` returns setup/vault/migration/idle/authMode flags and (with cookie) user email/expiry; no secret | `authMode` added by `023`; still non-secret state only |

### 9.2 New findings (Review 2)

| ID | Severity | Area | Finding | Status |
|----|----------|------|---------|--------|
| SEC-15 | **High with pending legacy plaintext / Medium for a fresh install** | Setup / deployment | Unauthenticated first-run `POST /api/session/setup` can be claimed by anyone while no account exists; auto-deploy makes a fresh instance reachable before the owner sets up | **Open — pre-existing (`004`), surfaced by `026` auto-deploy** |
| SEC-16 | Low | Availability / auth | Public passkey/recovery attempts can exhaust per-account failure budgets and temporarily block new passkey/recovery logins (15 min); password accounts similarly lock 5 min | **Accepted tradeoff / document** |
| SEC-17 | Low | Rate limits | Passkey/recovery/step-up/challenge/register scopes, per-client limiter and step-up tokens are in-memory per handler; they reset on restart/Fly auto-stop (persistent password lockout survives) | **Accepted / document** |
| SEC-18 | Low | Rate-limit keys | Per-client limits trust `Fly-Client-IP` then the last `X-Forwarded-For` token when `BUUJAI_TRUST_PROXY=1`; proxy header-spoofing or a non-Fly proxy could rotate keys | **Verify / document** |
| SEC-19 | Low | WebAuthn | RS256 credential keys as small as 1024-bit accepted (`n.length >= 128`); `BUUJAI_RP_ID` override can be a parent domain (operator must keep exact hostname) | **Open hardening (optional)** |
| SEC-20 | Low / informational | Passkey/recovery authority | Passkey or recovery code alone can authenticate and (with step-up / 10-min recovery grant) delete account/vault/records or remove the last passkey; last-passkey revert sends the former vault passphrase to the server as the new account password (documented in `023`; UI warning present) | **Accepted design / document** |
| SEC-21 | Low | Session hygiene | Step-up tokens are not explicitly cleared on session logout/revoke/forget; stale entries remain until 5-min TTL/max 1000 (unusable because session ids are `AUTOINCREMENT` and active session required) | **Open hygiene** |
| SEC-22 | Low | Defense-in-depth | `Bun.serve` does not set a global `maxRequestBodySize` (all current body routes enforce streaming caps) | **Open hardening (optional)** |
| SEC-23 | **High** | Static files / path traversal | Old `serveStatic` resolved `new URL(rel, CLIENT_DIR)` after stripping leading `/`; `rel` starting with `file:` became an absolute `file:` URL and served arbitrary process-readable files (`/file:/data/buujai.sqlite`, `/proc/self/environ`, …) unauthenticated | **Fixed in current working tree** (`resolve` + `CLIENT_DIR + sep` containment + NUL check; `tests/staticFiles.test.js`) — see §9.2 |

#### SEC-15 — Unauthenticated first-run setup claim (`POST /api/session/setup`)

**Where:** `src/server/routes/session.js` `setup` / `isPublicApiRoute` in
`src/server/index.js`; `fly.toml`; auto-deploy on push to `main` in
`.github/workflows/deploy.yml` (`026`).

**What:** `POST /api/session/setup` is public and accepts the first caller whenever
`userCount(db) === 0`. There is no setup token, localhost-only restriction, or
one-time secret. The deploy workflow makes a fresh app reachable at its Fly hostname
(`buujai.fly.dev` / the configured app name) as soon as `main` is deployed, before the
owner may open the app. An unauthenticated visitor can poll `GET /api/session`
(`setupRequired: true`) and call setup with their own email and a policy-compliant
password.

**Impact:**

- Fresh empty database: the attacker becomes the single account holder; the owner is
  locked out of setup until the Fly volume/app state is reset (instance squatting /
  denial of setup). No existing user data to decrypt at that point.
- **Upgrading a legacy database:** legacy plaintext tables may still be present
  (`data_migration = 'pending'`, `userCount === 0`). After claiming setup the attacker
  has a freshly created session (`created_at` within the 15-minute window), so
  `GET /api/migration/export` returns the full legacy plaintext snapshot (transactions,
  tags, rules, import metadata) without needing any vault or Secret Key. This is a
  plaintext disclosure path during the migration window.
- The 15-minute export bound and password policy do not mitigate this because the
  attacker creates the account/session themselves before any vault exists.

**Recommendation / follow-up:** Add a setup gate (new spec, likely amending `004`/
`021`/`026`): e.g., require a `setupToken` generated/configured via env/Fly secret
(`BUUJAI_SETUP_TOKEN`, printed once in deploy logs or supplied by the owner) on
`POST /api/session/setup`, or block setup until the token is provided. At minimum,
document in the `019`/`026` runbook: on first deploy (and on any upgrade with pending
legacy data) complete setup immediately and before exposing the URL; consider not
auto-deploying a brand-new database without a setup token. Add `[api]` tests for the
token once specified. This is a pre-existing gap not introduced by `021`–`023`, but the
public, automated deployment in `026` makes the exposure window operationally relevant.

#### SEC-16 — Attacker-triggerable login lockout (per-account failed-attempt budgets)

**Where:** `src/server/lib/rate-limit.js` `SCOPED_LIMITS` (`passkey-login` account 10 /
15 min, `recovery-login` account 5 / 15 min); `src/server/routes/session.js`
`passkeyVerify` records a failure for any bad/unknown credential after consuming a
valid challenge, `recoveryLogin` records failures for invalid codes; `services/auth.js`
`recordPasswordFailure` (password accounts, 5 failures / 5 min persistent lock).

**What:** Any unauthenticated client can:

- call public `POST /api/session/passkey/options` (which returns `allowCredentials`),
  then post failing assertions to `POST /api/session/passkey/verify` 10 times to exhaust
  the account's `passkey-login` bucket for 15 minutes; and/or
- send 5 invalid recovery codes to `POST /api/session/recovery/login` to exhaust the
  account's `recovery-login` bucket for 15 minutes.

Existing authenticated sessions and remembered devices keep working; only new
passkey/recovery logins are blocked until the window expires. Password accounts have the
same DoS property via the persistent 5-failure/5-minute lockout.

**Assessment:** This is the standard online-guessing-throttle tradeoff; availability
only, no confidentiality/integrity impact. No recovery path is needed beyond waiting
15 minutes (or using an existing session). Document it in `021`/`023` residual notes;
optionally consider progressive delays or per-client limits alone for passkey assertions
if lockout annoyance becomes an issue. Not blocking.

#### SEC-17 — In-memory limits and step-up state reset on restart / Fly auto-stop

**Where:** `src/server/index.js` `createFetchHandler` (per-handler `requestLimiter`,
`authLimiter`, `scopedLimits`, `stepUpStore`); `src/server/lib/rate-limit.js`;
`src/server/lib/step-up.js`; `fly.toml` `auto_stop_machines = "stop"` /
`min_machines_running = 0`.

**What:** The persistent password lockout (migration 7) survives restarts/Fly auto-stop.
The per-client failed-password limiter, general request limiter, all `023` scoped
failure/challenge-issue buckets and step-up tokens are per-process and reset whenever
the Machine restarts or auto-starts from stopped. In the common Fly auto-stop
deployment, an idle instance cold-starts with fresh budgets on the first request.

**Impact:** Passkey login/recovery codes are cryptographic/high-entropy (128-bit secret
for recovery codes; public-key signatures for passkeys), so brute-force feasibility is
not increased meaningfully; step-up token loss is fail-closed (re-confirm); the main
effects are temporary loss of per-client/per-account throttling and the ability to
create more challenge rows (`challenge-issue` 30/15 min reset; general limiter also
resets but still caps per second). Password accounts retain the persistent SQLite
5-failure/5-minute lockout across restarts. Document as accepted residual; if desired,
persist passkey/recovery failure counters in SQLite (new migration) or accept the
in-memory tradeoff for a single-user app.

#### SEC-18 — Rate-limit client key depends on proxy header trust

**Where:** `src/server/lib/rate-limit.js` `extractClientKey`: with `trustProxy`, returns
trimmed `Fly-Client-IP`, else the **last** comma-separated `X-Forwarded-For` token, else
`direct`; `fly.toml` sets `BUUJAI_TRUST_PROXY = "1"`.

**What:** Correct separation of clients for per-client limits assumes the Fly edge sets/
overwrites `Fly-Client-IP` and appends client addresses to `X-Forwarded-For` as
expected. If the header is spoofable (direct exposure, non-Fly proxy, or a proxy that
preserves client headers), an attacker can rotate the per-client key and bypass
per-client token/failure buckets (global bucket, per-account persistent lockout and
scoped account buckets still apply). The last-token XFF fallback is only appropriate for
append-style proxies; document the deployment assumption or restrict to `Fly-Client-IP`
in proxy mode (`BUUJAI_TRUST_PROXY=1` is intended for Fly).

**Recommendation:** Verify Fly's header behavior in the live runbook (`019`); consider
ignoring `X-Forwarded-For` entirely when `Fly-Client-IP` is expected (or making the
trusted header name configurable) and never enabling `BUUJAI_TRUST_PROXY` behind an
untrusted proxy. Low; no change required for Fly single-Machine production as configured.

#### SEC-19 — WebAuthn COSE / RP hardening

**Where:** `src/server/services/webauthn.js` `parseCoseKey`, `resolveRpConfig`;
`routes/passkeys.js` `registerOptions/registerVerify`.

**What:** Verified sound: strict base64url decoding, registration/assertion clientData
`type`/`challenge`/`origin`/`crossOrigin` checks, `rpIdHash`, UP/UV flags, credential id
matching, COSE ES256/RS256 parsing, signature verification with `node:crypto`, counter
rules (synced/backup semantics), optional `userHandle` binding, challenge single-use
with 5-minute expiry, purpose/user binding, attestation untrusted (`attestation:none`),
and matching RP ID/origin. Two hardening nits:

1. RS256 accepts a modulus of only 128 bytes (1024-bit) and does not enforce an odd
   exponent ≥ 3; a user could register a weak RSA credential. Enforce ≥ 2048-bit
   (`n.length >= 256`) and odd `e` (e.g., ≥ 3) in `parseCoseKey`.
2. `BUUJAI_RP_ID` can override the RP ID with a parent domain; origin validation stays
   exact to the request origin, but an operator should keep the default exact hostname
   (a parent domain would make sibling origins under that domain RP-eligible for
   passkeys and changing the domain invalidates existing passkeys). Document this in the
   runbook/`023` notes.

#### SEC-20 — Passkey/recovery authority and last-passkey revert exception

**Where:** `routes/account.js` `deleteAccount` (step-up branch), `routes/vault.js`
`resetPasskey`, `routes/passkeys.js` `remove` (last-passkey branch),
`views/settings.js` `openRemovePasskeyModal`; `023` §Non-goals / `passkey-remove-modal.hbs`.

**What:** A passkey or a recovery code is a full account-authenticating credential.
With step-up (or the 10-minute recovery-session grant) it can irreversibly delete the
account/vault/records, remove the last passkey, or regenerate recovery codes. It cannot
decrypt records without the vault passphrase + Secret Key (zero-knowledge boundary
holds), but it can destroy availability. The last-passkey revert flow requires the
client to verify the vault passphrase + Secret Key locally (`vault.verifyVaultSecrets`),
then sends that vault passphrase as `newPassword` to the server; the server hashes it
and restores password login. This is the documented exception to "vault password never
sent to the server for passkey accounts" (`023` non-goals); the modal warns that the
vault password becomes the account password. A recovery-code bearer calling the API
directly is not locally verified by the server (the server cannot check vault secrets).

**Assessment:** Accept as a designed consequence of single-account passkey/recovery
auth. Ensure user-facing copy (recovery-codes modal / recovery-kit) makes clear that
passkeys and recovery codes are account-level secrets that can delete data (not merely
sign in); treat recovery codes with the same care as a password/passkey. No change
required.

#### SEC-21 — Step-up tokens not explicitly cleared on session logout/revoke/forget

**Where:** `src/server/lib/step-up.js` exports `clearSession` (currently unused);
`routes/sessions.js` `remove`/`forget`; `routes/session.js` `logout`.

**What:** Account delete and passkey vault reset call `clearUser`; logout/revoke/forget
do not clear session-bound tokens. Stale entries are unusable because `requireStepUp`
requires an authenticated active session with the bound `sessionId` and `sessions.id`
is `AUTOINCREMENT` (ids are not reused), and they expire in 5 minutes / are capped at
1000. Call `clearSession(sessionId)` on logout/revoke/forget (and best-effort on expiry)
for hygiene and memory bounding.

#### SEC-22 — No global `Bun.serve` body ceiling

**Where:** `src/server/index.js` `Bun.serve({ port, fetch: createFetchHandler(db) })`.

**What:** All current body-reading routes enforce streaming byte caps in `http.js`
(16 KiB / 1.5 MiB / 10 MiB), so over-read is prevented on those paths. There is no
`maxRequestBodySize` defense-in-depth ceiling at the server level; a future route that
reads a body without `readJson` (or a framework change) could accept much larger
bodies. Set an explicit ceiling (e.g., 12 MiB, above the 10 MiB batch limit) on
`Bun.serve` as defense-in-depth. Low/optional.

#### SEC-23 — Static file server arbitrary file read via URL-scheme injection (path traversal)

**Where:** `src/server/index.js` `serveStatic` in the reviewed revision:

```js
let rel = decoded.replace(/^\/+/, '');
if (rel === '') rel = 'index.html';
if (rel.includes('..')) return new Response('Not found', { status: 404 });
const file = Bun.file(new URL(rel, CLIENT_DIR));
```

**What:** `new URL(rel, CLIENT_DIR)` treats `rel` as an absolute URL if it has a
scheme. The leading-slash strip turns a request like `GET /file:/data/buujai.sqlite`
(raw or percent-encoded, e.g. `/%66ile:/data/buujai.sqlite`, or `file:///...`) into
`rel = "file:/data/buujai.sqlite"`; `new URL()` then ignores the base and yields
`file:///data/buujai.sqlite`. `rel.includes('..')` does not catch this (nor
backslash root paths such as `%5c...`), and the static branch requires no
authentication or Origin check. Because the container runs as root, any
process-readable file was reachable — most importantly `/data/buujai.sqlite`
(email, Argon2id password hash, vault envelope, encrypted records, credential public
keys/ids, recovery-code hashes, session metadata), `/proc/self/environ`, source and
config files. This is unauthenticated arbitrary file read; it can feed offline
password guessing and disclose server files, though it does not directly decrypt
records (no Secret Key/DEK).

**Impact:** **High.** The static route is reachable before setup/login; a single GET
can read the SQLite database (or any readable file) from the deployed Machine.

**Fix in current working tree (observed):** `serveStatic` now uses filesystem path
containment instead of a URL-relative resolution:

```js
const CLIENT_DIR = fileURLToPath(new URL('../client', import.meta.url));
...
const target = resolve(CLIENT_DIR, `.${sep}${rel}`);
if (rel.includes('\0') || !target.startsWith(CLIENT_DIR + sep)) {
  return new Response('Not found', { status: 404 });
}
const file = Bun.file(target);
```

`tests/staticFiles.test.js` exercises `/file:<abs>`, `/file://<abs>`,
`/file%3A<abs>`, `/FILE:<abs>`, `/%2e%2e%2f...`, and double-encoded traversal
variants, expecting `404`, and confirms `/` and `/js/main.js` still return `200`.
Recommended keep/verify this test; optionally reject backslashes/drive colons and
confirm physical containment (`realpath`) if symlinks could ever exist under
`src/client` (production is Linux and the directory is repo-controlled, so the
current lexical check is sufficient for the deployed setup). Run
`bun test tests/staticFiles.test.js` (and the full `bun test`) before release.

### 9.3 Controls verified (implementation)

- **Passkey/WebAuthn:** origin/challenge/RP checks, strict base64url, CBOR/COSE
  parsing, ES256/RS256 signature verification, UP/UV required, counter regression
  rejection with synced-passkey exception, single-use account/purpose-bound challenges;
  registration first-credential clears `password_hash`, revokes other sessions, deletes
  old recovery codes and returns 10 new codes atomically; duplicate credential
  `409 CREDENTIAL_EXISTS`; last-passkey removal conflict guard `409 PASSKEY_CONFLICT`;
  password login/verify/reset refuse passkey accounts with `409 PASSKEY_REQUIRED`;
  `GET /api/passkeys` omits credential ids/public keys.
- **Recovery codes:** 10 × 160-bit (40 uppercase hex, 8-char public `code_id` + 32-char
  secret), only SHA-256 hashes stored, constant-time hash compare, single-use
  transaction, normalization, regeneration invalidates old codes, never logged/plaintext
  in DB; response `Cache-Control: no-store`.
- **Step-up:** 32-hex single-use 5-minute tokens bound to user+session; recovery-code
  sessions satisfy step-up for 10 minutes by `created_at`; destructive account/vault/
  passkey/recovery-code actions require `requireStepUp`; passkey account password change
  sends only `{ vault, stepUpToken }` (no password fields); recovery-code delete-data is
  client-side gated while records API stays session-auth as needed for sync.
- **Password/mode separation:** passkey vault create/unlock and password change perform
  WebCrypto locally (`prepareCreateForPasskey`, `unlockWithSecrets`,
  `rewrapVaultEnvelope`); password never appears in passkey-account vault/password-change
  request bodies (`023` tests/network fixtures); `password_hash = ''` sentinel.
- **Device key (022):** non-extractable AES-GCM key stored in IndexedDB via structured
  clone, marker shape validated (2 keys, version 2, 64-hex fingerprint), mismatch/failed
  load clears both, v1 legacy migrated once then deleted, `lock()`/logout keeps the
  device key (documented product semantics), forget-device/reset/delete clears it,
  remote forget tombstone triggers local clear on next contact.
- **Headers/CSRF/body/errors:** verified in §9.1; CSP on API + static; `Origin` +
  `Sec-Fetch-Site` on state-changing API; missing Origin allowed only for non-browser
  clients; all generated HTML uses escaped Handlebars `{{ }}`, no `{{{`, no inline
  scripts, dynamic `innerHTML` uses `escapeHtml`/`textContent` or templates; no
  `console.*` in client modules; no external network calls/CDNs; `serveStatic`
  malformed-encoding 404 plus the current filesystem path-containment check
  (`resolve` + `CLIENT_DIR + sep`, NUL rejection) and `tests/staticFiles.test.js`
  regression coverage (SEC-23).
- **Deployment/CI/vendor (`024`, `026`, `027`):** root `LICENSE` + package license +
  source link (`partials/source-link.hbs`, no runtime fetch); single-stage pinned
  `oven/bun:1.5.0@sha256:…`; `.dockerignore` excludes dev/test/docs/tmp/bench/scripts/
  lockfile/sqlite/csv and keeps `src/client/vendor`; deploy job runs only on `main`
  push/dispatch after `test`, installs production deps (postinstall generates vendor),
  uses pinned Actions + `FLY_API_TOKEN` secret and deploy concurrency; `.gitignore`
  excludes `tmp/`, `*.sqlite`, `*.csv`, `node_modules`, generated vendor; `.github`
  Dependabot covers bun/actions/docker.
- **Test coverage inspected (not executed in this pass):** server security/route suites
  (`securityHeaders`, `httpBody`, `origin`, `rateLimit`, `auth`, `session.route`,
  `vault.route`, `account.route`, `records.route`, `migration.route`,
  `passkeyAuth.route`, `webauthn`, `passkeyHelpers`, `deviceKeyStore`,
  `passwordBlocklist`, `migrations`, `deployConfig`, `deployWorkflow`, `vendor`,
  `license`) and browser/e2e suites (`security.ui`, `passkeys.ui`, `vault.ui`,
  `settings.ui`, `network.ui`, `security-hardening.e2e`, `trusted-device-key-storage.e2e`,
  `passkey-recovery-step-up.e2e`, `passkey-passwordless-login.e2e`) cover the controls
  above. Run `bun test` and `bun run e2e` as documented in `AGENTS.md` to re-verify.

### 9.4 Updated residual / accepted risks

1. **Same-origin script execution / browser extension / profile compromise** — the v2
   device key stops raw key extraction from `localStorage`, but a script in the page
   (or an extension/profile attacker) can still use the live session and the
   non-extractable DEK key, and read decrypted data/Secret Key in memory while unlocked.
   CSP/escaping is the control; `'unsafe-eval'` weakens CSP slightly (documented).
   **Remember this device** remains default-checked (`010`/`022` decision), so a valid
   session on a remembered browser unlocks without re-entering the Secret Key.
2. **Passkey/recovery code as account-level credentials** — they authenticate the
   account and can destroy data (empty/overwrite via session-only record/vault APIs or
   delete/reset via step-up), though they cannot decrypt without vault passphrase +
   Secret Key. Recovery-code/passkey theft is account availability compromise; vault
   passphrase/Secret Key theft alone does not authenticate without a session.
3. **Session cookie theft** — can read ciphertext, overwrite/delete records/vault
   envelope, manage sessions, and change idle timeout; cannot decrypt or change
   password/delete account/reset vault (password or passkey step-up required). 30-day
   absolute expiry and server idle timeout limit the window; `__Host-` cookie prefix is
   still deferred.
4. **Metadata / snapshots** — email, user agents, timestamps, record counts/sizes,
   challenge/recovery metadata and pre-migration plaintext snapshots remain server/
   Fly-visible; legacy export is limited to a 15-minute session but still plaintext.
5. **First-run setup claim (SEC-15)** — highest new operational risk on fresh/upgrade
   deployments; needs a setup gate decision.
6. **Static path containment (SEC-23)** — the older URL-relative `serveStatic` was a
   High arbitrary-file-read bug; the current tree has a filesystem containment fix and
   regression test. Keep the test in the suite and do not reintroduce `new URL()` on
   untrusted relative paths.
7. **Rate-limit DoS/reset/proxy trust (SEC-16..18)** — attacker-triggerable temporary
   lockouts, in-memory reset on Fly auto-stop, and proxy header trust assumptions.
8. **Malicious server integrity (SEC-13)** and **client regex ReDoS (SEC-11)** unchanged.
9. **Non-root container** still deferred; root in container means a future RCE has
   container-level access to `/data` (Fly volume) and process env.
10. **Unreachable edge state:** a DB with a user whose `password_hash` is empty and no
    `webauthn_credentials` rows would resolve `authMode: null` with `setupRequired: false`
    and could not log in through normal flows; all UI flows prevent this (last-passkey
    removal sets a password hash; account deletion removes the user). No action needed,
    but a defensive check could be considered.

### 9.5 Recommended follow-ups (ordered)

0. **SEC-23 path traversal:** the current working tree already includes the
   filesystem-containment fix and `tests/staticFiles.test.js`; run
   `bun test tests/staticFiles.test.js` and the full `bun test` before release and keep
   the test as a regression guard.
1. **SEC-15 setup gate:** decide on `BUUJAI_SETUP_TOKEN` (or equivalent) for
   `POST /api/session/setup`; update `004`/`021`/`026` runbook and tests. Until then,
   document "complete setup immediately on first deploy/upgrade" in the runbook.
2. **Document SEC-16/17/20 residuals** in `021`/`023` (temporary lockout tradeoff,
   in-memory reset, passkey/recovery destructive authority; last-passkey password
   transmission).
3. **SEC-18 verification:** confirm Fly overwrites `Fly-Client-IP`/appends XFF; consider
   restricting proxy-mode client key to `Fly-Client-IP` or making it configurable.
4. **SEC-19 hardening:** enforce RSA ≥ 2048-bit/odd exponent in `parseCoseKey`; document
   `BUUJAI_RP_ID` exact-hostname guidance.
5. **Low hygiene:** clear step-up tokens on logout/revoke/forget (`SEC-21`); set
   `Bun.serve({ maxRequestBodySize })` (`SEC-22`).
6. **Non-root container / `__Host-` cookie** remain optional deferred items from
   `021`.

*Review 2 is documentation only; no source files were changed and no production data,
database, test suite, or Fly resource was accessed. The original review above remains
the historical baseline.*
