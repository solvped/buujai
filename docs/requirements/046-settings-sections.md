# 046 — Settings sections (Account / Security)

> Status: implemented
> Owner: javascript-architect
> Depends on: `011-account-sessions-and-auth-refinements.md`,
> `017-account-settings-theme-and-session-security.md`,
> `023-passkeys.md`, `028-multi-account.md`, `036-mobile-and-small-screens.md`,
> `037-import-only-tagging-and-bulk-tags.md`, `039-mobile-interactions-and-layout-fixes.md`,
> `042-mobile-bottom-nav-viewport.md`, `043-data-export-import.md`,
> `044-mobile-modal-back-month-cells-and-tag-colors.md`, `docs/style-guide.md`, `AGENTS.md`.
> Revised by `047`: the Account section gains `#storage-card` between
> `#appearance-card` and `#data-card` (see `047-account-storage-quota.md`).
> Revises:
> - `017` / `043` — the flat Settings card list becomes two sections
>   (**Account**, **Security**) with a section sub-nav; one section is visible at
>   a time. Card ids, contents, order within each section and behaviour are
>   unchanged. Settings gains a read-only **Basic details** card
>   (`#account-details-card`).
> - `AGENTS.md` — Settings card order (`017`/`043` text) is replaced by the
>   per-section order and the `#/settings/<section>` routes in this spec;
>   `docs/style-guide.md` gains the settings-section pattern.
> Decisions confirmed with the user:
> - Two sections only: **Account** (Basic details, Account settings, Appearance,
>   Backup, Danger zone) and **Security** (Devices & sessions, Passkeys,
>   Password). No third Preferences section.
> - Sub-nav shows **one section at a time**; bare `#/settings` shows Account.
> - Basic details card contains the **email only**, read-only, from the existing
>   session user. No name, avatar or email-change flow.

## Summary & motivation

Settings is one long vertical stack of eight cards spanning account,
preferences, backup, security and destructive actions. Sessions, passkeys,
password and deletion sit next to currency and theme, so the page is long and
hard to scan. This spec groups the existing cards into an **Account** section
and a **Security** section, adds a left sub-nav (horizontal tabs on narrow and
phone widths) and a small read-only **Basic details** card showing the account
email. It is pure UI/client routing: no server, API, storage or record-format
change.

## Goals

- Group Settings into two sections with a clear scope:
  - **Account** — who the account is (email), preferences, backup, destructive
    actions.
  - **Security** — devices/sessions, passkeys, password.
- Show one section at a time; the active section is addressable by hash
  (`#/settings`, `#/settings/account`, `#/settings/security`) and switching
  sections updates in place (no remount, no refetch, no lost state).
- Preserve every existing card, id, control, modal and behaviour, plus the
  existing `#settings-alert` and `#settings-modals` containers.
- Stay consistent with the current light/dark token theme and the app shell
  breakpoints (desktop/compact side sub-nav, narrow/phone horizontal pill tabs).
- Add the read-only **Basic details** card (`#account-details-card`) with the
  signed-in email.

## Non-goals

- No backend, API, SQLite, record, vault or session changes. No new endpoint.
- No email change flow, no full name/avatar/profile photo fields, no operator
  contact link.
- No third settings section, no nested subsections, no drag-and-drop ordering.
- No reordering of existing cards inside a section beyond moving cards into
  their section (relative order from `043` is preserved).
- No changes to card internals (export/import modals, delete modals, passkey
  flows, password form, session/trusted-device behaviour per `030` if it lands,
  appearance select, currency/idle selects).
- No new runtime dependency; icons come from the existing inline SVG sprite
  (`util/icons.js`).

## User stories & flows

- As a user, I want to open Settings from the account menu and land on the
  Account section with my email, preferences, backup and deletion controls.
- As a user, I want a Security section that collects devices & sessions,
  passkeys and password change so I can review account security in one place.
- As a user, I want a link to a section (`#/settings/security`) so I can return
  to it after refresh, or use Back/Forward between sections.
- As a user on a phone, I want the section switcher as horizontal tabs above
  the cards, with no horizontal page scroll.

**Flow — open Settings:**
1. Account menu → **Settings**. Hash is `#/settings`; topbar title stays
   `Settings`.
2. The Account section is visible; Security is hidden. Sub-nav shows Account
   active (`aria-current="page"`).
