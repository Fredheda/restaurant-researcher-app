# shellcheck shell=bash
# Sourced by apply-schema.sh. The SQL driver finds OpenSSL on macOS only through
# Homebrew's prefix, which the system loader does not search. The fallback
# variable adds to the default search; DYLD_LIBRARY_PATH would override it.

use_homebrew_openssl() {
  local prefix
  prefix=$(brew --prefix openssl@3 2>/dev/null || true)
  if [ -z "$prefix" ] || [ ! -d "$prefix/lib" ]; then
    echo "ERROR: macOS needs Homebrew OpenSSL: run 'brew install openssl@3'." >&2
    return 1
  fi
  export DYLD_FALLBACK_LIBRARY_PATH="${DYLD_FALLBACK_LIBRARY_PATH:+$DYLD_FALLBACK_LIBRARY_PATH:}$prefix/lib"
}
