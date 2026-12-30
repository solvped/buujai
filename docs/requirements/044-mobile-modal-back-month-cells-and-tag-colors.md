# 044 — Mobile modal Back button, clickable month cells and tag doughnut colours

> Status: implemented
> Owner: javascript-architect
> Depends on: `036-mobile-and-small-screens.md`,
> `038-mobile-layout-refinements.md`, `039-mobile-interactions-and-layout-fixes.md`,
> `016-report-live-updates.md`, `018-ux-refinements.md`, `020-modal-autofocus.md`,
> `042-mobile-bottom-nav-viewport.md`, `AGENTS.md`, `docs/style-guide.md`.
> Revises: `020` (modal show integration also records browser-history state),
> `018` (clarifies tag slice colours are the exact tag colours in both themes;
> only `Others`/`Untagged` use theme palette roles), `036` (month rows and
> transposed month cells are clickable, not only the month label),
> `AGENTS.md`.

## Summary & motivation

Three small interaction/visual fixes reported on the live app:

1. **Back button with a modal open:** on a phone, pressing the browser/system
   Back button while a modal is open navigates to the previous route/hash but
   leaves the Bootstrap modal mounted, so the page behind stays covered by a
   black `.modal-backdrop` (and `body.modal-open`). Back must close the open
   modal and keep the user on the same page. Closing a modal by its own
   controls must not leave a stale history entry: the next Back returns to the
   previous page normally.
2. **Months card click target:** on the yearly report the user currently has to
   tap/click the month label (`button.app-month-link`) to open a month. The
   whole month row in the stacked phone/narrow table and every cell in the
   month's column in the desktop transposed table must open that month report.
3. **Tag doughnut colour:** the By tag doughnut currently passes tag colours
   through `chart.PALETTE`/`DARK_PALETTE` role matching (`paletteRoleOf`), so
   a tag whose colour equals a palette role (`#f26422` expense, `#1f9d7a`
   income, `#16181d` net, `#9aa1ac` untagged, `#d1d5db` other, …) — including
   several tags sharing that colour — is drawn with the theme's role colour in
   the doughnut while its legend dot and tag chip keep the stored tag colour.
   Tag slices must always use the exact stored tag colour, in light and dark
   theme, even when tags share identical colours. Only the synthetic `Others`
   and `Untagged` slices stay theme-palette-aware.

## Goals

- **Modal Back handling (`components/modal-history.js`):**
  - Every modal shown through `modalFocus.show(modal, modalEl)` is tracked; a
    tracked modal that can be dismissed is closed by browser/system Back.
  - When Back closes a modal, the route/hash does not change (user stays on
    the same page and view state).
  - Closing a dismissible modal via its own controls (X, Cancel, Escape,
    backdrop, save/confirm, `modal.hide()`) removes the modal's history
    sentinel without navigating; the next Back behaves as if no modal had been
    opened.
  - Non-dismissible modals (`data-bs-backdrop="static"`: idle warning,
    recovery kit, recovery codes) refuse Back: they stay open and re-arm the
    sentinel, so Back never exposes the app behind them or leaves a backdrop.
  - Any route change that happens while a tracked modal is still open closes
    the modal and leaves no `.modal-backdrop` or `body.modal-open` behind
    (defensive cleanup for rapid double-Back or programmatic hash changes).
  - No new UX, copy or DOM ids; no app-level attempt to block browser Back
    outside the history API.
- **Clickable month rows/cells:**
  - Stacked table (`partials/month-rows.hbs`, `app-month-rows-table`):
    clicking/tapping anywhere in a month row (the month `<th>`, the label
    button, or any Expenses/Income/Net `<td>`) opens that month report.
  - Desktop transposed table (`partials/month-table.hbs`, `app-month-table`):
    clicking/tapping any `th[data-month]` or `td[data-month]` in a month's
    column opens that month report.
  - Navigation uses the same handler as the existing month label button,
    preserves the current report filters, works for empty months, and still
    exposes the label button as the keyboard/hover affordance.
  - In-place breakpoint swaps keep click behaviour in both orientations.
  - **Hover/focus feedback (consistent with other clickable app controls):**
    hovering a clickable month cell in the transposed desktop table highlights
    **every cell in that month's column** (month header + Expenses/Income/Net
    cells) with `--buu-surface-hover`; hovering anywhere on a stacked month row
    highlights **the whole row** with `--buu-surface-hover`. Keyboard focus on
    the month label button gives the same highlight. There is no sticky
    highlight after the pointer leaves the table or after a table
    re-render/breakpoint swap.
