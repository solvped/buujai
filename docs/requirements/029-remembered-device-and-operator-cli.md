# 029 — Remembered-device login UX & operator CLI refinements

> Status: implemented
> Owner: javascript-architect
> Depends on: `022-trusted-device-key-storage.md`, `023-passkeys.md`,
> `028-multi-account.md`, `019-fly-io-deployment.md`, `026-github-actions-deploy.md`
> Revises:
> - `028` login page: the Secret Key field is shown **only when this browser is
>   not remembered for the typed email** (instead of always shown); the login
>   email is prefilled for the remembered account; the `#login-invite-only`
>   admonition is **removed**; passkey login uses the prefilled email;
> - `022` localStorage contract: adds a non-secret **remembered-account hint**
>   (`buujai.rememberedAccount.v1`) alongside the v2 trusted-device marker;
>   the v2 marker format and IndexedDB key are unchanged;
> - `028` operator CLI: `list` shows pending invites, `revoke-invite` accepts an
>   email or id, `invite` replaces a pending invite, an `--email` option is
>   accepted, the invite id is labelled in output, the invite link is always
>   printed using a default base URL, and `fly.toml` provides
>   `BUUJAI_PUBLIC_URL`.
> **Revised by `045-login-passkey-and-account-ui-refinements.md`** — the topbar
> account trigger is avatar-only (no `#nav-user-email`); passkey sign-in busy
> state only spins the passkey button; recovery-code entry is behind a subtle
> `Try another way` link; public login/reset credential failures are generic.
> Related: `docs/style-guide.md`, `AGENTS.md`.

## Summary & motivation

028 shipped multi-account and invite-only onboarding; this is the follow-up
from real use:

1. **Secret Key after logout.** The login form always shows the Secret Key
   field, so it looks required on every sign-in. A browser that chose
   **Remember this device** already has the vault DEK; signing in with just
   email + password (or passkey) unlocks the vault and must not ask for the
   Secret Key. The field should appear only when the device is not remembered
   for the account being signed into.
2. **Passkey / email friction.** Passkey login needs the account email (the
   server returns per-account `allowCredentials`). After logout the email is
   empty, so passkey users have to type it again. A remembered device should
   prefill the email for password **and** passkey sign-in.
3. **Login-page invite-only note.** The note added in 028 is removed for now
   (it was at the bottom of the card; the user asked to remove it rather than
   move it).
4. **Operator CLI ergonomics.** `list` should include pending invites;
   revoking should accept the invite email (not only a numeric id); creating an
   invite for an email with a pending invite should regenerate it; output should
   label the invite id; `invite --email` should work; the invite link should
   always be printed with a sensible default base URL; the image already
   includes `package.json`, so `bun run accounts -- ...` should be the Fly
   command; `fly.toml` should set `BUUJAI_PUBLIC_URL`.
5. **Agent guideline.** If an agent is unsure about a requirement or
   implementation/UX choice, it must ask the user who requested the feature
   instead of silently picking an option (see `AGENTS.md` §Process).

## Goals

- **G1 — Remembered account hint.** Persist a non-secret `{version, email,
  vaultFingerprint}` hint in `localStorage['buujai.rememberedAccount.v1']`
  whenever the trusted-device key is saved/used; validate it against the v2
  marker; clear it whenever the trusted-device record is cleared (forget,
  mismatch, reset, failed load).
- **G2 — Conditional Secret Key UI.** On `#/login`, if the browser remembers
  the (prefilled) email, hide `#login-secret-key-group` and
  `#login-remember-device` and show `#login-remembered-note`; login unlocks
  with the device key without asking for the Secret Key. Editing the email to a
  non-remembered address (or no remembered device) shows the group/checkbox
  again. Passkey login uses the prefilled email with no typing.
- **G3 — Error/fallback.** If a remembered-device unlock fails (e.g., the
  IndexedDB key vanished, the vault changed, or the stored key is unusable), the
  device record/hint are cleared, the submitted email stays prefilled, the
  Secret Key group is visible, and the existing error/reset link is shown.
- **G4 — Remove the invite-only notice.** `#login-invite-only` and the
  `inviteOnly` view flag are removed from `#/login`; `GET /api/session`
  `setupRequired` remains unchanged (API only).
