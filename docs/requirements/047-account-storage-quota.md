# 047 — Account storage quota usage and per-account limits

> Status: ready
> Owner: javascript-architect
> Depends on: `010-zero-knowledge-encryption.md`, `017-account-settings-theme-and-session-security.md`,
> `019-fly-io-deployment.md`, `021-security-hardening.md`, `028-multi-account.md`,
> `029-remembered-device-and-operator-cli.md`, `036-mobile-and-small-screens.md`,
> `043-data-export-import.md`, `046-settings-sections.md`, `docs/style-guide.md`, `AGENTS.md`.
> Revises (read `047` as authoritative where it differs):
> - `021` — the encrypted-record quota stays at `MAX_TOTAL_RECORDS = 250000`
>   and `MAX_TOTAL_CIPHERTEXT_CHARS = 268435456` as the global default and hard
>   ceiling. Accounts may receive a lower per-account override. Quota checks
>   use the effective per-account limits, and writes that are already over a
>   limit may still shrink usage.
> - `028` / `029` — the operator CLI gains a `quota` command. No HTTP admin
>   route is added.
> - `046` — the Account section card order gains `#storage-card` between
>   `#appearance-card` and `#data-card`:
>   `#account-details-card`, `#account-settings-card`, `#appearance-card`,
>   `#storage-card`, `#data-card`, `#danger-zone-card`.
> - `AGENTS.md` — API surface adds `api.records.quota()`; Settings card order,
>   quota model and CLI commands are updated.
> Decisions confirmed with the user:
> - The Storage card lives in the **Account** section between Appearance and
>   Backup, titled `Storage`.
> - It shows **both** encrypted size used/limit and record count used/limit,
>   each with a progress bar. Data comes from `GET /api/records/quota`.
> - Bar/tone thresholds: warning at `>= 80%`, danger at `>= 95%` for each
>   metric.
> - Per-account quotas are **customizable lower than the global maximum** by
>   the operator (public-service host capacity is shared). The global values
>   are the default and hard ceiling; accounts cannot exceed them.

## Summary & motivation

Buujai enforces an encrypted-storage quota per account: at most 250 000
encrypted records and 268 435 456 ciphertext characters (256 MiB). The
service runs on a shared host volume, so accounts on the public instance may
need smaller limits than the global maximum. Users also currently have no way
to see how much of their quota they have used until a write fails with
`413 STORAGE_QUOTA_EXCEEDED`.

This spec adds:

1. a read-only `GET /api/records/quota` endpoint (owner-scoped) returning usage
   and effective limits,
2. optional lower per-account limits set by the operator through the existing
   `accounts` CLI,
3. a Settings Account **Storage** card showing encrypted size and record count
   used against the effective limits.

No plaintext, vault data, new runtime dependency or record-format change is
involved.

## Goals

- Report the calling account's current encrypted storage usage and effective
  limits without exposing any plaintext or other account's data.
- Allow the operator to lower either limit for a specific account; leave all
  other accounts on the global defaults.
- Keep the global constants as hard ceilings: an account override can never
  raise a limit above the global (or handler/test) default.
- Let an account that is over a lowered limit recover by deleting data:
  writes that do not increase usage are allowed, writes that increase usage
  past a limit fail with the existing `413 STORAGE_QUOTA_EXCEEDED`.
- Show a clear, accessible Storage card in Settings with both metrics,
  warning tones at 80% and 95%, loading/error/retry states and no layout
  overflow at phone/narrow/compact/desktop widths.
- Keep Settings section navigation, existing card contents and all existing
  DOM ids/behaviour unchanged except for inserting the new card.

## Non-goals

- No self-service quota editing, no admin web UI and no HTTP admin endpoint.
- No new billing, plan, payment or per-account price feature.
- No server-side storage cleanup, auto-deletion or compression.
- No account-wide total host-volume usage display; the card shows only this
  account's quota usage.
- No per-record-kind byte breakdown; the server stores opaque records and
  reports only totals.
- No changes to record payload format, vault envelope, encryption, API error
  shapes, export/import files or session authentication.
- No new runtime dependency.

## User stories & flows

- As an account holder, I want to open Settings → Account and see how much
  encrypted storage and how many records my account uses, and how close I am
  to the limits.
- As an account holder nearing a limit, I want a visual warning before writes
  start failing.
- As an operator of a public instance, I want to cap one account lower than
  the global maximum without touching any other account or exposing an admin
  web surface.

