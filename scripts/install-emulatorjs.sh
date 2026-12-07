#!/usr/bin/env bash
set -euo pipefail

VERSION=4.2.3
ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
DEST="$ROOT_DIR/emulatorjs"

# SHA-256 of the sorted file-checksum list from the verified release archive.
DATA_SHA256=ec2bd546a0c7a4bed717e81b6a569f0e54fcda79dd5a6b4888060a009ce3b191
check_data() {
  local data="$1" digest
  [[ -s "$data/loader.js" ]] &&
    grep -qF '    const config = {};' "$data/loader.js" || return 1
  digest="$(cd "$data" && LC_ALL=C find . -type f -print0 |
    LC_ALL=C sort -z | xargs -0r sha256sum | sha256sum)" || return 1
  [[ "${digest%% *}" == "$DATA_SHA256" ]]
}

check_runtime() {
  [[ -f "$DEST/VERSION" && "$(cat "$DEST/VERSION")" == "$VERSION" ]] &&
    check_data "$DEST/data"
}

if [[ "${1:-}" == --check ]]; then
  check_runtime
  exit
fi
[[ "${1:-$VERSION}" == "$VERSION" ]] || {
  echo 'The mobile disc extension requires the pinned 4.2.3 release.' >&2
  exit 1
}
[[ -d "$DEST" && ! -L "$DEST" && ! -L "$DEST/data" && ! -L "$DEST/VERSION" &&
   ( ! -e "$DEST/data" || -d "$DEST/data" ) &&
   ( ! -e "$DEST/VERSION" || -f "$DEST/VERSION" ) ]] || {
  echo 'Expected a real EmulatorJS installation directory.' >&2
  exit 1
}

exec {lock_fd}<"$DEST"
flock -x "$lock_fd"
if check_runtime; then
  echo "EmulatorJS $VERSION is already installed and verified."
  exit
fi

TMP="$(mktemp -d "$ROOT_DIR/.emulatorjs-install.XXXXXX")"
installing=0
committed=0
cleanup() {
  if ((!committed)) && { ((installing)) || [[ -d "$TMP/previous" ]]; }; then
    if [[ -d "$DEST/data" ]]; then mv -- "$DEST/data" "$TMP/rejected" || return; fi
    if [[ -d "$TMP/previous" ]]; then mv -- "$TMP/previous" "$DEST/data" || return; fi
  fi
  rm -rf -- "$TMP"
}
trap cleanup EXIT
trap 'exit 130' INT
trap 'exit 143' TERM
URL="https://github.com/EmulatorJS/EmulatorJS/releases/download/v$VERSION/$VERSION.7z"
curl -fsSL --retry 3 --connect-timeout 15 --max-time 240 "$URL" -o "$TMP/emulatorjs.7z"
printf '%s  %s\n' 07d451bc06fa3ad04ab30d9b94eb63ac34ad0babee52d60357b002bde8f3850b \
  "$TMP/emulatorjs.7z" | sha256sum --check
if command -v 7z >/dev/null 2>&1; then
  7z x -y "$TMP/emulatorjs.7z" -o"$TMP/extracted" >/dev/null
else
  UV_CACHE_DIR="$TMP/uv-cache" UV_TOOL_DIR="$TMP/uv-tools" \
    uvx --from 'py7zr==1.1.0' py7zr x "$TMP/emulatorjs.7z" "$TMP/extracted"
fi
LOADER="$(find "$TMP/extracted" -type f -path '*/data/loader.js' -print -quit)"
[[ -n "$LOADER" ]] && check_data "$(dirname "$LOADER")" || {
  echo 'Incomplete EmulatorJS 4.2.3 release.' >&2
  exit 1
}

DATA_DIR="$(dirname "$LOADER")"
find "$DATA_DIR" -type d -exec chmod 0755 {} +
find "$DATA_DIR" -type f -exec chmod 0644 {} +
printf '%s\n' "$VERSION" > "$TMP/VERSION"
chmod 0644 "$TMP/VERSION"
if [[ -d "$DEST/data" ]]; then mv -- "$DEST/data" "$TMP/previous"; fi
installing=1
mv -- "$DATA_DIR" "$DEST/data"
mv -fT -- "$TMP/VERSION" "$DEST/VERSION"
committed=1
echo "Installed EmulatorJS $VERSION to $DEST/data"
