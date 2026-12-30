# 039 — Mobile interactions, breakpoints and layout fixes

> Status: implemented
> Owner: javascript-architect
> Depends on: `036-mobile-and-small-screens.md`,
> `038-mobile-layout-refinements.md`, `006-ui-refresh.md`,
> `020-modal-autofocus.md` (modal-focus footer exception), `032-versioning-and-whats-new.md`.
> Revises: `036`/`038` (sidebar collapse breakpoint, phone/narrow row menus,
> hold-to-open rows, popup clipping, hover vs selected, rules/redaction compact
> labels and switch, phone month labels, session details modal for the full
> user agent), `020` (modal-focus footer `[data-autofocus]` button exception),
> `AGENTS.md`, `docs/style-guide.md`.
> Also covers: **Session details modal** (`#session-details-modal`) opened from
> the session's browser-name button in `#sessions-table` (see
> §Session details modal). This part ships in `0.7.0`; the layout/interaction
> changes ship in `0.6.0`/`0.8.0`/`0.8.1`.
> Amended by: `042-mobile-bottom-nav-viewport.md` — phone-tier scroll model
> revises the `036` phone shell: the document is locked and `.app-main` is the
> scroll container (bottom clearance moves from `.app-shell` padding to
> `.app-main` padding); the fixed bottom bar stays stable on mobile browsers
> with dynamic toolbars.
> Amended by: `045-login-passkey-and-account-ui-refinements.md` — the topbar
> account trigger is avatar-only; `.app-user-email` rules are removed.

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
  to the 64px icon rail sooner (below 1500px) with icon-only row buttons, and
  at 1000px and below the list tables should use stacked cards.
- Tagging-rule and redaction-rule compact cards lack clear labels (`contains`,
  `costco`, `regex`, `***` are ambiguous) and the Enabled switch is confusing
  in card layout; show explicit labels and hide the switch in stacked cards
  (state shown as text; no replacement control).
- The phone Months rows need shorter month labels (`Jan`…`Dec`) so larger
  amounts (`$2,111.32`) do not squeeze the table.
- After `038` the Devices & sessions table shows only a friendly browser label
  (`Chrome on Android`), with the raw user agent left to a tooltip (unusable on
  touch) and the revoke/forget modals. The user wants a clear way to see the
  full user agent and session information on desktop and touch, with room for
  future details such as an IP address.

## Goals

- **Hold / long-press opens the row action popup** at stacked-card widths
  (`≤ 1000px`), for touch and left mouse; 500 ms hold, 10px move tolerance;
  native `contextmenu` is suppressed on stacked rows; a hold never triggers
  row selection or the follow-up click.
- **"⋯" visibility:** visible toggle at `576–1000px` (fixes the 766px
  overlap by moving the popup menu pattern to `≤ 1000px`); on phones
  (`≤ 575.98px`) the toggle is visually hidden by default but remains
  keyboard-focusable and becomes visible on `:focus-visible`.
- **Popup clipping fixed:** stacked-table wrappers no longer clip dropdowns
  (`app-stack-responsive` with `overflow: visible` at `≤ 1000px`); the popup
  is always fully visible in the viewport.
- **Hover vs selected:** hover highlights the full row/card with neutral
  `--buu-surface-hover`; selected keeps `--buu-accent-soft` + accent border;
  selected wins over hover; no inner-content-only hover highlight (stacked-card
  cells reset `box-shadow` so Bootstrap's `--bs-table-bg-state` does not paint
  a highlight behind the text labels/amount/date).
- **Breakpoints 1500px / 1000px:** `≥ 1500px` full 248px sidebar + table + text
  row buttons; `1001–1499.98px` 64px rail + table + icon-only row buttons;
  `576–1000px` 64px rail + compact cards + "⋯" popup + hold; `≤ 575.98px`
  bottom bar + compact cards + hold/long-press (hidden ⋯). No table/button
  overlap at 766, 926 or 1200px.
- **Refinement round 2:** phone stacked cards drop the empty actions grid
  column so transaction amounts align to the card's right edge; stacked-card
  hover highlights only the card (`tr` background) with no cell box-shadow/
  text-label highlight; popup menu item hover/focus uses a clearly visible
  accent background; the Enabled status cell is completely hidden in stacked
  rule cards; monthly-overview transaction rows use the identical card spacing
  as the Transactions page (override `table-sm` cell padding in stacked mode).
- **Hold-open hides the phone "⋯" fix (`0.8.1`):** on a refreshed page at
  phone width, Bootstrap's `Dropdown.show()` focuses the hidden toggle and
  `:focus-visible` reveals the "⋯" while the hold-open popup is visible. When
  the popup is opened from hold/long-press, blur the toggle so it stays
  visually hidden in its sr-only state; keyboard/click opening via the toggle
  still keeps focus and reveals it. The "⋯" must stay hidden on a refreshed
  page exactly as after route navigation.
- **Rules/redaction labels:** compact cards show `Tag:`, `Match:`, `Pattern:`,
  and `Replacement:` labels; the **entire Enabled cell** (switch and status)
  is not visible on stacked cards (no toggle/status and no replacement action,
  per user decision).
- **Phone month rows:** month button text is the short name (`Jan`…`Dec`);
  `aria-label` keeps `View January 2026 transactions`; numbers get
  `font-variant-numeric: tabular-nums` and fit at 320px.
- **Session details modal:** the session's browser name in `#sessions-table` is
  a `<button>` (`data-action="session-details"`) that opens
  `#session-details-modal` (friendly label, full raw user agent, signed in,
  last active, current-browser badge); its body has `extraRows` for future
  details (e.g. IP address) with no IP capture now.
- Versions `0.6.0` (layout/interaction changes), `0.7.0` (session details
  modal), `0.8.0` (refinement round 2) and `0.8.1` (hold-open hides the phone
  toggle fix) each with a `CHANGELOG.md` entry (`032`).

## Non-goals

- No new API, record/schema change, dependency or build step.
- No change to reports math, import, tagging rules logic or auth.
- No replacement Enable/Disable control in stacked rule cards (user chose
  "hide switch in cards, no replacement").
- No long-press on table rows at `≥ 1001px` (inline buttons are visible there).
- No custom floating context menu at the pointer position; the popup is the
  existing `.app-row-menu-list` anchored to the row's (possibly hidden) toggle.