**Flow — view storage usage:**
1. Sign in and open **Settings** (`#/settings`, Account section default).
2. Settings mounts and requests `api.sessions.list()`, `api.passkeys.list()`,
   `session.refresh()` and `api.records.quota()`.
3. `#storage-card` appears between `#appearance-card` and `#data-card` with
   **Storage**, an **Encrypted storage** progress row and a **Records**
   progress row.
4. Each row shows the used and limit values with a percentage, and a progress
   bar clamped to 0–100% width. Bars use the normal accent below 80%, warning
   at 80–94.99%, and danger at 95% and above.
5. Switching to Security and back (`046`) does not refetch quotas or remount.

**Flow — quota endpoint fails:**
1. `api.records.quota()` rejects while sessions/passkeys still succeed.
2. `#storage-card` shows `#storage-error` (`Could not load storage usage`)
   and `#storage-retry`.
3. Clicking `#storage-retry` retries only the quota request and updates the
   card without reloading the rest of Settings.

**Flow — operator lowers an account limit:**
1. Operator runs
   `bun run accounts -- quota alice@example.com --records 50000 --size-mb 64`.
2. Account row receives `quota_max_records = 50000` and
   `quota_max_ciphertext_chars = 67108864`.
3. Alice's `GET /api/records/quota` returns those lower limits; Settings shows
   them.
4. New writes that would exceed either effective limit fail with
   `413 STORAGE_QUOTA_EXCEEDED`; existing data is not deleted.
5. Alice can still delete records (or shrink records) to get back under the
   limit.

## Domain model

### Account quota override

Add the next append-only migration in `src/server/db/migrations.js` (after the
current latest `9 — multi-account`; if `030`'s migration `10 — trusted-devices`
lands first, use `11`) named `account-quota`. It adds nullable integer columns
to `users`:

| Entity | Field | Type | Required | Notes |
| ------ | ----- | ---- | -------- | ----- |
| `users` | `quota_max_records` | INTEGER NULL | no | Lower account record limit; `NULL` means use the global effective default. Must be a positive safe integer `<=` the global cap. |
| `users` | `quota_max_ciphertext_chars` | INTEGER NULL | no | Lower account ciphertext-character limit; `NULL` means use the global effective default. Must be a positive safe integer `<=` the global cap. |

The migration is additive and leaves all existing accounts at `NULL` (no
behaviour change). Values are validated at the CLI/service boundary; never
trust raw values.

### Effective limits

- Global defaults/ceilings: `MAX_TOTAL_RECORDS = 250000` and
  `MAX_TOTAL_CIPHERTEXT_CHARS = 268435456` (unchanged names; currently exported
  from `src/server/routes/records.js`, re-exported there if moved to a quota
  service).
- Handler option `recordQuota` (`createFetchHandler(db, options)`) overrides
  the global default for tests/bench and remains an effective cap, not a floor.
- For one account:
  ```
  globalRecords = finite(recordQuota.maxRecords) ? recordQuota.maxRecords : MAX_TOTAL_RECORDS
  globalChars   = finite(recordQuota.maxCiphertextChars) ? recordQuota.maxCiphertextChars : MAX_TOTAL_CIPHERTEXT_CHARS
  accountRecords = users.quota_max_records (if positive integer, else null)
  accountChars   = users.quota_max_ciphertext_chars (if positive integer, else null)
  effectiveRecords = accountRecords === null ? globalRecords : min(accountRecords, globalRecords)
  effectiveChars   = accountChars === null ? globalChars : min(accountChars, globalChars)
  ```
- `used` is computed from the caller's rows only:
  `COUNT(*)` records and `COALESCE(SUM(LENGTH(ciphertext)), 0)` ciphertext
  characters from `encrypted_records WHERE user_id = ?` (same query as today's
  `currentTotals`). Ciphertext is ASCII base64, so character count is the
  stored byte size for that column; display labels it as encrypted storage.
- Create `src/server/services/quota.js` for the shared logic (constants,
  effective-limit resolution, usage query, override read/write/clear, accepted
  service functions used by routes and CLI). Re-export the two existing
  constants from `src/server/routes/records.js` so existing imports/tests keep
  working.

## API contract

### `GET /api/records/quota`

- **Frontend call:** `api.records.quota()` (no payload).
- **Route registration:** add `GET /api/records/quota` **before**
  `GET /api/records/:id` in `ROUTES`; the static path must win.
