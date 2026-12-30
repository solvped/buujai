# 048 — Undo the last data action

> Status: implemented
> Owner: javascript-architect
> Depends on: `005-transaction-editing.md`, `008-list-pagination-and-actions.md`,
> `009-pii-redaction.md`, `014-client-store-performance.md`,
> `017-account-settings-theme-and-session-security.md`, `018-ux-refinements.md`,
> `020-modal-autofocus.md`, `036-mobile-and-small-screens.md`,
> `037-import-only-tagging-and-bulk-tags.md`, `040-transaction-comments.md`,
> `043-data-export-import.md`, `044-mobile-modal-back-month-cells-and-tag-colors.md`,
> `046-settings-sections.md`, `047-account-storage-quota.md`,
> `docs/style-guide.md`, `AGENTS.md`.
> Revises (read `048` as authoritative where it differs):
> - `005` / `008` / `018` — transaction, tag, tagging-rule and redaction-rule
>   delete confirmation copy changes from `This cannot be undone.` to
>   `You can undo for 10 seconds.` (exact strings below).
> - `009` — scrubbing existing titles is undoable for the single-level
>   10-second window; the scrub preview warning is updated. The non-goal "undo
>   for scrubbing" is replaced by this transient client-side undo.
> - `037` — "No undo/history for tag changes" is replaced for the single-level
>   last-action undo listed here (no multi-level history or server log).
> - `AGENTS.md` — new policy rule: every new feature that mutates encrypted
>   records must consider undo (see §Policy for new features).
> Revised by `050-transactions-page-enhancements.md` — manually created
> transactions are undoable: the success toast reads `Transaction added` with
> a 10-second **Undo** that deletes the created record (`store.remove(id)`).
> Decisions confirmed with the user:
> - Undo covers **all reversible data actions** listed in
>   §Undoable actions; CSV import, backup import, Delete data, account/session/
>   security actions and account preferences are excluded.
> - **Single-level** undo: a toast shows the existing result message plus an
>   **Undo** button for **10 seconds**. A new action replaces the previous
>   undo; there is no stack and no Ctrl/Cmd+Z shortcut.
> - Scrubbing existing transaction titles is included.
> - New features must explicitly consider whether their data actions need
>   undo; this becomes an `AGENTS.md` convention rule.

## Summary & motivation

Most data mutations in Buujai happen immediately in the browser and are
persisted as encrypted records with no recovery path. A mistaken delete, merge,
bulk tag change, scrub or rule edit currently cannot be reversed.

This spec adds a small, client-side, single-level undo for the last reversible
data action:

- the success toast for an undoable action gets an **Undo** button,
- clicking it restores the exact pre-action encrypted records through the normal
  `encrypted-store` APIs,
- the offer expires after 10 seconds, is replaced by the next action, and is
  cancelled by navigation, logout, session expiry or vault lock,
- undo state lives only in JS memory and never touches the server, browser
  storage, vault format or plaintext logs.

No server, API, schema, dependency or record-format change is needed.

## Goals

- Restore any supported reversible data action exactly, including dependent
  records (for example tag delete restores the tag, its deleted rules and the
  removed transaction assignments).
- Use one shared controller (`js/util/undo.js`) so every action offers undo the
  same way and cannot overwrite a newer action.
- Offer undo without blocking or altering the existing action confirmation
  modals, validation, error handling or zero-knowledge guarantees.
- Update delete/scrub copy that currently claims the action cannot be undone.
- Add a policy rule so future data-mutating features are designed with undo
  considered.

## Non-goals

- No multi-level undo stack, redo, Ctrl/Cmd+Z keybinding, or per-action undo
  history UI.
- No undo after the 10-second window, page reload, route change, logout,
  session expiry or vault lock.
- No soft delete, tombstones, server-side history, audit log or recovery
  endpoint.
- **Not undoable:** CSV import commit, JSON backup import, Settings Delete data
  categories, Delete account, vault reset, password change, passkey add/remove,
  session sign-out/forget, trusted-device changes, theme, currency and
  inactivity timeout preferences, and export actions.
- No undo of changes made outside this browser/session or conflict resolution
  between tabs/devices.
- No new runtime dependency; no change to record payload version, vault version
  or API surface.

## User stories & flows

- As a user, I delete a transaction, see `Transaction deleted` with an **Undo**
  button, click it within 10 seconds, and the transaction returns with its
  tags, comment, import linkage and fingerprint intact.
