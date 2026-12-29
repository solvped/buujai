# 014 — Client store performance (V1 fixes)

> Status: implemented
> Owner: javascript-architect
> Depends on: `013-encryption-performance-benchmarks.md` (baseline numbers,
> benchmark harness and budgets), `010-zero-knowledge-encryption.md` (record
> model, `encrypted-store`, REST/API storage), `001`–`009` (behaviour that must
> stay unchanged).
> Related: `docs/style-guide.md`.
> Revised by: `040-transaction-comments.md` — decrypted record payloads are v2
> and transaction views carry `comment`; the store cache/index/read-only-view
> contract is unchanged.
>
> Implements **V1 client quick fixes** selected from the `013` baseline. It
> changes **no storage format, no server code, no REST/API contract and no UI
> design**. V4 packed transaction chunks are a separate, later decision/spec.

## Summary & motivation

The `013` baseline (Bun 1.4.5, linux/x64, Ryzen 7 7800X3D, seed `20261220`,
artifacts under `tmp/bench-results/`) showed that the zero-knowledge storage
model is healthy, but the client does avoidable full-dataset work on every
operation:

| Baseline finding | `year` | `heavy` | `extreme` |
| ---------------- | -----: | ------: | --------: |
| `store.save.transaction` (full `validateAll` per save) | 3.4 ms | 42.3 ms | 206.9 ms |
| `store.getAll('transaction')` (deep JSON clone per record) | 2.5 ms | 40.5 ms | 215 ms |
| `ui.ready.reports` | 6.0 ms | 84.5 ms (p95 87.9) | 475 ms (INFO jank) |
| `store.load.total` | 37.4 ms | 410.8 ms | 1 684.5 ms |
| `store.load.decrypt` (sequential per record) | 18.6 ms | 261.6 ms | 1 115.3 ms |
| `scaling.gate.singleSave` | — | — | **FAIL**: 4.2 ms @ 2k → 213.7 ms @ 100k (linear) |

Root causes, all in client code:

1. every `save` / `applyBatch` builds a full candidate array (`candidateAll`)
   and runs `records.validateAll` over the **entire** cache (including
   re-validating every unchanged record);
2. `getAll(kind)` deep-clones every matching record with
   `JSON.parse(JSON.stringify(...))` on every call and scans all cache keys;
3. `store.load` decrypts records strictly sequentially (one promise chain),
   and `encryptAll` encrypts sequentially;
4. a few consumers **mutate** objects returned by `getAll` (they only worked
   because every call returned fresh deep clones), and the reports view calls
   `getAll('transaction')` twice per load.

V1 fixes all four client-side without leaking metadata or changing the
encrypted-record format. It keeps the single `encrypted_records` table, the
single `api` surface and all `010` zero-knowledge guarantees.

## Goals

- Keep derived **in-memory indexes** in `encrypted-store` and validate writes
  **incrementally**: cost O(changed records + affected references), never O(N),
  while accepting/rejecting exactly the same change sets as
  `records.validateAll` on the resulting set (same error codes and messages for
  the single-violation cases; no cache/index mutation on failure).
- Serve reads from **cached read-only view objects**: `getAll(kind)` returns a
  new shallow array of cached views (no per-record clone, no full-cache scan per
  kind), `get(id)` returns the cached view.
- Make `store.load` decrypt records with **bounded concurrency** and encrypt
  batches with bounded concurrency, preserving record order, first-error
  ordering and all existing return values/errors.
- Audit and fix every consumer that mutates store views (`rule-actions`
  reapply flows, tags view counts, reports duplicate reads) and align the
  benchmark UI sequences with the view data paths.
- Prove the result with the unchanged `013` budgets and gates: all profiles
  exit `0` (including `scaling.gate.singleSave`), the 100 ms `ui.*` ceiling is
  met with headroom on `year`/`heavy`, zero-knowledge invariants still pass.
- Keep the in-memory views/indexes strictly in JS heap (rebuilt on `load`,
  cleared on `clear`/logout); no browser storage, no new dependency, no
  persisted plaintext.

## Non-goals

- **V4 packed transaction chunks** (chunked records, format `v` bump, upgrade
  chain, chunk conflict semantics) — decision/spec after V1 is reviewed.
- **V2 kind-indexed lazy loading** (plaintext kind metadata, partial readiness)
  and **V3 per-kind tables** — rejected/not selected by `013`; no change to
  `encrypted_records`, endpoints or server code.
- **Any REST API, `api` module, server route/db/migration or record payload
  format change.** `record.v` stays `1`.
- **Any visual/Template/CSS change**, new view, or changed user-visible
  behaviour/messages (toasts, modal flows, permissions, validation messages).
- **Precomputing reports** in the store, report indexes, search indexes,
  compression, WebCrypto/PBKDF2 tuning, or IndexedDB/localStorage caching.
- **Changing `013` budgets or scenarios** (only metric labels and UI sequence
  step lists are updated to match the new implementation; budget values, gates
  and profiles stay identical). Do not weaken a budget to pass.