- **Auth:** session-gated like all record routes; owner comes only from
  `ctx.user.id`. Unauthenticated → `401 UNAUTHENTICATED`; suspended → existing
  `403 ACCOUNT_SUSPENDED`; `Cache-Control: no-store` from the API layer.
- **Request:** no body.
- **Response 200:**
  ```json
  {
    "data": {
      "used": { "records": 12, "ciphertextChars": 12345 },
      "limits": { "records": 250000, "ciphertextChars": 268435456 }
    }
  }
  ```
  - `used.records` and `used.ciphertextChars` are non-negative integers for
    the caller's account only.
  - `limits.records` and `limits.ciphertextChars` are the effective per-account
    limits (global/handler default capped by any lower account override).
- **Errors:** `401` unauthenticated, `403` suspended account, `500` generic
  internal error. No request validation errors exist (GET with no payload).
- **Frontend `api.js` addition:**
  ```js
  // inside records
  quota: function () {
    return request('GET', '/api/records/quota');
  },
  ```

### Quota enforcement (existing routes, updated semantics)

`PUT /api/records/:id` and `POST /api/records/batch` keep the existing request
shapes, error code and message:
`413 { "error": { "code": "STORAGE_QUOTA_EXCEEDED", "message": "Encrypted storage quota exceeded." } }`.
They now check against the caller's **effective** limits.

- If the resulting totals are within both effective limits, the write is
  allowed (existing behaviour).
- If either resulting total exceeds its effective limit **and** either
  resulting total is greater than the current total (records or chars), reject
  the whole transaction/batch atomically with `413 STORAGE_QUOTA_EXCEEDED`.
- If the account is already over a limit (for example after an operator lowers
  a limit below current usage), a delete-only batch or a shrinking update that
  does not increase either total is **allowed** so the user can recover. A
  new put or an update that grows usage while still over the limit is rejected.
- Overwrites of existing records and batch put/delete net counting keep the
  existing semantics; batch atomicity stays unchanged (rejected batch applies
  no puts or deletes).

### Operator CLI (`src/server/cli/accounts.js`)

Add `quota` to `USAGE` and `parseCli`/`execute`:

```
quota (<email> | --email <email>) [--records N] [--size-mb N] [--clear] [--json]
```

- Resolves the email exactly like the other commands (positional or
  `--email`, normalized; mismatch/invalid → existing usage error, exit 2).
- `--records N`: integer `1..250000`; sets `users.quota_max_records = N`.
  Out of range/non-integer → exit 2 message
  `--records must be an integer between 1 and 250000`.
- `--size-mb N`: integer `1..256`; sets
  `users.quota_max_ciphertext_chars = N * 1048576`. Out of range/non-integer
  → exit 2 message
  `--size-mb must be an integer between 1 and 256`.
- `--clear`: sets both override columns to `NULL`. Cannot be combined with
  `--records` or `--size-mb` (exit 2:
  `--clear cannot be combined with --records or --size-mb`).
- `--json`: allowed only when no mutation option is given (exit 2:
  `--json cannot be combined with --records, --size-mb or --clear`).
- Setting only one option leaves the other override unchanged. No options (and
  no `--clear`) prints current usage and effective limits without mutating.
- Unknown account → exit 1 error `Account not found for <email>`. The command
  never sends or prints plaintext user data; only email, counts, limits.
- Output (plain text):
  - show, no `--json`:
    ```
    Email: <email>
    Records: <used> / <effectiveRecords> (default <defaultRecords>)
    Ciphertext chars: <usedChars> / <effectiveChars> (default <defaultChars>)
    ```
  - set:
    `Quota updated for <email>: records=<effectiveRecords>, ciphertextChars=<effectiveChars>`
  - clear:
    `Quota reset to defaults for <email>: records=<defaultRecords>, ciphertextChars=<defaultChars>`
  - `--json` show:
    ```json
    {
      "email": "alice@example.com",
      "used": { "records": 12, "ciphertextChars": 12345 },
      "limits": { "records": 50000, "ciphertextChars": 67108864 },
      "defaults": { "records": 250000, "ciphertextChars": 268435456 },
      "overrides": { "records": 50000, "ciphertextChars": 67108864 }
    }
    ```
    (`overrides` values are `null` when unset.)
- CLI opens the DB from `BUUJAI_DB` exactly as today; tests call exported
  service/CLI operations against in-memory SQLite and never the real DB.

## UI spec

### Template (`templates/settings.hbs`)

