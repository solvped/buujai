# 018 — UX refinements: confirmations, rule ordering, date picker & tag card

> Status: implemented
> Owner: javascript-architect
> Depends on: `001-csv-import.md`, `002-tagging-rules.md`,
> `003-reporting.md`, `005-transaction-editing.md`, `006-ui-refresh.md`,
> `007-report-overview-refinements.md`, `010-zero-knowledge-encryption.md`,
> `011-account-sessions-and-auth-refinements.md`,
> `012-remote-forget-and-session-sync.md`, `014-client-store-performance.md`,
> `016-report-live-updates.md`, `017-account-settings-theme-and-session-security.md`
> (when present, its theme tokens/dark palette apply to new CSS), `AGENTS.md`,
> `docs/style-guide.md`.
> Related: `020-modal-autofocus.md` — modals (including the tag form and the
> transaction edit date field) focus their primary field on open.
> Amended by: `044-mobile-modal-back-month-cells-and-tag-colors.md` — tag
> doughnut slices use the exact stored tag colour in both themes (including
> identical or palette-matching colours); only the synthetic `Others`/`Untagged`
> slices use theme palette roles.
> Revises (read `018` as authoritative where it differs):
> - `002` — rule ordering is changed by **Move up / Move down** (not drag,
>   not a visible priority field); priority is always a non-negative internal
>   integer; deleting a rule requires confirmation; deleting a tag always
>   requires confirmation.
> - `007` / `007.1` / `016` — the By tag card keeps only Expenses/Income
>   series, shows at most 4 tags + Others + Untagged, hides zero-value series
>   rows except an active filter, and makes doughnut slices clickable exactly
>   like the legend.
> - `011` / `012` — Settings session row actions are identical in order/style
>   on every row (`Sign out` secondary, then `Forget device` danger outline);
>   the login hero zero-knowledge block uses the new title + description copy.
> - `docs/style-guide.md` / `AGENTS.md` — see §Docs sync.
>
> Decisions confirmed with the user:
> - Login hero: keep the shield icon; put **Zero-knowledge encryption** on its
>   own single line, then the description
>   `Buujai can't decrypt your Vault without your key, which is derived from your account password and Secret Key.`
>   on the next line.
> - Sessions: every session row renders `Sign out` (`btn-outline-secondary`)
>   then `Forget device` (`btn-outline-danger`) — most destructive action last.
>   The current row keeps `#forget-device-button` and local-only semantics; the
>   other rows keep `data-action="forget-device-remote"`.
> - Rules: remove the visible Priority column/input; ordering is done only with
>   **Move up** / **Move down**, and internal priority is always non-negative.
> - Transaction date field: replace native `<input type="date">` with a small
>   custom themed date picker (no new dependency).
> - By tag card: collapsed legend shows top **4** tags + `Others` + `Untagged`
>   (6 rows/slices max), `Others`/`Show fewer` still expands/collapses the
>   legend (expanded shows at most the top **6** tags), and the doughnut always
>   stays grouped as 4 + Others + Untagged.

## Summary & motivation

A round of small but visible UX gaps after `016`/`017`:

1. Settings session row actions differ between the current browser and other
   browsers (order, button colors and `Forget this device` vs `Forget device`).
2. The login hero zero-knowledge text is a long inline sentence that wraps
   awkwardly.
3. Deleting a rule happens immediately with no confirmation; an unused tag also
   deletes immediately. Every delete should confirm first.
4. Rule drag-and-drop does not work sensibly across the 50-row pagination
   boundary, and the numeric Priority field invites negative/arbitrary values.
   Redaction rules already use up/down buttons.
5. Pressing Enter in the tag form does not submit it.
6. The transaction edit date field uses the browser's native date picker, whose
   month/year dropdown, Clear button, selected date and "today" highlight are
   unstyled OS blue.
7. The overview By tag card shows too many tags, includes zero-value tags,
   offers a Net series that is not meaningful per tag, and its doughnut slices
   are not clickable like the legend.

No server/API changes and no new runtime dependency. All work is frontend-only
against the existing encrypted store.

## Goals

- **Settings:** identical row actions on current and other sessions:
  `Sign out` (secondary) then `Forget device` (danger outline); consistent
  labels/copy; existing local vs remote modal behavior unchanged.
- **Login hero:** new two-line zero-knowledge block (shield icon + single-line
  title + description on the next line); `#/setup` still renders none.
- **Confirmations:** every destructive Delete opens a centered confirmation
  modal with a `btn btn-danger` confirm before any mutation; no delete happens
  on first click.
- **Rules:** replace drag/priority with **Move up** / **Move down** buttons on
  Rules and Redaction; reorder works across pages; internal priority is
  non-negative; remove the Priority column and form field.
- **Tags:** Enter in the tag name field submits the new/edit tag form when the
  configuration is valid (and shows the existing inline error when invalid).
- **Transaction date picker:** custom themed calendar popover with app-styled
  month/year selects, day grid, Today/Clear buttons, selected = accent color,
  today = neutral gray; keeps `#edit-occurred-on` id/value contract.
- **By tag card:** series toggle is Expenses / Income only; zero-value series
  rows are hidden except an active filter; collapsed legend/doughnut is top 4
  + Others + Untagged; expanded legend is capped at the top 6 tags; doughnut
  slice clicks perform the same action as the corresponding legend item.
- Update tests, `AGENTS.md` and `docs/style-guide.md`; keep all existing DOM
  hooks/ids not explicitly changed here.

## Non-goals

- **New backend endpoints, schema migrations, encrypted record kinds or format
  version bumps.** No server/API changes; priority bounds are tightened in the
  client pure modules only (legacy negative stored priorities remain readable).
- **Changing rule assignment semantics.** Assignment stays purely additive;
  order still does not change *which* tags are assigned (`002`).
- **A general-purpose modal framework or shared delete modal rewrite.** Keep
  each entity's existing modal/ids; add a rule delete modal and make tag delete
  always use its modal.
- **Timezone/locale-aware date formatting or date input in other views.** Only
  the transaction edit date field changes; dates remain ISO `YYYY-MM-DD`.
- **Rich month/year range pickers, min/max date constraints or multi-date
  selection** in the custom date picker.
- **Removing the By tag `Others` expansion feature.**
- **Changes to aggregate report math/api shapes** (`totals`, `byTag`,
  `tagTotals`, `untagged` remain as `003`/`007`).
- **New CSS framework, icon font, external font, CDN or build step.**

## User stories & flows

### A. Settings session actions consistency

- As a user, I want the same order and button styles on every session row so I
  can predict which button is safe and which removes keys.
- **Flow:**
  1. `#/settings` loads sessions as today.
  2. Every row renders its actions in one `.btn-group.btn-group-sm`, in this
     order:
     1. `<button type="button" class="btn btn-sm btn-outline-secondary" data-action="signout">Sign out</button>`
     2. For the current row:
        `<button type="button" class="btn btn-sm btn-outline-danger" id="forget-device-button" data-action="forget-device"{{#if @root.forgetDisabled}} disabled{{/if}}>Forget device</button>`
     3. For any other row:
        `<button type="button" class="btn btn-sm btn-outline-danger" data-action="forget-device-remote">Forget device</button>`
  3. Behavior is unchanged from `011`/`012`: `Sign out` on the current row logs
     out; `Sign out` on another row opens `#session-revoke-modal`; current
     `Forget device` opens `#forget-device-modal` (local trusted-device removal
     only); other `Forget device` opens `#session-forget-modal` (revokes +
     tombstone).
  4. Update copy: current local modal title `Forget device?`, confirm button
     `Forget device`; sessions helper text under the card title becomes:
     `Sign out ends that session. Forget device clears that browser's stored Secret Key — immediately on this browser, or the next time another browser connects.`