- **New dependencies** or a build step.

## User stories & flows

- As a user with a large vault, when I edit a transaction/tag/rule or delete
  rows, the save finishes quickly independent of vault size and the UI updates
  as before.
- As a user unlocking a heavy vault, records decrypt concurrently while the
  same spinner/progress behaviour applies; corrupted records still produce the
  same error and never expose a partial cache.
- As a user opening Reports/Tags/Rules/Transactions/Redaction, the screen uses
  the in-memory views without re-cloning the whole dataset, and every
  read-only interaction stays under 100 ms.
- As a developer, `store.getAll()` results are documented read-only views;
  changing a record requires going through a write method, which replaces the
  view object atomically after persistence succeeds.

**Flow — load:**

1. `store.clear()` / fresh store: stats and cache/views/index are empty.
2. `store.load(dekKey)` fetches all envelope pages (unchanged sequential cursor
   paging), then decrypts records with bounded concurrency (constant below).
3. Results are processed in original envelope order: decryption errors,
   upgrade errors (`UNSUPPORTED_RECORD_VERSION` passes through) and per-record
   validation errors (`DATA_CORRUPT`, same message format) are selected by
   first envelope index, matching today's sequential first-failure behaviour.
4. Upgraded records (if any) are re-encrypted with bounded concurrency and
   persisted in the same batches as today.
5. `records.validateAll(allEntries)` runs once on the full set (unchanged
   final integrity check).
6. Hydrate `cache.records`, cached views, per-kind view arrays and the
   validation index in one pass; set load stats; return `{ count }`.
7. Failure at any step leaves the store not ready with no partial cache, same
   as today.

**Flow — write (`save` / `applyBatch` / `saveMany` / `saveRecords`):**

1. Require key, normalize input, generate id when needed, validate changed
   payload(s) with `validateRecord` (same raw errors as today).
2. `record-index.checkChanges(index, { puts, deletes })` validates the affected
   cross-record invariants against the resulting set without mutating the
   index. Failure returns the same `DATA_CORRUPT` error/message as today's
   `validateAll` path; cache/views/index are untouched.
3. Encrypt changed records (single record for `save`; bounded concurrency for
   batches, results in input order), persist via existing `api` calls/batch
   sizes with unchanged rollback of already-written puts on failure.
4. On success, commit in one step: `cache.records`, cached views, per-kind
   view arrays and the index; record write stats; return the same result shape
   as today (`save` returns the new view object; `applyBatch` returns
   `{ put, deleted }`).
5. On encryption/persist failure, cache/views/index stay unchanged (same as
   today).

**Flow — read:**

- `getAll(kind)` → new array of cached read-only view objects for that kind
  (or `[]`); `get(id)` → cached view or `null`. No JSON clone, no per-kind
  scan of all records.

## Domain model

### In-memory cache (`src/client/js/components/encrypted-store.js` module closure)

No persisted/new entity. All structures live in JS heap only and are never
written to `localStorage`, `IndexedDB`, logs or the network.

| Structure | Shape | Notes |
| --------- | ----- | ----- |
| `cache.key` / `cache.ready` | unchanged | DEK reference / unlocked flag |
| `cache.records` | `{ [id]: { id, kind, payload } }` | canonical decrypted payloads (unchanged) |
| `cache.views` | `{ [id]: view }` | read-only projection `Object.assign({ id }, payload)` → `{ id, v, kind, ...fields }`, exactly the fields today's `viewOf` returned (shallow copy; no `JSON.stringify/parse`) |
| `cache.byKind` | `{ [kind]: view[] }` | per-kind arrays of the same view references, in cache insertion order (load order, then new ids in put order; updating an existing id replaces in place; deleting removes it) |
| `cache.index` | opaque validation index | built by `record-index`; see below |

- `view` objects are **read-only by contract**: the store never mutates a
  view or its nested objects after creation; a write replaces the view object
  for changed ids. Nested `tags` arrays/assignments are shared with the stored
  payload (payloads are treated as immutable after validation too); consumers
  must not mutate them (and no consumer may rely on isolation between calls).
- `getAll(kind)` returns a **new array** (`slice()` of the per-kind array or
  `[]`) so callers can sort/filter/push the array safely; the elements are the
  cached view objects (`getAll(kind)[0] === getAll(kind)[0]`).
- `getAll()` with no kind returns a new array of all cached views in cache
  insertion order (preserve existing falsy-kind behaviour).
- `get(id)` returns `cache.views[id] || null` (same object identity as in
  `getAll` results).
- `count()` still returns the number of cached records.
- `initEmpty` / `clear` reset records, views, byKind and index to empty (and
  both stats to `null` as already specified in `013`).
- Memory: views reference the same payload field values (no payload string
  copies), indexes hold ids/counts only; `store.load.memory` budgets stay
  `year ≤ 30 MB`, `heavy ≤ 150 MB`.

