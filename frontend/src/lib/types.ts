export type AppRole = "org_admin" | "reviewer";

export interface Organization {
  id: string;
  name: string;
  invite_code: string;
  monthly_budget_usd: number;
  created_at: string;
}

export interface Profile {
  id: string;
  org_id: string;
  display_name: string;
}

export interface PolicyDocument {
  id: string;
  org_id: string;
  uploaded_by: string;
  title: string;
  file_path: string;
  created_at: string;
}

export interface Stage1Extraction {
  summary: string;
  key_obligations: string[];
  dates: string[];
  parties: string[];
  personal_data_found: string[];
}

export interface Stage2Assessment {
  overall_score: number;
  clarity: "Low" | "Medium" | "High";
  compliance_risk: "Low" | "Medium" | "High";
  missing_clauses: string[];
  flagged_risks: string[];
  recommendations: string[];
}

export interface AiEvaluation {
  id: string;
  org_id: string;
  document_id: string;
  stage1_extraction: Stage1Extraction;
  stage2_assessment: Stage2Assessment;
  cost_usd: number;
  created_by: string;
  created_at: string;
}
