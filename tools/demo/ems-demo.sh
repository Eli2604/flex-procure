#!/usr/bin/env bash
# The EMS half of the showcase video: the EMS (a local checkout of the EMS repository) on a
# THROWAWAY database, seeded with the EMS's own fixture organisations — fictional companies,
# test accounts (docs/TEST_ACCOUNTS.md in the EMS repo), dummy telemetry — plus ems-demo.sql.
# No real customer data and no production system is involved.
#
#   EMS_SRC=<path to EMS checkout> bash tools/demo/ems-demo.sh up     → http://127.0.0.1:3170
#   bash tools/demo/ems-demo.sh down                                  (removes everything)
#
# Sign in as ci@ems.test (Brouwerij De Kade) with EMS_TEST_USER_PASSWORD (default demo-showcase).
# Runs web, api and agents with the host's Node (as the EMS's own CI does); MariaDB and Ollama
# (llama3.2, for the agent chat) in containers. Needs Node 26 and Docker.
set -euo pipefail
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
STATE="$HERE/.data-ems"; mkdir -p "$STATE"   # not under .data: up.sh down wipes that one
PORT_WEB=3170; PORT_API=3171; PORT_AGENTS=3143; PORT_DB=3317; PORT_LLM=11435

stop_port() { # Windows (Git Bash) and Linux/macOS
  if command -v taskkill >/dev/null 2>&1; then
    for pid in $(netstat -ano | awk -v p=":$1" '$2 ~ p"$" && /LISTENING/ {print $5}' | sort -u); do taskkill //F //PID "$pid" >/dev/null 2>&1 || true; done
  else pkill -f "PORT=$1" 2>/dev/null || true; fuser -k "$1/tcp" 2>/dev/null || true; fi
}

if [ "${1:-up}" = down ]; then
  for p in $PORT_WEB $PORT_API $PORT_AGENTS 3144; do stop_port $p; done
  docker rm -f ems-demo-db ems-demo-ollama >/dev/null 2>&1 || true
  docker volume rm ems-demo-ollama >/dev/null 2>&1 || true
  rm -rf "$STATE"; echo "EMS demo removed."; exit 0
fi

: "${EMS_SRC:?set EMS_SRC to a checkout of the EMS repository}"
SRV="$EMS_SRC/server"
[ -f "$STATE/env" ] || cat > "$STATE/env" <<EOF
DB_HOST=127.0.0.1
DB_PORT=$PORT_DB
DB_DIALECT=mariadb
DB_NAME=ems
DB_USER=demo
DB_PASSWORD=$(openssl rand -hex 12)
SESSION_SECRET=$(openssl rand -hex 16)
EMS_API_KEY=$(openssl rand -hex 16)
EMS_SERVICE_TOKEN=$(openssl rand -hex 16)
AGENTS_API_TOKEN=$(openssl rand -hex 16)
WEB_PORT=$PORT_WEB
NODE_ENV=test
EMS_TEST_USER_PASSWORD=${EMS_TEST_USER_PASSWORD:-demo-showcase}
EOF
set -a; . "$STATE/env"; set +a

echo "▶ containers"
docker container inspect ems-demo-db >/dev/null 2>&1 || docker run -d --name ems-demo-db -p 127.0.0.1:$PORT_DB:3306 \
  -e MARIADB_RANDOM_ROOT_PASSWORD=1 -e MARIADB_DATABASE=ems -e MARIADB_USER=demo -e MARIADB_PASSWORD="$DB_PASSWORD" \
  --health-cmd="healthcheck.sh --connect --innodb_initialized" --health-interval=5s mariadb:11 >/dev/null
docker container inspect ems-demo-ollama >/dev/null 2>&1 || docker run -d --name ems-demo-ollama -p 127.0.0.1:$PORT_LLM:11434 -v ems-demo-ollama:/root/.ollama ollama/ollama:latest >/dev/null
until [ "$(docker inspect -f '{{.State.Health.Status}}' ems-demo-db)" = healthy ]; do sleep 2; done
until docker exec ems-demo-ollama ollama list >/dev/null 2>&1; do sleep 1; done
docker exec ems-demo-ollama ollama pull llama3.2 >/dev/null