- No change to the import preview/header-candidate tables (still scrollable).
- No server-side IP capture, new migration, session field or API change
  (Session details modal `extraRows` is structured for a future IP row).
- No change to passkeys (`#passkeys-table`) or trusted devices
  (`#trusted-devices-card`), or to the revoke/forget confirm modals.

## User stories & flows

### Hold / long-press a row (`≤ 1000px`)

1. On a phone or narrow stacked card, press and hold a row for ~500ms (touch
   long-press or left mouse button). The row's action popup opens (same items
   as the "⋯" menu, same `data-action`s, disabled states and order).
2. Moving the pointer more than 10px, or releasing before 500ms, cancels the
   hold (normal tap/click behaviour).
3. Pressing on an interactive child (`button`, `a`, `input`, `label`,
   `select`, `textarea`, `.app-row-menu`, `[data-bs-toggle]`) never starts a
   hold.
4. The browser's native context menu does not appear on stacked rows
   (`contextmenu` is prevented at `≤ 1000px`); at `≥ 1001px` the native
   context menu is unchanged.
5. After a hold opens the popup, the following `click`/pointer release does
   **not** toggle transaction selection (and does not run any row action).
6. Opening a row popup closes any other open row popup.

### Phone hidden "⋯"

1. At `≤ 575.98px` `.app-row-menu-toggle` is visually hidden (accessible
   sr-only pattern: still in DOM and tab order, `aria-label`/`title` intact).
2. Tabbing to it reveals it via `:focus-visible` (44×44 box, normal styling);
   Enter/Space opens the popup through the normal Bootstrap dropdown wiring.
3. At `576–1000px` the toggle is always visible (44×44, top-right of card)
   and opens the popup; this replaces the 038 inline icon-button group that
   overlapped content at ~766px.

### Popup clipping (`[Image 1]`)

1. Every `.table-responsive` wrapping an `app-stack-table` carries
   `app-stack-responsive`.
2. At `≤ 1000px` `.app-stack-responsive { overflow: visible; }` (no horizontal
   scroll is needed for card layout), so the absolutely positioned popup is
   not clipped by the wrapper. `.app-card` has no overflow clipping.
3. Opening a popup near the bottom/right flips/clamps via Popper so the whole
   menu box stays inside the viewport.

### Hover and selection

- Table rows (`≥ 1001px`): hovering highlights the whole row with
  `--buu-surface-hover` (cells) — unchanged base hover, kept neutral and
  distinct from `--buu-accent-soft`.
- Stacked cards (`≤ 1000px`): hovering highlights the whole card
  (`tr` background `--buu-surface-hover`, subtle border); selected card keeps
  `--buu-accent-soft` background + accent border, and stays selected on hover
  (hover does not override selection). Empty `td[colspan]` rows never
  highlight.

### Responsive breakpoints

| Tier | Width | Shell | Tables | Row actions |
| ---- | ----- | ----- | ------ | ----------- |
| phone | `≤ 575.98px` | fixed bottom icon-only tab bar | compact stacked cards | hold/long-press opens popup; ⋯ visually hidden (focus reveal) |
| narrow | `576–1000px` | 64px icon rail | compact stacked cards | visible ⋯ toggle opens popup; hold/long-press also opens |
| compact | `1001–1499.98px` | 64px icon rail | normal tables | inline icon-only buttons (44px); no popup |
| desktop | `≥ 1500px` | 248px sidebar | normal tables | inline text buttons |

### Rules/redaction compact cards

Tagging rule card (`≤ 1000px`):

```
Tag: [costco]                 ⋯
Match: contains
Pattern: costco
```

Redaction rule card (`≤ 1000px`):

```
Match: regex /i               ⋯
Pattern: \d+
Replacement: ***
```

- Labels are muted uppercase (`content: attr(data-label) ": "` on the cells).
- The **entire Enabled cell** (`td.app-cell-enabled`, switch + state) is
  hidden in stacked cards (`display: none`); no `Enabled` label/status text is
  rendered there and no enable/disable action exists in the popup (user
  decision). Desktop keeps the switch cell unchanged.
- Descriptions above work for rules and redaction rules with their existing
  `data-action` sets (`Move up`, `Move down`, `Edit`, `Delete`).

### Phone Months rows

- `partials/month-rows.hbs` button text becomes `{{this.shortLabel}}`
  (`Jan`…`Dec`); `aria-label` stays `{{this.ariaLabel}}` (full month).
- Numeric cells use `font-variant-numeric: tabular-nums`; month cell
  `white-space: nowrap`; existing 4-column layout (Month, Expenses, Income,
  Net) unchanged. Desktop transposed table unchanged (already short labels).

### Session details modal

- As a desktop user, clicking the browser name (`Chrome on Linux`) in Devices &
  sessions shows the full user-agent string and session timestamps in a
  readable modal; as a phone user, tapping it opens the same modal full-screen/
  scrollable and the user agent can be selected/copied.
- The current browser's session is marked with the `This browser` badge in the
  modal; the extra rows array is ready for a future `{ label: 'IP address',
  value }` row without template changes.

1. Settings loads sessions; each session row's browser cell renders:
   ```hbs
   <td class="app-cell-session-browser" data-label="Browser">
     <button type="button" class="app-session-details-trigger app-session-agent"
             data-action="session-details" data-session-id="{{this.id}}"
             data-session-user-agent title="{{this.userAgent}}"
             aria-label="Session details: {{this.browserLabel}}">{{this.browserLabel}}</button>
     {{#if this.current}}
       <span id="current-session-badge" class="badge rounded-pill app-session-badge">This browser</span>
     {{/if}}
   </td>
   ```
2. Clicking the button calls `openSessionDetailsModal(target)` where `target`
   is the current `state.sessions` item (`findSession(id)`), rendering
   `session-details-modal.hbs` through `showModal(...)` in `#settings-modals`.
3. The modal shows the browser label, full user agent, timestamps and badge;
   Close (footer `#session-details-close` or header `.btn-close`) hides and
   removes it.
4. The existing Sign out / Forget device row actions and confirm modals are
   unchanged.

## Domain model

No entity/field change. Client-side additions:

