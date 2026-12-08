#!/usr/bin/env bash
# Selective data-only restore from Lovable Cloud or S3 custom-format .backup file.
# Requires PostgreSQL 16+ pg_restore. Runs schema migrations from Git first.
set -euo pipefail

BACKUP_FILE="${1:?Usage: restore-from-backup.sh <path-to-.backup> [db-container]}"
DB_CONTAINER="${2:-supabase-db}"
DB_USER="${DB_USER:-supabase_admin}"
DB_NAME="${DB_NAME:-postgres}"
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
MIGRATION_FILE="${SCRIPT_DIR}/../supabase/migrations/20261208000001_init_policydesk.sql"

echo "1/4 Applying schema, RLS, RPCs, and storage policies from Git..."
docker exec -i "${DB_CONTAINER}" psql -U "${DB_USER}" -d "${DB_NAME}" -v ON_ERROR_STOP=1 < "${MIGRATION_FILE}"

echo "2/4 Disabling signup trigger on_auth_user_created as ${DB_USER}..."
docker exec -i "${DB_CONTAINER}" psql -U "${DB_USER}" -d "${DB_NAME}" -v ON_ERROR_STOP=1 -c   "ALTER TABLE auth.users DISABLE TRIGGER on_auth_user_created;"

restore_table() {
  local schema="$1"
  local table="$2"
  echo "    Restoring ${schema}.${table}..."
  docker exec -i "${DB_CONTAINER}" pg_restore     -U "${DB_USER}" -d "${DB_NAME}"     --data-only --disable-triggers     --schema="${schema}" --table="${table}" < "${BACKUP_FILE}"
}

echo "3/4 Restoring auth users/identities first, then public tables in FK order..."
restore_table auth users
restore_table auth identities
restore_table public organizations
restore_table public profiles
restore_table public user_roles
restore_table public documents
restore_table public ai_evaluations
restore_table public ai_usage_ledger

echo "4/4 Re-enabling signup trigger on_auth_user_created..."
docker exec -i "${DB_CONTAINER}" psql -U "${DB_USER}" -d "${DB_NAME}" -v ON_ERROR_STOP=1 -c   "ALTER TABLE auth.users ENABLE TRIGGER on_auth_user_created;"

echo "Database restore completed. Next: run scripts/import-storage.ts to restore private files."