- As a user, I edit a transaction or its tags, delete or merge a tag, change or
  reorder a tagging rule, change or reorder a redaction rule, or scrub existing
  titles; each success toast offers Undo and clicking it restores the exact
  previous state.
- As a user, if I perform another action while an undo is still offered, the
  old offer disappears and only the newest action can be undone.
- As a user, if I navigate away, log out, my session expires, or my vault
  locks, any offered undo disappears and cannot be triggered later.
- As a user, if undo persistence fails, I see a clear error toast and my data
  remains in the state before the undo attempt.

**Flow — offer and undo a delete:**
1. User opens the delete transaction confirmation modal. Copy reads
   `Delete this transaction? You can undo for 10 seconds.`
2. User confirms. Store deletes the record and the view refreshes.
3. Toast shows `Transaction deleted` with an **Undo** button and a close button;
   its lifetime is 10 seconds.
4. Before confirmation the view captured the pre-action transaction view. The
   undo controller stores a `run` function that restores that snapshot via
   `store.applyBatch({ puts: [{ kind: 'transaction', id, payload }], deletes: [] })`.
5. User clicks **Undo**. The button disables and reads `Undoing…`. The store
   re-encrypts and persists the record; the view refreshes; toast shows
   `Undone`.
6. If the 10 seconds elapsed, the toast was closed, another action replaced it,
   or navigation/logout cleared it, the button is gone or inert.

**Flow — replacement and cancellation:**
1. User updates a tag; toast `Tag updated` offers Undo.
2. User deletes a redaction rule; the first toast is hidden, its undo is
   invalidated, and the new toast `Redaction rule deleted` offers Undo.
3. User changes route (`hashchange`), or `store.clear()` runs (logout, session
   expiry, vault lock): the active undo is cleared, its toast hidden and its
   captured records released from memory.
4. Toggling a Reports filter with `history.pushState` (same view) is **not** a
   route change; the undo stays available and its refresh callback reloads the
   current report state.

## Domain model

No persisted entity, field, record, server table, JSON backup field or browser
storage key is added. Undo exists only in JS memory for the lifetime of the
offer:

| Entity | Field | Type | Required | Notes |
| ------ | ----- | ---- | -------- | ----- |
| Undo entry (in memory only) | `token` | integer | yes | Monotonic id; old buttons/timers with a different token are inert. |
| Undo entry | `message` | string | yes | Success message shown with the Undo action. |
| Undo entry | `run` | `() => Promise<void>` | yes | Applies the inverse through `encrypted-store`; must persist before resolving. |
| Undo entry | `refresh` | `() => void` | no | Reloads the originating view after a successful undo if still mounted. |
| Undo entry | `ttlMs` | integer | no | Defaults to 10 000; production call sites omit it. |
| Undo entry | `busy` | boolean | yes | Prevents a double click running `run` twice. |
| Undo entry | `timer` | timer handle | no | Clears the offer after `ttlMs`. |
| Undo entry | `toast` | toast handle | yes | Handle from `toast.show` with a bound Undo action. |
| Record snapshot (in memory only) | `{ kind, id, payload }` | object | yes | Deep-cloned pre-action cached view; passed back to `store.applyBatch` as a put. No new record fields. |

## Undo controller API (`util/undo.js`)

New AMD module `src/client/js/util/undo.js` depending only on `./toast`:

```js
define(['./toast'], function (toast) {
  var DEFAULT_TTL_MS = 10000;

  /**
   * Show `message` in a toast with an Undo button for `ttlMs` (default 10000).
   * Replaces and invalidates any previous undo.
   * @param {{message: string, run: () => Promise<any>, refresh?: () => void, ttlMs?: number}} options
   * @returns {number|null} token, or null for invalid input
   */
  function offer(options) {}

  /** Invalidate the active undo, clear its timer and hide its toast. */
  function clear() {}

  /** @returns {boolean} */
  function isPending() {}
  // exports { DEFAULT_TTL_MS, offer, clear, isPending }
});
```

Behaviour requirements:

- `offer` first calls `clear()` so only one undo exists. It creates an entry,
  calls `toast.show(message, { duration: ttlMs, action: { label: 'Undo', className: 'app-toast-undo', onClick: ... } })`,
  starts the `ttlMs` timer and returns the token. Invalid input (missing
  message or non-function `run`) returns `null` without showing a toast.
