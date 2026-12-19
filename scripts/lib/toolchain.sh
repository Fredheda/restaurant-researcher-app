# shellcheck shell=bash
# Sourced from the repo root. frontend/Dockerfile is the one place that names
# the Node major and npm version, as CI and the image use them.

toolchain_mismatch() {
  local want_node want_npm
  want_node=$(grep -m1 -oE '^FROM[[:space:]]+node:[0-9]+' frontend/Dockerfile | grep -oE '[0-9]+$')
  want_npm=$(grep -m1 -oE 'npm@[0-9][0-9.]*' frontend/Dockerfile | cut -d@ -f2)
  if [[ $1 != "v$want_node."* || $2 != "$want_npm" ]]; then
    echo "found Node $1 and npm $2; this repo needs Node $want_node and npm $want_npm (frontend/Dockerfile): see docs/development.md"
  fi
}
