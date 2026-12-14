BEGIN;

ALTER TABLE public.financial_claims
  ADD COLUMN approved_by bigint REFERENCES public.users(id),
  ADD COLUMN approved_by_name text,
  ADD COLUMN approved_at timestamptz;

CREATE OR REPLACE FUNCTION public.can_access_financial_claim(p_branch bigint, p_write boolean)
RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT p_branch IS NOT NULL AND count(*) = 1 AND coalesce(bool_and(
    (u.id = 1 AND lower(trim(u.role)) = 'admin')
    OR lower(trim(u.role)) = 'accountant'
    OR (u.id = 4 AND lower(trim(u.role)) = 'technical_manager')
    OR (lower(trim(u.role)) IN ('branch_manager', 'technical_manager') AND u.branch_id = p_branch)
    OR (
      p_write IS FALSE AND (
        lower(trim(u.role)) = 'lab_manager'
        OR (lower(trim(u.role)) = 'quality_manager'
          AND (u.branch_id = p_branch OR (u.id = 8 AND u.branch_id = 1 AND p_branch = 4)))
      )
    )
  ), false)
  FROM public.users u
  WHERE u.auth_user_id = (SELECT auth.uid());
$$;

CREATE FUNCTION public.approve_financial_claim(p_claim_id bigint, p_expected_revision integer)
RETURNS public.financial_claims
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  actor public.users%ROWTYPE := public.branch_advance_actor();
  approved public.financial_claims%ROWTYPE;
BEGIN
  IF actor.id IS DISTINCT FROM 4 OR actor.role IS DISTINCT FROM 'technical_manager' THEN
    RAISE EXCEPTION 'لا تملك صلاحية اعتماد المطالبات المالية.' USING ERRCODE = '42501';
  END IF;

  UPDATE public.financial_claims
  SET approved_by = actor.id,
      approved_by_name = coalesce(nullif(btrim(actor.full_name), ''), actor.username),
      approved_at = now(),
      revision = revision + 1
  WHERE id = p_claim_id AND revision = p_expected_revision AND approved_at IS NULL
  RETURNING * INTO approved;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'تغيّرت المطالبة أو سبق اعتمادها. افتح آخر نسخة من القائمة.';
  END IF;
  RETURN approved;
END;
$$;

CREATE FUNCTION public.reset_financial_claim_approval()
RETURNS trigger
LANGUAGE plpgsql SET search_path = ''
AS $$
BEGIN
  NEW.approved_by := NULL;
  NEW.approved_by_name := NULL;
  NEW.approved_at := NULL;
  RETURN NEW;
END;
$$;

-- Saving a claim always writes its items, while approving it never writes them.
CREATE TRIGGER reset_financial_claim_approval
  BEFORE UPDATE OF items ON public.financial_claims
  FOR EACH ROW EXECUTE FUNCTION public.reset_financial_claim_approval();

CREATE FUNCTION public.search_financial_claim_clients(p_branch bigint, p_pattern text)
RETURNS TABLE(id bigint, client_name text, client_number text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = ''
AS $$
  SELECT c.id::bigint, c.client_name::text, c.client_number::text
  FROM public.clients c
  WHERE c.branch_id = p_branch AND c.client_name ILIKE p_pattern
    AND char_length(p_pattern) BETWEEN 3 AND 402
    AND EXISTS (
      SELECT 1 FROM public.users u
      WHERE u.auth_user_id = (SELECT auth.uid())
        AND u.id = 4 AND lower(trim(u.role)) = 'technical_manager'
    )
  ORDER BY c.client_name, c.id
  LIMIT 30;
$$;

CREATE FUNCTION public.list_financial_claim_projects(p_branch bigint, p_client bigint)
RETURNS TABLE(id bigint, project_name text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = ''
AS $$
  SELECT p.id::bigint, p.project_name::text
  FROM public.projects p
  WHERE p.branch_id = p_branch AND p.client_id = p_client
    AND EXISTS (
      SELECT 1 FROM public.users u
      WHERE u.auth_user_id = (SELECT auth.uid())
        AND u.id = 4 AND lower(trim(u.role)) = 'technical_manager'
    )
  ORDER BY p.project_name, p.id;
$$;

REVOKE ALL ON FUNCTION public.reset_financial_claim_approval()
  FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.approve_financial_claim(bigint, integer),
  public.search_financial_claim_clients(bigint, text), public.list_financial_claim_projects(bigint, bigint)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.approve_financial_claim(bigint, integer),
  public.search_financial_claim_clients(bigint, text), public.list_financial_claim_projects(bigint, bigint)
  TO authenticated;

COMMIT;
