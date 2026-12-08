# 02 — Target AWS Architecture & Decision Record

## Target Stack Summary (Worked Region: `ap-southeast-2`, Portable to Any AWS Region)

| Layer | Selection | Rationale |
| :--- | :--- | :--- |
| **Compute** | 1 × EC2 `t3.medium` (4 GB) or `t3.large` (8 GB), Ubuntu 24.04 LTS, 40 GB encrypted `gp3` EBS | Analytics & Vector are opt-in in `self-hosted/v0.8.6`; measure RAM under the 5-way race test on `t3.medium` before sizing up. |
| **Edge & TLS** | Caddy on EC2 (automatic TLS 1.3; proxies `/auth/*`, `/rest/*`, `/storage/*`, `/functions/*` to `127.0.0.1:8000`; serves SPA via `try_files`) | Single origin eliminates CORS and reduces moving parts; Studio stays unreachable publicly. S3 + CloudFront is the documented scale-up path. |
| **Backend** | Official Supabase Docker setup pinned to `self-hosted/v0.8.6` (Postgres 17, Envoy `api-gw`, Supavisor, GoTrue, PostgREST, Storage, Edge Runtime) | Closest runtime parity with Lovable Cloud; `.supabase-version` supports controlled upgrades via `update.sh`. |
| **Network** | Security Group inbound 80 & 443 only; Port 22 closed; admin exclusively via AWS SSM Session Manager | Eliminates SSH attack surface; internal ports bound strictly to `127.0.0.1` via YAML `!override`. |
| **Secrets** | AWS Secrets Manager (1 bundled JSON secret) | Fetched by EC2 IAM role at deploy time into a root-only `0600` `.env`. |
| **Backups & Monitoring** | Nightly `pg_dump` + storage archive to private KMS-encrypted, versioned S3 + daily DLM EBS snapshots; CloudWatch Agent + 4 alarms (incl. missing `BackupSuccess`) + AWS Budgets | Honest pilot SLAs: **RPO ≤ 24 hours**, **RTO ~1–2 hours**. |

## Architecture Decision Records (ADRs)

1. **Why not ECS, EKS, RDS, or Aurora for a pilot?**
   A controlled early-stage pilot (5–25 users) does not justify container orchestration complexity or $150–$300+/mo managed database minimums when a single hardened EC2 instance with nightly encrypted S3 dumps and EBS snapshots meets security, isolation, and recovery requirements.
2. **Why self-hosted Supabase on EC2 instead of Managed Supabase?**
   Enterprise-pilot customers often require 100% single-account AWS ownership, direct IAM governance, and strict in-region data residency inside their own AWS boundary.
3. **Single-instance trade-off & scale-up triggers:**
   A single instance accepts brief downtime during host maintenance or replacement (~1–2h RTO). Upgrade to **Amazon RDS (Multi-AZ)** + **S3/CloudFront** + separate compute once concurrent usage exceeds ~25 active users, contractual uptime exceeds 99.5%, or the product transitions from pilot to broad commercial rollout.

## Pricing Table (Verify Every Line in AWS Pricing Calculator Before Sharing)

*Benchmark region: `ap-southeast-2` (Sydney, On-Demand USD). Deploying in `us-east-1` or `ap-south-1` lowers EC2 compute by ~15–22%.*

| AWS Service | Configuration & Assumptions | Estimated 7-Day Showcase | Estimated Monthly (24/7) |
| :--- | :--- | ---: | ---: |
| Amazon EC2 | 1 × `t3.medium` ($0.0528/hr) [or `t3.large` $0.1056/hr] | $8.87 [$17.74] | $38.54 [$77.09] |
| Amazon EBS (`gp3`) | 40 GB encrypted volume @ $0.096/GB-mo | $0.90 | $3.84 |
| EBS Snapshots (DLM) | Daily incremental (~10 GB changed blocks) | ~$0.20 | ~$0.60–$1.50 |
| Public IPv4 | 1 × Elastic IP @ $0.005/hr | $0.84 | $3.65 |
| AWS Secrets Manager | 1 bundled JSON secret @ $0.40/secret-mo | $0.40 | $0.40 |
| AWS KMS | AWS-managed keys (`aws/s3`, `aws/ebs`, `aws/secretsmanager`) | $0.00 | $0.00 |
| Amazon S3 | Private versioned backup bucket (< 1 GB) | < $0.05 | < $0.05 |
| CloudWatch / Budgets / SSM / SES | Agent metrics + 4 alarms + Session Manager + <100 emails | $0.00–$0.50 | $0.00–$1.60 |
| Route 53 Hosted Zone | Optional (skip if using existing DNS provider) | $0.50 (or $0) | $0.50 (or $0) |
| **Estimated Infrastructure Total** | **`t3.medium` / `t3.large`** | **~$12 / ~$21** | **~$48–$51 / ~$87–$90** |
| External AI Provider | Usage-based (capped per org via PostgreSQL ledger) | < $1.00 | Variable (capped) |