### Validation index (`src/client/js/util/record-index.js`, pure AMD)

Pure module (no DOM, crypto, api or I/O), unit-testable in isolation. The
store owns one index instance built from the hydrated records.

Index contents:

| Index | Purpose |
| ----- | ------- |
| `tagIds` (set/map) | existence of tag records by id |
| `batchIds` (set/map) | existence of `import_batch` records by id |
| `tagNames` (`lower(trim(name)) → id`) | unique tag names (case-insensitive) |
| `redactionPositions` (`String(position) → id`) | unique redaction positions |
| `tagRefs` (`tagId → count`) | number of references from surviving `tag_rule.tagId` values and transaction tag assignments (`assignment.tagId`, counting each occurrence) |
| `batchRefs` (`importBatchId → count`) | number of surviving transactions with truthy `importBatchId` |

Public contract:

- `create(records)` — `records` is the store cache map
  (`{ [id]: { id, kind, payload } }`) or an array of `{ id, payload }`;
  assumes records are already validated; returns the index object. Also keeps
  track of ids/kinds needed for commit/checks (opaque to callers).
- `checkChanges(index, changes)` — `changes` is `{ puts: [{ id, kind, payload }],
  deletes: string[] }`. Computes the **resulting set** exactly like today's
  `candidateAll`: start from existing records, delete `deletes`, then add
  `puts` where a later put for the same id overrides an earlier one (deletes
  then puts). Must **not mutate** the index or records. Returns `true` if the
  resulting set would pass `records.validateAll`; otherwise throws an error
  with `code: 'DATA_CORRUPT'` and the same message `validateAll` would produce
  for the same single violation (see matrix below).
- `commit(index, changes)` — applies the same resulting-set changes to the
  index in place in O(puts + deletes); called only after validation and
  persistence succeed. Keeps `tagIds`, `batchIds`, `tagNames`,
  `redactionPositions`, `tagRefs`, `batchRefs` consistent (old references of
  updated/deleted records removed, new references of puts added).
- The store calls `validateRecord` on each changed put before `checkChanges`
  (as `preparePut`/`save` do today), so `checkChanges` does not re-validate
  unchanged records or duplicate that payload validation; it does enforce the
  record-id format (`Invalid record id`) for changed puts because `validateAll`
  checks ids and `preparePut`'s `validateRecord` does not.

Check matrix (all thrown with `code: 'DATA_CORRUPT'`, messages matching
`validateAll`):

| Violation | Message |
| --------- | ------- |
| changed put id not `/^[0-9a-f]{32}$/` | `Invalid record id` |
| two surviving tag records with same `lower(trim(name))`, or updated tag's name collides with another tag | `Duplicate tag name: <payload.name>` |
| two surviving redaction rules with same `String(position)` | `Duplicate redaction rule position` |
| surviving `tag_rule.tagId` not in surviving tag set (including bad `tagId` format) | `Rule references a missing tag` |
| surviving transaction tag assignment `tagId` not in surviving tag set | `Transaction references a missing tag` |
| surviving transaction with truthy `importBatchId` not in surviving batch set | `Transaction references a missing import batch` |

Notes:

- Deletes are validated through the resulting set: deleting a tag/batch is
  allowed when the same batch also deletes/updates every referencing
  rule/transaction (the tags-delete and tag-merge flows do this); otherwise the
  surviving references fail with the corresponding "missing …" message.
- Updating a tag's own name from A to B frees A before checking B; a name
  collision only counts against another surviving record.
- Reference counts are updated from old→new for changed records in O(changes +
  references on those records only; a transaction's tag assignments are part of
  its own record, so its whole assignment list is considered, never the whole
  dataset). A 5 000-put batch is O(5 000), not O(cache size).
- If both a tag and transactions are in the same batch, counts reflect the
  resulting set (deleted/removed assignments decrement, new/added increment).
- The module does **not** replace `records.validateAll`: `load()` keeps calling
  it once; `validateAll` stays exported unchanged.

### Store method semantics (also see §API contract)

- `store.save`, `store.applyBatch`, `store.saveMany`, `store.saveRecords`,
  `store.remove`, `store.removeMany`, `store.initEmpty`, `store.clear`,
  `store.isReady`, `store.count`, `store.getLastLoadStats`,
  `store.getLastWriteStats` keep their signatures, return shapes and error
  behaviour. `store.load` keeps returning `{ count }`.
- `store.remove` / `store.removeMany` keep their existing **no-validation**
  delete semantics (they delete via API then update cache); they also remove
  the id from `views`/`byKind` and commit the deletion to the index so later
  operations see a consistent store. (`applyBatch` deletes remain validated as
  today.)
- Write stats (`getLastWriteStats`) keep the same fields; `validateMs` now
  covers only changed-record validation + incremental checks; `recordCount`
  is the resulting cache size (`putCount`/`deleteCount` unchanged); `totalMs`
  remains wall time of the whole store operation. On failure stats remain as
  today (initialized/reset at operation start, only set on success / empty
  short-circuit).
