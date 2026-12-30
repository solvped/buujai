# 036 — Mobile browsers and small resolutions

> Status: implemented
> Owner: javascript-architect
> Amended by: `038-mobile-layout-refinements.md` — 038 supersedes these
> clauses of this spec and wins on any difference: the Months **Count** row
> and column are removed from both tables; `#nav-footer-links` renders inside
> the account dropdown on **all** widths (no `shell-layout.js`, no sidebar
> footer links, no footer-links include in `app-nav.hbs`); the phone bottom
> bar is **icon-only** (`.app-nav-label` hidden at `≤ 575.98px`); stacked
> `app-stack-table` rows are **compact content-driven grid cards** (no
> `data-label` `::before` labels; per-table cell classes); phone row actions
> open as a **floating popup** (`data-bs-display="static"` removed); clicking/
> tapping a transaction row toggles selection at **all** widths (checkbox kept
> at `≥ 768px`, hidden on stacked cards); sessions show a friendly
> `browserLabel` instead of the raw user-agent string.
> Amended by: `039-mobile-interactions-and-layout-fixes.md` — the 64px rail
> now applies at `≤ 1499.98px` (full 248px sidebar at `≥ 1500px`); icon-only
> inline row buttons apply `1001–1499.98px` while stacked cards (`≤ 1000px`)
> use the "⋯" popup menu; hold/long-press on a stacked row opens that popup
> and suppresses the browser context menu; the phone "⋯" toggle is visually
> hidden (keyboard `:focus-visible` reveal); stacked-table wrappers use
> `app-stack-responsive` (`overflow: visible`); hover is neutral
> `--buu-surface-hover` on the card only (stacked cells reset `box-shadow`) vs
> selected `--buu-accent-soft`; rules/redaction cards show labels and hide the
> whole Enabled cell; phone stacked actions cell is absolute (amounts flush
> right); monthly overview rows match the Transactions page spacing; phone
> month rows use short month labels.
> Amended by: `042-mobile-bottom-nav-viewport.md` — at the phone tier the
> document no longer scrolls; `.app-shell` is a `100dvh` frame and `.app-main`
> is the scroll container with the bottom-bar clearance as its padding
> (replaces the phone `.app-shell` bottom padding); `.app-shell--auth` scrolls
> auth pages; the fixed bottom bar stays flush to the visible viewport.
> Amended by: `044-mobile-modal-back-month-cells-and-tag-colors.md` — month
> navigation is triggered from any cell in a month's column/row (not only
> `button.app-month-link`), and open modals are closed by browser Back without
> leaving a backdrop.

## Summary & motivation

Buujai is usable on a phone today only in the narrow sense that the page does
not crash. The 64px sidebar rail still costs width at `≤ 767.98px`, every list
uses a wide table (five columns plus three to four text buttons per row) that
overflows horizontally inside `.table-responsive`, the yearly Months table has
13 `nowrap` columns, the report filter toolbar runs off screen, modals are
desktop-sized, and footer icons sit in the rail. On a 360–430px viewport users
scroll sideways to reach Edit/Delete, cannot read month figures, and touch
targets are below the 44px guideline.

This spec defines a **three-tier responsive layout** that uses the full width on
phones, turns each list row into a readable card, replaces text row buttons with
icons and a phone overflow menu, flips the yearly Months table to month rows,
and polishes touch targets, sticky topbar, full-screen phone modals, toolbars,
chart heights and toasts. No data, API, route, encryption or copy semantics
change.

## Goals

- **Phone tier (`≤ 575.98px`)**: bottom tab bar navigation; stacked row cards;
  one overflow menu per row; full-width filter toolbar; full-screen scrollable
  modals; reduced chart heights; toasts clear of the tab bar; account menu
  carries the footer links.
- **Narrow tier (`576px–767.98px`)**: the existing 64px left icon rail, stacked
  row cards, icon-only row action buttons with 44px targets, sticky topbar.
- **Compact tier (`768px–991.98px`)**: table layout, icon-only row action
  buttons (pencil / tag / trash / arrows) with 44px targets, sticky topbar.
- **Desktop (`≥ 992px`)**: visually unchanged text row buttons; tables stay as
  today; row menu markup is CSS-transparent.
- Months table on phone/narrow (`≤ 767.98px`) renders month rows (Month,
  Expenses, Income, Net, Count) instead of 13 columns.
- Zero new dependencies, zero build step, all existing DOM ids, `data-*` hooks,
  routes and API calls preserved; every existing test keeps passing unmodified
  except the documented additive assertions listed below.
- New breakpoint-aware test support in the happy-dom harness and a new
  `[e2e]` scenario `mobile-layout`.

## Non-goals

- No redesign of the visual language (tokens, cards, accent, typography stay as
  in `006`/`018`).
- No new feature, endpoint, route, storage key, record payload version or
  changelog-mandated user data change.
- No service worker / PWA install / offline manifest.
- No native-app gestures (swipe-to-delete, pull-to-refresh).
- No drag-and-drop; rule/redaction reorder stays `Move up`/`Move down`
  (`018`), now inside the row menu on phones.
- Import preview table and the year-load import raw context stay horizontally
  scrollable inside `.table-responsive` (data-dense, not a list).
- No changed desktop layout at `≥ 992px` except the added inline pencil / tag /
  trash / arrow icons hidden by CSS and the row-menu wrapper (invisible).
- Auth pages keep the existing single-column layout (`auth-hero` hidden
  `≤ 991.98px`); no separate phone login design.

## User stories & flows

- As a phone user, I want navigation along the bottom so the page content uses
  the full screen width.
- As a phone user, I want each transaction, tag, rule, redaction rule, session
  and passkey shown as a card with labelled fields so I can read it without
  sideways scrolling.
- As a narrow or compact-window user, I want row actions as pencil, tag, trash,
  up and down icons so the Actions column stops pushing the table wide.
- As a phone user, I want one "⋯" actions button per row that opens a menu with
  the full-text actions, so each button is a 44px touch target.
- As a phone user, I want the yearly Months card to list months as rows so I
  can read Expenses/Income/Net/Count for January to December vertically, and
  still tap a month to open it.
- As a phone user, I want report filters to stack at full width, modals to fill
  the screen and scroll, charts to fit without clipping, and toasts to appear
  above the tab bar.
- As a phone user, I still want What's new, About and the source-code link
  reachable; they move into the account menu on phones.

### Flow: phone navigation (`≤ 575.98px`)

1. Signed in at any app route, `#app-nav` is a fixed bottom bar with the six
   nav items (icon above a small visible label): Overview, Transactions,
   Import, Tags, Rules, Redaction. Active item keeps accent background +
   `aria-current="page"`.
2. Brand is not shown. The rail/bottom bar holds no footer links: the shell
   moves the existing `#nav-footer-links` node (What's new, About, GitHub
   source) to the bottom of the topbar account dropdown menu, after a divider.
3. Opening `#nav-user-menu` shows Settings, Log out, a divider, then the three
   footer icon buttons.
4. Rotating to width `≥ 576px` (or resizing the window) moves `#nav-footer-links`
   back to the end of `#app-nav` (rail at `576–767.98`, sidebar at `≥ 768`).

### Flow: row actions at each tier

