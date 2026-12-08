BEGIN;

ALTER TABLE public.external_test_requests ADD COLUMN price_sar numeric
  CHECK (price_sar IS NULL OR
     (price_sar BETWEEN 0 AND 999999999.99 AND price_sar = round(price_sar, 2)));

CREATE FUNCTION public.qf70102_protect_price() RETURNS trigger
LANGUAGE plpgsql SET search_path = ''
AS $$
BEGIN
  IF NEW.price_sar IS DISTINCT FROM OLD.price_sar
     AND (OLD.customer_approval_status = 'Approved' OR OLD.lab_manager_approval_status = 'Approved')
     AND NOT (current_user = 'postgres'
       AND coalesce(current_setting('ramzlims.qf70102_admin_reset', true), '') = 'on') THEN
    RAISE EXCEPTION 'تغيير السعر بعد الموافقة يحتاج تعديل الطلب وإصدار رابط موافقة جديد.';
  END IF;
  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.qf70102_protect_price() FROM PUBLIC, anon, authenticated;
CREATE TRIGGER qf70102_protect_price BEFORE UPDATE OF price_sar ON public.external_test_requests
  FOR EACH ROW EXECUTE FUNCTION public.qf70102_protect_price();

create or replace function public.admin_manage_external_test_request(
  p_request_id bigint, p_expected_updated_at timestamptz, p_delete boolean, p_changes jsonb
)
returns boolean
language plpgsql security definer set search_path = ''
as $$
declare
  request public.external_test_requests%rowtype;
  changes public.external_test_requests%rowtype;
begin
  if not exists (
    select 1 from public.users as u
    where u.auth_user_id = (select auth.uid()) and lower(btrim(u.role)) = 'admin'
  ) then
    raise exception 'إدارة طلب الفحص متاحة للأدمن فقط.' using errcode = '42501';
  end if;

  select * into request from public.external_test_requests where id = p_request_id for update;
  if not found then return false; end if;
  if request.updated_at is distinct from p_expected_updated_at then
    raise exception 'تغيّر طلب الفحص. حدّثي الصفحة قبل المتابعة.';
  end if;

  if exists (select 1 from public.customer_invoices where external_request_id = request.id) then
    raise exception 'طلب الفحص مرتبط بفاتورة. راجعي ارتباط الفاتورة قبل التعديل أو الحذف.';
  end if;

  if p_delete is true then
    delete from public.external_test_requests where id = request.id;
    return found;
  end if;

  changes := jsonb_populate_record(null::public.external_test_requests,
    p_changes || jsonb_build_object('approval_token', gen_random_uuid()));
  if not (p_changes ? 'price_sar') then
    changes.price_sar := request.price_sar;
  end if;
  if nullif(btrim(changes.requested_test), '') is null or changes.request_date is null
    or nullif(btrim(changes.sample_kind), '') is null
    or (changes.quantity is not null and (changes.quantity < 1 or changes.quantity <> trunc(changes.quantity))) then
    raise exception 'راجعي تاريخ الطلب ونوع العينة والخدمة وعدد العينات.';
  end if;

  if row(changes.order_no, changes.request_date, changes.contact_person, changes.telephone,
      changes.sample_kind, changes.quantity, changes.requested_test, changes.test_method, changes.payment_method,
      changes.sample_type, changes.sample_quantity_or_weight, changes.sample_receiving_date, changes.sample_code,
      changes.results_delivery_date, changes.results_delivery_method, changes.price_sar)
    is not distinct from
    row(request.order_no, request.request_date, request.contact_person, request.telephone,
      request.sample_kind, request.quantity, request.requested_test, request.test_method, request.payment_method,
      request.sample_type, request.sample_quantity_or_weight, request.sample_receiving_date, request.sample_code,
      request.results_delivery_date, request.results_delivery_method, request.price_sar) then
    return true;
  end if;

  perform set_config('ramzlims.qf70102_admin_reset', 'on', true);
  update public.external_test_requests set
    order_no = changes.order_no, request_date = changes.request_date,
    contact_person = changes.contact_person, telephone = changes.telephone,
    sample_kind = changes.sample_kind, quantity = changes.quantity,
    requested_test = changes.requested_test, test_method = changes.test_method, payment_method = changes.payment_method,
    sample_type = changes.sample_type, sample_quantity_or_weight = changes.sample_quantity_or_weight,
    sample_receiving_date = changes.sample_receiving_date, sample_code = changes.sample_code,
    results_delivery_date = changes.results_delivery_date, results_delivery_method = changes.results_delivery_method,
    price_sar = changes.price_sar,
    approval_token = changes.approval_token, status = 'Draft',
    technical_review_status = 'Pending', reviewed_by = null, reviewed_at = null,
    technical_reviewed_by_name = null, technical_manager_signature = null, technical_manager_stamp = null,
    saac_scope_status = null, sample_status = null, rejection_reason = null,
    customer_requirements_clear = null, method_suitable_and_current = null, laboratory_sampling_required = null,
    conformity_statement_requested = null, customer_method_unsuitable = null,
    technical_review_decision = null, technical_review_notes = null,
    customer_approval_status = 'Pending', customer_approved_by = null, customer_approved_at = null,
    customer_signed_at = null, customer_signature = null, customer_ip = null,
    customer_approval_method = null, customer_approval_evidence = null,
    lab_manager_approval_status = 'Pending', lab_manager_approved_by = null, lab_manager_approved_at = null,
    lab_manager_approved_by_name = null, lab_manager_signature = null, execution_decision = null
  where id = request.id;
  if not found then raise exception 'تعذّر حفظ طلب الفحص.'; end if;
  perform set_config('ramzlims.qf70102_admin_reset', 'off', true);
  return true;
