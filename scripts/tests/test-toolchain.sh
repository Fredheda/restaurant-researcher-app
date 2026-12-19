#!/usr/bin/env bash
set -uo pipefail
cd "$(dirname "$0")/../.." || exit 1
# shellcheck source=scripts/lib/toolchain.sh
. scripts/lib/toolchain.sh

failures=0
pass() { echo "PASS  $1"; }
fail() { echo "FAIL  $1"; failures=$((failures + 1)); }

node_major=$(grep -m1 -oE '^FROM[[:space:]]+node:[0-9]+' frontend/Dockerfile | grep -oE '[0-9]+$')
npm_version=$(grep -m1 -oE 'npm@[0-9][0-9.]*' frontend/Dockerfile | cut -d@ -f2)

expect() {
  local name=$1 out
  out=$(toolchain_mismatch "$2" "$3")
  if { [ -z "$4" ] && [ -z "$out" ]; } || { [ -n "$4" ] && grep -qF -- "$4" <<<"$out"; }; then
    pass "$name"
  else
    fail "$name"
    echo "      got: ${out:-<nothing>}"
  fi
}

expect "the image's Node and npm pass" "v$node_major.1.0" "$npm_version" ""
expect "another Node major is refused" "v22.23.5" "$npm_version" "needs Node $node_major and npm $npm_version"
expect "another npm version is refused" "v$node_major.1.0" "10.9.9" "found Node v$node_major.1.0 and npm 10.9.9"
expect "a Node major that starts the same is refused" "v${node_major}0.0.0" "$npm_version" "needs Node $node_major"

if [ "$failures" -gt 0 ]; then
  echo "test-toolchain: $failures failed"
  exit 1
fi
echo "test-toolchain: all checks passed"