- **Exact tag colours in By tag doughnut:**
  - Every tag slice has `backgroundColor` equal (string equality) to the tag's
    stored `color`, in light and dark themes, regardless of whether that
    colour matches a system palette colour or is shared by several tags.
  - The tag legend dot (`#tag-legend .app-tag-legend-icon` background) and the
    matching doughnut slice use the same colour.
  - `Others` uses `chart.PALETTE.other` / `DARK_PALETTE.other` and `Untagged`
    uses `chart.PALETTE.untagged` / `DARK_PALETTE.untagged`, switching with the
    theme as today.

## Non-goals

- No change to domain data, encrypted records, vault, server, API, migrations,
  import, tagging rules, report math, figures, ordering or filters.
- No change to how tags receive colours (duplicate tag colours are allowed;
  they are not reassigned or made distinguishable).
- No modal stacking support; modals remain one at a time (`AGENTS.md`).
- No change to chart colours for bar/line series or to the `paletteRoleOf`
  behaviour for non-slice/chart series callers.
- No new dependency, build step, CSS framework or template engine.
- No change to which modals exist, their copy, focus behaviour (`020`) or
  full-screen mobile classes.

## User stories & flows

- As a mobile user with a modal open (e.g. New tag, Edit transaction, Delete
  confirmation, About, What's new), I press the Android/browser Back button and
  the modal closes; I remain on the same page with no black overlay.
- As a user, after closing a modal with Cancel/X/Escape/backdrop/save, pressing
  Back goes to my previous page/route as usual (the modal close did not consume
  or add a navigation step).
- As a user seeing a mandatory modal (recovery kit download, recovery codes,
  inactivity warning), pressing Back does not bypass it or leave a black
  overlay; the modal stays open until I complete its action/Continue.
- As a user on desktop or a stacked-table width, I tap/click any month figure
  cell (Expenses/Income/Net) or anywhere on a stacked month row to open that
  month's report; the month label button still works and remains keyboard
  accessible.
- As a user with tags that share a colour or use a colour equal to a chart
  palette colour, the By tag doughnut slice colour matches the tag colour and
  the legend dot in both light and dark themes.

### Flow — Back closes an open modal

1. User opens a dismissible modal (e.g. `#tag-form` on `#/tags`).
   `modalFocus.show(modal, modalEl)` calls `modalHistory.attach(modalEl,
   modal)` before `modal.show()`. A history entry with the current URL/hash is
   pushed, carrying a unique `__buujaiModal` token in its `state` (existing
   state keys preserved). The pushed URL is unchanged (`location.href`).
2. User presses Back. The browser pops the sentinel entry and fires
   `popstate` (the hash is unchanged, so the router does not remount).
3. `modal-history` sees the top tracked entry is dismissible: it marks the
   entry as closed by history, removes it from its stack, and calls
   `modal.hide()`. The modal disappears, Bootstrap removes `.modal-backdrop`
   and `body.modal-open`; the view/URL stay the same.
4. A subsequent Back pops the real previous page/route normally.

### Flow — Modal closes via its own controls

1. User opens a dismissible modal (sentinel pushed as above).
2. User clicks Cancel/X (or confirms/saves, or Escape/backdrop hides it).
   `hidden.bs.modal` fires.
3. `modal-history` removes the entry; if the current `history.state` still
   carries that entry's `__buujaiModal` token, it calls `history.back()` once
   to remove the sentinel (guarded so this own `popstate` is ignored and does
   not close an underlying modal or trigger navigation cleanup). The URL stays
   the same; the next Back reaches the previous page/route.

### Flow — Back on a static modal

1. User opens a `data-bs-backdrop="static"` modal (e.g. `#recovery-kit-modal`,
   `#recovery-codes-modal`, `#idle-warning-modal`).
2. Back pops the sentinel and fires `popstate`.
3. `modal-history` sees the top entry is non-dismissible: it leaves the modal
   open and re-pushes a sentinel for the same entry with the current URL, so
   the modal stays on screen and no route change/black overlay occurs.

### Flow — Route change while a modal is open

1. Any `hashchange` (e.g. rapid second Back while a modal is hiding, or code
   setting `window.location.hash`) occurs while tracked modals exist.
2. `modal-history` closes every still-open tracked modal (`modal.hide()`,
   marked closed by route so it does not call `history.back()`) and removes
   any leftover `.modal-backdrop` element and `body.modal-open` class.
3. The router renders the new route with no overlay blocking it.

### Flow — Month navigation from any cell

1. Yearly report is rendered (stacked `month-rows` at `≤ 1000px`, transposed
   `month-table` above).
2. User clicks/taps a month cell/row. `wireMonths()` resolves the month number
   from the clicked element's `[data-month]` ancestor/cell or
   `tr[data-month-row]`, validates `1..12`, sets `state.month`, resets
   `state.tagsExpanded = false` and `state.page.offset = 0`, and calls
   `navigate()` (same as the month label button).
3. The URL becomes `#/reports/<year>/<MM>` plus the existing filter query and
   the monthly report renders; no full remount occurs (`016` live update).

### Flow — Tag doughnut colour

1. Report By tag model builds `legend.slices` via
   `util/tag-legend.buildLegend`.
2. Tag slices carry the tag's exact `color`; `Others`/`Untagged` slices carry
   an explicit palette role (`other`/`untagged`).
3. `components/chart.js#doughnut` resolves a slice colour as: palette colour
   when `slice.role` is set, otherwise the exact `slice.color` (fallback to
   `palette.untagged` only when no colour exists). It never applies
   `paletteRoleOf` to a tag slice.
4. Theme changes recompute colours: tag slices stay identical to the stored
   tag colours; synthetic slices switch between light/dark palette roles.

## Domain model

None. No entity, record payload, vault envelope, migration or server change.
Tag `color` remains the existing `#RRGGBB` string in the `tag` record.

## API contract

None. No new or changed endpoint or `api.*` method; no server changes.

## CSV import

Unchanged (`001`/`010`/`037`/`041`).

## Tagging rule engine

Unchanged (`037`).

## Reporting

No aggregation or figure change. The yearly Months card navigation and By tag
doughnut colour contract change as follows:

- Monthly navigation is triggered by clicking/tapping:
  - any `[data-month]` cell in `partials/month-table.hbs` (`th[data-month]`
    or `td[data-month]`, any metric row), and
  - any cell/row in `partials/month-rows.hbs` (`tr[data-month-row]` and its
    `th`/`td` cells); the table cells also carry `data-month="{{this.month}}"`
    so both orientations resolve the month uniformly.
- The resolved month must be an integer `1..12`; invalid/missing values are
  ignored. Empty months remain clickable and open the empty monthly report
  exactly like their month label does today.
- Navigation preserves the current filter query and uses `pushHash` (`016`
  in-place update), not a router remount.
- Tag doughnut slices: tag slice colour = stored tag colour verbatim; no theme
  palette role substitution. Legend dot colour = same value. Synthetic
  `Others`/`Untagged` slices use `PALETTE.other`/`DARK_PALETTE.other` and
  `PALETTE.untagged`/`DARK_PALETTE.untagged`.

## UI spec

### New module: `src/client/js/components/modal-history.js`

AMD module with no dependencies (uses `window`, `document`, `history`),
responsible for modal history integration.

Public API:

```js
define(function () {
  /**
   * Track an opening modal: push a history sentinel for it (once per open)
   * and bind popstate/hashchange + hidden.bs.modal handling.
   * @param {Element} modalEl the `.modal` root element
   * @param {{show: Function, hide: Function}} modal Bootstrap modal instance
   * @returns {boolean} true when tracked (false for invalid input/already-tracked)
   */
  function attach(modalEl, modal) { ... }

  return { attach: attach };
});
```

Implementation contract:

- **Global listeners:** install one `window` `popstate` listener and one
  `hashchange` listener when the module is first evaluated (before the router
  registers its listener, so modal cleanup on a route change runs first). Keep
  internal state in module scope keyed per `modalEl` (e.g. `WeakMap`) plus an
  ordered `entries` array (push order). No listeners/timers per modal beyond
  the single `hidden.bs.modal` handler on the modal element.
- **`attach(modalEl, modal)`:** idempotent for an already-tracked open modal.
  Push a unique token (`__buujaiModal`) into history; the history entry is the
  current URL (`window.location.href`) and its state preserves existing plain
  object state keys (`Object.assign({}, existingState, { __buujaiModal: token
  })`, or `{ __buujaiModal: token }` when state is not a plain object). Add an
  entry `{ token, modalEl, modal, dismissible, closedByHistory, closedByRoute }`.
  `dismissible` is `false` when
  `modalEl.getAttribute('data-bs-backdrop') === 'static'`; otherwise `true`.
  Register `hidden.bs.modal` on `modalEl` to run the close handler below.
- **`modalFocus.show(modal, modalEl)` integration:** require `./modal-history`
  in `components/modal-focus.js` and call `modalHistory.attach(modalEl, modal)`
  before `modal.show()` (and before/after focus setup; the history push must
  happen before showing). All existing modals already open via
  `modalFocus.show`, so they are covered without per-view changes.
  `components/idle.js` calls `modalHistory.attach(modalEl, modal)` directly
  before `modal.show()` because it deliberately does not use
  `modalFocus.show` (keeps `#idle-stay-button` focus); it remains
  non-dismissible via its `data-bs-backdrop="static"` template.
- **`popstate`:**
  - If a `suppressNextPop` counter is set (from a UI-close `history.back()`),
    decrement and return.
  - Prune entries whose `modalEl` is no longer connected to the document
    (`modalEl.isConnected === false` / `!document.contains(modalEl)`) without
    touching history.
  - If no entries remain, do nothing (normal browser back).
  - Let the top entry be the most recently pushed still-open entry.
    - If `dismissible`: set `closedByHistory = true`, remove the entry from
      `entries`, and call `modal.hide()`. Do not call `history.back()` again.
    - If not `dismissible`: keep the modal open and re-push a sentinel for the
      same entry (same token; state preserving previous keys) at
      `window.location.href`, restoring the top-of-history guard.
- **`hidden.bs.modal` (per entry, once):**
  - Remove the entry from `entries` if present.
  - If `closedByHistory` or `closedByRoute`, return (do not touch history).
  - Otherwise, if `window.history.state` is a plain object whose
    `__buujaiModal === entry.token`, increment `suppressNextPop` and call
    `window.history.back()` once to remove the sentinel. (If the sentinel is
    not the current state — e.g. user already navigated — do nothing.)
- **`hashchange`:** for every tracked entry still open (top-down), set
  `closedByRoute = true`, remove from `entries`, call `modal.hide()`. After
  hiding, remove any remaining `.modal-backdrop` elements from `document` and
  remove `modal-open` from `document.body.classList` so a route change cannot
  leave a black overlay. Also guard against Bootstrap's asynchronous
  `hidden.bs.modal` firing later: entry cleanup is idempotent.

Bootstrap's real `hide()` removes the backdrop/body class on transition end;
the happy-dom Modal double is extended to mirror this (see Browser acceptance
tests) so tests can assert no backdrop/`modal-open` remains.

### Modal call sites

No view/component call-site rewrite is required beyond:

| File | Change |
| ---- | ------ |
| `src/client/js/components/modal-history.js` | **New** module above. |
| `src/client/js/components/modal-focus.js` | Require `./modal-history`; call `attach(modalEl, modal)` inside `show()` before `modal.show()`. |
| `src/client/js/components/idle.js` | Require `./modal-history`; call `attach(modalEl, modal)` before its direct `modal.show()`. |

Static-backdrop templates already carry `data-bs-backdrop="static"`:
`idle-warning-modal.hbs`, `recovery-kit-modal.hbs`, `recovery-codes-modal.hbs`.
No template change is needed for them.

### Months templates and wiring

- `src/client/templates/partials/month-rows.hbs`: add
  `data-month="{{this.month}}"` to the three body `<td>` cells (keep
  `tr[data-month-row]`, `th[scope="row"][data-month]` and the
  `button.app-month-link[data-month]` as-is; `aria-label` unchanged).
- `src/client/templates/partials/month-table.hbs`: no markup change; every
  `th[data-month]` and `td[data-month]` already carries the month number.
- `src/client/js/views/reports.js#wireMonths`:
  - Attach one delegated `click` listener to the Months table host
    (`#months-table-host`, or the current table when the host is replaced) —
    idempotent (`host.__buujaiMonthsWired` or a WeakSet) so re-rendering the
    table via `reapplyMonthsLayout`/`updateMonthsCard` never adds duplicate
    listeners.
  - On click, resolve `event.target.closest('[data-month]')` first (valid
    `1..12`), otherwise `event.target.closest('tr[data-month-row]')`; if
    neither exists, ignore. Call the existing `go(month)` logic (sets
    `state.month`, `state.tagsExpanded = false`, `state.page.offset = 0`,
    calls `navigate()`).
  - Keep keyboard activation on `button.app-month-link` (`Enter`/Space →
    `go` with `preventDefault`), including after table swaps. The label button
    remains the accessible/focusable control; cells/rows are pointer helpers
    and do not add new `tabindex` stops.
  - Clicking the label button must navigate once (the delegated click and any
    button handler must not both call `go` for one click).
- `src/client/css/app.css`: pointer cursor and hover/focus feedback on the
  clickable month targets:
  - `.app-month-table th[data-month], .app-month-table td[data-month]` and
    `.app-month-rows-table tr[data-month-row], .app-month-rows-table td` have
    `cursor: pointer;` (keep existing nowrap/padding/font rules; no layout
    change).
  - `.app-month-hover` marks every clickable cell of the hovered/focused
    month column (`th[data-month].app-month-hover`,
    `td[data-month].app-month-hover`) and the stacked hovered/focused month row
    (`tr[data-month-row].app-month-hover` and its `th`/`td` cells). Those
    targets use `background-color: var(--buu-surface-hover) !important;`
    (matching the existing `.table-hover` row hover) so the highlight wins over
    `.table thead th` and stacked-card backgrounds. The rule must sit after the
    generic table rules in `app.css` or otherwise beat their specificity.
  - Hover feedback uses the existing `--buu-surface-hover` token in both light
    and dark themes; no new colour token or inline style.
- `src/client/js/views/reports.js#wireMonths`: delegated `mouseover`/`mouseout`
  (or `pointerover`/`pointerout` filtered to mouse pointers) plus
  `focusin`/`focusout` on the Months host add/remove `.app-month-hover`:
  - Resolve the month from the same `[data-month]`/`tr[data-month-row]` target
    helper used for clicks. Clear the previous month's `.app-month-hover`
    classes before adding the new ones.
  - In `table.app-month-table`, add `.app-month-hover` to all
    `[data-month="<month>"]` elements in that table (the whole column).
  - In `table.app-month-rows-table`, add `.app-month-hover` to the matching
    `tr[data-month-row="<month>"]` and its cells (the whole row).
  - Clear the highlight on `mouseleave`/`mouseout` leaving the months host and
    on `focusout`; leave no highlight when the table is replaced by
    `reapplyMonthsLayout`/`updateMonthsCard` or the view unmounts.

### Tag doughnut colour pipeline

- `src/client/js/util/tag-legend.js#buildLegend`:
  - Add a `tagColor(row)` fallback (`row.color || UNTAGGED_COLOR`) used for
    both the legend row's `color` and its tag slice's `color` so the legend
    dot and slice always match.
  - Tag slices:
    `{ label: row.name, value, color: tagColor(row), meta: { kind: 'tag', tagId } }`
    (no palette role).
  - `Others` slice:
    `{ label: 'Others', value: hiddenSum, color: OTHER_COLOR, role: 'other', meta: { kind: 'others' } }`.
  - `Untagged` slice:
    `{ label: 'Untagged', value: untaggedValue, color: UNTAGGED_COLOR, role: 'untagged', meta: { kind: 'untagged' } }`.
  - Visible legend rows keep `color: tagColor(row)`.
- `src/client/js/components/chart.js`:
  - In `doughnutData(opts, palette)` for the `opts.slices` branch, replace
    the `paletteRoleOf` remapping with:
    `color = slice.role && palette[slice.role] ? palette[slice.role] : (typeof slice.color === 'string' && slice.color ? slice.color : palette.untagged)`.
    Preserve `label`, `value`, `meta`, `sliced` ordering, tooltips and click
    metadata; `state.sliced` stores the resolved items.
  - `applyPaletteToLive` for doughnuts already recomputes `doughnutData` with
    the new palette, so theme changes keep tag slice colours exact while
    `Others`/`Untagged` follow the theme palette.
  - Leave the non-slices `opts.labels`/`opts.colors` branch and
    `paletteRoleOf`/`resolveColor` behaviour for bar/line series unchanged.

## Edge cases

- Modal opened on a route, then Back: hash must not change; the router must
  not remount the view.
- Modal closed via X/Cancel/Escape/backdrop/save while the sentinel is the
  current history state: sentinel is popped once with no navigation; a
  double-close must not call `history.back()` twice.
- Fast double Back while a modal is hiding: first Back closes it; if the
  second pops a real route entry while the modal/backdrop is still fading,
  `hashchange` cleanup removes the modal and any leftover backdrop; the user
  lands on the previous route with no black overlay.
- Non-dismissible modals: Back must never hide them or move route; every Back
  re-arms the sentinel.
- A modal whose DOM is removed without `hidden.bs.modal` (route/logout
  cleanup): stale entries are pruned on next `popstate`; `hashchange` cleanup
  closes all tracked entries.
- History `state` previously `null` or a non-object: replace with
  `{ __buujaiModal: token }`; existing plain object state keys are preserved.
- `history.back()` cannot be called when `history.state` no longer carries the
  entry's token (e.g. another push happened); skip silently.
- Clicking month label button bubbles to the delegated cell/row handler:
  navigate exactly once.
- Clicking the table header (`Metric`, or stacked `Month/Expenses/...`
  headings) or metric row header (`th[scope="row"]` without `data-month` in
  the transposed table) does nothing.
- Hovering a non-clickable header or metric label does not add
  `.app-month-hover`; moving between cells of the same month column/row keeps
  one highlight (no flicker); leaving the table clears it; re-rendering the
  table or swapping breakpoints does not leave stale `.app-month-hover`
  classes.
- Invalid/missing `data-month` values are ignored; empty months still
  navigate.
- Breakpoint swap while on yearly report keeps both click paths working.
- Tag colors that equal `#f26422`, `#1f9d7a`, `#16181d`, `#9aa1ac`, `#d1d5db`,
  or dark palette values are used verbatim on tag slices; duplicate tag
  colors stay duplicate (both slices draw that exact color); only synthetic
  slices theme-switch.
- Tag with a missing/legacy null colour: legend dot and slice both fall back
  to `#9aa1ac` (`UNTAGGED_COLOR`, or theme untagged colour for the synthetic
  Untagged slice).

## Acceptance criteria

### Modal Back button

- [ ] `[browser]` Given a signed-in user on `#/tags` with a dismissible modal
      open (e.g. New tag `#tag-form`) and the sentinel history entry pushed,
      when the user triggers browser Back (a `popstate` popping the sentinel,
      via the env browser-back helper), then the modal is hidden/removed,
      `#/tags` remains the current hash/view, and no `.modal-backdrop` or
      `body.modal-open` remains (covered by
      `tests/browser/modal-history.ui.test.js`).
- [ ] `[browser]` Given a dismissible modal opened at the current route, when
      it is closed via its own Cancel/X button (`modal.hide()` /
      `hidden.bs.modal`), then the sentinel is removed (`history.state` no
      longer carries `__buujaiModal`; `history.length` may stay at the
      pre-open value plus the discarded forward entry, which is normal for
      `pushState` + History.back()) and the route/hash did not change; a
      subsequent Back then traverses to the previous route entry in one step
      without closing any other modal.
- [ ] `[browser]` Given a dismissible modal open and a previous route in
      history, when Back is triggered once, then the modal closes and the route
      stays; when Back is triggered again, then the previous route renders
      normally (sentinel was consumed once, not re-pushed).
- [ ] `[browser]` Given a static-backdrop modal (`data-bs-backdrop="static"`;
      e.g. `#recovery-kit-modal` or `#idle-warning-modal`), when Back is
      triggered, then the modal remains shown, the hash/route is unchanged,
      and the history state still carries the modal sentinel for the next
      Back (covered by the existing modal flow in
      `modal-history.ui.test.js`).
- [ ] `[browser]` Given a tracked modal open, when a route change occurs
      (`hashchange` to another route), then the modal is hidden, no
      `.modal-backdrop` remains and `body` has no `modal-open` class
      (happy-dom Modal double mirrors the backdrop/body-class lifecycle).
- [ ] `[browser]` Given the happy-dom bootstrap Modal double, `show()` appends
      a `.modal-backdrop` element and adds `modal-open` to `body`, `hide()`
      removes both and fires `hidden.bs.modal`; existing modal tests keep
      passing with the updated double.
- [ ] `[e2e]` Given scenario `mobile-modal-back` at phone viewport (390×844)
      on a signed-in app with two route history entries: opening a dismissible
      modal and calling `page.goBack()` closes the modal, leaves the current
      route URL unchanged, shows no `.modal-backdrop` and no `modal-open` body
      class; reopening the modal and closing it via Cancel, then `goBack()`,
      navigates to the previous route. Scenario has no page/console errors and
      no external requests (covered by scenario `mobile-modal-back` in
      `tests/e2e/scenarios/`).

### Clickable month rows/cells

- [ ] `[browser]` Given the yearly report desktop transposed table
      (`table.app-month-table` at width 1024), when the user clicks
      `td[data-month="3"]` in the Expenses row (or Income/Net row), then the
      report navigates to `#/reports/<year>/03` preserving the current filter
      query and the monthly view renders; clicking the existing
      `th[data-month="3"] button.app-month-link` still navigates identically
      (covered by `tests/browser/reports.ui.test.js`).
- [ ] `[browser]` Given the desktop transposed table, when the user clicks the
      `th[data-month="2"]` header cell itself (not only its button) or an
      empty month's `td[data-month="2"]`, then the empty monthly report opens
      for month 2 with filters preserved.
- [ ] `[browser]` Given the stacked phone/narrow table
      (`table.app-month-rows-table` at width 390), when the user clicks any
      `td` in `tr[data-month-row="3"]` (Expenses/Income/Net) or the row's
      `th[scope="row"]`, then the report navigates to `#/reports/<year>/03`
      once and preserves filters; clicking the label button also works
      (covered by `tests/browser/mobile.ui.test.js`).
- [ ] `[browser]` Given the stacked table at width 390, when the viewport is
      switched to 1024 (table swaps to transposed in place) and back to 390,
      then clicking a month cell in each orientation still navigates and no
      duplicate navigation/listener occurs.
- [ ] `[browser]` Given the months tables, when the user clicks the table
      header row (`Metric`, `Month`, `Expenses`, `Income`, `Net`), the
      transposed metric-header cells (`th[scope="row"]` without `data-month`),
      or an element with an invalid/missing `data-month`, then the route does
      not change and no error occurs.
- [ ] `[browser]` Given the month label button focused, pressing Enter or
      Space navigates to that month once (keyboard path unchanged).
- [ ] `[browser]` Given the desktop transposed table, when `mouseover` fires
      on `td[data-month="3"]` (or the header cell/button for month 3), then all
      four month-3 cells (`th[data-month="3"]` and the three
      `td[data-month="3"]`) have `.app-month-hover`, and moving to month 4
      removes month 3's highlight and adds month 4's; `mouseout`/`mouseleave`
      clears all `.app-month-hover` classes (covered by
      `tests/browser/reports.ui.test.js`).
- [ ] `[browser]` Given the stacked rows table, when `mouseover` fires on any
      cell of `tr[data-month-row="3"]`, then that row and its cells have
      `.app-month-hover` (exactly one row highlighted); `mouseout`,
      `mouseleave`, or a breakpoint swap/re-render clears the class.
- [ ] `[browser]` Given the month label button focused (`focusin`) then blurred
      (`focusout`), the same column/row gets `.app-month-hover` and then loses
      it; hovering/clicking a non-clickable header does not add the class.
- [ ] `[e2e]` Given scenario `mobile-layout` (extended), at 1280×800 hovering a
      month column cell computes the `--buu-surface-hover` background on the
      whole month column, and at 390×844 hovering a stacked month row computes
      that background on the whole row; no console/page errors (covered by the
      extended `mobile-layout` e2e scenario).

### Tag doughnut colours

- [ ] `[unit]` Given `tagLegend.buildLegend` with tag rows whose colors are
      `#f26422`, `#9aa1ac`, two tags sharing `#112233`, and a legacy `null`
      color, then each tag slice has `color` equal to that exact tag color
      (null falls back to `#9aa1ac`), duplicate tags remain two slices with
      the shared exact color, the `Others` slice has `role: 'other'`, and the
      `Untagged` slice has `role: 'untagged'` (covered by
      `tests/tag-legend.test.js` or `tests/browser` unit test).
- [ ] `[browser]` Given a yearly report with tags colored `#f26422` (`#f26422`
      appears twice on two tags), `#9aa1ac`, `#16181d`, `#d1d5db`, and
      `#112233`, when the By tag doughnut renders in light theme, then
      `doughnut.data.datasets[0].backgroundColor` for every tag slice equals
      the corresponding tag's exact stored color (including both duplicate
      `#f26422` slices), and the matching `#tag-legend` dot's inline
      background-color equals that same color (covered by
      `tests/browser/reports.ui.test.js`).
