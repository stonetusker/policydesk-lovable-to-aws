import { useCallback, useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import { Upload, FileText, Download, Sparkles, Loader2, Eye } from "lucide-react";
import { supabase } from "../lib/supabase";
import { AiEvaluation, AppRole, Organization, PolicyDocument } from "../lib/types";
import { Navbar } from "../components/Navbar";
import { BudgetBar } from "../components/BudgetBar";
import { AdminPanel } from "../components/AdminPanel";

const MAX_CHARS = 20_000;

export function DashboardPage({ userEmail, userId }: { userEmail: string; userId: string }) {
  const navigate = useNavigate();
  const [org, setOrg] = useState<Organization | null>(null);
  const [role, setRole] = useState<AppRole | null>(null);
  const [spentUsd, setSpentUsd] = useState(0);
  const [documents, setDocuments] = useState<PolicyDocument[]>([]);
  const [latestEvalByDoc, setLatestEvalByDoc] = useState<Record<string, AiEvaluation>>({});
  const [loading, setLoading] = useState(true);

  const [title, setTitle] = useState("");
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [uploading, setUploading] = useState(false);
  const [evaluatingId, setEvaluatingId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const loadWorkspace = useCallback(async () => {
    setError(null);
    const [orgRes, roleRes, docsRes, evalsRes, spendRes] = await Promise.all([
      supabase.from("organizations").select("*").limit(1).single(),
      supabase.from("user_roles").select("role").eq("user_id", userId).limit(1).single(),
      supabase.from("documents").select("*").order("created_at", { ascending: false }),
      supabase.from("ai_evaluations").select("*").order("created_at", { ascending: false }),
      supabase.rpc("get_current_month_spend"),
    ]);

    if (orgRes.data) setOrg(orgRes.data as Organization);
    if (roleRes.data) setRole(roleRes.data.role as AppRole);
    if (docsRes.data) setDocuments(docsRes.data as PolicyDocument[]);
    if (typeof spendRes.data === "number" || typeof spendRes.data === "string") {
      setSpentUsd(Number(spendRes.data));
    }

    if (evalsRes.data) {
      const map: Record<string, AiEvaluation> = {};
      for (const ev of evalsRes.data as AiEvaluation[]) {
        if (!map[ev.document_id]) map[ev.document_id] = ev;
      }
      setLatestEvalByDoc(map);
    }

    setLoading(false);
  }, [userId]);

  useEffect(() => {
    loadWorkspace();
  }, [loadWorkspace]);

  const handleUpload = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedFile || !org) return;
    setError(null);

    const ext = selectedFile.name.split(".").pop()?.toLowerCase();
    if (ext !== "txt" && ext !== "md") {
      setError("Only .txt and .md policy documents are supported.");
      return;
    }

    const textContent = await selectedFile.text();
    if (textContent.length > MAX_CHARS) {
      setError(`Document exceeds the ${MAX_CHARS.toLocaleString()}-character limit.`);
      return;
    }

    setUploading(true);
    try {
      const cleanName = selectedFile.name.replace(/[^a-zA-Z0-9._-]/g, "_");
      const filePath = `${org.id}/${crypto.randomUUID()}-${cleanName}`;

      const { error: storageErr } = await supabase.storage
        .from("confidential-docs")
        .upload(filePath, selectedFile, {
          contentType: ext === "md" ? "text/markdown" : "text/plain",
          upsert: false,
        });
      if (storageErr) throw storageErr;

      const { error: dbErr } = await supabase.from("documents").insert({
        org_id: org.id,
        uploaded_by: userId,
        title: title.trim() || selectedFile.name,
        file_path: filePath,
      });
      if (dbErr) throw dbErr;

      setTitle("");
      setSelectedFile(null);
      await loadWorkspace();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Upload failed");
    } finally {
      setUploading(false);
    }
  };

  const handleDownload = async (doc: PolicyDocument) => {
    setError(null);
    const { data, error: signErr } = await supabase.storage
      .from("confidential-docs")
      .createSignedUrl(doc.file_path, 60);

    if (signErr || !data?.signedUrl) {
      setError(signErr?.message || "Could not generate signed URL.");
      return;
    }
    window.open(data.signedUrl, "_blank", "noopener,noreferrer");
  };

  const handleEvaluate = async (doc: PolicyDocument) => {
    setError(null);
    setEvaluatingId(doc.id);
    try {
      const { data: sessionData } = await supabase.auth.getSession();
      const accessToken = sessionData.session?.access_token;
      if (!accessToken) throw new Error("Session expired. Please sign in again.");

      const baseUrl = import.meta.env.VITE_SUPABASE_URL;
      const anonKey =
        import.meta.env.VITE_SUPABASE_ANON_KEY ||
        import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY;

      const res = await fetch(`${baseUrl}/functions/v1/evaluate-document`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${accessToken}`,
          apikey: anonKey,
        },
        body: JSON.stringify({ document_id: doc.id }),
      });

      const payload = await res.json();
      if (res.status === 429) {
        setError("Monthly AI budget exceeded. Ask an organization admin to raise the cap.");
        return;
      }
      if (!res.ok) {
        throw new Error(payload.error || `Evaluation failed (HTTP ${res.status})`);
      }

      await loadWorkspace();
      navigate(`/evaluations/${payload.evaluation.id}`);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Evaluation failed");
    } finally {
      setEvaluatingId(null);
    }
  };

  const handleSignOut = async () => {
    await supabase.auth.signOut();
  };

  if (loading) {
    return (
      <div className="min-h-screen flex items-center justify-center text-slate-500 text-sm">
        Loading workspace...
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-slate-50">
      <Navbar
        orgName={org?.name ?? ""}
        role={role}
        userEmail={userEmail}
        onSignOut={handleSignOut}
      />

      <main className="max-w-5xl mx-auto px-4 sm:px-6 py-8 space-y-6">
        {error && (
          <div className="p-4 rounded-lg bg-red-50 border border-red-200 text-sm text-red-700">
            {error}
          </div>
        )}

        {org && <BudgetBar spentUsd={spentUsd} budgetUsd={Number(org.monthly_budget_usd)} />}

        <div className={`grid gap-6 ${role === "org_admin" ? "md:grid-cols-2" : "grid-cols-1"}`}>
          <div className="bg-white rounded-xl border border-slate-200 p-5 shadow-sm">
            <h2 className="text-sm font-semibold text-slate-900 mb-1">Upload Policy Document</h2>
            <p className="text-xs text-slate-500 mb-4">
              Accepts .txt or .md files up to 20,000 characters (stored privately per tenant)
            </p>
            <form onSubmit={handleUpload} className="space-y-3">
              <input
                type="text"
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder="Document title (optional)"
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-500"
              />
              <input
                type="file"
                accept=".txt,.md,text/plain,text/markdown"
                onChange={(e) => setSelectedFile(e.target.files?.[0] ?? null)}
                className="block w-full text-xs text-slate-600 file:mr-3 file:py-2 file:px-3 file:rounded-md file:border file:border-slate-300 file:text-xs file:font-medium file:bg-slate-50 hover:file:bg-slate-100"
              />
              <button
                type="submit"
                disabled={!selectedFile || uploading}
                className="inline-flex items-center gap-2 px-4 py-2 text-sm font-medium bg-blue-600 text-white rounded-md hover:bg-blue-700 disabled:opacity-50 transition"
              >
                <Upload className="h-4 w-4" />
                {uploading ? "Uploading..." : "Upload Document"}
              </button>
            </form>
          </div>

          {role === "org_admin" && org && (
            <AdminPanel
              org={org}
              onBudgetUpdated={(newBudget) =>
                setOrg((prev) => (prev ? { ...prev, monthly_budget_usd: newBudget } : prev))
              }
            />
          )}
        </div>

        <div className="bg-white rounded-xl border border-slate-200 shadow-sm overflow-hidden">
          <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between">
            <h2 className="text-sm font-semibold text-slate-900">
              Organization Documents ({documents.length})
            </h2>
            <span className="text-xs text-slate-500">Signed downloads expire in 60s</span>
          </div>

          {documents.length === 0 ? (
            <div className="p-8 text-center text-sm text-slate-500">
              No documents uploaded yet. Upload a .txt or .md policy file above to begin.
            </div>
          ) : (
            <ul className="divide-y divide-slate-200">
              {documents.map((doc) => {
                const existingEval = latestEvalByDoc[doc.id];
                const isRunning = evaluatingId === doc.id;
                return (
                  <li
                    key={doc.id}
                    className="px-5 py-4 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 hover:bg-slate-50/70"
                  >
                    <div className="flex items-start gap-3">
                      <FileText className="h-5 w-5 text-slate-400 mt-0.5 shrink-0" />
                      <div>
                        <div className="text-sm font-medium text-slate-900">{doc.title}</div>
                        <div className="text-xs text-slate-500">
                          Uploaded {new Date(doc.created_at).toLocaleString()}
                          {existingEval && (
                            <span className="ml-2 text-blue-700 font-medium">
                              · Latest score: {existingEval.stage2_assessment.overall_score}/100
                            </span>
                          )}
                        </div>
                      </div>
                    </div>

                    <div className="flex items-center gap-2 shrink-0">
                      <button
                        onClick={() => handleDownload(doc)}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 border border-slate-200 rounded-md hover:bg-white"
                      >
                        <Download className="h-3.5 w-3.5" />
                        Download
                      </button>

                      {existingEval && (
                        <button
                          onClick={() => navigate(`/evaluations/${existingEval.id}`)}
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-blue-700 bg-blue-50 border border-blue-200 rounded-md hover:bg-blue-100"
                        >
                          <Eye className="h-3.5 w-3.5" />
                          View Report
                        </button>
                      )}

                      <button
                        onClick={() => handleEvaluate(doc)}
                        disabled={isRunning}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium bg-slate-900 text-white rounded-md hover:bg-slate-800 disabled:opacity-50"
                      >
                        {isRunning ? (
                          <Loader2 className="h-3.5 w-3.5 animate-spin" />
                        ) : (
                          <Sparkles className="h-3.5 w-3.5" />
                        )}
                        {isRunning ? "Evaluating..." : "Run AI Review"}
                      </button>
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      </main>
    </div>
  );
}
