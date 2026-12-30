# 017 — Account settings, theme, session inactivity & data controls

> Status: implemented
> Owner: javascript-architect
> Depends on: `001-csv-import.md`, `003-reporting.md`, `004-auth.md`,
> `006-ui-refresh.md`, `010-zero-knowledge-encryption.md`,
> `011-account-sessions-and-auth-refinements.md`,
> `012-remote-forget-and-session-sync.md`, `014-client-store-performance.md`,
> `016-report-live-updates.md`, `docs/style-guide.md`, `AGENTS.md`
> Revises (read this spec as authoritative where it differs):
> - `001`/`003` — app-wide display/import currency becomes an encrypted
>   account setting (default `CAD`), formatted deterministically; existing
>   transaction record `currency` fields are ignored for display.
> - `004` — sessions gain an account-wide **inactivity timeout** (server +
>   client enforced), the server-side idle-timeout mirror, and new account
>   endpoints for password change / account deletion.
> - `010` — password change is no longer a non-goal: changing the password
>   re-wraps the existing DEK with a new KEK (same Secret Key) and revokes other
>   sessions. Adds the encrypted `account_settings` record kind.
> - `011` — `GET /api/session` never touches `last_seen_at`; session listing /
>   settings page gains new cards; `last_seen_at` means "last user activity".
> - `012` — background session sync polling does not count as user activity.
> - `006`/`docs/style-guide.md` — light/dark themes from the same design tokens.
>
> **Revised by `021-security-hardening.md` and
> `022-trusted-device-key-storage.md`** — password validation is 15–200 Unicode
> code points with a common/context blocklist (`422 PASSWORD_BLOCKED`) and
> guidance; password change in `#password-card` requires the current password
> plus the Secret Key (reused from memory when available; otherwise
> `#change-password-secret-key` is required after a reload/device unlock),
> rewrapping the DEK via `crypto.rewrapVaultEnvelope`; the Settings
> recovery-kit card/download (`#recovery-kit-card` /
> `#download-recovery-kit-button`) is removed — the mandatory setup/migration
> modal is the only delivery and lost Secret Keys are not recoverable; the
> delete-data confirmation
> `POST /api/session/verify` is rate-limited and delete-account/password-change
> failures share the re-auth limit; vault reset is the password-confirmed
> `POST /api/vault/reset` (not `DELETE /api/vault`); Settings wording for
> stored device key updated; failed post-login unlock logs out best-effort.
> Read `021`/`022` as authoritative where they differ.
>
> **Revised by `023-passkeys.md`** — Settings gains a `#passkeys-card`
> (opt-in passkeys list/add/remove, recovery-code status/regenerate); password
> accounts keep all existing password-confirmed flows until opt-in; for passkey
> accounts password change sends `{ vault, stepUpToken }` (no passwords; local
> rewrap + passkey step-up), delete-account/delete-data/vault-reset modals hide
> password fields and use passkey step-up, and password policy is validated
> locally via `util/password-policy.js`. Read `023` as authoritative where it
> differs.
>
> **Revised by `040-transaction-comments.md`** — the `account_settings` record
> `v` is the current `RECORD_FORMAT_VERSION` (`2`), not a literal `1`.
>
> **Revised by `043-data-export-import.md`** — Settings gains `#data-card`
> between `#password-card` and `#danger-zone-card` for JSON backup
> export/import; the danger-zone card itself is unchanged. CSV export lives on
> the Transactions page and CSV import in the existing Import wizard.
>
> **Revised by `045-login-passkey-and-account-ui-refinements.md`** — account
> setup no longer asks for currency (`#setup-currency` removed); new accounts
> always initialise `account_settings.currency` to `CAD`. The Settings
> `#currency-select` remains unchanged.
>
> **Revised by `046-settings-sections.md`** — Settings is split into two
> sections (**Account**: `#account-details-card`, `#account-settings-card`,
> `#appearance-card`, `#data-card`, `#danger-zone-card`; **Security**:
> `#sessions-card`, `#passkeys-card`, `#password-card`) with one section shown
> at a time, a sub-nav, and `#/settings/<section>` hashes. The cards, their
> ids and their behaviour are unchanged; card order here is superseded by
> `046`.
>
> Decisions confirmed with the user:
> - Inactivity limit: any click/key/scroll/navigation or API call resets the
>   timer; a 60-second warning with **Stay signed in** precedes sign-out; the
>   account setting offers **2 min / 5 min / 15 min / 30 min (default) / 1 hour
>   / 4 hours / 8 hours / Never** (2 and 5 min added in Revision 017.1 for
>   testing).
> - Theme: follows the browser/OS colour scheme by default, with a per-device
>   **System / Light / Dark** override in Settings.
> - Currency: stored in an encrypted `account_settings` record (zero-knowledge,
>   syncs across browsers), default **CAD**, asked during setup, changeable in
>   Settings. Deterministic formatting: CAD/USD/AUD `$1,234.56`, EUR
>   `€1,234.56`, GBP `£1,234.56`, JPY `¥1,234`. Display and new imports use the
>   account currency; existing transaction records' stored `currency` is not
>   used for display (migrating per-record currency is a future task).
> - Delete data modal has selectable categories; delete account is a separate
>   confirmation.
> - Password change signs out all other sessions; the current browser stays
>   signed in.

## Summary & motivation

Five account/UX gaps after `016`:

1. **No dark mode.** The app is light-only (`index.html` hard-codes
   `data-bs-theme="light"` and the CSS tokens are light). Users expect the app
   to follow their browser/OS colour scheme, with an optional per-device
   override.
2. **Currency is hard-coded to EUR.** `format.js`, `import.js` and `reports.js`
   hard-code `EUR` and a European number format. Currency should be an account
   setting (zero-knowledge, encrypted), defaulting to **CAD**, selected during
   setup, and used consistently for display and new imports.
3. **Sessions last 30 days regardless of use.** The session expires 30 days
   after login, and the app never signs out an idle user. Sessions should expire
   after a configurable period of inactivity (default 30 minutes), with a
   60-second warning and immediate client sign-out; the server must reject
   requests after the same idle period. "Using the app" (interaction,
   navigation, API calls) counts as activity.
4. **No password change.** The only way to change the password is to delete
   encrypted data and start over, because the password also derives the vault
   KEK. Add a Settings password change that re-wraps the existing DEK (Secret
   Key unchanged) and revokes other sessions. No forgot-password / email flow
   exists (no mail transport).
5. **No way to clear data or delete the account.** Add a Danger zone at the
   bottom of Settings: selectively delete transactions/tags/rules/redaction
   rules/import history (password-confirmed), and a separate delete-account
   action that removes vault + all encrypted records + account (password
   confirmed) and returns the app to `#/setup`.

No new runtime dependency: pure JS, existing RequireJS/Handlebars/Bootstrap 5
(5.3 already includes `[data-bs-theme="dark"]` Bootstrap variables), Chart.js,
WebCrypto and `localStorage`.

## Goals

- **Theme:** `util/theme.js` with `System` (default, `prefers-color-scheme`) /
  `Light` / `Dark`, stored per-device in `localStorage['buujai.theme.v1']`
  (no secrets, not synced to the account). Dark design tokens in
  `src/client/css/app.css` under `[data-bs-theme="dark"]`; Chart.js palette
  adapts and existing charts update in place on theme change; no flash on load
  (inline bootstrap script in `index.html`); Appearance card in Settings
  (`#appearance-card`, `#theme-select`).
- **Currency:** encrypted `account_settings` record kind (`v = 1`) holding
  `currency` and `idleTimeoutMinutes`; default `{ currency: 'CAD',
  idleTimeoutMinutes: 30 }` when absent. Setup asks for currency
  (`#setup-currency`, default CAD). Settings card updates it
  (`#account-settings-card`, `#currency-select`). Deterministic formatting and
  parsing for `CAD`, `USD`, `AUD`, `EUR`, `GBP`, `JPY` with per-currency minor
  unit exponent (JPY 0 decimals, others 2). All display, report output and new
  imports use the account currency; `tx.currency` is ignored for display.
- **Session inactivity:** account setting `idleTimeoutMinutes` ∈ `{2, 5, 15,
  30, 60, 240, 480, null}` (`null` = Never), default `30`, mirrored to the server
  (`users.idle_timeout_minutes`, migration `6`). Server rejects/expires a
  session whose `last_seen_at` is older than the timeout; `GET /api/session`
  does not touch `last_seen_at`; new `POST /api/session/activity` heartbeats and
  user-driven API calls update it. Client idle tracker: local activity +
  heartbeat, 60-second warning modal `#idle-warning-modal` with
  `#idle-stay-button`, immediate sign-out at zero with notice, cross-tab
  activity/logout sync, and a Settings timeout select (`#idle-timeout-select`).
- **Password change:** Settings `#password-card` form (current, new, confirm).
  Client re-wraps the existing DEK with the new password + existing Secret Key
  (new salt/IV/envelope), calls `POST /api/account/password`; server verifies
  current password, updates the argon2 hash and vault envelope atomically,
  revokes all other sessions, keeps the current session. Current browser
  updates its vault fingerprint/trusted-device record; other remembered
  browsers must sign in with the new password + recovery kit.
- **Delete data:** `#danger-zone-card` at the bottom of `#settings-view`;
  `#delete-data-button` opens `#delete-data-modal` with password confirmation
  and category checkboxes (Transactions, Tags, Tag rules, Redaction rules,
  Import history). Deletion is applied client-side over encrypted records via
  `store.applyBatch` (no plaintext sent); account, vault and `account_settings`
  remain.
- **Delete account:** `#delete-account-button` opens `#delete-account-modal`
  with password confirmation; `POST /api/account/delete` verifies the password,
  deletes account + sessions + vault + all encrypted records (+ any legacy
  rows), clears the cookie; client clears memory/store/trusted device and
  returns to `#/setup`.
- Update unit/API/browser/e2e tests and `AGENTS.md` / `docs/style-guide.md`
  revision notes; keep all existing behaviours and DOM hooks unless explicitly
  changed here.

## Non-goals

- **Forgot password / password reset email / email verification.** No mail
  transport exists. Password changes happen only from Settings while signed in
  (current password + new password + confirm). Do not add a link on `#/login`.
- **Rotating the Secret Key or re-encrypting all records on password change.**
  The same DEK is re-wrapped; existing record ciphertext is unchanged; the
  recovery kit (Secret Key) remains valid.
- **Changing the account email.**
- **Syncing theme per account.** Theme is a per-device browser preference.
- **Locale-aware / user-selectable number formats.** Currencies use the fixed
  deterministic formats in §Currency formatting (not `Intl.NumberFormat` browser
  locale), so tests are deterministic.
- **Currency conversion or re-labelling existing transactions.** Changing the
  currency changes display/import currency only; amounts are not converted.
  Per-record currency migration is explicitly deferred (existing records keep
  their `currency` field, ignored for display).
- **Arbitrary currency list / custom currency symbols.** Only the six supported
  ISO codes.
- **Per-record selective delete / undo.** Delete data removes whole categories
  (no checksum-based individual restore); confirmation modal only.
- **Server-side domain logic for data deletion.** Deleting encrypted records is
  client-side via existing `/api/records/batch`; the server only deletes all
  data for account deletion.
- **Session sliding absolute lifetime / "remember me forever".** The `004`
  absolute 30-day session cap (`expires_at`) remains; `Never` disables the
  *inactivity* timeout only. (Open question recorded below.)
- **Per-session idle policies.** Idle timeout is account-wide.
- **New runtime dependency, CSS framework, icon font, external font/CDN, or
  build step.**

## User stories & flows

- As a user, I want the app to follow my browser's light/dark setting
  automatically, and optionally override it in Settings, so it is comfortable
  at any time of day.
- As a new user, I want to choose my currency during setup (Canadian default)
  so amounts are displayed correctly from the start.
