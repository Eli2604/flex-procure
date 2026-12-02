#!/usr/bin/env bash
# qnap-deploy.sh — deploy FleX Procure to the QNAP from a dev machine.
#
#   bash scripts/qnap-deploy.sh                    # QNAP_HOST from env or default below
#   QNAP_HOST=<user>@<nas-ip> bash scripts/qnap-deploy.sh
#   bash scripts/qnap-deploy.sh --pull             # use ghcr image instead of building on the NAS
#
# Ships the committed tree (git archive HEAD — uncommitted edits are NOT sent,
# on purpose: what runs is what is in git) to $REMOTE_DIR over SSH, then runs
# scripts/qnap-install.sh there, which discovers the running EMS stack and
# defines the whole setup (secrets, Nextcloud user + folders, EMS service
# token, edge route) before `docker compose up`.

set -euo pipefail

QNAP_HOST="${QNAP_HOST:-<user>@<nas-ip>}"
SSH_KEY="${SSH_KEY:-$HOME/.ssh/<your-key>}"
REMOTE_DIR="${REMOTE_DIR:-/share/Container/flex-procure}"
MODE="build"
[ "${1:-}" = "--pull" ] && MODE="pull"

SSH=(ssh -i "$SSH_KEY" -o ConnectTimeout=10 -o ServerAliveInterval=20 "$QNAP_HOST")
# QTS: docker lives in Container Station's bin, which a non-interactive SSH shell does not have on PATH.
REMOTE_ENV='export PATH=/share/CACHEDEV1_DATA/.qpkg/container-station/bin:$PATH;'
cd "$(dirname "${BASH_SOURCE[0]}")/.."

if [ -n "$(git status --porcelain)" ]; then
  echo "⚠ Uncommitted changes are not deployed (git archive HEAD). Commit first if you want them." >&2
fi

echo "▶ Checking SSH to ${QNAP_HOST}"
"${SSH[@]}" "${REMOTE_ENV} echo ok; docker version --format 'docker {{.Server.Version}}'" || {
  echo "✗ Cannot reach ${QNAP_HOST}. On the LAN/VPN? Override with QNAP_HOST=user@ip." >&2; exit 1; }

echo "▶ Shipping $(git rev-parse --short HEAD) to ${REMOTE_DIR}"
# Keep .env and data/ that already exist on the NAS; replace everything else.
git archive --format=tar HEAD | "${SSH[@]}" "mkdir -p '${REMOTE_DIR}/src-new' && tar -x -C '${REMOTE_DIR}/src-new' \
  && cd '${REMOTE_DIR}' && rm -rf app && mv src-new app && echo '$(git rev-parse HEAD)' > app/REVISION"

echo "▶ Installing on the NAS"
"${SSH[@]}" "${REMOTE_ENV} cd '${REMOTE_DIR}' && LAN_IP='${QNAP_HOST##*@}' DEPLOY_MODE='${MODE}' bash app/scripts/qnap-install.sh"
