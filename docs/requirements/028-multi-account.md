# 028 — Multi-account support (invite-only, operator-managed)

> Status: implemented
> Owner: javascript-architect
> Depends on: `004-auth.md`, `010-zero-knowledge-encryption.md`,
> `011-account-sessions-and-auth-refinements.md`,
> `012-remote-forget-and-session-sync.md`, `017-account-settings-theme-and-session-security.md`,
> `019-fly-io-deployment.md`, `021-security-hardening.md`,
> `022-trusted-device-key-storage.md`, `023-passkeys.md`,
> `026-github-actions-deploy.md`, `027-vendor-and-base-image-updates.md`
> Supersedes:
> - `004`'s single-account rule (`setup` is one-time, nothing is filtered by
>   owner); every install now has multiple accounts, each owning a disjoint
>   slice of the server data;
> - `010`'s one-row `data_vault` (`CHECK (id = 1)`) and owner-less
>   `encrypted_records`; both become owner-keyed;
> - `023`'s global passkey/recovery login (which used `getAccountRow()` and a
>   global `authMode`) — passkey options and login now identify an account by
>   email, and recovery codes are looked up globally by their `code_id`;
> - the `GET /api/session` response no longer exposes another account's
>   `authMode` / `vaultExists` / `migrationRequired` to unauthenticated
>   visitors.
> Related: `docs/style-guide.md`, `AGENTS.md`.
>
> **Revised by `029-remembered-device-and-operator-cli.md`** — the login page
> no longer always renders the Secret Key field: a remembered device stores a
> non-secret email hint (`buujai.rememberedAccount.v1`) that prefills the login
> email and hides `#login-secret-key-group`/`#login-remember-device` for that
> account; `#login-invite-only` is removed; the operator CLI's `list` includes
> pending invites, `revoke-invite` takes an email or id, `invite` replaces a
> pending invite and accepts `--email`, invite ids are labelled, invite links
> always print with a default base URL, and `fly.toml` sets
> `BUUJAI_PUBLIC_URL`. Read `029` as authoritative where it differs.
>
> **Revised by `045-login-passkey-and-account-ui-refinements.md`** — the
> `#/join` setup form has no `#setup-currency` field and new accounts start in
> CAD; public login/reset credential failures are always generic
> `401 INVALID_CREDENTIALS` `Invalid email or password` (no
> `SETUP_REQUIRED`/`PASSKEY_REQUIRED`); `PASSKEY_NOT_CONFIGURED` uses
> `Passkey sign-in failed.`; the passkey panel uses a subtle `Try another way`
> recovery link; the topbar account trigger is avatar-only (no
> `#nav-user-email`).

## Summary & motivation

Buujai is currently a **single-account** install: one `users` row created by a
one-time setup screen, one `data_vault` row hard-coded to `id = 1`, and one
owner-less `encrypted_records` table. A reset or account deletion wipes all
records because there is only one owner.

This spec makes an installation hold **multiple accounts**. Each account owns
its own encrypted vault, records, sessions, passkeys, recovery codes and
secure state; the server derives the owner **only from the session** on every
request and filters every query by it. One account can never read, change or
delete another account's data.

The product is **invite-only**: there is no self-serve signup and **no global
admin account or admin web UI**. Management is an operator CLI run on the
deployment's server, authenticated by having shell access to the server and its
SQLite file. The operator can create/revoke invites, list
accounts, suspend/unsuspend and delete accounts. The operator never sees
plaintext data — the zero-knowledge model is unchanged. Each account keeps its
own email-bound `2SKD(password, Secret Key, email)` vault, so the data model
extends cleanly.

**Hard gate (condition for inviting anyone):** every record, vault, session,
passkey, recovery code and migration endpoint must be owned and enforced by the
session account, with automated tests proving one account cannot read, change
or delete another account's data. The isolation matrix in §Acceptance criteria
must be fully green before any invite is shared.

## Goals

- **G1 — Multiple accounts per install.** Multiple `users` rows; each account
  has its own vault (`data_vault.user_id`), records (`encrypted_records.user_id`)
  and all other per-account state. No sharing between accounts.
- **G2 — Invite-only onboarding.** Account creation happens only by redeeming
  an operator-issued invite: a single-use, email-bound, expiring token. There is
  no public sign-up, no open first-run setup, and no web UI to manage invites.
- **G3 — Operator management CLI.** A server-side CLI (inside the Docker image)
  creates invites, lists invites/accounts, revokes invites, suspends, unsuspends
  and permanently deletes accounts. It has no web login and grants no account
  any extra access; it manages metadata only, never plaintext.
- **G4 — Strict owner isolation.** The authenticated session is the only source
  of the caller's account id. Every SQL statement, quota computation, error
  path and action is scoped to it. Missing / cross-account resources behave as
  not found or no-op and never leak existence or content.
- **G5 — Account lifecycle.** `suspend` blocks sign-in and revokes sessions but
  keeps data; `unsuspend` restores access; `delete` permanently removes only
  that account's vault, records, sessions, passkeys, recovery codes and user
  row. The owner self-delete keeps its existing password/step-up confirmation.
  `users.last_active_at` is recorded for manual inactivity review. There is **no
  automatic inactivity deletion** (no email transport exists to warn users).
- **G6 — Upgrade path.** Migration `9 — multi-account` adds owner columns and
  the `invites` table, maps the existing single account's vault/records to that
  account, and preserves all data.
- **G7 — Auth UI.** The app gains an invitee join page (`#/join`), a
  login page that works for any account (password or passkey, plus recovery
  codes), and per-account authenticated state. Existing protected views, the app
  shell and the reporting UI keep working unchanged over the caller's own
  record set.
- **G8 — Tests.** Route/API tests for invites, login, lifecycle and the full
  cross-account isolation matrix; unit tests for the CLI and migrations;
  happy-dom browser tests for join/login; updated/added e2e scenarios; and a
  smoke bench run for the owner-scoped records path.

## Non-goals

- **Self-serve signup**, open registration, invitation emails or in-app invite
  management. Invites are created only by the operator CLI.
- **Admin account, roles, permissions, impersonation or a global admin login.**
  No account can manage other accounts over HTTP.
- **Sharing data between accounts** or moving records/vaults between accounts.
- **Automatic inactivity deletion / retention jobs / warning emails.** The
  operator manually reviews `last_active_at` and deletes/suspends with the CLI.
- **Account transfer, email change, forgot-password via email, or reusing a
  Secret Key across accounts.** A lost Secret Key is still unrecoverable.
- **Multi-account "Remember this device" on one browser.** The trusted-device
  record is still the existing per-origin single `buujai.trustedDevice.v2`
  marker + IndexedDB `'vault'` key (`022`); signing into a different vault
  fingerprint requires that account's Secret Key (existing `load()` clears the
  marker on mismatch). This is documented, not redesigned.
- **Changing the zero-knowledge key hierarchy, record payload format, vault
  envelope format, session cookie format or CSRF/security headers.**
- **A new HTTP API for operator management.** The CLI talks to SQLite directly;
  no `/api/accounts`, `/api/invites` (management), `/api/admin` routes exist.
- **Making `data_vault`/`encrypted_records` ciphertext inspectable or adding
  server-side domain logic.**

## User stories & flows

- **As an operator**, I want to create an invite for a specific email address so
  that only that person can create an account.
- **As an invitee**, I want to open my invite link, choose a password, receive
  my recovery kit once and land in my own empty budget.
- **As a returning user**, I want to sign in with my password and Secret Key (or
  passkey / recovery code) with the same UX as before, on any account.
- **As an account owner**, I want every transaction, tag, rule, redaction rule,
  import batch, setting, vault and session to be mine alone.
- **As an operator**, I want to list accounts and their last activity, suspend
  an account, unsuspend it, or delete its data permanently — without any admin
  login or access to its plaintext.

### Flow A — Operator creates an invite (no HTTP)

1. The operator runs the CLI against the deployment database, e.g. on a dev
   machine: `BUUJAI_DB=tmp/dev.sqlite bun run accounts -- invite --email friend@example.com`
   (never point the CLI at the real `buujai.sqlite` in tests).
2. The CLI validates the email (trimmed/lower-cased), refuses if an account
   with that email already exists or an unexpired pending invite for that email
   already exists, generates a 32-byte random token (base64url), and stores
   only `sha256(token)` in `invites.code_hash` with `email`, `created_at`,
   `expires_at` (default 7 days, `--days 1..365`), optional `note`.
3. The CLI prints the invite link and the raw token **once**. The raw token is
   never written to SQLite, logs, or any HTTP response.
4. The operator sends the link/code out-of-band. Invite creation works even
   when the install has zero accounts (the first account is also invite-only).

### Flow B — Invitee joins (account + vault creation)

1. The invitee opens `https://<host>/#/join?code=<token>&email=<url-encoded-email>`
   (the email query is a convenience prefill; it is not required).
2. The router shows the **join** form (auth layout, `#setup-form`, same field
   IDs as the former setup form: `#setup-email`, `#setup-currency`,
   `#setup-password`, `#setup-password-confirm`, `#setup-submit`). No
   zero-knowledge card is rendered (`showZk=false`, as with the former setup).
3. The user confirms the invited email, enters and confirms a password (same
   15–200 code-point policy and blocklist as `021`), optionally picks currency,
   and submits.
