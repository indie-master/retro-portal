#!/usr/bin/env bash
set -Eeuo pipefail
umask 077
# Run only on a disposable GitHub Actions checkout; never touch a live stack.
[[ "${GITHUB_ACTIONS:-}" == true && "${RP02_DISPOSABLE_RUNTIME:-}" == 1 ]]
[[ "$(realpath "$PWD")" == "$(realpath "$GITHUB_WORKSPACE")" ]]
[[ -d emulatorjs/data && -n "${RUNNER_TEMP:-}" ]]
source_root=$PWD
work=$(mktemp -d "$RUNNER_TEMP/rp02-runtime-XXXXXX")
project="rp02runtime-$GITHUB_RUN_ID-$GITHUB_RUN_ATTEMPT"
backup=$(mktemp -d "$RUNNER_TEMP/rp02-backup-XXXXXX")
export ADMIN_TOKEN="$(openssl rand -hex 32)"
export RP02_DB_PASSWORD="$(openssl rand -hex 32)"
export RP02_RUNTIME_DB=rp02_import_browser
export RETRO_PORTAL_URL=http://retro.localhost:18091
export NODE_PATH="$RUNNER_TEMP/retro-playwright/node_modules"
export PSX_FIXTURES="$RUNNER_TEMP/retro-psx-fixtures"
webkit_container="rp02-webkit-$GITHUB_RUN_ID-$GITHUB_RUN_ATTEMPT"
echo 'RETRO PORTAL · Isolated PostgreSQL runtime'
git archive HEAD | tar -x -C "$work"
# Archive extraction uses the restrictive umask; restore read permissions for
# the separate Nginx UID without widening secret/token files.
chmod -R a+rX "$work"
cp -a emulatorjs/. "$work/emulatorjs/"
test -r "$work/emulatorjs/data/loader.js"
test -r "$work/emulatorjs/data/version.json"
cd "$work"
cat > .env <<EOF
PORT=18091
BIND_ADDR=127.0.0.1
PUID=$(id -u)
PGID=$(id -g)
ADMIN_TOKEN=$ADMIN_TOKEN
THEGAMESDB_API_KEY=
WIKIPEDIA_METADATA=0
AUTO_METADATA=0
ALLOW_ZIP_ROMS=0
EOF
compose=(docker compose -p "$project" -f docker-compose.yml -f docker-compose.rp02-db.yml -f docker-compose.rp02-runtime.yml)
cleanup(){
  local status=$?
  trap - EXIT
  if ((status)); then "${compose[@]}" logs --tail=80 backend postgres web >&2 || true; fi
  docker rm -f "$webkit_container" >/dev/null 2>&1 || true
  "${compose[@]}" down -v --remove-orphans >/dev/null 2>&1 || status=1
  cd "$source_root"
  rm -rf -- "$work" "$backup"
  exit "$status"
}
trap cleanup EXIT
# Runtime input stays immutable after initial import.
cp catalog/games.json catalog/runtime-games.json
# Original generated HLE test guests only; set empty BIOS list in the
# immutable source before import so the runtime never edits the JSON file.
node --input-type=module <<'NODE'
import fs from 'node:fs/promises';
import crypto from 'node:crypto';
const file='catalog/runtime-games.json', catalog=JSON.parse(await fs.readFile(file,'utf8'));
for(const [index,format] of ['chd','pbp'].entries()){
  const name='rp001-'+format, bytes=await fs.readFile(process.env.PSX_FIXTURES+'/'+name+'.'+format);
  const digest=crypto.createHash('sha256').update(bytes).digest('hex');
  const rom='ps1/'+name+'-'+digest.slice(0,12)+'.'+format;
  await fs.mkdir('games/roms/ps1',{recursive:true});
  await fs.writeFile('games/roms/'+rom,bytes,{mode:0o644});await fs.chmod('games/roms/'+rom,0o644);
  catalog.games.push({id:name,gameId:760001+index,title:'Generated HLE '+format,system:'PlayStation',
    engine:'emulatorjs',core:'psx',rom,bios:[],demo:true,public:true,enabled:true});
}
await fs.writeFile(file,JSON.stringify(catalog));
NODE
chmod 0644 catalog/runtime-games.json
mkdir -p games/roms games/bios public/covers/library public/screenshots/library
chmod 0755 games/roms games/bios public/covers/library public/screenshots/library
"${compose[@]}" up -d --wait --wait-timeout 100 postgres
"${compose[@]}" build migrate backend
import_database(){
  local db=$1 snapshot=$2
  "${compose[@]}" exec -T postgres sh -ec 'export PGPASSWORD="$POSTGRES_PASSWORD"; createdb -h 127.0.0.1 -U "$POSTGRES_USER" "$1"' sh "$db"
  "${compose[@]}" run --rm -T -e RP_DB_NAME="$db" migrate
  "${compose[@]}" run --rm -T -e RP_DB_NAME="$db" --user "$(id -u):$(id -g)" -v "$snapshot:/snapshot:ro" migrate node db/import-cli.js import runtime /snapshot >/dev/null
}
wait_ready(){
  for i in $(seq 1 40); do
    if curl -fsS "$RETRO_PORTAL_URL/readyz" | jq -e '.ok' >/dev/null; then return 0; fi
    sleep 1
  done
  curl -sS "$RETRO_PORTAL_URL/readyz" >&2 || true
  curl -sSI "$RETRO_PORTAL_URL/emulatorjs/data/loader.js" >&2 || true
  return 1
}
# Only this isolated project is touched. A legacy writer is never running
# during import, or alongside a PostgreSQL writer.
legacy=(docker compose -p "$project" -f docker-compose.yml)
printf '%s\n' "$ADMIN_TOKEN" > catalog/admin-token
chmod 0600 catalog/admin-token
mkdir -p games/bios/nested games/roms/nested public/covers/library/nested public/screenshots/library/nested
printf 'fixture: not executable firmware\n' > games/bios/nested/retained.bin
printf 'fixture: not an executable ROM\n' > games/roms/nested/retained.gen
printf 'fixture cover\n' > public/covers/library/nested/retained.txt
printf 'fixture screenshot\n' > public/screenshots/library/nested/retained.txt
chmod 0755 games/bios/nested games/roms/nested public/covers/library/nested public/screenshots/library/nested
chmod 0640 games/bios/nested/retained.bin games/roms/nested/retained.gen
chmod 0644 public/covers/library/nested/retained.txt public/screenshots/library/nested/retained.txt
# Keep the fixture files and directories (including unreferenced assets).
# shellcheck source=/dev/null
source scripts/rp02-cutover-rehearsal.sh
rp02_rehearse_cutover
original=$(sha256sum catalog/runtime-games.json)
"${compose[@]}" up -d backend web
wait_ready
echo 'PASS: recovered PostgreSQL backend ready; starting real browser and Range checks'
timeout --kill-after=15s 8m node tests/emulator-browser-smoke.cjs
timeout --kill-after=15s 8m node tests/mobile-psx-browser-smoke.cjs chromium
timeout --kill-after=15s 8m docker run --rm --init --network host --name "$webkit_container" \
  --shm-size=512m -e LIBGL_ALWAYS_SOFTWARE=1 -e GALLIUM_DRIVER=llvmpipe \
  --add-host retro.localhost:127.0.0.1 --user "$(id -u):$(id -g)" -e HOME=/tmp \
  -e NODE_PATH=/opt/retro-playwright/node_modules -e PSX_FIXTURES=/fixtures \
  -e RETRO_PORTAL_URL -e RP02_DISPOSABLE_RUNTIME \
  --mount "type=bind,src=$work,dst=/work" \
  --mount "type=bind,src=$RUNNER_TEMP/retro-playwright,dst=/opt/retro-playwright,readonly" \
  --mount "type=bind,src=$PSX_FIXTURES,dst=/fixtures,readonly" \
  --workdir /work "$WEBKIT_IMAGE" node tests/mobile-psx-browser-smoke.cjs webkit
