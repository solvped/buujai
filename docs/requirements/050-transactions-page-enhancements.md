# 050 — Transactions page: add transaction, filters/search, range selection, amount colours

> Status: ready
> Owner: javascript-architect
> Depends on: `001-csv-import.md`, `003-reporting.md`,
> `005-transaction-editing.md`, `007-report-overview-refinements.md`,
> `008-list-pagination-and-actions.md`, `010-zero-knowledge-encryption.md`,
> `014-client-store-performance.md`, `016-report-live-updates.md`,
> `017-account-settings-theme-and-session-security.md`,
> `018-ux-refinements.md`, `020-modal-autofocus.md`,
> `036-mobile-and-small-screens.md`, `037-import-only-tagging-and-bulk-tags.md`,
> `038-mobile-layout-refinements.md`, `039-mobile-interactions-and-layout-fixes.md`,
> `040-transaction-comments.md`, `043-data-export-import.md`,
> `044-mobile-modal-back-month-cells-and-tag-colors.md`,
> `048-undo-last-action.md`, `docs/style-guide.md`, `AGENTS.md`.
> Revises (read `050` as authoritative where it differs):
> - `005` — manual transaction creation is now in scope (no longer import-only);
>   the edit modal template is reused in add mode (`#add-transaction-button`,
>   `New transaction`, `Transaction added`, 10-second undo).
> - `008` — transactions-page filters/search UI is now in scope; the list keeps
>   the existing `year`/`month`/`tagIds`/`untagged`/`q` hash keys, adds
>   `from`/`to`, defaults Year to the **current year** (with an explicit
>   `All years` option / `year=all` hash), and renders in place so search
>   typing keeps focus. The transactions list is filtered client-side in the
>   store as before.
> - `040` — `q` search now matches `title` **or** `comment`; the "Searching/
>   filtering by comment" non-goal is replaced.
> - `043` — `#transactions-tools-card`'s context line changes to `Filter
>   tools` and it now holds **only** the search/filter controls (search, Year/Month,
>   From/To date fields with pickers, tags/untagged, clear, count pill);
>   `#export-csv-button` moves out of the filter card into the All transactions
>   card header toolbar as a secondary `btn btn-sm btn-outline-secondary`
>   action left of the primary `#add-transaction-button`. The All transactions
>   header order is `#bulk-tag-button`, `#bulk-delete-button`,
>   `#export-csv-button`, `#add-transaction-button` (primary action
>   rightmost, matching Privacy's secondary-then-primary order). Export CSV
>   still exports all transactions and ignores filters/search.
> - `048` — creating a transaction is an undoable action: the success toast is
>   `Transaction added` with a 10-second **Undo** that deletes the new record.
> - `036`/`038`/`039` — row selection gains Shift-click range selection on all
>   widths without selecting row text (Shift+mousedown on a row is prevented
>   while ordinary mouse-drag text selection remains available); the mobile
>   filter toolbar wraps the added controls without horizontal overflow.
> - `AGENTS.md` and `docs/style-guide.md` — new transactions-page controls,
>   type-anywhere search, Shift range selection, and amount sign colours.
> Decisions confirmed with the user:
> - **Year defaults to the current year**; `All years` remains selectable.
> - Date filtering uses **both** report-style Year + Month controls and an
>   optional From / To inclusive date range with visible `From date` /
>   `To date` labels and the same custom date picker as the transaction modal;
>   all active filters combine with AND.
> - Type-anywhere search matches **title + comment**, case-insensitive.
> - Add transaction fields are **date, title, amount, comment**; saved as
>   `source: 'manual'` with no rule auto-tagging; undoable for 10 seconds.
> - `#add-transaction-button` sits **rightmost** in the All transactions header
>   (primary action last, consistent with Privacy's secondary-then-primary
>   order); `#export-csv-button` moves into the same header left of it so the
>   filter card only contains filters.
> - Amount colours: **transaction tables + report totals cards + monthly
>   overview month table**: positive green, negative red, zero neutral.
> - Shift-click range selection works on **all widths** and replaces the
>   current selection with the inclusive range from the anchor, like Windows
>   Explorer; Shift+mousedown on rows must not select/extend text selection,
>   while normal mouse-drag text selection stays available.

## Summary & motivation

The Transactions page is currently a read/filter-by-URL-only list: there is no
way to add a transaction by hand, no visible search or date/tag filters even
though the hash already supports some keys, no multi-row range selection, and
positive amounts are green while negative expenses have no red treatment. The
monthly overview and totals cards also colour only income, leaving the sign
convention inconsistent.

This spec adds:

- a primary **New transaction** action and add-mode reuse of the existing
  transaction modal;
- a visible filter card in `#transactions-tools-card` with search, year/month,
  From/To date range, tags, untagged, clear, and count;
- **type-anywhere search** on the Transactions page when no modal is open,
  matching title or comment;
- **Shift-click range selection** for transaction rows on all widths;
- consistent **amount sign colours**: positive green, negative red, zero
  neutral in both transaction tables and in reports' totals/month table.

Everything stays client-side over the encrypted store. No server route, API
endpoint, SQLite migration, record payload version, vault version, or new
runtime dependency changes.

## Goals

- Add a transaction from the Transactions page with validation identical to
  editing, `source: 'manual'`, a computed duplicate-detection fingerprint, no
  automatic rule tags, and a single-level 10-second undo.
- Show and edit transaction filters in `#transactions-tools-card`: search
  (`q`), year (default current year, `All years` selectable), month, `from`,
  `to` (visible labels + date pickers), tags (`tagIds`), `untagged`, Clear
  filters and a filtered count pill; keep filters in the `#/transactions` hash
  query. Move `#export-csv-button` to the All transactions header beside
  `#add-transaction-button`.
- Make typing anywhere on the Transactions page (no modal open, focus not in an
  editable field) start/focus the search input; filter by case-insensitive
  substring over title and comment.
- Support Shift-click/Shift-checkbox range selection across the visible page
  rows, replacing selection with the inclusive range from the anchor, at every
  width including stacked cards, without letting the browser select/extend row
  text during Shift clicks (normal text selection by mouse drag still works).
- Apply positive green / negative red / zero neutral consistently in the
  Transactions table, monthly report transaction table, report totals cards and
  monthly overview month tables (empty months stay muted).
- Preserve pagination, bulk tag/delete, comments, row actions, export CSV and
  zero-knowledge guarantees.

## Non-goals

- **No backend/API/schema/migration/record-format change.** No new endpoints,
  record kinds, server-side filtering or plaintext storage. No new dependency.
- **No rule evaluation on manual add or edit.** Tag rules remain import-only
  (`037`); a manually added transaction starts with `tags: []` and is tagged
  later via Edit tags.
- **No tag picker inside the add modal.** Tags are edited after creation with
  the existing Edit tags action.
- **No duplicate rejection on manual add.** Two records may share a fingerprint
  exactly as on edit; the fingerprint is still computed and stored.
- **No cross-page range selection.** Shift ranges only cover rows on the
  current page (max 50 visible rows); pagination/filter changes reset the
  anchor.
- **No new search fields elsewhere** (reports, tags, rules, settings) and no
  searching by tag names, amount, date text or import metadata on Transactions.
- **No global `user-select: none`** on rows/tables; text remains selectable via
  normal mouse drag and keyboard, only Shift+mousedown on rows is prevented.
- **No new chart colours, tag-chip colours or row-menu changes.** By-tag
  doughnut, tag legend and chart palettes stay as they are.
- **No multi-level undo, Ctrl/Cmd+Z, or undo of filter/search/pagination
  changes.** Only the created transaction record is undoable.
- **No native `<input type="date">`**; date inputs remain app-style text
  fields (`YYYY-MM-DD`), matching `018`.

## User stories & flows

- As a user, I want to add a cash purchase without exporting/importing a CSV,
  so that my reports stay complete.
- As a user, I want to find a transaction quickly by typing part of its title
  or note anywhere on the page.
- As a user, I want to narrow transactions by year/month, a date range, tags or
  untagged, and clear everything in one click.
- As a user, I want to select a run of transactions with Shift-click and then
  bulk tag or delete them.
- As a user, I want expenses to read red and income green consistently in
  lists and summary totals.

### Flow — add a transaction

1. On `#/transactions`, the All transactions card header `.app-toolbar` order
   is `#bulk-tag-button`, `#bulk-delete-button`, `#export-csv-button`
   (`btn btn-sm btn-outline-secondary`, text `Export CSV`), then
   `#add-transaction-button` (`btn btn-sm btn-primary`, text
   `New transaction`) last on the right. The primary action is rightmost,
   matching Privacy's secondary-then-primary order; bulk selection actions stay
   adjacent on the left.
2. Clicking `#add-transaction-button` opens `#transaction-edit-modal` in add
   mode:
   - title `New transaction`, submit button `#edit-submit` text
     `Add transaction`;
   - `#edit-occurred-on` = today's local ISO date (`calendar.todayIso()`),
   - `#edit-title` empty, `#edit-amount` empty, `#edit-comment` empty;
   - the existing custom date picker, modal autofocus and modal Back handling
     attach exactly as in edit mode (`modalFocus.show(modal, modalEl)`).
3. The user fills fields and clicks `#edit-submit` or presses Enter in a
   single-line field (Enter in `#edit-comment` inserts a newline).
4. Client validation matches edit mode (`005`/`040`):
   - `#edit-error` shows `Title is required` for blank title;
   - `money.parseAmountInput` errors are shown verbatim for invalid amounts;
   - `Date is required` for blank date and `Enter a valid date (YYYY-MM-DD)`
     for invalid calendar dates;
   - title max 512, comment max 2,000 normalized as in edit mode.
5. On valid submit the client:
   - calls `undo.clear()`;
   - builds the payload with `transactionsUtil.createTransaction(input, {
     currency: accountSettings.get().currency, now })`;
   - generates `id = crypto.generateRecordId()`;
   - persists with `store.save('transaction', Object.assign({ id }, payload))`
     (one encrypted PUT);
   - closes the modal, resets the list to page 1 (keeping active filters),
     clears the selection anchor and reloads the list.
6. Success calls `undo.offer` with message `Transaction added` and
   `run: () => store.remove(id)`, `refresh` reloading the list. Clicking Undo
   within 10 seconds deletes the created record, shows `Undone` and reloads.
7. Cancel closes the modal with no write and no request. A failed save keeps
   the modal open, re-enables controls and shows the error in `#edit-error`.

### Flow — search and type-anywhere

1. `#transactions-tools-card` contains `#transactions-search`: a
   `<input type="search">` with `aria-label="Search transactions"` and
   placeholder `Search transactions` inside the toolbar.
2. Typing in the input filters the list on each `input` event by
   case-insensitive substring over `title` **or** `comment` (trims nothing;
   an empty/whitespace query is passed as typed, matching as substring). The
   query is stored as hash `q` with `replaceState` (no history entry per
   keystroke), resets pagination offset 0 and clears selection/anchor; the
   input keeps focus and caret because only the list host re-renders.
3. When the Transactions view is mounted, no modal is open (no `.modal.show`
   and `document.body` does not have `modal-open`), focus is not inside an
   editable field (`input`, `textarea`, `select`, `[contenteditable]`) and no
   modifier key is held, pressing a printable single-character key other than
   Space:
   - prevents the key's default action,
   - sets `#transactions-search` value to that character (replacing any old
     query), focuses the input with caret at the end, and applies the search
     immediately.
4. While `#transactions-search` is focused, Escape clears a non-empty query
   and re-filters (keeping focus); Escape on an empty search blurs the input.
   Space and other keys typed into the focused search input behave normally.
5. Keys typed while a modal is open, while another input/select/textarea is
   focused, or with Ctrl/Meta/Alt are ignored by the type-anywhere handler.

### Flow — filters and hash state

1. `#transactions-tools-card` (`app-card app-filter-card`) keeps the context
   line `Filters` and `.app-toolbar` below it containing, in order:
   `#transactions-search`, Year select `#transactions-filter-year` (`All years`
   value `all`, then available years descending, current selected year
   included), Month select `#transactions-filter-month` (`All months` value
   `all` + January–December; disabled while Year is `All years`), two visible
   labelled date field groups:
   - `#transactions-filter-from` in `.app-date-field` with visible
     `<label class="app-filter-label" for="transactions-filter-from">From
     date</label>`, text input `placeholder="YYYY-MM-DD"`,
     `inputmode="numeric"`, `maxlength="10"`, a calendar toggle
     `#transactions-filter-from-toggle` and date picker panel
     `#transactions-filter-from-panel` (same markup/ids suffix pattern as
     `#edit-occurred-on` plus `-toggle`/`-panel`/`-prev`/`-month`/`-year`/
     `-next`/`-grid`/`-today`/`-clear`);
   - `#transactions-filter-to` with visible `<label
     class="app-filter-label" for="transactions-filter-to">To date</label>` and
     matching picker ids `#transactions-filter-to-toggle`/`-panel`/etc.;
   Tags dropdown `#transactions-filter-tags-toggle` /
   `#transactions-filter-tags-menu` with tag checkboxes `input[data-tag-id]`
   and `#transactions-filter-untagged` (`Untagged only`),
   `#transactions-clear-filters` (`Clear filters`,
   `btn btn-outline-secondary app-pill`) and `.app-count-pill#transactions-
   count-pill` (`N transaction(s)` pushed right with `ms-auto`).
   `#transactions-filter-error` (`.text-danger.small`, `role="alert"`) sits
   inside the card below the toolbar and is empty normally. `#export-csv-
   button` is **not** in this card.
2. Default state with no query: `year = current local year`
   (`Number(calendar.todayIso().slice(0, 4))`), `month=null` (All months,
   enabled because a year is selected), `from=null`, `to=null`, `tagIds=[]`,
   `untagged=false`, `q=''`; the list shows the current year's transactions on
   page 1. `All years` remains selectable; choosing it sets the effective year
   to `null` and disables Month.
3. Choosing a year sets `year` (an integer) and enables Month; choosing
   `All years` clears year and month, disables Month, and serializes
   `year=all` in the hash. Choosing a month requires a year and sets `month`
   1–12. Selecting tags updates `tagIds` (comma-separated in the hash, order
   of the sorted tag list); toggling `Untagged only` sets `untagged`
   (transactions keep the existing AND semantics between `tagIds` and
   `untagged`). The Tags button label is `Tags` or `Tags (N)`.
   Filter hash semantics: no `year` key = default current year;
   `year=all` = all years; `year=YYYY` = that year. Other years and all other
   keys serialize as before. Clear filters returns to the default state
   (current year, all other filters reset) and `#/transactions`.
4. From/To use the shared custom date picker (`components/date-picker.js`,
   generalized to accept an id prefix, default `edit-occurred-on`) attached to
   each `.app-date-field`: clicking the input or calendar toggle opens the
   theme-styled month/year/day grid panel, and choosing a day, `Today` or
   `Clear` writes the input and dispatches bubbling `input` + `change` events.
   The picker panel must not be clipped by the filter card/toolbar and must fit
   within the viewport on phone. From/To apply on `change` (blur, Enter, or a
   picker choice):
   - empty clears that bound;
   - a non-empty value must be a real calendar date matching `YYYY-MM-DD`,
     otherwise the input gets `is-invalid` + `aria-invalid="true"`, the error
     reads `Enter a valid date (YYYY-MM-DD)` and the filter is not applied;
   - if both are valid and `from > to`, the error reads
     `From date must be on or before To date`, both inputs are marked invalid
     and the range is not applied;
   - valid values clear the error/invalid state, update `from`/`to` (inclusive
     `occurredOn >= from` and `occurredOn <= to`) and combine with all other
     filters using AND.
5. Every filter change resets pagination offset 0, clears selection and the
   anchor, pushes the new `#/transactions?…` hash with `history.pushState`
   (except search input, which uses `replaceState`), and reloads; the filter
   card DOM is not re-created. Hash serialization uses keys in order `year`,
   `month`, `from`, `to`, `tagIds` (comma-joined), `untagged=1`, `q` via
   `URLSearchParams`, omitting inactive values. The default current year is
   omitted from the hash (or `year=all` for All years, `year=YYYY` for another
   year); choosing the current year explicitly keeps no year key.
6. `#transactions-clear-filters` resets every filter to defaults: current year,
   month null, from/to null, tagIds [], untagged false, q '', inputs cleared,
   error cleared; pushes `#/transactions`, resets pagination/selection/anchor
   and reloads the current year's transactions.
7. The view implements `update(hash)`: browser Back/Forward or external hash
   changes re-parse the hash (current-year default supplied), update control
   values (without remounting), reset pagination/selection/anchor and reload.
   Invalid hash values are tolerated: invalid year/month/from/to are dropped,
   month without a
   year means the current year (month with `year=all` or an invalid year is
   dropped), unknown keys ignored; a parsed `from > to`
   shows the range error and applies no range while keeping other valid
   filters.
8. With active filters (any filter differing from the default state) and zero
   results the table empty row reads
   `No transactions match your filters.`; with default state and zero rows it
   keeps `No transactions yet. Import a CSV first.`.

### Flow — Shift-click range selection

1. Plain click/tap on a transaction row (outside interactive targets) toggles
   that row's selection as before and sets `selectionAnchorId` to that row;
   changing a row checkbox sets the anchor to that row and toggles selection.
   `#select-all-transactions` selects/clears all visible page rows and clears
   the anchor.
2. Shift-click on a row or Shift-click on a row checkbox (event.shiftKey) when
   an anchor exists in the current `state.transactions`:
   - prevents the checkbox's own toggle,
   - finds the anchor index and clicked index in the displayed
     `state.transactions` order (newest first as rendered),
   - replaces `state.selected` with every transaction id between the two
     indices inclusive,
   - keeps the anchor unchanged and updates checkboxes, `tr.app-row-selected`
     and bulk button counts via `updateSelectionUi()`.
3. Shift-click with no visible anchor behaves like a plain click (toggles the
   clicked row and sets the anchor).
4. Shift+mousedown on a row text/cell (not an interactive target) calls
   `preventDefault()` on the `mousedown` event so the browser does not
   start/extend text selection during the Shift click; Shift+click still runs
   the range selection on `click`. Normal mouse-drag text selection (no Shift)
   and keyboard selection remain available; never add a global `user-select:
   none` to rows/tables.
5. Works at every width, including `≤ 1000px` stacked cards and phone; row
   clicks still ignore buttons/links/inputs/menus, and the 500ms hold/long-
   press popup behaviour on stacked rows is unchanged.
5. Pagination (`gotoPage`), any filter/search change, route update, successful
   bulk delete, single delete and add transaction reset/clear the anchor;
   `pruneSelection()` drops an anchor whose row is no longer visible.

### Flow — amount colours

1. Transaction rows in `#/transactions` and `#/reports/:year/:month` render
   the amount cell `.app-cell-amount` with:
   - `amountMinor > 0`: `text-success`,
   - `amountMinor < 0`: `text-danger`,
   - `amountMinor === 0`: neither colour class.
   Amount text/sign formatting stays `format.formatMinor` (`−$42.10`).
2. Report totals cards (`partials/totals-cards.hbs`, yearly and monthly):
   - Expenses value `.display-6` is `text-danger` (expenses are always a
     non-negative magnitude and read red),
   - Income value `.display-6` is `text-success`,
   - Net value `.display-6` gets `text-success` for `netMinor > 0`,
     `text-danger` for `netMinor < 0`, neither for `0`.
   - The Expenses card down-arrow `.stat-icon--expense` is red: add
     `.stat-icon--expense { background-color: var(--buu-danger-soft);
     color: var(--buu-danger); }` mirroring `.stat-icon--income`
     (`--buu-success-soft`/`--buu-success`); `.stat-icon--net` stays neutral.
   Live updates (`syncTotals`) update both text and Net classes in place.
3. Monthly overview tables (`partials/month-table.hbs` desktop and
   `partials/month-rows.hbs` narrow): non-empty month cells colour Expenses
   red, Income green, and Net by sign (green positive, red negative, neutral
   zero); empty month cells keep only `text-body-tertiary` (muted, no red/green
   class). Both layouts get the same class model.
4. No other amounts change colour: tag legend values, chart palettes, tag
   totals, pagination and form inputs stay as-is.

## Domain model

### Filter state

| Field | Type | Default | Notes |
| ----- | ---- | ------- | ----- |
| `year` | `number \| null` | current local year | Four-digit 1000–9999; `null` = All years; no `year` hash key resolves to the current year |
| `month` | `number \| null` | `null` | 1–12; only valid with `year` |
| `from` | `string \| null` | `null` | ISO `YYYY-MM-DD`, inclusive lower bound |
| `to` | `string \| null` | `null` | ISO `YYYY-MM-DD`, inclusive upper bound |
| `tagIds` | `string[]` | `[]` | Tag record ids, deduplicated |
| `untagged` | `boolean` | `false` | Untagged only |
| `q` | `string` | `''` | Raw search text; case-insensitive substring |

All active filters combine with AND. `from > to` is invalid and never applied
by the view; direct calls to `transactionsUtil.list` throw.

### New module `src/client/js/util/transaction-filters.js`

Pure AMD module with no store/DOM dependencies:

- `parse(hash, options?)` — parse the query after `?` from `#/transactions…`
  with `URLSearchParams` into a normalized filter object (table above).
  `options.defaultYear` (default current local year) is used when the `year`
  key is absent or invalid; `year=all` resolves to `year: null`. Values:
  - `year` kept only if a four-digit integer 1000–9999; `year=all` → `null`;
    absent/invalid → `options.defaultYear`;
  - `month` kept only if an integer 1–12 **and** a valid non-null year is
    present;
  - `from`/`to` kept only if strings matching `YYYY-MM-DD` that are real
    calendar dates (`calendar.parseIsoDate`); invalid values become `null`;
  - `tagIds` split on comma, trimmed, empty parts dropped, deduplicated;
  - `untagged` true for `1` or `true`;
  - `q` decoded string (empty when absent).
  Unknown keys are ignored; never throws.
- `serialize(filters, options?)` — query string starting with `?` or `''`;
  includes `year`, `month`, `from`, `to`, `tagIds=id,id`, `untagged=1`, `q`
  in that order, only when active; uses `URLSearchParams.toString()`. With
  `options.defaultYear` the year key is omitted when `filters.year ===
  options.defaultYear`; `filters.year === null` serializes `year=all`;
  otherwise `year=YYYY` (without options, any number serializes `year=YYYY`).
- `isEmpty(filters)` — true when none of the fields are active.
- `hasNonDefaultFilters(filters, defaultYear)` — true when any field differs
  from the default state (`year === defaultYear`, `month === null`,
  `from/to === null`, `tagIds.length === 0`, `untagged === false`, `q === ''`),
  used for the filtered-empty message.
- `toListParams(filters)` — object for `transactionsUtil.list` with only
  active keys (`year` when number, `month`, `from`, `to`, `tagIds`
  comma-joined, `untagged: true`, `q`); caller adds `limit`/`offset`.

### `util/transactions.js`

- `list(transactions, tags, params)` accepts two new optional params:
  - `from` / `to`: when present (not `undefined`/`null`/`''`) must be a valid
    real ISO `YYYY-MM-DD` string; otherwise throw
    `INVALID_DATE` (`422`) with message
    `from must be a valid ISO date (YYYY-MM-DD)` or the same for `to`.
    When both are present and `from > to`, throw `INVALID_DATE_RANGE` (`422`)
    with message `from must be on or before to`.
  - filtering is inclusive: `tx.occurredOn >= from` and
    `tx.occurredOn <= to`.
  - `q` matching changes from title-only to
    `String(tx.title).toLowerCase().indexOf(qLower) !== -1 ||
     String(tx.comment || '').toLowerCase().indexOf(qLower) !== -1`.
  - Existing `year`/`month`/`tagIds`/`untagged`/`limit`/`offset` validation and
    sorting are unchanged.
- New `createTransaction(input, options)`:
  - `input` is validated with `validateTransactionEdit` (same rules as edit:
    real ISO `occurredOn`, trimmed title 1–512, safe-integer `amountMinor`,
    optional comment normalized and max 2,000).
  - `options` = `{ currency, now? }`; `currency` must match `/^[A-Z]{3}$/`
    (else throw `INVALID_CURRENCY` `422` `currency must be a 3-letter
    uppercase code`); `now` defaults to `new Date().toISOString()`.
  - Returns a Promise resolving to a v-current (`upgrades.CURRENT_RECORD_VERSION`)
    transaction payload:
    ```js
    {
      v: upgrades.CURRENT_RECORD_VERSION,
      kind: 'transaction',
      occurredOn, title, amountMinor, currency,
      comment, // '' when absent
      fingerprint, // importUtil.fingerprint({ occurredOn, title, amountMinor, currency })
      source: 'manual',
      tags: [],
      createdAt: now
    }
    ```
  - `importBatchId` and `sourceRow` are omitted. No tag rules are evaluated.

### Amount tone mapping

| Value | Transaction cells | Totals Expenses | Totals Income | Totals Net | Month table Expenses/Income/Net (non-empty) | Empty month cells |
| ----- | ----------------- | --------------- | ------------- | ---------- | ------------------------------------------- | ----------------- |
| `> 0` | `text-success` | — | — | `text-success` | Net `text-success` | — |
| `< 0` | `text-danger` | — | — | `text-danger` | Net `text-danger` | — |
| `=== 0` | no colour | — | — | no colour | Net no colour | — |
| Expenses magnitude | — | `text-danger` + red `.stat-icon--expense` | — | — | Expenses `text-danger` | `text-body-tertiary` only |
| Income magnitude | — | — | `text-success` + green `.stat-icon--income` | — | Income `text-success` | `text-body-tertiary` only |

## API contract

**No change.** All transactions–page features operate on decrypted records in
the browser and persist through the existing encrypted records surface:
`api.records.put`, `api.records.batch`, `api.records.delete` via
`components/encrypted-store.js`. No new endpoint, route, query parameter,
schema migration, record kind, payload version or vault version is added.
Manual transaction creation uses one `PUT /api/records/:id` with an opaque
`{ id, iv, ciphertext }` envelope; no plaintext title, amount, date or comment
leaves the browser.

## CSV import

Unchanged. CSV import still creates `source: 'csv'` transactions with
import-batch linkage, fingerprints and rule tags (`001`/`037`/`043`). Manual
creation is additive and is not an import path.

## Tagging rule engine

Unchanged. Rules run only during CSV import (`037`). Manually created
transactions get `tags: []`; the add modal neither previews nor applies rules.
Tag assignment after creation uses the existing Edit tags action.

## Reporting

Reporting math, charts and tag filtering are unchanged. Only presentation
changes: transaction amount tones (transaction tables), report totals cards and
the monthly overview month tables use the sign colour mapping above. Live
report updates keep values and Net class in sync (`016`).

## UI spec

### Views, templates, modules

- `templates/transactions-list.hbs` becomes the stable page frame:
  - `<div id="transactions-alert"></div>`;
  - `<section class="app-card app-filter-card" id="transactions-tools-card">`
    with `.app-filter-context` text `Filters`, `.app-toolbar`
    (controls listed in §Flow — filters and hash state, including the
    labelled From/To `.app-date-field` date pickers) and
    `#transactions-filter-error`;
  - `<div id="transactions-list-host"></div>`;
  - `<div id="transactions-modals"></div>`.
- New partial `templates/partials/transactions-table-card.hbs` holds the All
  transactions `.app-card` (card head toolbar order `#bulk-tag-button`,
  `#bulk-delete-button`, `#export-csv-button`, `#add-transaction-button`;
  table; empty row; pagination). It is rendered into
  `#transactions-list-host` on every list refresh; the filter card is never
  replaced after mount and the date pickers are destroyed/re-attached safely
  when the list host re-renders (pickers live in the stable filter card and stay
  attached for the view lifetime, destroyed in `unmount`).
- `views/transactions.js` keeps `state.filters` (filter object), adds
  `state.selectionAnchorId`, binds tool-card events once (including
  `datePicker.attach(field, 'transactions-filter-from')` and
  `datePicker.attach(field, 'transactions-filter-to')`), re-renders only
  `#transactions-list-host` in `renderList()`, updates tool-card controls in
  `syncFilterControls()` (values, disabled Month, tag checkbox checked states,
  Tags button count, count pill, clear inputs/error, picker sync), implements
  `update(hash)` and registers/removes the document `keydown` type-anywhere
  listener in `mount`/`unmount`.
- `components/transaction-actions.js` exports `openCreateModal(opts)` sharing
  the edit modal template and validation; `transaction-edit-modal.hbs` gains
  `modalTitle`/`submitLabel` variables so edit mode keeps `Edit transaction` /
  `Save` and add mode uses `New transaction` / `Add transaction`.
- `views/reports.js` view models add `expense` booleans on transaction rows,
  `netClass` on totals, and `expenseClass`/`incomeClass`/`netClass` on month
  rows; `syncTotals` updates Net class in place.
- Templates updated: `transactions-list.hbs`, `transactions-table-card.hbs`,
  `partials/transactions-table.hbs`, `reports-monthly.hbs` (via shared table
  partial/model), `partials/totals-cards.hbs`, `partials/month-table.hbs`,
  `partials/month-rows.hbs`.
- CSS: reuse Bootstrap `text-success`/`text-danger` and existing
  `.app-filter-card`/`.app-toolbar`/`.app-filter-select`/`.app-pill` styles; add
  only input width rules for `.app-search-field` / `.app-filter-input`
  (search/date inputs share `--buu-control-height`, radius and phone full-width
  stacking). No new framework or dependency.

### Events / interactions

- `#add-transaction-button` click → `transactionActions.openCreateModal`.
- `#export-csv-button` click → existing `dataTransfer.exportCsv` flow
  (`043`), unchanged and still exports all transactions ignoring filters.
- Search input `input` → update `q`, replace hash, reset page/selection/anchor,
  reload list only.
- Document `keydown` → type-anywhere handler per flow; unmount removes listener.
- Year/Month changes, tag checkboxes, untagged checkbox, From/To `change`
  (including picker choices), Clear filters → update `state.filters`, validate
  range, sync controls, push hash, reset page/selection/anchor, reload.
- `mousedown` on `table.app-selectable-table tbody`: when `event.shiftKey` and
  target is not interactive and is inside `tr[data-transaction-id]`, call
  `event.preventDefault()` to suppress native text selection during Shift
  range clicks; row/checkbox click handler adds Shift range branch before
  plain toggle; `#select-all-transactions` clears anchor.
- Pagination and row actions continue to use `transactionActions` and reload
  via `load()`; modal container stays `#transactions-modals`.

### Mobile / small screens

- `≤ 1000px` `.app-filter-card .app-toolbar` stacks controls full-width as
  today; labelled From/To date field groups and picker panels fit without
  horizontal page overflow, keep 44px touch targets where existing rules
  apply, and search/date inputs respect `--buu-control-height`.
- Shift-click range works on stacked rows at all widths; the phone long-press
  popup and hold-selection suppression from `036`/`038` are unchanged.
  Shift+mousedown prevention applies to stacked rows too.
- All transactions header toolbar order on phone remains `#bulk-tag-button`,
  `#bulk-delete-button`, `#export-csv-button`, `#add-transaction-button`;
  buttons wrap within `.app-toolbar` without horizontal overflow.
- No stacked-table CSS changes for colors beyond the sign classes; Bootstrap
  `.text-danger`/`.text-success` apply on the `.app-cell-amount` cell.

## Edge cases

- Empty/whitespace `q`: substring as typed; whitespace-only `q` is active and
  matches only titles/comments containing that whitespace; Clear resets it.
- Unicode/case: `toLowerCase()` on title, comment and query; `q` with `&`, `+`,
  spaces round-trips through `URLSearchParams`.
- Invalid hash: bad year/month/dates/tagIds are tolerated (dropped); month
  without year dropped; invalid `from > to` shows the range error, applies no
  range, other filters still apply. Missing `year` resolves to current year;
  `year=all` is distinct from an invalid/missing year.
- Default current-year filter with zero rows: default state (no other filters)
  keeps `No transactions yet. Import a CSV first.`; choosing `All years` or
  any other filter makes the filtered-empty message apply.
- From/To picker panel near viewport edges: opens above/below as existing
  date picker does, stays inside viewport on phone; its Today/Clear buttons
  apply/clear the bound through the normal change handler.
- From/To inclusive on date strings; editing a transaction date across a bound
  removes it from the filtered list; undo refreshes and it reappears.
- Adding a transaction while filters exclude it still saves, toasts, and
  offers undo; the list stays filtered and may show no new row.
- Zero amount is neutral; JPY/whole-unit currencies use the same sign rules;
  negative display keeps the Unicode minus from `format.formatMinor`.
- Empty report month cells stay muted (`text-body-tertiary`) and never get
  `text-danger`/`text-success`; a month with transactions and zero net gets no
  sign class.
- Shift-click when anchor row was filtered out/paginated away falls back to a
  plain toggle; Shift clicking the anchor itself selects just that row
  (range of length 1) and replaces the previous selection.
- Shift-click on checkbox must not let the browser's native checkbox toggle
  add a second state; reader calls `preventDefault` and recomputes selection.
- Normal (non-Shift) mouse-drag text selection inside row title/comment/amount
  must keep working; only Shift+mousedown on a row is prevented, and no global
  `user-select: none` is added.
- Type-anywhere ignores Bootstrap modals (including idle warning, export
  confirm, edit/delete/bulk-tag/add modals), dropdown menus do not block
  typing, and Ctrl/Meta/Alt shortcuts and Space (when search unfocused) are not
  intercepted.
- Large filtered datasets remain bounded by the in-memory store list + 50-row
  page; search is O(n) on decrypted rows with no debounce/fetch.

## Acceptance criteria

Tag every criterion with its verification tier: `[unit]`, `[api]`,
`[browser]`, `[e2e]`, `[browser-manual]` or `[bench]` (see `AGENTS.md` §Browser
acceptance testing, §Real-browser e2e (015) and §Performance benchmarks (013)).

### Unit

- [ ] `[unit]` Given hashes with all filter keys, when `transactionFilters.parse`
      runs, then it returns the normalized filter object with `year`, `month`,
      `from`, `to`, `tagIds`, `untagged` and decoded `q`.
- [ ] `[unit]` Given `#/transactions` with no `year` key and `defaultYear: 2026`,
      when `parse` runs, then `year` is `2026`; given `year=all` then `year` is
      `null`; given invalid year `abc` then it falls back to `defaultYear`; given
      valid `year=2025` then `year` is `2025`.
- [ ] `[unit]` Given `month=4` and no `year` key, when `parse` runs, then
      `month` is `4` in the default year; with `year=all` or `year=abc` the
      month is dropped.
- [ ] `[unit]` Given invalid hash values (year `abc`, month `13`, invalid
      `from` date, empty tag parts), when `parse` runs, then it
      drops the invalid values without throwing, applies default year, and
      deduplicates `tagIds`.
- [ ] `[unit]` Given an active filter object, when `serialize` then `parse`
      runs, then the filter round-trips with keys in order `year`, `month`,
      `from`, `to`, `tagIds`, `untagged`, `q`; `isEmpty` is true for defaults
      and false for any active field; `serialize` omits the year equal to
      `defaultYear`, writes `year=all` for `null` and `year=YYYY` otherwise;
      `hasNonDefaultFilters` is false for default current-year state and true
      when year differs or any other filter is active.
- [ ] `[unit]` Given `transactionsUtil.list` with `from`/`to`, when rows exist
      on, before and after the bounds, then only rows with `occurredOn >= from
      && occurredOn <= to` are returned.
- [ ] `[unit]` Given `list({ from: '2026-02-30' })`, `list({ to: 'bad' })` and
      `list({ from: '2026-04-01', to: '2026-03-01' })`, when called, then they
      reject with `INVALID_DATE` and `INVALID_DATE_RANGE` respectively (422
      status) and messages from §Domain model.
- [ ] `[unit]` Given a transaction whose `title` does not contain the query but
      whose `comment` does, when `list({ q })` runs case-insensitively, then the
      transaction is returned; title-only matches still work and `q` combines
      with `year`/`month`/`from`/`to`/`tagIds`/`untagged` with AND.
- [ ] `[unit]` Given valid add input, when `transactionsUtil.createTransaction`
      runs with account currency, then it resolves to a payload with current
      `v`, `kind: 'transaction'`, trimmed title, normalized comment, computed
      SHA-256 fingerprint, `source: 'manual'`, `tags: []`, `createdAt`, no
      `importBatchId`/`sourceRow`, and no rule evaluation.
- [ ] `[unit]` Given invalid add input (blank title, invalid date, non-integer
      amount, comment > 2000, comment line endings), when `createTransaction`
      runs, then it rejects with the same validation codes as edit
      (`MISSING_TITLE`/`INVALID_DATE`/`INVALID_AMOUNT`/`COMMENT_TOO_LONG`) or
      normalizes CRLF→LF and trims comment.
- [ ] `[bench]` Given the scoped smoke run
      `bun run bench -- --profile=smoke --only=domain.transactions.list,domain.transactions.search`,
      when completed, then both scenarios pass their existing budgets with no
      budget changes (affected path: `util/transactions.js` list/search).

### Browser — add transaction

- [ ] `[browser]` Given `#/transactions`, when viewed, then the All
      transactions card-head `.app-toolbar` button order is
      `#bulk-tag-button`, `#bulk-delete-button`, `#export-csv-button`
      (`btn btn-sm btn-outline-secondary`, `Export CSV`), then
      `#add-transaction-button` (`btn btn-sm btn-primary`, `New transaction`)
      last on the right; `#export-csv-button` is not inside
      `#transactions-tools-card`.
- [ ] `[browser]` Given the add button is clicked, when the modal opens, then
      `#transaction-edit-modal` exists, its `.modal-title` is `New transaction`,
      `#edit-submit` is `Add transaction`, `#edit-occurred-on` is today's ISO
      date, `#edit-title`/`#edit-amount`/`#edit-comment` are empty and the
      primary field is focused (modal autofocus).
- [ ] `[browser]` Given an empty title in the add modal, when `#edit-submit` is
      clicked, then `#edit-error` shows `Title is required`, no record request
      occurs and the modal stays open.
- [ ] `[browser]` Given valid date/title/amount/comment in the add modal, when
      submitted, then exactly one encrypted `PUT /api/records/:id` is sent with
      no plaintext title/amount/comment, the stored record has
      `source: 'manual'`, `tags: []`, account currency, computed fingerprint
      and normalized comment, the modal closes, the row appears at the top of
      the list and the toast contains `Transaction added` with an `Undo` button.
- [ ] `[browser]` Given a just-added transaction, when its toast `Undo` is
      clicked within the window, then a delete request removes the record, the
      row disappears, and the toast contains `Undone`.
- [ ] `[browser]` Given the add modal open, when Cancel is clicked, then no
      record write/request occurs and the modal closes; given Enter in
      `#edit-title`/`#edit-amount`, the form submits, while Enter in
      `#edit-comment` inserts a newline.
- [ ] `[browser]` Given a previous undoable action toast, when a transaction is
      added, then the previous undo toast is replaced by `Transaction added`
      (single-level undo); a failed save keeps the modal open with the error
      and does not offer a new undo.

### Browser — search, filters and hash

- [ ] `[browser]` Given `#/transactions` with no query and current year YYYY,
      when viewed, then `#transactions-tools-card` has context `Filters`, a
      toolbar containing `#transactions-search`, `#transactions-filter-year`
      (YYYY selected by default; `All years` option present),
      enabled `#transactions-filter-month` (All months), labelled From/To date
      fields (`#transactions-filter-from`/`#transactions-filter-to` each in
      `.app-date-field` with visible `From date`/`To date` labels, toggle
      buttons and panels), `#transactions-filter-tags-toggle`,
      `#transactions-clear-filters` and `.app-count-pill` with
      `N transaction(s)`; `#transactions-filter-error` is empty and the list
      contains only YYYY transactions by default.
- [ ] `[browser]` Given no matching transactions in the default current year,
      when the list renders on default state, then the empty row reads
      `No transactions yet. Import a CSV first.`; selecting `All years` or
      adding any other filter with no matches reads
      `No transactions match your filters.`.
- [ ] `[browser]` Given the From/To date fields, when the toggle or input is
      clicked, then the shared `.app-date-panel` opens with month/year selects
      and day grid (same behavior as `#edit-occurred-on`), choosing a day or
      Today applies the ISO date and updates/filters the list, and Clear empties
      the bound; the panel is not clipped and stays within the viewport on
      phone.
- [ ] `[browser]` Given transactions with different titles and comments, when
      the user types in `#transactions-search`, then the list re-renders only
      matching rows (case-insensitive substring on title or comment), the
      input keeps focus (same DOM node), the count pill updates, pagination
      resets to page 1, and the hash contains the encoded `q` via
      `replaceState`.
- [ ] `[browser]` Given the Transactions page with no modal open and focus on
      the page body, when the user presses `c` then continues typing in the
      focused `#transactions-search`, then the search input receives `c` as its
      new value (replacing any old query), filters immediately, and further
      keys append normally.
- [ ] `[browser]` Given a modal is open (for example edit/export-confirm) or
      focus is inside `#transactions-search`, another input/select/textarea,
      or a modifier key is held, when the user types, then the type-anywhere
      handler does not steal the key; given the focus is on the page body and
      Space is pressed, the page does not start a search.
- [ ] `[browser]` Given a non-empty search, when Escape is pressed in
      `#transactions-search`, then the query clears, the hash `q` is removed,
      all rows return, and focus stays in the search input; Escape on an empty
      input blurs it.
- [ ] `[browser]` Given a year is selected in `#transactions-filter-year`, when
      changed to another year YYYY, then Month becomes enabled, the list filters
      to that year, the count pill updates, pagination/selection reset and the
      hash contains `year=YYYY` (current year serializes as no year key);
      choosing `All years` clears/disables Month, writes `year=all` and removes
      month from the hash; changing Month to a month filters to that month and
      adds `month=M`.
- [ ] `[browser]` Given valid From/To ISO dates, when entered and changed, then
      only transactions with `from <= occurredOn <= to` show (inclusive),
      combined with year/month/tags/untagged/search by AND, and hash contains
      `from`/`to`; when From is after To, then
      `#transactions-filter-error` reads `From date must be on or before To
      date`, both inputs have `is-invalid`/`aria-invalid="true"` and the range
      is not applied; invalid date text reads `Enter a valid date
      (YYYY-MM-DD)`.
- [ ] `[browser]` Given tags exist, when the Tags dropdown is opened and a tag
      checkbox and/or `Untagged only` is toggled, then the Tags button label
      shows `Tags (N)`, the list filters accordingly, the dropdown stays
      usable (filter card not re-rendered), and the hash contains `tagIds`
      and/or `untagged=1`.
- [ ] `[browser]` Given any active filters/search, when
      `#transactions-clear-filters` is clicked, then all controls reset to
      defaults (current year YYYY selected, enabled All months, empty
      From/To/search, unchecked tags/untagged, error cleared), the hash becomes
      `#/transactions`, page resets and current-year transactions show.
- [ ] `[browser]` Given active filters and zero matching rows, when the list
      renders, then the table row reads
      `No transactions match your filters.`; with default state and no rows it
      keeps `No transactions yet. Import a CSV first.`
- [ ] `[browser]` Given a filtered hash, when the view is mounted or browser
      Back/Forward fires `update(hash)` (or pushState entries are traversed),
      then control values and the list reflect the hash without remounting the
      filter card; invalid hash values are dropped without crashing and an
      invalid range shows the range error; missing year defaults to current
      year and `year=all` shows all years.
- [ ] `[browser]` Given an invalid range in the hash (`from` > `to`), when the
      view loads, then other valid filters still apply, the range is ignored,
      and `#transactions-filter-error` shows the range message.

### Browser — Shift range selection

- [ ] `[browser]` Given 5 visible rows, when row 1 is clicked then Shift-click
      row 4 (row text, not an interactive target), then rows 1–4 are selected
      (`tr.app-row-selected`, checkboxes checked), row 5 is not, and both bulk
      buttons show `(4)`.
- [ ] `[browser]` Given rows 2 and 5 selected, when Shift-click row 3 with
      anchor row 2, then selection becomes exactly rows 2–3 (replaces previous
      selection), not rows 4–5.
- [ ] `[browser]` Given an anchor row 1, when Shift-clicking row 3's checkbox,
      then the native checkbox toggle is prevented and selection becomes rows
      1–3; plain checkbox clicks still toggle single rows and update the
      anchor; `#select-all-transactions` selects all visible rows and clears
      the anchor.
- [ ] `[browser]` Given stacked width `390` (happy-dom `createEnv({ width: 390 })`),
      when the Shift-click range flow is performed on stacked rows, then the
      same 1–4 selection state and bulk counts hold; with no anchor a
      Shift-click behaves like a plain toggle and sets the anchor.
- [ ] `[browser]` Given a selected range and anchor, when pagination, a filter
      change, search, add transaction, or delete clears/prunes rows, then the
      selection/anchor reset as specified and a stale anchor cannot select
      hidden rows.
- [ ] `[browser]` Given a row text cell, when a Shift `mousedown` is dispatched
      on it, then the mousedown event's `defaultPrevented` is true (native text
      selection suppressed); the following Shift `click` still selects the
      range; a non-Shift `mousedown` is not prevented and rows/tables have no
      `user-select: none` rule.

