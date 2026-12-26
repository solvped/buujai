# 023 — Passkey (WebAuthn) passwordless account authentication

> Status: ready
> Owner: javascript-architect
> Depends on: `004-auth.md`, `010-zero-knowledge-encryption.md`,
> `011-account-sessions-and-auth-refinements.md`, `012-remote-forget-and-session-sync.md`,
> `015-agent-testing-workflow.md` (e2e runner), `017-account-settings-theme-and-session-security.md`,
> `019-fly-io-deployment.md` (RP ID/origin),
> `021-security-hardening.md` (headers/CSP, rate limiting, password policy,
> reset), `022-trusted-device-key-storage.md` (v2 device key).
> Source: follow-up to `docs/security-review.md` SEC-03 (login attack surface);
> product decisions confirmed with the owner: passwordless primary passkey,
> password becomes the local vault passphrase only, server password login
> disabled and `password_hash` cleared once a passkey is registered, one-time
> recovery codes + multiple named passkeys.
>
> **Supersedes/amends:** `004` session auth for passkey accounts (opt-in
> passkey registration/login, verify/password/delete/reset flows for passkey
> accounts, `GET /api/session.authMode`; password setup/login for legacy accounts
> stays), `017` password-change/delete-data/delete-account confirmations for
> passkey accounts, `021` `POST /api/vault/reset` (legacy password branch stays;
> passkey branch is authenticated + step-up), `021` password policy source
> (shared client/server JSON for the blocklist), `010` "login is the unlock"
> (passkey login on a new browser adds a local vault unlock/create step; the
> vault key hierarchy is unchanged), `022` client login/password-change wiring.
> Read `023` as authoritative where it differs.

## Summary & motivation

Today the server login secret and the vault passphrase are the same password:
`POST /api/session/login` verifies an Argon2id hash over TLS, and the browser
also feeds that password into the 2SKD vault KEK. That leaves an online password
endpoint (rate-limited by `021`, but still an Argon2 CPU/memory cost and a
guessing surface).

This spec separates the two roles:

- **Account authentication to the server** becomes **passkeys (WebAuthn)** for
  passkey accounts. A platform/security-key passkey is phishing-resistant, has
  no shared secret to guess or leak, and removes the password login/Argon2
  surface entirely for that account. Recovery uses one-time recovery codes +
  multiple named passkeys. A passkey is **opt-in from Account Settings**: initial
  setup remains the existing password-based account setup, so fresh installs
  have `authMode: 'password'` until the user adds a passkey.
- **Vault unlock** is unchanged: `KEK = 2SKD(password, Secret Key, email)` →
  unwraps the DEK in `data_vault`. The password becomes a **local vault
  passphrase** typed only in the browser and **never sent to the server** for
  passkey accounts.
- On a **remembered browser** (`022` v2 device key in IndexedDB), a passkey
  login creates the session and the stored non-extractable DEK `CryptoKey`
  unlocks the vault — no password or Secret Key prompt. The trusted device still
  stores **only the DEK key**, never the password or Secret Key.
- On a **new/unremembered browser**, the passkey authenticates the session and
  the client then asks for the vault password + Secret Key locally to derive the
  KEK and unwrap the DEK. Secret Key alone (or password alone, or passkey alone)
  cannot decrypt.
- Password accounts (including fresh setups) keep their password login and vault
  flows until they register a passkey in Settings; on first passkey registration
  the server clears `users.password_hash` and disables password login.

No new runtime dependency: WebAuthn verification (CBOR/COSE parsing, ECDSA/RS256
signature verification, origin/RP checks) is implemented in pure JS using Bun/
built-in crypto.

## Goals

- Opt-in passkey account authentication from Account Settings for password
  accounts (initial setup stays the existing password setup):
  - registration (`navigator.credentials.create`) with `attestation: 'none'`,
    `userVerification: 'required'`, ES256/RS256;
  - authentication (`navigator.credentials.get`) with `userVerification:
    'required'`, credential allowlist, challenge single-use/expiry, RP ID/origin
    checks, signature verification, counter handling;
  - multiple named passkeys per account; add/remove in Settings (last passkey
    cannot be removed); recovery-code login; regeneration via passkey step-up.
- Never send the vault password to the server for passkey accounts: vault
  create/unlock, password change, login/recovery. Password accounts (fresh
  setups and pre-opt-in accounts) keep the existing password API (`004`/`021`)
  until their first passkey registration.
- `users.password_hash` is empty for passkey accounts; password login/verify
  refuse passkey accounts (`409 PASSKEY_REQUIRED`); on first passkey
  registration (legacy → passkey) clear the hash, revoke other sessions,
  generate recovery codes.
- One-time recovery codes (10 per generation, high-entropy, hashed at rest,
  shown/downloaded once, mandatory download before Continue; regenerate
  invalidates old unused codes).
- Step-up confirmation for sensitive actions: fresh passkey assertion
  (`step_up` challenge → short-lived one-time `stepUpToken`) or a recovery-code
  session within 10 minutes. Legacy password accounts keep password-confirmed
  flows.
- Post-passkey vault flows: remembered device unlocks directly; otherwise the
  login view shows a local vault-unlock form (password + Secret Key + Remember
  this device) or vault-create form (password + confirm, priority policy local;
  recovery-kit modal). Corrupt/unsupported vault cards behave as today.
- Shared password policy data (15–200 code points + blocklist) usable by both
  server (`021` legacy endpoints) and client (passkey vault passphrase forms)
  without a build step or duplicate lists.
- Server schema migration 8 (`passkeys`) created in
  `src/server/db/migrations.js` (append-only after `021`'s migration 7
  `auth-lockout`), with tables for credentials, WebAuthn challenges, recovery
  codes, plus `users.webauthn_user_handle` and `sessions.recovery_login`.
- Tests: pure WebAuthn/CBOR/COSE/recovery/step-up unit tests, route tests,
  happy-dom browser tests with a real-crypto fake authenticator, and Chromium
  CDP virtual-authenticator e2e scenarios. Add optional `browsers` requirement/
  skip support to the e2e runner (`015`).

## Non-goals

- Changing the vault key hierarchy, vault envelope (`v3`), record payload (`v1`),
  Secret Key values, recovery-kit content, or `022` device-key storage. The
  trusted device never stores the password.
- **Password fallback for passkey accounts** (explicitly disabled; recovery
  codes are the fallback). Legacy password accounts retain password login until
  they add a passkey.
- Passkey PRF extension, using passkeys to derive the vault KEK, or replacing
  the Secret Key.
- Attestation trust/verification beyond parsing `attestationObject` and
  verifying authData/clientData (request `attestation: 'none'`; privacy
  preserving).
- Cross-device passkey sync features beyond what the platform authenticator
  provides; renaming an existing passkey (names are set at registration);
  email/username-less account discovery beyond the single-account app.
- Email-based account recovery (no mail transport); recovery codes only.
- **Passkey registration during initial setup / mandatory passkey on new
  installs.** Setup stays password-based (`POST /api/session/setup`); passkeys
  are opt-in from Account Settings for now. Making setup passkey-only is a
  possible later migration (would require Chromium/WebAuthn e2e for setup and
  reworking the setup onboarding), not part of this spec.
- New runtime dependencies; no build step; no TypeScript.
- Bench changes (no benchmarked crypto/record/store/records-route hot paths
  change; no `[bench]` acceptance criteria).

## User stories & flows

- As a new user, I want the current password-based setup to keep working without
  requiring a passkey.
- As a password user (new or existing), I want to optionally add a passkey in
  Account Settings and switch to passwordless sign-in with recovery codes.
- As a user on my remembered browser, I want passkey sign-in to unlock my data
  without typing a password or Secret Key.
- As a user on a new browser, I want passkey sign-in followed by a local vault
  unlock prompt (password + Secret Key) — never sending my password/Secret Key
  to the server.
- As a user who lost my passkey, I want to sign in with a recovery code and add
  a new passkey.
- As a user, I want sensitive actions (change vault password, delete data,
  delete account, manage passkeys/recovery codes, reset vault) to require a
  fresh passkey confirmation.

### Flow — initial setup (unchanged password account; passkey opt-in later)

1. `GET /api/session` → `setupRequired: true`, `authMode: null`. `#/setup` is
   unchanged from `004`/`021`/`022`: `#setup-email`, `#setup-currency`,
   `#setup-password`, `#setup-password-confirm`, `#setup-submit`; no WebAuthn
   call and no recovery-codes modal.
2. Client validates email + password policy locally (`021`/shared policy) and
   submits `POST /api/session/setup` `{ email, password, userAgent }` — the
   password is sent to the server for this password account (Argon2id hash),
   exactly as `004`/`021`; response includes `authMode: 'password'` +
   `Set-Cookie`.
3. Existing post-setup vault flow: `vault.prepareCreate(password, email)`
   (`api.session.verify` + local v3 envelope + mandatory recovery-kit modal with
   Remember this device + download required) → `vault.commitCreate(...)`
   (`PUT /api/vault`, `account_settings`, optional v2 device key).
   `session.setUser(user, expiresAt, idleTimeout, 'password')`, navigate to
   `next`/home.
4. The account starts with `authMode: 'password'`, no credentials and no
   recovery codes; the user may later add a passkey from Settings (`Flow —
   register a passkey`).

### Flow — passkey sign-in (remembered and new browser)

1. `GET /api/session` → `setupRequired: false`, `authenticated: false`,
   `authMode: 'passkey'`. `#/login` renders:
   - `#login-passkey-button` (`Sign in with passkey`);
   - `#login-recovery-link` (`Use a recovery code`) toggling
     `#login-recovery-form` (`#login-recovery-code`, `#login-recovery-submit`);
   - no email/password/secret-key fields.
