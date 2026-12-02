#!/usr/bin/env bash
# qnap-install.sh — runs ON the QNAP (called by qnap-deploy.sh, or by hand:
#   cd /share/Container/ems-contracts && bash app/scripts/qnap-install.sh )
#
# Idempotent. Every step detects what is already there and only fills gaps, so
# re-running it is how you upgrade. Steps:
#   1. discover the EMS stack (network, api container, Nextcloud container)
#   2. write .env with generated secrets (existing values are kept)
#   3. provision Nextcloud: contracts-bot user, app password, /Customers root,
#      `contracts` group share so staff can drop files from their own account
#   4. mint an EMS service token inside the EMS api container
#   5. build (or pull) the image and `docker compose up -d`
#   6. register the edge route in the EMS nginx (contracts.ems.local + /contracts/)
#   7. wait for health and print the MCP/UI connection details

set -euo pipefail
BASE="$(pwd)"
APP="${BASE}/app"
ENV_FILE="${BASE}/.env"
DATA_DIR="${CONTRACTS_DATA_DIR:-${BASE}/data}"
MODE="${DEPLOY_MODE:-build}"
export DOCKER_CONFIG="${DOCKER_CONFIG:-$( [ -f /share/Container/ems/.docker/config.json ] && echo /share/Container/ems/.docker || echo "${HOME:-/tmp}/.docker")}"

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
ensure() { local cur; cur="$(getenv "$1")"; if [ -z "$cur" ] || [ "$cur" = "change-me" ]; then setenv "$1" "$2"; echo "  set $1"; fi; }

command -v docker >/dev/null || die "docker not found (Container Station installed?)"
docker compose version >/dev/null 2>&1 || die "docker compose plugin not available"

# ── 1. discover EMS ──────────────────────────────────────────────────────────
say "Discovering the EMS stack"
EMS_NETWORK="$(getenv EMS_NETWORK)"; EMS_NETWORK="${EMS_NETWORK:-ems_default}"
docker network inspect "$EMS_NETWORK" >/dev/null 2>&1 || die "Docker network '$EMS_NETWORK' not found. Is the EMS stack running? (set EMS_NETWORK in $ENV_FILE)"
EMS_API="$(docker ps --filter "label=com.docker.compose.project=ems" --filter "label=com.docker.compose.service=api" --format '{{.Names}}' | head -1)"
[ -n "$EMS_API" ] && echo "  EMS api: $EMS_API" || warn "EMS api container not found; the bridge token step will be skipped"
NC="${NC_CONTAINER:-$(docker ps --format '{{.Names}}\t{{.Image}}' | awk -F'\t' '$2 ~ /(^|\/)nextcloud(:|$)/ {print $1; exit}')}"
[ -n "$NC" ] && echo "  Nextcloud: $NC" || warn "No Nextcloud container found; folder drop disabled until NEXTCLOUD_URL/APP_PASSWORD are set"
EDGE="$(docker ps --filter "label=com.docker.compose.project=ems" --filter "label=com.docker.compose.service=edge" --format '{{.Names}}' | head -1)"
[ -n "$EDGE" ] && echo "  EMS edge: $EDGE (UI will be served as contracts.ems.local)" || echo "  no EMS edge: UI published on the LAN at :3150"

# ── 2. .env ──────────────────────────────────────────────────────────────────
say "Writing ${ENV_FILE} (existing values kept)"
cp -n "${APP}/.env.example" "$ENV_FILE" 2>/dev/null || true
chmod 600 "$ENV_FILE"
LAN_IP="$(ip -4 route get 1.1.1.1 2>/dev/null | awk '{for(i=1;i<=NF;i++) if($i=="src") print $(i+1)}' | head -1)"
ensure CONTRACTS_SESSION_SECRET "$(rand 48)"
ensure CONTRACTS_API_TOKEN "ctr_$(rand 40)"
ensure CONTRACTS_DB_PASSWORD "$(rand 32)"
ensure CONTRACTS_DB_ROOT_PASSWORD "$(rand 32)"
ensure CONTRACTS_ADMIN_PASSWORD "$(rand 16)"
[ "$(getenv CONTRACTS_ADMIN_EMAIL)" = "admin@example.com" ] && setenv CONTRACTS_ADMIN_EMAIL "admin@ems.local"
if [ -n "$EDGE" ]; then
  ensure CONTRACTS_PUBLIC_URL "https://contracts.ems.local"
else
  # No edge to proxy through: publish on the LAN rather than loopback, or nobody can open it.
  ensure CONTRACTS_PUBLISH "0.0.0.0:3150"
  ensure CONTRACTS_PUBLIC_URL "http://${LAN_IP:-ems.local}:3150"
