# 037 — Import-only tag rules & bulk tagging

> Status: implemented
> Owner: javascript-architect
> Depends on: `001-csv-import.md` (import tagging), `002-tagging-rules.md`
> (rule engine, matching, validation, ordering, merge), `005-transaction-editing.md`
> (transaction edit + tags), `008-list-pagination-and-actions.md` and
> `018-ux-refinements.md` (transactions list selection and toolbar),
> `010-zero-knowledge-encryption.md` (all data in the encrypted store),
> `036-mobile-and-small-screens.md` (responsive tiers, stacked tables, row
> menus, full-screen scrollable modals, 44px touch targets).
> Revised by this spec: `002` (no re-apply, no simulate diff, no merge re-apply,
> rule-sourced tags editable, read-only rule match preview), `005` (title edit no
> longer re-evaluates rules; bulk tag modal), `009` (scrub no longer
> re-evaluates rules), `013` (bench scenario `domain.tagRules.diff` replaced),
> `020` (reapply dialog removed), `AGENTS.md`, `docs/style-guide.md`.
> Revised by `043-data-export-import.md` — `#/import` gains optional Comment and
> Tags column mapping and creates missing tags; enabled tagging rules still
> always run and mapped tags are added as manual assignments beside rule tags
> (manual wins when the same tag matches both). Settings JSON backup import
> restores explicit tags/rules without evaluating rules; rules still run only
> during `#/import` and never re-apply to existing transactions.

## Summary & motivation

Today a tagging rule keeps forcing its tag onto existing transactions: creating,
editing, enabling, disabling, deleting, reordering or merging rules re-applies
the rule set to every transaction (`002`), the Rules page has a manual
"Re-apply to all transactions" button, editing a transaction title re-evaluates
rules for that row (`005`), scrubbing titles does the same (`009`), and
rule-sourced tags are locked in the per-transaction tag editor. A rule like
"title contains Costco → groceries" therefore keeps tagging a Costco TV
purchase as groceries, and the user cannot remove it.

This spec changes the model to one rule: **tag rules run only during CSV
import.** After import every tag is an ordinary user-editable tag. Re-apply
(automatic and manual), the rule simulate diff, and the rule-source lock are
removed. To make bulk corrections practical, the transactions list gains a
**bulk tag modal** with tri-state tag checkboxes: one or more tags can be added
to or removed from many selected transactions in one save, and tags the user
does not change are left exactly as they are.

## Goals

- Evaluate tagging rules **only** in the CSV import preview/commit. No rule
  evaluation on rule CRUD, rule enable/reorder, tag merge, transaction edit,
  title scrub, or page load.
- Remove every re-apply surface: `#reapply-button`, `reapply-dialog`, the
  automatic diff in rule writes, `tagRules` reapply/diff/simulate APIs and the
  `reapply` field in merge results.
- Make all tag assignments editable and removable on a single transaction,
  regardless of `source`.
- Keep a read-only rule form preview: how many existing transactions match the
  pending rule, with copy stating rules only apply to new imports.
- Add bulk tagging on `#/transactions`: add or remove any number of tags on the
  selected transactions with tri-state (`all` / `none` / `mixed`) checkboxes;
  only tags the user changed are applied.
- Follow the `036` mobile tiers: the new toolbar button wraps inside the
  card-head toolbar with a 44px phone target, the bulk tags modal uses
  `modal-fullscreen-sm-down modal-dialog-scrollable` so a long tag list scrolls
  full-screen on phones, and no page-level horizontal overflow is introduced at
  any width.

## Non-goals

- No per-import "apply rules" toggle: enabled rules are always applied at
  import. The stored import option `applyTagRules` stays `true` (not exposed).
- No retroactive re-application, migration, or cleanup of existing
  `source: 'rule'` assignments — they stay exactly as stored.
- No bulk tagging on the monthly report table, tag detail, or import result; no
  "select all matching filter" across pages (selection stays per page as today).
- No creating tags from the bulk modal; it lists existing tags only.
- No undo/history for tag changes.
- No new server route, API endpoint, dependency, or record payload version.
- No change to rule matching, validation, ordering, additive semantics, tag
  merge assignment precedence (`manual > rule`), reports, or charts.

## User stories & flows

- As a user, I want a rule to tag transactions **when I import them** so that
  later rule edits do not silently change transactions I already reviewed.
- As a user, I want to fix a wrongly tagged transaction (Costco TV) by removing
  the rule's tag and adding the right one, without a re-apply bringing it back.
- As a user, I want to add one tag (or several tags) to many transactions at
  once, and remove a tag from many at once, without touching the tags I did not
  change.
- As a user, I want the rule form to tell me how many existing transactions
  match my pattern so I can sanity-check a regex before the next import.