2. Passkey button: `POST /api/session/passkey/options` → `{ challengeId,
   publicKey }` → `navigator.credentials.get(publicKey)` →
   `POST /api/session/passkey/verify` `{ challengeId, response }` → `200`
   `{ user, expiresAt, idleTimeoutMinutes, authMode: 'passkey' }` +
   `Set-Cookie`.
3. Client runs `vault.afterPasskeyLogin(loginData)` (new):
   - **Vault exists + remembered device key matches fingerprint** (same checks
     as `022`): load the IndexedDB DEK key, `store.load`, unlock with **no
     password/Secret Key prompt**; return `{ status: 'ready' }`.
   - **Vault exists + no valid device key**: return `{ status: 'unlock' }`; the
     auth view renders the local vault-unlock state
     (`#vault-unlock-form`): `#vault-unlock-password` (`current-password`),
     `#vault-unlock-secret-key` (`autocomplete="off"`), optional
     `#vault-unlock-secret-key-group` hidden when a trusted device is present,
     `#vault-unlock-remember-device`, `#vault-unlock-submit`, error
     `#auth-error`, reset link `#login-reset-data`.
     Submit calls `vault.unlockWithSecrets(password, secretKey, {
     rememberDevice })` (derives KEK, unwraps DEK, `store.load`, saves v2 device
     key if checked, keeps Secret Key in memory for the session, sets
     `state.meta`/fingerprint). No server call besides the earlier session
     creation. Success → `session.setUser(user, expiresAt, idleTimeout,
     'passkey')` and navigate to `next`. Wrong password/Secret Key →
     `Incorrect password or Secret Key.` in `#auth-error`; **the passkey session
     stays valid** (it is a legitimate authentication) and the reset link is
     shown; reset uses the passkey step-up flow below.
   - **Vault does not exist** (e.g., after a vault reset): return
     `{ status: 'create' }`; render `#vault-create-form` with
     `#vault-create-password`, `#vault-create-password-confirm`,
     `#vault-create-submit`, hint text, error `#auth-error`. Submit validates
     local policy, calls `vault.prepareCreateForPasskey(password, email)`, shows
     the recovery-kit modal, `commitCreate` (default settings), sets session and
     navigates.
   - **Vault corrupt/unsupported**: return `{ status: 'corrupt' |
     'unsupported' }`; set session user and navigate so the global cards render
     as today (current session is passkey-authenticated).
   - `migrationRequired` cannot apply to a passkey account (registration is
     blocked while migration is pending); treat as an error/notice.
4. **Recovery code login:** `#login-recovery-submit` calls
   `POST /api/session/recovery/login` `{ code }` → same `200` login data with
   `recoveryCodeUsed: true` and `recoveryCodesRemaining`; client shows
   `#auth-notice`/toast `Recovery code used. Add a new passkey in Settings.` and
   runs the same `afterPasskeyLogin` vault flow. A fresh recovery-code session
   can add a passkey and satisfies step-up for 10 minutes (below).
5. Wrong/cancelled/unsupported passkey or invalid recovery code shows the error
   in `#auth-error` and stays on `#/login`.

### Flow — password sign-in (password accounts: fresh setups and pre-opt-in accounts)

1. `authMode: 'password'`; `#/login` renders the existing form
   (`#login-email`, `#login-password`, `#login-secret-key`/`#login-remember-device`
   showing/hiding as today, `#login-submit`) and `POST /api/session/login` works
   exactly as in `004`/`010`/`021`/`022` (rate-limited Argon2id, failed unlock
   logs out per `021`, `afterLogin` unlock/creation, reset link with
   email+password modal per `021`).
2. Legacy accounts have `authMode: 'password'`, no credentials, no recovery
   codes; Settings shows the Passkeys card with `Add passkey`.

### Flow — register a passkey (opt-in from Settings; also additional passkeys)

1. Settings → Passkeys card → `#add-passkey-button` opens `#passkey-add-modal`
   (`#passkey-name-input`, default `Passkey`; `#passkey-current-password`
   shown **only** for `authMode: 'password'` accounts; `#passkey-add-error`).
2. For a password account (fresh or pre-opt-in): `#passkey-add-confirm` sends
   `POST /api/passkeys/register/options` `{ currentPassword }` (verified server
   side; re-auth rate limit applies); for a passkey account the client first
   runs step-up (`api.passkeys.stepUpOptions()` / `stepUpVerify`) to get a
   `stepUpToken`, then sends `POST /api/passkeys/register/options`
   `{ stepUpToken }`.
3. Options response `{ challengeId, publicKey }`; client calls
   `navigator.credentials.create(publicKey)` (name sent at verify) and then
   `POST /api/passkeys/register/verify` `{ challengeId, response, name }`.
4. Server verifies, inserts the credential, and if this is the **first**
   credential of a legacy account: clears `password_hash = ''`, deletes other
   sessions (current session stays), deletes old unused recovery codes and
   generates 10 new ones. Response `{ credential, authMode: 'passkey',
   recoveryCodes? }`.
5. If `recoveryCodes` is present, client shows the mandatory recovery-codes
   modal (download before Continue); then updates
   `session.setAuthMode('passkey')`, refreshes Settings (password card and
   destructive modals switch to passkey mode) and toasts `Passkey added`.
   Legacy password hash is gone; future sign-ins use the passkey/recovery flow.
6. Adding an additional passkey (already passkey mode) does not generate new
   recovery codes.

### Flow — change vault password (passkey account)

1. `#password-card` still asks current vault password, new password, confirm,
   and (per `022`) the Secret Key only when not in memory. Client validates
   password policy locally using `util/password-policy.js` (passwords are never
   sent to the server).
2. `vault.preparePasswordChange(current, next, secretKey)` rewraps the envelope
   locally (`022`); wrong current password/Secret Key →
   `Current password or Secret Key is incorrect.` without any API call.
3. Client obtains a `stepUpToken` via passkey step-up (or the recovery-code
   session grant), then calls `api.account.changePassword({ vault,
   stepUpToken })` — **no `currentPassword`/`newPassword` fields**. Server
   validates the vault shape, consumes the step-up grant, stores the envelope,
   revokes other sessions, returns `{ changed: true }`.
4. `vault.applyPasswordChange(envelope)` updates marker fingerprint as in
   `022`. The server never sees the old or new vault password.
5. Legacy password accounts keep the `021` payload
   `{ currentPassword, newPassword, vault }` and server verification/hash
   update.

### Flow — sensitive action confirmation (delete data / delete account / vault reset / passkeys / recovery codes)

- **Legacy password accounts:** unchanged password prompts:
  - delete data → `POST /api/session/verify` password;
  - delete account → `POST /api/account/delete` `{ password }`;
  - vault reset → public `POST /api/vault/reset` `{ email, password }` (021);
  - legacy → passkey first registration → `register/options`
    `{ currentPassword }`.
- **Passkey accounts:** `requireStepUp` = a valid one-time `stepUpToken`
  (from `POST /api/passkeys/step-up/options` + `/verify`) **or** a
  recovery-code session (`sessions.recovery_login = 1`) created within the last
  10 minutes (`STEP_UP_WINDOW_MS = 600000`, checked against
  `sessions.created_at`). Client helper `components/step-up.js`:
  `confirmWithPasskey(purpose)` runs the assertion ceremony and returns a token
  (or resolves granted for a fresh recovery session), showing errors like
  `Passkey confirmation was cancelled.` in the calling modal.
  - **Delete data** (client-side confirmation only, same as legacy): passkey
    modal hides `#delete-data-password`, shows a note
    `Confirm with your passkey to delete selected data.`; confirm triggers
    step-up (server verifies the assertion; token not required by records
    routes) then applies the delete batch.
  - **Delete account:** hides `#delete-account-password`; shows note; confirm
    triggers step-up then `POST /api/account/delete` `{ stepUpToken }`.
  - **Vault reset:** hides `#vault-reset-email`/`#vault-reset-password`; shows
    note `Confirm with your passkey to delete encrypted data.`; confirm triggers
    step-up then `POST /api/vault/reset/passkey` `{ stepUpToken }` (authenticated).
  - **Passkey management / recovery codes:** remove passkey and regenerate
    recovery codes require step-up (see API/UI).

### Flow — recovery codes regeneration

1. Settings Passkeys card shows `#recovery-codes-status` (`N unused recovery
   codes`) and `#regenerate-recovery-codes-button` (passkey accounts only).
2. Click → passkey step-up → `POST /api/passkeys/recovery-codes/regenerate`
   `{ stepUpToken }` → 10 new codes; old unused codes are invalidated.
3. Client shows the mandatory `#recovery-codes-modal` (download required);
   updates remaining count; toast `Recovery codes regenerated`.

### Flow — remove passkey

1. Passkeys table row `[data-action="remove-passkey"]` (disabled when only one
   passkey remains, with server `409 LAST_PASSKEY` backstop) opens
   `#passkey-remove-modal` (`#passkey-remove-target`, warning, error box
   `#passkey-remove-error`, confirm `#passkey-remove-confirm`).
2. Confirm → step-up → `DELETE /api/passkeys/:id` body `{ stepUpToken }` →
   removed, table refreshed, toast `Passkey removed`.

## Domain model

### Migration 8 — `passkeys` (append-only in `src/server/db/migrations.js`, after `021`'s migration 7 `auth-lockout`)

1. `users`: add `webauthn_user_handle TEXT` (nullable; base64url 16 random
   bytes; generated lazily on first passkey registration options).
   Passkey accounts store `password_hash = ''` (empty string sentinel; column
   stays `TEXT NOT NULL`).
