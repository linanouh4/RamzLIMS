BEGIN;

CREATE FUNCTION public.finance_monthly_expense_totals(p_month date)
RETURNS TABLE(branch_id bigint, expense_total numeric, bank_expense_total numeric, qurayyat_custody_expense_total numeric)
LANGUAGE sql STABLE SECURITY INVOKER SET search_path = ''
AS $$
  WITH totals AS (
    SELECT e.branch_id, sum(e.amount) AS expense, 0::numeric AS bank,
      coalesce(sum(e.amount) FILTER (
        WHERE e.branch_id = 1 AND (e.employee_id IS NOT NULL OR e.advance_id IS NOT NULL)
      ), 0) AS custody
    FROM public.branch_expenses e
    WHERE (SELECT public.can_manage_branch_bank_expenses())
      AND e.expense_date >= p_month AND e.expense_date < p_month + interval '1 month'
    GROUP BY e.branch_id
    UNION ALL
    SELECT b.branch_id, 0::numeric, sum(b.amount), 0::numeric
    FROM public.branch_bank_expenses b
    WHERE (SELECT public.can_manage_branch_bank_expenses())
      AND b.expense_date >= p_month AND b.expense_date < p_month + interval '1 month'
    GROUP BY b.branch_id
  )
  SELECT t.branch_id, sum(t.expense + t.bank), sum(t.bank), sum(t.custody)
  FROM totals t GROUP BY t.branch_id;
$$;

REVOKE ALL ON FUNCTION public.finance_monthly_expense_totals(date) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.finance_monthly_expense_totals(date) TO authenticated;

COMMIT;
