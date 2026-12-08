BEGIN;

CREATE TABLE public.external_test_direct_payments (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  request_id bigint REFERENCES public.external_test_requests(id) ON DELETE SET NULL,
  project_id bigint NOT NULL,
  branch_id bigint NOT NULL REFERENCES public.branches(id),
  amount numeric(15, 2) NOT NULL CHECK (amount > 0),
  payment_date date NOT NULL,
  recorded_by bigint NOT NULL REFERENCES public.users(id),
  recorded_at timestamptz NOT NULL DEFAULT now(),
  voided_by bigint REFERENCES public.users(id),
  voided_at timestamptz,
  CHECK ((voided_by IS NULL) = (voided_at IS NULL))
);

CREATE INDEX external_direct_payments_request ON public.external_test_direct_payments (request_id) WHERE voided_at IS NULL;
CREATE INDEX external_direct_payments_project ON public.external_test_direct_payments (project_id) WHERE voided_at IS NULL;
CREATE INDEX external_direct_payments_month ON public.external_test_direct_payments (payment_date, branch_id) WHERE voided_at IS NULL;

CREATE FUNCTION public.can_register_external_payment(p_branch bigint)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = ''
AS $$
  SELECT p_branch IS NOT NULL AND count(*) = 1 AND coalesce(bool_and(
    (u.id = 1 AND lower(btrim(u.role)) = 'admin')
    OR lower(btrim(u.role)) = 'accountant'
    OR (lower(btrim(u.role)) = 'branch_manager' AND u.branch_id = p_branch)
  ), false)
  FROM public.users u WHERE u.auth_user_id = (SELECT auth.uid());
$$;

REVOKE ALL ON FUNCTION public.can_register_external_payment(bigint) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.can_register_external_payment(bigint) TO authenticated;

ALTER TABLE public.external_test_direct_payments ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.external_test_direct_payments FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.external_test_direct_payments TO authenticated;
CREATE POLICY external_direct_payments_read ON public.external_test_direct_payments
  FOR SELECT TO authenticated USING (public.can_register_external_payment(branch_id));

CREATE FUNCTION public.set_external_test_payment(
  p_request_id bigint, p_paid boolean, p_expected_price numeric,
  p_expected_direct_paid numeric, p_expected_remaining numeric, p_payment_date date DEFAULT NULL
)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  request public.external_test_requests%ROWTYPE;
  branch bigint;
  actor_id bigint;
  invoiced numeric;
  invoice_paid numeric;
  direct_paid numeric;
  outstanding numeric;
BEGIN
  SELECT r.* INTO request FROM public.external_test_requests r WHERE r.id = p_request_id FOR UPDATE;
  SELECT p.branch_id INTO branch FROM public.projects p WHERE p.id = request.project_id;
  IF NOT public.can_register_external_payment(branch) THEN
    RAISE EXCEPTION 'تسجيل التحصيل متاح للإدارة والمحاسب ومدير الفرع ضمن فرعه.' USING ERRCODE = '42501';
  END IF;

  SELECT u.id INTO STRICT actor_id FROM public.users u WHERE u.auth_user_id = (SELECT auth.uid());
  SELECT coalesce(sum(d.amount), 0) INTO direct_paid
  FROM public.external_test_direct_payments d WHERE d.request_id = request.id AND d.voided_at IS NULL;
  IF p_expected_price IS DISTINCT FROM request.price_sar OR p_expected_direct_paid IS DISTINCT FROM direct_paid THEN
    RAISE EXCEPTION 'تغيّرت بيانات السعر أو التحصيل. حدّثي الطلب قبل المتابعة.';
  END IF;

  IF p_paid IS FALSE THEN
    UPDATE public.external_test_direct_payments
    SET voided_at = clock_timestamp(), voided_by = actor_id
    WHERE request_id = request.id AND voided_at IS NULL;
    RETURN;
  END IF;

  IF p_paid IS DISTINCT FROM true OR request.status = 'Rejected'
    OR p_payment_date IS NULL OR NOT isfinite(p_payment_date)
    OR p_payment_date > (now() AT TIME ZONE 'Asia/Riyadh')::date THEN
    RAISE EXCEPTION 'راجعي حالة الطلب وتاريخ التحصيل.';
  END IF;

  SELECT sum(i.amount) INTO invoiced FROM public.customer_invoices i
  WHERE i.external_request_id = request.id AND i.branch_id = branch;
  SELECT coalesce(sum(pm.amount), 0) INTO invoice_paid
  FROM public.customer_invoices i JOIN public.customer_invoice_payments pm ON pm.invoice_id = i.id
  WHERE i.external_request_id = request.id AND i.branch_id = branch;

  outstanding := greatest(request.price_sar, invoiced) - invoice_paid - direct_paid;
  IF outstanding IS NULL OR outstanding <= 0 THEN
    RAISE EXCEPTION 'لا يوجد مبلغ متبقٍ يمكن تحصيله. راجعي تسعير الطلب والدفعات.';
  END IF;

  IF outstanding IS DISTINCT FROM p_expected_remaining THEN
    RAISE EXCEPTION 'تغيّر المبلغ المتبقي. حدّثي الطلب وراجعي المبلغ قبل التحصيل.';
  END IF;

  INSERT INTO public.external_test_direct_payments (request_id, project_id, branch_id, amount, payment_date, recorded_by)
  VALUES (request.id, request.project_id, branch, outstanding, p_payment_date, actor_id);