3. All data (sessions, passkeys, session refresh) loads once on mount exactly
   as today, even for the hidden Security section.

**Flow — switch to Security:**
1. Click (or activate) the **Security** sub-nav link (`href="#/settings/security"`).
2. Hash becomes `#/settings/security`. The router matches `#/settings` and
   calls `settingsView.update(hash)` (existing same-view update convention,
   like `016` reports).
3. `update` toggles the `hidden` attribute on the two section elements, moves
   `.active`/`aria-current` on the links and scrolls the active scroll
   container to the top. No remount, no API call, no re-render of the cards.
4. Back returns to Account (same in-place switch).

## Domain model

No new entity, field, record or storage key. Data sources unchanged:

| Entity | Field | Type | Required | Notes |
| ------ | ----- | ---- | -------- | ----- |
| Session user (`GET /api/session` → `user`) | `email` | string | yes | Shown read-only in `#account-email`; already loaded by `session.js` (`state.user.email`). |
| Settings section | `section` | `'account' \| 'security'` | yes | Client-only view state derived from the hash; default `'account'`. Never persisted. |

## API contract

None. No endpoint, request/response or `api.*` method is added or changed. The
view keeps calling `api.sessions.list()`, `api.passkeys.list()` and
`session.refresh()` once on mount (unchanged).

## UI spec

### Routes and hash parsing

- `#/settings` → Account section (default). The hash is **not** rewritten to
  `#/settings/account`; existing tests and links keep `#/settings`.
- `#/settings/account` → Account section.
- `#/settings/security` → Security section.
- Any other `#/settings/<x>` (unknown/empty/trailing characters) → Account
  section, hash unchanged. A query string is ignored while matching
  (`#/settings/security?x` → Security); a trailing `/` is ignored.
- The topbar title remains `Settings` for every `#/settings*` hash (existing
  `router.navMeta` prefix match already does this; no router change).
- `views/settings.js` exports `update(hash)` in addition to `mount`/`unmount`
  (the router already delegates same-view hash changes to `update`). No router
  edit is needed.

### Template structure (`templates/settings.hbs`)

`#settings-view.app-content` direct children, in order, are exactly:

1. `#settings-alert` (unchanged error block with `#settings-retry`)
2. `#settings-layout.app-settings-layout`
3. `#settings-modals` (unchanged modal host, last child)

`#settings-layout` direct children, in order:

1. `<aside id="settings-subnav" class="app-settings-subnav">` containing
   `<nav aria-label="Settings sections">` and
   `<ul class="app-settings-nav-list">` with exactly two `<li>` items:
   - `<a class="app-settings-nav-link{{#if accountActive}} active{{/if}}"
     href="#/settings/account" data-settings-section="account"
     {{#if accountActive}} aria-current="page"{{/if}}>` with
     `<svg class="app-icon" width="18" height="18" viewBox="0 0 24 24"
     aria-hidden="true" focusable="false"><use href="#icon-account"></use></svg>`
     and `<span class="app-settings-nav-label">Account</span>`.
   - Same markup for Security: `href="#/settings/security"`,
     `data-settings-section="security"`, icon `#icon-lock`, label `Security`.
2. `<div id="settings-sections" class="app-settings-sections">` with two
   section elements (both always rendered; the inactive one carries the HTML
   `hidden` attribute):
   - `<section id="settings-section-account" class="app-settings-section"
     data-section="account" aria-labelledby="settings-section-account-title"
     {{#unless accountActive}} hidden{{/unless}}>` starting with
     `<h2 id="settings-section-account-title"
     class="app-settings-section-title">Account</h2>`, then the cards in this
     exact order:
     1. `#account-details-card` (new, below)
     2. `#account-settings-card` (Currency, Inactivity timeout — unchanged)
     3. `#appearance-card` (Theme — unchanged)
     4. `#data-card` (Backup — unchanged `043`)
     5. `#danger-zone-card` (Danger zone — unchanged, always last in Account)
   - `<section id="settings-section-security" class="app-settings-section"
     data-section="security" aria-labelledby="settings-section-security-title"
     {{#unless securityActive}} hidden{{/unless}}>` starting with
     `<h2 id="settings-section-security-title"
     class="app-settings-section-title">Security</h2>`, then the cards in this
     exact order:
     1. `#sessions-card` (Devices & sessions — unchanged; includes
        `#device-status`; any future `#trusted-devices-card` from `030` also
        lives in Security)
     2. `#passkeys-card` (Passkeys — unchanged `023`)
     3. `#password-card` (Password — unchanged `023`)

