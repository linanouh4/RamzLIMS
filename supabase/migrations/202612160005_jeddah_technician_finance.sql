BEGIN;

-- The permission is assigned to employee 22 (Mohammed.s), while working as a
-- technician in Jeddah. It does not follow a role or branch change.
CREATE OR REPLACE FUNCTION public.ramz_jeddah_finance_staff_id()
RETURNS bigint
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = ''
AS $$
  SELECT u.id FROM public.users AS u
  WHERE u.auth_user_id = (SELECT auth.uid())
    AND u.id = 22 AND u.branch_id = 2 AND lower(btrim(u.role)) = 'technician';
$$;
REVOKE ALL ON FUNCTION public.ramz_jeddah_finance_staff_id() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.ramz_jeddah_finance_staff_id() TO authenticated;

DROP POLICY IF EXISTS jeddah_technician_own_advance_read ON public.branch_advances;
CREATE POLICY jeddah_technician_own_advance_read ON public.branch_advances
FOR SELECT TO authenticated
USING (branch_id = 2 AND requester_id = (SELECT public.ramz_jeddah_finance_staff_id()));

CREATE OR REPLACE FUNCTION public.submit_branch_advance(p_amount numeric, p_purpose text)
RETURNS bigint
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  actor public.users%ROWTYPE := public.branch_advance_actor();
  advance_id bigint;
BEGIN
  IF actor.branch_id IS NULL OR NOT coalesce(
    actor.role = 'branch_manager' OR actor.id = (SELECT public.ramz_jeddah_finance_staff_id()), false
  ) THEN
    RAISE EXCEPTION 'حسابك غير مخوّل بتقديم طلب عهدة.' USING ERRCODE = '42501';
  END IF;
  IF p_amount IS NULL OR p_amount <= 0 OR p_amount >= 10000000000 OR p_amount <> round(p_amount, 2)
    OR coalesce(length(btrim(p_purpose)), 0) NOT BETWEEN 1 AND 2000 THEN
    RAISE EXCEPTION 'أدخلي مبلغًا موجبًا والغرض من الصرف.';
  END IF;
  IF coalesce(btrim(actor.signature), '') = '' THEN
    RAISE EXCEPTION 'أضيفي توقيع مقدّم الطلب إلى حساب الموظف أولًا.';
  END IF;
  INSERT INTO public.branch_advances (branch_id, requester_id, requester_name, requester_signature, amount, purpose)
  VALUES (actor.branch_id, actor.id, coalesce(nullif(actor.full_name,''), actor.username), actor.signature, p_amount, btrim(p_purpose))
  RETURNING id INTO advance_id;
  RETURN advance_id;
END;
$$;

CREATE TABLE IF NOT EXISTS public.ramz_jeddah_technician_expenses (
  expense_id bigint PRIMARY KEY REFERENCES public.branch_expenses(id) ON DELETE CASCADE,
  staff_id bigint NOT NULL REFERENCES public.users(id)
);
ALTER TABLE public.ramz_jeddah_technician_expenses ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.ramz_jeddah_technician_expenses FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.ramz_is_own_jeddah_expense(p_expense_id text)
RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = ''
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.ramz_jeddah_technician_expenses AS e
    WHERE e.staff_id = (SELECT public.ramz_jeddah_finance_staff_id()) AND e.expense_id::text = p_expense_id
  );
$$;

