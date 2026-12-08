interface BudgetBarProps {
  spentUsd: number;
  budgetUsd: number;
}

export function BudgetBar({ spentUsd, budgetUsd }: BudgetBarProps) {
  const pct = budgetUsd > 0 ? Math.min((spentUsd / budgetUsd) * 100, 100) : 100;
  const barColor =
    pct >= 90 ? "bg-red-600" : pct >= 70 ? "bg-amber-500" : "bg-blue-600";

  return (
    <div className="bg-white rounded-xl border border-slate-200 p-5 shadow-sm">
      <div className="flex items-center justify-between mb-2">
        <div>
          <h2 className="text-sm font-semibold text-slate-900">Monthly AI Spend Cap</h2>
          <p className="text-xs text-slate-500">
            Enforced atomically in PostgreSQL before every AI evaluation
          </p>
        </div>
        <div className="text-right">
          <div className="text-sm font-semibold text-slate-900">
            ${spentUsd.toFixed(4)} / ${budgetUsd.toFixed(2)} USD
          </div>
          <div className="text-xs text-slate-500">{pct.toFixed(1)}% used this month</div>
        </div>
      </div>
      <div className="w-full h-2.5 bg-slate-100 rounded-full overflow-hidden">
        <div
          className={`h-full ${barColor} transition-all duration-300`}
          style={{ width: `${pct}%` }}
        />
      </div>
    </div>
  );
}