| Where | Field / export | Type | Notes |
| ----- | -------------- | ---- | ----- |
| `views/rules.js` rules model | — | — | Unchanged (Enabled cell hidden in stacked cards via CSS only) |
| `views/reports.js` month-rows template | `shortLabel` | string | Already present; now used as the mobile button text |
| `components/row-actions.js` | `HOLD_MS`, `wire(root)` | — | `wire` now also binds hold-to-open and contextmenu suppression. No renderer/API change |
| `views/privacy.js` | — | — | Unchanged (labels via existing `data-label` CSS) |
| Session details view model (`views/settings.js`) | `browserLabel` | string | From `util/browser-label.js#browserLabel(userAgent)` |
| Session details view model | `userAgent` | string | Raw user agent (`item.userAgent || 'Unknown browser'`) |
| Session details view model | `createdAtDisplay` / `lastSeenAtDisplay` | string | Existing formatted timestamps |
| Session details view model | `current` | boolean | Current browser session |
| Session details view model | `extraRows` | `Array<{label: string, value: string}>` | Currently `[]`; future metadata rows (e.g. `IP address`) appended here; falsy/empty values skipped |

## API contract

No change. `api.sessions.list()` already returns `id`, `current`, `userAgent`,
`createdAt`, `lastSeenAt` for the caller's sessions.

### Future extension (not implemented now)

If IP capture is added later, the server may include an `ipAddress` (or
similar) field on each session list item (with a schema migration and
trusted-proxy handling per `021`). `views/settings.js` then pushes
`{ label: 'IP address', value: item.ipAddress }` onto `extraRows`; the modal
template already renders `extraRows`. Privacy/security docs (`033` etc.) must
be updated with that future change; this spec captures and stores nothing.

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
   - Move the rail rules from `@media (max-width: 1000px)` to
     `@media (max-width: 1499.98px)`: `.app-sidebar-host` 64px flex basis /
     width / padding / scrollbar, `.app-brand` centered, `.app-brand-name,
     .app-nav-label { display: none }`, `.app-nav-link` 44×44 centered. Keep
     the phone `@media (max-width: 575.98px)` bottom-bar overrides after it
     (they win at phone width). `.app-brand { display: none }` at phone stays.
   - Keep layout rules that only apply to narrow/phone (`≤ 1000px`):
     `.app-shell` padding/gap 8px, sticky `.app-topbar`, `.app-page-title`
     1.2rem, `.app-user-email` hidden, `.app-card` padding, `.app-content` gap,
     `.table-responsive` max-width/overflow.
   - Replace the icon-only row-button media
     `@media (max-width: 991.98px) and (min-width: 576px)` with
     `@media (min-width: 1001px) and (max-width: 1499.98px)` (same rules:
     44px icon buttons, `.app-row-menu-toggle` hidden, `.app-action-icon`
     shown, `.app-action-label` visually hidden). Desktop text buttons are the
     base (`≥ 1500px`).
2. **Popup range + toggle visibility**
   - Move the popup styles (currently in `@media (max-width: 575.98px)`) into
     `@media (max-width: 1000px)`: `.app-row-menu-toggle` visible 44×44;
     `.app-row-menu .app-row-menu-list` hidden/absolute popup/`.show` block;
     vertical popup `.btn-group`; borderless menu items; `.app-action-icon`
     visible; `.app-action-label` static visible.
   - Remove the old base static/transparent override inside that range
     (already overridden by popup rules; keep base for `≥ 1001px`).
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
   - At `≤ 1000px`: `.app-stack-responsive { overflow: visible; }`.
4. **Hover vs selected**
   - Base (all widths) keep `.table-hover > tbody > tr:hover > *` using
     `--buu-surface-hover`; selected row cells keep
     `.app-stack-table tbody tr.app-row-selected > td { background-color:
     var(--buu-accent-soft) !important; }` (later/higher specificity wins over
     hover).
   - Stacked cards: highlight **only the card** (`tr` background), never the
     cells: Bootstrap's `.table > :not(caption) > * > *` paints an inset
     box-shadow using `--bs-table-bg-state`, which `.table-hover ... :hover > *`
     sets to `--buu-surface-hover`; in stacked mode the cell box-shadow must be
     `none` so text labels/amount/date get no dark highlight box. The card
     highlight stays neutral (`--buu-surface-hover`), selected stays accent.
     ```css
     .app-stack-table.table-hover > tbody > tr:hover {
       background-color: var(--buu-surface-hover);
     }
     .app-stack-table.table-hover > tbody > tr:hover > td {
       background-color: transparent !important;
     }
     .app-stack-table tbody td,
     .app-stack-table tbody tr:hover > td {
       box-shadow: none !important;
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
     `tr[data-rule-id] .app-cell-tag`, `.app-cell-match`, `.app-cell-pattern`;
     `tr[data-redaction-rule-id] .app-cell-match`, `.app-cell-pattern`,
     `.app-cell-replacement` (replace the 038 `"→ "` prefix on replacement
     with the `Replacement:` label). Do **not** label the Enabled cell.
   - Rules grid (`≤ 1000px`): the Enabled cell is hidden (`display: none`) and
     removed from the grid:
     ```css
     .app-stack-table tbody tr[data-rule-id] {
       grid-template-columns: minmax(0, 1fr) 44px;
       grid-template-areas:
         "tag actions"
         "match actions"
         "pattern actions";
     }
     .app-stack-table tbody tr[data-rule-id] .app-cell-tag { grid-area: tag; }
     .app-stack-table tbody tr[data-rule-id] .app-cell-match { grid-area: match; }
     .app-stack-table tbody tr[data-rule-id] .app-cell-pattern { grid-area: pattern; color: var(--buu-muted); font-size: 0.78rem; }
     .app-stack-table tbody tr[data-rule-id] .app-cell-enabled { display: none; }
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
   - Remove the old `.app-cell-enabled .form-check` narrow rule and the
     `.app-cell-state` span/field added in round 1 (the cell is fully hidden;
     desktop switch unchanged in the desktop table).
6. **Months short labels**
   - `partials/month-rows.hbs`: button text `{{this.shortLabel}}`; `aria-label`
     stays full. CSS: `.app-month-rows-table th[scope="row"] { white-space: nowrap; overflow-wrap: normal; }` (remove `overflow-wrap:anywhere` for month cell), numeric cells
     `font-variant-numeric: tabular-nums;`.
7. No new tokens; reuse `--buu-surface-hover`, `--buu-accent-soft`, `--buu-accent`,
   `--buu-border`, `--buu-muted`.

