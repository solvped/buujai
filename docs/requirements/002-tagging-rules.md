# 002 — Tags & tagging rules

> Status: implemented
> Owner: javascript-architect
> Depends on: `001-csv-import.md` (owns the `tags`, `tag_rules`,
> `transaction_tags` table definitions and import-time matching semantics)
> Related: `003-reporting.md` (written) — consumes tags for grouping;
> `004-auth.md` (written) — authenticates every endpoint;
> `006-ui-refresh.md` — supersedes the visual styling in §UI spec (tag-chip
> markup changes to a neutral pill + colour dot; all hooks/behaviour stay);
> `007-report-overview-refinements.md` — clickable tag rows + compact By tag
> table; `008-list-pagination-and-actions.md` — client-side 50-row pagination
> for the Tags and Rules lists
> Superseded in part by: `010-zero-knowledge-encryption.md` — tags, rules and
> assignments become encrypted browser-side records (`/api/tags*`,
> `/api/tag-rules*` removed); the matching/validation/reapply/merge/simulate
> semantics stay as specified here and are implemented in client pure modules.
> Revised by: `018-ux-refinements.md` — rule ordering uses **Move up / Move
> down** (no drag, no visible Priority field/column); internal priority is
> non-negative (legacy negative records remain readable and normalize on
> edit/reorder); deleting a rule and deleting any tag always require a
> confirmation modal; the tag form saves on Enter when valid.
> Superseded in part by: `037-import-only-tagging-and-bulk-tags.md` — rules
> are evaluated **only during CSV import**. Automatic re-apply on rule
> create/update/delete/enable/reorder, the manual `POST /api/tags/reapply`
> flow and dialog, merge re-apply, the simulate diff preview, and the
> rule-source lock on transaction tags are removed; every tag is editable per
> transaction, the rule form shows a read-only match count, and the
> transactions list gains bulk tagging. Matching, validation, ordering,
> additive assignment and merge semantics in this spec still apply.

## Summary & motivation

`001-csv-import.md` imports transactions and applies tags by evaluating stored
rules, but it deliberately leaves the *rules themselves* unmanaged: nothing
creates, edits, or deletes them, and nothing re-tags transactions that already
exist. This spec closes that gap.

It defines the full rule engine (matching semantics, validation, precedence),
CRUD for tags and rules, manual tagging of individual transactions, and — the
part that makes rules actually useful — **re-application**: when the rule set
changes, every existing transaction is re-evaluated so tags never drift from the
rules that produced them. Because a bad regex can silently retag thousands of
rows, every change can be previewed as a diff before it is saved.

## Goals

- Create, read, update, delete, enable/disable, and reorder tag rules.
- Create, rename, recolour, and delete tags.
- Assign and remove tags on a single transaction by hand, independent of rules.
- Re-apply rules to all existing transactions synchronously whenever the rule
  set changes, without ever clobbering manual tags.
- Let the user **preview the diff** (which transactions gain/lose which tags)
  before a change is saved, and expose a manual "re-apply now" for recovery.
- Validate rules at the boundary — a rule that cannot be evaluated is rejected
  on save, never discovered during a later import.

## Non-goals

- **Reporting / charts / filtering by tag.** Owned by `003-reporting.md`. This
  spec only guarantees the data model tags are built on.
- **Transaction CRUD** (create/edit/delete a transaction by hand). This spec
  defines only the tag-assignment fragment of a transaction and its mutation
  endpoint.
- **Auto-creating tags from rule patterns.** A rule must reference an existing
  tag; tags are created explicitly.
- **Tag hierarchies, nesting, or parent/child tags.**
- **Scheduled or background re-application.** Re-apply is synchronous and
  in-process; there is no job queue.
- **Matching on anything other than the transaction title** (not amount, date,
  or sign). Fixed by the product brief.
- **Auth.** Single implicit user, as in `001`.

## User stories & flows

- As a user, I want to add a rule "title contains REWE → tag `groceries`" so
  that future imports tag themselves.
- As a user, I want to test a rule against my existing transactions *before*
  saving it, so that a sloppy regex does not tag 400 rows by accident.
- As a user, I want my already-imported transactions to be retagged when I fix a
  rule, so that my report is correct without re-importing the file.
- As a user, I want to tag one transaction by hand when no rule can reasonably
  match it, and I want that tag to survive rule re-application.
- As a user, I want to reorder rules so the tag list reads in a sensible order.
- As a user, I want to merge two tags I accidentally ended up with, so that one
  category is not split across two rows in my report.

### Flow — create a rule with preview

1. User opens `#/rules` and clicks "New rule".
2. Modal asks for: tag (existing, via select), match type, pattern, flags (only
   for `regex`), case sensitivity (only for non-regex), priority (advanced,
   defaults to next free value), enabled.
3. As the user types, the modal calls `api.tagRules.simulate({ change })`
   (debounced 300 ms) and shows: "Would affect 14 transactions" plus a sample
   list of titles and the tags they would gain/lose.
4. "Save" calls `api.tagRules.create({ ... })`. The server writes the rule **and
   re-applies it to all transactions in the same DB transaction**, returning the
   applied counts.
5. The rule list refreshes; the toast reads "Rule saved — 14 transactions
   retagged".

### Flow — manual re-apply

1. User opens `#/rules` and clicks "Re-apply to all transactions".
2. Dialog calls `api.tags.reapply({ dryRun: true })` and renders the diff:
   scanned / changed / added / removed, and a sample of changed transactions.
3. "Apply" calls `api.tags.reapply({ dryRun: false })` and shows the applied
   summary.

### Flow — manual tagging

1. On the transactions list, each row shows its tags as chips.
2. Clicking a chip opens a dropdown of all tags with checkboxes.
3. Toggling calls `api.transactions.setTags({ id, tagIds })`, which replaces the
   transaction's **manual** tag set. Rule-sourced tags are displayed but not
   editable here (the dropdown marks them as rule-derived).

### Flow — merge two tags

1. On `#/tags`, the user clicks "Merge into…" on a tag row.
2. The modal asks for a target tag and immediately calls
   `api.tags.merge({ id, targetId, dryRun: true })`.
3. The preview shows how many assignments and rules would move, how many would
   collapse, and a sample of affected transactions.
4. "Merge" calls `api.tags.merge({ id, targetId, dryRun: false })`; the source
   tag disappears from the list and a toast reports the counts.

