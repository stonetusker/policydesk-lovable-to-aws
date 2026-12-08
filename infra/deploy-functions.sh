#!/usr/bin/env bash
# Deploys Edge Functions into self-hosted Supabase volume, recreates functions container, and smoke-tests 401.
set -euo pipefail

STACK_DIR="${1:-/opt/supabase/stack}"
PUBLIC_URL="${2:-http://127.0.0.1:8000}"
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
SRC_FUNCS="${SCRIPT_DIR}/../supabase/functions"
DEST_FUNCS="${STACK_DIR}/volumes/functions"

mkdir -p "${DEST_FUNCS}"
rsync -a --delete "${SRC_FUNCS}/" "${DEST_FUNCS}/"

cd "${STACK_DIR}"
sh run.sh recreate functions

echo "Smoke-testing unauthenticated call (expect HTTP 401)..."
sleep 3
HTTP_CODE="$(curl -s -o /dev/null -w '%{http_code}' -X POST "${PUBLIC_URL}/functions/v1/evaluate-document")"
if [[ "${HTTP_CODE}" != "401" ]]; then
  echo "ERROR: Expected 401 without JWT, got ${HTTP_CODE}" >&2
  exit 1
fi
echo "Edge Function deployed and verified (unauthenticated request returned HTTP 401)."
