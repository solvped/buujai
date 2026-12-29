# 013 — Encryption performance benchmarks (scale test plan)

> Status: implemented
> Owner: javascript-architect
> Depends on: `010-zero-knowledge-encryption.md` (storage model, record
> kinds, `encrypted-store`), `001`–`009` semantics (pure engines ported
> client-side), `AGENTS.md` (updated by this spec: `[bench]` tier,
> `bun run bench`, bench layout).
> Related: `docs/style-guide.md`.
> Revised by: `037-import-only-tagging-and-bulk-tags.md` — re-apply/diff is
> removed from the tag-rule engine, so scenario `domain.tagRules.diff` is
> replaced by `domain.tagRules.applyRules` (same profiles and budgets).
> Also revised by: `040-transaction-comments.md` — the bench dataset generator
> emits v2 transactions with `comment: ''` (`RECORD_VERSION = 2`); no schema,
> API or vault change.
>
> This spec adds **no product behaviour**. It defines how to measure the
> zero-knowledge stack at large volumes, what "acceptable" means, and how the
> results decide whether the vault should stay in one encrypted-record table or
> be split / packed differently.

## Summary & motivation

`010` moved every piece of user data into individually AES-256-GCM-encrypted
records in one server table (`encrypted_records`). On unlock the browser
downloads **all** records, decrypts and validates them in memory, and every
mutation re-encrypts the changed records. That is simple, correct and very
private, but its cost scales with the whole dataset, not with what the user is
looking at:

- unlock fetches pages sequentially and decrypts records sequentially;
- every `store.save` / `store.applyBatch` runs full-set `validateAll` over the
  whole candidate set and `store.getAll(kind)` JSON-clones every record on
  every view render;
- reports, tag re-application and transaction lists are computed over the
  whole decrypted set;
- every record costs one WebCrypto call, base64 encode/decode and JSON string.

Nobody knows where the cliffs are for a real user with a lot of history, or
whether separating kinds into their own tables/endpoints would help. This spec
is a **measurement plan and harness**:

1. deterministic synthetic datasets at explicit scale profiles — from a
   realistic busy year to a deliberately extreme headroom profile;
2. a layered benchmark runner (`bun run bench`) for the dev environment using
   the real client modules (real WebCrypto) against the real Bun REST handler
   and SQLite (no browser, no mocks);
3. explicit target budgets ("aim high" thresholds) plus scaling-ratio gates
   that catch O(N) work in operations that should be O(1);
4. a storage/transport/memory accounting so we can see base64/JSON overhead
   and whether the server side matters at all;
5. an architecture comparison protocol (client fixes vs kind-indexed lazy
   loading vs per-kind tables vs packed transaction chunks) with a decision
   rubric driven by the measured breakdown;
6. an optional real-browser bench page (`/bench.html`) for ground-truth
   numbers in Chrome/Firefox (`[browser-manual]`).

The first baseline run is expected to answer "where do we stand?"; any budget
that fails becomes the input for a follow-up optimisation spec (client-side
fixes and/or a storage-format change), not a reason to weaken the harness.

## Goals

- Define scale profiles (`smoke`, `year`, `heavy`, `extreme`, `scaling`) with
  concrete counts for transactions, tags, tag rules, redaction rules and
  import batches, and a fixed data-shape spec (titles, amounts, tag
  assignments, dates, ids) so runs are comparable over time.
- Provide a pure, shared, deterministic dataset generator (seeded PRNG, no
  crypto needed to generate payloads) and statistics/budget modules usable
  from both Bun and the browser bench page.
- Provide `bun run bench` (`tests/bench/run.bench.js`) that measures, through
  the real code paths and the real HTTP handler/SQLite in memory:
  - crypto micro-costs (per-record encrypt/decrypt, `deriveKek`, SHA-256),
  - REST handler costs (`GET /api/records` pages, single PUT, batch PUT/DELETE),
  - `encrypted-store.load` wall time with a phase breakdown (fetch, decrypt,
    per-record validate, cross-validate, hydrate, upgrade persist),
  - store mutations (single save, delete, batch writes, import commit),
  - pure domain operations (transaction list/search, yearly/monthly reports,
    tag-rule diff, redaction scrub),
  - storage overhead (envelope expansion ratio, SQLite size, wire size),
  - memory after load,
  - scaling curve from 1 000 to 100 000 transactions,
  - a "packed transaction chunks" prototype measurement (bench-only) to
    quantify the alternative record shape.
- Add lightweight, behaviour-neutral timing hooks to `encrypted-store`
  (`getLastLoadStats()`, `getLastWriteStats()`) so phase attribution does not
  depend on duplicating the load/write algorithms in the bench.
- Make the perceived-responsiveness target explicit: once decryption has
  finished, the user must be able to use the app with **no perceptible lag** —
  a **100 ms** ceiling (median) for first-view readiness after `store.load`
  and for every read-only interaction (view switch, filter, search, paging,
  report period switch), independent of dataset size for `year`/`heavy` (see
  §Perceived responsiveness target). Decryption itself stays a separate
  spinner phase with its own budget.
- Define the target budget table per profile and the scaling-ratio gates, and
  make the runner evaluate them with PASS/FAIL/INFO verdicts, exit codes,
  JSON + Markdown artifacts, environment metadata and a `--no-gate` /
  `--budget-scale` escape hatch.
- Provide an architecture comparison protocol and decision rubric:
  measurement breakdown → which variant is worth implementing → acceptance
  criteria for the follow-up.
- Provide a standalone, unlinked `/bench.html` browser page that can seed a
  disposable vault with a synthetic profile and measure real-browser crypto,
  store load and domain timings, downloading a JSON report.
- Keep `bun test` fast: the benchmark runner and its heavy files are named
  `*.bench.js` and are **not** picked up by `bun test`; only small unit tests
  (`tests/benchData.test.js`, `tests/benchHarness.test.js`) run in the normal
  suite.
- Keep the zero-knowledge invariants: no real user data, no secrets or
  ciphertext in reports, no new runtime dependency.

## Non-goals

- **Changing production storage, record payloads, endpoints or UI behaviour.**
  Splitting tables, adding a plaintext `kind` column, lazy per-kind loading or
  packed transaction chunks are **not** implemented here; they are variants to
  evaluate and, if warranted, specify separately (see §Architecture comparison
  protocol).
- **Optimising anything yet.** The harness measures the current code as-is
  (only adding timing hooks); it must not silently "fix" slow paths.
- **Network latency / real bandwidth benchmarking.** The Bun harness calls the
  fetch handler directly; it measures CPU, SQLite, serialisation and client
  crypto but not TCP/TLS/HTTP. Real-browser measurement is manual.
- **Visual rendering, paint timing, CSS/jank, accessibility.** The browser page
  measures JS/crypto timings only.
- **Multi-user / concurrent load tests.** Single account, sequential use.
- **Load-testing the server with parallel clients.**
- **Benchmarking legacy migration** (`010` one-time path) beyond what already
  exists; migration at extreme scale can be measured later if needed.
- **New dev dependencies** (no benchmark library, no stats package, no
  Playwright). `performance.now()`, `process.memoryUsage()`, `Bun.gc`,
  existing `bun:sqlite`, existing AMD loader and happy-dom-free helpers only.

## Volume model — what is "a lot"?

Reasoning for the profiles (single account, personal/family budgeting):

- A busy personal account is roughly 3–6 transactions/day → **1 500–2 500 per
  year**. We use **2 000** for the realistic `year` profile.
- A family/power user importing multiple accounts and bank exports can reach
  ~10 transactions/day — **~3 500–5 000/year** and easily 5 years of history
  → **25 000** for `heavy`.
- The legacy plaintext design documented a 50 000-transaction cap; we go
  beyond it to **100 000** for `extreme` to find the cliff and prove headroom.
- Tags: personal users have 10–50; power users 100–300. Rules: roughly 1–3
  rules per tag. Redaction rules: a handful to ~50. Import batches: one per
  file import (~monthly to weekly).

### Scale profiles

Defined in `src/client/js/bench/profiles.js`:

| Profile | transactions | tags | tag rules | redaction rules | import batches | years | gates |
| ------- | -----------: | ---: | --------: | --------------: | -------------: | ----: | ----- |
| `smoke` | 50 | 5 | 5 | 2 | 1 | 1 | infra smoke only (no budgets; used by tests) |
| `year` | 2 000 | 30 | 60 | 5 | 12 | 1 | hard gate |
| `heavy` | 25 000 | 150 | 300 | 25 | 100 | 5 | hard gate |
| `extreme` | 100 000 | 500 | 1 000 | 50 | 400 | 10 | gate for O(1)/cheap ops; INFO for aggregate O(N·R) ops |
| `scaling` | N ∈ {1 000, 2 000, 5 000, 10 000, 25 000, 50 000, 100 000} | see formula | see formula | see formula | see formula | see formula | ratio gates |

`scalingProfile(N)` formulas (exact, tested):