## Domain model

`001-csv-import.md` defines these tables; they are restated here so this spec is
self-contained. **`001` remains authoritative for the DDL.** This spec adds no
new columns and no new tables.

### `Tag` — table `tags`

| Field | Type | Required | Notes |
| ----- | ---- | -------- | ----- |
| `id` | integer PK | yes | autoincrement |
| `name` | text | yes | unique case-insensitively (`COLLATE NOCASE UNIQUE`), 1–64 chars, trimmed |
| `color` | text | no | `#RRGGBB`; default `#6c757d` (Bootstrap secondary) when omitted |
| `created_at` | text | yes | ISO-8601 UTC |

### `TagRule` — table `tag_rules`

| Field | Type | Required | Notes |
| ----- | ---- | -------- | ----- |
| `id` | integer PK | yes | autoincrement |
| `tag_id` | integer FK → `tags.id` | yes | no `ON DELETE` clause; the service deletes rules before a forced tag delete (§Deleting a tag) |
| `match` | text | yes | `regex` \| `contains` \| `starts_with` \| `ends_with` \| `equals` |
| `pattern` | text | yes | 1–256 chars |
| `flags` | text | no | regex flags; only `i`, `m`, `s`, `u` allowed; default `i` |
| `case_sensitive` | integer(bool) | yes | default 0; ignored when `match = 'regex'` |
| `priority` | integer | yes | default 100; lower evaluates first; range −10 000…10 000 |
| `enabled` | integer(bool) | yes | default 1 |
| `created_at` | text | yes | ISO-8601 UTC |
| `updated_at` | text | yes | ISO-8601 UTC |

Index: `(enabled, priority, id)`.

### `TransactionTag` — table `transaction_tags`

| Field | Type | Required | Notes |
| ----- | ---- | -------- | ----- |
| `transaction_id` | integer FK → `transactions.id` | yes | part of PK; deleted explicitly by the services (no `ON DELETE` clause) |
| `tag_id` | integer FK → `tags.id` | yes | part of PK; deleted explicitly alongside the tag (no `ON DELETE` clause) |
| `source` | text | yes | `rule` \| `manual` |
| `created_at` | text | yes | ISO-8601 UTC |

PK `(transaction_id, tag_id)`. A given transaction can carry a given tag only
once; `source` records who put it there.

### Representation fragments

Tag, as embedded anywhere:

```json
{ "id": 3, "name": "groceries", "color": "#198754" }
```

Transaction tag, as embedded in a transaction:

```json
{ "id": 3, "name": "groceries", "color": "#198754", "source": "rule" }
```

Rule, as returned by the API:

```json
{
  "id": 7,
  "tag": { "id": 3, "name": "groceries", "color": "#198754" },
  "match": "contains",
  "pattern": "REWE",
  "flags": null,
  "caseSensitive": false,
  "priority": 100,
  "enabled": true,
  "createdAt": "2026-03-01T10:00:00Z",
  "updatedAt": "2026-03-01T10:00:00Z"
}
```

The API uses camelCase; the DB uses snake_case. `case_sensitive` / `enabled`
integers are exposed as JSON booleans.

## API contract

Base path `/api`. Success `{ "data": ... }`; error
`{ "error": { "code": "...", "message": "..." } }`. `api.*` names map 1:1.

### Tags

#### `GET /api/tags`

- **Frontend call:** `api.tags.list({ withCounts })`
- **Query:** `withCounts` default `true`.
- **Response `200`:**
  ```json
  {
    "data": {
      "items": [
        { "id": 3, "name": "groceries", "color": "#198754", "transactionCount": 88, "ruleCount": 2, "createdAt": "..." }
      ],
      "total": 6
    }
  }
  ```
  `items` ordered by `name` ascending (case-insensitive). `transactionCount`
  counts distinct transactions carrying the tag regardless of `source`.

#### `POST /api/tags`

- **Frontend call:** `api.tags.create({ name, color })`
- **Request:** `{ "name": "groceries", "color": "#198754" }` — `color` optional.
- **Response `201`:** `{ "data": { "id": 3, "name": "groceries", "color": "#198754", "transactionCount": 0, "ruleCount": 0, "createdAt": "..." } }`
- **Errors:** `422 NAME_REQUIRED`; `422 NAME_TOO_LONG`; `422 INVALID_COLOR`;
  `409 DUPLICATE_TAG_NAME` (case-insensitive collision).

#### `GET /api/tags/:id`

- **Frontend call:** `api.tags.get({ id })`
- **Response `200`:** single tag object as above.
- **Errors:** `404 TAG_NOT_FOUND`.

#### `PUT /api/tags/:id`

- **Frontend call:** `api.tags.update({ id, name, color })`
- Partial update: omitted fields are unchanged.
- **Response `200`:** the updated tag object.
- **Errors:** `404 TAG_NOT_FOUND`; `422 NAME_REQUIRED`; `422 NAME_TOO_LONG`;
  `422 INVALID_COLOR`; `409 DUPLICATE_TAG_NAME`.
- **Note:** renaming or recolouring a tag **does not trigger re-application** —
  rules reference `tag_id`, not the name, so assignments are unaffected.

#### `DELETE /api/tags/:id`

- **Frontend call:** `api.tags.delete({ id, force })`
- **Query:** `force` default `false`.
- **Behaviour:** if any rule references the tag and `force` is not set, respond
  `409 TAG_IN_USE` with the offending rule ids in
  `error.details.ruleIds` (see `AGENTS.md` error envelope). With `force=true`,
  the tag's rules are deleted first, then the tag; `transaction_tags` rows
  cascade away.
- **Response `204`.**
- **Errors:** `404 TAG_NOT_FOUND`; `409 TAG_IN_USE`.
- **Note:** no re-application is needed — deleting a rule can only *remove*
  assignments, and the cascade already removed them.

#### `POST /api/tags/:id/merge`

Merges the tag `:id` (the **source**) into `targetId`, then deletes the source.
Used when two rules have produced near-duplicate tags ("groceries" /
"Lebensmittel").

- **Frontend call:** `api.tags.merge({ id, targetId, dryRun })`
- **Request:** `{ "targetId": 5, "dryRun": true }` — `dryRun` defaults to `true`,
  so an accidental call without it writes nothing.