- [ ] `[browser]` Given the same report, when the theme toggles to dark, then
      every tag slice keeps its exact stored color while the synthetic
      `Others` slice switches to `DARK_PALETTE.other` (`#4b5260`) and
      `Untagged` switches to `DARK_PALETTE.untagged` (`#98a2b3`), and the
      chart updates in place without recreating the instance.
- [ ] `[browser]` Given a monthly report (`#/reports/<year>/03`) with multiple
      tags including duplicates and palette-matching colors, when the By tag
      doughnut renders (Expenses and Income series), then the same exact-color
      rule holds for each series.
- [ ] `[browser]` Existing `account-settings.ui.test.js` dark/light theme
      doughnut expectations for an untagged-only report still pass
      (`#9aa1ac` light → `#98a2b3` dark).

### Browser acceptance tests

- **Happy-dom harness (`tests/browser/env.js`):** update the bootstrap `Modal`
  double so `show()` appends a `.modal-backdrop` element to `document.body`
  and adds `modal-open` to `document.body.classList`, while `hide()` removes
  that backdrop and the class (and still fires `hidden.bs.modal`). Add an env
  helper to simulate browser Back against happy-dom's history (`env.back()`):
  call `window.history.back()` (or dispatch `PopStateEvent` + history traversal
  if happy-dom requires it) so tests exercise the same `popstate` path as a
  real browser, and reset `history` on env teardown.
