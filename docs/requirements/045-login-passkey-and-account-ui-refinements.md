# 045 — Login, passkey and account UI refinements

> Status: implemented
> Owner: javascript-architect
> Depends on: `004-auth.md`, `006-ui-refresh.md`, `010-zero-knowledge-encryption.md`,
> `017-account-settings-theme-and-session-security.md`, `023-passkeys.md`,
> `028-multi-account.md`, `029-remembered-device-and-operator-cli.md`,
> `036-mobile-and-small-screens.md`, `038-mobile-layout-refinements.md`,
> `039-mobile-interactions-and-layout-fixes.md`, `043-data-export-import.md`,
> `AGENTS.md`, `docs/style-guide.md`.
> Revises: `004` (public login credential failures are now always generic; the
> topbar account trigger shows only the avatar), `006` (no `#nav-user-email`),
> `017` (account setup no longer asks for currency; new accounts always start
> in CAD), `023` (generic `PASSKEY_NOT_CONFIGURED` copy, passkey sign-in busy
> state, recovery-code entry is a secondary "Try another way" disclosure),
> `028` (join form currency removal; login error/message changes), `029`
> (remembered-device and auth error wording remain, topbar selector changes),
> `039` (`.app-user-email` rules removed), `AGENTS.md`, `docs/style-guide.md`.

## Summary & motivation

A round of auth/account polish feedback from real use:

1. **Both login buttons spin during passkey sign-in.** The auth view has one
   `busy` flag and re-renders the whole login template; `#login-submit`
   (password) and `#login-passkey-button` both render a spinner while the
   passkey ceremony is in flight.
2. **Passkey button turns blue during sign-in.** The re-rendered, disabled
   passkey button sits under the pointer and picks up the filled hover/active
   accent style, so it looks like a solid blue button. Entered password/Secret
   Key values are also discarded by the re-render if the ceremony fails.
3. **Topbar account menu shows the email address.** The account trigger should
   show only the profile avatar (initial) — the email address is not needed in
   the topbar.
4. **Account setup asks for a currency.** The invite join form includes
   `#setup-currency`; the product should always start new accounts in Canadian
   dollars (`CAD`). Currency remains editable in Settings.
5. **Passkey errors reveal account state.** `PASSKEY_NOT_CONFIGURED` displays
   `No passkey is configured for this account.` That wording should be generic
   for both unknown and no-passkey accounts.
6. **Fresh-install login message.** `POST /api/session/login` returns
   `409 SETUP_REQUIRED` with `Setup is required before logging in`, and password
   login on a passkey account returns `409 PASSKEY_REQUIRED` with
   `Sign in with your passkey or a recovery code.` Both reveal account state
   and differ from the standard `Invalid email or password` message. All public
   password credential failures must return the same generic error.
7. **Recovery code entry is an equal-weight button.** `#login-recovery-link` is
   currently a full-width secondary button shown next to the passkey CTA.
   Passkey-first vendors (Google, Microsoft, GitHub and similar) offer a
   single passkey CTA with a de-emphasized fallback link such as **Try another
   way** that opens the alternative method; recovery/backup codes are a
   fallback method, not a second primary login button. (Passkey vendors do
   offer recovery/backup codes, usually in account settings; they are not
   advertised as an always-prominent call to action on the main sign-in
   screen.) Keep `#login-recovery-link` as a subtle text link
   **Try another way** under the passkey button that reveals the existing
   recovery-code form; back returns to the passkey panel.

## Goals

- **G1 — Scoped busy states.** Password login, passkey login, recovery login,
  setup, vault unlock and vault create each control only their own button's
  spinner. While passkey sign-in is in flight, only `#login-passkey-button`
  spins; `#login-submit` is disabled without a spinner. Busy transitions update
  buttons in place (or otherwise preserve inputs/focus) so typed values are not
  lost.
- **G2 — Stable passkey button styling.** `#login-passkey-button` keeps its
  outline button style (`btn btn-outline-primary w-100`) while idle, focused,
  hovered and disabled; a disabled outline button must not receive the filled
  accent hover/active background. Never use `btn-primary` for the passkey
  button.
- **G3 — Avatar-only topbar account trigger.** Remove `#nav-user-email` from
  `partials/app-topbar.hbs`; `#nav-user-menu` contains only `.app-avatar` plus
  the dropdown caret. Remove `.app-user-email` CSS. Update tests/selectors that
  used `#nav-user-email` as a signed-in marker.