Insert one card in `#settings-section-account` between `#appearance-card` and
`#data-card`; Account card order becomes exactly:
`#account-details-card`, `#account-settings-card`, `#appearance-card`,
`#storage-card`, `#data-card`, `#danger-zone-card`.

```
<section class="app-card" id="storage-card">
  <div class="app-card-head">
    <h2 class="app-card-title">Storage</h2>
  </div>
  {{#if storage.loading}}
    <div id="storage-loading" class="text-center py-3">
      <span class="spinner-border spinner-border-sm" role="status" aria-label="Loading storage usage"></span>
    </div>
  {{else}}
    {{#if storage.error}}
      <div id="storage-error" role="alert">
        <div class="alert alert-danger py-2 mb-2">{{storage.error}}</div>
        <button type="button" class="btn btn-sm btn-outline-secondary" id="storage-retry">Retry</button>
      </div>
    {{else}}
      <div id="storage-usage">
        <div class="app-storage-metric" id="storage-size-metric">
          <div class="d-flex justify-content-between align-items-baseline">
            <span class="app-storage-label">Encrypted storage</span>
            <span class="app-storage-value" id="storage-size-value">{{storage.size.valueText}}</span>
          </div>
          <div class="progress app-storage-progress" id="storage-size-progress" role="progressbar"
               aria-label="Encrypted storage" aria-valuemin="0" aria-valuemax="100"
               aria-valuenow="{{storage.size.clampedPercent}}" aria-valuetext="{{storage.size.valueText}}">
            <div class="progress-bar app-storage-bar {{storage.size.toneClass}}" id="storage-size-bar"
                 style="width: {{storage.size.clampedPercent}}%"></div>
          </div>
        </div>
        <div class="app-storage-metric" id="storage-records-metric">
          <div class="d-flex justify-content-between align-items-baseline">
            <span class="app-storage-label">Records</span>
            <span class="app-storage-value" id="storage-records-value">{{storage.records.valueText}}</span>
          </div>
          <div class="progress app-storage-progress" id="storage-records-progress" role="progressbar"
               aria-label="Records" aria-valuemin="0" aria-valuemax="100"
               aria-valuenow="{{storage.records.clampedPercent}}" aria-valuetext="{{storage.records.valueText}}">
            <div class="progress-bar app-storage-bar {{storage.records.toneClass}}" id="storage-records-bar"
                 style="width: {{storage.records.clampedPercent}}%"></div>
          </div>
        </div>
      </div>
    {{/if}}
  {{/if}}
</section>
```

- No extra description copy or buttons beyond Retry on error.
- Large numbers use thousands separators (`format.formatCount`); size uses
  `format.formatStorageBytes`.

### Formatting (`util/format.js`)

Add two pure helpers:

- `formatCount(value)`: truncates finite number or 0, renders decimal with
  comma thousands separators (e.g. `0`, `1,234`, `250,000`).
- `formatStorageBytes(bytes)`: binary units (1024), integer bytes below
  1024 (`0 B`, `1023 B`), otherwise `KB`/`MB`/`GB`/`TB` with one decimal place
  rounded via `Math.round(x * 10) / 10` and trailing `.0` removed:
  `1024 -> 1 KB`, `1536 -> 1.5 KB`, `1048576 -> 1 MB`,
  `1572864 -> 1.5 MB`, `268435456 -> 256 MB`. Non-finite/negative input
  clamps to `0 B`.

### Client state and rendering (`views/settings.js`)

- Add Settings state fields:
  `quotaLoading: false`, `quota: null`, `quotaError: null`.
- On mount `load()` requests `api.records.quota()` alongside the existing
  `api.sessions.list()`, `api.passkeys.list()` and `session.refresh()`. Capture
  quota rejection separately so a quota failure shows the card error without
  failing sessions/passkeys:
  - quota success: `state.quota = { used, limits }`, `quotaError = null`.
  - quota failure: `state.quotaError = 'Could not load storage usage'`.
  - Existing top-level load failure behaviour (`#settings-alert` +
    `#settings-retry`) is unchanged for sessions/passkeys/session failures.