| Tier | Visible | Action buttons |
| ---- | ------- | -------------- |
| `≥ 992px` | text buttons in one `.btn-group` | unchanged labels, icons hidden |
| `576–991.98px` | icon-only buttons in one `.btn-group` | 44×44 min target, title + `aria-label` + visually hidden label text |
| `≤ 575.98px` | one "⋯" toggle button | opens a static inline menu listing the full-text actions (icon + label), each 44px tall |

Clicking any action inside the menu closes the open menu (and runs the normal
action: edit modal, delete confirm, tag editor, reorder, sign out, etc.).

### Flow: stacked list rows (`≤ 767.98px`)

1. Transactions, monthly-report transactions, tags, tagging rules, redaction
   rules, sessions and passkeys tables keep the same `<table>` DOM with class
   `app-stack-table` and a `data-label` on each body cell.
2. CSS hides the `thead` and renders each `tbody tr` as a bordered card; each
   cell is a line with its uppercase muted label on the left and the value on
   the right. Action buttons sit at the bottom of the card.
3. Empty-state rows (`td[colspan]`) render centred with no label.

### Flow: yearly Months on phone/narrow

1. At `≤ 767.98px` the yearly report Months card renders
   `partials/month-rows.hbs`: a table with `Month | Expenses | Income | Net |
   Count`, one row per month (`tr[data-month-row]`), the month name a clickable
   `button.app-month-link[data-month]` inside `th[scope="row"][data-month]`.
2. Tapping a month navigates to that month's report (same action as 007).
3. Resizing across 768px swaps the months table in place (only the content of
   `#months-table-host` changes; the years/month state, charts and scroll
   position are kept) without remounting the view.
4. At `≥ 768px` the existing transposed `partials/month-table.hbs`
   (`table.app-month-table`) is unchanged.

## Domain model

No entity or field changes. View-model additions only (client-side, in
`js/views/reports.js` month context objects):

| View field | Type | Notes |
| ---------- | ---- | ----- |
| `months[].longLabel` | string | Full month name (`January`…`December`) used by the month-rows header cell; `shortLabel` (`Jan`…) stays for the transposed header; `ariaLabel` unchanged |

## API contract

No changes. No new endpoints, `api.*` method, request/response shape or error
code. Import wizard stays client-only; reports still read encrypted records
locally; the months mobile table is built from the same in-memory month view
model as the desktop table.

## CSV import

No parsing/import logic change. Only layout:

- Import wizard cards already stack (`col-md-3` mapping fields full width
  `≤ 767.98px`); at `≤ 575.98px` the wizard stepper wraps to multiple rows and
  the header-candidate table and **preview table keep `.table-responsive`
  horizontal scrolling** (they are not `app-stack-table`).
- `#commit-button` and `#back-to-map` wrap onto separate rows if needed
  (`flex-wrap` on their container, buttons `min-height: 44px` at `≤ 575.98px`).

## Tagging rule engine

No logic change. Rules list uses the stacked-card + icon/overflow-menu row
actions described above; `Move up`/`Move down` stay disabled at global
first/last inside the menu.

## Reporting

No aggregation or figure change. Exact figures shown on the phone month rows:
`months[i].expenseDisplay`, `incomeDisplay`, `netDisplay`, `transactionCount`
— the same strings as the transposed table. Monthly report: daily chart
220px tall at `≤ 575.98px`, doughnut 180px, by-tag legend stacks below the
doughnut (`col-12 col-sm-5/7` already does this below 576px), transaction rows
stack, pagination stays inside `#monthly-transactions-body`.

## UI spec

### Breakpoints

| Name | Query | Shell | Tables | Row actions | Modals | Charts |
| ---- | ----- | ----- | ------ | ----------- | ------ | ------ |
| phone | `(max-width: 575.98px)` | fixed bottom tab bar | stacked cards | "⋯" overflow menu | full-screen scrollable | tall 220px / doughnut 180px |
| narrow | `576px–767.98px` | 64px left rail (unchanged look) | stacked cards | icon buttons | default | unchanged |
| compact | `768px–991.98px` | 248px sidebar | table + `.table-responsive` | icon buttons | default | unchanged |
| desktop | `≥ 992px` | 248px sidebar | table | text buttons | default | unchanged |

### New / changed files

| File | Change |
| ---- | ------ |
| `src/client/css/app.css` | New responsive rules (see below), `.app-stack-table`, `.app-row-menu`, `.app-action-*`, `.app-month-rows-table`, `.report-chart--tall/--doughnut`, phone shell, sticky topbar, toolbar, modal fullscreen override, toast offset, auth panel padding |
| `src/client/js/util/icons.js` | Add symbols + `ICON_NAMES`: `edit`, `trash`, `arrow-up`, `arrow-down`, `more`, `merge`, `link-off` (reuse existing `tags` for the tag button, `logout` for Sign out) |
| `src/client/js/util/viewport.js` | **New.** Breakpoint helpers (below) |
| `src/client/js/components/shell-layout.js` | **New.** Moves `#nav-footer-links` into the account menu on phones and back; owns the viewport subscription |
| `src/client/js/components/row-actions.js` | **New.** Closes an open `.app-row-menu` menu after an action click |
| `src/client/js/router.js` | Call `shellLayout.sync()` after `renderChrome()` (authenticated nav/topbar render) and stop its subscription in `stopWatcher()` |
| `src/client/js/views/reports.js` | Month table vs month rows selection, `longLabel`, `viewport.onNarrowChange` in-place swap of `#months-table-host`, unsubscribe on unmount |
| `src/client/js/views/transactions.js`, `tags.js`, `rules.js`, `privacy.js`, `settings.js`, `components/transaction-actions.js` | Call `rowActions.wire(root)` after binding row actions |
| `src/client/templates/transactions-list.hbs`, `partials/transactions-table.hbs`, `tags-list.hbs`, `rules-list.hbs`, `privacy.hbs`, `settings.hbs` | `app-stack-table`, `data-label`s, row-menu wrapper, action icons + `.app-action-label` |
| `src/client/templates/partials/month-rows.hbs` | **New.** Phone/narrow months table |
| `src/client/templates/reports-yearly.hbs` | `#months-card` inner `<div id="months-table-host">{{> ...}}</div>`; chart wrappers use classes instead of inline heights |
| `src/client/templates/reports-monthly.hbs` | Chart wrappers use classes instead of inline heights |
| all `src/client/templates/*-modal.hbs`, `rule-form.hbs`, `tag-form.hbs`, `redaction-rule-form.hbs`, `transaction-tags-editor.hbs`, `reapply-dialog.hbs` (every template with `.modal-dialog`) | Add `modal-fullscreen-sm-down` (and `modal-dialog-scrollable` where missing) to `.modal-dialog` |
| `docs/style-guide.md`, `AGENTS.md`, `docs/requirements/006-ui-refresh.md` | Update responsive/mobile conventions (cross-reference this spec) |
| `package.json`, `CHANGELOG.md` | Version `0.4.0` + user-facing entry (`032`) |
| `tests/browser/env.js` | `createEnv({ width })` + `env.setViewportWidth(w)` width-aware `matchMedia`; `Dropdown` stub in bootstrap double |
| `tests/browser/mobile.ui.test.js` | **New.** Phone/narrow behaviour |
| `tests/e2e/scenarios/mobile-layout.e2e.js` | **New.** Real-browser layout scenario `mobile-layout` |

### Shell & navigation CSS (`app.css`)