### B. Login hero zero-knowledge banner

- As a visitor, I want the zero-knowledge message compact and readable, with
  the heading on its own line and the explanation below it.
- **Flow:**
  1. `#/login` left `.auth-hero` renders `#auth-hero-zk` below
     `.auth-hero-copy` (same position as `011`):
     ```hbs
     <div id="auth-hero-zk" class="auth-hero-zk">
       <svg class="app-icon" aria-hidden="true" focusable="false"><use href="#icon-privacy"></use></svg>
       <div class="auth-hero-zk-body">
         <strong class="auth-hero-zk-title">Zero-knowledge encryption</strong>
         <span class="auth-hero-zk-text">Buujai can't decrypt your Vault without your key, which is derived from your account password and Secret Key.</span>
       </div>
     </div>
     ```
  2. `.auth-hero-zk-title` is a block single line (`display: block;
     white-space: nowrap;`); `.auth-hero-zk-text` is a block on the next line
     (it may wrap only on narrow desktop widths). The shield icon stays
     2rem × 2rem / 1.75rem compact (`012`) and top-aligned; `.auth-hero-zk`
     keeps `display: flex; align-items: flex-start; gap: 0.65rem`.
  3. `#/setup` renders no `#auth-hero-zk` (`011` unchanged).
  4. Old copy (`Your data is encrypted in your browser`, `Only your password
     and Secret Key can decrypt it — never the server.`) is removed from the
     login DOM; the right `.auth-card` still has no banner.

### C. Delete confirmations everywhere

- As a user, I want every delete (especially a tagging rule) to ask for
  confirmation so a misclick cannot silently remove data.
- **Audit rule:** no action that deletes a stored record may mutate the store
  on the first click. Every destructive Delete button opens a centered modal
  (`modal-dialog-centered`) with a `btn btn-danger` confirm; Cancel, Escape or
  X closes with zero writes/no request. Confirm disables/spins while busy and
  shows errors inline inside the modal, keeping it open.
- **Tagging rule delete (new `templates/rule-delete-modal.hbs`):**
  - Modal `#rule-delete-modal`, title `Delete rule`.
  - Body `#rule-delete-alert` (empty), text `Delete this rule? This cannot be
    undone.`, tag chip (`partials/tag-chip`), and the match/pattern summary
    (`<code>{{match}}</code>` + flags when regex + `<code>{{pattern}}</code>`).
  - Footer `#rule-delete-cancel` (`btn btn-secondary`, Cancel) and
    `#rule-delete-confirm` (`btn btn-danger`, Delete).
  - Rules view row Delete (`data-action="delete"`) opens this modal; nothing is
    written until confirm. Confirm calls `ruleActions.deleteRule(rule.id)`; on
    success close modal, show the existing reapply toast (`onApplied`) and
    refresh list; on error show message in `#rule-delete-alert`, re-enable
    confirm, modal stays open.
- **Tag delete:** `templates/tag-delete-modal.hbs` is always used (not only
  when rules reference the tag):
  - Compute referencing rules from the store first; open the modal with
    `ruleIds`. With rules, keep the existing warning listing rule ids and
    confirm label `Delete and its rules`; without rules, body is
    `Delete <strong>{{name}}</strong>? This cannot be undone.` plus
    `Any transactions tagged with it will lose this tag.` and confirm label
    `Delete`.
  - Confirm runs the existing `deleteTag(tag, ruleIds.length > 0)` path once,
    disables/spins, closes modal and refreshes on success; errors inline in
    `#tag-delete-alert`.
- **Already-confirming deletes stay as-is:** redaction rules
  (`#redaction-delete-modal`), single/bulk transactions
  (`#transaction-delete-modal`), scrub preview, vault reset, session revoke /
  forget, and `017` data/account deletion modals. Verify in tests that none
  regressed to immediate deletion.
- **Tag merge** already has a preview + Merge confirmation; unchanged.

### D. Rule ordering & priority (Move up / Move down)

- As a user, I want to reorder rules reliably even with more than 50 rules,
  without typing numeric priorities or dragging across pages.
- **Flow — rules list:**
  1. Rules remain sorted globally by `priority` ascending, then `id` ascending.
     The list is paginated client-side at 50 rows/page (`008`).
  2. Remove the drag handle column and the Priority column; rows are no longer
     `draggable` and there are no `dragstart`/`dragover`/`drop` handlers.
     Columns: `Tag`, `Match`, `Pattern`, `Enabled`, `Actions`.
  3. Each row's `.btn-group.btn-group-sm` contains, in order:
     - `Move up` (`btn btn-sm btn-outline-secondary`, `data-action="up"`,
       `disabled` when the rule is globally first — `isFirst` computed from the
       full sorted list, not the page),
     - `Move down` (`btn btn-sm btn-outline-secondary`, `data-action="down"`,
       `disabled` when globally last),
     - `Edit` (`btn btn-sm btn-outline-secondary`, `data-action="edit"`),
     - `Delete` (`btn btn-sm btn-outline-danger`, `data-action="delete"`).
  4. Clicking `Move up`/`Move down` swaps the rule with its neighbour in the
     **full** in-memory rule list (including across page boundaries), then calls
     `ruleActions.reorderRules(allIdsInNewOrder)` (one encrypted batch; no
     `/api/tag-rules` call). Priorities are rewritten to `100, 200, 300, …`.
     The current page offset is kept and clamped after reload: moving the first
     row of page 2 up swaps it with page 1's last rule, so page 2's first row
     becomes that former page-1 rule (same behavior as `privacy.js`).
  5. Reordering is guarded while a write is in flight. No "retagged" toast is
     shown for a pure reorder (reapply changes nothing because assignment is
     additive); errors show via toast and refresh the list.
- **Flow — redaction rules:** `templates/privacy.hbs` button labels change from
  `Up` / `Down` to `Move up` / `Move down`; `data-action="up|down"` and all
  ordering logic/tests stay otherwise unchanged.
- **Flow — priority field removal:**
  - Remove `#rule-priority` from `templates/rule-form.hbs` and the priority
    handling/triggers from `components/rule-editor.js`. The form no longer
    sends a `priority` on create/update.
  - New rules get `nextPriority(rules)` = `100` when there are no rules (or all
    existing priorities are negative), otherwise `max(priority) + 100`.
  - Editing a rule keeps its existing non-negative priority; a legacy rule with
    negative priority is normalized to `0` on save (no error). Reordering
    renumbers every rule non-negative.
- **Priority model (`002` revised):**
  - `util/tag-rules.js`: `MIN_PRIORITY = 0`, `MAX_PRIORITY =
    Number.MAX_SAFE_INTEGER` (kept as an export), `PRIORITY_STEP = 100`;
    `validateRuleInput` rejects `!Number.isSafeInteger(priority) || priority < 0`
    with `422 INVALID_PRIORITY` (`priority must be a non-negative integer`).
    No negative priorities can be created or saved through the UI/API.
  - `util/records.js`: stored tag-rule records accept
    `Number.isSafeInteger(payload.priority) && payload.priority >= -10000`
    (legacy negative priorities remain readable/no data corruption) with no
    practical upper bound beyond safe integers; the error text reflects the
    value rules. New writes are always `>= 0`.
  - `reorderRules` continues to assign `(index + 1) * 100`, so >100 rules
    (e.g. 101 → 10100) remain valid.

### E. Tag form Enter key