- **G4 — CAD-only account setup.** Remove `#setup-currency` from
  `templates/setup.hbs` and the join form; `views/auth.js` always persists
  `format.DEFAULT_CURRENCY` (`CAD`) in the initial `account_settings` record.
  Settings `#currency-select` stays unchanged.
- **G5 — Generic public credential errors.** `POST /api/session/login` and
  the public `POST /api/vault/reset` never expose `SETUP_REQUIRED`,
  `PASSKEY_REQUIRED`, or an account's auth mode: no accounts, unknown email,
  wrong password and passkey-only account all return the same
  `401 INVALID_CREDENTIALS` `Invalid email or password`. `PASSKEY_NOT_CONFIGURED`
  uses generic copy `Passkey sign-in failed.` for unknown/no-passkey accounts.
- **G6 — Secondary recovery disclosure.** `#login-passkey-panel` contains only
  the passkey button as its CTA and a subtle `btn-link` `#login-recovery-link`
  reading `Try another way`; clicking it shows `#login-recovery-form` as today.
- **G7 — Docs & tests.** Update affected earlier specs and shared conventions
  (`AGENTS.md`, `docs/style-guide.md`) plus unit/route/browser/e2e tests.

## Non-goals

- No change to passkey WebAuthn verification, challenge handling, recovery-code
  generation/consumption/step-up, vault key hierarchy, record formats, or
  database schema (no migration).
- No change to the Settings currency selector or existing accounts' stored
  currency.
- No change to invite validation or `POST /api/session/setup` semantics.
- No redesign of the auth layout, email-first passkey discovery, or the
  post-passkey vault unlock/create states.
- No change to authenticated `409 PASSKEY_REQUIRED` responses on
  `/api/session/verify`, passkey management, or passkey vault-reset endpoints
  (the caller already owns the authenticated session).
- No new runtime dependency; no build step; no benchmark changes (`[bench]`
  not applicable).

## User stories & flows

- As a passkey user, I want only the passkey button to show progress while the
  passkey prompt is open, so I know which action is running and my typed fields
  stay intact if I cancel.
- As a passkey user, I want the passkey button to stay an outline button while
  it is disabled during sign-in, not flash solid blue.
- As a signed-in user, I want the topbar account trigger to show only my avatar
  initial, keeping the menu accessible from the avatar icon.
- As an invited user, I want account setup to ask only for email and password;
  my account should start in CAD and I can change currency later in Settings.
- As a security-conscious user, I want failed sign-in attempts to show the same
  generic message whether the email is unknown, has no passkey, or uses a
  different sign-in method.
- As a passkey user who lost my passkey, I want a clear but secondary
  **Try another way** link that opens the recovery-code form.

### Flow — passkey sign-in busy state

1. On `#/login`, user clicks `#login-passkey-button`.
2. Client sets only passkey busy state: `#login-passkey-button` becomes
   `disabled` with `aria-busy="true"` and its spinner; `#login-submit` is
   disabled with its label `Sign in` and **no** spinner; `#login-recovery-link`
   is disabled; `#login-email`, `#login-password`, `#login-secret-key` values
   and `#login-recovery-form` state are preserved.
3. `#passkey-waiting` overlay shows as today. On success, sign-in continues
   through `vault.afterPasskeyLogin`; on cancel/error busy clears, only the
   passkey button returns to normal, `#auth-error` shows the error, and the
   typed fields remain.
4. While a password login is in flight, the reverse holds: only `#login-submit`
   spins; `#login-passkey-button` is disabled with no spinner.
5. While recovery login is in flight, only `#login-recovery-submit` spins;
   `#login-recovery-back` is disabled.

### Flow — recovery-code entry

1. `#login-passkey-panel` shows `#login-passkey-button` (`Sign in with passkey`)
   and directly below it a subtle text link `#login-recovery-link`
   (`Try another way`, `btn btn-link btn-sm`, not `w-100`, not
   `btn-outline-secondary`).
2. Clicking `#login-recovery-link` hides `#login-form` and
   `#login-passkey-panel` and shows `#login-recovery-form` exactly as today
   (hint `Enter one of your one-time recovery codes.`, 40-hex placeholder,
   `#login-recovery-submit`, `#login-recovery-back` `Back to passkey sign in`).
3. `#login-recovery-back` clears the error/input and restores `#login-form` and
   `#login-passkey-panel`. Recovery state stays mutually exclusive with the
   password form.