- **G5 — CLI improvements.** `list` includes pending invites; `invite` accepts
  `--email` (positional stays) and regenerates/replaces a pending invite for the
  same email; active-account emails remain refused; `revoke-invite` accepts an
  email or id; `invite` output labels the invite id; the link is always
  printed using `--base-url` → `BUUJAI_PUBLIC_URL` →
  `http://localhost:${PORT || 3000}`.
- **G6 — Deployment/docs.** `fly.toml` sets
  `BUUJAI_PUBLIC_URL = "https://buujai.fly.dev"` (adjusted if the app/domain
  differs); README/AGENTS/028/029 document the local contributor CLI
  (`bun run accounts -- invite --email ...`) and the default base URL, and do
  **not** include production Fly command steps. No Dockerfile change is
  required (the image copies `package.json` and `src/`).
- **G7 — Guidelines.** Add the "ask the requester when unsure" rule to
  `AGENTS.md` and both agent prompts.

## Non-goals

- **Email-less / discoverable passkey login.** Passkey login remains
  email-first (per-account `allowCredentials`). Prefilling the remembered email
  removes the typing for the common case; a discoverable-credential login can
  be a separate future spec.
- **Storing passwords, Secret Keys, DEKs or wrapped DEKs anywhere new.** The
  new hint stores only the normalized email + the vault fingerprint.
- **Changing the v2 trusted-device marker format, IndexedDB `'vault'` key,
  key derivation, vault envelope, record format, or server schema.** No new
  migration.
- **Auto-hiding the login form on a zero-account install, relocating the
  invite-only note to the hero, or redesigning the auth layout.**
- **Deleting invite rows.** Revoke remains a soft `revoked_at` mark (history is
  kept); "delete" in the UI sense is `revoke-invite`.
- **Adding `BUUJAI_PUBLIC_URL` to the Dockerfile** as a hard-coded public URL;
  it is deployment-specific (`fly.toml`), with the CLI fallback for local use.
- **Server/HTTP API changes.** No new routes, error codes or response shape
  changes.

## User stories & flows

### Flow A — Remembered device: logout then password login

1. The user joins or logs in and **Remember this device** is effective
   (recovery-kit modal checked, password unlock checked, or passkey unlock
   checked). The v2 trusted-device key + marker are stored as today, **and**
   `localStorage['buujai.rememberedAccount.v1']` stores
   `{"version":1,"email":"me@example.com","vaultFingerprint":"<64 hex>"}`.
2. The user logs out (`#logout-button` / idle / session expiry). Logout clears
   in-memory state only; the trusted-device key, marker and remembered-account
   hint remain (as today for the device key).
3. The login page mounts at `#/login` (`#/` redirects there). It reads the
   remembered account; if the v2 marker exists and the hint's fingerprint
   matches, it:
   - prefills `#login-email` with `me@example.com`;
   - hides `#login-secret-key-group` and `#login-remember-device` (they get
     `d-none`);
   - shows `#login-remembered-note` with text
     "Secret Key not needed on this remembered device."
4. The user types only the password and submits. `POST /api/session/login`
   authenticates; `vault.afterLogin(password, { secretKey: null, ... })` uses
   the device key (matching fingerprint) and unlocks the vault. **No Secret
   Key is requested or validated.** The app lands on `#/`/the next route.
5. On a browser with no remembered device (fresh browser, forgotten device,
   cleared storage, or different email), `#login-email` is empty,
   `#login-secret-key-group` + `#login-remember-device` are visible and
   `#login-remembered-note` is hidden — the 028 behaviour.

### Flow B — Switching account on the same browser

1. With a remembered account prefilled, the user edits `#login-email` to
   another address. As soon as the normalized input differs from the remembered
   email, the remembered note hides and `#login-secret-key-group` +
   `#login-remember-device` become visible (and any Secret Key value entered
   while hidden is cleared/ignored).
2. Logging in as the other account requires its Secret Key (unless it has no
   vault). If "Remember this device" is checked, the old device key/hint are
   cleared by the fingerprint mismatch and the new marker/key/hint are saved
   (single trusted device per browser, unchanged). If unchecked, the old record
   is cleared and no hint remains.
3. Reverting the email to the remembered account hides the group again.

### Flow C — Passkey login with a remembered email

1. After logout the remembered `#login-email` is prefilled.
2. The user clicks `#login-passkey-button` without typing. The view sends
   `api.session.passkeyOptions({ email })` with the prefilled email, completes
   the WebAuthn ceremony, verifies the challenge, and `vault.afterPasskeyLogin`
   unlocks directly from the remembered device key (no `#vault-unlock-form`).