- **Behaviour** (all in one DB transaction when `dryRun` is false):
  1. **Assignments.** Every `transaction_tags` row for the source is moved to the
     target. If a transaction already carries the target, the two collapse to one
     row, with `source` resolved by precedence **`manual` > `rule`** — merging
     never downgrades a manual tag to a rule tag. Consistent with §Matching.
  2. **Rules.** Every `tag_rules` row pointing at the source is repointed to the
     target. Rules that become exact duplicates of an existing rule
     (same `tag_id`, `match`, `pattern`, `flags`, `case_sensitive`) are dropped,
     keeping the one with the lowest `(priority, id)`. `rulesDropped` counts
     **every** rule deleted by this deduplication, whether the survivor was
     originally on the source or the target — so a three-rule collision reports
     `2`.
  3. **Delete** the source tag.
  4. **Re-apply**, because repointed rules may now assign the target where the
     source used to match.
- **Response `200`:**
  ```json
  {
    "data": {
      "dryRun": true,
      "source": { "id": 8, "name": "Lebensmittel" },
      "target": { "id": 3, "name": "groceries" },
      "assignmentsMoved": 41,
      "assignmentsCollapsed": 3,
      "rulesMoved": 2,
      "rulesDropped": 1,
      "changes": [
        { "transactionId": 5, "occurredOn": "2026-03-01", "title": "REWE Einkauf",
          "added": ["groceries"], "removed": ["Lebensmittel"] }
      ],
      "changesTruncated": true,
      "reapply": { "dryRun": true, "transactionsScanned": 412, "transactionsChanged": 3, "assignmentsAdded": 0, "assignmentsRemoved": 0, "durationMs": 12 }
    }
  }
  ```
  `assignmentsCollapsed` counts source rows that were dropped because the target
  was already present. `changes` is capped at 50 (accepts `limit`, max 200). With
  `dryRun: true` nothing is written and `reapply` is a dry-run too.
- **Errors:** `404 TAG_NOT_FOUND` (source or target missing);
  `422 MERGE_SELF` (`targetId === id`); `422 INVALID_TARGET`;
  `500 REAPPLY_FAILED` (transaction rolled back, nothing merged).
- **Note:** the target's `name` and `color` are never changed by a merge.

### Tag rules

#### `GET /api/tag-rules`

- **Frontend call:** `api.tagRules.list({ enabled, withCounts })`
- **Query:** `enabled` optional (`true`/`false`); `withCounts` default `false`.
- **Response `200`:**
  ```json
  { "data": { "items": [ /* rule objects, ordered by priority asc, id asc */ ], "total": 9 } }
  ```
  With `withCounts=true`, each rule also carries `matchCount`: the number of
  transactions that currently match **this rule alone** (regardless of other
  rules and of what is already assigned).

#### `POST /api/tag-rules`

- **Frontend call:** `api.tagRules.create({ tagId, match, pattern, flags, caseSensitive, priority, enabled })`
- **Request:** only `tagId`, `match`, `pattern` are required; `priority`
  defaults to the next free value (see §Ordering), `enabled` defaults `true`.
- **Behaviour:** validate → insert → **re-apply to all transactions** → respond.
  The insert and the re-apply run in one DB transaction; a failure rolls back
  both.
- **Response `201`:**
  ```json
  {
    "data": {
      "rule": { /* rule object */ },
      "reapply": {
        "dryRun": false,
        "transactionsScanned": 412,
        "transactionsChanged": 12,
        "assignmentsAdded": 14,
        "assignmentsRemoved": 0,
        "durationMs": 38
      }
    }
  }
  ```
- **Errors:** `422 INVALID_MATCH`; `422 INVALID_PATTERN`; `422 INVALID_REGEX`
  (message includes the engine error); `422 UNSUPPORTED_FLAG` (message names the
  offending flag); `422 INVALID_PRIORITY`; `404 TAG_NOT_FOUND`.

#### `GET /api/tag-rules/:id`

- **Frontend call:** `api.tagRules.get({ id })`
- **Response `200`:** the rule object (with `matchCount`).
- **Errors:** `404 RULE_NOT_FOUND`.

#### `PUT /api/tag-rules/:id`

- **Frontend call:** `api.tagRules.update({ id, ...fields })`
- Partial update of `tagId`, `match`, `pattern`, `flags`, `caseSensitive`,
  `priority`, `enabled`. Omitted fields unchanged. Changing `match` from `regex`
  to a non-regex type clears `flags`; changing to `regex` sets `flags` to `i`
  unless supplied.
- **Behaviour:** validate → update → re-apply → respond, in one DB transaction.
- **Response `200`:** same shape as `POST` (rule + reapply summary).
- **Errors:** as `POST`, plus `404 RULE_NOT_FOUND`.

#### `DELETE /api/tag-rules/:id`

- **Frontend call:** `api.tagRules.delete({ id })`
- **Behaviour:** delete → re-apply → respond. Rule deletion removes only the
  assignments that rule was responsible for; assignments still produced by other
  rules remain.
- **Response `200`:** `{ "data": { "deleted": 7, "reapply": { ... } } }`
- **Errors:** `404 RULE_NOT_FOUND`.

#### `POST /api/tag-rules/reorder`

- **Frontend call:** `api.tagRules.reorder({ ids })`
- **Request:** `{ "ids": [7, 3, 12, 5] }` — must be exactly the ids of all
  existing rules, each once.
- **Behaviour:** assigns `priority` in steps of 100 in the given order
  (`100, 200, 300, …`) → re-apply → respond.
- **Response `200`:** `{ "data": { "items": [ /* all rule objects, reordered */ ], "reapply": { ... } } }`
- **Errors:** `422 INVALID_ORDER` (missing, extra, or duplicated ids);
  `404 RULE_NOT_FOUND`.

#### `POST /api/tag-rules/simulate`

The dry-run behind the rule editor. Never writes anything.

- **Frontend call:** `api.tagRules.simulate({ change, limit })`
- **Request:**
  ```jsonc
  {
    "change": {
      "op": "create",                 // "create" | "update" | "delete"
      "rule": {                       // required for create/update (full rule shape, unsaved)
        "id": 7,                      // required for update/delete
        "tagId": 3, "match": "contains", "pattern": "REWE",
        "flags": null, "caseSensitive": false, "priority": 100, "enabled": true
      }
    },
    "limit": 50                       // max sample rows returned, default 50, max 200
  }
  ```
