BEGIN;

CREATE OR REPLACE FUNCTION public.qurayyat_finance_admin()
RETURNS bigint LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  actor public.users%ROWTYPE := public.branch_advance_actor();
BEGIN
  IF actor.role IS DISTINCT FROM 'accountant'
    AND (actor.id IS DISTINCT FROM 1 OR actor.role IS DISTINCT FROM 'admin') THEN
    RAISE EXCEPTION 'سجل عهد القريات متاح لمدير النظام الرئيسي والمحاسب فقط.' USING ERRCODE = '42501';
  END IF;
  RETURN actor.id;
END;
$$;

REVOKE ALL ON FUNCTION public.qurayyat_finance_admin() FROM PUBLIC, anon, authenticated;

COMMIT;