Keep the existing `@media (max-width: 767.98px)` rail rules and the existing
`.app-sidebar-host > .app-footer-links, #nav-footer-links` blocks **verbatim and
in place** (`tests/license.test.js` parses them; its last matching block must
still be the rail block with `margin-right: 0.35rem` — do not add another rule
with that exact selector pair). Add a separate
`@media (max-width: 575.98px)` phone block (placed after the rail block):

- `.app-shell`: `padding: 8px 8px calc(72px + env(safe-area-inset-bottom));`
  `gap: 8px;` (clears the fixed tab bar).
- `.app-sidebar-host`: `position: fixed; top: auto; left: 0; right: 0;
  bottom: 0; width: 100%; height: auto; max-height: none; z-index: 1030;
  flex: 0 0 auto; flex-direction: row; align-items: stretch;
  justify-content: space-around; gap: 0; border-radius: 0;
  padding: 0.25rem 0.25rem calc(0.25rem + env(safe-area-inset-bottom));
  overflow: visible; box-shadow: 0 -2px 12px rgba(16, 24, 40, 0.08);`
  Background stays `var(--buu-surface)`.
- `.app-brand { display: none; }`
- `.app-nav { flex: 1 1 auto; }` and
  `.app-nav-list { flex-direction: row; justify-content: space-around;
  gap: 0; }` with `li { flex: 1 1 0; min-width: 0; }`.
- `.app-nav-link`: `flex-direction: column; justify-content: center; gap:
  0.15rem; width: auto; height: auto; min-height: 48px; padding: 0.35rem
  0.25rem; margin-inline: 0; border-radius: 12px;` and
  `.app-nav-link.active { box-shadow: none; }`
- `.app-nav-label`: `display: block; max-width: 100%; font-size: 0.62rem;
  font-weight: 600; line-height: 1.1; white-space: nowrap; overflow: hidden;
  text-overflow: ellipsis;` (overrides the `≤ 767.98px` `display: none`).
- `.app-account-footer-item` (the `<li>` injected by `shell-layout.js`):
  `margin-top: 0.25rem; padding-top: 0.25rem; border-top: 1px solid
  var(--buu-border);` and `.app-account-footer-item #nav-footer-links
  { margin: 0; align-self: auto; justify-content: flex-start; }` — its
  `.app-footer-icon`/`.app-source-link` get `width: 44px; height: 44px;`.
- Topbar stays at the top (no topbar change besides sticky below).

`components/shell-layout.js` contract:

- `sync()`: if the shell is authenticated (`#app-nav` exists and is populating:
  `#nav-footer-links` present) and the phone media query matches
  (`(max-width: 575.98px)`), move the existing `#nav-footer-links` node into a
  `<li class="app-account-footer-item">` appended as the last child of
  `#app-topbar .dropdown-menu`; if not phone and that `<li>` exists, move the
  node back to the end of `#app-nav` and remove the empty `<li>`.
- Never clone the node (one `#nav-footer-links` in the document at all times).
  If a route render replaced the topbar (new dropdown) or the nav (new footer
  node), `sync()` reuses/re-moves the current node.
- `sync()` is idempotent, is a no-op on auth routes (no `#app-nav`), and is
  called by `router.renderChrome()` after both templates render.
- `start()` subscribes to phone breakpoint changes (`viewport.onPhoneChange`);
  the router stores the unsubscribe and calls it from `stopWatcher()`.
- The footer buttons' existing click handlers must still work after the move
  (delegated handlers in `components/about.js` / `whats-new.js` look up buttons
  by id / `data-footer-action` at click time — moving the node keeps ids and
  listeners).

### `util/viewport.js` contract

AMD module, no dependencies:

```js
define(function () {
  'use strict';
  var PHONE_QUERY = '(max-width: 575.98px)';
  var NARROW_QUERY = '(max-width: 767.98px)';
  /** @returns {boolean} */
  function isPhone() { return matches(PHONE_QUERY); }
  /** @returns {boolean} */
  function isNarrow() { return matches(NARROW_QUERY); }
  /** Subscribe to phone breakpoint changes; returns an unsubscribe function. */
  function onPhoneChange(handler) { return subscribe(PHONE_QUERY, handler); }
  /** Subscribe to narrow (≤767.98px) changes; returns an unsubscribe function. */
  function onNarrowChange(handler) { return subscribe(NARROW_QUERY, handler); }
  return { PHONE_QUERY, NARROW_QUERY, isPhone, isNarrow, onPhoneChange, onNarrowChange };
});
```

`matches` uses `window.matchMedia(query).matches` and returns `false` when
`matchMedia` is missing or throws. `subscribe` attaches with
`addEventListener('change', …)` when available (falling back to `addListener`),
keeps the last `matches` value, calls `handler(isNow)` only when it changes,
and returns a function that removes the listener. Never use `window.innerWidth`
directly — breakpoints come from `matchMedia` queries only, so CSS and JS agree.

### Icons (`util/icons.js`)

Add 24×24 stroke symbols using the existing `STROKE_ATTRS` (1.8, round caps):

| Name | Shape | Used for |
| ---- | ----- | -------- |
| `edit` | pencil diagonal with a short baseline | Edit |
| `trash` | bin with lid and two vertical slats | Delete, Remove (passkey) |
| `arrow-up` | chevron-up `M6 15l6-6 6 6` | Move up |
| `arrow-down` | chevron-down `M6 9l6 6 6-6` | Move down |
| `more` | three 1.5-radius dots horizontal (`cx` 5, 12, 19) | Row actions toggle |
| `merge` | two lines converging into one arrow | Merge into… |
| `link-off` | chain link with a diagonal slash | Forget device |

`tags` (existing) is reused for **Edit tags**; `logout` (existing) for **Sign
out**. Add every new name to `ICON_NAMES` so `ensureSprite()` emits them.

### Row action markup contract

Each row's actions cell becomes:

```hbs
<td class="text-end text-nowrap app-col-actions" data-label="">
  <div class="dropdown app-row-menu">
    <button type="button" class="btn btn-sm btn-outline-secondary app-row-menu-toggle"
            data-bs-toggle="dropdown" data-bs-display="static" aria-expanded="false"
            aria-label="Transaction actions" title="Actions">
      <svg class="app-icon" width="18" height="18" viewBox="0 0 24 24" aria-hidden="true" focusable="false"><use href="#icon-more"></use></svg>
    </button>
    <div class="dropdown-menu dropdown-menu-end app-row-menu-list">
      <div class="btn-group btn-group-sm" role="group" aria-label="Row actions">
        <button type="button" class="btn btn-sm btn-outline-secondary"
                data-action="edit-transaction" data-transaction-id="{{this.id}}"
                title="Edit" aria-label="Edit">
          <svg class="app-icon app-action-icon" width="18" height="18" viewBox="0 0 24 24" aria-hidden="true" focusable="false"><use href="#icon-edit"></use></svg>
          <span class="app-action-label">Edit</span>
        </button>
        <button type="button" class="btn btn-sm btn-outline-secondary"
                data-action="edit-tags" data-transaction-id="{{this.id}}"
                title="Edit tags" aria-label="Edit tags">
          <svg class="app-icon app-action-icon" width="18" height="18" viewBox="0 0 24 24" aria-hidden="true" focusable="false"><use href="#icon-tags"></use></svg>
          <span class="app-action-label">Edit tags</span>
        </button>
        <button type="button" class="btn btn-sm btn-outline-danger"
                data-action="delete-transaction" data-transaction-id="{{this.id}}"
                title="Delete" aria-label="Delete">
          <svg class="app-icon app-action-icon" width="18" height="18" viewBox="0 0 24 24" aria-hidden="true" focusable="false"><use href="#icon-trash"></use></svg>
          <span class="app-action-label">Delete</span>
        </button>
      </div>
    </div>
  </div>
</td>
```