echo "▶ dependencies"
[ -d "$SRV/node_modules" ] || (cd "$SRV" && npm ci --ignore-scripts --no-audit --no-fund)
[ -d "$EMS_SRC/Homey - ems/node_modules" ] || (cd "$EMS_SRC/Homey - ems" && npm ci --omit=dev --ignore-scripts --no-audit --no-fund)
[ -d "$EMS_SRC/twin/node_modules" ] || (cd "$EMS_SRC/twin" && npm ci --omit=dev --ignore-scripts --no-audit --no-fund)
[ -d "$EMS_SRC/agents/node_modules" ] || (cd "$EMS_SRC/agents" && npm ci --omit=dev --ignore-scripts --no-audit --no-fund)

wait_health() { for _ in $(seq 1 300); do curl -fsS -m 2 "http://127.0.0.1:$1/health" >/dev/null 2>&1 && return 0; sleep 2; done; echo "✗ :$1 not healthy" >&2; return 1; }
seq_cli() { (cd "$SRV" && node node_modules/sequelize-cli/lib/sequelize "$@"); }

if [ ! -f "$STATE/seeded" ]; then
  echo "▶ schema (the web app creates it on first boot)"
  (cd "$SRV" && node src/app.js > "$STATE/web.log" 2>&1 &); wait_health $PORT_WEB; stop_port $PORT_WEB
  echo "▶ fixture data (best-effort, like the EMS's CI)"
  seq_cli db:seed:all > "$STATE/seed.log" 2>&1 || true
  # db:seed:all stops at the first failing seeder; run the rest one by one.
  for f in $(ls "$SRV/src/seeders" | grep -E '^99(y|z)' | grep -v '\.test\.js$'); do seq_cli db:seed --seed "$f" >> "$STATE/seed.log" 2>&1 || echo "  (skipped $f)"; done
  docker exec -i ems-demo-db mariadb -udemo -p"$DB_PASSWORD" ems < "$HERE/ems-demo.sql"
  # A dummy priced year for the simulations, the site drawing, the twin.
  node "$HERE/ems-demo-prices.mjs" 2025 | docker exec -i ems-demo-db mariadb -udemo -p"$DB_PASSWORD" ems
  mkdir -p "$SRV/data/uploads/site-visuals" && cp "$HERE/brewhouse-site.svg" "$SRV/data/uploads/site-visuals/site-9003-demo.svg"
  docker exec -i ems-demo-db mariadb -udemo -p"$DB_PASSWORD" ems < "$HERE/ems-demo-extras.sql"
  touch "$STATE/seeded"
fi

echo "▶ web, api, agents"
for p in $PORT_WEB $PORT_API $PORT_AGENTS 3144; do stop_port $p; done
# The twin (building physics) shares a token with the web app; generated once per demo.
if ! grep -q TWIN_API_TOKEN "$STATE/env"; then
  T=$(openssl rand -hex 16)
  { echo "TWIN_API_TOKEN=$T"; echo "TWIN_SERVICE_URL=http://127.0.0.1:3144"; echo "TWIN_SERVICE_TOKEN=$T"; } >> "$STATE/env"
fi
set -a; . "$STATE/env"; set +a
(cd "$EMS_SRC/twin" && PORT=3144 node index.mjs > "$STATE/twin.log" 2>&1 &)
(cd "$SRV" && PORT=$PORT_API HTTPS_PORT=$((PORT_API + 1)) EMS_CLOUD_URL=http://127.0.0.1:$PORT_API AGENT_SERVICE_URL=http://127.0.0.1:$PORT_AGENTS node server.js > "$STATE/api.log" 2>&1 &)
(cd "$SRV" && EMS_API_BASE_URL=http://127.0.0.1:$PORT_API AGENT_SERVICE_URL=http://127.0.0.1:$PORT_AGENTS node src/app.js > "$STATE/web.log" 2>&1 &)
(cd "$EMS_SRC/agents" && AGENTS_LLM_TIMEOUT_MS=300000 PORT=$PORT_AGENTS EMS_API_URL=http://127.0.0.1:$PORT_WEB OLLAMA_URL=http://127.0.0.1:$PORT_LLM OLLAMA_MODEL=llama3.2 node index.mjs > "$STATE/agents.log" 2>&1 &)
wait_health $PORT_WEB; wait_health $PORT_API
echo "✔ EMS demo on http://127.0.0.1:$PORT_WEB — ci@ems.test / $EMS_TEST_USER_PASSWORD (logs in $STATE)"
