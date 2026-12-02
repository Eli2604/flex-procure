#!/usr/bin/env bash
# qnap-install.sh — runs ON the QNAP (called by qnap-deploy.sh, or by hand:
#   cd /share/Container/flex-procure && bash app/scripts/qnap-install.sh )
#
# Stand-alone: nothing in the EMS repo or its containers' code changes. The
# link to EMS is a least-privilege database user plus the EMS network.
#
# Idempotent — every step detects what is there and fills only the gaps, so
# re-running it is how you upgrade. Steps:
#   1. discover the EMS stack (network, db, ollama, nextcloud, edge)
#   2. write .env with generated secrets (existing values are kept)
#   3. build (or pull) the image
#   4. EMS link: create `procure_ro` on the EMS MariaDB with the grants
#      generated from src/ems/schema.js (SELECT on 7 tables, INSERT on Notifications)
#   5. Ollama: check the text model is present; optionally pull a vision model
#   6. Nextcloud: procure-bot user, app password, /Customers shared with group `procure`
#   7. docker compose up, optional edge route, health check, summary

set -euo pipefail
BASE="$(pwd)"
APP="${BASE}/app"
ENV_FILE="${BASE}/.env"
DATA_DIR="${PROCURE_DATA_DIR:-${BASE}/data}"
MODE="${DEPLOY_MODE:-build}"
# QTS: docker is in Container Station's bin, and a build needs a writable HOME —
# without it the build dies on a mkdir permission error that reads as a docker fault.
export PATH="/share/CACHEDEV1_DATA/.qpkg/container-station/bin:$PATH"
export HOME="$BASE"
export DOCKER_CONFIG="${DOCKER_CONFIG:-$( [ -f /share/Container/ems/.docker/config.json ] && echo /share/Container/ems/.docker || echo "$BASE/.docker")}"

say()  { printf '\033[1;32m▶\033[0m %s\n' "$*"; }
warn() { printf '\033[1;33m⚠\033[0m %s\n' "$*" >&2; }
die()  { printf '\033[1;31m✗\033[0m %s\n' "$*" >&2; exit 1; }
rand() { head -c 48 /dev/urandom | base64 | tr -dc 'A-Za-z0-9' | head -c "${1:-40}"; }
getenv() { [ -f "$ENV_FILE" ] && grep -E "^$1=" "$ENV_FILE" | tail -1 | cut -d= -f2- || true; }
setenv() {
  local k="$1" v="$2"
  touch "$ENV_FILE"; chmod 600 "$ENV_FILE"
  if grep -qE "^${k}=" "$ENV_FILE"; then
    local tmp; tmp="$(mktemp)"; awk -v k="$k" -v v="$v" -F= 'BEGIN{OFS="="} $1==k{$0=k"="v} {print}' "$ENV_FILE" > "$tmp" && cat "$tmp" > "$ENV_FILE" && rm -f "$tmp"
  else echo "${k}=${v}" >> "$ENV_FILE"; fi
}
unset_or_placeholder() { local v; v="$(getenv "$1")"; [ -z "$v" ] || [ "$v" = "change-me" ]; }
ensure() { if unset_or_placeholder "$1"; then setenv "$1" "$2"; echo "  set $1"; fi; }
svc() { docker ps --filter "label=com.docker.compose.project=${2:-ems}" --filter "label=com.docker.compose.service=$1" --format '{{.Names}}' | head -1; }

command -v docker >/dev/null || die "docker not found (Container Station installed?)"
docker compose version >/dev/null 2>&1 || die "docker compose plugin not available"

