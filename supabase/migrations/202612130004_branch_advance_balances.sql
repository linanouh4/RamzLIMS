BEGIN;

CREATE OR REPLACE FUNCTION public.branch_advance_balances(p_month date, p_branch bigint DEFAULT NULL)
RETURNS TABLE(branch_id bigint, branch_name text, approved_amount numeric, spent_amount numeric, remaining_amount numeric)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = ''
AS $$
  WITH period AS (
    SELECT (p_month + interval '1 month')::date AS next_month
    WHERE isfinite(p_month) AND extract(day FROM p_month) = 1
  ), allowed_branches AS (
    SELECT b.id, b.name
    FROM public.branches b
    WHERE (p_branch IS NULL OR b.id = p_branch)
      AND public.can_read_branch_advance(b.id)
  ), approved AS (
    SELECT a.id, a.branch_id, a.amount
    FROM allowed_branches b
    JOIN public.branch_advances a ON a.branch_id = b.id
    CROSS JOIN period p
    WHERE a.lab_manager_at < (p.next_month::timestamp AT TIME ZONE 'Asia/Riyadh')
  ), funding AS (
    SELECT a.branch_id, sum(a.amount) AS amount FROM approved a GROUP BY a.branch_id
  ), expenses AS (
    SELECT e.branch_id, sum(e.amount) AS amount
    FROM approved a
    JOIN public.branch_expenses e ON e.advance_id = a.id AND e.branch_id = a.branch_id
    CROSS JOIN period p
    WHERE e.expense_date < p.next_month
    GROUP BY e.branch_id
  )
  SELECT b.id, b.name, coalesce(f.amount, 0), coalesce(e.amount, 0),
    coalesce(f.amount, 0) - coalesce(e.amount, 0)
  FROM allowed_branches b
  CROSS JOIN period
  LEFT JOIN funding f ON f.branch_id = b.id
  LEFT JOIN expenses e ON e.branch_id = b.id
  ORDER BY b.name, b.id;
$$;

REVOKE ALL ON FUNCTION public.branch_advance_balances(date, bigint) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.branch_advance_balances(date, bigint) TO authenticated;

COMMIT;