- `getAll`/`get` contract is the read-only view contract above; this is the one
  intentional observable change (object identity/shared views), and all
  in-repo consumers must comply (§Consumer updates).

### Concurrency & timing (`store.load`, batch encryption)

- Use a bounded worker pool of **`STORE_IO_CONCURRENCY = 8`** (module constant;
  no unconstrained `Promise.all` over 100k operations, no new dependency) for:
  - `load` decrypting envelopes (`crypto.decryptRecord` + JSON parse), and
  - `encryptAll` encryptions of changed records in batch writes.
- Ordering/error parity:
  - `load` collects per-envelope outcomes, then processes envelopes in original
    order for upgrade + `validateRecord`: the first envelope index with a
    decrypt error, upgrade error (`UNSUPPORTED_RECORD_VERSION` passes through)
    or payload validation error determines the rejected error/message, same as
    the old sequential loop. Upgrades re-encrypt/persist with bounded
    concurrency in original order. Hydration uses the original order so cache
    insertion order/`getAll` order is deterministic and unchanged.
  - `encryptAll` returns envelopes in input put order and rejects with the
    lowest-index error if several fail (matching old sequential order).
  - API persistence/rollback order and batch sizes (`MAX_PUTS_PER_BATCH = 200`,
    `MAX_DELETES_PER_BATCH = 500`) are unchanged.
- Load phase stats (`getLastLoadStats`, shape unchanged):
  - `fetchMs`: wall time of all `api.records.list` page fetches + JSON parse
    (unchanged; pages remain sequential cursor paging).
  - `decryptMs`: **wall-clock duration of the concurrent decrypt stage**, not
    the sum of per-record call durations (update `013` wording matches).
  - `validateRecordMs`: wall-clock duration of the in-order
    upgrade + `validateRecord` pass after decryption.
  - `crossValidateMs`: wall-clock duration of `records.validateAll` (unchanged
    full-set check).
  - `hydrateMs`: wall-clock duration of building records/views/byKind/index.
  - `upgradePersistMs`: wall-clock duration of re-encrypting/persisting
    upgraded records (`0` when none).
  - `totalMs` wall time from entry to finish; `recordCount`, `pageCount`
    unchanged; all numbers non-negative; `load` still calls
    `lastLoadStats = null` at start and finishes by setting stats.
  - `upgradePersistMs === 0` for v1 records; existing `013` harness tests must
    still pass unchanged.

## API contract

**No HTTP API, `api` module, route, database schema or migration changes.**
`GET/POST/PUT/DELETE /api/records*`, `/api/session*`, `/api/vault*`,
`/api/migration*`, request/response shapes, status codes, errors, batch limits
and `encrypted_records` storage are untouched. `src/server/**` must not change.
`api` stays a thin HTTP wrapper.

Client store surface (module `src/client/js/components/encrypted-store.js`):

| Call | Contract change |
| ---- | --------------- |
| `getAll(kind)` | **Changed in-memory semantics:** returns a new shallow array of cached **read-only** view objects; no deep clone; unknown/absent kind → `[]`; falsy kind → new array of all cached views in insertion order. Element shape unchanged: `{ id, v, kind, ...payloadFields }`. |
| `get(id)` | Returns cached read-only view or `null` (same object identity as `getAll`). |
| `load(dekKey)` | Same signature/return `{ count }`/errors; bounded-parallel decrypt; full `validateAll`; stats phase semantics above. |
| `save(kind, data)` | Same signature/return (new view object); incremental validation; unchanged errors/rollback. |
| `applyBatch(batch)` | Same signature/return `{ put, deleted }`; incremental validation; bounded-parallel encrypt; same batch chunks/rollback. |
| `saveMany`, `saveRecords` | Unchanged; delegate to `applyBatch`. |
| `remove`, `removeMany` | Unchanged no-validation delete semantics/returns; also updates views/byKind/index. |
| `initEmpty`, `clear`, `isReady`, `count` | Signature/return unchanged; `initEmpty`/`clear` reset views/byKind/index and stats. |
| `getLastLoadStats`, `getLastWriteStats` | Shape unchanged; phase timing definitions above; reset semantics unchanged. |

## UI spec

No template, CSS, route, DOM id, toast, modal or Bootstrap component changes.
The UI changes are limited to consumer modules so they obey the read-only view
contract and drop redundant reads; rendered DOM and behaviour must stay
identical.

### Consumer updates (required)

1. **`src/client/js/components/rule-actions.js`** — all flows that call
   `tagRules.applyDiff` (`saveRule`, `setRuleEnabled`, `deleteRule`,
   `reorderRules`, `reapplyAll`) must not mutate objects returned by
   `store.getAll`. After `computeDiff`, build copies only for transactions
   referenced by `diff.added`/`diff.removed` (copy the transaction object and
   its `tags` array/assignment objects, e.g. shallow clone each assignment),
   apply the diff to those copies (or use a non-mutating helper), send the
   copies to `store.applyBatch`, and never modify the original store views
   (before the write resolves they must still hold old values; if validation or
   persistence fails the cache/views/index stay unchanged). Previews/
   `simulate` stay read-only. `tagRules.applyDiff` may keep its mutation
   contract for callers that pass their own copies.