# ── 1. discover EMS ──────────────────────────────────────────────────────────
say "Discovering the EMS stack"
EMS_NETWORK="$(getenv EMS_NETWORK)"; EMS_NETWORK="${EMS_NETWORK:-ems_default}"
docker network inspect "$EMS_NETWORK" >/dev/null 2>&1 || die "Docker network '$EMS_NETWORK' not found. Is the EMS stack running? (set EMS_NETWORK in $ENV_FILE)"
EMS_DB="$(svc db)"
OLLAMA="$(docker ps --filter name='^ollama$' --format '{{.Names}}' | head -1)"; OLLAMA="${OLLAMA:-$(svc ollama)}"
NC="${NC_CONTAINER:-$(docker ps --format '{{.Names}}\t{{.Image}}' | awk -F'\t' '$2 ~ /(^|\/)nextcloud(:|$)/ {print $1; exit}')}"
EDGE="$(svc edge)"
echo "  EMS db:    ${EMS_DB:-not found}"
echo "  Ollama:    ${OLLAMA:-not found}"
echo "  Nextcloud: ${NC:-not found}"
echo "  Edge:      ${EDGE:-not found}"
# The deploy script passes the address it reached us on; QTS has no `ip` command.
LAN_IP="${LAN_IP:-$(ip -4 route get 1.1.1.1 2>/dev/null | awk '{for(i=1;i<=NF;i++) if($i=="src") print $(i+1)}' | head -1)}"

# ── 2. .env ──────────────────────────────────────────────────────────────────
say "Writing ${ENV_FILE} (existing values kept)"
[ -f "$ENV_FILE" ] || cp "${APP}/.env.example" "$ENV_FILE"
chmod 600 "$ENV_FILE"
ensure PROCURE_SESSION_SECRET "$(rand 48)"
ensure PROCURE_API_TOKEN "fp_$(rand 40)"
ensure PROCURE_DB_PASSWORD "$(rand 32)"
ensure PROCURE_DB_ROOT_PASSWORD "$(rand 32)"
ensure PROCURE_ADMIN_PASSWORD "$(rand 16)"
[ "$(getenv PROCURE_ADMIN_EMAIL)" = "admin@example.com" ] && setenv PROCURE_ADMIN_EMAIL "admin@ems.local"
ensure PROCURE_PUBLISH "0.0.0.0:3150"
ensure PROCURE_PUBLIC_URL "http://${LAN_IP:-127.0.0.1}:3150"
setenv EMS_NETWORK "$EMS_NETWORK"
setenv PROCURE_DATA_DIR "$DATA_DIR"
if unset_or_placeholder ANTHROPIC_API_KEY; then
  # Reuse the EMS stack's key when it has one (same organisation, same billing).
  K=""; API="$(svc api)"
  [ -n "$API" ] && K="$(docker exec "$API" printenv ANTHROPIC_API_KEY 2>/dev/null || true)"
  [ -z "$K" ] && [ -f /share/Container/ems/.env ] && K="$(grep -E '^ANTHROPIC_API_KEY=' /share/Container/ems/.env | cut -d= -f2- || true)"
  if [ -n "$K" ] && [ "$K" != "change-me" ]; then setenv ANTHROPIC_API_KEY "$K"; echo "  ANTHROPIC_API_KEY reused from EMS"
  else warn "No ANTHROPIC_API_KEY: extraction runs on Ollama only (PROCURE_LLM_PROVIDER=auto falls back to local)."; fi
fi
mkdir -p "$DATA_DIR"; chown 1000:1000 "$DATA_DIR" 2>/dev/null || true
ln -sf "$ENV_FILE" "$APP/.env"

# ── 3. image ─────────────────────────────────────────────────────────────────
cd "$APP"
if [ "$MODE" = "pull" ]; then
  say "Pulling image"; setenv PROCURE_IMAGE "ghcr.io/eli2604/flex-procure"
  docker compose --env-file "$ENV_FILE" -p flex-procure pull procure
  IMG="ghcr.io/eli2604/flex-procure:$(getenv PROCURE_IMAGE_TAG)"
else
  say "Building image on the NAS"
  docker build -q -t flex-procure:local .
  setenv PROCURE_IMAGE "flex-procure"; setenv PROCURE_IMAGE_TAG "local"
  IMG="flex-procure:local"
fi

