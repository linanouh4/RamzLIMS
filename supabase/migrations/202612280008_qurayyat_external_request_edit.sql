-- Reconciled from the verified live definition of the already-applied migration.
BEGIN;
CREATE OR REPLACE FUNCTION public.admin_manage_external_test_request(p_request_id bigint, p_expected_updated_at timestamp with time zone, p_delete boolean, p_changes jsonb)
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_is_admin boolean;
  request public.external_test_requests%rowtype;
  changes public.external_test_requests%rowtype;
begin
  SELECT EXISTS (
    SELECT 1 FROM public.users u
    WHERE u.auth_user_id = (SELECT auth.uid())
      AND lower(btrim(u.role)) = 'admin'
  ) INTO v_is_admin;

  IF NOT v_is_admin AND NOT (
    p_delete IS FALSE AND EXISTS (
      SELECT 1 FROM public.users u
      WHERE u.auth_user_id = (SELECT auth.uid())
        AND lower(btrim(u.role)) = 'technical_manager'
        AND u.branch_id = 1
    )
  ) THEN
    RAISE EXCEPTION 'Access denied.'
      USING ERRCODE = '42501';
  END IF;

  SELECT r.* INTO request
  FROM public.external_test_requests r
  WHERE r.id = p_request_id
    AND (
      v_is_admin OR EXISTS (
        SELECT 1
        FROM public.projects p
        WHERE p.id = r.project_id
          AND p.branch_id = 1
      )
    )
  FOR UPDATE OF r;
  if not found then return false; end if;
  if request.updated_at is distinct from p_expected_updated_at then
    raise exception 'تغيّر طلب الفحص. حدّثي الصفحة قبل المتابعة.';
  end if;

  if exists (select 1 from public.customer_invoices where external_request_id = request.id) then
    raise exception 'طلب الفحص مرتبط بفاتورة. راجعي ارتباط الفاتورة قبل التعديل أو الحذف.';
  end if;

  IF NOT v_is_admin AND EXISTS (
    SELECT 1
    FROM public.external_test_direct_payments d
    WHERE d.request_id = request.id
      AND d.voided_at IS NULL
  ) THEN
    RAISE EXCEPTION 'الطلب مرتبط بتحصيل مالي. يرجى مراجعة الإدارة.';
  END IF;

  if p_delete is true then
    delete from public.external_test_requests where id = request.id;
    return found;
  end if;

  changes := jsonb_populate_record(null::public.external_test_requests,
    p_changes || jsonb_build_object('approval_token', gen_random_uuid(), 'sample_code', request.sample_code));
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
$function$;
REVOKE ALL ON FUNCTION public.admin_manage_external_test_request(bigint,timestamptz,boolean,jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.admin_manage_external_test_request(bigint,timestamptz,boolean,jsonb) TO authenticated;
NOTIFY pgrst, 'reload schema';
COMMIT;
