BEGIN;

ALTER TABLE public.financial_claims
  ADD COLUMN IF NOT EXISTS accountant_approved_by bigint REFERENCES public.users(id),
  ADD COLUMN IF NOT EXISTS accountant_approved_by_name text,
  ADD COLUMN IF NOT EXISTS accountant_approved_at timestamptz,
  ADD COLUMN IF NOT EXISTS admin_approved_by bigint REFERENCES public.users(id),
  ADD COLUMN IF NOT EXISTS admin_approved_by_name text,
  ADD COLUMN IF NOT EXISTS admin_approved_at timestamptz;

-- The original approved_* fields retain Saleh's separate technical approval.
CREATE OR REPLACE FUNCTION public.approve_financial_claim(p_claim_id bigint, p_expected_revision integer)
RETURNS public.financial_claims
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  actor public.users%ROWTYPE := public.branch_advance_actor();
  approval_role text := CASE
    WHEN actor.role = 'accountant' THEN 'accountant'
    WHEN actor.id = 1 AND actor.role = 'admin' THEN 'admin'
    WHEN actor.id = 4 AND actor.role = 'technical_manager' THEN 'technical_manager'
  END;
  actor_name text := coalesce(nullif(btrim(actor.full_name), ''), actor.username);
  approval_time timestamptz := now();
  approved public.financial_claims%ROWTYPE;
BEGIN
  IF approval_role IS NULL THEN
    RAISE EXCEPTION 'لا تملك صلاحية اعتماد المطالبات المالية.' USING ERRCODE = '42501';
  END IF;

  UPDATE public.financial_claims AS c
  SET accountant_approved_by = CASE WHEN approval_role = 'accountant' THEN actor.id ELSE c.accountant_approved_by END,
      accountant_approved_by_name = CASE WHEN approval_role = 'accountant' THEN actor_name ELSE c.accountant_approved_by_name END,
      accountant_approved_at = CASE WHEN approval_role = 'accountant' THEN approval_time ELSE c.accountant_approved_at END,
      admin_approved_by = CASE WHEN approval_role = 'admin' THEN actor.id ELSE c.admin_approved_by END,
      admin_approved_by_name = CASE WHEN approval_role = 'admin' THEN actor_name ELSE c.admin_approved_by_name END,
      admin_approved_at = CASE WHEN approval_role = 'admin' THEN approval_time ELSE c.admin_approved_at END,
      approved_by = CASE WHEN approval_role = 'technical_manager' THEN actor.id ELSE c.approved_by END,
      approved_by_name = CASE WHEN approval_role = 'technical_manager' THEN actor_name ELSE c.approved_by_name END,
      approved_at = CASE WHEN approval_role = 'technical_manager' THEN approval_time ELSE c.approved_at END,
      revision = c.revision + 1
  WHERE c.id = p_claim_id
    AND c.revision = p_expected_revision
    AND public.can_access_financial_claim(c.branch_id, true)
    AND CASE approval_role
      WHEN 'accountant' THEN c.accountant_approved_at IS NULL
      WHEN 'admin' THEN c.admin_approved_at IS NULL
      WHEN 'technical_manager' THEN c.approved_at IS NULL
    END
  RETURNING c.* INTO approved;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'تغيّرت المطالبة أو سبق تسجيل موافقتك. افتح المطالبة من القائمة مجددًا.';
  END IF;
  RETURN approved;
END;
$$;

CREATE OR REPLACE FUNCTION public.reset_financial_claim_approval()
RETURNS trigger
LANGUAGE plpgsql SET search_path = ''
AS $$
BEGIN
  NEW.approved_by := NULL;
  NEW.approved_by_name := NULL;
  NEW.approved_at := NULL;
  NEW.accountant_approved_by := NULL;
  NEW.accountant_approved_by_name := NULL;
  NEW.accountant_approved_at := NULL;
  NEW.admin_approved_by := NULL;
  NEW.admin_approved_by_name := NULL;
  NEW.admin_approved_at := NULL;
  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.approve_financial_claim(bigint, integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.approve_financial_claim(bigint, integer) TO authenticated;

NOTIFY pgrst, 'reload schema';
COMMIT;