8. **Refinement round 2 (same spec)**
   - **Phone amount alignment / no empty actions column:** at `≤ 575.98px`
     `.app-col-actions` is positioned absolutely at the card's top-right
     (`tr { position: relative; }`, `.app-col-actions { position: absolute;
     top: 0.5rem; right: 0.5rem; }`) and each stacked row grid drops its
     actions column/area:
     ```css
     @media (max-width: 575.98px) {
       .app-stack-table tbody tr { position: relative; }
       .app-stack-table tbody td.app-col-actions {
         position: absolute;
         top: 0.5rem;
         right: 0.5rem;
         width: auto;
       }
       .app-stack-table tbody tr[data-transaction-id] {
         grid-template-columns: minmax(0, 1fr) auto;
         grid-template-areas:
           "title amount"
           "date date"
           "tags tags";
       }
       .app-stack-table tbody tr[data-tag-id] {
         grid-template-columns: auto minmax(0, 1fr);
         grid-template-areas:
           "color name"
           "color sub";
       }
       .app-stack-table tbody tr[data-rule-id] {
         grid-template-columns: minmax(0, 1fr);
         grid-template-areas:
           "tag"
           "match"
           "pattern";
       }
       .app-stack-table tbody tr[data-redaction-rule-id] {
         grid-template-columns: minmax(0, 1fr);
         grid-template-areas:
           "match"
           "pattern"
           "replacement";
       }
       .app-stack-table tbody tr[data-session-id] {
         grid-template-columns: minmax(0, 1fr);
         grid-template-areas:
           "browser"
           "signed"
           "active";
       }
       .app-stack-table tbody tr[data-passkey-id] {
         grid-template-columns: minmax(0, 1fr);
         grid-template-areas:
           "name"
           "added"
           "used";
       }
       .app-stack-table tbody tr[data-transaction-id] .app-cell-amount {
         justify-self: end;
         text-align: right;
       }
     }
     ```
     The hidden toggle stays sr-only inside the absolutely-positioned actions
     cell (`top/right` of card); `:focus-visible` reveal stays 44px. Transaction
     amounts now align flush with the card's right padding edge; same for the
     monthly overview table (`partials/transactions-table.hbs`).
   - **No cell highlight in stacked cards:** add the `box-shadow: none
     !important` rule from §4 (stops Bootstrap's `--bs-table-bg-state` inset
     box-shadow from painting a dark rectangle behind each td's content; the
     card `tr` background hover remains).
   - **Popup menu hover visibility:** in the `≤ 1000px` popup block make
     hovered/focused menu items clearly highlighted (above `.btn-group > .btn`
     transparency):
     ```css
     .app-row-menu-list .btn-group > .btn:hover,
     .app-row-menu-list .btn-group > .btn:focus-visible {
       background-color: var(--buu-accent-soft);
       color: var(--buu-accent-strong);
     }
     .app-row-menu-list .btn-group > .btn-outline-danger:hover,
     .app-row-menu-list .btn-group > .btn-outline-danger:focus-visible {
       background-color: var(--buu-danger-soft);
       color: var(--buu-danger);
     }
     .app-row-menu-list .btn-group > .btn:active {
       background-color: var(--buu-accent-soft-2);
     }
     ```
     (Works after opening via hold/long-press with a mouse at mobile widths;
     `:hover` must show a clearly visible background difference from the menu
     surface in light and dark themes.)
   - **Overview transactions identical to Transactions page:** the monthly
     table carries `table-sm`, whose `.table.table-sm > :not(caption) > * > *`
     padding rule outranks `.app-stack-table tbody td { padding: 0 }` and adds
     per-cell padding (the large gaps on the overview). Inside `≤ 1000px` add:
     ```css
     .app-stack-table.table-sm > tbody > tr > td {
       padding: 0;
     }
     ```
     (Specificity beats `.table.table-sm > :not(caption) > * > *`; all cells on
     `/reports/YYYY/MM` transaction rows then match the Transactions page card
     spacing/padding/typography, including the phone grid.)

### Templates & JS

- `src/client/js/components/row-actions.js`:
  - Add `viewport` dependency (`../util/viewport`), export `HOLD_MS = 500`.
  - Keep `close(menu)` and the click-close behavior.
  - Add `open(menu, opts)`: close any other `.app-row-menu-list.show` menu via
    `close`, then `bootstrap.Dropdown.getOrCreateInstance(toggle).show()` with a
    fallback (`list.classList.add('show')`, `aria-expanded="true"`) when
    Bootstrap is absent. When `opts && opts.fromHold` (hold/long-press open),
    blur the toggle after showing (and again on next tick after Bootstrap's
    focus step) if it has focus, so the sr-only phone toggle never becomes
    visible through `:focus-visible` because of the programmatic open; keep
    `aria-expanded="true"`. Normal toggle click/keyboard open (`fromHold`
    falsy) keeps focus on the toggle.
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
    - Timer fire: open that row's menu with `{ fromHold: true }` (see above),
      mark a hold-opened guard (e.g. `holdGuardUntil = Date.now() + 700`
      and/or a row flag), and suppress the next click via a capture-phase
      click listener on `root` (`event.stopPropagation()`,
      `event.preventDefault()` once).
    - `contextmenu` on `root` (capture): when `viewport.isNarrow()` and the
      target is inside a stack row with an `.app-row-menu`, call
      `event.preventDefault()`.
  - At `≥ 1001px` `viewport.isNarrow()` is false: no hold, no contextmenu
    suppression.
  - Views already call `rowActions.wire(el)` (`transactions.js`,
    `transaction-actions.js`, `tags.js`, `rules.js`, `privacy.js`,
    `settings.js`); no new wiring needed beyond keeping 038 calls.
- `views/rules.js` / `templates/rules-list.hbs`: no model/template change for
  the Enabled cell; keep the existing `.form-check` switch and
  `data-action="toggle"` input unchanged (CSS hides the whole
  `td.app-cell-enabled` cell in stacked cards).
- `templates/partials/month-rows.hbs`: use `{{this.shortLabel}}`.
- Add `app-stack-responsive` to stack-table wrappers (see CSS §3).

### Session details modal

- `templates/settings.hbs`: session browser cell becomes the details button
  from §Session details modal (keep `#current-session-badge` after it).
- New `templates/session-details-modal.hbs`:

