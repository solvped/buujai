# 010 — Zero-knowledge data encryption

> Status: implemented
> Owner: javascript-architect
> Depends on: `004-auth.md` (account login/session gate stays),
> `009-pii-redaction.md` (redaction model/engine/scrub semantics),
> `001-csv-import.md`, `002-tagging-rules.md`, `003-reporting.md`,
> `005-transaction-editing.md`, `006-ui-refresh.md`,
> `007-report-overview-refinements.md`, `008-list-pagination-and-actions.md`
> Supersedes:
> - the **server-side persistence and REST resources** of `001` (imports),
>   `002` (tags/tag-rules), `003` (reports), `005` (transactions), `009`
>   (`redaction-rules` and `update-titles`): those resources are computed in
>   the browser over decrypted records; the server keeps only an encrypted
>   record store;
> - the **vault cryptography and lock/unlock UX of `009`**: the v2
>   password-only redaction vault is replaced by a v3 two-secret device vault
>   (password + Secret Key + wrapped DEK) covering **all** app data, and the
>   separate vault locked/corrupt/import-gate screens are removed;
> - `004`'s `GET /api/session` response gains two non-secret booleans
>   (`vaultExists`, `migrationRequired`).
> Related: `docs/style-guide.md`, `AGENTS.md`.
>
> **Superseded in part by `011-account-sessions-and-auth-refinements.md`** —
> (1) auth zero-knowledge promotion: login keeps it only on the left hero with
> shield icon + the full text; all in-card/auth banners (`#login-zk-note`,
> `#setup-zk-note`) are removed and `#/setup` shows no zero-knowledge block;
> (2) recovery-kit modal: download is mandatory before `Continue` is enabled;
> wording becomes **Remember this device**; (3) Privacy page loses
> `#privacy-info-admonition` and `#device-card`; visible title/nav/route become
> **Redaction** (`#/redaction`, `#/privacy` redirects); (4) device controls
> move to `#/settings` (account menu) with a server-backed sessions list
> (browser user agents, current-browser indicator, per-row sign out, Forget
> this device with warning confirmation) and the recovery-kit download. Read
> `011` as authoritative where they differ.
>
> **Superseded in part by `022-trusted-device-key-storage.md` (and `021`)** —
> the trusted-device record is now v2: `localStorage['buujai.trustedDevice.v2']`
> stores only `{ version: 2, vaultFingerprint }`, and the DEK is persisted as a
> **non-extractable AES-GCM `CryptoKey` in IndexedDB** (`buujai-device`/`keys`)
> via `components/device-key-store.js`; the Secret Key, device key and wrapped
> DEK are never stored at rest; `buujai.trustedDevice.v1` records are migrated
> once then deleted; `getRawDekBytes`/the raw-DEK WeakMap is removed. Password
> change requires the current password plus the Secret Key (from memory when
> present; `#change-password-secret-key` only after a reload/device unlock) and
> rewraps via `crypto.rewrapVaultEnvelope`; the Settings recovery-kit card,
> download button and re-download prompt are removed (the mandatory
> setup/migration modal is the only delivery; a lost Secret Key is not
> recoverable). `021` additionally replaces
> `DELETE /api/vault` with password-confirmed `POST /api/vault/reset`, adds CSP /
> security headers and bounds `/api/migration/export` to a 15-minute fresh
> login. Read `022` as authoritative for trusted-device storage and `021` for
> server hardening.
>
> **Superseded in part by `023-passkeys.md`** — passkeys are an **opt-in** from
> Account Settings (initial password setup and password accounts are
> unchanged). For passkey accounts the server session is authenticated by
> WebAuthn and the login password is never sent to the server; the vault key
> hierarchy (`2SKD(password, Secret Key, email)` → KEK → DEK) is unchanged and
> the password is a local vault passphrase. On a remembered browser (`022`
> non-extractable DEK key only) passkey login unlocks directly; on a new browser
> the login view adds a local vault-unlock step (password + Secret Key) or
> vault-create step after passkey authentication (no separate locked state;
> corrupt/unsupported cards unchanged). Password accounts keep the old
> login/unlock flow until opt-in. Read `023` as authoritative for passkey
> login/vault flows.
>
> **Superseded in part by `040-transaction-comments.md`** — the decrypted record
> payload version advances from `1` to `2` (`records.RECORD_FORMAT_VERSION`,
> `upgrades.CURRENT_RECORD_VERSION` and `crypto.RECORD_FORMAT_VERSION` are all
> `2`); `RECORD_UPGRADES[1]` upgrades every v1 record kind to v2 and adds
> `comment: ''` to v1 transactions. `RECORD_AAD_PREFIX` stays
> `buujai-record-v1:` and the vault version stays `3`. Read `040` as
> authoritative for transaction comments and the v1 → v2 upgrade.

## Summary & motivation

Today (`009`) only the redaction-rules list is encrypted in the browser; the
server still stores transactions, titles, tags, tag rules, import metadata and
computed reports in plaintext, and still parses uploaded CSV content. This spec
makes the whole application **zero-knowledge with respect to the server**, in
the shape of 1Password's model:

- **All user data is encrypted in the browser before it leaves it.** Every
  transaction, tag, tag rule, redaction rule, transaction-tag assignment and
  import-batch record is an individually encrypted envelope in a generic
  server-side record store. The server stores ids, IVs, ciphertext and
  timestamps; it never sees titles, amounts, dates, tag names, rule patterns,
  filenames, CSV content or report figures, and it never runs tagging, import
  parsing, search, filtering or report aggregation.
- **Two-secret key derivation.** A random 128-bit **Secret Key** is generated
  on the user's device. The account password and the Secret Key together derive
  a key-encryption key (PBKDF2-SHA-256 → HKDF-SHA-256) that unwraps a random
  per-vault **Data Encryption Key (DEK)**. The DEK encrypts every record with
  AES-256-GCM. Neither the password-derived key, the Secret Key, nor the DEK is
  ever sent to the server. Knowing the account password alone does not decrypt
  the data; knowing the server database alone does not decrypt it.
- **Secret Key recovery kit + trusted device.** The Secret Key is shown once
  at vault creation as a mandatory recovery kit (copyable + downloadable). On
  the user's own device, an explicit trusted-device record in `localStorage`
  (Secret Key + random device key wrapping the DEK) keeps the app unlocked
  across page reloads while the session cookie is valid. The server never sees
  this record; it can be forgotten from the Privacy page.
- **Login is the unlock.** There is no separate vault lock/unlock state,
  locked card, unlock button, or Privacy/Import gating. Decryption happens
  during sign-in/setup (or automatically from the trusted-device record on
  reload). Account login is otherwise unchanged: the password is still sent
  over TLS to the existing argon2 login endpoint (`004`), deliberately keeping
  the auth surface simple.
- **Existing data migrates on the next successful login.** The legacy
  plaintext tables (`transactions`, `tags`, `tag_rules`, `transaction_tags`,
  `import_batches`) and the legacy v2 redaction vault are exported once to the
  browser, encrypted into the new record store, and then purged from SQLite
  (drop tables, `secure_delete = ON`, `VACUUM` + WAL truncate). Existing
  redaction rules are decrypted with the account password as before and
  preserved; no rules or transactions are lost.
- **CSV files never touch the server.** CSV parsing, structure detection,
  preview, duplicate detection, tag-rule matching and redaction all move into
  pure client modules. The import wizard sends only encrypted records after a
  local commit.

No new runtime dependency: WebCrypto (`crypto.subtle`), `localStorage`,
existing RequireJS/Handlebars/Bootstrap and pure JS only.

### Upgrade paths (mandatory)

Both the server database and the encrypted data formats are versioned so
existing installations can upgrade safely and future releases have a defined
path:

- **Server schema:** every schema change is a numbered, append-only migration
  in `src/server/db/migrations.js`, applied in order on startup inside a
  transaction and recorded in `schema_migrations`. This spec contributes
  migrations `1` (baseline), `2` (`009` PII/redaction cleanup) and `3`
  (zero-knowledge tables + legacy-pending detection). Any database created by
  an earlier Buujai release (including ones with `import_batches.raw_content`,
  legacy random-key v1 `redaction_vault`, or the v2 password-only redaction
  vault) is upgraded on startup by running the missing migrations without
  losing legacy rows; the browser then encrypts and finalizes legacy data.
- **Client data formats:** the server cannot rewrite ciphertext, so encrypted
  payloads carry versions and the browser owns forward upgrades: vault
  envelope `version` (`3` now) and record payload `v` (`1` now). On load,
  older supported payloads are transformed by an ordered pure
  `util/upgrades.js` chain, re-encrypted and saved before views mount; newer
  unsupported versions render an explicit unsupported-version error (never
  silently corrupt or delete). The one-time legacy (v2 vault + plaintext
  tables) → v3 encryption migration is the first upgrade path of this kind.

## Goals

- Encrypt every user-data record in the browser (AES-256-GCM with per-record
  random IV and AAD binding the record id) and store only opaque envelopes in
  one generic server table (`encrypted_records`).
- Implement 1Password-shaped key hierarchy: password + Secret Key → KEK
  (PBKDF2-SHA-256 650 000 iterations + HKDF-SHA-256) → wrapped random 256-bit
  DEK in a single server-side `data_vault` envelope; records are encrypted with
  the DEK.
- Generate a 128-bit Secret Key per vault in the browser; show it once in a
  mandatory recovery kit modal (copyable and downloadable); never send it to
  the server; optionally persist it (and a device-wrapped DEK) in
  `localStorage` as a trusted device so reloads with a valid session stay
  unlocked without re-entering the password.
- Remove the separate vault lock/unlock UX: delete the global/Privacy/Import
  locked and corrupt gates, `#vault-password-modal`, unlock buttons,
  `vault.autoUnlock` login hook, and "deleting the last redaction rule deletes
  the vault" semantics. Signing in (or the trusted device on reload) decrypts;
  signing out / session expiry clears memory.
- Move domain logic from the server to the browser unchanged in behaviour:
  CSV parse/detect/preview/commit, fingerprints, tag-rule engine
  (matching/reapply/simulate/merge), transaction list/search/edit/delete/tag
  semantics, reports (yearly/monthly/day/tag aggregation), and redaction
  rules + scrub. Existing DOM ids, routes, templates and `data-*` hooks stay
  stable except where explicitly removed below.
- Replace the old REST resources with three new authenticated resources:
  `/api/vault`, `/api/records` (list/put/batch/delete) and
  `/api/migration/{export,finalize}`. Keep `/api/session*` unchanged in
  behaviour (plus two flags on `GET /api/session`).
- Migrate all legacy plaintext data and the v2 redaction vault on the next
  successful login; verify the encrypted copy before dropping legacy tables;
  purge legacy bytes with `secure_delete = ON`, `VACUUM` and WAL truncate.
- Keep all behaviours covered by unit, route and happy-dom browser tests,
  updated for the new storage model, with explicit verification tiers.
- Add an explicit, ordered **upgrade-path framework** for both sides of the
  stack: numbered server-side SQLite migrations (`schema_migrations`) that
  upgrade any prior database (including pre-009/pre-010 schemas) to the new
  encrypted store without data loss, and client-side encrypted-format upgrade
  chains (vault envelope version + per-record payload version) so future
  releases can migrate decrypted data and re-encrypt it in the browser.

## Non-goals

- **Removing the account password from the server auth exchange (SRP/PAKE).**
  Login/setup still send the password over TLS to the existing argon2 endpoint.
  The password is only one of two secrets needed to decrypt data; the Secret
  Key never leaves the device.
- **Password change / Secret Key rotation / re-wrapping the DEK.** The DEK
  envelope is created once; changing the account password or rotating the
  Secret Key requires a reset (delete encrypted data + recreate). See
  §Open questions.
- **Server-side search, filtering, sorting, pagination, aggregation or tag
  matching.** The browser downloads and decrypts the full record set into
  memory and does all of it locally (single-account personal budgeting data;
  legacy max 50 000 transactions).
- **Hiding metadata from the server.** The server can still see the number of
  records, their opaque ids, ciphertext sizes, and write timestamps, plus the
  account email/password hash/session hashes. Record *kinds* and contents are
  encrypted.
- **Multi-user / per-user vaults / sharing.** Single-account install as in
  `004`; one `data_vault` row and one record set.
- **Server-side recovery of a lost password or Secret Key.** No recovery
  service; the recovery kit is the user's copy. A corrupt vault can be reset
  from the corrupt error screen. Lost Secret Key with an intact vault is
  unrecoverable except by deleting the encrypted data and starting over (see
  reset link on failed login decryption).
- **Conflict resolution / multi-tab sync.** Record-level last write wins;
  changes from another tab are not merged live.
- **Encrypting account/session metadata** (email, password hash, session token
  hash, created timestamps, CSRF origin check, cookie flags). Unchanged from
  `004`.
- **New dependencies** (no CSV parser, no crypto lib, no IndexedDB wrapper).
  WebCrypto + localStorage + existing vendored libraries only.

## User stories & flows

- As the user, I want my transactions, tags, rules, import metadata and
  reports to be unreadable on the server, so a database compromise exposes only
  ciphertext.
