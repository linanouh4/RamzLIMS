BEGIN;

ALTER TABLE public.branch_expenses ADD COLUMN qurayyat_meals boolean NOT NULL DEFAULT false;
ALTER TABLE public.qurayyat_employee_cash_entries ADD COLUMN record_revision bigint NOT NULL DEFAULT 1;

CREATE TRIGGER finance_record_revision BEFORE UPDATE ON public.qurayyat_employee_cash_entries
  FOR EACH ROW EXECUTE FUNCTION public.bump_finance_record_revision();

CREATE FUNCTION public.guard_qurayyat_meals()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW.qurayyat_meals THEN PERFORM public.qurayyat_finance_admin(); END IF;
  ELSIF NEW.qurayyat_meals IS DISTINCT FROM OLD.qurayyat_meals THEN
    PERFORM public.qurayyat_finance_admin();
  END IF;
  IF NEW.qurayyat_meals AND (NEW.branch_id IS DISTINCT FROM 1 OR NOT EXISTS (
    SELECT 1 FROM public.qurayyat_custody_people p WHERE p.id = NEW.employee_id AND p.display_name = 'السيد مرعي'
  )) THEN
    RAISE EXCEPTION 'خانة الإعاشات متاحة لمصاريف السيد مرعي فقط.';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER guard_qurayyat_meals
  BEFORE INSERT OR UPDATE OF branch_id, employee_id, qurayyat_meals ON public.branch_expenses
  FOR EACH ROW EXECUTE FUNCTION public.guard_qurayyat_meals();

CREATE FUNCTION public.record_qurayyat_employee_finance(
  p_key uuid, p_employee bigint, p_kind text, p_amount numeric, p_date date, p_note text, p_supplier text, p_meals boolean
)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  saved_meals boolean;
  existed boolean;
BEGIN
  PERFORM public.qurayyat_finance_admin();
  IF p_meals IS NULL OR (p_meals AND p_kind IS DISTINCT FROM 'expense') THEN
    RAISE EXCEPTION 'اختاري حركة مصروف لتسجيل الإعاشات.';
  END IF;
  PERFORM u.id FROM public.users u WHERE u.id = p_employee FOR UPDATE;
  SELECT e.qurayyat_meals INTO saved_meals FROM public.branch_expenses e WHERE e.employee_entry_key = p_key;
  existed := FOUND;
  IF existed AND saved_meals IS DISTINCT FROM p_meals THEN
    RAISE EXCEPTION 'سبق تسجيل حركة بهذا المرجع. حدّثي السجل قبل الحفظ.';
  END IF;

  PERFORM public.record_qurayyat_employee_finance(p_key, p_employee, p_kind, p_amount, p_date, p_note, p_supplier);

  IF p_meals AND NOT existed THEN
    UPDATE public.branch_expenses SET qurayyat_meals = true WHERE employee_entry_key = p_key;
  END IF;
END;
$$;

CREATE FUNCTION public.change_qurayyat_custody_entry(
  p_expense bigint, p_cash uuid, p_revision bigint, p_delete boolean,
  p_amount numeric DEFAULT NULL, p_date date DEFAULT NULL, p_note text DEFAULT NULL,
  p_supplier text DEFAULT NULL, p_meals boolean DEFAULT false
)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  cash public.qurayyat_employee_cash_entries%ROWTYPE;
  expense public.branch_expenses%ROWTYPE;
  available numeric;
BEGIN
  PERFORM public.qurayyat_finance_admin();
  IF (p_expense IS NULL) = (p_cash IS NULL) OR p_revision IS NULL OR p_delete IS NULL THEN
    RAISE EXCEPTION 'مرجع الحركة غير صالح.';
  END IF;

  IF NOT p_delete AND (
    p_amount IS NULL OR p_amount <= 0 OR p_amount >= 10000000000 OR p_amount <> round(p_amount, 2)
    OR p_date IS NULL OR NOT isfinite(p_date)
    OR coalesce(length(btrim(p_note)), 0) NOT BETWEEN 1 AND 500
    OR coalesce(length(btrim(p_supplier)), 0) > 200 OR p_meals IS NULL OR (p_meals AND p_expense IS NULL)
  ) THEN
    RAISE EXCEPTION 'راجعي تاريخ الحركة والمبلغ والوصف.';
  END IF;

  IF p_expense IS NOT NULL THEN
    SELECT * INTO expense FROM public.branch_expenses e
    WHERE e.id = p_expense AND e.branch_id = 1 AND e.record_revision = p_revision
      AND (e.employee_id IS NULL OR EXISTS (SELECT 1 FROM public.qurayyat_custody_people p WHERE p.id = e.employee_id))
    FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'تغيّر المصروف أو حُذف. حدّثي السجل.'; END IF;

    IF p_delete THEN
      DELETE FROM public.branch_expenses WHERE id = expense.id;
    ELSE
      UPDATE public.branch_expenses SET amount = p_amount, expense_date = p_date, description = btrim(p_note),
        supplier_name = nullif(btrim(p_supplier), ''), qurayyat_meals = p_meals WHERE id = expense.id;
    END IF;
    RETURN;
  END IF;

  -- لدى الحركات النقدية ترتيب القفل نفسه المستخدم في تسجيل حركة جديدة.
  PERFORM u.id FROM public.users u JOIN public.qurayyat_employee_cash_entries c ON c.employee_id = u.id
  WHERE c.entry_key = p_cash FOR UPDATE OF u;

  SELECT * INTO cash FROM public.qurayyat_employee_cash_entries c
  WHERE c.entry_key = p_cash AND c.record_revision = p_revision
    AND EXISTS (SELECT 1 FROM public.qurayyat_custody_people p WHERE p.id = c.employee_id)
  FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'تغيّرت الحركة أو حُذفت. حدّثي السجل.'; END IF;

  IF p_delete THEN
    DELETE FROM public.qurayyat_employee_cash_entries WHERE entry_key = cash.entry_key;
    RETURN;
  END IF;

  IF cash.kind IN ('return','reimbursement') AND p_amount IS DISTINCT FROM cash.amount THEN
    SELECT coalesce((SELECT sum(CASE c.kind WHEN 'return' THEN -c.amount ELSE c.amount END)
      FROM public.qurayyat_employee_cash_entries c WHERE c.employee_id = cash.employee_id AND c.entry_key <> cash.entry_key), 0)
      - coalesce((SELECT sum(e.amount) FROM public.branch_expenses e WHERE e.employee_id = cash.employee_id AND e.branch_id = 1), 0)
    INTO available;
    IF (cash.kind = 'return' AND p_amount > greatest(available, 0))
      OR (cash.kind = 'reimbursement' AND p_amount > greatest(-available, 0)) THEN
      RAISE EXCEPTION 'المبلغ أكبر من الرصيد المتاح لتسوية الحركة.';
    END IF;
  END IF;

  UPDATE public.qurayyat_employee_cash_entries SET amount = p_amount, entry_date = p_date, note = btrim(p_note)
  WHERE entry_key = cash.entry_key;