- `tags = clamp(round(N / 80), 10, 500)`
- `tagRules = clamp(round(N / 40), 20, 1000)`
- `redactionRules = clamp(round(N / 10000), 2, 10)`
- `importBatches = max(1, round(N / 250))`
- `years = clamp(ceil(N / 5000), 1, 10)`

### Fixed data shape

Same for every profile; only counts change. Generator contract:
`buildDataset(profileName | { transactions, tags, tagRules, redactionRules, importBatches, years }, { seed })`
returns `{ profile, seed, counts, records: { tag: [], tag_rule: [], transaction: [], redaction_rule: [], import_batch: [] } }`
where each entry is `{ id, kind, payload }` with `payload = { v: 1, kind, ...fields }`
(exactly what `util/records.validateRecord` expects) plus a `flat` view per
kind as `{ id, ...fields }` for pure-domain benchmarks.

- **PRNG:** 32-bit mulberry32 seeded from an integer (`DEFAULT_SEED = 20261220`,
  `--seed=` override). No `Math.random()` anywhere in the generator.
- **Ids:** 32 lowercase hex chars derived deterministically from the PRNG
  (unique across all kinds, shuffled-looking so cursor pagination by `id ASC`
  is not insertion-ordered). Same ids for the same profile+seed.
- **Dates:** `occurredOn` valid ISO `YYYY-MM-DD`, spread across the profile's
  `years` ending in 2026 (so the `year` profile is all 2026, `heavy` covers
  2022–2026). Day-of-year and month distribution is roughly uniform with
  slightly more December/January rows. All timestamps
  (`createdAt`/`updatedAt`/`committedAt`) are ISO-8601 UTC derived from the
  record date plus deterministic hours/minutes/seconds from the PRNG, always
  before `2026-12-01T00:00:00.000Z`.
- **Titles:** 6–120 chars, average 25–55: 60 % `MERCHANT NAME *REF` style,
  25 % `SEPA transfer <name> <ref>`, 15 % longer card-processor strings;
  vocabulary of 200 merchant names + numeric suffixes, with occasional
  duplicate titles (for search/filter realism). Must be NFC and trimmed.
- **Amounts:** `amountMinor` integer; ~85 % expenses in `[-25000, -500]`,
  ~10 % small expenses in `[-500, -1]`, ~5 % income in `[10000, 300000]`.
  `currency`: 92 % `EUR`, 5 % `USD`, 3 % `GBP`.
- **Tag assignments:** 0 tags 40 %, 1 tag 35 %, 2 tags 20 %, 3 tags 5 %;
  source `rule` 70 % / `manual` 30 %; `tagId` from the generated tags;
  `createdAt` ISO. Manual tags never duplicate a rule tag on the same tx.
- **Sources:** 90 % `source: "csv"` with `importBatchId` referencing a
  generated batch and `sourceRow` a positive integer; 10 % `source: "manual"`
  with `importBatchId: null` and `sourceRow: null`.
- **Fingerprints:** format-valid 64 lowercase hex derived from the PRNG for
  seeded rows (no SHA-256 at generation time); real fingerprints are exercised
  by the import scenario.
- **Tags:** names `Tag 0001`… (unique case-insensitively), colours cycling
  through a fixed `#RRGGBB` palette, `createdAt`.
- **Tag rules:** `match` mix: `contains` 50 %, `regex` 25 %, `starts_with`
  10 %, `ends_with` 8 %, `equals` 7 %; patterns from a fixed dictionary
  (including realistic regexes like `(?i)`-free patterns with `flags: "i"`);
  `enabled` 90 %; `tagId` round-robin over tags; `flags` `'i'` for regex,
  `null` otherwise; `caseSensitive` 20 % true. **`priority`** must be a
  valid `util/records` priority (integer in `[-10000, 10000]`, ascending
  priority = evaluated earlier, i.e. lower number first):
  - when `n = tagRules ≤ 100` (smoke 5, year 60): `priority = (index + 1) * 100`;
  - when `n > 100` (heavy 300, extreme 1000, scaling > 100): evenly spaced
    strictly increasing integers preserving index order across the full
    range, `priority = Math.round(-10000 + (index + 1) * 20000 / (n + 1))`
    (e.g. for n = 300: -9934, -9867, … ascending, all unique and in bounds).
  The generator must never reverse rule ordering or exceed the validator
  bounds for large profiles.
- **Redaction rules:** `position` 0…n-1; patterns from a fixed dictionary
  (words, card-like numbers, email-like regex); `replacement` `[redacted]`;
  `match` mix similar to `009`; valid per `util/redaction.validateRule`.
- **Import batches:** `status: "committed"`, `filename`
  `export-YYYY-MM.csv`, `byteSize` int > 0, `encoding: "utf-8"`,
  `rowCount/importedCount/duplicateCount/errorCount` non-negative integers
  with `importedCount + duplicateCount + errorCount === rowCount`,
  `options: {}`, `warnings: []`, `createdAt`/`committedAt`.
- **Validity:** for `smoke` and `year` the whole set must pass
  `records.validateAll(flatEntries)`; for larger profiles the unit tests
  validate a deterministic sample plus structural invariants (unique ids,
  valid dates/titles/refs, counts) without paying a full cross-validate on
  100 000 records.

## Perceived responsiveness target (100 ms)

The product requirement: **the delay between decryption finishing and the user
using the app must be no more than the "no perceptible lag" threshold — 100 ms
— and it must not grow with the amount of data.**

Basis and nuance:

