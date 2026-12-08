/**
 * Exports all private objects from the `confidential-docs` bucket using one authenticated
 * session per tenant, recording exact file_path strings, byte sizes, and SHA-256 checksums.
 */
import "dotenv/config";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { createClient } from "@supabase/supabase-js";

const SUPABASE_URL = process.env.SUPABASE_URL!;
const SUPABASE_ANON_KEY = process.env.SUPABASE_ANON_KEY!;
const EXPORT_DIR = path.resolve("./storage-export");
const MANIFEST_PATH = path.resolve("./storage-manifest.json");

interface ManifestEntry {
  tenant_label: string;
  org_id: string;
  file_path: string;
  local_file: string;
  bytes: number;
  sha256: string;
}

async function exportTenant(label: string, email: string, password: string): Promise<ManifestEntry[]> {
  const client = createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
    auth: { persistSession: false },
  });

  const { data: authData, error: authErr } = await client.auth.signInWithPassword({ email, password });
  if (authErr || !authData.user) throw new Error(`Auth failed for ${label}: ${authErr?.message}`);

  const { data: docs, error: docsErr } = await client
    .from("documents")
    .select("org_id, file_path");
  if (docsErr) throw new Error(`Documents query failed for ${label}: ${docsErr.message}`);

  const entries: ManifestEntry[] = [];
  for (const doc of docs ?? []) {
    const { data: blob, error: dlErr } = await client.storage
      .from("confidential-docs")
      .download(doc.file_path);
    if (dlErr || !blob) throw new Error(`Download failed for ${doc.file_path}: ${dlErr?.message}`);

    const buf = Buffer.from(await blob.arrayBuffer());
    const sha256 = crypto.createHash("sha256").update(buf).digest("hex");
    const localFull = path.join(EXPORT_DIR, doc.file_path);
    fs.mkdirSync(path.dirname(localFull), { recursive: true });
    fs.writeFileSync(localFull, buf);

    entries.push({
      tenant_label: label,
      org_id: doc.org_id,
      file_path: doc.file_path,
      local_file: path.relative(process.cwd(), localFull),
      bytes: buf.length,
      sha256,
    });
  }
  return entries;
}

async function main() {
  fs.mkdirSync(EXPORT_DIR, { recursive: true });
  const alphaEntries = await exportTenant(
    "alpha",
    process.env.ALPHA_ADMIN_EMAIL!,
    process.env.ALPHA_ADMIN_PASSWORD!
  );
  const betaEntries = await exportTenant(
    "beta",
    process.env.BETA_ADMIN_EMAIL!,
    process.env.BETA_ADMIN_PASSWORD!
  );

  const manifest = {
    exported_at: new Date().toISOString(),
    source_url: SUPABASE_URL,
    bucket: "confidential-docs",
    total_files: alphaEntries.length + betaEntries.length,
    files: [...alphaEntries, ...betaEntries],
  };

  fs.writeFileSync(MANIFEST_PATH, JSON.stringify(manifest, null, 2));
  console.log(`Exported ${manifest.total_files} files -> ${MANIFEST_PATH}`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
