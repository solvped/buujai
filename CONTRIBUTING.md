# Contributing to Buujai

Buujai is licensed under the **GNU Affero General Public License v3.0 or later**
(`AGPL-3.0-or-later`) — see [LICENSE](LICENSE).

By opening a pull request or otherwise submitting a contribution, you license
it under the same terms (`AGPL-3.0-or-later`). This is **inbound = outbound**;
there is **no CLA** and no copyright assignment.

## Ground rules

- Keep the stack pure JavaScript with **no build step**, no bundler and no
  TypeScript. Follow the repository layout and conventions in `AGENTS.md`.
- Do not add a runtime dependency without a one-line justification in the
  relevant requirements spec or commit message. Prefer Bun built-ins and the
  standard library.
- Keep the frontend network surface limited to the `api` AMD module; do not
  call `fetch` directly from UI code.
- Do not commit secrets, temporary files, database files or CSV data.
- **Versioning and release notes:** every user-visible change bumps
  `package.json.version` (`MAJOR.MINOR.PATCH` per semantic versioning: MAJOR for
  a required user/operator action or irreversible upgrade, MINOR for features,
  PATCH for fixes) and adds a matching release entry at the top of
  `src/client/CHANGELOG.md` (newest first) in the same change. Docs, tests and
  CI-only changes do not bump the version. A user-visible change without both
  updates is incomplete.
- **Writing changelog entries:** `src/client/CHANGELOG.md` is the single source
  (no `changelog.json`, no second copy) in a constrained Markdown format:
  `## [x.y.z] - YYYY-MM-DD — Title` (em dash, title ≤ 80), then
  `### Added`, `### Changed`, `### Fixed`, `### Security` sections (omit empty
  ones) with single-line `- ` bullets, no nested lists/links/HTML/other
  Markdown, at least one bullet. Write for end users in plain language, one
  bullet per distinct user-visible change, starting with a capital letter and
  ending with a period, with no implementation details (file/function/endpoint
  names, PRs, issue numbers, contributor names). Put removed/renamed behaviour
  under `Changed`, and security/privacy/auth/recovery changes under `Security`
  instead of duplicating them. If users or the operator must act, say so in the
  bullet and bump at least MINOR (MAJOR when rollback would require restoring
  data). The format is enforced by `bun test` (`tests/changelog.test.js`).

## Tests

Run the suite with:

```sh
bun test
bun run test:browser
```

See `AGENTS.md` for the test tiers and browser/e2e commands.