- **New suite `tests/browser/modal-history.ui.test.js`:** cover the modal back,
  close-by-button sentinel cleanup, double-back, static-backdrop refusal,
  route-change cleanup, and no-backdrop/body-class invariants. Use real app
  flows: `#/tags` New tag modal for dismissible, existing recovery-kit/idle
  setup for static (or the idle warning helper from `idle.ui.test.js`), and a
  route change for cleanup.
- **Existing suites:** add month-cell click and hover/focus highlight tests to
  `reports.ui.test.js` (desktop whole column) and `mobile.ui.test.js` (stacked
  whole row + swap), and tag-color tests to `reports.ui.test.js`; add a unit
  test for `util/tag-legend.js` slice colors if no suitable
  `tests/tag-legend.test.js` exists.
- **Existing e2e scenario `mobile-layout`:** extend it to assert the computed
  `--buu-surface-hover` background on a hovered month column at 1280×800 and a
  hovered stacked month row at 390×844.
- **New e2e scenario `tests/e2e/scenarios/mobile-modal-back.e2e.js` (id
  `mobile-modal-back`):** real browser at 390×844, seeded signed-in demo state,
  two route history entries; cover the `[e2e]` criteria above; use
  `page.goBack()` and DOM assertions (`#tag-form` not visible, hash unchanged,
  `document.querySelectorAll('.modal-backdrop').length === 0`,
  `document.body.classList.contains('modal-open') === false`); no external
  requests; artifacts `ctx.screenshot('modal-back-closed')` if useful.

