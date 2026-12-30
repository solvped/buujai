# 008 — List pagination & consistent transaction actions

> Status: implemented
> Owner: javascript-architect
> Depends on: `002-tagging-rules.md`, `005-transaction-editing.md`,
> `006-ui-refresh.md`, `007-report-overview-refinements.md`
> Supersedes, in part: `003-reporting.md` §Non-goals / §Monthly detail (the
> monthly report transaction list is no longer read-only; its `Open` link is
> replaced by Edit / Edit tags / Delete), `005-transaction-editing.md`
> §Non-goals (editing from the monthly report is now in scope via the shared
> row actions), and `006-ui-refresh.md` §006.4/§006.6 list/toolbar details
> where contradicted below.
> Related: `007-report-overview-refinements.md` (monthly template structure,
> `#monthly-transactions-card`, empty-month behaviour).
> Revised by `050-transactions-page-enhancements.md` — transactions-page
> filters/search UI is now in scope (search, Year/Month, From/To, tags,
> untagged, clear, count pill in `#transactions-tools-card`); hash keys add
> `from`/`to`; the list renders in place so typing keeps focus; Shift-click
> range selection selects rows on the current page; add transaction lives in
> the All transactions header. Server-side filter/search non-goals and no
> search-box non-goal are replaced for this client-side feature.

## Summary & motivation

The monthly report's transaction list is paginated, but the main Transactions
page, the Tags page, and the Rules page render every row on one long table with
no pager. The monthly report list also exposes a single "Open" link, so editing
or deleting a transaction found in a report requires jumping to the Transactions
page. Consistency between the two lists is also weakened: the transactions list
has Edit / Edit tags / Delete row actions while the report list has "Open".

This spec:

- adds **50-row pagination** to Transactions (server-side using the existing
  `limit`/`offset` API), Tags and Rules (client-side over the full list, which
  must stay in memory for the merge target picker and full-order rule
  reorder), using one shared footer partial matching the monthly report pager;
- replaces the report's "Open" link with the **same row actions** as the
  Transactions page (Edit, Edit tags, Delete) wired through a shared component,
  with a refetch of the report after each mutation.

No backend API changes are needed and no new dependency is added.

## Goals

- Paginate the Transactions page at 50 rows with `limit`/`offset` and
  Previous/Next controls; keep the existing hash-query filters (`year`,
  `month`, `tagIds`, `untagged`, `q`) applied to every page.
- Paginate Tags and Rules at 50 rows per page client-side, preserving the full
  lists in view state so the merge modal can still pick any tag and
  drag-and-drop rule reorder still submits the complete ordered id list.
- Add one shared `partials/pagination.hbs` footer (`#page-prev`, `#page-next`,
  `pageStart–pageEnd of total`) used by monthly report transactions,
  Transactions, Tags, and Rules; hide the footer when `total === 0`.
- Handle page clamping after mutations that empty the current page.
- Replace the monthly report table's `Open` link with the Actions cell
  (`Edit`, `Edit tags`, `Delete`) used by the transactions list, with the same
  `btn-group.btn-group-sm`, button classes, `data-action` hooks, confirmation
  text, client validation, busy states, and success toasts.
- Extract the transaction action flows into `js/components/transaction-actions.js`
  reused by `views/transactions.js` and `views/reports.js` so both lists behave
  identically; refetch the current monthly report after edit/delete/tag changes.
- Keep all existing DOM hooks and behaviour for transactions editing/deletion,
  tags, and rules tests.

## Non-goals

- **Backend pagination for `GET /api/tags` or `GET /api/tag-rules`.** Their
  responses stay full lists; the views paginate locally (datasets are small and
  merge/reorder need the full list).
- **Editing transaction `currency`, `source`, import fields, or bulk edit/retag.**
- **Bulk delete from the monthly report.** The report table has no checkbox
  column and no bulk action; only single-row Edit / Edit tags / Delete.
- **Deep-linking to a page number.** Page offset stays view state (not in the
  URL); changing filters or remounting starts at page 1.
- **Server-side sorting/filtering changes on tags/rules, search boxes, or new
  endpoints.**
- **Changing report aggregation math, tag semantics, or pagination defaults.**
  Existing `GET /api/transactions` validation and response shape are unchanged.
- **Editing from the yearly overview.** Only monthly report transaction rows
  gain row actions.
- **New dependencies or a build step.**

## User stories & flows

- As a user with hundreds of transactions, I want pages of 50 with Previous/Next
  so the Transactions page loads and scans quickly.
- As a user with many tags or rules, I want the same pager there too.
- As a user, I want the pagination footer to look and read the same everywhere
  (`1–50 of 412` + Previous/Next).