### Browser — amount colours and report presentation

- [ ] `[browser]` Given transactions with amountMinor `-4210`, `5000` and `0`
      on `#/transactions`, when rows render, then `.app-cell-amount` classes are
      respectively `text-danger`, `text-success` and neither, in both the
      Transactions table and the monthly report transaction table
      (`#monthly-transactions-card`).
- [ ] `[browser]` Given a yearly or monthly report with expense, income and
      positive/negative/zero net, when totals cards render, then the Expenses
      `.display-6` has `text-danger`, Income has `text-success`, the Expenses
      card `.stat-icon--expense` has the red expense stat-icon rules
      (mirroring `.stat-icon--income` green), and Net has `text-success` /
      `text-danger` / neither by sign; after a live transaction edit that
      changes net sign, `syncTotals` updates the Net class in place.
- [ ] `[browser]` Given the yearly overview month table and the narrow month-
      rows table, when a month has expense/income/net transactions, then
      non-empty Expenses cells are `text-danger`, Income `text-success`, Net
      sign-coloured, while empty month cells have `text-body-tertiary` and no
      red/green sign class.
- [ ] `[browser]` Given existing transaction/comments/pagination/bulk/export
      flows, when this spec is implemented, then `#export-csv-button` lives in
      the All transactions header left of `#add-transaction-button` with
      classes `btn btn-sm btn-outline-secondary`, exports all transactions via
      the existing confirmation flow ignoring filters/search, bulk buttons stay
      left of export/new in the same header, and all existing tests are updated
      or pass.