- As the user, I want my Secret Key generated on my device and shown once as a
  recovery kit, so that a stolen password alone is not enough to decrypt my
  data.
- As the user, I want to stay unlocked on my own browser across page reloads
  while my session is valid, without a separate vault-unlock screen.
- As a user on a new browser or after forgetting a device, I want to sign in
  with my account password and Secret Key from my recovery kit.
- As the user, I want my existing transactions, tags, rules and redaction
  rules to survive the upgrade and move into the encrypted store on my next
  login.
- As the user, I want the CSV import wizard, reports, tags, rules, transaction
  editing and redaction scrubbing to keep working exactly as before, except
  that all parsing/computation now happens locally and no CSV leaves my
  browser.
- As the user, I want to forget this device so the Secret Key and wrapped DEK
  are no longer stored in this browser.
- As a visitor on the login and setup screens, I want a clear, visible note
  explaining that Buujai uses zero-knowledge encryption (data encrypted in my
  browser with password + Secret Key), so I understand the security model
  before signing in or creating an account.

### Flow — first-run setup (account + vault + recovery kit)

1. `#/setup` submits email/password/confirm as in `004`. Client validates,
   then calls `api.session.setup({ email, password })`.
2. On success, the client calls `vault.prepareCreate(password)`:
   - calls `api.session.verify({ password })` (catches a mistyped password
     before creating a vault);
   - generates a 128-bit **Secret Key** (16 random bytes → 32 lowercase hex);
   - generates a 16-byte KDF salt, a random 256-bit DEK, a 12-byte wrap IV;
   - derives the KEK from password + Secret Key + salt and wraps the DEK
     (§Key hierarchy), producing envelope E;
   - caches `{ secretKey, dekKey, envelope }` in JS memory only (no server
     write yet).
3. Client opens the mandatory **recovery kit modal** `#recovery-kit-modal`
   (see §UI spec) showing the formatted Secret Key, with
   `#recovery-kit-remember` checked by default and a download button.
4. On `#recovery-kit-confirm` (`Continue`):
   - `vault.commitCreate({ rememberDevice })` calls `api.vault.save(E)`;
   - if `rememberDevice`, writes the trusted-device record
     `buujai.trustedDevice.v1` to `localStorage` (§Trusted device);
   - store is initialised empty (no records) and state becomes `ready`;
   - modal closes and the app navigates to `#/` (which resolves to
     `#/reports/<year>`).
   - On API failure, `#recovery-kit-error` shows the error, the modal stays
     open and the user can retry `Continue`.
5. The recovery kit modal cannot be dismissed by backdrop, Escape, X or a
   Cancel button. `Continue` is always enabled (the key is visible and
   downloadable; the user chooses whether to remember the device).

### Flow — login (decrypt during sign-in)

1. The client resolves the session as in `004`. On `#/login`, the view also
   reads `session.vaultExists`, `session.migrationRequired` and checks whether
   a valid trusted-device record exists.
2. If `vaultExists` and there is **no** trusted-device record, the login form
   shows `#login-secret-key-group` (`#login-secret-key`, required) and
   `#login-remember-device` (checkbox, label `Keep me unlocked on this
   device`, default checked). Otherwise the Secret Key field is hidden.
   If `migrationRequired` and no v3 vault exists yet, the Secret Key field is
   hidden (there is no Secret Key until migration creates one).
3. On submit: client validates email/password as in `004`, calls
   `api.session.login({ email, password })`.
4. On login success, the client calls
   `vault.afterLogin(password, { secretKey, rememberDevice, email })`:
   - **A v3 vault exists** (normal case): obtain the deps-free Secret Key from
     the trusted-device record (if valid) or the input field; derive the KEK
     from password + Secret Key and unwrap the DEK; load and decrypt all
     records into the store; set ready. If `rememberDevice` was checked with a
     manually entered Secret Key, write the trusted-device record. Navigate to
     `next` / `#/` as in `004`.
   - **No vault and `migrationRequired === false`** (e.g. after a reset or an
     interrupted clear): same as first-run vault creation — prepare keys, open
     the recovery kit modal, commit on Continue, then navigate.
   - **`migrationRequired === true`**: run the migration flow below; after
     the recovery kit modal is confirmed, commit the migration and navigate.
5. If the vault/record decryption fails (`UNLOCK_FAILED`, e.g. wrong Secret
   Key): keep the server session from step 3 (the password was correct), show
   `Incorrect password or Secret Key.` in `#auth-error`, clear the password and
   Secret Key inputs and stay on `#/login` (no data is rendered). A secondary
   link `#login-reset-data` (`Lost your Secret Key? Delete encrypted data`)
   opens `#vault-reset-modal`; confirming calls `vault.reset()` (deletes vault
   + all records, removes the trusted-device record, logs the session out) and
   returns to `#/login` with notice `Encrypted data was deleted. Sign in to
   create a new vault.` (see §Edge cases).
6. If `vault`/records are structurally corrupt (see §Corrupt state), the client
   navigates to the corrupt error screen instead of a data view.

### Flow — reload with a valid session (trusted device stays unlocked)

1. App boot runs the `004` session guard. If `authenticated === true`:
2. Router calls `vault.ensureReady()`:
   - `api.vault.get()` returns metadata.
   - If `migrationRequired === true` → migration needs the password: call
     `api.session.logout()`, clear client session, redirect to
     `#/login?next=<current>` with `#auth-notice` `Sign in to encrypt your
     existing data.` (after login the migration flow runs).
   - If `vaultExists === false` → call `api.session.logout()`, redirect to
     `#/login?next=<current>` (after login the create-vault flow runs).
   - If a v3 vault exists and a valid trusted-device record is present and its
     `vaultFingerprint` matches the current vault envelope: decrypt the
     wrapped DEK with the stored device key, load/decrypt all records, set
     ready — **no login screen, no password prompt, no unlock button** — and
     render the requested route.
   - If a v3 vault exists but no valid trusted-device record exists (or its
     fingerprint does not match): remove a mismatching trusted-device record,
     call `api.session.logout()`, clear session, redirect to
     `#/login?next=<current>` with `#auth-notice` `Sign in to unlock your data
     on this device.` The login view shows `#login-secret-key` because
     `vaultExists` is true and no trusted-device record exists.
   - If the vault envelope is unsupported/corrupt or any record fails
     decryption/validation → render the corrupt error screen
     (`#vault-corrupt-card`, reset only).
3. There is no separate locked state, locked card, unlock modal, or gated
   Privacy/Import screen anywhere in the app.

### Flow — migration from legacy plaintext data and the v2 vault

Triggered on the next successful login (or setup? no — migration only for an
existing account) when `GET /api/vault` reports `migrationRequired: true`.
Migration needs the account password, so it runs from the login handler (the
password just typed) or, for an interrupted migration with a v3 vault already
created, from the normal vault unlock path after login.

1. Client calls `GET /api/migration/export`. Response contains the legacy
   snapshot: `redactionVault` (legacy v2 envelope or `null`), `transactions`
   (with embedded `tags` assignments), `tags`, `tagRules`, `importBatches`.
   If a row-level `raw_content` column still exists the server has already
   cleared/enforced it per `009`.
2. If `redactionVault` is present:
   - derive the legacy v2 key (`PBKDF2-SHA-256(password, salt, iterations)` +
     AES-256-GCM, exactly `009`), decrypt `{ version: 2, rules }` and validate
     every rule with `util/redaction.js`;
   - if decryption/validation fails even though `session/verify` passed, skip
     the legacy rules, keep a `legacyRulesSkipped` warning flag, and continue
     (do not fail the whole migration);
   - otherwise keep the ordered rule list for encrypted `redaction_rule`
     records.
3. Map every legacy row into a v3 record payload (see §Domain model —
   migration mapping) with new client-generated record ids and remapped
   references (`tagId`, `importBatchId`, transaction tag ids). Validate all
   mapped records with the record codecs before proceeding.
4. Call `vault.prepareMigration(password, export)`:
   - generate a fresh Secret Key, salt, DEK, wrap IV and v3 envelope exactly
     as in first-run setup;
   - encrypt every migrated record in memory with the new DEK (fresh IV per
     record, AAD = record id);
   - cache everything in JS memory; no server write yet.
5. Open the mandatory `#recovery-kit-modal` (as in setup). On `Continue`:
   - `vault.commitMigration({ rememberDevice })`:
     1. write all encrypted records with `POST /api/records/batch` in chunks
        of ≤ 200 puts (remember written ids); on any error, delete the written
        ids via batch deletes and abort;
     2. `PUT /api/vault` with the v3 envelope;
     3. if remembered, save the trusted-device record;
     4. `POST /api/migration/finalize` (server verifies a v3 vault exists,
        drops the legacy tables, vacates/checkpoints);
     5. load the record store from the server (verify count/decrypt), mark
        ready.
   - If any step fails before finalize: delete written records if any, call
     `api.vault.reset()` (deletes vault+records, leaves legacy tables
     intact), discard the pending key, log out the server session, and show
     `Migration failed: <message>` in `#auth-error` (user can sign in again to
     retry; legacy data is still intact).
   - After success, close the modal and navigate to `next` / `#/`; if
     `legacyRulesSkipped`, show a toast `Legacy redaction rules could not be
     decrypted and were skipped.`
6. **Interrupted-migration resume:** if `GET /api/vault` reports
   `exists: true` (v3) and `migrationRequired: true` (e.g. crash after vault
   PUT, before finalize):
   - login view shows `#login-secret-key` only if no trusted-device record is
     valid (ordering below saves the trusted-device record before finalize);
   - `vault.afterLogin` unlocks the v3 vault normally, loads/verifies all
     records; if successful and `migrationRequired` is still true, call
     `api.migration.finalize()` (legacy export is not re-migrated) and mark
     migration done;
   - if the v3 vault cannot be unlocked/validated, reset the partial v3 vault
     + records (`vault.reset()`) and restart migration from the legacy export
     in the same login (password is known) or ask the user to retry.
7. Fresh databases (no legacy rows, no legacy redaction vault) report
   `migrationRequired: false`; `GET /api/migration/export` returns
   `409 MIGRATION_NOT_REQUIRED`.

### Flow — logout / session expiry

1. Logout (`#logout-button`) and any `401 UNAUTHENTICATED` handler clear the
   in-memory DEK, Secret Key, decrypted store and any pending recovery kit /
   migration data (`vault.lock()` + `store.clear()`), then follow the `004`
   navigation (`#/login` / expiry notice). The trusted-device record in
   `localStorage` is **kept** (the next login on this device only needs the
   password; decryption works from the device key); the user can remove it
   explicitly from Privacy (`Forget this device`).
2. On `#/login` after logout, no decrypted data or records are in the DOM.

### Flow — Privacy page (redaction rules + device controls)

1. `#/privacy` always renders the page stack (`#privacy-view.app-content`
   with `#privacy-alert` first), the info admonition and the Redaction rules
   card — there is no locked/corrupt/setup state on this page.
2. Rule CRUD/reorder/delete/pagination behaves as in `009` against the local
   encrypted store; patterns are always plaintext while the app is unlocked;
   `#new-redaction-rule` opens the rule form directly (no password modal).
   Deleting the last rule deletes only its record(s); the vault and store
   remain.
3. `#scrub-existing-button` is enabled when at least one redaction rule exists:
   it reads decrypted transactions from the local store, computes redacted
   titles in the browser, opens `#scrub-preview-modal` (same ids/content as
   `009`), and on confirm re-encrypts/saves only the changed transaction
   records via `POST /api/records/batch` (chunks ≤ 200) and toasts
   `N transaction title(s) redacted`. No plaintext title or pattern is ever
   sent to the server.
4. The new **This device** card (`#device-card`) shows the trusted-device
   status (`#device-status`), `#download-recovery-kit-button` (downloads the
   recovery kit for the in-memory Secret Key) and `#forget-device-button`
   (enabled only when a trusted-device record exists; removes it from
   `localStorage`, updates status, toasts `This device was forgotten`).
5. `#reset-vault-button` / global reset does not live on Privacy; reset exists
   only on the corrupt error screen and via `#login-reset-data`.

## Key hierarchy & cryptography

All cryptography is client-side in `src/client/js/util/crypto.js` using
WebCrypto. The design follows the **1Password Security Design white paper**
(2SKD, key hierarchy, per-item AES-256-GCM) with two explicit adaptations for
Buujai: (a) the non-secret account identifier is the normalised account email
(no separate random account ID), and (b) account sign-in remains Buujai's
existing password-over-TLS argon2 endpoint — so the server still holds a
password verifier (see §Threat model for what that does and does not weaken).
Key hierarchy: **password + Secret Key → 2SKD Account Unlock Key (KEK)** →
wraps a random **256-bit vault DEK** (vault-key analog) → encrypts each
**item/record** as its own AES-256-GCM envelope (only id/IV/ciphertext/timestamps
are plaintext server-side). Constants:

