/**
 * Re-uploads exported private objects through the target Storage API preserving the EXACT
 * original `{org_id}/{uuid}-{filename}` path so restored `documents` rows resolve immediately,
 * then downloads each file back to verify SHA-256 checksum parity.
 */
import "dotenv/config";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { createClient } from "@supabase/supabase-js";

const SUPABASE_URL = process.env.SUPABASE_URL!;
const SUPABASE_ANON_KEY = process.env.SUPABASE_ANON_KEY!;
const MANIFEST_PATH = path.resolve("./storage-manifest.json");

interface ManifestEntry {
  tenant_label: "alpha" | "beta";
  org_id: string;
  file_path: string;
  local_file: string;
  bytes: number;
  sha256: string;
}

async function getTenantClient(label: "alpha" | "beta") {
  const email = label === "alpha" ? process.env.ALPHA_ADMIN_EMAIL! : process.env.BETA_ADMIN_EMAIL!;
  const password =
    label === "alpha" ? process.env.ALPHA_ADMIN_PASSWORD! : process.env.BETA_ADMIN_PASSWORD!;

  const client = createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
    auth: { persistSession: false },
  });
  const { error } = await client.auth.signInWithPassword({ email, password });
  if (error) throw new Error(`Target sign-in failed for ${label}: ${error.message}`);
  return client;
}

async function main() {
  const manifest = JSON.parse(fs.readFileSync(MANIFEST_PATH, "utf8")) as {
    bucket: string;
    files: ManifestEntry[];
  };

  const clients = {
    alpha: await getTenantClient("alpha"),
    beta: await getTenantClient("beta"),
  };

  for (const item of manifest.files) {
    const client = clients[item.tenant_label];
    const buf = fs.readFileSync(path.resolve(item.local_file));
    const contentType = item.file_path.endsWith(".md") ? "text/markdown" : "text/plain";

    const { error: upErr } = await client.storage
      .from(manifest.bucket)
      .upload(item.file_path, buf, { contentType, upsert: true });

    if (upErr) throw new Error(`Upload failed for ${item.file_path}: ${upErr.message}`);

    // Download back & verify SHA-256 parity
    const { data: verifyBlob, error: dlErr } = await client.storage
      .from(manifest.bucket)
      .download(item.file_path);
    if (dlErr || !verifyBlob) throw new Error(`Verify download failed for ${item.file_path}`);

    const verifyBuf = Buffer.from(await verifyBlob.arrayBuffer());
    const verifyHash = crypto.createHash("sha256").update(verifyBuf).digest("hex");
    if (verifyHash !== item.sha256) {
      throw new Error(`Checksum mismatch for ${item.file_path}: expected ${item.sha256}, got ${verifyHash}`);
    }
    console.log(`OK  ${item.file_path} (${verifyBuf.length} bytes, sha256 verified)`);
  }

  console.log(`Imported and verified ${manifest.files.length} private storage objects.`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
