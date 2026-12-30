# 047 — Account storage quota usage and per-account limits

> Status: implemented
> Owner: javascript-architect
> Depends on: `010-zero-knowledge-encryption.md`, `017-account-settings-theme-and-session-security.md`,
> `019-fly-io-deployment.md`, `021-security-hardening.md`, `028-multi-account.md`,
> `029-remembered-device-and-operator-cli.md`, `036-mobile-and-small-screens.md`,
> `043-data-export-import.md`, `046-settings-sections.md`, `docs/style-guide.md`, `AGENTS.md`.
> Revises (read `047` as authoritative where it differs):
> - `021` — the encrypted-record ceiling stays at `MAX_TOTAL_RECORDS = 250000`
>   and `MAX_TOTAL_CIPHERTEXT_CHARS = 268435456` as the global hard ceiling.
>   New accounts default to `25000` records / `33554432` ciphertext chars
>   (32 MiB); existing accounts keep the legacy `250000` / `268435456` limits.
>   Accounts may receive a lower per-account override up to the ceiling. Quota
>   checks use the effective per-account limits, and writes that are already
>   over a limit may still shrink usage.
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
>   are the hard ceiling; accounts cannot exceed them.
> - New accounts receive a lower default quota of **25,000 records / 32 MiB**
>   (`DEFAULT_QUOTA_RECORDS = 25000`,
>   `DEFAULT_QUOTA_CIPHERTEXT_CHARS = 33554432`). The global ceiling stays
>   **250,000 records / 256 MiB**.
> - Existing accounts **keep their current 250,000 records / 256 MiB limits**
>   after this change; the migration records those as explicit account limits.
>   Lower defaults apply only to accounts created after the migration; the
>   operator can lower an existing account with the quota CLI.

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
2. lower default limits for newly created accounts (25,000 records / 32 MiB)
   while preserving existing accounts at the current 250,000 / 256 MiB limits,
3. optional lower per-account limits set by the operator through the existing
   `accounts` CLI,
4. a Settings Account **Storage** card showing encrypted size and record count
   used against the effective limits.

No plaintext, vault data, new runtime dependency or record-format change is
involved.

## Goals

- Report the calling account's current encrypted storage usage and effective
  limits without exposing any plaintext or other account's data.
- Give newly created accounts a safe default of 25,000 records / 32 MiB, while
  existing accounts keep their current 250,000 records / 256 MiB limits.
- Allow the operator to lower either limit for a specific account; leave all
  other accounts on their default (new default for new accounts, legacy max for
  existing accounts).
- Keep the global constants as hard ceilings: an account override can never
  raise a limit above the global (or handler/test) ceiling.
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

**Flow — new account gets the lower default:**
1. An operator invites a new user and the user joins through `#/join`.
2. The new user row is created with both quota columns `NULL`.
3. `GET /api/records/quota` for that user returns
   `limits: { records: 25000, ciphertextChars: 33554432 }`; Settings shows
   `0 of 25,000 used (0%)` and `0 B of 32 MB used (0%)`.
4. Writes past either default fail with `413 STORAGE_QUOTA_EXCEEDED` until the
   operator sets a higher override (up to the ceiling).

**Flow — existing accounts keep current limits:**
1. Migration `account-quota` adds the quota columns and sets
   `quota_max_records = 250000` and
   `quota_max_ciphertext_chars = 268435456` on every existing `users` row.
2. Existing accounts keep their previous effective limits exactly; their
   `GET /api/records/quota` still returns `250000` / `268435456`.
3. `bun run accounts -- quota <existing-email> --clear` resets that account to
   the new-account defaults (`25000` / `33554432`), not the legacy max.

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
current latest `9 — multi-account`) named `account-quota`; it is migration
`10`, and `049`'s trusted-device registry uses migration `11`. It adds nullable
integer columns to `users`:

| Entity | Field | Type | Required | Notes |
| ------ | ----- | ---- | -------- | ----- |
| `users` | `quota_max_records` | INTEGER NULL | no | Explicit account record limit; `NULL` means use the new-account default. Must be a positive safe integer `<=` the global ceiling. Migration `account-quota` sets this to `250000` for every existing user so existing accounts are unchanged. |
| `users` | `quota_max_ciphertext_chars` | INTEGER NULL | no | Explicit account ciphertext-character limit; `NULL` means use the new-account default. Must be a positive safe integer `<=` the global ceiling. Migration `account-quota` sets this to `268435456` for every existing user so existing accounts are unchanged. |