- As a user, I want to fix, tag, or delete a transaction directly from a
  monthly report without leaving the report, using the same buttons and modals
  as the Transactions page.
- As a user, I want deleting the last row on the last page to take me back to
  the previous page instead of showing an empty table.

### Flow — Transactions page pagination

1. Opening `#/transactions` mounts the view and loads page 1:
   `api.transactions.list({ year?, month?, tagIds?, untagged?, q?, limit: 50, offset: 0 })`.
2. The template renders the current page's rows and, when `total > 0`, the
   shared pagination footer inside the table's `.app-card` below
   `.table-responsive`.
3. `#page-prev` is disabled when `offset === 0`; `#page-next` is disabled when
   `offset + items.length >= total`.
4. Clicking Next/Previous updates `state.page.offset` (`±50`), clears the row
   selection (a new page has different rows), refetches, and re-renders. Row
   checkboxes, `#select-all-transactions`, and `#bulk-delete-button` operate on
   the current page only.
5. After an edit/delete/bulk delete refetch, if `total > 0` and the current
   `offset >= total`, clamp `offset` to the last page start
   (`Math.floor((total - 1) / limit) * limit`) and refetch once; if `total ===
   0`, render the existing empty-state row and no footer.
6. Query-string filters (`#/transactions?year=2026&month=3&tagIds=3&untagged=1&q=cafe`)
   are parsed on mount and included on every page request; pagination reflects
   the filtered `total`.

### Flow — Tags page pagination

1. `#/tags` calls `api.tags.list({ withCounts: true })` once and keeps the
   complete `state.tags` array (needed by the merge target picker).
2. The template renders `state.tags.slice(offset, offset + 50)` and, when
   `state.tags.length > 0`, the shared pagination footer.
3. Previous/Next update `state.page.offset` and re-render the table (no API
   request); row action wiring is re-bound.
4. After create/edit/delete/merge, `refresh()` refetches the full list, clamps
   the offset to the last valid page if needed, and re-renders; the merge modal
   still offers every tag beyond the current page.

### Flow — Rules page pagination

1. `#/rules` calls `api.tagRules.list()` once and keeps the complete
   `state.rules` array (needed for `POST /api/tag-rules/reorder`, which requires
   all existing ids in order).
2. The template renders the page slice (`rules.slice(offset, offset + 50)`) and,
   when `state.rules.length > 0`, the shared pagination footer.
3. Previous/Next update the offset and re-render (no API request), re-binding
   row actions (edit/delete/toggle/drag).
4. Creating, editing, deleting, toggling, reordering, or re-applying a rule
   reloads the full list and preserves the current page offset, clamping it if
   the page became empty. Drag-and-drop on the visible page computes the new
   global order from the full `state.rules` id list and sends all ids to
   `api.tagRules.reorder({ ids })`.

### Flow — Edit / Edit tags / Delete from the monthly report

1. Each row in `#monthly-transactions-card` has `data-transaction-id` and an
   Actions cell with the same buttons as the transactions page: Edit
   (`data-action="edit-transaction"`), Edit tags (`data-action="edit-tags"`),
   Delete (`data-action="delete-transaction"`), in that order. There is no
   `Open` link, no checkbox column, and no bulk action.
2. Clicking Edit opens `#transaction-edit-modal` prefilled from the row; Save
   validates client-side exactly as in `005`, calls
   `api.transactions.update(...)`, closes the modal, shows toast
   "Transaction updated", and refetches the current monthly report page
   (preserving offset, clamped if needed). The date may move the transaction out
   of the month, so totals/rows refresh from the server.
3. Clicking Edit tags opens `transaction-tags-editor` (via
   `tag-chips.openEditor`), saves via `api.transactions.setTags(...)`, updates
   nothing in place silently; after save the view refetches the monthly report so
   the row chips and `byTag`/`untagged` breakdown reflect the change.
4. Clicking Delete opens `#transaction-delete-modal` with the exact text
   "Delete this transaction? This cannot be undone."; Confirm calls
   `api.transactions.delete({ id })`, closes the modal, shows toast
   "Transaction deleted", and refetches the monthly report; if the month is now
   empty the `007` empty-month state renders (filter + totals cards + empty
   state, no table).
5. Delete errors are shown in `#reports-alert`; edit errors stay in `#edit-error`
   with the modal open; tag-editor errors stay in `#transaction-tags-alert` —
   the same behavior as the Transactions page.
6. The shared action component renders modals into a container passed by the
   view: `#transactions-modals` on `#/transactions` and `#reports-modals` on the
   reports views (present in `reports-monthly.hbs`; also harmless in
   `reports-yearly.hbs`).

## Domain model

No changes to tables, columns, indexes, or validation. Existing service
functions (`updateTransaction`, `deleteTransaction`, `deleteTransactions`) and
tag engine are reused unchanged.