end;
$$;

revoke all on function public.admin_manage_external_test_request(bigint, timestamptz, boolean, jsonb)
  from public, anon, authenticated;
grant execute on function public.admin_manage_external_test_request(bigint, timestamptz, boolean, jsonb)
  to authenticated;

CREATE OR REPLACE FUNCTION public.qf70102_customer_request(p_token text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $fn$
DECLARE r public.external_test_requests%ROWTYPE;
BEGIN
  IF p_token IS NULL OR length(trim(p_token)) < 20 THEN RETURN NULL; END IF;
  SELECT * INTO r FROM public.external_test_requests WHERE approval_token::text = trim(p_token);
  IF NOT FOUND THEN RETURN NULL; END IF;
  RETURN jsonb_build_object(
    'updated_at',r.updated_at, 'id',r.id, 'request_no',r.request_no, 'project_name',COALESCE(r.project_name, (SELECT p.project_name FROM public.projects p WHERE p.id = r.project_id)), 'customer_name',r.customer_name,
    'order_no',r.order_no, 'request_date',r.request_date, 'contact_person',r.contact_person, 'telephone',r.telephone,
    'sample_kind',r.sample_kind, 'quantity',r.quantity, 'requested_test',r.requested_test, 'test_method',r.test_method,
    'payment_method',r.payment_method, 'price_sar',r.price_sar, 'status',r.status, 'sample_type',r.sample_type,
    'sample_quantity_or_weight',r.sample_quantity_or_weight, 'sample_receiving_date',r.sample_receiving_date,
    'sample_code',r.sample_code, 'results_delivery_date',r.results_delivery_date, 'results_delivery_method',r.results_delivery_method,
    'saac_scope_status',r.saac_scope_status, 'sample_status',r.sample_status, 'rejection_reason',r.rejection_reason,
    'customer_requirements_clear',r.customer_requirements_clear, 'method_suitable_and_current',r.method_suitable_and_current,
    'laboratory_sampling_required',r.laboratory_sampling_required, 'conformity_statement_requested',r.conformity_statement_requested,
    'customer_method_unsuitable',r.customer_method_unsuitable, 'technical_review_decision',r.technical_review_decision,
    'technical_review_notes',r.technical_review_notes, 'technical_review_status',r.technical_review_status,
    'technical_reviewed_by_name',r.technical_reviewed_by_name, 'technical_manager_signature',r.technical_manager_signature,
    'reviewed_at',r.reviewed_at, 'customer_approval_status',r.customer_approval_status,
    'customer_approved_by',r.customer_approved_by, 'customer_approved_at',r.customer_approved_at, 'customer_signature',r.customer_signature,
    'customer_approval_method',r.customer_approval_method, 'customer_approval_evidence',r.customer_approval_evidence,
    'lab_manager_approval_status',r.lab_manager_approval_status, 'lab_manager_approved_by_name',r.lab_manager_approved_by_name,
    'lab_manager_approved_at',r.lab_manager_approved_at, 'lab_manager_signature',r.lab_manager_signature, 'execution_decision',r.execution_decision
  );
END;
$fn$;

CREATE FUNCTION public.external_test_payment_summary(p_month date, p_project_id bigint DEFAULT NULL)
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
  ), totals AS (
    SELECT r.*, b.total AS billed, coalesce(d.total, 0) AS paid,
      greatest(r.price_sar, b.total) AS amount_due
    FROM requests r
    LEFT JOIN billed b ON b.external_request_id = r.id
    LEFT JOIN paid d ON d.external_request_id = r.id
    WHERE r.status IS DISTINCT FROM 'Rejected' OR b.total IS NOT NULL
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

REVOKE ALL ON FUNCTION public.external_test_payment_summary(date, bigint) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.external_test_payment_summary(date, bigint) TO authenticated;

COMMIT;