### Manual checklist

- [ ] `[browser-manual]` On a real Android/iOS phone, opening a modal and
      pressing the system/gesture Back closes it cleanly without a black
      overlay; closing via Cancel then Back returns to the previous page.
- [ ] `[browser-manual]` Month cells/rows show a pointer cursor on desktop and
      feel tappable on phone; no accidental navigation when tapping the table
      header.

## Task breakdown

1. **Modal history helper:** add
   `src/client/js/components/modal-history.js` (sentinel push, popstate,
   hidden handler, static-backdrop refusal, hashchange cleanup).
2. **Integrate modal helper:** require and call `attach` in
   `components/modal-focus.js#show` before `modal.show()`, and in
   `components/idle.js` before its direct `modal.show()`.
3. **Month click + hover wiring:** add `data-month` to `month-rows.hbs` `td`
   cells; make `views/reports.js#wireMonths` a single idempotent delegated
   handler over `[data-month]` / `tr[data-month-row]` for click (existing
   `go(month)` logic, label-button keyboard preserved, single navigation),
   `mouseover`/`mouseout` and `focusin`/`focusout` (`.app-month-hover` on the
   whole month column in the transposed table and the whole row in the stacked
   table, cleared on leave/re-render); add pointer cursor and
   `--buu-surface-hover` highlight CSS in `app.css`.
