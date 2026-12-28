BEGIN;

ALTER TABLE public.external_test_direct_payments
ADD COLUMN IF NOT EXISTS recorded_by_name text;

CREATE OR REPLACE FUNCTION public.can_register_external_payment(p_branch bigint)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = ''
AS $$
  SELECT p_branch IS NOT NULL AND count(*) = 1 AND coalesce(bool_and(
    (u.id = 1 AND lower(btrim(u.role)) = 'admin')
    OR lower(btrim(u.role)) = 'accountant'
    OR (lower(btrim(u.role)) = 'branch_manager' AND u.branch_id = p_branch)
    OR (lower(btrim(u.role)) = 'technical_manager' AND u.branch_id = 1 AND p_branch = 1)
  ), false)
  FROM public.users u WHERE u.auth_user_id = (SELECT auth.uid());
$$;

CREATE OR REPLACE FUNCTION public.set_external_test_payment(
  p_request_id bigint, p_paid boolean, p_expected_price numeric,
  p_expected_direct_paid numeric, p_expected_remaining numeric, p_payment_date date DEFAULT NULL
)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  request public.external_test_requests%ROWTYPE;
  branch bigint;
  actor_id bigint;
  actor_role text;
  actor_name text;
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

  SELECT u.id, lower(btrim(u.role)), coalesce(nullif(btrim(u.full_name), ''), u.username)
  INTO STRICT actor_id, actor_role, actor_name
  FROM public.users u WHERE u.auth_user_id = (SELECT auth.uid());
  SELECT coalesce(sum(d.amount), 0) INTO direct_paid
  FROM public.external_test_direct_payments d WHERE d.request_id = request.id AND d.voided_at IS NULL;
  IF p_expected_price IS DISTINCT FROM request.price_sar OR p_expected_direct_paid IS DISTINCT FROM direct_paid THEN
    RAISE EXCEPTION 'تغيّرت بيانات السعر أو التحصيل. حدّثي الطلب قبل المتابعة.';
  END IF;

  IF p_paid IS FALSE THEN
    IF actor_role = 'technical_manager' THEN
      RAISE EXCEPTION 'Technical managers cannot cancel collections.' USING ERRCODE = '42501';
    END IF;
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

  INSERT INTO public.external_test_direct_payments (request_id, project_id, branch_id, amount, payment_date, recorded_by, recorded_by_name)
  VALUES (request.id, request.project_id, branch, outstanding, p_payment_date, actor_id, actor_name);
END;
$$;

NOTIFY pgrst, 'reload schema';

COMMIT;