| Constant | Value |
| -------- | ----- |
| `VAULT_VERSION` | `3` |
| `KDF = '2SKD-PBKDF2-SHA-256+HKDF-SHA-256'` | exact string stored/validated |
| `ALG = 'AES-GCM'` | exact string |
| `PBKDF2_ITERATIONS` | `650000` (server accepts 100 000–2 000 000; matches current 1Password white paper) |
| `SALT_BYTES` | `16` (random stored salt / `p2s` analog) |
| `SECRET_KEY_BYTES` | `16` (128-bit Secret Key) |
| `DEK_BYTES` / `KEY_BYTES` | `32` (AES-256 DEK and device key) |
| `IV_BYTES` | `12` |
| `ACCOUNT_SALT_INFO` | UTF-8 `buujai-pbes2g-salt-v3` (HKDF info for password salt) |
| `SECRET_KEY_INFO` | UTF-8 `buujai-secret-key-v3` (HKDF info for Secret Key) |
| `DEK_WRAP_AAD` | UTF-8 `buujai-vault-dek-v3` |
| `DEVICE_WRAP_AAD` | UTF-8 `buujai-device-dek-v1` |
| `RECORD_AAD_PREFIX` | UTF-8 `buujai-record-v1:` (concatenated with record id) |
| `RECORD_FORMAT_VERSION` | `1` (inside payload `v`) |
| `TRUSTED_DEVICE_STORAGE_KEY` | `buujai.trustedDevice.v1` |
| `LEGACY_KEY_STORAGE_KEY` | `buujai.redaction.key.v1` (removed on load; never read) |

`normalizeAccountEmail(email)` = `trim().toLowerCase()` (same normalisation as
`004`). It is a **non-secret** input to key derivation and must be the account
email from the login/session (available on every create/login/migrate path).

### Secret Key format

- Generated as 16 random bytes via `crypto.getRandomValues`, encoded as 32
  lowercase hex characters. Canonical stored/compared form: `^[0-9a-f]{32}$`.
- Displayed/entered as `XXXXXXXX-XXXXXXXX-XXXXXXXX-XXXXXXXX` (4 groups of 8
  hex chars; 35 chars with hyphens).
- `normalizeSecretKey(input)`: cast to string, strip whitespace and hyphens,
  lowercase; valid iff `/^[0-9a-f]{32}$/`. Invalid input is rejected client-side
  with `Secret Key must be 32 hexadecimal characters.` (no API call).
- Never logged, never placed in any API request body, URL, toast error detail
  or DOM attribute other than the recovery-kit secret display (`#recovery-kit-secret`).

### Password + Secret Key → KEK (2SKD)

`deriveKek(password, email, saltBase64, iterations, secretKeyCanonical)`
implements 1Password's two-secret key derivation shape (salt entanglement,
PBKDF2 password stretch, HKDF Secret Key stream, XOR combine):

1. `emailBytes = UTF8(normalizeAccountEmail(email))`;
   `storedSalt = base64ToBytes(saltBase64)` (16 bytes).
2. **Entangled PBKDF2 salt** (white paper §5.1 / §8.2):
   `pbkdf2Salt = HKDF-SHA-256(ikm = storedSalt, salt = emailBytes, info =
   ACCOUNT_SALT_INFO, length = 32)` — using `importKey('raw', storedSalt,
   'HKDF', false, ['deriveBits'])` + `deriveBits`.
3. **Password key:** `passwordKey = PBKDF2-HMAC-SHA-256(UTF8(password),
   pbkdf2Salt, iterations, 32 bytes)` via `deriveBits` on an imported PBKDF2
   key (`hash: 'SHA-256'`, `salt: pbkdf2Salt`, `iterations`). The password is
   **not** trimmed (matches `004`).
4. **Secret Key key stream:** `secretKeyMaterial = HKDF-SHA-256(ikm =
   secretKeyBytes(16), salt = emailBytes, info = SECRET_KEY_INFO, length = 32)`
   — the raw Secret Key is the HKDF entropy source; the account email is the
   HKDF salt (the white paper uses the non-secret account ID there).
5. **Combine:** `kekBytes = passwordKey XOR secretKeyMaterial` (byte-wise XOR,
   32 bytes) — the Account Unlock Key analog.
6. `kek = importKey('raw', kekBytes, { name:'AES-GCM' }, false, ['encrypt','decrypt'])`
   — a non-extractable AES-256-GCM `CryptoKey`.

Both secrets and the account email are required: a different password,
email or Secret Key yields a different 32-byte output (with overwhelming
probability) that fails AES-GCM decryption of the wrapped DEK. Stored KDF
parameters (`salt`, `iterations`, `kdf`) are non-secret and unauthenticated
(like 1Password); tampering can cause decryption failure but cannot reveal
the key or plaintext. Existing v2 vaults are migrated separately (see
§Flow — migration), so `deriveKek` never needs to support v2.

### DEK wrap / unwrap (server vault envelope)

- At vault creation: `dekBytes = getRandomValues(32)`; generate a fresh 12-byte
  IV; `wrapped = AES-GCM-encrypt(kek, iv, dekBytes, additionalData =
  DEK_WRAP_AAD)` (ciphertext is 48 bytes: 32 + 16-byte tag). The envelope saved
  with `PUT /api/vault`:
  ```json
  {
    "version": 3,
    "alg": "AES-GCM",
    "kdf": "2SKD-PBKDF2-SHA-256+HKDF-SHA-256",
    "iterations": 650000,
    "salt": "base64(16 bytes)",
    "iv": "base64(12 bytes)",
    "ciphertext": "base64(48 bytes)"
  }
  ```
- `dekKey = importKey('raw', dekBytes, { name:'AES-GCM' }, false, ['encrypt','decrypt'])`
  cached in JS memory only; the raw `dekBytes` copy is discarded (best effort
  zero) after wrapping/import. Every save of the vault row reuses the same
  `salt`/`ciphertext` (no rewrap endpoint).
- Unlock: derive KEK, `decrypt(kek, iv, ciphertext, AAD=DEK_WRAP_AAD)`; any
  failure maps to `UNLOCK_FAILED` / `Incorrect password or Secret Key.`.

### Record encryption

- Record ids: 32 lowercase hex chars from 16 random bytes
  (`generateRecordId()`); server validates `^[0-9a-f]{32}$`.
- Plaintext JSON: `{ "v": 1, "kind": "<kind>", ...fields }` (UTF-8).
- `encryptRecord(id, payload, dekKey)`: fresh 12-byte IV, AES-256-GCM with
  `additionalData = UTF8("buujai-record-v1:" + id)`; returns
  `{ iv: base64, ciphertext: base64 }`.
- `decryptRecord(id, envelope, dekKey)`: same AAD; returns parsed JSON.
  Wrong id / swapped / modified ciphertext fails authentication; JSON parse or
  codec validation failure is `DATA_CORRUPT`.
- Stored/requests never contain `kind` or payload fields in plaintext.

### SHA-256 fingerprint (duplicate detection)

Client `sha256Hex(utf8String)` via `crypto.subtle.digest('SHA-256', bytes)`
lowercase hex. Transaction fingerprint formula identical to `001`:
`` `${occurredOn}\0${normalizeTitle(title)}\0${amountMinor}\0${currency}` ``
where `normalizeTitle` is NFC + trim + lowercase + collapse whitespace. Stored
inside the encrypted transaction payload (never sent as an index). Import
fingerprint computation is async.

### Trusted device (`localStorage`)

- Storage key `buujai.trustedDevice.v1`, value JSON:
  ```json
  {
    "version": 1,
    "secretKey": "<32 lowercase hex>",
    "deviceKey": "base64(32 random bytes)",
    "iv": "base64(12 bytes)",
    "wrappedDek": "base64(48 bytes)",
    "vaultFingerprint": "<64 lowercase hex>"
  }
  ```
- `vaultFingerprint = sha256Hex(`${envelope.salt}\n${envelope.iv}\n${envelope.ciphertext}`)`
  of the current v3 envelope; computed/compared (async) whenever saving/using
  the record.
- `wrappedDek = AES-GCM-encrypt(importKey(deviceKey), iv, dekBytes, AAD =
  DEVICE_WRAP_AAD)`; `deviceKey` itself is stored raw in the same record.
- Written only when the user opts in (`#recovery-kit-remember` checked on
  create/migration, or `#login-remember-device` checked when entering a Secret
  Key on login). Read defensively: missing/malformed/wrong-version records are
  deleted and treated as absent; storage exceptions (unavailable/quota) never
  crash the app (fall back to session-only).
- On reliable read, the device key unwraps the DEK **without the password**
  (but only after the app has a valid authenticated session from
  `GET /api/session`). If the envelope fingerprint does not match (vault reset
  or replaced), delete the record and require login.
- `forgetDevice()` removes the item. Logout keeps it; reset/vault replacement
  removes it. Contains no password, no plaintext data, no CSV, no record
  content.

### Threat model (explicit)

- **Server/DB compromise alone**: attacker gets account email, argon2 password
  hash, session hashes, vault envelope (salt, iterations, wrapped DEK), record
  ids/IVs/ciphertext/timestamps and record counts. Without password + Secret
  Key (or a stolen trusted-device record) they cannot decrypt anything.
- **Deviation from 1Password's "nothing crackable is stored"**: because
  Buujai keeps the `004` password login (user decision), the server still
  stores an argon2 password verifier and receives the password over TLS. An
  attacker with server data can therefore attempt offline password guessing;
  the white paper's SRP-based verifier protection is not achieved here. This
  does **not** decrypt the data: 2SKD still requires the Secret Key (which the
  server never sees) and the wrapped DEK is AES-GCM authenticated. A strong
  account password remains important; moving login to SRP/PAKE with a 2SKD
  verifier is a documented follow-up.
- **Account password compromise alone** (including observing the password
  during login): without the Secret Key (or a trusted-device record) the data
  cannot be decrypted; changing/guessing the password alone is insufficient.
- **Trusted-device compromise**: `localStorage` holds the Secret Key and the
  device-wrapped DEK; an attacker with both this browser profile's
  `localStorage` and access to the ciphertext (e.g. server DB dump) can decrypt
  without the password. This is the explicit trade-off for staying unlocked
  across reloads; users can untick "Keep me unlocked on this device" or press
  "Forget this device". The account password is never stored in the browser.
- **Memory / XSS**: while unlocked, plaintext data, DEK and Secret Key exist in
  JS memory; malicious injected script or browser extensions are outside the
  threat model (no CSP change in this spec).
- **Metadata leakage**: record count, record id random values, ciphertext
  sizes and modification timestamps are visible to the server. No titles,
  dates, amounts, tag/rule names, patterns, filenames, email subjects,
  categories or report values are.
- **Malicious/compromised server (integrity limits)**: AES-GCM AAD binds each
  ciphertext to its record id, so the server cannot move/replay one record's
  ciphertext under another id (decryption fails). It can still **delete**
  records, **replay an older valid ciphertext for the same id** (rollback) or
  drop records without detection, and it can serve tampered/unauthenticated
  KDF params (causing unlock failure). Whole-dataset integrity (signed
  manifest/Merkle root, rollback counters) is out of scope, matching the
  1Password white paper's acknowledged item-dropping/duplication limitation.

## Domain model

### Server schema migration framework

Replace the ad-hoc `migrate(db)` / `openDatabase()` startup workarounds with
an ordered migration runner in `src/server/db/migrations.js`:

- Table `schema_migrations`:
  | Field | Type | Required | Notes |
  | ----- | ---- | -------- | ----- |
  | `version` | integer PK | yes | ascending migration number; never reused |
  | `name` | text | yes | short identifier, e.g. `baseline`, `pii-redaction`, `zero-knowledge-store` |
  | `applied_at` | text | yes | ISO-8601 UTC |
- `MIGRATIONS` is an append-only array of `{ version, name, up(db) }`
  ordered by version, starting at `1`. `runMigrations(db)`:
  1. `CREATE TABLE IF NOT EXISTS schema_migrations (...)`.
  2. Reads applied versions; for each pending migration in ascending order,
     runs `up(db)` inside `db.transaction(...)` and inserts its
     `schema_migrations` row in the same transaction. On error the
     transaction rolls back, the startup fails with a clear
     `MIGRATION_FAILED` log (no half-migrated schema is used), and a restart
     retries the same migration.
  3. Migrations must be idempotent where they touch pre-existing schemas and
     **must never be edited after release**; a fix is a new higher-numbered
     migration. Migration `up` functions must not rely on the application
     services (raw SQL only).
  4. Connection pragmas (`PRAGMA secure_delete = ON`, `PRAGMA foreign_keys =
     ON`) are set on every open before migrations. `VACUUM` /
     `PRAGMA wal_checkpoint(TRUNCATE)` post-steps run outside transactions
     after the migration result requires them.
- Migrations in this spec:
  - **`1 — baseline`**: create the legacy tables idempotently (`import_batches`
    including nullable `raw_content`, `transactions`, `tags`, `tag_rules`,
    `transaction_tags`, `users`, `sessions`, `redaction_vault`) and their
    indexes, matching the pre-009/009 schema. On an already-populated
    database this is a no-op (`IF NOT EXISTS`); on a fresh database these
    tables are created and then removed by migration `3` (they are empty).
  - **`2 — pii-redaction`**: apply `009`'s cleanup idempotently — clear/drop
    legacy `import_batches.raw_content` (mark `staged`/`failed` rows
    `discarded`), drop/recreate a legacy random-key/pre-v2 `redaction_vault`
    (old shape/version ≠ 2), keep v2 rows. Post-step: `VACUUM` when
    `raw_content` was present.
  - **`3 — zero-knowledge-store`**: create `app_meta`, `data_vault`,
    `encrypted_records`; set `data_migration = 'pending'` if any legacy table
    has rows or a legacy v2 `redaction_vault` row exists, otherwise set
    `'done'` and `DROP TABLE IF EXISTS` the legacy tables; remove staged-batch
    GC and other legacy startup steps.
