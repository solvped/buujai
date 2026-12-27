# Buujai

[![CI](https://github.com/solvped/buujai/actions/workflows/deploy.yml/badge.svg?branch=main)](https://github.com/solvped/buujai/actions/workflows/deploy.yml)
[![Quality gate status](https://sonarcloud.io/api/project_badges/measure?project=solvped_buujai&metric=alert_status)](https://sonarcloud.io/summary/new_code?id=solvped_buujai)

Buujai is a personal budgeting web app: import transactions from a CSV
statement, tag them automatically with rules, and see your spending month by
month across the year.

## Features

- Import transactions from CSV files: any delimiter, column order or header
  row — you map the date, title and cost columns yourself.
- Automatic tagging rules (contains, starts-with, equals, regex).
- Yearly and monthly spending reports with charts, grouped or filtered by tag.
- Zero-knowledge encryption: everything is encrypted in your browser before
  it reaches the server.
- Works offline — no external fonts, CDNs or trackers.

## Screenshots

<table>
<tr>
<td align="center">
<a href="docs/screenshots/login.png"><img src="docs/screenshots/login.png" alt="Buujai login" width="280"></a><br>
Login
</td>
<td align="center">
<a href="docs/screenshots/yearly-report.png"><img src="docs/screenshots/yearly-report.png" alt="Yearly spending report" width="280"></a><br>
Yearly report
</td>
<td align="center">
<a href="docs/screenshots/monthly-report.png"><img src="docs/screenshots/monthly-report.png" alt="Monthly spending report" width="280"></a><br>
Monthly report
</td>
</tr>
<tr>
<td align="center">
<a href="docs/screenshots/import-mapping.png"><img src="docs/screenshots/import-mapping.png" alt="CSV import column mapping" width="280"></a><br>
CSV import mapping
</td>
<td align="center">
<a href="docs/screenshots/tagging-rules.png"><img src="docs/screenshots/tagging-rules.png" alt="Tagging rules" width="280"></a><br>
Tagging rules
</td>
<td align="center">
<a href="docs/screenshots/account-settings.png"><img src="docs/screenshots/account-settings.png" alt="Account settings" width="280"></a><br>
Account settings
</td>
</tr>
</table>

## Tech stack

- Backend: Bun + `bun:sqlite`, REST API.
- Frontend: vanilla JavaScript (RequireJS), Handlebars templates, Bootstrap 5
  and Chart.js.
- No build step, no bundler, no framework.

## Run it

Requires [Bun](https://bun.sh).

The README screenshots under `docs/screenshots/*.png` are tracked with Git
LFS. After cloning (and before `bun test`), run `git lfs install` once per
machine if you have not already, then `git lfs pull` so the screenshots are
real PNGs:

```sh
git lfs pull     # fetch the Git LFS-tracked README screenshots
bun install      # installs dev/test deps, fetches browser libraries and generates src/client/vendor/
bun run dev      # start http://localhost:3000 with a throwaway database (tmp/dev.sqlite)
```

For your real database:

```sh
bun run start    # uses buujai.sqlite
```

Buujai is invite-only. Create an invite with the operator CLI and open the
printed `#/join` link for the invited email:

```sh
BUUJAI_DB=tmp/dev.sqlite bun run accounts -- invite --email you@example.com
```

The link defaults to `http://localhost:${PORT || 3000}`; override it with
`--base-url <url>` or the `BUUJAI_PUBLIC_URL` environment variable.

Other operator commands: `invites`, `revoke-invite <email|id>`,
`list [--json] [--inactive-days N]`, `suspend`, `unsuspend`, and
`delete <email> --yes`.

On first join you create your account and are shown a Secret Key once. Save it
— it is never sent to the server, and without it your encrypted data cannot be
recovered.

## Tests

```sh
bun test            # unit, API and browser (happy-dom) tests
bun run e2e         # real-browser tests (run `bun run e2e:install` once first)
bun run bench       # optional performance benchmarks
```

`bun run shot -- --scene=all` regenerates the README screenshots (run `bun run e2e:install` once first); `bun run shot -- --route='#/reports/2026'` saves an ad-hoc screenshot to `tmp/shots/` for investigating UI issues. Commit regenerated PNGs only on a machine with `git lfs install` done (the LFS clean filter stages pointers and the pre-push hook uploads the objects), and run `git lfs pull` before `bun test` so the screenshots are real images.

## License

[AGPL-3.0-or-later](LICENSE). If you run a modified version as a public
service, you must offer its source to users.

More details: [CONTRIBUTING.md](CONTRIBUTING.md), `AGENTS.md` and
`docs/requirements/`.