### Flow — account setup

1. `#/join?code=...&email=...` renders `#setup-form` with `#setup-email`,
   `#setup-password`, `#setup-password-confirm`, `#setup-submit`; there is no
   `#setup-currency` field or helper text.
2. Submit validates email/password policy locally as today, calls
   `POST /api/session/setup`, then commits the vault and initial
   `account_settings` with `currency: 'CAD'` and `idleTimeoutMinutes: 30`.
3. Changing currency later in Settings works unchanged.

### Flow — failed public login/reset

1. `#/login` with the wrong password, an unknown email, a passkey-only account
   using the password form, or an install with no accounts all show
   `Invalid email or password` in `#auth-error` and stay on the login page.
2. `POST /api/vault/reset` from the lost-Secret-Key modal shows the same
   `Invalid email or password` in `#vault-reset-error` for unknown/no-account/
   passkey-only/wrong-password cases.
3. Passkey options/verify/recovery failures with unknown/no-passkey accounts
   show `Passkey sign-in failed.` (never `No passkey is configured for this
   account.`).

## Domain model

No changes. `account_settings.currency` remains a supported currency code and
new accounts are initialised to `CAD`; no schema migration.

## API contract

### `POST /api/session/login`

- **Frontend call:** `api.session.login({ email, password, userAgent })`
- Remove the `409 SETUP_REQUIRED` (`Setup is required before logging in`) and
  `409 PASSKEY_REQUIRED` (`Sign in with your passkey or a recovery code.`)
  responses from this public endpoint.
- No accounts, unknown email, wrong password and passkey-only account all return
  `401`:
  ```json
  { "error": { "code": "INVALID_CREDENTIALS", "message": "Invalid email or password" } }
  ```
  Keep timing/rate-limit behavior: use the existing dummy password
  verification path for unknown/no-account/passkey-only emails; record failed
  attempts as today; the existing client/account limiters and lockout checks
  stay; a suspended account with a correct password still returns
  `403 ACCOUNT_SUSPENDED` (`This account has been suspended.`).
- Successful login response is unchanged
  (`{ user, expiresAt, idleTimeoutMinutes, authMode: 'password' }`).

### `POST /api/vault/reset`

- **Frontend call:** `api.vault.reset({ email, password })`
- Public password-confirmed reset keeps its existing success behaviour.
- No accounts, unknown email, wrong password and passkey-only account all return
  the same `401 INVALID_CREDENTIALS` `Invalid email or password` (no
  `SETUP_REQUIRED`/`PASSKEY_REQUIRED` on this public route). Keep dummy
  verification, failed-attempt counters, lockout and rate limits.
- The authenticated passkey reset route (`POST /api/vault/reset/passkey`)
  continues to use `PASSKEY_REQUIRED` for legacy accounts.

### `POST /api/session/passkey/options`

- Unknown email and an account with no passkey credentials both keep
  `409 PASSKEY_NOT_CONFIGURED`, but the message becomes exactly:
  `Passkey sign-in failed.`
- Error shape:
  ```json
  { "error": { "code": "PASSKEY_NOT_CONFIGURED", "message": "Passkey sign-in failed." } }
  ```
- No account-existence/auth-mode details in the message. Status/code stay as
  documented in `023`/`028`.

### `POST /api/session/passkey/verify` and `POST /api/session/recovery/login`

- When there are no passkey credentials for the account, keep
  `409 PASSKEY_NOT_CONFIGURED` with the same generic message
  `Passkey sign-in failed.` (no `No passkey is configured for this account.`).
- Other error codes/messages (`PASSKEY_VERIFICATION_FAILED`,
  `INVALID_RECOVERY_CODE`, `ACCOUNT_SUSPENDED`, rate limits) are unchanged.

### Authenticated endpoints

- `POST /api/session/verify`, `POST /api/passkeys/*` and
  `POST /api/vault/reset/passkey` keep their existing `409 PASSKEY_REQUIRED`
  contract for legacy/password mode; those responses are authenticated and are
  not account-enumeration surfaces.

## UI spec

### Templates