- `schema_migrations` records upgrade history; future server changes append
  migration `4`, `5`, … and upgrade runs automatically on next startup.
- **Upgrade matrix to verify:**
  1. Fresh empty DB → migrations 1–3 applied, no legacy tables, migration done.
  2. Pre-009 DB (legacy tables + `raw_content` + v1 random-key vault) →
     migrations 1–2 clean raw content/reset old vault, migration 3 marks
     pending only if remaining legacy data; no legacy plaintext lost before
     browser encryption.
  3. Current `009` DB (v2 redaction vault + plaintext transactions/tags/
     rules/import batches, no `raw_content`) → migration 3 marks pending,
     leaves tables intact; browser migration + finalize completes.
  4. Already-upgraded DB → no migrations re-run, `schema_migrations` unchanged.
  5. Database with unknown/newer migration version than the app → startup
     refuses to run with a clear error instead of corrupting data.

### Server database

Auth tables (`users`, `sessions`) are unchanged from `004`. Remove all legacy
plaintext tables after migration (`transactions`, `tags`, `tag_rules`,
`transaction_tags`, `import_batches`, `redaction_vault`). New tables:

#### `app_meta`

| Field | Type | Required | Notes |
| ----- | ---- | -------- | ----- |
| `key` | text PK | yes | only `data_migration` currently |
| `value` | text | yes | `'pending'` \| `'done'` |

`data_migration` is `'pending'` when legacy tables contain rows or a legacy
`redaction_vault` row exists; otherwise `'done'`.

#### `data_vault`

Exactly one row (`CHECK (id = 1)`):

| Field | Type | Required | Notes |
| ----- | ---- | -------- | ----- |
| `id` | integer PK | yes | must be `1` |
| `version` | integer | yes | only `3` accepted by the API |
| `alg` | text | yes | only `AES-GCM` |
| `kdf` | text | yes | only `2SKD-PBKDF2-SHA-256+HKDF-SHA-256` |
| `iterations` | integer | yes | 100 000–2 000 000 (client uses 650 000) |
| `salt` | text | yes | base64 16-byte PBKDF2 salt (24 chars) |
| `iv` | text | yes | base64 12-byte wrap IV (16 chars) |
| `ciphertext` | text | yes | base64 48-byte wrapped DEK (64 chars) |
| `created_at` | text | yes | ISO-8601 UTC |
| `updated_at` | text | yes | ISO-8601 UTC |

Server treats `salt`/`iv`/`ciphertext` as opaque; never derives/decrypts.

#### `encrypted_records`

| Field | Type | Required | Notes |
| ----- | ---- | -------- | ----- |
| `id` | text PK | yes | `^[0-9a-f]{32}$` (client-generated) |
| `iv` | text | yes | base64 12 bytes (16 chars) |
| `ciphertext` | text | yes | canonical base64, non-empty, ≤ 1 048 576 chars |
| `updated_at` | text | yes | ISO-8601 UTC server clock |

No `kind`/plaintext columns, no secondary indexes.

**Startup migration:** handled by the versioned migration runner above
(`src/server/db/migrations.js`). Migration `1` creates any missing baseline
tables, `2` performs the `009` `raw_content`/legacy-v1-vault cleanup, and `3`
creates `app_meta`, `data_vault`, `encrypted_records` and sets
`data_migration`:
- if any legacy table (`transactions`, `tags`, `tag_rules`,
  `transaction_tags`, `import_batches`, `redaction_vault`) contains at least
  one row → `pending`, legacy tables left intact (data must not be lost before
  the browser encrypts it);
- otherwise → `done` and `DROP TABLE IF EXISTS` the legacy tables.

Remove `runGc`/staged-batch GC, `resetLegacyRedactionVault` and
`cleanupLegacyRawContent` ad-hoc calls from `openDatabase()` once their logic
lives in migrations `2`/`3`. Never create empty legacy tables for fresh
databases (migration `3` drops the empty baseline tables it created).

### Encrypted record payloads (`v = 1`)

All fields below live **inside** the ciphertext JSON; the record id is the
envelope id and is also bound via AAD. Validation runs on save and on load;
any violation makes the payload corrupt (load) or rejects the mutation with a
normalized `{ code, message }` shown in a toast/modal (save).

| Kind | Fields (required unless marked `?`) | Validation highlights |
| ---- | ----------------------------------- | --------------------- |
| `tag` | `name` (string), `color` (string), `createdAt` (ISO) | name trimmed 1–64, unique case-insensitively among tags; color `#RRGGBB` (default `#6c757d`) |
| `tag_rule` | `tagId`, `match`, `pattern`, `flags` (`string\|null`), `caseSensitive` (bool), `priority` (int), `enabled` (bool), `createdAt`, `updatedAt` | `match` ∈ `regex`,`contains`,`starts_with`,`ends_with`,`equals`; `tagId` must reference an existing tag; same regex/flag validation as `002` |
| `transaction` | `occurredOn`, `title`, `amountMinor`, `currency`, `fingerprint`, `source`, `importBatchId?` (`string\|null`), `sourceRow?` (int|null), `tags` (array), `createdAt` | occurredOn real ISO date; title trimmed 1–512; amountMinor safe int; currency 3-letter uppercase; fingerprint 64 hex; `source` ∈ `csv`,`manual`; each `tags[i] = { tagId, source: 'rule'\|'manual', createdAt }` unique tagId referencing an existing tag; `importBatchId` references an existing import batch or null |
| `redaction_rule` | `match`, `pattern`, `caseSensitive`, `flags` (`string\|null`), `replacement`, `position` (int), `createdAt`, `updatedAt` | validated with `util/redaction.validateRule` (with the record id as rule id); `position` ≥ 0 unique; order = `position ASC, id ASC` |
| `import_batch` | `filename`, `byteSize`, `encoding`, `status`, `rowCount`, `importedCount`, `duplicateCount`, `errorCount`, `options`, `warnings`, `createdAt`, `committedAt?` | filename 1–255; byteSize/counts ints ≥ 0; status ∈ `committed`,`discarded`; options/warnings JSON objects/arrays |

The client cache exposes records keyed by id with their `kind`; all
relationships use record ids (strings). Cross-record validation runs after
loading the full set (tags/rules/transactions/batches) before mounting views;
invalid references/cross-record constraints are `DATA_CORRUPT`.

Mutation rules (same semantics as the superseded server specs):
- Tags: unique case-insensitive name; update never re-applies rules; delete
  with rules requires `force` (otherwise `TAG_IN_USE` with rule ids); merge
  source→target moves/collapses assignments (manual beats rule), repoints
  rules, drops exact duplicate rules, deletes source, then reapplies rules
  (`002`).
- Tag rules: create/update/delete/reorder trigger re-application to all
  transactions by default with `dryRun` preview semantics (`002`); simulate
  never writes; ordering is `priority ASC, id ASC` and reorder assigns
  `(index+1)*100` priorities.
- Transactions: edit `occurredOn`/`title`/`amountMinor`, recompute fingerprint
  (async SHA-256), re-evaluate rule tags preserving manual tags (`005`);
  delete removes its tag assignments (embedded) and leaves tags/batches; bulk
  delete ignores missing ids; manual `setTags` replaces manual assignments and
  leaves rule-sourced assignments intact (`005`).
- Reports: exact `003`/`007` output shapes and math over the decrypted set
  (integer minor units; expense = negative amounts, income = positive, net =
  sum; per-tag totals additive and may exceed totals; untagged; zero-filled
  months 1–12 and days of month; filters `tags`/`untagged` OR semantics;
  sorting `occurredOn DESC` then `createdAt DESC` then id `DESC`).
- Redaction rules: sequential application order (`position`), `word`/`contains`/
  `starts_with`/`ends_with`/`equals`/`regex` matching and literal replacement
  exactly as `009`; scrub reads local transactions, previews diff, saves
  changed transactions.
- Import: all `001` parsing/validation/duplicate/tag rules/fingerprint/result
  semantics locally; no server staging or batch GC.

### Legacy migration mapping

`GET /api/migration/export` returns the legacy snapshot (plaintext, only while
`data_migration = 'pending'`):

```json
{
  "data": {
    "required": true,
    "redactionVault": {
      "version": 2, "alg": "AES-GCM", "kdf": "PBKDF2-SHA-256", "iterations": 600000,
      "salt": "…", "iv": "…", "ciphertext": "…"
    },
    "transactions": [
      { "id": 5, "occurredOn": "2026-03-01", "title": "…", "amountMinor": -1200,
        "currency": "EUR", "fingerprint": "…", "source": "csv",
        "importBatchId": 2, "sourceRow": 14, "createdAt": "…",
        "tags": [{ "tagId": 1, "source": "rule", "createdAt": "…" }] }
    ],
    "tags": [{ "id": 1, "name": "…", "color": "#…", "createdAt": "…" }],
    "tagRules": [
      { "id": 3, "tagId": 1, "match": "contains", "pattern": "…", "flags": null,
        "caseSensitive": false, "priority": 100, "enabled": true,
        "createdAt": "…", "updatedAt": "…" }
    ],
    "importBatches": [
      { "id": 2, "filename": "…", "byteSize": 1234, "encoding": "utf-8",
        "status": "committed", "rowCount": 20, "importedCount": 18,
        "duplicateCount": 2, "errorCount": 0, "options": {}, "warnings": [],
        "createdAt": "…", "committedAt": "…" }
    ]
  }
}
```

`redactionVault` is `null` if no legacy v2 row exists. Transform rules:

1. Generate new 32-hex ids for every tag, tag rule, import batch, transaction
   and redaction rule; build id maps `legacyTagId→tagId`, etc.
2. `tag` records: copy name/color/createdAt.
3. `tag_rule` records: copy fields, remap `tagId`, booleans from 0/1.
4. `import_batch` records: copy metadata/options/warnings/timestamps; map legacy
   status `staged`/`failed` → `discarded` (content is gone; cannot resume);
   `committed` stays.
5. `transaction` records: copy occurredOn/title/amountMinor/currency/source/
   sourceRow/createdAt; `importBatchId` remapped (null if unknown/absent);
   embed `tags` remapped; keep `fingerprint` if it is 64 hex, otherwise
   recompute.
6. `redaction_rule` records: from the decrypted legacy v2 rules array in
   array order (`position = index`), preserving `match`/`pattern`/
   `caseSensitive`/`flags`/`replacement`; validate; assign new ids and
   `createdAt`/`updatedAt` timestamps. If the legacy vault cannot be decrypted
   or validated, skip all legacy rules (warning flag) and continue.
7. Legacy `transactions.user_id` is ignored (single account).
8. After successful encrypted write + vault save + trusted device, finalize
   drops every legacy table and vacuums.

## API contract

Base path `/api`; `004` session gate and CSRF origin check apply to every
endpoint below except the existing public session endpoints. Success
`{ "data": ... }`; error `{ "error": { "code": "...", "message": "..." } }`.
All API responses use `Cache-Control: no-store`. The server never derives keys,
decrypts, or inspects ciphertext, and never logs request bodies/decrypted data.

### Session (existing, minor response addition)

#### `GET /api/session`

Unchanged shape from `004` plus two non-secret booleans **always present**:
`vaultExists` (a `data_vault` row exists) and `migrationRequired`
(`data_migration === 'pending'`). When `setupRequired: true` both are `false`.
These booleans are also present when `authenticated: false` so the login form
can decide whether to show the Secret Key field.

`POST /api/session/setup`, `POST /api/session/login`, `POST /api/session/logout`
and `POST /api/session/verify` keep their `004` shapes, validation, errors and
cookie/origin behaviour.

### Vault

#### `GET /api/vault`

- **Frontend call:** `api.vault.get()`
- **Response `200` (no vault):**
  `{ "data": { "exists": false, "migrationRequired": false } }` (or `true`).
- **Response `200` (vault exists):**
  ```json
  { "data": {
      "exists": true, "version": 3, "alg": "AES-GCM",
      "kdf": "2SKD-PBKDF2-SHA-256+HKDF-SHA-256", "iterations": 650000,
      "salt": "…", "iv": "…", "ciphertext": "…",
      "updatedAt": "2026-12-19T10:00:00Z", "migrationRequired": false
  } }
  ```
- **Errors:** `401 UNAUTHENTICATED`, `500`.

#### `PUT /api/vault`

- **Frontend call:** `api.vault.save({ version, alg, kdf, iterations, salt, iv, ciphertext })`
- **Request:** exactly the seven keys (no others), validated:
  - `version === 3`; `alg === 'AES-GCM'`; `kdf === '2SKD-PBKDF2-SHA-256+HKDF-SHA-256'`;
  - `iterations` integer 100 000–2 000 000;
  - `salt` canonical base64 of 16 bytes (24 chars); `iv` canonical base64 of 12
    bytes (16 chars); `ciphertext` canonical base64 of 48 bytes (64 chars).
