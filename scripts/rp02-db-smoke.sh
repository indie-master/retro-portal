#!/usr/bin/env bash
set -euo pipefail
umask 077
cd "$(dirname "$0")/.."
# Always new project and volumes; never use the live or caller-selected project.
project="rp02test-$(date +%s)-$$"
export RP02_DB_PASSWORD="$(openssl rand -hex 32)"
work="$(mktemp -d)"
compose=(docker compose -p "$project" -f docker-compose.rp02-db.yml)
cleanup() {
  local status=$?
  trap - EXIT
  if (( status != 0 )); then
    echo "RETRO PORTAL · PostgreSQL integration | FAIL; isolated service logs follow" >&2
    "${compose[@]}" logs --tail=80 postgres >&2 || true
  fi
  "${compose[@]}" down -v --remove-orphans >/dev/null 2>&1 || status=1
  rm -rf -- "$work"
  exit "$status"
}
trap cleanup EXIT
echo 'RETRO PORTAL · PostgreSQL integration'
"${compose[@]}" build migrate
"${compose[@]}" up -d --wait --wait-timeout 100 postgres
cid="$("${compose[@]}" ps -q postgres)"
test "$("${compose[@]}" exec -T postgres id -u)" = 999
test "$(docker inspect -f '{{len .HostConfig.PortBindings}}' "$cid")" = 0
test "$(docker network inspect -f '{{.Internal}}' "${project}_database")" = true
"${compose[@]}" run --rm -T migrate sh -ec 'test "$(id -u)" = 1000; node --test db/test/integration.test.js'
"${compose[@]}" run --rm -T migrate
"${compose[@]}" run --rm -T migrate node db/test/snapshot.js > "$work/source.json"
"${compose[@]}" exec -T postgres sh -ec 'export PGPASSWORD="$POSTGRES_PASSWORD"; pg_dump -Fc -h 127.0.0.1 -U "$POSTGRES_USER" "$POSTGRES_DB"' > "$work/schema.dump"
test -s "$work/schema.dump"
(cd "$work"; sha256sum schema.dump > schema.dump.sha256; sha256sum -c schema.dump.sha256)
"${compose[@]}" exec -T postgres sh -ec 'export PGPASSWORD="$POSTGRES_PASSWORD"; createdb -h 127.0.0.1 -U "$POSTGRES_USER" rp02_restore'
"${compose[@]}" exec -T postgres sh -ec 'export PGPASSWORD="$POSTGRES_PASSWORD"; pg_restore --exit-on-error --single-transaction -h 127.0.0.1 -U "$POSTGRES_USER" -d rp02_restore' < "$work/schema.dump"
"${compose[@]}" run --rm -T -e RP_DB_NAME=rp02_restore migrate
"${compose[@]}" run --rm -T -e RP_DB_NAME=rp02_restore migrate node db/test/snapshot.js > "$work/restored.json"
cmp "$work/source.json" "$work/restored.json"
printf '%s\n' 'PASS: non-root internal network, concurrent migrations, checksum drift, rollback, constraints, optimistic concurrency, pg_dump/pg_restore and exact logical snapshot.'


# Import only into newly created separate databases; CI checkout is read-only.
for name in runtime template preset nonempty restored reader write http; do
  "${compose[@]}" exec -T postgres sh -ec 'export PGPASSWORD="$POSTGRES_PASSWORD"; createdb -h 127.0.0.1 -U "$POSTGRES_USER" "$1"' sh "rp02_import_$name"
done
"${compose[@]}" run --rm -T -v "$PWD:/bundled:ro" migrate node --test db/test/inventory.test.js db/test/import.test.js db/test/catalog-reader.test.js db/test/runtime-repository.test.js db/test/runtime-http.test.js
"${compose[@]}" run --rm -T -e RP_DB_NAME=rp02_import_template migrate node db/test/snapshot.js > "$work/import-source.json"
"${compose[@]}" exec -T postgres sh -ec 'export PGPASSWORD="$POSTGRES_PASSWORD"; pg_dump -Fc -h 127.0.0.1 -U "$POSTGRES_USER" rp02_import_template' > "$work/import.dump"
test -s "$work/import.dump"
(cd "$work"; sha256sum import.dump > import.dump.sha256; sha256sum -c import.dump.sha256)
"${compose[@]}" exec -T postgres sh -ec 'export PGPASSWORD="$POSTGRES_PASSWORD"; pg_restore --exit-on-error --single-transaction -h 127.0.0.1 -U "$POSTGRES_USER" -d rp02_import_restored' < "$work/import.dump"
"${compose[@]}" run --rm -T -e RP_DB_NAME=rp02_import_restored -v "$PWD:/bundled:ro" migrate node db/import-cli.js import template /bundled > "$work/repeat.json"
python3 - "$work/repeat.json" <<'ENDPY'
import json, sys
assert json.load(open(sys.argv[1]))['status'] == 'unchanged'
ENDPY
"${compose[@]}" run --rm -T -e RP_DB_NAME=rp02_import_restored migrate node db/test/snapshot.js > "$work/import-restored.json"
cmp "$work/import-source.json" "$work/import-restored.json"
echo 'PASS: actual bundled imports, interrupted transaction recovery, deterministic repeat, verified imported DB restore.'

# Verify an actual post-write runtime database, including order, activation and
# drained file intents, through an independent logical restore.
"${compose[@]}" run --rm -T -e RP_DB_NAME=rp02_import_write migrate node db/test/snapshot.js > "$work/write-source.json"
"${compose[@]}" exec -T postgres sh -ec 'export PGPASSWORD="$POSTGRES_PASSWORD"; pg_dump -Fc -h 127.0.0.1 -U "$POSTGRES_USER" rp02_import_write' > "$work/write.dump"
test -s "$work/write.dump"
(cd "$work"; sha256sum write.dump > write.dump.sha256; sha256sum -c write.dump.sha256)
"${compose[@]}" exec -T postgres sh -ec 'export PGPASSWORD="$POSTGRES_PASSWORD"; createdb -h 127.0.0.1 -U "$POSTGRES_USER" rp02_write_restore'
"${compose[@]}" exec -T postgres sh -ec 'export PGPASSWORD="$POSTGRES_PASSWORD"; pg_restore --exit-on-error --single-transaction -h 127.0.0.1 -U "$POSTGRES_USER" -d rp02_write_restore' < "$work/write.dump"
"${compose[@]}" run --rm -T -e RP_DB_NAME=rp02_write_restore migrate node db/test/snapshot.js > "$work/write-restored.json"
cmp "$work/write-source.json" "$work/write-restored.json"
echo 'PASS: actual post-write logical database restore'