Cards are copied verbatim from the current template (ids, classes, copy,
`data-*`, loading/empty states, modals triggers). Only their parent section and
order change.

### Basic details card (`#account-details-card`)

```
<section class="app-card" id="account-details-card">
  <div class="app-card-head">
    <h2 class="app-card-title">Basic details</h2>
  </div>
  <label class="form-label" for="account-email">Email address</label>
  <input type="email" class="form-control app-readonly-field" id="account-email"
         value="{{email}}" readonly aria-describedby="account-email-help" />
  <div class="form-text" id="account-email-help">Your email address is used to sign in and cannot be changed in the app.</div>
</section>
```

- Read-only (`readonly` attribute, `input.readOnly === true`), selectable and
  copyable; not `disabled`.
- `value` is `state.email`, falling back to `session.getState().user.email`.
  The card renders immediately (never behind the loading spinner) and is
  outside `#sessions-card`/`#passkeys-card` loading conditionals.
- No buttons, no save action, no API call.
- Exact strings: title `Basic details`, label `Email address`, helper text
  `Your email address is used to sign in and cannot be changed in the app.`

### View state and behaviour (`views/settings.js`)

- Require `../util/scroll-container`.
- Add `section: 'account'` to the view `state` object (reset in `mount`).
- `sectionFromHash(hash)` (pure local helper):
  - non-string → `'account'`;
  - strip from the first `?` onward, strip a trailing `/`;
  - return `'security'` only when the result is `'#/settings/security'`,
    otherwise `'account'`.
- `mount(container)`: set `el`, reset state with
  `section = sectionFromHash(window.location.hash)` and `email` from the current
  session user, then run existing `load()`.
- `render()`: pass `accountActive: state.section !== 'security'`,
  `securityActive: state.section === 'security'`, and `email` to the template.
  Every re-render (load complete, load error, retry, session revoke, password
  change) keeps `state.section`, so the active section never flips back to
  Account. Open backup/export modal preservation and `wire()` are unchanged
  (wire continues to bind all controls in both sections, hidden or not).
- `applySection()`: no-op when `el` is null. Finds `#settings-section-account`
  and `#settings-section-security`; sets/removes the `hidden` attribute on each;
  for each `#settings-subnav .app-settings-nav-link` toggles `.active` and sets
  or removes `aria-current="page"` according to `data-settings-section`.
- `update(hash)`: compute `next = sectionFromHash(hash)`; if equal to
  `state.section`, return; otherwise set `state.section = next`, call
  `applySection()`, then `scrollContainer.reset()`. Never calls `load()` or any
  `api.*` method, and never replaces `innerHTML` (card DOM nodes stay identical).
- Sub-nav links are plain `<a href="#/settings/...">` anchors: the browser hash
  change fires `hashchange`, the router matches `#/settings` and calls
  `update(hash)`. No click handler is needed (do not use `pushState`).

### Icons (`util/icons.js`)

Add two 24×24 stroke symbols matching the existing style (`fill="none"
stroke="currentColor" stroke-width="1.8" stroke-linecap="round"
stroke-linejoin="round"`):

- `icon-account` — person outline (head circle + shoulders).
- `icon-lock` — padlock outline.

Add both names to `ICON_NAMES` and `SYMBOLS` so
`tests/browser/ui-refresh.ui.test.js` (sprite check for every `ICON_NAMES`
symbol) keeps passing.

### CSS (`src/client/css/app.css`)

Use only `--buu-*` tokens (no hex values), so both themes follow automatically.

- `.app-settings-layout`: `display: grid; grid-template-columns: 200px minmax(0, 1fr); gap: 1.25rem; align-items: start; min-width: 0;`
- `.app-settings-subnav`: `position: sticky; top: 16px; min-width: 0;`
- `.app-settings-nav-list`: reset list; flex column; gap `.25rem`.
- `.app-settings-nav-link`: `display: flex; align-items: center; gap: .6rem;`
  padding `.55rem .75rem`; `min-height: 40px`; pill radius
  `var(--buu-radius-control)`; `text-decoration: none`; font-weight 600;
  font-size `.925rem`; color `var(--buu-ink-soft)`; background transparent.
  Hover: background `var(--buu-surface-hover)`, color `var(--buu-ink)`.
  `.active`: background `var(--buu-accent-soft)`, color
  `var(--buu-accent-strong)`.
