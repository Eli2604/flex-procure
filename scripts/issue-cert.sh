#!/bin/sh
# Run ON THE NAS. Issues or renews FleX Procure's own HTTPS certificate from the step-ca
# that already runs there (the CA whose root your laptops/phones already trust for the
# EMS), and restarts the web container so it serves it. The EMS edge is not touched.
#
#   sh scripts/issue-cert.sh <step-ca-container> [name ...]
#   e.g. sh scripts/issue-cert.sh <ca-container> procure.local
# Env: STEP_PROVISIONER (admin), STEP_PASSWORD_FILE (/home/step/ca-password),
#      CERT_DURATION (2160h = 90 days), PROCURE_DIR (/share/Container/flex-procure)
# Nothing host-specific is stored here: the CA container and names are arguments.
set -eu
CA=${1:?step-ca container name}; shift
[ $# -gt 0 ] || set -- procure.local
DIR=${PROCURE_DIR:-/share/Container/flex-procure}
export PATH=/share/CACHEDEV1_DATA/.qpkg/container-station/bin:$PATH
export HOME=${HOME:-/tmp}
SANS=""; for n in "$@"; do SANS="$SANS --san $n"; done

trap 'docker exec "$CA" rm -f /tmp/procure.crt /tmp/procure.key' EXIT
# shellcheck disable=SC2086
docker exec "$CA" step ca certificate "$1" /tmp/procure.crt /tmp/procure.key $SANS \
  --ca-url https://localhost:9000 --root /home/step/certs/root_ca.crt \
  --provisioner "${STEP_PROVISIONER:-admin}" --provisioner-password-file "${STEP_PASSWORD_FILE:-/home/step/ca-password}" \
  --not-after "${CERT_DURATION:-2160h}" --force

DATA=$(grep '^PROCURE_DATA_DIR=' "$DIR/.env" 2>/dev/null | cut -d= -f2-); DATA=${DATA:-$DIR/data}
# Written through a root helper: the data dir belongs to the container's node user (uid 1000).
put() { docker run -i --rm --user 0 -v "$DATA:/d" --entrypoint sh alpine:3.20 -c "mkdir -p /d/tls && cat > /d/tls/$1 && chown 1000:1000 /d/tls/$1 && chmod $2 /d/tls/$1"; }
# Leaf first, then the intermediate: clients validate against the root.
docker exec "$CA" sh -c 'cat /tmp/procure.crt /home/step/certs/intermediate_ca.crt' | put fullchain.pem 644
docker exec "$CA" cat /tmp/procure.key | put key.pem 600
# The compose file lives in app/ (qnap-deploy.sh), the .env one level up.
cd "$DIR/app"; DC="docker compose --env-file $DIR/.env -p flex-procure"
$DC up -d --force-recreate procure
if $DC config --services | grep -qx procure-mdns; then $DC up -d --force-recreate --no-deps procure-mdns; fi
echo "Certificate for: $*"
