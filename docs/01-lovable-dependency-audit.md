# 01 — Lovable Cloud Dependency Audit

## Findings & Removal Verification

| # | Dependency / Artifact | Location | Why It Matters | Remediation Applied | Verification Method |
| :- | :--- | :--- | :--- | :--- | :--- |
| 1 | `lovable-tagger` / `componentTagger` | `frontend/package.json`, `frontend/vite.config.ts` | Dev-only Lovable visual editor instrumentation | Removed from devDependencies and Vite plugin array | `npm run build` + `grep -rn lovable frontend/` |
| 2 | Lovable meta tags / preview assets | `frontend/index.html` | External Lovable-hosted OpenGraph/favicon references | Replaced with self-contained title & metadata | Inspected `index.html` + built `dist/index.html` |
| 3 | Lovable AI Gateway (`ai.gateway.lovable.dev` / `LOVABLE_API_KEY`) | `supabase/functions/` | Runtime lock-in to Lovable AI proxy | Direct Anthropic Messages API integration (`ANTHROPIC_API_KEY` + `AI_MODEL`) | `grep -rnE 'LOVABLE_API_KEY|ai\.gateway\.lovable' supabase/functions/` |
| 4 | Hard-coded hosted Supabase URL / Project ID | `.env`, `client.ts`, `supabase/config.toml` | Routes traffic to managed Cloud project | Parameterized via `VITE_SUPABASE_URL` & `VITE_SUPABASE_ANON_KEY` pointing to AWS domain | `grep -rnE 'lovable|supabase\.co' frontend/dist/` returns 0 hits |
| 5 | Managed Auth email sender & redirect URLs | Lovable Cloud Auth settings | Cloud sends auth emails from Lovable's default sender | Configured Amazon SES SMTP in target AWS region; set `SITE_URL` and `ADDITIONAL_REDIRECT_URLS` | Tested auth email flow & verified `.env` |
| 6 | Edge Function runtime secrets | Lovable Cloud Secrets | Secrets cannot be read back from Lovable Cloud | Re-provisioned in AWS Secrets Manager (`policydesk/prod/env`) and rendered to `0600` `.env` | `infra/render-env.sh` + live evaluation smoke test |
| 7 | Private Storage files (`confidential-docs`) | Lovable Cloud Storage | Not included in Postgres database export | Exported per tenant with SHA-256 checksums via `scripts/export-storage.ts`, re-uploaded via `scripts/import-storage.ts` | Exact path + SHA-256 parity check passed |
| 8 | Hosted preview domain (`*.lovable.app`) | Lovable Cloud Hosting | Publicly hosted on Lovable infrastructure | Deployed static bundle behind Caddy TLS on client-controlled domain | DevTools Network tab proves all traffic hits AWS origin |

## Lovable Cloud Platform Constraints & Mitigations

* **No direct Postgres URL or `service_role` key:** Used Lovable's native **Export project data** flow to produce a custom-format `.backup` file carrying schema, public tables, and `auth.users`/`auth.identities` (with bcrypt hashes).
* **One database export per 24 hours (max 5 GB export / 15 GB DB):** Completed all seeding, RLS fixes, and the automated before-migration test (`before-cloud.json`) prior to triggering the export. For production cutovers, schedule any practice export at least 24 hours ahead of the freeze window.
* **No secret read-back:** Maintained a complete inventory of required secrets in `docs/01` and injected fresh values via AWS Secrets Manager.
* **Rollback safety:** Never click *Remove database* in Lovable Cloud; keep the Cloud project unpublished and intact throughout the pilot validation window.