# ── 4. EMS link ──────────────────────────────────────────────────────────────
# Preferred: the EMS MCP with an organisation token (EMS_MCP_TOKEN, minted on the
# EMS Tokens page). Only without one does the legacy read-only DB user apply.
if ! unset_or_placeholder EMS_MCP_TOKEN; then
  say "EMS link: MCP ($(getenv EMS_MCP_URL))"; setenv EMS_MODE mcp
elif [ -n "$EMS_DB" ]; then
  say "Linking to the EMS database (${EMS_DB})"
  ROOTPW="$(docker exec "$EMS_DB" printenv MARIADB_ROOT_PASSWORD 2>/dev/null || true)"
  EMS_DBNAME="$(docker exec "$EMS_DB" printenv MARIADB_DATABASE 2>/dev/null || echo ems)"
  if [ -z "$ROOTPW" ] || [ "$ROOTPW" = "ems-root-change-me" ]; then
    warn "EMS root password not available from ${EMS_DB}; create the user by hand (docs/DEPLOY.md) and set EMS_DB_PASSWORD"
  elif docker exec -e MYSQL_PWD="$ROOTPW" "$EMS_DB" mariadb -uroot -e "SELECT 1" >/dev/null 2>&1; then
    unset_or_placeholder EMS_DB_PASSWORD && setenv EMS_DB_PASSWORD "$(rand 32)"
    PW="$(getenv EMS_DB_PASSWORD)"
    GRANTS="$(docker run --rm --entrypoint node "$IMG" -e "import('./src/ems/schema.js').then(m=>console.log(m.grantSql('procure_ro')))" | sed "s/\${DB}/${EMS_DBNAME}/g")"
    docker exec -i -e MYSQL_PWD="$ROOTPW" "$EMS_DB" mariadb -uroot <<SQL
CREATE USER IF NOT EXISTS 'procure_ro'@'%' IDENTIFIED BY '${PW}';
ALTER USER 'procure_ro'@'%' IDENTIFIED BY '${PW}';
REVOKE ALL PRIVILEGES, GRANT OPTION FROM 'procure_ro'@'%';
${GRANTS}
FLUSH PRIVILEGES;
SQL
    setenv EMS_DB_HOST "$EMS_DB"; setenv EMS_DB_NAME "$EMS_DBNAME"; setenv EMS_DB_USER procure_ro; setenv EMS_MODE db
    echo "  procure_ro granted (SELECT on 7 tables, INSERT on Notifications)"
  else
    warn "Could not log in to ${EMS_DB} as root; EMS link left off"
  fi
