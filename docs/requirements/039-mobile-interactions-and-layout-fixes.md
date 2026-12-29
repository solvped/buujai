# 039 — Mobile interactions, breakpoints and layout fixes

> Status: ready
> Owner: javascript-architect
> Depends on: `036-mobile-and-small-screens.md`,
> `038-mobile-layout-refinements.md`, `006-ui-refresh.md`,
> `020-modal-autofocus.md` (no change), `032-versioning-and-whats-new.md`.
> Revises: `036`/`038` (sidebar collapse breakpoint, phone/narrow row menus,
> hold-to-open rows, popup clipping, hover vs selected, rules/redaction compact
> labels and switch, phone month labels), `AGENTS.md`, `docs/style-guide.md`.

## Summary & motivation

Follow-up feedback on the 038 mobile layout:

- Holding the left mouse button on a row at lower widths or long-pressing a row
  on a phone currently shows the browser context menu (or does nothing). It
  must open the **row's own action popup** (the "⋯" menu: Edit / Edit tags /
  Delete, or Move up / Move down / Edit / Delete etc.) instead of the browser's
  context menu. On phones the "⋯" button can then be visually hidden.
- The popup is partially clipped when opened near the bottom of a stacked list
  (`[Image 1]`: the "Move up" item is cut off).
- Row hover highlights only the cell content/throws the row off; the whole row/
  card should be highlighted, in a **neutral lighter colour** distinct from the
  selected-row accent highlight.
- Around 766px wide the inline icon buttons overlap card text; the switch to
  the "⋯" popup currently happens only at ≤ 575.98px.
- At 1200px (and 926px) the expanded 248px sidebar leaves too little table
  width; rows wrap awkwardly and buttons overlap. The sidebar should collapse
  to the 64px icon rail sooner (below 1280px) with icon-only row buttons.
- Tagging-rule and redaction-rule compact cards lack clear labels (`contains`,
  `costco`, `regex`, `***` are ambiguous) and the Enabled switch is confusing
  in card layout; show explicit labels and hide the switch in stacked cards
  (state shown as text; no replacement control).
- The phone Months rows need shorter month labels (`Jan`…`Dec`) so larger
  amounts (`$2,111.32`) do not squeeze the table.

## Goals

- **Hold / long-press opens the row action popup** at stacked-card widths
  (`≤ 767.98px`), for touch and left mouse; 500 ms hold, 10px move tolerance;
  native `contextmenu` is suppressed on stacked rows; a hold never triggers
  row selection or the follow-up click.
- **"⋯" visibility:** visible toggle at `576–767.98px` (fixes the 766px
  overlap by moving the popup menu pattern to `≤ 767.98px`); on phones
  (`≤ 575.98px`) the toggle is visually hidden by default but remains
  keyboard-focusable and becomes visible on `:focus-visible`.
- **Popup clipping fixed:** stacked-table wrappers no longer clip dropdowns
  (`app-stack-responsive` with `overflow: visible` at `≤ 767.98px`); the popup
  is always fully visible in the viewport.
- **Hover vs selected:** hover highlights the full row/card with neutral
  `--buu-surface-hover`; selected keeps `--buu-accent-soft` + accent border;
  selected wins over hover; no inner-content-only hover highlight.
- **New breakpoint 1280px:** `≥ 1280px` full 248px sidebar + table + text row
  buttons; `768–1279.98px` 64px rail + table + icon-only row buttons;
  `576–767.98px` 64px rail + compact cards + "⋯" popup + hold; `≤ 575.98px`
  bottom bar + compact cards + hold/long-press (hidden ⋯). No table/button
  overlap at 766, 926 or 1200px.
- **Rules/redaction labels:** compact cards show `Tag:`, `Match:`, `Pattern:`,
  `Enabled: Yes/No`, and `Replacement:` labels; the Enabled switch is hidden
  on stacked cards and replaced by the text state only (no toggle action on
  stacked cards, per user decision).