Rules for every table:

- Keep **exactly one** `.btn-group.btn-group-sm` per row, holding the **same**
  buttons in the **same** order with the **same** `data-action`, `data-*` ids,
  `id`s (`#forget-device-button`), `disabled` conditions and
  `btn-outline-secondary` (non-destructive) / `btn-outline-danger`
  (destructive, last) classes as today.
- Inside each action button the label text lives **only** in
  `<span class="app-action-label">…</span>` whose text is byte-identical to
  today's button text (`Edit`, `Edit tags`, `Delete`, `Move up`, `Move down`,
  `Merge into…` with the existing `&hellip;`, `Sign out`, `Forget device`,
  `Remove`). Buttons also get `title` and `aria-label` equal to that text.
  `textContent.trim()` of an action button therefore stays the same — existing
  assertions on button text keep passing.
- Toggle `aria-label` per table: `Transaction actions`, `Tag actions`,
  `Rule actions`, `Redaction rule actions`, `Session actions`,
  `Passkey actions`; `title="Actions"`.
- Destructive buttons keep their last position; at `≤ 575.98px` the menu lists
  them in the same order with destructive last.

CSS:

```css
/* ≥ 576px: the menu wrapper is transparent; the group renders inline as today */
.app-row-menu { display: inline-block; }
.app-row-menu-toggle { display: none; }
.app-row-menu .app-row-menu-list {
  display: block; position: static; float: none; min-width: 0;
  padding: 0; margin: 0; border: 0; background: transparent; box-shadow: none;
}
.app-action-icon { display: none; }

/* 576–991.98px: icon-only buttons, 44px targets, label visually hidden */
@media (max-width: 991.98px) and (min-width: 576px) {
  .app-row-menu .btn-group { gap: 0.35rem; }
  .app-row-menu .btn { display: inline-flex; align-items: center; justify-content: center;
    min-width: 44px; min-height: 44px; padding: 0; }
  .app-row-menu .app-action-icon { display: inline-block; }
  .app-row-menu .app-action-label {
    position: absolute; width: 1px; height: 1px; margin: -1px;
    overflow: hidden; clip: rect(0 0 0 0); white-space: nowrap; border: 0; padding: 0;
  }
}

/* ≤ 575.98px: one "⋯" toggle; menu expands inline in the card, full-text rows */
@media (max-width: 575.98px) {
  .app-row-menu-toggle { display: inline-flex; align-items: center; justify-content: center;
    min-width: 44px; min-height: 44px; padding: 0; }
  .app-row-menu .app-row-menu-list { display: none; }
  .app-row-menu .app-row-menu-list.show { display: block; margin-top: 0.4rem; width: 100%; }
  .app-row-menu .btn-group { flex-direction: column; align-items: stretch; gap: 0.35rem; width: 100%; }
  .app-row-menu .btn { display: flex; align-items: center; justify-content: flex-start;
    gap: 0.5rem; width: 100%; min-height: 44px; padding: 0.45rem 0.75rem; text-align: left; }
  .app-row-menu .app-action-icon { display: inline-block; }
  .app-row-menu .app-action-label { position: static; width: auto; height: auto; margin: 0;
    overflow: visible; clip: auto; white-space: normal; }
}
```

Notes:

- `data-bs-display="static"` disables Popper so the menu expands inside the
  card; do not rely on floating positioning inside stacked cards.
- Bootstrap's `.dropdown-menu { display: none }` is overridden above with
  equal-or-higher specificity; `.show` is the only state at phone width.
- The `btn-group > .btn { border-radius: … !important }` rule stays; add
  `margin-left: 0 !important` already present.

`components/row-actions.js`:

```js
define(['bootstrap'], function (bootstrap) {
  'use strict';
  function close(menu) {
    var toggle = menu.querySelector('.app-row-menu-toggle');
    var inst = bootstrap && bootstrap.Dropdown && toggle
      ? bootstrap.Dropdown.getInstance(toggle) : null;
    if (inst) inst.hide();
    var list = menu.querySelector('.app-row-menu-list');
    if (list) list.classList.remove('show');
    if (toggle) toggle.setAttribute('aria-expanded', 'false');
  }
  function wire(root) {
    if (!root || root.getAttribute('data-row-actions-wired') === '1') return;
    root.setAttribute('data-row-actions-wired', '1');
    root.addEventListener('click', function (event) {
      var target = event.target && event.target.closest
        ? event.target.closest('.app-row-menu [data-action]') : null;
      if (!target) return;
      var menu = target.closest('.app-row-menu');
      if (menu) close(menu);
    });
  }
  return { wire: wire };
});
```

Views call `rowActions.wire(root)` after binding row actions (`transactions.js`,
`transaction-actions.js` with `opts.root`, `tags.js`, `rules.js`, `privacy.js`,
`settings.js`). The helper is a no-op when the Bootstrap double has no
`Dropdown`.

### Stacked list tables (`≤ 767.98px`)

Templates add class `app-stack-table` and per-cell labels:

| Template / table | Cells (`data-label`) | Unlabelled cells |
| ---------------- | -------------------- | ---------------- |
| `transactions-list.hbs` | Date, Title, Amount, Tags, `app-col-actions` | checkbox `app-col-select` |
| `partials/transactions-table.hbs` (monthly) | Date, Title, Amount, Tags, `app-col-actions` | — |
| `tags-list.hbs` | Name, Transactions, Rules, `app-col-actions` | colour dot `app-col-color` |
| `rules-list.hbs` (`#rules-table`) | Tag, Match, Pattern, Enabled, `app-col-actions` | — |
| `privacy.hbs` (`#redaction-rules-table`) | Match, Pattern, Replacement, `app-col-actions` | — |
| `settings.hbs` (`#sessions-table`) | Browser, Signed in, Last active, `app-col-actions` | — |
| `settings.hbs` (`#passkeys-table`) | Name, Added, Last used, `app-col-actions` | — |

CSS (inside `@media (max-width: 767.98px)`; keep existing rules intact):

```css
.app-stack-table,
.app-stack-table tbody,
.app-stack-table tr,
.app-stack-table td { display: block; width: auto; }
.app-stack-table thead { display: none; }
.app-stack-table tbody tr {
  border: 1px solid var(--buu-border);
  border-radius: var(--buu-radius-field);
  background-color: var(--buu-surface);
  padding: 0.65rem 0.75rem;
  margin-bottom: 0.6rem;
}
.app-stack-table tbody tr:last-child { margin-bottom: 0; }
.app-stack-table.table-hover > tbody > tr:hover > * { background-color: transparent !important; }
.app-stack-table tbody td {
  border: none;
  padding: 0.22rem 0;
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 0.75rem;
  text-align: right;
}
.app-stack-table tbody td > * { min-width: 0; }
.app-stack-table tbody td::before {
  content: attr(data-label);
  flex: 0 0 auto;
  color: var(--buu-muted);
  font-size: 0.72rem;
  font-weight: 700;
  letter-spacing: 0.04em;
  text-transform: uppercase;
  text-align: left;
  padding-top: 0.12rem;
}
.app-stack-table tbody td:not([data-label])::before,
.app-stack-table tbody td[data-label=""]::before { content: none; }
.app-stack-table tbody td.app-col-actions { justify-content: flex-end; padding-top: 0.5rem; }
.app-stack-table tbody td[colspan] { justify-content: center; text-align: center; }
.app-stack-table tbody tr:has(td[colspan]) { border: none; background-color: transparent; padding: 0; }
```