2. `webauthn_credentials`
   | Field | Type | Required | Notes |
   | ----- | ---- | -------- | ----- |
   | `id` | INTEGER PK | yes | autoincrement |
   | `user_id` | INTEGER FK users ON DELETE CASCADE | yes | |
   | `credential_id` | TEXT UNIQUE | yes | base64url raw credential id |
   | `public_key` | TEXT | yes | base64url COSE credential public key bytes |
   | `alg` | INTEGER | yes | COSE alg: `-7` ES256, `-257` RS256 |
   | `sign_count` | INTEGER | yes | default 0 |
   | `transports` | TEXT | yes | default `''`; comma-separated (`usb,nfc,ble,internal`) |
   | `name` | TEXT | yes | trimmed 1–80 chars, default `Passkey` |
   | `aaguid` | TEXT | no | optional base64url/hex string |
   | `backed_up` | INTEGER | yes | default 0 (BS flag) |
   | `created_at` | TEXT | yes | ISO-8601 UTC |
   | `last_used_at` | TEXT | no | ISO-8601 UTC |
   Index `(user_id)`.
3. `webauthn_challenges`
   | Field | Type | Required | Notes |
   | ----- | ---- | -------- | ----- |
   | `id` | TEXT PK | yes | opaque 32 lowercase hex (returned as `challengeId`) |
   | `challenge` | TEXT | yes | base64url 32 random bytes (WebAuthn challenge) |
   | `purpose` | TEXT | yes | `register` \| `login` \| `step_up` |
   | `user_id` | INTEGER FK users ON DELETE CASCADE | yes | account the ceremony is bound to |
   | `created_at` | TEXT | yes | ISO-8601 UTC |
   | `expires_at` | TEXT | yes | created + 5 min |
   Index `(expires_at)`, `(user_id)`.
4. `recovery_codes`
   | Field | Type | Required | Notes |
   | ----- | ---- | -------- | ----- |
   | `id` | INTEGER PK | yes | autoincrement |
   | `user_id` | INTEGER FK users ON DELETE CASCADE | yes | |
   | `code_id` | TEXT | yes | 8 uppercase hex chars (first 8 chars of normalized code), UNIQUE |
   | `secret_hash` | TEXT | yes | hex SHA-256 of the normalized remaining code chars |
   | `used_at` | TEXT | no | ISO-8601 UTC when consumed |
   | `created_at` | TEXT | yes | ISO-8601 UTC |
   Index `(user_id)`, unique `(code_id)`.
   Code format: 10 codes per generation, each 40 uppercase hex characters from
   20 random bytes (`160` bits), displayed grouped as `XXXXXXXX-XXXX-XXXX-XXXX-XXXX-XXXX-XXXX-XXXX`
   (first 8 = `code_id`, remaining 32 = secret); user input normalized by
   removing whitespace/hyphens and uppercasing; secret compared with a
   constant-time equality on hashes.
5. `sessions`: add `recovery_login INTEGER NOT NULL DEFAULT 0` (set 1 for
   sessions created via recovery-code login; exposed internally as
   `session.recoveryLogin`; not returned by `GET /api/sessions`).

Startup/lazy cleanup deletes expired `webauthn_challenges` rows.

### Auth modes

`authMode` for the single account: `'passkey'` if any
`webauthn_credentials` row exists; else `'password'` if
`users.password_hash !== ''`; else `null` (no account). `GET /api/session`
returns `authMode` (also when unauthenticated/setupRequired; `null` when
`setupRequired`).

### In-memory step-up grants & rate limits

- New `src/server/lib/step-up.js`: one store per `createFetchHandler` instance
  (`{ ttlMs: 300000, max: 1000 }`); `issue({ userId, sessionId })` → 32-hex
  random token; `consume({ token, userId, sessionId })` → boolean (single-use,
  expiry-pruned). `requireStepUp(ctx, session, token)` passes when
  `session.recoveryLogin === 1` and `Date.now() - Date.parse(session.created_at)
  <= 600000`, else consumes a valid token for the session/user, else throws
  `ApiError('STEP_UP_REQUIRED', 'Confirm with your passkey to continue.', 403)`.
- `src/server/lib/rate-limit.js` (021) gains scopes (in-memory per handler):
  `passkey-login` (per-account 10 / per-client 30 failures per 15 min),
  `recovery-login` (per-account 5 / per-client 20 failures per 15 min),
  `step-up` (per-account 5 failures / 15 min), `passkey-register` (per-account
  5 failures / 15 min), `challenge-issue` (per-client 30 / 15 min across
  passkey login/step-up/register options). Successful attempts clear the
  matching account bucket. `TOO_MANY_ATTEMPTS` / `429` + `Retry-After`
  unchanged. (`021` persistent password lockout still applies to password
  accounts' password endpoints; passkey/recovery auth is not blocked by it.
  `021`'s general request rate limiter also runs before all passkey/recovery
  endpoints and static requests, returning `429 RATE_LIMITED` independently of
  failed-attempt counters.)

### Shared password policy

- Move the blocklist data to `src/client/js/util/password-policy.json`
  (`{ "minLength": 15, "maxLength": 200, "commonPasswords": [ … ] }`) — the
  same entries/rules as `021` (`COMMON_PASSWORDS` including
  `passwordpassword`, `123456789012345`, `qwertyuiopasdfg`, `letmeinletmein`,
  `iloveyouiloveyou`; context rules from `isBlockedPassword`).
- Server `src/server/services/password-blocklist.js` reads that JSON at module
  load (`node:fs`/`Bun.file`), exports the same API as `021` (`COMMON_PASSWORDS`,
  `isBlockedPassword`, `validateNewPassword` stays in `auth.js`).
- Client new `src/client/js/util/password-policy.js` (AMD, depends on
  `text!./password-policy.json`): exports `MIN_PASSWORD_LENGTH`,
  `MAX_PASSWORD_LENGTH`, `countCodePoints(value)`, `isBlockedPassword(value, {
  email })`, `validateNewPassword(value, { email })` returning
  `{ ok: true } | { ok: false, code, message }` with the same messages/codes as
  `021` (`INVALID_PASSWORD` / `PASSWORD_BLOCKED`). Used by setup (password
  accounts), vault create/unlock, password change, and password-login client
  checks.
- Server legacy password endpoints still validate (server sees passwords only
  for legacy accounts); passkey-account passphrase policy is validated
  client-side only (server never sees it) — documented zero-knowledge
  consequence.

### WebAuthn verification (`src/server/services/webauthn.js`)

Pure JS + built-in crypto, no dependencies:

- `resolveRpConfig(request, url, { trustProxy })`: `origin =
  effectiveRequestOrigin(...)`; `rpId = process.env.BUUJAI_RP_ID?.trim() ||
  new URL(origin).hostname`; `rpName = 'Buujai'`.
- Challenge: 32 random bytes base64url; 5-minute expiry; single-use (challenge
  row deleted on consumption regardless of verification result).
- `createRegistrationOptions({ rp, user, challenge, excludeCredentials, name })`:
  `rp`, `user: { id: userHandle, name: email, displayName: email }`, `challenge`,
  `pubKeyCredParams: [{type:'public-key',alg:-7},{type:'public-key',alg:-257}]`,
  `timeout: 60000`, `attestation: 'none'`,
  `authenticatorSelection: { residentKey: 'preferred', userVerification: 'required' }`,
  `excludeCredentials` mapped `{ type:'public-key', id, transports? }`.
- `createAuthenticationOptions({ rpId, challenge, allowCredentials })`:
  `challenge`, `rpId`, `timeout: 60000`, `userVerification: 'required'`,
  `allowCredentials`.
- `verifyRegistration({ response, expectedChallenge, expectedOrigin, rpId })`:
  parse base64url `clientDataJSON`/`attestationObject`; verify clientData
  `type === 'webauthn.create'`, `challenge`, `origin` exact match,
  `crossOrigin !== true`; CBOR-decode `attestationObject` (`fmt`, `authData`,
  `attStmt`; any fmt accepted, attestation statement not trusted); parse
  authData (`rpIdHash` = SHA-256(rpId), UP=1, UV=1, AT=1, BE/BS flags,
  signCount, AAGUID, credentialId, COSE public key); parse COSE key for ES256
  (`kty 2`, `crv 1`, `alg -7`, x/y) or RS256 (`kty 3`, `alg -257`, n/e);
  return normalized credential fields. Reject all other algs/keys/malformed
  input with generic `REGISTRATION_FAILED`.
- `verifyAssertion({ response, expectedChallenge, expectedOrigin, rpId,
  credential })`: clientData `type === 'webauthn.get'` + challenge/origin/
  crossOrigin checks; authData `rpIdHash` match, UP=1, UV=1; signature over
  `authData || SHA-256(clientDataJSON bytes)` verified with the stored COSE key
  (ES256 ECDSA DER signatures handled; RS256); `response.id`/`rawId` matches
  `credential.credential_id`; optional `userHandle` matches
  `users.webauthn_user_handle` when present. Counter: accept `0` (synced
  passkeys) when stored is `0` or `backed_up` is true; reject non-zero
  `newCount <= stored.signCount` as `PASSKEY_VERIFICATION_FAILED`; update
  `sign_count = newCount` (when > stored), `last_used_at`, `backed_up`.
- `response` JSON shape accepted from the client: registration
  `{ id, rawId, type: 'public-key', response: { clientDataJSON,
  attestationObject, transports? } }`; assertion `{ id, rawId, type:
  'public-key', response: { clientDataJSON, authenticatorData, signature,
  userHandle? } }` (all binary fields base64url; `type` must be `'public-key'`).
- Errors mapped at routes: bad/expired/used/unknown challenge → `422
  CHALLENGE_INVALID`/`CHALLENGE_EXPIRED`; crypto/format failure → `422
  REGISTRATION_FAILED` or `401 PASSKEY_VERIFICATION_FAILED`; never echo
  internal reasons.

### Client WebAuthn helper (`src/client/js/util/webauthn.js`)

AMD module: `isSupported()` (`typeof window !== 'undefined' && !!window.
PublicKeyCredential && !!navigator.credentials`), `createCredential(publicKey)`
→ serialized registration response, `getCredential(publicKey)` → serialized
assertion response, base64url helpers, normalized errors
`WEBAUTHN_UNAVAILABLE` / `WEBAUTHN_CANCELLED` (`NotAllowedError`/`AbortError`)
/ `WEBAUTHN_FAILED`. Uses `attestation`/options as supplied; does not block
autofill/paste unrelated.