- **Phone month rows:** month button text is the short name (`Jan`…`Dec`);
  `aria-label` keeps `View January 2026 transactions`; numbers get
  `font-variant-numeric: tabular-nums` and fit at 320px.
- Version `0.6.0` + `CHANGELOG.md` entry (`032`).

## Non-goals

- No new API, record/schema change, dependency or build step.
- No change to reports math, import, tagging rules logic or auth.
- No replacement Enable/Disable control in stacked rule cards (user chose
  "hide switch in cards, no replacement").
- No long-press on table rows at `≥ 768px` (inline buttons are visible there).
- No custom floating context menu at the pointer position; the popup is the
  existing `.app-row-menu-list` anchored to the row's (possibly hidden) toggle.
- No change to the import preview/header-candidate tables (still scrollable).

## User stories & flows

### Hold / long-press a row (`≤ 767.98px`)

1. On a phone or narrow stacked card, press and hold a row for ~500ms (touch
   long-press or left mouse button). The row's action popup opens (same items
   as the "⋯" menu, same `data-action`s, disabled states and order).
2. Moving the pointer more than 10px, or releasing before 500ms, cancels the
   hold (normal tap/click behaviour).
3. Pressing on an interactive child (`button`, `a`, `input`, `label`,
   `select`, `textarea`, `.app-row-menu`, `[data-bs-toggle]`) never starts a
   hold.
4. The browser's native context menu does not appear on stacked rows
   (`contextmenu` is prevented at `≤ 767.98px`); at `≥ 768px` the native
   context menu is unchanged.
5. After a hold opens the popup, the following `click`/pointer release does
   **not** toggle transaction selection (and does not run any row action).
6. Opening a row popup closes any other open row popup.

### Phone hidden "⋯"

1. At `≤ 575.98px` `.app-row-menu-toggle` is visually hidden (accessible
   sr-only pattern: still in DOM and tab order, `aria-label`/`title` intact).
2. Tabbing to it reveals it via `:focus-visible` (44×44 box, normal styling);
   Enter/Space opens the popup through the normal Bootstrap dropdown wiring.
3. At `576–767.98px` the toggle is always visible (44×44, top-right of card)
   and opens the popup; this replaces the 038 inline icon-button group that
   overlapped content at ~766px.

### Popup clipping (`[Image 1]`)

1. Every `.table-responsive` wrapping an `app-stack-table` carries
   `app-stack-responsive`.
2. At `≤ 767.98px` `.app-stack-responsive { overflow: visible; }` (no horizontal
   scroll is needed for card layout), so the absolutely positioned popup is
   not clipped by the wrapper. `.app-card` has no overflow clipping.
3. Opening a popup near the bottom/right flips/clamps via Popper so the whole
   menu box stays inside the viewport.

### Hover and selection

- Table rows (`≥ 768px`): hovering highlights the whole row with
  `--buu-surface-hover` (cells) — unchanged base hover, kept neutral and
  distinct from `--buu-accent-soft`.
- Stacked cards (`≤ 767.98px`): hovering highlights the whole card
  (`tr` background `--buu-surface-hover`, subtle border); selected card keeps
  `--buu-accent-soft` background + accent border, and stays selected on hover
  (hover does not override selection). Empty `td[colspan]` rows never
  highlight.

### Responsive breakpoints

| Tier | Width | Shell | Tables | Row actions |
| ---- | ----- | ----- | ------ | ----------- |
| phone | `≤ 575.98px` | fixed bottom icon-only tab bar | compact stacked cards | hold/long-press opens popup; ⋯ visually hidden (focus reveal) |
| narrow | `576–767.98px` | 64px icon rail | compact stacked cards | visible ⋯ toggle opens popup; hold/long-press also opens |
| compact | `768–1279.98px` | 64px icon rail | normal tables | inline icon-only buttons (44px); no popup |
| desktop | `≥ 1280px` | 248px sidebar | normal tables | inline text buttons |

### Rules/redaction compact cards

Tagging rule card (`≤ 767.98px`):

```
Tag: [costco]                 ⋯
Match: contains     Enabled: Yes
Pattern: costco
```