- As a user, I want to change my account currency in Settings so all reports,
  transactions and new imports use it.
- As a user, I want to be signed out after a period of inactivity (default 30
  minutes) and warned 60 seconds beforehand, so an unattended session does not
  stay open. I want to choose 2 min / 5 min / 15 min / 30 min / 1 hour /
  4 hours / 8 hours / Never in Settings.
- As a user, I want to change my password from Settings by entering my current
  and new password (twice), without a forgot-password flow.
- As a user, I want to delete selected categories of my data, or delete my
  entire account, from the bottom of Settings, each confirmed with my password.

### Flow — setup (`#/setup`) with currency

1. `#/setup` render adds a currency select `#setup-currency` (options in
   §Currency settings; `CAD` preselected) between email and password.
2. Client validates email/password/confirm as in `004`/`010`; currency is read
   from `#setup-currency`, validated against supported codes (fallback `CAD`).
3. `POST /api/session/setup` runs as in `004`/`011` (server does not receive
   currency; response now also includes `idleTimeoutMinutes: 30`). Client
   prepares the vault as in `010` and opens the mandatory recovery-kit modal.
4. On recovery-kit Continue, the existing commit runs (`commitCreate`) and the
   chosen `currency` plus `idleTimeoutMinutes: 30` is persisted as the
   `account_settings` encrypted record as part of the same commit flow (before
   the modal closes / app navigates). If writing that record fails, the error
   is shown in `#recovery-kit-error`, the modal stays open and Continue can be
   retried (vault PUT/trusted-device writes are idempotent).
5. After success the app navigates to `next` / `#/`; reports/transactions use
   the chosen currency.

### Flow — login / boot session idle policy

1. `POST /api/session/login` response now includes `idleTimeoutMinutes` (the
   server-mirrored account value; default `30` on setup). `GET /api/session`
   always includes `idleTimeoutMinutes` (number or `null`).
2. When the vault becomes ready after login/boot/commit, the client reads the
   `account_settings` record (fallback defaults when absent) and ensures the
   server mirror matches: if `account_settings.idleTimeoutMinutes !==
   session.getState().idleTimeoutMinutes`, it calls
   `api.account.setIdleTimeout({ minutes })` and updates the session state.
   This reconciles pre-existing accounts (server default 30, no record) and
   any drift; the encrypted record remains the source of truth.
3. While authenticated and on a non-auth route, the router starts the idle
   tracker with the current timeout. On auth routes or when unauthenticated it
   is stopped.

### Flow — theme

1. On page load, a tiny inline script in `index.html` `<head>` reads
   `localStorage['buujai.theme.v1']` (`'system' | 'light' | 'dark'`, default
   `'system'`) and sets `<html data-bs-theme="dark">` when the preference is
   `dark`, or when `system` and `window.matchMedia('(prefers-color-scheme:
   dark)').matches`; otherwise `light`. This avoids a light flash before CSS.
2. `main.start()` calls `theme.init()`: re-applies the preference (needed in
   tests that boot without `index.html`), registers a `matchMedia` change
   listener while the preference is `system`, listens for `storage` events on
   `buujai.theme.v1` (other tabs update), notifies subscribers on effective
   theme changes, and keeps `data-bs-theme` in sync.
3. Settings `#appearance-card` has `#theme-select` (`system` default, `light`,
   `dark`). Changing it calls `theme.setPreference(value)` immediately (no API
   call): saves localStorage, applies `data-bs-theme`, notifies subscribers
   (charts update in place), and the select reflects the saved value on
   re-render.
4. Unauthenticated auth pages also follow the theme; no theme control is added
   to login/setup.

### Flow — inactivity warning & sign-out

Definitions:
- `IDLE_TIMEOUT_OPTIONS` = `2`, `5`, `15`, `30`, `60`, `240`, `480`, `null`
  (minutes; `null` = Never). Default `30`.
- `IDLE_WARNING_MS = 60000` (60 s before expiry; for a 2-minute timeout the
  warning therefore opens with 1 minute remaining).
- `ACTIVITY_HEARTBEAT_INTERVAL_MS = 10000` (client throttle for
  `POST /api/session/activity`).
- `IDLE_ACTIVITY_STORAGE_KEY = 'buujai.activity.v1'`;
  `IDLE_LOGOUT_STORAGE_KEY = 'buujai.idleLogout.v1'`.
- Activity = any of: `pointerdown`, `click`, `keydown`, `touchstart`,
  `scroll`, `hashchange` (route navigation), focus/visibility returning to a
  visible tab, any successful user-driven API call (see `api.onActivity`), and
  clicking `#idle-stay-button`.

