#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
# shellcheck source=lib/common.sh
source "$ROOT_DIR/scripts/lib/common.sh"
# shellcheck source=lib/check-standalone.sh
source "$ROOT_DIR/scripts/lib/check-standalone.sh"
cd "$ROOT_DIR"

MODE='auto'
ASSUME_YES=0
NO_GIT=0
OLD_SHA=''
UPDATED_GIT=0

usage() {
  cat <<'TXT'
Retro Portal safe updater

Usage:
  ./scripts/update.sh
  ./scripts/update.sh --mode standalone
  ./scripts/update.sh --mode edge
  ./scripts/update.sh --mode edge --yes

Modes:
  auto        Edge when .env.edge exists and the edge compose file is present; otherwise standalone.
  standalone  Standard backend + web deployment.
  edge        Static/ROM edge deployment; API/WebSocket remain on the control origin.

Options:
  --mode MODE
  --no-git    Do not pull repository changes; only rebuild/recreate containers from current files.
  --yes, -y   Skip confirmation.
  -h, --help

The updater refuses tracked/untracked working-tree changes, uses ff-only Git updates and rolls code/containers
back to the previous commit if the post-update local health check fails. The frontend container is recreated so
mounted Nginx/config changes take effect immediately; unrelated Docker projects are never touched.
TXT
}

while (($#)); do
  case "$1" in
    --mode) MODE="${2:-}"; shift 2;;
    --no-git) NO_GIT=1; shift;;
    --yes|-y) ASSUME_YES=1; shift;;
    -h|--help) usage; exit 0;;
    *) die "Unknown option: $1";;
  esac
done

if [[ "$MODE" == auto ]]; then
  if [[ -f .env.edge && -f docker-compose.edge.yml ]]; then MODE=edge; else MODE=standalone; fi
fi
[[ "$MODE" =~ ^(standalone|edge)$ ]] || die "Invalid update mode: $MODE"

if [[ "$MODE" == edge ]]; then
  [[ -f .env.edge ]] || die 'Edge mode needs .env.edge (copy .env.edge.example and configure the control origin).'
  COMPOSE=(docker compose --env-file .env.edge -f docker-compose.edge.yml)
  FRONTEND_SERVICE=edge
  ENV_FILE=.env.edge
  PORT_KEY=EDGE_PORT
  DEFAULT_PORT=8088
else
  COMPOSE=(docker compose)
  FRONTEND_SERVICE=web
  ENV_FILE=.env
  PORT_KEY=PORT
  DEFAULT_PORT=8088
fi

have docker || die 'Docker is required.'
docker compose version >/dev/null 2>&1 || die 'Docker Compose plugin is required.'

read_env_number() {
  local file="$1" key="$2" fallback="$3" value=''
  if [[ -f "$file" ]]; then value="$(sed -n "s/^${key}=//p" "$file" | tail -1 | tr -d '[:space:]' || true)"; fi
  [[ "$value" =~ ^[0-9]+$ ]] || value="$fallback"
  printf '%s\n' "$value"
}
APP_PORT="$(read_env_number "$ENV_FILE" "$PORT_KEY" "$DEFAULT_PORT")"

if git rev-parse --is-inside-work-tree >/dev/null 2>&1; then
  OLD_SHA="$(git rev-parse HEAD)"
  if ((NO_GIT == 0)); then
    [[ -z "$(git status --porcelain)" ]] || die 'Working tree has changes. Commit/stash/remove them before automated update.'
    if ((ASSUME_YES == 0)); then info "Current commit: $OLD_SHA"; ask_yes_no "Pull latest code and update $MODE deployment?" y || { echo 'Cancelled.'; exit 0; }; fi
    info 'Fetching repository updates...'
    git fetch --prune origin
    git pull --ff-only
    [[ "$(git rev-parse HEAD)" == "$OLD_SHA" ]] || UPDATED_GIT=1
  fi
elif ((NO_GIT == 0)); then
  warn 'This checkout is not a Git work tree; continuing as --no-git.'
fi

refresh_frontend() {
  # Remount replaced Nginx files without unnecessarily restarting backend state.
  "${COMPOSE[@]}" up -d --no-deps --force-recreate "$FRONTEND_SERVICE" || return 1
  "${COMPOSE[@]}" exec -T "$FRONTEND_SERVICE" nginx -t || return 1
}

update_containers() {
  info "Updating $MODE containers..."
  ./scripts/install-emulatorjs.sh 4.2.3 || return 1
  if [[ "$MODE" == standalone ]]; then
    python3 ./scripts/repair-runtime-permissions.py || return 1
  fi
  "${COMPOSE[@]}" pull --ignore-buildable || true
  "${COMPOSE[@]}" build --pull || return 1
  "${COMPOSE[@]}" up -d --remove-orphans || return 1
  refresh_frontend || return 1
}

health_ok() {
  local i phase="${1:-update}" url="http://127.0.0.1:$APP_PORT"
  for i in $(seq 1 40); do
    if [[ "$MODE" == edge || "$phase" == rollback ]]; then
      if curl -fsS --max-time 5 "$url/healthz" >/dev/null 2>&1 &&
         curl -fsS --max-time 5 "$url/emulatorjs/data/loader.js" >/dev/null 2>&1; then return 0; fi
    elif standalone_ready "$url" && check_standalone_admin "${COMPOSE[@]}"; then
      return 0
    fi
    sleep 1
  done
  return 1
}

rollback() {
  [[ -n "$OLD_SHA" && $UPDATED_GIT -eq 1 ]] || return 1
  fail 'Update or readiness check failed. Rolling repository and containers back to the previous commit.'
  git reset --hard "$OLD_SHA" || return 1
  if [[ "$MODE" == edge ]]; then COMPOSE=(docker compose --env-file .env.edge -f docker-compose.edge.yml); else COMPOSE=(docker compose); fi
  "${COMPOSE[@]}" build || return 1
  "${COMPOSE[@]}" up -d --remove-orphans || return 1
  refresh_frontend || return 1
  if health_ok rollback; then ok "Rollback succeeded; deployment is healthy again at commit $OLD_SHA."; return 0; fi
  fail 'Rollback was attempted but the local health check is still failing. Inspect docker compose logs immediately.'
  return 1
}

if ! update_containers || ! health_ok; then
  "${COMPOSE[@]}" logs --tail=160 || true
  rollback || die 'Update failed and automatic recovery could not prove a healthy deployment.'
  exit 1
fi

NEW_SHA="$(git rev-parse HEAD 2>/dev/null || echo n/a)"
ok "$MODE deployment is ready on 127.0.0.1:$APP_PORT."
echo "Version: $(cat VERSION 2>/dev/null || echo unknown)"
echo "Commit:  $NEW_SHA"
if [[ "$MODE" == standalone ]]; then echo 'Recommended: ./scripts/doctor.sh'; fi