Redaction rule card (`≤ 767.98px`):

```
Match: regex /i               ⋯
Pattern: \d+
Replacement: ***
```

- Labels are muted uppercase (`content: attr(data-label) ": "` on the cells).
- The Enabled switch (`input[type=checkbox]` / `.form-check`) is hidden on
  stacked cards; a `.app-cell-state` span shows `Yes` / `No` instead. Desktop
  keeps the switch and hides the state span. No enable/disable action exists in
  the popup (per user decision).
- Descriptions above work for rules and redaction rules with their existing
  `data-action` sets (`Move up`, `Move down`, `Edit`, `Delete`).

### Phone Months rows

- `partials/month-rows.hbs` button text becomes `{{this.shortLabel}}`
  (`Jan`…`Dec`); `aria-label` stays `{{this.ariaLabel}}` (full month).
- Numeric cells use `font-variant-numeric: tabular-nums`; month cell
  `white-space: nowrap`; existing 4-column layout (Month, Expenses, Income,
  Net) unchanged. Desktop transposed table unchanged (already short labels).

## Domain model

No entity/field change. Client-side additions:

| Where | Field / export | Type | Notes |
| ----- | -------------- | ---- | ----- |
| `views/rules.js` rules model | `enabledLabel` | string | `'Yes'` / `'No'` used by `.app-cell-state` in compact cards |
| `views/reports.js` month-rows template | `shortLabel` | string | Already present; now used as the mobile button text |
| `components/row-actions.js` | `HOLD_MS`, `wire(root)` | — | `wire` now also binds hold-to-open and contextmenu suppression. No renderer/API change |
| `views/rules.js`, `views/privacy.js` | — | — | Add `app-cell-state` template support (rules only) |

## API contract

No change.

## CSV import

No change.

## Tagging rule engine

No logic change. Compact labels/switch state are presentation-only. Desktop
switch keeps its existing `data-action="toggle"` behavior.

## Reporting

Only the phone month-row labels change to short month names (`shortLabel`).
Figures, click-through, in-place swap and empty-year behaviour are unchanged.

## UI spec

### CSS changes (`src/client/css/app.css`)

1. **Breakpoint remap**
   - Move the rail rules from `@media (max-width: 767.98px)` to
     `@media (max-width: 1279.98px)`: `.app-sidebar-host` 64px flex basis /
     width / padding / scrollbar, `.app-brand` centered, `.app-brand-name,
     .app-nav-label { display: none }`, `.app-nav-link` 44×44 centered. Keep
     the phone `@media (max-width: 575.98px)` bottom-bar overrides after it
     (they win at phone width). `.app-brand { display: none }` at phone stays.
   - Keep layout rules that only apply to narrow/phone (`≤ 767.98px`):
     `.app-shell` padding/gap 8px, sticky `.app-topbar`, `.app-page-title`
     1.2rem, `.app-user-email` hidden, `.app-card` padding, `.app-content` gap,
     `.table-responsive` max-width/overflow.
   - Replace the icon-only row-button media
     `@media (max-width: 991.98px) and (min-width: 576px)` with
     `@media (min-width: 768px) and (max-width: 1279.98px)` (same rules:
     44px icon buttons, `.app-row-menu-toggle` hidden, `.app-action-icon`
     shown, `.app-action-label` visually hidden). Desktop text buttons are the
     base (`≥ 1280px`).