### Flow — rule create/edit with read-only preview

1. User opens `#/rules` and clicks `#new-rule` (or a row's Edit).
2. The rule form modal (`templates/rule-form.hbs`) asks for tag, match,
   pattern, flags (regex only), case sensitivity (non-regex), enabled. There
   is no priority field.
3. After a 300 ms debounce (and on modal open), the form calls the local
   `ruleActions.previewRule(input, existingId)` and renders `#rule-simulate`:
   - valid + enabled: `Matches N existing transaction(s). Rules apply to new
     imports only; existing transactions are not changed.`
   - valid + disabled: `This rule is disabled. It will not tag future imports.`
   - invalid: the validation error message in an inline `.alert.alert-danger`.
4. Save validates and writes **only the rule record**. No transaction record is
   read for writing or written. The modal closes, the list refreshes, and a
   toast says `Rule saved`.
5. Enabling/disabling a rule writes only the rule record and toasts
   `Rule enabled` / `Rule disabled`.
6. Deleting a rule (after `#rule-delete-modal` confirmation) removes only the
   rule record, toasts `Rule deleted`, and leaves every transaction tag
   assignment untouched.
7. Reorder (Move up / Move down) writes only the changed rule priorities; no
   toast and no transaction changes.

### Flow — import (unchanged)

1. Import preview shows the tags each row would get from enabled rules.
2. Commit writes each imported transaction with its rule-derived tag
   assignments (`source: 'rule'`), exactly as today (`001`). Rules are always
   applied; there is no toggle.

### Flow — edit tags on one transaction

1. On `#/transactions` (or a report's monthly table) the row's Edit tags button
   opens the tag editor modal (`templates/transaction-tags-editor.hbs`).
2. Every tag is a normal enabled checkbox: checked when the transaction carries
   it, regardless of `source`. There is no `rule` badge, no disabled checkbox
   and no rule-derived note.
3. Save replaces the transaction's tag set with the checked tags (see
   §Tag assignment semantics) and reloads the list.

### Flow — bulk tag selected transactions

1. On `#/transactions` every row has a selection checkbox, and the header has
   `#select-all-transactions` (unchanged). The card toolbar has
   `#bulk-tag-button` (`Tag selected`) left of `#bulk-delete-button`
   (`Delete selected`); both are disabled when nothing is selected and show the
   count when rows are selected (`Tag selected (2)`, `Delete selected (2)`).
2. Clicking `#bulk-tag-button` opens `#bulk-tags-modal` in `#transactions-modals`
   (one modal at a time). Title: `Tag 1 transaction` / `Tag N transactions`.
3. The modal lists every tag sorted by name (case-insensitive) with a checkbox
   reflecting the state across the selected transactions:
   - `all` — every selected transaction carries the tag → checked;
   - `none` — no selected transaction carries it → unchecked;
   - `mixed` — some do → unchecked with `indeterminate = true` and
     `aria-checked="mixed"`. The indeterminate box uses a **tinted orange**:
     `--buu-accent-soft-2` fill, `--buu-accent-strong` border, and an
     `--buu-accent-strong`-coloured dash — visibly lighter/hollow compared to
     the solid `--buu-accent` fill + white check of `all`, never Bootstrap's
     default blue; see `docs/style-guide.md`.
4. Clicking a tag checkbox toggles its desired state: from `all` to `none`, and
   from `none` or `mixed` to `all`. A tag is **changed** when its desired state
   (`all` or `none`) differs from its initial state; an untouched `mixed` tag
   stays `mixed`. `#bulk-tags-save` is enabled only while at least one tag is
   changed.
5. Save applies only the changed tags to the selected transactions: `all` adds
   the tag where missing (`source: 'manual'`), `none` removes the tag wherever
   it is present (any `source`). Unchanged tags are not touched on any
   transaction.
6. On success: close the modal, **keep the row selection** (selected rows stay
   checked and `#bulk-tag-button` keeps its `Tag selected (N)` label), reload
   the list, and toast `1 transaction updated` / `N transactions updated`
   (N = transactions whose tags actually changed).
7. Cancel (or closing the modal) writes nothing and keeps the selection.
8. Failure: show the error inline in `#bulk-tags-alert` (`.alert.alert-danger`),
   keep the modal open and re-enable Save.

### Flow — merge two tags (updated)

1. `#/tags` Merge flow is unchanged except that step 4 of `002` (re-apply) is
   gone: assignments move/collapse (`manual > rule`), rules are repointed and
   exact duplicates dropped, the source tag is deleted. No rule is evaluated and
   no other transaction is changed. The response has no `reapply` field.

## Domain model

No record payload change, no `payload.v` bump, no vault change, no server
schema change, no API endpoint change.

| Entity | Field | Change |
| ------ | ----- | ------ |
| `Transaction` | `tags[]` | Same shape `{ tagId, source: 'rule' \| 'manual', createdAt }`. `source` is now provenance only: it no longer controls editing, removal, or re-application. Existing assignments keep their stored `source`. New assignments from the tag editor or bulk modal use `source: 'manual'`. |
| `TagRule` | all fields | Unchanged (`tagId`, `match`, `pattern`, `flags`, `caseSensitive`, `priority`, `enabled`). |
| `ImportBatch.options` | `applyTagRules` | Still stored as `true`; not exposed in the wizard. |

Rules run only in `util/import.js#buildRows` (enabled rules, additive, ordered
by `priority`, `id`), unchanged from `001`/`002`.

## Behaviour specification

### Tag assignment semantics (supersedes `002` §Manual tagging)

`transactionsUtil.applySetTags(transaction, tagIds, tags, now)` replaces the
transaction's **entire** tag set:

1. Validate `tagIds` as before: array, at most 100, every id a valid id
   (`422 INVALID_TAG_IDS`); when `tags` is supplied every id must exist
   (`404 TAG_NOT_FOUND`). Deduplicate preserving order.
2. Keep each existing assignment whose tag id is requested, preserving its
   `source` and `createdAt` and its position.
3. For requested ids not already present, append
   `{ tagId, source: 'manual', createdAt: now }` in `tagIds` order.
4. Drop every assignment whose tag id is not requested, regardless of `source`.
5. Return a new transaction object with a new `tags` array; never mutate the
   input transaction or its arrays.

`transactionsUtil.bulkTagStates(transactions, tags)` (new, pure):

- Returns an array sorted by tag name (case-insensitive) of
  `{ id, name, color, state: 'all' | 'none' | 'mixed', count }`, where `count`
  is how many of the given transactions carry the tag.
- `state` is `'none'` when `count === 0`, `'all'` when
  `count === transactions.length` (and there is at least one transaction), and
  `'mixed'` otherwise. With an empty transaction list every tag is `'none'`.

`transactionsUtil.applyBulkTags(transactions, ids, changes, tags, now)` (new,
pure):

- `ids`: validated with `validateBulkIds` (`422 INVALID_IDS`), duplicates
  collapsed.
- `changes`: non-empty array of at most 100 plain objects with exactly
  `{ tagId, state }`; `state` is `'all'` or `'none'`; tag ids unique and valid
  (`422 INVALID_TAG_CHANGES` for any other shape/state/duplicate); when `tags`
  is supplied every tag id must exist (`404 TAG_NOT_FOUND`).
- For each requested transaction: `state: 'all'` appends
  `{ tagId, source: 'manual', createdAt: now }` when the tag is absent;
  `state: 'none'` removes the assignment for that tag if present (any source);
  tags not listed in `changes` are preserved exactly.
- Returns `{ updated, updatedIds, missingIds, updatedTransactions }`.
  `updatedIds` lists only transactions whose assignments changed; `updated`
  equals `updatedIds.length`; `missingIds` lists requested ids not in
  `transactions`; `updatedTransactions` holds new transaction objects (new
  `tags` arrays) only for changed transactions. Inputs are never mutated.

### Transaction edits and scrubbing

- `transactionsUtil.updateTransaction(transaction, input, now, currency)`:
  drop the `rules` parameter and rule re-evaluation. It still validates the
  edit and recomputes the fingerprint; `tags` are copied unchanged (same
  assignments, sources and timestamps). Title edits never add or remove tags.
- `transactionsUtil.updateTransactionTitles(transactions, updates, now, currency)`:
  drop the `rules` parameter and rule re-evaluation; titles and fingerprints
  change, `tags` are copied unchanged.
- Remove `transactionsUtil.reevaluateRuleTags` and its export.
- Callers updated: `components/transaction-actions.js` (no
  `store.getAll('tag_rule')`), `views/privacy.js` (no tag-rule read).

### Rule actions (client module `components/rule-actions.js`)

Remove `reapplyAll` and all diff computation. No rule action reads or writes
transaction records except `previewRule`.

| Function | Behaviour | Returns |
| -------- | --------- | ------- |
| `previewRule(input, existingId)` | Load tags/rules/transactions; for an edit find `existingId` (`404 RULE_NOT_FOUND`); validate with `tagRules.validateRuleInput` (same errors as save); if disabled return `{ enabled: false, matchCount: 0 }`; else count existing transactions whose title matches the pending rule (`tagRules.matchCount`) | `Promise<{ enabled: boolean, matchCount: number }>` |
| `createRule(input)` | Validate; build rule record (`crypto.generateRecordId()`, `createdAt`/`updatedAt` now, default priority `nextPriority`); `store.save('tag_rule', rule)` | `Promise<{ rule }>` |
| `updateRule(id, input)` | Find (`RULE_NOT_FOUND`); validate; write updated rule | `Promise<{ rule }>` |
| `setRuleEnabled(id, enabled)` | Find (`RULE_NOT_FOUND`); write rule with `enabled` + `updatedAt` | `Promise<{ rule }>` |
| `deleteRule(id)` | Find (`RULE_NOT_FOUND`); `store.remove(id)` | `Promise<{ deleted: id }>` |
| `reorderRules(ids)` | Validate order; write only rules whose priority changed | `Promise<{ items }>` |

`rule` is `tagRules.ruleToView(rule, tags)`; `items` are all rules in the new
order, same shape as today. None of these responses has a `reapply` field.

### Rule engine (`util/tag-rules.js`)

- Keep unchanged: `MATCH_TYPES`, `ALLOWED_FLAGS`, `compileRule`, `matches`,
  `compileRules`, `activeRules`, `nextPriority`, `validateRuleInput`,
  `applyRules`, `reorderRules`, `ruleToView`, `matchCount`, `ruleTagId`,
  `ruleCaseSensitive`.
- Remove: `computeDiff`, `applyDiff`, `toSummary`, `runReapply`,
  `runReapplyDetailed`, `reapply`, `buildSimulatedRules`, `simulate`.
- `mergeTagState`: remove the re-apply step and the `reapply` result field.
  `changedTransactionIds` lists transactions whose assignments moved,
  collapsed or lost the source tag. `changes` lists only merge changes.
- `matchCount(transactions, rule)` continues to count transactions whose title
  matches the rule, regardless of current assignments.

### Removed files and DOM hooks

- Delete `src/client/js/components/reapply-dialog.js`,
  `src/client/templates/reapply-dialog.hbs`,
  `src/client/templates/partials/diff-summary.hbs`.
- `templates/rules-list.hbs`: remove `#reapply-button`; the card-head
  `.app-toolbar` keeps only `#new-rule` (`btn btn-sm btn-primary`).
- `views/rules.js`: remove the `reapply-dialog` dependency and all
  `onApplied`/`reapply` toast handling; `#rules-modals` stays.
- `components/rule-editor.js`: drop the `diff-summary` partial; `#rule-simulate`
  renders the read-only preview panel below.
- `templates/transaction-tags-editor.hbs`: remove `disabled` and the `rule`
  badge from checkboxes and the "Rule-derived tags…" note; keep
  `#transaction-tags-alert`, `#transaction-tags-save`, `data-tag-id`.
- `components/tag-chips.js`: the editor view model drops `ruleSource`.

## UI spec

### Layout pattern & style guide

Uses existing patterns: list card with `.app-card-head` + `.app-toolbar`
(secondary actions left of the primary/destructive action), centered Bootstrap
modals with a `list-group` of tag rows (`partials/tag-chip.hbs`), `.app-inline-note`
for the rule preview, toasts for outcomes. No new layout pattern. `036` is
authoritative for responsive behaviour; this spec adds no new breakpoint or
media query.

- **Small screens (`036` tiers):** `.app-card-head` and `.app-toolbar` already
  wrap (`flex-wrap`), so `#bulk-tag-button` and `#bulk-delete-button` wrap onto
  a second line below the card title without overflowing; at `≤ 575.98px` the
  existing `036` rule `.app-card-head .app-toolbar .btn` gives
  `#bulk-tag-button` `min-height: 44px` (no extra CSS needed). The bulk modal
  uses `.modal-dialog.modal-dialog-centered.modal-dialog-scrollable.modal-fullscreen-sm-down`
  per `036`: full-screen at `≤ 575.98px` with a scrollable body and 44px
  footer buttons, centered scrollable above that. The `036` stacked
  transactions table and row "⋯" menu are unchanged; this spec only adds the
  toolbar button and its modal. No page-level horizontal scroll at any width;
  the transactions table remains `app-stack-table` on phone/narrow (`036`).
- **Accessibility & tri-state colour:** bulk tag checkboxes keep a real
  `<label for>` with the tag chip text; `mixed` sets `indeterminate` and
  `aria-checked="mixed"`; `all` sets `checked`; `none` sets
  `aria-checked="false"`. `app.css` styles
  `.form-check-input[type="checkbox"]:indeterminate` as the **tinted orange**
  partial state (Bootstrap's selector is more specific than the existing
  `.form-check-input:checked` override):
  - `background-color: var(--buu-accent-soft-2)`,
  - `border-color: var(--buu-accent-strong)`,
  - `--bs-form-check-bg-image` overridden with the same 20×20 dash SVG as
    Bootstrap but stroke matching `--buu-accent-strong` (`%23c94812` in the
    default light theme; `%23f06a2e` under
    `[data-bs-theme="dark"] .form-check-input[type="checkbox"]:indeterminate`).
  `:checked` stays solid `var(--buu-accent)` with the white check. The two
  states are therefore distinguishable at a glance (solid orange = all
  selected have the tag; tinted box with orange dash = mixed), while using one
  accent hue. Modal autofocus uses
  `modalFocus.show(modal, modalEl)` (checkbox-only modal → no-op, like the
  transaction tags editor).

### Templates

| Template | Change |
| -------- | ------ |
| `templates/transactions-list.hbs` | Add `#bulk-tag-button` (`btn btn-sm btn-outline-secondary`, disabled, `Tag selected`) in `.app-toolbar` before `#bulk-delete-button` |
| `templates/bulk-tags-modal.hbs` (new) | `#bulk-tags-modal` with `.modal-dialog.modal-dialog-centered.modal-dialog-scrollable.modal-fullscreen-sm-down` (`036`); title `Tag N transactions`; `#bulk-tags-alert`; `ul.list-group` of tags (`li[data-tag-id]`, `input[type=checkbox][data-tag-id][data-initial-state][data-state]`, `id="btag-<tagId>"`, tag chip label); helper `Only tags you change are applied to the selected transactions.`; empty row `No tags defined yet.`; footer `#bulk-tags-cancel` (`btn btn-secondary`, `data-bs-dismiss="modal"`) and `#bulk-tags-save` (`btn btn-primary`, disabled until a change) |
| `templates/transaction-tags-editor.hbs` | Remove `disabled`, rule badge and note; keep ids |
| `templates/rule-simulate-panel.hbs` | Replace diff markup with: busy `Checking…`; error alert; `preview.enabled` → `.app-inline-note.app-inline-note--info` (`role="note"`) `Matches <strong>N</strong> existing transaction(s). Rules apply to new imports only; existing transactions are not changed.`; disabled → `.app-inline-note` (`role="note"`) `This rule is disabled. It will not tag future imports.` |
| `templates/rules-list.hbs` | Remove `#reapply-button` |
| `templates/reapply-dialog.hbs`, `templates/partials/diff-summary.hbs` | Delete |

### Modules

| Module | Change |
| ------ | ------ |
| `js/util/transactions.js` | `applySetTags` full replacement; new `bulkTagStates`, `applyBulkTags`; `updateTransaction`/`updateTransactionTitles` without rules; remove `reevaluateRuleTags` |
| `js/util/tag-rules.js` | Remove reapply/diff/simulate exports; `mergeTagState` without reapply |
| `js/components/rule-actions.js` | New API table in §Rule actions |
| `js/components/rule-editor.js` | Debounced `previewRule`; render preview panel |
| `js/components/bulk-tags-modal.js` (new) | Renders `bulk-tags-modal.hbs`, tracks initial/desired state per tag, toggles tri-state, calls `applyBulkTags` + `store.saveMany('transaction', updatedTransactions)`, toasts, reports success/error |
| `js/components/tag-chips.js` | Drop `ruleSource` |
| `js/views/rules.js` | Drop reapply dialog/`onApplied`; toasts `Rule saved` / `Rule enabled` / `Rule disabled` / `Rule deleted` |
| `js/views/transactions.js` | Wire `#bulk-tag-button` (disabled/count in `updateSelectionUi`), open `bulk-tags-modal`, keep selection on success, reload list |
| `js/components/transaction-actions.js` | Call `updateTransaction` without rules |
| `js/views/privacy.js` | Call `updateTransactionTitles` without rules |
| `js/components/reapply-dialog.js` | Delete |
| `css/app.css` | Add `.form-check-input[type="checkbox"]:indeterminate` tinted-orange fill (`--buu-accent-soft-2`), accent border and matching dash (`--buu-accent-strong`, per-theme SVG stroke) so mixed differs from solid-orange checked and is never Bootstrap blue |

## Edge cases

- Selected transactions where some already carry the tag and some do not →
  `mixed`; leaving it untouched changes nothing; toggling it once adds to all,
  twice removes from all.
- A tag initially `all` toggled to `none` and back to `all` → unchanged; Save
  disabled again.
- Removing a tag that came from a rule removes it like any tag; nothing brings
  it back later.
- Bulk modal with no tags defined → empty row, Save disabled.
- Selected ids include a transaction missing from the store (deleted
  elsewhere) → reported in `missingIds`, other rows still update.
- Bulk save with an unchanged change list (all tags reverted) → Save disabled,
  nothing written.
- Bulk save success keeps the row selection after the list reloads; the
  selected rows stay checked and `#bulk-tag-button` keeps `Tag selected (N)`
  so a second bulk operation (e.g. adding another tag) does not require
  reselecting.
- Bulk modal `mixed` checkbox renders tinted orange (soft fill, accent border
  and dash), clearly distinct from the solid-orange `all` checkbox and never
  Bootstrap blue (see §Accessibility & tri-state colour).
- Rule preview with an invalid regex/flags/pattern → inline validation error,
  no crash, no write.
- Rule preview with no transactions → `Matches 0 existing transactions.`
- Rule preview on a disabled rule → disabled note, no count.
- Import with zero enabled rules → no tags applied (unchanged).
- Existing stored `source: 'rule'` assignments remain readable and editable;
  no migration.
- Large numbers of tags in the modal scroll inside the modal body (full-screen
  on phones per `036`); long names use the tag chip's normal
  wrapping/truncation without page overflow.
- Merge where the source tag has assignments and a rule pointed at it → rules
  repointed, assignments moved, no other transaction gains tags.
- Reordering rules changes only `priority`/`updatedAt` of changed rules.

## Acceptance criteria

### Assignment semantics (`[unit]` — `tests/transactions.test.js`)

- [ ] `[unit]` Given a transaction with rule tag A and manual tag B, when
      `applySetTags(tx, [B, C], tags, now)`, then A is removed, B keeps its
      original `source`/`createdAt`, and C is added with `source: 'manual'`.
- [ ] `[unit]` Given a rule-sourced tag A, when `applySetTags(tx, [A], tags)`,
      then A remains with `source: 'rule'` and its original `createdAt`.
- [ ] `[unit]` Given an unknown tag id with `tags` supplied, then
      `TAG_NOT_FOUND`; non-array or >100 ids → `INVALID_TAG_IDS`.
- [ ] `[unit]` Given any `applySetTags` call, then the input transaction and
      its `tags` array are not mutated.
- [ ] `[unit]` Given `bulkTagStates(selected, tags)`, then a tag on all selected
      is `'all'`, on none is `'none'`, on some is `'mixed'`, results are sorted
      by name, and an empty selection yields `'none'` for every tag.
- [ ] `[unit]` Given `applyBulkTags` with `state: 'all'` for a tag, then every
      selected transaction without it gains it as `source: 'manual'`; with
      `state: 'none'`, every selected transaction loses it regardless of
      `source`; unlisted tags are untouched on every transaction.
- [ ] `[unit]` Given `applyBulkTags` where one tag is changed, then
      `updatedIds`/`updatedTransactions` contain only changed transactions,
      `updated === updatedIds.length`, and missing ids appear in `missingIds`.
- [ ] `[unit]` Given malformed changes (empty, duplicate tagId, bad state,
      unknown keys), then `INVALID_TAG_CHANGES`; unknown tag with `tags`
      supplied → `TAG_NOT_FOUND`; bad ids → `INVALID_IDS`.
- [ ] `[unit]` Given `applyBulkTags`, then input transactions and their tag
      arrays are not mutated.

### Edits and scrubbing (`[unit]` — `tests/transactions.test.js`)

- [ ] `[unit]` Given an enabled rule matching a new title, when
      `updateTransaction` changes the title to match it, then the fingerprint
      changes and `tags` are unchanged (no tag added or removed).
- [ ] `[unit]` Given a title scrub via `updateTransactionTitles` that makes a
      rule match or stop matching, then titles/fingerprints change and `tags`
      are unchanged.

### Rule engine & actions (`[unit]` — `tests/tagRules.test.js`, `tests/storeCache.test.js`)

- [ ] `[unit]` Given `tagRules.matchCount(transactions, rule)`, then it counts
      title matches regardless of existing assignments.
- [ ] `[unit]` Given `ruleActions.previewRule` with a valid enabled rule, then
      `{ enabled: true, matchCount: N }` with N = matching existing
      transactions; disabled → `{ enabled: false, matchCount: 0 }`; invalid
      pattern/regex/flags → rejects with the same code as `validateRuleInput`;
      unknown edit id → `RULE_NOT_FOUND`.
- [ ] `[unit]` Given `createRule`, `updateRule`, `setRuleEnabled`, `deleteRule`
      or `reorderRules`, then only `tag_rule` records are written (no
      transaction record writes), and the result has `rule`/`deleted`/`items`
      with no `reapply` key.
- [ ] `[unit]` Given `mergeTagState`, then the result has no `reapply` field and
      no transaction outside the merged source tag's assignments changes,
      even if a moved rule matches other titles.
- [ ] `[unit]` Given `tagRules` module exports, then `computeDiff`, `applyDiff`,
      `toSummary`, `runReapply`, `reapply`, `buildSimulatedRules` and
      `simulate` are absent.

### UI — rules (`[browser]` — `tests/browser/tagging.ui.test.js`, `tests/browser/ui-refresh.ui.test.js`, `tests/browser/modal-focus.ui.test.js`)

- [ ] `[browser]` Given `#/rules`, then `#reapply-button` does not exist and
      `.app-card-head .app-toolbar` contains `#new-rule` (`btn btn-sm
      btn-primary`).
- [ ] `[browser]` Given the rule form with tag selected and pattern matching
      one existing transaction, then `#rule-simulate` reads `Matches 1 existing
      transaction.` and `Rules apply to new imports only; existing transactions
      are not changed.`, with no network request.
- [ ] `[browser]` Given the rule form with the Enabled switch off, then
      `#rule-simulate` reads `This rule is disabled. It will not tag future
      imports.` and shows no match count.
- [ ] `[browser]` Given saving a rule matching 14 transactions, then a toast
      reads `Rule saved`, only a `tag_rule` record is written (no transaction
      record in `fetchLog`), and the existing transactions' tags are unchanged.
- [ ] `[browser]` Given toggling a rule's enable switch, then the toast reads
      `Rule enabled` or `Rule disabled` and transaction records are unchanged.
- [ ] `[browser]` Given confirming rule delete in `#rule-delete-modal`, then a
      toast reads `Rule deleted` and existing transaction assignments are
      unchanged.
- [ ] `[browser]` Given Move up/Move down, then no retagged toast appears and
      transaction records are unchanged.

### UI — single transaction tags (`[browser]` — `tests/browser/tagging.ui.test.js`, `tests/browser/transactions.ui.test.js`)

- [ ] `[browser]` Given a transaction with a rule-sourced tag, when Edit tags
      opens, then that tag's checkbox is checked and enabled, no `rule` badge
      is shown, and no rule-derived note appears.
- [ ] `[browser]` Given the rule-sourced tag is unchecked and Save clicked,
      then the chip disappears, the stored assignment is gone, and a reload
      keeps it removed.
- [ ] `[browser]` Given editing a transaction title to match an enabled rule,
      then after saving the row shows no new tag chip.

### UI — bulk tagging (`[browser]` — `tests/browser/transactions.ui.test.js`)

- [ ] `[browser]` Given no rows selected, then `#bulk-tag-button` is disabled
      and reads `Tag selected`; with two rows selected it is enabled and reads
      `Tag selected (2)`; it sits before `#bulk-delete-button` in
      `.app-toolbar` and both are `btn-sm`.
- [ ] `[browser]` Given two selected transactions (one with `groceries`, none
      with `travel`, both with `home`), when `#bulk-tag-button` is clicked,
      then `#bulk-tags-modal` opens in `#transactions-modals` with title
      `Tag 2 transactions`, `groceries` checkbox has `data-state="mixed"` and
      `indeterminate === true`, `travel` is unchecked with `data-state="none"`,
      `home` is checked with `data-state="all"`, and `#bulk-tags-save` is
      disabled.
- [ ] `[browser]` Given the modal above, when only `groceries` is clicked to
      checked and Save clicked, then the transaction without `groceries` gains
      it with `source: 'manual'` and the one that already had it keeps its
      `source: 'rule'` assignment, `travel` stays absent on both, the row
      selection is kept (both row checkboxes stay checked and
      `#bulk-tag-button` reads `Tag selected (2)`), the list reloads with the
      new chips, and a toast reads `1 transaction updated` (only the changed
      transaction is counted).
- [ ] `[browser]` Given a checked tag whose assignments include `source:
      'rule'` and `source: 'manual'`, when it is toggled to unchecked and
      saved, then both transactions lose that tag.
- [ ] `[browser]` Given a mixed tag clicked once (to checked) and again (to
      unchecked), then Save stays enabled for the change to `none`; clicking
      back to its original state disables Save.
- [ ] `[browser]` Given Cancel on `#bulk-tags-modal`, then no record is written
      and the row selection is kept.
- [ ] `[browser]` Given no tags exist, then the modal shows `No tags defined
      yet.` and `#bulk-tags-save` is disabled.
- [ ] `[browser]` Given a bulk save, then every write goes through the `api`
      module to `/api/records/*` or `/api/records/batch` and only changed
      transactions are written.
- [ ] `[browser]` Given the bulk modal's `mixed` checkbox, then `indeterminate`
      is `true`, `aria-checked` is `mixed`, and `app.css` styles the
      indeterminate checkbox with tinted-orange `--buu-accent-soft-2` fill,
      `--buu-accent-strong` border and accent stroke (distinct from `:checked`
      `--buu-accent`; the Bootstrap blue override is replaced).
- [ ] `[unit]` Given `templates/bulk-tags-modal.hbs`, then its `.modal-dialog`
      class list contains `modal-dialog-centered`, `modal-dialog-scrollable`
      and `modal-fullscreen-sm-down` (satisfies the `036` template test).

### Real browser (`[e2e]` — scenario `bulk-tags-mobile` in `tests/e2e/scenarios/`)

- [ ] `[e2e]` Given a 390×844 viewport, seeded tags and transactions on
      `#/transactions`, when two rows are selected and `#bulk-tags-modal` is
      opened with at least 12 tags, then the page has no horizontal overflow
      (`documentElement.scrollWidth <= innerWidth`), both `#bulk-tag-button` and
      `#bulk-delete-button` are visible, inside the viewport and at least 44px
      tall, the modal fills the viewport (`width` = viewport width, `top` = 0)
      with a scrollable `.modal-body` (content taller than the body),
      `#bulk-tags-save` is reachable without horizontal scrolling and its
      bounding box is at least 44px tall, the modal's mixed tag checkbox has
      the computed `--buu-accent-soft-2` fill and `--buu-accent-strong` border
      (different from the checked tag checkbox's `--buu-accent` fill, and not
      Bootstrap blue `rgb(13, 110, 253)`), and there are no page or console
      errors.

## Task breakdown

1. **Docs.** Apply the superseded notes to `002`, `005`, `009`, `013`
   (bench scenario `domain.tagRules.diff` → `domain.tagRules.applyRules`),
   `020` (reapply dialog removed), `AGENTS.md` (import-only rules, editable
   tags, bulk tagging), and `docs/style-guide.md` (Rules toolbar is `#new-rule`
   only; bulk tagging toolbar + modal). Bump `package.json` to `0.4.0` and add
   the `CHANGELOG.md` entry (`Added`: bulk tagging; `Changed`: rules apply only
   at import, rule-applied tags editable, rule match preview) per `032`.
2. **Domain — transactions util.** `applySetTags` full replacement;
   `bulkTagStates`; `applyBulkTags`; drop `reevaluateRuleTags` and the rules
   parameter from `updateTransaction`/`updateTransactionTitles`; update callers
   (`transaction-actions.js`, `privacy.js`).
3. **Domain — tag rules util.** Remove reapply/diff/simulate functions; simplify
   `mergeTagState`.
4. **Client actions.** Rewrite `rule-actions.js` (`previewRule`, write-only
   rule mutations, no reapply); update `rule-editor.js` and
   `rule-simulate-panel.hbs`.
5. **Rules view.** Remove `#reapply-button`, `reapply-dialog.js`,
   `reapply-dialog.hbs`, `diff-summary.hbs`, and reapply toasts; add
   `Rule saved` / `Rule enabled` / `Rule disabled` / `Rule deleted` toasts.
6. **Tag editor.** Remove the rule-source lock/badge/note in `tag-chips.js` and
   `transaction-tags-editor.hbs`.
7. **Bulk tagging.** Add `bulk-tags-modal.hbs` (with the `036` modal classes)
   + `components/bulk-tags-modal.js`; add `#bulk-tag-button` and wiring in
   `views/transactions.js` (`updateSelectionUi`, open modal, keep selection,
   reload, toast). `transactions-list.hbs` also receives the `036` stacked-table
   / row-menu changes; keep `#bulk-tag-button` in the card-head `.app-toolbar`
   left of `#bulk-delete-button`. `036`'s template list mentions
   `reapply-dialog.hbs`, which step 5 deletes (no class update needed there).
8. **Tests.** Update `tests/tagRules.test.js`, `tests/transactions.test.js`,
   `tests/storeCache.test.js`, `tests/browser/tagging.ui.test.js`,
   `tests/browser/transactions.ui.test.js`, `tests/browser/ui-refresh.ui.test.js`,
   `tests/browser/modal-focus.ui.test.js`, `tests/browser/pagination.ui.test.js`
   as needed; add the `[browser]` bulk-tag cases and the `[e2e]` scenario
   `tests/e2e/scenarios/bulk-tags-mobile.e2e.js`.
9. **Bench.** Replace `domain.tagRules.diff` in `tests/bench/lib/scenarios.js`
   with `domain.tagRules.applyRules` (measure `tagRules.applyRules` for every
   generated transaction against all rules; keep the same profiles and budgets)
   and update `013`.
10. **Screenshots.** The `tagging-rules` README scene no longer shows
    `#reapply-button`; regenerate `docs/screenshots/tagging-rules.png` with
    `bun run shot -- --scene=tagging-rules` where Git LFS is active (`034`), or
    report it as pending for the user.

## Open questions

None — all decisions confirmed with the user on 2026-12-28: remove all
re-apply; rule-applied tags editable per transaction; keep a read-only rule
match preview; no rule evaluation on title edit; rules always applied at
import; bulk tagging uses tri-state keep/add/remove where only tags the user
changed are applied.
