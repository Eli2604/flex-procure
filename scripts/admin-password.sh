#!/usr/bin/env bash
# Copy a FleX Procure setting (default: the admin password) from the NAS to the
# clipboard — never printed. Host/user/key from the gitignored .deploy.env.
#   bash scripts/admin-password.sh [PROCURE_API_TOKEN]
set -euo pipefail
NAME="${1:-PROCURE_ADMIN_PASSWORD}"
[[ "$NAME" =~ ^[A-Z][A-Z0-9_]+$ ]] || { echo "Not a setting name: $NAME" >&2; exit 1; }
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
# shellcheck disable=SC1091
. "$ROOT/.deploy.env"
: "${QNAP_HOST:?QNAP_HOST missing in .deploy.env}"
VAL="$(ssh -i "${SSH_KEY:-$HOME/.ssh/id_ed25519}" -o BatchMode=yes -o ConnectTimeout=10 "$QNAP_HOST" \
  "grep '^${NAME}=' /share/Container/flex-procure/.env | cut -d= -f2-")"
[ -n "$VAL" ] || { echo "Could not read $NAME from the NAS" >&2; exit 1; }
if command -v clip.exe >/dev/null; then printf %s "$VAL" | clip.exe
elif command -v pbcopy >/dev/null; then printf %s "$VAL" | pbcopy
elif command -v xclip >/dev/null; then printf %s "$VAL" | xclip -selection clipboard
else echo "No clipboard tool found; not printing the value." >&2; exit 1; fi
echo "$NAME copied to the clipboard (${#VAL} characters). Not shown or stored here."
