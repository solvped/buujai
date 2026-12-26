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

## Tests

Run the suite with:

```sh
bun test
bun run test:browser
```

See `AGENTS.md` for the test tiers and browser/e2e commands.