4. `POST /api/session/setup` with `{ email, password, invite, userAgent }`:
   validates the payload, looks up the invite by `sha256(invite)`, verifies it
   is pending/not expired/not revoked, matches the email, and the email is not
   already registered; hashes the password; in one transaction re-checks the
   invite, inserts the `users` row, marks the invite used
   (`used_at`, `used_by_user_id`), creates the first session and updates
   `last_active_at`. Returns `201` and sets the session cookie.
5. The client creates the new vault exactly as the former setup flow did:
   `vault.prepareCreate(password, email)` generates the Secret Key, shows the
   mandatory recovery-kit modal (download required before Continue), saves the
   vault envelope (`PUT /api/vault`) and the default encrypted account settings,
   and lands on `#/` → `#/reports/<year>`.
6. Reusing the invite fails with `INVITE_USED`; an expired invite fails with
   `INVITE_EXPIRED`; an unknown/revoked invite fails with `INVITE_INVALID`; a
   different email fails with `INVITE_EMAIL_MISMATCH`.

### Flow C — Empty install (first account)

1. `GET /api/session` reports `setupRequired: true` (no `users` rows) but no
   route forces a first-run setup form.
2. The operator creates the first invite with the CLI and the operator (or the
   invited person) opens `#/join?code=...&email=...`.
3. The join flow in Flow B creates the only account. `setupRequired` then
   becomes `false`. There is no uninvited first-run account creation.
4. A visitor who lands on `#/login` on an empty install sees the normal login
   form plus an invite-only note; login cannot succeed until an account exists.

### Flow D — Login, sessions and per-account state

1. `#/login` always renders the email + password form (with the optional Secret
   Key field, see §UI spec), a "Sign in with passkey" control and the recovery
   code link. It does not depend on a global `authMode`.
2. Password login (`POST /api/session/login`) returns the authenticated account
   and sets the session cookie. The client unlocks that account's vault via
   `vault.afterLogin(...)` as before; on a device without a matching remembered
   key it uses the entered Secret Key and reports "Incorrect password or Secret
   Key." if it is missing/wrong.
3. Passkey login asks for the email first and then requests
   `passkeyOptions({ email })`; recovery-code login needs only the code
   (codes identify their account by `code_id`).
4. On reload, `GET /api/session` + `vault.ensureReady()` resolve the current
   session's account and vault; the encrypted store loads only that account's
   records.
5. Logout/session expiry clears the in-memory store and vault key; the next
   login may be a different account.

### Flow E — Operator management (CLI)

- `list` shows each account's id, email, status, created, last active, whether a
  vault exists, and its record count (no plaintext, no secrets).
- `invites` lists invites with their status (`pending`, `used`, `expired`,
  `revoked`); `revoke-invite <id>` marks an unused invite revoked.
- `suspend <email>` sets `status = 'suspended'`, sets `suspended_at` and deletes
  all of that account's sessions (data kept). `unsuspend <email>` restores
  `active`.
- `delete <email> --yes` permanently deletes only that account's data (see
  Flow F/§CLI). Without `--yes` it refuses (exit 2) and changes nothing.
- No admin account or admin screen exists.

### Flow F — Suspended account

1. After suspension, all existing sessions are deleted (and the auth gate also
   rejects any session whose user is not `active`).
