# Bun mixin for Docker Sandboxes (sbx)

A v3 sbx mixin that installs a pinned [Bun](https://bun.sh) runtime (`bun` and
`bunx`) and allows runtime access to the npm registry for `bun install`.

## Usage

From this repository root, compose it onto any workload or built-in agent:

```console
sbx run opencode --kit ./sbx/bun-mixin .
```

Then inside the sandbox:

```console
bun --version
bun install
bun test
```

## What it does

- Installs Bun `1.5.0` into `/usr/local/bin/bun`, with `/usr/local/bin/bunx`
  symlinked to it.
- Supports Linux `amd64` and `arm64`.
- Uses the digest-pinned official `oven/bun:1.5.0` image as its build stage,
  copies only `bun` and `bunx` into the overlay, and checks at build time that
  `bun --version` matches the declared version.
- Allows runtime egress to `registry.npmjs.org` only. Add more hosts to
  `bun-mixin.yaml` if a project's install scripts fetch from elsewhere.

## Updating Bun

Change the default in `args.version` in `bun-mixin.yaml`, then update the
`oven/bun:<version>@sha256:...` reference in `bun-mixin.dockerfile`. The
`provides` entries follow `args.version` automatically.