2. **`src/client/js/views/tags.js` `loadTagsWithCounts()`** — do not assign
   `transactionCount`/`ruleCount` properties onto store tag views. Build new
   objects for the view (`Object.assign({}, tag, { transactionCount, ruleCount })`)
   and sort those copies; `state.tags` uses the copies. All tag
   form/delete/merge flows continue to identify tags by `id`.
3. **`src/client/js/views/reports.js`** — `load()` reads
   `store.getAll('transaction')`/`getAll('tag')` once and fills `cache`;
   `fetchReport()` (and `refetch`/`gotoPage`) must reuse `cache.transactions`
   and `cache.tags` instead of calling `getAll` again. Rendering/totals/filter
   and page behaviour unchanged.
4. **Audit of remaining consumers** — no other module may mutate store views
   or nested view fields. Current safe patterns to preserve: views may sort
   the **array** returned by `getAll` (safe: it is a new array); they must
   build new objects for edits (`transactionsUtil.updateTransaction`,
   `applySetTags`, `updateTransactionTitles`, `tagRules.mergeTagState`,
   tags deleteTag copies, privacy scrub, import reads). Verify with the tests
   below; if any other mutation is found, copy before mutating.

### Benchmark UI sequence alignment (tests/bench + bench page)

The `013` `ui.*` scenarios must keep mirroring the real view data paths:

- `tests/bench/lib/scenarios.js`:
  - `uiTagsSequence`: build tag view copies before adding
    `transactionCount`/`ruleCount` (same as `views/tags.js`), so the scenario
    does not mutate the store's cached views; update `details.steps` if needed.
  - `uiReportsSequence`: remove the repeated `store.getAll` calls from the
    "fetchReport" part to mirror the updated `views/reports.js`; keep
    `reportsUtil.availableYears` / `resolveFilter` / report computation in the
    sequence; update `details.steps`.
- `src/client/js/bench/page.js`: the browser-page `ui.ready.tags` and
  `ui.ready.reports`/`uiReports` sequences apply the same two alignments.
- `src/client/js/bench/budgets.js`: only update the descriptive metric label
  for `store.getAll.transactions` / `scaling.getAll.transactions` from "JSON
  clone" to "cached view array" — **no budget, profile, gate or scenario-id
  changes**.
- Keep `013` acceptance expectations: scenario ids, layers, budgets and
  scaling gates stay exactly the same; `ui.*` verifies the 100 ms / p95 150 ms
  ceiling.

## Edge cases

- **Corrupt record during load:** concurrent decrypt must still reject with
  the first envelope-order error (`DATA_CORRUPT` message or
  `UNSUPPORTED_RECORD_VERSION` passthrough); store stays not ready with no
  partial views/index exposed.
- **Invalid id supplied to `save`/`applyBatch`:** `DATA_CORRUPT` / `Invalid
  record id` (same as `validateAll` path); nothing mutated.
- **Duplicate ids in one batch:** last put wins in the resulting set (like
  `candidateAll`); validation is against the final set; `putCount` still equals
  the number of input puts as today; cache ends with the last record.
- **Delete + put of the same id in one batch:** delete first then put, final
  record is the put; index/references reflect the final payload.
- **Updating a tag name / redaction position / references:** old keys/counts
  released, new values validated; self-update (same name/position) is not a
  collision.
- **Deleting a referenced tag/batch:** rejected unless every surviving
  referencing rule/transaction is updated/deleted in the same batch; accepts
  the existing tags-delete and tag-merge flows.
- **Batch with many puts (5 000):** validation/commit must be O(puts), not
  O(dataset); bounded-parallel encrypt preserves put order/rollback.
- **`remove` / `removeMany`:** existing no-validation direct delete semantics
  unchanged; they still remove views/byKind entries and index state. Views
  never delete a referenced tag without `applyBatch` validation; do not add
  new validation here.
- **View mutation by consumers:** arrays returned by `getAll` may be sorted/
  filtered, but elements/nested fields must never be mutated; fixed callers
  listed in §Consumer updates (rule-actions, tags view). Unit/browser tests
  assert both array isolation and no element mutation in those flows.
- **Failed writes:** validation, encryption or API failure leaves
  records/views/byKind/index byte-for-byte unchanged; rollback of partial API
  writes unchanged; subsequent operations work off the old state.
- **Repeated `getAll` calls:** same element object identity, new array each
  call; reports redundant call removed but even repeated calls are cheap.
- **Memory:** views are shallow projections and indexes store ids/counts only;
  no payload duplication. Heavy memory stays under the 150 MB budget; extreme
  is INFO. No browser storage/localStorage/IndexedDB writes.
