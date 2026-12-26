#!/usr/bin/env bash
# Sourced only inside the disposable runtime test. No production entry point.
rp02_rehearse_cutover() {
  [[ "${GITHUB_ACTIONS:-}" == true && "${RP02_DISPOSABLE_RUNTIME:-}" == 1 &&
     "$PWD" == "$work" && "$project" == rp02runtime-* &&
     "$RETRO_PORTAL_URL" == http://retro.localhost:18091 ]]
  local target=$RP02_RUNTIME_DB legacy_manifest="$backup/legacy.manifest"
  local roots=(.env catalog games public/covers public/screenshots)
  local bearer="Authorization: Bearer $ADMIN_TOKEN"
  phase() { printf 'RETRO PORTAL · Migration rehearsal | %s/7 | %s\n' "$1" "$2"; }
  inventory() { python3 -B scripts/rp02-backup-manifest.py "$1"; }
  stop_writers() {
    "${compose[@]}" stop web backend metadata >/dev/null
    # Fail closed if any service capable of writes is still running.
    local running
    running=$("${compose[@]}" ps --status running --services)
    if grep -Ex 'web|backend|metadata' <<<"$running"; then return 1; fi
  }
  save_files() {
    local name=$1
    inventory "$work" > "$backup/$name.manifest"
    tar -cf "$backup/$name.tar" "${roots[@]}"
    inventory "$work" > "$backup/$name.after"
    cmp "$backup/$name.manifest" "$backup/$name.after"
    (cd "$backup"; sha256sum "$name.tar" > "$name.sha256"; sha256sum -c "$name.sha256" >/dev/null)
    mkdir "$backup/$name.verify"
    tar --same-permissions -xf "$backup/$name.tar" -C "$backup/$name.verify"
    inventory "$backup/$name.verify" > "$backup/$name.restored"
    cmp "$backup/$name.manifest" "$backup/$name.restored"
  }
  catalog() {
    curl -fsS --max-time 20 "$RETRO_PORTAL_URL/api/games" | jq -S . > "$backup/$1.public"
    curl -fsS --max-time 20 -H "$bearer" "$RETRO_PORTAL_URL/api/admin/games" | jq -S . > "$backup/$1.admin"
    test "$(curl -sS --max-time 20 -o /dev/null -w '%{http_code}' "$RETRO_PORTAL_URL/api/admin/games")" = 401
    test "$(curl -sS --max-time 20 -o /dev/null -w '%{http_code}' -H 'Authorization: Bearer incorrect' "$RETRO_PORTAL_URL/api/admin/games")" = 401
  }
  same_catalog() {
    cmp "$backup/$1.public" "$backup/$2.public"
    cmp "$backup/$1.admin" "$backup/$2.admin"
  }
  db() {
    "${compose[@]}" exec -T postgres sh -ec 'export PGPASSWORD="$POSTGRES_PASSWORD"; exec "$@"' sh "$@"
  }
  phase 1 'Legacy JSON baseline and authenticated API'
  "${legacy[@]}" up -d --force-recreate backend web
  wait_ready
  catalog legacy
  local id
  id=$(jq -er '.games[] | select(.id=="rp001-chd") | .id' "$backup/legacy.public")
  curl -fsS --max-time 20 -X POST "$RETRO_PORTAL_URL/api/play/$id" | jq -e '.ok' >/dev/null
  stop_writers
  test "$(stat -c %a catalog/stats.json)" = 600
  jq -e --arg id "$id" '.launches | length == 1 and .[0].gameId == $id' catalog/stats.json >/dev/null
  phase 2 'Quiescent filesystem backup and independent extraction'
  save_files legacy
  # Use a separate uninitialized database to prove readiness fails without an
  # imported catalog. No public traffic or PG writes are permitted here.
  phase 3 'Injected pre-activation failure; recover legacy'
  export RP02_RUNTIME_DB=rp02_import_uninitialized
  db createdb -h 127.0.0.1 -U rp02_admin "$RP02_RUNTIME_DB"
  "${compose[@]}" run --rm -T -e RP_DB_NAME="$RP02_RUNTIME_DB" migrate
  "${compose[@]}" up -d --force-recreate backend web
  for _ in {1..5}; do
    if curl -fsS --max-time 3 "$RETRO_PORTAL_URL/readyz" >/dev/null 2>&1; then
      echo 'FAIL: uninitialized PostgreSQL unexpectedly ready' >&2
      return 1
    fi
    sleep 1
  done
  "${compose[@]}" logs --no-color backend > "$backup/failed-backend.log"
  grep -q 'catalog-unavailable' "$backup/failed-backend.log"
  stop_writers
  "${legacy[@]}" up -d --force-recreate backend web
  wait_ready
  catalog legacy_recovered
  same_catalog legacy legacy_recovered
  stop_writers
  inventory "$work" > "$backup/legacy.recovered"
  cmp "$legacy_manifest" "$backup/legacy.recovered"
  phase 4 'Import verified quiescent source and verify idempotence'
  export RP02_RUNTIME_DB=$target
  import_database "$target" "$work"
  "${compose[@]}" run --rm -T -e RP_DB_NAME="$target" --user "$(id -u):$(id -g)" -v "$work:/snapshot:ro" migrate node db/import-cli.js import runtime /snapshot > "$backup/repeat.json"
  jq -e '.status == "unchanged"' "$backup/repeat.json" >/dev/null
  inventory "$work" > "$backup/legacy.after-import"
  cmp "$legacy_manifest" "$backup/legacy.after-import"
  phase 5 'Activate PostgreSQL and verify legacy API parity'
  "${compose[@]}" up -d --force-recreate backend web
  wait_ready
  catalog postgres
  same_catalog legacy postgres
  # Record a real post-cutover mutation; do not revert to stale JSON.
  curl -fsS --max-time 20 -X POST "$RETRO_PORTAL_URL/api/play/$id" | jq -e '.ok' >/dev/null
  printf 'post-cutover synthetic BIOS fixture' > "$backup/new-bios"
  curl -fsS --max-time 20 -H "$bearer" -H 'X-System: ps1' -H 'X-File-Name: rp02-rehearsal.bin' -H 'X-Bios-Name: rp02-rehearsal.bin' --data-binary @"$backup/new-bios" "$RETRO_PORTAL_URL/api/admin/upload/bios" > "$backup/upload.json"
  cmp "$backup/new-bios" games/bios/ps1/rp02-rehearsal.bin
  stop_writers
  if "${compose[@]}" run --rm -T -e RP_DB_NAME="$target" --user "$(id -u):$(id -g)" -v "$work:/snapshot:ro" migrate node db/import-cli.js import runtime /snapshot > "$backup/active-import.log" 2>&1; then
    echo 'FAIL: activated database accepted stale JSON import' >&2
    return 1
  fi
  grep -q RUNTIME_ALREADY_ACTIVATED "$backup/active-import.log"
  phase 6 'Coordinated post-write database and filesystem backup' 
  "${compose[@]}" run --rm -T -e RP_DB_NAME="$target" migrate node db/test/snapshot.js > "$backup/postgres.json"
  jq -e '[.daily_launch_counts[].launches | tonumber] | add == 2' "$backup/postgres.json" >/dev/null
  jq -e '.bios_assets | any(.path == "ps1/rp02-rehearsal.bin")' "$backup/postgres.json" >/dev/null
  db pg_dump -Fc -h 127.0.0.1 -U rp02_admin "$target" > "$backup/postgres.dump"
  (cd "$backup"; sha256sum postgres.dump > postgres.sha256; sha256sum -c postgres.sha256 >/dev/null)
  save_files postgres
  # Restoring this generation into a fresh database is safe after PG writes.
  export RP02_RUNTIME_DB=rp02_import_recovered
  db createdb -h 127.0.0.1 -U rp02_admin "$RP02_RUNTIME_DB"
  db pg_restore --exit-on-error --single-transaction -h 127.0.0.1 -U rp02_admin -d "$RP02_RUNTIME_DB" < "$backup/postgres.dump"
  "${compose[@]}" run --rm -T -e RP_DB_NAME="$RP02_RUNTIME_DB" migrate node db/test/snapshot.js > "$backup/restored.json"
  cmp "$backup/postgres.json" "$backup/restored.json"
  phase 7 'Restore matching asset generation; restart and verify'
  # Keep the pre-restore tree privately until completion; never restore over a
  # live backend. The old database remains intact until disposable cleanup.
  mkdir "$backup/pre-restore"
  for relative in "${roots[@]}"; do
    mkdir -p "$backup/pre-restore/$(dirname "$relative")"
    mv "$relative" "$backup/pre-restore/$relative"
  done
  tar --same-permissions -xf "$backup/postgres.tar"
  inventory "$work" > "$backup/live-restored"
  cmp "$backup/postgres.manifest" "$backup/live-restored"
  "${compose[@]}" up -d --force-recreate backend web
  wait_ready
  catalog restored
  same_catalog postgres restored
  cmp "$backup/new-bios" games/bios/ps1/rp02-rehearsal.bin
  echo 'PASS: legacy recovery, import repeat, custom token, catalog identity, coordinated post-write restore'
}
