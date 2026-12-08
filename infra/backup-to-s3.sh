#!/usr/bin/env bash
# Nightly Postgres pg_dump + storage archive to KMS-encrypted S3 + CloudWatch BackupSuccess metric.
set -euo pipefail

STACK_DIR="${STACK_DIR:-/opt/supabase/stack}"
BACKUP_BUCKET="${BACKUP_BUCKET:?Set BACKUP_BUCKET env var}"
AWS_REGION="${AWS_REGION:-ap-southeast-2}"
DB_CONTAINER="${DB_CONTAINER:-supabase-db}"
DB_USER="${DB_USER:-supabase_admin}"
DB_NAME="${DB_NAME:-postgres}"

TIMESTAMP="$(date -u +%Y%m%dT%H%M%SZ)"
WORKDIR="$(mktemp -d)"
trap 'rm -rf "${WORKDIR}"' EXIT

echo "[${TIMESTAMP}] Starting PolicyDesk AI backup..."
docker exec "${DB_CONTAINER}" pg_dump -U "${DB_USER}" -Fc "${DB_NAME}" > "${WORKDIR}/db-${TIMESTAMP}.backup"
tar -czf "${WORKDIR}/storage-${TIMESTAMP}.tar.gz" -C "${STACK_DIR}/volumes" storage

aws s3 cp "${WORKDIR}/db-${TIMESTAMP}.backup"   "s3://${BACKUP_BUCKET}/postgres/db-${TIMESTAMP}.backup"   --region "${AWS_REGION}"   --sse aws:kms

aws s3 cp "${WORKDIR}/storage-${TIMESTAMP}.tar.gz"   "s3://${BACKUP_BUCKET}/storage/storage-${TIMESTAMP}.tar.gz"   --region "${AWS_REGION}"   --sse aws:kms

# Emit dead-man CloudWatch metric so silent backup failures trigger an alarm
aws cloudwatch put-metric-data   --region "${AWS_REGION}"   --namespace "PolicyDesk/Backups"   --metric-name "BackupSuccess"   --value 1   --unit Count

echo "[${TIMESTAMP}] Backup uploaded and BackupSuccess metric published."
