#!/usr/bin/env bash
# CI-only feasibility probe. Never modifies the installed EmulatorJS runtime.
set -Eeuo pipefail
umask 077
[[ $# == 1 && -n "$1" ]] || { echo 'Usage: prepare-flycast-probe.sh NEW_OUTPUT_DIRECTORY' >&2; exit 2; }
dest="$1"
[[ ! -e "$dest" && ! -L "$dest" ]] || { echo 'Output already exists; refusing to overwrite.' >&2; exit 2; }
for cmd in curl sha256sum 7z; do command -v "$cmd" >/dev/null || { echo "Missing $cmd" >&2; exit 2; }; done
parent="$(dirname -- "$dest")"
mkdir -p -- "$parent"
parent="$(cd "$parent" && pwd -P)"
dest="$parent/$(basename -- "$dest")"
stage="$(mktemp -d "$parent/.flycast-probe.XXXXXX")"
trap 'rm -rf -- "$stage"' EXIT
trap 'exit 130' INT
trap 'exit 143' TERM
mkdir "$stage/files" "$stage/output"
release=https://github.com/nasomers/flycast-wasm/releases/download/v1.0
source=https://raw.githubusercontent.com/nasomers/flycast-wasm/16e9c7b4b7065a4bd42e7490e8aab3e9283d5415
download() {
  curl --proto '=https' --proto-redir '=https' --fail --silent --show-error --location \
    --retry 2 --connect-timeout 15 --max-time 120 --max-filesize 20971520 "$1" -o "$2"
}
download "$release/flycast_libretro.js" "$stage/files/flycast_libretro.js"
download "$release/flycast_libretro.wasm" "$stage/files/flycast_libretro.wasm"
(
  cd "$stage/files"
  sha256sum --strict --check <<'HASHES'
1f2ae9afafa85c8ff577ca3961be0343c2ac394ddc79285981f0d55ad75dbd7b  flycast_libretro.js
db2b87d8d2742087a56c4eeed317da14e3549ee037e36de3d77c1e6e5291bead  flycast_libretro.wasm
HASHES
)
# Preserve upstream core metadata and license in this disposable local package.
download "$source/config/core.json" "$stage/files/core.json"
download "$source/LICENSE" "$stage/files/license.txt"
node - "$stage/files/core.json" "$stage/files/flycast_libretro.wasm" <<'NODE'
const fs = require('node:fs');
const assert = require('node:assert/strict');
const metadata = JSON.parse(fs.readFileSync(process.argv[2], 'utf8'));
assert.equal(metadata.name, 'flycast');
assert.ok(metadata.extensions.includes('chd'));
assert.ok(metadata.options && typeof metadata.options === 'object');
assert.equal(metadata.license, 'GPLv2');
assert.ok(WebAssembly.validate(fs.readFileSync(process.argv[3])), 'Invalid WASM binary');
NODE
(
  cd "$stage/files"
  7z a -t7z -mx=1 "$stage/output/flycast-wasm.data" \
    flycast_libretro.js flycast_libretro.wasm core.json license.txt >/dev/null
  7z t "$stage/output/flycast-wasm.data" >/dev/null
)
# The report is local probe metadata, not an upstream compatibility claim.
printf '%s\n' '{"buildStart":"flycast-wasm-v1.0-probe","options":{"defaultWebGL2":true}}' > "$stage/output/flycast.json"
mv -T -- "$stage/output" "$dest"
echo 'Verified Flycast v1.0 release binaries and prepared a disposable EmulatorJS core package.'