### E2E

- [ ] `[e2e]` Given scenario `transactions-page` in
      `tests/e2e/scenarios/transactions-page.e2e.js`, when run at desktop and
      phone viewports, then the filter card (`Filters`) controls render without
      page horizontal overflow, header button order is bulk tag, bulk delete,
      Export CSV, New transaction, real computed `.text-danger`/`.text-success`
      colours differ on negative/positive amount cells and totals/month table
      cells, the Expenses `.stat-icon--expense` computed colours match the
      danger tokens (`--buu-danger-soft` / `--buu-danger`) and are the red
      opposite of the green `.stat-icon--income`, the add modal is full-screen
      on phone and saves a visible encrypted transaction, type-anywhere search
      focuses and filters the list, the From/To date picker panels open and stay
      in the viewport, and a real Shift+mousedown/click across row text leaves
      `window.getSelection().toString()` empty while rows are range-selected
      (and ordinary drag selection still selects text).
- [ ] `[e2e]` Given the updated `data-export-import` scenario, when it checks
      the phone All transactions header, then its expected toolbar buttons are
      `bulk-tag-button`, `bulk-delete-button`, `export-csv-button`,
      `add-transaction-button` in that order, and the tools card
      (`Filters`) holds no export button.

### Browser-manual

- None. Sign colours and layout are covered by `[browser]`/`[e2e]`.

