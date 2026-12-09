BEGIN;

CREATE FUNCTION public.can_manage_branch_bank_expenses()
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = ''
AS $$
  SELECT count(*) = 1 AND coalesce(bool_and(
    (id = 1 AND lower(btrim(role)) = 'admin') OR lower(btrim(role)) = 'accountant'
  ), false)
  FROM public.users WHERE auth_user_id = (SELECT auth.uid());
$$;

REVOKE ALL ON FUNCTION public.can_manage_branch_bank_expenses() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.can_manage_branch_bank_expenses() TO authenticated;

CREATE TABLE public.branch_bank_expenses (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  branch_id bigint NOT NULL REFERENCES public.branches(id),
  expense_date date NOT NULL CHECK (isfinite(expense_date)),
  beneficiary text NOT NULL CHECK (length(btrim(beneficiary)) BETWEEN 1 AND 200),
  description text NOT NULL CHECK (length(btrim(description)) BETWEEN 1 AND 500),
  amount numeric NOT NULL CHECK (amount > 0 AND amount < 10000000000 AND amount = round(amount, 2)),
  bank_reference text CHECK (length(btrim(bank_reference)) BETWEEN 1 AND 100),
  created_by uuid NOT NULL DEFAULT auth.uid(),
  created_at timestamptz NOT NULL DEFAULT now(),
  record_revision bigint NOT NULL DEFAULT 1
);

CREATE INDEX branch_bank_expenses_month_idx ON public.branch_bank_expenses (expense_date DESC, id DESC);
CREATE INDEX branch_bank_expenses_branch_month_idx ON public.branch_bank_expenses (branch_id, expense_date DESC, id DESC);

ALTER TABLE public.branch_bank_expenses ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.branch_bank_expenses FROM PUBLIC, anon, authenticated;
GRANT SELECT, DELETE ON public.branch_bank_expenses TO authenticated;
GRANT INSERT (id, branch_id, expense_date, beneficiary, description, amount, bank_reference),
  UPDATE (branch_id, expense_date, beneficiary, description, amount, bank_reference)
ON public.branch_bank_expenses TO authenticated;

CREATE POLICY branch_bank_expenses_private ON public.branch_bank_expenses FOR ALL TO authenticated
  USING ((SELECT public.can_manage_branch_bank_expenses()))
  WITH CHECK ((SELECT public.can_manage_branch_bank_expenses()));

CREATE TRIGGER finance_record_revision BEFORE UPDATE ON public.branch_bank_expenses
  FOR EACH ROW EXECUTE FUNCTION public.bump_finance_record_revision();

CREATE FUNCTION public.list_branch_bank_expenses(p_month date, p_branch_id bigint, p_offset integer)
RETURNS jsonb LANGUAGE sql STABLE SECURITY INVOKER SET search_path = ''
AS $$
  WITH matching AS (
    SELECT id, branch_id, expense_date, beneficiary, description, amount, bank_reference, record_revision
    FROM public.branch_bank_expenses
    WHERE expense_date >= p_month AND expense_date < (p_month + interval '1 month')::date
      AND (p_branch_id IS NULL OR branch_id = p_branch_id)
  ), page AS (
    SELECT * FROM matching ORDER BY expense_date DESC, id DESC LIMIT 31 OFFSET greatest(p_offset, 0)
  )
  SELECT jsonb_build_object(
    'rows', coalesce((SELECT jsonb_agg(to_jsonb(p) ORDER BY p.expense_date DESC, p.id DESC) FROM page p), '[]'::jsonb),
    'total', coalesce((SELECT sum(amount) FROM matching), 0)
  );
$$;

REVOKE ALL ON FUNCTION public.list_branch_bank_expenses(date, bigint, integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.list_branch_bank_expenses(date, bigint, integer) TO authenticated;

COMMIT;
