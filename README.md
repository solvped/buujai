# Buujai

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

## Tech stack

- Backend: Bun + `bun:sqlite`, REST API.
- Frontend: vanilla JavaScript (RequireJS), Handlebars templates, Bootstrap 5
  and Chart.js.
- No build step, no bundler, no framework.

## Run it

Requires [Bun](https://bun.sh).

```sh
bun install      # installs dev/test deps, fetches browser libraries and generates src/client/vendor/
bun run dev      # start http://localhost:3000 with a throwaway database (tmp/dev.sqlite)
```

For your real database:

```sh
bun run start    # uses buujai.sqlite
```

On first visit you create an account and are shown a Secret Key once. Save
it — it is never sent to the server, and without it your encrypted data
cannot be recovered.

## Tests

```sh
bun test            # unit, API and browser (happy-dom) tests
bun run e2e         # real-browser tests (run `bun run e2e:install` once first)
bun run bench       # optional performance benchmarks
```

## License

[AGPL-3.0-or-later](LICENSE). If you run a modified version as a public
service, you must offer its source to users.

More details: [CONTRIBUTING.md](CONTRIBUTING.md), `AGENTS.md` and
`docs/requirements/`.