- Tag chips wrap inside the value cell (`span[data-tags-for]` is the value;
  `justify-content: space-between` keeps the label left and chips right).
- Long titles, patterns and `code` keep `overflow-wrap: anywhere`.
- `.table-responsive` stays on the wrapper; it no longer scrolls because the
  table is card-layout at this width.

### Months: phone/narrow rows (`≤ 767.98px`)

`partials/month-rows.hbs`:

```hbs
<div class="table-responsive">
  <table class="table table-sm align-middle app-month-rows-table">
    <thead>
      <tr>
        <th scope="col">Month</th>
        <th scope="col" class="text-end">Expenses</th>
        <th scope="col" class="text-end">Income</th>
        <th scope="col" class="text-end">Net</th>
        <th scope="col" class="text-end">Count</th>
      </tr>
    </thead>
    <tbody>
      {{#each months}}
        <tr data-month-row="{{this.month}}" class="{{#if this.empty}}text-body-tertiary{{/if}}">
          <th scope="row" data-month="{{this.month}}">
            <button type="button" class="btn btn-sm btn-link app-month-link" data-month="{{this.month}}" aria-label="{{this.ariaLabel}}">{{this.longLabel}}</button>
          </th>
          <td class="text-end text-nowrap">{{this.expenseDisplay}}</td>
          <td class="text-end text-nowrap">{{this.incomeDisplay}}</td>
          <td class="text-end text-nowrap">{{this.netDisplay}}</td>
          <td class="text-end text-nowrap">{{this.transactionCount}}</td>
        </tr>
      {{/each}}
    </tbody>
  </table>
</div>
```

- CSS: `.app-month-rows-table th[scope="row"] { text-align: left; font-weight: 600;
  padding-left: 0; }`, `.app-month-rows-table .app-month-link { padding: 0; }`,
  `text-body-tertiary` row keeps the muted empty-month treatment; table cells
  `white-space: nowrap` only for numeric cells (month cell may wrap at 320px).
- `reports-yearly.hbs` keeps `#months-card` and wraps the partial:
  `<div id="months-table-host">{{#if narrowMonths}}{{> month-rows}}{{else}}{{> month-table}}{{/if}}</div>`
  where `narrowMonths` is `viewport.isNarrow()` at render time.
- `views/reports.js`:
  - Add `longLabel` to each month context (`'January'`…`'December'`).
  - When building the yearly view model, set `narrowMonths = viewport.isNarrow()`.
  - On mount (and each full content render), call
    `viewport.onNarrowChange(reapplyMonthsLayout)` and keep the unsubscribe for
    unmount; `reapplyMonthsLayout` runs only while the yearly, non-empty report
    is mounted: read the current month context, set `#months-table-host.innerHTML`
    to `monthRowsTpl(ctx)` or `monthTableTpl(ctx)`, and call `wireMonths()`.
    Do not touch `#months-card` itself, charts, or scroll position.
  - Existing live updates (filter/tag/pagination) keep using the same context
    builder so rows and the transposed table always show identical figures.
  - `and the empty year hides `#months-card` in both layouts (no change).
- `#months-table-host` has no extra gap/padding; the card-head spacing is
  unchanged.

### Chart heights (template + CSS)

Replace inline heights on the chart wrappers:

- `reports-yearly.hbs` `#monthly-spending-card .report-chart`: remove
  `style="height: 300px"` → class `report-chart report-chart--tall`
  (keep `role`/`aria-label` conditionals and `<canvas id="monthly-bar">`).
- `reports-yearly.hbs` and `reports-monthly.hbs` `#tag-doughnut` wrapper: remove
  `style="height: 220px"` → class `report-chart report-chart--doughnut`
  (keep `role`/`aria-label`).
- `reports-monthly.hbs` `#monthly-daily-card .report-chart`: remove
  `style="height: 300px"` → class `report-chart report-chart--tall`.

CSS:

```css
.report-chart--tall { height: 300px; }
.report-chart--doughnut { height: 220px; }
@media (max-width: 575.98px) {
  .report-chart--tall { height: 220px; }
  .report-chart--doughnut { height: 180px; }
}
```

Chart.js is responsive (`maintainAspectRatio: false`), so it re-renders at the
new container height; no `chart.js` change. The wrapper element identity across
live updates is preserved (tests assert it).

### Mobile polish CSS

All inside existing/new media blocks, using only `--buu-*` tokens (no hardcoded
colours except the existing shadow rgba pattern):

- **Sticky topbar** (`≤ 767.98px`):
  `.app-topbar { position: sticky; top: 0; z-index: 1020; background-color:
  var(--buu-bg); margin: -8px -8px 0; padding: 8px 8px 6px; }` and at
  `≤ 575.98px` add `border-bottom: 1px solid var(--buu-border);`. Page title
  stays `1.2rem` (`≤ 767.98px`) and `1.1rem` at `≤ 575.98px`.
- **Filter toolbar** (`≤ 575.98px`):
  `.app-filter-card .app-toolbar { flex-direction: column; align-items: stretch; }`,
  `.app-filter-card .app-toolbar > * { width: 100%; }`,
  `.app-filter-card .app-filter-select { width: 100%; }`,
  `.app-filter-card .app-toolbar .dropdown > .btn { width: 100%; justify-content:
  space-between; }`,
  `.app-filter-card .app-count-pill { margin-left: 0 !important;
  justify-content: flex-start; }`. Rule/redaction card-head toolbars wrap
  normally (`flex-wrap` already); buttons keep `btn-sm` but gain
  `min-height: 44px` at `≤ 575.98px` on `.app-card-head .app-toolbar .btn,
  #bulk-delete-button, #commit-button, #back-to-map`.
- **Modals** (`≤ 575.98px`): every `.modal-dialog` has
  `modal-fullscreen-sm-down`; scrollable dialogs also carry
  `modal-dialog-scrollable` (`whats-new-modal`, `about-modal`,
  `delete-data-modal`, `delete-account-modal` already do; add it to the rest).
  Because `app.css` loads after Bootstrap, add
  `@media (max-width: 575.98px) { .modal-fullscreen-sm-down { width: 100vw;
  max-width: none !important; margin: 0; } .modal-fullscreen-sm-down
  .modal-content { border-radius: 0; min-height: 100%; } .modal-fullscreen-sm-down
  .modal-header { padding: 1rem 1rem 0.5rem; } .modal-fullscreen-sm-down
  .modal-body { padding: 0.75rem 1rem; } .modal-fullscreen-sm-down
  .modal-footer { padding: 0.75rem 1rem calc(1rem + env(safe-area-inset-bottom));
  } }`. Modal footer buttons get `min-height: 44px` at `≤ 575.98px`.
  `idle-warning-modal` is included (non-dismissable, still centred content).