- As a user, I want Enter in the tag name field to save the tag when valid.
- **Flow:**
  1. `templates/tag-form.hbs` keeps `#tag-name`, `#tag-color`, `#tag-save`,
     Cancel; fields are inside a `<form id="tag-form" novalidate>` (or the
     modal listens for Enter on `#tag-name`).
  2. Pressing Enter while focus is in `#tag-name` triggers the exact same save
     path as clicking `#tag-save` (prevent default form submit), in both New
     tag and Edit tag modals.
  3. If validation fails (empty name, >64 chars, duplicate case-insensitive
     name, invalid color), the existing error alert `#tag-form-alert` is shown
     and the modal stays open with no record write. If valid, the tag record is
     saved/updated (same encrypted PUT/batch as today), the modal closes and
     the list refreshes.
  4. Double Enter/clicks while the save promise is pending are ignored
     (`saving` guard) and the save button shows `spinner-border-sm`/disabled.

### F. Transaction edit date picker (custom themed)

- As a user, I want the edit-transaction date field to match the app styling:
  app-styled month/year dropdowns, a styled Clear button, and accent/neutral
  selection colors instead of browser blue.
- **Components:**
  - New pure `src/client/js/util/calendar.js` (AMD, no DOM/date formatting
    dependency): `parseIsoDate(value)` → `{year, month, day}` or `null`,
    `formatIsoDate(year, month, day)`, `daysInMonth(year, month)`,
    `monthGrid(year, month)` → `{ leadingBlanks, days: [{ day, date }] }`
    (Monday-first, UTC-based), `addMonths(year, month, delta)`,
    `todayIso(now?)` (local date formatted ISO).
  - New `src/client/js/components/date-picker.js` (AMD): attaches to the date
    field DOM and manages open/close, month/year selection, day grid,
    Today/Clear, keyboard/Escape/outside click and listener cleanup.
  - Add `calendar` to `src/client/js/util/icons.js` (`ICON_NAMES` + symbol,
    `#icon-calendar`) for the picker toggle button.
- **Template `templates/transaction-edit-modal.hbs`** replaces
  `<input type="date" id="edit-occurred-on">` with:
  ```hbs
  <div class="mb-3">
    <label class="form-label" for="edit-occurred-on">Date</label>
    <div class="app-date-field" data-date-field>
      <div class="app-date-control">
        <input type="text" class="form-control app-date-input" id="edit-occurred-on"
               value="{{occurredOn}}" inputmode="numeric" maxlength="10"
               placeholder="YYYY-MM-DD" autocomplete="off" aria-haspopup="dialog" aria-expanded="false" />
        <button type="button" class="btn btn-outline-secondary app-date-toggle"
                id="edit-occurred-on-toggle" aria-label="Choose date" aria-controls="edit-occurred-on-panel" aria-expanded="false">
          <svg class="app-icon" aria-hidden="true" focusable="false"><use href="#icon-calendar"></use></svg>
        </button>
      </div>
      <div class="app-date-panel" id="edit-occurred-on-panel" role="dialog" aria-label="Choose date" hidden>
        <div class="app-date-panel-head">
          <button type="button" class="btn btn-sm btn-outline-secondary app-date-nav" id="edit-occurred-on-prev" aria-label="Previous month">&lsaquo;</button>
          <select class="form-select app-date-select" id="edit-occurred-on-month" aria-label="Month"></select>
          <select class="form-select app-date-select" id="edit-occurred-on-year" aria-label="Year"></select>
          <button type="button" class="btn btn-sm btn-outline-secondary app-date-nav" id="edit-occurred-on-next" aria-label="Next month">&rsaquo;</button>
        </div>
        <div class="app-date-weekdays" aria-hidden="true"><span>Mo</span><span>Tu</span><span>We</span><span>Th</span><span>Fr</span><span>Sa</span><span>Su</span></div>
        <div class="app-date-grid" id="edit-occurred-on-grid"></div>
        <div class="app-date-panel-foot">
          <button type="button" class="btn btn-sm btn-outline-secondary" id="edit-occurred-on-today">Today</button>
          <button type="button" class="btn btn-sm btn-outline-secondary" id="edit-occurred-on-clear">Clear</button>
        </div>
      </div>
    </div>
  </div>
  ```
- **Behavior:**
  1. `#edit-occurred-on` remains the source of truth (`value` is `YYYY-MM-DD`)
     and keeps the existing saving logic in `components/transaction-actions.js`.
  2. Opening (clicking the input or the toggle opens the panel; clicking the
     toggle or pressing Enter/Space on it while open toggles it closed): if the
     input parses as a valid date use that month/year, else today's month/year.
     Render month options `Jan`…`Dec` (using
     `money.formatMonthShortLabel`; `formatMonthLabel` is used only for day
     `aria-label`s), year options around the displayed/current year
     (displayedYear/todayYear ±10, clamped 1900–2200, always including the
     selected year), the Monday-first day grid, selected day (`.selected`,
     `aria-pressed="true"`), and today (`.today`, `aria-current="date"`).
  3. Month/year `<select>` `change` and prev/next buttons update the displayed
     month/year and re-render the grid; the input value is not changed until a
     day/Today is chosen.
  4. Clicking a day button sets `#edit-occurred-on.value = data-date`, dispatches
     bubbling `input` and `change` events, closes the panel and returns focus to
     the input. `Today` sets the local today ISO date the same way; `Clear`
     sets the input to `''`, dispatches `input`/`change`, and closes the panel.
  5. Typing a valid ISO date in the input works; opening the picker uses that
     date. Escape or a click outside `.app-date-field` closes the panel. The
     panel is hidden via the `hidden` attribute and `aria-expanded` on toggle
     is kept in sync.
  6. `transaction-actions.js` destroys the picker on modal `hidden.bs.modal`.
     On save, empty date keeps `Date is required`; a non-empty invalid date
     shows `Enter a valid date (YYYY-MM-DD)` in `#edit-error` without writing.
- **Styling (tokens only, works light/dark once `017` tokens are active):**
  - `.app-date-field { position: relative; }`,
    `.app-date-control { display: flex; gap: .4rem; }`,
    `.app-date-input { flex: 1 1 auto; min-width: 0; }`,
    `.app-date-toggle` uses existing `.btn-sm`-like compact size/field radius
    (`--buu-radius-field`), `--buu-border`, icon `1.1rem`.
  - `.app-date-panel[hidden] { display: none; }`; panel is absolutely
    positioned under the control (`top: calc(100% + .35rem); left: 0; z-index:
    1055;`), `width: min(20rem, 100%)`, background `var(--buu-surface)`,
    border `1px solid var(--buu-border)`, radius `var(--buu-radius-field)`,
    shadow `var(--buu-shadow-pop)`, padding `.75rem`; no blue.
  - `.app-date-select` is a compact `.form-select` using
    `var(--buu-surface-subtle)` background, `var(--buu-ink)` text,
    `var(--buu-border)` border, `--buu-radius-field`, height ~2.1rem.
  - `.app-date-weekdays` / `.app-date-grid` are 7-column CSS grids;
    `.app-date-day` is a button with inheriting font, radius `10px`,
    background transparent, color `var(--buu-ink)`, min-height `2rem`;
    hover/focus-visible use `var(--buu-surface-hover)` / accent ring.
    `.app-date-day.today { background: var(--buu-surface-subtle); color:
    var(--buu-ink); box-shadow: inset 0 0 0 1px var(--buu-border-strong); }`
    `.app-date-day.selected { background: var(--buu-accent); color:
    var(--buu-on-accent, #ffffff); font-weight: 700; box-shadow: inset 0 0 0
    1px var(--buu-accent-strong); }` (`.selected` wins over `.today`, no blue).
  - Footer buttons use existing `btn btn-sm btn-outline-secondary`;
    `#edit-occurred-on-clear` is styled identically to `Today` (not a raw
    browser clear control).
  - No `<input type="date">` remains in the app.

### G. By tag card refinements

- As a user, I want the tag card compact, free of zero rows, without a
  meaningless Net series, and clickable directly on the doughnut slices.