- The Undo button click runs only when the entry is still current and not
  busy. It disables the button and sets its text to `Undoing…`. `run` is
  invoked as a Promise; rejections are normalized to `{ code, message }`.
- On `run` success: the active entry is cleared (timer, pending state), the
  undo toast is hidden, `refresh` (if provided) runs inside `try/catch`, and a
  plain 4-second toast `Undone` is shown with no action.
- On `run` failure: the entry is cleared, the undo toast is hidden, and a
  plain 4-second toast `Could not undo: <message>` is shown (no action). Data
  state is whatever the failed store operation left; `encrypted-store`
  rollback semantics apply and the view is not refreshed by undo.
- The toast's `hidden.bs.toast` event and the `ttlMs` timer both clear the
  entry if it is still current; clearing the entry releases all snapshot
  references so original values (for example pre-scrub titles) are not kept
  after the window.
- At module initialisation (guarded by `typeof document` / `typeof window`),
  the controller registers:
  - `window.addEventListener('hashchange', clear)` — any hash route change
    cancels undo; same-view `history.pushState` interaction does not fire
    `hashchange`.
  - `document.addEventListener('buujai:store-cleared', clear)` — the store
    dispatches this event from `clear()` (guarded for non-DOM/bench use), which
    covers logout, session expiry, vault lock, account switch and any other
    cache reset.
  All listeners are registered once per module instance.
- `undo` never writes to `localStorage`, `sessionStorage`, IndexedDB or the
  network by itself; only the `run` callback it is given does, through
  `encrypted-store` and the existing encrypted `/api/records` endpoints.

## Toast extension (`util/toast.js`)

Extend `toast.show(message, options)` while keeping existing callers
unchanged:

- `options` optional: `{ duration?: number, action?: { label: string, className?: string, onClick: Function } }`.
  Defaults: duration `4000`, no action.
- Markup keeps `.toast-body` with the message text, then (when `action` is
  provided) a button before the close button:
  ```html
  <button type="button" class="btn btn-sm app-toast-action app-toast-undo"
          data-action="undo">Undo</button>
  ```
  (`app-toast-undo` is added when `action.className` contains it; generic
  action uses `app-toast-action`.)
- Existing close button, `role="status"`, `hidden.bs.toast` removal and
  auto-hide behaviour remain. Pass `{ delay: duration, autohide: true }` to
  `bootstrap.Toast`. `show` returns a handle `{ el, hide }` (existing callers
  ignore the return value).
- `.app-toast-action` CSS in `app.css`: transparent background, no border,
  `color: inherit`, underline, `font-weight: 600`, adequate hit target; uses
  existing toast dark surface and focus-visible outline so no hard-coded colour
  is needed.

## Store clear notification (`components/encrypted-store.js`)

At the end of `clear()`, after clearing the cache and stats, dispatch a DOM
event when a document exists:

```js
if (typeof document !== 'undefined' && typeof document.dispatchEvent === 'function') {
  try { document.dispatchEvent(new Event('buujai:store-cleared')); } catch (err) { /* ignore */ }
}
```

No import of `undo` or `toast` is added to `encrypted-store` (the benchmark
loader and non-DOM callers stay unaffected). This single hook releases undo
snapshots on every logout/session/vault-lock path that already calls
`store.clear()`.

## Undoable actions

Every action below captures the required pre-action records **before** the
store write and deep-clones them into `{ kind, id, payload }` puts. After the
write succeeds, it calls `undo.offer({ message, run, refresh })`; `run` calls
`store.applyBatch(...)` with the inverse batch and refreshes the originating
view through its existing reload function. `refresh` must be safe to call when
the view has unmounted (existing `if (!el) return` patterns).

