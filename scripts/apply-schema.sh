#!/usr/bin/env bash
# Owner only: needs the caller's `az login`, SQL_SERVER and SQL_DATABASE in the
# shell, and the caller's IP on the SQL server firewall; on macOS also Homebrew
# OpenSSL (`brew install openssl@3`). Agents run only --dry-run and --check,
# which are offline.
#
# Usage: ./scripts/apply-schema.sh [--dry-run | --check | --verify] [--dev]
set -euo pipefail
here=$(cd "$(dirname "$0")" && pwd)
# shellcheck source=lib/macos-openssl.sh
source "$here/lib/macos-openssl.sh"
cd "$here/../backend"

connects=1
for arg in "$@"; do
  case "$arg" in --dry-run | --check) connects=0 ;; esac
done

if [ "$connects" = 1 ] && [ "$(uname)" = Darwin ]; then
  openssl_lib=$(homebrew_openssl_lib) || exit 1
  # The SQL driver opens OpenSSL by a full path under a Homebrew folder that no
  # longer holds openssl@3, so only DYLD_LIBRARY_PATH helps (not the fallback
  # variable). macOS drops it when poetry's /bin/sh launcher starts, and an
  # export would leak: set it for this one exec of the virtualenv's Python.
  DYLD_LIBRARY_PATH="$openssl_lib" exec "$(poetry env info --executable)" -m tools.apply_schema "$@"
fi

exec poetry run python -m tools.apply_schema "$@"