## Task breakdown

1. **Docs/spec alignment:** update `AGENTS.md` and `docs/style-guide.md` for
   the new Transactions controls (`Filters` filter card, default current year,
   labelled From/To with date pickers, header order with Export CSV left of
   rightmost New transaction, Shift range selection without text selection,
   amount sign colours, comment search); add
   `Revised by 050-transactions-page-enhancements.md` notes to `005`, `008`,
   `040`, `043`, `048` (and `036`/`038` if selection/toolbar wording needs it).
2. **Backend:** none.
3. **Frontend utilities:**
   - update `src/client/js/util/transaction-filters.js` (`parse`/`serialize`
     default-current-year options + `year=all`, `isEmpty`,
     `hasNonDefaultFilters`, `toListParams`) with unit tests;
   - extend `util/transactions.js` `list` for `from`/`to` validation/filtering
     and title+comment `q`, and add `createTransaction` with unit tests;
   - generalize `components/date-picker.js#attach` to accept an id prefix
     (default `edit-occurred-on`) so the filter From/To fields reuse the modal
     picker, and add a reusable date-field partial/markup.
4. **Frontend components/views/templates:**
   - split `transactions-list.hbs` frame + new
     `partials/transactions-table-card.hbs` and render list host in place;
   - change filter card context to `Filters`; add search/filter controls,
     visible From/To labels and date pickers, default current year + All years
     (`year=all`), `update(hash)`, hash sync, type-anywhere listener, in-place
     `syncFilterControls`, Shift range selection/anchor and mousedown
     text-selection suppression;
   - move `#export-csv-button` to the All transactions header left of
     `#add-transaction-button` (header order bulk-tag, bulk-delete, export,
     add-transaction) and update its class to `btn btn-sm btn-outline-secondary`;
   - add `transactionActions.openCreateModal`, modal template variables and
     undo offer; keep edit behavior and ids intact;
   - add amount tone fields to `views/transactions.js`, `views/reports.js`
     models, and templates (transactions tables, totals cards, month table,
     month rows), updating live `syncTotals`.