2. **Popup range + toggle visibility**
   - Move the popup styles (currently in `@media (max-width: 575.98px)`) into
     `@media (max-width: 767.98px)`: `.app-row-menu-toggle` visible 44×44;
     `.app-row-menu .app-row-menu-list` hidden/absolute popup/`.show` block;
     vertical popup `.btn-group`; borderless menu items; `.app-action-icon`
     visible; `.app-action-label` static visible.
   - Remove the old base static/transparent override inside that range
     (already overridden by popup rules; keep base for `≥ 768px`).
   - Inside `@media (max-width: 575.98px)` hide the toggle visually:
     ```css
     .app-row-menu-toggle {
       position: absolute;
       width: 1px;
       height: 1px;
       margin: -1px;
       padding: 0;
       overflow: hidden;
       clip: rect(0 0 0 0);
       white-space: nowrap;
       border: 0;
     }
     .app-row-menu-toggle:focus-visible {
       position: static;
       width: 44px;
       height: 44px;
       margin: 0;
       overflow: visible;
       clip: auto;
       white-space: normal;
     }
     ```
     Ensure the toggle still has `display: inline-flex` (override the sr-only
     layout only while keeping the accessible box zero-size via clip; or use
     `position:absolute;width:1px;height:1px` as above with
     `display:inline-flex` kept). It must remain reachable by keyboard and
     programmatic `.click()`.
3. **Stack wrapper `app-stack-responsive`**
   - Templates: add `app-stack-responsive` to the
     `<div class="table-responsive">` wrapping `table.app-stack-table` in
     `transactions-list.hbs`, `partials/transactions-table.hbs`,
     `tags-list.hbs`, `rules-list.hbs`, `privacy.hbs`, and both `settings.hbs`
     tables (`#sessions-table`, `#passkeys-table`).
   - At `≤ 767.98px`: `.app-stack-responsive { overflow: visible; }`.
4. **Hover vs selected**
   - Base (all widths) keep `.table-hover > tbody > tr:hover > *` using
     `--buu-surface-hover`; selected row cells keep
     `.app-stack-table tbody tr.app-row-selected > td { background-color:
     var(--buu-accent-soft) !important; }` (later/higher specificity wins over
     hover).
   - Stacked cards: replace the transparent hover rule with card-level hover:
     ```css
     .app-stack-table.table-hover > tbody > tr:hover {
       background-color: var(--buu-surface-hover);
     }
     .app-stack-table.table-hover > tbody > tr:hover > td {
       background-color: transparent !important;
     }
     .app-stack-table tbody tr.app-row-selected,
     .app-stack-table tbody tr.app-row-selected:hover {
       border-color: var(--buu-accent);
       background-color: var(--buu-accent-soft);
     }
     .app-stack-table tbody tr.app-row-selected > td {
       background-color: transparent !important;
     }
     .app-stack-table tbody tr:has(> td[colspan]):hover {
       background-color: transparent;
     }
     ```
     (Keep the desktop selected cell rule outside the media block; the
     card-mode selected rule uses the card background so the whole card is
     highlighted. Hover neutral vs selected accent are different tokens.)
   - Add `.app-selectable-table` cursor rule unchanged.
5. **Rules/redaction compact cards**
   - Add labels via `::before { content: attr(data-label) ": "; color:
     var(--buu-muted); font-size: 0.7rem; font-weight: 700; text-transform:
     uppercase; letter-spacing: 0.04em; margin-right: 0.25rem; }` on:
     `tr[data-rule-id] .app-cell-tag`, `.app-cell-match`, `.app-cell-pattern`,
     `.app-cell-enabled`; `tr[data-redaction-rule-id] .app-cell-match`,
     `.app-cell-pattern`, `.app-cell-replacement` (replace the 038 `"→ "`
     prefix on replacement with the `Replacement:` label).
   - Rules grid (`≤ 767.98px`):
     ```css
     .app-stack-table tbody tr[data-rule-id] {
       grid-template-columns: minmax(0, 1fr) auto 44px;
       grid-template-areas:
         "tag tag actions"
         "match enabled actions"
         "pattern pattern actions";
     }
     .app-stack-table tbody tr[data-rule-id] .app-cell-tag { grid-area: tag; }
     .app-stack-table tbody tr[data-rule-id] .app-cell-match { grid-area: match; }
     .app-stack-table tbody tr[data-rule-id] .app-cell-pattern { grid-area: pattern; color: var(--buu-muted); font-size: 0.78rem; }
     .app-stack-table tbody tr[data-rule-id] .app-cell-enabled { grid-area: enabled; }
     .app-stack-table tbody tr[data-rule-id] .app-cell-enabled .form-check { display: none; }
     .app-stack-table tbody tr[data-rule-id] .app-cell-enabled .app-cell-state { display: inline; }
     ```
   - Redaction grid:
     ```css
     .app-stack-table tbody tr[data-redaction-rule-id] {
       grid-template-columns: minmax(0, 1fr) 44px;
       grid-template-areas:
         "match actions"
         "pattern actions"
         "replacement actions";
     }
     .app-stack-table tbody tr[data-redaction-rule-id] .app-cell-match { grid-area: match; }
     .app-stack-table tbody tr[data-redaction-rule-id] .app-cell-pattern { grid-area: pattern; }
     .app-stack-table tbody tr[data-redaction-rule-id] .app-cell-replacement { grid-area: replacement; color: var(--buu-muted); font-size: 0.8rem; }
     ```
   - Base: `.app-cell-state { display: none; }`.
   - Remove the old `.app-cell-enabled .form-check { display:flex; ... min-width 44px; ... }` narrow rule (switch hidden in cards); desktop switch unchanged.