```hbs
<div class="modal fade" id="session-details-modal" tabindex="-1">
  <div class="modal-dialog modal-dialog-centered modal-dialog-scrollable modal-fullscreen-sm-down">
    <div class="modal-content">
      <div class="modal-header">
        <h5 class="modal-title">Session details</h5>
        <button type="button" class="btn-close" data-bs-dismiss="modal" aria-label="Close"></button>
      </div>
      <div class="modal-body">
        <dl class="app-details-list" id="session-details-list">
          <div class="app-details-row">
            <dt>Browser</dt>
            <dd>
              <span class="app-details-browser" id="session-details-browser">{{this.browserLabel}}</span>
              {{#if this.current}}
                <span id="session-details-current" class="badge rounded-pill app-session-badge">This browser</span>
              {{/if}}
            </dd>
          </div>
          <div class="app-details-row">
            <dt>User agent</dt>
            <dd><code id="session-details-user-agent" class="app-details-code">{{this.userAgent}}</code></dd>
          </div>
          <div class="app-details-row">
            <dt>Signed in</dt>
            <dd id="session-details-created">{{this.createdAtDisplay}}</dd>
          </div>
          <div class="app-details-row">
            <dt>Last active</dt>
            <dd id="session-details-last-seen">{{this.lastSeenAtDisplay}}</dd>
          </div>
          {{#each extraRows}}
            <div class="app-details-row app-details-row--extra">
              <dt>{{this.label}}</dt>
              <dd>{{this.value}}</dd>
            </div>
          {{/each}}
        </dl>
      </div>
      <div class="modal-footer">
        <button type="button" class="btn btn-outline-secondary" id="session-details-close" data-bs-dismiss="modal" data-autofocus>Close</button>
      </div>
    </div>
  </div>
</div>
```

- `src/client/js/views/settings.js`:
  - Add `'hbs!templates/session-details-modal'` dependency
    (`sessionDetailsTpl`).
  - Add `openSessionDetailsModal(target)` using `showModal(...)`:
    ```js
    showModal(
      sessionDetailsTpl,
      {
        browserLabel: browserLabelUtil.browserLabel(target.userAgent || 'Unknown browser'),
        userAgent: target.userAgent || 'Unknown browser',
        createdAtDisplay: format.formatDateTime(target.createdAt),
        lastSeenAtDisplay: format.formatDateTime(target.lastSeenAt),
        current: !!target.current,
        extraRows: [], // future: push { label: 'IP address', value: ... } when provided
      },
      function (modalEl, modal) {
        var closeBtn = modalEl.querySelector('#session-details-close');
        if (closeBtn) closeBtn.addEventListener('click', function () { modal.hide(); });
        var x = modalEl.querySelector('.btn-close');
        if (x) x.addEventListener('click', function () { modal.hide(); });
      }
    );
    ```
  - In `wire()`, inside the existing `tr[data-session-id]` loop bind the
    `[data-action="session-details"]` button to `openSessionDetailsModal(target)`;
    ignore when `target` is missing. Do not add it to `rowActions.wire`
    selectors (`.app-row-menu` only).
  - Modal opens from already-loaded data: no API call, loading state, error box
    or busy state; `showModal` appends it to `#settings-modals` and removes it
    on `hidden.bs.modal`. Snapshot is taken at click time.
- CSS (`src/client/css/app.css`):
  ```css
  .app-session-details-trigger {
    appearance: none;
    background: none;
    border: 0;
    padding: 0;
    margin: 0;
    font: inherit;
    color: inherit;
    text-align: left;
    cursor: pointer;
    text-decoration: underline;
    text-decoration-style: dotted;
    text-decoration-color: var(--buu-muted);
    text-underline-offset: 3px;
  }
  .app-session-details-trigger:hover,
  .app-session-details-trigger:focus-visible {
    color: var(--buu-accent-strong);
    text-decoration-color: var(--buu-accent-strong);
  }
  .app-session-details-trigger:focus-visible {
    outline: 2px solid var(--buu-accent);
    outline-offset: 2px;
  }
  .app-details-list {
    margin: 0;
    display: flex;
    flex-direction: column;
    gap: 0.75rem;
  }
  .app-details-row {
    display: grid;
    grid-template-columns: minmax(7rem, 9rem) minmax(0, 1fr);
    gap: 0.75rem;
    align-items: start;
  }
  .app-details-row dt {
    color: var(--buu-muted);
    font-size: 0.72rem;
    font-weight: 700;
    letter-spacing: 0.04em;
    text-transform: uppercase;
    padding-top: 0.15rem;
  }
  .app-details-row dd {
    margin: 0;
    min-width: 0;
    overflow-wrap: anywhere;
  }
  .app-details-code {
    display: block;
    padding: 0.5rem 0.6rem;
    border-radius: var(--buu-radius-field);
    background-color: var(--buu-surface-subtle);
    border: 1px solid var(--buu-border);
    font-size: 0.78rem;
    line-height: 1.35;
    white-space: pre-wrap;
    overflow-wrap: anywhere;
    word-break: break-word;
  }
  #session-details-current {
    display: inline-block;
    margin-left: 0.4rem;
  }
  @media (max-width: 575.98px) {
    .app-details-row {
      grid-template-columns: 1fr;
      gap: 0.1rem;
    }
  }
  ```
  Use only `--buu-*` tokens; dark theme follows tokens.
- Focus: `[data-autofocus]` on `#session-details-close` makes
  `components/modal-focus.js` focus Close when the modal opens. Amend `020`:
  an explicitly `[data-autofocus]` `<button>` inside `.modal-footer` is allowed;
  other footer elements remain unusable (`020` footer-input test still passes).
- The row popup/hold ignores `button` targets, so tapping/clicking the
  browser-name button never opens the row menu. The `data-session-user-agent`
  text stays the friendly label and `title` stays the raw user agent.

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
- **Breakpoint crossing while open**: at ≥ 1001px the popup closes/inline
  buttons appear; at ≤ 1000px popup mode; at ≤ 575.98px toggle visually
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
- **Session details unknown/empty user agent:** friendly label and raw field
  fall back to `Unknown browser`.
- **Session details long user agent:** wraps in `.app-details-code`; modal body
  scrolls (`modal-dialog-scrollable`, full-screen on phones) without page
  overflow.
- **Session details current row:** `#session-details-current` shows
  `This browser`; non-current rows omit it.
- **Session details extra rows:** empty `extraRows` renders no extra markup;
  falsy future values skipped when building `extraRows`.
