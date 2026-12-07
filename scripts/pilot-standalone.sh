#!/usr/bin/env bash
# Run from a copy outside the checkout. This controller is newer than the deployed SHA.
set -Eeuo pipefail
umask 077

INITIAL_BASE=81c75265d2692c4925e66df33727107a7bacb175
INITIAL_PILOT=aeae08c826491fca602685d4c3939936527c310e
BASE=$INITIAL_BASE
CANDIDATE=$INITIAL_PILOT
PR_REF=refs/pull/31/head
action="${1:-}"
root="${RETRO_PILOT_ROOT:-/opt/retro-portal}"
record=""
active_record=""
phase=preflight

die() { printf 'RP-00 pilot: %s\n' "$*" >&2; exit 1; }
log() { printf 'RP-00 pilot: %s\n' "$*"; }

case "$action" in
  deploy) [[ $# == 1 ]] || die 'Usage: pilot-standalone.sh deploy' ;;
  upgrade)
    [[ $# == 3 && "$2" =~ ^[0-9a-f]{40}$ && "$2" != "$INITIAL_PILOT" ]] ||
      die 'Usage: pilot-standalone.sh upgrade TARGET_FULL_SHA ACTIVE_PILOT_BACKUP'
    BASE=$INITIAL_PILOT
    CANDIDATE=$2
    active_record=$3
    ;;
  rollback)
    [[ $# == 2 ]] || die 'Usage: pilot-standalone.sh rollback BACKUP_DIRECTORY'
    record=$2
    ;;
  *) die 'Usage: pilot-standalone.sh deploy | upgrade TARGET_FULL_SHA ACTIVE_PILOT_BACKUP | rollback BACKUP_DIRECTORY' ;;
esac
[[ "$root" == /* && "$root" != / && "$root" == "$(realpath -ms -- "$root")" &&
   "$root" == "$(realpath -m -- "$root")" ]] || die 'Expected an absolute, non-symlink checkout path.'
if [[ "$root" == /opt/retro-portal && $EUID != 0 ]]; then die 'Run as root.'; fi
cd /
parent="$(dirname "$root")"
leaf="$(basename "$root")"
store="$parent/.$leaf-rp00-pilot"
mkdir -p -m 0700 -- "$store"
[[ ! -L "$store" && "$(stat -c '%u:%a' "$store")" == "$EUID:700" ]] ||
  die 'The pilot backup directory must belong to the operator and have mode 0700.'
[[ ! -L "$store/lock" ]] || die 'Unexpected lock symlink.'
exec 9>"$store/lock"
flock -xn 9 || die 'Another pilot operation is running.'
docker_host="${DOCKER_HOST:-}"
if [[ -z "$docker_host" || -n "${DOCKER_CONTEXT:-}" ]]; then
  docker_host="$(docker context inspect --format '{{.Endpoints.docker.Host}}')"
fi
[[ "$docker_host" == unix://* ]] || die 'Use a local Docker Engine on a Unix socket.'
unset COMPOSE_FILE COMPOSE_PROJECT_NAME COMPOSE_PROFILES COMPOSE_ENV_FILES
# Resolve the same settings on a later rollback, even from a different shell.
unset PORT BIND_ADDR PUID PGID ADMIN_TOKEN THEGAMESDB_API_KEY WIKIPEDIA_METADATA \
  AUTO_METADATA AUTO_METADATA_OVERWRITE AUTO_METADATA_INTERVAL AUTO_METADATA_BATCH ALLOW_ZIP_ROMS MAX_UPLOAD_BYTES
export COMPOSE_DISABLE_ENV_FILE=0

compose() {
  local -a config=(-f "$root/docker-compose.yml")
  local -a project_option=()
  [[ ! -f "$root/docker-compose.override.yml" ]] || config+=(-f "$root/docker-compose.override.yml")
  [[ -z "${project:-}" ]] || project_option=(--project-name "$project")
  docker compose --project-directory "$root" "${project_option[@]}" --env-file "$root/.env" "${config[@]}" "$@"
}

git_at() { git -C "$root" "$@"; }

wait_http() {
  local mode="$1" attempt code='' endpoint=healthz
  if [[ "$mode" == ready ]]; then endpoint=readyz; fi
  for ((attempt=0; attempt<20; attempt++)); do
    if [[ "$mode" == ready ]]; then
      if curl -fsS --max-time 4 "$url/readyz" 2>/dev/null |
        jq -e '.ok == true and .runtimeReady == true' >/dev/null; then return; fi
    else
      code="$(curl -sS --max-time 4 -o /dev/null -w '%{http_code}' "$url/healthz" 2>/dev/null)" || code='connection failure'
      if [[ "$code" == 204 ]]; then return 0; fi
    fi
    sleep 1
  done
  printf 'RP-00 pilot: %s did not become ready (%s).\n' "$endpoint" "${code:-invalid or unavailable response}" >&2
  return 1
}

auth_status() {
  compose exec -T metadata node --input-type=module - <<'JS'
import fs from 'node:fs/promises';
const token = process.env.ADMIN_TOKEN ||
  await fs.readFile('/data/admin-token', 'utf8').then(value => value.trim()).catch(() => '');
for (const base of ['http://backend:3000', 'http://web']) {
  try {
    const response = await fetch(new URL('/api/admin/status', base), {
      headers: token ? { Authorization: `Bearer ${token}` } : {},
      signal: AbortSignal.timeout(3000)
    });
    const body = await response.json().catch(() => ({}));
    console.log(response.status === 200 && body.ok === true ? '200' : `status-${response.status}`);
  } catch {
    console.log('unavailable');
  }
}
JS
}

wait_auth() {
  local expected="$1" attempt actual=''
  for ((attempt=0; attempt<8; attempt++)); do
    actual="$(auth_status 2>/dev/null)" || actual='exec-failed'
    if [[ "$actual" == "$expected" ]]; then return 0; fi
    sleep 1
  done
  printf 'RP-00 pilot: admin probes expected %q, got %q (backend, Nginx).\n' "$expected" "$actual" >&2
  return 1
}

image_ids() {
  local service container
  for service in backend metadata web; do
    container="$(compose ps -q "$service")" || return 1
    [[ -n "$container" && "$container" != *$'\n'* ]] || return 1
    docker inspect --format '{{.Image}}' "$container" || return 1
  done
}

write_pins() {
  local file="$1" backend="$2" worker="$3" web="$4"
  cat > "$file" <<YAML
services:
  backend:
    build: !reset null
    image: $backend
    pull_policy: never
  metadata:
    build: !reset null
    image: $worker
    pull_policy: never
  web:
    image: $web
    pull_policy: never
YAML
}

archive() {
  tar --acls --xattrs --xattrs-include='*' --selinux --numeric-owner "$@"
}

verify_data() {
  (
    cd "$root"
    sha256sum --quiet -c "$record/user-data.sha256"
  )
}

restore() {
  local temp displaced state recovered_root i
  local -a restore_options=() original_refs=()
  log "Restoring from $record."
  cd "$record" || return 1
  sha256sum --quiet -c checkout.tar.sha256 || return 1
  if ! docker image inspect "$tag:old-backend" "$tag:old-metadata" "$tag:old-web" >/dev/null 2>&1 ||
     ! cmp -s old-image-ids <(docker image inspect --format '{{.Id}}' \
        "$tag:old-backend" "$tag:old-metadata" "$tag:old-web"); then
    sha256sum --quiet -c images.tar.sha256 || return 1
    docker image load --input images.tar >/dev/null || return 1
  fi
  cmp -s old-image-ids <(docker image inspect --format '{{.Id}}' \
    "$tag:old-backend" "$tag:old-metadata" "$tag:old-web") || return 1

  temp="$(mktemp -d "$record/restore.XXXXXX")" || return 1
  recovered_root="$temp/$leaf"
  local owner_flags=()
  if ((EUID == 0)); then owner_flags=(--same-owner); fi
  archive --extract --same-permissions "${owner_flags[@]}" --file checkout.tar --directory "$temp" || return 1
  archive --compare --file checkout.tar --directory "$temp" || return 1
  state="$(git -C "$recovered_root" rev-parse HEAD)" || return 1
  [[ "$state" == "$(<old-sha)" && "$state" =~ ^($INITIAL_BASE|$INITIAL_PILOT)$ ]] || return 1
  # Remove candidate containers and their private network before replacing bind sources.
  docker compose --project-directory "$root" --project-name "$project" \
    --env-file "$recovered_root/.env" -f "$recovered_root/docker-compose.yml" down >/dev/null || return 1
  displaced="$(mktemp -d "$record/failed.XXXXXX")" || return 1
  if [[ -d "$root" ]]; then mv -T -- "$root" "$displaced/$leaf" || return 1; fi
  if ! mv -T -- "$recovered_root" "$root"; then
    if [[ -d "$displaced/$leaf" ]]; then mv -T -- "$displaced/$leaf" "$root" || return 1; fi
    return 1
  fi
  rmdir "$temp" || return 1
  verify_data || return 1
  cmp -s old-head <(git_at symbolic-ref -q HEAD || true) || return 1
  if [[ -f "$root/docker-compose.override.yml" ]]; then
    mapfile -t original_refs < <(jq -er '.services | .backend.image, .metadata.image, .web.image' original-compose.json)
    [[ "${#original_refs[@]}" == 3 ]] || return 1
    local suffixes=(old-backend old-metadata old-web)
    for i in 0 1 2; do
      [[ "${original_refs[i]}" =~ ^retro-portal-rp00-[a-z0-9]+:(candidate|old-web)$ ]] || return 1
      docker image tag "$tag:${suffixes[i]}" "${original_refs[i]}" || return 1
    done
  else
    restore_options=(-f "$record/previous-images.yml")
  fi
  compose "${restore_options[@]}" up -d --no-build --pull never backend metadata >/dev/null || return 1
  compose "${restore_options[@]}" up -d --no-deps --no-build --pull never web >/dev/null || return 1
  wait_http live || { log 'Restored stack failed liveness.'; return 1; }
  cmp -s old-image-ids <(image_ids) || { log 'Restored image IDs did not match.'; return 1; }
  wait_auth "$(<old-auth)" || return 1
  printf '%s\n' rolled-back > state
  log "Previous SHA, bind mounts, data, image IDs and baseline probes restored. Displaced checkout: $displaced/$leaf"
}

rollback_on_error() {
  local status=$?
  if ((status == 0)); then return; fi
  trap - EXIT INT TERM
  if [[ "$phase" == deploying ]]; then
    log 'Deployment failed. Starting automatic rollback.'
    if ! restore; then log "ROLLBACK INCOMPLETE. Keep maintenance active. Backup: $record"; fi
  elif [[ "$phase" == stopping ]]; then
    log 'Snapshot did not complete. Restarting the original containers.'
    if ! compose start >/dev/null || ! wait_http live; then
      log "Original containers did not pass liveness. Keep maintenance active. Backup: $record"
    fi
  fi
  exit "$status"
}

verify_record() {
  local path="$1"
  [[ "$(dirname "$path")" == "$store" && "$(stat -c '%u:%a' "$path")" == "$EUID:700" &&
     "$(<"$path/root")" == "$root" ]]
}

if [[ "$action" == rollback ]]; then
  record="$(realpath -e -- "$record")"
  verify_record "$record" || die 'Expected a private backup created for this checkout.'
  [[ "$(<"$record/state")" =~ ^(snapshot-verified|active|rolled-back)$ ]] ||
    die 'No verified deployment snapshot for this checkout.'
  project="$(<"$record/project")"
  url="$(<"$record/url")"
  tag="$(<"$record/tag")"
  restore || die "Rollback incomplete. Keep maintenance active. Backup: $record"
  exit
fi

trap rollback_on_error EXIT
trap 'exit 130' INT
trap 'exit 143' TERM
[[ -d "$root/.git" && ! -L "$root/.git" && -f "$root/.env" && ! -L "$root/.env" ]] ||
  die 'Expected a standalone Git checkout and a regular .env.'
[[ "$(git_at rev-parse --show-toplevel)" == "$root" && "$(git_at rev-parse HEAD)" == "$BASE" ]] ||
  die "Expected clean baseline $BASE."
expected_files="$root/docker-compose.yml"
if [[ "$action" == upgrade ]]; then
  active_record="$(realpath -e -- "$active_record")"
  verify_record "$active_record" || die 'Expected the active pilot backup for this checkout.'
  [[ "$(<"$active_record/state")" == active && "$(<"$active_record/candidate-sha")" == "$BASE" ]] ||
    die 'The supplied backup does not identify the active RP-00 pilot.'
  [[ -f "$root/docker-compose.override.yml" && ! -L "$root/docker-compose.override.yml" ]] &&
    cmp -s "$root/docker-compose.override.yml" "$active_record/pilot-images.yml" ||
    die 'The active Compose override differs from the original pilot.'
  expected_files+=",$root/docker-compose.override.yml"
elif [[ -e "$root/docker-compose.override.yml" || -L "$root/docker-compose.override.yml" ]]; then
  die 'An existing Compose override needs a site-specific plan.'
fi
[[ -z "$(git_at status --porcelain --untracked-files=all -- . ':!docker-compose.override.yml')" ]] ||
  die 'Commit or move local tracked and untracked changes before the pilot.'
if grep -Eq '^[[:space:]]*(export[[:space:]]+)?COMPOSE_(FILE|ENV_FILES|PROFILES)[[:space:]]*=' "$root/.env"; then
  die 'Compose files, external configuration and profiles require a site-specific plan.'
fi
for file in compose.yaml compose.yml docker-compose.yaml compose.override.yaml compose.override.yml \
    docker-compose.override.yaml .git/objects/info/alternates; do
  [[ ! -e "$root/$file" && ! -L "$root/$file" ]] ||
    die "$file needs a site-specific backup and Compose plan."
done
[[ "$(git_at worktree list --porcelain | grep -c '^worktree ')" == 1 ]] ||
  die 'The checkout must be independent of other Git worktrees.'
[[ "$(stat -c %d "$root")" == "$(stat -c %d "$store")" ]] || die 'Backup and checkout must share a filesystem.'
mounts="$(findmnt --json --list --output TARGET)"
if jq -e --arg p "$root" \
  '.filesystems | any(.target == $p or (.target | startswith($p + "/")))' <<< "$mounts" >/dev/null; then
  die 'Mounted paths inside the checkout need a separate consistent backup.'
fi
if [[ -n "$(find "$root/catalog" "$root/games" "$root/public" "$root/emulatorjs" -type l -print -quit)" ]]; then
  die 'Payload symlinks need a separate backup and verification plan.'
fi

record="$(mktemp -d "$store/pilot.XXXXXX")"
tag="retro-portal-rp00-${record##*.}"
tag="${tag,,}"
printf '%s\n' "$root" > "$record/root"
printf '%s\n' "$tag" > "$record/tag"
git_at symbolic-ref -q HEAD > "$record/old-head" || true
git_at rev-parse HEAD > "$record/old-sha"
printf '%s\n' "$CANDIDATE" > "$record/candidate-sha"
compose config --format json > "$record/original-compose.json"
project="$(jq -er '.name' "$record/original-compose.json")"
url="$(jq -er '.services.web.ports | select(length == 1) | .[0] |
  select(.target == 80 and (.host_ip == "127.0.0.1" or .host_ip == "0.0.0.0")) |
  "http://127.0.0.1:" + (.published | tostring)' "$record/original-compose.json")" ||
  die 'Expected a single web port reachable over IPv4 loopback.'
printf '%s\n' "$project" > "$record/project"
printf '%s\n' "$url" > "$record/url"

for service in backend metadata web; do
  container="$(compose ps -q "$service")"
  [[ -n "$container" && "$container" != *$'\n'* ]] || die "Expected one running $service container."
  docker inspect "$container" | jq -e --slurpfile config "$record/original-compose.json" \
    --arg service "$service" --arg root "$root" --arg files "$expected_files" '.[0] as $container |
      $config[0].services[$service] as $svc |
      ($container.Config.Env | map(capture("(?<key>[^=]+)=(?<value>.*)"; "s")) | from_entries) as $env |
      ($container.Config.Labels["com.docker.compose.project.config_files"] == $files) and
      ($container.Config.Labels["com.docker.compose.project.working_dir"] == $root) and
      (($svc.user // $container.Config.User) == $container.Config.User) and
      (($svc.environment // {}) | to_entries | all(. as $pair | $env[$pair.key] == ($pair.value | tostring))) and
      ([$svc.volumes[] | {source, target, writable: (.read_only != true)}] | sort_by(.target)) ==
        ([$container.Mounts[] | {source: .Source, target: .Destination, writable: .RW}] | sort_by(.target)) and
      (if $service == "web" then
         $svc.ports[0] as $port |
         $container.HostConfig.PortBindings["80/tcp"] ==
           [{HostIp: $port.host_ip, HostPort: ($port.published | tostring)}]
       else ($container.HostConfig.PortBindings | length) == 0 end)' \
    >/dev/null || die "Running $service configuration differs from the saved standalone configuration."
done
wait_http live || die 'The current stack did not pass liveness.'
auth_status > "$record/old-auth"
if grep -Eq '^(unavailable|status-(502|503|504))$' "$record/old-auth"; then
  die 'Baseline admin probes could not reach both HTTP routes.'
fi
image_ids > "$record/old-image-ids"
mapfile -t original_images < "$record/old-image-ids"
archive_images=()
if [[ "$action" == deploy ]]; then
  node_id="$(docker image inspect node:22-alpine --format '{{.Id}}')" ||
    die 'Stage an approved node:22-alpine image locally before proceeding.'
  printf '%s\n' "$node_id" > "$record/node-image-id"
  docker image tag "$node_id" "$tag:node"
  [[ "$(docker run --rm --pull never --entrypoint node "$tag:node" -p 'process.versions.node.split(".")[0]')" == 22 ]] ||
    die 'The approved local base must be Node.js 22.'
  archive_images+=("$tag:node")
else
  cmp -s "$record/old-image-ids" "$active_record/candidate-image-ids" ||
    die 'The running image IDs differ from the active pilot.'
fi
docker image tag "${original_images[0]}" "$tag:old-backend"
docker image tag "${original_images[1]}" "$tag:old-metadata"
docker image tag "${original_images[2]}" "$tag:old-web"
write_pins "$record/previous-images.yml" "$tag:old-backend" "$tag:old-metadata" "$tag:old-web"
checkout_size="$(du -sB1 "$root" | cut -f1)"
image_size="$(docker image inspect --format '{{.Size}}' "${archive_images[@]}" "$tag:old-backend" \
  "$tag:old-metadata" "$tag:old-web" | awk '{n+=$1} END{printf "%.0f", n}')"
available="$(df -B1 --output=avail "$root" | tail -n 1)"
(( available > 2 * checkout_size + image_size + 1073741824 )) ||
  die 'Insufficient space for startup artifacts, backup and rollback.'
docker image save --output "$record/images.tar" "${archive_images[@]}" "$tag:old-backend" "$tag:old-metadata" "$tag:old-web"
(cd "$record" && sha256sum images.tar > images.tar.sha256 && sha256sum --quiet -c images.tar.sha256)

GIT_TERMINAL_PROMPT=0 git_at fetch --no-tags origin "$PR_REF"
git_at merge-base --is-ancestor "$CANDIDATE" FETCH_HEAD || die 'The validated SHA is missing from PR #31.'
if [[ "$action" == upgrade ]]; then
  git_at merge-base --is-ancestor "$BASE" "$CANDIDATE" || die 'The target does not descend from the active pilot.'
  git_at diff --quiet "$BASE" "$CANDIDATE" -- backend docker-compose.yml nginx.conf scripts/install-emulatorjs.sh \
    catalog games emulatorjs || die 'The static update changes backend, runtime, configuration or library files.'
  bash "$root/scripts/install-emulatorjs.sh" --check || die 'The existing EmulatorJS runtime failed integrity verification.'
  cp "$record/old-image-ids" "$record/candidate-image-ids"
else
  staged="$record/candidate"
  mkdir -- "$staged"
  git_at archive "$CANDIDATE" | tar -xf - -C "$staged"
  bash "$staged/scripts/install-emulatorjs.sh" 4.2.3
  chmod a+r "$staged/nginx.conf"
  docker run --rm --pull never --add-host backend:127.0.0.1 \
    --mount "type=bind,src=$staged/nginx.conf,dst=/etc/nginx/nginx.conf,readonly" \
    --entrypoint nginx "$tag:old-web" -t

  build_options=()
  if [[ -n "${CODEX_PROXY_CERT:-}" && -r "$CODEX_PROXY_CERT" ]]; then
    build_options=(--secret "id=pilot_ca,src=$CODEX_PROXY_CERT")
    sed -i 's|^RUN npm |RUN --mount=type=secret,id=pilot_ca,required=true NODE_EXTRA_CA_CERTS=/run/secrets/pilot_ca npm |' \
      "$staged/backend/Dockerfile"
  fi
  sed -i "s|^FROM node:22-alpine\$|FROM $tag:node|" "$staged/backend/Dockerfile"
  docker build --pull=false "${build_options[@]}" --tag "$tag:candidate" "$staged/backend"
  docker image inspect "$tag:node" "$tag:candidate" | jq -e \
    '.[0].RootFS.Layers as $base | ($base | length) > 0 and .[1].RootFS.Layers[:($base | length)] == $base' >/dev/null ||
    die 'The candidate image does not derive from the approved local base.'
  candidate_image="$(docker image inspect --format '{{.Id}}' "$tag:candidate")"
  printf '%s\n' "$candidate_image" "$candidate_image" "${original_images[2]}" > "$record/candidate-image-ids"
  write_pins "$record/pilot-images.yml" "$tag:candidate" "$tag:candidate" "$tag:old-web"
  # This override stays active across ordinary Compose operations during the pilot.
  python3 - "$record/pilot-images.yml" <<'PY'
from pathlib import Path
import sys
p = Path(sys.argv[1])
s = p.read_text()
s = s.replace("  backend:\n", '  backend:\n    environment:\n      WIKIPEDIA_METADATA: "0"\n      THEGAMESDB_API_KEY: ""\n')
s = s.replace("  metadata:\n", '  metadata:\n    environment:\n      AUTO_METADATA: "0"\n')
p.write_text(s)
PY
  docker compose --project-directory "$staged" --env-file "$root/.env" -f "$staged/docker-compose.yml" \
    -f "$record/pilot-images.yml" config --quiet
fi
checkout_size="$(du -sB1 "$root" | cut -f1)"
available="$(df -B1 --output=avail "$root" | tail -n 1)"
(( available > 2 * checkout_size )) ||
  die 'Insufficient space for the checkout archive and a rollback extraction.'

log "Starting the maintenance window. Backup: $record"
phase=stopping
compose stop >/dev/null
archive --create --sparse --file "$record/checkout.tar" --directory "$parent" "$leaf"
archive --compare --file "$record/checkout.tar" --directory "$parent"
(cd "$record" && sha256sum checkout.tar > checkout.tar.sha256 && sha256sum --quiet -c checkout.tar.sha256)
(
  cd "$root"
  paths=(.env games/roms games/bios public/covers/library public/screenshots/library)
  if [[ "$action" == upgrade ]]; then paths+=(docker-compose.override.yml); fi
  for path in catalog/runtime-games.json catalog/admin-token catalog/metadata-proposals.json catalog/image-sources.json; do
    if [[ -e "$path" ]]; then paths+=("$path"); fi
  done
  find "${paths[@]}" -type f -print0 | LC_ALL=C sort -z | xargs -0r sha256sum
) > "$record/user-data.sha256"
verify_data
printf '%s\n' snapshot-verified > "$record/state"
phase=deploying

# Keep the snapshot private while creating Git-tracked public files readable by Nginx.
(umask 022; git_at -c submodule.recurse=false switch --detach "$CANDIDATE")
if [[ "$action" == deploy ]]; then
  if [[ -e "$root/emulatorjs/data" ]]; then mv -T -- "$root/emulatorjs/data" "$record/previous-runtime"; fi
  mv -T -- "$staged/emulatorjs/data" "$root/emulatorjs/data"
  install -m 0644 "$staged/emulatorjs/VERSION" "$root/emulatorjs/VERSION"
  cat "$record/pilot-images.yml" > "$root/docker-compose.override.yml"
  (export COMPOSE_PROJECT_NAME="$project"; cd "$root"; python3 scripts/repair-runtime-permissions.py)
fi
compose up -d --force-recreate --no-build --pull never
wait_http ready || die 'Candidate failed /readyz.'
wait_auth $'200\n200' || die 'Candidate failed admin authorization.'
if [[ "$action" == upgrade ]]; then
  for asset in game.js emulatorjs-mobile-loader.js mobile-disc-stream.js mobile-player.js styles-mobile-player.css; do
    served_hash="$(curl -fsS --max-time 10 "$url/$asset" | sha256sum | cut -d ' ' -f1)" ||
      die "Nginx failed to serve candidate asset $asset."
    [[ "$served_hash" == "$(sha256sum "$root/public/$asset" | cut -d ' ' -f1)" ]] ||
      die "Nginx returned unexpected content for candidate asset $asset."
  done
fi
cmp -s "$record/candidate-image-ids" <(image_ids) || die 'Unexpected running image IDs.'
verify_data
printf '%s\n' active > "$record/state"
phase=complete
log "Active SHA: $(git_at rev-parse HEAD)"
log "Verified snapshot for rollback: $record"