- Build the template model from `state.quota`:
  - `sizeUsed = formatStorageBytes(used.ciphertextChars)`,
    `sizeLimit = formatStorageBytes(limits.ciphertextChars)`.
  - `sizePercent = Math.round(used.ciphertextChars / limits.ciphertextChars * 100)`
    (guard non-positive limit → `0`); `valueText = sizeUsed + ' of ' + sizeLimit + ' used (' + sizePercent + '%)'`.
  - `recordsUsed = formatCount(used.records)`,
    `recordsLimit = formatCount(limits.records)`, same percent/value format.
  - `clampedPercent = Math.max(0, Math.min(100, percent))` used for bar width
    and `aria-valuenow`; display text keeps the rounded percent (may exceed
    100% if an override was lowered below current usage).
  - `toneClass`: `app-storage-bar--danger` when `percent >= 95`,
    `app-storage-bar--warning` when `percent >= 80` and `< 95`, else empty.
- `#storage-retry` calls `loadQuota()` (only `api.records.quota()`), toggles
  loading, updates quota/error state and re-renders. It preserves existing
  open backup/export modals like `render()` does, does not refetch
  sessions/passkeys and does not switch sections.
- Card renders in the initial loading render as spinner, then updates with the
  loaded state. No quota fetch on section switch (`update(hash)` stays
  render-free).

### CSS (`src/client/css/app.css`)

Add token-based styles:

- `.app-storage-metric + .app-storage-metric { margin-top: 1rem; }`
- `.app-storage-label` uses soft ink; `.app-storage-value` uses ink with
  `font-variant-numeric: tabular-nums`; at `<= 575.98px` the metric header may
  wrap with a small gap so long values do not overflow.
- `.app-storage-progress` uses `--buu-surface-subtle` track and
  `--buu-control-height`? no: keep compact `height: 0.5rem` (Bootstrap
  `.progress` default is fine); use `--buu-border` / `--buu-radius-control`.
- `.app-storage-bar { background-color: var(--buu-accent); }`
- `.app-storage-bar--warning { background-color: var(--buu-warning); }`
- `.app-storage-bar--danger { background-color: var(--buu-danger); }`
- Works in both light/dark because it uses tokens only.

No new Bootstrap component or dependency.

## Edge cases

- **Zero usage:** `0 of 250,000 used (0%)`, `0 B of 256 MB used (0%)`, both
  bars width `0%`, normal tone.
- **Limits lowered below current usage:** read endpoint still reports usage
  and lower limits; percent may exceed 100%; displayed percent is not clamped,
  bar/`aria-valuenow` clamp to 100%, tone is danger; deletes/shrinking writes
  are allowed to recover; adding new data fails `413`.
- **Record count over limit but size under, or reverse:** each metric tone is
  independent; effective quota rejects a write if either effective limit is
  exceeded and usage would increase.
- **Account override above default:** validated as exit 2 in CLI; even if a
  database row were manually set higher, effective limit is `min(override,
  global/default)`.
- **Handler `recordQuota` test override:** applies as global default/ceiling;
  a lower account override still wins; a higher account override is capped by
  the handler value.
- **Owner isolation:** another account's records never appear in usage;
  overrides apply only to that account.
- **Large numbers / formatting:** `250,000` records, `256 MB`, values rounding
  to `x.0` drop the decimal; huge usage over 1024 GB continues in `TB`.
- **Quota fetch error:** Storage card shows error + retry; Settings remains
  usable.
- **Phone layout:** metric rows wrap, no horizontal page scroll, card remains
  in Account section.
- **No plaintext:** the quota endpoint returns no titles/tags/patterns and
  requires no new storage or logging.

## Acceptance criteria