- `.app-settings-nav-label`: `white-space: nowrap`.
- `.app-settings-sections`: `min-width: 0`.
- `.app-settings-section`: `display: flex; flex-direction: column; gap: 1.25rem; min-width: 0;`
  and `.app-settings-section[hidden] { display: none !important; }`.
- `.app-settings-section-title`: `margin: 0; font-size: 1.25rem; font-weight: 700; color: var(--buu-ink); letter-spacing: -0.01em;`
- `.app-readonly-field` (on `input.form-control`): background
  `var(--buu-surface-subtle)`, color `var(--buu-ink-soft)`, `cursor: default`.
- `@media (max-width: 1000px)` (narrow + phone):
  - `.app-settings-layout`: single column (`grid-template-columns: minmax(0, 1fr); gap: .9rem;`).
  - `.app-settings-subnav`: `position: static;`.
  - `.app-settings-nav-list`: `flex-direction: row; overflow-x: auto; gap: .35rem;`
    horizontal scrolling lives on the nav itself (never the page).
  - `.app-settings-nav-link`: `flex: 0 0 auto; min-height: 44px; padding: .5rem .9rem;`
    (44px touch target).
  - `.app-settings-section`: `gap: .9rem;`
  - `.app-settings-section-title`: `font-size: 1.1rem;`
- Global focus-visible styling applies (no outline removal).

### Mobile behaviour

- `≥ 1001px` (compact/desktop): sub-nav is a sticky left column (200px) beside
  the section content; cards fill the remaining width as before.
- `≤ 1000px` (narrow/phone): sub-nav renders as a horizontal row of pill tabs
  above the section heading and cards; tabs scroll horizontally inside the
  nav; no page-level horizontal scroll; section heading and cards stack
  full width, each card keeps its existing stacked/mobile styling (`036`/`038`).
- The phone bottom tab bar and topbar title stay unchanged; Settings is still
  reached from the account menu.

## Edge cases

- Bare `#/settings`, `#/settings/`, `#/settings/unknown`, `#/settings/security/`
  all resolve per §Routes; unknown never shows an empty page.
- Query string after the section (e.g. `#/settings/security?x=1`) still maps to
  Security.
- Deep link after login redirect (`?next=#/settings/security`) mounts Security
  directly.
- Browser Back/Forward between `#/settings/account` and `#/settings/security`
  switches the visible section in place via `update`.
- Re-render while Security is active (session revoke, password change, load
  finishing, retry) keeps Security active.
- Load failure: `#settings-alert` shows the error and Retry above the layout;
  Basic details card and the sub-nav still render; Retry keeps the active
  section.
- Switching section while scrolled down resets scroll to the top of the active
  scroll container (`.app-main` on phone, window otherwise).
- Switching section does not disturb an open modal in `#settings-modals`
  (section toggle hides/shows sections only; modals remain outside the
  sections and `044` hash cleanup still closes them on hash navigation).
- Empty email before session refresh: fallback to empty string, card renders
  without crashing.

## Acceptance criteria

- [ ] `[browser]` Given `#/settings`, when mounted, then `#settings-view`
      direct children ids are `['settings-alert','settings-layout','settings-modals']`
      and `#settings-layout` direct children are `['settings-subnav','settings-sections']`
      (covered by `tests/browser/settings-sections.ui.test.js`).
- [ ] `[browser]` Given `#/settings`, then `#settings-subnav` has
      `nav[aria-label="Settings sections"]` with exactly two
      `a.app-settings-nav-link` in order Account (`href="#/settings/account"`,
      `data-settings-section="account"`, `#icon-account`) and Security
      (`href="#/settings/security"`, `data-settings-section="security"`,
      `#icon-lock`).
- [ ] `[browser]` Given `#/settings`, then `#settings-section-account` has no
      `hidden` attribute, its heading
      `#settings-section-account-title.app-settings-section-title` text is
      `Account`, and its card children ids in order are
      `['account-details-card','account-settings-card','appearance-card','data-card','danger-zone-card']`;
      `#settings-section-security` has the `hidden` attribute, its heading text
      is `Security`, and its card children ids in order are
      `['sessions-card','passkeys-card','password-card']`.
