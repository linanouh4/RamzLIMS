BEGIN;

LOCK TABLE public.branch_expenses, public.qurayyat_employee_cash_entries IN ACCESS EXCLUSIVE MODE;

CREATE TABLE public.qurayyat_custody_participants (
  id bigint PRIMARY KEY,
  user_id bigint UNIQUE REFERENCES public.users(id) ON DELETE CASCADE,
  display_name text,
  CONSTRAINT qurayyat_custody_participant_identity CHECK (
    (id > 0 AND user_id IS NOT NULL AND id = user_id)
    OR (id < 0 AND user_id IS NULL AND nullif(btrim(display_name), '') IS NOT NULL)
  )
);
ALTER TABLE public.qurayyat_custody_participants ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.qurayyat_custody_participants FROM PUBLIC, anon, authenticated;

-- احفظ مراجع الحركات السابقة حتى لو لم يعد صاحبها ضمن قائمة الاختيار.
INSERT INTO public.qurayyat_custody_participants (id, user_id)
SELECT employee_id, employee_id FROM public.qurayyat_employee_cash_entries
UNION
SELECT employee_id, employee_id FROM public.branch_expenses WHERE employee_id IS NOT NULL;

-- ثبت الهويات التي تأكدت، مع الاحتفاظ بمعرفاتها الموجودة في سجل الحركات.
INSERT INTO public.qurayyat_custody_participants (id, user_id, display_name)
SELECT u.id, u.id, 'صالح عبدالجواد' FROM public.users u
WHERE u.id = 4 AND u.branch_id = 1 AND lower(btrim(u.username)) = 'saleh'
UNION ALL
SELECT p.id, p.id, p.display_name FROM public.qurayyat_custody_people p
WHERE p.display_name IN ('لينا', 'السيد مرعي') AND p.id <> 4
ON CONFLICT (id) DO UPDATE SET display_name = excluded.display_name;

DO $$
BEGIN
  IF (SELECT count(*) FROM public.qurayyat_custody_participants WHERE display_name IS NOT NULL) <> 3 THEN
    RAISE EXCEPTION 'تعذّر التحقق من حسابات لينا والسيد مرعي وصالح في قاعدة البيانات الحالية.';
  END IF;
END;
$$;

INSERT INTO public.qurayyat_custody_participants (id, display_name)
VALUES (-1, 'محمد قول');

ALTER TABLE public.branch_expenses
  DROP CONSTRAINT branch_expenses_employee_id_fkey,
  ADD CONSTRAINT branch_expenses_employee_id_fkey FOREIGN KEY (employee_id)
    REFERENCES public.qurayyat_custody_participants(id);
ALTER TABLE public.qurayyat_employee_cash_entries
  DROP CONSTRAINT qurayyat_employee_cash_entries_employee_id_fkey,
  ADD CONSTRAINT qurayyat_employee_cash_entries_employee_id_fkey FOREIGN KEY (employee_id)
    REFERENCES public.qurayyat_custody_participants(id);

CREATE OR REPLACE VIEW public.qurayyat_custody_people AS
SELECT id, display_name FROM public.qurayyat_custody_participants WHERE display_name IS NOT NULL;

CREATE OR REPLACE FUNCTION public.guard_qurayyat_expense_employee()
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

  PERFORM u.id FROM public.qurayyat_custody_participants u
  WHERE u.id IN (former_employee, next_employee) ORDER BY u.id FOR UPDATE;

  IF TG_OP <> 'DELETE' AND next_employee IS DISTINCT FROM former_employee THEN
    PERFORM public.qurayyat_finance_admin();
    IF next_employee IS NOT NULL AND (NEW.branch_id IS DISTINCT FROM 1 OR NOT EXISTS (
      SELECT 1 FROM public.qurayyat_custody_people p WHERE p.id = next_employee
    )) THEN
      RAISE EXCEPTION 'اختاري أحد الموظفين المحددين في سجل عهد القريات.';
    END IF;
  END IF;
  IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
  RETURN NEW;
END;
$$;
CREATE OR REPLACE FUNCTION public.record_qurayyat_employee_finance(
  p_key uuid, p_employee bigint, p_kind text, p_amount numeric, p_date date, p_note text, p_supplier text DEFAULT NULL
)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  actor bigint := public.qurayyat_finance_admin();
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

  PERFORM u.id FROM public.qurayyat_custody_participants u WHERE u.id = p_employee FOR UPDATE;
  IF NOT FOUND OR NOT EXISTS (SELECT 1 FROM public.qurayyat_custody_people p WHERE p.id = p_employee) THEN
    RAISE EXCEPTION 'اختاري أحد الموظفين المحددين في سجل عهد القريات.' USING ERRCODE = '42501';
  END IF;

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

CREATE OR REPLACE FUNCTION public.record_qurayyat_employee_finance(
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
  PERFORM u.id FROM public.qurayyat_custody_participants u WHERE u.id = p_employee FOR UPDATE;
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

CREATE OR REPLACE FUNCTION public.change_qurayyat_custody_entry(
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
  PERFORM u.id FROM public.qurayyat_custody_participants u JOIN public.qurayyat_employee_cash_entries c ON c.employee_id = u.id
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

COMMIT;