4. **Tag doughnut colours:** update `util/tag-legend.js` slices/legend colors
   with `role` on synthetic slices; update `components/chart.js#doughnutData`
   slices branch to use exact tag colors and palette roles only when `role` is
   set; keep `applyPaletteToLive` behavior.
5. **Harness + tests:** extend happy-dom Modal double and add `env.back()`;
   add `tests/browser/modal-history.ui.test.js`; add month-click, month
   hover/focus highlight and tag-color tests to
   `reports.ui.test.js`/`mobile.ui.test.js`; add `util/tag-legend.js` unit
   test; add e2e scenario `mobile-modal-back` and extend `mobile-layout` for
   real browser hover backgrounds.
6. **Docs:** update `AGENTS.md` (modal Back convention, clickable month cells,
   exact tag slice colors) and `docs/requirements/018-ux-refinements.md`
   amendment note if not already covering the exact colour rule; add
   `CHANGELOG.md` entry only when the user asks for a release (per `032`).
7. **Verification:** run targeted `bun test` files, full `bun test`, and
   `bun run e2e -- --only=mobile-modal-back`; report results.

## Open questions

- None blocking. Decisions taken here: Back handling applies at all widths
  (not only mobile) because it is the same history contract; static-backdrop
  modals refuse Back rather than being dismissed; clicking empty months still
  opens the (empty) monthly report, matching the existing month label.