- **Toasts**: `#toast-container { left: 0; right: 0; bottom: calc(64px +
  env(safe-area-inset-bottom)); padding: 0.75rem !important; width: auto;
  max-width: none; }` at `≤ 575.98px`.
- **Pagination** (`≤ 575.98px`): `[data-pagination] { gap: 0.5rem; }` and
  `#page-prev, #page-next { min-height: 44px; }`; the summary text may wrap.
- **Auth pages** (`≤ 575.98px`): `.auth-panel { padding: 1.25rem 1rem 3.5rem; }`;
  everything else unchanged.
- **Footnote/caption/help text** stays `0.78–0.92rem`; never set `font-size`
  below `0.62rem`.

### Accessibility

- New icons are decorative (`aria-hidden="true" focusable="false"`); the
  accessible name of every action button is its `title`/`aria-label`/label
  span (icon-only buttons keep the label text in the DOM as `.app-action-label`).
- The row-menu toggle has `aria-expanded` managed by Bootstrap and an
  `aria-label` naming the row type.
- Stacked cards announce labels through `data-label` + CSS `::before`; the
  original `thead` is hidden only visually at `≤ 767.98px`; the DOM header row
  remains.
- Bottom bar retains `aria-label`/`title` on every link and
  `aria-current="page"` on the active link; labels are visible again.
- Touch targets: icon-only row buttons, row-menu toggle, row-menu items, nav
  links, footer icons in the account menu, pagination buttons and modal footer
  buttons are at least 44px in one dimension at the tiers above.
- Focus ring (`:focus-visible` 2px accent) unchanged; bottom bar never covers
  focused content because `.app-shell` adds bottom padding.

## Edge cases

- **320px width**: six bottom-bar tabs fit with `font-size: 0.62rem` and
  ellipsis; tables stack; no page-level horizontal scroll (inner scroll only for
  the import preview table).
- **360–430px** (typical phones): full content width minus 16px shell padding;
  filter selects and the Tags dropdown fill the card.
- **Landscape phone (height < 420px)**: bottom bar + sticky topbar stay usable;
  full-screen modals scroll their body (`modal-dialog-scrollable`).
- **Breakpoint crossing while mounted**: Months card swaps table ↔ rows in
  place; footer links move between sidebar and account menu; open row menus
  close naturally when their toggle becomes `display: none`; reports charts
  resize via Chart.js; no route remount, no lost filter state.
- **Route changes on a phone**: `router.renderChrome` recreates `#app-nav` and
  `#app-topbar`; `shellLayout.sync()` re-applies the footer relocation
  immediately after the render (no footer node stranded or duplicated).
- **Logout/login on a phone**: auth routes have no `#app-nav`; `sync()` is a
  no-op; after login the shell re-renders and `sync()` moves the fresh footer
  node.
- **Ragged/long content**: titles, patterns, replacements and user-agent strings
  wrap; `td > * { min-width: 0 }` prevents flex overflow.
- **Empty lists**: the `No transactions.` / `No rules yet.` / `No tags yet.` /
  `No redaction rules yet.` / `No active sessions.` / `No passkeys yet.` row
  renders as a centred card without label or border.
- **Disabled actions**: `Move up`/`Move down` at first/last, `Forget device` when
  not remembered keep `disabled` inside the menu; disabled buttons are visibly
  muted and do not close the menu until clicked (no action fires).
- **Hover-only styles**: hover backgrounds are disabled on stacked cards; every
  action remains reachable by tap.
- **Dark theme**: all new CSS uses `--buu-*` tokens; bottom bar, sticky topbar,
  stacked cards, menu items and full-screen modals follow the dark tokens.
- **Reduced motion**: no new animation added; existing reduced-motion rules
  untouched.
- **iOS safe area**: bottom bar, shell bottom padding, toast offset and
  full-screen modal footer include `env(safe-area-inset-bottom)`.
- **Keyboard / large text**: labels remain real text; browser text zoom reflows
  stacked cards (no fixed card heights).
- **Import preview** remains the only horizontally scrolling table; its wrapper
  holds `max-width: 100%` and `.app-card`/`body` never gain page scroll.

## Acceptance criteria

- [ ] `[unit]` Given `app.css`, then it defines a `@media (max-width: 575.98px)`
      phone block with the fixed bottom `.app-sidebar-host`, `.app-shell` bottom
      padding including `env(safe-area-inset-bottom)`, `.app-nav-label` visible,
      `.app-brand` hidden, `.app-row-menu-toggle` visible, `.app-stack-table`
      card rules, `.report-chart--tall` 220px and `.report-chart--doughnut`
      180px, `#toast-container` offset, and a `.modal-fullscreen-sm-down`
      override with `max-width: none !important`.
- [ ] `[unit]` Given `app.css`, then it defines
      `@media (max-width: 767.98px)` rules for `.app-stack-table` cards,
      `.app-month-rows-table`, sticky `.app-topbar`, `.app-row-menu` (group
      shown statically) and
      `@media (max-width: 991.98px) and (min-width: 576px)` icon-only row
      buttons with `min-width: 44px; min-height: 44px` and a visually hidden
      `.app-action-label`.
- [ ] `[unit]` Given `app.css`, then the existing
      `.app-sidebar-host > .app-footer-links, #nav-footer-links` rules still
      exist unchanged and no third block with that selector pair is added
      (`tests/license.test.js` passes); `--buu-rail-width: 64px` unchanged.
- [ ] `[unit]` Given `util/icons.js`, then the sprite contains symbols `edit`,
      `trash`, `arrow-up`, `arrow-down`, `more`, `merge`, `link-off` in addition
      to the existing names, with no `<clipPath>`/`clip-path`.
- [ ] `[unit]` Given every template that contains `.modal-dialog`, then its
      `.modal-dialog` class list contains `modal-fullscreen-sm-down` and
      `modal-dialog-scrollable`, and every `class="modal-dialog…app-modal-wide…"`
      still matches the existing `about.test.js` regex.
- [ ] `[unit]` Given every list template (`transactions-list.hbs`,
      `partials/transactions-table.hbs`, `tags-list.hbs`, `rules-list.hbs`,
      `privacy.hbs`, `settings.hbs` `#sessions-table`/`#passkeys-table`), then
      the table has class `app-stack-table`, every body data cell except the
      checkbox/colour/action cells carries the `data-label` value from the table
      above, and each row has exactly one `.app-row-menu` with one
      `.app-row-menu-toggle` and one `.btn-group.btn-group-sm` whose button
      texts (from `.app-action-label`) equal the pre-036 labels in order.
- [ ] `[unit]` Given the import preview template, then it has no
      `app-stack-table` class (stays scrollable).
- [ ] `[unit]` Given `reports-yearly.hbs` and `reports-monthly.hbs`, then no
      `.report-chart` wrapper has an inline `height:` style; wrappers carry
      `report-chart--tall` or `report-chart--doughnut`.
- [ ] `[browser]` Given `createEnv({ width: 390, hash: '#/reports/2026' })`,
      then `#nav-footer-links` is a descendant of `#app-topbar .dropdown-menu`
      inside `li.app-account-footer-item` (last child), there is exactly one
      `#nav-footer-links` in the document, and `#nav-whats-new`,
      `#nav-about`, `#nav-source-link` still exist with their ids; `#app-nav`
      still contains the six `.app-nav-link`s with `.app-nav-label` text
      Overview/Transactions/Import/Tags/Rules/Redaction.