## API contract

Base `/api`; success/error envelopes unchanged; origin/CSRF (`Origin` /
`Sec-Fetch-Site`), security headers, body limits (16 KiB JSON default), and
`Cache-Control: no-store` apply to every endpoint per `021`. Public endpoints
add to `isPublicApiRoute`: `POST /api/session/passkey/options`,
`POST /api/session/passkey/verify`, `POST /api/session/recovery/login`;
`POST /api/session/setup` (password account) stays public as in `004`/`021`.
All other new endpoints require a valid session.

### `POST /api/session/setup` (public, unchanged password setup)

- Unchanged `004`/`021` flow for initial password accounts: `{ email, password,
  userAgent? }` → `201 { user, expiresAt, idleTimeoutMinutes, authMode:
  'password' }` + `Set-Cookie`; `users.password_hash` non-empty; no credentials
  or recovery codes are created; `409 SETUP_CLOSED` once an account exists.
  Passkey registration is a later opt-in from Settings (`register/options`
  `{ currentPassword }`).

### `GET /api/session` (public)

- Response gains `authMode: null | 'password' | 'passkey'` (always present;
  `null` when `setupRequired`; `'password'` for fresh/password accounts;
  `'passkey'` once any credential exists). All existing fields unchanged.

### `POST /api/session/passkey/options` (public)

- Request `{}` / empty body.
- Behaviour: no account → `409 SETUP_REQUIRED`; no credentials → `409
  PASSKEY_NOT_CONFIGURED`; rate limit `challenge-issue`; create challenge
  `purpose='login'`, `user_id`; return `{ challengeId, publicKey: {
  challenge, rpId, timeout: 60000, userVerification: 'required',
  allowCredentials: [{ type: 'public-key', id, transports }] } }`.
- Errors: `409 SETUP_REQUIRED`/`PASSKEY_NOT_CONFIGURED`,
  `429 TOO_MANY_ATTEMPTS`, body errors.

### `POST /api/session/passkey/verify` (public)

- Request `{ challengeId, response }`.
- Behaviour: if rate-limited `429`; load/consume login challenge; lookup
  credential by response id belonging to the account; verify assertion; update
  credential counters/last_used; create session (`recovery_login = 0`); clear
  `passkey-login` account failure bucket.
- Response `200` same shape as login: `{ user, expiresAt, idleTimeoutMinutes,
  authMode: 'passkey' }` + `Set-Cookie`.
- Errors: `401 PASSKEY_VERIFICATION_FAILED` (generic message
  `Could not verify that passkey.`), `422 CHALLENGE_INVALID` / `CHALLENGE_EXPIRED`,
  `409 SETUP_REQUIRED` / `PASSKEY_NOT_CONFIGURED`, `429 TOO_MANY_ATTEMPTS`
  (failed assertions count against passkey-login rate limits).

### `POST /api/session/recovery/login` (public)

- Request `{ code }` (exactly one key; string).
- Behaviour: no account → `409 SETUP_REQUIRED`; no credentials → `409
  PASSKEY_NOT_CONFIGURED`; rate-limit check (login/recovery buckets); normalize
  code (strip non-alphanumerics, uppercase); split 8-char `code_id` + 32-char
  secret; look up unused row for account; compare SHA-256(secret) constant-time;
  on mismatch/used/unknown record failure and return `401 INVALID_RECOVERY_CODE`
  (`Invalid or already used recovery code.`); on success transaction mark
  `used_at = now`, create session (`recovery_login = 1`), clear account bucket.
- Response `200`: `{ user, expiresAt, idleTimeoutMinutes, authMode: 'passkey',
  recoveryCodeUsed: true, recoveryCodesRemaining }` + `Set-Cookie`.
- Errors: `401 INVALID_RECOVERY_CODE`, `422 INVALID_RECOVERY_CODE` (missing/
  non-string/extra keys), `409 SETUP_REQUIRED`/`PASSKEY_NOT_CONFIGURED`,
  `429 TOO_MANY_ATTEMPTS`.

### `POST /api/session/login` (public, legacy password accounts only)

- Unchanged for legacy `authMode: 'password'` accounts (004/021 rate limits,
  Argon2, cookie, errors) plus response gains `authMode: 'password'`.
- If the account has passkeys (or `password_hash === ''`): `409 PASSKEY_REQUIRED`
  (`Sign in with your passkey or a recovery code.`) before any Argon2 work.
- If no account: `409 SETUP_REQUIRED` unchanged.

### `POST /api/session/verify` (authenticated, legacy password accounts only)

- Unchanged for legacy accounts (`{ password }` → `{ valid: true }`, rate
  limited).
- Passkey account → `409 PASSKEY_REQUIRED`.

### `GET /api/passkeys` (authenticated)

- Response `200`:
  ```json
  { "data": { "items": [ { "id": 1, "name": "Laptop", "createdAt": "…", "lastUsedAt": "…|null", "transports": "internal", "backedUp": true } ], "total": 1, "authMode": "passkey", "recoveryCodesRemaining": 10 } }
  ```
  Legacy account: `items: []`, `total: 0`, `authMode: 'password'`,
  `recoveryCodesRemaining: 0`. No public keys/credential ids exposed.

### `POST /api/passkeys/register/options` (authenticated)

- Request exactly one of:
  - passkey account: `{}` or `{ stepUpToken }` — requires a valid step-up grant
    or a fresh recovery-login session (≤ 10 min) per `requireStepUp`; unknown
    keys → `422 INVALID_REQUEST`;
  - legacy password account (no credentials): `{ currentPassword }` — verified
    with Argon2 under the re-auth rate limit (`401 INVALID_PASSWORD` on mismatch).
- `409 MIGRATION_REQUIRED` while `data_migration = 'pending'`; `403
  STEP_UP_REQUIRED` when a passkey account lacks/consumes no valid step-up;
  `409 PASSKEY_REQUIRED` if a password body is used for a passkey account.
- Behaviour: ensure `users.webauthn_user_handle` exists (generate/store random
  base64url 16 bytes for legacy), create `register` challenge for the user,
  return `{ challengeId, publicKey }` with
  `excludeCredentials = all account credentials`.
- Errors: `422 INVALID_REQUEST` / `INVALID_PASSWORD`? (password flow uses `401
  INVALID_PASSWORD`), `409 MIGRATION_REQUIRED`, `403 STEP_UP_REQUIRED`,
  `429 TOO_MANY_ATTEMPTS`.

### `POST /api/passkeys/register/verify` (authenticated)

- Request `{ challengeId, response, name }` (exactly; `name` trimmed 1–80 chars
  else `422 INVALID_PASSKEY_NAME`).
- Behaviour: load/consume `register` challenge bound to current user; verify
  registration with `rp`/origin; duplicate `credential_id` → `409
  CREDENTIAL_EXISTS`; insert credential (`name`, transports, aaguid, backedUp);
  if the user previously had zero credentials: clear `password_hash = ''`,
  delete other sessions (`DELETE FROM sessions WHERE user_id=? AND id<>?`),
  delete recovery codes and generate 10 new ones → response includes
  `recoveryCodes`; else no recovery-code change.
- Response `200`: `{ credential: { id, name, createdAt }, authMode: 'passkey',
  recoveryCodes?: [ … ] }`.
- Errors: `403 STEP_UP_REQUIRED` (delegated from options/challenge state? not
  needed here), `409 MIGRATION_REQUIRED`, `409 CREDENTIAL_EXISTS`, `422
  CHALLENGE_INVALID`/`CHALLENGE_EXPIRED`/`REGISTRATION_FAILED`/
  `INVALID_PASSKEY_NAME`, `429 TOO_MANY_ATTEMPTS`.

### `DELETE /api/passkeys/:id` (authenticated)

- Parse positive integer id else `422 INVALID_PASSKEY_ID`.
- Request `{}` or `{ stepUpToken }` (no other keys; token optional only when a
  fresh recovery-login session satisfies `requireStepUp`).
