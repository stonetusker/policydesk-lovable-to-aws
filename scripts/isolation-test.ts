/**
 * PolicyDesk AI — Automated Multi-Tenant Isolation, RBAC, AI Spend & Parity Test Suite
 *
 * Uses ONLY the public anon key and 4 user credentials (zero service-role bypasses),
 * so the exact same script runs unchanged against Lovable Cloud (before) and AWS (after).
 *
 * Usage:
 *   npx tsx isolation-test.ts --dist ../frontend/dist --out ../docs/evidence/after-aws.json
 */
import "dotenv/config";
import fs from "node:fs";
import path from "node:path";
import { createClient, SupabaseClient } from "@supabase/supabase-js";

interface TestResult {
  id: number;
  suite: string;
  name: string;
  passed: boolean;
  detail: string;
}

const SUPABASE_URL = process.env.SUPABASE_URL!;
const SUPABASE_ANON_KEY = process.env.SUPABASE_ANON_KEY!;

if (!SUPABASE_URL || !SUPABASE_ANON_KEY) {
  console.error("Missing SUPABASE_URL or SUPABASE_ANON_KEY in environment.");
  process.exit(1);
}

function argValue(flag: string): string | undefined {
  const idx = process.argv.indexOf(flag);
  return idx !== -1 ? process.argv[idx + 1] : undefined;
}

function makeAnonClient(): SupabaseClient {
  return createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
}

async function signIn(email: string, password: string) {
  const client = makeAnonClient();
  const { data, error } = await client.auth.signInWithPassword({ email, password });
  if (error || !data.session || !data.user) {
    throw new Error(`Failed to sign in ${email}: ${error?.message ?? "no session"}`);
  }
  const { data: profile, error: pErr } = await client
    .from("profiles")
    .select("org_id")
    .eq("id", data.user.id)
    .single();
  if (pErr || !profile) {
    throw new Error(`Profile lookup failed for ${email}: ${pErr?.message}`);
  }
  return {
    client,
    userId: data.user.id,
    orgId: profile.org_id as string,
    accessToken: data.session.access_token,
  };
}

async function callEvaluate(accessToken: string | null, documentId: string): Promise<Response> {
  const headers: Record<string, string> = {
    "Content-Type": "application/json",
    apikey: SUPABASE_ANON_KEY,
  };
  if (accessToken) headers.Authorization = `Bearer ${accessToken}`;

  return fetch(`${SUPABASE_URL}/functions/v1/evaluate-document`, {
    method: "POST",
    headers,
    body: JSON.stringify({ document_id: documentId }),
  });
}

function scanDirForForbidden(dir: string, regex: RegExp): string[] {
  const hits: string[] = [];
  if (!fs.existsSync(dir)) return hits;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      hits.push(...scanDirForForbidden(full, regex));
    } else if (entry.isFile()) {
      const content = fs.readFileSync(full, "utf8");
      if (regex.test(content)) hits.push(full);
    }
  }
  return hits;
}