- [ ] `[browser]` Given a phone env, when `env.setViewportWidth(1024)` and then
      `env.setViewportWidth(390)`, then `#nav-footer-links` moves back to be the
      last child of `#app-nav` and then returns to the account menu, with one
      instance throughout and no route change.
- [ ] `[browser]` Given a width-1024 env, then `#nav-footer-links` is the last
      child of `#app-nav` (existing behaviour) and the account menu has no
      `.app-account-footer-item`.
- [ ] `[browser]` Given phone env at `#/reports/2026` with months data, then
      `#months-card table.app-month-rows-table` exists with 12
      `tr[data-month-row]`, `table.app-month-table` is absent, each row's first
      cell is `th[scope="row"][data-month]` containing
      `button.app-month-link[data-month]` with the month's full name
      (`January`…`December`) and the four cells show the same strings as the
      desktop model (`$42.10`, `$0.00`, `−$42.10`, `1` for the fixture month).
- [ ] `[browser]` Given phone env yearly report, when clicking
      `th[data-month="3"] button.app-month-link`, then the hash changes to the
      March monthly report (existing navigation).
- [ ] `[browser]` Given a width-1024 yearly report, then the transposed
      `table.app-month-table` with 12 `th[data-month]` renders (existing tests
      unchanged); when `env.setViewportWidth(390)`, the same `#months-card`
      element stays mounted, `#months-table-host` now contains
      `table.app-month-rows-table` (no `table.app-month-table`), and the
      previously selected year/month/tag filter state is unchanged.
- [ ] `[browser]` Given an empty year, then `#months-card` is absent at both
      width 390 and width 1024.
- [ ] `[browser]` Given `#/transactions` at phone width with rows, then each
      `tr[data-transaction-id]` contains one `.app-row-menu` with toggle
      `.app-row-menu-toggle[data-bs-toggle="dropdown"][data-bs-display="static"]`
      (`aria-label="Transaction actions"`), one `.dropdown-menu.app-row-menu-list`
      holding the single `.btn-group.btn-group-sm`, and the three action buttons
      still expose `.app-action-label` texts `Edit`, `Edit tags`, `Delete`,
      each with a `#icon-*` `.app-action-icon` and a `title`/`aria-label`.
- [ ] `[browser]` Given `#/rules` (and `#/redaction`) at any width, then each row
      keeps its `.btn-group.btn-group-sm` button texts
      `['Move up', 'Move down', 'Edit', 'Delete']` (unchanged), with disabled
      state preserved on global first/last, and the first button carries
      `title="Move up"` and `#icon-arrow-up`; `#/tags` rows expose `Edit`,
      `Merge into…`, `Delete`; settings sessions expose `Sign out`,
      `Forget device` (current row keeps `#forget-device-button` and disabled
      state); passkeys expose `Remove`.
- [ ] `[browser]` Given an open row menu (list has class `show`) in a test env
      whose bootstrap double provides `Dropdown.getInstance(toggle)` returning
      `{ hide }`, when an action button inside the menu is clicked, then
      `hide()` is called, `.show` is removed and the toggle's
      `aria-expanded` is `"false"`.
- [ ] `[browser]` Given the list views at phone width, then the rendered tables
      carry `app-stack-table` and `data-label` attributes (`Date`/`Title`/
      `Amount`/`Tags` on transactions; `Tag`/`Match`/`Pattern`/`Enabled` on
      rules; `Match`/`Pattern`/`Replacement` on redaction rules;
      `Name`/`Transactions`/`Rules` on tags; `Browser`/`Signed in`/`Last active`
      on sessions; `Name`/`Added`/`Last used` on passkeys) and no `.table` other
      than `preview-table` lacks it.
- [ ] `[browser]` Given `#/reports/2026` at phone width, then the monthly
      spending chart wrapper has class `report-chart--tall` and the by-tag
      wrapper `report-chart--doughnut`, neither has an inline `height`; the
      `#monthly-bar`/`#tag-doughnut` canvases and `role="img"` wrappers are
      unchanged.
- [ ] `[e2e]` Given scenario `mobile-layout` at 390×844: the bottom bar
      (`#app-nav`) is fixed at the bottom, spans the viewport width, is visible,
      and shows all six labels; `.app-shell` has bottom padding clearing it; no
      page-level horizontal overflow (`documentElement.scrollWidth <=
      innerWidth`) on `#/reports/2026`, `#/reports/2026/3`, `#/transactions`,
      `#/tags`, `#/rules`, `#/redaction`, `#/settings` and `#/import` (mapping
      step with a seeded preview).
- [ ] `[e2e]` Given scenario `mobile-layout` at 390×844: transactions/tags/
      rules rows render with `tbody tr` `display: block` cards (each row's
      computed `display` is `block`, `thead` hidden), action toggle is visible
      with bounding box ≥ 44×44, clicking it opens `.app-row-menu-list.show`
      inside the card, and each menu item is ≥ 44px tall; `#months-card` shows
      `table.app-month-rows-table` with 12 rows and no horizontal scroll.
- [ ] `[e2e]` Given scenario `mobile-layout` at 390×844 on `#/reports/2026`:
      the filter card controls (`#report-year`, `#report-month`,
      `#filter-tags-toggle`, `#clear-filters`) each span the card's inner width
      (within 2px), `#monthly-spending-card .report-chart` computed height is
      220px and `#tag-doughnut` wrapper 180px, and the Chart.js canvas pixel
      height matches its wrapper.
- [ ] `[e2e]` Given scenario `mobile-layout` at 390×844: `#nav-footer-links`
      is inside the account dropdown (`#app-topbar .dropdown-menu`), opening
      `#nav-user-menu` shows the three footer icons each ≥ 44×44; opening the
      New tag modal (`#tag-form`… `.modal-dialog`) fills the viewport
      (`width` = viewport width, `top` = 0) and scrolls; a toast from a save
      sits above the bottom bar (`toast-container` bottom ≥ nav bar height);
      no page/console errors.
- [ ] `[e2e]` Given scenario `mobile-layout` at 576×800: sidebar is the 64px
      rail with labels hidden, tables are stacked cards, row action buttons are
      icon-only (`width`/`height` ≥ 44) with no visible label text and the
      desktop toggle hidden; at 768×900: tables are normal tables with a
      visible `thead`, row buttons are icon-only without a visible text label;
      at 1280×800: row buttons show text labels and no toggle/icon is visible
      (existing `layout-shell` scenario still passes).
- [ ] `[browser-manual]` Given a real phone browser, the bottom bar does not
      cover content when the on-screen keyboard opens, the safe-area padding
      looks right on a notched screen, and stacked cards read cleanly.

### Browser acceptance tests

`tests/browser/mobile.ui.test.js` (happy-dom):

