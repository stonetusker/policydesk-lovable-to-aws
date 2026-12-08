#!/usr/bin/env bash
# Fetches bundled JSON secret from AWS Secrets Manager and renders a root-only .env overlay.
set -euo pipefail

SECRET_ID="${1:-policydesk/prod/env}"
AWS_REGION="${2:-ap-southeast-2}"
TARGET_ENV="${3:-/opt/supabase/stack/.env}"

echo "Fetching secret ${SECRET_ID} from AWS Secrets Manager (${AWS_REGION})..."
SECRET_JSON="$(aws secretsmanager get-secret-value   --region "${AWS_REGION}"   --secret-id "${SECRET_ID}"   --query SecretString   --output text)"

TMP_ENV="$(mktemp)"
chmod 600 "${TMP_ENV}"

# Render KEY=VALUE lines safely from JSON object
echo "${SECRET_JSON}" | jq -r 'to_entries[] | "\(.key)=\(.value)"' > "${TMP_ENV}"

sudo mv "${TMP_ENV}" "${TARGET_ENV}"
sudo chown root:root "${TARGET_ENV}"
sudo chmod 600 "${TARGET_ENV}"
echo "Rendered root-only ${TARGET_ENV} (mode 0600)."
