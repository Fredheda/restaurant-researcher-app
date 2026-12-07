# shellcheck shell=bash

homebrew_openssl_lib() {
  local prefix
  prefix=$(brew --prefix openssl@3 2>/dev/null || true)
  if [ -z "$prefix" ] || [ ! -f "$prefix/lib/libssl.3.dylib" ]; then
    echo "ERROR: macOS needs Homebrew OpenSSL: run 'brew install openssl@3'." >&2
    return 1
  fi
  echo "$prefix/lib"
}