1. **env viewport** — extend `tests/browser/env.js`: `createEnv({ width })`
   (default `1024`) sets `win.innerWidth`/`win.outerWidth`; install a
   width-aware `win.matchMedia(query)` for every env (when `matchMediaDark` is
   also supplied it still drives `prefers-color-scheme: dark`; other
   `prefers-*` queries evaluate `false`), evaluating `(max-width: Npx)` /
   `(min-width: Npx)` against the current width, exposing
   `matches`/`media`/`addEventListener`/`removeEventListener`/`addListener`/
   `removeListener` and firing `change` on registered listeners when
   `env.setViewportWidth(w)` changes a query's `matches`. `env.setViewportWidth(w)`
   updates `innerWidth`/`outerWidth` and dispatches the `change` events
   synchronously. Existing tests that call `createEnv()` without `width` keep
   `1024` (desktop tiers). Add a `Dropdown` stub to
   `createBootstrapStub` (`Dropdown.getInstance(el)` returns a per-element
   handle with `hide()` that records calls and removes `.show` from the sibling
   menu, `data-bs-toggle` attribute driven) so `row-actions.js` is testable.
2. **shell relocation** — the `[browser]` footer relocation / restore / keep
   criteria above across route changes and `env.setViewportWidth` calls; also
   assert `#auth-footer-links` on `#/login` at 390 is untouched.
3. **months** — phone rows, click-through, in-place swap at 1024↔390 with
   `#months-card` identity, empty year, monthly unaffected.
4. **row menus** — markup contract across transactions/tags/rules/redaction/
   sessions/passkeys, exact label order/text, `title`/`aria-label`, icon `<use
   href>` values, disabled preservation, `rowActions.wire` close behaviour with
   the `Dropdown` stub (assert `hide` called, `.show` removed,
   `aria-expanded="false"`), and no duplicate action buttons in a row.
5. **stacked tables** — classes and `data-label`s per table; empty-state row
   has no `data-label`.
6. **charts** — `report-chart--tall`/`--doughnut` classes, no inline height,
   element identity preserved on live updates at 390.

`tests/e2e/scenarios/mobile-layout.e2e.js` (scenario id `mobile-layout`):

- Uses `ctx.state.page.setViewportSize({ width, height })` between phases
  (390×844, 576×800, 768×900, 1280×800) on seeded demo-like records (tags,
  rules, transactions across months, one session, one passkey not required).
- Covers the five `[e2e]` criteria above (bottom bar geometry, no overflow per
  route, stacked cards and row menu toggle/menu targets, toolbar widths, chart
  heights and canvas pixels, full-screen modal, toast offset, account footer
  links, tier switches at 576/768/1280).
- Keep it one scenario with `ctx.screenshot(...)` at 390 yearly report and 390
  transactions for artifacts; no external requests; `pageerror`/`console.error`
  invariants apply as in other scenarios.

`tests/browser/*.ui.test.js` additions to existing suites:

- `tests/browser/ui-refresh.ui.test.js`: row-button text assertions stay as
  they are (they now read `.app-action-label` text via `textContent`), but its
  "every button in the row" class check scopes to `.btn-group button` because
  the spec-mandated `.app-row-menu-toggle` adds a button outside the group.
  `tests/browser/reports.ui.test.js` needs no change (`.app-action-label` text
  via `textContent`; no selector uses `.table` as a direct child). `report-chart`
  height is no longer inline — no existing test asserts inline height.
- Version-coupled tests are updated for the mandatory `0.4.0` bump (`032`):
  `tests/release.test.js`, `tests/browser/release-notes.ui.test.js`,
  `tests/browser/about.ui.test.js` (release list/current version) and
  `tests/e2eHarness.test.js` (`mobile-layout` scenario id).
- Existing `tests/license.test.js`, `about.test.js`, `uiTokens.test.js`
  assertions must keep passing without edits; if the CSS restructuring requires
  moving lines, keep every regex-matched block intact.

## Task breakdown

1. **Icons & viewport util (frontend)**
   - Add the seven symbols + `ICON_NAMES` entries in `util/icons.js`.
   - Add `util/viewport.js` (`PHONE_QUERY`, `NARROW_QUERY`, `isPhone`,
     `isNarrow`, `onPhoneChange`, `onNarrowChange`).
2. **Harness support (tests)**
   - `tests/browser/env.js`: `width` option, width-aware `matchMedia`,
     `env.setViewportWidth(w)`, `Dropdown` stub in the bootstrap double.
   - Confirm existing `bun test` is green before UI changes.
3. **Shell layout (frontend)**
   - `components/shell-layout.js` (`sync`, `start`/`stop` subscription), wire
     into `router.js` `renderChrome()` and `stopWatcher()`.
   - `app.css`: `≤ 575.98px` bottom-bar block, `.app-account-footer-item`
     styles, `.app-shell` bottom padding (keep existing license-tested rules
     untouched).
4. **Row action menus (frontend)**
   - `components/row-actions.js`; call `rowActions.wire(root)` from
     `transactions.js`, `transaction-actions.js`, `tags.js`, `rules.js`,
     `privacy.js`, `settings.js`.
   - Update the six list templates (transactions list, monthly transactions
     partial, tags, rules, redaction, settings sessions/passkeys) to the
     row-menu markup with icons and `.app-action-label`; add `app-stack-table`
     and `data-label`s.
   - `app.css`: transparent menu wrapper `≥ 576px`, icon-only block
     `576–991.98px`, card + overflow menu rules `≤ 575.98px`, stacked-table
     card rules `≤ 767.98px`.
5. **Months rows (frontend)**
   - Add `partials/month-rows.hbs`; add `longLabel` to the report month context.
   - `reports-yearly.hbs`: `#months-table-host` + `narrowMonths` conditional.
   - `reports.js`: `viewport.isNarrow()` selection, `onNarrowChange` in-place
     swap + `wireMonths()`, unsubscribe on unmount.
   - `app.css`: `.app-month-rows-table` styles.
6. **Chart heights & mobile polish (frontend)**
   - Replace inline chart heights with `report-chart--tall`/`--doughnut` and
     add CSS + phone media overrides.
   - Add sticky topbar, filter-toolbar stacking, touch-target, pagination,
     toast, auth panel and full-screen modal CSS.
   - Add `modal-fullscreen-sm-down modal-dialog-scrollable` to every
     `.modal-dialog` template.
7. **Docs & release**
   - Update `docs/style-guide.md` (§3 shell mobile, §4 tables/row actions/
     modals/reports, §7 responsive breakpoints, new icons), `AGENTS.md`
     (conventions bullet + browser test harness `width`/`setViewportWidth`),
     and `docs/requirements/006-ui-refresh.md` mobile clauses (cross-reference
     `036`).
   - Bump `package.json` to `0.4.0` and add the `CHANGELOG.md` entry
     (`## [0.4.0] - <date>`, user-facing
     bullets, `### Changed`/`### Added` as appropriate).
8. **Tests**
   - `tests/browser/mobile.ui.test.js` (browser criteria) + unit assertions in
     a new `tests/mobileLayout.test.js` (CSS/template/icon static checks).
   - `tests/e2e/scenarios/mobile-layout.e2e.js`; run `bun test`,
     `bun run e2e -- --only=mobile-layout,layout-shell`, and `bun run shot -- --route='#/reports/2026' --viewport=390x844` to eyeball phone output.

## Open questions

- None. The session decisions: bottom tab bar on phones with icon rail kept on
  narrow tablets; overflow menu on phones and icon buttons on compact widths;
  stacked cards for list tables (import preview stays scrollable); month rows
  replacing the transposed Months table `≤ 767.98px`; all polish items
  (touch targets, sticky topbar, full-screen modals, filter toolbars, chart
  heights, toast safe-area offset) in scope.