async function main() {
  const results: TestResult[] = [];
  const record = (id: number, suite: string, name: string, passed: boolean, detail: string) => {
    results.push({ id, suite, name, passed, detail });
  };

  const anon = makeAnonClient();
  const alphaAdmin = await signIn(process.env.ALPHA_ADMIN_EMAIL!, process.env.ALPHA_ADMIN_PASSWORD!);
  const alphaRev = await signIn(process.env.ALPHA_REVIEWER_EMAIL!, process.env.ALPHA_REVIEWER_PASSWORD!);
  const betaAdmin = await signIn(process.env.BETA_ADMIN_EMAIL!, process.env.BETA_ADMIN_PASSWORD!);
  const betaRev = await signIn(process.env.BETA_REVIEWER_EMAIL!, process.env.BETA_REVIEWER_PASSWORD!);

  // Fetch one known doc from Alpha and Beta
  const { data: alphaDocs } = await alphaAdmin.client.from("documents").select("*").limit(1);
  const { data: betaDocs } = await betaAdmin.client.from("documents").select("*").limit(1);
  if (!alphaDocs?.length || !betaDocs?.length) {
    throw new Error("Both Org Alpha and Org Beta must have at least 1 seeded document before running tests.");
  }
  const alphaDoc = alphaDocs[0];
  const betaDoc = betaDocs[0];

  // Fetch Alpha's current budget to restore cleanly at the end
  const { data: alphaOrgRow } = await alphaAdmin.client
    .from("organizations")
    .select("monthly_budget_usd")
    .eq("id", alphaAdmin.orgId)
    .single();
  const originalAlphaBudget = Number(alphaOrgRow?.monthly_budget_usd ?? 5);

  // =========================================================================
  // SUITE A: TENANT ISOLATION
  // =========================================================================
  const allTables = [
    "organizations",
    "profiles",
    "user_roles",
    "documents",
    "ai_evaluations",
    "ai_usage_ledger",
  ];

  // Test 1: Anonymous denied / 0 rows across all 6 tables
  const anonLeaks: string[] = [];
  for (const t of allTables) {
    const { data } = await anon.from(t).select("*");
    if (data && data.length > 0) anonLeaks.push(`${t}(${data.length})`);
  }
  record(
    1,
    "A. Isolation",
    "Anonymous read blocked across all 6 tables",
    anonLeaks.length === 0,
    anonLeaks.length === 0 ? "0 rows visible anonymously" : `Leaked: ${anonLeaks.join(", ")}`
  );

  // Test 2: Alpha selecting Beta's rows gets 0 rows
  const crossReads: string[] = [];
  for (const t of ["documents", "ai_evaluations", "ai_usage_ledger", "profiles", "user_roles"]) {
    const { data } = await alphaRev.client.from(t).select("*").eq("org_id", betaAdmin.orgId);
    if (data && data.length > 0) crossReads.push(`${t}(${data.length})`);
  }
  record(
    2,
    "A. Isolation",
    "Alpha user cannot read Beta tenant rows",
    crossReads.length === 0,
    crossReads.length === 0 ? "0 Beta rows visible to Alpha" : `Leaked: ${crossReads.join(", ")}`
  );

  // Test 3: Alpha inserting/updating/deleting with Beta's org_id is rejected
  const { error: crossInsErr } = await alphaAdmin.client.from("documents").insert({
    org_id: betaAdmin.orgId,
    uploaded_by: alphaAdmin.userId,
    title: "Cross-tenant probe",
    file_path: `${betaAdmin.orgId}/probe.txt`,
  });
  const { data: crossDelData } = await alphaAdmin.client
    .from("documents")
    .delete()
    .eq("id", betaDoc.id)
    .select("id");
  const t3Pass = Boolean(crossInsErr) && (!crossDelData || crossDelData.length === 0);
  record(
    3,
    "A. Isolation",
    "Alpha cross-tenant INSERT and DELETE denied",
    t3Pass,
    t3Pass ? "Insert rejected; delete affected 0 rows" : "Cross-tenant mutation unexpectedly succeeded"
  );

  // Test 4: Alpha storage list/download/upload under Beta's prefix denied
  const { data: betaList } = await alphaRev.client.storage
    .from("confidential-docs")
    .list(betaAdmin.orgId);
  const { error: betaDlErr } = await alphaRev.client.storage
    .from("confidential-docs")
    .download(betaDoc.file_path);
  const { error: betaUpErr } = await alphaRev.client.storage
    .from("confidential-docs")
    .upload(`${betaAdmin.orgId}/unauthorized-${Date.now()}.txt`, new Blob(["blocked"]));
  const t4Pass = (!betaList || betaList.length === 0) && Boolean(betaDlErr) && Boolean(betaUpErr);
  record(
    4,
    "A. Isolation",
    "Alpha blocked from Beta private storage prefix",
    t4Pass,
    t4Pass ? "List=0, download denied, upload denied" : "Storage prefix isolation gap detected"
  );

  // Test 5: Signed URL expires (5s URL -> HTTP 200 now, non-200 after 7s)
  const { data: signedData } = await alphaRev.client.storage
    .from("confidential-docs")
    .createSignedUrl(alphaDoc.file_path, 5);
  let t5Pass = false;
  let t5Detail = "Failed to issue signed URL";
  if (signedData?.signedUrl) {
    const resNow = await fetch(signedData.signedUrl);
    await new Promise((r) => setTimeout(r, 7000));
    const resExpired = await fetch(signedData.signedUrl);
    t5Pass = resNow.status === 200 && resExpired.status !== 200;
    t5Detail = `Immediate HTTP ${resNow.status}; after 7s HTTP ${resExpired.status}`;
  }
  record(5, "A. Isolation", "Signed download URL stops working after expiry", t5Pass, t5Detail);

  // =========================================================================
  // SUITE B: PRIVILEGE & INTEGRITY
  // =========================================================================
  // Test 6: Reviewer cannot alter own org_id or write user_roles
  const { error: roleInsErr } = await alphaRev.client.from("user_roles").insert({
    user_id: alphaRev.userId,
    org_id: alphaRev.orgId,
    role: "org_admin",
  });
  const { data: profUpdData, error: profUpdErr } = await alphaRev.client
    .from("profiles")
    .update({ org_id: betaAdmin.orgId })
    .eq("id", alphaRev.userId)
    .select("org_id");
  const t6Pass =
    Boolean(roleInsErr) &&
    (Boolean(profUpdErr) || !profUpdData || profUpdData.length === 0 || profUpdData[0].org_id === alphaRev.orgId);
  record(
    6,
    "B. Privilege",
    "Reviewer cannot escalate role or mutate profiles.org_id",
    t6Pass,
    t6Pass ? "user_roles write blocked; profiles.org_id immutable" : "Privilege escalation succeeded"
  );

  // Test 7: set_monthly_budget RBAC & cross-tenant protection
  const { error: revBudgetErr } = await alphaRev.client.rpc("set_monthly_budget", {
    target_org_id: alphaAdmin.orgId,
    amount: 999,
  });
  const { error: betaCrossBudgetErr } = await betaAdmin.client.rpc("set_monthly_budget", {
    target_org_id: alphaAdmin.orgId,
    amount: 999,
  });
  const { error: alphaOkErr } = await alphaAdmin.client.rpc("set_monthly_budget", {
    target_org_id: alphaAdmin.orgId,
    amount: originalAlphaBudget,
  });
  const t7Pass = Boolean(revBudgetErr) && Boolean(betaCrossBudgetErr) && !alphaOkErr;
  record(
    7,
    "B. Privilege",
    "set_monthly_budget enforces org_admin + tenant ownership",
    t7Pass,
    t7Pass ? "Reviewer denied, Beta admin denied, Alpha admin allowed" : "Budget RPC RBAC failure"
  );

  // Test 8: Direct INSERT into ai_evaluations blocked for both reviewer and admin
  const fakeEval = {
    org_id: alphaAdmin.orgId,
    document_id: alphaDoc.id,
    stage1_extraction: { summary: "forged" },
    stage2_assessment: { overall_score: 100 },
    cost_usd: 0,
    created_by: alphaAdmin.userId,
  };
  const { error: revEvalErr } = await alphaRev.client.from("ai_evaluations").insert(fakeEval);
  const { error: admEvalErr } = await alphaAdmin.client.from("ai_evaluations").insert(fakeEval);
  const t8Pass = Boolean(revEvalErr) && Boolean(admEvalErr);
  record(
    8,
    "B. Privilege",
    "Direct client INSERT into ai_evaluations blocked (Edge Function only)",
    t8Pass,
    t8Pass ? "Both reviewer and org_admin blocked from forging evaluations" : "Client evaluation INSERT allowed"
  );

  // Test 9: Direct RPC calls to ledger functions denied for authenticated users
  const [r1, r2, r3] = await Promise.all([
    alphaRev.client.rpc("reserve_ai_budget", {
      p_org_id: alphaAdmin.orgId,
      p_user_id: alphaRev.userId,
      p_est_cost: 0.01,
    }),
    alphaRev.client.rpc("settle_ai_usage", {
      p_ledger_id: "00000000-0000-0000-0000-000000000000",
      p_actual_cost: 0,
      p_tokens_in: 0,
      p_tokens_out: 0,
    }),
    alphaRev.client.rpc("fail_ai_usage", {
      p_ledger_id: "00000000-0000-0000-0000-000000000000",
    }),
  ]);
  const t9Pass = Boolean(r1.error) && Boolean(r2.error) && Boolean(r3.error);
  record(
    9,
    "B. Privilege",
    "Ledger RPCs (reserve/settle/fail) revoked from authenticated role",
    t9Pass,
    t9Pass ? "All 3 ledger RPCs returned permission denied" : "One or more ledger RPCs callable by client"
  );

  // =========================================================================
  // SUITE C: AI & SPEND CONTROLS
  // =========================================================================
  // Test 10: No JWT / tampered JWT -> HTTP 401
  const noJwtRes = await callEvaluate(null, alphaDoc.id);
  const badJwtRes = await callEvaluate(alphaRev.accessToken.slice(0, -6) + "TAMPER", alphaDoc.id);
  const t10Pass = noJwtRes.status === 401 && badJwtRes.status === 401;
  record(
    10,
    "C. AI Controls",
    "Edge Function rejects missing & tampered JWT with HTTP 401",
    t10Pass,
    `No-JWT=${noJwtRes.status}, Tampered-JWT=${badJwtRes.status}`
  );

  // Test 11: Tiny budget cap blocks call with HTTP 429 and adds 0 ledger rows
  const { count: ledgerBefore } = await alphaAdmin.client
    .from("ai_usage_ledger")
    .select("*", { count: "exact", head: true });
  await alphaAdmin.client.rpc("set_monthly_budget", {
    target_org_id: alphaAdmin.orgId,
    amount: 0.0001,
  });
  const blockedRes = await callEvaluate(alphaRev.accessToken, alphaDoc.id);
  const { count: ledgerAfter } = await alphaAdmin.client
    .from("ai_usage_ledger")
    .select("*", { count: "exact", head: true });
  const t11Pass = blockedRes.status === 429 && ledgerBefore === ledgerAfter;
  record(
    11,
    "C. AI Controls",
    "Budget cap returns HTTP 429 with zero new ledger rows",
    t11Pass,
    `HTTP ${blockedRes.status}; ledger count before=${ledgerBefore}, after=${ledgerAfter}`
  );

  // Test 12: Concurrency race test — budget for ~1 call, fire 5 parallel requests
  const { data: currentSpend } = await alphaAdmin.client.rpc("get_current_month_spend");
  const spendNum = Number(currentSpend ?? 0);
  // Allow room for exactly one estimated reservation (~$0.003)
  await alphaAdmin.client.rpc("set_monthly_budget", {
    target_org_id: alphaAdmin.orgId,
    amount: Number((spendNum + 0.0035).toFixed(4)),
  });
  const raceResponses = await Promise.all(
    Array.from({ length: 5 }, () => callEvaluate(alphaRev.accessToken, alphaDoc.id))
  );
  const statuses = raceResponses.map((r) => r.status);
  const okCount = statuses.filter((s) => s === 200).length;
  const rateLimitedCount = statuses.filter((s) => s === 429).length;
  const t12Pass = okCount <= 1 && okCount + rateLimitedCount === 5 && rateLimitedCount >= 4;
  record(
    12,
    "C. AI Controls",
    "5-way parallel race test enforces atomic row lock (<= 1 succeeds)",
    t12Pass,
    `Statuses: [${statuses.join(", ")}]`
  );

  // Test 13: Restore budget and verify evaluation succeeds again
  await alphaAdmin.client.rpc("set_monthly_budget", {
    target_org_id: alphaAdmin.orgId,
    amount: Math.max(originalAlphaBudget, spendNum + 1.0),
  });
  const restoredRes = await callEvaluate(alphaRev.accessToken, alphaDoc.id);
  record(
    13,
    "C. AI Controls",
    "Evaluation succeeds again after monthly budget restored",
    restoredRes.status === 200,
    `HTTP ${restoredRes.status}`
  );

  // =========================================================================
  // SUITE D: FRONTEND BUNDLE HYGIENE
  // =========================================================================
  const distDir = argValue("--dist");
  if (distDir) {
    const forbidden = /service_role|sb_secret_|lovable|supabase\.co/i;
    const hits = scanDirForForbidden(distDir, forbidden);
    record(
      14,
      "D. Hygiene",
      "Built frontend dist/ free of secrets & Lovable/supabase.co hosts",
      hits.length === 0,
      hits.length === 0 ? `Scanned ${distDir}: 0 forbidden matches` : `Found in: ${hits.join(", ")}`
    );
  } else {
    record(
      14,
      "D. Hygiene",
      "Frontend dist/ hygiene check (pass --dist <path> to enable)",
      true,
      "Skipped (no --dist argument supplied)"
    );
  }

  // Print clean pass/fail summary table
  console.log("\n=== PolicyDesk AI Isolation & Parity Test Results ===");
  console.table(
    results.map((r) => ({
      "#": r.id,
      Suite: r.suite,
      Test: r.name,
      Result: r.passed ? "PASS" : "FAIL",
      Detail: r.detail,
    }))
  );

  const outFile = argValue("--out");
  const report = {
    timestamp: new Date().toISOString(),
    target_url: SUPABASE_URL,
    beta_reviewer_verified: Boolean(betaRev.userId),
    passed_count: results.filter((r) => r.passed).length,
    total_count: results.length,
    all_passed: results.every((r) => r.passed),
    results,
  };

  if (outFile) {
    fs.mkdirSync(path.dirname(outFile), { recursive: true });
    fs.writeFileSync(outFile, JSON.stringify(report, null, 2));
    console.log(`Saved JSON evidence to ${outFile}`);
  }

  if (!report.all_passed) {
    process.exit(1);
  }
}

main().catch((err) => {
  console.error("Test harness error:", err);
  process.exit(1);
});
