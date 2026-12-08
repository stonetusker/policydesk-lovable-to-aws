import { useState } from "react";
import { Copy, Check, DollarSign } from "lucide-react";
import { supabase } from "../lib/supabase";
import { Organization } from "../lib/types";

interface AdminPanelProps {
  org: Organization;
  onBudgetUpdated: (newBudget: number) => void;
}

export function AdminPanel({ org, onBudgetUpdated }: AdminPanelProps) {
  const [budgetInput, setBudgetInput] = useState(String(org.monthly_budget_usd));
  const [saving, setSaving] = useState(false);
  const [copied, setCopied] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const handleCopy = async () => {
    await navigator.clipboard.writeText(org.invite_code);
    setCopied(true);
    setTimeout(() => setCopied(false), 1800);
  };

  const handleSaveBudget = async (e: React.FormEvent) => {
    e.preventDefault();
    setMessage(null);
    setError(null);
    const parsed = Number(budgetInput);
    if (Number.isNaN(parsed) || parsed < 0) {
      setError("Enter a non-negative USD amount.");
      return;
    }

    setSaving(true);
    const { error: rpcError } = await supabase.rpc("set_monthly_budget", {
      target_org_id: org.id,
      amount: parsed,
    });
    setSaving(false);

    if (rpcError) {
      setError(rpcError.message);
      return;
    }

    onBudgetUpdated(parsed);
    setMessage("Monthly budget cap updated.");
  };

  return (
    <div className="bg-white rounded-xl border border-slate-200 p-5 shadow-sm">
      <h2 className="text-sm font-semibold text-slate-900 mb-1">Admin Controls</h2>
      <p className="text-xs text-slate-500 mb-4">Visible only to organization admins</p>

      <div className="mb-4">
        <label className="block text-xs font-medium text-slate-700 mb-1">
          Team Invite Code (joins as reviewer)
        </label>
        <div className="flex items-center gap-2">
          <code className="flex-1 bg-slate-100 border border-slate-200 rounded-md px-3 py-2 text-sm font-mono text-slate-900">
            {org.invite_code}
          </code>
          <button
            type="button"
            onClick={handleCopy}
            className="inline-flex items-center gap-1 px-3 py-2 text-xs font-medium border border-slate-200 rounded-md hover:bg-slate-50"
          >
            {copied ? <Check className="h-4 w-4 text-green-600" /> : <Copy className="h-4 w-4" />}
            {copied ? "Copied" : "Copy"}
          </button>
        </div>
      </div>

      <form onSubmit={handleSaveBudget} className="space-y-2">
        <label className="block text-xs font-medium text-slate-700">
          Monthly AI Budget Cap (USD)
        </label>
        <div className="flex items-center gap-2">
          <div className="relative flex-1">
            <DollarSign className="h-4 w-4 text-slate-400 absolute left-2.5 top-2.5" />
            <input
              type="number"
              step="0.01"
              min="0"
              value={budgetInput}
              onChange={(e) => setBudgetInput(e.target.value)}
              className="w-full pl-8 pr-3 py-2 text-sm border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-500"
            />
          </div>
          <button
            type="submit"
            disabled={saving}
            className="px-4 py-2 text-sm font-medium bg-slate-900 text-white rounded-md hover:bg-slate-800 disabled:opacity-50"
          >
            {saving ? "Saving..." : "Save"}
          </button>
        </div>
        {message && <p className="text-xs text-green-700">{message}</p>}
        {error && <p className="text-xs text-red-600">{error}</p>}
      </form>
    </div>
  );
}
