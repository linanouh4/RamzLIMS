BEGIN;

CREATE OR REPLACE FUNCTION public.admin_edit_expense_advance(
  p_id bigint,
  p_revision bigint,
  p_date date,
  p_amount numeric,
  p_label text,
  p_details text,
  p_advance_id bigint
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  -- The existing editor authorizes the caller, validates the expense, and locks its row.
  PERFORM public.admin_manage_finance_record(
    'expense', p_id, p_revision, false, p_date, p_amount, p_label, p_details
  );

  -- The existing expense trigger checks that the target is approved and belongs to this branch.
  UPDATE public.branch_expenses
  SET advance_id = p_advance_id
  WHERE id = p_id AND advance_id IS DISTINCT FROM p_advance_id;
END;
$$;

REVOKE ALL ON FUNCTION public.admin_edit_expense_advance(bigint, bigint, date, numeric, text, text, bigint)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.admin_edit_expense_advance(bigint, bigint, date, numeric, text, text, bigint)
  TO authenticated;

COMMIT;