3. If there is no remembered account/email, clicking the passkey button with an
   empty email still shows "Enter your email address first." and makes no
   fetch.

### Flow D — Remembered-device unlock failure

1. A marker/hint exists, but the device key is unusable (IndexedDB cleared,
   vault changed elsewhere, etc.). Login proceeds with the password; the vault
   unlock fails with `INVALID_SECRET_KEY`/`UNLOCK_FAILED`.
2. The existing error path logs out the server session, clears the device
   record + hint, shows "Incorrect password or Secret Key." and the reset link,
   keeps the submitted email prefilled, and shows `#login-secret-key-group` +
   `#login-remember-device` so the user can enter the Secret Key. Re-entering
   the Secret Key succeeds; checking "Remember this device" restores the
   marker/key/hint.

### Flow E — Forget / reset clears the hint

- Settings **Forget this device** clears the v2 marker, the IndexedDB key and
  the remembered-account hint. After logout, `#login-email` is empty and the
  Secret Key group is visible.
- `POST /api/vault/reset` / reset-data / account delete / forgotten-session
  (`SESSION_FORGOTTEN`) clear the hint along with the device record.
- A marker/hint fingerprint mismatch, corrupt hint JSON, missing marker or
  invalid email → the hint is removed/ignored; the Secret Key group is shown.

### Flow F — Legacy v2 marker without a hint

- A browser upgraded from before 029 has a v2 marker/key but no
  remembered-account hint. The first login after the upgrade shows the Secret
  Key field (no prefill). If the login succeeds using the device key (or
  manual secret with remember), the vault records the hint for the signed-in
  email, so subsequent logouts prefill and hide the Secret Key group.

### Flow G — Operator invites (CLI)