## API contract

No endpoint or response changes. Existing contracts used:

### `GET /api/transactions` (already paginated)

- **Frontend call:** `api.transactions.list({ year, month, tagIds, untagged, q, limit, offset })`
- **Query:** `limit` default `50`, max `200`; `offset` default `0`. The frontend
  now explicitly sends `limit: 50` and `offset` from view state.
- **Response `200`:** `{ "data": { "items": [...], "total": 412, "limit": 50, "offset": 0 } }`
  (unchanged from `002`). `total` is the filtered total across all pages.
- **Errors:** unchanged (`INVALID_YEAR`, `INVALID_MONTH`,
  `INVALID_TAG_FILTER`, `INVALID_PAGINATION`).

### `GET /api/tags` and `GET /api/tag-rules` (unchanged)

- Responses remain `{ items, total }` full lists. The UI paginates locally;
  no query parameters are added.

### Mutation endpoints (unchanged)

`PUT /api/transactions/:id`, `PUT /api/transactions/:id/tags`,
`DELETE /api/transactions/:id`, `POST /api/transactions/bulk-delete`,
`POST /api/tag-rules/reorder`, and tag/rule CRUD are unchanged. The monthly
report uses the same single-transaction endpoints as the Transactions page.

## UI spec

### Shared pagination partial (`templates/partials/pagination.hbs`)

```hbs
<div class="d-flex justify-content-between align-items-center mt-3" data-pagination>
  <span class="text-body-secondary">{{pageStart}}–{{pageEnd}} of {{total}}</span>
  <div class="btn-group">
    <button type="button" class="btn btn-outline-secondary btn-sm" id="page-prev" {{#unless hasPrev}}disabled{{/unless}}>Previous</button>
    <button type="button" class="btn btn-outline-secondary btn-sm" id="page-next" {{#unless hasNext}}disabled{{/unless}}>Next</button>
  </div>
</div>
```

- Rendered inside the table card after `.table-responsive` only when
  `total > 0`.
- View model fields: `pageStart` (`items.length ? offset + 1 : 0`), `pageEnd`
  (`offset + items.length`), `total`, `hasPrev` (`offset > 0`), `hasNext`
  (`offset + items.length < total`).
- Because only one routed view is mounted at a time, the `#page-prev` /
  `#page-next` ids are reused on every paginated view (monthly report,
  transactions, tags, rules). Existing monthly report tests continue to find
  them inside `#monthly-transactions-card`.
- Views that use the partial must include `'hbs!templates/partials/pagination'`
  in their RequireJS dependency list so the partial is registered.

### Pagination utility (`js/util/pagination.js`)

New pure AMD module for shared page math:

```js
define(function () {
  'use strict';
  var PAGE_SIZE = 50;
  function clampOffset(total, limit, offset) { /* 0 when total <= 0; else if offset >= total -> floor((total-1)/limit)*limit; else max(0, offset) */ }
  function pageModel({ total, limit, offset, itemCount }) { /* { pageStart, pageEnd, hasPrev, hasNext, total } */ }
  return { PAGE_SIZE, clampOffset, pageModel };
});
```

- `PAGE_SIZE = 50`.
- `clampOffset(0, 50, 100) === 0`; `clampOffset(51, 50, 50) === 50`;
  `clampOffset(50, 50, 50) === 0`; `clampOffset(120, 50, 100) === 100`.
- `pageModel` returns `pageStart = itemCount ? offset + 1 : 0`,
  `pageEnd = offset + itemCount`, `hasPrev = offset > 0`,
  `hasNext = offset + itemCount < total`.
- Used by transactions/tags/rules (and optionally the monthly report view to
  keep the math identical).

### Transactions view (`views/transactions.js`, `templates/transactions-list.hbs`)

- State gains `page: { limit: 50, offset: 0 }` and `total: 0`; existing
  `transactions`, `tags`, `selected`, `editing`, `pendingDelete`, `busy`
  remain.
- `listParams()` returns the parsed hash-query filters plus
  `limit: state.page.limit, offset: state.page.offset` (replacing the fixed
  `limit: 100`).
- `load()` stores `data.total`; if `items.length === 0 && total > 0 &&
  offset >= total`, clamps offset and refetches once before rendering.
- Template adds `{{#if total}}{{> pagination}}{{/if}}` inside `.app-card`
  after `.table-responsive`; header (`.app-card-head` with `#bulk-delete-button`)
  and table columns/actions stay exactly as in `005`/`006`.
- `#page-prev` / `#page-next` call `gotoPage(offset ∓ limit)` (clamped to
  `>= 0`), clear `state.selected`, and refetch; selection remains per current
  page.