- **No server/format changes:** `src/server/**`, `encrypted_records`,
  `data_vault`, `api` and record payload `v = 1` untouched; migration tests
  and zero-knowledge route tests unchanged.
- **Stats:** all load/write stats fields remain non-negative; `decryptMs` is
  wall-clock stage time under concurrency; `upgradePersistMs === 0` for v1;
  `clear`/`initEmpty` reset both stats to `null`; hooks never log or retain
  payloads.

## Acceptance criteria

Verification tiers: `[unit]` (`bun test`), `[api]` (route handler tests),
`[browser]` (happy-dom suites), `[bench]` (`bun run bench` harness; see
`AGENTS.md`). No visual change → no `[browser-manual]` checklist needed.

### Incremental validation module `[unit]` — `tests/recordIndex.test.js`

- [ ] `[unit]` Given `util/record-index`, when `create` is built from a valid
      multi-kind record set, then `checkChanges` accepts valid
      put/update/delete changes (including adding/removing tags, rules,
      transactions, import batches, redaction rules) and returns `true` without
      mutating the index; `commit` then updates the index so subsequent
      `checkChanges` calls see the new state.
- [ ] `[unit]` Given a change set producing any single violation in the check
      matrix (invalid changed id, duplicate tag name case-insensitively/trimmed,
      duplicate redaction position, rule referencing a missing tag, transaction
      referencing a missing tag, transaction referencing a missing import
      batch), when `checkChanges` runs, then it throws an Error with
      `code === 'DATA_CORRUPT'` and the exact message listed in §Validation
      index; the index is unchanged (a subsequent valid change behaves as if
      the failed change never happened).
- [ ] `[unit]` Given deletion semantics, when a referenced tag/batch is deleted
      without removing/updating its references, then `checkChanges` rejects
      with the corresponding "missing …" message; when the same batch also
      deletes/updates every referencing rule/transaction (or deletes the
      referencing transactions first in the resulting set), it accepts; when a
      record is deleted and a put with the same id is added in one batch, the
      resulting-set put wins; duplicate ids among puts use the last put.
- [ ] `[unit]` Given a deterministic pseudo-random sequence (fixed seed, at
      least 200 operations covering add/update/delete of all five kinds, valid
      and invalid refs/names/positions, batch mixed puts+deletes, duplicate
      ids), when each operation is applied to a model cache and
      `record-index.checkChanges` is compared with `records.validateAll` over
      the independently computed resulting set, then acceptance/rejection
      matches every time; for single-violation rejections the error code is
      `DATA_CORRUPT` and the message matches the matrix; after accepted ops
      `commit` keeps the index equivalent to rebuilding `create` from the
      model cache.
- [ ] `[unit]` Given the existing `records.validateAll` API, then its behaviour
      and messages are unchanged (existing `records` unit tests still pass and
      `validateAll` remains exported).

### Store cache, reads & validation `[unit]` — `tests/storeCache.test.js` / `tests/benchHarness.test.js`

- [ ] `[unit]` Given a seeded vault with multiple kinds of records, when
      `store.load(dekKey)` completes, then `{ count }`, `store.count()`,
      `store.get(id)` and `store.getAll(kind)` return the same record
      fields/values/order as before the change; each `getAll` result is a new
      array (`getAll('tag') !== getAll('tag')`), its elements are the same
      cached objects (`getAll('tag')[0] === getAll('tag')[0]` and equal to
      `get(id)`), sorting/pushing/popping the returned array does not affect the
      next `getAll`, and `getAll('unknown')` is `[]`.
- [ ] `[unit]` Given a loaded store, when write operations run, then
      `store.save` returns the new view object with the same shape/fields; an
      updated record's `get`/`getAll` element is a **new** object with new
      values while unrelated records keep the same view object identity;
      `delete`/`remove` removes it from `getAll`/`get`; the returned record
      order follows insertion order (new ids appended, updates in place).
- [ ] `[unit]` Given the existing store write tests, then `save`,
      `saveMany`, `saveRecords`, `applyBatch`, `remove`, `removeMany` return
      the same shapes/counts, preserve validation errors (invalid payload raw
      errors from `preparePut`/`save`; cross-record errors wrapped as
      `DATA_CORRUPT` with the previous messages), leave cache/views/index
      unchanged on validation failure, keep API rollback behaviour on
      persistence failure, and every subsequent valid write works; after any
      accepted write, the store's records/views/order equal what
      `records.validateAll` accepts and rebuilding the index from them matches.
- [ ] `[unit]` Given a loaded store, when `remove`/`removeMany` are called, then
      behavior/returns are unchanged and the removed ids disappear from
      cache/views/byKind/index; a later `applyBatch` referencing the removed
      tag/batch is rejected consistently with the resulting set.