2. Login with the correct password returns `403 ACCOUNT_SUSPENDED` ("This
   account has been suspended."); wrong credentials still return
   `401 INVALID_CREDENTIALS`, so the error does not reveal accounts without a
   valid password. Passkey and recovery-code sign-in return
   `403 ACCOUNT_SUSPENDED` after credential verification (recovery codes are
   not consumed before the suspended check).
3. The data remains in place; `unsuspend` followed by a normal sign-in restores
   access. `delete` is the only way to remove a suspended account's data.

### Flow G — Upgrade from a single-account install

1. Migration `9 — multi-account` runs on startup before serving requests.
2. The pre-existing `users` row gets `status='active'`, `suspended_at=NULL`,
   `last_active_at=created_at`.
3. The pre-existing `data_vault` row and every `encrypted_records` row are
   assigned to the lowest-id existing user (the install's only account). No
   ciphertext is touched or re-encrypted.
4. The existing account keeps signing in with the same email/password/Secret
   Key and keeps its data. Existing `sessions`, passkeys and recovery codes are
   already user-scoped and are preserved. `schema_migrations` records version
   9.
5. If a legacy install has vault/records but no user row, the migration fails
   (does not silently delete data). The operator resolves it manually.
6. The first (lowest-id) existing account is the **migration owner** for legacy
   plaintext tables (`app_meta.data_migration = 'pending'`); other accounts never
   see migration flags or migration endpoints.

### Flow H — Inactive account review (manual only)

- `last_active_at` is updated on account creation, on every successful sign-in
  (password/passkey/recovery/setup) and on session activity (the existing 60 s
  lazy session touch and `POST /api/session/activity`).
- The operator runs `accounts list [--inactive-days N]` to find dormant
  accounts (`last_active_at < now - N days`) and manually chooses `suspend` or
  `delete`. Nothing runs automatically; there is no retention job and no
  warning email.

## Domain model

Every row that contains user data or grants access to user data has an owner
column (`user_id`). Owner ids are **always** derived from the authenticated
session, never from request data. The server never reads owner ids from bodies,
query strings or paths.

### `users` (existing table, added columns)

| Field | Type | Required | Notes |
| ----- | ---- | -------- | ----- |
| `id` | integer PK autoincrement | yes | existing |
| `email` | text UNIQUE | yes | existing; stored trimmed/lower-case |
| `password_hash` | text | yes | existing; `''` for passkey-mode accounts |
| `created_at` | text | yes | existing ISO-8601 UTC |
| `idle_timeout_minutes` | integer NULL | no | existing (`017`); per account |
| `failed_login_attempts` / `locked_until` | integer / text | no | existing (`021`); per account |
| `webauthn_user_handle` | text NULL | no | existing (`023`) |
| `status` | text NOT NULL DEFAULT `'active'` | yes | `'active'` \| `'suspended'`; checked in code |
| `suspended_at` | text NULL | no | ISO-8601 UTC when suspended |
| `last_active_at` | text NULL | no | ISO-8601 UTC; backfilled to `created_at`; kept by login/session activity |

### `invites` (new table)

| Field | Type | Required | Notes |
| ----- | ---- | -------- | ----- |
| `id` | integer PK autoincrement | yes | CLI/listing id |
| `code_hash` | text NOT NULL UNIQUE | yes | 64-char lowercase hex `sha256(rawToken)`; raw token never stored |
| `email` | text NOT NULL | yes | normalized (trimmed/lower-case) invitee email |
| `note` | text NULL | no | operator note (≤200 chars), never shown to invitees |
| `created_at` | text NOT NULL | yes | ISO-8601 UTC |
| `expires_at` | text NOT NULL | yes | ISO-8601 UTC; default `created_at + 7 days` |
| `used_at` | text NULL | no | set when redeemed (single-use) |
| `used_by_user_id` | integer NULL REFERENCES users(id) ON DELETE SET NULL | no | account created from this invite |
| `revoked_at` | text NULL | no | set by CLI revoke; revoked invites are unusable |

Indexes: `code_hash` unique; `email`.

Invite **status** is derived (not stored): `revoked` if `revoked_at` is set,
else `used` if `used_at` is set, else `expired` if `expires_at <= now`, else
`pending`.

### `data_vault` (rebuilt with owner primary key)

| Field | Type | Required | Notes |
| ----- | ---- | -------- | ----- |
| `user_id` | integer PK REFERENCES users(id) ON DELETE CASCADE | yes | one vault per account; replaces `id = 1` |
| `version` | integer | yes | `3` (unchanged) |
| `alg` / `kdf` / `iterations` / `salt` / `iv` / `ciphertext` | — | yes | unchanged `010`/`022` envelope fields |
| `created_at` / `updated_at` | text | yes | ISO-8601 UTC |

There is no global `id = 1` row any more. All reads/writes/upserts use
`WHERE user_id = ?` / `ON CONFLICT(user_id)`.

### `encrypted_records` (rebuilt with owner scoped primary key)

| Field | Type | Required | Notes |
| ----- | ---- | -------- | ----- |
| `user_id` | integer NOT NULL REFERENCES users(id) ON DELETE CASCADE | yes | owner derived from session |
| `id` | text NOT NULL | yes | `^[0-9a-f]{32}$` (client generated) |
| `iv` | text NOT NULL | yes | unchanged |
| `ciphertext` | text NOT NULL | yes | unchanged |
| `updated_at` | text NOT NULL | yes | unchanged |

Primary key `(user_id, id)`; list ordering within an account is `ORDER BY id`.
The same record id may exist for two accounts without conflict; each has its
own ciphertext and the client AAD `buujai-record-v1:<id>` is unchanged (DEKs are
per-account). No owner-less rows.

### Other per-account tables

- `sessions.user_id` (existing), `webauthn_credentials.user_id` (existing),
  `webauthn_challenges.user_id` (existing), `recovery_codes.user_id` (existing)
  — all queries and updates stay/add `WHERE user_id = ?`; no rows are shared.
- `app_meta` remains install-global (`data_migration` etc.). The legacy
  plaintext tables belong to the **migration owner** only (lowest-id user).
- Each account's encrypted `account_settings` record (currency + idle timeout)
  already lives in `encrypted_records` and is therefore per-account once the
  records are owner-scoped.

### Ownership rules (binding)

1. The authenticated session is the only source of the caller's account id
   (`ctx.user.id`). No route accepts `user_id`/`owner` from the client.
2. Every SQL read/write/delete on `data_vault`, `encrypted_records`, `sessions`,
   `webauthn_*`, `recovery_codes` includes `user_id = ctx.user.id` (the
   `users` row itself is located by `ctx.user.id` or, for login/reset, by the
   submitted email before authentication).
3. `GET /api/records/:id` on another account's record returns
   `404 RECORD_NOT_FOUND`; `DELETE /api/records/:id` is a `204` no-op that does
   not touch the other account's row; `PUT` writes only the caller's own
   `(user_id, id)` row. Batch and quota computations use only the caller's rows.
4. The quota constants (`MAX_TOTAL_RECORDS`, `MAX_TOTAL_CIPHERTEXT_CHARS`, and
   the handler `recordQuota` override) are **per account**: one account's usage
   never affects another account's quota. (An operator-created account count
   remains bounded by invite issuance.)
5. `POST /api/vault/reset` (public, password-confirmed) and
   `POST /api/vault/reset/passkey` delete only the matching/authenticated
   account's vault, records and sessions.
6. `POST /api/account/delete` and CLI `delete` remove only that account's rows
   (including passkeys, challenges and recovery codes) plus the `users` row.
7. Only the migration owner can see `migrationRequired:true` or call
   `/api/migration/*`; all other accounts get `false` / `403 MIGRATION_OWNER_ONLY`.
8. If a user row is deleted, `invites.used_by_user_id` is set `NULL` (via FK or
   explicit update); invite history is not needed to authorize anything.
9. No endpoint or service may cache decrypted data or cross-account results in
   process-global state. The in-process rate limiters and step-up store are
   already keyed by account/client and stay so.

### Migration `9 — multi-account`

Append to `src/server/db/migrations.js` (never edit versions 1–8):

1. `ALTER TABLE users ADD COLUMN status TEXT NOT NULL DEFAULT 'active'`;
   `ADD COLUMN suspended_at TEXT`; `ADD COLUMN last_active_at TEXT`
   (guarding each with a `columnsOf` check for idempotency in tests);
   `UPDATE users SET last_active_at = created_at WHERE last_active_at IS NULL`.
2. `CREATE TABLE IF NOT EXISTS invites (...)` as above + indexes.
3. Determine `ownerId = SELECT id FROM users ORDER BY id ASC LIMIT 1` (or
   `NULL` when there are no users).
4. Rebuild `data_vault` with `user_id` PK:
   - if `SELECT COUNT(*) FROM data_vault` > 0 and `ownerId` is null → throw a
     migration error (never silently discard a vault);
   - create `data_vault_new`; copy each old row with `user_id = ownerId`;
     drop old; rename.
5. Rebuild `encrypted_records` with `(user_id, id)` PK:
   - if `SELECT COUNT(*) FROM encrypted_records` > 0 and `ownerId` is null →
     throw a migration error;
   - create `encrypted_records_new`; copy every old row with `user_id = ownerId`;
     drop old; rename.
6. Leave `sessions`, `webauthn_*`, `recovery_codes`, `app_meta`, legacy tables
   untouched (they either already have `user_id` or are install-global).
7. Migration name `multi-account`, version `9`; `LATEST_MIGRATION_VERSION`
   becomes 9. Existing tests asserting 8 migrations must become 9.

Also add `PRAGMA busy_timeout = 5000;` in `src/server/db/index.js#openDatabase`
so the operator CLI can write while the server is running; CLI write errors
must still surface clearly.

## API contract

- Base path `/api`; `004` session gate, `021` CSRF/origin, body caps, content
  type and security headers all apply.
- **Public routes (no session):** `GET /api/session`, `POST /api/session/setup`,
  `POST /api/session/login`, `POST /api/session/logout`,
  `POST /api/session/passkey/options`, `POST /api/session/passkey/verify`,
  `POST /api/session/recovery/login`, `POST /api/vault/reset` (password
  confirmed). Every other route requires a session and has `ctx.user`.
- All handlers receive `{ db, user, session, ... }`; **`user.id` is the only
  owner used**. Success `{ data }`; error `{ error: { code, message } }`;
  responses `Cache-Control: no-store`.
- A session whose `users.status !== 'active'` is rejected as `401
  UNAUTHENTICATED` by the gate (the CLI also deletes the sessions on suspend).
- `GET /api/session` never returns another account's flags or any account's
  data to an unauthenticated caller; see below.

### `GET /api/session`

- **Frontend call:** `api.session.get()`
- **Response `200`:**
  ```json
  {
    "data": {
      "authenticated": false,
      "forgotten": false,
      "setupRequired": false,
      "user": null,
      "expiresAt": null,
      "idleTimeoutMinutes": 30,
      "authMode": null,
      "vaultExists": false,
      "migrationRequired": false
    }
  }
  ```
  - `setupRequired` is `true` iff `SELECT COUNT(*) FROM users = 0`.
  - Unauthenticated (`authenticated:false`, or a forgotten tombstone):
    `user:null`, `expiresAt:null`, `authMode:null`, `vaultExists:false`,
    `migrationRequired:false`, `idleTimeoutMinutes` = default 30 (unless a
    forgotten tombstone/first-run; same default). A forgotten tombstone still
    returns `forgotten:true`. **The old behaviour of exposing the install's
    `vaultExists`/`migrationRequired`/`authMode` while unauthenticated is
    removed.**
  - Authenticated: `user` `{id,email,createdAt}` from the session; `vaultExists`
    = `SELECT 1 FROM data_vault WHERE user_id = ?`; `migrationRequired` =
    global `data_migration === 'pending'` **and**
    `user.id === (lowest users.id)`; `idleTimeoutMinutes` = that user's value;
    `authMode` = `resolveAuthMode(db, user.id)` (`'password'|'passkey'|null`).
  - `forgotten:true` only for a revoked tombstone cookie; no user data.

### `POST /api/session/setup`

- **Frontend call:** `api.session.setup({ email, password, invite, userAgent })`
- **Auth:** public. Used for **every** account creation (invite-only); there is
  no uninvited first-run path and no `SETUP_CLOSED` response.
- **Request:** JSON object:
  ```json
  { "email": "friend@example.com", "password": "…", "invite": "<raw token>", "userAgent": "…" }
  ```
  `email` (required), `password` (required; 15–200 code points; blocklist),
  `invite` (required; string, trimmed, 1–512 chars), `userAgent` (optional
  string ≤512; same `INVALID_USER_AGENT` validation as login).
- **Validation order / errors:**
  - invalid email → `422 INVALID_EMAIL`; invalid password/length →
    `422 INVALID_PASSWORD`; blocked password → `422 PASSWORD_BLOCKED`;
    missing/invalid `invite` type or empty → `422 INVITE_REQUIRED`;
    invalid `userAgent` → `422 INVALID_USER_AGENT`.
  - invite not found or `revoked_at` set → `403 INVITE_INVALID`;
    `used_at` set → `409 INVITE_USED`;
    `expires_at <= now` → `410 INVITE_EXPIRED`;
    normalized email ≠ invite email → `409 INVITE_EMAIL_MISMATCH`;
    `users.email` already exists → `409 EMAIL_IN_USE`.
  - Wrong content type / oversized body / malformed JSON → the existing
    `415`/`413`/`400` responses.
- **Behaviour:** validate, look up invite by `sha256(invite)`, hash the password
  outside the write transaction, then in one transaction re-check the invitation
  (still pending/unexpired/unused, email match) and email uniqueness, insert
  the `users` row (`status='active'`, `last_active_at=now`), update the invite
  `used_at=now, used_by_user_id=id`, backfill legacy `transactions.user_id` only
  when this is the first user (existing `010` behaviour), create the session
  (cookie) and return.
- **Response `201` + `Set-Cookie`:**
  ```json
  { "data": { "user": { "id": 2, "email": "friend@example.com", "createdAt": "…" },
              "expiresAt": "…", "idleTimeoutMinutes": 30, "authMode": "password" } }
  ```
- The raw invite token is never returned, logged or stored; only its hash is
  stored. Concurrent redemptions of the same invite produce exactly one `201`
  and one `409 INVITE_USED`/`410` (transaction re-check).

### `POST /api/session/login`

- **Frontend call:** `api.session.login({ email, password, userAgent })`
- Unchanged from `004`/`021`/`023` except:
  - after verifying the password (or dummy verify for an unknown email), an
    account with `status='suspended'` returns `403 ACCOUNT_SUSPENDED`
    ("This account has been suspended.") and creates no session; wrong
    password still returns `401 INVALID_CREDENTIALS`;
  - passkey accounts keep `409 PASSKEY_REQUIRED`;
  - session creation sets/refreshes `users.last_active_at`;
  - the response is `{ user, expiresAt, idleTimeoutMinutes, authMode:'password' }`
    for that account (no cross-account fields).
- Existing lockout/rate-limit/password rules are unchanged and remain per
  account.

### `POST /api/session/passkey/options`

- **Frontend call:** `api.session.passkeyOptions({ email })`
- **Auth:** public.
- **Request:** `{ "email": "friend@example.com" }` (only `email`; body must be
  a JSON object). Missing/malformed email → `422 INVALID_EMAIL`.
- **Behaviour:** normalize/lookup the account by email. Unknown email, or an
  account with no passkey credentials, both return the same
  `409 PASSKEY_NOT_CONFIGURED` ("No passkey is configured for this account.")
  — no account enumeration difference. A matching account's credentials are
  passed as `allowCredentials` for this account only and the challenge row is
  created for `user.id`. A suspended account returns `403 ACCOUNT_SUSPENDED`.
- **Response `200`:** `{ challengeId, publicKey }` (unchanged shape).
- **Errors:** `422 INVALID_EMAIL`/`INVALID_REQUEST`, `409 PASSKEY_NOT_CONFIGURED`,
  `403 ACCOUNT_SUSPENDED`, existing challenge-issue `429`, general limiter.
- The former no-body `getAccountRow(db)` lookup is removed.

### `POST /api/session/passkey/verify`

- **Frontend call:** `api.session.passkeyVerify({ challengeId, response })`
- **Auth:** public. Unchanged request/response shape (`{ user, expiresAt,
  idleTimeoutMinutes, authMode:'passkey' }`) and cookie.
- **Behaviour:** resolve the `challengeId` row (purpose `login`) to get its
  `user_id`; load that account and its credential (`findCredentialById(account.id,
  credentialId)`); check the account is not suspended (`403
  ACCOUNT_SUSPENDED`); consume the single-use challenge for that account;
  verify the assertion with the account's `webauthn_user_handle`; update
  credential use; create the session and update `last_active_at`.
- **Errors:** existing `422 CHALLENGE_INVALID`/`CHALLENGE_EXPIRED`,
  `401 PASSKEY_VERIFICATION_FAILED`, `403 ACCOUNT_SUSPENDED`, `429`.

### `POST /api/session/recovery/login`

- **Frontend call:** `api.session.recoveryLogin({ code })`
- **Auth:** public. **No email or account id in the request.**
- The code's first 8 hex chars (`code_id`, globally UNIQUE in `recovery_codes`)
  identify the account row; verify the `secret_hash` timing-safely as today.
  Look up the account by `user_id`; if missing/invalid → `401
  INVALID_RECOVERY_CODE`; if `status='suspended'` → `403 ACCOUNT_SUSPENDED`
  **before** consuming the code; if the account has no passkey credentials →
  `409 PASSKEY_NOT_CONFIGURED`; otherwise consume the code and create the
  recovery-login session (response shape unchanged from `023`, including
  `recoveryCodeUsed` and `recoveryCodesRemaining`, `authMode:'passkey'`).
- Rate-limit subject `recovery-login` stays keyed by `{ userId, clientKey }`.

### `POST /api/session/verify`, `POST /api/session/activity`, `POST /api/session/logout`

- `verify`: unchanged; checks the authenticated account's password.
- `activity`: updates the caller's session `last_seen_at` **and** the caller's
  `users.last_active_at`.
- `logout`: deletes only the current session (by token hash), clears the cookie.

### Vault

#### `GET /api/vault`

- **Frontend call:** `api.vault.get()`
- Authenticated; reads only `SELECT * FROM data_vault WHERE user_id = ?`.
  Response shape unchanged (`exists:false` with
  `migrationRequired: <owner flag>`, or the fields + `updatedAt` +
  `migrationRequired`). `migrationRequired` is true only for the migration
  owner when `data_migration='pending'`.
- **Errors:** `401 UNAUTHENTICATED`, `500`.

#### `PUT /api/vault`

- **Frontend call:** `api.vault.save({ version, alg, kdf, iterations, salt, iv, ciphertext })`
- Validation unchanged. Upserts `data_vault` for `user_id = ctx.user.id`
  (`ON CONFLICT(user_id)`); response same as `GET`. Cannot write another
  account's vault.

#### `POST /api/vault/reset`

- **Frontend call:** `api.vault.reset({ email, password })`
- Public, password-confirmed (unchanged from `021`/`023`), except it deletes
  **only the matching account's** rows: `data_vault WHERE user_id = ?`,
  `encrypted_records WHERE user_id = ?`, `sessions WHERE user_id = ?`. A
  suspended account returns `403 ACCOUNT_SUSPENDED` after password verification;
  a passkey account still returns `409 PASSKEY_REQUIRED`. Does not touch any
  other account, `users`, or `app_meta`. Clears the cookie. `204`.

#### `POST /api/vault/reset/passkey`

- **Frontend call:** `api.vault.resetPasskey({ stepUpToken })`
- Authenticated passkey account + step-up (unchanged), deleting only the
  caller's vault/records/sessions; clears the cookie; clears step-up. `204`.

### Encrypted records

All endpoints require a session and use `const userId = ctx.user.id`.

#### `GET /api/records`

- Query `limit` (1–1000, default 500) and `cursor` (valid record id) as before.
  `WHERE user_id = ? AND id > ? ORDER BY id ASC LIMIT ?` (or no cursor). Response
  shape unchanged; only the caller's rows and `nextCursor`.

#### `GET /api/records/:id`

- `SELECT * FROM encrypted_records WHERE user_id = ? AND id = ?`; not found
  (including another account's id) → `404 RECORD_NOT_FOUND`. `422
  INVALID_RECORD_ID` still precedes the lookup.

#### `PUT /api/records/:id`

- Upserts `(user_id, id)` for the caller; quota check per account; response
  shape unchanged. Writing an id that exists in another account writes only
  the caller's row (does not change the other row).

#### `DELETE /api/records/:id`

- `DELETE FROM encrypted_records WHERE user_id = ? AND id = ?`; always `204`
  for a valid id (idempotent), never deletes another account's row.

#### `POST /api/records/batch`

- Validation/limits unchanged. Totals (`currentTotals(userId)`) and existing
  lengths (`existingCipherLengths(userId, ids)`) are computed for the caller
  only; deletes/upserts carry `user_id`. Cross-account ids never count toward or
  change the caller's rows. Response `{ put, deleted }` counts only the
  caller's affected rows.

#### Quota

- `MAX_TOTAL_RECORDS` (250 000) and `MAX_TOTAL_CIPHERTEXT_CHARS` (268 435 456)
  are **per account**; the `recordQuota` handler option is applied per account
  in tests. Exceeding the caller's quota returns `413 STORAGE_QUOTA_EXCEEDED`
  without affecting other accounts.

### Migration

#### `GET /api/migration/export`

- Authenticated. If `data_migration !== 'pending'` → `409 MIGRATION_NOT_REQUIRED`.
  If pending and `ctx.user.id !== migrationOwnerId(db)` → `403
  MIGRATION_OWNER_ONLY`. Otherwise the existing 15-minute fresh-session rule
  (`403 MIGRATION_EXPORT_EXPIRED`) and snapshot response apply. Only the
  migration owner receives the legacy snapshot.

#### `POST /api/migration/finalize`

- Authenticated. If pending and not the migration owner → `403
  MIGRATION_OWNER_ONLY` (legacy tables stay intact). If pending and owner:
  requires `data_vault WHERE user_id = owner` (`409 VAULT_MISSING` otherwise),
  drops the legacy tables, sets `data_migration='done'` (existing secure delete
  / vacuum behaviour), returns `{ migrationRequired: false }`. If already done:
  idempotent `200`.

### Passkeys, sessions, account (existing routes; ownership fixes)

- `GET /api/passkeys` returns only the caller's credentials, remaining recovery
  codes, and `authMode: resolveAuthMode(db, ctx.user.id)`.
- `POST /api/passkeys/register/options|verify`, `POST /api/passkeys/step-up/*`,
  `POST /api/passkeys/recovery-codes/regenerate`, `DELETE /api/passkeys/:id` are
  scoped to `ctx.user.id`; the migration-pending registration block applies
  only to the migration owner. Another account's passkey id → `404
  PASSKEY_NOT_FOUND`.
- `GET /api/sessions`, `DELETE /api/sessions/:id`,
  `POST /api/sessions/:id/forget` already filter by `user_id`; add/keep the
  same scoping and make another account's session id a `404 SESSION_NOT_FOUND`
  (never a 403 with detail).
- `PUT /api/account/idle-timeout`, `POST /api/account/password` and `POST
  /api/account/delete` affect only the caller. Vault updates in password change
  upsert by `user_id`; session revocation deletes only the caller's other
  sessions. `deleteAccountData(db, userId)` deletes only that owner's rows
  (`encrypted_records`, `data_vault`, `sessions`, `webauthn_challenges`,
  `recovery_codes`, `webauthn_credentials`, `users`) and, if the deleted account
  is the migration owner with `data_migration='pending'`, finalizes/drops the
  legacy tables (with `app_meta='done'`); it must not drop legacy tables when a
  non-owner is deleted.

### Error codes added/changed

| Code | Status | When |
| ---- | ------ | ---- |
| `INVITE_REQUIRED` | 422 | `POST /api/session/setup` without a non-empty `invite` |
| `INVITE_INVALID` | 403 | unknown or revoked invite token |
| `INVITE_EXPIRED` | 410 | invite `expires_at <= now` |
| `INVITE_USED` | 409 | invite already consumed |
| `INVITE_EMAIL_MISMATCH` | 409 | invite email ≠ submitted email |
| `EMAIL_IN_USE` | 409 | an account with the email already exists |
| `ACCOUNT_SUSPENDED` | 403 | suspended account login/passkey/recovery/vault-reset/session |
| `MIGRATION_OWNER_ONLY` | 403 | non-owner calls `/api/migration/*` while pending |
| `PASSKEY_NOT_CONFIGURED` | 409 | passkey options/recovery for an unknown/no-passkey account (same message) |
| `SETUP_CLOSED` | — | **removed** (setup is invite-gated; never returned) |

`404 RECORD_NOT_FOUND`, `404 PASSKEY_NOT_FOUND`, `404 SESSION_NOT_FOUND` and
`204` no-op deletes are used for cross-account access exactly as for
non-existent resources.

### `api` module mapping

Only two client method signatures change; everything else stays 1:1 with the
existing REST routes:

```js
api.session.setup({ email, password, invite, userAgent }) // POST /api/session/setup
api.session.passkeyOptions({ email })                     // POST /api/session/passkey/options
```

`api.vault.*`, `api.records.*`, `api.migration.*`, `api.account.*`,
`api.sessions.*`, `api.passkeys.*` keep their shapes. No client API method ever
passes an owner id. The account-management operations are **not** in `api` (they
are CLI only).

## Operator CLI

### Location & packaging

- Implementation: `src/server/cli/accounts.js` (CLI entry; `import.meta.main`)
  plus reusable operations in `src/server/services/accounts.js` (or functions
  exported from the CLI module; keep them pure/testable with a `db` argument and
  injected `now`). The CLI lives under `src/` so the existing Dockerfile
  (`COPY src ./src`) includes it with **no image or `.dockerignore` change**.
- `package.json`: add `"accounts": "bun src/server/cli/accounts.js"` for local
  contributor use (`bun run accounts -- <command> ...`).
- Database target: `process.env.BUUJAI_DB || 'buujai.sqlite'` (same as the
  server); the production image sets `BUUJAI_DB=/data/buujai.sqlite`. Use
  `openDatabase(path)` (runs pending migrations, `busy_timeout`) when the CLI
  opens the file. Tests call the exported operations with an in-memory DB — no
  test ever opens the real database.
- The CLI recognizes `--help` and a per-command usage line. It never starts an
  HTTP server and exposes **no** HTTP admin route. Authentication is the
  operator's shell access to the server/DB; no account is privileged.

### Commands

| Command | Behaviour |
| ------- | --------- |
| `invite <email> [--days N] [--note TEXT] [--base-url URL]` | Normalize/validate the email; refuse if a `users` row already has that email or if a pending (unused, unrevoked, unexpired) invite exists for that email. Create an invite (`days` default 7, integer 1–365; `note` ≤200 chars). Print the invite id, expiry, raw token **once**, and (if a base URL is available from `--base-url` or `BUUJAI_PUBLIC_URL`) a link `"<base>/#/join?code=<token>&email=<url-encoded-email>"`. |
| `invites [--json]` | List every invite: id, email, status (`pending`/`used`/`expired`/`revoked`), created, expires, used/revoked timestamps, used-by user id. Never prints tokens/hashes. |
| `revoke-invite <id>` | Mark a pending invite revoked; error (exit 1) if unknown, already used, already revoked or expired. |
| `list [--json] [--inactive-days N]` | List accounts: id, email, status, created, last active (`COALESCE(last_active_at, created_at)`), vault (yes/no), record count. `--inactive-days N` filters to accounts whose last activity is older than N days (`N` positive integer). Sorted by id. |
| `suspend <email>` | Set `status='suspended'`, `suspended_at=now`, delete all of that account's sessions (report how many). Idempotent message if already suspended; exit 1 if no such account. |
| `unsuspend <email>` | Set `status='active'`, `suspended_at=NULL`. Idempotent if already active; exit 1 if no such account. |
| `delete <email> --yes` | Without `--yes`: print that `--yes` is required and exit 2 with no changes. With `--yes`: delete that account's vault, records, sessions, webauthn credentials/challenges, recovery codes and user row via the same cleanup as `deleteAccountData`; if it is the migration owner with pending legacy tables, finalize/drop them (same rule as account self-delete). Other accounts are untouched. Print deleted account id/email and affected counts. Exit 1 if no such account. |
| `help` | Usage + command list. |

### Invite code format

- Raw token: `generateToken()` from `services/auth.js` (32 random bytes,
  base64url, 43 chars). Only `hashToken(token)` (sha256 hex) is persisted.
- The token is printed only by the `invite` command. Tests must assert the DB
  contains no raw token for every account/invite row.
- The invite link uses the app's hash route: `#/join?code=<token>&email=<email>`.

### Exit codes & output discipline

- `0` success; `1` command error (not found, email in use, invite used, etc.);
  `2` usage error (missing/unknown argument, invalid `--days`, missing `--yes`
  on delete, invalid base URL).
- Errors go to stderr prefixed `Error:`; success goes to stdout. Output never
  contains a raw Secret Key, vault ciphertext, record content or session token.
  Raw invite tokens appear only in `invite` output.
- The CLI operations return plain data objects so tests can assert them without
  parsing stdout; the CLI formatting is a thin layer over the service.

## CSV import / tagging / reporting

No server-side or format changes. The client CSV importer, tagging rule engine,
reductions, reports and redaction scrub continue to run over the **current
session's** decrypted record set (`encrypted-store.load()` now receives only the
owner's records from `GET /api/records`). Each account's records are isolated
by the server; cross-account FK/reference validation is unchanged because the
store only ever sees one account's rows. The zero-knowledge rule still holds:
the server never sees titles, amounts, dates, tags, rules, filenames or CSV.

## UI spec

### Routes and guard

- Add the public auth route `#/join` (join form; see below). `#/setup` becomes
  a redirect to `#/join` for old bookmarks when unauthenticated (authenticated
  visitors go to `#/` per the guard below); it no longer renders a form.
- Auth pages are `#/login` and `#/join`; both use the split auth layout with the
  shell hidden (`isAuthPath` includes both).
- Router guard:
  - authenticated on `#/login`, `#/join` or `#/setup` → redirect to `#/`;
  - unauthenticated on `#/join` or `#/login` → allow;
  - unauthenticated on `#/setup` → redirect to `#/join`;
  - unauthenticated elsewhere → `#/login?next=<url-encoded hash>` (unchanged);
  - `setupRequired` no longer forces `#/setup`. `GET /api/session` still reports
    it (and the login page shows an invite-only note when true).
- `safeNext` treats `/join` and `/setup` like `/login` (never redirect back to
  them after sign-in).
- Remove `handleSetupRequired` forced routing; keep forgotten-session handling.

### Join page (`#/join`)

- Uses `templates/setup.hbs` in join mode (`auth.js` mode `'join'`). Keep the
  existing IDs to preserve browser-test conventions:
  `#setup-form`, `#setup-email`, `#setup-currency`, `#setup-password`,
  `#setup-password-confirm`, `#setup-submit`, `#auth-error`.
- Copy: heading "Join Buujai", subtitle "Create your account with your invite."
  (no `#setup-zk-note`; `auth-hero` gets `showZk=false` like the former setup).
- Parse `code` and `email` from the hash query
  (`window.location.hash` after `?` via `URLSearchParams`). Prefill
  `#setup-email` with `email` (template `value`) and keep `code` in the auth
  view (do not render the token into the DOM). The email remains editable; the
  server enforces the bind.
- Submit calls `api.session.setup({ email, password, invite, userAgent })`.
  On success run the existing `vault.prepareCreate(password, email)` recovery-kit
  /vault-creation flow (unchanged), then `session.setUser(...)` and navigate to
  `#/` (or the `next` target). Validation (email present, passwords match, 15
  char policy) happens client-side before the API call, as on the former setup.
- Server errors (`INVITE_*`, `EMAIL_IN_USE`, password/email validation) are
  shown in `#auth-error`; stay on `#/join`. No session is created.
- Opening `#/join` without `code` is allowed; submitting sends an empty invite
  and shows `#auth-error` from the server (`INVITE_REQUIRED`).
- After a successful join, `#/join` redirects to `#/` for the authenticated
  user (guard above).

### Login page (`#/login`)

- The page **always** renders `#login-form` if the account is not in a
  post-passkey unlock/create state. There is no global auth-mode switch.
- `#login-form` fields: `#login-email`, `#login-password`, the Secret Key group
  (`#login-secret-key-group` / `#login-secret-key`) **always rendered** with a
  hint such as "Only needed on a new device or after your device was
  forgotten." and the existing `#login-remember-device` checkbox; submit
  `#login-submit` (spinner/disabled while in flight).
- Since the server no longer exposes `vaultExists`/`authMode` before login, the
  former `showSecretKeyField()` / `state.authMode === 'passkey'` gating is
  removed. The viewer can leave the Secret Key blank when the device already has
  a matching remembered key; `vault.afterLogin` uses the device key and never
  requires the field. If no matching device key exists and the field is blank,
  the existing `INVALID_SECRET_KEY` error path shows "Incorrect password or
  Secret Key." and the reset link; entering the Secret Key succeeds. Do not
  call `crypto.normalizeSecretKey('')` when the input is empty — pass `null`.
- Below the form render `#login-passkey-panel` (with
  `#login-passkey-button` "Sign in with passkey" and `#login-recovery-link`
  "Use a recovery code") unconditionally. `#login-passkey-button` reads the
  email from `#login-email`; if empty, show "Enter your email address first."
  in `#auth-error` without an API call. Otherwise call
  `api.session.passkeyOptions({ email })` and continue the existing waiting
  overlay / credential / `passkeyVerify` / vault flow. Hidden while the recovery
  form is open (`recoveryOpen` → the panel is `d-none`, recovery form shown).
- **Recovery state is mutually exclusive with the password form too:** while
  `recoveryOpen` is true, **both** `#login-form` (email, password, Secret Key,
  remember-device, `#login-submit`) and `#login-passkey-panel` are hidden
  (`d-none`); only `#login-recovery-form` is shown. Toggling recovery must not
  destroy the typed email/password/Secret Key values — hiding/showing the
  existing nodes (not re-rendering the whole form) preserves them, and
  `#login-recovery-back` restores `#login-form` and `#login-passkey-panel`,
  clears `#auth-error`, and clears `#login-recovery-code`. `#login-form` and
  `#login-passkey-panel` are never visible together with the recovery form.
- `#login-recovery-form` (shown by the recovery link) keeps `#login-recovery-code`,
  `#login-recovery-submit`, `#login-recovery-back`, and calls
  `api.session.recoveryLogin({ code })` (no email). Its result goes through
  `handlePasskeyLoginData` / `vault.afterPasskeyLogin` exactly as today.
- When `setupRequired` is true, show an invite-only note (e.g.
  `#login-invite-only`: "Buujai is invite-only. Open the invite link you were
  sent to create an account."). The login API still cannot create an account.
- The post-passkey `#vault-unlock-form` (password + Secret Key + remember
  device) and `#vault-create-form` remain as in `023`; `viewState` (`login` /
  `unlock` / `create`) replaces the old `passkeyMode` gating. `#vault-unlock`
  states are used only after a passkey/recovery sign-in.
- The reset/lost-Secret-Key modal (`openResetModal`) uses passkey mode based on
  the current sign-in flow (local `viewAuthMode === 'passkey'` after a
  passkey/recovery login), not `GET /api/session.authMode` (which is `null` when
  unauthenticated). Password login failures keep using the public
  password-confirmed reset.
- On successful password login: call `api.session.login`, then
  `vault.afterLogin(password, { secretKey: canonicalOrNull, rememberDevice,
  email })` as today; set `session.setUser(user, expiresAt, idleTimeoutMinutes,
  'password')`. The existing statuses (`ready` / `create` / `migration` /
  `corrupt` / `unsupported`) and recovery-kit modal flow are unchanged.
  `#login-remember-device` stays checked by default when supported. The
  existing "stale form" behaviour (if the user was redirected to login while a
  vault exists) continues to work.
- `session.clear()` resets `authMode` to `null` (and the vault flags default
  false) so a logged-out page never renders passkey-only state from a previous
  account.
- `api.session.passkeyOptions({ email })` is the only API call shape change;
  `api.session.setup({ email, password, invite, userAgent })` is the join call.

### Trusted-device note

The trusted-device marker/key remains per origin and single-vault (`022`). On
a browser previously remembered for another account, `load()` clears the
mismatched marker/key and the new account must enter its Secret Key; no
multi-account device-key storage is added. The login UI's always-present Secret
Key field and the passkey `#vault-unlock-form` cover this case.

### Other views & shell

No changes to transactions, import, tags, rules, redaction, reports, settings,
nav/topbar or the encrypted store; all operate on the authenticated account's
decrypted record set as before. `GET /api/session` now reports the account's
own `vaultExists`/`migrationRequired`, so `vault.ensureReady`, the corrupt card
and migration flow use the owner's flags. The Settings "Delete account" flow
deletes only the signed-in account.

### Browser/e2e test suite changes (required)

- Update `tests/browser/auth.ui.test.js`: fresh install shows `#/login` + the
  invite-only note, not an uninvited setup form; join tests seed an invite;
  login form/secret-key/remember fields are always present; existing login
  behaviours keep coverage.
- Update `tests/browser/vault.ui.test.js`,
  `tests/browser/account-settings.ui.test.js`,
  `tests/browser/settings.ui.test.js` and
  `tests/browser/migration.ui.test.js` where they asserted
  `#login-secret-key-group` visibility based on `GET /api/session` flags or
  `authMode`; assert the new always-present optional field and the new
  unauthenticated session flags (`vaultExists:false`, `migrationRequired:false`,
  `authMode:null`).
- Update `tests/browser/passkeys.ui.test.js` and
  `tests/browser/passkeyAuth.route.test.js` for the email-based passkey
  options/panel and always-visible password form; add a browser test that a
  passkey login request includes the email and recovery login needs no email.
- Add `tests/browser/join.ui.test.js` (or `multi-account.ui.test.js`) covering
  the join form, invite errors, and two accounts sequentially on one browser.
- Update `tests/e2e/scenarios/auth-setup-recovery-kit.e2e.js` to create an
  invite with the CLI service on `state.db` and open
  `/#/join?code=...&email=...` (still exercises the real recovery-kit download
  and shell landing). Update `tests/e2e/scenarios/passkey-passwordless-login.e2e.js`
  (fill `#login-email` before clicking `#login-passkey-button`) and any other
  login scenario whose `#login-secret-key`/auth-mode assumptions change
  (`auth-login`, `ux-refinements`, `trusted-device-key-storage`). The e2e seed
  helpers must pass the user id for `data_vault`/`encrypted_records`.
- Update test/bench seeding helpers for the owner schema:
  `tests/helpers/auth.js` (`seedUser`/`seedAuth` must support multiple emails,
  each returning its own user/session/cookie), `tests/browser/crypto-fixtures.js`
  (`insertFixtureVault`/`insertEncryptedRecord`/`readVaultRow` need `user_id`),
  `tests/browser/fixtures.js`, `tests/browser/env.js`, `tests/e2e/lib/seed.js`,
  and `tests/bench/lib/*` / direct SQL inserts in `tests/*.route.test.js`,
  `tests/storeCache.test.js`, `tests/migrations.test.js`, etc. The default
  fixture owner is the seeded/first user; cross-account tests pass the second
  user's id explicitly.
- Update `tests/benchHarness.test.js` (and any `INSERT INTO encrypted_records`
  / `data_vault (id, …)` SQL) to the `user_id`/`(user_id,id)` schema.

## Edge cases

- **Invite edge cases:** unknown, revoked, expired, already used, wrong email,
  duplicate account email, missing code, empty/whitespace code, code with
  surrounding spaces (trim; do not lowercase — base64url is case-sensitive),
  code longer than 512 chars, two concurrent redemptions of the same invite
  (one wins), invite created while zero accounts exist (first account),
  re-inviting an email after a previous account was deleted (allowed once the
  old `users` row is gone; old used invite stays used), pending invite exists
  (CLI refuses a second pending invite; operator revokes first), expired invite
  does not block a new invite.
- **Invite secrecy:** raw invite tokens never in SQLite, logs, error bodies or
  `GET`/list responses; only `sha256` in `invites.code_hash`; CLI prints it once.
- **Email handling:** trimmed/lower-cased; invite matching uses the same
  normalization; existing account email is UNIQUE and `EMAIL_IN_USE`.
- **Passwords:** 15–200 code points, blocklist with the email context, no trim;
  existing lockout (5 failures/5 min) and rate limits stay per account; sign-up
  does not bypass them.
- **Login with suspended account:** correct password → `ACCOUNT_SUSPENDED`
  (after verification); wrong password → generic `INVALID_CREDENTIALS`;
  passkey/recovery → `ACCOUNT_SUSPENDED` after credential verification;
  existing sessions stop working immediately (rows deleted and gate checks
  `status`).
- **Passkey login:** options for an unknown email and for an existing
  password-only account return the same `PASSKEY_NOT_CONFIGURED`; challenge is
  bound to the resolved account; a challenge created for account A cannot
  authenticate account B; credentials are globally unique.
- **Recovery codes:** code lookup is global by unique `code_id`; a code for
  account A never consumes or signs in account B; a suspended account does not
  burn its code; code consumption remains single-use/transactional.
- **Cross-account record ids:** same 32-hex id in two accounts is allowed; each
  account's row is independent; quota is per account; cursors are per account.
- **Record deletion/reset:** deleting or resetting account B never affects
  account A's records, vault, sessions, passkeys, preferences (encrypted
  settings) or migration state. `DELETE /api/records/:id` for another account's
  id is a 204 no-op; `GET` is 404.
- **Sessions:** deleting/forgetting account A's session by B is 404; A's
  session remains usable; B's session list never includes A; logout only
  removes the current session; suspend deletes all of the target's sessions.
- **Migration owner:** non-owner gets `migrationRequired:false` and
  `MIGRATION_OWNER_ONLY` from migration endpoints; finalize by a non-owner
  never drops legacy tables; deleting the migration owner while legacy pending
  finalizes/drops the legacy tables (secure delete/vacuum) and must not drop
  any other account's data.
- **Upgrade migration:** existing single-user install keeps working; vault and
  records map to the first user id; `schema_migrations` has 9; data with no
  user fails loudly; re-running migrations is a no-op; the old `transactions`
  legacy backfill only applies to the first created account.
- **CLI:** runs while the server is running (`busy_timeout`), validates all
  arguments, refuses `delete` without `--yes`, prints no secrets except the
  new invite token, exits with documented codes, and is idempotent where
  stated (`suspend`/`unsuspend`). Unknown email/id → exit 1.
- **Client storage:** clearing on logout removes decrypted data; a previous
  account's remembered device key never unlocks a different account (vault
  fingerprint mismatch clears it); browser storage never holds another
  account's server data.
- **No global admin surface:** `/api/accounts`, `/api/invites`, `/api/admin`
  (and any management HTTP routes) do not exist; authenticated requests get
  `404 NOT_FOUND` as for any unknown route, unauthenticated requests get
  `401 UNAUTHENTICATED` from the existing gate. Invite management exists only in
  the CLI.
- **Large data / quotas:** per-account quota prevents one account's usage from
  counting against or blocking another; the CLI's `list` counts and `delete`
  affect only the target.
- **Rate limiting / lockout:** public invite redemption inherits the general
  request limiter; invalid invite attempts do not reveal whether an email
  exists (invite token lookup precedes email-in-use); password lockout is per
  account.

## Acceptance criteria

Every item below is objectively testable. Verification tiers follow `AGENTS.md`
(§Browser acceptance testing, §Real-browser e2e (015), §Performance benchmarks
(013)).

### Schema, migrations & ownership invariants `[unit]`

- [ ] `[unit]` Migration 9 (`multi-account`) is appended after version 8 and
      creates `invites`, adds `users.status`/`suspended_at`/`last_active_at`,
      rebuilds `data_vault` with `user_id` PK, and rebuilds `encrypted_records`
      with `(user_id, id)` PK; reopening the DB does not rerun migrations and
      `schema_migrations` has 9 rows (`tests/migrations.test.js`).
- [ ] `[unit]` Migrating a v8 database with one user, a vault and records copies
      the vault/records to that user id, leaves ciphertext bytes identical,
      backfills `last_active_at = created_at`, and leaves `status='active'`
      (`tests/migrations.test.js`).
- [ ] `[unit]` Migrating a database that has vault/records but no `users` row
      fails with `MIGRATION_FAILED` and leaves the data untouched
      (`tests/migrations.test.js`).
- [ ] `[unit]` `openDatabase` sets `PRAGMA busy_timeout = 5000` and still runs
      pending migrations on a fresh in-memory DB (`tests/db.test.js` or
      `tests/migrations.test.js`).
- [ ] `[unit]` `resolveAuthMode(db, userId)`, `getAccountIdleTimeout(db, userId)`
      and `createSession` accept/operate on the given user; `findSession`
      rejects sessions whose user is not active; `deleteAccountData` deletes
      only the given user's rows and `last_active_at` is refreshed by session
      activity (`tests/auth.test.js` / new unit tests).

### Invites & invite-only setup `[api]` — `tests/session.route.test.js` / `tests/invite.route.test.js`

- [ ] `[api]` `POST /api/session/setup` without `invite` returns `422
      INVITE_REQUIRED` (including on an empty installation) and creates no
      `users` row and no session.
- [ ] `[api]` An unknown invite → `403 INVITE_INVALID`; a revoked invite →
      `403 INVITE_INVALID`; an expired invite → `410 INVITE_EXPIRED`; a used
      invite → `409 INVITE_USED`; an invite whose email differs from the
      request's (case-insensitively) → `409 INVITE_EMAIL_MISMATCH`; an existing
      account email → `409 EMAIL_IN_USE`. No `users`/session is created in any
      case.
- [ ] `[api]` A valid invite creates the user (`status='active'`, `last_active_at`
      set), returns `201` with the session cookie and `{ user, expiresAt,
      idleTimeoutMinutes, authMode:'password' }`, sets the invite `used_at` /
      `used_by_user_id`, and a second redemption of the same invite fails with
      `INVITE_USED`; the DB contains the invite hash but not the raw token.
- [ ] `[api]` The first account on an empty install is created through the
      same invite flow; `GET /api/session` reports `setupRequired:true` before
      and `false` after; `POST /api/session/setup` without an invite never
      creates the first account.
- [ ] `[api]` Concurrent setup calls with the same invite (Promise.all on the
      handler) produce exactly one `201` and at least one `INVITE_USED`/
      `INVITE_EXPIRED`/`INVITE_INVALID`, one `users` row, and one used invite.
- [ ] `[api]` Existing payload validation still applies: invalid email, short/
      long/blocked password, invalid `userAgent` return the existing `422`
      codes; malformed/wrong-type/oversized bodies return the existing
      `400`/`415`/`413` responses.
- [ ] `[api]` No invite-management HTTP route exists: authenticated
      `GET/POST /api/invites` (and `/api/accounts`, `/api/admin`) return `404
      NOT_FOUND`; unauthenticated requests return `401 UNAUTHENTICATED` from the
      gate.

### Login, session flags & passkey/recovery `[api]` — `tests/session.route.test.js` / `tests/passkeyAuth.route.test.js`

- [ ] `[api]` `GET /api/session` unauthenticated always returns
      `vaultExists:false`, `migrationRequired:false`, `authMode:null`,
      `user:null`, `expiresAt:null`, default `idleTimeoutMinutes`, even when
      accounts and vaults exist; `setupRequired` reflects `users` count; a
      forgotten tombstone still reports `forgotten:true` with no user data.
- [ ] `[api]` `GET /api/session` authenticated returns that account's
      `user`, `vaultExists`, `migrationRequired` (only the migration owner),
      `authMode` and `idleTimeoutMinutes`; changing A's vault/idle timeout does
      not change B's flags.
- [ ] `[api]` `POST /api/session/login` signs in as the given account and
      returns that account's user (not the first/other account);
      `users.last_active_at` is updated; password/session behaviour remains
      compatible with `004`/`021`.
- [ ] `[api]` Login for a suspended account with the correct password returns
      `403 ACCOUNT_SUSPENDED` and creates no session; wrong password remains
      `401 INVALID_CREDENTIALS`; a previously issued session for a suspended
      account is rejected by the gate (`401 UNAUTHENTICATED`).
- [ ] `[api]` Passkey options require `{ email }`: unknown email and an account
      with no passkey both return `409 PASSKEY_NOT_CONFIGURED`; a passkey
      account gets options whose `allowCredentials` contain only that account's
      credentials; a suspended account gets `403 ACCOUNT_SUSPENDED`. A challenge
      for account A cannot verify for account B.
- [ ] `[api]` Recovery login looks up the code by `code_id` without an email;
      a valid code for account A signs in A only; another account's code fails
      `401 INVALID_RECOVERY_CODE`; a suspended account returns `403
      ACCOUNT_SUSPENDED` without consuming its code; consumption remains
      single-use.
- [ ] `[api]` `GET /api/passkeys` returns the caller's credentials and
      `authMode` for the caller only; recovery-code remaining count is per
      account.
- [ ] `[api]` `POST /api/session/activity` updates the caller's session
      `last_seen_at` and `users.last_active_at`; `GET /api/session` (status
      probe) does not update either.

### Cross-account isolation (hard gate) `[api]` — `tests/multiAccount.route.test.js`

Seed accounts A and B (two distinct emails, sessions for both) and exercise
every endpoint with A's and B's cookies. Each item must be covered by an
explicit test:

- [ ] `[api]` `GET /api/records` returns only the caller's records: A's list
      contains A's ids and none of B's; B's contains B's ids and none of A's;
      pagination/`nextCursor` is per account.
- [ ] `[api]` `GET /api/records/:id` with B's cookie for A's record returns `404
      RECORD_NOT_FOUND`; `PUT` of A's record id by B does not change A's
      ciphertext/updatedAt (it creates/updates only B's own row); `DELETE` by B
      returns `204` and leaves A's row intact; `POST /api/records/batch` deletes/
      upserts only B's rows and leaves A's rows and A's batch results intact.
- [ ] `[api]` A and B can each hold a record with the same 32-hex id, with
      independent ciphertexts; neither read/write/delete affects the other.
- [ ] `[api]` `GET /api/vault` returns A's envelope to A and B's to B (distinct
      rows); `PUT /api/vault` by B updates only B's row and A's vault row is
      byte-identical afterwards.
- [ ] `[api]` `POST /api/vault/reset` (B's email/password) deletes B's vault,
      B's records and B's sessions only; A's vault, records and sessions remain.
      `POST /api/vault/reset/passkey` (B) likewise affects only B.
- [ ] `[api]` `POST /api/account/password` by B revokes B's other sessions and
      rewraps only B's vault; A's vault/password/sessions are untouched.
- [ ] `[api]` `POST /api/account/delete` by B (password-confirmed) removes B's
      vault, records, sessions, passkey credentials, challenges, recovery codes
      and user row only; A's rows, vault, session and ability to keep using the
      API are intact (including a subsequent A `GET /api/records` and `GET
      /api/vault`).
- [ ] `[api]` `GET /api/sessions` as B never lists A's sessions; `DELETE
      /api/sessions/:A` and `POST /api/sessions/:A/forget` as B return `404
      SESSION_NOT_FOUND` and A's session remains usable.
- [ ] `[api]` `GET /api/passkeys` as B never lists A's credentials; `DELETE
      /api/passkeys/:A` as B returns `404 PASSKEY_NOT_FOUND`; B's recovery-code
      regeneration does not change A's codes.
- [ ] `[api]` With `data_migration='pending'` and A as the migration owner, A
      and B call `GET /api/migration/export` / `POST /api/migration/finalize`:
      B gets `403 MIGRATION_OWNER_ONLY` for both and legacy tables remain; A's
      export succeeds; B's `GET /api/session` and `GET /api/vault` report
      `migrationRequired:false` while A's report `true`.
- [ ] `[api]` Handler `recordQuota` limits apply per account: with
      `{ maxRecords: 1 }`, A's second record gets `413
      STORAGE_QUOTA_EXCEEDED` while B can still create one record without
      counting A's; another B write hits B's own limit.
- [ ] `[api]` Responses/errors never include other accounts' ids, emails,
      ciphertext or counts; unauthenticated calls to all protected endpoints
      return `401 UNAUTHENTICATED` without touching data.

### Operator CLI `[unit]` — `tests/accountsCli.test.js`

- [ ] `[unit]` `invite` normalizes the email, generates an invite with a
      pending status and default 7-day expiry, stores only the hash (raw token
      absent from every DB row), returns the raw token once, and builds the
      `#/join?code=...&email=...` link when a base URL is given.
- [ ] `[unit]` `invite` refuses an existing account email and a second pending
      invite for the same email; after an invite is expired/revoked it allows a
      new one; it works with zero users (bootstrap invite).
- [ ] `[unit]` `list` returns only id, email, status, created, last active,
      vault yes/no and record counts; `--inactive-days N` filters by
      `last_active_at`; `list`/`invites` never print token hashes or plaintext
      data.
- [ ] `[unit]` `invites` derives `pending`/`used`/`expired`/`revoked` statuses
      and `revoke-invite` makes a pending invite fail redemption with `403
      INVITE_INVALID`; revoking unknown/used/expired ids errors (exit 1).
- [ ] `[unit]` `suspend` sets `status='suspended'`, sets `suspended_at`, deletes
      all of that account's sessions, and changes no other account; `unsuspend`
      restores `active`; both are idempotent on repeat.
- [ ] `[unit]` `delete <email>` without `--yes` exits 2 and changes nothing;
      with `--yes` it removes only that account's rows (including vault,
      records, sessions, passkeys, recovery codes) and returns exit 0; deleting
      the migration owner with pending legacy tables drops the legacy tables and
      sets `data_migration='done'`; deleting another account leaves legacy
      tables intact.
- [ ] `[unit]` CLI usage/error paths exit with the documented codes (2 for
      usage/`--yes`, 1 for command errors) and never print the raw invite token
      except from `invite`; the CLI entry is runnable from `src/server/cli`
      (included by `COPY src ./src`) and `bun run accounts -- --help` prints
      usage.

### UI / happy-dom browser `[browser]` — `tests/browser/join.ui.test.js` (new), plus updated existing suites

- [ ] `[browser]` On a fresh DB (zero users), `#/` redirects to `#/login`
      (not `#/setup`); the login page renders `#login-form` and
      `#login-invite-only`; `#/setup` redirects to `#/join`; an invite link
      `#/join?code=...&email=...` renders `#setup-form` with the email prefilled
      and no zero-knowledge card.
- [ ] `[browser]` Submitting the join form with a valid pending invite
      (seeded via the CLI service) calls `POST /api/session/setup` with the
      invite, creates the account, opens the mandatory recovery-kit modal,
      requires the download before Continue, saves the vault for that user and
      lands authenticated on `#/`; `users` count and `data_vault.user_id` match.
- [ ] `[browser]` Join with a missing/unknown/used/expired invite or mismatched
      email shows the server error in `#auth-error`, stays on `#/join`, and
      creates no session/user.
- [ ] `[browser]` With any existing account, `#/login` renders `#login-form`
      with `#login-email`, `#login-password`, `#login-secret-key` (always
      present, optional) and `#login-remember-device`, plus
      `#login-passkey-button` and `#login-recovery-link`; no password/passkey
      mode is decided from `GET /api/session.authMode`.
- [ ] `[browser]` Clicking `#login-recovery-link` hides both `#login-form` and
      `#login-passkey-panel` (`d-none`) and shows only `#login-recovery-form`;
      values typed into `#login-email`, `#login-password` and `#login-secret-key`
      survive the toggle. Clicking `#login-recovery-back` restores `#login-form`
      and `#login-passkey-panel`, hides the recovery form, clears
      `#login-recovery-code` and `#auth-error`, and keeps the typed password
      form values. Errors in recovery state keep only the recovery form
      visible.
- [ ] `[browser]` Password login with the correct Secret Key (and with a
      remembered device leaving it blank) reaches the app; wrong/missing Secret
      Key on an unremembered device shows "Incorrect password or Secret Key."
      and `#login-reset-data`; an unknown/suspended password account shows the
      server error without navigating.
- [ ] `[browser]` Clicking `#login-passkey-button` with an empty email shows
      "Enter your email address first." without a fetch; with an email it calls
      `POST /api/session/passkey/options` with `{ email }` and completes the
      passkey login/vault flow; recovery-code login calls
      `POST /api/session/recovery/login` with only `{ code }` and reaches the
      app.
- [ ] `[browser]` Two accounts sequentially on one browser: log in as A, see
      A's seeded data, log out, log in as B, see only B's data (A's records not
      in the store or rendered), then log back in as A and see A's data again;
      the trusted-device marker never unlocks the other account's vault.
- [ ] `[browser]` Authenticated users visiting `#/login`, `#/join` or `#/setup`
      are redirected to `#/`; unauthenticated protected routes still redirect
      to `#/login?next=...`; `session.clear()` clears `authMode` so a
      logged-out page does not render passkey-only state.
- [ ] `[browser]` Existing passkey/setting flows still pass after updates:
      passkey unlock/create forms after passkey login, recovery-code modal,
      account delete data/settings, and the `api.records` requests include no
      owner id (session only).

### Real-browser e2e `[e2e]` — updated scenarios in `tests/e2e/scenarios/`

- [ ] `[e2e]` Scenario `auth-setup-recovery-kit` creates an invite via the
      CLI service on `state.db`, opens `/#/join?code=...&email=...`, joins, and
      still verifies the real recovery-kit download and authenticated shell
      landing (fresh DB; no uninvited setup form).
- [ ] `[e2e]` Scenario `passkey-passwordless-login` fills `#login-email` before
      clicking `#login-passkey-button` and still signs in without a password;
      `auth-login`, `trusted-device-key-storage` and `ux-refinements` scenarios
      pass with the always-present `#login-secret-key` field and the new
      invite/join seed changes. (Update only the affected scenarios; no new
      e2e scenario is required unless the existing ones cannot cover the join.)

### Bench `[bench]` — `tests/bench/*.bench.js` (smoke only)

- [ ] `[bench]` `bun run bench -- --profile=smoke --only=api.records.list.page1000,api.records.put.single,api.records.batch.200puts,api.records.batch.500deletes,store.load.total,store.load.fetch,store.load.decrypt,store.load.validate,store.load.memory`
      passes all existing budgets with the owner-scoped schema and seeded owner
      (records queries/upserts and the encrypted-store load path).

## Task breakdown

1. **Schema & migrations (backend):** append migration `9 — multi-account`
   (`users` columns, `invites`, owner rebuilds of `data_vault` /
   `encrypted_records`), add `busy_timeout` in `openDatabase`, update
   `migrations.test.js`/`db.test.js` (schema count 9, v8 upgrade mapping,
   no-owner fails).
2. **Auth service & shared ownership helpers:** make `findSession` owner/status
   aware; add `findUserByEmail`/`findUserById`; scope
   `resolveAuthMode`/`getAccountIdleTimeout`; update `createSession` /
   touch/activity to update `last_active_at`; update password/vault upserts to
   `user_id`; update `deleteAccountData` (+ legacy owner handling) to owner
   scope; add tests.
3. **Invite service & operator CLI:** add `services/accounts.js` (create/list/
   revoke invites, list/suspend/unsuspend/delete accounts, invite statuses,
   validation) and `src/server/cli/accounts.js`; add `accounts` package script;
   write `tests/accountsCli.test.js`.
4. **Session routes:** rewrite `POST /api/session/setup` (invite), update
   `GET /api/session` flags, suspended handling in `login`, email-based
   `passkey/options`, challenge-resolved `passkey/verify`, global-code
   `recovery/login`, `activity`; add invite/setup/login route tests.
5. **Owner-scope remaining routes:** records (all endpoints, quota, deletes,
   batch), vault (get/save/reset/reset-passkey), migration (owner-only,
   per-user flags), passkeys (authMode/migration checks per user), sessions,
   account; update `api` module (`setup.invite`, `passkeyOptions.email`).
6. **Isolation test suite:** add `tests/multiAccount.route.test.js` covering
   the full matrix above (records, vault, account delete/password, sessions,
   passkeys, migration, quotas, same-id, no cross-account error leakage).
7. **Update test/bench/e2e seeding helpers** for owner columns
   (`seedUser`/`seedAuth` multi-email, crypto fixtures, browser fixtures/env,
   e2e seed, bench harness/seeding, direct SQL inserts); keep all existing
   suites compiling.
8. **Frontend auth UI:** `views/auth.js` (join mode, always-on login form,
   optional Secret Key, email-based passkey, recovery, reset modal auth mode),
   `templates/setup.hbs` (join copy/prefill), `templates/login.hbs` (always
   form + passkey panel + invite-only note), `util/session.js` (clear
   authMode/flags), `router.js` (`#/join`, `#/setup` redirect, guard changes,
   remove forced setup).
9. **Browser tests:** add `tests/browser/join.ui.test.js` (join, invite errors,
   two-account sequence); update auth/vault/passkeys/account-settings/settings/
   migration browser suites for the new UI and session flags.
10. **E2E & bench:** update the affected e2e scenarios (`auth-setup-recovery-kit`,
    passkey/login flows) and e2e/bench seeds; add the scoped smoke bench run.
11. **Docs:** update `AGENTS.md` (API surface, multi-account/ownership/CLI,
    commands, layout) and reference this spec; verify README/setup wording
    where it mentions first-run setup.
12. **Verification:** run targeted suites while developing, then full
    `bun test`, the affected e2e scenarios (`bun run e2e -- --only=...`), and
    the scoped smoke bench. No agent deploys or touches the production DB.

## Open questions

None blocking. Decisions locked for this spec:

- **Operator-only invites.** Only the server CLI creates invites; there is no
  in-app invitation UI and no admin account/login.
- **Invites are email-bound, single-use and expire** (default 7 days); the
  operator can revoke a pending invite.
- **No open first-run setup.** The first account is created through the same
  invite flow; the CLI can create an invite on an empty install.
- **No automatic inactivity deletion** (manual `list --inactive-days` + operator
  `suspend`/`delete` only); `last_active_at` is tracked for that review.
- **Suspend keeps data; delete removes only the target account's data;**
  the operator never gets plaintext access (zero-knowledge unchanged).