- Empty list (`total === 0`) keeps the existing in-table row
  `No transactions yet. Import a CSV first.` and renders no footer.
- `views/transactions.js` is refactored to use the shared
  `js/components/transaction-actions.js` for edit/tag/delete modals while
  preserving every existing hook, toast, modal id, and validation message.

### Tags view (`views/tags.js`, `templates/tags-list.hbs`)

- State gains `page: { limit: 50, offset: 0 }`; `state.tags` continues to hold
  the full list from `api.tags.list({ withCounts: true })`.
- `render()` computes the page slice and pagination model with
  `pagination.pageModel` / `pagination.clampOffset`, passes `tags: pageSlice`
  and footer fields, and renders the existing card header (`#new-tag`) plus
  `{{#if total}}{{> pagination}}{{/if}}` after `.table-responsive`.
- Previous/Next update the offset and re-render (no network request), re-binding
  `tr[data-tag-id]` row actions.
- After mutations in `refresh()`, clamp the offset to the new last page before
  rendering; merge target options still come from the full `state.tags`.
- Empty state row (`No tags yet.`) and no footer when `total === 0`.

### Rules view (`views/rules.js`, `templates/rules-list.hbs`)

- State gains `page: { limit: 50, offset: 0 }`; `state.rules` continues to hold
  the full ordered list from `api.tagRules.list()`.
- `render()` renders the page slice, the existing card header
  (`#reapply-button` + `#new-rule`) and table (`#rules-table`, drag handle,
  `data-action="toggle"`, edit/delete), plus
  `{{#if total}}{{> pagination}}{{/if}}` after `.table-responsive`.
- Previous/Next update the offset and re-render (no network request), re-binding
  row events/drag handlers.
- `findRule(id)` searches the full list; `reorder(fromId, toId)` computes the
  global order from `state.rules` (all ids) and calls
  `api.tagRules.reorder({ ids })`; after every mutation `load()` keeps the
  current page offset, clamps it if the page emptied, and renders.
- Empty state row (`No rules yet.`) and no footer when `total === 0`.

### Monthly report transactions table (`templates/partials/transactions-table.hbs`)

Replace the `Open` column with an `Actions` column matching the transactions
list row actions (see `006.6`):

```hbs
<div class="table-responsive">
  <table class="table table-sm table-hover align-middle">
    <thead>
      <tr>
        <th>Date</th>
        <th>Title</th>
        <th class="text-end">Amount</th>
        <th>Tags</th>
        <th class="text-end">Actions</th>
      </tr>
    </thead>
    <tbody>
      {{#each transactions}}
        <tr data-transaction-id="{{this.id}}">
          <td class="text-nowrap">{{this.occurredOn}}</td>
          <td>{{this.title}}</td>
          <td class="text-end text-nowrap{{#if this.income}} text-success{{/if}}">{{this.amountDisplay}}</td>
          <td><span data-tags-for="{{this.id}}">{{#each this.tags}}{{> tag-chip}}{{/each}}</span></td>
          <td class="text-end text-nowrap">
            <div class="btn-group btn-group-sm">
              <button type="button" class="btn btn-sm btn-outline-secondary" data-action="edit-transaction" data-transaction-id="{{this.id}}">Edit</button>
              <button type="button" class="btn btn-sm btn-outline-secondary" data-action="edit-tags" data-transaction-id="{{this.id}}">Edit tags</button>
              <button type="button" class="btn btn-sm btn-outline-danger" data-action="delete-transaction" data-transaction-id="{{this.id}}">Delete</button>
            </div>
          </td>
        </tr>
      {{/each}}
      {{#unless transactions.length}}
        <tr><td colspan="5" class="text-body-secondary text-center py-3">No transactions.</td></tr>
      {{/unless}}
    </tbody>
  </table>
</div>
```

- Remove the `link` property (the old `#/transactions?...` Open href) from the
  monthly transaction view model in `views/reports.js`; keep `id`, `occurredOn`,
  `title`, `amountDisplay`, `income`, `tags`.
- No checkbox column, no `#select-all-transactions`, no `#bulk-delete-button`
  in the report table.
- `reports-monthly.hbs` includes `<div id="reports-modals"></div>` after the
  cards; `reports.js` wires row actions via the shared component with
  `modalContainer: el.querySelector('#reports-modals')`, `tags: cache.tags`,
  `findTransaction(id)` searching `state.monthly.transactions`, and
  `onChanged` triggering a monthly refetch at the current offset (clamped via
  `pagination.clampOffset` if the page emptied).
- Monthly report footer is refactored to use `partials/pagination.hbs`
  (existing ids/labels/classes preserved).

### Shared transaction action component (`js/components/transaction-actions.js`)