REVOKE ALL ON FUNCTION public.ramz_is_own_jeddah_expense(text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.ramz_is_own_jeddah_expense(text) TO authenticated;

CREATE OR REPLACE FUNCTION public.ramz_list_jeddah_technician_expenses()
RETURNS TABLE (id bigint, expense_date date, description text, amount numeric, advance_id bigint)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = ''
AS $$
  SELECT e.id::bigint, e.expense_date::date, e.description::text, e.amount::numeric, e.advance_id::bigint
  FROM public.branch_expenses AS e
  JOIN public.ramz_jeddah_technician_expenses AS owner ON owner.expense_id = e.id
  WHERE e.branch_id = 2 AND owner.staff_id = (SELECT public.ramz_jeddah_finance_staff_id())
  ORDER BY e.id DESC
  LIMIT 50;
$$;
REVOKE ALL ON FUNCTION public.ramz_list_jeddah_technician_expenses() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.ramz_list_jeddah_technician_expenses() TO authenticated;

DROP POLICY IF EXISTS jeddah_technician_expense_receipt_read ON storage.objects;
CREATE POLICY jeddah_technician_expense_receipt_read ON storage.objects
FOR SELECT TO authenticated
USING (
  bucket_id = 'ramz-finance-attachments' AND (storage.foldername(name))[1] = 'expenses'
  AND public.ramz_is_own_jeddah_expense((storage.foldername(name))[2])
);

DROP POLICY IF EXISTS jeddah_technician_expense_receipt_insert ON storage.objects;
CREATE POLICY jeddah_technician_expense_receipt_insert ON storage.objects
FOR INSERT TO authenticated
WITH CHECK (
  bucket_id = 'ramz-finance-attachments'
  AND name ~ '^expenses/[1-9][0-9]*/[0-9a-f-]{36}[.](pdf|jpg|png)$'
  AND public.ramz_is_own_jeddah_expense((storage.foldername(name))[2])
);

CREATE OR REPLACE FUNCTION public.ramz_submit_jeddah_technician_expense(
  p_advance_id bigint, p_date date, p_amount numeric, p_description text, p_supplier text
)
RETURNS bigint
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  staff_id bigint := public.ramz_jeddah_finance_staff_id();
  new_id bigint;
BEGIN
  IF staff_id IS NULL THEN
    RAISE EXCEPTION 'حسابك غير مخوّل بإضافة مصاريف جدة.' USING ERRCODE = '42501';
  END IF;
  IF NOT coalesce(p_amount > 0 AND p_amount < 10000000000 AND round(p_amount, 2) = p_amount
    AND isfinite(p_date) AND char_length(btrim(p_description)) BETWEEN 1 AND 2000
    AND char_length(btrim(coalesce(p_supplier, ''))) <= 200, false) THEN
    RAISE EXCEPTION 'راجع تاريخ المصروف والمبلغ والوصف.';
  END IF;
  PERFORM 1 FROM public.branch_advances AS a
  WHERE a.id = p_advance_id AND a.branch_id = 2 AND a.requester_id = staff_id
    AND a.lab_manager_at IS NOT NULL FOR KEY SHARE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'اختر عهدة معتمدة ومسجّلة بحسابك في جدة.' USING ERRCODE = '42501';
  END IF;

  INSERT INTO public.branch_expenses (branch_id, expense_date, amount, description, supplier_name, advance_id)
  VALUES (2, p_date, p_amount, btrim(p_description), nullif(btrim(p_supplier), ''), p_advance_id)
  RETURNING id INTO new_id;
  INSERT INTO public.ramz_jeddah_technician_expenses (expense_id, staff_id)
  VALUES (new_id, staff_id);
  RETURN new_id;
END;
$$;

CREATE OR REPLACE FUNCTION public.ramz_submit_jeddah_technician_invoice(
  p_number text, p_date date, p_customer text, p_amount numeric
)
RETURNS bigint
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE new_id bigint;
BEGIN
  IF public.ramz_jeddah_finance_staff_id() IS NULL THEN
    RAISE EXCEPTION 'حسابك غير مخوّل بإضافة فواتير عملاء جدة.' USING ERRCODE = '42501';
  END IF;
  IF NOT coalesce(p_amount > 0 AND p_amount < 10000000000 AND round(p_amount, 2) = p_amount
    AND isfinite(p_date) AND char_length(btrim(p_number)) BETWEEN 1 AND 100
    AND char_length(btrim(p_customer)) BETWEEN 1 AND 250, false) THEN
    RAISE EXCEPTION 'راجع رقم الفاتورة وتاريخها واسم العميل والمبلغ.';
  END IF;

  INSERT INTO public.customer_invoices (branch_id, invoice_number, invoice_date, customer_name, amount)
  VALUES (2, btrim(p_number), p_date, btrim(p_customer), p_amount)
  RETURNING id INTO new_id;
  RETURN new_id;
END;
$$;

REVOKE ALL ON FUNCTION public.ramz_submit_jeddah_technician_expense(bigint,date,numeric,text,text),
  public.ramz_submit_jeddah_technician_invoice(text,date,text,numeric) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.ramz_submit_jeddah_technician_expense(bigint,date,numeric,text,text),
  public.ramz_submit_jeddah_technician_invoice(text,date,text,numeric) TO authenticated;

NOTIFY pgrst, 'reload schema';
COMMIT;