- `src/client/templates/login.hbs`:
  - `#login-passkey-panel` contains `#login-passkey-button` (`btn btn-outline-primary w-100`,
    label `Sign in with passkey`) and, below it,
    `#login-recovery-link` as `btn btn-link btn-sm p-0 mt-2` with text
    `Try another way`. Remove the full-width `btn-outline-secondary` style.
  - Busy flags: render a spinner only inside the button for the action in
    flight:
    - `passkeyBusy` → `#login-passkey-button` disabled, `aria-busy="true"`,
      spinner + `Sign in with passkey`; `#login-submit` disabled, no spinner,
      text `Sign in`; `#login-recovery-link` disabled.
    - `passwordBusy` → `#login-submit` disabled, spinner + `Sign in`;
      `#login-passkey-button` disabled, no spinner; `#login-recovery-link`
      disabled.
    - `recoveryBusy` → `#login-recovery-submit` disabled, spinner + `Sign in
      with recovery code`; `#login-recovery-back` disabled; recovery form
      stays visible with the existing error handling.
  - `#login-recovery-form` ids/hint/placeholder/back text unchanged
    (`#login-recovery-hint`, `#login-recovery-code`, `#login-recovery-submit`,
    `#login-recovery-back` `Back to passkey sign in`).
  - Keep `#login-remembered-note` (`Secret Key not needed on this remembered
    device.`), but give it the same bottom spacing as the form fields
    (`mb-3` on the note or an equivalent wrapper) so when
    `#login-secret-key-group` and `#login-remember-device-group` are hidden
    there is a normal vertical gap between the note and `#login-submit`;
    the note must not touch the Sign in button.
  - `#login-email`, `#login-password`, `#login-secret-key` values must survive
    a passkey or recovery error (do not re-render/replace the form while busy
    or on error unless values are preserved).
- `src/client/templates/setup.hbs`:
  - Remove the currency `.mb-3` block (`#setup-currency` and its helper text).
  - Keep `#setup-email`, `#setup-password`, `#setup-password-confirm`,
    `#setup-submit`, notice/error boxes and busy behavior.
- `src/client/templates/partials/app-topbar.hbs`:
  - Remove `<span id="nav-user-email" class="app-user-email">{{user.email}}</span>`.
  - Keep `#nav-user-menu` button, `.app-avatar` (`{{avatarInitial}}`), dropdown
    caret, `aria-label="Account menu"`, and the dropdown items unchanged.
- `src/client/templates/settings.hbs`: unchanged (`#currency-select` stays in
  `#account-settings-card`).

### RequireJS modules & client state

- `src/client/js/views/auth.js`:
  - Replace the single `busy` boolean for login-state buttons with a
    `busyAction` (`null | 'password' | 'passkey' | 'recovery' | 'setup' |
    'unlock' | 'create'`) or separate flags; expose `passwordBusy`,
    `passkeyBusy`, `recoveryBusy`, `setupBusy`, `unlockBusy`, `createBusy` to
    templates. Keep a guard so overlapping actions are ignored.
  - Update busy UI in place (button `disabled`, `aria-busy`, spinner markup)
    instead of calling `render()` for busy transitions inside the login/recovery
    state; preserve typed field values and focus. Errors still render in place
    via `renderErrorInPlace`/existing error handling without wiping typed
    fields.
  - `submitPasskeyLogin` sets only passkey busy; `submit` for login sets only
    password busy; `submitRecovery` sets only recovery busy; setup/unlock/create
    use their own flags. Clear the flag on success/cancel/error.
  - `submitSetup(email, password)` no longer reads `#setup-currency`; always
    call `accountSettings.ensure({ currency: format.DEFAULT_CURRENCY,
    idleTimeoutMinutes: 30 })` and pass
    `{ initialSettings: { currency: format.DEFAULT_CURRENCY, idleTimeoutMinutes: 30 } }`
    to `commitCreate`.
- `src/client/js/router.js`: no functional change required; continue computing
  `avatarInitial` from the account email for the avatar circle.

### CSS

- `src/client/css/app.css`:
  - Remove `.app-user-email` rules (including the narrow/compact display rule)
    and any `.app-user-email` references; keep `.app-avatar` 32px circle.
  - Adjust `.app-user-button` padding so the avatar-only button remains balanced
    (e.g. symmetric horizontal padding) and still provides a 44px touch target
    at compact/mobile tiers if applicable.
  - Add disabled outline-button styling so disabled outline buttons never take
    the filled accent hover/active background, e.g.:
    ```css
    .btn-outline-primary:disabled,
    .btn-outline-primary:disabled:hover,
    .btn-outline-primary:disabled:focus,
    .btn-outline-primary:disabled:active {
      background-color: transparent;
      color: var(--buu-accent-strong);
      border-color: var(--buu-accent-strong);
      opacity: 0.65;
    }
    ```
    This keeps `#login-passkey-button` outlined while waiting even with the
    pointer over it.
  - `#login-recovery-link` is a `btn-link` text link; no full-width secondary
    button styling.