- [ ] `[unit]` Given a smoke vault with a corrupt record, when `store.load`
      rejects, then the error code/message equals the pre-change sequential
      behaviour (first envelope-order failure; `UNSUPPORTED_RECORD_VERSION`
      passes through), the store is not ready, and no partial cache/views/index
      exists; with valid data `getLastLoadStats()` fields are non-negative,
      `recordCount`/`pageCount` correct, `upgradePersistMs === 0`, and
      `totalMs`/stage timings are wall-clock durations; `clear`/`initEmpty`
      reset both stats and all views/indexes to empty.
- [ ] `[unit]` Given `store.getLastWriteStats()` after successful
      `save`/`applyBatch`/`remove`, then fields and counts match the `013`
      contract (`putCount`/`deleteCount`/`recordCount`, non-negative
      `validateMs`/`encryptMs`/`persistMs`/`totalMs`), `recordCount` equals the
      resulting cache size, and the stats hook contract tests in
      `tests/benchHarness.test.js` pass with updated expectations if needed
      (shape unchanged).
- [ ] `[unit]` Given `rule-actions` loaded through the AMD loader against a
      loaded store, when `reapplyAll(false)`, `saveRule`, `setRuleEnabled`,
      `deleteRule` and `reorderRules` run, then no object/array previously
      returned by `store.getAll` is mutated (snapshots before/after are equal
      for unchanged views; changed records appear as new view objects after
      success), and when the write fails (e.g. forced API/validation failure)
      cache/views/index are unchanged and old views remain untouched.
- [ ] `[unit]` Given the source tree, then no view/component/util outside
      `src/client/js/bench` assigns properties on or mutates arrays nested in
      objects returned by `store.getAll`/`store.get` (source audit test or
      consumer tests cover `views/tags.js` copy and `rule-actions.js` copy;
      `views/transactions.js`/`rules.js`/`privacy.js` may sort the returned
      array only).

### Browser view behaviour `[browser]` — `tests/browser/*.ui.test.js`

- [ ] `[browser]` Given seeded tags/transactions/rules, when the user opens
      `#/tags`, then tags render with the same counts/sorting as before, and
      the underlying store's `getAll('tag')` views have no own
      `transactionCount`/`ruleCount` properties added (the view built copies);
      editing/deleting/merging a tag still updates the DOM/toasts as before
      (covered by `tagging.ui.test.js`/`tags` browser tests).
- [ ] `[browser]` Given the rules view, when the user saves a rule that
      re-applies tags and when the user runs re-apply all, then the expected
      transaction tag changes still appear in the transactions view/DOM and the
      store views contain the updated tag assignments (no stale/mutated cache
      objects); covered by adding the reapply flow assertion to
      `tests/browser/tagging.ui.test.js`.
- [ ] `[browser]` Given a seeded vault, when the user navigates to reports
      yearly and monthly views, switches year/filter/month, then totals,
      tables and legends match the existing `tests/browser/reports.ui.test.js`
      expectations after the single-read change; transactions list edit/tag/
      delete and redaction scrub browser suites pass unchanged (no DOM change).
- [ ] `[browser]` Given the transactions and tags views, when a transaction is
      edited/deleted and the view re-renders, then the store returns the new
      view object with updated values and the DOM updates as before (existing
      `transactions.ui.test.js`/`tagging.ui.test.js` pass, with a check that a
      previously captured view object was not mutated by the edit).

### API / server unchanged `[api]`

- [ ] `[api]` Given the server and route test suites (`tests/*.route.test.js`,
      migration/session/vault/records route tests), then they all pass
      unchanged; `src/server/**`, `src/client/js/api.js` and record payload
      version (`v = 1`) are untouched; no schema migration is added.

### Benchmark verification `[bench]`

(Budgets/profiles/gates in `bench/budgets.js` unchanged from `013`; only
descriptive labels/UI step lists updated. Run from project root; artifacts go
under `tmp/bench-results/`. Report baseline vs V1 numbers in the hand-off.)

- [ ] `[unit]` Given the existing `013` bench tests (`tests/benchData.test.js`,
      `tests/benchHarness.test.js`, `bun run bench -- --profile=smoke`), then
      all pass; `bun test` is green (all existing + new unit/browser tests) and
      `bun test` still does not collect `*.bench.js`; smoke artifacts contain no
      plaintext/ciphertext/secrets and `invariant.zeroKnowledge` is `PASS`.
- [ ] `[bench]` Given `bun run bench -- --profile=year`, then the run exits `0`
      with every gated scenario `PASS`; the report includes every `ui.*`
      scenario with median ≤ 100 ms and p95 ≤ 150 ms, `store.getAll.transactions`
      median ≤ 5 ms, `store.save.transaction` median ≤ 15 ms, and the updated
      `ui.*` `details.steps` show the reports sequence reading `getAll`
      once (and tags steps matching the copies).
- [ ] `[bench]` Given `bun run bench -- --profile=heavy`, then the run exits `0`
      with every gated scenario `PASS`; the report shows `store.save.transaction`
      median ≤ 25 ms, `store.getAll.transactions` median ≤ 5 ms,
      `store.load.decrypt` median ≤ 150 ms, and every heavy `ui.*` scenario
      median ≤ 50 ms and p95 ≤ 100 ms (headroom under the 100 ms/150 ms
      ceiling); `store.load.memory` ≤ 150 MB and phase stats remain
      non-negative with `upgradePersistMs === 0`.