6. **Months short labels**
   - `partials/month-rows.hbs`: button text `{{this.shortLabel}}`; `aria-label`
     stays full. CSS: `.app-month-rows-table th[scope="row"] { white-space: nowrap; overflow-wrap: normal; }` (remove `overflow-wrap:anywhere` for month cell), numeric cells
     `font-variant-numeric: tabular-nums;`.
7. No new tokens; reuse `--buu-surface-hover`, `--buu-accent-soft`, `--buu-accent`,
   `--buu-border`, `--buu-muted`.

### Templates & JS

- `src/client/js/components/row-actions.js`:
  - Add `viewport` dependency (`../util/viewport`), export `HOLD_MS = 500`.
  - Keep `close(menu)` and the click-close behavior.
  - Add `open(menu)`: close any other `.app-row-menu-list.show` menu via
    `close`, then `bootstrap.Dropdown.getOrCreateInstance(toggle).show()` with a
    fallback (`list.classList.add('show')`, `aria-expanded="true"`) when
    Bootstrap is absent.
  - `wire(root)` (idempotent via `data-row-actions-wired="1"`) also binds:
    - `pointerdown` on `root`: only when `viewport.isNarrow()`, primary button
      (mouse button 0) or touch/pen pointer; find `tr[data-transaction-id]`,
      `tr[data-tag-id]`, `tr[data-rule-id]`, `tr[data-redaction-rule-id]`,
      `tr[data-passkey-id]`, `tr[data-session-id]` (any row containing
      `.app-row-menu`); ignore interactive targets (`button, a, input, label,
      select, textarea, .app-row-menu, [data-bs-toggle]`); record start X/Y;
      start a 500ms timer.
    - `pointermove`: cancel the timer if movement exceeds 10px.
    - `pointerup`/`pointercancel`/`pointerleave`: cancel the pending timer.
    - Timer fire: open that row's menu, mark a hold-opened guard (e.g.
      `holdGuardUntil = Date.now() + 700` and/or a row flag), and suppress the
      next click via a capture-phase click listener on `root`
      (`event.stopPropagation()`, `event.preventDefault()` once).
    - `contextmenu` on `root` (capture): when `viewport.isNarrow()` and the
      target is inside a stack row with an `.app-row-menu`, call
      `event.preventDefault()`.
  - At `≥ 768px` `viewport.isNarrow()` is false: no hold, no contextmenu
    suppression.
  - Views already call `rowActions.wire(el)` (`transactions.js`,
    `transaction-actions.js`, `tags.js`, `rules.js`, `privacy.js`,
    `settings.js`); no new wiring needed beyond keeping 038 calls.
- `src/client/js/views/rules.js`: add `enabledLabel: rule.enabled ? 'Yes' : 'No'`
  to the rules view model.
- `templates/rules-list.hbs`: inside the Enabled cell add
  `<span class="app-cell-state">{{this.enabledLabel}}</span>` after the
  existing `.form-check` switch (keep the input and `data-action="toggle"`).
