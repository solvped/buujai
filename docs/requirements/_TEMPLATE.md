# NNN — <Feature name>

> Status: draft | ready | implemented
> Owner: javascript-architect

## Summary & motivation

<What problem does this solve, in a few sentences?>

## Goals

- <Goal>

## Non-goals

- <Explicitly out of scope>

## User stories & flows

- As a user, I want <...> so that <...>.
- **Flow:** <numbered step-by-step, e.g. the CSV mapping wizard>

## Domain model

| Entity | Field | Type | Required | Notes |
| ------ | ----- | ---- | -------- | ----- |
|        |       |      |          |       |

## API contract

For each endpoint: method, path, request, response, status codes, errors. The
frontend `api.*` method name must map 1:1 to the endpoint.

### `POST /api/<resource>/<action>`

- **Frontend call:** `api.<resource>.<action>(payload)`
- **Request:**
  ```json
  {}
  ```
- **Response:**
  ```json
  { "data": {} }
  ```
- **Errors:** `422` invalid payload, `401` unauthenticated, ...

## CSV import

- Delimiter / encoding detection:
- Quoted fields, escapes, blank lines, BOM, CRLF:
- Header row selection:
- Column -> field mapping (date / title / cost):
- Date parsing formats:
- Number / currency parsing (minor units, signs, separators):
- Duplicate detection:
- Validation & per-row error reporting:

## Tagging rule engine

- Rule fields: `match` (regex | contains | starts-with | equals), `pattern`,
  `flags`, case sensitivity
- Precedence when multiple rules match:
- Assignment semantics (additive / exclusive):
- Re-application to existing transactions on rule change:

## Reporting

- Yearly overview and per-month aggregation:
- Grouping / filtering by tag:
- Exact figures shown and how totals are computed:

## UI spec

- Views & Handlebars templates:
- RequireJS modules & client state:
- Bootstrap 5 components:
- Events / interactions:

## Edge cases

- Ragged rows, BOM, CRLF, blank lines
- Thousands separators, negative amounts / refunds
- Locale date and number formats
- Very large files

## Acceptance criteria

Tag every criterion with its verification tier: `[unit]`, `[api]`, `[browser]`,
`[e2e]`, `[browser-manual]` or `[bench]` (see `AGENTS.md` §Browser acceptance
testing, §Real-browser e2e (015) and §Performance benchmarks (013)). Use
`[e2e]` only for real-browser checks happy-dom cannot make (real CSS/layout,
real canvas pixels, real downloads/WebCrypto, offline/no-external-request) and
keep `[browser-manual]` for genuinely human judgement only; list those in a
short checklist.

- [ ] `[api]` Given <context>, when <action>, then <observable result>.
- [ ] `[browser]` Given <context>, when <action>, then <observable DOM/state
      result> (covered by `tests/browser/<feature>.ui.test.js`).
- [ ] `[e2e]` Given <context>, when <action>, then <observable real-browser
      result> (covered by scenario `<id>` in `tests/e2e/scenarios/`).
- [ ] `[browser-manual]` Given <context>, when <action>, then <visual result a
      human must confirm>.

## Task breakdown

1. **Backend:** ...
2. **Frontend:** ...

## Open questions

- <Anything needing a user decision>
