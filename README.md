# PolicyDesk AI — Lovable Cloud to AWS Migration Reference Build

**Stonetusker Systems · Reusable Portfolio Reference Architecture (Synthetic Data)**

PolicyDesk AI is a multi-tenant corporate policy and document-review SaaS application originally designed for **Lovable Cloud** and migrated end-to-end onto a **hardened single-instance AWS deployment** running self-hosted Supabase (`self-hosted/v0.8.6`), PostgreSQL 17, Envoy API gateway, Deno Edge Functions, and Caddy TLS.

> **Transparency Notice:** This repository is a Stonetusker Systems reference build executed on synthetic policy data. It demonstrates the exact migration, multi-tenant security verification, AI spend enforcement, backup/restore drill, and operational handover we deliver inside a client's own AWS account.

---

## What This Reference Build Proves

1. **Zero Data or Capability Loss:** Full migration of schema, RLS policies, existing Auth users (with bcrypt password hashes), private storage files (preserving exact `{org_id}/{uuid}-{filename}` paths and SHA-256 checksums), and Deno Edge Functions—with zero Lovable runtime dependencies.
2. **Security Verified, Not Claimed:** One automated test suite (`scripts/isolation-test.ts`) runs unchanged against Lovable Cloud (before), AWS (after), and AWS (post-restore drill), verifying 14 security, isolation, RBAC, write-forgery, and concurrent AI spend-cap assertions.
3. **Hardened, Low-Cost Pilot Footprint:** Single hardened EC2 instance (`t3.medium` or `t3.large`), zero public SSH (Port 22 closed; admin exclusively via AWS SSM Session Manager), localhost-bound database/gateway ports via YAML `!override`, Secrets Manager integration, automated encrypted S3 backups, and CloudWatch alarms.

---

## Architecture Overview

```text
Internet (HTTPS 443 / HTTP 80 only — Port 22 CLOSED)
        │
        ▼
┌───────────────────────────────────────────────────────────────────┐
│  AWS EC2 (Ubuntu 24.04 LTS · Encrypted 40 GB gp3 EBS)             │
│  IAM Instance Profile (SSM, S3 Backup Prefix, Secrets, CW)        │
│                                                                   │
│  ┌─────────────────────────────────────────────────────────────┐  │
│  │ Caddy Reverse Proxy (Automatic TLS 1.3 + Security Headers)  │  │
│  │  • /auth/*, /rest/*, /storage/*, /functions/* ──► 127.0.0.1 │  │
│  │  • /* ──► Static React/TS SPA (/srv/policydesk)             │  │
│  └──────────────────────────┬──────────────────────────────────┘  │
│                             ▼                                     │
│  ┌─────────────────────────────────────────────────────────────┐  │
│  │ Self-Hosted Supabase Stack (Docker · 127.0.0.1 bound only)  │  │
│  │  • Envoy (api-gw)  • GoTrue Auth (Amazon SES SMTP)          │  │
│  │  • PostgREST       • Storage API (private bucket + RLS)     │  │
│  │  • Postgres 17     • Supavisor Pooler                       │  │
│  │  • Edge Runtime (Deno: evaluate-document ──► Anthropic API) │  │
│  │  • Studio (accessible ONLY via AWS SSM port forwarding)     │  │
│  └─────────────────────────────────────────────────────────────┘  │
└──────────────┬─────────────────────────┬──────────────────────────┘
               │ Nightly pg_dump + files │ Metrics & Alarms
               ▼                         ▼
    Private KMS-Encrypted S3      Amazon CloudWatch + AWS Budgets
    (Versioned + DLM Snapshots)   (CPU, Disk>80%, Status, BackupSuccess)
```

---

## Quick Start

### 1. Local Frontend Setup
Requires **Node.js 22+ LTS**.
```bash
cd frontend
cp .env.example .env
# Set VITE_SUPABASE_URL and VITE_SUPABASE_ANON_KEY
npm install
npm run dev
```

### 2. Apply Database Schema & RLS
Apply `supabase/migrations/20261208000001_init_policydesk.sql` against your Supabase Postgres instance (creates all 6 tables, enums, `SECURITY DEFINER` helpers, atomic `FOR UPDATE` budget ledger RPCs, RLS policies, and the private `confidential-docs` storage bucket).

### 3. Deploy Edge Function (Self-Hosted)
```bash
./infra/deploy-functions.sh /opt/supabase/stack
```

### 4. Run Automated Isolation & Parity Test Suite
```bash
cd scripts
cp .env.example .env
# Fill in SUPABASE_URL, SUPABASE_ANON_KEY, and the 4 seeded user logins
npm install
npx tsx isolation-test.ts --dist ../frontend/dist --out ../docs/evidence/after-aws.json
```

---

## Documentation Index

| Document | Purpose |
| :--- | :--- |
| [`docs/01-lovable-dependency-audit.md`](docs/01-lovable-dependency-audit.md) | Complete Lovable Cloud dependency audit, export limits, and removal verification |
| [`docs/02-architecture-and-decisions.md`](docs/02-architecture-and-decisions.md) | AWS target architecture, Architecture Decision Records (ADRs), cost breakdown, and scale-up triggers |
| [`docs/03-runbook.md`](docs/03-runbook.md) | Founder-friendly operations runbook: deploy, rotate secrets, upgrades, backups, timed restore drill, cutover & rollback |
| [`docs/04-ai-data-handling.md`](docs/04-ai-data-handling.md) | Direct Anthropic commercial terms vs Amazon Bedrock geographic profiles, cross-border compliance, and prompt-injection defenses |
| [`docs/evidence/`](docs/evidence/) | Saved JSON pass/fail outputs from Lovable Cloud (before), AWS (after), and AWS (post-restore drill) |