The migration adds both nullable columns and backfills every existing `users`
row with the legacy ceiling values (`250000`, `268435456`) so existing accounts
keep their current effective limits. Accounts created after the migration get
`NULL` in both columns and therefore the new-account defaults. Values are
validated at the CLI/service boundary; never trust raw values.

### Effective limits

- Global hard ceilings: `MAX_TOTAL_RECORDS = 250000` and
  `MAX_TOTAL_CIPHERTEXT_CHARS = 268435456` (unchanged names; currently exported
  from `src/server/routes/records.js`, re-exported there if moved to a quota
  service).
- New-account defaults: `DEFAULT_QUOTA_RECORDS = 25000` and
  `DEFAULT_QUOTA_CIPHERTEXT_CHARS = 33554432` (32 MiB). Export these from the
  quota service.
- Handler option `recordQuota` (`createFetchHandler(db, options)`) overrides
  the global ceiling for tests/bench and remains an effective cap, not a floor.
- For one account:
  ```
  globalRecords = finite(recordQuota.maxRecords) ? recordQuota.maxRecords : MAX_TOTAL_RECORDS
  globalChars   = finite(recordQuota.maxCiphertextChars) ? recordQuota.maxCiphertextChars : MAX_TOTAL_CIPHERTEXT_CHARS
  defaultRecords = min(DEFAULT_QUOTA_RECORDS, globalRecords)
  defaultChars   = min(DEFAULT_QUOTA_CIPHERTEXT_CHARS, globalChars)
  accountRecords = users.quota_max_records (if positive integer, else null)
  accountChars   = users.quota_max_ciphertext_chars (if positive integer, else null)
  effectiveRecords = accountRecords === null ? defaultRecords : min(accountRecords, globalRecords)
  effectiveChars   = accountChars === null ? defaultChars : min(accountChars, globalChars)
  ```
- A new account created by `POST /api/session/setup` (or any future account
  creation path) must leave both quota columns `NULL`; no explicit ceiling
  values are written for new accounts. Existing accounts keep explicit legacy
  ceiling values from the migration until the operator changes or clears them.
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
  `ctx.user.id`. Unauthenticated → `401 UNAUTHENTICATED`; a suspended account's
  existing session is rejected by the shared session gate with
  `401 UNAUTHENTICATED` (same as `/api/records`; suspended sign-in returns
  `403 ACCOUNT_SUSPENDED`); `Cache-Control: no-store` from the API layer.
- **Request:** no body.
- **Response 200:**
  ```json
  {
    "data": {
      "used": { "records": 12, "ciphertextChars": 12345 },
      "limits": { "records": 25000, "ciphertextChars": 33554432 }
    }
  }
  ```
  - `used.records` and `used.ciphertextChars` are non-negative integers for
    the caller's account only.
  - `limits.records` and `limits.ciphertextChars` are the effective per-account
    limits: for a new account with `NULL` overrides the new-account defaults
    (`25000` / `33554432`, capped by the global/handler ceiling); for an
    existing migrated account the legacy explicit limits (`250000` /
    `268435456`, capped by the global/handler ceiling); or the account's
    explicit override, capped by the ceiling.
- **Errors:** `401` unauthenticated or rejected suspended session, `500`
  generic internal error. No request validation errors exist (GET with no
  payload).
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
- `--clear`: sets both override columns to `NULL`, which resets the account to
  the new-account defaults (`25000` / `33554432`), including for migrated
  existing accounts. Cannot be combined with `--records` or `--size-mb`
  (exit 2: `--clear cannot be combined with --records or --size-mb`).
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
    Records: <used> / <effectiveRecords> (default 25000, max 250000)
    Ciphertext chars: <usedChars> / <effectiveChars> (default 33554432, max 268435456)
    ```
    (`default` is the new-account default capped by the handler/global
    ceiling; `max` is the global/handler ceiling.)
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
      "defaults": { "records": 25000, "ciphertextChars": 33554432 },
      "ceilings": { "records": 250000, "ciphertextChars": 268435456 },
      "overrides": { "records": 50000, "ciphertextChars": 67108864 }
    }
    ```
    (`defaults` are the new-account defaults capped by the handler/global
    ceiling; `ceilings` are the global/handler ceilings; `overrides` values are
    `null` when unset. A migrated existing account shows its backfilled
    `overrides` of `250000` / `268435456`.)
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

