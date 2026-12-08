#!/usr/bin/env bash
# Builds the frontend, enforces static bundle hygiene, and deploys to Caddy web root.
set -euo pipefail

WEB_ROOT="${1:-/srv/policydesk}"
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
FRONTEND_DIR="${SCRIPT_DIR}/../frontend"

cd "${FRONTEND_DIR}"
npm ci
npm run build

echo "Running static bundle hygiene scan on dist/..."
if grep -rnE 'service_role|sb_secret_|lovable|supabase\.co' dist/; then
  echo "ERROR: Forbidden key or Lovable/hosted-Supabase hostname detected in dist/!" >&2
  exit 1
fi
echo "Hygiene scan passed: 0 forbidden strings found."

sudo mkdir -p "${WEB_ROOT}"
sudo rsync -a --delete dist/ "${WEB_ROOT}/"
sudo chown -R caddy:caddy "${WEB_ROOT}" 2>/dev/null || true
echo "Deployed frontend bundle cleanly to ${WEB_ROOT}."