### Events / interactions

- `#login-passkey-button` click → passkey busy only; `#login-submit` click →
  password busy only; `#login-recovery-link` click → recovery state (disabled
  while any auth action is busy); `#login-recovery-back` → restore panel/form.
- `#setup-form` submit → setup busy; no currency field read.
- `#nav-user-menu` → existing dropdown behavior (Settings, Log out, footer
  links) with avatar-only trigger.

## Edge cases

- **Passkey cancel/verify error/unsupported browser:** busy state clears; only
  the passkey button spinner stops; password/Secret Key/email values remain;
  error renders in `#auth-error` without re-rendering inputs.
- **Passkey login on a remembered device vs new browser:** vault unlock/create
  states still replace the login view as in `023`/`029`.
- **Recovery link clicked while busy:** ignored/disabled; back disabled while
  recovery submit is in flight.
- **Empty email on passkey click:** existing `Enter your email address first.`
  message remains, no API call, no busy state left behind.
- **No accounts on `#/login`:** login shows `Invalid email or password`; no
  visible setup message; `GET /api/session.setupRequired` stays `true` for API
  consumers.
- **Passkey-only account using password form:** same generic error; user still
  has the passkey button and `Try another way`.
- **Suspended account:** correct password still shows `This account has been
  suspended.`; wrong password stays generic.
- **Topbar without email:** `#nav-user-menu` still has accessible name
  `Account menu`; avatar initial falls back to `B` for an empty email; no email
  appears in `#app-topbar` text/DOM.
- **Setup without currency:** all new accounts get CAD including new accounts
  created after a previous account was deleted; existing `account_settings`
  currencies are untouched.

## Acceptance criteria

Every criterion is tagged with its verification tier.

### API `[api]`

- [ ] `[api]` Given an empty database, when `POST /api/session/login` is called
      with `{ email, password }`, then the response is `401` with
      `{ error: { code: 'INVALID_CREDENTIALS', message: 'Invalid email or password' } }`
      (no `409`, no `SETUP_REQUIRED`, no visible setup message).
- [ ] `[api]` Given unknown email, wrong password, and a passkey-only account,
      when `POST /api/session/login` is called, then all three return the same
      `401 INVALID_CREDENTIALS` status/body (`Invalid email or password`) with no
      `PASSKEY_REQUIRED`; rate-limit/lockout checks remain intact and a
      suspended account with a correct password still returns
      `403 ACCOUNT_SUSPENDED`.
- [ ] `[api]` Given an empty database, unknown email, wrong password or a
      passkey-only account, when public `POST /api/vault/reset` is called, then
      all return the same `401 INVALID_CREDENTIALS` `Invalid email or password`
      (no `SETUP_REQUIRED`/`PASSKEY_REQUIRED`); authenticated
      `POST /api/vault/reset/passkey` and `/api/session/verify` still return
      `409 PASSKEY_REQUIRED` for legacy accounts.
- [ ] `[api]` Given unknown email and password-only account, when
      `POST /api/session/passkey/options` is called, then both return `409`
      `PASSKEY_NOT_CONFIGURED` with message exactly `Passkey sign-in failed.`;
      no response contains `No passkey is configured for this account.`
- [ ] `[api]` Given no credentials on `POST /api/session/passkey/verify` or
      `POST /api/session/recovery/login`, then `PASSKEY_NOT_CONFIGURED` carries
      the generic message `Passkey sign-in failed.`; other passkey/recovery
      errors and codes keep their `023`/`028` behavior.

### Backend/client units `[unit]`

- [ ] `[unit]` Given auth view busy-state helpers, when each action starts and
      ends, only its corresponding busy flag is active and all flags clear on
      success, rejection or cancel.

### Browser `[browser]` (`tests/browser/` suites)