test "$(sha256sum catalog/runtime-games.json)" = "$original"
# Restart verifies committed catalog persistence, not JSON fallback.
"${compose[@]}" restart backend
wait_ready
curl -fsS "$RETRO_PORTAL_URL/api/games" | jq -e '.games|length>0' >/dev/null
for size in 30 100 500; do
  "${compose[@]}" stop backend >/dev/null
  snapshot=$(mktemp -d "$RUNNER_TEMP/rp02-load-XXXXXX")
  chmod 0755 "$snapshot"
  node tests/rp02-pg-load.mjs seed "$size" "$snapshot"
  chmod -R a+rX "$snapshot"
  export RP02_RUNTIME_DB="rp02_import_load_$size"
  import_database "$RP02_RUNTIME_DB" "$snapshot"
  rm -rf -- "$snapshot"
  "${compose[@]}" up -d --force-recreate backend web
  wait_ready
  backend_id=$("${compose[@]}" ps -q backend)
  postgres_id=$("${compose[@]}" ps -q postgres)
  test "$(docker inspect -f '{{.HostConfig.Memory}} {{.HostConfig.NanoCpus}}' "$backend_id")" = '268435456 1000000000'
  test "$(docker inspect -f '{{.HostConfig.Memory}} {{.HostConfig.NanoCpus}}' "$postgres_id")" = '268435456 1000000000'
  export RP02_LOAD_CONTAINERS="$backend_id $postgres_id"
  node tests/rp02-pg-load.mjs measure "$size"
done
test "$(sha256sum catalog/runtime-games.json)" = "$original"
echo 'PASS: real PostgreSQL browser, unchanged JSON source, constrained 30/100/500 load and sustained resource sampling'