else
  # External EMS database (e.g. the QNAP's own MariaDB, as the EMS setup wizard
  # wrote it): point at it and write the grant SQL for an admin to run — we hold
  # no admin login there and do not go looking for one.
  CFG=/share/Container/ems/data/config.json
  if [ -f "$CFG" ]; then
    H="$(sed -nE 's/.*"DB_HOST" *: *"([^"]*)".*/\1/p' "$CFG" | head -1)"
    PT="$(sed -nE 's/.*"DB_PORT" *: *"?([0-9]+)"?.*/\1/p' "$CFG" | head -1)"
    NM="$(sed -nE 's/.*"DB_NAME" *: *"([^"]*)".*/\1/p' "$CFG" | head -1)"
    [ -n "$H" ] && setenv EMS_DB_HOST "$H"; [ -n "$PT" ] && setenv EMS_DB_PORT "$PT"; [ -n "$NM" ] && setenv EMS_DB_NAME "$NM"
    setenv EMS_DB_USER procure_ro; setenv EMS_MODE db
    unset_or_placeholder EMS_DB_PASSWORD && setenv EMS_DB_PASSWORD "$(rand 32)"
    SQLF="${BASE}/procure-ems-grants.sql"
    { echo "-- Run once as a MariaDB admin on the EMS database server (${H:-?}:${PT:-3306}), then re-run qnap-install.sh."
      echo "CREATE USER IF NOT EXISTS 'procure_ro'@'%' IDENTIFIED BY '$(getenv EMS_DB_PASSWORD)';"
      docker run --rm --entrypoint node "$IMG" -e "import('./src/ems/schema.js').then(m=>console.log(m.grantSql('procure_ro')))" | sed "s/\${DB}/${NM:-ems}/g"
      echo "FLUSH PRIVILEGES;"; } > "$SQLF"
    chmod 600 "$SQLF"
    warn "EMS database is external (${H}:${PT}). Grant SQL written to ${SQLF} (contains the procure_ro password; mode 600) — run it as a MariaDB admin to link FleX Procure to the EMS."
  else
    warn "No EMS db container and no ${CFG}; create procure_ro by hand (docs/DEPLOY.md §3)."
  fi
fi

# ── 5. Ollama ────────────────────────────────────────────────────────────────
if [ -n "$OLLAMA" ]; then
  say "Checking Ollama (${OLLAMA})"
  setenv OLLAMA_URL "http://${OLLAMA}:11434"
  TEXT="$(getenv PROCURE_OLLAMA_TEXT_MODEL)"; TEXT="${TEXT:-llama3.2}"
  if docker exec "$OLLAMA" ollama list 2>/dev/null | awk 'NR>1{print $1}' | grep -q "^${TEXT}\(:latest\)\?$"; then
    echo "  text model ${TEXT} present"
  else
    warn "text model ${TEXT} not pulled; local extraction will fail over to Claude. Pull: docker exec ${OLLAMA} ollama pull ${TEXT}"
  fi
  VISION="$(getenv PROCURE_OLLAMA_VISION_MODEL)"
  if [ -n "$VISION" ] && [ "${PROCURE_OLLAMA_PULL_VISION:-0}" = "1" ]; then
    say "Pulling vision model ${VISION} (several GB)"; docker exec "$OLLAMA" ollama pull "$VISION"
  fi
else
  setenv PROCURE_LLM_PROVIDER claude
  warn "No Ollama container: extraction set to Claude only"
fi

# ── 6. Nextcloud ─────────────────────────────────────────────────────────────
if [ -n "$NC" ]; then
  say "Provisioning Nextcloud (${NC})"
  occ() { docker exec -u www-data "$NC" php occ "$@"; }
  BOT="$(getenv NEXTCLOUD_USER)"; BOT="${BOT:-procure-bot}"; setenv NEXTCLOUD_USER "$BOT"
  if ! occ user:info "$BOT" >/dev/null 2>&1; then
    docker exec -u www-data -e OC_PASS="$(rand 32)" "$NC" php occ user:add --password-from-env --display-name "FleX Procure" "$BOT" >/dev/null
    echo "  created user $BOT"
  fi
  occ group:add procure >/dev/null 2>&1 || true
  occ group:adduser procure "$BOT" >/dev/null 2>&1 || true
  if unset_or_placeholder NEXTCLOUD_APP_PASSWORD; then
    APW="$(occ user:auth-tokens:add "$BOT" 2>/dev/null | grep -oE '[A-Za-z0-9-]{20,}' | tail -1 || true)"
    [ -z "$APW" ] && APW="$(occ user:add-app-password "$BOT" 2>/dev/null | grep -oE '[A-Za-z0-9-]{20,}' | tail -1 || true)"
    [ -n "$APW" ] && { setenv NEXTCLOUD_APP_PASSWORD "$APW"; echo "  app password minted"; } || warn "Could not mint an app password; create one for $BOT and set NEXTCLOUD_APP_PASSWORD"
  fi
  if docker inspect -f '{{range $k,$v := .NetworkSettings.Networks}}{{$k}} {{end}}' "$NC" | grep -qw "$EMS_NETWORK"; then
    NCURL="http://${NC}"
  else
    PORT="$(docker port "$NC" 80/tcp 2>/dev/null | head -1 | awk -F: '{print $NF}')"
    NCURL="http://${LAN_IP}:${PORT:-8080}"
  fi
  setenv NEXTCLOUD_URL "$NCURL"; echo "  NEXTCLOUD_URL=$NCURL"
  NCHOST="${NCURL#http://}"; NCHOST="${NCHOST%%:*}"
  occ config:system:get trusted_domains 2>/dev/null | grep -qx "$NCHOST" || {
    N="$(occ config:system:get trusted_domains 2>/dev/null | wc -l)"; occ config:system:set trusted_domains "$N" --value="$NCHOST" >/dev/null; }
  APW="$(getenv NEXTCLOUD_APP_PASSWORD)"; ROOT="$(getenv NEXTCLOUD_ROOT)"; ROOT="${ROOT:-/Customers}"
  if [ -n "$APW" ] && [ "$APW" != "change-me" ]; then
    docker exec "$NC" curl -s -o /dev/null -u "${BOT}:${APW}" -X MKCOL "http://localhost/remote.php/dav/files/${BOT}${ROOT}" || true
    docker exec "$NC" curl -s -o /dev/null -u "${BOT}:${APW}" -H 'OCS-APIRequest: true' -X POST \
      "http://localhost/ocs/v2.php/apps/files_sharing/api/v1/shares" -d "path=${ROOT}" -d shareType=1 -d shareWith=procure -d permissions=31 || true
    echo "  ${ROOT} shared with group 'procure' (add staff: occ group:adduser procure <user>)"
  fi
else
  warn "No Nextcloud container: folder drop disabled until NEXTCLOUD_URL/NEXTCLOUD_APP_PASSWORD are set"
fi

# ── 7. start ─────────────────────────────────────────────────────────────────
say "Starting containers"
docker compose --env-file "$ENV_FILE" -p flex-procure up -d --remove-orphans

if [ -n "$EDGE" ] && [ "${PROCURE_EDGE_ROUTE:-0}" = "1" ]; then
  # Optional convenience: procure.ems.local on the EMS edge. Lives only in the
  # running edge container (re-applied on every deploy of this service; an EMS
  # redeploy drops it). The UI stays reachable on :3150 either way.
  docker cp "$APP/deploy/nginx/procure.conf" "$EDGE:/etc/nginx/conf.d/zz-procure.conf" >/dev/null 2>&1 && \
    docker exec "$EDGE" nginx -t >/dev/null 2>&1 && docker exec "$EDGE" nginx -s reload >/dev/null 2>&1 && echo "  edge: procure.ems.local routed" || \
    { docker exec "$EDGE" rm -f /etc/nginx/conf.d/zz-procure.conf 2>/dev/null; warn "edge rejected the route; removed it again"; }
fi

say "Waiting for health"
OK=0
for _ in $(seq 1 40); do
  H="$(docker exec flex-procure-procure-1 wget -qO- "http://127.0.0.1:3150/health" 2>/dev/null || true)"
  [ -n "$H" ] && { OK=1; break; }; sleep 3
done
docker compose --env-file "$ENV_FILE" -p flex-procure ps
[ "$OK" = 1 ] || { docker compose --env-file "$ENV_FILE" -p flex-procure logs --tail 60 procure; die "procure did not become healthy"; }

cat <<EOF

✔ FleX Procure is running ($(cut -c1-8 "$APP/REVISION" 2>/dev/null))
  health   ${H}
  UI       $(getenv PROCURE_PUBLIC_URL)   admin: $(getenv PROCURE_ADMIN_EMAIL) / PROCURE_ADMIN_PASSWORD in $ENV_FILE
  Drop     Nextcloud → ${ROOT:-/Customers}/<Customer>/Inbox  (folders appear after the EMS site sync)
  MCP      http://${LAN_IP}:3151/mcp — loopback by default; set PROCURE_MCP_PUBLISH=0.0.0.0:3151 to expose
           Authorization: Bearer <PROCURE_API_TOKEN from $ENV_FILE>
EOF