- [ ] `[browser]` Given a passkey account on `#/login` with a held WebAuthn
      ceremony, when `#login-passkey-button` is clicked, then
      `#login-passkey-button` is disabled with `aria-busy="true"` and exactly
      one `.spinner-border` inside it; `#login-submit` is disabled with text
      `Sign in` and no `.spinner-border`; `#login-recovery-link` is disabled;
      typed email/password/Secret Key values remain intact; cancelling hides
      `#passkey-waiting`, clears passkey busy, shows `#auth-error`, and restores
      enabled buttons (covered by `tests/browser/passkeys.ui.test.js`).
- [ ] `[browser]` Given a password login in flight on `#/login`, when
      `#login-submit` is clicked, then only `#login-submit` contains a spinner
      and `#login-passkey-button` is disabled with no spinner and label
      `Sign in with passkey` (covered by `tests/browser/auth.ui.test.js`).
- [ ] `[browser]` Given `#/login` idle and busy, `#login-passkey-button` always
      has classes `btn btn-outline-primary w-100` (never `btn-primary`) and its
      label `Sign in with passkey`; `#login-recovery-link` is a `btn-link`
      text link inside `#login-passkey-panel` with text `Try another way` (not
      `btn-outline-secondary`, not `w-100`); clicking it hides
      `#login-form`/`#login-passkey-panel` and shows `#login-recovery-form`;
      `#login-recovery-back` restores both and clears the input/error (covered
      by `tests/browser/passkeys.ui.test.js` and `auth.ui.test.js`).
- [ ] `[browser]` Given a remembered-device login where `#login-secret-key-group`
      and `#login-remember-device-group` are hidden, `#login-remembered-note`
      is visible with text `Secret Key not needed on this remembered device.`,
      carries bottom spacing (`mb-3` or an equivalent wrapper), and is not
      flush against `#login-submit` (covered by `tests/browser/auth.ui.test.js`
      class/DOM assertion and the `auth-login` e2e computed-gap assertion).
- [ ] `[browser]` Given a signed-in account, `#app-topbar` contains
      `#nav-user-menu` with `.app-avatar` showing the email's initial and has
      no `#nav-user-email` element; no account email text appears in the topbar;
      authenticated waits in browser suites use `#nav-user-menu`/`.app-avatar`
      instead of `#nav-user-email`; logged out there is no `#nav-user-menu`
      (covered by `tests/browser/ui-refresh.ui.test.js` and all updated shell
      waits).
- [ ] `[browser]` Given `#/join` with an invite, `#setup-currency` does not
      exist; submitting valid setup creates the vault and an encrypted
      `account_settings` record with `currency: 'CAD'` and
      `idleTimeoutMinutes: 30` after recovery-kit Continue; reports/transactions
      display `$`; Settings `#currency-select` still changes the stored
      currency to another supported code (covered by
      `tests/browser/account-settings.ui.test.js` and `join.ui.test.js`).
- [ ] `[browser]` Given an empty database on `#/login`, submitting the password
      form shows `Invalid email or password` in `#auth-error` (never `Setup is
      required`); given a passkey-only account, password form submission shows
      the same generic error; given no-passkey/unknown passkey attempt, the
      error is `Passkey sign-in failed.` (covered by `auth.ui.test.js` and
      `passkeys.ui.test.js`).

### Real browser `[e2e]`

- [ ] `[e2e]` Given scenario `auth-login` (extended), in a real browser:
      `#login-passkey-button` with `disabled` and pointer hover has computed
      background transparent / not the filled accent color and keeps its outline
      style; `#login-recovery-link` is a subtle `btn-link` `Try another way`;
      during an in-flight passkey-login state only `#login-passkey-button` shows
      a spinner (password submit disabled without spinner); on a
      remembered-device login the visible `#login-remembered-note` has a
      computed bottom gap of at least 12px before `#login-submit`; after
      successful sign-in `#app-topbar` has `.app-avatar` and no
      `#nav-user-email` or email address text; no console/page errors or
      external requests (covered by extended
      `tests/e2e/scenarios/auth-login.e2e.js`).
- [ ] `[e2e]` Given scenario `auth-setup-recovery-kit` (extended), the join
      form has no `#setup-currency` field and the created account's Settings
      `#currency-select` shows `CAD`; no console/page errors (covered by
      extended `tests/e2e/scenarios/auth-setup-recovery-kit.e2e.js`).

## Browser acceptance tests

