-- =============================================================================
-- PolicyDesk AI — Initial Schema, RBAC, RLS, Storage & Atomic AI Budget Ledger
-- Stonetusker Systems Reference Build
-- =============================================================================

CREATE EXTENSION IF NOT EXISTS pgcrypto;

-- 1. Enums
DO $$ BEGIN
  CREATE TYPE public.app_role AS ENUM ('org_admin', 'reviewer');
EXCEPTION
  WHEN duplicate_object THEN NULL;
END $$;

DO $$ BEGIN
  CREATE TYPE public.ai_usage_status AS ENUM ('reserved', 'settled', 'failed');
EXCEPTION
  WHEN duplicate_object THEN NULL;
END $$;

-- 2. Tables
CREATE TABLE IF NOT EXISTS public.organizations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL CHECK (char_length(trim(name)) > 0),
  invite_code text NOT NULL UNIQUE DEFAULT upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 10)),
  monthly_budget_usd numeric(10, 4) NOT NULL DEFAULT 5.0000 CHECK (monthly_budget_usd >= 0),
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.profiles (
  id uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  org_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  display_name text NOT NULL DEFAULT '',
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.user_roles (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  org_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  role public.app_role NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (user_id, org_id)
);

CREATE TABLE IF NOT EXISTS public.documents (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  uploaded_by uuid NOT NULL REFERENCES auth.users(id) ON DELETE RESTRICT,
  title text NOT NULL CHECK (char_length(trim(title)) > 0),
  file_path text NOT NULL UNIQUE,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.ai_evaluations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  document_id uuid NOT NULL REFERENCES public.documents(id) ON DELETE CASCADE,
  stage1_extraction jsonb NOT NULL,
  stage2_assessment jsonb NOT NULL,
  cost_usd numeric(10, 6) NOT NULL DEFAULT 0 CHECK (cost_usd >= 0),
  created_by uuid NOT NULL REFERENCES auth.users(id) ON DELETE RESTRICT,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.ai_usage_ledger (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE RESTRICT,
  status public.ai_usage_status NOT NULL DEFAULT 'reserved',
  est_cost_usd numeric(10, 6) NOT NULL CHECK (est_cost_usd >= 0),
  actual_cost_usd numeric(10, 6) CHECK (actual_cost_usd IS NULL OR actual_cost_usd >= 0),
  tokens_in integer CHECK (tokens_in IS NULL OR tokens_in >= 0),
  tokens_out integer CHECK (tokens_out IS NULL OR tokens_out >= 0),
  created_at timestamptz NOT NULL DEFAULT now()
);

-- Indexes for multi-tenant query & monthly budget aggregation speed
CREATE INDEX IF NOT EXISTS idx_profiles_org_id ON public.profiles(org_id);
CREATE INDEX IF NOT EXISTS idx_user_roles_user_org ON public.user_roles(user_id, org_id);
CREATE INDEX IF NOT EXISTS idx_documents_org_created ON public.documents(org_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_ai_evaluations_org_doc ON public.ai_evaluations(org_id, document_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_ai_usage_ledger_org_month ON public.ai_usage_ledger(org_id, created_at DESC);

-- 3. Security Definer Helper Functions (Fixed search_path)
CREATE OR REPLACE FUNCTION public.current_org_id()
RETURNS uuid
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT org_id FROM public.profiles WHERE id = auth.uid() LIMIT 1;
$$;

CREATE OR REPLACE FUNCTION public.has_role(p_role public.app_role)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.user_roles
    WHERE user_id = auth.uid()
      AND org_id = public.current_org_id()
      AND role = p_role
  );
$$;

-- Convenience helper for dashboard spend display (scoped strictly to caller's org)
CREATE OR REPLACE FUNCTION public.get_current_month_spend()
RETURNS numeric
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT COALESCE(
    SUM(
      CASE
        WHEN status = 'settled' THEN COALESCE(actual_cost_usd, 0)
        WHEN status = 'reserved' AND created_at > (now() - interval '10 minutes') THEN est_cost_usd
        ELSE 0
      END
    ),
    0
  )
  FROM public.ai_usage_ledger
  WHERE org_id = public.current_org_id()
    AND created_at >= date_trunc('month', now());
$$;

-- 4. Admin Budget Management RPC (Enforces tenant match, org_admin role, amount >= 0)
CREATE OR REPLACE FUNCTION public.set_monthly_budget(
  target_org_id uuid,
  amount numeric
)
RETURNS numeric
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_caller_org uuid;
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'not_authenticated' USING ERRCODE = '42501';
  END IF;

  v_caller_org := public.current_org_id();

  IF v_caller_org IS NULL OR target_org_id IS DISTINCT FROM v_caller_org THEN
    RAISE EXCEPTION 'cross_tenant_denied' USING ERRCODE = '42501';
  END IF;

  IF NOT public.has_role('org_admin') THEN
    RAISE EXCEPTION 'admin_role_required' USING ERRCODE = '42501';
  END IF;

  IF amount IS NULL OR amount < 0 THEN
    RAISE EXCEPTION 'invalid_budget_amount' USING ERRCODE = '22023';
  END IF;

  UPDATE public.organizations
  SET monthly_budget_usd = amount
  WHERE id = target_org_id;

  RETURN amount;
END;
$$;

-- 5. Atomic Budget Ledger Functions (SERVICE ROLE ONLY)
CREATE OR REPLACE FUNCTION public.reserve_ai_budget(
  p_org_id uuid,
  p_user_id uuid,
  p_est_cost numeric
)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_budget numeric;
  v_current_spend numeric;
  v_ledger_id uuid;
BEGIN
  IF p_est_cost IS NULL OR p_est_cost < 0 THEN
    RAISE EXCEPTION 'invalid_estimated_cost' USING ERRCODE = '22023';
  END IF;

  -- Row-level lock serializes concurrent reservations for the same organization
  SELECT monthly_budget_usd
  INTO v_budget
  FROM public.organizations
  WHERE id = p_org_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'organization_not_found' USING ERRCODE = 'P0002';
  END IF;

  SELECT COALESCE(
    SUM(
      CASE
        WHEN status = 'settled' THEN COALESCE(actual_cost_usd, 0)
        WHEN status = 'reserved' AND created_at > (now() - interval '10 minutes') THEN est_cost_usd
        ELSE 0
      END
    ),
    0
  )
  INTO v_current_spend
  FROM public.ai_usage_ledger
  WHERE org_id = p_org_id
    AND created_at >= date_trunc('month', now());

  IF (v_current_spend + p_est_cost) > v_budget THEN
    RAISE EXCEPTION 'budget_exceeded' USING ERRCODE = 'P0001';
  END IF;

  INSERT INTO public.ai_usage_ledger (org_id, user_id, status, est_cost_usd)
  VALUES (p_org_id, p_user_id, 'reserved', p_est_cost)
  RETURNING id INTO v_ledger_id;

  RETURN v_ledger_id;
END;
$$;

CREATE OR REPLACE FUNCTION public.settle_ai_usage(
  p_ledger_id uuid,
  p_actual_cost numeric,
  p_tokens_in integer,
  p_tokens_out integer
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  UPDATE public.ai_usage_ledger
  SET status = 'settled',
      actual_cost_usd = GREATEST(COALESCE(p_actual_cost, 0), 0),
      tokens_in = GREATEST(COALESCE(p_tokens_in, 0), 0),
      tokens_out = GREATEST(COALESCE(p_tokens_out, 0), 0)
  WHERE id = p_ledger_id
    AND status = 'reserved';
END;
$$;

CREATE OR REPLACE FUNCTION public.fail_ai_usage(
  p_ledger_id uuid
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  UPDATE public.ai_usage_ledger
  SET status = 'failed'
  WHERE id = p_ledger_id
    AND status = 'reserved';
END;
$$;

-- Lock down ledger RPC execution strictly to service_role
REVOKE ALL ON FUNCTION public.reserve_ai_budget(uuid, uuid, numeric) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.settle_ai_usage(uuid, numeric, integer, integer) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.fail_ai_usage(uuid) FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION public.reserve_ai_budget(uuid, uuid, numeric) TO service_role;
GRANT EXECUTE ON FUNCTION public.settle_ai_usage(uuid, numeric, integer, integer) TO service_role;
GRANT EXECUTE ON FUNCTION public.fail_ai_usage(uuid) TO service_role;

GRANT EXECUTE ON FUNCTION public.current_org_id() TO authenticated;
GRANT EXECUTE ON FUNCTION public.has_role(public.app_role) TO authenticated;
GRANT EXECUTE ON FUNCTION public.get_current_month_spend() TO authenticated;
GRANT EXECUTE ON FUNCTION public.set_monthly_budget(uuid, numeric) TO authenticated;

-- 6. Idempotent Signup Trigger on auth.users
CREATE OR REPLACE FUNCTION public.handle_new_user()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_invite_code text;
  v_org_name text;
  v_display_name text;
  v_org_id uuid;
  v_role public.app_role;
BEGIN
  -- Idempotency guard (second line of defense during restore)
  IF EXISTS (SELECT 1 FROM public.profiles WHERE id = NEW.id) THEN
    RETURN NEW;
  END IF;

  v_invite_code := NULLIF(trim(COALESCE(NEW.raw_user_meta_data->>'invite_code', '')), '');
  v_org_name := NULLIF(trim(COALESCE(NEW.raw_user_meta_data->>'org_name', '')), '');
  v_display_name := COALESCE(
    NULLIF(trim(COALESCE(NEW.raw_user_meta_data->>'display_name', '')), ''),
    split_part(COALESCE(NEW.email, 'user'), '@', 1)
  );

  IF v_invite_code IS NOT NULL THEN
    SELECT id INTO v_org_id
    FROM public.organizations
    WHERE invite_code = upper(v_invite_code)
    LIMIT 1;

    IF v_org_id IS NULL THEN
      RAISE EXCEPTION 'invalid_invite_code' USING ERRCODE = '22023';
    END IF;

    v_role := 'reviewer';
  ELSE
    INSERT INTO public.organizations (name)
    VALUES (COALESCE(v_org_name, v_display_name || ' Workspace'))
    RETURNING id INTO v_org_id;

    v_role := 'org_admin';
  END IF;

  INSERT INTO public.profiles (id, org_id, display_name)
  VALUES (NEW.id, v_org_id, v_display_name);

  INSERT INTO public.user_roles (user_id, org_id, role)
  VALUES (NEW.id, v_org_id, v_role);

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS on_auth_user_created ON auth.users;
CREATE TRIGGER on_auth_user_created
  AFTER INSERT ON auth.users
  FOR EACH ROW EXECUTE FUNCTION public.handle_new_user();

-- 7. Row-Level Security (RLS) on All Public Tables
ALTER TABLE public.organizations ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.profiles ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.user_roles ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.documents ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.ai_evaluations ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.ai_usage_ledger ENABLE ROW LEVEL SECURITY;

-- organizations: SELECT own org only; updates only via set_monthly_budget RPC
DROP POLICY IF EXISTS org_select_own ON public.organizations;
CREATE POLICY org_select_own ON public.organizations
  FOR SELECT TO authenticated
  USING (id = public.current_org_id());

-- profiles: SELECT own org only; immutable org_id from client
DROP POLICY IF EXISTS profiles_select_own_org ON public.profiles;
CREATE POLICY profiles_select_own_org ON public.profiles
  FOR SELECT TO authenticated
  USING (org_id = public.current_org_id());

-- user_roles: SELECT own org only; never writable from client
DROP POLICY IF EXISTS user_roles_select_own_org ON public.user_roles;
CREATE POLICY user_roles_select_own_org ON public.user_roles
  FOR SELECT TO authenticated
  USING (org_id = public.current_org_id());

-- documents: SELECT own org; INSERT for org_admin & reviewer; DELETE for org_admin
DROP POLICY IF EXISTS documents_select_own_org ON public.documents;
CREATE POLICY documents_select_own_org ON public.documents
  FOR SELECT TO authenticated
  USING (org_id = public.current_org_id());

DROP POLICY IF EXISTS documents_insert_own_org ON public.documents;
CREATE POLICY documents_insert_own_org ON public.documents
  FOR INSERT TO authenticated
  WITH CHECK (
    org_id = public.current_org_id()
    AND uploaded_by = auth.uid()
    AND (public.has_role('org_admin') OR public.has_role('reviewer'))
  );

DROP POLICY IF EXISTS documents_delete_admin_own_org ON public.documents;
CREATE POLICY documents_delete_admin_own_org ON public.documents
  FOR DELETE TO authenticated
  USING (
    org_id = public.current_org_id()
    AND public.has_role('org_admin')
  );

-- ai_evaluations: SELECT own org only; written EXCLUSIVELY by service_role Edge Function
DROP POLICY IF EXISTS ai_evaluations_select_own_org ON public.ai_evaluations;
CREATE POLICY ai_evaluations_select_own_org ON public.ai_evaluations
  FOR SELECT TO authenticated
  USING (org_id = public.current_org_id());

-- ai_usage_ledger: SELECT own org only; written EXCLUSIVELY by service_role ledger RPCs
DROP POLICY IF EXISTS ai_usage_ledger_select_own_org ON public.ai_usage_ledger;
CREATE POLICY ai_usage_ledger_select_own_org ON public.ai_usage_ledger
  FOR SELECT TO authenticated
  USING (org_id = public.current_org_id());

-- 8. Private Storage Bucket & Path-Scoped RLS Policies
INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES (
  'confidential-docs',
  'confidential-docs',
  false,
  1048576,
  ARRAY['text/plain', 'text/markdown', 'application/octet-stream']
)
ON CONFLICT (id) DO UPDATE SET
  public = false,
  file_size_limit = 1048576;

DROP POLICY IF EXISTS storage_select_own_org ON storage.objects;
CREATE POLICY storage_select_own_org ON storage.objects
  FOR SELECT TO authenticated
  USING (
    bucket_id = 'confidential-docs'
    AND (storage.foldername(name))[1] = public.current_org_id()::text
  );

DROP POLICY IF EXISTS storage_insert_own_org ON storage.objects;
CREATE POLICY storage_insert_own_org ON storage.objects
  FOR INSERT TO authenticated
  WITH CHECK (
    bucket_id = 'confidential-docs'
    AND (storage.foldername(name))[1] = public.current_org_id()::text
    AND (public.has_role('org_admin') OR public.has_role('reviewer'))
  );

DROP POLICY IF EXISTS storage_delete_admin_own_org ON storage.objects;
CREATE POLICY storage_delete_admin_own_org ON storage.objects
  FOR DELETE TO authenticated
  USING (
    bucket_id = 'confidential-docs'
    AND (storage.foldername(name))[1] = public.current_org_id()::text
    AND public.has_role('org_admin')
  );