- [ ] `[browser]` Given `#/settings`, then the Account link has `.active` and
      `aria-current="page"`, the Security link has neither, and
      `window.location.hash` remains `#/settings` (no rewrite).
- [ ] `[browser]` Given `#/settings` for a signed-in account, then
      `#account-details-card` title is `Basic details`, label `Email address`
      targets `#account-email`, the input has the `readonly` attribute, its
      value equals `session.getState().user.email`, `#account-email-help` text
      is `Your email address is used to sign in and cannot be changed in the app.`,
      and the card has no button or input besides `#account-email`; it is
      present before sessions/passkeys finish loading.
- [ ] `[browser]` Given `#/settings`, when the Security link is clicked, then
      the hash becomes `#/settings/security`, `#settings-section-security` has
      no `hidden`, `#settings-section-account` has `hidden`, Security link has
      `.active` + `aria-current="page"`, and Account link has neither.
- [ ] `[browser]` Given `#/settings/security`, when the Account link is
      clicked, then the hash becomes `#/settings/account`, Account is visible,
      Security is hidden and the active states swap.
- [ ] `[browser]` Given a direct load of `#/settings/security` (and
      `#/settings/security/`, `#/settings/security?x=1`), then Security is the
      active visible section; `#/settings/account/` shows Account; and
      `#/settings/bogus` shows Account with the Account link active and the
      hash unchanged.
- [ ] `[browser]` Given `#/settings`, when switching to Security and back, then
      `api.sessions.list`, `api.passkeys.list` and `api.session.get` call
      counts do not increase and a captured `#data-card` DOM node reference is
      the same object after switching back (no remount/re-render/refetch).
- [ ] `[browser]` Given `#/settings/security` while sessions/passkeys are still
      loading (or after a load error + Retry), when the load completes, then
      Security stays the active visible section.
- [ ] `[browser]` Given a scrolled Settings page at phone width (390), when
      switching section, then the active scroll container (`.app-main`) is
      reset to scrollTop `0`; at wider widths `window.scrollTo(0, 0)` is called
      (spy) on section change.
- [ ] `[browser]` Given the Settings load fails, then `#settings-alert` shows
      the existing error + `#settings-retry` above `#settings-layout`;
      `#account-details-card` and `#settings-subnav` still render; Retry keeps
      the active section.
- [ ] `[browser]` Given `#/settings`, then existing controls still work in
      their sections: `#export-backup-button` and `#delete-data-button` on
      Account, `#add-passkey-button`/`#change-password-form` on Security
      (existing browser tests updated to navigate to `#/settings/security`).
- [ ] `[browser]` Given `util/icons.js` sprite, then `ICON_NAMES` includes
      `account` and `lock` and the injected sprite defines `#icon-account` and
      `#icon-lock`.
- [ ] `[e2e]` Given scenario `settings-sections` at 1280×800, then at
      `#/settings` the `#settings-subnav` bounding box is left of
      `#settings-sections` (subnav right ≤ sections left), `#settings-section-account`
      is visible, `#settings-section-security` is not visible, and clicking the
      Security link shows `#sessions-card`/`#passkeys-card`/`#password-card`
      visibly and hides `#settings-section-account`.
- [ ] `[e2e]` Given scenario `settings-sections` at 390×844 (phone), then both
      sub-nav links sit on one horizontal row above `#settings-sections` (same
      top offset, non-overlapping left-to-right, each height ≥ 44px),
      `document.documentElement.scrollWidth <= window.innerWidth`, and
      switching to Security works with `.app-main` `scrollTop === 0`.
- [ ] `[e2e]` Given scenario `settings-sections` with dark theme, then the
      active sub-nav link's computed background equals the dark
      `--buu-accent-soft` value and its color equals the dark
      `--buu-accent-strong` value, and the hidden section has computed
      `display: none`.
- [ ] `[browser-manual]` None required; the e2e scenario covers layout and
      theme checks.

## Browser acceptance tests

- New suite `tests/browser/settings-sections.ui.test.js` covers all `[browser]`
  criteria above (structure, ordering, hash routing/update, no refetch, email
  card, scroll reset, error handling, icons).