- `templates/partials/month-rows.hbs`: use `{{this.shortLabel}}`.
- Add `app-stack-responsive` to stack-table wrappers (see CSS §3).

## Edge cases

- **Hold then release**: no action, no selection, no native context menu.
- **Hold on a disabled item**: popup opens normally showing disabled items.
- **Move/finger-drift > 10px**: hold cancels; a click/tap still selects in
  transactions.
- **Hold during scroll (touch)**: `pointercancel`/movement cancels the timer.
- **Hold on interactive children** (checkbox, row action button, link): no
  row hold; their normal behavior runs.
- **Two rows**: holding another row closes the previous row's popup first.
- **Phone keyboard**: hidden toggle remains tabbable; `:focus-visible` reveals
  it; Enter opens the popup.
- **Breakpoint crossing while open**: at ≥ 768px the popup closes/inline
  buttons appear; at ≤ 767.98px popup mode; at ≤ 575.98px toggle visually
  hidden; months table swap unchanged.
- **320px phone**: short month labels + tabular numbers fit; 4-column month
  rows no horizontal scroll.
- **Long rule tag/pattern**: wraps within card (`overflow-wrap: anywhere`,
  `min-width: 0`); labels remain on their line.
- **Switch hidden on stacked cards**: DOM input remains (state/test hooks);
  keyboard users on stacked widths cannot toggle rule enabled state (user
  decision; desktop/table tiers keep the switch).
- **Empty rows** never highlight and have no menu/popup.
- **Hover on selected row**: stays accent selected, not neutral hover.
- **Dark/light tokens**: all colors from `--buu-*`; no hardcoded colors.

## Acceptance criteria

### Static / unit

- [ ] `[unit]` Given `app.css`, then the `@media (max-width: 1279.98px)` block
      contains the 64px rail rules (`.app-sidebar-host` flex-basis/width
      `var(--buu-rail-width)`, brand/nav-label hidden, 44px nav links), the
      `768–1279.98px` media block contains icon-only row buttons with 44px
      targets, and the desktop (`≥ 1280px`) base keeps text row buttons.
- [ ] `[unit]` Given `app.css`, then the popup menu rules
      (`position: absolute`, `.show { display:block }`, vertical borderless
      items, static visible labels) are inside `@media (max-width: 767.98px)`;
      the `≤ 575.98px` block visually hides `.app-row-menu-toggle` (clip/1px)
      while keeping `display: inline-flex` and a `:focus-visible` reveal with
      44px size.
- [ ] `[unit]` Given `app.css`, then `.app-stack-responsive { overflow: visible; }`
      exists inside `≤ 767.98px`, and every stack-table wrapper template
      carries `app-stack-responsive` (7 wrappers: transactions list, monthly
      transactions partial, tags, rules, redaction, sessions, passkeys).
- [ ] `[unit]` Given `app.css`, then stacked-card hover uses
      `--buu-surface-hover` on `tr:hover` (not on inner cells), selected card
      uses `--buu-accent-soft` + accent border and wins over hover,
      `tr:has(> td[colspan]):hover` is transparent, and desktop selected cells
      use `--buu-accent-soft`.
- [ ] `[unit]` Given `app.css`, then rules/redaction compact grids use
      `attr(data-label) ": "` labels on Tag/Match/Pattern/Enabled/Match/Pattern/
      Replacement cells, `.app-cell-state { display: none; }` base and inline
      in stacked cards, and `.app-cell-enabled .form-check { display: none; }`
      in stacked cards (no old 44px switch rule).
- [ ] `[unit]` Given `partials/month-rows.hbs`, then the month button text is
      `{{this.shortLabel}}` with `aria-label="{{this.ariaLabel}}"`; the CSS has
      `white-space: nowrap` on the month cell and tabular numbers on the
      numeric cells.
- [ ] `[unit]` Given `components/row-actions.js`, then it depends on
      `../util/viewport`, exports `HOLD_MS = 500`, binds pointerdown/move/up/
      cancel, contextmenu prevention only when `viewport.isNarrow()`, opens
      via `bootstrap.Dropdown.getOrCreateInstance(toggle).show()`, closes other
      open menus first, and suppresses the first click after a hold.