- **Behaviour:** build the would-be rule set (current rules with `change`
  applied), evaluate it against every transaction, diff against the current
  `source='rule'` assignments, and return the diff without writing.
- **Response `200`:**
  ```json
  {
    "data": {
      "dryRun": true,
      "transactionsScanned": 412,
      "transactionsChanged": 12,
      "assignmentsAdded": 14,
      "assignmentsRemoved": 3,
      "tagCounts": { "3": 88, "5": 31 },
      "changes": [
        { "transactionId": 5, "occurredOn": "2026-03-01", "title": "REWE Einkauf",
          "added": ["groceries"], "removed": ["misc"] }
      ],
      "changesTruncated": true,
      "durationMs": 41
    }
  }
  ```
  `changes` is capped at `limit`. `tagCounts` maps tag id → resulting assignment
  count for tags that changed. `added`/`removed` are tag **names**.
- **Errors:** `422 INVALID_CHANGE`; plus the same validation errors as
  `POST /api/tag-rules` for the pending rule; `404 RULE_NOT_FOUND` (update/delete
  of a nonexistent rule).

### Re-application

#### `POST /api/tags/reapply`

- **Frontend call:** `api.tags.reapply({ dryRun })`
- **Request:** `{ "dryRun": true }` (default `true`).
- **Behaviour:** with `dryRun: true`, compute and return the diff against the
  **currently saved** rule set; with `dryRun: false`, apply it.
- **Response `200`:** identical shape to `simulate` (`dryRun` reflects the
  request).
- **Errors:** `500 REAPPLY_FAILED` (transaction rolled back; nothing changed).

### Manual tagging

The transactions resource as a whole is specified elsewhere; this spec defines
only the tag fragment and this one mutation.

#### `PUT /api/transactions/:id/tags`

- **Frontend call:** `api.transactions.setTags({ id, tagIds })`
- **Request:** `{ "tagIds": [3, 5] }` — the complete desired **manual** tag set.
  Idempotent: the same payload twice is a no-op the second time.
- **Behaviour:** delete all `source='manual'` rows for the transaction, then
  insert one row per id in `tagIds`. Rows with `source='rule'` are never touched.
  If a requested tag already exists as a rule-sourced row, it is left as `rule`
  and not duplicated (the tag is still present on the transaction).
- **Response `200`:** `{ "data": { "transactionId": 5, "tags": [ /* transaction tag fragments */ ] } }`
- **Errors:** `404 TRANSACTION_NOT_FOUND`; `422 INVALID_TAG_IDS` (not an array,
  non-integer members, or more than 100 entries); `404 TAG_NOT_FOUND` (an id does
  not exist).

#### `GET /api/transactions/:id`

Defined for completeness of the fragment; full transaction CRUD is out of scope.

- **Response `200`:** includes `tags: [ /* transaction tag fragments, ordered by name */ ]`.

#### `GET /api/transactions`

Added because the manual-tagging UI needs a list to work from. Minimal and
paged; the full transactions resource (editing, deleting, richer filters) remains
a separate future spec.

- **Frontend call:** `api.transactions.list({ year, month, tagIds, untagged, q, limit, offset })`
- **Query:**
  | Param | Type | Default | Notes |
  | ----- | ---- | ------- | ----- |
  | `year` | integer | — | filter by calendar year |
  | `month` | integer | — | `1`–`12`; requires `year` |
  | `tagIds` | string | — | comma-separated tag ids, OR semantics |
  | `untagged` | boolean | `false` | only transactions with no tags |
  | `q` | string | — | case-insensitive substring match on `title` |
  | `limit` | integer | `50` | max `200` |
  | `offset` | integer | `0` | |
- **Response `200`:**
  ```json
  {
    "data": {
      "items": [
        { "id": 5, "occurredOn": "2026-03-01", "title": "REWE Einkauf", "amountMinor": -4210,
          "currency": "EUR", "importBatchId": 12, "source": "csv",
          "tags": [ { "id": 3, "name": "groceries", "color": "#198754", "source": "rule" } ] }
      ],
      "total": 412,
      "limit": 50,
      "offset": 0
    }
  }
  ```
  Ordered by `occurred_on` descending, then `id` descending.
- **Errors:** `422 INVALID_YEAR`; `422 INVALID_MONTH`; `422 INVALID_TAG_FILTER`;
  `422 INVALID_PAGINATION`.
- **Note:** this endpoint is shared with `003-reporting.md`'s tag drill-through.
  Its filter parameters are intentionally aligned with `003`'s report filters so
  a report row can link straight to the matching transaction list.

## Tagging rule engine

This section is authoritative for matching; `001-csv-import.md` §Tagging rule
engine defers to it.

### Matching

Each enabled rule is tested against `transaction.title`, trimmed and truncated
to 512 characters. Match types:

| `match` | Test | Case handling |
| ------- | ---- | ------------- |
| `regex` | `new RegExp(pattern, flags).test(title)` | governed by `flags`; default `i` |
| `contains` | `title.includes(pattern)` | case-insensitive unless `caseSensitive` |
| `starts_with` | `title.startsWith(pattern)` | case-insensitive unless `caseSensitive` |
| `ends_with` | `title.endsWith(pattern)` | case-insensitive unless `caseSensitive` |
| `equals` | `title === pattern` | case-insensitive unless `caseSensitive` |

- For non-regex matches, case-insensitivity is implemented by lower-casing both
  sides (`title.toLowerCase().includes(pattern.toLowerCase())`). No other
  normalisation: no accent folding, no Unicode NFC beyond what `001` already
  applies when computing fingerprints, and no whitespace collapsing. "REWE  Markt"
  does **not** match `contains "REWE Markt"`.
- For `regex`, `caseSensitive` is ignored — the `i` flag governs. A rule that
  wants case-sensitive regex sets `flags` to `""`.
- Allowed `flags`: `i`, `m`, `s`, `u`. `g` and `y` are rejected at validation
  time (`422 UNSUPPORTED_FLAG`) because they carry `lastIndex` state and would
  make repeated `.test()` calls unreliable. A regex object is constructed fresh
  per transaction anyway, but rejecting them removes the footgun.

### Precedence and assignment

- **Assignment is purely additive.** Every enabled rule that matches contributes
  its `tag_id`. A transaction may carry any number of tags, and one tag may be
  contributed by several rules (it is stored once).
