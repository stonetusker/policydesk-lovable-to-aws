import { ShieldCheck, LogOut } from "lucide-react";
import { AppRole } from "../lib/types";

interface NavbarProps {
  orgName: string;
  role: AppRole | null;
  userEmail: string;
  onSignOut: () => void;
}

export function Navbar({ orgName, role, userEmail, onSignOut }: NavbarProps) {
  return (
    <header className="bg-white border-b border-slate-200 sticky top-0 z-10">
      <div className="max-w-5xl mx-auto px-4 sm:px-6 h-16 flex items-center justify-between">
        <div className="flex items-center gap-3">
          <div className="h-9 w-9 rounded-lg bg-slate-900 text-white flex items-center justify-center">
            <ShieldCheck className="h-5 w-5" />
          </div>
          <div>
            <div className="font-semibold text-slate-900 leading-tight">PolicyDesk AI</div>
            <div className="text-xs text-slate-500">{orgName || "Workspace"}</div>
          </div>
        </div>

        <div className="flex items-center gap-3">
          {role && (
            <span
              className={`text-xs font-medium px-2.5 py-1 rounded-full ${
                role === "org_admin"
                  ? "bg-blue-50 text-blue-700 border border-blue-200"
                  : "bg-slate-100 text-slate-700 border border-slate-200"
              }`}
            >
              {role}
            </span>
          )}
          <span className="hidden sm:inline text-xs text-slate-500">{userEmail}</span>
          <button
            onClick={onSignOut}
            className="inline-flex items-center gap-1.5 text-sm text-slate-600 hover:text-slate-900 px-3 py-1.5 rounded-md border border-slate-200 hover:bg-slate-50 transition"
          >
            <LogOut className="h-4 w-4" />
            Sign Out
          </button>
        </div>
      </div>
    </header>
  );
}