- Behaviour: account must be passkey mode (`409 PASSKEY_REQUIRED`); `requireStepUp`;
  credential not found for this user → `404 PASSKEY_NOT_FOUND`; if it is the
  account's only credential → `409 LAST_PASSKEY` (`At least one passkey is
  required.`); delete row.
- Response `200` `{ id, deleted: true }`.
- Errors: `403 STEP_UP_REQUIRED`, `404 PASSKEY_NOT_FOUND`, `409
  PASSKEY_REQUIRED`/`LAST_PASSKEY`, `422 INVALID_PASSKEY_ID`, `429`.

### `POST /api/passkeys/recovery-codes/regenerate` (authenticated)

- Request `{}` or `{ stepUpToken }` (no other keys; token optional only for a
  fresh recovery-login session); `409 PASSKEY_REQUIRED` for legacy accounts;
  `requireStepUp`.
- Behaviour: delete unused recovery codes for the user, generate 10 new, return
  `200 { recoveryCodes: [...] }`.

### `POST /api/passkeys/step-up/options` (authenticated)

- Request `{}`/empty. `409 PASSKEY_REQUIRED` for legacy accounts; rate limit
  `challenge-issue`; create `step_up` challenge bound to user/session; return
  `{ challengeId, publicKey: { challenge, rpId, timeout: 60000,
  userVerification: 'required', allowCredentials } }`.

### `POST /api/passkeys/step-up/verify` (authenticated)

- Request `{ challengeId, response }`.
- Behaviour: `409 PASSKEY_REQUIRED` for legacy accounts; rate-limit check;
  load/consume step_up challenge bound to user; verify assertion; update
  credential counters/last_used; issue one-time `stepUpToken` bound to
  user/session (TTL 300s) via the handler's step-up store; clear `step-up`
  failure bucket.
- Response `200` `{ valid: true, stepUpToken }`.
- Errors: `401 PASSKEY_VERIFICATION_FAILED`, `422 CHALLENGE_INVALID`/
  `CHALLENGE_EXPIRED`, `409 PASSKEY_REQUIRED`, `429 TOO_MANY_ATTEMPTS`.

### `POST /api/account/password` (authenticated)

- Mode-discriminated by the account's `authMode`; exact key sets:
  - **Passkey account:** `{ vault }` or `{ vault, stepUpToken }` (no other keys;
    token optional only for a fresh recovery-login session). `requireStepUp`;
    validate vault envelope (`422 INVALID_VAULT`); update `data_vault` and
    delete other sessions in one transaction (current session stays);
    `password_hash` stays `''`; no password field accepted/needed. Response
    `200 { changed: true }`.
  - **Legacy password account:** `{ currentPassword, newPassword, vault }`
    exactly as `021` (Argon2 verify current, new password policy/blocklist,
    rewrite hash + envelope, delete other sessions) → `200 { changed: true }`.
- Errors: passkey `403 STEP_UP_REQUIRED`, `422 INVALID_REQUEST`/`INVALID_VAULT`,
  legacy `401 INVALID_PASSWORD`, `422 INVALID_PASSWORD`/`PASSWORD_BLOCKED`/
  `PASSWORD_UNCHANGED`/`INVALID_VAULT`, `429 TOO_MANY_ATTEMPTS`.

### `POST /api/account/delete` (authenticated)

- Passkey account: request `{}` or `{ stepUpToken }` (no other keys; token
  optional only for a fresh recovery-login session); `requireStepUp`; delete
  account (routes/credentials/challenges/recovery codes/sessions/vault/records
  and legacy tables per `004`/`010`/`021`), revoke any step-up tokens for the
  user, return `204` + clearing `Set-Cookie`.
- Legacy account: unchanged `{ password }` flow.
- Errors: passkey `403 STEP_UP_REQUIRED`, `422 INVALID_REQUEST`; legacy
  existing errors; `429`.

### `POST /api/vault/reset` (public, legacy password accounts only)

- Unchanged `021` `{ email, password }` flow for legacy password accounts; if
  the account is passkey mode → `409 PASSKEY_REQUIRED`.

### `POST /api/vault/reset/passkey` (authenticated, passkey accounts only)

- Request `{}` or `{ stepUpToken }` (no other keys; token optional only for a
  fresh recovery-login session).
- `409 PASSKEY_REQUIRED` for legacy accounts; `requireStepUp`; transaction
  deletes `data_vault`, `encrypted_records`, `sessions` (all, including current)
  while leaving `users`/credentials/recovery codes/`app_meta`/legacy tables;
  clear step-up tokens for the user; response `204` + clearing `Set-Cookie`.
- Client `api.vault.resetPasskey({ stepUpToken })`.
- Errors: `403 STEP_UP_REQUIRED`, `422 INVALID_REQUEST`, `409 PASSKEY_REQUIRED`,
  `401 UNAUTHENTICATED`, `429`.

### `POST /api/session/logout`, sessions, records, vault, migration

- Unchanged (`004`/`010`/`021`/`022`). `POST /api/migration/export` fresh-login
  15-minute window remains; legacy migration happens before passkey
  registration (passkey registration blocked while pending).

## UI spec

### New/changed templates & ids

| Template | Contents / ids |
| -------- | -------------- |
| `templates/login.hbs` | Conditional by `authMode`: `'password'` keeps current `#login-form` (existing ids/behaviour); `'passkey'` renders passkey login panel: `#login-passkey-button` (`Sign in with passkey`), `#login-recovery-link`, `#login-recovery-form` (hidden until toggled: `#login-recovery-code`, `#login-recovery-submit`), `#auth-error`, `#auth-notice`. |
| `templates/login.hbs` / new `templates/vault-unlock.hbs` or login view states | `#vault-unlock-form` (`#vault-unlock-password`, `#vault-unlock-secret-key`; `#vault-unlock-secret-key-group` hidden when a trusted device exists, `#vault-unlock-remember-device`, `#vault-unlock-submit`), `#vault-create-form` (`#vault-create-password`, `#vault-create-password-confirm`, `#vault-create-submit`), shared `#auth-error`, `#login-reset-data`, hint text; same split auth layout/hero; submit buttons show spinner while busy. |
| `templates/setup.hbs` | Unchanged password setup (`004`/`021`/`022`): `#setup-email`, `#setup-currency`, `#setup-password`, `#setup-password-confirm`, `#setup-submit` + hint `Use at least 15 characters. A passphrase or password-manager phrase works well.`; no passkey/WebAuthn step and no recovery-codes modal; password is sent to `POST /api/session/setup` (password account). |
| new `templates/recovery-codes-modal.hbs` | `#recovery-codes-modal` (static backdrop, no close button), title `Save your recovery codes`, list `#recovery-codes-list`, `#recovery-codes-download` (`Download recovery codes`), `#recovery-codes-download-status`, `#recovery-codes-confirm` (disabled until download clicked), `#recovery-codes-error`. Used by first passkey registration (Settings) and recovery-code regeneration (not setup); local download `buujai-recovery-codes.txt` (header + one code per line + "Each code can be used once."), no network; codes cleared after modal closes. |
| `templates/settings.hbs` | Add `#passkeys-card` after `#sessions-card` before `#account-settings-card`: `#passkeys-mode-status`, table `#passkeys-table` (rows `tr[data-passkey-id]`, name, created, last used, remove button `[data-action="remove-passkey"]` disabled when one), `#add-passkey-button`; `#recovery-codes-status`, `#regenerate-recovery-codes-button` (passkey mode only). Settings card order becomes `settings-alert`, `sessions-card`, `passkeys-card`, `account-settings-card`, `appearance-card`, `password-card`, `danger-zone-card`, `settings-modals`. Password card hint/paragraph keeps `021` minimum wording; same ids. |
| new `templates/passkey-add-modal.hbs` | `#passkey-add-modal`, `#passkey-name-input` (default `Passkey`, maxlength 80), `#passkey-current-password` (legacy password accounts only; label `Confirm your password`), `#passkey-add-error`, `#passkey-add-cancel`, `#passkey-add-confirm`; modal focus via `modal-focus.js`. |
| new `templates/passkey-remove-modal.hbs` | `#passkey-remove-modal`, `#passkey-remove-target`, warning text, `#passkey-remove-error`, `#passkey-remove-cancel`, `#passkey-remove-confirm` (btn-danger). |
| `templates/delete-data-modal.hbs` | For passkey mode hide `#delete-data-password` (+ its field) and show `#delete-data-passkey-note` `Confirm with your passkey to delete selected data.`; `#delete-data-confirm` unchanged (enabled when a category is checked; not password-gated); legacy unchanged. |
| `templates/delete-account-modal.hbs` | For passkey mode hide `#delete-account-password` and show `#delete-account-passkey-note`; `#delete-account-confirm` enabled; triggers step-up; legacy unchanged. |
| `templates/vault-reset-modal.hbs` | For passkey mode hide `#vault-reset-email`/`#vault-reset-password` and show `#vault-reset-passkey-note` `Confirm with your passkey to delete encrypted data.`; `#vault-reset-confirm` triggers step-up then resetPasskey; legacy `021` fields/flow unchanged. |

### Views & components

- `js/util/webauthn.js` (new) — see Domain model.
- `js/util/password-policy.js` (new, AMD + JSON) — local policy validation.
- `js/components/step-up.js` (new): `availability()`/`confirm({ purpose })` —
  for passkey accounts calls `api.passkeys.stepUpOptions` →
  `webauthn.getCredential` → `api.passkeys.stepUpVerify`; returns
  `{ stepUpToken }`; recovery-login sessions within 10 min resolve
  `{ recovery: true }` without a passkey prompt (callers omit `stepUpToken`
  from the request body; servers allow `{}` for those requests).
- `js/util/session.js`: state gains `authMode` (`null|'password'|'passkey'`);
  `refresh()` copies `data.authMode`; `setUser(user, expiresAt,
  idleTimeoutMinutes, authMode)` stores it; `setAuthMode(mode)` updates after
  first passkey registration; `clear()` resets to previous public `authMode`?
  Keep `authMode` info in state (from GET /api/session), clear login state but
  authMode remains public until refreshed.
- `js/api.js`: keep `api.session.setup({ email, password, userAgent })` for
  password accounts; add `api.session.passkeyOptions()`,
  `api.session.passkeyVerify({ challengeId, response })`,
  `api.session.recoveryLogin({ code })`,
  `api.passkeys.list()`, `api.passkeys.registerOptions(payload)`,
  `api.passkeys.registerVerify(payload)`, `api.passkeys.delete({ id,
  stepUpToken })`, `api.passkeys.regenerateRecoveryCodes({ stepUpToken })`,
  `api.passkeys.stepUpOptions()`, `api.passkeys.stepUpVerify({ challengeId,
  response })`,
  `api.account.changePassword({ vault })` when passkey mode (payload builder
  omits passwords; pass `stepUpToken` if present) vs legacy existing payload,
  `api.account.delete({ stepUpToken })` passkey vs legacy `{ password }`,
  `api.vault.resetPasskey({ stepUpToken })`. `api.vault.reset({ email, password })`
  remains legacy.