- **Behaviour:** upsert `data_vault` (`id = 1`), `created_at` first insert,
  `updated_at = now`. Does not touch `migrationRequired` or legacy tables.
- **Response `200`:** same shape as `GET` (with `migrationRequired`).
- **Errors:** `400 MALFORMED_JSON`, `401 UNAUTHENTICATED`,
  `422 INVALID_VAULT` (shape/fields/base64/length).

#### `DELETE /api/vault`

- **Frontend call:** `api.vault.reset()`
- **Behaviour:** in one DB transaction delete the `data_vault` row and every
  `encrypted_records` row. Does **not** touch legacy tables or
  `app_meta.data_migration`. Idempotent.
- **Response `204`.**
- **Errors:** `401 UNAUTHENTICATED`.

### Encrypted records

#### `GET /api/records`

- **Frontend call:** `api.records.list({ limit, cursor })`
- **Query:** `limit` optional integer 1–1000 (default 500); `cursor` optional
  last record id from the previous page (exclusive upper bound).
- **Response `200`:**
  ```json
  { "data": {
      "items": [
        { "id": "0123…32hex", "iv": "base64", "ciphertext": "base64",
          "updatedAt": "2026-12-19T10:00:00Z" }
      ],
      "nextCursor": "last-id-or-null"
  } }
  ```
  Ordered by `id ASC`; `nextCursor` is the last returned id when more rows
  exist, otherwise `null`.
- **Errors:** `401 UNAUTHENTICATED`, `422 INVALID_PAGINATION`,
  `422 INVALID_CURSOR` (cursor not a valid record id when non-empty).

#### `GET /api/records/:id`

- **Frontend call:** `api.records.get({ id })`
- **Response `200`:** `{ "data": { id, iv, ciphertext, updatedAt } }`.
- **Errors:** `401 UNAUTHENTICATED`, `404 RECORD_NOT_FOUND`, `422 INVALID_RECORD_ID`.

#### `PUT /api/records/:id`

- **Frontend call:** `api.records.put({ id, iv, ciphertext })`
- **Request body:** exactly `{ "iv": "...", "ciphertext": "..." }` (unknown or
  missing keys → `422 INVALID_RECORD`). `:id` must match `^[0-9a-f]{32}$`
  (`422 INVALID_RECORD_ID`). `iv` canonical base64 of 12 bytes; `ciphertext`
  canonical base64, non-empty, ≤ 1 048 576 chars (`413 RECORD_TOO_LARGE` when
  over).
- **Behaviour:** upsert by id, `updated_at = now`. Opaque; server never
  validates/decrypts payload content.
- **Response `200`:** `{ "data": { id, iv, ciphertext, updatedAt } }`.
- **Errors:** `400 MALFORMED_JSON`, `401 UNAUTHENTICATED`,
  `413 RECORD_TOO_LARGE`, `422 INVALID_RECORD`, `422 INVALID_RECORD_ID`.

#### `DELETE /api/records/:id`

- **Frontend call:** `api.records.delete({ id })`
- **Behaviour:** delete if present (idempotent). `:id` must match the id regex
  (`422 INVALID_RECORD_ID` elsewhere). **Response `204`.**
- **Errors:** `401 UNAUTHENTICATED`, `422 INVALID_RECORD_ID`.

#### `POST /api/records/batch`

- **Frontend call:** `api.records.batch({ puts, deletes })`
- **Request:** `{ "puts": [{ "id", "iv", "ciphertext" }], "deletes": ["id"] }`;
  both arrays optional (default `[]`), unknown top-level/put keys rejected.
  Constraints:
  - `puts.length ≤ 200`; each put validated exactly like `PUT /api/records/:id`;
  - `deletes.length ≤ 500`, each a valid record id;
  - no id appears twice across/in `puts` or in `deletes` (`422 INVALID_BATCH`);
  - total JSON request body ≤ 10 485 760 bytes (`413 BATCH_TOO_LARGE`);
  - at least one put or delete when both arrays empty? Empty arrays are a
    no-op `{ put: 0, deleted: 0 }`.
- **Behaviour:** validate everything first; apply all deletes and upserts in
  one SQLite transaction; nothing changes on any validation error.
- **Response `200`:** `{ "data": { "put": 2, "deleted": 1 } }`.
- **Errors:** `400 MALFORMED_JSON`, `401 UNAUTHENTICATED`,
  `413 BATCH_TOO_LARGE`, `413 RECORD_TOO_LARGE`, `422 INVALID_RECORD`,
  `422 INVALID_RECORD_ID`, `422 INVALID_BATCH`.

### Migration

#### `GET /api/migration/export`

- **Frontend call:** `api.migration.export()`
- **Behaviour:** only when `data_migration = 'pending'`; returns the legacy
  snapshot (§Legacy migration mapping) with `Cache-Control: no-store`.
  Never called for fresh databases.
- **Response `200`:** snapshot JSON above.
- **Errors:** `401 UNAUTHENTICATED`, `409 MIGRATION_NOT_REQUIRED`.

#### `POST /api/migration/finalize`

- **Frontend call:** `api.migration.finalize()`
- **Request:** empty body or `{}` (other keys rejected `422 INVALID_REQUEST`).
- **Behaviour:** if `data_migration = 'done'` → idempotent `200
  { "data": { "migrationRequired": false } }`. Otherwise requires an existing
  `data_vault` row (`409 VAULT_MISSING`, legacy left intact). In one DB
  transaction with `PRAGMA secure_delete = ON`: `DROP TABLE IF EXISTS
  transaction_tags`, `tag_rules`, `tags`, `transactions`, `import_batches`,
  `redaction_vault`; set `app_meta.data_migration = 'done'`. After commit run
  `VACUUM` and `PRAGMA wal_checkpoint(TRUNCATE)` so no legacy plaintext remains
  in freed pages/WAL.
- **Response `200`:** `{ "data": { "migrationRequired": false } }`.
- **Errors:** `400 MALFORMED_JSON`, `401 UNAUTHENTICATED`,
  `409 VAULT_MISSING`, `422 INVALID_REQUEST`.

### Removed legacy endpoints

The following routes are **removed** from the router (authenticated requests
return `404 NOT_FOUND`, unauthenticated requests still get `401
UNAUTHENTICATED` from the gate): all `/api/imports*`, `/api/redaction-rules`,
`/api/tags*`, `/api/tag-rules*`, `/api/transactions*`, `/api/reports*`. Their
corresponding `api.*` client methods are removed too; the only client network
methods are `api.session.*`, `api.vault.*`, `api.records.*`,
`api.migration.*`.

## Client architecture

### Modules

| Module | Responsibility |
| ------ | -------------- |
| `js/util/crypto.js` | v3 WebCrypto helpers: `generateSecretKey`, `formatSecretKey`, `normalizeSecretKey`, `deriveKek`, `createVaultEnvelope`, `unwrapDek`, `encryptRecord`, `decryptRecord`, `generateRecordId`, `createTrustedDeviceRecord`, `unwrapTrustedDek`, `vaultFingerprint`, `sha256Hex`, base64 helpers; legacy `legacyDeriveKey` (PBKDF2 direct) only for v2 redaction-vault migration. Constants from §Key hierarchy. Non-extractable AES-GCM `CryptoKey`s; no persistent key except the trusted-device record. |
| `js/util/records.js` | Record codecs/validation: `validateRecord(kind, payload)`, `validateAll(records)` (cross-record references), `recordKinds`; pure, testable. |
| `js/util/upgrades.js` | Client-side encrypted-format upgrade chains: `CURRENT_RECORD_VERSION = 1`, `CURRENT_VAULT_VERSION = 3`, append-only `RECORD_UPGRADES` (version N → N+1 pure payload transforms) and `VAULT_UPGRADES`; `runRecordUpgrades(id, payload)` returns `{ payload, changed }` or throws `UNSUPPORTED_RECORD_VERSION` for newer versions. `encrypted-store.load` applies it to every decrypted record and persists upgraded envelopes via batch before exposing data; unit-testable with synthetic versions. |
| `js/util/tag-rules.js` | Port of `002`'s engine: rule validation/compile/match, `applyRules`, reapply/diff/simulate, merge helpers, ordering — operating on plain arrays/objects (no DB). |
| `js/util/csv.js`, `js/util/import.js` | Port of `001`'s CSV parser/delimiter detection/date+amount parsing/structure detection/mapping suggestions/buildRows/fingerprint (async WebCrypto SHA-256); pure client modules. Same error/warning codes and row shapes as `001`. |
| `js/util/reports.js` | Port of `003`/`007` aggregation: `availableYears`, `yearlyReport`, `monthlyReport` accepting decrypted transactions/tags; exact output shapes and math. |
| `js/util/transactions.js` | Client transaction queries/mutations: list filters (year/month/tagIds/untagged/q, pagination), edit validation + fingerprint + rule-tag re-evaluation, manual `setTags`, delete/bulk delete, bulk title update; returns normalized errors matching `005`/`009`. |
| `js/util/redaction.js`, `js/util/csv-scrub.js` | Existing engine and CSV scrubbing (unchanged semantics). |
| `js/components/vault.js` | Replaces `redaction-vault.js`. `loadState()` (`api.vault.get` only), `prepareCreate(password)`, `commitCreate({ rememberDevice })`, `prepareMigration(password, exportData)`, `commitMigration({ rememberDevice })`, `afterLogin(password, { secretKey, rememberDevice, email })`, `ensureReady()` (trusted-device reload path), `reset()`, `lock()` (memory clear), `getStatus()` (`empty`/`locked`? internal only — no UI lock state), `getSecretKeyFormatted()`, `getVaultFingerprint()`, trusted-device helpers `hasTrustedDevice()`, `forgetDevice()`, `rememberDevice()`. No UI lock/unlock concept. |
| `js/components/encrypted-store.js` | `load(dekKey)` (all `/api/records` pages → decrypt → run `util/upgrades` chain → re-encrypt/save upgraded records → validate → index by kind), `getAll(kind)`, `get(id)`, `save(kind, data)` (generate id if new → encrypt → PUT → update cache), `saveMany(kind, items)`/`applyBatch({ puts, deletes })` (chunk ≤ 200 puts / ≤ 500 deletes via `/api/records/batch`, update cache after success), `remove(id)`, `removeMany(ids)`, `clear()`. Holds decrypted records only in JS memory. |
| `js/components/recovery-kit.js` | Builds the recovery-kit text + blob download (`buujai-recovery-kit.txt`), no server calls. |
| `js/views/auth.js` | Login/setup as `004` plus Secret Key field/remember checkbox, `vault.afterLogin/prepareCreate/commitCreate`, recovery-kit modal orchestration, migration progress, decryption-failure error + reset link. |
| `js/router.js`, `js/main.js`, `js/util/session.js` | Boot guard: `session.get` (with `vaultExists`/`migrationRequired`), `vault.ensureReady()` + `store.load` before mounting data views; reload without trusted device or with pending migration logs out to `#/login?next=`; `vault.lock()` + `store.clear()` on logout/expiry. |
| `js/views/privacy.js` | Local-store redaction rules CRUD/reorder/pagination, local scrub diff/apply, device card (status/download/forget), info admonition; no vault lock/unlock/modal create/reset. |
| `js/views/import.js` | Local-only wizard: file read in memory → `util/import` detect/preview/mapping/redaction → local commit to store (transaction records + import_batch record); no `api.imports`; no vault gating/loading; existing stepper/templates/ids preserved. |
| `js/views/transactions.js`, `tags.js`, `rules.js`, `reports.js` | Replace API calls with store + util modules, preserving visible behaviour, DOM ids, templates, charts, toasts and errors. |
| `js/api.js` | Thin wrapper with only `session`, `vault`, `records`, `migration` resources per §API contract. |
| `templates/recovery-kit-modal.hbs` | Mandatory recovery kit modal (§UI spec). |
| `templates/vault-corrupt.hbs`, `templates/vault-unsupported.hbs`, `templates/vault-reset-modal.hbs` | Global corrupt error card (+ reset confirmation modal) and newer-format unsupported error card (no reset/delete). |
| Removed | `components/redaction-vault.js`, `templates/vault-password-modal.hbs`, `templates/import-vault-locked.hbs`, `templates/import-vault-corrupt.hbs`, locked/corrupt sections of `privacy.hbs`, `redaction-reset-modal.hbs` (replaced by `vault-reset-modal.hbs`). Server `routes/imports.js`, `tags.js`, `tagRules.js`, `transactions.js`, `reports.js`, `redactionRules.js`; server services `csv.js`, `import.js`, `tagRules.js`, `reports.js`, `transactions.js` (pure logic moved client-side). |

### UI spec

#### Global boot / auth

