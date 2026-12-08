BEGIN;

CREATE FUNCTION public.admin_delete_financial_claim(p_claim_id bigint, p_expected_revision integer)
RETURNS void
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  actor public.users%ROWTYPE := public.branch_advance_actor();
BEGIN
  IF actor.id IS DISTINCT FROM 1 OR actor.role IS DISTINCT FROM 'admin' THEN
    RAISE EXCEPTION 'حذف المطالبة متاح لحساب الإدارة الرئيسي فقط.' USING ERRCODE = '42501';
  END IF;

  DELETE FROM public.financial_claims
  WHERE id = p_claim_id AND revision = p_expected_revision;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'تغيّرت المطالبة أو حُذفت. ارجعي إلى القائمة وافتحيها من جديد.';
  END IF;
END;
$$;

REVOKE ALL ON FUNCTION public.admin_delete_financial_claim(bigint, integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.admin_delete_financial_claim(bigint, integer) TO authenticated;

COMMIT;