- [ ] `[unit]` `format.formatCount(0) === '0'`, `formatCount(1234567) === '1,234,567'`, `formatStorageBytes` matches `0 B`, `1023 B`, `1 KB`, `1.5 KB`, `1 MB`, `1.5 MB`, `256 MB`, and clamps negative/non-finite to `0 B` (`tests/format.test.js`).
- [ ] `[unit]` Appending migration `account-quota` to a previous-version database adds nullable `users.quota_max_records` and `users.quota_max_ciphertext_chars`, keeping existing accounts and data unchanged; `LATEST_MIGRATION_VERSION` includes it (`tests/migrations.test.js`).
- [ ] `[unit]` Effective-limit resolution caps an override at the global/handler default, falls back to the default when the override is null, and resolves independently for records and chars (`tests/quota.test.js`).
- [ ] `[api]` Given an authenticated account with zero records, `GET /api/records/quota` returns `{ used: { records: 0, ciphertextChars: 0 }, limits: { records: 250000, ciphertextChars: 268435456 } }` (`tests/records.route.test.js` or `tests/quota.route.test.js`).
- [ ] `[api]` Given records stored for two accounts, `GET /api/records/quota` returns only the caller's count and character total, and `401 UNAUTHENTICATED` without a session.
- [ ] `[api]` Given a handler `recordQuota` override and a lower `users` override, `GET /api/records/quota` returns the lower effective limits; a higher `users` override is capped by the handler/global value.
- [ ] `[api]` Given an account with `quota_max_records = 2` (lower than default) and 2 records, a third `PUT`/batch put fails `413 STORAGE_QUOTA_EXCEEDED`, overwriting an existing record is allowed, and a batch that deletes and puts within the limit succeeds atomically (`tests/records.route.test.js`).
- [ ] `[api]` Given an account already over a lowered limit, a delete-only batch or shrink update succeeds, while a put/update that increases either total still fails `413 STORAGE_QUOTA_EXCEEDED`.
- [ ] `[api]` Batch quota rejection remains atomic: no puts or deletes from the rejected batch are applied.
- [ ] `[api]` `GET /api/records/quota` returns `Cache-Control: no-store` and works through the normal owner-scoped session gate.
- [ ] `[api]` CLI tests cover `quota` show, `--records`, `--size-mb`, `--clear`, `--json`, preserving the untouched override, validation bounds/errors (exit 2), unknown account (exit 1), and output lines (`tests/accountsCli.test.js`).
- [ ] `[browser]` Given quota data, Settings Account card order is `#account-details-card`, `#account-settings-card`, `#appearance-card`, `#storage-card`, `#data-card`, `#danger-zone-card`; other Settings sections/cards remain unchanged (`tests/browser/storage-quota.ui.test.js` and updated existing Settings card-order assertions).
- [ ] `[browser]` Given `api.records.quota()` returns `{ used: { records: 0, ciphertextChars: 0 }, limits: { records: 250000, ciphertextChars: 268435456 } }`, `#storage-size-value` and `#storage-records-value` read `0 B of 256 MB used (0%)` and `0 of 250,000 used (0%)`, both progress bars have `aria-valuenow="0"` and width `0%`, and no tone modifier class is present.
- [ ] `[browser]` Given usage at 80–94% for a metric, its progress bar carries `app-storage-bar--warning`; at 95% or more (including over-limit) it carries `app-storage-bar--danger` and `aria-valuenow`/width clamp to 100 while the text shows the rounded percent.
- [ ] `[browser]` Given `api.records.quota()` rejects, `#storage-card` shows `#storage-error` with `Could not load storage usage` and `#storage-retry`; clicking Retry re-requests only quota and replaces the error with metrics on success.
- [ ] `[browser]` The quota request is `GET /api/records/quota` through `api.records.quota()`; no localStorage, request body or DOM exposes plaintext records/tags, and no new API path is called directly.
- [ ] `[browser]` Switching Settings sections with `#/settings/security` and back keeps the already-loaded quota values and does not issue another quota request.
- [ ] `[browser]` At phone width (`createEnv({ width: 390 })`), `#storage-card` renders with both metrics, progress bars and Retry button without a horizontal page scroll (no element overflows the viewport).

## Task breakdown

1. **Backend quota service & migration:** create `src/server/services/quota.js` with constants/effective-limit/usage/override helpers; append migration `account-quota`; re-export existing constants from `routes/records.js`.
2. **Backend routes:** add `GET /api/records/quota` (before `/api/records/:id`); update `put`/`batch` quota checks to use effective limits and allow usage-nonincreasing writes while over; keep `413` shape/atomicity; add/extend route tests.
3. **Operator CLI:** add `quota` command parsing, validation, execution and USAGE lines; tests in `tests/accountsCli.test.js`.
4. **API client & format:** add `api.records.quota()`; add `format.formatCount` / `format.formatStorageBytes`; unit tests.
5. **Settings UI:** add `#storage-card` template/CSS/token styles; wire quota state, loading/error/retry, tone thresholds and value formatting in `views/settings.js`; update card-order assertions in existing browser tests.
6. **Browser tests:** add `tests/browser/storage-quota.ui.test.js` covering values, bars, tones, retry, no-refetch on section switch, phone layout and no plaintext.
7. **Docs/conventions:** update `AGENTS.md` (API surface, Settings card order, quota/CLI model) and `docs/style-guide.md` (Storage card pattern).

## Open questions

- None. Per-account lower limits, card placement/content/thresholds and both metrics were confirmed with the user.