New AMD module owning the edit/tag/delete row flows for both
`views/transactions.js` and `views/reports.js`:

```js
/**
 * Wire transaction row action buttons inside `root`.
 * @param {{
 *   root: HTMLElement,
 *   modalContainer: HTMLElement,
 *   findTransaction: (id: number) => object|null,
 *   tags: Array<{id:number,name:string,color?:string}>,
 *   onChanged?: (change: {kind: 'updated'|'deleted'|'tags', id: number}) => void,
 *   onError?: (err: {code?: string, message?: string}) => void
 * }} opts
 */
function bindRowActions(opts) { … }
```

- Delegates `[data-action="edit-transaction"]` → `#transaction-edit-modal`
  prefilled with `amount = money.minorToInput(amountMinor)`; client validation
  messages exactly as `005` (`Title is required`, `Enter an amount like -42.10`,
  `Date is required`); Save calls `api.transactions.update({ id, occurredOn,
  title, amountMinor })`, disables the button with a spinner while busy, closes
  the modal, shows toast `Transaction updated`, then calls
  `onChanged({ kind: 'updated', id })`. API error stays in `#edit-error` with
  the modal open.
- Delegates `[data-action="edit-tags"]` → `tagChips.openEditor(...)` using the
  passed `tags` list; on save hides modal and calls
  `onChanged({ kind: 'tags', id })` (no toast, matching current transactions
  page); error stays in `#transaction-tags-alert`.
- Delegates `[data-action="delete-transaction"]` → `#transaction-delete-modal`
  with `#delete-confirm-text` = `Delete this transaction? This cannot be
  undone.`; Confirm calls `api.transactions.delete({ id })`, hides modal,
  shows toast `Transaction deleted`, then calls
  `onChanged({ kind: 'deleted', id })`; failure calls `onError(err)`.
- Cancel buttons hide the modal with no request; modal markup/ids/classes are
  the existing `transaction-edit-modal.hbs`, `transaction-delete-modal.hbs`,
  and `transaction-tags-editor.hbs` (no template changes required).
- Bulk delete/selection remains in `views/transactions.js` (not part of this
  component).
- No toast/refetch regressions on the transactions page: existing tests in
  `tests/browser/transactions.ui.test.js` and `tagging.ui.test.js` must stay
  green.

### RequireJS modules & client state

| Module | Responsibility |
| ------ | -------------- |
| `js/util/pagination.js` | New `PAGE_SIZE = 50`, `clampOffset`, `pageModel`. |
| `js/components/transaction-actions.js` | New shared edit/tag/delete row-action flows + modals + toasts/validation. |
| `js/views/transactions.js` | Server-side page state (`limit: 50`, `offset`), refetch/clamp, selection per page, use shared actions component. |
| `js/views/tags.js` | Client-side page slice of full `state.tags`, refetch/clamp after mutations, use pagination partial. |
| `js/views/rules.js` | Client-side page slice of full `state.rules`, preserve global reorder, refetch/clamp, use pagination partial. |
| `js/views/reports.js` | Wire shared actions component on `#monthly-transactions-card`, monthly refetch/clamp after mutations; use pagination helper for monthly footer. |

Client state additions:

```js
// views/transactions.js, views/tags.js, views/rules.js
page: { limit: 50, offset: 0 },
total: 0,            // transactions (from API); tags/rules derive from full list length
// views/reports.js (existing monthly page) adds nothing beyond existing page state,
// except wiring row actions and clamping after mutations.
```

### Bootstrap 5 components

- Pagination footer: Bootstrap `d-flex justify-content-between align-items-center`
  + `btn-group` with `btn btn-outline-secondary btn-sm` Previous/Next; text
  uses `text-body-secondary`.
- Row actions: existing `btn-group btn-group-sm` + `btn btn-sm
  btn-outline-secondary` (Edit, Edit tags) and `btn btn-sm btn-outline-danger`
  (Delete); modals are Bootstrap modals via the existing templates.
- Cards/headers: no new toolbar above cards; pagination lives inside the table
  card.

### Events

| Event | Handler |
| ----- | ------- |
| `click` `#page-prev` / `#page-next` (any paginated view) | update page offset, clamp; transactions refetches API, monthly report refetches API, tags/rules re-render locally (no request) |
| `change` hash route | existing remount, resets page offset to 0 and selection |
| `click` `#select-all-transactions` | selects/clears only the current page's visible rows |
| `click` row action `edit-transaction` (transactions & monthly report) | open edit modal, submit via `api.transactions.update`, refetch view, toast |
| `click` row action `edit-tags` (transactions & monthly report) | open tag editor, save via `api.transactions.setTags`, transactions updates chips; report refetches |
| `click` row action `delete-transaction` (transactions & monthly report) | open confirm modal, call `api.transactions.delete`, refetch view, toast |
| `drop` on a rule row (paginated rules) | reorder using full `state.rules` ids, reload, keep/clamp page offset |