- **Session details close paths:** footer Close, header X and `modal.hide()`
  remove the modal; no leaked listeners.
- **Sessions refreshed/removed while modal open:** modal keeps the snapshot
  taken at click time; closing is independent.

## Acceptance criteria

### Static / unit

- [ ] `[unit]` Given `app.css`, then the `@media (max-width: 1499.98px)` block
      contains the 64px rail rules (`.app-sidebar-host` flex-basis/width
      `var(--buu-rail-width)`, brand/nav-label hidden, 44px nav links), the
      `1001–1499.98px` media block contains icon-only row buttons with 44px
      targets, and the desktop (`≥ 1500px`) base keeps text row buttons.
- [ ] `[unit]` Given `app.css`, then the popup menu rules
      (`position: absolute`, `.show { display:block }`, vertical borderless
      items, static visible labels) are inside `@media (max-width: 1000px)`;
      the `≤ 575.98px` block visually hides `.app-row-menu-toggle` (clip/1px)
      while keeping `display: inline-flex` and a `:focus-visible` reveal with
      44px size.
- [ ] `[unit]` Given `app.css`, then `.app-stack-responsive { overflow: visible; }`
      exists inside `≤ 1000px`, and every stack-table wrapper template
      carries `app-stack-responsive` (7 wrappers: transactions list, monthly
      transactions partial, tags, rules, redaction, sessions, passkeys).
- [ ] `[unit]` Given `app.css`, then stacked-card hover uses
      `--buu-surface-hover` on `tr:hover` (not on inner cells), selected card
      uses `--buu-accent-soft` + accent border and wins over hover,
      `tr:has(> td[colspan]):hover` is transparent, desktop selected cells use
      `--buu-accent-soft`, and stacked cells reset `box-shadow: none !important`
      in both normal and hover states (no cell/text-label highlight from
      `--bs-table-bg-state`).
- [ ] `[unit]` Given `app.css`, then rules/redaction compact grids use
      `attr(data-label) ": "` labels on Tag/Match/Pattern and redaction
      Match/Pattern/Replacement cells, `tr[data-rule-id] .app-cell-enabled`
      is `display: none` for the whole cell (no Enabled label/state markup),
      and there is no `.app-cell-state` template span or `enabledLabel` view
      field.
- [ ] `[unit]` Given `app.css`, then at `≤ 575.98px` `.app-col-actions` is
      absolutely positioned at the card top-right and the transaction grid is
      `"title amount" / "date date" / "tags tags"` (no actions column), with
      `app-cell-amount` right-aligned; each table's phone grid drops the
      actions area; the hidden toggle remains inside the positioned cell.
- [ ] `[unit]` Given `app.css`, then the `≤ 1000px` popup block has strong
      hover/focus styles for `.app-row-menu-list .btn-group > .btn:hover`
      (`--buu-accent-soft` background, `--buu-accent-strong` color) and
      destructive hover (`--buu-danger-soft`), and
      `.app-stack-table.table-sm > tbody > tr > td { padding: 0; }` exists so
      monthly overview transaction rows match the Transactions page spacing.
- [ ] `[unit]` Given `partials/month-rows.hbs`, then the month button text is
      `{{this.shortLabel}}` with `aria-label="{{this.ariaLabel}}"`; the CSS has
      `white-space: nowrap` on the month cell and tabular numbers on the
      numeric cells.
- [ ] `[unit]` Given `components/row-actions.js`, then it depends on
      `../util/viewport`, exports `HOLD_MS = 500`, binds pointerdown/move/up/
      cancel, contextmenu prevention only when `viewport.isNarrow()`, opens
      via `bootstrap.Dropdown.getOrCreateInstance(toggle).show()`, closes other
      open menus first, and suppresses the first click after a hold.
- [ ] `[unit]` Given `views/rules.js` and `rules-list.hbs`, then they have no
      `enabledLabel`/`.app-cell-state` additions and the Enabled cell still
      holds the existing switch input with `data-action="toggle"` (desktop
      unchanged).
- [ ] `[unit]` Given the templates, then no `.app-row-menu-toggle` changed
      its `data-action`s/ids/labels/icons; all previous 036/038 assertions on
      action labels and modal classes still pass (updated only where the new
      layout intentionally changed: popup range, toggle visibility, hover,
      labels, short months).

### Browser (`tests/browser/`)

- [ ] `[browser]` Given a width-390 env (`#/transactions`, width ≤ 1000) and
      a row, when dispatching `pointerdown` on the row title and waiting
      `HOLD_MS + 60ms`, then the row's `.app-row-menu-list` gains `.show`,
      toggle `aria-expanded="true"`, other open row menus close, and a
      following `click` does not check the checkbox / select the row /
      update `#bulk-delete-button`.
- [ ] `[browser]` Given the same hold-open, then the hidden
      `.app-row-menu-toggle` is not left focused (`document.activeElement !==
      toggle`, no `:focus-visible` reveal) after `rowActions.open(menu, { fromHold: true })`
      or the hold timer fires; a normal toggle click/keyboard open keeps focus
      on the toggle. Static unit check: `open` accepts `{ fromHold }` and
      blurs the toggle (including a deferred blur) only for hold opens.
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
      `#rules-table tr[data-rule-id]` has no `.app-cell-state` span/text (the
      Enabled cell is CSS-hidden) and the hidden switch input is still in DOM;
      redaction rows keep their `data-action`s; the row menu opens with the
      same actions.
- [ ] `[browser]` Given the monthly overview transaction table
      (`partials/transactions-table.hbs`) and the Transactions page at width
      390, then both tables carry the same cell classes
      (`app-cell-title/amount/date/tags`), and the CSS padding override for
      `.app-stack-table.table-sm` exists so card spacing matches (identical
      computed padding/gaps in e2e).
- [ ] `[browser]` Given a phone env, then the transaction card's
      `td.app-col-actions` is absolutely positioned and `tr[data-transaction-id]`
      does not reserve an actions column, so the amount aligns right (static
      CSS assertions + e2e geometry).
- [ ] `[browser]` Given `#/reports/2026` at width 390, then month-rows
      `button.app-month-link` texts are `Jan`…`Dec` while `aria-label` still
      reads `View January 2026 transactions` (etc.); desktop
      `table.app-month-table` unchanged.