- **Zero-knowledge promotion on login & setup (mandatory).** Both auth pages
  visibly advertise the encryption model, on the hero (wide screens) and in the
  auth card (all widths, including compact where the hero is hidden):
  - `partials/auth-hero.hbs` gains a compact privacy highlight
    `#auth-hero-zk` (`.auth-hero-zk`, placed under `.auth-hero-copy`) with
    short copy: `<strong>Zero-knowledge encryption.</strong> Your data is
    encrypted on your device — only you can read it.` (bold key phrase only;
    hidden with the hero at compact widths as today).
  - `templates/login.hbs` renders a security note **above `#login-form`**
    (after subtitle/notice/error): `<div id="login-zk-note"
    class="auth-zk-note">` with an inline shield/lock icon from the existing
    sprite (`svg use[href="#icon-privacy"]`) and copy:
    `<strong>Zero-knowledge encryption.</strong> Your data is
    <strong>encrypted in your browser</strong>. Only <strong>your password and
    Secret Key</strong> can decrypt it — never the server.`
  - `templates/setup.hbs` renders the same styled note **above `#setup-form`**
    as `<div id="setup-zk-note" class="auth-zk-note">` with copy:
    `<strong>Zero-knowledge encryption.</strong> Your data is
    <strong>encrypted in your browser</strong> before it is stored. After
    creating your account you will get a <strong>Secret Key</strong> and
    recovery kit — only your password and Secret Key can decrypt your data.`
  - Styling: `.auth-zk-note` is a compact soft info surface using existing
    tokens (`--buu-info-soft`, `--buu-info`, `--buu-radius-card`, body ink; no
    new colours/tokens), placed inside `.auth-card` before the form; the hero
    highlight uses the existing hero palette. It is purely informational (no
    form fields/links/network calls) and remains visible on both pages.
- **No locked/unlock screens.** The old `#vault-locked-card`,
  `#vault-corrupt-card` (Privacy-scoped), `#import-vault-locked-card`,
  `#import-vault-corrupt-card`, `#unlock-vault-button`, `#vault-password-modal`,
  `#vault-password-input`, `#vault-password-submit`, and vault gating in
  Privacy/Import are removed from the DOM and templates.
- **`#login` additions** (`templates/login.hbs`): `#login-secret-key-group`
  wrapper containing `#login-secret-key` (`.form-control`,
  placeholder `XXXX-XXXX-XXXX-XXXX`, label `Secret Key`) and helper text
  `Found in your recovery kit.`; `#login-remember-device` checkbox (`Keep me
  unlocked on this device`); `#login-reset-data` link/button (`Lost your
  Secret Key? Delete encrypted data`, shown after a failed decryption only).
  `#login-secret-key-group` + `#login-remember-device` render only when
  `session.vaultExists === true`, `migrationRequired === false` or a v3 vault
  exists, and no valid trusted-device record exists.
- **`#setup`**: unchanged fields/submit; after account creation opens
  `#recovery-kit-modal` before navigation.
- **Recovery kit modal** `templates/recovery-kit-modal.hbs`:
  - `#recovery-kit-modal` (`modal-dialog modal-dialog-centered`, static
    backdrop, no close button/cancel); title `Save your Secret Key`;
    explanation: password **and** Secret Key are both required to decrypt;
    losing the Secret Key loses access; the server never receives it.
  - `#recovery-kit-account` (account email), `#recovery-kit-secret`
    (`<code>` with `XXXXXXXX-XXXXXXXX-XXXXXXXX-XXXXXXXX`),
    `#recovery-kit-download` (`Download recovery kit`),
    `#recovery-kit-remember` checkbox `Keep me unlocked on this device`
    (default checked), `#recovery-kit-confirm` (`Continue`),
    `#recovery-kit-error` alert region (hidden when empty).
  - While committing, `#recovery-kit-confirm` is disabled with a
    `spinner-border spinner-border-sm`.
- **Global corrupt error card** `templates/vault-corrupt.hbs` rendered instead
  of the route view: `#vault-corrupt-card` (standalone
  `.app-admonition.app-admonition--danger`, no white wrapper), copy
  "**Encrypted data damaged.** Your encrypted data cannot be decrypted and
  must be deleted to continue." + `#reset-vault-button` (`btn btn-sm
  btn-outline-danger`, `Delete encrypted data`). Clicking opens
  `#vault-reset-modal` (`#vault-reset-confirm` `btn btn-danger`,
  `#vault-reset-cancel`); confirm calls `vault.reset()`, removes the trusted
  device record, clears memory, logs out and navigates to `#/login` with
  notice `Encrypted data was deleted. Sign in to create a new vault.`
- **Global unsupported-format card** `templates/vault-unsupported.hbs`
  rendered instead of the route view when the vault envelope or any record
  payload has a version newer than this app supports: standalone danger
  admonition `#vault-unsupported-card` (`.app-admonition.app-admonition--danger`)
  with copy "**Newer encrypted data format.** This data was created by a newer
  version of Buujai. Update the app to open it." No reset/delete action, no
  data view; trusted-device/records are not modified.
- **Loading**: while `vault.ensureReady()`/`store.load()` runs the app shows
  the existing centered spinner; then mounts the route view.

#### Privacy view (`templates/privacy.hbs`, `js/views/privacy.js`)

- Root `#privacy-view.app-content` with `#privacy-alert` first child,
  `#privacy-info-admonition` (`.app-admonition--info`) above
  `#redaction-rules-card`, then `#device-card`, then `#privacy-modals`.
  Info copy: "Your data is **encrypted end-to-end** in your browser. **Only
  your password and Secret Key** can decrypt it. **Keep your recovery kit
  safe.**" (bold key phrases only).
- `#redaction-rules-card` keeps the exact `009` structure and ids
  (`#scrub-existing-button` left of `#new-redaction-rule`, table
  `#redaction-rules-table`, `[data-redaction-rule-id]`, Match/Pattern
  `[data-redaction-pattern]`/Replacement/Actions Up/Down/Edit/Delete,
  `partials/pagination.hbs`, empty row `No redaction rules yet.`). Patterns are
  plaintext while unlocked. `#new-redaction-rule` opens
  `#redaction-rule-modal` directly (no password modal). Deleting the last rule
  leaves the vault/store and shows the empty row; `#scrub-existing-button`
  becomes disabled. `#scrub-existing-button` stays disabled when the rule list
  is empty or a scrub is busy.
- `#device-card` (`section.app-card`): title `This device`; `#device-status`
  text (`This device unlocks automatically after a reload.` when a valid
  trusted-device record exists, else `This device does not store your Secret
  Key. You will need your recovery kit after reloading.`); toolbar with
  `#download-recovery-kit-button` (secondary outline, `Download recovery
  kit`) and `#forget-device-button` (secondary outline, `Forget this device`,
  disabled when no trusted-device record). Forget removes storage, updates
  status, toasts `This device was forgotten`; current session keeps working.
- All existing modal ids/templates (rule form, delete, scrub preview) stay;
  `#redaction-reset-modal`, locked card and vault password modal are removed.

#### Import view (`templates/import-*.hbs`, `js/views/import.js`)

- Root stays
  `<div id="import-view" class="app-import app-content">` with `#import-alert`
  first, then stepper + `#import-step`, then `#import-modals`; no locked/
  corrupt cards or vault loading step. The wizard always renders File step.
- Same DOM ids/flows as `001`/`009`, refined by `041`: `#file-input` / file
  drop, separate Map step (File format, Column mapping, Header row cards with
  `#to-preview`) and Preview step (preview table with `#back-to-map`,
  `#commit-button`), commit/result step (no report/transactions links; wizard
  resets to File after Done).
- All parsing, structure detection, record cells lookup, preview, redaction,
  duplicate detection, tag matching and commit are local. No
  `api.imports.*` requests; the file content never leaves browser memory.
- Commit creates encrypted `transaction` records (and one `import_batch`
  record) via chunked `/api/records/batch`; on failure rolls back written
  records best-effort and shows the error. Result summary fields/copy stay;
  the `reportYear` navigation link is removed by `041`.

#### Other views

- Transactions list, Tags, Rules, Reports keep their existing templates, DOM
  ids/classes/events/toasts/charts/filters/pagination and visible behaviour;
  data is read/mutated through `encrypted-store` + pure util modules instead of
  removed REST calls. Loading/error/empty states remain.

### Local storage contract

| Key | Value | Notes |
| --- | ----- | ----- |
| `buujai.trustedDevice.v1` | JSON trusted-device record (§Trusted device) | Only when the user opted in; contains Secret Key + device-wrapped DEK; no password/plaintext; removed by Forget/Reset; kept on logout |
| `buujai.redaction.key.v1` | removed on load if present | legacy cleanup only |

No plaintext records, titles, tags, rule patterns, CSV content, password or raw
DEK/dekKey are written to `localStorage`/`sessionStorage`. In-memory only: DEK
`CryptoKey`, Secret Key (while unlocked/creating), decrypted records, pending
migration/recovery state.

## Edge cases

- **Wrong account password at login** → server `401 INVALID_CREDENTIALS` as
  `004` (`Invalid email or password`); no vault calls.
- **Correct password, wrong/missing Secret Key** → after server login, KEK
  derivation/DEK unwrap fails → `Incorrect password or Secret Key.` in
  `#auth-error`; no data rendered; login form remains with reset link; retry
  works.
- **Malformed Secret Key input** → client validation message, no `session/login`
  call.
- **Trusted device absent on reload** (different browser, cleared storage,
  forgotten device) → server session is ended and login is required with
  password + Secret Key.
- **Trusted device stale** (vault envelope changed/reset) → fingerprint
  mismatch deletes the local record and requires login; no crash.
- **Trusted device malformed / localStorage unavailable or throws** → treated
  as absent; app works session-only (users may need to re-enter Secret Key next
  reload); no crash; privacy status reflects absence.
- **Forgot Secret Key** → data cannot be decrypted; `#login-reset-data` after
  a correct password allows deleting vault + records (and trusted device) to
  start over; legacy tables untouched.
- **WebCrypto unavailable** (non-secure context) → creating/unlocking shows
  `Encryption is not available in this browser (WebCrypto missing)`; never
  falls back to plaintext storage.
- **Corrupt vault envelope** (invalid shape) or **any record fails
  authentication/decrypt/validation/cross-reference check** → global corrupt
  error screen with reset only; no partially decrypted data rendered.
- **Newer-than-app encrypted format** (vault `version > 3` or a record `v >
  CURRENT_RECORD_VERSION`) → render a distinct unsupported-version danger card
  `#vault-unsupported-card` ("Encrypted data was created by a newer version of
  Buujai. Update the app to open it.") with **no reset/delete action**; never
  treat newer data as corrupt or delete it.
- **Older encrypted record version** (`payload.v < CURRENT_RECORD_VERSION`)
  → run the ordered `util/upgrades` chain in memory; if all steps succeed,
  re-encrypt and save the upgraded record(s) via `/api/records/batch` before
  exposing data; a failed/missing upgrade step is `DATA_CORRUPT`.
- **Database schema upgrade** → startup runs pending SQL migrations in order
  (fresh, pre-009 with `raw_content`/v1 vault, 009 with v2 vault, already
  upgraded); failures roll back the migration and refuse to start; a database
  carrying a migration version newer than the app refuses to start instead of
  guessing.
- **Record swap/tamper** → AAD binds id; decrypt fails → corrupt.
- **Reload while migration pending with no v3 vault** → logout + login; login
  runs migration with the typed password.
- **Migration failure mid-write** → rollback written records via batch delete,
  `api.vault.reset()` if vault was saved, legacy tables intact, error shown;
  retry from login.
- **Legacy v2 redaction vault unreadable despite valid password** → skip
  legacy rules with a toast warning; all other legacy data still migrates.
- **Interrupted migration after vault PUT** (`v3 exists + migrationRequired`)
  → unlock normally; if records validate, finalize; otherwise reset partial v3
  vault/records and restart from legacy export.
- **Empty legacy tables / fresh database** → `migrationRequired: false`, legacy
  tables dropped, setup creates first vault normally.
- **Legacy staged/failed import batches** → migrated as `discarded` (no raw
  content exists).
- **Reset all data** → deletes `data_vault` + all `encrypted_records`, removes
  trusted-device record, clears memory; legacy tables only if migration
  pending (reset does not touch them) — after reset, login creates a new vault
  with a new Secret Key.
- **Deleting the last redaction rule** → deletes only that record; vault,
  records and trusted device remain; import/reports/tags unaffected.
- **Multi-tab** → each tab decrypts independently from the same vault/trusted
  device; record writes last-wins per record; views refresh on remount/reload;
  no live sync.
- **Large data** → full encrypted record set loaded into memory (legacy limit
  50 000 transactions); batch writes chunked (≤ 200 records / ≤ 10 MiB);
  reports/pagination computed locally; UI remains responsive with existing
  spinner patterns.
- **CSV privacy** → raw CSV, titles, amounts, dates and mapping never appear in
  any network request; only encrypted record envelopes and account/vault
  requests are sent.
- **Auth/session** → every vault/record/migration endpoint sits behind the
  `004` gate and CSRF origin check; removed legacy endpoints return `401` when
  unauthenticated and `404` when authenticated.
- **Server logs** → never log request bodies, ciphertext, Secret Keys or
  decrypted data; error responses contain only codes/messages.

## Acceptance criteria

Verification tiers: `[unit]` (`bun test` pure/client module tests), `[api]`
(route tests), `[browser]` (happy-dom suite), `[browser-manual]` (human
checklist). New/updated suites: `tests/vaultCrypto.test.js`,
`tests/records.test.js`, `tests/migration.test.js`,
`tests/vault.route.test.js`, `tests/records.route.test.js`,
`tests/migration.route.test.js`, updated `tests/session.route.test.js`,
ported `tests/*.test.js`, and `tests/browser/{vault,migration,privacy,import,
reports,tagging,transactions,pagination,network,auth}.ui.test.js`.

### Crypto & key hierarchy `[unit]` — `tests/vaultCrypto.test.js`

- [ ] `[unit]` Given the same password, email, salt, iterations and Secret
      Key, then `deriveKek` returns an identical non-extractable AES-256-GCM
      `CryptoKey` (encrypt with one decrypts with the other) and equals the
      independently computed manual steps (HKDF salt from stored salt+email,
      PBKDF2-SHA-256 650 000 with that salt, HKDF from Secret Key with email
      salt, byte-wise XOR); changing the password, email, salt or Secret Key
      yields a key that fails to unwrap the DEK.
- [ ] `[unit]` Given `normalizeAccountEmail`, then `" Me@Example.com "` and
      `"me@example.com"` produce identical 2SKD output; `PBKDF2_ITERATIONS ===
      650000`, `SALT_BYTES === 16`, `SECRET_KEY_BYTES === 16`.
- [ ] `[unit]` Given a vault envelope, then `unwrapDek` succeeds only with the
      matching KEK; modified `iv`/`ciphertext` or wrong AAD rejects; the
      envelope ciphertext is 48 bytes and contains neither DEK bytes nor the
      password/Secret Key.
- [ ] `[unit]` Given `createVaultEnvelope`, then `version === 3`, `alg ===
      'AES-GCM'`, `kdf === '2SKD-PBKDF2-SHA-256+HKDF-SHA-256'`, `iterations ===
      650000`, salt is 16 bytes, IV 12 bytes, and two creations produce
      different salt/IV/ciphertext.
- [ ] `[unit]` Given `generateSecretKey`/`formatSecretKey`/`normalizeSecretKey`,
      then output canonical form is 32 lowercase hex, display form is 4 groups
      of 8 chars, `normalizeSecretKey` accepts spaces/hyphens/uppercase and
      rejects wrong lengths/non-hex.
- [ ] `[unit]` Given `encryptRecord`/`decryptRecord` for the same id, then
      round-trips the payload; encrypting twice produces different IVs; moving
      ciphertext to a different record id, modifying bytes/IV, or decrypting
      with another DEK rejects; ciphertext/base64 does not contain plaintext
      fields.
- [ ] `[unit]` Given `createTrustedDeviceRecord`/`unwrapTrustedDek`, then the
      DEK round-trips with the device key; a different vault fingerprint or
      tampered fields make it invalid; the record contains no password/plaintext
      and can be parsed/validated/ignored when malformed.
- [ ] `[unit]` Given a transaction tuple, then `sha256Hex` fingerprint equals
      `001`'s `fingerprint` output for the same values (NFC/trim/lowercase/
      whitespace collapse), and `normalizeTitle` matches `001`.

