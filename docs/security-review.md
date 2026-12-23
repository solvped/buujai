# Buujai security review

- **Date:** 2026-12-22
- **Author:** JavaScript Architect
- **Type:** Static security/architecture review (no live penetration test, no dynamic scan)
- **Scope:** `src/server/**`, `src/client/**`, `src/client/vendor/**` (versions checked),
  `package.json`, `Dockerfile`, `.dockerignore`, `fly.toml`, `AGENTS.md`, and the
  security-relevant requirement specs (`004`, `010`, `011`, `012`, `015`, `017`, `019`).
- **Assumption:** Production is one Fly.io Machine on the Free plan, TLS terminated at
  Fly's edge (`force_https = true`), `/data/buujai.sqlite` on a single volume, single
  account, zero-knowledge client-side encryption.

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

| ID | Severity | Area | Finding | Status |
|----|----------|------|---------|--------|
| SEC-01 | High | Client keys | Trusted-device `localStorage` stores Secret Key + device key + wrapped DEK together | Open / design decision |
| SEC-02 | High | HTTP hardening | No CSP, frame, sniff, referrer, permissions or HSTS headers | Open |
| SEC-03 | High | Auth / DoS | No rate limiting on login/verify; weak password floor; Argon2 CPU/memory DoS | Open |
| SEC-04 | Medium | Input handling | Unbounded JSON bodies and post-read size checks | Open |
| SEC-05 | Medium | Errors/robustness | Internal error message leakage; malformed URI/body shapes produce 500s | Open |
| SEC-06 | Medium | CSRF/proxy | Unconditional `X-Forwarded-*`/Host trust; missing Origin allowed; cookie lacks `__Host-` | Open |
| SEC-07 | Medium | Availability | Vault reset needs only a session; password-only account delete / vault overwrite | Open / partly accepted |
| SEC-08 | Medium | Session | Login session issued before client unlock; failed unlock leaves valid server session | Open |
| SEC-09 | Medium | Privacy | Metadata leakage; legacy plaintext export window and volume snapshots | Accepted / document |
| SEC-10 | Medium | Quotas | No record-count/size quota on encrypted store; volume can be filled | Open |
| SEC-11 | Low | Client | User-defined regex can hang the UI (ReDoS, client-only) | Accepted |
| SEC-12 | Low | Supply chain | Vendored library versions untracked; container runs as root | Open |
| SEC-13 | Low | Integrity | Malicious/misbehaving server can omit or roll back records undetected | Accepted (zero-knowledge limit) |
| SEC-14 | Low | Info | Public `GET /api/session` reveals setup/vault/migration state | Accepted |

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

- **Path traversal:** `serveStatic` rejects `..` after decoding, strips leading
  slashes, and resolves under `CLIENT_DIR`; no symlinks in `src/client`. A
  canonical containment check (`resolve` + prefix) is still recommended as
  defense-in-depth (SEC-04/05).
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

*This review is documentation only; no source files were changed and no
production data, database, or Fly resource was accessed.*