Client tracker (`js/components/idle.js`, pure math in `js/util/idle.js`):
1. `start({ timeoutMinutes, onExpire })` sets `lastActivityAt = now`, writes it
   to `localStorage[IDLE_ACTIVITY_STORAGE_KEY]`, attaches document/window
   listeners, starts a 1 s interval (unref'd where supported), and registers an
   activity callback with `api.onActivity`. If `timeoutMinutes === null`, no
   timer/warning is scheduled (Never); activity listeners may stay inert.
2. On activity (while no warning is open): update `lastActivityAt = now`
   (throttle localStorage writes to ≤1/s), and if `now - lastHeartbeatAt >=
   ACTIVITY_HEARTBEAT_INTERVAL_MS`, call `api.session.activity()` (best effort;
   401 is handled by the normal unauthenticated handler) and update
   `lastHeartbeatAt`.
3. `tick(now)` (called every 1 s and on visibility/focus/storage):
   - if timeout is `null` or tracker stopped → no-op;
   - `elapsed = now - lastActivityAt`; if `elapsed >= timeoutMs` → close
     warning if open, stop, call `onExpire()` once;
   - else if `timeoutMs - elapsed <= IDLE_WARNING_MS`: open/show
     `#idle-warning-modal` if not open, update `#idle-warning-countdown` to
     `Math.ceil((timeoutMs - elapsed)/1000)` (e.g. `60`), keep it open.
   - Activity events do **not** dismiss an already-open warning; only
     `#idle-stay-button` resets (answer: activity until warning, then explicit
     stay button). `scroll`/clicks behind the modal are blocked by the static
     backdrop.
4. `#idle-stay-button` click: hide/remove the modal, reset
   `lastActivityAt = now`, write activity storage, send
   `api.session.activity()` immediately (updates server `last_seen_at`); if
   that call rejects with 401 the normal expired flow runs.
5. Warning modal `templates/idle-warning-modal.hbs`: `#idle-warning-modal`
   (centered, `data-bs-backdrop="static"`, `data-bs-keyboard="false"`, no
   close button/cancel), title `Are you still there?`, text `You will be
   signed out in <span id="idle-warning-countdown">60</span> seconds due to
   inactivity.`, primary button `#idle-stay-button` `Stay signed in`, and a
   short "Keep using Buujai to stay signed in." line. Never dismissable via
   backdrop/Escape/X.
6. Expiry (`onExpire` supplied by router): router stops idle + session watcher,
   closes the warning modal, calls `api.session.logout().catch(() => {})`,
   then `vault.lock()`, `store.clear()`, `session.clear()`,
   `session.setNotice('Your session expired due to inactivity. Please sign in
   again.')`, writes `localStorage[IDLE_LOGOUT_STORAGE_KEY] = String(now)` so
   other tabs also expire, and navigates to `#/login?next=<current path>`
   (existing safe `next` behaviour). The trusted-device record is **kept**
   (the user signs back in with email + password; Secret Key is not required
   if Remember this device is still set).
7. Cross-tab: on `storage` event for `IDLE_ACTIVITY_STORAGE_KEY`, a tab takes
   `lastActivityAt = max(local, stored)`; if a warning is open and the new
   value implies remaining time > `IDLE_WARNING_MS`, hide the warning and
   resume. On `storage` event for `IDLE_LOGOUT_STORAGE_KEY` (new value), the
   tab runs `onExpire` without calling `logout()` again (just clear memory /
   store / session, set same notice, navigate login). The same tab that wrote
   the key ignores its own write (it has already handled expiry).
8. On `visibilitychange` to visible or `focus`, call `tick(now)` immediately
   (browsers throttle background timers).
9. Changing the timeout (Settings) or receiving a new value from
   `session.refresh()` calls `idle.setTimeoutMinutes(minutes)`; it keeps the
   current `lastActivityAt` and re-evaluates on the next tick. Switching to
   Never stops scheduling warning/expiry; switching from Never starts from
   the current time.

Server side:
1. `sessions.last_seen_at` is the account-activity timestamp (ISO UTC).
   Existing lazy touch stays for authenticated requests, but:
   - `GET /api/session` **must not** touch `last_seen_at` (it is a status poll
     used by the 60 s sync watcher; it must not keep an idle session alive).
   - `POST /api/session/activity` sets `last_seen_at = now` unconditionally for
     the current session.
   - Every other authenticated `/api/*` request counts as activity: the gate
     checks absolute/idle expiry first, then lazily touches `last_seen_at`
     (existing ≤60 s throttle from `011`).
2. Idle expiry check: if the account's `idle_timeout_minutes` is not null and
   `now - last_seen_at > idle_timeout_minutes * 60000`, the session is expired:
   delete the session row and treat it as `null`/`401 UNAUTHENTICATED` (and
   `GET /api/session` returns `authenticated: false, user: null,
   expiresAt: null, forgotten: false` with the existing flags). `deleteExpiredSessions`
   also deletes idle-expired rows. Revoked tombstones are checked as in `012`.
3. The `60 s` watcher (`router.checkSession`) continues to call
   `GET /api/session` for remote revocation/forget and will detect server-side
   idle expiry (e.g., laptop sleep) via `authenticated: false` → existing
   session-ended flow (`Your session ended. Please sign in again.`). The
   existing `401` handler keeps `Your session expired. Please sign in again.`.
4. Changing `idleTimeoutMinutes` updates `users.idle_timeout_minutes`; all
   sessions are evaluated against the new value from their existing
   `last_seen_at` on their next request.

### Flow — account settings (currency & inactivity) in Settings

1. `#account-settings-card` shows two selects with current effective values
   (encrypted record, or defaults `CAD` / `30 minutes`):
   - `#currency-select` (options in §Currency settings), helper text "All
     amounts, reports and new imports use this currency. Existing amounts are
     not converted."
   - `#idle-timeout-select` values `2`, `5`, `15`, `30`, `60`, `240`, `480`,
     `never` (labels `2 minutes`, `5 minutes`, `15 minutes`, `30 minutes`,
     `1 hour`, `4 hours`, `8 hours`, `Never`), helper text "You are signed out
     after this period without activity, with a 60-second warning. Never
     disables inactivity sign-out (the 30-day session limit still applies)."
2. Changing `#currency-select`: validate supported code; upsert the encrypted
   `account_settings` record with the new currency (keeping
   `idleTimeoutMinutes`), update the in-memory settings cache, toast
   `Currency updated`. If saving fails, revert the select to the previous
   value, show an inline error `#account-settings-error` / toast and keep the
   old setting. No server call (record is encrypted via `store`).
3. Changing `#idle-timeout-select`: map `never` → `null`; validate; call
   `api.account.setIdleTimeout({ minutes })`; on success save the encrypted
   `account_settings` record with the new value, call
   `session.setIdleTimeout(minutes)` (updates state + idle tracker), toast
   `Inactivity timeout updated`. If the encrypted save fails after the server
   call, attempt best-effort revert via `api.account.setIdleTimeout({ minutes:
   previous })` and throw; if the server call fails, do not save the record,
   revert the select, show the error inline and keep the previous value.
4. Account settings record is **never** deleted by the delete-data modal
   actions.

### Flow — change password (`#password-card`)

1. `#password-card` form `#change-password-form` has `#current-password`,
   `#new-password`, `#confirm-password`, inline `#change-password-error`,
   `#change-password-submit` (`Change password`).
2. Client validation (no API call on failure, show in `#change-password-error`):
   - current password non-empty;
   - new password length 8–200 (same as `004`, not trimmed);
   - new password equals confirm (`Passwords do not match`);
   - new password differs from current (`New password must be different from
     the current password`).
3. Client prepares a new vault envelope locally:
   `vault.preparePasswordChange(newPassword)` uses the in-memory Secret Key,
   account email and raw DEK bytes (`crypto.getRawDekBytes(state.dekKey)`,
   already tracked by `crypto.js`), generates a fresh 16-byte salt and 12-byte
   IV, derives the KEK from `newPassword + Secret Key + email + new salt`
   (`650000` iterations, same KDF/alg), and AES-GCM-wraps the **same DEK** with
   AAD `DEK_WRAP_AAD`, returning a v3 envelope
   `{ version: 3, alg, kdf, iterations, salt, iv, ciphertext }`. No record is
   re-encrypted; the old envelope is unchanged locally until the server
   succeeds. If the vault is not ready or the raw DEK is unavailable, show
   `Could not change password. Unlock your data first.` and do not call the
   server.
4. Call `api.account.changePassword({ currentPassword, newPassword, vault })`.
   - Wrong current password → server `401 INVALID_PASSWORD`; show `Current
     password is incorrect.` in `#change-password-error`; nothing changes
     locally or server-side.
   - Invalid new password / unchanged / invalid vault → show server message
     inline; nothing changes.
   - Other errors → inline message; form re-enabled.
5. On success:
   - Client updates vault state (`meta`, new fingerprint) and, if
     `vault.hasTrustedDevice()` was true, rewrites the local trusted-device
     record with the same Secret Key + DEK (device key re-wrapped) and the new
     envelope/fingerprint (`vault.applyPasswordChange(newEnvelope)`); if it was
     not remembered, no trusted record is created. If rewriting the trusted
     record fails (storage blocked), continue; the user stays signed in but
     may need the recovery kit on next reload (best effort).
   - Clear the three inputs and error; toast `Password changed`; refresh the
     sessions list so other sessions disappear (server revoked them).
6. Server: verifies `currentPassword` against the stored argon2 hash (timing
   safe normal path; wrong → `401 INVALID_PASSWORD`), validates new password
   (`validatePassword`) and rejects `newPassword === currentPassword` with
   `422 PASSWORD_UNCHANGED`, validates the vault envelope with the same rules
   as `PUT /api/vault` (`422 INVALID_VAULT`), then in one transaction updates
   `users.password_hash`, upserts the `data_vault` row (same `id=1`, new
   salt/iv/ciphertext/iterations, `updated_at = now`), deletes every other
   session row for the account (`WHERE user_id = ? AND id <> currentSessionId`,
   including tombstones), and returns `{ changed: true }`. The current session
   stays valid and its cookie is not changed. Password values are never logged
   or stored in plaintext.
7. Other browsers: their next request returns `401 UNAUTHENTICATED` (session
   deleted) → existing session-ended/expired handling; their trusted-device
   record now has a mismatched vault fingerprint, so the next login requires
   the new password + Secret Key/recovery kit (Secret Key itself is unchanged;
   old recovery kits remain valid but the password changed).

### Flow — delete data (`#delete-data-modal`)

1. Danger zone card at the bottom of Settings (see UI spec). Clicking
   `#delete-data-button` opens `#delete-data-modal` showing a checkbox per
   category with current record counts:
   | Checkbox id | Category | Count |
   | --- | --- | --- |
   | `#delete-data-transactions` | Transactions | `store.getAll('transaction').length` |
   | `#delete-data-tags` | Tags | `store.getAll('tag').length` |
   | `#delete-data-tag-rules` | Tag rules | `store.getAll('tag_rule').length` |
   | `#delete-data-redaction-rules` | Redaction rules | `store.getAll('redaction_rule').length` |
   | `#delete-data-import-batches` | Import history | `store.getAll('import_batch').length` |
   All start unchecked; a category with count 0 has its checkbox disabled.
   Helper copy explains implications (Tags also removes tag rules and tag
   assignments; Tag rules removes rule-applied tag assignments; Import history
   clears `importBatchId` links).
2. `#delete-data-confirm` (`btn-danger`, `Delete selected data`) is disabled
   until at least one enabled category is checked **and** `#delete-data-password`
   is non-empty; it shows `spinner-border-sm` while busy. Cancel
   (`#delete-data-cancel`, `btn-secondary`) and X close with no changes unless
   busy.
3. Confirm:
   1. Client verifies the password with `api.session.verify({ password })`
      (existing endpoint; wrong password `401 INVALID_PASSWORD` → show
      `Incorrect password` in `#delete-data-error`, no delete, keep modal;
      missing/other errors shown inline).
   2. Build the deletion batch from the current store records (see semantics
      below) and call `store.applyBatch({ puts, deletes })` once so incremental
      validation equals `validateAll` and any failure leaves the cache/server
      unchanged (existing `applyBatch` rollback). No plaintext leaves the
      browser; only ciphertext batch writes/deletes.
   3. On success: close modal, toast `Selected data deleted`, re-render
      Settings (cards/counts current). `#settings-alert` may show load errors
      only as before.
4. Deletion semantics (computed from the pre-delete record set; all records
   use existing ids/encryption; `account_settings` is never touched):
   - **Transactions:** delete every `transaction` record. Tags, tag rules,
     redaction rules, import batches remain.
   - **Tags:** delete every `tag` record and every `tag_rule` record (rules
     reference tags); for every remaining `transaction`, set `tags: []`
     (also rewritten via puts if Transactions was not selected).
   - **Tag rules:** delete every `tag_rule` record; for every remaining
     `transaction`, remove assignments whose `source === 'rule'` (keep manual
     assignments, preserving order); if Tags was also selected, all
     assignments are already cleared.
   - **Redaction rules:** delete every `redaction_rule` record.
   - **Import history:** delete every `import_batch` record; for every remaining
     `transaction`, set `importBatchId: null` (keep `sourceRow` and other
     fields) so cross-record validation passes.
   - Combinations apply on the original set (e.g. Transactions + Tags deletes
     all transactions and tags/rules; puts are only generated for remaining
     records). The resulting store must pass `validateAll`; if `store.applyBatch`
     throws, show `#delete-data-error` and keep everything unchanged.
   - If selected categories have 0 records, no-op succeeds normally.

### Flow — delete account (`#delete-account-modal`)

1. `#delete-account-button` (bottom Danger zone card) opens
   `#delete-account-modal` warning that this permanently deletes the account,
   vault, all data and all sessions and that the recovery kit will no longer
   work. Password field `#delete-account-password`
   (`#delete-account-confirm` disabled until non-empty; `#delete-account-error`;
   `#delete-account-cancel` `btn-secondary`; confirm `btn-danger` `Delete
   account` with spinner while busy).
2. Confirm calls `api.account.delete({ password })` (`POST
   /api/account/delete`).
   - Wrong password `401 INVALID_PASSWORD` → inline `Incorrect password`, keep
     modal, no server change.
   - Other errors → inline error, re-enable confirm.
3. Server (in one transaction): verifies password; deletes all
   `encrypted_records`, `data_vault` (if present) and all `sessions`,
   resets `app_meta.data_migration = 'done'`, drops any legacy plaintext
   tables if they exist, deletes the `users` row; responds `204` with
   `Set-Cookie` clearing `buujai_session` (`Max-Age=0`, `Secure` when HTTPS).
   `GET /api/session` afterwards reports `setupRequired: true,
   authenticated: false`.
4. Client on success:
   - `vault.forgetDevice()` (remove `buujai.trustedDevice.v1` best effort),
     `vault.lock()`, `store.clear()`, `session.clear()`,
     `session.clearNotice()`; stop idle/watcher;
   - `await session.refresh()` (public `GET /api/session` → `setupRequired:
     true`); then navigate to `#/setup` (replace hash). Router forces
     `#/setup`; no decrypted data remains in the DOM. Show toast
     `Account deleted` if the toast container is available after navigation.
5. Other browsers: next `GET /api/session` reports `setupRequired: true`;
   whenever `session.refresh()`/boot sees `setupRequired: true`, the router
   clears the local trusted-device record (`vault.forgetDevice()`), locks
   memory/store (no data view renders) and routes to `#/setup`.

## Domain model

### Encrypted record kind `account_settings` (`v = 1`)

Add to `src/client/js/util/records.js` `recordKinds` (alongside `tag`,
`tag_rule`, `transaction`, `redaction_rule`, `import_batch`):

| Field | Type | Required | Notes |
| ----- | ---- | -------- | ----- |
| `v` | integer | yes | `1` (current `RECORD_FORMAT_VERSION`) |
| `kind` | string | yes | `'account_settings'` |
| `currency` | string | yes | one of `CAD`, `USD`, `AUD`, `EUR`, `GBP`, `JPY` |
| `idleTimeoutMinutes` | integer \| null | yes | one of `2`, `5`, `15`, `30`, `60`, `240`, `480`, or `null` (= Never) |
| `updatedAt` | string (ISO-8601) | yes | client timestamp, updated on every save |

Validation:
- Unknown fields rejected; `currency` uppercase exact; `idleTimeoutMinutes`
  must be `null` or an integer in the allowed set (no strings, no other ints);
  `updatedAt` valid ISO timestamp.
- **At most one** `account_settings` record may exist. `records.validateAll`
  rejects a second record with `DATA_CORRUPT` (`Multiple account settings
  records`); the incremental `record-index.checkChanges` must enforce the same
  constraint (adding a second distinct id fails, updating the existing id is
  allowed, deleting it is allowed) so writes stay equivalent to `validateAll`
  (`014`).
- Missing record means defaults: `{ currency: 'CAD', idleTimeoutMinutes: 30 }`.
  No upgrade/backfill record is written automatically for existing accounts.
- Record id is a standard random 32-hex id; the single record's id is
  preserved across updates.
- `account_settings` is stored encrypted like every other record (AES-256-GCM
  with record-id AAD); the server never sees currency or timeout values.

Constants (`js/components/account-settings.js`):

| Constant | Value |
| -------- | ----- |
| `SUPPORTED_CURRENCIES` | `['CAD', 'USD', 'AUD', 'EUR', 'GBP', 'JPY']` |
| `DEFAULT_CURRENCY` | `'CAD'` |
| `IDLE_TIMEOUT_OPTIONS` | `[2, 5, 15, 30, 60, 240, 480]` (minutes) plus `null` = Never |
| `DEFAULT_IDLE_TIMEOUT_MINUTES` | `30` |
| `IDLE_WARNING_MS` | `60000` |
| `ACTIVITY_HEARTBEAT_INTERVAL_MS` | `10000` |
| `IDLE_ACTIVITY_STORAGE_KEY` | `'buujai.activity.v1'` |
| `IDLE_LOGOUT_STORAGE_KEY` | `'buujai.idleLogout.v1'` |
| `THEME_STORAGE_KEY` | `'buujai.theme.v1'` |

### Server schema migration `6 — session-idle-timeout`

Append to `src/server/db/migrations.js` (never edit migrations `1`–`5`):

- `users` gains:
  | Field | Type | Required | Notes |
  | ----- | ---- | -------- | ----- |
  | `idle_timeout_minutes` | integer \| null | no (default 30) | minutes; `NULL` = Never; permitted values `2, 5, 15, 30, 60, 240, 480, NULL` |
- Idempotent via `columnsOf(db, 'users')`: add column
  `INTEGER DEFAULT 30` when missing, then `UPDATE users SET
  idle_timeout_minutes = 30 WHERE idle_timeout_minutes IS NULL` must **not**
  run for rows intentionally set to `NULL` — instead SQLite
  `ALTER TABLE users ADD COLUMN idle_timeout_minutes INTEGER DEFAULT 30`
  backfills existing rows with `30`; do not run an unconditional NULL
  backfill. Fresh DBs: migration `1` creates `users`, migration `6` adds the
  column default 30.
- `schema_migrations` versions `1..6`; reopening is a no-op; upgrading a DB at
  version `5` preserves users/sessions and gives every existing user `30`.
- No new server tables otherwise. `sessions.last_seen_at`, `revoked_at`,
  `revoked_forget`, `expires_at` keep their existing meanings; `last_seen_at`
  becomes the authoritative user-activity timestamp for idle expiry.

### Client modules & state

| Module | Responsibility |
| ------ | -------------- |
| `js/util/theme.js` (new) | Theme preference (`system`/`light`/`dark`), localStorage key, apply `data-bs-theme`, matchMedia listener, storage-event sync, `onChange` subscribers, `isDark()`/`getResolved()`. |
| `js/util/idle.js` (new, pure) | `computeIdleState({ lastActivityAt, now, timeoutMinutes, warningMs })` → `{ phase: 'active'\|'warning'\|'expired', remainingMs }`; timeout option validation; storage helpers. No DOM/timers. |
| `js/components/idle.js` (new) | Stateful tracker/listeners/heartbeat/warning modal/cross-tab; exports `start`, `stop`, `recordActivity`, `setTimeoutMinutes`, `tick(nowMs)`, `setClock(fn)`, `getState`, `IDLE_WARNING_MS`. Router supplies `onExpire`. |
| `js/components/account-settings.js` (new) | Read/write the single `account_settings` record via `encrypted-store`; defaults; `get()`, `setCurrency(code)`, `setIdleTimeout(minutes)`, `ensure({currency, idleTimeoutMinutes})`, `syncIdleTimeout()`, `onChange(fn)`. Never mutates store view objects (builds new payloads and writes via `store.applyBatch`). |
| `js/util/format.js` | Currency metadata/table; deterministic `formatMinor(minor, currency)` (default CAD); keep `formatDateTime`, `codeLabel`. |
| `js/util/money.js` | `formatMinor`/`formatSignedMinor` delegate to format; `parseAmountInput(text, currency)` and `minorToInput(minor, currency)` use the currency's decimals (default CAD). |
| `js/util/import.js` | Remove hard-coded `CURRENCY='EUR'`; `buildRows(text, options, ctx)` accepts `options.currency` (supported code, default CAD), stamps `row.currency` and fingerprints with it; amount parsing scales by currency decimals. Export `DEFAULT_CURRENCY='CAD'` (keep `CURRENCY` alias if existing tests/bench reference it, set to `'CAD'`). |
| `js/util/reports.js` | Remove hard-coded `CURRENCY='EUR'`; report functions accept `opts.currency` (default `'CAD'`) and return it as top-level `currency`; display math unchanged. |
| `js/util/records.js` / `record-index.js` | Add `account_settings` kind validation + at-most-one invariant; keep incremental validation equivalent to `validateAll`. |
| `js/util/crypto.js` | Add a rewrap helper (e.g. `rewrapVaultEnvelope({ password, email, secretKey, dekKey, salt?, iterations? })`) reusing existing KDF/DEK-wrap primitives and `getRawDekBytes`; same constants/AAD. Existing create/unwrap/trusted-device helpers unchanged. |
| `js/components/vault.js` | Add `preparePasswordChange(newPassword)` and `applyPasswordChange(envelope)` (update meta/fingerprint, rewrite trusted-device record if remembered); accept setup/migration `initialSettings`/record data as needed so `account_settings` is persisted during commit. |
| `js/components/encrypted-store.js` | No new API required beyond existing `applyBatch`/`getAll`; ensure `account_settings` flows through `validateRecord`/`recordIndex`. |
| `js/components/chart.js` | Theme-aware palette (`getPalette()`); last-used options per canvas; subscribe to `theme.onChange` and update existing instances in place (grid/tick/tooltip/legend/series colors) with `update()` and existing animation rules. Keep `PALETTE` export as light palette for compatibility. |
| `js/api.js` | Add `session.activity()` and `account.{setIdleTimeout, changePassword, delete}`; add `onActivity(fn)` notification after successful requests except status/heartbeat/logout/setup/login paths. |
| `js/util/session.js` | State gains `idleTimeoutMinutes` (default 30); read from `GET /api/session`; set from setup/login payloads; `setUser(user, expiresAt, idleTimeoutMinutes)`; `setIdleTimeout(minutes)` emits. |
| `js/views/auth.js` | Setup currency select -> currency passed to vault/account-settings commit; handle login/setup payload `idleTimeoutMinutes`; on setup success ensure account settings; handle `setupRequired` local cleanup if needed. |
| `js/views/settings.js` / templates | New cards/modals/wiring and events (§UI spec). |
| `js/router.js` | Theme-aware nothing; idle tracker lifecycle/start/stop/callbacks; session notification for idle timeout; `setupRequired` cleanup of trusted device/memory; `accountSettings.syncIdleTimeout()` after vault ready; existing session watcher unchanged otherwise. |
| `js/views/reports.js`, `transactions.js`, `import.js`, `components/transaction-actions.js`, `util/tag-legend.js`, `bench/page.js` | Pass/use `accountSettings.get().currency` for all money formatting, report options, import currency; ignore record `currency` for display; chart currency inputs come from account currency; `bench/page.js` fallback `'CAD'` / tx record currency retained for bench data. |

## API contract

Base path `/api`; session gate + `Origin` check + `Cache-Control: no-store`
apply as `004`/`011`/`012`. Success `{ "data": ... }`; error
`{ "error": { "code", "message" } }`. New resource `account` is added to the
frontend `api` module; `session.activity` is added under `session`.

### Changed session shapes (`004`/`011`/`012`)

- `GET /api/session` always includes `idleTimeoutMinutes: number | null`
  (stored account value when an account exists; `30` when
  `setupRequired: true`). Existing fields (`authenticated`, `forgotten`,
  `setupRequired`, `user`, `expiresAt`, `vaultExists`, `migrationRequired`)
  unchanged.
- `GET /api/session` does **not** update `last_seen_at` (even with a valid
  cookie). It still performs absolute/idle expiry checks and lazily deletes
  expired/tombstone rows as before; idle-expired cookie → `authenticated:
  false, forgotten: false, user: null, expiresAt: null`.
- `POST /api/session/setup` and `POST /api/session/login` responses add
  `idleTimeoutMinutes` (`30` for a newly created account; the stored value for
  login). Existing request fields/errors/cookies unchanged. Setup's inserted
  user uses the column default `30`.
- `POST /api/session/verify` unchanged (used to confirm passwords for delete
  data; wrong password remains `401 INVALID_PASSWORD`, not `UNAUTHENTICATED`).
- Gate: every authenticated request (except `GET /api/session` public route)
  checks absolute expiry, revoked/tombstone state, and idle expiry (using the
  account's `idle_timeout_minutes`, comparing `last_seen_at` to now); an
  idle-expired session is deleted and returns `401 UNAUTHENTICATED` before
  route resolution. Valid requests continue lazy-touching `last_seen_at`
  (≤ once per 60 s as in `011`). `deleteExpiredSessions` removes both
  absolute-expired and idle-expired rows.

### `POST /api/session/activity`

- **Frontend call:** `api.session.activity()`
- **Auth:** required session cookie (gate applies; origin check applies).
- **Request:** no body required (body ignored).
- **Behaviour:** sets `sessions.last_seen_at = now` (ISO UTC) for the current
  session unconditionally (bypasses the 60 s lazy throttle); never extends
  `expires_at`; does not create or rotate sessions. Idle check happens before
  the update, so a request after the idle limit still returns `401`.
- **Response `200`:**
  ```json
  { "data": { "lastSeenAt": "2026-12-22T10:00:00.000Z" } }
  ```
- **Errors:** `401 UNAUTHENTICATED`, `401 SESSION_FORGOTTEN`,
  `403 FORBIDDEN_ORIGIN`.

### `PUT /api/account/idle-timeout`

- **Frontend call:** `api.account.setIdleTimeout({ minutes })`
- **Auth:** required session cookie; origin check.
- **Request:** `{ "minutes": 30 }` where `minutes` is one of `2, 5, 15, 30,
  60, 240, 480` or `null`. Unknown keys or invalid values (strings, other ints,
  missing `minutes`) → `422 INVALID_IDLE_TIMEOUT`. Malformed JSON → `400
  MALFORMED_JSON`.
- **Behaviour:** updates the account's `users.idle_timeout_minutes`; does not
  revoke sessions. Sessions are evaluated against the new timeout using their
  current `last_seen_at` on their next request.
- **Response `200`:** `{ "data": { "idleTimeoutMinutes": 30 } }` (echoes the
  normalized value, `null` for Never).
- **Errors:** `400 MALFORMED_JSON`, `401 UNAUTHENTICATED`, `403
  FORBIDDEN_ORIGIN`, `422 INVALID_IDLE_TIMEOUT`.

### `POST /api/account/password`

- **Frontend call:** `api.account.changePassword({ currentPassword,
  newPassword, vault })`
- **Auth:** required session cookie; origin check.
- **Request:**
  ```json
  {
    "currentPassword": "old password",
    "newPassword": "new password",
    "vault": {
      "version": 3,
      "alg": "AES-GCM",
      "kdf": "2SKD-PBKDF2-SHA-256+HKDF-SHA-256",
      "iterations": 650000,
      "salt": "base64(16 bytes)",
      "iv": "base64(12 bytes)",
      "ciphertext": "base64(48 bytes)"
    }
  }
  ```
  `currentPassword` and `newPassword` must be non-empty strings; `newPassword`
  must satisfy `validatePassword` (8–200 chars, not trimmed); the vault object
  is validated with `validateVaultPayload` (same as `PUT /api/vault`).
  Other/invalid password shapes → `422 INVALID_PASSWORD`; invalid vault →
  `422 INVALID_VAULT`; unknown keys are rejected with `422 INVALID_REQUEST`.
  Malformed JSON → `400 MALFORMED_JSON`.
- **Behaviour:** verify `currentPassword` against the account's argon2 hash
  (`Bun.password.verify`); wrong → `401 INVALID_PASSWORD` (do not delete or
  rotate the session). If `newPassword === currentPassword` → `422
  PASSWORD_UNCHANGED` (`New password must be different from the current
  password`). Hash the new password with argon2id, then in one transaction:
  update `users.password_hash`; upsert `data_vault` (`id = 1`) with the new
  envelope and `updated_at = now`; delete every session for the user except
  the current session row (`id <> ctx.session.id`). The current session cookie
  is unchanged and remains valid. Never log or return passwords or hashes.
- **Response `200`:** `{ "data": { "changed": true } }`.
- **Errors:** `400 MALFORMED_JSON`, `401 UNAUTHENTICATED`, `401
  INVALID_PASSWORD` (wrong current password), `403 FORBIDDEN_ORIGIN`, `422
  INVALID_REQUEST`, `422 INVALID_PASSWORD`, `422 PASSWORD_UNCHANGED`, `422
  INVALID_VAULT`.

### `POST /api/account/delete`

- **Frontend call:** `api.account.delete({ password })`
- **Auth:** required session cookie; origin check.
- **Request:** `{ "password": "…" }` (strict: exact key `password`, non-empty
  string; missing/non-string/empty/unknown keys → `422 INVALID_PASSWORD` or
  `422 INVALID_REQUEST` as above; use `422 INVALID_PASSWORD` for bad password
  field and `422 INVALID_REQUEST` for unknown keys).
- **Behaviour:** verify `password` against the argon2 hash (`401
  INVALID_PASSWORD` on mismatch, no change). On success in one transaction:
  delete all `encrypted_records`, delete `data_vault` (if present), delete all
  `sessions`, delete the `users` row, set
  `app_meta.data_migration = 'done'`, and `DROP TABLE IF EXISTS` any legacy
  plaintext tables that still exist (`transactions`, `tags`, `tag_rules`,
  `transaction_tags`, `import_batches`, `redaction_vault`). Clear the session
  cookie with `Set-Cookie` (`Max-Age=0`, `HttpOnly; Path=/; SameSite=Lax`,
  `Secure` when HTTPS). After this, `GET /api/session` reports
  `setupRequired: true, authenticated: false, user: null, vaultExists: false,
  migrationRequired: false`.
- **Response `204`** (with clearing `Set-Cookie`).
- **Errors:** `400 MALFORMED_JSON`, `401 UNAUTHENTICATED`, `401
  INVALID_PASSWORD`, `403 FORBIDDEN_ORIGIN`, `422 INVALID_PASSWORD`, `422
  INVALID_REQUEST`.

### Frontend `api` additions

```js
api.session.activity()                    // POST /api/session/activity
api.account.setIdleTimeout({ minutes })   // PUT /api/account/idle-timeout
api.account.changePassword({ currentPassword, newPassword, vault })
api.account.delete({ password })          // POST /api/account/delete
api.onActivity(fn)                        // optional internal notification hook
```

`api.onActivity(fn)` registers one callback invoked after a successful
response for requests that count as user activity, excluding: `GET
/api/session` (status/sync poll), `POST /api/session/activity`,
`POST /api/session/logout`, `POST /api/session/login`, `POST
/api/session/setup`. The idle component registers/unregisters while active.

## Currency settings & formatting

### Supported currencies

| Code | Name | Symbol | Decimals (minor units per major) |
| ---- | ---- | ------ | -------------------------------- |
| `CAD` | Canadian dollar | `$` | 2 |
| `USD` | US dollar | `$` | 2 |
| `AUD` | Australian dollar | `$` | 2 |
| `EUR` | Euro | `€` | 2 |
| `GBP` | British pound | `£` | 2 |
| `JPY` | Japanese yen | `¥` | 0 |

- `money` model: integer minor units, where 1 major unit = `10^decimals` minor
  units. For 2-decimal currencies `amountMinor = major * 100 + cents`; for JPY
  `amountMinor = whole yen` (no fractional yen).
- **`format.formatMinor(minor, currency)`** (and `money.formatMinor`):
  - Default/unsupported/missing currency → `CAD` behavior.
  - 2-decimal: `symbol + groupedInteger + '.' + twoDigitFraction`, e.g.
    `123456, 'CAD'` → `$1,234.56`; `123456, 'EUR'` → `€1,234.56`;
    `-123456, 'GBP'` → `−£1,234.56`; `0, 'CAD'` → `$0.00`.
  - 0-decimal: `symbol + groupedInteger`, e.g. `1234, 'JPY'` → `¥1,234`;
    `-1234, 'JPY'` → `−¥1,234`.
  - Negative sign is U+2212 `−` before the symbol; thousands separator is `,`
    every 3 digits; decimal separator is `.`; **no space** between symbol and
    digits; never uses browser locale or `Intl`.
  - `money.formatSignedMinor(minor, currency)`: prefix `+` for `minor > 0`,
    otherwise same as `formatMinor` (`0` → no `+`, existing behavior).
- **`money.parseAmountInput(text, currency)`** accepts `^-?\d+(\.\d{1,<decimals>})?$`
  (for decimals `0` no fractional part allowed) and returns exact integer minor
  units without floats; error text stays `Enter an amount like -42.10` for
  2-decimal currencies (for JPY: `Enter a whole yen amount like -42`).
  `minorToInput(minor, currency)` is its inverse (no trailing `.00` for 0
  decimals). Default currency `CAD`.
- **Import (`util/import.js`)**: `buildRows` reads `options.currency` (validate
  against supported list, fallback `DEFAULT_CURRENCY='CAD'`); amount parsing
  converts to the currency's minor units (`parseAmount` receives currency
  decimals; more fractional digits than allowed → row error `INVALID_AMOUNT`
  for the amount field; trailing zeros beyond decimals are accepted); each
  parsed row/transaction gets `currency: options.currency`; fingerprints use
  that currency as before (`occurredOn\0normalizedTitle\0amountMinor\0currency`).
  Existing CSV decimal-format detection/options remain unchanged.
- **Display rule:** all UI amount displays, totals, reports, charts, tooltips,
  transaction rows, edit modal amounts, import preview and result summaries use
  the account currency (`accountSettings.get().currency`). `transaction.currency`
  remains in the encrypted record schema (`^[A-Z]{3}$`) but is **ignored for
  display**; existing records are not rewritten. New/edited transaction records
  write `currency = account currency` (and recompute fingerprint accordingly
  for edited records; legacy unedited records keep their stored value).
- **Reports (`util/reports.js`)**: `yearlyReport`/`monthlyReport` accept
  `currency` in options (default `CAD`); output top-level `currency` is that
  account currency; all views use it for formatting. Existing math/shapes stay.
- Example display values for acceptance tests: `$1,234.56`, `−$12.34`,
  `+$12.34`, `€1,234.56`, `£1,234.56`, `¥1,234`.

## Theme spec

### Tokens & CSS (`src/client/css/app.css`, `docs/style-guide.md`)

- Keep existing light tokens on `:root` and add a `[data-bs-theme="dark"]`
  block after them (same selectors for Bootstrap mapping) setting
  `color-scheme: dark` and overriding `--buu-*` tokens + `--bs-*` mappings.
  Add `--buu-on-accent` (light `#ffffff`, dark `#16181d`) and use it for
  primary-button text/contrast in both themes. Avoid hard-coded light colors
  in component CSS where tokens exist; audit `.app-card`, inputs, tables,
  dropdowns, modals, toasts, `.app-admonition--*`, `.app-pill--dark`,
  `.auth-panel`/`.auth-card`, `.app-empty-state`, `.app-tag`, pagination.

Dark token values (starting point; contrast-check in `[e2e]`/manual):

| Token | Dark value |
| ----- | ---------- |
| `--buu-bg` | `#121418` |
| `--buu-surface` | `#1b1e24` |
| `--buu-surface-subtle` | `#232730` |
| `--buu-surface-hover` | `#2b2420` |
| `--buu-border` | `#2c313a` |
| `--buu-border-strong` | `#3a414d` |
| `--buu-ink` | `#f2f4f7` |
| `--buu-ink-soft` | `#c3c9d4` |
| `--buu-muted` | `#8f98a8` |
| `--buu-accent` | `#ff7a45` |
| `--buu-accent-strong` | `#f06a2e` |
| `--buu-accent-hover` | `#ff814f` |
| `--buu-accent-soft` | `#3a2419` |
| `--buu-accent-soft-2` | `#4d2c1c` |
| `--buu-on-accent` | `#16181d` |
| `--buu-success` / `--buu-success-soft` | `#3ecf9f` / `#123229` |
| `--buu-danger` / `--buu-danger-soft` | `#ff6b70` / `#3a1a1d` |
| `--buu-warning` / `--buu-warning-soft` | `#f0a63a` / `#3a2a12` |
| `--buu-info` / `--buu-info-soft` | `#6aa7ff` / `#16283f` |
| `--buu-shadow-card` | `0 1px 2px rgba(0,0,0,.4), 0 10px 30px rgba(0,0,0,.35)` |
| `--buu-shadow-pop` | `0 12px 40px rgba(0,0,0,.55)` |

- Dark palette (`chart.getPalette()`): expense `#ff8a50`, income `#3ecf9f`,
  net `#f2f4f7`, untagged `#98a2b3`, other `#4b5260`, grid `#2c313a`, tick
  `#8f98a8`, surface `#1b1e24`. Light palette unchanged (`chart.PALETTE`).
  Chart tooltips/legends use palette surface/ink so text remains readable in
  both themes.
- Theme change while charts are mounted: `chart.js` keeps the last config/opts
  per canvas (not just WeakMap state) and subscribes to `theme.onChange`; when
  the resolved theme changes it updates every live instance's palette-driven
  colors/options in place and calls `update()` (no destroy/recreate, 350 ms
  animation or 0 under reduced motion). Existing `016` update-or-create
  lifecycle and hooks remain unchanged.
- `index.html`: keep `data-bs-theme="light"` fallback on `<html>` and add the
  inline early theme script in `<head>` before the stylesheet links (reads only
  `buujai.theme.v1` / `matchMedia`; no network, no secrets). `main.start()`
  calls `theme.init()` before `router.start()`.

## UI spec

### Layout pattern

Settings uses the existing shell + page stack of cards
(`#settings-view.app-content`, style guide §3/§4) with centered modals in
`#settings-modals`. Auth pages keep the split auth layout; setup adds one form
field. Danger zone is a standard `.app-card` at the bottom with destructive
outline buttons; modal final confirms use `btn-danger` (style guide).

### Templates & files

| File | Change |
| ---- | ------ |
| `templates/setup.hbs` | Add `#setup-currency` select (`CAD` selected, options CAD/USD/AUD/EUR/GBP/JPY with labels `CAD — Canadian dollar ($)`, `USD — US dollar ($)`, `AUD — Australian dollar ($)`, `EUR — Euro (€)`, `GBP — British pound (£)`, `JPY — Japanese yen (¥)`), helper text; place between email and password. |
| `templates/settings.hbs` | Add cards in order: `#account-settings-card` (`#currency-select`, `#idle-timeout-select`, explanation text, `#account-settings-error`), `#appearance-card` (`#theme-select` options `system`/`light`/`dark`, default label `System (default)`), `#password-card` (`#change-password-form`, fields/submit/error), `#danger-zone-card` (`#delete-data-button`, `#delete-account-button`) placed after `#password-card` and before `#settings-modals` (Danger zone always last content card). Existing `#sessions-card` / `#recovery-kit-card` ids/behavior unchanged. |
| `templates/delete-data-modal.hbs` (new) | `#delete-data-modal`, checkboxes per §Flow, counts, `#delete-data-password`, `#delete-data-error`, `#delete-data-cancel`, `#delete-data-confirm`. |
| `templates/delete-account-modal.hbs` (new) | `#delete-account-modal`, warning copy, `#delete-account-password`, `#delete-account-error`, `#delete-account-cancel`, `#delete-account-confirm`. |
| `templates/idle-warning-modal.hbs` (new) | `#idle-warning-modal`, `#idle-warning-countdown`, `#idle-stay-button`; static/uncloseable. |
| `js/views/settings.js` | Load/render new cards; wire selects, password form, delete modals; refresh sessions after password change; unmount cleans modal refs. |
| `js/views/auth.js` | Read/validate `#setup-currency`; pass currency through create commit (account settings record); include login/setup `idleTimeoutMinutes` in `session.setUser`; keep recovery-kit flow ids unchanged. |
| `js/views/reports.js` / `transactions.js` / `import.js` / `components/transaction-actions.js` | Use account currency for all money format/parse and report options; import preview/commit use account currency. |
| `js/components/vault.js` | Password rewrap/apply methods; setup/migration commit persists `account_settings`; expose needed state. |
| `js/components/account-settings.js` (new) | As in §Client modules; also supplies counts? Views count via `store.getAll(kind).length`. |
| `js/components/idle.js` (new) + `templates/idle-warning-modal.hbs` | As in §Flow; router wires `onExpire`. |
| `js/util/theme.js` (new), `js/main.js`, `index.html`, `css/app.css` | Theme bootstrap/apply/dark tokens. |
| `js/router.js` | Idle lifecycle, `onActivity` hookup/cleanup, setupRequired local cleanup, `accountSettings.syncIdleTimeout()` after vault ready, session state subscription for idle timeout changes; keep `#/settings` route/title. |

### Settings page DOM & events

- `#settings-view.app-content` children order: `#settings-alert`,
  `#sessions-card`, `#recovery-kit-card`, `#account-settings-card`,
  `#appearance-card`, `#password-card`, `#danger-zone-card`, `#settings-modals`.
- Events table:

| Event | Handler |
| ----- | ------- |
| `change` `#theme-select` | `theme.setPreference(value)`; no API call; update select/label; charts subscribe and update. |
| `change` `#currency-select` | `accountSettings.setCurrency(value)`; save encrypted record; toast `Currency updated`; revert on failure + show `#account-settings-error`. |
| `change` `#idle-timeout-select` | `accountSettings.setIdleTimeout(minutes)` (`never` → `null`); server PUT then encrypted save; update session/idle; toast `Inactivity timeout updated`; revert/error on failure. |
| `submit` `#change-password-form` | validate; `vault.preparePasswordChange(newPassword)`; `api.account.changePassword`; apply vault/trusted device; clear fields; toast `Password changed`; refresh sessions. |
| `click` `#delete-data-button` | open `#delete-data-modal` with current counts; reset checks/password/error. |
| `change` checkboxes / `input` `#delete-data-password` | enable/disable `#delete-data-confirm` per rule. |
| `click` `#delete-data-confirm` | verify password; compute batch; `store.applyBatch`; close + toast `Selected data deleted` / inline error. |
| `click` `#delete-data-cancel` | close modal, no change. |
| `click` `#delete-account-button` | open `#delete-account-modal` (reset fields/error/confirm disabled). |
| `input` `#delete-account-password` | enable/disable `#delete-account-confirm`. |
| `click` `#delete-account-confirm` | `api.account.delete({password})`; on success clear local device/vault/store/session, `session.refresh()`, navigate `#/setup`, toast `Account deleted`; on error inline. |
| `click` `#delete-account-cancel` | close modal, no change. |
| idle activity events | record activity + throttled `api.session.activity()` heartbeat; `#idle-stay-button` resets timer. |
| `click` `#idle-stay-button` | hide warning, reset activity, send heartbeat. |

- Existing account menu, sessions table, recovery kit, redaction, import,
  reports, pagination hooks unchanged. `#/settings` topbar title stays
  `Settings`, sidebar remains 6 items.

### Accessibility & responsive

- Form controls have `<label for>`; selects use `.form-select`, inputs
  `.form-control`; errors use inline `.alert.alert-danger` (or `.invalid-feedback`
  inside modals) and are announced with `role="alert"` where practical.
- Idle warning modal: `role="dialog"`, `aria-modal="true"`, labelled title,
  countdown text readable; focus moves to `#idle-stay-button` when shown;
  Escape/backdrop do not dismiss. Respect reduced motion (no new animation
  required).
- Danger zone buttons wrap on narrow screens (`d-flex flex-wrap gap-2`);
  modals centered, scrollable body if content exceeds height.
- Theme controls use native select (keyboard accessible); chart/contrast
  colors meet legibility in dark mode; dark `--buu-on-accent` keeps primary
  button contrast.

## Edge cases

- **Theme pref invalid / localStorage blocked** → treat as `system`; apply
  theme best effort; never crash.
- **OS theme changes while app open** → `matchMedia` change updates
  `data-bs-theme` when preference is `system`; charts update in place.
- **Charts on auth pages** → none; auth hero remains orange in both themes.
- **Two tabs with different theme preference** → `storage` event updates other
  tabs to the latest value.
- **Setup currency invalid** → fallback `CAD`; setup select cannot submit
  unsupported value from UI.
- **Existing account has no `account_settings` record** → defaults `CAD` +
  `30 minutes`; no record is written until a setting changes (except migration
  setup flows may write defaults as part of commit). Existing EUR transaction
  records display as account currency (default `$` CAD formatting) until user
  changes currency; `tx.currency` remains stored but unused for display.
- **Changing currency** → only affects display/new imports; amounts not
  converted; existing records untouched; fingerprint of existing records not
  recomputed.
- **Zero-decimal JPY** → import/manual amount parser accepts integer yen
  only; fractional yen amounts produce a row/field error; format shows `¥1,234`
  with no decimals; switching to JPY does not convert existing amounts.
- **Currency/format rounding** → integer minor-unit math only; no float.
- **Delete data with dependencies** → deleting Tags also deletes tag rules and
  clears transaction tag assignments; deleting Tag rules removes rule-sourced
  assignments only (manual remain); deleting Import history nulls
  `importBatchId` on remaining transactions; one `store.applyBatch` call passes
  incremental validation equivalent to `validateAll`; failure leaves store and
  server unchanged.
- **Delete data with empty categories** → checkbox disabled, no-op allowed,
  `#delete-data-confirm` stays disabled if nothing selectable/checked.
- **Delete data wrong password** → no records touched; verify does not rotate
  or delete current session; error shown inline.
- **Delete data concurrency** → uses current store snapshot; another tab's
  changes are outside `010` multi-tab scope (last write wins).
- **Password change wrong current password** → `401 INVALID_PASSWORD`, no
  password/vault/session change, modal/form stays.
- **Password change with disabled WebCrypto / locked vault** → client error,
  no server call.
- **Password change new password == current** → client validation blocks; server
  also rejects `422 PASSWORD_UNCHANGED`.
- **Password change with not-remembered device** → trusted-device record stays
  absent; current browser keeps working; reload requires login with new
  password (+ Secret Key since not remembered).
- **Password change with remembered device** → current browser's trusted record
  rewritten with new fingerprint/same DEK/Secret Key; other remembered devices
  have stale fingerprint + revoked sessions → must use new password + recovery
  kit on next login; login flow's existing fingerprint mismatch deletes stale
  record and shows the Secret Key field after `Incorrect password or Secret
  Key.` failure.
- **Password hash update vs vault envelope atomicity** → single server
  transaction; if DB holds old vault, old password still unwraps; if vault
  envelope invalid, entire request rejected before writes.
- **Account deletion wrong password** → nothing deleted.
- **Account deletion while other sessions exist** → all sessions deleted;
  other browsers get `401`/`setupRequired` on next contact and clear their
  local trusted device/store; offline browsers cannot be wiped remotely
  (`012` caveat).
- **Account deletion clears `account_settings`/vault/records** → `GET
  /api/session` `setupRequired:true`, `vaultExists:false`,
  `migrationRequired:false`, `idleTimeoutMinutes:30`; setup can run again.
- **Idle timeout Never** → client no warning/sign-out; server ignores idle
  expiry; absolute `expires_at` 30-day cap, logout, and revocation still
  apply.
- **Idle timer throttling / laptop sleep** → on wake/visibility/focus `tick`
  immediately expires or warns; server rejects after idle limit on next
  request; `GET /api/session` watcher does not keep session alive.
- **Background `GET /api/session` watcher** → must not update `last_seen_at`
  and must not reset the client idle timer via `api.onActivity`.
- **Idle warning open** → only `#idle-stay-button` resets; activity events are
  ignored while warning is open; Escape/backdrop no-op; if server already
  expired (skew/sleep), `api.session.activity()`/next request returns `401` →
  normal expired flow.
- **Idle timeout changed while session idle** → new value applied from
  existing `last_seen_at`; client resets timer on local activity only; if new
  timeout is already exceeded, next tick warns/expires and server rejects.
- **Cross-tab idle** → activity in one tab updates shared storage and resets
  other tabs (hiding their warning); expiry writes logout key so all tabs clear
  and redirect; logout in one tab stops other tabs via existing session
  watcher/401 or storage event.
- **Setup abandoned before recovery-kit Continue** → account exists without
  vault; next login runs the create-vault flow with default `CAD`/30 (user can
  change currency later).
- **Migration flow** → legacy migration creates the v3 store + default
  `account_settings` (`CAD`, 30) record; existing `currency` fields in migrated
  transactions remain in payloads but display uses account currency.
- **Idle-expired session row cleanup** → `deleteExpiredSessions` and
  `findSession` delete idle-expired rows; `GET /api/sessions` excludes them;
  tombstone behavior unchanged.
- **Existing settings DOM hooks** → `#sessions-table`, `#forget-device-button`,
  `#download-recovery-kit-button`, modal ids and auth ids unchanged; session
  tests keep passing.
- **No plaintext on the wire** → currency/idle settings are inside encrypted
  `account_settings`; `/api/account/idle-timeout` sends only timeout minutes
  (non-secret); `/api/account/password` sends passwords over TLS + opaque vault
  envelope; `/api/account/delete` sends password only; delete-data sends only
  encrypted record batches; tests assert request bodies never contain
  currency-of-record/plaintext titles/tags/patterns/CSV/Secret Key.

## Acceptance criteria

Tag tiers per `AGENTS.md`. New/updated suites: `tests/format.test.js` (or
existing formatting tests), `tests/domain.test.js`/`tests/records.test.js`,
`tests/migrations.test.js`, `tests/session.route.test.js`,
`tests/account.route.test.js` (new), `tests/sessions.route.test.js`,
`tests/browser/account-settings.ui.test.js` (new),
`tests/browser/idle.ui.test.js` (new), `tests/browser/settings.ui.test.js`,
`tests/browser/auth.ui.test.js`, `tests/browser/reports.ui.test.js`,
`tests/browser/transactions.ui.test.js`, `tests/browser/import.ui.test.js`,
`tests/browser/network.ui.test.js`, `tests/uiTokens.test.js` (CSS),
`tests/e2e/scenarios/theme-dark-mode.e2e.js` (new).

### Unit — formatting, currency, idle math, records, crypto `[unit]`

- [ ] `[unit]` Given `format.formatMinor(123456, 'CAD')`, then `$1,234.56`;
      `EUR`/`GBP` → `€1,234.56`/`£1,234.56`; `USD`/`AUD` → `$1,234.56`;
      `1234, 'JPY'` → `¥1,234`; `-123456, 'CAD'` → `−$1,234.56`; missing or
      unknown currency falls back to CAD formatting.
- [ ] `[unit]` Given `money.formatSignedMinor(123456, 'CAD')`, then
      `+$1,234.56`; `0, 'CAD'` → `$0.00` (no plus).
- [ ] `[unit]` Given `money.parseAmountInput('42.10', 'CAD')`, then
      `{ minor: 4210 }`; `-42` → `{ minor: -4200 }`; `'42.123'` returns error;
      `'42', 'JPY'` → `{ minor: 42 }`; `'42.5', 'JPY'` returns error;
      `minorToInput(4210, 'CAD') === '42.10'`, `minorToInput(42, 'JPY') === '42'`.
- [ ] `[unit]` Given `records.validateRecord('account_settings', …)` with
      supported currency/idle values (`null` allowed), then valid; invalid
      currency, non-allowed idle int/string, missing fields or extra fields
      throw `INVALID_RECORD`; `validateAll` rejects two `account_settings`
      records with `DATA_CORRUPT`, accepts one; `record-index` incremental check
      matches `validateAll` for add/update/delete of the settings record.
- [ ] `[unit]` Given `util/idle.computeIdleState({lastActivityAt:0, now:…,
      timeoutMinutes:30, warningMs:60000})`, then phases are `active` before
      29 min, `warning` at 29–30 min with remaining ms, `expired` at ≥30 min;
      `timeoutMinutes: null` → `active` forever.
- [ ] `[unit]` Given a v3 envelope + DEK + Secret Key, when
      `crypto.rewrapVaultEnvelope` is called with a new password, then the
      returned envelope has new salt/IV/ciphertext (same version/alg/kdf/
      iterations), deriving KEK from the new password + same email/Secret Key
      unwraps the same raw DEK bytes (old password fails), and existing record
      encryption/decryption still works with the unwrapped key.
- [ ] `[unit]` Given `util/theme` / CSS tokens, then `THEME_STORAGE_KEY ===
      'buujai.theme.v1'`; app.css contains a `[data-bs-theme="dark"]` block
      overriding `--buu-bg`, `--buu-surface`, `--buu-ink` and mapping
      `--bs-body-bg`/`--bs-body-color`; light tokens still present on `:root`.

### API — migration, idle timeout, account endpoints `[api]`

- [ ] `[api]` Given a fresh DB or DB after migration `5`, then migration `6`
      adds `users.idle_timeout_minutes INTEGER DEFAULT 30`, existing users are
      `30`, `schema_migrations` contains `1..6`, sessions/users are preserved,
      and re-opening is idempotent. (`tests/migrations.test.js`)
- [ ] `[api]` Given an account with `idle_timeout_minutes = 30` and a session
      whose `last_seen_at` is 31 minutes old, when any authenticated endpoint
      (e.g. `GET /api/records`) is called with that cookie, then `401
      UNAUTHENTICATED` and the session row is deleted; with
      `idle_timeout_minutes = NULL` the same request succeeds; with
      `GET /api/session` it returns `200 authenticated:false` (not 401) and
      does not touch `last_seen_at`. (`tests/session.route.test.js`)
- [ ] `[api]` Given an active session with `last_seen_at` older than 60 s, when
      `POST /api/session/activity` is called, then `200 { lastSeenAt }` and
      `sessions.last_seen_at` is updated to `lastSeenAt` regardless of the
      60 s throttle; a request after idle expiry returns `401` and does not
      revive the session; origin mismatch → `403 FORBIDDEN_ORIGIN`; no cookie
      → `401 UNAUTHENTICATED`.
- [ ] `[api]` Given `GET /api/session` with a valid cookie whose `last_seen_at`
      was 61 s ago, then `last_seen_at` is unchanged (GET /api/session does not
      touch); an authenticated `GET /api/sessions` still touches it (throttled)
      and `POST /api/session/activity` always updates it.
- [ ] `[api]` Given `GET /api/session`, `POST /api/session/setup` and
      `POST /api/session/login` responses, then they include
      `idleTimeoutMinutes` (`30` default/setup, stored value on login; `null`
      when Never); `GET /api/session` reports `30` when `setupRequired:true`.
- [ ] `[api]` Given `PUT /api/account/idle-timeout` with `{minutes: 60}`, then
      `200 { idleTimeoutMinutes: 60 }`, `users.idle_timeout_minutes = 60`, and
      a session idle for 45 minutes is still valid while idle for 61 minutes is
      `401`; `{minutes: 2}` and `{minutes: 5}` succeed (a session idle 3
      minutes under `2` is `401`, idle 4 minutes under `5` is valid);
      `{minutes: null}` succeeds and disables idle expiry;
      `{minutes: 45}`/string/missing/extra keys → `422 INVALID_IDLE_TIMEOUT`;
      no cookie → `401`; origin mismatch → `403`.
- [ ] `[api]` Given `POST /api/account/password` with the correct current
      password, a valid new password and a valid v3 vault envelope, then `200
      { changed: true }`; the old password no longer logs in, the new password
      logs in; `data_vault` holds the new salt/iv/ciphertext; the current
      session cookie still works; all other sessions for the account are
      deleted (`GET /api/tags` with another session's cookie → `401`).
- [ ] `[api]` Given `POST /api/account/password` with a wrong current password,
      then `401 INVALID_PASSWORD`, password hash/vault/sessions/current session
      unchanged; `newPassword` shorter than 8/unchanged/equal to current →
      `422 INVALID_PASSWORD`/`422 PASSWORD_UNCHANGED`; malformed vault →
      `422 INVALID_VAULT`; unknown keys → `422 INVALID_REQUEST`; no cookie →
      `401`; origin mismatch → `403`; never returns/logs passwords.
- [ ] `[api]` Given `POST /api/account/delete` with the correct password, then
      `204` with `Set-Cookie` clearing `buujai_session` (`Max-Age=0`);
      `encrypted_records`, `data_vault`, `sessions`, `users` are empty;
      `app_meta.data_migration = 'done'`; `GET /api/session` reports
      `setupRequired:true, authenticated:false, vaultExists:false,
      migrationRequired:false, idleTimeoutMinutes:30`; old cookie requests are
      `401`; setup can run again. Wrong password → `401 INVALID_PASSWORD`
      with no change; missing/invalid body → `422`; no cookie → `401`; origin
      mismatch → `403`.
- [ ] `[api]` Given request bodies/DB for all new endpoints, then no plaintext
      currency/idle setting is sent to the server (settings travel only inside
      encrypted `account_settings` records); password endpoints never log or
      persist plaintext passwords beyond argon2 hashes; `GET /api/sessions`
      never returns password/token hashes or idle values beyond existing shape.

### Browser — theme `[browser]` + `[e2e]`

- [ ] `[browser]` Given localStorage `buujai.theme.v1` unset and booting with
      no dark preference, then `document.documentElement` has
      `data-bs-theme="light"`; with `buujai.theme.v1='dark'` before boot, then
      `data-bs-theme="dark"`; with preference `system` and a mocked
      `matchMedia('(prefers-color-scheme: dark)')` matching, then `dark`.
      (`tests/browser/account-settings.ui.test.js`)
- [ ] `[browser]` Given `#/settings`, then `#appearance-card` renders
      `#theme-select` with options `system`/`light`/`dark` and the current
      preference selected; changing it to `dark` sets `data-bs-theme="dark"`,
      stores `buujai.theme.v1 === 'dark'`, and makes no network request;
      changing to `light`/`system` updates attribute/storage accordingly.
- [ ] `[browser]` Given `#/reports/<year>` rendered in light then switching
      theme to dark, then chart instances are not destroyed, their palette
      colors update to dark colors, and `update()` is called; switching back
      restores light colors. (Chart stub assertions; also verify auth pages
      follow theme.)
- [ ] `[e2e]` Scenario `theme-dark-mode`: in a real browser launched with
      `colorScheme: 'dark'` and no stored pref, `html[data-bs-theme="dark"]`,
      computed body/card backgrounds are dark and text ink light; reports chart
      canvas has rendered non-transparent pixels with dark palette; overriding
      theme to `light` in Settings (or init storage) yields light computed
      backgrounds; no console/page errors and no external requests (automatic
      scenario invariants). Covered by `tests/e2e/scenarios/theme-dark-mode.e2e.js`.

### Browser — currency & account settings `[browser]`

- [ ] `[browser]` Given `#/setup`, then `#setup-currency` exists with `CAD`
      selected by default and options CAD/USD/AUD/EUR/GBP/JPY; submitting setup
      with `EUR` selected persists an encrypted `account_settings` record with
      `currency: 'EUR'` and `idleTimeoutMinutes: 30` after recovery-kit
      Continue; the reports/transactions display uses `€`. With default CAD the
      record has `CAD` and displays `$`.
- [ ] `[browser]` Given an authenticated account with no
      `account_settings` record, then `#account-settings-card` shows
      `#currency-select` selected `CAD` and `#idle-timeout-select` selected
      `30`; report/transaction/import displays use `$`/CAD formatting (legacy
      record currency ignored).
- [ ] `[browser]` Given `#/settings`, changing `#currency-select` to `EUR`,
      then `store` has one `account_settings` record with `currency:'EUR'`, no
      plaintext currency leaves the browser (only encrypted records batch
      request), toast `Currency updated` shows, and navigating to reports
      displays `€1,234.56`-style values; changing to JPY formats `¥` with no
      decimals and reports/import use JPY.
- [ ] `[browser]` Given `#/settings`, `#idle-timeout-select` lists options in
      order `2 minutes`, `5 minutes`, `15 minutes`, `30 minutes`, `1 hour`,
      `4 hours`, `8 hours`, `Never`; changing it to `1 hour` sends `PUT
      /api/account/idle-timeout { minutes: 60 }`, saves the encrypted record
      with `idleTimeoutMinutes: 60`, updates idle tracker state, and shows
      toast `Inactivity timeout updated`; selecting `2 minutes` sends `{
      minutes: 2 }` and stores `2`; selecting `Never` sends `{ minutes: null }`
      and stores `null`; server failure reverts the select and leaves the
      record unchanged.
- [ ] `[browser]` Given an encrypted `account_settings` record with
      `idleTimeoutMinutes: 60` and server user value 30, when the vault becomes
      ready after boot/login, then the client calls `PUT
      /api/account/idle-timeout { minutes: 60 }` once and session state/idle
      tracker use 60.
- [ ] `[browser]` Given `#/import` preview/commit in a CAD account, then
      preview amounts render with `$` and committed transactions have
      `currency: 'CAD'`, fingerprint computed with CAD; in JPY account amount
      parsing rejects fractional yen and accepts whole yen; no CSV plaintext
      request bodies (network assertions).

### Browser — idle session `[browser]`

- [ ] `[browser]` Given an authenticated app with idle timeout `2` minutes and
      a deterministic test clock (`idle.setClock`/`tick`), when time advances
      60 s, then `#idle-warning-modal` opens with `#idle-warning-countdown`
      `60`; at 120 s with no click the inactivity sign-out flow runs. (Also
      covered at 30 min in the next criterion.)
- [ ] `[browser]` Given an authenticated app with idle timeout 30 minutes and
      a deterministic test clock (`idle.setClock`/`tick`), when time advances
      to 29 minutes with no activity, then `#idle-warning-modal` is shown with
      `#idle-warning-countdown` `60` and clicking `#idle-stay-button` hides the
      modal, resets activity, and calls `POST /api/session/activity`; with no
      click at 30 minutes, then `POST /api/session/logout` is called, memory/
      store are cleared, hash is `#/login?next=…`, and `#auth-notice` shows
      `Your session expired due to inactivity. Please sign in again.`;
      `buujai.trustedDevice.v1` remains. (`tests/browser/idle.ui.test.js`)
- [ ] `[browser]` Given idle timeout 30 minutes with warning open, then
      dispatching `keydown`/`pointerdown`/`click`/`scroll` does not close the
      warning or reset the countdown; countdown decreases each tick; with
      timeout Never no warning appears and no idle call occurs.
- [ ] `[browser]` Given any activity (`keydown`, `click`, `scroll`,
      navigation/hashchange, or a successful API call such as loading
      transactions), then the idle timer resets (warning does not appear at the
      old deadline); heartbeat `POST /api/session/activity` is sent at most
      once per 10 s throttle while active; `GET /api/session` watcher calls do
      not reset the timer.
- [ ] `[browser]` Given the session is signed out by idle expiry in tab A
      (storage `buujai.idleLogout.v1` write), then a second env/tab receives
      the storage event and its next tick/perceived activity clears memory/
      store and redirects to `#/login` with the inactivity notice without
      dumping decrypted DOM.
- [ ] `[browser]` Given a session whose server `last_seen_at` is older than
      the account timeout, when the client calls an authenticated API or the
      session watcher polls, then `401 UNAUTHENTICATED`/`authenticated:false`
      triggers the existing session-ended/expired redirect to `#/login` with
      notice; no decrypted data remains.
- [ ] `[browser]` Given `#idle-warning-modal`, then it has no close button,
      `Stay signed in` (`#idle-stay-button`) button, and backdrop/Escape do not
      dismiss (stub/attribute checks).

### Browser — password change `[browser]`

- [ ] `[browser]` Given `#/settings` `#password-card`, submitting mismatching
      confirm or short new password or unchanged password shows the
      validation error in `#change-password-error` and makes no
      `/api/account/password` request.
- [ ] `[browser]` Given correct current password and valid new password, when
      submitted, then `POST /api/account/password` is sent with
      `currentPassword`, `newPassword`, and the new v3 vault envelope (not the
      old salt/iv/ciphertext), toast `Password changed` shows, inputs clear,
      the sessions table reloads with only the current session, and the
      current browser stays signed in. A second env logging in with the old
      password fails; the new password + recovery kit (Secret Key) unlocks
      existing data; old password cannot unwrap the vault envelope.
- [ ] `[browser]` Given a remembered current browser, after password change
      the local trusted-device record's `vaultFingerprint` matches the new
      vault envelope and a page reload with the same DB stays unlocked; a
      second browser with the old trusted record and deleted session is
      redirected to login and requires Secret Key after the mismatch.
- [ ] `[browser]` Given wrong current password, then server returns `401
      INVALID_PASSWORD`, `#change-password-error` shows `Current password is
      incorrect.`, vault/session/data unchanged, and the app does not log out.
- [ ] `[browser]` Given login and setup pages, then no forgot-password/reset
      link or email flow exists (`#login-form` links unchanged; only existing
      lost-Secret-Key reset link remains).

### Browser — delete data & delete account `[browser]`

- [ ] `[browser]` Given `#/settings`, then `#danger-zone-card` is the last
      content card in `#settings-view` (before `#settings-modals`) with
      `#delete-data-button` and `#delete-account-button` (outline-danger);
      clicking `#delete-data-button` opens `#delete-data-modal` with five
      category checkboxes, counts matching the store, unchecked and disabled
      when count 0; `#delete-data-confirm` is disabled until a category is
      checked and password typed.
- [ ] `[browser]` Given delete-data categories Transactions + Tag rules
      selected with correct password, then batch requests only carry opaque
      record ids; after success all transactions and tag rules are gone, tags,
      redaction rules and import history remain, the `account_settings` record
      and vault remain, `validateAll` passes, modal closes and toast `Selected
      data deleted` shows. Given Tag rules alone selected, remaining
      transactions keep manual tags but lose rule-sourced tag assignments.
- [ ] `[browser]` Given delete-data Tags selected, then tags and tag rules are
      deleted and all transaction tag assignments removed; given Import
      history selected, then batches are deleted and remaining transactions
      have `importBatchId: null`; given Redaction rules selected, only those
      records are deleted; combinations stay valid.
- [ ] `[browser]` Given delete-data with wrong password, then `POST
      /api/session/verify` rejects `401 INVALID_PASSWORD`, `#delete-data-error`
      shows `Incorrect password`, no records are deleted, modal stays open,
      and the session remains valid.
- [ ] `[browser]` Given `#delete-account-modal`, wrong password shows inline
      error and no change; correct password calls `POST /api/account/delete`,
      clears `buujai.trustedDevice.v1`, clears store/memory/DOM data, and
      lands on `#/setup` with `#setup-form` (hash `#/setup`); `GET /api/session`
      reports `setupRequired:true`; logging in without setup is not possible;
      setup can create a new account/vault.
- [ ] `[browser]` Given an account deleted from another browser, when this
      app boots/refreshes and sees `setupRequired:true`, then its trusted-device
      record is removed, no data view renders, and it routes to `#/setup`.
- [ ] `[browser]` Given all account settings/delete/password/idle network
      activity, then request bodies never contain plaintext titles, tags,
      patterns, filenames, CSV, Secret Key, currency, or idle timeout except
      `minutes` on `/api/account/idle-timeout`; requests stay under
      `/api/session*`, `/api/account/*`, `/api/vault`, `/api/records*`,
      `/api/migration/*`.

### `[browser-manual]`

- [ ] `[browser-manual]` Visual check: light and dark themes both look
      coherent across shell, cards, tables, forms, modals, toasts, admonitions
      and auth pages; dark contrast is readable; no light flashes on reload;
      reports/transactions/import look consistent; Settings new cards and
      Danger zone at bottom read clearly; idle warning modal is focused and
      readable; setup currency field fits the auth card; delete modals are
      clear and scroll on small screens.
- [ ] `[browser-manual]` Real-browser timing check: stay idle on a page with
      the `2 minutes` setting → warning at 60 s, sign-out at zero; clicking
      Stay signed in resets; activity in another tab resets the warning;
      sleeping/waking a laptop leads to login with no decrypted data visible.

## Browser acceptance tests

- **Theme/account settings:** `tests/browser/account-settings.ui.test.js` —
  theme preference/attribute/storage/mocked matchMedia, Appearance select,
  chart palette update via Chart stub, setup currency, currency select
  persistence/formatting examples, idle timeout select server+record sync,
  sync-on-ready, password change validation/success/errors/trusted-device
  record, delete-data permissions/combinations/errors, delete-account flow and
  setupRequired cleanup, network/zero-knowledge assertions.
- **Idle:** `tests/browser/idle.ui.test.js` — deterministic clock tests for
  warning/countdown/stay/expiry/logout, activity resets + heartbeat throttle,
  API activity, warning ignores activity, Never, cross-tab storage events,
  server-expired 401 handling, modal attributes/static behavior.
- **Extensions:** update `tests/browser/env.js` / `fixtures.js` for seeded
  `account_settings`, user idle timeout, deterministic clock/theme helpers,
  and `env.loader.load` access in tests; update existing suites
  (`auth`, `settings`, `import`, `transactions`, `reports`, `network`,
  `pagination`, `ui-refresh`) for CAD/$ formatting and the new Settings card
  structure while preserving all existing DOM hooks.
- **E2E:** add `tests/e2e/scenarios/theme-dark-mode.e2e.js` (id
  `theme-dark-mode`) per above; `bun run e2e -- --only=theme-dark-mode` must
  pass. No other new e2e scenario is required; no interactive browser/MCP use.

## Task breakdown

1. **Backend — migration & auth service.**
   - Append migration `6 — session-idle-timeout` in
     `src/server/db/migrations.js` (idempotent users column, default 30);
     update `tests/migrations.test.js` (latest version 6, upgrade from 5,
     backfill 30, idempotent, fresh DB).
   - `services/auth.js`: idle option constant/validation;
     `findSessionRecord(db, token, { touch })` joins
     `users.idle_timeout_minutes`, checks idle expiry before touch/revoked,
     returns `null` after deleting idle-expired rows, supports `touch:false`;
     keep lazy touch for authenticated requests; `deleteExpiredSessions`
     deletes idle- and absolute-expired rows; helper to touch activity
     unconditionally; password change/delete account transaction helpers
     (verify current password, update hash+vault+revoke other sessions;
     delete account data transaction).
2. **Backend — routes & gate.**
   - `routes/session.js`: `GET /api/session` (`{ touch: false }`,
     `idleTimeoutMinutes` always, setupRequired default 30), setup/login
     response includes `idleTimeoutMinutes`, add `POST /api/session/activity`.
   - New `routes/account.js` (or extend routes) for
     `PUT /api/account/idle-timeout`, `POST /api/account/password`,
     `POST /api/account/delete`; validate payloads, strict keys, use
     `validateVaultPayload`, clear cookie on delete; register in
     `src/server/index.js` before parameterised routes; ensure public allowlist
     unchanged (new routes authenticated) and gate/origin apply; API tests in
     `tests/session.route.test.js`, `tests/account.route.test.js`.
3. **Client — records, settings, currency, crypto.**
   - `util/records.js` + `util/record-index.js`: `account_settings` kind,
     validation, single-record invariant; tests.
   - `components/account-settings.js`: get/set/ensure/sync/onChange, defaults,
     encrypted record upsert, server mirror sync; `util/session.js` idle field
     + setter; `util/crypto.js` rewrap helper + unit tests;
     `components/vault.js` prepare/apply password change, setup/migration
     settings persistence.
   - `util/format.js`/`money.js` currency table + deterministic format/parse;
     update `util/import.js` (currency option/decimals), `util/reports.js`
     (currency option), views (`reports`, `transactions`, `import`,
     `transaction-actions`) to use account currency and ignore `tx.currency`
     for display; update bench page fallback; update all formatting/domain
     tests and fixtures to CAD/$ expectations (seed EUR where tests verify
     other currencies).
4. **Client — theme.**
   - `util/theme.js`, `index.html` inline bootstrap script + meta, `main.js`
     `theme.init()`; `css/app.css` dark tokens/overrides (audit hard-coded
     light colors, add `--buu-on-accent`); `components/chart.js` palette +
     theme subscription/update-in-place; `style-guide.md` dark section.
   - `templates/settings.hbs` Appearance card + wiring, CSS rule tests.
5. **Client — idle session.**
   - `util/idle.js` pure math + tests; `components/idle.js` tracker,
     listeners, heartbeat, warning modal template, cross-tab storage,
     deterministic clock hooks; `api.js` `session.activity` + `onActivity`
     hook; `router.js` start/stop/expire/notice/setupRequired cleanup,
     session subscription/sync; `session.js` idle state; tests
     `tests/browser/idle.ui.test.js` and unit tests.
6. **Client — Settings cards, password change, delete data/account.**
   - `templates/settings.hbs` cards/modals; `views/settings.js` wiring and
     flows; `templates/delete-data-modal.hbs`,
     `templates/delete-account-modal.hbs`; `api.js` account methods; setup
     currency in `templates/setup.hbs` + `views/auth.js`; add
     `tests/browser/account-settings.ui.test.js`; update
     `settings.ui.test.js`/`auth.ui.test.js`/`network.ui.test.js`.
7. **Tests & docs.**
   - Add `tests/e2e/scenarios/theme-dark-mode.e2e.js`; run
     `bun test`, `bun run test:browser`,
     `bun run e2e -- --only=theme-dark-mode`; update `AGENTS.md`,
     `docs/style-guide.md`, and revision notes in `004`/`010`/`011`/`012` if
     needed (architect updates conventions).
   - Report whether bench was run (only if benchmarked paths changed; no new
     `[bench]` criteria here).

## Revision 017.1 — short inactivity options for testing

Status: implemented.

- Add **2 minutes** and **5 minutes** to the allowed inactivity timeout values
  specifically to make testing practical without waiting 15+ minutes.
- `IDLE_TIMEOUT_OPTIONS` becomes `[2, 5, 15, 30, 60, 240, 480]` in **all four
  places** (keep them in sync): `src/client/js/util/idle.js`,
  `src/client/js/util/records.js` (record validation),
  `src/server/services/auth.js`, and the Settings select labels
  (`js/views/settings.js` `IDLE_LABELS`; also `AccountSettings` constants
  re-export from `idle.js`). `null`/`Never` unchanged; default remains `30`.
- `PUT /api/account/idle-timeout`, `account_settings` record validation and
  `PUT`/`POST` flows accept `2` and `5`; rejected values unchanged
  (`422 INVALID_IDLE_TIMEOUT` / `INVALID_RECORD`).
- No schema change: migration `6` stores the integer as given; the permitted
  values are enforced in the services/validation.
- The 60-second warning still applies to all non-null timeouts, so a 2-minute
  timeout warns with 1 minute remaining (and an activity heartbeat every 10 s
  is well within the 2-minute window; the server lazily touches `last_seen_at`
  every 60 s and `POST /api/session/activity` updates it unconditionally).
- Tests: `tests/format.test.js` expects `[2, 5, 15, 30, 60, 240, 480]`;
  records validation accepts 2/5 and still rejects e.g. 3/45; account/idle API
  tests for 2/5; Settings browser test lists the two new options and selects
  `2 minutes`; idle browser test at 2 minutes (warning at 60 s, sign-out at
  120 s via deterministic clock); `[browser-manual]` uses 2 min.

## Open questions

- **`Never` and the 30-day absolute session cap.** The spec keeps the `004`
  `expires_at` cap (30 days from login); `Never` only disables inactivity
  sign-out. If "Never" should mean a truly indefinite session (sliding
  `expires_at`/cookie refresh or no absolute expiry), that is a follow-up
  decision; current Settings helper copy states the 30-day limit.
- **Currency-specific exponent for legacy data.** Existing transaction
  records keep their stored `currency` field (ignored for display) and their
  `amountMinor` value; switching to JPY displays the same minor units as whole
  yen without conversion. Migrating or converting per-record currencies is
  deferred as agreed.
- **JPY fractional input.** Import/manual entry rejects fractional yen in a
  JPY account; if silent rounding is preferred instead, specify it before
  implementation.
- **Theme preference placement.** Theme is per-device (`localStorage`), not an
  encrypted account setting, because colour preference is device-specific; if
  account-synced theme is wanted later it can be added to `account_settings`.
- **Idle warning wording / `Never` helper copy.** Exact copy in §UI spec is a
  draft; label/string-only changes are acceptable without a new spec revision.
