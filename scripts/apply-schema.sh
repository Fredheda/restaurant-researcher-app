#!/usr/bin/env bash
# Owner only: needs the caller's `az login`, SQL_SERVER and SQL_DATABASE in the
# shell, and the caller's IP on the SQL server firewall; on macOS also Homebrew
# OpenSSL (`brew install openssl@3`). Agents run only --dry-run and --check,
# which are offline.
#
# Usage: ./scripts/apply-schema.sh [--dry-run | --check | --verify]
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
  use_homebrew_openssl || exit 1
  # macOS drops DYLD_* variables when a system program such as /bin/sh (poetry's
  # launcher) starts, so run the virtualenv's Python directly.
  exec "$(poetry env info --executable)" -m tools.apply_schema "$@"
fi

exec poetry run python -m tools.apply_schema "$@"