- Nothing short-circuits. All enabled rules are always evaluated. `priority`
  therefore affects **evaluation order and display order only**, never *which*
  tags are assigned. There is no "first match wins" mode.
- Evaluation order: `priority` ascending, then `id` ascending.
- Tags already present with `source='manual'` are never overwritten to `rule` and
  are never removed by re-application. If a rule matches a tag the user already
  added manually, the row stays `manual`.
- Disabled rules (`enabled = 0`) are skipped entirely, and their previously
  assigned tags are removed on the next re-application.

### Ordering

- `priority` is an integer in `[−10000, 10000]`. Lower sorts first.
- On create, when `priority` is omitted, the server assigns
  `max(priority) + 100` across all existing rules (or `100` when there are none),
  so new rules land at the end.
- `POST /api/tag-rules/reorder` rewrites priorities as `100, 200, 300, …` in the
  supplied order. Gaps are allowed; the UI may drag-and-drop and call `reorder`.

### Validation

Validated at the API boundary on every create/update **and** on `simulate`, so a
bad rule can never reach the database.

| Check | Error code |
| ----- | ---------- |
| `match` ∈ the five allowed values | `422 INVALID_MATCH` |
| `pattern` is a string, trimmed length 1–256 | `422 INVALID_PATTERN` |
| `regex` pattern compiles | `422 INVALID_REGEX` |
| every `flags` character ∈ `ims u` (no `g`, `y`) | `422 UNSUPPORTED_FLAG` |
| `priority` is an integer in range | `422 INVALID_PRIORITY` |
| `tagId` refers to an existing tag | `404 TAG_NOT_FOUND` |

### Re-application algorithm

Runs in one `bun:sqlite` transaction:

```text
rules     = enabled rules ordered by (priority, id), pre-compiled
txs       = select id, title from transactions
allRows   = select transaction_id, tag_id, source from transaction_tags
            grouped by transaction_id
existing  = all tag ids for tx, ANY source      (used for "already present")
ruleRows  = tag ids for tx where source = 'rule' (used for "removable")

added = []; removed = []
for tx in txs:
  desired = Set()
  for rule in rules:
    if matches(rule, tx.title): desired.add(rule.tag_id)
  haveAny  = existing.get(tx.id) ?? Set()
  haveRule = ruleRows.get(tx.id) ?? Set()
  for tag in desired not in haveAny:  added.push((tx.id, tag))
  for tag in haveRule not in desired: removed.push((tx.id, tag))

insert added rows (source='rule', created_at=now)
delete removed rows
```

- **Two different "present" sets, deliberately.** `added` compares against *all*
  existing rows regardless of `source`, so a tag the user already holds manually
  is never re-added and never reported as a change. `removed` compares against
  only `source='rule'` rows, so manual tags are never deleted.
- This makes the counters **idempotent**: running re-apply twice in a row with
  unchanged rules reports `transactionsChanged: 0` and
  `assignmentsAdded: 0` / `assignmentsRemoved: 0` on the second run, even when
  rules match tags the user holds manually.
- `transactionsScanned` = number of transactions; `transactionsChanged` = number
  of transactions with at least one add or remove; `assignmentsAdded` /
  `assignmentsRemoved` = row counts.
- `simulate` runs the identical computation and returns the diff instead of
  applying it.
- **Concurrency:** a single in-process promise-chain mutex serialises
  re-application. A second re-apply arriving while one is running waits for it
  rather than interleaving. (Single Bun process, single SQLite file.)
- **Performance:** rules are compiled once per run, not per transaction. Titles
  are loaded once into memory. At the scale this app targets (tens of thousands
  of transactions, tens of rules) a run is well under a second. A run that
  exceeds 2 000 ms logs a warning with the rule and transaction counts; see
  §Open questions for the large-dataset fallback.

## Reporting

Out of scope (`003-reporting.md`). Obligations this spec places on it:

- tag filtering/grouping must read `transaction_tags`, and should be able to
  distinguish `rule` from `manual` sources if it wants to;
- because assignment is additive, a transaction's amount may be counted under
  several tags — `003` must decide and document whether per-tag totals sum to the
  grand total (they will not, unless it splits evenly). This spec does not force
  a choice.

> **Resolved in `003-reporting.md`:** per-tag totals are **independent**. A
> transaction is counted in full under every tag it carries, so per-tag totals
> may exceed the grand total, which is computed from all transactions
> unfiltered. This is intentional and follows from `002`'s additive assignment;
> it is documented explicitly in `003` §Additive tag semantics so it is not
> mistaken for a bug.

## UI spec

### Views & templates

| Route | Template | Contents |
| ----- | -------- | -------- |
| `#/tags` | `templates/tags-list.hbs` | Tag table: colour swatch, name, transaction count, rule count, edit/delete actions |
| | `templates/tag-form.hbs` | Modal form: name, colour picker |
| | `templates/tag-delete-modal.hbs` | Confirm delete; when rules reference the tag, list them and warn |
| | `templates/tag-merge-modal.hbs` | Pick a target tag; live dry-run preview of moved/collapsed assignments and rules; confirm |
| `#/rules` | `templates/rules-list.hbs` | Rules ordered by priority, with drag handle, enable switch, tag chip, pattern preview, match/edit/delete |
| | `templates/rule-form.hbs` | Modal: tag select, match select, pattern input, flags input (regex only), case-sensitive switch (non-regex only), priority (advanced), enabled |
| | `templates/rule-simulate-panel.hbs` | Live dry-run: "Would affect N transactions" + sample titles with gained/lost tags |
| | `templates/reapply-dialog.hbs` | Dry-run diff summary + sample table + Apply button |
| `#/transactions` | `templates/transaction-tags-editor.hbs` | Dropdown of tags with checkboxes; rule-derived tags shown disabled with a badge |
| shared | `templates/partials/tag-chip.hbs` | Coloured chip |
| | `templates/partials/diff-summary.hbs` | scanned / changed / added / removed block |

### RequireJS modules

| Module | Responsibility |
| ------ | -------------- |
| `js/views/tags.js` | Tag list, create/edit/delete, delete-in-use confirmation, merge flow |
| `js/views/rules.js` | Rule list, ordering (drag via HTML5 DnD), enable toggle, create/edit/delete, re-apply dialog |
| `js/components/rule-editor.js` | Rule form + debounced `simulate` preview |
| `js/components/tag-chips.js` | Renders chips; opens the manual tag editor |
| `js/components/reapply-dialog.js` | Dry-run then apply |
| `js/util/debounce.js` | Reused from `001` |
| `js/util/toast.js` | Bootstrap toast helper for post-save summaries ("14 transactions retagged") |