### Record codecs & pure engines `[unit]` — `tests/records.test.js`, ported suites

- [ ] `[unit]` Given each record kind, then `validateRecord` accepts a valid
      payload and rejects wrong `v`/kind, missing/unknown fields, bad
      dates/amounts/colors/patterns/flags/replacements, duplicate tag names and
      dangling tag/batch references; cross-record validation fails corrupt sets.
- [ ] `[unit]` Given the ported CSV/import/date/number/structure/fingerprint/
      duplicate/tag-rule suites, then outputs, warnings, error codes and row
      shapes match the legacy `001`/`002` fixtures (including async
      fingerprints and `buildRows` results).
- [ ] `[unit]` Given sample transactions/tags/filters, then local
      `yearlyReport`/`monthlyReport`/`availableYears` produce the exact
      `003`/`007` JSON shapes and figures (totals, months, days, tag totals,
      untagged, maxMonthExpenseMinor, filters, pagination/sort order).
- [ ] `[unit]` Given local transaction edit/delete/bulk-delete/setTags/
      updateTitles operations, then fingerprints recompute, rule tags are
      re-evaluated, manual tags survive, missing ids are reported and
      validation error codes match `005`/`009`.
- [ ] `[unit]` Given a legacy snapshot + account password, then migration
      mapping creates validated encrypted records with remapped ids,
      preserved fields/order/assignments, migrated import batches
      (staged/failed→discarded), decrypted v2 redaction rules in order, and
      skips unreadable legacy rules with the warning flag.
- [ ] `[unit]` Existing redaction/csvScrub/pagination tests still pass against
      the client modules.

### Vault API `[api]` — `tests/vault.route.test.js`

- [ ] `[api]` Given no vault, then `GET /api/vault` returns
      `{ exists: false, migrationRequired }`; after `PUT` with a valid v3
      envelope it returns `exists: true` with the same fields and `updatedAt`;
      the DB row contains no plaintext.
- [ ] `[api]` Given invalid vault payloads (version 2/4, wrong alg/kdf,
      iterations out of range/non-integer, wrong salt/IV/ciphertext length,
      non-base64, unknown/missing keys), then `PUT /api/vault` returns
      `422 INVALID_VAULT` and the previous vault is unchanged.
- [ ] `[api]` Given existing vault + records, then `DELETE /api/vault` returns
      `204`, deletes both `data_vault` and all `encrypted_records` in one
      transaction, is idempotent, and does not drop pending legacy tables.
- [ ] `[api]` Given no session, then `GET`/`PUT`/`DELETE /api/vault` return
      `401 UNAUTHENTICATED`.

### Records API `[api]` — `tests/records.route.test.js`

- [ ] `[api]` Given > 1 page of records, then `GET /api/records?limit=&cursor=`
      returns items ordered by `id ASC`, correct `nextCursor`, and
      `422 INVALID_PAGINATION`/`INVALID_CURSOR` for bad inputs.
- [ ] `[api]` Given `PUT /api/records/:id` with valid base64 IV/ciphertext,
      then upsert succeeds and `updatedAt` is set; invalid id, unknown/missing
      keys, wrong IV length, non-base64/oversized ciphertext return
      `422 INVALID_RECORD_ID` / `422 INVALID_RECORD` / `413 RECORD_TOO_LARGE`;
      `GET /api/records/:id` returns it or `404 RECORD_NOT_FOUND`; `DELETE` is
      idempotent `204`.
- [ ] `[api]` Given `POST /api/records/batch`, then valid puts+deletes apply
      atomically and return counts; invalid put/delete/duplicate/limit/body
      size rejects the whole batch with `422 INVALID_BATCH` /
      `INVALID_RECORD` / `INVALID_RECORD_ID` / `413 BATCH_TOO_LARGE` and
      changes nothing.
- [ ] `[api]` Given stored records and request bodies, then querying SQLite and
      inspecting responses shows only id/iv/ciphertext/timestamps (no plaintext
      payload fields); endpoints reject plaintext keys; unauthenticated calls
      return `401`.
- [ ] `[api]` Given authenticated calls to every removed legacy route
      (`/api/transactions`, `/api/tags`, `/api/tag-rules`, `/api/reports/*`,
      `/api/imports*`, `/api/redaction-rules`), then `404 NOT_FOUND`;
      unauthenticated calls return `401 UNAUTHENTICATED`.

### Client data-format upgrades `[unit]` — `tests/records.test.js` / `tests/migration.test.js`

- [ ] `[unit]` Given `util/upgrades.runRecordUpgrades` with a synthetic
      multi-step chain (v1→v2→v3), then a v1 payload is transformed through
      every step in order and reported `changed`; a current payload is
      returned unchanged (`changed: false`); a newer payload (`v >
      CURRENT_RECORD_VERSION`) throws `UNSUPPORTED_RECORD_VERSION`; a missing
      upgrade step or invalid result throws `DATA_CORRUPT`.
- [ ] `[unit]` Given `encrypted-store.load` over a mocked records list
      containing an older-version record, then it performs the upgrade,
      encrypts/saves the upgraded record once via the batch API, and exposes
      only the upgraded record; a newer-version record aborts with
      `UNSUPPORTED_RECORD_VERSION` without writing anything.
- [ ] `[unit]` Given `vault` envelope upgrade dispatch, then a supported older
      envelope runs its ordered `VAULT_UPGRADES` step(s); a newer envelope
      version yields `UNSUPPORTED_VAULT_VERSION` (not corrupt/delete).

### Server schema upgrade framework `[api]` — `tests/migrations.test.js`

- [ ] `[api]` Given a fresh database, then `openDatabase` creates
      `schema_migrations` with versions `1`, `2`, `3` (names `baseline`,
      `pii-redaction`, `zero-knowledge-store`) and applied timestamps, and
      no legacy tables remain.
- [ ] `[api]` Given a pre-009 database shape (legacy tables including
      non-null `import_batches.raw_content`, a v1 random-key
      `redaction_vault`), then startup applies pending migrations in order:
      `raw_content` is cleared/dropped, `staged`/`failed` batches become
      `discarded`, the v1 vault is removed, migration `3` either marks
      `data_migration='pending'` when remaining legacy rows exist or `'done'`,
      and legacy plaintext rows are not lost before encryption.
- [ ] `[api]` Given a current `009` database shape (v2 `redaction_vault` +
      plaintext transactions/tags/rules/import batches), then migration `3`
      records itself, creates `app_meta`/`data_vault`/`encrypted_records`,
      leaves every legacy row intact and reports `migrationRequired: true`.
- [ ] `[api]` Given an already-upgraded database, reopening it runs no
      migrations again (`schema_migrations` rows/applied_at unchanged) and
      preserves all vault records.
- [ ] `[api]` Given a migration whose `up` throws, then the runner rolls back
      that migration, does not insert its `schema_migrations` row, leaves the
      database at the previous version, and startup fails with
      `MIGRATION_FAILED`; a subsequent successful attempt runs from that
      version.
- [ ] `[api]` Given a database with a `schema_migrations` version greater than
      the app's latest migration, then startup refuses to run with a clear
      error and makes no schema/data changes.
- [ ] `[api]` Given a fresh database created by migration `1`–`3`, then
      repeating `openDatabase` never recreates legacy tables and never
      duplicates migration rows.

### Migration API & DB cleanup `[api]` — `tests/migration.route.test.js`

- [ ] `[api]` Given a fresh database, then startup creates `app_meta`,
      `data_vault`, `encrypted_records`, drops empty legacy tables, sets
      `data_migration='done'`; `GET /api/migration/export` returns
      `409 MIGRATION_NOT_REQUIRED`; `POST /api/migration/finalize` is
      idempotent `200`.
- [ ] `[api]` Given a legacy database with rows in transactions/tags/tag_rules/
      transaction_tags/import_batches and a v2 redaction_vault row, then
      startup leaves legacy tables intact and reports `migrationRequired:
      true`; `GET /api/vault` and `GET /api/session` expose the flag; `GET
      /api/migration/export` returns the complete snapshot (including v2
      envelope and embedded transaction tags).
- [ ] `[api]` Given a pending migration and no v3 vault, then
      `POST /api/migration/finalize` returns `409 VAULT_MISSING` and leaves
      legacy tables/data intact; after `PUT /api/vault` it returns `200`,
      drops all legacy tables, sets `data_migration='done'`, runs
      `secure_delete`/`VACUUM`/WAL truncate, and the SQLite file/rows no
      longer contain legacy plaintext markers (e.g. seeded title/tag/filename/
      pattern).
- [ ] `[api]` Given `GET /api/session` (authenticated or not), then
      `vaultExists` and `migrationRequired` reflect the tables correctly; all
      existing session tests from `004` still pass with the added fields.

### Browser — vault setup, login, trusted device, reload `[browser]` — `tests/browser/vault.ui.test.js`

- [ ] `[browser]` Given `#/login` and `#/setup`, then each renders its visible
      zero-knowledge promotion: `#login-zk-note` / `#setup-zk-note` exist
      inside `.auth-card` before `#login-form` / `#setup-form` and contain
      `<strong>Zero-knowledge encryption.</strong>` plus copy mentioning
      browser-side encryption and password + Secret Key (setup also mentions
      recovery kit); `#auth-hero-zk` exists inside `.auth-hero`; the notes make
      no API request and contain no input fields/links.
- [ ] `[browser]` Given `#/login` or `#/setup` at a compact width or with the
      hero hidden, then the in-card `#login-zk-note` / `#setup-zk-note` is still
      present (the note does not depend on the hero); `[browser-manual]`
      visual check that the note fits the auth card/hero styling and spacing.
- [ ] `[browser]` Given a fresh database and `#/setup`, when submitted with
      valid credentials, then `#recovery-kit-modal` opens before navigation,
      `#recovery-kit-secret` matches `^[0-9a-f]{8}(-[0-9a-f]{8}){3}$`,
      `#recovery-kit-remember` is checked, clicking `#recovery-kit-confirm`
      calls `PUT /api/vault` and stores `buujai.trustedDevice.v1` containing
      the same Secret Key and no password/plaintext, then navigates to the app
      (`#/` or `#/reports/<year>`); no vault locked/corrupt card or
      `#vault-password-modal` exists anywhere.