## Edge cases

- **Exactly 50 rows** — one page; `1–50 of 50`; Next disabled.
- **51 rows** — page 1 shows 50, `1–50 of 51`, Next enabled; page 2 shows 1,
  `51–51 of 51`, Previous enabled, Next disabled.
- **0 rows** — empty-state row rendered, no pagination footer, no
  `#page-prev`/`#page-next`.
- **Filters on transactions** — every page request carries the hash-query
  filters; `total` is the filtered count; changing filters/remounting starts at
  offset 0.
- **Deleting the last row on the last page** (single or bulk) — after refetch
  `offset >= total` clamps to the last valid page (or offset 0 when total is 0)
  and the table shows that page; if a page becomes empty on monthly report,
  clamp similarly or render the `007` empty state when the month total is 0.
- **Bulk delete across page change** — selection is cleared on page change;
  bulk delete only targets checked rows on the current page.
- **Tags page with >50 tags** — merge modal still lists every tag (including
  tags not on the current page); after merging/deleting the last tag on the
  last page, clamp back to the previous page.
- **Rules page with >50 rules** — drag-and-drop reorder sends all existing ids
  (not just the page) to `reorder`; after deleting/toggling/creating, stay on
  the current page (clamped if empty); priority display reflects API order.
- **Monthly report table on page 2** — Edit/Delete/Edit tags work on those
  rows; after a mutation the monthly query keeps `offset` (clamped) and keeps
  the active `tags`/`untagged` filter and month path.
- **Report edit moves the transaction out of the month** — monthly totals and
  `transactionsTotal` update after refetch; if the month becomes empty the
  empty-month state renders (no table/footer).
- **Report edit with rules** — title edit may add/remove rule tags server-side
  (`005`); refetched report reflects new chips and tag breakdown.
- **Double submit** — action buttons disabled with spinner while a request is
  in flight; pagination buttons disabled by `hasPrev`/`hasNext`.
- **API error on delete** — transactions view shows it in `#transactions-alert`;
  monthly report shows it in `#reports-alert`; modal closes; rows stay as-is.
- **Unknown/missing transaction on action** — edit/delete server `404` surfaces
  as an error in the relevant alert/modal as today.
- **Existing DOM hooks** — `#bulk-delete-button`, `tr[data-transaction-id]`,
  `[data-tags-for]`, `input[data-action="select-transaction"]`,
  `#select-all-transactions`, `#page-prev`, `#page-next`, `tr[data-tag-id]`,
  `#rules-table`, `tr[data-rule-id]` stay stable; report table adds
  `tr[data-transaction-id]` and `[data-tags-for]` hooks.
- **No network on client-side page changes** — tags/rules Previous/Next make
  zero requests; only mutations/reloads hit `/api/...`.

## Acceptance criteria

Tag every criterion with its verification tier (`[unit]`, `[api]`, `[browser]`,
`[browser-manual]`). New/extended coverage lives in `tests/pagination.test.js`
(`[unit]`), `tests/browser/pagination.ui.test.js` (`[browser]`), and
`tests/browser/reports.ui.test.js` / `transactions.ui.test.js` (updated +
report-action cases). Existing suites must remain green.

### Utility (`[unit]` — `tests/pagination.test.js`)

- [ ] `[unit]` Given `PAGE_SIZE`, then it is `50`.
- [ ] `[unit]` Given `clampOffset(0, 50, 100)`, then it returns `0`.
- [ ] `[unit]` Given `clampOffset(50, 50, 50)`, then it returns `0`;
      `clampOffset(51, 50, 50)` returns `50`; `clampOffset(120, 50, 100)`
      returns `100`; `clampOffset(120, 50, 50)` returns `50`.
- [ ] `[unit]` Given `pageModel({ total: 60, limit: 50, offset: 0, itemCount: 50 })`,
      then `{ pageStart: 1, pageEnd: 50, hasPrev: false, hasNext: true, total: 60 }`.
- [ ] `[unit]` Given `pageModel({ total: 60, limit: 50, offset: 50, itemCount: 10 })`,
      then `{ pageStart: 51, pageEnd: 60, hasPrev: true, hasNext: false, total: 60 }`.
- [ ] `[unit]` Given `pageModel({ total: 0, limit: 50, offset: 0, itemCount: 0 })`,
      then `pageStart === 0`, `pageEnd === 0`, `hasPrev === false`,
      `hasNext === false`.
- [ ] `[unit]` Given the shared pagination partial template, then it contains
      ids `page-prev` and `page-next`, uses `pageStart`–`pageEnd` of `total`,
      and disables Previous/Next via `hasPrev`/`hasNext`.