5. **CSS:** add `.stat-icon--expense` red tokens mirroring
   `.stat-icon--income`, visible `.app-filter-label`, search/date input sizing,
   date picker panel sizing/viewport fit in the filter toolbar, and phone
   stacking tweaks (reuse existing tokens/classes); never `user-select: none`
   on rows/tables.
6. **Browser tests:** add/extend `tests/browser/transactions.ui.test.js` (or a
   new `transactions-page.ui.test.js`) covering every `[browser]` criterion,
   update `mobile.ui.test.js`/`data-transfer.ui.test.js` expectations for the
   `Filters` card and header order/classes, update report tests for new amount
   classes.
7. **E2E:** update `tests/e2e/scenarios/transactions-page.e2e.js` (id
   `transactions-page`) for default current year, date pickers, header order,
   and real Shift-click no-text-selection; update
   `tests/e2e/scenarios/data-export-import.e2e.js` header expectations.
8. **Bench:** run `bun run bench -- --profile=smoke --only=domain.transactions.list,domain.transactions.search`
   and report results; no budget changes.
9. **Verification:** run scoped browser tests, `bun test`, scoped e2e
   `bun run e2e -- --only=transactions-page,data-export-import`, and the smoke
   bench; report any unverified tier with exact commands.

## Open questions

- None. Spec number `050` reserved because `049` is pending elsewhere.