| Action | Current message | New/changed toast message | Inverse batch |
| ------ | --------------- | ------------------------- | ------------- |
| Transaction edit (`components/transaction-actions.js`) | `Transaction updated` | same + Undo | put pre-edit transaction snapshot |
| Transaction tags edit (`components/tag-chips.js`) | none | `Transaction tags updated` + Undo | put pre-edit transaction snapshot |
| Single transaction delete (`components/transaction-actions.js`) | `Transaction deleted` | same + Undo | put pre-delete transaction snapshot |
| Bulk transaction delete (`views/transactions.js`) | `N transactions deleted` | same + Undo | put every pre-delete transaction snapshot |
| Bulk tags apply (`components/bulk-tags-modal.js`) | `N transaction(s) updated` | same + Undo | put every changed transaction's pre-action snapshot |
| Tag create (`views/tags.js`) | none | `Tag created` + Undo | delete the newly created tag id |
| Tag edit (`views/tags.js`) | none | `Tag updated` + Undo | put pre-edit tag snapshot |
| Tag delete (`views/tags.js`) | none | `Tag deleted` + Undo | put pre-delete tag, every rule deleted with it and every transaction whose assignment was removed |
| Tag merge (`views/tags.js`) | `Merged — X assignment(s) moved, Y rule(s) moved.` | same + Undo | put pre-merge source tag, changed and dropped rules, and changed transactions |
| Tagging rule create (`components/rule-editor.js` / `rule-actions.js`) | `Rule saved` | same + Undo | delete the newly created rule id |
| Tagging rule edit (`components/rule-editor.js` / `rule-actions.js`) | `Rule saved` | same + Undo | put pre-edit rule snapshot |
| Tagging rule enable/disable (`views/rules.js`) | `Rule enabled` / `Rule disabled` | same + Undo | put pre-toggle rule snapshot |
| Tagging rule delete (`views/rules.js`) | `Rule deleted` | same + Undo | put pre-delete rule snapshot |
| Tagging rule reorder (`views/rules.js`) | none | `Rules reordered` + Undo | put pre-reorder snapshots of every rule whose priority/updatedAt changed |
| Redaction rule create (`views/privacy.js`) | `Redaction rule saved` | same + Undo | delete the newly created rule id |
| Redaction rule edit (`views/privacy.js`) | `Redaction rule updated` | same + Undo | put pre-edit rule snapshot |
| Redaction rule delete (`views/privacy.js`) | `Redaction rule deleted` | same + Undo | put pre-delete rule snapshot |
| Redaction rule reorder (`views/privacy.js`) | none | `Redaction rules reordered` + Undo | put pre-reorder snapshots of every changed rule (position/updatedAt) |
| Scrub existing titles (`views/privacy.js`) | `N transaction title(s) redacted` | same + Undo | put pre-scrub transaction snapshots for every changed transaction |

Snapshot details:

- Transaction snapshots include `tags`, `comment`, `importBatchId`,
  `sourceRow`, `fingerprint`, `occurredOn`, `amountMinor`, `currency`,
  `source`, `createdAt` and `id`/`v`/`kind` (the existing view object). Use a
  deep copy (`JSON.parse(JSON.stringify(view))`) so later updates cannot
  mutate the saved snapshot.
- Tag delete must snapshot before `deleteTag` mutates anything: the tag, all
  `tag_rule` records with `tagId === tag.id`, and every transaction with an
  assignment for that tag. Undo restores all of them in one batch; rule and
  tag ids stay the same.
- Tag merge must snapshot before calling `mergeTagState` in `dryRun: false`
  mode: the source tag, every transaction in `result.changedTransactionIds`,
  and every rule in `changedRuleIds` or `result.deletedRuleIds`. Undo restores
  the source tag, changed rule payloads and dropped rules and all changed
  transaction assignments (including manual/rule source flags and timestamps).
- Bulk tags and scrub snapshot only affected transactions, before the
  `saveMany` call; undo restores each full pre-action record in one batch.
- Create actions generate the new record id before save and remember that id;
  undo deletes it via `applyBatch({ puts: [], deletes: [id] })`.
- Rule and redaction-rule reorder capture the pre-reorder rule records for
  every rule the operation updates; undo restores their exact priority/position
  and `updatedAt`.
- For edits, include all validation-relevant fields from the previous record so
  the restored record passes `records.validateRecord`/`records.validateAll`
  and index validation exactly.
- All inverse writes go through `store.applyBatch` (which validates, encrypts
  and persists through `/api/records/batch`). Large batches use the existing
  chunking; no new API path or unencrypted write is used.

## Copy changes

Replace "cannot be undone" wording only where undo now applies:

- `components/transaction-actions.js`: delete modal text becomes
  `Delete this transaction? You can undo for 10 seconds.`
- `views/transactions.js`: bulk text becomes
  `Delete N transactions? You can undo for 10 seconds.`
- `templates/rule-delete-modal.hbs`:
  `Delete this rule? You can undo for 10 seconds.`
- `templates/tag-delete-modal.hbs` (no rules case):
  `Delete <strong>{{name}}</strong>? You can undo for 10 seconds.`
  (with rules, keep the existing warning; no "cannot be undone" sentence).