- **Zero usage, new account:** `0 of 25,000 used (0%)`,
  `0 B of 32 MB used (0%)`, both bars width `0%`, normal tone.
- **Zero usage, migrated existing account:** `0 of 250,000 used (0%)`,
  `0 B of 256 MB used (0%)` because the migration backfills the legacy ceiling
  as an explicit override.
- **Limits lowered below current usage:** read endpoint still reports usage
  and lower limits; percent may exceed 100%; displayed percent is not clamped,
  bar/`aria-valuenow` clamp to 100%, tone is danger; deletes/shrinking writes
  are allowed to recover; adding new data fails `413`.
- **Record count over limit but size under, or reverse:** each metric tone is
  independent; effective quota rejects a write if either effective limit is
  exceeded and usage would increase.
- **Account override above ceiling:** validated as exit 2 in CLI; even if a
  database row were manually set higher, effective limit is `min(override,
  global/handler ceiling)`.
- **Handler `recordQuota` test override:** applies as global ceiling and caps
  the default (`default = min(new-account default, handler ceiling)`); a lower
  account override still wins; a higher account override is capped by the
  handler value.
- **New account creation after migration:** both quota columns stay `NULL`;
  accounts should not copy the legacy ceiling values. Existing accounts have
  the migration's backfilled explicit values and keep 250,000 / 256 MiB.
- **CLI `--clear` on an existing account:** resets both columns to `NULL`,
  lowering that account to the new-account defaults (25,000 / 32 MiB); the
  operator can then set any explicit values up to the ceiling.
- **Owner isolation:** another account's records never appear in usage;
  overrides apply only to that account.
- **Large numbers / formatting:** `25,000` / `250,000` records, `32 MB` /
  `256 MB`, values rounding to `x.0` drop the decimal; huge usage over 1024 GB
  continues in `TB`.
- **Quota fetch error:** Storage card shows error + retry; Settings remains
  usable.
- **Phone layout:** metric rows wrap, no horizontal page scroll, card remains
  in Account section.
- **No plaintext:** the quota endpoint returns no titles/tags/patterns and
  requires no new storage or logging.

## Acceptance criteria