- [ ] `[bench]` Given `bun run bench -- --profile=extreme`, then the run exits
      `0` (all gated scenarios `PASS`; `ui.*` remain `INFO` with jank flags as
      before); the report shows `store.save.transaction` median ≤ 50 ms,
      `store.getAll.transactions` median ≤ 10 ms, and
      `store.applyBatch.200puts` median ≤ 150 ms (proving writes no longer
      scan/validate the full set); `invariant.zeroKnowledge` PASS.
- [ ] `[bench]` Given `bun run bench -- --profile=scaling`, then the run exits
      `0` with **all four gates PASS** — in particular `scaling.gate.singleSave`
      (`t(100000) ≤ 300 ms` and `≤ 3 × t(2000)`) and `scaling.gate.uiReady`
      (`ui.ready.transactions` and `ui.action.transactions.search` @25 000
      ≤ 100 ms), `scaling.gate.apiPage` and `scaling.loadTotal`; the scaling
      table shows `save.transaction` at 100 000 ≤ 50 ms and
      `getAll.transactions` at 100 000 ≤ 10 ms, and no ratio gate is affected
      by `--budget-scale`.
- [ ] `[bench]` Given the full V1 hand-off, then all runs report PASS/FAIL/INFO
      for every gated scenario, no `013` budget/gate value was changed, no
      scenario was skipped, artifacts carry no plaintext markers/Secret
      Key/DEK/ciphertext, and the completion notes include the baseline-vs-V1
      comparison for `store.save.transaction`, `store.getAll.transactions`,
      `store.load` phases, `ui.*` medians/p95s, and scaling gates.

## Task breakdown

1. **Pure incremental index/validator.**
   - Add `src/client/js/util/record-index.js` (`create`, `checkChanges`,
     `commit`; 013-style error messages; no dependencies).
   - Add `tests/recordIndex.test.js`: check matrix, delete/put semantics,
     no-mutation-on-failure, commit consistency, deterministic differential
     property test vs `records.validateAll`.
2. **Store refactor.**
   - `src/client/js/components/encrypted-store.js`: cached views/byKind,
     `cache.index`, new `getAll`/`get`; incremental validation/commit in
     `save`/`applyBatch`; update `remove`/`removeMany` to maintain views/index;
     `initEmpty`/`clear` resets.
   - Bounded-parallel decrypt stage + ordered upgrade/validate/hydrate in
     `load`; bounded-parallel `encryptAll` with ordered results/first error;
     phase stats semantics (`decryptMs` wall-clock stage etc.).
   - Add `tests/storeCache.test.js` (read identity/array isolation, write
     object replacement, error parity, indexes after writes/removes, load
     failure/ordering, stats) and update `tests/benchHarness.test.js` if any
     expectation changes.
3. **Consumer fixes & browser tests.**
   - `components/rule-actions.js`: copy only diff-affected transactions (tx +
     tags/assignments) before `tagRules.applyDiff`; ensure no view mutation on
     success/failure.
   - `views/tags.js`: `loadTagsWithCounts` maps tag copies with counts.
   - `views/reports.js`: fetch `getAll` once per `load`, reuse cache in
     `fetchReport`/`refetch`/`gotoPage`.
   - Audit remaining views/components for mutations; add/adjust browser tests
     in `tests/browser/tagging.ui.test.js` and `tests/browser/reports.ui.test.js`
     per `[browser]` criteria (tags view no-mutation, rule reapply, reports
     render, transaction view object replacement); ensure all existing browser
     suites pass.
4. **Bench alignment (no budget changes).**
   - `tests/bench/lib/scenarios.js`: `uiTagsSequence` copies tags before
     counts; `uiReportsSequence` drops duplicate `getAll` steps; keep scenario
     ids/budgets/verdict logic.
   - `src/client/js/bench/page.js`: same UI sequence alignment.
   - `src/client/js/bench/budgets.js` (and any bench labels): update only the
     `getAll` metric description ("cached view array"); update
     `tests/benchHarness.test.js` step expectations if needed.
5. **Verify & report.**
   - Run `bun test` (all green), `bun run bench -- --profile=smoke`, then
     `--profile=year`, `--profile=heavy`, `--profile=extreme` and
     `--profile=scaling`; confirm exit 0 on every profile, all `[bench]`
     criteria, zero-knowledge invars, and report baseline-vs-V1 tables
     (medians/p95s, phases, scaling gates) without editing `docs/` or
     `AGENTS.md`.

## Open questions

- None for V1. **V4 packed transaction chunks** will be specified/evaluated
  after V1 is reviewed against the fresh baseline; V1 does not prepare for or
  preclude it beyond keeping the record payload/format unchanged (`v = 1`).