`api.js` gains `api.tags.{list,get,create,update,delete,reapply}`,
`api.tagRules.{list,get,create,update,delete,reorder,simulate}`, and
`api.transactions.setTags`.

### Bootstrap 5 components

`table table-hover align-middle` for lists, `badge rounded-pill` with inline
`style="background-color:…"` for tag chips, `modal` for forms and confirmations,
`form-select` / `form-control` / `form-check form-switch` in the rule form,
`list-group` for the simulate sample, `btn-group` + `bi-grip-vertical` for drag
handles, `alert alert-warning` for the "this will change N transactions" notice,
`toast` for post-save summaries, `spinner-border` while a re-apply runs.

### Events

| Event | Handler |
| ----- | ------- |
| `input` in rule form | debounce 300 ms → `api.tagRules.simulate` |
| `change` on match select | show/hide flags vs case-sensitive controls |
| `click` Save | `api.tagRules.create` / `update`, then refresh list, show toast with reapply counts |
| `click` enable switch | `api.tagRules.update({ id, enabled })`, refresh |
| drop / dragend on a rule row | `api.tagRules.reorder({ ids })` |
| `click` "Re-apply to all transactions" | `api.tags.reapply({ dryRun: true })` → dialog → `dryRun: false` |
| toggle a tag checkbox on a transaction | `api.transactions.setTags({ id, tagIds })` |
| `click` delete tag with rules | `api.tags.delete({ id })` → on `409 TAG_IN_USE` show rule list and offer force |
| `change` target select in merge modal | `api.tags.merge({ id, targetId, dryRun: true })`, render counts |
| `click` "Merge" | `api.tags.merge({ id, targetId, dryRun: false })`, refresh list, toast counts |

Client state is local to each view; there is no global store (consistent with
`001`).

## Edge cases

- **Rule matching nothing** — allowed; `matchCount` is 0 and re-apply is a no-op.
- **Two rules contributing the same tag to the same transaction** — stored once.
- **A rule matching a manually-tagged tag** — row stays `source='manual'`; the
  rule does not "take over" and re-apply does not remove it.
- **Deleting a rule whose tags were later manually added** — the manual tag
  survives; only `source='rule'` rows are deleted.
- **Disabling a rule** — its tags are removed on the next re-application;
  re-enabling restores them.
- **Renaming a tag** — no re-apply; rules reference `tag_id`.
- **Deleting a tag that rules reference** — `409 TAG_IN_USE` unless `force=true`,
  which deletes the rules first. `transaction_tags` rows cascade.
- **Invalid regex in a stored rule** — cannot happen through the API (validated
  on save), but if a row is edited directly the engine skips it and warns
  `INVALID_RULE`, matching `001`'s defensive behaviour.
- **`g` or `y` flag** — rejected on save.
- **Very long title** — truncated to 512 chars before matching.
- **Unicode** — matching is plain `String` comparison; no accent folding. A rule
  for `Café` does not match `Cafe`.
- **Empty pattern** — `422 INVALID_PATTERN`.
- **Pattern with leading/trailing whitespace** — preserved as typed for regex;
  for the four literal matches it is compared as typed (the UI trims before
  submit, but the API does not silently trim a regex).
- **Re-apply while another re-apply runs** — serialised by the mutex; the second
  waits.
- **Re-apply failure** — the DB transaction rolls back; nothing is partially
  applied; `500 REAPPLY_FAILED`.
- **Rule save whose re-apply fails** — the rule write rolls back too; the rule is
  not saved.
- **`simulate` with an invalid pending rule** — `422`, same codes as `create`.
- **Transaction with no tags** — appears in the "untagged" count returned by
  re-apply; `003` will surface it.
- **Deleting the last rule** — allowed; re-apply removes all `rule`-sourced tags.
- **Tag name that differs only by case from an existing tag** — `409
  DUPLICATE_TAG_NAME`.

## Acceptance criteria

### Rule validation ([unit] — `tests/tagRules.test.js`)

- [ ] `[unit]` Given `match = "regex"` and pattern `"["`, then validation fails with
      `INVALID_REGEX`.
- [ ] `[unit]` Given `match = "regex"` and `flags = "gi"`, then validation fails with
      `UNSUPPORTED_FLAG` naming `g`.
- [ ] `[unit]` Given `match = "contains"` and an empty pattern, then `INVALID_PATTERN`.
- [ ] `[unit]` Given a pattern of 257 characters, then `INVALID_PATTERN`.
- [ ] `[unit]` Given `match = "nope"`, then `INVALID_MATCH`.
- [ ] `[unit]` Given `priority = 10001`, then `INVALID_PRIORITY`.
- [ ] `[unit]` Given a `tagId` that does not exist, then `TAG_NOT_FOUND`.

### Matching ([unit])

- [ ] `[unit]` Given `match = "contains"`, pattern `"rewe"`, `caseSensitive = false`, when
      the title is `"REWE Einkauf"`, then it matches.
- [ ] `[unit]` Given the same rule with `caseSensitive = true`, then it does not match.
- [ ] `[unit]` Given `match = "starts_with"`, pattern `"REWE"`, then `"REWE Markt"` matches
      and `"Bei REWE"` does not.
- [ ] `[unit]` Given `match = "ends_with"`, pattern `"GmbH"`, then `"ACME GmbH"` matches.
- [ ] `[unit]` Given `match = "equals"`, pattern `"Lohn"`, then `"Lohn"` matches and
      `"Lohn März"` does not.
- [ ] `[unit]` Given `match = "regex"`, pattern `"^REWE"`, `flags = ""`, when the title is
      `"rewe"`, then it does not match (case-sensitive).
- [ ] `[unit]` Given `match = "regex"`, pattern `"^REWE"`, no flags, then `flags` defaults
      to `i` and `"rewe"` matches.
- [ ] `[unit]` Given a title of 600 characters and a rule matching text at position 550,
      then the rule does not match (title truncated to 512).
- [ ] `[unit]` Given a title `"Café"` and a `contains` rule for `"Cafe"`, then it does not
      match.

### Assignment semantics ([unit])

- [ ] `[unit]` Given three enabled rules matching one transaction, then the transaction
      receives all three tags.