- `templates/redaction-delete-modal.hbs`: `#redaction-delete-text` becomes
  `Delete this redaction rule? You can undo for 10 seconds.`
- `templates/scrub-preview-modal.hbs` warning becomes:
  `Rewriting transaction titles cannot be undone after the 10-second undo window. Only the redacted titles will be sent to the server.`
- Permanent-action copy stays unchanged: delete account, vault reset, delete
  data, passkey removal, recovery kit warnings.

## Policy for new features

Add a convention to `AGENTS.md` (and echo the heading in task breakdown):

> **Undo requirement for data mutations (`048`).** Every new feature that
> mutates encrypted records must explicitly decide whether each action is
> undoable. Undoable actions capture pre-action snapshots and use
> `util/undo.js` (`offer` with an inverse `store.applyBatch` write and refresh),
> replacing the single pending undo. An action may be excluded only when it is
> irreversible or security/account/import-scoped (CSV import, backup import,
> Delete data, account/session/passkey/vault changes, preferences); document
> the exclusion in the feature spec. Any record mutation that does not offer
> undo must call `undo.clear()` before mutating so a stale undo can never
> overwrite newer data.

## Edge cases

- **Double click Undo:** the second click is ignored while `busy`; `run` runs
  once.
- **Undo failure:** store validation/network/quota rejection shows
  `Could not undo: <message>`, clears the pending undo and refreshes nothing;
  data remains as after the original action (or as `encrypted-store` rollback
  left it).
- **New action while undo pending:** previous undo is cleared/hidden before
  the new offer; its snapshots are released. If the new action is excluded
  from undo, the feature must call `undo.clear()` as required by the policy.
- **Route change / logout / session expiry / vault lock:** `hashchange` or
  `buujai:store-cleared` clears the offer and hides the toast; an old button
  cannot restore data into a new/empty store.
- **Reload:** undo is not persisted and is unavailable after reload.
- **Scrub undo privacy:** pre-scrub titles are held only in in-memory snapshots
  for the 10-second window; `clear()`/expiry nulls references. Nothing is
  written to storage or logs; pressing Undo re-encrypts originals through
  normal store writes.
- **Same-view Reports interaction:** changing filters/series with
  `history.pushState` keeps undo available; refresh uses current report state.
- **Tag delete with rules:** undo restores tag, rules and assignments together;
  if the snapshot is too large for one network request, `applyBatch` chunks
  puts (existing behaviour) and rollback applies on failure.
- **Zero-knowledge:** undo writes contain only normal encrypted record
  envelopes via `/api/records/batch`; no plaintext snapshot, title, tag or
  pattern appears in requests, DB rows, logs or browser storage.
- **Modal/toast overlap:** toast appears above/beside modals as existing toast
  container does; undo never re-opens a closed modal and never stacks modals.

## Acceptance criteria

