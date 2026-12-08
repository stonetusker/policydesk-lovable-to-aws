import { useEffect, useState } from "react";
import { useNavigate, useParams } from "react-router-dom";
import { ArrowLeft, AlertTriangle, Info, CheckCircle2 } from "lucide-react";
import { supabase } from "../lib/supabase";
import { AiEvaluation, PolicyDocument } from "../lib/types";

export function EvaluationPage() {
  const { id } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const [evaluation, setEvaluation] = useState<AiEvaluation | null>(null);
  const [doc, setDoc] = useState<PolicyDocument | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    async function load() {
      if (!id) return;
      const { data: ev, error: evErr } = await supabase
        .from("ai_evaluations")
        .select("*")
        .eq("id", id)
        .single();

      if (evErr || !ev) {
        setError("Evaluation not found or access denied.");
        setLoading(false);
        return;
      }

      const typedEv = ev as AiEvaluation;
      setEvaluation(typedEv);

      const { data: docData } = await supabase
        .from("documents")
        .select("*")
        .eq("id", typedEv.document_id)
        .single();

      if (docData) setDoc(docData as PolicyDocument);
      setLoading(false);
    }
    load();
  }, [id]);

  if (loading) {
    return (
      <div className="min-h-screen flex items-center justify-center text-sm text-slate-500">
        Loading evaluation report...
      </div>
    );
  }

  if (error || !evaluation) {
    return (
      <div className="max-w-3xl mx-auto px-4 py-12">
        <button
          onClick={() => navigate("/")}
          className="inline-flex items-center gap-1.5 text-sm text-slate-600 hover:text-slate-900 mb-6"
        >
          <ArrowLeft className="h-4 w-4" />
          Back to Dashboard
        </button>
        <div className="p-4 rounded-lg bg-red-50 border border-red-200 text-sm text-red-700">
          {error || "Unable to load evaluation."}
        </div>
      </div>
    );
  }

  const s1 = evaluation.stage1_extraction;
  const s2 = evaluation.stage2_assessment;

  return (
    <div className="min-h-screen bg-slate-50 py-8 px-4 sm:px-6">
      <div className="max-w-5xl mx-auto space-y-6">
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
          <div>
            <button
              onClick={() => navigate("/")}
              className="inline-flex items-center gap-1.5 text-sm text-slate-600 hover:text-slate-900 mb-2"
            >
              <ArrowLeft className="h-4 w-4" />
              Back to Dashboard
            </button>
            <h1 className="text-xl font-bold text-slate-900">
              {doc?.title ?? "Policy Evaluation Report"}
            </h1>
            <p className="text-xs text-slate-500">
              Evaluated {new Date(evaluation.created_at).toLocaleString()} · Recorded AI cost: $
              {Number(evaluation.cost_usd).toFixed(6)} USD
            </p>
          </div>
          <div className="inline-flex items-center gap-2 bg-white border border-slate-200 rounded-xl px-4 py-2.5 shadow-sm">
            <span className="text-xs font-medium text-slate-500 uppercase">Rubric Score</span>
            <span className="text-2xl font-bold text-slate-900">{s2.overall_score}/100</span>
          </div>
        </div>

        {/* Mandatory Human-in-the-Loop Notice */}
        <div className="flex items-center gap-3 p-4 rounded-xl bg-blue-50 border border-blue-200 text-blue-900 text-sm">
          <Info className="h-5 w-5 text-blue-600 shrink-0" />
          <span className="font-medium">
            Decision support only, not an automated decision.
          </span>
        </div>

        <div className="grid md:grid-cols-2 gap-6">
          {/* Stage 1 Card */}
          <section className="bg-white rounded-xl border border-slate-200 p-6 shadow-sm space-y-4">
            <div className="border-b border-slate-100 pb-3">
              <span className="text-xs font-semibold uppercase tracking-wide text-blue-700">
                Stage 1
              </span>
              <h2 className="text-base font-semibold text-slate-900">Structured Fact Extraction</h2>
            </div>

            {s1.summary && <p className="text-sm text-slate-700">{s1.summary}</p>}

            <div>
              <h3 className="text-xs font-semibold uppercase text-slate-500 mb-1.5">
                Key Obligations
              </h3>
              <ul className="list-disc pl-5 text-sm text-slate-700 space-y-1">
                {(s1.key_obligations ?? []).map((item, i) => (
                  <li key={i}>{item}</li>
                ))}
              </ul>
            </div>

            <div className="grid grid-cols-2 gap-4">
              <div>
                <h3 className="text-xs font-semibold uppercase text-slate-500 mb-1.5">Dates</h3>
                <ul className="text-sm text-slate-700 space-y-1">
                  {(s1.dates?.length ? s1.dates : ["None detected"]).map((d, i) => (
                    <li key={i}>• {d}</li>
                  ))}
                </ul>
              </div>
              <div>
                <h3 className="text-xs font-semibold uppercase text-slate-500 mb-1.5">Parties</h3>
                <ul className="text-sm text-slate-700 space-y-1">
                  {(s1.parties?.length ? s1.parties : ["None detected"]).map((p, i) => (
                    <li key={i}>• {p}</li>
                  ))}
                </ul>
              </div>
            </div>

            <div>
              <h3 className="text-xs font-semibold uppercase text-slate-500 mb-1.5">
                Personal Data Mentioned
              </h3>
              <div className="flex flex-wrap gap-1.5">
                {(s1.personal_data_found?.length ? s1.personal_data_found : ["None flagged"]).map(
                  (pd, i) => (
                    <span
                      key={i}
                      className="text-xs px-2.5 py-1 rounded-full bg-amber-50 text-amber-800 border border-amber-200"
                    >
                      {pd}
                    </span>
                  )
                )}
              </div>
            </div>
          </section>

          {/* Stage 2 Card */}
          <section className="bg-white rounded-xl border border-slate-200 p-6 shadow-sm space-y-4">
            <div className="border-b border-slate-100 pb-3">
              <span className="text-xs font-semibold uppercase tracking-wide text-blue-700">
                Stage 2
              </span>
              <h2 className="text-base font-semibold text-slate-900">
                Compliance Rubric Assessment
              </h2>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div className="p-3 rounded-lg bg-slate-50 border border-slate-200">
                <div className="text-xs text-slate-500">Clarity</div>
                <div className="text-sm font-semibold text-slate-900 mt-0.5">{s2.clarity}</div>
              </div>
              <div className="p-3 rounded-lg bg-slate-50 border border-slate-200">
                <div className="text-xs text-slate-500">Compliance Risk</div>
                <div className="text-sm font-semibold text-slate-900 mt-0.5">
                  {s2.compliance_risk}
                </div>
              </div>
            </div>

            <div>
              <h3 className="text-xs font-semibold uppercase text-slate-500 mb-1.5 flex items-center gap-1.5">
                <AlertTriangle className="h-3.5 w-3.5 text-amber-600" />
                Flagged Risks
              </h3>
              <ul className="list-disc pl-5 text-sm text-slate-700 space-y-1">
                {(s2.flagged_risks?.length ? s2.flagged_risks : ["No major risks flagged"]).map(
                  (r, i) => (
                    <li key={i}>{r}</li>
                  )
                )}
              </ul>
            </div>

            <div>
              <h3 className="text-xs font-semibold uppercase text-slate-500 mb-1.5">
                Missing Clauses
              </h3>
              <ul className="list-disc pl-5 text-sm text-slate-700 space-y-1">
                {(s2.missing_clauses?.length ? s2.missing_clauses : ["None identified"]).map(
                  (m, i) => (
                    <li key={i}>{m}</li>
                  )
                )}
              </ul>
            </div>

            <div>
              <h3 className="text-xs font-semibold uppercase text-slate-500 mb-1.5 flex items-center gap-1.5">
                <CheckCircle2 className="h-3.5 w-3.5 text-green-600" />
                Recommendations
              </h3>
              <ul className="list-disc pl-5 text-sm text-slate-700 space-y-1">
                {(s2.recommendations ?? []).map((rec, i) => (
                  <li key={i}>{rec}</li>
                ))}
              </ul>
            </div>
          </section>
        </div>
      </div>
    </div>
  );
}