- Update existing suites that assert the flat `#settings-view` child order or
  interact with Security cards from `#/settings`:
  `tests/browser/settings.ui.test.js`, `account-settings.ui.test.js`,
  `data-transfer.ui.test.js`, `passkeys.ui.test.js`, `security.ui.test.js`,
  `session-details.ui.test.js`, `network.ui.test.js`, `vault.ui.test.js`,
  `mobile.ui.test.js`. Assert per-section order via
  `Array.from(env.$('#settings-section-account').children)` /
  `#settings-section-security` cards (or headings + card ids) and navigate to
  `#/settings/security` (or click the Security sub-nav link) before touching
  `#sessions-card`, `#passkeys-card` or `#password-card`. `#settings-modals`
  remains the last child of `#settings-view`; `#danger-zone-card` is the last
  card of Account.
- New e2e scenario `tests/e2e/scenarios/settings-sections.e2e.js` (id
  `settings-sections`) covers the three `[e2e]` criteria (desktop layout,
  phone layout, dark theme). Update existing e2e scenarios that interact with
  Security cards to open `#/settings/security` or click the Security tab:
  `passkey-passwordless-login`, `passkey-recovery-step-up`,
  `trusted-device-key-storage`, `mobile-layout` (and any other that asserts
  Settings visibility). Account-only scenarios (`theme-dark-mode`,
  `data-export-import`) keep `#/settings`.
- `tests/mobileLayout.test.js` gains CSS assertions for the `≤ 1000px`
  `.app-settings-layout` single column and horizontal `.app-settings-nav-list`
  rules if it asserts Settings/mobile CSS.
- `bun run shot -- --scene=account-settings` still targets `#/settings` and
  waits for `#account-settings-card` (Account section, default); the scene
  file needs no change. The committed README PNG
  `docs/screenshots/account-settings.png` will show the sectioned layout after
  the user regenerates it (`bun run shot -- --scene=account-settings`) on a
  Git LFS machine (`034`); agents do not commit that PNG.

## Task breakdown

1. **Icons:** add `account` and `lock` symbols to `util/icons.js`
   (`ICON_NAMES` + `SYMBOLS`).
2. **Template:** restructure `templates/settings.hbs` — `#settings-alert`,
   `#settings-layout` (`#settings-subnav` + `#settings-sections` with the two
   sections and headings), `#settings-modals` last; move existing cards
   verbatim into Account (`#account-details-card` new, `#account-settings-card`,
   `#appearance-card`, `#data-card`, `#danger-zone-card`) and Security
   (`#sessions-card`, `#passkeys-card`, `#password-card`); add `accountActive`,
   `securityActive`, `email`.
3. **View:** in `views/settings.js` require `../util/scroll-container`; add
   `section`/`email` state, `sectionFromHash`, `applySection`, `update(hash)`;
   pass section flags + email in `render()`; keep `state.section` across
   re-renders; export `update` alongside `mount`/`unmount`.
4. **CSS:** add `.app-settings-layout`, `.app-settings-subnav`,
   `.app-settings-nav-list`, `.app-settings-nav-link`, `.app-settings-nav-label`,
   `.app-settings-sections`, `.app-settings-section` (+ `[hidden]`),
   `.app-settings-section-title`, `.app-readonly-field`, and the
   `@media (max-width: 1000px)` rules in `src/client/css/app.css` using
   `--buu-*` tokens only.
5. **Docs:** update `AGENTS.md` (replace the flat Settings card-order sentence
   with the sectioned structure, routes `/settings/account` and
   `/settings/security`, `update(hash)`, `#account-details-card`,
   `#settings-alert` first / `#settings-modals` last, no refetch) and
   `docs/style-guide.md` (settings-section sub-nav pattern, mobile pill tabs,
   read-only field). Append a `Revised by 046` note to
   `docs/requirements/017-account-settings-theme-and-session-security.md` and
   `docs/requirements/043-data-export-import.md` pointing at this spec.
6. **Browser tests:** add `tests/browser/settings-sections.ui.test.js`; update
   the existing suites listed above for the new DOM shape and section hashes.
7. **E2E:** add `tests/e2e/scenarios/settings-sections.e2e.js`; update the
   existing e2e scenarios listed above; run
   `bun run e2e -- --only=settings-sections` plus the affected scenarios.
8. **Verify:** `bun test`, `bun run e2e -- --only=settings-sections` (and full
   `bun run e2e` if browsers available); no bench run needed (no benchmarked
   path changed). Report the README screenshot regeneration as a user follow-up.

## Open questions

- None. Grouping (Account / Security), single-section sub-nav and email-only
  Basic details were confirmed with the user.