- [ ] `[browser]` Given the same setup flow with `#recovery-kit-remember`
      unchecked, then `localStorage` has no `buujai.trustedDevice.v1`; after a
      simulated reload (fresh env, same db/cookie) the app redirects to
      `#/login?next=…` and the login view shows `#login-secret-key-group`,
      `#login-secret-key` and `#login-remember-device`; signing in with the
      password + `#recovery-kit-secret` value reaches the app.
- [ ] `[browser]` Given a saved vault + trusted device (same db, fresh env),
      when the app boots at `#/reports/2026`, then it renders the report view
      directly with no login form, no unlock button and no password prompt;
      no request other than `session`, `vault`, `records` is made.
- [ ] `[browser]` Given a saved vault but no trusted-device record (fresh env
      without localStorage), when booting an authenticated route, then the app
      calls `POST /api/session/logout` and redirects to `#/login?next=…` with
      `#auth-notice` `Sign in to unlock your data on this device.`; the login
      form shows `#login-secret-key`; a wrong Secret Key shows `Incorrect
      password or Secret Key.` in `#auth-error` and renders no data; the
      correct password+Secret Key decrypts and navigates to the requested
      route, and checking `#login-remember-device` writes the trusted-device
      record.
- [ ] `[browser]` Given a saved vault + trusted device, then `#logout-button`
      clears decrypted data from the DOM and memory, navigates to `#/login`,
      and keeps `buujai.trustedDevice.v1`; logging in again with password only
      (no Secret Key field) unlocks and shows data; on `#/login` while logged
      out no titles/tags/rules are in the DOM.
- [ ] `[browser]` Given a trusted device record for a different vault
      fingerprint, then boot deletes the record, logs out to `#/login`, and
      asks for the Secret Key; no crash.
- [ ] `[browser]` Given `#/privacy` unlocked, then the standalone info
      admonition (bold key phrases, mentions encrypted end-to-end and password
      + Secret Key) sits above `#redaction-rules-card`; no
      `#vault-locked-card`/`#vault-password-modal` exists; `#device-card` has
      `#device-status` `This device unlocks automatically after a reload.`,
      enabled `#forget-device-button` and `#download-recovery-kit-button`;
      clicking `#forget-device-button` removes `buujai.trustedDevice.v1`,
      updates `#device-status` to the not-stored text, disables the button and
      shows a toast; reloading then requires login only.
- [ ] `[browser]` Given a corrupt vault envelope or a tampered/undecryptable
      record, then the app renders `#vault-corrupt-card`
      (`.app-admonition.app-admonition--danger`) with `#reset-vault-button`
      and no data view; confirming `#vault-reset-modal` calls
      `DELETE /api/vault`, removes the trusted-device record, logs out and
      returns to `#/login` with notice; signing in again opens the recovery
      kit create flow.
- [ ] `[browser]` Given a failed login decryption, then `#login-reset-data` is
      visible; clicking it opens `#vault-reset-modal`; confirming deletes
      vault+records, removes the trusted device, logs out, and shows the same
      login notice.
- [ ] `[browser]` Given a vault envelope or a record payload with a newer
      unsupported version, then the app renders `#vault-unsupported-card`
      (danger admonition, "created by a newer version" copy) with no
      `#reset-vault-button`/delete action and sends no delete request.

### Browser — zero-knowledge guarantees across the app `[browser]` — `tests/browser/network.ui.test.js` / feature suites

- [ ] `[browser]` Given a seeded unlocked app, when I create a tag, tag rule,
      transaction edit, redaction rule, delete a tag/rule, run scrub and
      import a CSV, then every network request goes only to `/api/session/*`,
      `/api/vault`, `/api/records*` or `/api/migration/*`; no request body
      contains the plaintext titles, tag names, rule patterns, filenames, CSV
      content, dates, amounts or the Secret Key; stored rows in
      `encrypted_records`/`data_vault` contain no plaintext markers; the only
      secret in `localStorage` is the trusted-device record.
- [ ] `[browser]` Given redaction rules and the transactions/tags/rules views,
      when the app is unlocked, then `#/privacy` rules CRUD/reorder/pagination,
      plaintext `[data-redaction-pattern]`, info admonition and
      `#scrub-existing-button` behave as `009`; scrub shows the preview modal
      (`#scrub-count`, sample rows), confirm sends only encrypted record
      batches, toasts `N transaction title(s) redacted`, and deleting the last
      rule leaves the app usable with `No redaction rules yet.` and the empty
      vault/store intact.
- [ ] `[browser]` Given the local import wizard, when I upload a CSV (with a
      redaction rule matching a title), then no `/api/imports` request is made,
      the preview shows the scrubbed title and duplicate/tag previews computed
      locally, mapping/header/format changes update the preview without network
      calls, and committing writes encrypted transaction + import_batch records
      and shows the result; re-uploading the same CSV detects duplicates
      locally; transactions and reports show the imported data after unlock.
- [ ] `[browser]` Given seeded transactions/tags/rules, then `#/transactions`
      (filters/pagination/edit/tags/delete), `#/tags` (CRUD/merge/reapply),
      `#/rules` (CRUD/reorder/simulate) and `#/reports` (yearly/monthly
      figures, tag legend/doughnut, daily line, month table, row actions)
      render the same DOM ids/figures as before driven by decrypted local data;
      no `/api/reports`, `/api/tags`, `/api/tag-rules` or
      `/api/transactions` requests are made.

### Browser — migration `[browser]` — `tests/browser/migration.ui.test.js`

- [ ] `[browser]` Given seeded legacy tables (transactions with tags, tags,
      tags rules, import batches) plus a real legacy v2 encrypted redaction
      vault, when I sign in with the account password, then the migration
      recovery-kit modal opens, confirming it writes encrypted records +
      v3 vault, calls `POST /api/migration/finalize`, drops legacy tables, and
      navigates to the app; `#/transactions`, `#/reports`, `#/tags`, `#/rules`
      and `#/privacy` show the migrated data (including plaintext redaction
      patterns after unlock) with correct totals/tag assignments; raw legacy
      plaintext no longer exists in the database.
- [ ] `[browser]` Given pending legacy migration and a fresh env with a valid
      session cookie but no password (reload), and no trusted device yet, then
      the app logs out and redirects to `#/login` with notice
      `Sign in to encrypt your existing data.`; after signing in with the
      password the migration flow runs; a wrong password stops at the login
      error and leaves legacy tables untouched.
- [ ] `[browser]` Given pending migration with an unreadable legacy v2
      redaction vault, then migration still encrypts transactions/tags/rules/
      batches, skips the legacy rules, and shows the warning toast; the app
      remains usable.
- [ ] `[browser]` Given migration commit failure (e.g. a failing record batch
      request), then written records + vault are rolled back, legacy tables
      remain, the user sees an error and can retry by signing in again; no
      partial plaintext/legacy drop occurs.

### Browser — existing flows regression

- [ ] `[browser]` Updated `privacy.ui.test.js`, `import.ui.test.js`,
      `tagging.ui.test.js`, `reports.ui.test.js`, `transactions.ui.test.js`,
      `pagination.ui.test.js`, `auth.ui.test.js`, `ui-refresh.ui.test.js` and
      `network.ui.test.js` pass with encrypted-record fixtures and the removed
      vault lock/unlock assertions replaced by the login/trusted-device flow.
- [ ] `[browser-manual]` Human checklist: recovery kit file downloads and opens
      with readable Secret Key/instructions; trusted-device unlock after a
      real browser reload; `Forget this device` forces Secret Key entry on the
      next reload; visual layout of the recovery kit modal, `#device-card` and
      corrupt card matches the style guide.

## Task breakdown

1. **Backend — migration framework & schema.**
   - Add `src/server/db/migrations.js`: `schema_migrations` table, ordered
     append-only `MIGRATIONS` (`1 baseline`, `2 pii-redaction`,
     `3 zero-knowledge-store`), transactional runner, failure rollback,
     newer-version refusal, post-migration `VACUUM`/WAL checkpoint; wire into
     `openDatabase()` with `PRAGMA secure_delete = ON`/`foreign_keys = ON`;
     remove ad-hoc `resetLegacyRedactionVault`/`cleanupLegacyRawContent`/GC
     calls (logic moved into migrations). Migration `3` creates `app_meta`,
     `data_vault`, `encrypted_records`, detects legacy rows → pending, else
     drops legacy tables and marks done. Add `migrations.test.js` upgrade
     matrix fixtures (fresh, pre-009, 009, upgraded, failing migration, newer
     version).
2. **Backend — vault/records/migration routes.**
   - Add `src/server/routes/vault.js`, `records.js`, `migration.js` with
     validation/errors per §API contract and `Cache-Control: no-store`;
     register in `src/server/index.js`; update `session.get` (and flags) in
     `routes/session.js`.
   - Implement `POST /api/migration/finalize` drop/vacuum/checkpoint and
     `GET /api/migration/export`; remove legacy route files/registrations and
     unused server services (keep `auth.js`, db/lib helpers).
3. **Client — crypto, record codecs & format upgrades.**
   - Extend `util/crypto.js` (v3 2SKD key hierarchy incl. email-bound HKDF +
     XOR, record AAD, SHA-256, Secret Key format, legacy v2 derive,
     trusted-device wrap/unwrap/fingerprint); add `util/records.js` codecs and
     cross-record validation; add `util/upgrades.js` ordered client upgrade
     chains for record payload `v` and vault envelope `version` (with
     newer-version unsupported handling) and integrate into
     `encrypted-store.load`/vault load with persistence of upgraded records.
4. **Client — port domain logic to pure modules.**
   - Port `001`/`002`/`003`/`005` logic to `util/csv.js`, `util/import.js`,
     `util/tag-rules.js`, `util/reports.js`, `util/transactions.js` (AMD, no
     DB/server imports; async WebCrypto fingerprint); update unit tests to
     target these modules; keep existing `util/redaction.js`/`csv-scrub.js`.
5. **Client — vault component, store & migration mapping.**
   - Add `components/vault.js` (create/login/reload/migration/reset/trusted-
     device lifecycle; no lock/unlock UI), `components/encrypted-store.js`,
     `components/recovery-kit.js`, and migration mapping helper; remove
     `components/redaction-vault.js`.
6. **Client — API surface & boot guard.**
   - Update `js/api.js` (only `session`, `vault`, `records`, `migration`);
     update `router.js`/`main.js`/`util/session.js` for `vault.ensureReady()`
     + `store.load()` before mounting views, logout/expiry memory clearing,
     reload-without-trusted-device redirect, corrupt screen.
7. **Client — auth views & recovery kit modal.**
   - Update `views/auth.js` + `templates/login.hbs` (`#login-secret-key-group`,
     `#login-secret-key`, `#login-remember-device`, `#login-reset-data`,
     `#login-zk-note`), `templates/setup.hbs` (`#setup-zk-note`),
     `templates/partials/auth-hero.hbs` (`#auth-hero-zk`), `app.css`
     (`.auth-zk-note`/`.auth-hero-zk` using existing tokens),
     `templates/recovery-kit-modal.hbs`, setup/login create/migrate/unlock
     orchestration, download kit, failed-decryption reset flow.
8. **Client — views.**
   - Simplify `views/privacy.js`/`privacy.hbs` (local rules CRUD, local scrub,
     `#device-card`, updated info copy, remove locked/corrupt/password modals);
     rewrite `views/import.js` to local parsing/preview/commit with encrypted
     records; adapt `transactions.js`, `tags.js`, `rules.js`, `reports.js` to
     store + pure modules preserving DOM ids/events; add global corrupt view/
     reset modal templates; remove obsolete templates.
9. **Tests — unit & API.**
   - Add `vaultCrypto.test.js`, `records.test.js`, `migration.test.js`,
     `vault.route.test.js`, `records.route.test.js`,
     `migration.route.test.js`; update `session.route.test.js`; port existing
     server-service unit tests to client modules; remove legacy route specs.
10. **Tests — browser harness & suites.**
    - Update `tests/browser/env.js`/`fixtures.js` to seed a v3 vault, trusted
      device localStorage, encrypted records, and helpers to seed legacy
      tables/v2 vault; update all existing browser suites; add
      `vault.ui.test.js` and `migration.ui.test.js` per criteria; update
      network assertions.
11. **Docs.**
    - Update `AGENTS.md` (new API surface, schema/layout, zero-knowledge
      conventions, browser suites), `docs/style-guide.md` (recovery kit modal,
      device card, corrupt card usage), and the headers of `001`/`002`/`003`/
      `004`/`005`/`006`/`009` with pointers to this spec (004: session flags;
      009: superseded vault/lock/API clauses).

## Open questions

No blocking questions — the user decisions are settled: all app data
client-side encrypted, Secret Key with recovery kit and trusted-device
storage, current password login kept, legacy data/v2 vault migrated on next
login, no separate vault lock/unlock UI, reloads stay unlocked on a trusted
device.

Out of scope follow-ups, if ever requested: password change / Secret Key
rotation with DEK rewrap (`PUT /api/vault` rotation endpoint), per-object
sharing/multi-user encryption, encryption of record ids/count/timestamps, and
moving account login to SRP/PAKE so the password never reaches the server.