- [ ] `[unit]` Given two rules pointing at the same tag and both matching, then exactly
      one `transaction_tags` row exists for that tag.
- [ ] `[unit]` Given a rule with `enabled = 0`, then it contributes no tags.
- [ ] `[unit]` Given a transaction with a manual tag `X` and a rule that also matches `X`,
      when re-apply runs, then the row's `source` remains `manual`.
- [ ] `[unit]` Given rules at priority 100 and 200 both matching, when re-apply runs, then
      tags are evaluated in that order and both are assigned.

### Re-application ([unit])

- [ ] `[unit]` Given a transaction titled `"REWE Einkauf"` and no rules, when a
      `contains "REWE"` rule is created, then the transaction gains that tag and
      the response reports `transactionsChanged === 1`.
- [ ] `[unit]` Given the rule from the previous case, when the rule is deleted, then the
      tag is removed and `assignmentsRemoved === 1`.
- [ ] `[unit]` Given a rule that was matching, when it is disabled, then re-apply removes
      its assignments.
- [ ] `[unit]` Given a transaction with a manual tag, when a rule change triggers
      re-apply, then the manual tag is still present.
- [ ] `[unit]` Given a `simulate` call for a pending rule, then no rows are written and
      `transaction_tags` is byte-identical before and after.
- [ ] `[unit]` Given `simulate` with `op = "delete"` for an existing rule, then the
      returned `assignmentsRemoved` equals the rule's current assignment count.
- [ ] `[unit]` Given a re-apply that throws mid-way (simulated), then no `transaction_tags`
      rows are changed and the error surfaces as `REAPPLY_FAILED`.
- [ ] `[unit]` Given two concurrent `reapply` calls, then both complete and the final state
      equals the state after a single run.
- [ ] `[unit]` Given a transaction whose tag is held as `manual` and a rule that matches
      the same tag, when re-apply runs, then the row stays `manual`,
      `assignmentsAdded === 0`, and `transactionsChanged === 0`.
- [ ] `[unit]` Given `reapply` is run twice with unchanged rules, then the second run
      reports `transactionsChanged === 0`, `assignmentsAdded === 0`, and
      `assignmentsRemoved === 0` (the counters are idempotent).
- [ ] `[unit]` Given the same, when the second run is a `simulate`, then it also reports
      zero changes.

### Tags ([api] — `tests/tags.route.test.js`)

- [ ] `[api]` Given a new tag `"groceries"`, when `POST /api/tags`, then `201` with
      `transactionCount: 0`.
- [ ] `[api]` Given an existing tag `"Groceries"`, when creating `"groceries"`, then
      `409 DUPLICATE_TAG_NAME`.
- [ ] `[api]` Given a tag name of 65 characters, then `422 NAME_TOO_LONG`.
- [ ] `[api]` Given `color = "green"`, then `422 INVALID_COLOR`.
- [ ] `[api]` Given a tag with no rules, when `DELETE /api/tags/:id`, then `204` and its
      `transaction_tags` rows are gone.
- [ ] `[api]` Given a tag referenced by 2 rules, when `DELETE /api/tags/:id`, then `409
      TAG_IN_USE` listing both rule ids.
- [ ] `[api]` Given the same tag, when `DELETE /api/tags/:id?force=true`, then `204`, the
      rules are deleted, and the tag's assignments are gone.
- [ ] `[api]` Given a tag rename, then no re-application occurs and existing assignments
      are unchanged.

### Merging ([api] — `tests/tags.route.test.js`)

- [ ] `[api]` Given tag A with 41 assignments and tag B with none, when merging A into B,
      then all 41 assignments point at B and tag A no longer exists.
- [ ] `[api]` Given a transaction carrying both A and B, when merging A into B, then it
      has exactly one B row and `assignmentsCollapsed === 1`.
- [ ] `[api]` Given a transaction with a `manual` A and a `rule` B, when merging A into B,
      then the resulting B row has `source: "manual"` (manual is never
      downgraded).
- [ ] `[api]` Given a `rule` A and a `manual` B on the same transaction, when merging A
      into B, then the B row stays `manual`.
- [ ] `[api]` Given 2 rules on A, when merging A into B, then both rules point at B and
      re-apply has run.
- [ ] `[api]` Given a rule on A that is identical to an existing rule on B, when merging,
      then the duplicate is dropped and `rulesDropped === 1`.
- [ ] `[api]` Given `dryRun: true` (the default), then no rows change, the source tag
      still exists, and the response reports the same counts a real merge would.
- [ ] `[api]` Given `targetId` equal to the source id, then `422 MERGE_SELF`.
- [ ] `[api]` Given a nonexistent `targetId`, then `404 TAG_NOT_FOUND`.
- [ ] `[api]` Given a merge, then the target's `name` and `color` are unchanged.

### Tag rules ([api] — `tests/tagRules.route.test.js`)

- [ ] `[api]` Given a valid rule, when `POST /api/tag-rules`, then `201` and the response
      contains both `rule` and `reapply` with `dryRun: false`.
- [ ] `[api]` Given a rule created without `priority`, then its priority is
      `max(existing) + 100`, or `100` when none exist.
- [ ] `[api]` Given `PUT /api/tag-rules/:id` changing the pattern, then the response's
      `reapply.assignmentsAdded`/`assignmentsRemoved` reflect the new pattern and
      existing transactions are updated.
- [ ] `[api]` Given `match` changed from `regex` to `contains`, then `flags` is cleared.
- [ ] `[api]` Given `POST /api/tag-rules/reorder` with all ids, then priorities become
      100, 200, 300… in the given order.
- [ ] `[api]` Given `reorder` with a duplicated id, then `422 INVALID_ORDER`.
- [ ] `[api]` Given `simulate` with `op = "create"`, then the response has
      `dryRun: true` and `changes` is capped at `limit`.
- [ ] `[api]` Given `GET /api/tag-rules?withCounts=true`, then every rule carries a
      numeric `matchCount`.
- [ ] `[api]` Given a rule id that does not exist, when fetching, updating, or deleting,
      then `404 RULE_NOT_FOUND`.

### Manual tagging ([api] — `tests/transactionTags.route.test.js`)

- [ ] `[api]` Given `tagIds: [3, 5]`, when `PUT /api/transactions/:id/tags`, then both
      tags exist with `source: "manual"`.
