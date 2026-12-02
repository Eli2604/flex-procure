#!/usr/bin/env bash
# Starts the showcase stack (dummy data only) on http://localhost:3160 and seeds it once.
# Login: demo@flexprocure.example / demo-showcase.  Stop: bash tools/demo/up.sh down
set -euo pipefail
cd "$(dirname "$0")/../.."
export PROCURE_DATA_DIR=./tools/demo/.data PROCURE_PUBLISH=127.0.0.1:3160 PROCURE_MCP_PUBLISH=127.0.0.1:3161
ENVF=.env; [ -f "$ENVF" ] || ENVF=.env.example
DC=(docker compose -p flex-procure-demo --env-file "$ENVF" -f docker-compose.yml -f docker-compose.local.yml -f tools/demo/docker-compose.demo.yml)
if [ "${1:-}" = down ]; then "${DC[@]}" down -v; rm -rf tools/demo/.data; exit 0; fi
"${DC[@]}" up -d --build
for _ in $(seq 1 60); do curl -fsS http://localhost:3160/health >/dev/null 2>&1 && break; sleep 2; done
docker exec flex-procure-demo-procure-1 node tools/demo/seed.mjs
echo "Demo: http://localhost:3160  (demo@flexprocure.example / demo-showcase)"