- [ ] `[unit]` `format.formatCount(0) === '0'`, `formatCount(1234567) === '1,234,567'`, `formatStorageBytes` matches `0 B`, `1023 B`, `1 KB`, `1.5 KB`, `1 MB`, `1.5 MB`, `256 MB`, and clamps negative/non-finite to `0 B` (`tests/format.test.js`).
- [ ] `[unit]` Appending migration `account-quota` to a previous-version database adds nullable `users.quota_max_records` and `users.quota_max_ciphertext_chars`, backfills existing users with `250000` / `268435456`, leaves data intact, and leaves newly created users after migration at `NULL`; `LATEST_MIGRATION_VERSION` includes it (`tests/migrations.test.js`).
- [ ] `[unit]` Effective-limit resolution uses new-account defaults (`25000` / `33554432`) when overrides are null, caps the default and override at the global/handler ceiling, keeps backfilled existing-account values at `250000` / `268435456`, and resolves independently for records and chars (`tests/quota.test.js`).
- [ ] `[api]` Given a newly created authenticated account with zero records, `GET /api/records/quota` returns `{ used: { records: 0, ciphertextChars: 0 }, limits: { records: 25000, ciphertextChars: 33554432 } }` (`tests/records.route.test.js` or `tests/quota.route.test.js`).
- [ ] `[api]` Given an existing account migrated by `account-quota` with zero records, `GET /api/records/quota` returns `limits: { records: 250000, ciphertextChars: 268435456 }`.
- [ ] `[api]` Given records stored for two accounts, `GET /api/records/quota` returns only the caller's count and character total, and `401 UNAUTHENTICATED` without a session.
- [ ] `[api]` Given a handler `recordQuota` override and a lower `users` override, `GET /api/records/quota` returns the lower effective limits; a higher `users` override is capped by the handler/global value; a new account's default is also capped by a lower handler value.
- [ ] `[api]` Given a newly created account with the 25,000 / 32 MiB defaults, writes beyond either default fail `413 STORAGE_QUOTA_EXCEEDED` unless the operator sets a higher override up to the ceiling.
- [ ] `[api]` Given an account with `quota_max_records = 2` (lower than default) and 2 records, a third `PUT`/batch put fails `413 STORAGE_QUOTA_EXCEEDED`, overwriting an existing record is allowed, and a batch that deletes and puts within the limit succeeds atomically (`tests/records.route.test.js`).
- [ ] `[api]` Given an account already over a lowered limit, a delete-only batch or shrink update succeeds, while a put/update that increases either total still fails `413 STORAGE_QUOTA_EXCEEDED`.
- [ ] `[api]` Batch quota rejection remains atomic: no puts or deletes from the rejected batch are applied.
- [ ] `[api]` `GET /api/records/quota` returns `Cache-Control: no-store` and works through the normal owner-scoped session gate.
- [ ] `[api]` CLI tests cover `quota` show (new-account defaults + max), `--records`, `--size-mb`, `--clear` (resets to `25000` / `33554432`), `--json` (`defaults`/`ceilings`/`overrides`), preserving the untouched override, validation bounds/errors (exit 2), unknown account (exit 1), and output lines (`tests/accountsCli.test.js`).
- [ ] `[browser]` Given quota data, Settings Account card order is `#account-details-card`, `#account-settings-card`, `#appearance-card`, `#storage-card`, `#data-card`, `#danger-zone-card`; other Settings sections/cards remain unchanged (`tests/browser/storage-quota.ui.test.js` and updated existing Settings card-order assertions).
- [ ] `[browser]` Given a new account's quota response `{ used: { records: 0, ciphertextChars: 0 }, limits: { records: 25000, ciphertextChars: 33554432 } }`, `#storage-size-value` and `#storage-records-value` read `0 B of 32 MB used (0%)` and `0 of 25,000 used (0%)`, both progress bars have `aria-valuenow="0"` and width `0%`, and no tone modifier class is present.
- [ ] `[browser]` Given an existing migrated account's quota response with limits `250000` / `268435456`, the card formats `0 B of 256 MB used (0%)` and `0 of 250,000 used (0%)`.
- [ ] `[browser]` Given usage at 80–94% for a metric, its progress bar carries `app-storage-bar--warning`; at 95% or more (including over-limit) it carries `app-storage-bar--danger` and `aria-valuenow`/width clamp to 100 while the text shows the rounded percent.
- [ ] `[browser]` Given `api.records.quota()` rejects, `#storage-card` shows `#storage-error` with `Could not load storage usage` and `#storage-retry`; clicking Retry re-requests only quota and replaces the error with metrics on success.
- [ ] `[browser]` The quota request is `GET /api/records/quota` through `api.records.quota()`; no localStorage, request body or DOM exposes plaintext records/tags, and no new API path is called directly.
- [ ] `[browser]` Switching Settings sections with `#/settings/security` and back keeps the already-loaded quota values and does not issue another quota request.
- [ ] `[browser]` At phone width (`createEnv({ width: 390 })`), `#storage-card` renders with both metrics, progress bars and Retry button without a horizontal page scroll (no element overflows the viewport).

## Task breakdown

1. **Backend quota service & migration:** create `src/server/services/quota.js` with ceiling/new-account-default constants/effective-limit/usage/override helpers; append migration `account-quota` adding columns and backfilling existing users with the legacy ceiling values; keep new-account creation columns `NULL`; re-export existing constants from `routes/records.js`.
2. **Backend routes:** add `GET /api/records/quota` (before `/api/records/:id`); update `put`/`batch` quota checks to use effective limits and allow usage-nonincreasing writes while over; keep `413` shape/atomicity; add/extend route tests.
3. **Operator CLI:** add `quota` command parsing, validation, execution and USAGE lines; tests in `tests/accountsCli.test.js`.
4. **API client & format:** add `api.records.quota()`; add `format.formatCount` / `format.formatStorageBytes`; unit tests.
5. **Settings UI:** add `#storage-card` template/CSS/token styles; wire quota state, loading/error/retry, tone thresholds and value formatting in `views/settings.js`; update card-order assertions in existing browser tests.
6. **Browser tests:** add `tests/browser/storage-quota.ui.test.js` covering values, bars, tones, retry, no-refetch on section switch, phone layout and no plaintext.
7. **Docs/conventions:** update `AGENTS.md` (API surface, Settings card order, quota/CLI model) and `docs/style-guide.md` (Storage card pattern).

## Open questions

- None. Per-account lower limits, new-account default (25,000 / 32 MiB), keeping existing accounts at 250,000 / 256 MiB, card placement/content/thresholds and both metrics were confirmed with the user.