- **Series:** By tag (`#by-tag-card` yearly and `#monthly-by-tag-card` monthly)
  has only an `Expenses` / `Income` segmented toggle
  (`#tag-series-toggle` with `[data-tag-series="expense"]` and
  `[data-tag-series="income"]`; no Net button). `state.tagSeries` defaults to
  `'expense'`, resets on mount, and any other value is ignored. `#tag-total`
  label is `Total Expenses` or `Total Income`.
- **Zero-value hiding:** for the selected series, a tag row whose series value
  is `0` (exact integer minor units) is omitted from the legend and doughnut.
  Exception: a tag row that is part of the **active filter** (`filter.tags`
  contains its id) stays visible (even at `0`) and active so it can be toggled
  off. `Untagged` is shown only when its selected-series value is non-zero or
  when the untagged-only filter is active; otherwise hidden. A tag that has
  transactions in another month still appears in the months where its selected
  series value is non-zero (the card is computed from the current period's
  data).
- **Legend limit / expansion:** `tagLegend.TOP_N = 4` and
  `tagLegend.MAX_EXPANDED_TAGS = 6`.
  - Collapsed (`tagsExpanded === false`) shows at most 4 tag rows, then
    `Others` (when more than 4 qualifying tags exist, summing the hidden
    qualifying rows' selected-series values), then `Untagged` (when shown):
    at most 6 legend rows and at most 6 doughnut slices.
  - Clicking/keyboard-activating `Others` expands to at most the top 6
    qualifying tag rows with a trailing `Show fewer` toggle
    (`007.1`/`016` behavior, capped at 6); rows beyond the top 6 stay hidden.
    Clicking `Show fewer` collapses back to top 4 + Others.
    Expanding/collapsing rebuilds only `#tag-legend` (no network, no doughnut
    update — `016`).
  - The doughnut always uses the collapsed grouping (top 4 nonzero tags +
    Others + Untagged, max 6 slices), regardless of legend expansion.
- **Doughnut slices & clicks:**
  - `chart.doughnut` gains a pre-sliced `opts.slices` mode: array of
    `{ label, value, color, meta }` used in the supplied order instead of the
    internal top-8 bucketing (`bucket` still used when `slices` is absent).
    `state.sliced` stores these items so tooltips and clicks use the same
    metadata.
  - `chart.doughnut` accepts `opts.onClick(meta, item)` and installs
    `options.onClick` (and updates it in place on existing instances) calling
    `opts.onClick` with the clicked slice's `meta` when `elements[0]` exists;
    hovering a slice shows a pointer cursor (`onHover`).
  - `reports.js` builds slices from the same legend model: each tag slice
    `meta = { kind: 'tag', tagId }`, Others `{ kind: 'others' }`, Untagged
    `{ kind: 'untagged' }`. Order/colors match the legend (`Others` uses
    `chart.PALETTE.other`, `Untagged` uses `chart.PALETTE.untagged`, tag slices
    use the tag color).
  - Clicking a tag slice performs exactly the legend tag action: if that tag is
    the current exact single-tag filter, clear `tags`/`untagged`; otherwise set
    `filter = { tags: [tagId], untagged: false }`; reset `tagsExpanded` and page
    offset; `navigate()`. Clicking Untagged toggles the untagged-only filter the
    same way as its legend button. Clicking the Others slice toggles
    `state.tagsExpanded` and rebuilds the legend only (no filter change, no
    fetch, no chart update). The legend remains the keyboard-accessible path
    (canvas itself is not focusable).
- **Empty/zero series:** when the selected series has no non-zero value across
  tags and untagged (`total === 0`), keep the existing `#tag-series-empty`
  message (`No Expenses by tag.` / `No Income by tag.`) and do not create a
  doughnut; the legend still renders any active-filter zero row (if the filter
  is set) or otherwise no tag rows. `#tag-total` shows the formatted zero total.

## Domain model

No server schema, API resource, or encrypted record kind/version changes.

### `TagRule.priority` (`util/tag-rules.js`, `util/records.js`)

| Field | Type | Required | Notes |
| ----- | ---- | -------- | ----- |
| `priority` | integer | yes (stored) | Internal ordering only. New/edited rules: `Number.isSafeInteger(priority) && priority >= 0`; default `100`, next `max(priority) + 100` (or `100` when none/negative); reorder rewrites `(index+1) * 100`. Stored record validation keeps legacy negative values readable: integer `>= -10000` (no practical upper bound), so pre-018 records load without `DATA_CORRUPT`; all writes/reorders are non-negative. |

Priority no longer appears in rule UI (no column, no form field); rule forms
simulate/save without `priority`, and editing a legacy negative rule saves it
as `0`.

### Calendar helper (`util/calendar.js`)

Pure AMD module: `parseIsoDate`, `formatIsoDate`, `daysInMonth`,
`monthGrid(year, month)` (Monday-first using UTC to avoid DST/TZ drift),
`addMonths`, `todayIso`. No DOM, no storage, no network.

### By tag legend view model (`util/tag-legend.js`)

`buildLegend(rows, untagged, opts)` returns:

```js
{
  tags: [{ tagId, name, color, valueDisplay, active }], // visible rows (4 collapsed / up to 6 expanded)
  showOthers: boolean,
  showCollapse: boolean,
  others: { valueDisplay },        // sum of hidden qualifying rows
  untagged: { show, transactionCount, valueDisplay, active },
  total: number,                    // sum of all qualifying rows + untagged
  slices: [{ label, value, color, meta }] // max 4 tags + Others + Untagged (nonzero)
}
```

`opts.series` is `'expense' | 'income'` (other values fall back to
`'expense'`); `formatValue` formats with `money.formatMinor`. Zero-value rows
are filtered before sorting/bucketing except rows in `opts.filter.tags`.
`slices` always uses the collapsed (top 4) grouping and excludes zero values;
expanded `tags` is capped at `MAX_EXPANDED_TAGS = 6`.

## API contract

No changes. No new `api.*` methods, no REST endpoint or payload changes.
Rule priority/ordering and all tag/tag-card changes are client-only over
`api.records.*` / encrypted store.

## Reporting

- By tag series values: `expenseMinor` (positive magnitude) for Expenses,
  `incomeMinor` (positive) for Income. `netMinor` is no longer offered on the
  By tag card.
- Total under the pie (`#tag-total`) remains the period selected-series total
  (`data.totals.expenseMinor` / `data.totals.incomeMinor`), formatted with
  `money.formatMinor`.
- Legend/doughnut tag order: selected-series value descending, then tag name
  ascending; zero-value rows excluded except active-filter rows in the legend.
- Others = sum of the selected-series values of the hidden qualifying tag rows
  (additive semantics from `003` still apply; it is not a distinct-transaction
  figure). Untagged = untagged bucket selected-series value.
- Existing yearly/monthly report math (`months`, `days`, `totals`, `byTag`,
  `tagTotals`, `untagged`, additive tag double counting) is unchanged.

## UI spec

### Templates

| Template | Change |
| -------- | ------ |
| `templates/partials/auth-hero.hbs` | Replace `#auth-hero-zk` body with `.auth-hero-zk-body` → `strong.auth-hero-zk-title` `Zero-knowledge encryption` + `span.auth-hero-zk-text` new copy. Keep icon and `showZk` gating. |
| `templates/settings.hbs` | Every session row: `Sign out` secondary first, then `Forget device` danger outline (`#forget-device-button` + `data-action="forget-device"` current, `data-action="forget-device-remote"` other); update helper copy. |
| `templates/forget-device-modal.hbs` | Title/confirm label `Forget device?` / `Forget device`; warning copy unchanged otherwise. |
| `templates/rule-delete-modal.hbs` (new) | `#rule-delete-modal`, `#rule-delete-alert`, `#rule-delete-cancel`, `#rule-delete-confirm`; shows rule tag/match/pattern. |
| `templates/rules-list.hbs` | Remove drag handle cell/`draggable` and Priority column; columns Tag/Match/Pattern/Enabled/Actions; row actions `Move up`, `Move down`, `Edit`, `Delete` with `isFirst`/`isLast` disabled states; empty row `colspan="5"`. |
| `templates/rule-form.hbs` | Remove the `#rule-priority` field/column block; keep tag/match/pattern/flags/case/enabled + simulate panel. |
| `templates/privacy.hbs` | Redaction row buttons labels `Move up` / `Move down` (keep `data-action="up"` / `"down"` and disabled states). |
| `templates/tag-form.hbs` | Add `<form id="tag-form" novalidate>` around fields (or keydown hook); keep ids `#tag-name`, `#tag-color`, `#tag-save`, `#tag-form-alert`. |
| `templates/transaction-edit-modal.hbs` | Replace native date input with `.app-date-field` markup (§F): `#edit-occurred-on` text input, `#edit-occurred-on-toggle`, `#edit-occurred-on-panel` with month/year selects, prev/next, grid, Today/Clear. |
| `templates/reports-yearly.hbs`, `templates/reports-monthly.hbs` | `#tag-series-toggle` has only Expenses (`data-tag-series="expense"`) and Income (`data-tag-series="income"`) buttons; remove Net button. |
| `templates/partials/tag-legend.hbs` | Render Untagged when `legend.untagged.show`; keep `data-filter-tag`, `data-action="toggle-tags"`, `data-filter-untagged`, classes/aria unchanged. |
| `templates/tag-delete-modal.hbs` | Always used; add no-rules copy variant. |

### RequireJS modules

| Module | Change |
| ------ | ------ |
| `js/views/settings.js` | Same handlers/ids; update forget modal copy; no behavioral change for row actions beyond label/order template. |
| `js/views/rules.js` | Remove drag code; add `moveRule(id, delta)` using full list + `ruleActions.reorderRules`; add `openDeleteModal(rule)` + `#rule-delete-modal` dependency; compute `isFirst`/`isLast` globally; busy guard; keep pagination clamp. |
| `js/components/rule-editor.js` | Remove priority field from view/readForm/listeners. |
| `js/util/tag-rules.js` | Non-negative priority validation (`MIN_PRIORITY = 0`, safe integer, `nextPriority` ignores negatives/none → 100, legacy negative `current` normalizes to 0 on save); `reorderRules` unchanged step 100. |
| `js/util/records.js` | Tag rule stored priority validation: integer `>= -10000` (legacy readable), no upper bound beyond `Number.isSafeInteger`; update error message. |
| `js/views/tags.js` | `doDelete` always opens `tag-delete-modal`; confirm runs `deleteTag(tag, ruleIds.length > 0)` with busy/error handling; form modal submits on Enter via shared save routine with `saving` guard/spinner. |
| `js/views/privacy.js` | No ordering change; labels update in template. |
| `js/util/calendar.js` (new) | Pure ISO date/calendar helpers (§F). |
| `js/components/date-picker.js` (new) | Custom date picker component attach/open/close/render/events/cleanup (§F). |
| `js/components/transaction-actions.js` | Require calendar/date-picker; attach in `openEditModal`; destroy on modal hidden; validate non-empty date format (`Enter a valid date (YYYY-MM-DD)`); keep id/value contract. |
| `js/util/icons.js` | Add `calendar` to `ICON_NAMES` + symbol `#icon-calendar`. |
| `js/util/tag-legend.js` | `TOP_N = 4`, `MAX_EXPANDED_TAGS = 6`, expense/income only, zero-row filtering with active-filter exception, `untagged.show`, `slices` metadata for doughnut; remove net formatting/series support. |
| `js/views/reports.js` | Tag series only expense/income; build legend/slices from `legendModel`; render doughnut with `slices` + `onClick`; shared tag/untagged/others actions for legend and chart; remove `tagIsNet`; keep in-place updates/toggles. |
| `js/components/chart.js` | `doughnut` accepts pre-sliced `opts.slices` + `meta`, `opts.onClick(meta, item)`, pointer `onHover`, updates callbacks in place on existing instances; existing bucketed mode retained for callers without `slices`. |
| `js/bench/page.js` | Compatible via `buildLegend`; ensure the `tag-legend` partial renders with the new `legend.untagged.show` field (no bench profile/scenario changes). |

### CSS (`src/client/css/app.css`)

- `.auth-hero-zk-body { min-width: 0; }`,
  `.auth-hero-zk-title { display: block; white-space: nowrap; }`,
  `.auth-hero-zk-text { display: block; }`; keep 012 icon sizing and flex/gap.
- Date picker styles (§F) using `--buu-*` tokens only; light/dark ready for
  `017`; no hard-coded blue and no native date control styling reliance.
- No new dependency, font or external URL.

### Events

| Event | Handler |
| ----- | ------- |
| `click` `[data-session-id] [data-action="signout"]` | existing current logout / non-current revoke modal |
| `click` `#forget-device-button` / `[data-action="forget-device-remote"]` | existing local `#forget-device-modal` / remote `#session-forget-modal` |
| `click` `tr[data-rule-id] [data-action="up|down"]` | `moveRule(id, -1|1)` → reorder all ids, refresh, keep/clamp page |
| `click` `tr[data-rule-id] [data-action="delete"]` | open `#rule-delete-modal`; confirm → `deleteRule`; cancel → no write |
| `click` `#rule-delete-confirm` / `#rule-delete-cancel` | delete with busy/error handling / close modal |
| `click` `tr[data-redaction-rule-id] [data-action="up|down"]` | existing moveRule (labels Move up/Move down) |
| `keydown` `#tag-name` Enter / submit `#tag-form` | shared tag save routine when valid; inline error otherwise |
| `click` `#tag-delete-confirm` | `deleteTag(tag, ruleIds.length > 0)` with busy/error handling |
| `click` `#edit-occurred-on` / `#edit-occurred-on-toggle` | open date panel (toggle also closes); render month/year |
| `change` `#edit-occurred-on-month` / `#edit-occurred-on-year`, click prev/next | update displayed month/year and re-render grid |
| `click` `.app-date-day[data-date]` | set input ISO date, dispatch `input`/`change`, close |
| `click` `#edit-occurred-on-today` / `#edit-occurred-on-clear` | set local today / empty, dispatch events, close |
| `keydown` Escape / outside click in `.app-date-field` | close date panel |
| `click` `#tag-legend [data-filter-tag]` / `#tag-legend [data-filter-untagged]` | toggle tag/untagged filter (existing) |
| `click` `#tag-legend [data-action="toggle-tags"]` | toggle `tagsExpanded`, rebuild legend only (existing) |
| `click` doughnut slice (`options.onClick`) | tag/untagged filter toggle or Others expand/collapse, per slice `meta` |
| `click` `#tag-series-toggle [data-tag-series]` | only `expense`/`income`; update legend/total/doughnut in place |

### Accessibility

- Delete modals are centered Bootstrap modals; cancel/close are keyboard
  reachable; confirm shows busy state; labels are plain text (`Move up`,
  `Move down`, `Forget device`).
- Date picker: toggle is a `<button aria-label="Choose date">` linked to the
  panel (`aria-controls`, `aria-expanded`); day buttons are native buttons with
  `aria-label` (e.g. `5 March 2026`) and `aria-pressed` for selected; today has
  `aria-current="date"`; panel closes on Escape; focus returns to the input
  after choosing a day; month/year selects have labels/`aria-label`.
- Doughnut remains supplementary (`role="img"` wrapper/aria-label); every
  action is also available via keyboard-accessible legend buttons.

## Edge cases

- **Sessions with same UA:** rows still distinguished by `data-session-id`;
  action order/styles identical.
- **Current forget disabled without trusted device:** `#forget-device-button`
  disabled and never opens a modal; other-row Forget still available.
- **Delete rule while modal open / double confirm:** busy guard prevents a
  second `deleteRule`; cancel/Escape writes nothing; deletion still re-applies
  rules via `ruleActions.deleteRule` as before.
- **Delete tag without rules:** still confirms; no rule warning shown; confirm
  label `Delete`; deleting removes tag assignments in one batch.
- **Rule list > 50 / > 100 rules:** Move up/down works across page boundaries;
  global first has disabled Move up, global last disabled Move down; reorder
  supports 100+ rules without exceeding priority bounds; empty row `colspan=5`.
- **Legacy negative priority:** record loads; sorting still uses numeric
  priority; editing normalizes to `0`; reorder normalizes all; new rules get
  positive priorities.
- **Rule form simulation:** still debounces and calls local `simulate` without
  priority input; create defaults priority; update preserves current priority.
- **Tag Enter:** invalid/empty/duplicate name keeps modal open with alert and no
  write; Enter while saving ignored; color input Enter does not submit unless
  focus is in a text field / form submit.
- **Date picker:** empty input opens on today; invalid typed date opens on
  today; 28/29/30/31-day months and leap years render correctly (February 2028
  has 29 days); Monday-first leading blanks; month changes crossing Dec↔Jan
  update the year; Clear yields empty value and save shows `Date is required`;
  invalid typed value shows `Enter a valid date (YYYY-MM-DD)`; no network on any
  picker interaction; panel fits inside/over the modal without page overflow.
- **By tag zero data:** a selected series with all zeros shows
  `No <Series> by tag.` and no doughnut; no `0.00` rows; an active zero filter
  stays visible and clickable to clear.
- **By tag active filter vs zero rows:** active tag row remains in legend (not
  in doughnut if zero); clicking active legend or active slice clears filter.
- **By tag Others:** collapsed max 4 tags + Others + Untagged; expanded shows
  at most the top 6 qualifying tags + Show fewer (tags beyond 6 stay hidden);
  Others slice toggles expansion without network/chart update; `Others` sum
  excludes hidden zero rows.
- **Chart updates in place:** slice clicks that change filters use the existing
  in-place report/chart update lifecycle (`016`) — no full remount, no scroll
  jump, no network; Others only rebuilds legend (doughnut `updateCount` stays
  unchanged).
- **Theme (`017`):** date picker selected/today/month-select styles use tokens;
  in dark mode they follow dark tokens; hero/palette checks remain unchanged.

## Acceptance criteria

Tag every criterion with its verification tier (`[unit]`, `[api]`, `[browser]`,
`[e2e]`, `[browser-manual]`, `[bench]`). Update existing suites where this spec
supersedes assertions. Currency examples below use the app's active formatter
(`money.formatMinor`), so they work on the current EUR fixture and on `017`'s
default CAD currency.

### Settings session actions — `tests/browser/settings.ui.test.js`

- [ ] `[browser]` Given two active sessions with distinct UAs, then every
      `tr[data-session-id]` has one `.btn-group.btn-group-sm` whose buttons are
      exactly `Sign out` then `Forget device`; both are
      `btn btn-sm btn-outline-secondary` and `btn btn-sm btn-outline-danger`
      respectively.
- [ ] `[browser]` Given the current row, then its second button has
      `id="forget-device-button"`, `data-action="forget-device"`, text
      `Forget device`, and is disabled when no trusted-device record exists.
- [ ] `[browser]` Given a non-current row, then its second button has
      `data-action="forget-device-remote"`, text `Forget device`, danger outline;
      clicking it opens `#session-forget-modal` (existing behavior, no request
      before confirm).
- [ ] `[browser]` Given the current row's `Forget device`, clicking opens
      `#forget-device-modal` whose title is `Forget device?` and confirm is
      `Forget device`; cancel/confirm behavior from `011`/`012` still passes.
- [ ] `[browser]` Given `#sessions-card`, the helper text reads
      `Sign out ends that session. Forget device clears that browser's stored Secret Key — immediately on this browser, or the next time another browser connects.`

### Login hero banner — `tests/browser/vault.ui.test.js`, `tests/uiTokens.test.js`

- [ ] `[browser]` Given `#/login`, then `#auth-hero-zk` exists in `.auth-hero`
      with the shield icon `svg use[href="#icon-privacy"]`; it contains a
      `strong.auth-hero-zk-title` whose trimmed text is
      `Zero-knowledge encryption`, and `.auth-hero-zk-text` whose text contains
      `Buujai can't decrypt your Vault without your key, which is derived from your account password and Secret Key.`
- [ ] `[browser]` Given `#/login`, the old copy `Your data is encrypted in your browser`
      and `Only your password and Secret Key can decrypt it` is absent; the
      right `.auth-card` contains neither `Zero-knowledge encryption` nor the
      block; `#/setup` still has no `#auth-hero-zk`.
- [ ] `[unit]` Given `src/client/css/app.css`, then `.auth-hero-zk-title`
      declares `display: block` and `white-space: nowrap`; `.auth-hero-zk`
      keeps `display:flex`, `align-items:flex-start`, `gap:0.65rem`; the 012
      icon size rules remain.
- [ ] `[e2e]` Given scenario `ux-refinements` in a real browser at 1440px on
      `#/login`, then `.auth-hero-zk-title` is a single line
      (`getClientRects().length === 1` / height matches one line), its
      description renders on a new line below it, and the block does not
      overflow `.auth-hero` horizontally.

### Delete confirmations — `tagging.ui.test.js`, `pagination.ui.test.js`, `privacy.ui.test.js`

- [ ] `[browser]` Given `#/rules`, clicking a rule's `Delete` opens
      `#rule-delete-modal` showing the rule's tag and match/pattern; no
      `/api/records/batch`/record write occurs before confirm; Cancel closes
      with the rule still present and store unchanged.
- [ ] `[browser]` Given the rule delete modal, confirming disables/spins the
      button, deletes the rule (encrypted batch), closes the modal, shows the
      reapply toast and refreshes the table; an injected failure shows an error
      in `#rule-delete-alert`, leaves the modal open and the rule intact.
- [ ] `[browser]` Given `#/tags` and a tag with **no** referencing rules,
      clicking `Delete` opens `#tag-delete-confirm` with no rule warning and
      `Delete` confirm; Cancel makes no write; Confirm removes the tag and its
      transaction assignments.
- [ ] `[browser]` Given a tag referenced by 2 rules, the existing warning lists
      both rule ids, Confirm label is `Delete and its rules`, and confirming
      removes tag + rules + assignments (existing `002` behavior preserved).
- [ ] `[browser]` Existing redaction rule delete, single/bulk transaction delete
      tests still assert a confirmation modal and no write before confirm.

### Rules ordering & priority — `tests/tagRules.test.js`, `tests/records.test.js`, `pagination.ui.test.js`, `ui-refresh.ui.test.js`

- [ ] `[unit]` Given `tagRules.validateRuleInput`, then `priority: -1` and
      `priority: 1.5` throw `INVALID_PRIORITY`; `priority: 0` and `priority:
      100` are accepted; `nextPriority` returns `100` for no rules, rules with
      only negative priorities, and `max + 100` otherwise.
- [ ] `[unit]` Given 101 rules with ascending priorities, `reorderRules` with
      reversed ids assigns `100, 200, … 10100` and every rule passes
      `records.validateRecord('tag_rule', ...)`; a legacy rule with `priority:
      -5` still passes `validateRecord` (backwards compatibility) but
      `validateRuleInput` rejects new negative priorities.
- [ ] `[unit]` Given editing a legacy rule with `priority: -5` and no
      `priority` in the input, `validateRuleInput` returns `priority: 0`.
- [ ] `[browser]` Given `#/rules`, the table has no `Priority` header/column, no
      drag-handle cell, and no `draggable="true"` rows; each row's action group
      is `Move up`, `Move down`, `Edit`, `Delete` with `data-action` `up`, `down`,
      `edit`, `delete` and the style-guide classes (`outline-secondary` for the
      first three, `outline-danger` last).
- [ ] `[browser]` Given a single rule, its `Move up` and `Move down` are both
      disabled; with multiple rules the first row's `Move up` and last row's
      `Move down` are disabled.
- [ ] `[browser]` Given 2 rules, clicking `Move down` on the first swaps their
      order in the DOM and in the store (priorities rewritten to 200/100 or
      100/200 for swapped order), writes one encrypted batch and no
      `/api/tag-rules` request; no unrelated record changes.
- [ ] `[browser]` Given 55 rules on page 2 (rows 51–55), clicking `Move up` on
      the first row swaps it with global rule 50 (`ids[50]` becomes `ids[49]`),
      stays on page 2 with pagination `51–55 of 55`, and persists priorities
      globally; clicking `Move down` on global last is disabled.
- [ ] `[browser]` Given `#/rules` `New rule` / `Edit rule` modals, `#rule-priority`
      does not exist; saving creates a rule that appends after existing rules
      (next priority), and simulation still updates without priority input.
- [ ] `[browser]` Given `#/redaction`, row buttons read `Move up` and `Move down`
      (data-action `up`/`down`), disabled at first/last; cross-page reorder test
      still passes.

### Tag form Enter — `tests/browser/tagging.ui.test.js` / `ui-refresh.ui.test.js`

- [ ] `[browser]` Given `#/tags`, opening `New tag`, typing a valid name and
      dispatching Enter keydown on `#tag-name` saves the tag, closes the modal
      and renders the new row in the list; one encrypted PUT/batch occurs.
- [ ] `[browser]` Given `New tag` with an empty name or an existing duplicate
      name, pressing Enter shows `#tag-form-alert` with the validation message,
      keeps the modal open and writes nothing.
- [ ] `[browser]` Given `Edit tag`, pressing Enter in `#tag-name` saves the
      changed name and closes the modal; `#tag-save` click behavior still works.

### Transaction date picker — `tests/calendar.test.js`, `tests/browser/transactions.ui.test.js`

- [ ] `[unit]` Given `calendar.monthGrid(2026, 3)`, leading blanks are 6
      (2026-03-01 is Sunday with Monday-first), 31 days with dates
      `2026-03-01`…`2026-03-31`; February 2028 has 29 days, February 2026 has
      28; `parseIsoDate('2026-02-30')` is null; `addMonths(2026, 12, 1)` →
      `{year:2027, month:1}`; `todayIso` formats local date.
- [ ] `[browser]` Given the transaction edit modal, there is no
      `input[type="date"]`; `#edit-occurred-on` is a text input valued
      `2026-03-01` with `#edit-occurred-on-toggle` and hidden
      `#edit-occurred-on-panel`; existing edit/save tests still pass.
- [ ] `[browser]` Given the edit modal, clicking `#edit-occurred-on-toggle`
      opens `#edit-occurred-on-panel` (`hidden=false`, toggle
      `aria-expanded="true"`); `#edit-occurred-on-month` has 12 options with
      March selected and `#edit-occurred-on-year` has 2026 selected; the grid
      has `.app-date-day[data-date="2026-03-01"]` marked `.selected` (and
      `.today`/`aria-current="date"` on today's date when visible); no request
      is made.
- [ ] `[browser]` Given the open picker, changing month/year or clicking
      prev/next re-renders the grid (e.g. selecting Feb 2028 shows 29 days)
      without changing `#edit-occurred-on.value`; clicking day
      `2026-03-15` sets the input value, closes the panel and (after Save)
      persists `occurredOn: '2026-03-15'`.
- [ ] `[browser]` Given the open picker, clicking `#edit-occurred-on-clear`
      sets `#edit-occurred-on` to empty and closes the panel; clicking Save
      shows `Date is required` in `#edit-error` and writes nothing; clicking
      `#edit-occurred-on-today` sets the input to the local today ISO date and
      closes.
- [ ] `[browser]` Given a typed invalid date `2026-02-30`, Save shows
      `Enter a valid date (YYYY-MM-DD)` and writes nothing.
- [ ] `[unit]` Given `app.css`, `.app-date-day.selected` uses
      `background-color: var(--buu-accent)` and `var(--buu-on-accent, #ffffff)`
      text; `.app-date-day.today` uses `var(--buu-surface-subtle)` and
      `var(--buu-border-strong)`; `.app-date-select` uses form tokens and no
      hard-coded blue; `.app-date-panel[hidden]` is `display: none`.
- [ ] `[e2e]` Given scenario `ux-refinements` opening the edit date picker in a
      real browser, then the selected day computed `backgroundColor` is the
      accent token color (`rgb(242, 100, 34)` light), not browser blue; today's
      cell uses the neutral token background (not blue); month select computed
      style has the app surface background/border radius; Clear is a styled
      `btn btn-sm btn-outline-secondary`; no page console/page errors.

### By tag card — `tests/reportWindow.test.js`, `tests/browser/reports.ui.test.js`, `tests/browser/ui-refresh.ui.test.js`

- [ ] `[unit]` Given `tagLegend.buildLegend` with 7 rows and expenses,
      `tags` has 4 rows (top 4 by expense), `showOthers` is true, `others`
      equals the sum of the remaining 3 (hidden), and `slices` are top 4 tags +
      Others + Untagged when untagged is non-zero; with 4 nonzero rows there is
      no Others; with `expanded: true` and 7 rows `tags` has 6 rows (top 6),
      `showCollapse` is true and `showOthers` is false.
- [ ] `[unit]` Given rows with `incomeMinor: 0` under `series: 'income'`, the
      zero-income row is omitted from `tags`/`slices`; under expense, tags with
      `expenseMinor: 0` are omitted; a zero row listed in
      `opts.filter.tags` remains in `tags` (active) but is omitted from
      `slices`; `untagged.show` is false when its series value is 0 and the
      untagged filter is inactive, true when active.
- [ ] `[unit]` Given `series: 'net'`, `buildLegend` falls back to expense
      behavior (no net-specific ordering/signed formatting); `formatValue`
      uses `money.formatMinor`.
- [ ] `[browser]` Given `#by-tag-card` with 7 tags and an untagged
      transaction, `#tag-series-toggle` has exactly 2 buttons (Expenses,
      Income; no Net); default shows 4 tag buttons
      (`#tag-legend button[data-filter-tag]` length 4), an `Others` button
      (`aria-expanded="false"`) whose value is the summed hidden tags, and one
      `Untagged` button; the doughnut has labels matching the top 4 tag names +
      `Others` + `Untagged` (6 slices max).
- [ ] `[browser]` Given the same card with 7 tags, clicking `Others` expands
      to the top 6 tag rows + `Show fewer` with no network request and no
      doughnut update (`updateCount` unchanged); clicking `Show fewer`
      collapses back to 4 + `Others`.
- [ ] `[browser]` Given a tag whose selected-series value is 0 (e.g. a tag with
      only income while Expenses is active), its legend button is absent and
      no `0` slice is present; switching to Income shows it; switching back
      hides it. `#tag-total` label is `Total Expenses` / `Total Income`; Net is
      absent from the card.
- [ ] `[browser]` Given an active tag/untagged filter whose selected series
      value is 0, its legend row stays visible and `.active`/`aria-pressed="true"`
      so it can be toggled off; it is not added as a zero doughnut slice.
- [ ] `[browser]` Given the yearly or monthly By tag card, clicking a doughnut
      tag slice (invoke the stored Chart.js `options.onClick({}, [{index}],
      chart)`) sets/toggles `?tags=<id>` exactly like the corresponding legend
      button (second click clears); clicking the Untagged slice toggles
      `?untagged=1`; clicking the Others slice expands/collapses the legend
      with no hash change, no fetch and no chart update.
- [ ] `[browser]` Given the monthly By tag card, the same 4 + Others + Untagged
      limit, zero hiding, two-series toggle and slice click behavior applies.
- [ ] `[browser]` Given an empty/zero selected series (only expense data while
      Income is active), `#tag-series-empty` reads `No Income by tag.`, no
      doughnut is created, `#tag-total` shows the zero formatted total, and no
      network request occurs on the toggle.
- [ ] `[e2e]` Existing `reports-charts` and `reports-live-updates` scenarios
      still paint the doughnut/line/bar canvases and update the doughnut in
      place after switching to Income; no page/console errors.

### Bench

- [ ] `[bench]` Given `bun run bench -- --profile=smoke --only=domain.tagRules.diff`,
      then the scenario completes and passes its existing budget with no budget
      change (tag-rules engine changed only validation/priority helpers).

### Manual checklist

- [ ] `[browser-manual]` On `#/login` at desktop width, the zero-knowledge
      block reads cleanly with the title on one line and the description below;
      no awkward icon/text squeeze.
- [ ] `[browser-manual]` Open the edit-transaction date picker in light and dark
      themes (when `017` is active): selected day, today, month/year dropdowns
      and Clear/Today buttons look native to the app in both themes.

## Task breakdown

1. **Sessions settings (frontend).** Update `templates/settings.hbs`,
   `templates/forget-device-modal.hbs`, and the helper copy in
   `views/settings.js`; update `tests/browser/settings.ui.test.js` for the
   canonical `Sign out` → `Forget device` order/labels/classes and modal copy;
   keep `#forget-device-button` id/disabled behavior.
2. **Login hero (frontend).** Update `templates/partials/auth-hero.hbs` with
   `.auth-hero-zk-body` / `.auth-hero-zk-title` / `.auth-hero-zk-text`; add CSS
   in `app.css`; update `tests/browser/vault.ui.test.js` and
   `tests/uiTokens.test.js`.
3. **Delete confirmations.** Add `templates/rule-delete-modal.hbs`; wire
   `rules.js` `openDeleteModal` with busy/error handling and update
   `rules-modals`; change `tags.js` `doDelete` to always open
   `tag-delete-modal` (no-rules copy) with busy/error handling; update
   `tag-delete-modal.hbs`; update `tagging.ui.test.js`,
   `pagination.ui.test.js`, `privacy.ui.test.js` assertions for confirmation
   clicks before mutation.
4. **Rule ordering & priority.** Remove drag/Priority from
   `rules-list.hbs`/`rule-form.hbs`/`rule-editor.js`; implement `moveRule` and
   global `isFirst`/`isLast` in `rules.js`; update `privacy.hbs` labels; update
   `util/tag-rules.js` (`MIN_PRIORITY=0`, non-negative validation,
   `nextPriority`, legacy current normalization) and `util/records.js`
   (legacy-readable lower bound, no practical upper bound); update
   `tests/tagRules.test.js`, `tests/records.test.js`,
   `tests/browser/pagination.ui.test.js`, `ui-refresh.ui.test.js`,
   `privacy.ui.test.js`.
5. **Tag Enter.** Update `tag-form.hbs` and `tags.js` with shared save routine,
   form/keydown Enter handling and busy spinner/guard; add browser tests in
   `tagging.ui.test.js`.
6. **Date picker.** Add `util/calendar.js` and `components/date-picker.js`;
   add `calendar` icon to `util/icons.js`; update `transaction-edit-modal.hbs`,
   `components/transaction-actions.js` (attach/destroy, date validation) and
   `app.css`; add `tests/calendar.test.js` and browser tests in
   `transactions.ui.test.js`; keep `#edit-occurred-on` value/id contract.
7. **By tag card.** Update `util/tag-legend.js` (TOP_N 4, zero filtering,
   expense/income only, `untagged.show`, `slices`), `templates/reports-yearly.hbs`
   and `reports-monthly.hbs` (remove Net), `partials/tag-legend.hbs`
   (`legend.untagged.show`), `components/chart.js` (`slices` + `onClick` +
   in-place callback update), and `views/reports.js` (shared legend/slice
   actions, in-place updates); update `tests/reportWindow.test.js`,
   `tests/browser/reports.ui.test.js`, `ui-refresh.ui.test.js`, and verify
   `bench/page.js` still renders the legend template.
8. **E2E scenario.** Add `tests/e2e/scenarios/ux-refinements.e2e.js` (id
   `ux-refinements`) covering the login hero title single-line layout and the
   real-browser date picker colors/styles; update `tests/e2e` expectations only
   where needed.
9. **Docs sync.** Update `AGENTS.md` and `docs/style-guide.md` (§Docs sync) and
   add revision notes to `002`, `007`, `011`, `012`.
10. **Verification.** Run scoped browser/unit tests while iterating, then full
    `bun test`; run `bun run e2e -- --only=ux-refinements` (and any changed
    existing scenarios, e.g. `reports-live-updates`/`reports-charts`); run
    `bun run bench -- --profile=smoke --only=domain.tagRules.diff` because
    `util/tag-rules.js` changed. Report whether bench was run and its result.

## Docs sync

- `AGENTS.md`:
  - Auth pages: new hero title/description copy and two-line layout; keep
    `#/setup` empty.
  - Settings/sessions: every row `Sign out` (secondary) then `Forget device`
    (danger outline); current row uses `#forget-device-button` (`Forget device`
    label) local-only; other rows `data-action="forget-device-remote"`; update
    helper copy.
  - Rules/tags: Move up / Move down order controls (no drag, no priority UI;
    internal non-negative priority), delete confirmations for rules and all
    tags, Enter submits tag form.
  - Transactions: custom themed date picker replaces native date input; keep
    `#edit-occurred-on`.
  - Reports By tag: Expenses/Income only, 4 + Others + Untagged (expandable
    legend; doughnut grouped), hide zero series rows except active filter,
    clickable slices matching legend.
- `docs/style-guide.md`:
  - Auth pages bullet: new `#auth-hero-zk` structure/copy; `.auth-hero-zk-title`
    single line.
  - Settings bullet: consistent session row actions (`Sign out` secondary →
    `Forget device` danger; current/local vs other/remote).
  - Redaction/Rules bullet: `Move up`/`Move down` row actions; no drag/priority
    column; rule delete modal; all deletes confirm.
  - Reports bullet: By tag card 4 + Others + Untagged, Expenses/Income only,
    zero hiding, clickable doughnut slices.
  - Forms/date picker: document `.app-date-field` / `.app-date-panel` /
    `.app-date-day` tokens (selected accent, today neutral, styled selects/Clear)
    and no native date input.
- Revision notes in `002` (ordering/priority/confirmations/tag Enter), `007`
  (By tag card supersessions), `011`/`012` (session row action labels/styles,
  login hero copy).

## Open questions

- None blocking. Decisions already confirmed by the user are recorded at the
  top of this spec. If `017` lands first, apply its dark tokens to the date
  picker/hero styles and swap hard-coded currency strings in updated tests to
  the account-currency formatter; behavior in this spec is currency-agnostic.
