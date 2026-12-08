// Self-hosted Supabase Edge Runtime Main Router
// Mirrors per-function verify_jwt settings from supabase/config.toml
import * as jose from "https://deno.land/x/jose@v5.9.6/index.ts";

const JWT_SECRET = Deno.env.get("JWT_SECRET");
const VERIFY_JWT_FUNCTIONS = new Set(["evaluate-document"]);

function getAuthToken(req: Request): string | null {
  const authHeader = req.headers.get("authorization");
  if (!authHeader) return null;
  const [scheme, token] = authHeader.split(" ");
  if (scheme?.toLowerCase() !== "bearer" || !token) return null;
  return token;
}

async function verifyJwt(token: string): Promise<boolean> {
  if (!JWT_SECRET) return false;
  try {
    const secret = new TextEncoder().encode(JWT_SECRET);
    await jose.jwtVerify(token, secret, { algorithms: ["HS256"] });
    return true;
  } catch {
    return false;
  }
}

Deno.serve(async (req: Request) => {
  const url = new URL(req.url);
  const pathParts = url.pathname.split("/").filter(Boolean);
  const serviceName = pathParts[0];

  if (!serviceName) {
    return new Response(JSON.stringify({ error: "missing_function_name" }), {
      status: 400,
      headers: { "Content-Type": "application/json" },
    });
  }

  // Handle CORS preflight transparently
  if (req.method === "OPTIONS") {
    return new Response(null, {
      status: 204,
      headers: {
        "Access-Control-Allow-Origin": "*",
        "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
        "Access-Control-Allow-Methods": "POST, GET, OPTIONS",
      },
    });
  }

  if (VERIFY_JWT_FUNCTIONS.has(serviceName)) {
    const token = getAuthToken(req);
    if (!token || !(await verifyJwt(token))) {
      return new Response(JSON.stringify({ error: "unauthorized" }), {
        status: 401,
        headers: { "Content-Type": "application/json" },
      });
    }
  }

  const servicePath = `/home/deno/functions/${serviceName}`;

  const envVarsObj = Deno.env.toObject();
  const envVars = Object.entries(envVarsObj);

  try {
    // @ts-ignore EdgeRuntime is injected by supabase/edge-runtime
    const worker = await EdgeRuntime.userWorkers.create({
      servicePath,
      memoryLimitMb: 256,
      workerTimeoutMs: 60 * 1000,
      noModuleCache: false,
      envVars,
      forceCreate: false,
    });
    return await worker.fetch(req);
  } catch (err) {
    console.error("Worker dispatch error:", err instanceof Error ? err.message : String(err));
    return new Response(JSON.stringify({ error: "worker_execution_failed" }), {
      status: 500,
      headers: { "Content-Type": "application/json" },
    });
  }
});