- [ ] `[unit]` Given `views/rules.js` and `rules-list.hbs`, then the rules
      view model has `enabledLabel` (`Yes`/`No`) and the Enabled cell contains
      `.app-cell-state` after the existing switch input/`data-action="toggle"`.
- [ ] `[unit]` Given the templates, then no `.app-row-menu-toggle` changed
      its `data-action`s/ids/labels/icons; all previous 036/038 assertions on
      action labels and modal classes still pass (updated only where the new
      layout intentionally changed: popup range, toggle visibility, hover,
      labels, short months).

### Browser (`tests/browser/`)

- [ ] `[browser]` Given a width-390 env (`#/transactions`, width ≤ 767.98) and
      a row, when dispatching `pointerdown` on the row title and waiting
      `HOLD_MS + 60ms`, then the row's `.app-row-menu-list` gains `.show`,
      toggle `aria-expanded="true"`, other open row menus close, and a
      following `click` does not check the checkbox / select the row /
      update `#bulk-delete-button`.
- [ ] `[browser]` Given the same env, when dispatching `pointerdown` then
      `pointermove` > 10px (or `pointerup` before 500ms), then no menu opens
      and a normal click still toggles transaction selection.
- [ ] `[browser]` Given a width-390 env, when dispatching `pointerdown` on a
      row button/checkbox/menu toggle, then no hold timer opens the menu
      (their normal behavior applies).
- [ ] `[browser]` Given a width-390 env, then `contextmenu` on a stacked row
      is `preventDefault()`ed; at width 1024 `contextmenu` is not prevented
      and a 500ms pointer hold does not open any row menu.
- [ ] `[browser]` Given a width-1024 env (`#/transactions`, `#/rules`), then
      holding the pointer on a row does not open a popup; inline text/icon
      buttons remain present with unchanged labels.
- [ ] `[browser]` Given rules and redaction views at width 390, then
      `#rules-table tr[data-rule-id]` contains `.app-cell-state` text `Yes` /
      `No` and the hidden switch input is still in DOM; redaction rows keep
      their `data-action`s; the row menu opens with the same actions.
- [ ] `[browser]` Given `#/reports/2026` at width 390, then month-rows
      `button.app-month-link` texts are `Jan`…`Dec` while `aria-label` still
      reads `View January 2026 transactions` (etc.); desktop
      `table.app-month-table` unchanged.
- [ ] `[browser]` Given the shell at widths 390, 576, 767, 768, 1024, 1279,
      1280 (happy-dom CSS not loaded; static assertions cover CSS tiers), the
      DOM structure/ids/routes stay unchanged; `util/viewport` still uses
      `matchMedia`.
- [ ] `[e2e]` Given scenario `mobile-layout` at 390×844: holding the left
      mouse button on a transactions row for 600ms opens the popup
      (`.app-row-menu-list.show` with computed `position: absolute`, all items
      visible and inside the viewport, card height unchanged); the checkbox
      is not selected by the hold; the toggle is visually hidden by default
      (rect width/height ≤ 2px or clip) and reveals on keyboard focus.
- [ ] `[e2e]` Given scenario `mobile-layout` at 390×844 on `#/rules`: opening
      the second rule's popup displays the complete menu (bottom edge inside
      the viewport; not clipped by the table wrapper/card) and the card shows
      `Tag:`, `Match:`, `Pattern:`, `Enabled: Yes/No` labels with no visible
      switch; redaction rows show `Match:`, `Pattern:`, `Replacement:`.
- [ ] `[e2e]` Given scenario `mobile-layout` at 390×844: stacked-row hover (via
      `page.hover` on a transaction row) sets the card background to
      `--buu-surface-hover`, while a selected row stays `--buu-accent-soft`
      with accent border (different computed colors); empty-state rows do not
      highlight.
