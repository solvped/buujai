# syntax=docker/dockerfile:1
# Bun runtime overlay. Uses the official Bun image as the build stage so the
# binary comes from the same upstream image the app uses, verifies its
# reported version, and copies only `bun` plus the `bunx` symlink into the
# overlay.
FROM oven/bun:1.5.0@sha256:01967713f1169462f5d7a800801b3371a1061262bb44b9425a9049cee5d8eed8 AS build

ARG BUN_VERSION

USER root

RUN set -eu; \
    [ -n "${BUN_VERSION}" ] || { echo "BUN_VERSION must be set" >&2; exit 1; }; \
    test -x /usr/local/bin/bun; \
    test -e /usr/local/bin/bunx; \
    mkdir -p /out/usr/local/bin; \
    # Copy the binary and the bunx symlink as-is; both resolve inside this
    # overlay, so no link points back into the build stage.
    cp -a /usr/local/bin/bun /usr/local/bin/bunx /out/usr/local/bin/; \
    chown -h 0:0 /out/usr/local/bin/bun /out/usr/local/bin/bunx; \
    reported="$(/out/usr/local/bin/bun --version)"; \
    echo "bun --version: ${reported}"; \
    installed="$(printf '%s\n' "${reported}" | head -1 | tr -d '[:space:]')"; \
    [ "${installed}" = "${BUN_VERSION}" ] || { \
      echo "pin mismatch: kit declares ${BUN_VERSION}, bun reports '${reported}'" >&2; \
      exit 1; \
    }

# The overlay: /usr/local/bin/bun and the bunx symlink beside it.
FROM scratch
COPY --from=build /out /