- `js/components/vault.js`:
  - `prepareCreate(password, email, { skipVerify })`: when
    `skipVerify: true` (passkey vault create after reset) do not call `api.session.verify`;
    `prepareCreateForPasskey(password, email)` alias/option.
  - `unlockWithSecrets(password, secretKey, { rememberDevice })`: derive KEK,
    `unwrapDek`, `store.load`, `finishReady` with Secret Key in memory, save v2
    device key if requested; rejects `UNLOCK_FAILED`/`INVALID_SECRET_KEY`.
  - `afterPasskeyLogin(loginData)`: `loadState()`; if `!data.exists` return
    `{ status: 'create' }` (or migration error); `prepareEnvelope`; if
    corrupt/unsupported return that status; if trusted v2 key matches
    fingerprint load key + store + `finishReady(meta, key, null, email, fp,
    false)` return `{ status: 'ready' }`; else return `{ status: 'unlock', meta
    }`. Does not logout on unlock failure (session is passkey-authenticated).
  - `finishReady` sets `state.secretKey = secretKey || null`.
  - `preparePasswordChange` unchanged local rewrap; `applyPasswordChange`
    unchanged (`022`).
- `js/views/auth.js`:
  - `setup`: unchanged password setup path from `004`/`021`/`022` (local policy
    check, `api.session.setup({ email, password, userAgent })`,
    `vault.prepareCreate(password, email)` → recovery-kit modal →
    `commitCreate`, `session.setUser(..., 'password')`); no WebAuthn call and no
    recovery-codes modal.
  - `login`: branch on `session.state.authMode`:
    - password mode: existing flow untouched (including `021` failed-unlock
      logout, `022` device logic).
    - passkey mode: render passkey panel; `#login-passkey-button` runs options
      → `webauthn.getCredential` → verify → loginData → `afterPasskeyLogin`;
      `#login-recovery-link` toggles recovery form; `#login-recovery-submit`
      calls `recoveryLogin`; then render vault `unlock` / `create` / navigate
      for ready/corrupt/unsupported; unlock form submit → `unlockWithSecrets` →
      setUser/navigate; create form submit → policy → `prepareCreateForPasskey`
      → recovery kit modal → `commitCreate` → setUser/navigate; errors in
      `#auth-error`; `#login-reset-data` opens reset modal in passkey mode
      (step-up + resetPasskey) when unlock fails; recovery-login notice via
      `session.setNotice('Recovery code used. Add a new passkey in Settings.')`.
  - Recovery codes modal helper (download required before Continue); auth view
    and settings view share `components/recovery-codes-modal.js` (or equivalent
    helper module) with local `download(codes)` producing
    `buujai-recovery-codes.txt` (no network).
- `js/views/settings.js`: load `api.passkeys.list()` alongside sessions/session;
  render Passkeys card; passkey add/remove flows (step-up/legacy password);
  regenerate recovery codes + codes modal; show `recoveryCodesRemaining`;
  password change mode-aware payload; delete-data/account modals mode-aware;
  no recovery-kit card (`022`); authMode updates via `session.setAuthMode`.
- `js/router.js`: vault reset modal in corrupt card mode-aware (legacy
  email/password vs passkey step-up reset); passkey session state after login
  handled in auth view before navigation; no other route changes.

### Accessibility/UX

- Passkey buttons use `btn-primary`/`btn-outline-secondary` per style guide;
  recovery-code form uses the standard auth inputs; modals use
  `modal-focus.js`; error boxes have `role="alert"`; all actions show
  spinner/disabled while busy; destructive confirms are `btn-danger`.
- `#login-passkey-button` disabled while busy; unsupported browsers show inline
  `#auth-error` `Passkeys are not supported in this browser.` for passkey
  login/add (password accounts still use the password form; passkey accounts
  cannot fall back to password and must use a supported browser/recovery code).

## Edge cases

- **WebAuthn unsupported / insecure context**: `util/webauthn.isSupported()`
  false; initial password setup and password login still work (passkeys are
  opt-in); Settings `Add passkey` and passkey account login show the
  unavailable error; no password fallback for passkey accounts.
- **Ceremony cancelled (`NotAllowedError`/`AbortError`)**: no state change; UI
  error; challenge row remains until expiry (consumed on next verify attempt or
  expiry cleanup). Rate limits only count verification failures, not options
  issuance beyond `challenge-issue`.
- **Challenge invalid/expired/used/wrong purpose/wrong user**: `422
  CHALLENGE_INVALID`/`CHALLENGE_EXPIRED`; never verified.
- **Unknown credential / wrong RP / wrong origin / signature failure / UV or UP
  missing / alg unsupported**: generic `401 PASSKEY_VERIFICATION_FAILED` /
  `422 REGISTRATION_FAILED`; rate-limited; no secret details.
- **Sign counter**: synced passkeys (BE/BS, count 0) accepted; non-zero counter
  must increase; replay of an old assertion with non-increasing count rejected.
- **userHandle**: assertion `userHandle` if present must match
  `users.webauthn_user_handle`; allowCredentials always includes all account
  credentials (single account).
- **Duplicate credential registration** (same authenticator twice): `409
  CREDENTIAL_EXISTS`; existing registration remains.
- **Last passkey removal**: disabled in UI when one credential remains; server
  `409 LAST_PASSKEY`; recovery codes alone are not a login credential.
- **Recovery codes**: single use (race-safe transaction); wrong/used/unknown
  code → same `401 INVALID_RECOVERY_CODE`; normalization of case/spaces/hyphens;
  regeneration invalidates unused old codes; remaining count updates; codes
  never logged/stored plaintext in DB; recovery-login session step-up window
  expires after 10 minutes (then requires passkey assertion or another code).
- **Legacy → passkey migration race**: two concurrent first registrations —
  transaction/unique constraints; only first credential clears hash/generates
  codes; second either adds another credential or sees `CREDENTIAL_EXISTS`;
  `password_hash` empty sentinel; password login refuses passkey accounts.
- **Migration pending**: `register/options` → `409 MIGRATION_REQUIRED`; legacy
  migration login/export flow unchanged; after finalize passkey registration
  works.
- **Vault flows after passkey login**: remembered device unlocks directly;
  new browser prompts password+Secret Key (no server call); wrong password/
  Secret Key keeps passkey session and shows reset link; vault create after
  reset uses local policy and recovery-kit modal; corrupt/unsupported cards
  render with authenticated session; unsupported vault versions never deleted.
- **Password never sent for passkey accounts**: vault create password, vault
  unlock password, password-change current/new only local; network tests assert
  they never appear in fetchLog bodies/DB rows for `authMode: 'passkey'`.
  Password accounts (setup, login, verify, public reset, delete-data/password/
  delete-account legacy flows, and the first opt-in `register/options`
  `{ currentPassword }` verification) still send passwords as `004`/`021`
  specifies until migration.
- **Step-up**: single-use/5-minute token bound to user+session; wrong session/
  expired/used token → `403 STEP_UP_REQUIRED`; recovery-login session grant
  (10 min) accepted; step-up tokens revoked on account delete/reset/logout?
  (Logout deletes session; store consume checks sessionId so stale tokens
  useless; reset/delete clears user/session entries best effort); in-memory
  store lost on restart (user re-asserts).
- **Idle/session expiry**: existing behaviour; recovery-code session is a
  normal session with idle timeout; `GET /api/session` authMode public.
- **Legacy password accounts**: all `004`/`010`/`021`/`022` behaviour unchanged
  (password login, verify, password change payload, public vault reset,
  delete-data password modal, failed-unlock logout, rate limits, password
  policy server validation).
- **RP ID / origin**: origin must match effective request origin (proxy mode
  per `021`); `BUUJAI_RP_ID` optional override; changing domain/RP ID later
  invalidates existing passkeys (documented); `localhost` dev and Fly HTTPS
  supported; e2e Chromium uses a virtual authenticator matched to the test
  server origin/RP ID.
- **WebAuthn payload limits**: response JSON small; body cap 16 KiB applies;
  Base64url strict decode; malformed CBOR/COSE returns generic failure without
  crashing.
- **Sensitive data**: no passwords/Secret Keys/private keys/recovery codes in
  logs or error messages; recovery codes returned only once in the response
  that creates/regenerates them; `GET /api/passkeys` omits credential ids/public
  keys; test artifacts/summaries never include codes/secrets.

## Acceptance criteria

### WebAuthn & crypto helpers ([unit] — `tests/webauthn.test.js`, `tests/passkeyHelpers.test.js`)

- [ ] `[unit]` Given CBOR maps/arrays/byte/text strings/ints/bools, when decoded
      by the WebAuthn CBOR decoder, then well-formed values decode and
      truncated/invalid input throws a normalized error.
- [ ] `[unit]` Given a valid ES256 registration/assertion fixture (test
      authenticator), then `verifyRegistration` returns the normalized
      credential (credential id, COSE key, alg -7, signCount, transports/aaguid/
      backedUp) and `verifyAssertion` succeeds; RS256 fixtures succeed too.
- [ ] `[unit]` Given tampered clientDataJSON challenge/origin/type, wrong
      `rpIdHash` (SHA-256), missing UP or UV flag, wrong signature, wrong
      credential id, wrong userHandle, or unsupported alg/curve, then
      registration/assertion rejects with generic failure codes.
- [ ] `[unit]` Given a stored signCount of 5 and an assertion count 5/4, then
      verification rejects; count 6 updates to 6; stored 0 with new 0 is
      accepted (synced passkey); stored 5 with new 0 rejects unless backed-up
      rule applies (spec: reject unless both 0).
- [ ] `[unit]` Given a challenge older than 5 minutes or purpose mismatch,
      then the challenge is rejected as expired/invalid and cannot be reused.
- [ ] `[unit]` Given `resolveRpConfig` with/without `BUUJAI_RP_ID`, then rpId
      defaults to the effective origin hostname and origin follows proxy mode.
- [ ] `[unit]` Given recovery code generation, then 10 codes are produced in
      the documented grouped hex format, unique `code_id`s, secrets are not
      stored (only SHA-256 hashes), normalization accepts lowercase/spaces/no
      hyphens, verification succeeds once and then fails as used, wrong/unknown
      codes fail, and regeneration invalidates old unused codes.
- [ ] `[unit]` Given the step-up store with an injected clock, then issued
      tokens are single-use, expire after 5 minutes, are bound to user+session,
      and are not consumable for another session.
