begin;

-- Keep live request protections, including any database-specific changes to the guard.
do $migration$
declare
  definition text := pg_get_functiondef('public.qf70102_guard_request()'::regprocedure);
  marker text := '  IF TG_OP = ''INSERT'' THEN';
begin
  if strpos(definition, marker) = 0 or
     strpos(substr(definition, strpos(definition, marker) + length(marker)), marker) > 0 then
    raise exception 'تعذّر مطابقة دالة حماية طلب الفحص الخارجي.';
  end if;
  execute replace(definition, marker, $guard$
  IF TG_OP = 'UPDATE' AND current_user = 'postgres'
     AND current_setting('ramzlims.qf70102_admin_reset', true) = 'on'
     AND lower(btrim(actor.role)) = 'admin' THEN
    NEW.updated_at := clock_timestamp();
    RETURN NEW;
  END IF;

$guard$ || marker);
end;
$migration$;

create function public.admin_manage_external_test_request(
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
  if nullif(btrim(changes.requested_test), '') is null or changes.request_date is null
    or nullif(btrim(changes.sample_kind), '') is null
    or (changes.quantity is not null and (changes.quantity < 1 or changes.quantity <> trunc(changes.quantity))) then
    raise exception 'راجعي تاريخ الطلب ونوع العينة والخدمة وعدد العينات.';
  end if;

  if row(changes.order_no, changes.request_date, changes.contact_person, changes.telephone,
      changes.sample_kind, changes.quantity, changes.requested_test, changes.test_method, changes.payment_method,
      changes.sample_type, changes.sample_quantity_or_weight, changes.sample_receiving_date, changes.sample_code,
      changes.results_delivery_date, changes.results_delivery_method)
    is not distinct from
    row(request.order_no, request.request_date, request.contact_person, request.telephone,
      request.sample_kind, request.quantity, request.requested_test, request.test_method, request.payment_method,
      request.sample_type, request.sample_quantity_or_weight, request.sample_receiving_date, request.sample_code,
      request.results_delivery_date, request.results_delivery_method) then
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

commit;