- [ ] `[browser]` Given a transaction, deleting it shows `Transaction deleted` in a toast with a `.app-toast-undo` button labelled `Undo`; clicking it restores the exact transaction (id, date, title, amount, comment, tags, import linkage, fingerprint) in the store and current view, and shows `Undone` (`tests/browser/undo.ui.test.js`).
- [ ] `[browser]` Given two selected transactions, bulk delete shows `2 transactions deleted` with Undo; clicking restores both records and the view list/count, with selection empty.
- [ ] `[browser]` Editing a transaction (`Transaction updated`) and clicking Undo restores the previous title/amount/date/comment; editing a transaction's tags shows `Transaction tags updated` with Undo and restores the previous tag assignments.
- [ ] `[browser]` Bulk tags apply shows `N transaction(s) updated` with Undo; clicking restores every changed transaction's previous assignments and rule/manual sources.
- [ ] `[browser]` Creating, editing and deleting a tag each show their toast (`Tag created`, `Tag updated`, `Tag deleted`) with Undo; undo of delete restores the tag, its dependent tagging rules and removed transaction assignments; undo of create removes the new tag.
- [ ] `[browser]` Merging a tag shows the existing `Merged — ...` toast with Undo; clicking restores source tag, affected transaction assignments and moved/dropped rules exactly.
- [ ] `[browser]` Tagging rule create/edit/enable/disable/delete/reorder are undoable: `Rule saved`, `Rule enabled`/`Rule disabled`, `Rule deleted`, `Rules reordered` toasts offer Undo and restore the previous rule records/priorities/order.
- [ ] `[browser]` Redaction rule create/edit/delete/reorder are undoable: existing save/update/delete messages plus `Redaction rules reordered` offer Undo and restore previous rule fields/positions/order.
- [ ] `[browser]` Scrub existing titles shows the updated preview warning and `N transaction title(s) redacted` with Undo; clicking restores all pre-scrub titles, and the restored titles are persisted encrypted through the store.
- [ ] `[browser]` Delete confirmation copy matches the new strings: transaction `Delete this transaction? You can undo for 10 seconds.`, bulk `Delete N transactions? You can undo for 10 seconds.`, rule `Delete this rule? You can undo for 10 seconds.`, tag no-rules `Delete <name>? You can undo for 10 seconds.`, redaction `Delete this redaction rule? You can undo for 10 seconds.`; updated toasts/refreshed views show no stale state (existing browser tests updated).
- [ ] `[browser]` Single-level replacement: after action A offers Undo, performing action B hides/invalidates A's Undo toast; clicking any remaining A control cannot restore A; B's Undo restores only B's previous state.
- [ ] `[browser]` Route change (`hashchange` to another hash), logout/store clear, and session-expiry/vault-lock store clear hide the undo toast and clear pending undo; no undo write is sent afterward.
- [ ] `[browser]` Undo failure: with `api.records.batch` rejecting the inverse write, clicking Undo disables the button, clears the pending undo, shows `Could not undo: <message>`, leaves data in its deleted/edited state and does not throw an unhandled error.
- [ ] `[browser]` While Undo is running, the button is disabled with text `Undoing…`; a second click does not issue a second inverse write.
- [ ] `[browser]` Toast markup keeps `.toast-body` with the message, has `role="status"`, an optional action button before the close button (`data-action="undo"`, class `app-toast-action app-toast-undo`), and `toast.show` with no action keeps existing 4-second behavior/markup; `util/undo.js` exposes `DEFAULT_TTL_MS === 10000` and clears pending state on expiry/close.
- [ ] `[browser]` Undo writes are encrypted record batch requests only: request bodies and DB rows contain no plaintext transaction titles, comments, tag names or redaction patterns; no undocumented API endpoint is called; no undo snapshot is written to `localStorage`/`sessionStorage`.
- [ ] `[browser]` A same-view Reports filter change via `history.pushState` does not clear a pending undo; clicking Undo refreshes the current report view from restored data.
- [ ] `[unit]` `util/toast.js` and `util/undo.js` remain pure AMD modules with no new dependency; no server route, migration, record format version or vault version changes (existing `tests/recordIndex.test.js`, `tests/records.route.test.js`, `tests/record*` guards unchanged).
- [ ] `[e2e]` No new real-browser scenario is required; the toast Undo interaction and store restoration are fully DOM-testable in happy-dom.

## Task breakdown

1. **Toast + store hooks:** extend `util/toast.js` with `{duration, action}` and handle return; add guarded `buujai:store-cleared` dispatch in `components/encrypted-store.js#clear`; add `.app-toast-action` CSS; create `util/undo.js` with offer/clear/isPending, token guards, TTL, refresh/error handling and event listeners.
2. **Transaction actions:** wire snapshot + `undo.offer` for edit, single delete, tags editor, bulk delete and bulk tags; update delete modal copy and add missing toast messages (`Transaction tags updated`); ensure all refresh callbacks reload current view (transactions list and monthly reports).
3. **Tags:** wire tag create/edit/delete/merge snapshots and undo offers; add `Tag created`/`Tag updated`/`Tag deleted` toasts; restore dependent rules/assignments on delete and merge; update tag delete modal copy.
4. **Tagging rules:** wire create/edit (rule editor/rule actions), enable/disable, delete and reorder snapshots/undo; add `Rules reordered` toast; update rule delete modal copy.
5. **Redaction:** wire rule create/edit/delete/reorder snapshots/undo; add `Redaction rules reordered` toast; wire scrub snapshot + undo; update redaction delete and scrub preview copy.
6. **Conventions/docs:** add the undo policy rule to `AGENTS.md` and the toast/undo pattern to `docs/style-guide.md`; note the `047`/`048` changes in the relevant shared conventions.
7. **Tests:** add `tests/browser/undo.ui.test.js` covering all action groups, replacement/cancellation, failure, copy, encryption/no-storage invariants and same-view report undo; update existing browser tests whose delete copy/toast/card expectations changed.
