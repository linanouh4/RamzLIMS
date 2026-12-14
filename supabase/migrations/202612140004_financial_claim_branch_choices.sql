BEGIN;

CREATE OR REPLACE FUNCTION public.list_financial_claim_branches()
RETURNS TABLE(id bigint, name text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = ''
AS $$
  SELECT b.id::bigint, b.name::text
  FROM public.branches b
  WHERE public.can_access_financial_claim(b.id, true)
  ORDER BY b.name, b.id;
$$;

REVOKE ALL ON FUNCTION public.list_financial_claim_branches() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.list_financial_claim_branches() TO authenticated;

COMMIT;