- [ ] `[e2e]` Given scenario `mobile-layout`: at 766×800 there is no overlap
      between action controls and card text (bounding boxes disjoint), the
      ⋯ toggle is visible 44×44 and opens the popup, and hold also opens it;
      at 768×900 and 1200×800 the sidebar is the 64px rail, tables have a
      visible header, row buttons are icon-only with no overlap of cell text/
      buttons (assert bounding boxes), and `documentElement.scrollWidth <=
      innerWidth`; at 1279×800 still the rail; at 1280×800 full 248px sidebar
      with text row buttons.
- [ ] `[e2e]` Given scenario `mobile-layout` at 390×844 on `#/reports/2026`:
      month rows show short labels `Jan`…`Dec` and large amounts
      (`$2,111.32`) fit with no horizontal overflow; existing toolbar width/
      chart height/fullscreen modal/toast checks still pass.
- [ ] `[browser-manual]` Real phone: long-press does not show the browser
      text-selection/context menu; safe-area/keyboard behaviour unchanged.

### Browser acceptance tests

- Update `tests/mobileLayout.test.js` static checks for the new breakpoints
  (`1279.98px` rail, `768–1279.98px` icon-only buttons, popup ≤ 767.98px,
  phone hidden toggle), `app-stack-responsive`, hover/selected CSS, rules/
  redaction labels + switch hiding, month short labels and row-actions hold
  contract.
- Update `tests/browser/mobile.ui.test.js`: hold/long-press tests (use
  `HOLD_MS` + `sleep`), contextmenu prevention, interactive-target ignore,
  hold suppression of selection click, no-hold at ≥ 768px, rules
  `enabledLabel`/labels DOM, short month labels.
- Update `tests/e2e/scenarios/mobile-layout.e2e.js` for the `[e2e]`
  criteria (hold via mouse down/wait/mouse up, popup clipping, hover computed
  colors, rules/redaction labels, 766/768/1200/1279/1280 tier checks,
  no-overlap bounding-box checks, short month labels).
- Keep all other tests passing; version-coupled updates for `0.6.0` (`032`).
- Update `AGENTS.md` mobile bullet + `docs/style-guide.md` responsive/row
  action/hover/labels sections; add amendments to `036` and `038`.

## Task breakdown

1. **Docs & release**
   - Write this spec; amend `036`/`038` (`## Amendments (039)`), update
     `AGENTS.md`, `docs/style-guide.md`; bump `package.json` to `0.6.0` and add
     the `CHANGELOG.md` entry.
2. **CSS breakpoints & popup**
   - Move rail rules to `≤ 1279.98px`; icon-only row buttons for
     `768–1279.98px`; move popup rules to `≤ 767.98px`; phone hidden-toggle +
     focus reveal; add `app-stack-responsive` templates/CSS; fix hover/
     selected rules.
3. **Rules/redaction labels & months**
   - Rules/redaction compact labels, hidden switch + `.app-cell-state`;
     `views/rules.js` `enabledLabel`; `partials/month-rows.hbs` short labels
     and CSS.
4. **Hold-to-open**
   - Extend `components/row-actions.js` (pointer hold, contextmenu
     prevention, open/close, click suppression) using `util/viewport`;
     confirm views already call `rowActions.wire`.
5. **Tests**
   - Update `tests/mobileLayout.test.js`,
     `tests/browser/mobile.ui.test.js`,
     `tests/e2e/scenarios/mobile-layout.e2e.js`, any affected
     release/version/screenshot tests (`0.6.0`).
   - Run `bun test` (known readme LFS baseline may fail), full
     `bun run e2e` (Firefox; all non-Chromium pass), optionally
     `bun run shot -- --route='#/rules' --viewport=390x844` and a 1200 route
     for a visual check.

## Open questions

- None. User decisions: hide ⋯ only on phones (≤ 575.98px; narrow stacked cards
  keep ⋯); hide the Enabled switch in stacked cards with no replacement
  (state shown as text); collapse sidebar to 64px rail + icon-only row buttons
  below 1280px; neutral hover vs accent selected; long-press/hold opens the
  row action popup (not the browser context menu).