### Transactions page pagination (`[browser]` — `tests/browser/pagination.ui.test.js`)

- [ ] `[browser]` Given 60 transactions, when I open `#/transactions`, then
      exactly 50 `tr[data-transaction-id]` rows render, the footer inside
      `.app-card` reads `1–50 of 60`, `#page-prev` is disabled, and `#page-next`
      is enabled; the initial API call has `limit=50&offset=0`.
- [ ] `[browser]` Given the same view, when I click `#page-next`, then
      `api.transactions.list` is called with `offset=50`, 10 rows render, the
      footer reads `51–60 of 60`, `#page-prev` is enabled, and `#page-next` is
      disabled.
- [ ] `[browser]` Given a filter query `#/transactions?year=2026&month=3`, then
      each page request includes `year=2026` and `month=3` (matching
      `GET /api/transactions` validation) and the footer/rows reflect only
      March 2026 transactions.
- [ ] `[browser]` Given 51 transactions and page 2 shows the single newest row,
      when I delete that row, then the view refetches with the offset clamped
      to page 1 (`offset=0`), shows 50 rows, and the footer reads `1–50 of 50`.
- [ ] `[browser]` Given two rows selected on page 1, when I click `#page-next`,
      then the selection is cleared (`#bulk-delete-button` disabled, text
      `Delete selected`) and checkboxes on page 2 are unchecked.
- [ ] `[browser]` Given 0 transactions, then the empty-state row
      `No transactions yet. Import a CSV first.` renders and no pagination
      footer/`#page-next` exists.

### Tags page pagination (`[browser]` — `tests/browser/pagination.ui.test.js`)

- [ ] `[browser]` Given 60 tags, when I open `#/tags`, then 50
      `tr[data-tag-id]` rows render, the footer reads `1–50 of 60`, Previous is
      disabled and Next is enabled.
- [ ] `[browser]` Given the same view, when I click `#page-next`, then 10 rows
      render, the footer reads `51–60 of 60`, and no additional `/api/...`
      request is made; clicking `#page-prev` returns to 50 rows with no request.
- [ ] `[browser]` Given tags beyond page 1, when I open a tag's merge modal,
      the `#merge-target` select includes tags from all pages (not only the
      current page).
- [ ] `[browser]` Given 51 tags on page 2 (1 row), when I delete that tag, then
      the list clamps to page 1 and the footer reflects the new total.
- [ ] `[browser]` Given 0 tags, then the `No tags yet.` empty row renders and
      no pagination footer exists.

### Rules page pagination (`[browser]` — `tests/browser/pagination.ui.test.js`)

- [ ] `[browser]` Given 60 rules, when I open `#/rules`, then
      `#rules-table tr[data-rule-id]` renders 50 rows, the footer reads
      `1–50 of 60`, Previous is disabled and Next is enabled.
- [ ] `[browser]` Given the same view, when I click `#page-next`, then 10 rows
      render, the footer reads `51–60 of 60`, and no additional `/api/...`
      request is made.
- [ ] `[browser]` Given page 2 of 60 rules, when I reorder a row by dispatching
      drag/drop against another row on the page, then
      `POST /api/tag-rules/reorder` is called with all 60 rule ids in the new
      global order, and the view stays on/clamps to a valid page after reload.
- [ ] `[browser]` Given 51 rules on page 2 (1 row), when I delete that rule,
      then the list clamps to page 1 and the footer reflects the new total.
- [ ] `[browser]` Given 0 rules, then the `No rules yet.` empty row renders and
      no pagination footer exists.

### Monthly report row actions (`[browser]` — `tests/browser/reports.ui.test.js`)

- [ ] `[browser]` Given a monthly report with a transaction, then the row is
      `tr[data-transaction-id]` inside `#monthly-transactions-card`, has a
      Tags cell `[data-tags-for]` with chips, and an Actions cell whose
      `btn-group.btn-group-sm` buttons are in order Edit
      (`data-action="edit-transaction"`, `btn btn-sm btn-outline-secondary`),
      Edit tags (`data-action="edit-tags"`, same classes), Delete
      (`data-action="delete-transaction"`, `btn btn-sm btn-outline-danger`);
      the table text contains no `Open` link (`a[href^="#/transactions"]` is
      absent) and no checkbox/bulk delete controls exist in the card.
- [ ] `[browser]` Given the monthly report row, when I click Edit, change the
      amount and Save, then `#transaction-edit-modal` opens prefilled, a `PUT
      /api/transactions/:id` is sent, the modal closes, a toast says
      `Transaction updated`, the monthly report refetches, and the row and
      totals cards reflect the new amount.
