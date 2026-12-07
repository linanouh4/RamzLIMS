BEGIN;

ALTER TABLE public.contracts ADD COLUMN record_revision bigint NOT NULL DEFAULT 1;

CREATE FUNCTION public.is_contract_admin_change(p_contract_id bigint)
RETURNS boolean LANGUAGE sql STABLE SET search_path = ''
AS $$
  SELECT current_user = 'postgres'
    AND current_setting('ramzlims.admin_contract_id', true) = p_contract_id::text
    AND EXISTS (
      SELECT 1 FROM public.users u
      WHERE u.auth_user_id = auth.uid() AND lower(btrim(u.role)) = 'admin'
    );
$$;

REVOKE ALL ON FUNCTION public.is_contract_admin_change(bigint) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.is_contract_admin_change(bigint) TO authenticated;

CREATE OR REPLACE FUNCTION public.guard_contract_finalization_status()
RETURNS trigger LANGUAGE plpgsql SET search_path = ''
AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW.status = 'Finalized' THEN
      RAISE EXCEPTION 'لا يمكن إنشاء عقد بحالة نهائية مباشرة.';
    END IF;
    RETURN NEW;
  END IF;

  NEW.record_revision := OLD.record_revision + 1;
  IF public.is_contract_admin_change(OLD.id)
    AND NEW.status IN ('Active', 'Expired', 'Suspended', 'Completed')
    AND NOT EXISTS (SELECT 1 FROM public.contract_signing WHERE contract_id = OLD.id) THEN
    RETURN NEW;
  END IF;

  IF OLD.status = 'Finalized' AND NEW.status IS DISTINCT FROM 'Finalized' THEN
    RAISE EXCEPTION 'لا يمكن إعادة العقد النهائي إلى حالة أخرى.';
  END IF;

  IF ROW(NEW.contract_number, NEW.contract_name, NEW.client_id, NEW.branch_id,
         NEW.start_date, NEW.end_date, NEW.contract_value, NEW.description)
    IS DISTINCT FROM
     ROW(OLD.contract_number, OLD.contract_name, OLD.client_id, OLD.branch_id,
         OLD.start_date, OLD.end_date, OLD.contract_value, OLD.description)
     AND (OLD.status = 'Finalized' OR EXISTS (
       SELECT 1 FROM public.contract_signing s WHERE s.contract_id = OLD.id
       AND (s.customer_signed_at IS NOT NULL OR s.status = 'Finalized')
     )) THEN
    RAISE EXCEPTION 'تعديل بيانات العقد الموقّع متاح للأدمن مع إعادة التوقيع.';
  END IF;

  IF NEW.status = 'Finalized' AND OLD.status IS DISTINCT FROM 'Finalized' THEN
    IF current_user <> 'postgres'
       OR current_setting('ramzlims.finalize_contract_signing', true) IS DISTINCT FROM 'on' THEN
      RAISE EXCEPTION 'يجب اعتماد العقد من صفحة اعتماد مدير المختبر.';
    END IF;
    IF NOT EXISTS (
      SELECT 1 FROM public.contract_signing cs WHERE cs.contract_id = NEW.id
      AND cs.status = 'Finalized' AND cs.finalized_at IS NOT NULL AND cs.verification_code IS NOT NULL
    ) THEN
      RAISE EXCEPTION 'يلزم سجل توقيع نهائي مرتبط بالعقد مع رمز تحقق.';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION public.protect_contract_signing_immutability()
RETURNS trigger LANGUAGE plpgsql SET search_path = ''
AS $$
BEGIN
  IF TG_OP = 'DELETE' AND public.is_contract_admin_change(OLD.contract_id) THEN RETURN OLD; END IF;
  IF OLD.status = 'Finalized' THEN
    RAISE EXCEPTION 'Finalized contract signing records cannot be modified or deleted.';
  END IF;
  IF TG_OP = 'DELETE' THEN
    IF OLD.customer_signed_at IS NOT NULL OR OLD.ramz_signed_at IS NOT NULL OR OLD.verification_code IS NOT NULL THEN
      RAISE EXCEPTION 'Signed contract records cannot be deleted.';
    END IF;
    RETURN OLD;
  END IF;
  IF OLD.customer_signed_at IS NOT NULL AND (
    NEW.customer_signed_by IS DISTINCT FROM OLD.customer_signed_by
    OR NEW.customer_signature IS DISTINCT FROM OLD.customer_signature
    OR NEW.customer_stamp_url IS DISTINCT FROM OLD.customer_stamp_url
    OR NEW.customer_signed_at IS DISTINCT FROM OLD.customer_signed_at
  ) THEN
    RAISE EXCEPTION 'Customer signature and stamp cannot be changed after signing.';
  END IF;
  IF OLD.ramz_signed_at IS NOT NULL AND (
    NEW.approved_by IS DISTINCT FROM OLD.approved_by OR NEW.ramz_signature IS DISTINCT FROM OLD.ramz_signature
    OR NEW.ramz_stamp_url IS DISTINCT FROM OLD.ramz_stamp_url OR NEW.approved_at IS DISTINCT FROM OLD.approved_at
    OR NEW.ramz_signed_at IS DISTINCT FROM OLD.ramz_signed_at OR NEW.ramz_stamped_at IS DISTINCT FROM OLD.ramz_stamped_at
  ) THEN
    RAISE EXCEPTION 'Ramz approval signature and stamp cannot be changed after signing.';
  END IF;
  IF OLD.verification_code IS NOT NULL AND NEW.verification_code IS DISTINCT FROM OLD.verification_code THEN
    RAISE EXCEPTION 'Contract verification code cannot be changed once generated.';
  END IF;
  RETURN NEW;
