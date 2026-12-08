# 03 — Operations, Recovery & Cutover Runbook

Written with clear step-by-step headings so both engineers and non-technical founders can follow procedures safely.

## 1. Accessing the Server (Zero SSH / Port 22 Closed)
Admin access uses **AWS Systems Manager (SSM) Session Manager**:
```bash
aws ssm start-session --target <instance-id> --region <aws-region>
```
To open Supabase Studio privately without exposing any port to the internet:
```bash
aws ssm start-session --target <instance-id> --region <aws-region> \
  --document-name AWS-StartPortForwardingSession \
  --parameters '{"portNumber":["8000"],"localPortNumber":["8000"]}'
```

## 2. Rotating Secrets
1. Update the target key inside the JSON secret in **AWS Secrets Manager** (`policydesk/prod/env`).
2. Re-render the root-only `.env` file on the instance: `./infra/render-env.sh policydesk/prod/env <aws-region>`.
3. Recreate affected containers: `cd /opt/supabase/stack && sh run.sh start`.
4. Note: rotating `JWT_SECRET` invalidates active browser sessions; users simply sign back in with their existing passwords.

## 3. Upgrading Self-Hosted Supabase
1. Run an on-demand backup first: `BACKUP_BUCKET=<bucket> ./infra/backup-to-s3.sh`.
2. Review the Supabase self-hosted changelog for any one-way database or storage migrations.
3. Run `cd /opt/supabase/stack && sh update.sh`, then verify `scripts/isolation-test.ts` passes.

## 4. Running Backups & Clean-Instance Restore Drill
* **Automated schedule:** Nightly cron runs `infra/backup-to-s3.sh`, uploading an encrypted Postgres `.backup` and storage archive to S3 and publishing `BackupSuccess=1` to CloudWatch.
* **Clean-instance restore drill steps:**
  1. Launch a fresh EC2 instance with the same IAM role and Security Group.
  2. Install Docker + pinned Supabase release (`self-hosted/v0.8.6`) + Caddy.
  3. Render `.env` via `infra/render-env.sh` and start the stack (`sh run.sh start`).
  4. Download the latest `.backup` from S3 and run `./infra/restore-from-backup.sh <file.backup>`.
  5. Restore private storage via `npx tsx scripts/import-storage.ts` (or extract the S3 storage archive).
  6. Deploy Edge Functions (`./infra/deploy-functions.sh`) and frontend (`./infra/deploy-frontend.sh`).
  7. Run `scripts/isolation-test.ts` and confirm 14/14 green.
* **Measured Restore Drill Timing:** *(Record actual start time, end time, and measured RTO in minutes after your Day 2 drill.)*

## 5. Production Cutover & Rollback
* **24-Hour Export Rule:** Lovable Cloud permits only **1 database export per 24 hours**. Complete any practice export at least 24 hours before the cutover freeze.
* **Cutover sequence:** Unpublish Lovable Cloud (freeze writes) → trigger final export → run `restore-from-backup.sh` + `import-storage.ts` → run `isolation-test.ts` → switch DNS to AWS Elastic IP → announce go-live (existing users sign in with original passwords).
* **Rollback:** Re-publish Lovable Cloud and revert the DNS `A` record. Never click *Remove database* on Lovable Cloud during the pilot window.