- [ ] `[browser]` Given the shell at widths 390, 576, 1000, 1001, 1200, 1499,
      1500 (happy-dom CSS not loaded; static assertions cover CSS tiers), the
      DOM structure/ids/routes stay unchanged; `util/viewport` still uses
      `matchMedia`.
- [ ] `[e2e]` Given scenario `mobile-layout` at 390×844: holding the left
      mouse button on a transactions row for 600ms opens the popup
      (`.app-row-menu-list.show` with computed `position: absolute`, all items
      visible and inside the viewport, card height unchanged); the checkbox
      is not selected by the hold; the toggle is visually hidden by default
      (rect width/height ≤ 2px or clip) and reveals on keyboard focus.
- [ ] `[e2e]` Given scenario `mobile-layout` at 390×844: after a hard page
      reload on `#/tags` (or `#/transactions`), long-pressing a row opens the
      popup while the row's `.app-row-menu-toggle` stays visually hidden
      (computed clip/rect ≤ 2px, no `:focus-visible` reveal and no visible
      "⋯" button) during and after the popup closes; the same holds after
      navigating away and back (no toggle flash).
- [ ] `[e2e]` Given scenario `mobile-layout` at 390×844 on `#/rules`: opening
      the second rule's popup displays the complete menu (bottom edge inside
      the viewport; not clipped by the table wrapper/card) and the card shows
      `Tag:`, `Match:`, `Pattern:` labels with no Enabled label, no state text
      and no visible switch; redaction rows show `Match:`, `Pattern:`,
      `Replacement:`.
- [ ] `[e2e]` Given scenario `mobile-layout` at 390×844: hovering a
      transaction row computes the card `tr` background as `--buu-surface-hover`
      and **no** `td` has a visible `box-shadow`/cell background highlight
      (`getComputedStyle(td).boxShadow === 'none'`), while a selected row stays
      `--buu-accent-soft` with accent border (different computed colors);
      empty-state rows do not highlight.
- [ ] `[e2e]` Given scenario `mobile-layout` at 390×844: the transaction card's
      amount's right edge matches the card's right content edge (within 2px, no
      empty actions-column gap); the monthly overview (`#/reports/2026/03`)
      transaction row computed padding/gaps/cell font sizes match the
      Transactions page row, and the overview row card has no extra vertical
      spacing; hovering a popup menu item opened via hold at 390 shows a
      computed background different from the menu surface (accent-soft) and
      applies on mouse hover after release.
- [ ] `[e2e]` Given scenario `mobile-layout`: at 766×800 there is no overlap
      between action controls and card text (bounding boxes disjoint), the
      ⋯ toggle is visible 44×44 and opens the popup, and hold also opens it;
      at 1000×800 the layout is still stacked cards with the 64px rail; at
      1001×900 and 1200×800 the sidebar is the 64px rail, tables have a
      visible header, row buttons are icon-only with no overlap of cell text/
      buttons (assert bounding boxes), and `documentElement.scrollWidth <=
      innerWidth`; at 1499×800 still the rail; at 1500×800 full 248px sidebar
      with text row buttons.
- [ ] `[e2e]` Given scenario `mobile-layout` at 390×844 on `#/reports/2026`:
      month rows show short labels `Jan`…`Dec` and large amounts
      (`$2,111.32`) fit with no horizontal overflow; existing toolbar width/
      chart height/fullscreen modal/toast checks still pass.
- [ ] `[e2e]` Given scenario `mobile-layout` at 390×844 on `#/settings`:
      tapping the session browser name opens `#session-details-modal` as a
      full-screen scrollable dialog showing the full user agent (wrapping, no
      page-level horizontal overflow); Close closes it; at 1500×800 clicking
      the browser name in the table opens the centered modal with the raw user
      agent visible and no console/page errors.
- [ ] `[browser-manual]` Real phone: long-press does not show the browser
      text-selection/context menu; safe-area/keyboard behaviour unchanged.

### Static / unit — session details modal

- [ ] `[unit]` Given `templates/session-details-modal.hbs`, then it has
      `#session-details-modal`, `.modal-dialog.modal-dialog-centered.
      modal-dialog-scrollable.modal-fullscreen-sm-down`, title
      `Session details`, `#session-details-browser`,
      `#session-details-user-agent`, `#session-details-created`,
      `#session-details-last-seen`, conditional `#session-details-current`,
      `{{#each extraRows}}` rows, and footer `#session-details-close` with
      `data-autofocus`.
- [ ] `[unit]` Given `templates/settings.hbs`, then every session row's browser
      cell contains a `<button type="button"
      class="app-session-details-trigger app-session-agent"
      data-action="session-details" data-session-id="{{this.id}}"
      data-session-user-agent title="{{this.userAgent}}"`
      with `{{this.browserLabel}}` text and the existing
      `#current-session-badge` conditional.
- [ ] `[unit]` Given `views/settings.js`, then it imports
      `templates/session-details-modal`, wires `[data-action="session-details"]`
      in `wire()`, builds `extraRows: []` (with the future IP comment), uses
      `browserLabelUtil.browserLabel(...)`, shows via `showModal(...)`, and
      closes via `#session-details-close`/`.btn-close` calling `modal.hide()`.
- [ ] `[unit]` Given `app.css`, then `.app-session-details-trigger` resets
      button styling with dotted underline and accent `:hover`/`:focus-visible`
      ring; `.app-details-list`/`.app-details-row`/`.app-details-code` rules
      use `--buu-*` tokens and wrap long user agents (`overflow-wrap: anywhere`);
      the phone stack rule exists.
- [ ] `[unit]` Given `components/modal-focus.js`, then an explicitly
      `[data-autofocus]` `<button>` inside `.modal-footer` is usable, while
      other `.modal-footer` elements (e.g. `input[data-autofocus]`) remain
      unusable (`tests/modalFocus.test.js` passes).
- [ ] `[unit]` Given `package.json` and `CHANGELOG.md`, then versions `0.6.0`,
      `0.7.0`, `0.8.0` and `0.8.1` entries are valid (`032` changelog guard
      passes).
- [ ] `[unit]` Given tests that assert `[data-session-user-agent]`, then
      friendly text, raw `title`, and raw UA in the revoke/forget modals still
      hold.

### Browser — session details modal (`tests/browser/session-details.ui.test.js`)