- [ ] `[unit]` Given the client and server password-policy modules with the
      same JSON, then both report the same min/max (15/200 code points),
      blocklist matches and error codes/messages for a table of inputs
      (including emoji/code-point counts and context passwords).
- [ ] `[unit]` Given `authMode` resolution, then a legacy user with a password
      hash and no credentials is `'password'`; a user with ≥1 credential and
      `password_hash=''` is `'passkey'`; no user is `null`.

### API — passkey/recovery (opt-in) ([api] — `tests/passkeyAuth.route.test.js`)

- [ ] `[api]` Given a fresh DB, when `POST /api/session/setup` with a valid
      email/password (existing `004`/`021` flow), then `201`, `Set-Cookie`,
      `authMode: 'password'`, `users.password_hash` non-empty, no credentials or
      recovery codes exist, and password login/verify/reset behave as `021`;
      passkey options return `409 PASSKEY_NOT_CONFIGURED`.
- [ ] `[api]` Given a password account (fresh or existing), when Settings opts
      in via `POST /api/passkeys/register/options` `{ currentPassword }` →
      `POST /api/passkeys/register/verify`, then credential stored (no plaintext
      secret), `password_hash=''`, `webauthn_user_handle` set, 10 recovery codes
      returned once (only hashes in DB), response `authMode: 'passkey'`, other
      sessions deleted (current retained), and password login then returns `409
      PASSKEY_REQUIRED`.
- [ ] `[api]` Given an existing passkey account, when `POST
      /api/session/login` with the email/password, then `409 PASSKEY_REQUIRED`
      and no Argon2 verification work; `POST /api/session/verify` → `409
      PASSKEY_REQUIRED`.
- [ ] `[api]` Given a passkey account, when `POST /api/session/passkey/options`
      then `POST /api/session/passkey/verify` with a valid assertion, then `200`
      with user/expiresAt/authMode `'passkey'`, a session cookie, and
      `last_used_at`/sign_count updated; invalid signature/credential → `401
      PASSKEY_VERIFICATION_FAILED`; reused challenge → `422 CHALLENGE_INVALID`.
- [ ] `[api]` Given a valid recovery code, when `POST
      /api/session/recovery/login`, then `200` with `recoveryCodeUsed: true`,
      `recoveryCodesRemaining` decremented, session created with
      `recovery_login=1`; reusing the code → `401 INVALID_RECOVERY_CODE`;
      malformed/missing body → `422`.
- [ ] `[api]` Given 5 failed recovery-code logins, then further attempts return
      `429 TOO_MANY_ATTEMPTS` with `Retry-After`; failed passkey assertions are
      limited by `passkey-login` buckets; challenge issuance is limited by
      `challenge-issue`.
- [ ] `[api]` Given a password account, when password login succeeds, then
      response includes `authMode: 'password'` and all `004` semantics hold,
      including 5-failure persistent password lockout (`021`) until the account
      opts in to a passkey (passkey/recovery login is not blocked by the
      password lockout).
- [ ] `[api]` Given a password account, `register/options` with wrong
      `currentPassword` → `401 INVALID_PASSWORD`; with a passkey-account body →
      `409 PASSKEY_REQUIRED`; missing authorization → `403 STEP_UP_REQUIRED`
      (passkey account); duplicate registration → `409 CREDENTIAL_EXISTS`;
      `name` empty/81 chars → `422 INVALID_PASSKEY_NAME`.
- [ ] `[api]` Given `data_migration='pending'`, then `register/options` →
      `409 MIGRATION_REQUIRED`; legacy password migration login/export still
      work as `021`.
- [ ] `[api]` Given a passkey account, `POST /api/passkeys/step-up/options` +
      `/verify` with a valid assertion returns `{ valid: true, stepUpToken }`;
      the token works once for a sensitive action bound to that session and a
      second use/other session → `403 STEP_UP_REQUIRED`; a recovery-login
      session created within 10 minutes satisfies `requireStepUp` without a
      token, and after 10 minutes (updated `created_at`) requires one.
- [ ] `[api]` Given a passkey account, `GET /api/passkeys` lists credentials
      without public keys/credential ids and reports remaining codes; `DELETE
      /api/passkeys/:id` with step-up removes a credential (`200`), rejects
      removing the only credential `409 LAST_PASSKEY`, unknown id `404
      PASSKEY_NOT_FOUND`, invalid id `422 INVALID_PASSKEY_ID`.
- [ ] `[api]` Given a passkey account, `POST
      /api/passkeys/recovery-codes/regenerate` with step-up returns 10 new codes
      and old unused codes stop working; legacy account → `409
      PASSKEY_REQUIRED`.
- [ ] `[api]` Given a passkey account, `POST /api/account/password` with
      `{ vault, stepUpToken }` updates the vault envelope, keeps other sessions
      revoked/current kept and `password_hash=''`; `{ currentPassword,
      newPassword, vault }` → `422 INVALID_REQUEST`; missing/invalid step-up →
      `403 STEP_UP_REQUIRED`; legacy `{ currentPassword, newPassword, vault }`
      still follows `021`.
- [ ] `[api]` Given a passkey account, `POST /api/account/delete` with
      `{ stepUpToken }` deletes account, credentials, challenges, recovery codes,
      sessions, vault, records and clears cookie; `{ password }` → `422`;
      legacy `{ password }` unchanged.
- [ ] `[api]` Given a passkey account, `POST /api/vault/reset` with
      `{ email, password }` → `409 PASSKEY_REQUIRED`; `POST
      /api/vault/reset/passkey` `{ stepUpToken }` (authenticated) → `204`,
      clears cookie, deletes vault/records/sessions, keeps users/credentials/
      recovery codes; legacy public reset and 021 payloads unchanged.
- [ ] `[api]` Given `GET /api/session`, response includes `authMode` (`null`
      when setupRequired, `'password'`/`'passkey'` otherwise) and existing
      fields/tests remain valid after updates.

### Browser UI ([browser] — `tests/browser/passkeys.ui.test.js` + updates)

- [ ] `[browser]` Given fresh `#/setup` with valid email/currency/password/
      confirm, then the existing password setup runs (`POST /api/session/setup`
      with email/password/userAgent, `authMode: 'password'`), **no**
      `navigator.credentials.create` call, **no** recovery-codes modal, the
      recovery-kit modal follows, and the app lands signed in; existing
      `auth.ui.test.js`/`vault.ui.test.js` setup coverage still passes.
- [ ] `[browser]` Given `#/setup` with a 14-char or blocklisted password, then
      `#auth-error` shows the policy message and no setup request is made;
      given unsupported WebAuthn, setup still succeeds (passkeys are opt-in
      later).
- [ ] `[browser]` Given a passkey account and unauthenticated boot (`authMode:
      'passkey'`), `#/login` shows `#login-passkey-button` and
      `#login-recovery-link`, not `#login-email`/`#login-password`; clicking
      `#login-passkey-button` runs the fake assertion and, with a remembered
      device key, navigates to the app with no vault unlock form and no password
      prompt.
- [ ] `[browser]` Given a passkey account with no device key, passkey sign-in
      renders `#vault-unlock-form`; wrong password/Secret Key shows
      `Incorrect password or Secret Key.` in `#auth-error` and keeps the
      passkey session; valid password+Secret Key (with remember checked) unlocks
      the app, stores the v2 device key, and a subsequent reload unlocks without
      any prompt.
- [ ] `[browser]` Given a passkey account after vault reset (no `data_vault`),
      passkey sign-in renders `#vault-create-form`; local policy errors show;
      valid create shows the recovery-kit modal, commits vault/device key and
      enters the app.
- [ ] `[browser]` Given a passkey account login, `#login-recovery-link` toggles
      `#login-recovery-form`; a valid recovery code signs in (notice “Recovery
      code used…”), runs the vault flow, and a wrong/used code shows
      `Invalid or already used recovery code.` in `#auth-error`.
- [ ] `[browser]` Given a password account (fresh or pre-opt-in), `#/login`
      still renders the existing password form and all `004`/`021`/`022` flows
      pass; Settings shows `#passkeys-card` with `Add passkey`; passkey login
      buttons/fields are not rendered while `authMode: 'password'`.
- [ ] `[browser]` Given Settings for a password account, `#passkeys-card` shows
      `Add passkey`; adding with current password + fake authenticator creates
      the passkey, shows `#recovery-codes-modal` (download required), updates
      `authMode` to passkey and the mode status; password card/password change
      then uses the passkey payload and other sessions are refreshed/removed.
      Cancelled/unsupported WebAuthn shows an inline error and leaves the
      account in password mode.
- [ ] `[browser]` Given Settings for a passkey account, `#add-passkey-button`
      triggers step-up then registration; adding a second passkey succeeds
      without a recovery-codes modal; `[data-action="remove-passkey"]` is
      disabled for the only passkey and enabled when two exist; remove modal
      step-up confirm deletes and refreshes; `#regenerate-recovery-codes-button`
      step-up returns new codes in the modal and updates the remaining count.
- [ ] `[browser]` Given a passkey account password change (after reload/device
      unlock), wrong secret key or wrong current password shows
      `Current password or Secret Key is incorrect.` with no request; valid
      rewrap triggers passkey step-up then `POST /api/account/password` whose
      body contains only `vault`/`stepUpToken` (no current/new password),
      updates envelope/fingerprint and keeps the device key; the legacy account
      payload still includes `currentPassword`/`newPassword` and works.
- [ ] `[browser]` Given passkey account delete-data/delete-account/vault-reset
      modals, the password fields are absent (`#delete-data-password`,
      `#delete-account-password`, `#vault-reset-password`); their confirm
      buttons show the passkey note and run step-up; successful requests use the
      passkey payload (`stepUpToken` / none for records) and clear/redirect as
      specified; cancelled step-up keeps the modal open with an error.