fi
setenv EMS_NETWORK "$EMS_NETWORK"
setenv CONTRACTS_DATA_DIR "$DATA_DIR"
[ -n "$(getenv ANTHROPIC_API_KEY | grep -v change-me)" ] || {
  # Reuse the EMS stack's key when it has one (same organisation, same billing).
  K="$( [ -n "$EMS_API" ] && docker exec "$EMS_API" printenv ANTHROPIC_API_KEY 2>/dev/null || true)"
  [ -z "$K" ] && [ -f /share/Container/ems/.env ] && K="$(grep -E '^ANTHROPIC_API_KEY=' /share/Container/ems/.env | cut -d= -f2-)"
  if [ -n "$K" ] && [ "$K" != "change-me" ]; then setenv ANTHROPIC_API_KEY "$K"; echo "  ANTHROPIC_API_KEY reused from EMS"; else warn "ANTHROPIC_API_KEY not set: documents will be stored but not classified. Add it to $ENV_FILE and re-run."; fi
}
mkdir -p "$DATA_DIR"; chown 1000:1000 "$DATA_DIR" 2>/dev/null || true

# ── 3. Nextcloud ─────────────────────────────────────────────────────────────
if [ -n "$NC" ]; then
  say "Provisioning Nextcloud (${NC})"
  occ() { docker exec -u www-data "$NC" php occ "$@"; }
  BOT="$(getenv NEXTCLOUD_USER)"; BOT="${BOT:-contracts-bot}"; setenv NEXTCLOUD_USER "$BOT"
  if ! occ user:info "$BOT" >/dev/null 2>&1; then
    BOTPW="$(rand 32)"
    docker exec -u www-data -e OC_PASS="$BOTPW" "$NC" php occ user:add --password-from-env --display-name "EMS Contracts" "$BOT" >/dev/null
    echo "  created user $BOT"
  fi
  occ group:add contracts >/dev/null 2>&1 || true
  occ group:adduser contracts "$BOT" >/dev/null 2>&1 || true
  if [ -z "$(getenv NEXTCLOUD_APP_PASSWORD | grep -v change-me)" ]; then
    APW="$(occ user:auth-tokens:add "$BOT" 2>/dev/null | grep -oE '[A-Za-z0-9-]{20,}' | tail -1 || true)"
    [ -z "$APW" ] && APW="$(occ user:add-app-password "$BOT" 2>/dev/null | grep -oE '[A-Za-z0-9-]{20,}' | tail -1 || true)"
    [ -n "$APW" ] && { setenv NEXTCLOUD_APP_PASSWORD "$APW"; echo "  app password minted"; } || warn "Could not mint an app password; create one for $BOT in Nextcloud and put it in NEXTCLOUD_APP_PASSWORD"
  fi
  # How the containers reach Nextcloud: by name over the EMS network when it is
  # attached there, else via the host's published port.
  if docker inspect -f '{{range $k,$v := .NetworkSettings.Networks}}{{$k}} {{end}}' "$NC" | grep -qw "$EMS_NETWORK"; then
    NCURL="http://${NC}"
  else
    PORT="$(docker port "$NC" 80/tcp 2>/dev/null | head -1 | awk -F: '{print $NF}')"
    NCURL="http://${LAN_IP}:${PORT:-8080}"
  fi
  setenv NEXTCLOUD_URL "$NCURL"; echo "  NEXTCLOUD_URL=$NCURL"
  # Trust the hostname we will call it by, or Nextcloud answers 400.
  occ config:system:get trusted_domains | grep -qx "${NCURL#http://}" || {
    N="$(occ config:system:get trusted_domains | wc -l)"; occ config:system:set trusted_domains "$N" --value="${NCURL#http://}" >/dev/null; }
  # Root folder + share with the `contracts` group, through the OCS API inside the container.
  APW="$(getenv NEXTCLOUD_APP_PASSWORD)"; ROOT="$(getenv NEXTCLOUD_ROOT)"; ROOT="${ROOT:-/Customers}"
  if [ -n "$APW" ] && [ "$APW" != "change-me" ]; then
    DAV="http://localhost/remote.php/dav/files/${BOT}${ROOT}"
    docker exec "$NC" curl -s -o /dev/null -u "${BOT}:${APW}" -X MKCOL "$DAV" || true
    docker exec "$NC" curl -s -o /dev/null -u "${BOT}:${APW}" -H 'OCS-APIRequest: true' -X POST \
      "http://localhost/ocs/v2.php/apps/files_sharing/api/v1/shares" -d "path=${ROOT}" -d shareType=1 -d shareWith=contracts -d permissions=31 || true
    echo "  ${ROOT} shared with group 'contracts' (add staff: occ group:adduser contracts <user>)"
  fi