END;
$$;

CREATE FUNCTION public.qurayyat_employee_finance(p_offset integer, p_month date)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  next_month date;
  result jsonb;
BEGIN
  PERFORM public.qurayyat_finance_admin();
  IF p_offset IS NULL OR p_offset < 0 OR p_month IS NULL OR NOT isfinite(p_month)
    OR extract(day FROM p_month) <> 1 THEN
    RAISE EXCEPTION 'اختاري شهرًا ورقم صفحة صالحين.';
  END IF;
  next_month := (p_month + interval '1 month')::date;

  WITH ledger AS (
    SELECT 'expense:' || e.id AS row_key, e.id AS expense_id, NULL::uuid AS cash_key, e.record_revision,
      e.employee_id, 'expense'::text AS kind, e.expense_date AS entry_date, e.amount, e.description AS note,
      e.supplier_name AS supplier, e.qurayyat_meals AS meals
    FROM public.branch_expenses e WHERE e.branch_id = 1 AND e.expense_date < next_month
      AND (e.employee_id IS NULL OR EXISTS (SELECT 1 FROM public.qurayyat_custody_people p WHERE p.id = e.employee_id))
    UNION ALL
    SELECT 'cash:' || c.entry_key, NULL, c.entry_key, c.record_revision,
      c.employee_id, c.kind, c.entry_date, c.amount, c.note, NULL, false
    FROM public.qurayyat_employee_cash_entries c WHERE c.entry_date < next_month
      AND EXISTS (SELECT 1 FROM public.qurayyat_custody_people p WHERE p.id = c.employee_id)
  ), totals AS (
    SELECT l.employee_id,
      sum(CASE WHEN l.kind IN ('expense', 'return') THEN -l.amount ELSE l.amount END)
        FILTER (WHERE entry_date < p_month) AS carried,
      sum(l.amount) FILTER (WHERE l.kind = 'advance' AND entry_date >= p_month) AS advance,
      sum(l.amount) FILTER (WHERE l.kind = 'expense' AND entry_date >= p_month) AS expense,
      sum(l.amount) FILTER (WHERE l.meals AND entry_date >= p_month) AS meals,
      sum(l.amount) FILTER (WHERE l.kind = 'return' AND entry_date >= p_month) AS returned,
      sum(l.amount) FILTER (WHERE l.kind = 'reimbursement' AND entry_date >= p_month) AS reimbursed,
      sum(CASE WHEN l.kind IN ('expense', 'return') THEN -l.amount ELSE l.amount END) AS balance
    FROM ledger l WHERE l.employee_id IS NOT NULL GROUP BY l.employee_id
  ), balances AS (
    SELECT p.id, p.display_name AS name, p.display_name = 'السيد مرعي' AS can_record_meals,
      coalesce(t.carried, 0) AS carried, coalesce(t.advance, 0) AS advance, coalesce(t.expense, 0) AS expense,
      coalesce(t.meals, 0) AS meals, coalesce(t.returned, 0) AS returned,
      coalesce(t.reimbursed, 0) AS reimbursed, coalesce(t.balance, 0) AS balance
    FROM public.qurayyat_custody_people p LEFT JOIN totals t ON t.employee_id = p.id
  ), page AS (
    SELECT * FROM ledger WHERE entry_date >= p_month ORDER BY entry_date DESC, row_key DESC LIMIT 26 OFFSET p_offset
  )
  SELECT jsonb_build_object(
    'employees', coalesce((SELECT jsonb_agg(to_jsonb(b) ORDER BY name, id) FROM balances b), '[]'::jsonb),
    'entries', coalesce((SELECT jsonb_agg(to_jsonb(p) ORDER BY entry_date DESC, row_key DESC) FROM page p), '[]'::jsonb)
  ) INTO result;
  RETURN result;
END;
$$;

REVOKE ALL ON FUNCTION public.guard_qurayyat_meals(),
  public.record_qurayyat_employee_finance(uuid,bigint,text,numeric,date,text,text,boolean),
  public.change_qurayyat_custody_entry(bigint,uuid,bigint,boolean,numeric,date,text,text,boolean),
  public.qurayyat_employee_finance(integer,date) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.record_qurayyat_employee_finance(uuid,bigint,text,numeric,date,text,text,boolean),
  public.change_qurayyat_custody_entry(bigint,uuid,bigint,boolean,numeric,date,text,text,boolean),
  public.qurayyat_employee_finance(integer,date) TO authenticated;

COMMIT;
