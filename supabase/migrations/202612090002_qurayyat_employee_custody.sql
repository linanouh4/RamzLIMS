BEGIN;

ALTER TABLE public.branch_expenses
  ADD COLUMN employee_id bigint REFERENCES public.users(id),
  ADD COLUMN employee_entry_key uuid UNIQUE,
  ADD CONSTRAINT qurayyat_expense_employee_scope CHECK (
    (employee_id IS NULL AND employee_entry_key IS NULL) OR (branch_id IS NOT DISTINCT FROM 1 AND employee_id IS NOT NULL)
  );

CREATE INDEX branch_expenses_employee_idx ON public.branch_expenses (employee_id) WHERE employee_id IS NOT NULL;

CREATE TABLE public.qurayyat_employee_cash_entries (
  entry_key uuid PRIMARY KEY,
  employee_id bigint NOT NULL REFERENCES public.users(id),
  recorded_by bigint NOT NULL REFERENCES public.users(id),
  kind text NOT NULL CHECK (kind IN ('advance', 'return', 'reimbursement')),
  amount numeric(12, 2) NOT NULL CHECK (amount > 0),
  entry_date date NOT NULL,
  note text NOT NULL CHECK (length(btrim(note)) BETWEEN 1 AND 500),
  recorded_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX qurayyat_employee_cash_entries_employee ON public.qurayyat_employee_cash_entries (employee_id);
ALTER TABLE public.qurayyat_employee_cash_entries ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.qurayyat_employee_cash_entries FROM PUBLIC, anon, authenticated;

CREATE FUNCTION public.qurayyat_finance_admin()
RETURNS bigint LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  actor public.users%ROWTYPE := public.branch_advance_actor();
BEGIN
  IF actor.id IS DISTINCT FROM 1 OR actor.role IS DISTINCT FROM 'admin' THEN
    RAISE EXCEPTION 'سجل عهد القريات متاح لحساب مدير النظام الرئيسي فقط.' USING ERRCODE = '42501';
  END IF;
  RETURN actor.id;
END;
$$;
REVOKE ALL ON FUNCTION public.qurayyat_finance_admin() FROM PUBLIC, anon, authenticated;

CREATE FUNCTION public.guard_qurayyat_expense_employee()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  former_employee bigint;
  next_employee bigint;
BEGIN
  IF TG_OP <> 'INSERT' THEN former_employee := OLD.employee_id; END IF;
  IF TG_OP <> 'DELETE' THEN next_employee := NEW.employee_id; END IF;
  IF former_employee IS NULL AND next_employee IS NULL THEN
    IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
    RETURN NEW;
  END IF;

  PERFORM u.id FROM public.users u
  WHERE u.id IN (former_employee, next_employee) ORDER BY u.id FOR UPDATE;

  IF TG_OP <> 'DELETE' AND next_employee IS DISTINCT FROM former_employee THEN
    PERFORM public.qurayyat_finance_admin();
    IF next_employee IS NOT NULL AND (NEW.branch_id IS DISTINCT FROM 1 OR NOT EXISTS (
      SELECT 1 FROM public.users u WHERE u.id = next_employee AND u.branch_id = 1
    )) THEN
      RAISE EXCEPTION 'اختاري موظفًا من فرع القريات لهذا المصروف.';
    END IF;
  END IF;
  IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.guard_qurayyat_expense_employee() FROM PUBLIC, anon, authenticated;
CREATE TRIGGER guard_qurayyat_expense_employee
  BEFORE INSERT OR UPDATE OR DELETE ON public.branch_expenses
  FOR EACH ROW EXECUTE FUNCTION public.guard_qurayyat_expense_employee();

CREATE FUNCTION public.record_qurayyat_employee_finance(
  p_key uuid, p_employee bigint, p_kind text, p_amount numeric, p_date date, p_note text, p_supplier text DEFAULT NULL
)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  actor bigint := public.qurayyat_finance_admin();
  employee_branch bigint;
  balance numeric;
  existing_cash public.qurayyat_employee_cash_entries%ROWTYPE;
  existing_expense public.branch_expenses%ROWTYPE;
BEGIN
  IF p_key IS NULL OR p_kind IS NULL OR p_kind NOT IN ('advance','expense','return','reimbursement')
    OR p_amount IS NULL OR p_amount <= 0 OR p_amount >= 10000000000 OR p_amount <> round(p_amount, 2)
    OR p_date IS NULL OR NOT isfinite(p_date)
    OR coalesce(length(btrim(p_note)), 0) NOT BETWEEN 1 AND 500
    OR coalesce(length(btrim(p_supplier)), 0) > 200 THEN
    RAISE EXCEPTION 'راجعي نوع الحركة والتاريخ والمبلغ والوصف.';
  END IF;

  SELECT u.branch_id INTO employee_branch FROM public.users u WHERE u.id = p_employee FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'الموظف غير موجود.'; END IF;

  SELECT * INTO existing_cash FROM public.qurayyat_employee_cash_entries WHERE entry_key = p_key;
  IF FOUND THEN
    IF ROW(existing_cash.employee_id, existing_cash.kind, existing_cash.amount, existing_cash.entry_date, existing_cash.note)
      IS NOT DISTINCT FROM ROW(p_employee, p_kind, p_amount, p_date, btrim(p_note)) THEN RETURN; END IF;
    RAISE EXCEPTION 'سبق تسجيل حركة بهذا المرجع. حدّثي السجل قبل الحفظ.';
  END IF;

  SELECT * INTO existing_expense FROM public.branch_expenses WHERE employee_entry_key = p_key;
  IF FOUND THEN
    IF p_kind = 'expense' AND
      ROW(existing_expense.employee_id, existing_expense.amount, existing_expense.expense_date, existing_expense.description, existing_expense.supplier_name)
      IS NOT DISTINCT FROM ROW(p_employee, p_amount, p_date, btrim(p_note), nullif(btrim(p_supplier), '')) THEN RETURN; END IF;
    RAISE EXCEPTION 'سبق تسجيل حركة بهذا المرجع. حدّثي السجل قبل الحفظ.';
  END IF;

  IF p_kind IN ('advance','expense') AND employee_branch IS DISTINCT FROM 1 THEN
    RAISE EXCEPTION 'صرف العهد وتسجيل المصروفات متاحان لموظفي القريات.';
  END IF;

  IF p_kind = 'expense' THEN
    INSERT INTO public.branch_expenses (
      branch_id, expense_date, supplier_name, description, amount, employee_id, employee_entry_key
    ) VALUES (1, p_date, nullif(btrim(p_supplier), ''), btrim(p_note), p_amount, p_employee, p_key);
    RETURN;
  END IF;

  IF p_kind IN ('return','reimbursement') THEN
    SELECT coalesce((SELECT sum(CASE c.kind WHEN 'return' THEN -c.amount ELSE c.amount END)
      FROM public.qurayyat_employee_cash_entries c WHERE c.employee_id = p_employee), 0)
      - coalesce((SELECT sum(e.amount) FROM public.branch_expenses e WHERE e.employee_id = p_employee AND e.branch_id = 1), 0)
    INTO balance;
    IF p_kind = 'return' AND p_amount > greatest(balance, 0) THEN
      RAISE EXCEPTION 'المبلغ المرتجع أكبر من رصيد العهدة المتبقي مع الموظف.';
    END IF;
    IF p_kind = 'reimbursement' AND p_amount > greatest(-balance, 0) THEN
      RAISE EXCEPTION 'المبلغ أكبر من المستحق للموظف.';
    END IF;
  END IF;

  INSERT INTO public.qurayyat_employee_cash_entries (entry_key, employee_id, recorded_by, kind, amount, entry_date, note)
  VALUES (p_key, p_employee, actor, p_kind, p_amount, p_date, btrim(p_note));
END;
$$;

CREATE FUNCTION public.assign_qurayyat_expense_employee(p_expense bigint, p_revision bigint, p_employee bigint)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
BEGIN
  PERFORM public.qurayyat_finance_admin();
  IF p_employee IS NULL THEN RAISE EXCEPTION 'اختاري موظفًا.'; END IF;
  UPDATE public.branch_expenses
  SET employee_id = p_employee
  WHERE id = p_expense AND branch_id = 1 AND record_revision = p_revision;
  IF NOT FOUND THEN RAISE EXCEPTION 'تغيّر المصروف أو حُذف. حدّثي السجل.'; END IF;
END;
$$;

CREATE FUNCTION public.qurayyat_employee_finance(p_offset integer DEFAULT 0)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  result jsonb;
BEGIN
  PERFORM public.qurayyat_finance_admin();
  IF p_offset IS NULL OR p_offset < 0 THEN RAISE EXCEPTION 'رقم الصفحة غير صالح.'; END IF;

  WITH spent AS (
    SELECT e.employee_id, sum(e.amount) AS expense
    FROM public.branch_expenses e WHERE e.branch_id = 1 AND e.employee_id IS NOT NULL GROUP BY e.employee_id
  ), cash AS (
    SELECT c.employee_id, sum(c.amount) FILTER (WHERE c.kind = 'advance') AS advance,
      sum(c.amount) FILTER (WHERE c.kind = 'return') AS returned,
      sum(c.amount) FILTER (WHERE c.kind = 'reimbursement') AS reimbursed
    FROM public.qurayyat_employee_cash_entries c GROUP BY c.employee_id
  ), balances AS (
    SELECT u.id, coalesce(nullif(btrim(u.full_name), ''), u.username, u.id::text) AS name,
      (u.branch_id IS NOT DISTINCT FROM 1) AS current_branch,
      coalesce(c.advance, 0) AS advance, coalesce(s.expense, 0) AS expense, coalesce(c.returned, 0) AS returned,
      coalesce(c.reimbursed, 0) AS reimbursed,
      coalesce(c.advance, 0) + coalesce(c.reimbursed, 0) - coalesce(c.returned, 0) - coalesce(s.expense, 0) AS balance
    FROM public.users u LEFT JOIN cash c ON c.employee_id = u.id LEFT JOIN spent s ON s.employee_id = u.id
    WHERE u.branch_id = 1 OR c.employee_id IS NOT NULL OR s.employee_id IS NOT NULL
  ), ledger AS (
    SELECT 'expense:' || e.id AS row_key, e.id AS expense_id, e.record_revision, e.employee_id,
      'expense'::text AS kind, e.expense_date AS entry_date, e.amount, e.description AS note
    FROM public.branch_expenses e WHERE e.branch_id = 1
    UNION ALL
    SELECT 'cash:' || c.entry_key, NULL, NULL, c.employee_id, c.kind, c.entry_date, c.amount, c.note
    FROM public.qurayyat_employee_cash_entries c
  ), page AS (
    SELECT * FROM ledger ORDER BY entry_date DESC, row_key DESC LIMIT 26 OFFSET p_offset
  )
  SELECT jsonb_build_object(
    'employees', coalesce((SELECT jsonb_agg(to_jsonb(b) ORDER BY name, id) FROM balances b), '[]'::jsonb),
    'entries', coalesce((SELECT jsonb_agg(to_jsonb(p) ORDER BY entry_date DESC, row_key DESC) FROM page p), '[]'::jsonb)
  ) INTO result;
  RETURN result;
END;
$$;

REVOKE ALL ON FUNCTION public.record_qurayyat_employee_finance(uuid,bigint,text,numeric,date,text,text),
  public.assign_qurayyat_expense_employee(bigint,bigint,bigint), public.qurayyat_employee_finance(integer)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.record_qurayyat_employee_finance(uuid,bigint,text,numeric,date,text,text),
  public.assign_qurayyat_expense_employee(bigint,bigint,bigint), public.qurayyat_employee_finance(integer)
  TO authenticated;

COMMIT;
