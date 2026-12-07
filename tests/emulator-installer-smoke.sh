#!/usr/bin/env bash
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
STAGE="$(mktemp -d)"
trap 'rm -rf -- "$STAGE"' EXIT
mkdir -p "$STAGE/scripts" "$STAGE/emulatorjs" "$STAGE/faults"
cp "$ROOT/scripts/install-emulatorjs.sh" "$STAGE/scripts/"
cd "$STAGE"
installer=./scripts/install-emulatorjs.sh
core=emulatorjs/data/cores/genesis_plus_gx-thread-legacy-wasm.data

expect_failure() {
  if "$@"; then
    echo "Expected failure: $*" >&2
    exit 1
  fi
}

cat > faults/curl <<'CURL'
#!/usr/bin/env bash
set -eu
if [[ "${RETRO_DOWNLOAD_FAULT:-}" == offline ]]; then exit 22; fi
while (($#)); do
  if [[ "$1" == -o ]]; then printf 'corrupted download\n' > "$2"; exit; fi
  shift
done
exit 2
CURL
chmod +x faults/curl
fault_path="$STAGE/faults:$PATH"

expect_failure "$installer" --check
expect_failure env PATH="$fault_path" RETRO_DOWNLOAD_FAULT=offline "$installer"
test ! -e emulatorjs/data
test ! -e emulatorjs/VERSION
"$installer"
"$installer" --check
inode="$(stat -c '%i' emulatorjs/data/loader.js)"
env PATH="$fault_path" RETRO_DOWNLOAD_FAULT=offline "$installer"
test "$(stat -c '%i' emulatorjs/data/loader.js)" = "$inode"

printf 'corrupt trailing bytes\n' >> "$core"
expect_failure "$installer" --check
checksum="$(sha256sum "$core")"
expect_failure env PATH="$fault_path" "$installer"
test "$(sha256sum "$core")" = "$checksum"
test "$(cat emulatorjs/VERSION)" = 4.2.3
"$installer"
"$installer" --check
echo 'Verified clean install, failed download, idempotency, corrupt runtime detection and verified replacement.'