END;
$$;

CREATE FUNCTION public.admin_manage_contract(
  p_id bigint, p_revision bigint, p_signing_id bigint, p_signing_status text,
  p_delete boolean, p_details jsonb DEFAULT NULL
)
RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  old_contract public.contracts%ROWTYPE;
  signing public.contract_signing%ROWTYPE;
  details public.contracts%ROWTYPE;
  has_invoices boolean;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.users
    WHERE auth_user_id = auth.uid() AND lower(btrim(role)) = 'admin') THEN
    RAISE EXCEPTION 'إدارة العقود متاحة للأدمن فقط.' USING ERRCODE = '42501';
  END IF;

  SELECT * INTO signing FROM public.contract_signing WHERE contract_id = p_id ORDER BY id LIMIT 1 FOR UPDATE;
  SELECT * INTO old_contract FROM public.contracts WHERE id = p_id FOR UPDATE;
  IF NOT FOUND OR old_contract.record_revision IS DISTINCT FROM p_revision
    OR signing.id IS DISTINCT FROM p_signing_id OR signing.status IS DISTINCT FROM p_signing_status
    OR EXISTS (SELECT 1 FROM public.contract_signing WHERE contract_id = p_id AND id IS DISTINCT FROM signing.id) THEN
    RAISE EXCEPTION 'تغيّر العقد أو سجل التوقيع. يرجى تحديث الصفحة.';
  END IF;

  SELECT EXISTS (SELECT 1 FROM public.customer_invoices WHERE contract_id = p_id) INTO has_invoices;

  IF p_delete IS NOT TRUE THEN
    IF jsonb_typeof(p_details) IS DISTINCT FROM 'object' THEN RAISE EXCEPTION 'بيانات العقد مطلوبة.'; END IF;
    details := jsonb_populate_record(NULL::public.contracts, p_details);
    details.contract_number := nullif(btrim(details.contract_number), '');
    details.contract_name := nullif(btrim(details.contract_name), '');
    IF details.contract_number IS NULL OR details.contract_name IS NULL OR details.client_id IS NULL
       OR details.branch_id IS NULL OR details.status IS NULL
       OR NOT (details.status IN ('Active', 'Expired', 'Suspended', 'Completed')
         OR (details.status = 'Finalized' AND old_contract.status = 'Finalized'))
       OR details.start_date > details.end_date THEN
      RAISE EXCEPTION 'يرجى التحقق من رقم العقد والعميل والفرع والحالة والتواريخ.';
    END IF;
    IF has_invoices AND (details.client_id IS DISTINCT FROM old_contract.client_id
      OR details.branch_id IS DISTINCT FROM old_contract.branch_id) THEN
      RAISE EXCEPTION 'العقد مرتبط بفواتير، لذلك لا يمكن تغيير العميل أو الفرع قبل معالجة الارتباط.';
    END IF;
    IF ROW(details.contract_number, details.contract_name, details.client_id, details.branch_id,
      details.start_date, details.end_date, details.contract_value, details.description, details.status)
      IS NOT DISTINCT FROM ROW(old_contract.contract_number, old_contract.contract_name, old_contract.client_id,
      old_contract.branch_id, old_contract.start_date, old_contract.end_date, old_contract.contract_value,
      old_contract.description, old_contract.status) THEN RETURN 'unchanged'; END IF;
  ELSIF has_invoices THEN
    RAISE EXCEPTION 'العقد مرتبط بفواتير. راجع ارتباط الفواتير قبل الحذف.';
  END IF;

  PERFORM set_config('ramzlims.admin_contract_id', p_id::text, true);
  DELETE FROM public.contract_signing WHERE contract_id = p_id;
  PERFORM set_config('ramzlims.admin_contract_id', '', true);

  IF p_delete IS TRUE THEN
    DELETE FROM public.contracts WHERE id = p_id;
    DELETE FROM public.ramz_notifications WHERE target_id = p_id AND link = '/contracts'
      AND kind IN ('contracts', 'contract_signing', 'contract_status');
    RETURN 'deleted';
  END IF;

  PERFORM set_config('ramzlims.admin_contract_id', p_id::text, true);
  UPDATE public.contracts SET contract_number = details.contract_number, contract_name = details.contract_name,
    client_id = details.client_id, branch_id = details.branch_id, start_date = details.start_date,
    end_date = details.end_date, contract_value = details.contract_value,
    status = CASE WHEN details.status = 'Finalized' THEN 'Active' ELSE details.status END,
    description = details.description
  WHERE id = p_id;
  PERFORM set_config('ramzlims.admin_contract_id', '', true);

  IF signing.id IS NOT NULL OR old_contract.status = 'Finalized' THEN RETURN 'needs_signing'; END IF;
  RETURN 'saved';
END;
$$;

REVOKE ALL ON FUNCTION public.admin_manage_contract(bigint,bigint,bigint,text,boolean,jsonb)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.admin_manage_contract(bigint,bigint,bigint,text,boolean,jsonb)
  TO authenticated;

COMMIT;