- [ ] `[browser]` Given a fresh recovery-code session, sensitive actions succeed
      without a passkey step-up prompt within 10 minutes and call
      `api.passkeys.stepUpOptions` afterwards.
- [ ] `[browser]` Given passkey-account flows, the network zero-knowledge
      invariant extends: no passkey-account vault create/change-password/
      recovery-login request body contains passwords, Secret Keys or plaintext
      data; password-account setup/login/reset still send passwords per
      `004`/`021` until opt-in; localStorage remains only the v2
      marker/theme/activity.

### Real-browser ([e2e])

- [ ] `[e2e]` Given the e2e runner, then scenarios may declare
      `browsers: ['chromium']` (or omit for all); when the active `--browser`
      is not listed the scenario is reported skipped (not failed) with a
      `SKIP` line and skipped count in summaries; `bun run e2e:install` installs
      both Firefox and Chromium; `tests/e2eHarness.test.js` covers the browser
      requirement/skip behaviour. (Updates `015`.)
- [ ] `[e2e]` Given Chromium with a CDP WebAuthn virtual authenticator
      (internal/UV capable), when a password account is created through `#/setup`
      (password setup + recovery kit), then in Settings the user opts in via
      Add passkey: the virtual authenticator creates the passkey, recovery codes
      modal/download completes, `authMode` becomes passkey; logout then
      `#login-passkey-button` signs in with no password and unlocks via the
      remembered device; after removing the device key (forget device) and
      reloading, passkey sign-in shows `#vault-unlock-form` and unlocks with
      password + Secret Key, with no password/Secret Key in any passkey-account
      `/api/*` request body (scenario `passkey-passwordless-login`).
- [ ] `[e2e]` Given a Chromium passkey account, then signing in with a recovery
      code, adding a new passkey from the recovery session (and/or Settings),
      changing the vault password via passkey step-up, deleting data via passkey
      step-up, and forgetting a passkey (including disabled last passkey) all
      work with no console/page errors, no external requests and no password in
      passkey-account request bodies (scenario `passkey-recovery-step-up`).
- [ ] `[e2e]` Given the existing password-account scenarios on Firefox
      (`auth-setup-recovery-kit`, `auth-login`, seeded-session scenarios), then
      password setup/login, vault flows and seeded-trust-device flows still
      pass; passkey scenarios declare `browsers: ['chromium']` and are skipped
      on Firefox.
- [ ] `[browser-manual]` On a real device/browser with platform credentials
      (e.g., Touch ID/Windows Hello/security key): sign in to a password account,
      opt in to a passkey in Settings, sign out, sign in with the platform
      passkey (remembered and forgotten-device flows), confirm a step-up for
      delete data, and add a second platform passkey. (Virtual-authenticator
      tests cannot cover the platform UI or real sync.)

### Performance ([bench])

- [ ] None — this spec does not change benchmarked crypto/record/store/records
      hot paths or budgets; no bench run required for routine implementation
      (WebAuthn verification is outside bench scenarios). If the developer
      touches `util/crypto.js` beyond the `prepareCreate` verify hook, rerun the
      `022` smoke crypto criteria.

## Browser acceptance tests

- New `tests/browser/webauthn-fixtures.js`: a real-crypto fake authenticator
  installed on `window.navigator.credentials` (create/get) with P-256 keys,
  correct `clientDataJSON`/`authenticatorData`/attestation CBOR for the test
  server, UV/UP flags, per-credential sign counters, RP ID/origin from
  `window.location`, credential enumeration, and switches for cancel
  (`NotAllowedError`), missing UV, wrong origin, unsupported alg, counter
  regression, and unsupported (`navigator.credentials` undefined) — env exposes
  helpers to inspect registered credentials and force errors. The fake handles
  both registration and assertion and mirrors the server's expected RP ID.
- Fake environment helpers: `seedPasskeyUser(db, opts)` (inserts user with
  `password_hash=''`, `webauthn_user_handle`, credential row with real test
  public key, recovery codes), `seedLegacyPasswordUser` (existing behaviour),
  and auth-view helpers to complete passkey opt-in/login in tests.
- New `tests/browser/passkeys.ui.test.js` covering all `[browser]` criteria
  above; update `auth.ui.test.js`, `vault.ui.test.js`, `account-settings.ui.test.js`,
  `settings.ui.test.js`, `modal-focus.ui.test.js`, `ui-refresh.ui.test.js`,
  `network.ui.test.js`, `idle.ui.test.js`, `privacy.ui.test.js`,
  `migration.ui.test.js` for: unchanged password setup, passkey opt-in from
  Settings (Passkeys card/card order/modals), passkey vs password modal
  fields/payloads, `authMode` in `GET /api/session`, and the local policy
  messages.
- Existing route tests `tests/session.route.test.js`, `tests/account.route.test.js`,
  `tests/sessions.route.test.js`, `tests/vault.route.test.js` keep password
  account setup/legacy tests (`POST /api/session/setup` stays) and add passkey
  tests in `tests/passkeyAuth.route.test.js` using a real-test-authenticator
  helper.
- `tests/e2e/scenarios/auth-setup-recovery-kit.e2e.js` stays on the password
  setup flow (Firefox) and adds no passkey; new
  `passkey-passwordless-login.e2e.js` and `passkey-recovery-step-up.e2e.js`
  (Chromium) create a password account then opt in via Settings; `tests/e2e/lib/seed.js`
  adds passkey seeding where needed (seeded sessions for existing scenarios
  remain password-mode accounts with session cookies + v2 device key);
  `tests/e2e/lib/browser.js`/`run.e2e.js` browser requirement/skip support and
  `e2e:install` chromium.

## Task breakdown

1. **Migration 8 (`passkeys`)** in `src/server/db/migrations.js` (after `021`'s
   migration 7 `auth-lockout`): add `users.webauthn_user_handle`,
   `sessions.recovery_login`, `webauthn_credentials`, `webauthn_challenges`,
   `recovery_codes` + indexes; unit tests in `tests/migrations.test.js`.
2. **Shared password policy:** move data to
   `src/client/js/util/password-policy.json`; update server
   `password-blocklist.js` to read it; add client `util/password-policy.js`;
   tests.
3. **WebAuthn verification:** add `src/server/services/webauthn.js` (CBOR/COSE,
   registration/assertion verification, RP/origin resolution, counters) and
   `tests/webauthn.test.js` with generated ES256/RS256 fixtures; no new
   dependency.
4. **Passkey/recovery/step-up services:** credential/challenge queries and
   cleanup, `recovery-codes.js`, `lib/step-up.js`, auth-mode helpers in
   `services/auth.js` (hasPasskeys, clearPasskeyAccount, session recoveryLogin,
   `createSession` option), rate-limit scopes; unit tests.
5. **Session/auth routes:** keep `POST /api/session/setup` (password account)
   and add `/passkey/options` + `/verify`, `/recovery/login`; update `/login`
   (`authMode`, `PASSKEY_REQUIRED`), `/verify` (passkey guard),
   `GET /api/session` (`authMode`), public route allowlist; update
   `routes/vault.js` reset split (`/api/vault/reset` legacy,
   `/api/vault/reset/passkey` authenticated) and `routes/account.js` mode-aware
   password/delete; add `routes/passkeys.js` (list, register options/verify,
   step-up options/verify, delete, recovery-codes regenerate) and register in
   `index.js`; route tests.
6. **Client API & WebAuthn helper:** `api.js` new methods and
   mode-aware payload builders; `util/webauthn.js`; `session.js` `authMode`
   + `setAuthMode`; `components/step-up.js`; `components/recovery-codes-modal.js`.
7. **Vault component:** `prepareCreate(..., { skipVerify })` /
   `prepareCreateForPasskey`, `unlockWithSecrets`, `afterPasskeyLogin`;
   keep legacy flows and `022` device-key logic; update `vaultCrypto`/store
   tests where needed.
8. **Auth UI:** keep password setup unchanged; login passkey panel + recovery
   form; vault unlock/create states after passkey login; recovery-codes modal
   for first passkey registration/regeneration; reset link/modal mode-aware;
   local policy validation; templates (`login`, setup unchanged, new
   `vault-unlock`/`vault-create`/`recovery-codes-modal`); error messages.
9. **Settings UI:** Passkeys card, add/remove modals, recovery-codes status/
   regenerate, password-change/delete-data/delete-account mode-aware modals,
   passkey step-up wiring, card order; update `settings.hbs`/`views/settings.js`.
10. **Test harness & unit/browser/route tests:** fake WebCrypto authenticator
    (`tests/browser/webauthn-fixtures.js`), env injection, passkey fixture
    helpers, route test helper, new `passkeys.ui.test.js` and
    `passkeyAuth.route.test.js`; update existing suites listed in §Browser
    acceptance tests.
11. **E2E:** runner `browsers` requirement + skip status + `e2e:install`
    chromium; new Chromium CDP virtual-authenticator scenarios (password setup
    then passkey opt-in from Settings); keep `auth-setup-recovery-kit` on
    password setup/Firefox; `tests/e2eHarness.test.js`; run
    `bun run e2e -- --only=...` (Chromium scenarios) and Firefox password
    scenarios.
12. **Docs:** update `AGENTS.md` (opt-in passkey auth conventions, setup stays
    password-based, password never sent for passkey accounts, vault unlock/
    create after passkey login, recovery codes, step-up, new endpoints, e2e
    browser requirement/skip, shared policy JSON, migration 8); add supersession
    notes to `004`, `010`, `011`, `015`, `017`, `019` (RP ID env), `021`, `022`;
    note the login-surface resolution in `docs/security-review.md`.

## Open questions

- None for the confirmed scope. Deferred/decided defaults recorded in
  §Non-goals: no password fallback for passkey accounts; no passkey rename;
  attestation not validated (`attestation: 'none'`); ES256/RS256 only; recovery
  codes mandatory-download once; user verification required.