END;
$$;
REVOKE ALL ON FUNCTION public.set_external_test_payment(bigint, boolean, numeric, numeric, numeric, date) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.set_external_test_payment(bigint, boolean, numeric, numeric, numeric, date) TO authenticated;

CREATE FUNCTION public.guard_external_invoice_payment_total() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  v_request_id bigint;
  branch bigint;
  quoted numeric;
  direct_paid numeric;
  billed numeric;
  invoice_paid numeric;
BEGIN
  SELECT i.external_request_id, i.branch_id INTO v_request_id, branch
  FROM public.customer_invoices i WHERE i.id = NEW.invoice_id;
  IF v_request_id IS NULL THEN RETURN NEW; END IF;

  SELECT r.price_sar INTO quoted FROM public.external_test_requests r WHERE r.id = v_request_id FOR NO KEY UPDATE;
  SELECT sum(d.amount) INTO direct_paid FROM public.external_test_direct_payments d
  WHERE d.request_id = v_request_id AND d.voided_at IS NULL;
  IF direct_paid IS NULL THEN RETURN NEW; END IF;

  SELECT coalesce(sum(i.amount), 0) INTO billed FROM public.customer_invoices i
  WHERE i.external_request_id = v_request_id AND i.branch_id = branch;
  SELECT coalesce(sum(pm.amount), 0) INTO invoice_paid
  FROM public.customer_invoices i JOIN public.customer_invoice_payments pm ON pm.invoice_id = i.id
  WHERE i.external_request_id = v_request_id AND i.branch_id = branch AND pm.id IS DISTINCT FROM NEW.id;
  IF direct_paid + invoice_paid + NEW.amount > greatest(quoted, billed) THEN
    RAISE EXCEPTION 'المبلغ يتجاوز المتبقي بعد احتساب التحصيل المسجّل من طلب الفحص.';
  END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.guard_external_invoice_payment_total() FROM PUBLIC, anon, authenticated;
CREATE TRIGGER guard_external_invoice_payment_total BEFORE INSERT OR UPDATE OF amount, invoice_id
  ON public.customer_invoice_payments FOR EACH ROW EXECUTE FUNCTION public.guard_external_invoice_payment_total();

CREATE FUNCTION public.guard_external_request_price_after_collection() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
BEGIN
  IF TG_OP = 'DELETE' OR NEW.price_sar IS DISTINCT FROM OLD.price_sar THEN
    IF EXISTS (
      SELECT 1 FROM public.external_test_direct_payments d
      WHERE d.request_id = OLD.id AND d.voided_at IS NULL
    ) THEN
      RAISE EXCEPTION 'ألغِي التحصيل المباشر المسجّل قبل تعديل السعر أو حذف الطلب.';
    END IF;
  END IF;
  IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.guard_external_request_price_after_collection() FROM PUBLIC, anon, authenticated;
CREATE TRIGGER guard_external_request_price_after_collection BEFORE UPDATE OF price_sar OR DELETE
  ON public.external_test_requests FOR EACH ROW EXECUTE FUNCTION public.guard_external_request_price_after_collection();

CREATE FUNCTION public.external_test_direct_collections(p_month date)
RETURNS TABLE(branch_id bigint, amount numeric)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = ''
AS $$
  WITH actor AS (
    SELECT lower(btrim(min(u.role))) AS role, min(u.branch_id) AS branch_id
    FROM public.users u WHERE u.auth_user_id = (SELECT auth.uid())
    HAVING count(*) = 1
  )
  SELECT d.branch_id, sum(d.amount)
  FROM actor a CROSS JOIN public.external_test_direct_payments d
  WHERE d.voided_at IS NULL
    AND (a.role IN ('admin','accountant','lab_manager') OR (a.role = 'branch_manager' AND a.branch_id = d.branch_id))
    AND d.payment_date >= date_trunc('month', p_month::timestamp)::date
    AND d.payment_date < (date_trunc('month', p_month::timestamp) + interval '1 month')::date
  GROUP BY d.branch_id;