- [ ] `[api]` Given the same call again, then the result is identical (idempotent).
- [ ] `[api]` Given `tagIds: [3]` after `[3, 5]`, then tag 5's manual row is deleted and
      tag 3 remains.
- [ ] `[api]` Given a transaction with a rule-sourced tag, when `setTags` is called with
      an unrelated tag, then the rule-sourced row is untouched.
- [ ] `[api]` Given a `tagIds` entry that already exists as `rule`, then no duplicate row
      is created and `source` stays `rule`.
- [ ] `[api]` Given `tagIds` containing a nonexistent id, then `404 TAG_NOT_FOUND`.
- [ ] `[api]` Given `tagIds` that is not an array, then `422 INVALID_TAG_IDS`.

### UI ([browser] — automated in `tests/browser/tagging.ui.test.js`)

- [ ] `[browser]` Given the rule form, when I type a pattern, then within 300 ms a preview
      shows how many transactions would be affected.
- [ ] `[browser]` Given a rule that would affect 14 transactions, when I save it, then a toast
      reports "14 transactions retagged".
- [ ] `[browser]` Given I toggle a rule's enable switch, then the list updates and a toast
      reports the resulting change count.
- [ ] `[browser]` Given I click "Re-apply to all transactions", then I see a diff summary and
      must confirm before anything is written.
- [ ] `[browser]` Given a transaction row, when I toggle a tag in the dropdown, then the chip
      updates immediately and a page reload shows the same state.
- [ ] `[browser]` Given a rule-derived tag on a transaction, then it is shown but not
      editable in the manual editor.
- [ ] `[browser]` Given I delete a tag used by rules, then I am warned which rules use it and
      must confirm.
- [ ] `[browser]` Given any action, when I watch the network tab, then every request goes to
      `/api/...` and originates from the `api` module.

## Task breakdown

1. **Backend — validation.** `src/server/services/tagRules.js`: `validateRule()`
   (match, pattern, flags, priority, tag existence) and `compileRule()`
   producing a `(title) => boolean` predicate. Pure, unit-tested.
2. **Backend — matching.** `matches(compiledRule, title)` for the five match
   types, including the 512-char truncation and case handling.
3. **Backend — diff engine.** `computeDiff(db, rules, { limit })` implementing
   §Re-application algorithm as a pure read, returning the diff object used by
   both `simulate` and `reapply`.
4. **Backend — apply.** `applyDiff(db, diff)` writing adds/deletes inside a
   caller-supplied transaction; `reapply(db)` wrapping read + apply in one
   transaction with the in-process mutex.
5. **Backend — tags service/routes.** `src/server/routes/tags.js`:
   `list/get/create/update/delete` + `POST /api/tags/reapply`, with
   `TAG_IN_USE` and `force` handling, and `POST /api/tags/:id/merge` (assignment
   move with `manual > rule` precedence, rule repointing + exact-duplicate
   dropping, source deletion, then re-apply), all in one DB transaction with
   `dryRun` support.
6. **Backend — rules routes.** `src/server/routes/tagRules.js`:
   `list/get/create/update/delete/reorder/simulate`, each write path calling
   `reapply` and returning the summary.
7. **Backend — transaction tags.** `src/server/routes/transactions.js`:
   `PUT /api/transactions/:id/tags`, a minimal paged `GET /api/transactions`
   (needed by the manual-tagging UI), and `GET /api/transactions/:id`, plus the
   `tags` fragment in the transaction representation. Full transaction CRUD
   remains out of scope.
8. **Backend — register routes** in `src/server/index.js`.
9. **Backend — tests.** `tests/tagRules.test.js` (validation, matching,
   assignment, re-application), `tests/tags.route.test.js`,
   `tests/tagRules.route.test.js`, `tests/transactionTags.route.test.js`.
10. **Frontend — api module.** Add `tags`, `tagRules`, and
    `transactions.setTags` to `src/client/js/api.js`.
11. **Frontend — tags view.** `js/views/tags.js` + `tags-list.hbs`,
    `tag-form.hbs`, `tag-delete-modal.hbs`, `tag-merge-modal.hbs`.
12. **Frontend — rules view.** `js/views/rules.js`, `js/components/rule-editor.js`,
    `js/components/reapply-dialog.js` + `rules-list.hbs`, `rule-form.hbs`,
    `rule-simulate-panel.hbs`, `reapply-dialog.hbs`, `partials/diff-summary.hbs`.
13. **Frontend — manual tagging.** `js/components/tag-chips.js` +
    `transaction-tags-editor.hbs`, wired into the transactions list.
14. **Frontend — routing & nav.** Register `#/tags` and `#/rules` in
    `js/router.js` and add nav entries to `index.html`.

## Open questions

- ~~**Merging tags.**~~ **Resolved — in scope.** `POST /api/tags/:id/merge` is
  specified in §Tags, with `manual > rule` assignment precedence, rule
  repointing, exact-duplicate rule dropping, source deletion, then re-apply. It
  defaults to `dryRun: true`.
- ~~**Rule `stop` flag.**~~ **Resolved — additive-only confirmed.** Assignment
  stays purely additive; there is no per-rule `stop`. Users approximate
  exceptions with a more specific tag rather than suppressing a broader rule's
  tag.
- **Large-dataset re-apply.** The synchronous in-process re-apply is fine for
  tens of thousands of transactions. If a user imports hundreds of thousands,
  should re-apply move to a chunked/background job (with a `reapply_runs` status
  table and polling), or is a hard transaction cap acceptable?
- **Pattern trimming.** The API rejects an empty pattern but does not trim
  whitespace, so a `contains` rule of `" REWE"` keeps its leading space. The UI
  trims before submit. Should the API trim literal (non-regex) patterns?
- **`matchCount` cost.** `withCounts=true` on the rules list evaluates every rule
  against every transaction. Acceptable now; if the dataset grows it may need
  caching or a sampled count.
- ~~**Per-tag totals in reports.**~~ **Resolved in `003-reporting.md`:** per-tag
  totals are independent and may exceed the grand total; amounts are not split
  across tags. See `003` §Additive tag semantics.
- **`transaction_tags.created_at` on re-apply.** When a rule re-adds a tag that
  was previously removed, the row is recreated with a fresh `created_at`. Is
  that meaningful enough to preserve across re-applies (i.e. keep a tombstone),
  or is a fresh timestamp fine? Assuming fresh is fine.