- [ ] `[browser]` Given the monthly report row, when I open Edit, enter an
      invalid amount, and Save, then `#edit-error` shows
      `Enter an amount like -42.10` and no request is made.
- [ ] `[browser]` Given the monthly report row, when I click Edit tags, toggle
      a tag, and Save, then `PUT /api/transactions/:id/tags` is called, the
      modal closes, the report refetches, and the row chips / tag breakdown
      reflect the new tag.
- [ ] `[browser]` Given the monthly report row, when I click Delete, then
      `#transaction-delete-modal` shows
      `Delete this transaction? This cannot be undone.`; Confirm sends
      `DELETE /api/transactions/:id`, a toast says `Transaction deleted`, the
      report refetches, and the row disappears (deleting the last row shows the
      `007` empty-month state with no transactions card).
- [ ] `[browser]` Given the delete modal is open, when Cancel is clicked, then
      no delete request is made and the row remains.
- [ ] `[browser]` Given a monthly report with 51 transactions, actions work on
      page 2 (e.g. editing/deleting its single row), the pagination footer uses
      the shared partial (`1–50 of 51`, then `51–51 of 51`), and deleting the
      last remaining row on page 2 clamps to page 1 (`1–50 of 50`, 50 rows).
- [ ] `[browser]` Given a monthly report delete API failure, then the error is
      shown in `#reports-alert` and the row remains.
- [ ] `[browser]` All existing `transactions.ui.test.js`,
      `tagging.ui.test.js`, `ui-refresh.ui.test.js`, and `network.ui.test.js`
      cases remain green (shared actions component preserves modals, toasts,
      validation messages, and hooks); every fetch stays `/api/...`.

### Visual / real-browser checklist (`[browser-manual]`)

- [ ] On Transactions, Tags, and Rules at 1440px, the pagination footer sits
      neatly at the bottom of the table card, matching the monthly report
      footer; Previous/Next disabled states are visually clear.
- [ ] On mobile widths, paginated tables scroll horizontally inside their cards
      with the footer readable and no page-level horizontal overflow.
- [ ] The monthly report Actions buttons look identical to the Transactions
      page Actions buttons (same pill group, sizes, outline styles) and fit
      without wrapping awkwardly.

## Task breakdown

1. **Shared pagination utility.** Add `src/client/js/util/pagination.js`
   (`PAGE_SIZE`, `clampOffset`, `pageModel`) and unit tests in
   `tests/pagination.test.js`.
2. **Shared pagination partial.** Add `templates/partials/pagination.hbs`;
   refactor `reports-monthly.hbs` footer to use it (keeping ids/text/classes).
3. **Shared transaction actions component.** Add
   `src/client/js/components/transaction-actions.js` (edit modal, tag editor,
   delete modal, validation, busy states, toasts, `onChanged`/`onError`);
   refactor `views/transactions.js` to use it with `#transactions-modals` and
   verify existing transaction/tagging browser tests.
4. **Transactions pagination.** Update `views/transactions.js` to state
   `page: { limit: 50, offset }`, request `limit`/`offset`, store `total`,
   clamp/refetch after mutations, clear selection on page change, and render
   `{{> pagination}}` in `transactions-list.hbs` when `total > 0`.
5. **Tags pagination.** Update `views/tags.js` and `tags-list.hbs` to paginate
   the full list client-side at 50, render the shared footer, re-bind row
   actions on page change, clamp after refresh, and keep merge targets global.
6. **Rules pagination.** Update `views/rules.js` and `rules-list.hbs` to
   paginate client-side at 50, render the shared footer, re-bind row/drag
   handlers, preserve full-list reorder and current/clamped page offset after
   mutations.
7. **Monthly report row actions.** Update `templates/partials/transactions-table.hbs`
   (remove Open, add Actions with shared hooks/classes and `tr[data-transaction-id]`/
   `[data-tags-for]`), add `#reports-modals` to the report template(s), drop the
   `link` property in `views/reports.js`, wire `transaction-actions` with
   monthly refetch/clamp, toast/error handling, and keep `007` empty-month logic.
8. **Tests.** Add `tests/browser/pagination.ui.test.js`; update/extend
   `tests/browser/reports.ui.test.js` (and any existing report tests that used
   the `Open` link to locate the transactions table); confirm all existing
   suites pass.
9. **Docs sync.** Update `003-reporting.md` / `005-transaction-editing.md` /
   `006-ui-refresh.md` revision notes, `docs/style-guide.md`, and `AGENTS.md`
   per the revision sections.

## Open questions

- None blocking. If tags/rules ever grow to thousands, server-side pagination
  can be revisited with a dedicated spec; currently full-list client pagination
  is intentional for merge targets and full-order reorder.