$$;
REVOKE ALL ON FUNCTION public.external_test_direct_collections(date) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.external_test_direct_collections(date) TO authenticated;
CREATE OR REPLACE FUNCTION public.external_test_payment_summary(p_month date, p_project_id bigint DEFAULT NULL)
RETURNS TABLE(request_id bigint, branch_id bigint, request_no text, customer_name text,
  request_date date, price_sar numeric, billed_sar numeric, paid_sar numeric, remaining_sar numeric, payment_status text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = ''
AS $$
  WITH actor AS (
    SELECT lower(btrim(min(u.role))) AS role, min(u.branch_id) AS branch_id
    FROM public.users u WHERE u.auth_user_id = (SELECT auth.uid())
    HAVING count(*) = 1
  ), requests AS (
    SELECT r.id, p.branch_id, r.request_no, r.customer_name, r.request_date, r.price_sar, r.status
    FROM actor a CROSS JOIN public.external_test_requests r
    JOIN public.projects p ON p.id = r.project_id
    WHERE (
      a.role IN ('admin', 'accountant', 'lab_manager')
      OR (a.role = 'branch_manager' AND p.branch_id = a.branch_id)
      OR (a.role = 'technical_manager' AND p_project_id IS NOT NULL AND p.branch_id = a.branch_id)
    ) AND (p_project_id IS NULL OR p.id = p_project_id)
      AND (p_month IS NULL OR
        (r.request_date >= date_trunc('month', p_month::timestamp)::date
         AND r.request_date < (date_trunc('month', p_month::timestamp) + interval '1 month')::date))
  ), invoices AS (
    SELECT i.id, i.external_request_id, i.amount
    FROM requests r JOIN public.customer_invoices i ON i.external_request_id = r.id AND i.branch_id = r.branch_id
    WHERE p_month IS NULL
      OR i.invoice_date < (date_trunc('month', p_month::timestamp) + interval '1 month')::date
  ), billed AS (
    SELECT i.external_request_id, sum(i.amount) AS total FROM invoices i GROUP BY i.external_request_id
  ), paid AS (
    SELECT i.external_request_id, sum(pm.amount) AS total
    FROM invoices i JOIN public.customer_invoice_payments pm ON pm.invoice_id = i.id
    WHERE p_month IS NULL
      OR pm.payment_date < (date_trunc('month', p_month::timestamp) + interval '1 month')::date
    GROUP BY i.external_request_id
  ), direct AS (
    SELECT d.request_id, sum(d.amount) AS total
    FROM requests r JOIN public.external_test_direct_payments d ON d.request_id = r.id
    WHERE d.voided_at IS NULL AND (p_month IS NULL
      OR d.payment_date < (date_trunc('month', p_month::timestamp) + interval '1 month')::date)
    GROUP BY d.request_id
  ), totals AS (
    SELECT r.*, b.total AS billed, coalesce(d.total, 0) + coalesce(dr.total, 0) AS paid,
      greatest(r.price_sar, b.total) AS amount_due
    FROM requests r
    LEFT JOIN billed b ON b.external_request_id = r.id
    LEFT JOIN paid d ON d.external_request_id = r.id
    LEFT JOIN direct dr ON dr.request_id = r.id
    WHERE r.status IS DISTINCT FROM 'Rejected' OR b.total IS NOT NULL OR dr.total IS NOT NULL
  )
  SELECT t.id, t.branch_id, t.request_no::text, t.customer_name::text, t.request_date::date,
    t.price_sar, coalesce(t.billed, 0), t.paid,
    CASE WHEN t.amount_due IS NOT NULL THEN greatest(t.amount_due - t.paid, 0) END,
    CASE WHEN t.amount_due IS NULL THEN 'unknown'
         WHEN t.amount_due = 0 THEN 'free'
         WHEN t.paid >= t.amount_due THEN 'paid'
         WHEN t.paid > 0 THEN 'partial'
         ELSE 'unpaid' END
  FROM totals t
  ORDER BY t.request_date DESC, t.id DESC;
$$;


COMMIT;