fi

# ── 4. EMS service token ─────────────────────────────────────────────────────
if [ -n "$EMS_API" ] && [ -z "$(getenv EMS_SERVICE_TOKEN | grep -v change-me)" ]; then
  say "Minting an EMS service token in ${EMS_API}"
  TOKEN="$(docker exec -w /app/server "$EMS_API" node -e "
    require('./src/models');
    require('./src/services/deviceTokens').create({ name: 'ems-contracts', scopes: ['site:read','energy:read','analysis:read','simulation:read','notification:write'], createdBy: 'qnap-install' })
      .then(r => { console.log(r.token); process.exit(0); }).catch(e => { console.error(e.message); process.exit(1); });" 2>/dev/null | grep -E '^ems_v1_' | tail -1 || true)"
  if [ -n "$TOKEN" ]; then setenv EMS_SERVICE_TOKEN "$TOKEN"; echo "  token stored (revoke at EMS /admin/tokens → ems-contracts)"
  else warn "Token mint failed; create one at EMS /admin/tokens (scopes site:read energy:read analysis:read simulation:read notification:write) and set EMS_SERVICE_TOKEN"; fi
fi
setenv EMS_API_URL "http://${EMS_API:-api}:3141"

# ── 5. image + compose ───────────────────────────────────────────────────────
cd "$APP"
if [ "$MODE" = "pull" ]; then
  say "Pulling image"; setenv CONTRACTS_IMAGE "ghcr.io/eli2604/ems-contracts"
  docker compose --env-file "$ENV_FILE" pull
else
  say "Building image on the NAS"
  docker build -t ems-contracts:local .
  setenv CONTRACTS_IMAGE "ems-contracts"; setenv CONTRACTS_IMAGE_TAG "local"
fi
ln -sf "$ENV_FILE" "$APP/.env"
say "Starting containers"
docker compose --env-file "$ENV_FILE" -p ems-contracts up -d --remove-orphans

# ── 6. edge route in EMS nginx ───────────────────────────────────────────────
if [ -n "$EDGE" ] && docker exec "$EDGE" sh -c 'grep -rqs "contracts.ems.local" /etc/nginx/' 2>/dev/null \
   && ! docker exec "$EDGE" test -f /etc/nginx/conf.d/zz-contracts.conf; then
  say "EMS edge already routes contracts.ems.local (EMS release with the bridge) — nothing to add"
elif [ -n "$EDGE" ]; then
  say "Registering contracts.ems.local on the EMS edge (${EDGE})"
  docker cp "$APP/deploy/nginx/contracts.conf" "$EDGE:/etc/nginx/conf.d/zz-contracts.conf" && \
    docker exec "$EDGE" nginx -t >/dev/null 2>&1 && docker exec "$EDGE" nginx -s reload && echo "  edge reloaded" || \
    { docker exec "$EDGE" rm -f /etc/nginx/conf.d/zz-contracts.conf; warn "edge rejected the route; removed it again (UI stays on :3150)"; }
  echo "  (persist it in the EMS repo: deploy/nginx/edge.conf — branch feat/contracts-bridge)"
fi

# ── 7. health + summary ──────────────────────────────────────────────────────
say "Waiting for health"
for i in $(seq 1 40); do
  if docker exec ems-contracts-contracts-1 wget -qO- "http://127.0.0.1:3150$(getenv CONTRACTS_BASE_PATH)/health" >/dev/null 2>&1; then OK=1; break; fi; sleep 3
done
docker compose --env-file "$ENV_FILE" -p ems-contracts ps
[ "${OK:-0}" = 1 ] || { docker compose --env-file "$ENV_FILE" -p ems-contracts logs --tail 50 contracts; die "contracts did not become healthy"; }

cat <<EOF

✔ EMS Contracts is running ($(cat "$APP/REVISION" 2>/dev/null | cut -c1-8))
  UI       $(getenv CONTRACTS_PUBLIC_URL)   admin: $(getenv CONTRACTS_ADMIN_EMAIL) / (CONTRACTS_ADMIN_PASSWORD in $ENV_FILE)
  Drop     Nextcloud → ${ROOT:-/Customers}/<Customer>/Inbox   (folders are created on EMS site sync)
  MCP      http://${LAN_IP}:3151/mcp  (bind is loopback by default; set CONTRACTS_MCP_PUBLISH=0.0.0.0:3151 to expose)
           Authorization: Bearer <CONTRACTS_API_TOKEN from $ENV_FILE>
EOF