- [ ] `[browser]` Given `#/settings` with sessions (width 1024 and 390), then
      each `tr[data-session-id]` has a `button[data-action="session-details"]`
      with `data-session-user-agent`, `title` raw UA, `aria-label="Session
      details: <friendly>"` and friendly label text; the current row also has
      `#current-session-badge`.
- [ ] `[browser]` Given a session row, when clicking the browser-name button,
      then `#session-details-modal` opens in `#settings-modals` with
      `#session-details-browser` text = friendly label,
      `#session-details-user-agent` text = raw UA,
      `#session-details-created`/`#session-details-last-seen` = the row's
      displayed timestamps, and `#session-details-current` present only for
      the current session; `#session-details-close` has `data-autofocus` and
      receives focus when the modal opens.
- [ ] `[browser]` Given the open session details modal, when clicking
      `#session-details-close` (or `.btn-close`), then the modal hides and is
      removed from `#settings-modals`; the `hidden.bs.modal` cleanup runs.
- [ ] `[browser]` Given a non-current session row, clicking its browser name
      shows the friendly label/raw UA/timestamps without
      `#session-details-current`; `extraRows` renders nothing when empty.
- [ ] `[browser]` Given the session row actions, then Sign out / Forget device
      buttons and confirm modals behave unchanged; clicking the browser-name
      button does not open the row action menu.
- [ ] `[browser]` Given a future `extraRows` value (test double), then
      label/value rows render in the modal; opening the modal makes no extra
      server request (`env.fetchLog` unchanged apart from the settings load).

### Browser acceptance tests

- Update `tests/mobileLayout.test.js` static checks for the new breakpoints
  (`1499.98px` rail, `1001–1499.98px` icon-only buttons, popup ≤ 1000px,
  phone hidden toggle), `app-stack-responsive`, hover/selected CSS, rules/
  redaction labels + switch hiding, month short labels and row-actions hold
  contract; add session-details template/CSS/wiring checks (or keep them in
  `tests/sessionDetails.test.js`).
- Update `tests/browser/mobile.ui.test.js`: hold/long-press tests (use
  `HOLD_MS` + `sleep`), contextmenu prevention, interactive-target ignore,
  hold suppression of selection click, no-hold at ≥ 1001px, rules labels DOM
  without Enabled state, short month labels, phone actions-column/amount
  assertions.
- `tests/browser/session-details.ui.test.js` for the session details modal
  criteria; keep existing settings tests passing (update selectors if they
  assumed a `<span>` for `[data-session-user-agent]`).
- Update `tests/e2e/scenarios/mobile-layout.e2e.js` for all `[e2e]` criteria
  (hold via mouse down/wait/mouse up, popup clipping, hover computed colors,
  rules/redaction labels, 766/1000/1001/1200/1499/1500 tier checks, no-overlap
  bounding-box checks, short month labels, session details open/close at 390
  and 1500, plus the round-2 criteria below).
- Keep all other tests passing; version-coupled updates for `0.6.0`, `0.7.0`
  and `0.8.0` (`032`).
- Update `AGENTS.md` mobile + settings/session bullets and `docs/style-guide.md`
  responsive/row action/hover/labels/settings sections; add amendments to
  `036`, `038` and `020`.

## Task breakdown

1. **Docs & release**
   - Write this spec; amend `036`/`038`/`020` (`## Amendments (039)`), update
     `AGENTS.md`, `docs/style-guide.md`; bump `package.json` to `0.6.0` (layout/
     interaction changes), `0.7.0` (session details modal) and `0.8.0`
     (refinement round 2), adding the three `CHANGELOG.md` entries.
2. **CSS breakpoints & popup**
   - Move rail rules to `≤ 1499.98px`; icon-only row buttons for
     `1001–1499.98px`; move popup rules to `≤ 1000px`; phone hidden-toggle +
     focus reveal; add `app-stack-responsive` templates/CSS; fix hover/
     selected rules.
3. **Rules/redaction labels & months**
   - Rules/redaction compact labels, whole Enabled cell hidden in stacked
     cards (no `app-cell-state`/`enabledLabel`); `partials/month-rows.hbs`
     short labels and CSS.
4. **Hold-to-open**
   - Extend `components/row-actions.js` (pointer hold, contextmenu
     prevention, open/close, click suppression) using `util/viewport`;
     confirm views already call `rowActions.wire`.
5. **Session details modal**
   - Add `templates/session-details-modal.hbs`; change `templates/settings.hbs`
     browser cell to the details button; add `openSessionDetailsModal` and
     `[data-action="session-details"]` wiring in `views/settings.js` (with
     `extraRows: []` + future-IP comment); add `.app-session-details-trigger`
     and `.app-details-*` CSS; amend `components/modal-focus.js` for the footer
     `[data-autofocus]` button.
6. **Tests**
   - Update `tests/mobileLayout.test.js`, `tests/browser/mobile.ui.test.js`,
     `tests/browser/session-details.ui.test.js` (or equivalent),
     `tests/sessionDetails.test.js` (if used),
     `tests/e2e/scenarios/mobile-layout.e2e.js`, and affected
     release/version/screenshot tests (`0.6.0`/`0.7.0`/`0.8.0`).
   - Round-2 CSS/tests: breakpoint remap to 1500/1000 (CSS + `NARROW_QUERY`),
     phone actions column removal/amount right align, stacked cell box-shadow
     reset, popup hover styles, overview `table-sm` padding reset, rules
     Enabled cell hidden.
   - `0.8.1` fix: hold-open blurs the hidden toggle (`open(menu, { fromHold:
     true })`) so the "⋯" stays hidden after a page refresh; update the
     browser/e2e tests (including reload flow) and version-coupled tests.
   - Run `bun test` (known readme LFS baseline may fail), full
     `bun run e2e` (Firefox; all non-Chromium pass), optionally
     `bun run shot -- --route='#/rules' --viewport=390x844`,
     `--route='#/settings'` at 390/1500, and a 1200 route for a visual check.

## Open questions

- None. User decisions: hide ⋯ only on phones (≤ 575.98px; narrow stacked cards
  keep ⋯); hide the Enabled status entirely in stacked cards (no replacement);
  collapse sidebar to 64px rail + icon-only row buttons below 1500px and use
  stacked cards at ≤ 1000px; neutral hover vs accent selected; long-press/hold
  opens the row action popup (not the browser context menu); Session details
  modal opened from the browser name button, designed for future extra details
  (e.g. IP address) without capturing IP now.
