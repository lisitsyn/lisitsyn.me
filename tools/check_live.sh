#!/usr/bin/env bash
# Check every file of build/ is served live, byte for byte, or the
# compressed one beside it (*.br, see tools/build_site.py), marked as such.
#
# Fetches JOBS files at a time. A failed download is tried again, and if it
# still fails is reported as that, with curl's reason, not as a file that
# differs; either way the check fails.
#
# Usage: tools/check_live.sh https://lisitsyn.me
set -euo pipefail

cd "$(dirname "$0")/.."
export LIVE_URL="${1:?the URL of the site}"
JOBS=8

# Prints one line for file $1, relative to build/: how it is, and its URL.
check_file() {
  local file="$1" built="build/$1" url="$LIVE_URL/$1" body="$LIVE_DIR/body.$$" encoding
  [ -f "$built.br" ] && built="$built.br"
  if ! encoding=$(curl -sSf --connect-timeout 10 --max-time 60 --retry 3 --retry-all-errors \
      -o "$body" -w '%header{content-encoding}' "$url" 2>"$body.err"); then
    echo "NOT DOWNLOADED: $url ($(tail -1 "$body.err"))"
  elif [ "$built" != "build/$file" ] && [ "$encoding" != br ]; then
    echo "NOT MARKED AS COMPRESSED: $url"
  elif ! cmp -s "$body" "$built"; then
    echo "DIFFERENT: $url"
  else
    echo "same: $url"
  fi
}
export -f check_file

LIVE_DIR=$(mktemp -d)
export LIVE_DIR
trap 'rm -rf "$LIVE_DIR"' EXIT

(cd build && find . -type f ! -name '*.br' -print0) |
  xargs -0 -n 1 -P "$JOBS" bash -c 'check_file "${1#./}"' _ > "$LIVE_DIR/results"

# grep -c exits with 1 when it counts none.
total=$(cd build && find . -type f ! -name '*.br' | grep -c . || true)
same=$(grep -c '^same: ' "$LIVE_DIR/results" || true)
missing=$(grep -c '^NOT DOWNLOADED: ' "$LIVE_DIR/results" || true)
if [ "$total" -eq 0 ]; then
  echo "Nothing in build/ to check" >&2
  exit 1
fi
if [ "$same" -ne "$total" ]; then
  grep -v '^same: ' "$LIVE_DIR/results" | sort >&2 || true
  echo "Of $total files, $((total - same - missing)) differ live and $missing could not be downloaded" >&2
  exit 1
fi
echo "Live: all $total files match"