- Update `tests/browser/passkeys.ui.test.js`:
  - replace `Use a recovery code` expectations with `Try another way` and
    assert the recovery link is a `btn-link` inside `#login-passkey-panel`;
  - add held-ceremony assertions for passkey-only busy state/no password
    spinner/preserved input values and cancel/error cleanup;
  - update signed-in waits from `#nav-user-email` to `#nav-user-menu` (or
    `#report-year`) and add a no-`#nav-user-email` assertion;
  - update generic error copy assertions.
- Update `tests/browser/auth.ui.test.js`:
  - split/replace the in-flight submit test so password busy spins only
    `#login-submit` and passkey button is disabled without spinner;
  - update signed-in waits and topbar checks;
  - add fresh-DB/passkey-only generic login error coverage;
  - update numbered setup helper if it fills currency.
- Update `tests/browser/join.ui.test.js` and
  `tests/browser/account-settings.ui.test.js`:
  - remove `#setup-currency` interactions/assertions; assert absent field and
    CAD initial settings after setup; keep Settings currency change test;
  - update signed-in waits to `#nav-user-menu`.
- Update `tests/browser/ui-refresh.ui.test.js`, `migration.ui.test.js`,
  `settings.ui.test.js`, `vault.ui.test.js` signed-in waits/assertions from
  `#nav-user-email` to `#nav-user-menu` and assert `#nav-user-email` is absent.
- Update `tests/mobileLayout.test.js` expectations for removed
  `.app-user-email` CSS rules.
- Add/update `tests/browser/passkeys.ui.test.js`/`auth.ui.test.js` CSS assertions
  as needed for the outline button class contract.
- No `[browser-manual]` checklist items.

## Task breakdown

1. **Backend errors:**
   - `src/server/routes/session.js`: remove `SETUP_REQUIRED` and
     `PASSKEY_REQUIRED` from `POST /api/session/login`; return generic
     `401 INVALID_CREDENTIALS` for no-account/unknown/passkey-only/wrong
     password with dummy-verify timing; change all `PASSKEY_NOT_CONFIGURED`
     messages to `Passkey sign-in failed.`
   - `src/server/routes/vault.js`: remove `SETUP_REQUIRED`/`PASSKEY_REQUIRED`
     from public `POST /api/vault/reset` generic invalid path; keep
     authenticated passkey routes unchanged.
   - Update `tests/session.route.test.js`, `tests/vault.route.test.js`,
     `tests/passkeyAuth.route.test.js`, `tests/accountLifecycle.route.test.js`,
     `tests/browser/account-settings.ui.test.js` server-error expectations.
2. **Auth UI busy/recovery/setup:**
   - `src/client/templates/login.hbs`, `src/client/js/views/auth.js`,
     `src/client/js/util/webauthn.js` integration as needed: scoped busy flags,
     in-place updates, only active spinner, passkey button always outline, subtle
     `Try another way` link, and bottom spacing on `#login-remembered-note` so
     it is not flush against `#login-submit`.
   - `src/client/templates/setup.hbs` + `views/auth.js`: remove currency field
     and always persist CAD.
   - `src/client/js/components/vault.js`/account settings initial settings
     remain compatible; no schema change.
3. **Topbar/CSS:**
   - `src/client/templates/partials/app-topbar.hbs`: remove `#nav-user-email`.
   - `src/client/css/app.css`: remove `.app-user-email` rules, adjust avatar
     button padding, add disabled outline-button hover/focus/active background
     guard and link spacing.
4. **Docs/specs:**
   - Update this spec references in `AGENTS.md` (auth error generic, recovery
     disclosure, topbar avatar-only, setup CAD, busy states), `docs/style-guide.md`
     (remove `#setup-currency`, `.app-user-email`; mention `Try another way`),
     and add `Revised by 045` notes to `004`, `006`, `017`, `023`, `028`,
     `029`, `039` where they conflict.
5. **Tests:**
   - Update all browser tests listed in §Browser acceptance tests.
   - Extend `tests/e2e/scenarios/auth-login.e2e.js` and
     `tests/e2e/scenarios/auth-setup-recovery-kit.e2e.js` per `[e2e]`
     criteria.
   - Run scoped `bun test tests/browser/passkeys.ui.test.js`,
     `auth.ui.test.js`, `join.ui.test.js`, `account-settings.ui.test.js`,
     route tests, then full `bun test`; run `bun run e2e -- --only=auth-login,auth-setup-recovery-kit`.

## Open questions

- None. Recovery-code access was confirmed with the requester: keep only the
  passkey CTA in the passkey panel and put recovery code entry behind a subtle
  **Try another way** link.