- ~100 ms is the widely used "instantaneous" threshold for UI response
  (Nielsen's 0.1 s guideline): below it a response feels immediate; 100–300 ms
  is noticeable; > 1 s breaks flow. Direct-manipulation feedback is even more
  sensitive (tens of milliseconds can be noticed), so **100 ms is the ceiling,
  not the target** — the Bun `ui.*` work should land around 20–50 ms so the
  real-browser DOM/template render still fits inside 100 ms.
- The target applies to work **after** decryption: cache reads/clones, view
  data preparation, pure engines, template render and DOM mount. It does **not**
  apply to the unlock/decrypt phase itself (spinner with progress, budgeted by
  `store.load.total`) or to `crypto.deriveKek` (PBKDF2 650 000 has a fixed CPU
  floor well above 100 ms that no storage layout can remove). Those stay
  separately budgeted so the overall unlock is still bounded.

Phases and their budgets:

| Phase | User experience | Budget |
| ----- | --------------- | ------ |
| Decrypt / load (`store.load.*`) | spinner / progress while the vault unlocks | `store.load.total` per §Thresholds (`year` 1 500 ms, `heavy` 7 500 ms, `extreme` 30 000 ms) |
| **Post-decrypt readiness (`ui.ready.*`)** | from `store.load` resolving to the requested view mounted & interactive | **median ≤ 100 ms, p95 ≤ 150 ms** at `year` and `heavy` (independent of N); `extreme` INFO |
| **Read-only interaction (`ui.action.*`)** | view switch, filter, search, pagination, report period switch, opening a modal populated from cached data | **median ≤ 100 ms, p95 ≤ 150 ms** at `year` and `heavy`; `extreme` INFO |
| Spinner operations (writes, import commit, rule re-apply/simulate, scrub preview, tag merge) | explicit busy state/spinner while the operation runs | budgets from §Thresholds; warning if synchronous work exceeds 300 ms without a visible busy state |

Rules:

- Every `ui.*` scenario is **gated on median ≤ 100 ms** (with `--budget-scale`
  applying as usual); the report additionally flags any `ui.*` scenario with
  **p95 > 150 ms** as a `jank` concern, and the follow-up optimisation
  acceptance requires p95 ≤ 150 ms too.
- `ui.*` measures the exact store + util work the views perform (call
  sequences below). Template compile + Handlebars render + DOM insertion are
  measured in the browser bench page and the manual real-browser check; the
  Bun numbers are the JS portion of the same 100 ms ceiling.
- If any `ui.*` scenario fails, the remedy is a client-side change (see
  §Architecture comparison protocol item 0), not a vault-storage change.

## Harness architecture

### Bench layers

`ui.*` scenarios call the same client functions the views call (no DOM); each
`ui.*` scenario result lists its `steps` in `details` so a view change that
alters the data path is visible in the report.

### Shared bench modules (AMD, pure)

Placed under `src/client/js/bench/` (not referenced by `main.js` or any view;
served statically like other modules; loaded by both the Bun runner via
`createAmdLoader` and by `/bench.html`). No crypto/api imports in these four:

| Module | Responsibility |
| ------ | -------------- |
| `bench/profiles.js` | Fixed profile table, `scalingProfile(N)`, `listProfiles()`, profile-name validation, `DEFAULT_SEED`, `SMOKE`. |
| `bench/data.js` | `createPrng(seed)`, `buildDataset(profile, {seed})`, shape constants, `summaryOf(dataset)` (counts + plaintext JSON bytes per kind). Pure, deterministic, no crypto. |
| `bench/stats.js` | `summarize(samples)` → `{ n, min, median, p95, max, mean }` (p95 = nearest-rank: sorted index `ceil(0.95*n)-1`), `formatMs`, `round(value, digits)`. |
| `bench/budgets.js` | `BUDGETS` table keyed by scenario id → `{ metric, unit, year?, heavy?, extreme?, ratioGates? }`; `GATED_PROFILES = ['year','heavy','extreme']`; `evaluate(scenarioId, profile, value, { budgetScale })` → `'PASS' | 'FAIL' | 'INFO'`; `budgetFor(scenarioId, profile, { budgetScale })`. Ratio gates are not scaled. |

`bench/page.js` + `bench.html` are the browser-only page (below).

### Bun runner (`tests/bench/`)

```
tests/bench/
├── run.bench.js          # CLI entry: bun tests/bench/run.bench.js
├── lib/
│   ├── harness.js        # DB + auth + fixture vault + handler + fetch shim + AMD loader
│   ├── seeding.js        # dataset → encrypted_records (real crypto; bulk insert; cleanup)
│   ├── scenarios.js      # scenario registry (id, minProfile, run(ctx))
│   └── report.js         # JSON + Markdown output, env metadata, exit codes
└── ../benchData.test.js  # unit tests for shared modules (runs under bun test)
└── ../benchHarness.test.js # unit tests for store stats hooks + harness smoke
```

Runner files are named `*.bench.js` so `bun test` does not collect them;
`package.json` gains `"bench": "bun tests/bench/run.bench.js"`.

**Harness (`lib/harness.js`)** — no happy-dom, no real sockets:

- `openDatabase(':memory:')` + `createFetchHandler(db)`.
- Auth via `seedAuth(db)` (from `tests/helpers/auth.js`); fixture vault via
  `ensureFixtureVault(db)` / `getFixtureVault` (from
  `tests/browser/crypto-fixtures.js` — pure helpers, no happy-dom import) so
  the DEK/envelope are real v3 crypto; no password login is benchmarked here
  except `crypto.deriveKek`.
- A minimal `fetch` shim identical in behaviour to the happy-dom env's
  (`tests/browser/env.js` `fetchStub`): rewrites relative `/api/...` to
  `Request`, attaches the session cookie, routes into the handler, captures
  every request body for the zero-knowledge invariant check, and counts
  requests/bytes. (Do **not** import `env.js`; it imports happy-dom.)
- Modules loaded with `createAmdLoader` (`tests/browser/amd.js`):
  `util/crypto`, `util/records`, `util/transactions`, `util/reports`,
  `util/tag-rules`, `util/import`, `util/redaction`, `util/csv-scrub`,
  `components/encrypted-store`, `api`, plus `bench/*`. The `bootstrap`/`chart`
  slots are not needed (no views mounted).
- **Seeding (`lib/seeding.js`)**: generate the dataset, encrypt every payload
  with the fixture DEK via `crypto.encryptRecord` (real WebCrypto; chunked
  `Promise.all` allowed), then bulk-insert envelopes into `encrypted_records`
  in one SQLite transaction using a prepared statement (`INSERT OR REPLACE`).
  Seeding time is **excluded** from every measurement. One seeded DB is
  reused per profile; mutating scenarios restore the dataset in a `finally`
  (delete records they created, restore edited payloads) and report
  `datasetRestored: true`. Each scenario can also request a pristine DB copy
  if restore is impractical.
- Timing: `performance.now()`; for async micro-scenarios one **sample** is the
  wall time of a fixed batch of operations divided by the operation count
  (documented per scenario); for full operations one sample is one execution.
  `--repetitions` defaults: `smoke` 1, `year` 5, `heavy` 3, `extreme` 1,
  `scaling` 1 per N. One warm-up run is discarded for `year`/`heavy`; none
  for `extreme`/`scaling`. Every sample's value is stored; the verdict uses
  the **median**.

**CLI (`run.bench.js`)**:

- Flags: `--profile=smoke|year|heavy|extreme|scaling|all` (default `all`,
  which runs `year`, `heavy`, `extreme`, `scaling` — **not** `smoke`),
  `--seed=` (default `DEFAULT_SEED`), `--repetitions=` (override),
  `--only=<id,id,...>` (comma-separated scenario ids; unknown id → exit 2
  with a clear error listing valid ids), `--list` (print profiles + scenario
  ids and exit 0), `--out=<dir>` (default `tmp/bench-results/` relative to the
  project root — under the project-local git-ignored `tmp/` directory, created
  if missing; never write generated artifacts to the repo root), `--no-gate`,
  `--budget-scale=<positive number>` (default 1; multiplies time/MB budgets,
  not ratio gates), `--json-only`, `--md-only`, `--verbose` (print phase
  details).
- Usage errors (unknown flag/profile, bad number) → exit 2.
- Normal completion: write `<out>/<profile>-<runid>.json` and `.md`, plus
  `latest.json` / `latest.md`; print the Markdown table to stdout. Exit `0`
  when every gated scenario in the run is `PASS` (or `--no-gate`), `1` when
  any gated scenario is `FAIL` or an invariant check fails, `2` usage error.

**Report schema** (`<out>/...json`):

```json
{
  "version": 1,
  "runId": "20261220T140512Z",
  "date": "2026-12-20T14:05:12.000Z",
  "env": {
    "bunVersion": "1.x.y",
    "platform": "linux",
    "arch": "x64",
    "cpuModel": "…",
    "cpuCount": 8,
    "totalMemMb": 16384,
    "seed": 20261220,
    "profile": "year",
    "budgetScale": 1,
    "gate": true,
    "repetitions": 5,
    "gitCommit": "…or null"
  },
  "counts": {
    "transactions": 2000, "tags": 30, "tagRules": 60,
    "redactionRules": 5, "importBatches": 12, "years": 1
  },
  "scenarios": [
    {
      "id": "store.load.total",
      "layer": "store",
      "metric": "wall time of encrypted-store.load()",
      "unit": "ms",
      "samples": [312.4, 301.8, 299.1, 305.0, 303.3],
      "min": 299.1, "median": 303.3, "p95": 312.4, "max": 312.4,
      "budget": 1500, "verdict": "PASS",
      "flags": [],
      "details": {
        "recordCount": 2107, "pageCount": 3,
        "fetchMs": 41.2, "decryptMs": 214.0,
        "validateRecordMs": 29.8, "crossValidateMs": 6.3,
        "hydrateMs": 3.4, "upgradePersistMs": 0
      },
      "datasetRestored": true
    }
  ],
  "invariants": [
    { "id": "invariant.zeroKnowledge", "verdict": "PASS", "requestsChecked": 12, "markersChecked": 5 }
  ],
  "scaling": null
}
```

- `flags` is always present (`[]` normally); `ui.*` with `p95 > 150` carry
  `"jank"`. `details` is scenario-specific (phases, counts, ratios, bytes,
  `steps`) and never
  contains payload strings, titles, tag names, patterns, ciphertext, keys or
  secrets. The report must not contain any generated plaintext marker or the
  fixture Secret Key — asserted by a harness test.
- Markdown artifact: environment header, counts, one table per layer with
  `scenario | unit | median | p95 | budget | verdict`, scaling table (N rows ×
  scenario columns) and ratio-gate verdicts, invariant results, and a short
  "blocking concern" list (any median > 300 ms in a synchronous
  domain/store call, regardless of budget).

### Store timing hooks (`components/encrypted-store.js`)

Behaviour-neutral additions required for phase attribution:

- `getLastLoadStats()` → `null` before any load, else
  `{ totalMs, fetchMs, decryptMs, validateRecordMs, crossValidateMs,
  hydrateMs, upgradePersistMs, recordCount, pageCount }` — all numbers ≥ 0.
  `fetchMs` covers all `api.records.list` calls and JSON parsing of envelopes;
  `decryptMs` covers the decrypt stage wall time (`crypto.decryptRecord` +
  JSON parse; with bounded-parallel decrypt in `014` this is wall-clock stage
  duration, not the sum of per-record calls); `validateRecordMs` covers the
  per-record `validateRecord` pass wall time (after upgrades);
  `crossValidateMs`
  covers `records.validateAll`; `hydrateMs` covers building the cache map;
  `upgradePersistMs` covers re-encrypting/saving upgraded records (0 when
  none); `pageCount` = number of `/api/records` pages fetched.
- `getLastWriteStats()` → `null` before any write, else
  `{ totalMs, validateMs, encryptMs, persistMs, recordCount, putCount,
  deleteCount }`. `validateMs` includes per-record validation plus the
  `validateAll` candidate check; `encryptMs` covers all `encryptRecord` calls;
  `persistMs` covers the API request(s); `recordCount` is the size of the
  candidate cache set for the write (exposes O(N) scaling).
- Set by `load`, `save`, `saveMany`, `saveRecords`, `applyBatch`, `remove`,
  `removeMany`; `initEmpty` and `clear` reset both to `null`.
- Timing uses `performance.now()` only, is wrapped so a failure can never
  change behaviour, never logs, and records no payload content. All return
  values, errors and cache state remain byte-for-byte identical to today.

## Benchmark scenarios

Layering lets the report attribute time: `crypto` → `api` (handler + SQLite
+ JSON) → `store` (transport + decrypt + validate + clone) → `ui` (post-decrypt
view-readiness and read-interaction sequences, 100 ms gate) → `domain` (pure
engine) → `storage` → `packed` (prototype) → `scaling`.

"One sample" is one repetition of the operation (or one fixed batch divided
by its count for micro-scenarios). Measured with the real code paths; scenario
implementations must call production functions (`crypto.*`, `api.*`,
`encrypted-store.*`, `util/*`) rather than reimplementing them (except the
`packed.*` prototype and the handler-level `api.*` scenarios, which construct
requests directly).

### Crypto micro-benchmarks (`layer: crypto`, run for all profiles)

| Scenario id | What one sample measures | Details recorded |
| ----------- | ------------------------ | ---------------- |
| `crypto.deriveKek` | one `deriveKek` (650 000 PBKDF2 + HKDF + XOR) | iterations, ms |
| `crypto.encrypt.record` | 500 sequential `encryptRecord` over mixed sample records ÷ 500 | ms/record, avg plaintext bytes |
| `crypto.decrypt.record` | 500 sequential `decryptRecord` ÷ 500 | ms/record, avg payload bytes |
| `crypto.sha256` | 500 sequential `sha256Hex` over sample transaction tuples ÷ 500 | ms/hash |

`crypto.deriveKek` is fixed cost (independent of volume); it is reported both
alone and as a constant added to unlock time. The `crypto.packed.*` prototype
scenarios are listed in §Packed-record prototype (still `layer: crypto`).

### Server API (`layer: api`, real handler + in-memory SQLite, run for all profiles)

| Scenario id | Measurement | Details |
| ----------- | ----------- | ------- |
| `api.records.list.page1000` | median of `GET /api/records?limit=1000` at 5 different cursors (pages 1…5) | ms, page bytes |
| `api.records.put.single` | `PUT /api/records/:id` updating an existing record | ms |
| `api.records.batch.200puts` | `POST /api/records/batch` with 200 puts (~typical record ciphertext), reusing 200 ids and varying ciphertext each rep | ms, body bytes |
| `api.records.batch.500deletes` | `POST /api/records/batch` with 500 throwaway deletes (500 dedicated throwaway ids seeded for this scenario and restored after it) | ms |
| `api.records.fullLoad.pages` | wall time to fetch every page of `/api/records?limit=1000` (in-process handler, no client decrypt) | ms, pageCount, total response chars |

API scenarios that write (`put.single`, `batch.200puts`, `batch.500deletes`)
operate on dedicated throwaway records whose envelopes are produced with the
real crypto module (valid, decryptable v1 payloads) and are removed/restored
in `finally`, so the profile dataset stays intact and decryptable for the
`store.load` scenarios.

### Store load (`layer: store`, seeded DB per profile at profile size)

| Scenario id | Measurement | Details |
| ----------- | ----------- | ------- |
| `store.load.total` | `store.clear(); await store.load(fixture.dekKey)` wall time (median) | phases from `getLastLoadStats()` |
| `store.load.fetch` | `fetchMs` from load stats | ms |
| `store.load.decrypt` | `decryptMs` from load stats | ms |
| `store.load.validate` | `validateRecordMs + crossValidateMs` from load stats | ms |
| `store.load.memory` | `Bun.gc(true)`; `heapUsed` after load minus before (after seeding + GC) in MB | MB, recordCount |
| `store.getAll.transactions` | `store.getAll('transaction')` wall time (returns the cached view array; after `014` no per-record deep clone) | ms, count, retained? |

`store.load.total` includes fetch + decrypt + validate + hydrate; the phase
scenarios let the report show where the time went. Each load sample starts
from `store.clear()` on the already-seeded DB (load performs no writes because
all seeded records are `v = 1`).

### Store mutations (`layer: store`, real store + handler)

| Scenario id | Measurement | Details |
| ----------- | ----------- | ------- |
| `store.save.transaction` | `store.save('transaction', editedExistingTx)` (title+amount changed, valid, tags preserved); restore after scenario | write stats phases, recordCount |
| `store.save.newTag` | `store.save('tag', newTag)` (new id each sample, deleted after scenario) | write stats, recordCount |
| `store.remove.transaction` | `store.remove(id)` on a throwaway seeded transaction (re-seeded per rep) | ms |
| `store.applyBatch.200puts` | `store.applyBatch({ puts: 200 new transactions })`, reusing the same 200 ids across repetitions with a changed title; cleanup after scenario | ms, write phases, body bytes |
| `store.applyBatch.5000puts` | same with 5 000 new transactions (bulk write path) | ms, write phases, body bytes |
| `import.commit.500rows` | build a synthetic 500-row CSV string from the bench vocabulary (fictional merchants), run the local `util/import` parse/detect/build-rows/fingerprint/tag-match/redaction pipeline and commit via `store.applyBatch`; cleanup after | ms total, rows, plaintext bytes, phases |

The generated payloads for these scenarios use deterministic ids/titles from a
separate PRNG stream so cleanup is exact.

### UI readiness & read interactions (`layer: ui`, post-decrypt, 100 ms gate)

These scenarios measure the **perceived-responsiveness cue** of §Perceived
responsiveness target: synchronous client work from a ready store
(`store.load` already resolved) to a usable view/interaction, using the same
store + util calls the views make (no DOM). Each scenario records its exact
`steps` list in `details` so a drift from the view's data path is visible in
the report; if a view's data path changes, the scenario sequence must be
updated to match.

| Scenario id | Call sequence (same as the view) | Details |
| ----------- | -------------------------------- | ------- |
| `ui.ready.reports` | default route `#/reports/<year>`: `store.getAll('transaction')`, `store.getAll('tag')`, `reports.availableYears`, `reports.resolveFilter`, `reports.yearlyReport` — including the repeated `getAll` calls `views/reports.js` currently makes in `load()` + `fetchReport()` | ms, steps, counts |
| `ui.ready.reportsMonth` | `#/reports/<year>/<month>`: same `load()` + `fetchReport()` sequence with `reports.monthlyReport` (`limit: 50, offset: 0`) | ms, steps |
| `ui.ready.transactions` | `#/transactions`: `store.getAll('tag')` + sort by name, `store.getAll('transaction')`, `transactionsUtil.list(txs, tags, { limit: 50, offset: 0 })` | ms, steps |
| `ui.ready.tags` | `#/tags`: `store.getAll('tag')`, `store.getAll('transaction')`, `store.getAll('tag_rule')`, transaction-count/rule-count aggregation + sort (`loadTagsWithCounts`) | ms, steps |
| `ui.ready.rules` | `#/rules`: `store.getAll('tag')` + sort, `store.getAll('tag_rule')` + sort, `tagRules.ruleToView` map | ms, steps |
| `ui.ready.redaction` | `#/redaction`: `store.getAll('redaction_rule')` + sort by `position,id` | ms, steps |
| `ui.action.transactions.search` | typing a search term on `#/transactions`: `store.getAll('transaction')` + `transactionsUtil.list(..., { q: 'market', limit: 50, offset: 0 })` | ms, steps |
| `ui.action.transactions.page2` | next page click: `store.getAll('transaction')` + `transactionsUtil.list(..., { limit: 50, offset: 50 })` | ms, steps |
| `ui.action.transactions.filterTag` | applying a tag filter: `store.getAll('transaction')` + `transactionsUtil.list(..., { tagIds: [firstTagId], limit: 50, offset: 0 })` | ms, steps |
| `ui.action.reports.monthSwitch` | switching year/filter on the reports view (repeats the `getAll` + `monthlyReport` sequence) | ms, steps |
| `ui.action.reports.prevYear` | previous-year yearly overview (repeats the `getAll` + `yearlyReport` sequence) | ms, steps |

`ui.*` scenarios run for `year`, `heavy` and `extreme` (extreme verdicts are
`INFO`); they are run on the already-loaded store from the `store.load`
scenario. Store mutations are not part of the sequence (writes have their own
budgets).

**Smoke profile scope:** scenarios declare which profiles they run for. `smoke`
runs the cheap subset (`crypto.*` except packed, `api.*`, `store.load.*`,
`store.getAll.transactions`, `ui.*`, `store.save.*`,
`store.remove.transaction`, `store.applyBatch.200puts` with batch size clamped
to `min(200, profile.transactions)`, `domain.*`, `storage.*`,
`invariant.zeroKnowledge`) and skips `store.applyBatch.5000puts`,
`import.commit.500rows` and the scaling scenarios; all smoke verdicts are
`INFO`.

### Domain operations (`layer: domain`, pure engines over flattened dataset)

| Scenario id | Measurement | Details |
| ----------- | ----------- | ------- |
| `domain.transactions.list` | `transactionsUtil.list(transactions, tags, { year: lastYear, limit: 50, offset: 0 })` | ms, scanned, total |
| `domain.transactions.search` | same with `q: "market"` | ms |
| `domain.reports.yearly` | `reports.yearlyReport(transactions, tags, { year: lastYear, filter: resolveFilter(tags, {}) })` | ms |
| `domain.reports.monthly` | `reports.monthlyReport(transactions, tags, { year: lastYear, month: 1, filter: resolveFilter(tags, {}), limit: 50, offset: 0 })` (restores the `days` computation for `007`'s daily chart) | ms |
| `domain.tagRules.applyRules` | `tagRules.applyRules(tx.title, rules)` for every generated transaction with all generated rules (`037`) | ms, rules, tx |
| `domain.redaction.scrub` | redaction diff computation (`util/redaction` / `util/csv-scrub`) applying all generated redaction rules to every title | ms |

### Storage & transport (`layer: storage`)

| Scenario id | Measurement | Details |
| ----------- | ----------- | ------- |
| `storage.expansion` | for each kind and weighted total: `(sum(iv.length + ciphertext.length + id.length)) / (sum(JSON.stringify(payload).length))` in UTF-8 chars → report chars/bytes and ratio | ratio per kind + weighted |
| `storage.db.bytes` | SQLite `page_count * page_size` after seeding (MB) | MB, records |
| `storage.wire.ratio` | total JSON response characters from `api.records.fullLoad.pages` ÷ total envelope characters | ratio, response chars, envelope chars |

### Packed-record prototype (`layer: packed`, bench-only, no app wiring)

Quantifies the option of storing transactions in encrypted chunks (e.g. one
record holding an array of 50–250 transactions) instead of one record each:

| Scenario id | Measurement | Details |
| ----------- | ----------- | ------- |
| `crypto.packed.load` | for chunk sizes 50, 100, 250: take N = min(profile.transactions, 5 000) transactions, pack into one JSON payload `{ v: 1, kind: "transaction_chunk", items: [...] }` per chunk, encrypt all chunks, then decrypt all chunks; compare against encrypting/decrypting the same transactions individually (500-record sample extrapolated to N) | ms per chunk size, ms individual, projected ms for full profile, speedup × |
| `crypto.packed.edit` | decrypt one chunk (100 items), change one item, re-encrypt chunk vs decrypt+encrypt one individual record | ms each |

Uses only the existing `crypto.encryptRecord`/`decryptRecord` (with the chunk
id) and the same DEK; result is discarded. No format or storage changes.

### Scaling curve (`--profile=scaling`)

For each N in `[1000, 2000, 5000, 10000, 25000, 50000, 100000]`, build a
`scalingProfile(N)` dataset, seed once and measure (1 repetition each; maybe
2 for N ≤ 10 000):

- `scaling.load.total` (with phases), `scaling.memory`
- `scaling.save.transaction`
- `scaling.getAll.transactions`
- `scaling.api.list.page1000`
- `scaling.domain.reports.yearly`
- `scaling.ui.readyReports` (`ui.ready.reports` sequence)
- `scaling.ui.readyTransactions` (`ui.ready.transactions` sequence)
- `scaling.ui.actionSearch` (`ui.action.transactions.search` sequence)

The report includes an N × scenario table and computed gates:

- `scaling.gate.apiPage`: `median(api.list.page1000 @ 100000) ≤ 2 ×
  median(@ 1000)`.
- `scaling.gate.singleSave`: `median(save.transaction @ 100000) ≤ 300 ms`
  **and** `≤ 3 × median(@ 2000)`.
- `scaling.gate.uiReady`: `median(ui.ready.transactions @ 25000) ≤ 100 ms`
  (same no-perceptible-lag ceiling at the `heavy` size) and
  `median(ui.actionSearch @ 25000) ≤ 100 ms`. The N = 50 000 and 100 000
  values are reported (no extra gate, `ui` at `extreme` is `INFO`) with the
  same 100 ms reference printed so growth is visible.
- `scaling.load.total` at 100 000 ≤ 30 000 ms (same absolute ceiling as
  `extreme`).
- All other growth is reported as slope/doubling ratios (diagnostic, no gate);
  the report prints `median(N) / median(N/2)` per step so linear growth is
  visibly ≈ 2× and quadratic growth stands out.

## Thresholds (target budgets)

Budgets are **targets**: medians must be ≤ the listed value after multiplying
by `--budget-scale`. Values are for a modern laptop/desktop class machine (as
recorded in `env`); `extreme` aggregate `O(N·R)` domain operations and `ui.*`
at extreme are `INFO` (measured and reported, not gated) because they scale
with output size by design. **Blocking-concern flags** in the report:
`ui.*` with median > 100 ms (budget fail) or p95 > 150 ms (`jank` warning),
and any other synchronous scenario with median > 300 ms even when its budget
is `INFO` or passes.

| Scenario | unit | `year` | `heavy` | `extreme` |
| -------- | ---- | -----: | ------: | --------: |
| `crypto.deriveKek` | ms | 2 000 | 2 000 | 2 000 |
| `crypto.encrypt.record` | ms/record | 1.0 | 1.0 | 1.0 |
| `crypto.decrypt.record` | ms/record | 1.0 | 1.0 | 1.0 |
| `crypto.sha256` | ms/hash | 1.0 | 1.0 | 1.0 |
| `api.records.list.page1000` | ms | 100 | 100 | 100 |
| `api.records.put.single` | ms | 30 | 30 | 30 |
| `api.records.batch.200puts` | ms | 250 | 250 | 250 |
| `api.records.batch.500deletes` | ms | 250 | 250 | 250 |
| `api.records.fullLoad.pages` | ms | INFO | INFO | INFO |
| `store.load.fetch` | ms | 400 | 2 500 | INFO |
| `store.load.decrypt` | ms | 800 | 3 500 | INFO |
| `store.load.validate` | ms | 300 | 1 500 | INFO |
| `store.load.total` | ms | 1 500 | 7 500 | 30 000 |
| `store.load.memory` | MB | 30 | 150 | INFO |
| `store.getAll.transactions` | ms | 80 | 600 | INFO |
| `ui.ready.*` (all six scenario ids) | ms | 100 | 100 | INFO |
| `ui.action.*` (all five scenario ids) | ms | 100 | 100 | INFO |
| `store.save.transaction` | ms | 150 | 250 | 400 |
| `store.save.newTag` | ms | 120 | 200 | 350 |
| `store.remove.transaction` | ms | 120 | 150 | 200 |
| `store.applyBatch.200puts` | ms | 500 | 800 | 1 500 |
| `store.applyBatch.5000puts` | ms | 6 000 | 8 000 | INFO |
| `import.commit.500rows` | ms | 3 000 | 5 000 | INFO |
| `domain.transactions.list` | ms | 150 | 700 | INFO |
| `domain.transactions.search` | ms | 150 | 700 | INFO |
| `domain.reports.yearly` | ms | 250 | 1 500 | INFO |
| `domain.reports.monthly` | ms | 300 | 1 800 | INFO |
| `domain.tagRules.applyRules` | ms | 1 500 | 15 000 | INFO |
| `domain.redaction.scrub` | ms | 600 | 4 000 | INFO |
| `storage.expansion` | ratio | 2.0 | 2.0 | 2.0 |
| `storage.db.bytes` | MB | 8 | 64 | INFO |
| `storage.wire.ratio` | ratio | 1.25 | 1.25 | 1.25 |
| `crypto.packed.load` / `crypto.packed.edit` | ms | INFO | INFO | INFO |

(`ui.*` scenario ids: `ui.ready.reports`, `ui.ready.reportsMonth`,
`ui.ready.transactions`, `ui.ready.tags`, `ui.ready.rules`,
`ui.ready.redaction`, `ui.action.transactions.search`,
`ui.action.transactions.page2`, `ui.action.transactions.filterTag`,
`ui.action.reports.monthSwitch`, `ui.action.reports.prevYear`.)

Rules for the budget table:

- `ui.*` budgets are the 100 ms "no perceptible lag" ceiling from
  §Perceived responsiveness target and are the same for `year` and `heavy`
  (interaction latency must not grow with data). The verdict is computed on
  the median; the report additionally emits a `jank` warning for any `ui.*`
  scenario whose p95 > 150 ms (absolute, not scaled).
- `storage.expansion` is gated per kind: `transaction ≤ 2.0`,
  `tag ≤ 2.5`, `tag_rule ≤ 2.5`, `redaction_rule ≤ 2.5`,
  `import_batch ≤ 2.5`, and weighted total `≤ 2.0`. The verdict uses the
  weighted total and fails if any per-kind ratio is over its limit.
- `--budget-scale` applies to `ms` and `MB` budgets only, never to ratios or
  scaling ratio gates; a scale ≤ 0 is a usage error (exit 2).
- `smoke` scenarios are always `INFO` (no budgets evaluated).
- JSON scenario entries for a `ui.*` scenario whose `p95 > 150` carry
  `"flags": ["jank"]`; the Markdown artifact lists every `ui.*` with median
  > 100 ms or `jank` in its blocking-concern section, together with any other
  synchronous scenario over 300 ms.
- `all` runs `year`, `heavy`, `extreme`, `scaling`; `smoke` runs only when
  requested explicitly or by tests, and uses the smaller action counts where
  a scenario parameter is larger than the profile (e.g. batch 200 is replaced
  by `min(200, profile.transactions)`).

## Architecture comparison protocol & decision rubric

The point of the breakdown is to choose between storage/loading shapes with
evidence rather than intuition. The current storage is **one** table
(`encrypted_records`) with one polymorphic endpoint and a full client-side
decrypt of everything on unlock; `kind` lives only inside the ciphertext.

### Variants to compare

| Variant | What changes | Zero-knowledge impact | Expected effect per layer |
| ------- | ------------ | --------------------- | ------------------------- |
| **V0 baseline** | none (current code + timing hooks) | none | reference numbers |
| **V1 client quick fixes** | no storage change: bounded-parallel decrypt in `store.load`; incremental validation on writes (`validateRecord` for changed records + targeted reference checks instead of `validateAll` over the full set); cached per-kind arrays and no per-record JSON clone in `getAll`; incremental cache updates | none (payload/format unchanged) | `store.load.decrypt` ↓ if WebCrypto call latency dominates; `store.save.*` becomes O(1) in dataset size; `store.getAll` ↓; `api`/storage unchanged |
| **V2 kind-indexed lazy load** | server stores/returns per-kind slices (e.g. `encrypted_records` + non-secret `kind` column/index, or kind-scoped routes) so unlocks can load tags/rules first and fetch transactions on demand/page; full validation still needed before writes that touch all kinds | **new metadata leak**: record count per kind is visible to the server (ciphertext lengths already approximate kind); requires threat-model update + user decision | `store.load.fetch/decrypt/validate` ↓ for views that don't need transactions (Tags, Rules, Redaction, Settings); reports/transactions views still need all transactions; adds cross-view fetch complexity |
| **V3 per-kind tables** | separate SQLite tables per kind (tags, rules, transactions, …) behind the same single table-shaped API | same leak as V2 if endpoints are per kind | **expected ≈ V2 read/write time** (server only does PK upsert, id cursor scan and point get on opaque rows; table layout is irrelevant to milliseconds); more schema/migration/route surface for no measured gain |
| **V4 packed/chunked transactions** | group transactions into encrypted "transaction_chunk" records (e.g. 50–250 items) or similar packing for bulk-loaded data; chunk id/order becomes structure | none beyond existing size/count metadata; chunk boundaries/record count change (fewer records), edits rewrite a chunk (read-modify-write) | WebCrypto calls and envelope overhead drop by chunk size; `store.load.decrypt` + storage size ↓ sharply; single-record edit cost rises (decrypt/encrypt a chunk) and multi-tab last-write-wins granularity becomes chunk-level; needs client format `v` bump + upgrade chain |

Out of scope for comparison: storing decrypted data in IndexedDB/localStorage
(violates `010`'s "no plaintext in browser storage" rule) and server-side
search/filtering (violates zero-knowledge).

### How the baseline decides

Use the report's phase breakdown and scaling table:

> The first baseline selected **V1 client quick fixes** as the next step; its
> implementation spec is `014-client-store-performance.md`. V4 remains an
> evaluated option for a later decision.

0. **Post-decrypt readiness & read interactions (`ui.*`)**: this is pure client
   work after decryption (cache clones in `getAll`, view data preparation, pure
   engines, duplicate `getAll` calls in view flows). Storage layout (V2/V3/V4)
   does **not** change it; only V1-style client fixes do (cached per-kind
   arrays, no per-record JSON clone in `getAll`, incremental cache updates,
   per-view caching such as `reports`' repeated `getAll`, optional indexes by
   year/month/tag). Any `ui.*` median over 100 ms at `year` or `heavy` is a
   client-side fix, not a schema change.
1. **Load time (`store.load.*`, scaling)**:
   - If `fetchMs` share is ≥ 50 % → transport is the bottleneck. Check
     `api.records.fullLoad.pages` vs `store.load.fetch` (handler/JSON cost) and
     page count; consider V2 lazy loading only if non-transaction views matter
     most.
   - If `decryptMs` share is ≥ 50 % → per-record WebCrypto/base64/JSON cost
     dominates. Compare `crypto.encrypt/decrypt.record` and the
     `crypto.packed.load` prototype speedup: if packed chunks give ≥ 3×,
     V4 is the strongest lever; always do V1's parallel decrypt first (cheap,
     no format change).
   - If `validate` share is ≥ 40 % → V1 incremental validation + removing
     redundant per-record checks; no schema change needed.
   - If `store.load.memory` exceeds budget → check whether envelopes are
     retained after load; then V4 (fewer/larger records reduces per-record
     overhead) or V2 (load fewer kinds up front).
2. **Mutation time (`store.save.*`, scaling `singleSave`)**:
   - If single-record saves grow with N (`recordCount` in write stats tracks
     dataset size and scaling gate fails) → V1 incremental validation is the
     fix; no server/storage change (separate tables or lazy loads do **not**
     help, because the cost is in the client's full-set candidate check).
3. **Domain ops (`domain.*`)**: O(N) by nature; if budgets fail, the fix is
   view-level caching/indexing in the client (a separate UI/domain spec), not
   vault layout.
4. **Storage (`storage.*`)**: if expansion/wire ratio is the concern, V4
   packing (or compressing payloads inside AES-GCM) helps; **V3 does not** —
   the same rows and bytes move to different tables.
5. **V3 is effectively rejected by design** unless a measurement shows a
   server-side query pattern the single-table schema cannot serve (none exists
   today: every server operation is `SELECT by id`, `SELECT id > cursor ORDER
   BY id LIMIT n`, upsert or delete). Keep the single table and note the
   rejection in the follow-up spec.
6. **V2 is a product/threat-model decision** as much as a performance one
   (count-per-kind metadata). Only propose it if the baseline shows
   unlock/load is a real problem for the `year`/`heavy` profiles **and** V1/V4
   do not close the gap. Requires the user's explicit approval and a threat
   model amendment in `010`.

### Acceptance criteria for any follow-up optimisation

- Re-run this harness on `year`, `heavy`, `extreme` and `scaling`; every
  gated scenario that failed at baseline passes, no gated scenario regresses
  by more than 20 % vs baseline, and the scaling gates pass.
- **Perceived responsiveness:** every `ui.ready.*` and `ui.action.*` scenario
  at `year` and `heavy` has **median ≤ 100 ms and p95 ≤ 150 ms** (the user's
  no-perceptible-lag requirement), and `scaling.gate.uiReady` passes (no
  growth of interaction latency with dataset size).
- All existing unit/route/browser suites and the zero-knowledge invariants
  pass; report artifacts still contain no plaintext/ciphertext/secrets.
- If V4 or V2 is chosen: new spec updates `010` (domain model, record payload
  version/upgrade chain, threat model for V2), `AGENTS.md`, and adds upgrade
  fixtures for older formats.

## Browser bench page (`[browser-manual]`)

A standalone static page `src/client/bench.html` (served at `/bench.html` by
the existing static handler, not linked from the app, no nav/shell) with
`src/client/js/bench/page.js` and `src/client/css/bench.css` (uses the
`--buu-*` tokens / Bootstrap stylesheet; no new framework). Purpose: measure
the real browser engine and the actual logged-in vault, because Bun's
WebCrypto/happy-dom timings are only a proxy.

Content and behaviour:

1. **Banner/warning:** "Benchmark page — run against a disposable database.
   It writes synthetic benchmark records into the current account's vault."
   No auto-run on load.
2. **Environment panel:** user agent, `navigator.hardwareConcurrency`,
   `screen.width × height`, whether a vault exists, whether a valid trusted
   device record exists.
3. **Controls:** profile select (`smoke`, `year`, `heavy`, `extreme`), seed
   input (default `20261220`), buttons:
   - `#bench-seed-button` — "Seed synthetic records": unlocks the DEK from
     the existing trusted-device record (via `api.vault.get()` +
     `crypto.unwrapTrustedDek` using `localStorage['buujai.trustedDevice.v1']`;
     if unavailable, shows "Sign in on the main app at / with 'Keep me
     unlocked on this device' first" and disables seeding/benchmarking),
     generates the dataset with the shared generator, and writes records via
     `encrypted-store.saveRecords` in chunks with progress text. Seeding time
     is shown separately and excluded from results.
   - `#bench-run-button` — runs the browser-side scenario subset on the
     current store/dataset: `crypto.deriveKek` is **not** run (would need
     password); it runs `crypto.encrypt.record` / `crypto.decrypt.record` /
     `crypto.sha256` (500-op batches), `store.load.total` (via
     `store.clear()` + `store.load(dekKey)` with phase breakdown from
     `getLastLoadStats()`), `store.save.transaction`, `store.getAll.transactions`,
     `ui.ready.*` / `ui.action.*` (the store + util sequences **plus the real
     Lazy-compiled Handlebars template render and DOM insertion** into an
     off-screen detached container, so the full post-decrypt "user can use
     the app" delay is measured in the real browser against the 100 ms / p95
     150 ms ceiling — this closes the gap the Bun `ui.*` scenarios cannot:
     template compile/render + DOM mount), `domain.transactions.list`,
     `domain.reports.yearly`, `domain.reports.monthly`,
     `domain.tagRules.applyRules`, `domain.redaction.scrub`, and
     `crypto.packed.load` for the packed
     prototype, using the shared scenarios' logic where feasible. Reports
     end-to-end load wall time as measured in the page (`performance.now()`).
     Each `ui.*` sample is one full sequence from cached store to detached DOM
     ready; samples are timed one after another and the DOM container is
     cleared between samples.
   - `#bench-download-button` — downloads `bench-browser-<profile>-<runid>.json`
     with the report schema (`env` includes `userAgent`, `hardwareConcurrency`,
     `repetitions: 1`, `profile`, `seed`, `gate: false`; no ciphertext, keys,
     secrets or payload text).
4. **Results table:** scenario, unit, median, p95, budget, verdict; the page
   uses `bench/budgets.js` (budgetScale 1) for verdicts; blocking-concern
   notes as in the Bun report.
5. **Safety:** never displays or downloads the DEK, Secret Key, trusted-device
   record, ciphertext or generated plaintext; `bench.html`/`bench/*` are not
   referenced by `index.html`, `main.js`, `router.js` or templates. On
   `#bench-seed-button`/`#bench-run-button` network traffic goes only through
   the `api` module / `encrypted-store` (single API surface rule).

## Edge cases

- **Slow/loaded machine or CI:** use `--budget-scale` (recorded in `env`);
  never edit the budget table to make a run pass.
- **Memory pressure on `extreme`:** seeding 100 000 encrypted records
  allocates large arrays; the harness must not retain datasets across
  profiles (release references, `Bun.gc(true)` where measurable) and should
  run one profile at a time (`--profile=extreme`). If a machine cannot
  complete `extreme`, the runner may exit 1 with a clear `OOM` error while
  `year`/`heavy` results still get written when run separately.
- **Seeding failures / crypto unavailable:** harness fails fast with a clear
  message; no partial benchmark numbers.
- **Mutating scenario failure mid-way:** `finally` cleanup deletes created
  ids and restores edited records; the report records
  `datasetRestored: false` and the run exits 1.
- **Generator drift:** profiles/seeds are fixed in versioned modules;
  changing shape/counts is a spec change (update budgets/tests accordingly
  and note it in `AGENTS.md`/spec changelog).
- **Determinism vs real crypto randomness:** payloads/ids are deterministic;
  IVs are random (ciphertext/size vary only by base64 padding, which is
  fixed-length per payload size) — storage ratios are stable within < 1 %.
- **`--only` with scenarios that need a profile:** a scenario not applicable
  to the chosen profile (e.g. `store.applyBatch.5000puts` on `smoke`) is
  skipped with a note, not an error; an unknown id is exit 2.
- **Report artifacts:** JSON/Markdown contain no plaintext markers, no
  ciphertext and no Secret Key/DEK; a harness test scans them.
- **`bun test` isolation:** `*.bench.js` files are not collected by
  `bun test`; the shared `bench/*` modules are only loaded in tests that
  import them through the AMD loader; app bundle (`index.html`) never loads
  them.

## Acceptance criteria

Verification tiers: `[unit]` (`bun test`), `[api]` (route handler tests),
`[browser]` (happy-dom suite), `[browser-manual]` (human checklist), and the
new **`[bench]`** tier (`bun run bench` automated benchmark assertions; see
`AGENTS.md` §Verification tiers).

### Shared bench modules `[unit]` — `tests/benchData.test.js`

- [ ] `[unit]` Given `bench/profiles.js`, then the `smoke`, `year`, `heavy`
      and `extreme` profiles expose exactly the counts in §Scale profiles;
      `scalingProfile(N)` matches the formulas for N = 1 000, 2 000, 5 000,
      10 000, 25 000, 50 000, 100 000 (including caps); invalid profile names
      throw a clear error.
- [ ] `[unit]` Given the same profile and seed, `buildDataset` run twice yields
      identical ids per kind, deeply equal payloads and identical
      `JSON.stringify(records)`; a different seed yields different ids and
      titles; `smoke` and `year` counts match the profile table exactly.
- [ ] `[unit]` Given the `smoke` and `year` datasets, then every payload
      passes `records.validateRecord`, `records.validateAll` passes over the
      whole set, all ids are unique 32-hex, tag names are unique
      case-insensitively, every `tagId`/`importBatchId`/assignment reference
      exists, tag-rule priorities are valid integers in `[-10000, 10000]`,
      unique and strictly increasing with rule index (equal to `(index+1)*100`
      for smoke/year; the spaced formula for `n > 100`), redaction
      positions are unique `0..n-1`, titles are 1–512 chars, dates are valid
      ISO dates inside the profile's year range, amounts are safe integers
      and fingerprints are 64 lowercase hex. The heavy/extreme/scaling
      datasets also pass a sampled `records.validateRecord` and the same
      priority/ordering invariant checks.
- [ ] `[unit]` Given a generated dataset, then `summaryOf` counts and
      plaintext JSON byte totals per kind equal a direct recomputation from
      the records; the shape checks hold (expenses are the majority of
      transactions, income exists, each transaction has ≤ 3 tag assignments,
      average title length is 15–80 chars, every kind's average payload size
      is > 0).
- [ ] `[unit]` Given sample arrays, `stats.summarize` returns
      `{n, min, median, p95, max, mean}` with median/p95 exactly per the
      nearest-rank definition (e.g. `[1,2,3,4,5]` → median 3, p95 5; single
      sample; even-length median = mean of the two middle values; empty
      array throws) and `round()`/`formatMs()` produce stable strings.
- [ ] `[unit]` Given `bench/budgets.js`, then every scenario id registered in
      `tests/bench/lib/scenarios.js` has a budget or explicit `INFO` entry;
      `evaluate` returns `PASS` iff `value <= budget * budgetScale`, `FAIL`
      otherwise, `INFO` for un-budgeted/smoke profiles; ratios and scaling
      ratio gates ignore `budgetScale`; `budgetScale <= 0` throws; anchor
      values match §Thresholds (e.g. `store.load.total` year 1500, heavy 7500,
      extreme 30000; `api.records.list.page1000` 100 for all).

### Store timing hooks `[unit]` — `tests/benchHarness.test.js`

- [ ] `[unit]` Given a fresh/cleared store, then `getLastLoadStats()` and
      `getLastWriteStats()` return `null`; after `initEmpty` still `null`.
- [ ] `[unit]` Given a `smoke` DB + fixture vault, after `store.load(dekKey)`
      the load stats contain non-negative numbers for `totalMs`, `fetchMs`,
      `decryptMs`, `validateRecordMs`, `crossValidateMs`, `hydrateMs`,
      `upgradePersistMs`, `recordCount` equal to the loaded record count,
      `pageCount === ceil(recordCount / 1000)` (≥ 1), and `upgradePersistMs
      === 0` for v1 records; the load result and cached records are unchanged
      by timing.
- [ ] `[unit]` Given a loaded store, then `save('tag', …)` sets write stats
      with `putCount: 1`, `deleteCount: 0`, `recordCount` equal to the cache
      size after the write, and non-negative `validateMs`/`encryptMs`/
      `persistMs`/`totalMs`; `applyBatch` sets `putCount`/`deleteCount`
      matching its inputs and `recordCount` equal to the resulting cache size;
      `remove`/`removeMany` set delete counts; a failed validation rejects
      with the same error as before and does not throw a timing error; `clear`
      resets both stats to `null`.
- [ ] `[unit]` Given the existing `records`/`encrypted-store` tests, then they
      still pass unchanged (timing hooks do not alter validation errors,
      rollbacks, returned values or cache contents).

### Bench modules & invariants `[bench]` / `[unit]`

- [ ] `[unit]` Given the app sources (`index.html`, `templates/**/*.hbs`,
      `main.js`, `router.js`, `views/*.js`), then no file references
      `bench.html`, `bench/` or `bench-page`; `src/client/bench.html` exists,
      links `/vendor/bootstrap.min.css` and `/css/app.css` and loads
      `js/bench/page` via RequireJS; `src/client/js/bench/page.js` exists.
- [ ] `[bench]` Given `bun run bench -- --list`, then stdout lists the
      profiles (`smoke`, `year`, `heavy`, `extreme`, `scaling`) and all
      scenario ids, and the process exits 0.
- [ ] `[bench]` Given `--profile=smoke --repetitions=1 --out=<tmp dir>`, then
      the runner exits 0 in under 30 s, writes `<tmp dir>/smoke-<runid>.json` +
      `.md` and `latest.json`/`latest.md`; with no `--out` the default
      directory is `<project>/tmp/bench-results/` (created if missing) and no
      artifact is written to the repo root; the JSON contains `env` (bun
      version, platform, cpu model/count, memory, seed, profile, budgetScale,
      gate), `counts` matching the smoke profile, and a `scenarios[]` entry
      for every smoke-applicable scenario with `{id, layer, metric, unit,
      samples, min, median, p95, max, budget, verdict, details}`; no entry is
      missing its layer or unit.
- [ ] `[bench]` Given the smoke run artifacts, then neither the JSON nor the
      Markdown contains any generated plaintext title, tag name, rule
      pattern, the fixture Secret Key, any DEK string, or any ciphertext
      string; the JSON `invariants` includes `invariant.zeroKnowledge` with
      verdict `PASS`, and the harness scanning check confirms every captured
      request body and DB row lacked the seeded plaintext markers and the
      Secret Key never appeared in a request.
- [ ] `[bench]` Given `--profile=year --only=crypto.encrypt.record,api.records.batch.200puts`,
      then only those two scenarios appear in the report; an unknown `--only`
      id exits with code 2 and an error naming valid ids; an unknown
      `--profile` or non-positive `--budget-scale` exits 2.
- [ ] `[bench]` Given a gated scenario and `--budget-scale=0.000001`, then
      the runner exits 1 and the report marks gated scenarios `FAIL` while
      consistently computing `verdict` from `median <= budget * scale`;
      adding `--no-gate` exits 0 and still prints the `FAIL` verdicts.
- [ ] `[bench]` Given `--profile=year`, then the report contains every
      scenario in §Benchmark scenarios marked as applicable to `year`
      (`crypto.*` incl. `crypto.packed.*`, `api.*`, `store.load.*`,
      `store.getAll.transactions`, `ui.*`, `store.save.*`,
      `store.remove.transaction`, `store.applyBatch.{200puts,5000puts}`,
      `import.commit.500rows`, `domain.*`, `storage.*`), with
      `store.load.total` details carrying non-negative `fetchMs`/`decryptMs`/
      `validateRecordMs`/`crossValidateMs`/`hydrateMs` phases and
      `recordCount`/`pageCount` matching the seeded set, `storage.expansion`
      details carrying per-kind + weighted ratios, and `api.records.fullLoad.pages`
      carrying `pageCount`/response chars.
- [ ] `[bench]` Given `--profile=year` and `--profile=heavy`, then every
      `ui.ready.*` and `ui.action.*` scenario is present with `layer: "ui"`,
      `details.steps` naming the store/util calls executed, a `median` and
      `p95`, budget `100`, verdict computed from `median <= budget *
      budgetScale` (so a `ui.*` median > 100 ms is `FAIL` with exit 1 unless
      `--no-gate`), and every `ui.*` with `p95 > 150` carries
      `flags: ["jank"]`; the 100 ms reference appears in the Markdown
      blocking-concern list for any breach. The `ui.*` call sequences match
      the view data paths named in §UI readiness & read interactions (a
      source check in the harness/unit test asserts the scenario step list is
      declared).
- [ ] `[bench]` Given `--profile=scaling --out=<tmp>`, then the report has
      one entry per N in `[1000, 2000, 5000, 10000, 25000, 50000, 100000]`
      with counts matching `scalingProfile(N)` and scenarios
      `scaling.load.total`, `scaling.save.transaction`,
      `scaling.getAll.transactions`, `scaling.api.list.page1000`,
      `scaling.domain.reports.yearly`, `scaling.ui.readyReports`,
      `scaling.ui.readyTransactions`, `scaling.ui.actionSearch`,
      `scaling.memory`, plus the `scaling` section with per-step ratios and
      gate verdicts for `scaling.gate.apiPage`
      (`t(100000) ≤ 2 × t(1000)`), `scaling.gate.singleSave`
      (`t(100000) ≤ 300 ms` and `≤ 3 × t(2000)`), and
      `scaling.gate.uiReady` (`t(25000) ≤ 100 ms` for both
      `ui.ready.transactions` and `ui.action.transactions.search`), and the
      100 000 `load.total` ceiling check (`≤ 30 000 ms`); ratio gates are not
      affected by `--budget-scale`.
- [ ] `[bench]` Given the developer hand-off for this spec, then it reports
      the measured results tables for `--profile=year` and
      `--profile=heavy` (and `--profile=extreme` and/or `--profile=scaling`
      where the machine completed them) with PASS/FAIL/INFO for every
      gated scenario, the `store.load` phase breakdown, the
      `ui.*` medians/p95s per view and interaction against the 100 ms /
      150 ms ceiling, and the `crypto.packed.load` speedup; no scenario is
      skipped and no budget constant is changed to force a PASS. Baseline
      FAILs are findings, not implementation failures.

### Browser bench page `[browser-manual]`

- [ ] `[browser-manual]` Human checklist (run against a disposable database
      under the project `tmp/` directory, e.g.
      `mkdir -p tmp && DB_PATH=tmp/buujai-bench.sqlite bun run dev`):
      1. Sign in on `/` with "Keep me unlocked on this device"; open
         `/bench.html`: the warning banner and environment panel are visible,
         `#bench-seed-button` / `#bench-run-button` / `#bench-download-button`
         exist and nothing runs automatically.
      2. Seed the `year` profile: progress is shown, no error, seeder time is
         separate from results; reload `/` and confirm the app still unlocks
         and the synthetic data appears (disposable DB only).
      3. Run benchmarks: the results table lists crypto, store load (with
         phase breakdown), save, getAll, the `ui.*` post-decrypt readiness /
         read-interaction rows (with median and p95 against 100 ms / 150 ms),
         list, reports, tag diff, redaction scrub and packed prototype rows
         with verdicts; no plaintext/dek/ciphertext appears on the page or in
         the downloaded JSON.
      4. Repeat in Chrome and Firefox for `year` and (if the machine handles
         it) `heavy`; report the real-browser numbers alongside the Bun
         baseline in the hand-off notes, explicitly stating whether every
         `ui.*` median is ≤ 100 ms and p95 ≤ 150 ms (the perceived-lag
         requirement) on both browsers.
      5. With "Forget this device" (no trusted-device record) the page shows
         the sign-in instruction and does not seed or benchmark.

## Task breakdown

1. **Shared bench modules & unit tests.**
   - Add `src/client/js/bench/profiles.js`, `bench/data.js`, `bench/stats.js`,
     `bench/budgets.js` (AMD, pure JS, JSDoc).
   - Add `tests/benchData.test.js` covering determinism, profile counts,
     scaling formulas, dataset validity (smoke + year via AMD loader and the
     real `util/records`), `summaryOf`, `summarize`, and budget evaluation.
2. **Store timing hooks.**
   - Add `getLastLoadStats()` / `getLastWriteStats()` to
     `src/client/js/components/encrypted-store.js` with the phase fields above
     (timing only; reset on `initEmpty`/`clear`; no behaviour change).
   - Add `tests/benchHarness.test.js` stats-hook tests.
3. **Bun harness + scenarios + runner.**
   - Add `tests/bench/lib/{harness,seeding,scenarios,report}.js` and
     `tests/bench/run.bench.js`: CLI parsing, in-memory DB + `seedAuth` +
     fixture vault + fetch shim + AMD loader, deterministic seeding with
     cleanup, all scenarios in §Benchmark scenarios (including the `ui.*`
     post-decrypt sequences with the 100 ms gate, p95 `jank` flag and their
     scaling entries/gate), budgets verdicts, scaling profile, packed
     prototype, JSON/MD artifacts, exit codes, environment metadata, ratio
     gates, zero-knowledge invariant check.
   - Add `"bench": "bun tests/bench/run.bench.js"` to `package.json` and
     `tmp/` to `.gitignore` (the project-local ephemeral-artifacts directory;
     default benchmark output is `tmp/bench-results/`). Do not add a
     repo-root `bench-results/` directory.
   - Extend `tests/benchHarness.test.js` (or add a small bench-smoke test) to
     verify the runner smoke path and artifact shape without a long run.
4. **Browser bench page.**
   - Add `src/client/bench.html`, `src/client/css/bench.css`,
     `src/client/js/bench/page.js` per §Browser bench page (warn banner,
     trusted-device unlock, seeding via `encrypted-store`, browser scenarios
     including `ui.*` with real template render + DOM mount against the
     100 ms / 150 ms ceiling, results table, JSON download, no app-shell
     linkage).
   - Add the source-reference unit test (no app file references bench).
5. **Baseline run & hand-off.**
   - Run `bun test`, then `bun run bench -- --profile=year`,
     `--profile=heavy`, `--profile=extreme` (if feasible) and
     `--profile=scaling`; include the results tables (including every `ui.*`
     view/action median and p95 against 100 ms / 150 ms), phase breakdowns,
     verdicts, packed-prototype speedup and any FAILs in the completion notes.
     Do not edit budgets to force PASS.
   - Report the `[browser-manual]` checklist results if the user runs the
     page (optional in the first pass).

## Open questions

- **Budgets are first-pass targets.** After the baseline we will either keep
  them or tighten them in a follow-up; the user's "aim high" profiles
  (`heavy`/`extreme`) may reveal that `extreme` needs a different shape
  (likely V4 packed chunks or a faster client load path). No decision needed
  now.
- **V2 metadata leak (kind per record) and V4 chunked record format** both
  touch `010`'s threat model / payload version. If the baseline points there,
  the architect will open a follow-up spec with the user's approval before any
  implementation.
- **Real-browser hardware coverage:** the manual page should be run on the
  user's actual machines; if we later want CI-tracked browser numbers, a
  real-browser runner is a separate decision (new tooling, outside current
  constraints).
