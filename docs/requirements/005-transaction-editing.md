# 005 — Transaction editing & deletion

> Status: implemented
> Owner: javascript-architect
> Depends on: `001-csv-import.md` (transactions DDL, fingerprint rule),
> `002-tagging-rules.md` (rule engine + manual tag semantics),
> `004-auth.md` (all endpoints sit behind the session gate)
> Related: `006-ui-refresh.md` — supersedes the visual styling in §UI spec;
> all ids, `data-*` hooks and behaviours stay;
> `008-list-pagination-and-actions.md` — adds pagination to the Transactions
> page, extracts the shared edit/tag/delete action component, and reuses those
> actions on monthly report transaction rows (reversing the "editing from the
> monthly report" non-goal below);
> `009-pii-redaction.md` — adds `POST /api/transactions/update-titles` for
> browser-driven PII scrubbing of existing titles (recomputes fingerprint and
> rule tags, reports missing ids)
> Superseded in part by: `010-zero-knowledge-encryption.md` — transactions are
> encrypted browser-side records (`/api/transactions*`, including
> `update-titles`, removed); edit/delete/bulk-delete/setTags/scrub validation,
> fingerprint and rule-tag semantics stay as specified here, implemented in the
> browser over decrypted records.
> Superseded in part by: `037-import-only-tagging-and-bulk-tags.md` — editing
> a transaction title (and scrubbing titles) no longer re-evaluates rule tags;
> `applySetTags` replaces the whole tag set (rule-sourced tags are editable);
> the transactions list gains a bulk tag modal with tri-state checkboxes.
> Superseded in part by: `040-transaction-comments.md` — the editable transaction
> fields gain an optional encrypted `comment` (0–2000 characters, stored on the
> v2 transaction record, edited in `#transaction-edit-modal` and shown as a
> clamped excerpt under the title in transaction tables); copy paths and title
> edits preserve it, and title edits still never re-evaluate tags.
> Revised by `050-transactions-page-enhancements.md` — manual transaction
> creation is now in scope via `#add-transaction-button` and the existing modal
> in add mode: `source: 'manual'`, no rule auto-tagging, computed fingerprint,
> and a 10-second undo that deletes the created record.

## Summary & motivation

Transactions arrive from CSV imports and can be tagged, but once imported they
are frozen: a typo in a title, a misparsed amount, a wrong date, or a row that
should never have been imported can only be fixed by re-importing. `002`
deliberately scoped out transaction mutation; this spec closes that gap.

It adds **edit** (`occurredOn`, `title`, `amountMinor`), **single delete**, and
**bulk delete** — with edits that keep the rest of the system honest:

- the duplicate-detection `fingerprint` is recomputed from the new values;
- tag rules are re-evaluated for the edited transaction (manual tags untouched);
- deletes cascade `transaction_tags` and leave tags, rules, and import batches
  alone.

The UI extends the existing `#/transactions` list with per-row Edit / Delete
buttons, row checkboxes with a select-all, and a "Delete selected (N)" bulk
action.

## Goals

- Edit the date, title, and amount of any transaction.
- Validate edits with the same rules the importer uses (ISO date, title
  1–512 chars, integer minor units).
- Recompute `fingerprint` on every edit so duplicate detection reflects reality.
- Re-evaluate enabled tag rules for the edited transaction; preserve manual tags.
- Hard-delete one transaction (`DELETE /api/transactions/:id`) or many
  (`POST /api/transactions/bulk-delete`).
- Extend `#/transactions` with an edit modal, a delete confirmation modal,
  per-row checkboxes, a select-all checkbox, and a bulk delete button.
- All new endpoints are covered by the `004` auth gate.

## Non-goals

- **Creating transactions manually.** Import only, as before.
- **Editing tags inside the edit modal.** The existing "Edit tags" control
  (`002` `PUT /api/transactions/:id/tags`) stays separate.
- **Undo, soft delete, audit trail, change history, `updated_at` column.**
  Deletion is permanent (see §Open questions).
- **Bulk edit** (bulk retag, bulk date change). Only bulk **delete** is in scope.
- **Editing `currency`, `source`, `import_batch_id`, `source_row`.** These are
  immutable through this API.
- **Editing from the monthly report transaction table** (`003`). Those rows stay
  read-only and link through to `#/transactions`. *(Superseded by
  `008-list-pagination-and-actions.md`: monthly report rows now reuse the same
  Edit / Edit tags / Delete actions; bulk delete from reports remains out of
  scope.)*
- **Optimistic concurrency / conflict detection** — single-user app.
- **Locale-formatted amount input** (thousands separators, comma decimal) — the
  edit field uses a plain dot-decimal format (see §UI spec).

## User stories & flows

- As a user, I want to fix a typo in a transaction title so that my list and
  reports read correctly.
- As a user, I want to correct an amount or a date after an import.
- As a user, I want tags to follow the corrected title automatically (unless I
  assigned them by hand).
- As a user, I want to delete one bad row, or several rows at once, without
  re-importing the whole file.

### Flow — edit a transaction

1. On `#/transactions`, each row has an **Edit** button
   (`data-action="edit-transaction"`). Clicking it opens
   `#transaction-edit-modal`.
2. The form `#transaction-edit-form` is pre-filled:
   - `#edit-occurred-on` (`<input type="date">`) = `occurredOn`;
   - `#edit-title` (`<input type="text">`, `maxlength="512"`) = `title`;
   - `#edit-amount` (`<input type="text" inputmode="decimal">`) =
     `(amountMinor / 100).toFixed(2)` (e.g. `-4210` → `-42.10`).
3. The user changes fields and clicks Save (`#edit-submit`). The client validates
   (title non-empty; amount matches `^-?\d+(\.\d{1,2})?$`; date non-empty) and
   shows any problem in `#edit-error` **without** calling the API.
4. The client parses the amount string into exact integer minor units (no
   floating point: split integer/fraction, pad the fraction to 2 digits) and
   calls `api.transactions.update({ id, occurredOn, title, amountMinor })`.
5. On success: close the modal, **refetch the list** (an edited date can change
   row order), and show a toast "Transaction updated". On failure: keep the
   modal open and show `error.message` in `#edit-error`.

### Flow — delete one transaction

1. Each row has a **Delete** button (`data-action="delete-transaction"`).
   Clicking it opens the shared confirmation modal `#transaction-delete-modal`
   with the text "Delete this transaction? This cannot be undone."
2. Confirm (`#delete-confirm-button`) calls
   `api.transactions.delete({ id })`. Cancel (`#delete-cancel-button`) closes the
   modal with no request.
3. On success the list is refetched and a toast says "Transaction deleted".

### Flow — bulk delete

1. Every row has a checkbox
   (`input[type=checkbox][data-action="select-transaction"]`), and the table
   header has `#select-all-transactions`.
2. `#bulk-delete-button` starts disabled; its label is "Delete selected" with a
   count when one or more rows are selected: "Delete selected (2)".
   `#select-all-transactions` is checked when every visible row is selected and
   indeterminate when some are.
3. Clicking `#bulk-delete-button` opens the same confirmation modal with
   "Delete N transactions? This cannot be undone."
4. Confirm calls `api.transactions.bulkDelete({ ids })`. On success: clear the
   selection, refetch the list, and show a toast "N transactions deleted".
5. Changing filters/pages reloads the list and prunes any selected ids that are
   no longer present.

### Flow — after an edit

- The edited transaction's rule-sourced tags are recalculated from the new
  title: rules that now match are added, rules that no longer match are removed.
- Tags with `source = 'manual'` are never changed by an edit.
- The list row (after refetch) shows the new values and the new tag chips.

## Domain model

**No new tables, no new columns.** This spec reuses `transactions` and
`transaction_tags` exactly as `001` defines them.

Editable fields and their validation:

| Field | Editable | Rule on save |
| ----- | -------- | ------------ |
| `occurred_on` | yes | ISO `YYYY-MM-DD`, must be a real calendar date (`INVALID_DATE`) |
| `title` | yes | trimmed; 1–512 characters (`MISSING_TITLE`, `TITLE_TOO_LONG`) |
| `amount_minor` | yes | JSON **integer** (`Number.isSafeInteger`), any sign, zero allowed (`INVALID_AMOUNT`) |
| `currency` | no | unchanged (single-currency app) |
| `fingerprint` | derived | recomputed on every edit (see below) |
| `source`, `import_batch_id`, `source_row` | no | unchanged |
| `created_at` | no | unchanged |

### Derived values on edit

- **Fingerprint.** Recomputed using `001`'s exact rule and helper function:
  `sha256(occurred_on + "\u0000" + normalized_title + "\u0000" +
  String(amount_minor) + "\u0000" + currency)` where `normalized_title` is
  `title.normalize('NFC').trim().toLowerCase().replace(/\s+/g, ' ')`. The
  importer's `fingerprint()` is reused — it must not be reimplemented.
- **Duplicates are not rejected.** Two transactions may share a fingerprint
  (the index is non-unique). Editing a row into an existing fingerprint is
  allowed and simply means a later import will treat both as duplicates.
- **Rule-sourced tags.** After the row is updated, evaluate the enabled rules
  against the new title exactly as `002` does for a single transaction:
  - `desired` = tag ids of all matching enabled rules;
  - delete `transaction_tags` rows for this transaction with `source = 'rule'`
    whose `tag_id` is not in `desired`;
  - insert `source = 'rule'` rows for `desired` tags that are not already
    present with **any** source (a tag already held as `manual` stays `manual`);
  - `source = 'manual'` rows are never deleted or rewritten.
  The `002` rule engine and matcher are reused; this is a one-transaction
  re-evaluation, not a full re-apply — no other transaction is touched.

### Imports and counters

Deleting transactions does **not** change `import_batches` counters
(`imported_count`, `duplicate_count`, `error_count`, `recordCount`). A batch is
a historical record of the import; the transactions are the current state. The
same applies to editing: `import_batch_id` and `source_row` stay as imported.

## API contract

Base path `/api`. Success `{ "data": ... }` (or `204`). Error
`{ "error": { "code": "...", "message": "..." } }`. All three endpoints require
a valid session cookie per `004`; unauthenticated → `401 UNAUTHENTICATED`.
`api.*` names map 1:1.

### `PUT /api/transactions/:id`

- **Frontend call:** `api.transactions.update({ id, occurredOn, title, amountMinor })`
- **Request:** full replacement of the editable fields — all three are
  required; only these three keys are accepted.
  ```json
  { "occurredOn": "2026-03-02", "title": "REWE Markt", "amountMinor": -4230 }
  ```
- **Behaviour:** validate → update the row + recompute `fingerprint` →
  re-evaluate rule tags for this transaction — all in one DB transaction. Any
  failure leaves the transaction and its tags untouched.
- **Response `200`:** the updated transaction in the same shape as
  `GET /api/transactions/:id`, including its (possibly changed) `tags`:
  ```json
  {
    "data": {
      "id": 5, "occurredOn": "2026-03-02", "title": "REWE Markt",
      "amountMinor": -4230, "currency": "EUR", "source": "csv",
      "importBatchId": 12, "sourceRow": 9, "createdAt": "…",
      "tags": [ { "id": 3, "name": "groceries", "color": "#198754", "source": "rule" } ]
    }
  }
  ```
- **Errors:** `404 TRANSACTION_NOT_FOUND`; `422 INVALID_DATE` (missing,
  non-string, malformed, or not a real calendar date); `422 MISSING_TITLE`
  (missing, non-string, or empty after trim); `422 TITLE_TOO_LONG` (over 512
  chars); `422 INVALID_AMOUNT` (missing, non-integer, `NaN`/`Infinity`,
  out of safe-integer range, or a string); `422 UNKNOWN_FIELD` (any key other
  than `occurredOn`, `title`, `amountMinor`).

### `DELETE /api/transactions/:id`

- **Frontend call:** `api.transactions.delete({ id })`
- **Behaviour:** delete the transaction. Its `transaction_tags` rows are removed
  in the same DB transaction by the service (the DDL has no `ON DELETE` clause;
  see `001` §Domain model). Tags, rules, and import batches are untouched.
- **Response `204`.**
- **Errors:** `404 TRANSACTION_NOT_FOUND` (including an id already deleted).

### `POST /api/transactions/bulk-delete`

- **Frontend call:** `api.transactions.bulkDelete({ ids })`
- **Request:** `{ "ids": [12, 15, 19] }`
- **Validation:** `ids` must be a non-empty array of positive integers, at most
  500 entries; duplicates are de-duplicated. Otherwise `422 INVALID_IDS`.
- **Behaviour:** delete every transaction whose id is in `ids`, in one DB
  transaction; `transaction_tags` cascade. Ids that do not exist are **ignored**
  (not an error) and reported back. An empty result (`deleted: 0`) is still
  `200`.
- **Response `200`:**
  ```json
  { "data": { "deleted": 2, "deletedIds": [12, 15], "missingIds": [19] } }
  ```
- **Errors:** `422 INVALID_IDS` (not an array, empty, more than 500 entries,
  or any entry not a positive integer).

## UI spec

Extends the existing `#/transactions` view (`src/client/js/views/transactions.js`,
`src/client/templates/transactions-list.hbs`). The existing tag editing
("Edit tags" button and `transaction-tags-editor`) is unchanged.

### Templates

| Template | Renders |
| -------- | ------- |
| `templates/transactions-list.hbs` (updated) | Adds a leading checkbox column (header `#select-all-transactions`, per-row `input[data-action="select-transaction"]`), an Actions column with Edit / Delete buttons, and a toolbar `#bulk-delete-button` above the table |
| `templates/transaction-edit-modal.hbs` (new) | Modal `#transaction-edit-modal` with form `#transaction-edit-form`: `#edit-occurred-on`, `#edit-title`, `#edit-amount`, `#edit-error`, `#edit-submit`, `#edit-cancel` |
| `templates/transaction-delete-modal.hbs` (new) | Shared confirm modal `#transaction-delete-modal` with `#delete-confirm-text`, `#delete-confirm-button`, `#delete-cancel-button` |

Row controls (all inside `tr[data-transaction-id="<id>"]`):

| Element | Attribute |
| ------- | --------- |
| Row checkbox | `input[type=checkbox][data-action="select-transaction"]` |
| Edit button | `button[data-action="edit-transaction"]` (text "Edit") |
| Delete button | `button[data-action="delete-transaction"]` (text "Delete") |

### RequireJS modules

| Module | Responsibility |
| ------ | -------------- |
| `js/api.js` | Add `api.transactions.update`, `api.transactions.delete`, `api.transactions.bulkDelete` |
| `js/views/transactions.js` | Selection state (`selected: Set<number>`), edit modal, delete confirm modal, refetch after mutation, toasts |
| `js/util/money.js` (exists from `003`) | Add `parseAmountInput(text)` → `{ minor }` or `{ error }` (dot-decimal, no thousands separators) and `minorToInput(minor)` → `"-42.10"` |

### Client state additions (`views/transactions.js`)

```js
{
  selected: new Set(),     // transaction ids ticked in the current list
  editing: null,           // transaction being edited, or null
  pendingDelete: null,     // { kind: 'single', id } | { kind: 'bulk', ids: [...] } | null
  busy: false,
  error: null
}
```

### Behaviours

- **Row rendering** after any mutation: refetch `api.transactions.list(...)` with
  the current filters; replaced rows show new values/tags; selection is pruned
  to ids still present.
- **Select-all** (`#select-all-transactions`): checked when every visible row is
  selected; `indeterminate = true` when some but not all are; changing it
  selects or clears all rows on the current page.
- **Bulk button** (`#bulk-delete-button`): disabled when `selected.size === 0`;
  label "Delete selected (N)" when `> 0`.
- **Edit modal** prefills from the row's current values; Save disabled / spinner
  while busy; on success close modal + refetch + toast "Transaction updated";
  on error show message in `#edit-error` and keep the modal open.
- **Client-side edit validation** (no API call when it fails):
  - empty trimmed title → "Title is required";
  - amount not matching `^-?\d+(\.\d{1,2})?$` → "Enter an amount like -42.10";
  - empty date → "Date is required".
  Parsing: sign × (intPart × 100 + fractional part padded to 2 digits);
  e.g. `-42.10` → `-4210`, `0.05` → `5`, `12.5` → `1250`.
- **Confirm modal** text: single → "Delete this transaction? This cannot be
  undone."; bulk → "Delete N transactions? This cannot be undone."
- **Errors** from a delete call are shown in `#transactions-alert`; the list
  stays as-is.

### Bootstrap 5 components

`modal` for both dialogs, `form-control` (date, text, amount), `form-check`
checkboxes, `btn-group`/`btn btn-sm btn-outline-secondary` for row actions,
`btn btn-danger` for delete confirm and bulk button, `spinner-border
spinner-border-sm` while busy, `toast` for success messages, `alert
alert-danger` inside the edit modal for errors.

## Edge cases

- **Title edit with rules** — a title moving into a rule's match adds that tag
  (`source='rule'`); moving out removes it. Manual tags survive both.
- **Title edit that matches a manually-held tag** — the row stays
  `source='manual'`; no duplicate row is created.
- **Title edit matching multiple rules** — all matching tags are assigned
  (additive, as in `002`).
- **Date edit** — may change the month/year; lists and reports recalculate on
  next read (no cache). The list refetch re-sorts (`occurred_on DESC, id DESC`).
- **Amount edit to positive / zero / negative** — allowed; zero-amount rows
  count only toward `transactionCount` in reports (`003`).
- **Edit to a value matching another transaction's fingerprint** — allowed; the
  fingerprint index is non-unique. No warning or error.
- **Validation failures** — unknown field (`currency`, `id`, …), non-integer
  amount (e.g. `12.5`, `"12"`), invalid date (`2026-02-30`), empty/513-char
  title → `422` with the specific code; nothing changes.
- **Edit/missing transaction** — `404 TRANSACTION_NOT_FOUND`.
- **Delete missing/already-deleted transaction** — `404 TRANSACTION_NOT_FOUND`.
- **Delete cascades** — `transaction_tags` rows for that transaction go; tags
  themselves and other transactions' assignments stay.
- **Bulk delete with unknown ids** — ignored and reported in `missingIds`;
  `deleted` counts rows actually removed.
- **Bulk delete with duplicate ids** — de-duplicated before counting.
- **Bulk delete empty / non-array / > 500 / non-integer entry** → `422
  INVALID_IDS`.
- **Bulk delete selection after filter change** — selection is pruned to ids
  still in the list after refetch.
- **Double submit** — buttons disabled while a request is in flight.
- **Deleting every transaction** — list shows its existing empty-state row
  ("No transactions yet. Import a CSV first.").
- **Import batch counters** — unchanged by edits/deletes; the batch keeps its
  historical counts.
- **Auth** — all three endpoints `401 UNAUTHENTICATED` without a `004` session.
- **`PUT` on an imported transaction** — allowed; `source`, `importBatchId`,
  `sourceRow` remain as imported.
- **Delete then re-import the same file** — duplicate detection no longer sees
  the deleted row, so the row imports again (expected consequence of hard
  delete).

## Acceptance criteria

### Server service ([unit] — `tests/transactions.test.js`)

- [ ] `[unit]` Given a transaction and a valid edit, when `updateTransaction`
      runs, then `occurred_on`, `title`, `amount_minor` are updated and
      `fingerprint` equals `fingerprint(newValues)` from `001`.
- [ ] `[unit]` Given an edit changing the title from `"Cafe"` to `"REWE Markt"`
      with a `contains "REWE"` rule, then the transaction gains the rule tag.
- [ ] `[unit]` Given an edit changing the title away from a rule match, then the
      rule tag is removed.
- [ ] `[unit]` Given a transaction with a `manual` tag that the new title also
      matches, when updated, then the tag's `source` stays `manual`.
- [ ] `[unit]` Given an edit with title unchanged and date changed, then
      existing rule tags are unchanged (re-evaluation is idempotent).
- [ ] `[unit]` Given `occurredOn = "2026-02-30"`, then `INVALID_DATE`.
- [ ] `[unit]` Given `title = "   "`, then `MISSING_TITLE`; 513 characters →
      `TITLE_TOO_LONG`; 512 accepted.
- [ ] `[unit]` Given `amountMinor = 12.5`, `"12"`, `NaN`, or `1e30`, then
      `INVALID_AMOUNT`.
- [ ] `[unit]` Given an extra key `currency` in the payload, then
      `UNKNOWN_FIELD`.
- [ ] `[unit]` Given `bulkDelete` with `[1, 1, 999]` where 1 exists and 999 does
      not, then `deleted === 1`, `deletedIds === [1]`, `missingIds === [999]`.

### API ([api] — `tests/transactions.route.test.js`)

- [ ] `[api]` Given an existing transaction, when `PUT /api/transactions/:id`
      with valid values, then `200`, the body carries the new fields, and a
      following `GET /api/transactions/:id` returns the same values.
- [ ] `[api]` Given a title edit that starts matching a rule, when `PUT` returns,
      then the response `tags` includes the new rule tag.
- [ ] `[api]` Given a valid session-less request (no cookie), when `PUT`/`DELETE`/
      `POST /api/transactions/bulk-delete`, then `401 UNAUTHENTICATED` (when
      `004` is implemented).
- [ ] `[api]` Given unknown id, when `PUT` or `DELETE`, then `404
      TRANSACTION_NOT_FOUND`.
- [ ] `[api]` Given invalid payloads, when `PUT`, then `422 INVALID_DATE` /
      `MISSING_TITLE` / `TITLE_TOO_LONG` / `INVALID_AMOUNT` / `UNKNOWN_FIELD`
      as appropriate, and the row is unchanged.
- [ ] `[api]` Given an existing transaction with tags, when `DELETE
      /api/transactions/:id`, then `204`, the row is gone, and its
      `transaction_tags` rows are gone while the tag rows remain.
- [ ] `[api]` Given `POST /api/transactions/bulk-delete` with `{ ids: [a, b] }`,
      then `200` with `deleted: 2`, and both rows are gone.
- [ ] `[api]` Given `bulk-delete` with `{ ids: [] }`, `{ ids: "x" }`, or 501
      entries, then `422 INVALID_IDS`.
- [ ] `[api]` Given a transaction edit that changes the month, when
      `GET /api/reports/monthly` is read, then the old month total decreases
      and the new month total increases.
- [ ] `[api]` Given deleting a transaction, when `GET /api/reports/yearly` is
      read, then the totals reflect the removal.

### UI ([browser] — `tests/browser/transactions.ui.test.js`)

- [ ] `[browser]` Given a transaction row, when `[data-action="edit-transaction"]`
      is clicked, then `#transaction-edit-modal` opens with `#edit-occurred-on`,
      `#edit-title`, and `#edit-amount` pre-filled (amount as `-42.10`).
- [ ] `[browser]` Given the edit modal with changed title and amount, when saved,
      then `PUT /api/transactions/:id` is called with `{ occurredOn, title,
      amountMinor }`, the modal closes, the row shows the new title and amount,
      and a toast appears.
- [ ] `[browser]` Given an invalid amount in `#edit-amount`, when saved, then
      `#edit-error` shows "Enter an amount like -42.10" and no request is made.
- [ ] `[browser]` Given an edit where the title now matches a rule, when saved,
      then the row shows the new tag chip after refetch.
- [ ] `[browser]` Given `[data-action="delete-transaction"]` is clicked, then
      `#transaction-delete-modal` shows "Delete this transaction? This cannot be
      undone."; confirming calls `DELETE /api/transactions/:id`, the row
      disappears, and a toast appears.
- [ ] `[browser]` Given the delete modal is open, when Cancel is clicked, then no
      request is made and the row remains.
- [ ] `[browser]` Given two rows selected, then `#bulk-delete-button` reads
      "Delete selected (2)" and is enabled; with none selected it is disabled.
- [ ] `[browser]` Given two rows selected, when bulk delete is confirmed, then
      `POST /api/transactions/bulk-delete` is called with those ids, the list
      refetches, and the rows are gone.
- [ ] `[browser]` Given `#select-all-transactions` is checked, then every row
      checkbox is checked; unchecked, none is.
- [ ] `[browser]` Given a single row remains and is deleted, then the list shows
      the empty-state row "No transactions yet. Import a CSV first.".

## Task breakdown

1. **Backend — transaction service.** `src/server/services/transactions.js`:
   `validateTransactionEdit(input)`, `updateTransaction(db, id, input)` (update
   + fingerprint via `001`'s helper + single-transaction rule re-evaluation via
   `002`'s engine, one DB transaction), `deleteTransaction(db, id)`,
   `deleteTransactions(db, ids)`.
2. **Backend — routes.** `src/server/routes/transactions.js`: add `update`
   (`PUT /api/transactions/:id`), `remove` (`DELETE /api/transactions/:id`),
   `bulkDelete` (`POST /api/transactions/bulk-delete`); register routes in
   `src/server/index.js` (behind the `004` gate).
3. **Backend — tests.** `tests/transactions.test.js`,
   `tests/transactions.route.test.js`; add report-reflection checks.
4. **Frontend — api.** `api.transactions.update`, `.delete`, `.bulkDelete`.
5. **Frontend — util.** `parseAmountInput` / `minorToInput` in
   `src/client/js/util/money.js`.
6. **Frontend — templates.** Update `transactions-list.hbs`; add
   `transaction-edit-modal.hbs`, `transaction-delete-modal.hbs`.
7. **Frontend — view.** `views/transactions.js`: selection, select-all, edit
   modal, delete confirm modal, refetch + toasts.
8. **Frontend — browser tests.** `tests/browser/transactions.ui.test.js` per
   the criteria; make sure the existing `tagging.ui.test.js` (which uses the
   transactions list) still passes with the new columns.

## Open questions

- **Undo / soft delete.** Hard delete was chosen (no recovery). If undo is ever
  wanted, a `deleted_at` column plus filtering in every read query would be the
  route — not in scope now.
- **Amount input locale.** The edit field uses a plain dot-decimal string
  (`-42.10`) so it parses the same on every browser. If the user expects
  comma-decimal input (`-42,10`), we would reuse `001`'s number parser instead —
  confirm the plain format is acceptable.
- **Bulk edit.** Only bulk delete is in scope; bulk retag / bulk date change
  would be a natural follow-up.
- **Editing `currency`.** Immutable here; if multi-currency ever lands it needs
  its own field in the edit form.
- **`updated_at`.** Not stored; if audit/history is ever added, this is where it
  would start.
- **Deleting an imported transaction and re-importing.** With hard delete the
  row re-imports (not a duplicate). Confirm that is the expected behaviour.
