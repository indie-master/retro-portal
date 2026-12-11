#!/usr/bin/env bash
set -euo pipefail
umask 022

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
STAGE="$(mktemp -d)"
export RETRO_PILOT_ROOT="$STAGE/portal-fixture"
export PILOT_TEST_CACHE="$STAGE/runtime.7z"
PORT="${RETRO_PILOT_TEST_PORT:-18107}"
BASE=81c75265d2692c4925e66df33727107a7bacb175
CANDIDATE=aeae08c826491fca602685d4c3939936527c310e
project="retro-pilot-${STAGE##*.}"
project="${project,,}"
compose() { docker compose --project-name "$project" --project-directory "$RETRO_PILOT_ROOT" "$@"; }
cleanup() {
  local status=$?
  if ((status != 0)); then compose logs --tail=15 web backend metadata >&2 || true; fi
  compose down >/dev/null 2>&1 || true
  if ((status == 0)); then
    chmod -R u+rwX "$STAGE"
    rm -rf -- "$STAGE"
  else
    printf 'Failed pilot fixture saved in %s\n' "$STAGE" >&2
  fi
}
trap cleanup EXIT

mkdir "$STAGE/faults"
export REAL_PILOT_CURL REAL_PILOT_DOCKER
REAL_PILOT_CURL="$(command -v curl)"
REAL_PILOT_DOCKER="$(command -v docker)"
cat > "$STAGE/faults/curl" <<'CURL'
#!/usr/bin/env bash
set -euo pipefail
for arg in "$@"; do
  if [[ "${PILOT_TEST_FAULT:-}" == readiness && "$arg" == http://127.0.0.1:*/readyz ]]; then
    if [[ "$(git -C "$RETRO_PILOT_ROOT" rev-parse HEAD)" != "$PILOT_TEST_EXPECT_SHA" ]]; then
      continue
    fi
    touch "$PILOT_TEST_CACHE.readiness-failed"
    exit 22
  fi
  if [[ "$arg" == https://github.com/EmulatorJS/EmulatorJS/releases/download/v4.2.3/4.2.3.7z ]]; then
    args=("$@")
    for ((i=0;i<${#args[@]};i++)); do
      if [[ "${args[i]}" == -o ]]; then
        target="${args[i+1]}"
        if [[ -s "$PILOT_TEST_CACHE" ]]; then
          cp "$PILOT_TEST_CACHE" "$target"
        else
          "$REAL_PILOT_CURL" "$@"
          cp "$target" "$PILOT_TEST_CACHE"
        fi
        exit
      fi
    done
  fi
done
exec "$REAL_PILOT_CURL" "$@"
CURL
cat > "$STAGE/faults/docker" <<'DOCKER'
#!/usr/bin/env bash
set -euo pipefail
if [[ "${PILOT_TEST_FAULT:-}" == build && "$1" == build ]]; then
  touch "$PILOT_TEST_CACHE.build-failed"
  exit 1
fi
exec "$REAL_PILOT_DOCKER" "$@"
DOCKER
chmod +x "$STAGE/faults/"*
export PATH="$STAGE/faults:$PATH"

git -c safe.directory="$ROOT" clone --no-local --quiet "$ROOT" "$RETRO_PILOT_ROOT"
cd "$RETRO_PILOT_ROOT"
git switch --detach "$BASE"
git switch -c pilot-baseline
git remote set-url origin https://github.com/indie-master/retro-portal.git
docker image inspect node:22-alpine >/dev/null 2>&1 || docker pull node:22-alpine
docker image inspect nginx:1.29-alpine >/dev/null 2>&1 || docker pull nginx:1.29-alpine
cat > .env <<EOF
COMPOSE_PROJECT_NAME=$project
PORT=$PORT
BIND_ADDR=127.0.0.1
PUID=$(if ((EUID == 0)); then echo 12345; else id -u; fi)
PGID=$(if ((EUID == 0)); then echo 12346; else id -g; fi)
AUTO_METADATA=0
WIKIPEDIA_METADATA=0
EOF

opts=()
cp backend/Dockerfile "$STAGE/Dockerfile"
if [[ -n "${CODEX_PROXY_CERT:-}" && -r "$CODEX_PROXY_CERT" ]]; then
  opts=(--secret "id=pilot_ca,src=$CODEX_PROXY_CERT")
  sed -i 's|^RUN npm |RUN --mount=type=secret,id=pilot_ca,required=true NODE_EXTRA_CA_CERTS=/run/secrets/pilot_ca npm |' "$STAGE/Dockerfile"
fi
docker build --pull=false "${opts[@]}" --file "$STAGE/Dockerfile" --tag "$project-backend" backend
docker image tag "$project-backend" "$project-metadata"

mkdir -p games/roms/megadrive/pilot/nested public/screenshots/library public/covers/library games/bios/ps1
cp games/roms/pong.bin games/roms/megadrive/pilot/nested/fixture.gen
printf 'Synthetic BIOS\n' > games/bios/ps1/pilot.bin
printf 'Existing local cover fixture\n' > public/covers/library/pilot.png
printf 'Existing local screenshot fixture\n' > public/screenshots/library/pilot.png
if ((EUID == 0)); then chown 12345:12346 catalog; fi
# Use a deliberately different old runtime to verify it is restored byte for byte.
mkdir -p emulatorjs/data
printf 'Previous local runtime\n' > emulatorjs/data/loader.js
printf 'previous\n' > emulatorjs/VERSION
chmod 0500 games/roms/megadrive/pilot/nested
chmod 0600 public/screenshots/library/pilot.png
cp "$ROOT/scripts/pilot-standalone.sh" "$STAGE/pilot.sh"

compose up -d --no-build --pull never
curl -fsS --retry 8 --retry-all-errors --retry-delay 1 "http://127.0.0.1:$PORT/healthz" >/dev/null
for service in backend metadata web; do
  docker inspect --format '{{.Image}}' "$(compose ps -q "$service")"
done > "$STAGE/images-before"
sha256sum .env catalog/runtime-games.json catalog/admin-token games/roms/megadrive/pilot/nested/fixture.gen \
  games/bios/ps1/pilot.bin public/covers/library/pilot.png public/screenshots/library/pilot.png > "$STAGE/user-data"
sha256sum emulatorjs/data/loader.js emulatorjs/VERSION > "$STAGE/old-runtime"
stat -c '%u:%g %a %n' .env catalog/admin-token games/roms/megadrive/pilot/nested \
  public/screenshots/library/pilot.png > "$STAGE/old-modes"

check_baseline() {
  cd "$RETRO_PILOT_ROOT"
  test "$(git rev-parse HEAD)" = "$BASE"
  test "$(git symbolic-ref --short HEAD)" = pilot-baseline
  test ! -e docker-compose.override.yml
  sha256sum --quiet -c "$STAGE/user-data"
  sha256sum --quiet -c "$STAGE/old-runtime"
  diff -u "$STAGE/old-modes" <(stat -c '%u:%g %a %n' .env catalog/admin-token \
    games/roms/megadrive/pilot/nested public/screenshots/library/pilot.png)
  for service in backend metadata web; do
    docker inspect --format '{{.Image}}' "$(compose ps -q "$service")"
  done | diff -u "$STAGE/images-before" -
  test "$(curl -sS -o /dev/null -w '%{http_code}' "http://127.0.0.1:$PORT/healthz")" = 204
}

cd "$STAGE"
if PILOT_TEST_FAULT=build bash ./pilot.sh deploy; then exit 1; fi
test -e "$PILOT_TEST_CACHE.build-failed"
check_baseline

cd "$STAGE"
bash ./pilot.sh deploy
test "$(git -C "$RETRO_PILOT_ROOT" rev-parse HEAD)" = "$CANDIDATE"
curl -fsS "http://127.0.0.1:$PORT/readyz" | jq -e '.runtimeReady == true'
(cd "$RETRO_PILOT_ROOT" && sha256sum --quiet -c "$STAGE/user-data")
record="$(find "$STAGE/.portal-fixture-rp00-pilot" -name state -exec grep -lx active {} +)"
record="$(dirname "$record")"
if [[ -n "${RETRO_PILOT_UPGRADE_SHA:-}" && "$RETRO_PILOT_UPGRADE_SHA" != "$CANDIDATE" ]]; then
  upgrade_sha="$RETRO_PILOT_UPGRADE_SHA"
  active_paths=(.env catalog/admin-token games/roms/megadrive/pilot/nested games/roms/megadrive/pilot/nested/fixture.gen
    games/bios/ps1/pilot.bin public/covers/library/pilot.png public/screenshots/library/pilot.png)
  (
    cd "$RETRO_PILOT_ROOT"
    # Model ownership left by an SFTP import into the already active pilot.
    if ((EUID == 0)); then chown 12347:12346 games/roms/megadrive/pilot/nested/fixture.gen; fi
    chmod 2755 games/roms/megadrive/pilot/nested
    stat -c '%u:%g %a %n' "${active_paths[@]}"
  ) > "$STAGE/active-modes"
  bash ./pilot.sh upgrade "$upgrade_sha" "$record"
  verify_active() {
    local expected="$1"
    test "$(git -C "$RETRO_PILOT_ROOT" rev-parse HEAD)" = "$expected"
    cmp "$RETRO_PILOT_ROOT/docker-compose.override.yml" "$record/pilot-images.yml"
    for service in backend metadata web; do
      docker inspect --format '{{.Image}}' "$(compose ps -q "$service")"
    done | diff -u "$record/candidate-image-ids" -
    (
      cd "$RETRO_PILOT_ROOT"
      sha256sum --quiet -c "$STAGE/user-data"
      diff -u "$STAGE/active-modes" <(stat -c '%u:%g %a %n' "${active_paths[@]}")
    )
  }
  verify_active "$upgrade_sha"
  upgraded="$(find "$STAGE/.portal-fixture-rp00-pilot" -name candidate-sha -exec grep -lx "$upgrade_sha" {} +)"
  upgraded="$(dirname "$upgraded")"
  bash ./pilot.sh rollback "$upgraded"
  verify_active "$CANDIDATE"
  if PILOT_TEST_FAULT=readiness PILOT_TEST_EXPECT_SHA="$upgrade_sha" \
    bash ./pilot.sh upgrade "$upgrade_sha" "$record"; then exit 1; fi
  test -e "$PILOT_TEST_CACHE.readiness-failed"
  rm -- "$PILOT_TEST_CACHE.readiness-failed"
  verify_active "$CANDIDATE"
  echo 'Active pilot update kept the image IDs and survived both rollback paths.'
fi

if [[ "${RETRO_PILOT_RP002:-0}" == 1 ]]; then
  rp001=d97dbe73e3505fab51605324712553f87ca65e86
  rp002=9c03a699c4623f4971f1434fc9a8d13bca819999
  bash ./pilot.sh upgrade "$rp001" "$record"
  rp001_record="$(find "$STAGE/.portal-fixture-rp00-pilot" -name candidate-sha -exec grep -lx "$rp001" {} +)"
  rp001_record="$(dirname "$rp001_record")"
  # All durable bytes and permissions must survive, including a locally added
  # file in catalog and a SFTP-owned nested ROM.
  (
    cd "$RETRO_PILOT_ROOT"
    if ((EUID == 0)); then chown 12347:12346 games/roms/megadrive/pilot/nested/fixture.gen; fi
    printf 'RP002 durable auxiliary fixture\n' > catalog/rp002-preserve.bak
    chmod 0600 catalog/rp002-preserve.bak
    find .env catalog games/roms games/bios public/covers/library public/screenshots/library -type f -print0 |
      LC_ALL=C sort -z | xargs -0r sha256sum
  ) > "$STAGE/rp002-data"
  (
    cd "$RETRO_PILOT_ROOT"
    find .env catalog games/roms games/bios public/covers/library public/screenshots/library \
      -printf '%p\t%U:%G:%m:%y\0' | LC_ALL=C sort -z
  ) > "$STAGE/rp002-modes"
  curl -fsS "http://127.0.0.1:$PORT/api/games" | jq -cSe '.games|map(del(.public))|sort_by(.id)' > "$STAGE/rp002-catalog"
  check_rp002() {
    local expected="$1" snapshot="$2"
    test "$(git -C "$RETRO_PILOT_ROOT" rev-parse HEAD)" = "$expected"
    if [[ "$expected" == "$rp001" ]]; then
      cmp "$RETRO_PILOT_ROOT/docker-compose.override.yml" "$record/pilot-images.yml"
    else
      cmp "$RETRO_PILOT_ROOT/docker-compose.override.yml" "$snapshot/pilot-images.yml"
    fi
    for service in backend metadata web; do
      docker inspect --format '{{.Image}}' "$(compose ps -q "$service")"
    done | diff -u "$snapshot/candidate-image-ids" -
    (
      cd "$RETRO_PILOT_ROOT"
      sha256sum --quiet -c "$STAGE/rp002-data"
      find .env catalog games/roms games/bios public/covers/library public/screenshots/library \
        -printf '%p\t%U:%G:%m:%y\0' | LC_ALL=C sort -z
    ) | cmp "$STAGE/rp002-modes" -
    curl -fsS "http://127.0.0.1:$PORT/readyz" | jq -e '.ok and .runtimeReady'
    curl -fsS "http://127.0.0.1:$PORT/api/games" | jq -cSe '.games|map(del(.public))|sort_by(.id)' | cmp "$STAGE/rp002-catalog" -
  }
  check_rp002 "$rp001" "$rp001_record"
  # A genuine RP001 record has no independent pilot-images.yml.
  test ! -e "$rp001_record/pilot-images.yml"
  if bash ./pilot.sh upgrade-rp002 "$record"; then exit 1; fi
  check_rp002 "$rp001" "$rp001_record"
  cp "$RETRO_PILOT_ROOT/docker-compose.override.yml" "$STAGE/rp001-override"
  printf '\n# deliberately changed test override\n' >> "$RETRO_PILOT_ROOT/docker-compose.override.yml"
  if bash ./pilot.sh upgrade-rp002 "$rp001_record"; then exit 1; fi
  cat "$STAGE/rp001-override" > "$RETRO_PILOT_ROOT/docker-compose.override.yml"
  check_rp002 "$rp001" "$rp001_record"
  echo 'PASS RP002 rejects incorrect snapshot and modified override before stopping'
  rm -f "$PILOT_TEST_CACHE.build-failed"
  if PILOT_TEST_FAULT=build bash ./pilot.sh upgrade-rp002 "$rp001_record"; then exit 1; fi
  test -e "$PILOT_TEST_CACHE.build-failed"
  check_rp002 "$rp001" "$rp001_record"
  echo 'PASS RP002 build failure leaves RP001 running'
  bash ./pilot.sh upgrade-rp002 "$rp001_record"
  rp002_record="$(find "$STAGE/.portal-fixture-rp00-pilot" -name state -exec grep -lx active {} + |
    while IFS= read -r state; do
      dir="$(dirname "$state")"
      if [[ "$(<"$dir/candidate-sha")" == "$rp002" ]]; then printf '%s\n' "$dir"; fi
    done)"
  test -n "$rp002_record"
  check_rp002 "$rp002" "$rp002_record"
  test "$(head -n1 "$rp002_record/candidate-image-ids")" != "$(head -n1 "$rp001_record/candidate-image-ids")"
  test "$(tail -n1 "$rp002_record/candidate-image-ids")" = "$(tail -n1 "$rp001_record/candidate-image-ids")"
  echo 'PASS RP002 new backend image, retained web, catalog and durable bytes/permissions'
  docker image rm "$( <"$rp002_record/tag" ):old-backend" >/dev/null
  bash ./pilot.sh rollback "$rp002_record"
  grep -qx rolled-back "$rp002_record/state"
  check_rp002 "$rp001" "$rp001_record"
  echo 'PASS RP002 manual rollback with archived image reload'
  if bash ./pilot.sh rollback "$rp002_record"; then exit 1; fi
  check_rp002 "$rp001" "$rp001_record"
  rm -f "$PILOT_TEST_CACHE.readiness-failed"
  if PILOT_TEST_FAULT=readiness PILOT_TEST_EXPECT_SHA="$rp002" \
    bash ./pilot.sh upgrade-rp002 "$rp001_record" > "$STAGE/rp002-automatic.log" 2>&1; then
    cat "$STAGE/rp002-automatic.log"
    exit 1
  fi
  cat "$STAGE/rp002-automatic.log"
  test -e "$PILOT_TEST_CACHE.readiness-failed"
  check_rp002 "$rp001" "$rp001_record"
  grep -Fq 'Automatic rollback completed; deployment remains failed.' "$STAGE/rp002-automatic.log"
  ! grep -Fq 'ROLLBACK INCOMPLETE' "$STAGE/rp002-automatic.log"
  # Both RP002 attempts with a verified snapshot must be terminal,
  # including the one executed from a nonzero EXIT trap.
  rp002_rolled=0
  for candidate_file in "$STAGE/.portal-fixture-rp00-pilot"/pilot.*/candidate-sha; do
    if [[ "$(<"$candidate_file")" == "$rp002" ]]; then
      snapshot_dir="$(dirname "$candidate_file")"
      if [[ -f "$snapshot_dir/state" ]]; then
        grep -qx rolled-back "$snapshot_dir/state"
        rp002_rolled=$((rp002_rolled + 1))
      fi
    fi
  done
  test "$rp002_rolled" -eq 2
  echo 'PASS RP002 automatic readiness rollback and durable terminal state'
  # Return to the original pilot to exercise the legacy rollback cases.
  rm -f "$RETRO_PILOT_ROOT/catalog/rp002-preserve.bak"
  bash ./pilot.sh rollback "$rp001_record"
  test "$(git -C "$RETRO_PILOT_ROOT" rev-parse HEAD)" = "$CANDIDATE"
fi

# Force restoration from the exported image archive.
docker image rm "$(<"$record/tag"):old-backend" >/dev/null
bash ./pilot.sh rollback "$record"
grep -qx rolled-back "$record/state"
check_baseline

# The previous-image override is used only for the rollback invocation.
# Recreate normal baseline containers before testing a fresh pilot attempt.
compose up -d --force-recreate --no-build --pull never >/dev/null
curl -fsS --retry 8 --retry-all-errors --retry-delay 1 "http://127.0.0.1:$PORT/healthz" >/dev/null
cd "$STAGE"
if PILOT_TEST_FAULT=readiness PILOT_TEST_EXPECT_SHA="$CANDIDATE" bash ./pilot.sh deploy; then exit 1; fi
test -e "$PILOT_TEST_CACHE.readiness-failed"
check_baseline
test -z "$(find "$STAGE/.portal-fixture-rp00-pilot" -name state -exec grep -lx snapshot-verified {} +)"
test "$(find "$STAGE/.portal-fixture-rp00-pilot" -name state -exec grep -lx rolled-back {} + | wc -l)" -ge 2
echo 'Pilot upgrade, manual rollback with image reload, build failure, and automatic readiness rollback verified.'