1. `bun run accounts -- invite --email friend@example.com` (positional
   `invite friend@example.com` also works) creates a pending invite and prints:
   ```
   Invite ID: 3
   Email: friend@example.com
   Expires: 2027-01-02T00:00:00.000Z
   Token: <raw token>
   Link: https://buujai.fly.dev/#/join?code=<token>&email=friend%40example.com
   ```
   The invite id is clearly labelled (it was already printed as "Invite N
   created..." in 028; this format makes it obvious).
2. Running `invite` again for the same email while a pending invite exists
   replaces it: the old pending invite is revoked (its token returns
   `403 INVITE_INVALID`), a new invite id/token/link are created and printed,
   and the output notes the replaced invite id.
3. An email with an **active account** is still refused (`EMAIL_IN_USE`, exit
   1). Expired/revoked invites do not block a new invite.
4. `bun run accounts -- list` prints the accounts and a pending-invites section
   showing each pending invite's id, email, created/expires and note (if any).
   `--inactive-days` filters accounts only. `list --json` returns
   `{ accounts: [...], pendingInvites: [...] }`.
5. `bun run accounts -- revoke-invite friend@example.com` revokes the pending
   invite for that email; `revoke-invite 3` still works by id. No pending invite
   → exit 1.
6. `--base-url` resolution: explicit `--base-url` → `BUUJAI_PUBLIC_URL` env →
   `http://localhost:${PORT || 3000}`. The `Link:` line is always printed. An
   invalid provided/env URL is a usage/config error (exit 2).

## Domain model & storage

### Remembered-account hint (`localStorage['buujai.rememberedAccount.v1']`)

| Field | Type | Required | Notes |
| ----- | ---- | -------- | ----- |
| `version` | number | yes | exactly `1` |
| `email` | string | yes | normalized (trimmed/lower-case) account email |
| `vaultFingerprint` | string | yes | 64-char lowercase hex, same value as `localStorage['buujai.trustedDevice.v2'].vaultFingerprint` |

- Non-secret local hint; **no** Secret Key, DEK, wrapped DEK, password or
  session token. Stored per origin like the existing marker.
- Validation (client `util/crypto.js` or equivalent): exact keys, version 1,
  email syntactically valid (same email rule as the app), fingerprint
  `^[0-9a-f]{64}$`. Invalid JSON/shape is removed.
- A hint is only honoured when the v2 marker exists, matches the hint's
  `vaultFingerprint`, and the trusted-device record is valid. Otherwise it is
  ignored and removed.
- Lifecycle:
  - **Set/update** whenever the trusted-device key is saved (join recovery-kit
    remember, password login with Secret Key + remember, passkey
    `#vault-unlock-form` with remember, legacy migration remember, password
    change rewrap when already trusted) **and** when an existing device key
    unlocks the vault (so legacy markers acquire a hint; updates the email if
    needed).
  - **Kept** on logout, idle logout, session expiry and server restart.
  - **Removed** by `Forget this device`, `clearDeviceRecord()` (marker/key
    mismatch, missing device key, corrupt/unsupported vault flows that clear
    the device record), vault reset, account delete, forgotten-session local
    cleanup, and explicit/invalid hint cleanup. It is removed by the same
    helper that clears the v2 marker so they never drift.
  - `components/device-key-store.js` remains the owner of the marker, IDB key
    and hint (e.g. `save(dekKey, fingerprint, email)`, `rememberEmail(email,
    fingerprint)`, `getRememberedEmail()`, `clear()` removing all three). The
    existing 2-arg `save()` callers/tests may remain valid (email optional)
    but the vault always passes the email. `vault` exposes
    `getRememberedAccount()`/`getRememberedEmail()` for the login view; it
    returns the email only when marker + hint match and otherwise returns
    null after removing stale data.
- The v2 marker `buujai.trustedDevice.v2` payload is unchanged
  (`{version:2, vaultFingerprint}`). IndexedDB `buujai-device`/`keys`/`vault`
  is unchanged.

### No server/schema changes

No new table, column or migration. `GET /api/session` fields are unchanged
(`setupRequired` stays, but the login UI no longer shows an invite-only note).
The `api` module surface is unchanged.

### Deployment config (`fly.toml`)

Add to `[env]`:

```toml
BUUJAI_PUBLIC_URL = "https://buujai.fly.dev"
```

It is the public app origin used by the CLI for invite links (adjust if the
app is renamed or a custom domain is used). The Dockerfile is unchanged; the
CLI fallback covers local/container use.

### CLI data shapes

- `listAccounts` returns accounts as today; add `listPendingInvites(db, {now})`
  returning pending invites `{id, email, createdAt, expiresAt, note}` (no
  tokens/hashes).
- `list --json` returns `{ accounts: Account[], pendingInvites: PendingInvite[] }`.
- `invite` result adds `replacedInviteIds` (or `replacedInviteId`) when it
  replaces a pending invite; the raw token is still returned/printed once only.
- `createInvite`/CLI base URL resolution: `--base-url` (explicit) →
  `BUUJAI_PUBLIC_URL` → `http://localhost:${PORT || 3000}`; `buildInviteLink`
  always used by the CLI.

## UI spec

### Login (`#/login`)

- Remove `#login-invite-only` from `templates/login.hbs` and the `inviteOnly`
  view flag from `views/auth.js`. No replacement on the login page. The
  zero-knowledge block in the left hero is unchanged. On a zero-account
  install the login form still renders (the operator shares the `#/join` link).
- On mount, read the remembered account (`vault.getRememberedAccount()`).
  If present:
  - render `#login-email` with `value="<remembered email>"` (or set it
    synchronously before binding);
  - hide `#login-secret-key-group` and `#login-remember-device` (`.d-none`,
    same template elements; no duplicate DOM) and show
    `#login-remembered-note` ("Secret Key not needed on this remembered
    device.") — a `.form-text`;
  - initial `secretKeyHidden = true`.
  If absent: unchanged 028 rendering (email empty, secret group + remember
  checkbox visible, remembered note absent/hidden).
- `#login-email` `input` handler: normalize the value (trim + lower-case).
  When it equals the remembered email: hide the secret group + remember
  checkbox, show the remembered note, clear any typed Secret Key value.
  Otherwise: show the group + checkbox, hide the note. No full re-render/focus
  loss.
- `submit()` for password login: if the Secret Key group is hidden, do not
  read/validate the Secret Key; pass `secretKey: null` and
  `rememberDevice: false` to `submitLogin`. If visible, keep 028 behavior
  (optional Secret Key; only passed to `vault.afterLogin` when non-empty;
  `rememberDevice` from the checkbox).
- Retain the submitted email on the login form after a failed password login
  or vault unlock (so the retry still has the email prefilled).
- Error path for `UNLOCK_FAILED` / `INVALID_SECRET_KEY` after a successful
  password login: keep the 028 logout-and-clear-session behavior, show
  "Incorrect password or Secret Key." + `#login-reset-data`, force the Secret
  Key group + remember checkbox visible (the device record/hint have been
  cleared), hide the remembered note, and keep the email filled. Re-submitting
  with the Secret Key works.
- After any successful password login where the device is trusted, sync the
  remembered email hint (legacy marker upgrade). After a successful passkey
  login + device-key unlock, same. Leave the login form and passkey behavior
  otherwise as in 028.
- Passkey button: uses the prefilled `#login-email` when present. No change to
  the "Enter your email address first." error when empty. Recovery login is
  unchanged.
- Logout, idle logout and session expiry leave the hint + marker in place; the
  next `#/login` prefills and hides the Secret Key group. `Forget this device`
  and the global session-forgotten cleanup clear both (see Flow E).

### Vault / device-store integration

- `components/vault.js`:
  - Pass the account email to every place that saves the device key; when a
    device key unlock succeeds, persist the hint for the current email
    (including legacy markers without a hint).
  - `clearDeviceRecord()` (used by forget/reset/mismatch/load failure) clears
    the hint together with the marker; expose `getRememberedAccount()` (or
    equivalent) returning `{email, vaultFingerprint}` or `null` without
    requiring a loaded vault; invalid/stale hints are removed.
  - `lock()`/logout must **not** clear the hint/marker.
  - Password-change rewrap (`saveDeviceKey` after rewrap) updates the hint's
    fingerprint along with the marker.
- `components/device-key-store.js` (and the happy-dom fake in
  `tests/browser/env.js`): store/validate the hint under
  `buujai.rememberedAccount.v1`, return it from `getRememberedEmail()`, and
  clear it in `clear()` / on marker validation failure. The fake and real
  implementations keep the same contract.
- `tests/browser/crypto-fixtures.js` / `env.js` seeded trusted devices and
  `tests/e2e/lib/seed.js` must write the remembered-email hint for the seeded
  account so browser/e2e login tests reflect a remembered browser (and tests
  for "new device" must clear it).

### Login invite-only note removal

- `views/auth.js` no longer sets `inviteOnly`; `login.hbs` has no
  `#login-invite-only`. Browser tests that asserted it must be removed/updated
  (`auth.ui.test.js`, `join.ui.test.js`); the login form/fields remain.
- `GET /api/session.setupRequired` is unchanged and still covered by API tests.

### Storage security contract

- `localStorage` allowed keys in `tests/browser/network.ui.test.js` gains
  `buujai.rememberedAccount.v1`; assert the hint has only
  `version`, `email`, `vaultFingerprint` and contains no Secret Key/DEK/
  password/token. The v2 marker shape assertions remain exact
  (`['vaultFingerprint','version']`).
- No plaintext transactions/tags/titles/CSV enter localStorage; the email hint
  is the only new local value. It is cleared with the device record.

## CLI spec

### Usage

```
invite (<email> | --email <email>) [--days N] [--note TEXT] [--base-url URL]
invites [--json]
revoke-invite (<email> | --email <email> | <id>)
list [--json] [--inactive-days N]
suspend (<email> | --email <email>)
unsuspend (<email> | --email <email>)
delete (<email> | --email <email>) --yes
help
```

- All email-taking commands accept the positional form or `--email <value>`;
  exactly one must be provided (both or neither → usage error exit 2; if both
  are given and normalize equal, accept; otherwise 2).
- `revoke-invite` treats an all-digits argument as an invite id and anything
  else as an email (normalized); `--email` forces the email path. Email path
  finds the pending invite for that email; none → exit 1. Numeric id path keeps
  028 behavior (unknown/used/expired/revoked → exit 1; idempotency not added).
- `invite`:
  - active-account email → `EMAIL_IN_USE` exit 1 (unchanged);
  - no pending invite → create;
  - pending invite(s) for the email (unused, unrevoked, `expires_at > now`) →
    revoke them and create the new invite in one transaction; return/print the
    replaced id(s) and note the replacement. Old token redemption fails
    `403 INVITE_INVALID`. Expired/revoked rows are ignored (new invite
    created). The one-active-pending-per-email behavior is preserved.
  - output includes labelled `Invite ID: <id>`, `Email:`, `Expires:`,
    `Token:` and `Link:` lines (always a `Link:`; raw token printed once).
    Replaced invites add `Replaced pending invite ID: <old-id>`.
- `list`:
  - text: an `Accounts:` section (existing account rows) and a
    `Pending invites:` section (id, email, created, expires, note);
    `No accounts.` / `No pending invites.` when empty. `--inactive-days N`
    filters the accounts only; pending invites always list all pending.
  - `--json`: `{ accounts: [...], pendingInvites: [{id,email,createdAt,expiresAt,note}] }`;
    no tokens/hashes in either form.
- `--base-url` resolution: explicit flag > `BUUJAI_PUBLIC_URL` env >
  `http://localhost:${PORT || 3000}`. Validate http/https URLs; invalid values
  exit 2. Trailing slashes trimmed. Link format unchanged:
  `<base>/#/join?code=<encoded>&email=<encoded>`.
- `help`/usage updated for the new options/sections/base-URL env; `LIST` JSON
  shape documented.
- The CLI remains the only management surface; no HTTP admin routes are added.

### Packaging & deployment

- `package.json` already has `"accounts": "bun src/server/cli/accounts.js"`;
  the Dockerfile already copies `package.json` and `src/`, so the script is
  available inside the image (`WORKDIR /app`) with no `node_modules`.
- Add `BUUJAI_PUBLIC_URL = "https://buujai.fly.dev"` to `fly.toml` `[env]`.
  Extend `tests/deployConfig.test.js` to assert fly.toml sets an `https://`
  `BUUJAI_PUBLIC_URL` (not a literal app/version universal to environments) and
  keep existing guards passing. No Dockerfile change.
- README setup command drops `--base-url http://localhost:3000` (the CLI
  fallback supplies it) and documents the local contributor CLI (`bun run
  accounts -- invite --email ...`) and the `BUUJAI_PUBLIC_URL` env. Do **not**
  include production Fly command steps (e.g. `fly ssh console ...`) in README,
  specs or AGENTS.

### Agent guideline (documentation)

- `AGENTS.md` §Process and both `.opencode/agents/*.md` prompts gain the
  "ask the requester when unsure" rule (see §Acceptance criteria). No runtime
  behavior.

## Edge cases

- **Remembered hint vs marker:** marker missing, hint invalid JSON/wrong
  version/keys, email invalid, fingerprint mismatch, or IDB key missing →
  hint removed/ignored; `#login-secret-key-group` visible, no prefill. A marker
  without a hint (legacy) behaves as "not remembered" until a successful login
  records the hint.
- **Multiple accounts on one browser:** only the last remembered account is
  hinted. Editing to another email shows the Secret Key field and hides the
  remembered note; the old device record is cleared on fingerprint mismatch.
  Logging back into the original account requires its Secret Key unless it
  re-saved a remembered device.
- **Blocked/private storage:** localStorage unavailable or quota errors are
  swallowed; login falls back to no hint, no prefill, Secret Key group visible.
- **Failed remembered unlock:** device record/hint cleared; email retained;
  Secret Key group visible; error "Incorrect password or Secret Key."; reset
  link shown.
- **Vault reset / forget device / forgotten session / account delete:** all
  device record and hint keys are removed; no stale prefill. Logout/idle
  logout/session expiry keep them.
- **Password change rewrap:** saves the new marker fingerprint and hint
  fingerprint/email together; remembered login still unlocks without the Secret
  Key.
- **Hint containing HTML/odd email:** escaped/prefilled via input value, never
  innerHTML; normalization handles case/whitespace.
- **CLI:** email vs numeric id disambiguation; replacing pending invites
  invalidates the old link; active accounts refused; expired/revoked invites
  don't block; `--email` both/neither errors; base URL invalid values/exit 2;
  `PORT` invalid/non-numeric falls back to 3000; `BUUJAI_PUBLIC_URL` trailing
  slash; `--json` shapes stable; no tokens/hashes in list/JSON; `bun run
  accounts` works without node_modules.
- **No API/schema change:** existing sessions, browsers and data unaffected;
  login API errors unchanged; `setupRequired` still returned.

## Acceptance criteria

Every criterion is objectively testable; tiers per `AGENTS.md`.

### Storage & vault integration `[unit]` / `[browser]`

- [ ] `[unit]` `crypto`/device-store exports the remembered-account storage key
      `buujai.rememberedAccount.v1` and rejects invalid hint shapes (wrong
      version/keys, bad email, non-64-hex fingerprint) while accepting
      `{version:1,email,vaultFingerprint}` (`tests/vaultCrypto.test.js`).
- [ ] `[browser]` Saving a trusted device (join/recovery-kit remember, password
      login with Secret Key + remember, passkey unlock remember) writes the
      v2 marker + hint with the same fingerprint and email; the IDB key remains
      non-extractable; the hint contains only `version`, `email`,
      `vaultFingerprint` (`tests/browser/network.ui.test.js` updated allowed
      keys + assertion; `tests/browser/vault.ui.test.js`).
- [ ] `[browser]` `Forget this device`, vault reset, account delete, forgotten
      session cleanup and marker/hint fingerprint mismatch remove both the
      marker/key and the hint; logout, idle logout and session expiry keep
      them (`tests/browser/settings.ui.test.js`, `vault.ui.test.js`,
      `idle.ui.test.js`).
- [ ] `[browser]` A legacy v2 marker without a hint does not prefill or hide the
      Secret Key field; after a successful device-key login the hint is
      recorded, and a subsequent logout prefills/hides
      (`tests/browser/auth.ui.test.js`).

### Login UI `[browser]` — `tests/browser/auth.ui.test.js` / `join.ui.test.js` / `passkeys.ui.test.js`

- [ ] `[browser]` With a remembered device + hint, `#/login` renders
      `#login-email` prefilled with the email, hides
      `#login-secret-key-group` and `#login-remember-device` (d-none/absent),
      shows `#login-remembered-note` "Secret Key not needed on this remembered
      device.", and has no `#login-invite-only`.
- [ ] `[browser]` Submitting password-only login on a remembered browser
      (no Secret Key typed; group hidden) succeeds, calls `POST
      /api/session/login`, unlocks via the device key, and lands on the app;
      the login form never errors for a missing Secret Key.
- [ ] `[browser]` With no remembered hint (fresh browser / device cleared),
      `#login-email` is empty, the Secret Key group + remember checkbox are
      visible, and the remembered note is hidden.
- [ ] `[browser]` Editing `#login-email` to a different address immediately
      shows the Secret Key group + remember checkbox and hides the remembered
      note; reverting to the remembered email hides them again and clears a
      typed Secret Key value.
- [ ] `[browser]` A failed remembered-device unlock (seeded marker without the
      fake IDB key) keeps the submitted email, clears the device record + hint,
      shows `#login-secret-key-group` and the "Incorrect password or Secret
      Key." error + `#login-reset-data`; entering the correct Secret Key then
      succeeds and re-remembering restores the hint.
- [ ] `[browser]` Remembered passkey account: after logout the email is
      prefilled; clicking `#login-passkey-button` without typing fetches
      `POST /api/session/passkey/options` with `{email}` and succeeds; clicking
      it with an empty email still shows "Enter your email address first."
      without a fetch.
- [ ] `[browser]` Fresh zero-account `#/login` renders `#login-form` with no
      `#login-invite-only`; `#/join` is unchanged and `#/setup` still redirects
      to `#/join`; login-form tests elsewhere in `auth.ui.test.js` /
      `join.ui.test.js` are updated for the conditional Secret Key field.
- [ ] `[browser]` Existing login tests pass/update: password login with
      remembered device, new-device Secret Key path, wrong Secret Key error,
      passkey unlock/create, recovery login, Settings forget/reset flows, and
      `session.clear()` does not re-show remembered state after logout.

### Operator CLI `[unit]` — `tests/accountsCli.test.js`

- [ ] `[unit]` `invite --email friend@example.com` and positional
      `invite friend@example.com` both work; both/neither or mismatched values
      exit 2; `suspend`/`unsuspend`/`delete`/`revoke-invite` accept either
      form; `delete` still requires `--yes` (exit 2).
- [ ] `[unit]` `invite` output includes labelled `Invite ID: <id>`, `Email:`,
      `Expires:`, `Token:` and `Link:` lines; the raw token appears once and is
      absent from the DB; the link is always present.
- [ ] `[unit]` `invite` for an email with a pending invite revokes the old
      pending invite and creates a new one (new id/token); the old token fails
      `POST /api/session/setup` with `403 INVITE_INVALID` and the new token
      succeeds (#link `INVITE_USED` etc. as applicable); output notes the
      replaced invite id; active-account emails still fail `EMAIL_IN_USE`.
- [ ] `[unit]` `list` shows accounts plus pending invites (and `No accounts.` /
      `No pending invites.` as appropriate); `--inactive-days N` filters only
      accounts; `list --json` equals
      `{accounts:[...], pendingInvites:[{id,email,createdAt,expiresAt,note}]}`;
      neither text nor JSON contains tokens/hashes.
- [ ] `[unit]` `revoke-invite <email>` and `--email <email>` revoke the pending
      invite by email; `<id>` still works; unknown/no-pending/used/expired cases
      exit 1; revoked invite fails redemption with `INVITE_INVALID`.
- [ ] `[unit]` Base URL resolution: explicit `--base-url` wins, then
      `BUUJAI_PUBLIC_URL`, then `http://localhost:${PORT || 3000}` (and
      `PORT=4100` yields `http://localhost:4100`); trailing slash trimmed;
      invalid URLs exit 2; `Link:` is printed in all cases.
- [ ] `[unit]` `help` lists the new flags/sections/base-URL env; the CLI works
      when invoked via the `package.json` `accounts` script (a `bun run
      accounts -- help` smoke check, not touching a real DB).
- [ ] `[unit]` `fly.toml` has `BUUJAI_PUBLIC_URL = "https://..."` in `[env]`
      and the deploy config guard (`tests/deployConfig.test.js`) passes; the
      Dockerfile remains single-stage/pinned and still copies `package.json` +
      `src` (so `bun run accounts` is available in the image).

### E2E `[e2e]` — `tests/e2e/scenarios/trusted-device-key-storage.e2e.js` (updated)

- [ ] `[e2e]` Scenario `trusted-device-key-storage` (and any login scenario
      that needs a `#login-secret-key` field) is updated for the new behavior:
      with a remembered device, after logout `#login-email` is prefilled,
      `#login-secret-key-group` is hidden, password-only login succeeds in a
      real browser; after `Forget this device`, the marker + hint are gone and
      the email is not prefilled / the Secret Key field is visible. The
      existing `auth-login` scenario keeps testing the new-device Secret Key
      path (clear the marker/hint when it wants that path).

### Agent guideline (documentation) `[unit]` / manual

- [ ] `[unit]` (documentation check) `AGENTS.md` §Process and both
      `.opencode/agents/javascript-*.md` contain the rule: if unsure about a
      requirement or implementation/UX choice, ask the user who requested the
      feature (with concrete options) before guessing; otherwise proceed from
      the spec. A `tests/` check (e.g. `tests/readme.test.js` or a small
      guidelines test) asserts the AGENTS text includes this rule if the
      project guards docs.

## Task breakdown

1. **Client storage & vault (frontend):** add `buujai.rememberedAccount.v1`
   hint + validation in `util/crypto.js` and `components/device-key-store.js`
   (real + fake), wire `components/vault.js` to save/sync/clear/expose it
   (`getRememberedAccount()`), update fixtures/env/e2e seeds to seed the hint
   for remembered devices, update storage-security tests.
2. **Login UI (frontend):** remove `#login-invite-only`/`inviteOnly`, prefill
   `#login-email`, conditional secret-key group + remember checkbox +
   `#login-remembered-note`, input toggle, email retention/error fallback,
   passkey with prefilled email, tests (`auth.ui`, `join.ui`, `passkeys.ui`,
   `vault.ui`, `settings.ui`, `network.ui`, `migration.ui` as needed).
3. **CLI (backend):** `--email` support, replace pending invites, output
   labels/replaced notice, `list` pending invites (+ `--json` shape),
   `revoke-invite <email|id>`, base URL resolution/defaults, always link,
   help; update `tests/accountsCli.test.js`.
4. **Deployment/docs:** `fly.toml` `BUUJAI_PUBLIC_URL`; `tests/deployConfig.test.js`;
   README/AGENTS/028/029 examples to local `bun run accounts -- invite --email
   ...` and default base URL, with **no production Fly command steps**. (The
   architect updates AGENTS/agent guidelines/spec; the developer does the
   code/config/docs in the repo it may edit; doc files outside its permissions
   are flagged/left to the architect.)
5. **E2E:** update `trusted-device-key-storage` and login scenarios for the
   conditional secret field/prefill; run the affected e2e ids.
6. **Verification:** targeted browser/route/CLI tests, full `bun test`, affected
   e2e scenarios (`bun run e2e -- --only=...`); no bench required (no
   benchmarked path changes) unless the user asks.

## Open questions

- Discoverable/email-less passkey login is intentionally out of scope; the
  remembered-email prefill handles the common case. A future spec can add it if
  desired.
- The invite-only note is removed for now per the user; if a zero-account
  landing state is revisited later, it needs a new UI decision.
