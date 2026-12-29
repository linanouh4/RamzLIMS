-- RamzLIMS: employee 4, additional limited branch-3 access.
-- Existing branch selection helpers and claims permissions are unchanged.
BEGIN;

-- Stop if any inspected function has changed since the diagnostic.
DO $check$
BEGIN

  IF md5(replace(pg_get_functiondef('public.create_quotation_draft(jsonb,jsonb)'::regprocedure), chr(13), ''))
     NOT IN ('95eba6cc80facabb0584abe92d2d38fd', '1ddaa6483065bf2d4249da388fbda060') THEN
    RAISE EXCEPTION 'Unexpected definition: create_quotation_draft';
  END IF;

  IF md5(replace(pg_get_functiondef('public.assign_quotation_number()'::regprocedure), chr(13), ''))
     NOT IN ('d9e243dc9daedfb1d9edb647af007345', 'da61625d661e6c8846d4a3df4547faae') THEN
    RAISE EXCEPTION 'Unexpected definition: assign_quotation_number';
  END IF;

  IF md5(replace(pg_get_functiondef('public.branch_manager_edit_quotation(bigint,integer,jsonb,jsonb)'::regprocedure), chr(13), ''))
     NOT IN ('81ccb8e5f903ad7ca863016bbf4a32fa', 'c99fda720a7d98d5c67f753cd38f63fe') THEN
    RAISE EXCEPTION 'Unexpected definition: branch_manager_edit_quotation';
  END IF;

  IF md5(replace(pg_get_functiondef('public.update_quotation_draft(bigint,integer,jsonb,jsonb)'::regprocedure), chr(13), ''))
     NOT IN ('82bbf9bc58ed4ee2b6c91d63e2984388', '0acf9480dc594402519ba38eff5d86d1') THEN
    RAISE EXCEPTION 'Unexpected definition: update_quotation_draft';
  END IF;

  IF md5(replace(pg_get_functiondef('public.approve_quotation(bigint,integer,text)'::regprocedure), chr(13), ''))
     NOT IN ('05ba899a7016e477ffb2037086fbbe82', 'ed7d64e6e2c85a7b20eb00cca4c82c85') THEN
    RAISE EXCEPTION 'Unexpected definition: approve_quotation';
  END IF;

  IF md5(replace(pg_get_functiondef('public.qf70102_guard_request()'::regprocedure), chr(13), ''))
     NOT IN ('9b1768dd10d93ae854f7ab4b8b4bcc46', 'fcaf568d3b582337a590d3c99fbb8d52') THEN
    RAISE EXCEPTION 'Unexpected definition: qf70102_guard_request';
  END IF;

END;
$check$;

CREATE OR REPLACE FUNCTION public.saleh_has_khobar_access()
RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path TO ''
AS $fn$
  SELECT count(*) = 1 AND coalesce(bool_and(
    u.id = 4 AND u.branch_id = 1 AND lower(btrim(u.role)) = 'technical_manager'
  ), false)
  FROM public.users u
  WHERE u.auth_user_id = (SELECT auth.uid());
$fn$;

-- Project access is granted only for the project records needed for external
-- test requests, not every project in Khobar.
CREATE OR REPLACE FUNCTION public.saleh_can_read_khobar_external_project(p_project bigint)
RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path TO ''
AS $fn$
  SELECT public.saleh_has_khobar_access() AND EXISTS (
    SELECT 1 FROM public.projects p
    WHERE p.id = p_project AND p.branch_id = 3
      AND EXISTS (SELECT 1 FROM public.external_test_requests r WHERE r.project_id = p.id)
  );
$fn$;

REVOKE ALL ON FUNCTION public.saleh_has_khobar_access() FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.saleh_can_read_khobar_external_project(bigint) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.saleh_has_khobar_access() TO authenticated;
GRANT EXECUTE ON FUNCTION public.saleh_can_read_khobar_external_project(bigint) TO authenticated;

ALTER POLICY manager_own_branch ON public.clients
USING (
  NOT (SELECT public.is_branch_scoped_manager())
  OR branch_id IN (SELECT public.current_staff_allowed_branches())
  OR (branch_id = 3 AND (SELECT public.saleh_has_khobar_access()))
);

ALTER POLICY manager_own_branch ON public.projects
USING (
  NOT (SELECT public.is_branch_scoped_manager())
  OR branch_id IN (SELECT public.current_staff_allowed_branches())
  OR (branch_id = 3 AND public.saleh_can_read_khobar_external_project(id))
);

ALTER POLICY manager_own_branch ON public.quotations
USING (
  NOT (SELECT public.is_quotation_branch_manager())
  OR (branch_id = 3 AND (SELECT public.saleh_has_khobar_access()))
  OR CASE
    WHEN branch_id IS NOT NULL THEN branch_id IN (SELECT public.current_staff_allowed_branches())
    ELSE (
      (project_id IS NOT NULL OR client_id IS NOT NULL)
      AND (project_id IS NULL OR EXISTS (
        SELECT 1 FROM public.projects p WHERE p.id = quotations.project_id
          AND p.branch_id IN (SELECT public.current_staff_allowed_branches())))
      AND (client_id IS NULL OR EXISTS (
        SELECT 1 FROM public.clients c WHERE c.id = quotations.client_id
          AND c.branch_id IN (SELECT public.current_staff_allowed_branches())))
    )
  END
);

-- No added ability to insert/edit client or project records in Khobar.
DROP POLICY IF EXISTS saleh_client_insert_own_branch ON public.clients;
CREATE POLICY saleh_client_insert_own_branch ON public.clients
AS RESTRICTIVE FOR INSERT TO authenticated
WITH CHECK (NOT (SELECT public.saleh_has_khobar_access()) OR branch_id = 1);

DROP POLICY IF EXISTS saleh_client_update_own_branch ON public.clients;
CREATE POLICY saleh_client_update_own_branch ON public.clients
AS RESTRICTIVE FOR UPDATE TO authenticated
USING (NOT (SELECT public.saleh_has_khobar_access()) OR branch_id = 1)
WITH CHECK (NOT (SELECT public.saleh_has_khobar_access()) OR branch_id = 1);

DROP POLICY IF EXISTS saleh_project_insert_own_branch ON public.projects;
CREATE POLICY saleh_project_insert_own_branch ON public.projects
AS RESTRICTIVE FOR INSERT TO authenticated
WITH CHECK (NOT (SELECT public.saleh_has_khobar_access()) OR branch_id = 1);

DROP POLICY IF EXISTS saleh_project_update_own_branch ON public.projects;
CREATE POLICY saleh_project_update_own_branch ON public.projects
AS RESTRICTIVE FOR UPDATE TO authenticated
USING (NOT (SELECT public.saleh_has_khobar_access()) OR branch_id = 1)
WITH CHECK (NOT (SELECT public.saleh_has_khobar_access()) OR branch_id = 1);

-- Saleh can read external requests in 1 and 3, but may write only in 1.
DROP POLICY IF EXISTS saleh_external_request_read_scope ON public.external_test_requests;
CREATE POLICY saleh_external_request_read_scope ON public.external_test_requests
AS RESTRICTIVE FOR SELECT TO authenticated
USING (
  NOT (SELECT public.saleh_has_khobar_access()) OR EXISTS (
    SELECT 1 FROM public.projects p
    WHERE p.id = external_test_requests.project_id AND p.branch_id IN (1, 3)
  )
);
DROP POLICY IF EXISTS saleh_external_request_insert_scope ON public.external_test_requests;
CREATE POLICY saleh_external_request_insert_scope ON public.external_test_requests
AS RESTRICTIVE FOR INSERT TO authenticated
WITH CHECK (
  NOT (SELECT public.saleh_has_khobar_access()) OR EXISTS (
    SELECT 1 FROM public.projects p
    WHERE p.id = external_test_requests.project_id AND p.branch_id = 1
  )
);
DROP POLICY IF EXISTS saleh_external_request_update_scope ON public.external_test_requests;
CREATE POLICY saleh_external_request_update_scope ON public.external_test_requests
AS RESTRICTIVE FOR UPDATE TO authenticated
USING (
  NOT (SELECT public.saleh_has_khobar_access()) OR EXISTS (
    SELECT 1 FROM public.projects p
    WHERE p.id = external_test_requests.project_id AND p.branch_id = 1
  )
)
WITH CHECK (
  NOT (SELECT public.saleh_has_khobar_access()) OR EXISTS (
    SELECT 1 FROM public.projects p
    WHERE p.id = external_test_requests.project_id AND p.branch_id = 1
  )
);


CREATE OR REPLACE FUNCTION public.create_quotation_draft(p_header jsonb, p_items jsonb)
 RETURNS bigint
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  v_employee_id bigint;
  v_role text;
  v_employee_branch bigint;
  v_quote_id bigint;
  h record;
  item record;
BEGIN
  SELECT u.id, lower(trim(u.role)), u.branch_id
  INTO v_employee_id, v_role, v_employee_branch
  FROM public.users u
  WHERE u.auth_user_id = auth.uid()
    AND (
      lower(trim(u.role)) IN ('accountant', 'technical_manager')
      OR (lower(trim(u.role)) = 'branch_manager' AND u.branch_id IS NOT NULL)
      OR (u.id = 1 AND lower(trim(u.role)) = 'admin')
    );

  IF v_employee_id IS NULL THEN
    RAISE EXCEPTION 'ليس لديك صلاحية إنشاء عرض سعر.';
  END IF;

  IF jsonb_typeof(p_header) IS DISTINCT FROM 'object' THEN
    RAISE EXCEPTION 'بيانات العرض مطلوبة.';
  END IF;

  SELECT * INTO h
  FROM jsonb_to_record(p_header) AS header(
    quote_no text, quote_date date, client_id bigint, project_id bigint,
    customer_name text, contact_person text, email text, mobile text,
    subject text, project_name text, city text, region text, branch_id bigint
  );

  IF public.saleh_has_khobar_access() THEN
    h.branch_id := coalesce(h.branch_id, v_employee_branch);
    IF h.branch_id NOT IN (1, 3)
       OR (h.client_id IS NOT NULL AND NOT EXISTS (
         SELECT 1 FROM public.clients c WHERE c.id = h.client_id AND c.branch_id = h.branch_id))
       OR (h.project_id IS NOT NULL AND NOT EXISTS (
         SELECT 1 FROM public.projects p WHERE p.id = h.project_id AND p.branch_id = h.branch_id)) THEN
      RAISE EXCEPTION 'اختاري عميلاً ومشروعًا من فرع العرض المحدد: القريات أو الخبر.' USING ERRCODE = '42501';
    END IF;
  END IF;

  IF h.branch_id IS NOT NULL AND NOT (v_employee_id = 1 AND v_role = 'admin')
    AND NOT public.saleh_has_khobar_access() THEN
    RAISE EXCEPTION 'اختيار فرع العرض متاح لحساب الإدارة الرئيسي.' USING ERRCODE = '42501';
  END IF;

  IF v_role = 'branch_manager' AND (
    (h.client_id IS NOT NULL AND NOT EXISTS (
      SELECT 1 FROM public.clients c WHERE c.id = h.client_id AND c.branch_id = v_employee_branch
    ))
    OR (h.project_id IS NOT NULL AND NOT EXISTS (
      SELECT 1 FROM public.projects p WHERE p.id = h.project_id AND p.branch_id = v_employee_branch
    ))
  ) THEN
    RAISE EXCEPTION 'لا تملك صلاحية الوصول لهذا العرض أو المشروع أو العميل.';
  END IF;

  IF nullif(trim(h.quote_no), '') IS NULL
     OR nullif(trim(h.customer_name), '') IS NULL
     OR nullif(trim(h.subject), '') IS NULL THEN
    RAISE EXCEPTION 'يرجى إدخال رقم العرض واسم العميل وموضوع العرض.';
  END IF;

  IF jsonb_typeof(p_items) IS DISTINCT FROM 'array' THEN
    RAISE EXCEPTION 'أرسلي بنود العرض على شكل قائمة.';
  END IF;

  INSERT INTO public.quotations (
    quote_no, quote_date, client_id, project_id, customer_name,
    contact_person, email, mobile, subject, project_name,
    city, region, status, created_by, branch_id, vat_mode, customer_responsibilities, quotation_conditions
  ) VALUES (
    trim(h.quote_no), coalesce(h.quote_date, current_date),
    h.client_id, h.project_id, trim(h.customer_name),
    h.contact_person, h.email, h.mobile, trim(h.subject), h.project_name,
    h.city, h.region, 'Draft', v_employee_id, h.branch_id, p_header->>'vat_mode',
           p_header->>'customer_responsibilities',
           p_header->>'quotation_conditions'
  )
  RETURNING id INTO v_quote_id;

  FOR item IN
    SELECT entry.position AS line_no, fields.*
    FROM jsonb_array_elements(p_items) WITH ORDINALITY AS entry(value, position)
    CROSS JOIN LATERAL jsonb_to_record(entry.value) AS fields(
      test_name text, unit text, quantity numeric, unit_price numeric,
      method_or_notes text, saac_scope_status text
    )
  LOOP
    IF nullif(trim(item.test_name), '') IS NULL
       OR nullif(trim(item.unit), '') IS NULL
       OR item.quantity IS NULL OR item.quantity <= 0
       OR item.unit_price IS NULL OR item.unit_price < 0 OR item.unit_price <> round(item.unit_price, 3)
       OR item.quantity::text IN ('NaN', 'Infinity', '-Infinity')
       OR item.unit_price::text IN ('NaN', 'Infinity', '-Infinity') THEN
      RAISE EXCEPTION 'يرجى مراجعة البند رقم %: اسم الفحص والوحدة والكمية والسعر.', item.line_no;
    END IF;

    INSERT INTO public.quotation_items (
      quotation_id, line_no, test_name, unit, quantity, unit_price, method_or_notes, saac_scope_status
    ) VALUES (
      v_quote_id, item.line_no, trim(item.test_name), trim(item.unit),
      item.quantity, item.unit_price, item.method_or_notes, item.saac_scope_status
    );
  END LOOP;
  RETURN v_quote_id;
END;
$function$;

CREATE OR REPLACE FUNCTION public.assign_quotation_number()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  project_branch bigint;
  client_branch bigint;
  creator_branch bigint;
  next_number bigint;
  issue_year integer;
BEGIN
  IF TG_OP = 'UPDATE' THEN
    NEW.quote_no := OLD.quote_no;
    NEW.branch_id := OLD.branch_id;
    RETURN NEW;
  END IF;

  SELECT p.branch_id INTO project_branch
  FROM public.projects AS p WHERE p.id = NEW.project_id;

  SELECT c.branch_id INTO client_branch
  FROM public.clients AS c WHERE c.id = NEW.client_id;

  SELECT u.branch_id INTO creator_branch
  FROM public.users AS u WHERE u.id = NEW.created_by;

  IF project_branch IS NOT NULL AND client_branch IS NOT NULL
     AND project_branch <> client_branch THEN
    RAISE EXCEPTION 'المشروع والعميل مرتبطان بفرعين مختلفين.';
  END IF;

  IF NEW.branch_id IS NOT NULL AND (
    EXISTS (
      SELECT 1 FROM public.users u
      WHERE u.id = 1 AND u.id = NEW.created_by AND u.auth_user_id = auth.uid()
        AND lower(trim(u.role)) = 'admin'
    ) OR (NEW.created_by = 4 AND NEW.branch_id IN (1, 3)
      AND public.saleh_has_khobar_access())
  ) THEN
    IF (project_branch IS NOT NULL AND project_branch <> NEW.branch_id)
       OR (client_branch IS NOT NULL AND client_branch <> NEW.branch_id) THEN
      RAISE EXCEPTION 'فرع العرض المحدد لا يطابق فرع العميل أو المشروع.';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM public.branches b WHERE b.id = NEW.branch_id) THEN
      RAISE EXCEPTION 'فرع العرض المحدد غير موجود.';
    END IF;
  ELSE
    NEW.branch_id := coalesce(project_branch, client_branch, creator_branch);
  END IF;

  IF NEW.branch_id IS NULL THEN
    RAISE EXCEPTION 'تعذّر تحديد فرع العرض. اربطيه بعميل أو مشروع تابع لفرع.';
  END IF;

  INSERT INTO public.quotation_branch_counters AS counters (branch_id, last_number)
  VALUES (NEW.branch_id, 1)
  ON CONFLICT (branch_id) DO UPDATE
  SET last_number = counters.last_number + 1
  RETURNING last_number INTO next_number;

  issue_year := extract(year FROM statement_timestamp() AT TIME ZONE 'Asia/Riyadh')::integer;
  NEW.quote_no := next_number::text || '/' || issue_year::text;
  RETURN NEW;
END;
$function$;

CREATE OR REPLACE FUNCTION public.branch_manager_edit_quotation(p_quotation_id bigint, p_expected_version integer, p_header jsonb, p_items jsonb)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  v_branch bigint := COALESCE(
    public.branch_manager_edit_branch(),
    CASE WHEN EXISTS (
      SELECT 1 FROM public.users u
      WHERE u.auth_user_id = auth.uid()
        AND lower(btrim(u.role)) = 'technical_manager'
        AND u.branch_id = 1
    ) THEN 1::bigint END
  );
  v_version integer;
  h record;
  item record;
BEGIN
  IF public.saleh_has_khobar_access() THEN
    SELECT q.branch_id INTO v_branch
    FROM public.quotations q
    WHERE q.id = p_quotation_id AND q.branch_id IN (1, 3);
  END IF;

  IF v_branch IS NULL THEN
    RAISE EXCEPTION 'لا تملك صلاحية تعديل عروض الفروع.' USING ERRCODE = '42501';
  END IF;
  IF jsonb_typeof(p_header) IS DISTINCT FROM 'object'
    OR jsonb_typeof(p_items) IS DISTINCT FROM 'array' THEN
    RAISE EXCEPTION 'يرجى مراجعة بيانات العرض وبنوده.';
  END IF;
  IF jsonb_array_length(p_items) = 0 THEN
    RAISE EXCEPTION 'أضف بندًا واحدًا على الأقل.';
  END IF;

  SELECT * INTO h FROM jsonb_to_record(p_header) AS fields(
    quote_date date, customer_name text, contact_person text, email text, mobile text,
    subject text, project_name text, city text, region text
  );
  IF nullif(btrim(h.customer_name), '') IS NULL OR nullif(btrim(h.subject), '') IS NULL
    OR h.quote_date IS NULL THEN
    RAISE EXCEPTION 'يرجى إدخال تاريخ العرض واسم العميل وموضوع العرض.';
  END IF;

  UPDATE public.quotations q
  SET quote_date = h.quote_date, customer_name = btrim(h.customer_name),
      contact_person = h.contact_person, email = h.email, mobile = h.mobile,
      subject = btrim(h.subject), project_name = h.project_name, city = h.city, region = h.region,
      status = 'Draft', approved_by = NULL, approved_at = NULL, approval_signature = NULL,
      approval_company_stamp = NULL, vat_mode = CASE WHEN p_header ? 'vat_mode'
          THEN p_header->>'vat_mode' ELSE q.vat_mode END,
         customer_responsibilities =
          CASE WHEN p_header ? 'customer_responsibilities'
          THEN p_header->>'customer_responsibilities'
          ELSE q.customer_responsibilities END,
         quotation_conditions =
          CASE WHEN p_header ? 'quotation_conditions'
          THEN p_header->>'quotation_conditions'
          ELSE q.quotation_conditions END,
         draft_version = q.draft_version + 1
  WHERE q.id = p_quotation_id AND q.branch_id = v_branch
    AND q.draft_version = p_expected_version AND q.status IN ('Draft', 'Approved')
  RETURNING q.draft_version INTO v_version;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'العرض غير متاح للتعديل أو تغيّر. أعد تحميله من القائمة.';
  END IF;

  DELETE FROM public.quotation_items WHERE quotation_id = p_quotation_id;
  FOR item IN
    SELECT entry.position AS line_no, fields.*
    FROM jsonb_array_elements(p_items) WITH ORDINALITY AS entry(value, position)
    CROSS JOIN LATERAL jsonb_to_record(entry.value) AS fields(
      test_name text, unit text, quantity numeric, unit_price numeric,
      method_or_notes text, saac_scope_status text
    )
  LOOP
    IF nullif(btrim(item.test_name), '') IS NULL OR nullif(btrim(item.unit), '') IS NULL
      OR item.quantity IS NULL OR item.quantity <= 0
      OR item.unit_price IS NULL OR item.unit_price < 0 OR item.unit_price <> round(item.unit_price, 3)
      OR item.quantity::text IN ('NaN', 'Infinity', '-Infinity')
      OR item.unit_price::text IN ('NaN', 'Infinity', '-Infinity') THEN
      RAISE EXCEPTION 'يرجى مراجعة اسم الفحص والوحدة والكمية والسعر في البند رقم %.', item.line_no;
    END IF;
    INSERT INTO public.quotation_items (
      quotation_id, line_no, test_name, unit, quantity, unit_price, method_or_notes, saac_scope_status
    ) VALUES (
      p_quotation_id, item.line_no, btrim(item.test_name), btrim(item.unit), item.quantity, item.unit_price,
      item.method_or_notes, item.saac_scope_status
    );
  END LOOP;
  RETURN v_version;
END;
$function$;

CREATE OR REPLACE FUNCTION public.update_quotation_draft(p_quotation_id bigint, p_expected_version integer, p_header jsonb, p_items jsonb)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_quote public.quotations%rowtype;
  h record;
  item record;
  v_new_version integer;
begin
  if not exists (
    select 1
    from public.users u
    where u.auth_user_id = auth.uid()
      and (
        lower(trim(u.role)) in ('accountant', 'technical_manager') OR (lower(trim(u.role))='branch_manager' AND u.branch_id IS NOT NULL)
        or (u.id = 1 and lower(trim(u.role)) = 'admin')
      )
  ) then
    raise exception 'ليس لديك صلاحية تعديل عرض السعر.';
  end if;

  select * into v_quote
  from public.quotations
  where id = p_quotation_id
  for update;

  if not found then
    raise exception 'عرض السعر غير موجود.';
  end if;

  if v_quote.status is distinct from 'Draft'
     or v_quote.approved_by is not null
     or v_quote.approved_at is not null then
    raise exception 'يمكن تعديل العرض أثناء وجوده في حالة مسودة فقط.';
  end if;

  if v_quote.draft_version is distinct from p_expected_version then
    raise exception 'تم تعديل العرض منذ فتحه. يرجى تحديث الصفحة للاطلاع على آخر نسخة.';
  end if;

  if jsonb_typeof(p_header) is distinct from 'object'
     or jsonb_typeof(p_items) is distinct from 'array' then
    raise exception 'بيانات العرض وقائمة البنود مطلوبة.';
  end if;

  select * into h
  from jsonb_to_record(p_header) as header(
    quote_no text, quote_date date, client_id bigint, project_id bigint,
    customer_name text, contact_person text, email text, mobile text,
    subject text, project_name text, city text, region text
  );

  IF public.saleh_has_khobar_access() AND (
    v_quote.branch_id IS NULL OR v_quote.branch_id NOT IN (1, 3)
    OR (h.client_id IS NOT NULL AND NOT EXISTS (
      SELECT 1 FROM public.clients c WHERE c.id = h.client_id AND c.branch_id = v_quote.branch_id))
    OR (h.project_id IS NOT NULL AND NOT EXISTS (
      SELECT 1 FROM public.projects p WHERE p.id = h.project_id AND p.branch_id = v_quote.branch_id))
  ) THEN
    RAISE EXCEPTION 'يمكن تعديل عروض القريات والخبر فقط وبنفس الفرع.' USING ERRCODE = '42501';
  END IF;

  IF EXISTS (SELECT FROM public.users u WHERE u.auth_user_id=auth.uid() AND lower(trim(u.role))='branch_manager'
    AND ((h.client_id IS NOT NULL AND NOT EXISTS (SELECT FROM public.clients c WHERE c.id=h.client_id AND c.branch_id=u.branch_id))
      OR (h.project_id IS NOT NULL AND NOT EXISTS (SELECT FROM public.projects p WHERE p.id=h.project_id AND p.branch_id=u.branch_id)) OR v_quote.created_by IS DISTINCT FROM u.id)) THEN
    RAISE EXCEPTION 'لا تملك صلاحية الوصول لهذا العرض أو المشروع أو العميل.';
  END IF;
  if nullif(trim(h.quote_no), '') is null
     or nullif(trim(h.customer_name), '') is null
     or nullif(trim(h.subject), '') is null then
    raise exception 'رقم العرض واسم العميل والموضوع مطلوبة.';
  end if;

  update public.quotations
  set quote_no = trim(h.quote_no),
      quote_date = coalesce(h.quote_date, v_quote.quote_date),
      client_id = h.client_id,
      project_id = h.project_id,
      customer_name = trim(h.customer_name),
      contact_person = h.contact_person,
      email = h.email,
      mobile = h.mobile,
      subject = trim(h.subject),
      project_name = h.project_name,
      city = h.city,
      region = h.region,
      vat_mode = CASE WHEN p_header ? 'vat_mode'
          THEN p_header->>'vat_mode' ELSE vat_mode END,
         customer_responsibilities =
          CASE WHEN p_header ? 'customer_responsibilities'
          THEN p_header->>'customer_responsibilities'
          ELSE customer_responsibilities END,
         quotation_conditions =
          CASE WHEN p_header ? 'quotation_conditions'
          THEN p_header->>'quotation_conditions'
          ELSE quotation_conditions END,
         draft_version = draft_version + 1
  where id = p_quotation_id
  returning draft_version into v_new_version;

  -- ترسل واجهة التعديل قائمة البنود كاملة بالترتيب الظاهر للموظف.
  delete from public.quotation_items
  where quotation_id = p_quotation_id;

  for item in
    select entry.position as line_no, fields.*
    from jsonb_array_elements(p_items) with ordinality as entry(value, position)
    cross join lateral jsonb_to_record(entry.value) as fields(
      test_name text, unit text, quantity numeric, unit_price numeric,
      method_or_notes text, saac_scope_status text
    )
  loop
    if nullif(trim(item.test_name), '') is null
       or nullif(trim(item.unit), '') is null
       or item.quantity is null or item.quantity <= 0
       or item.unit_price is null or item.unit_price < 0 OR item.unit_price <> round(item.unit_price, 3)
       or item.quantity::text in ('NaN', 'Infinity', '-Infinity')
       or item.unit_price::text in ('NaN', 'Infinity', '-Infinity') then
      raise exception 'يرجى مراجعة اسم الفحص والوحدة والكمية والسعر في البند رقم %.', item.line_no;
    end if;

    insert into public.quotation_items (
      quotation_id, line_no, test_name, unit, quantity, unit_price,
      method_or_notes, saac_scope_status
    ) values (
      p_quotation_id, item.line_no, trim(item.test_name), trim(item.unit),
      item.quantity, item.unit_price, item.method_or_notes, item.saac_scope_status
    );
  end loop;

  return v_new_version;
end;
$function$;

CREATE OR REPLACE FUNCTION public.approve_quotation(p_quotation_id bigint, p_expected_version integer, p_company_stamp text)
 RETURNS timestamp with time zone
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_approver_id bigint;
  v_signature text;
  v_quote public.quotations%rowtype;
  v_stamp text := trim(p_company_stamp);
  v_approved_at timestamptz;
begin
  select u.id, u.signature
    into v_approver_id, v_signature
  from public.users u
  where u.auth_user_id = auth.uid()
    
    and (
      (u.id = 1 and lower(trim(u.role)) = 'admin')
      or (u.id = 4 and lower(trim(u.role)) = 'technical_manager' and u.branch_id = 1)
    );

  if v_approver_id is null then
    raise exception 'اعتماد عرض السعر متاح للمخوّلين بالتوقيع.';
  end if;

  select * into v_quote
  from public.quotations
  where id = p_quotation_id
  for update;

  if not found then
    raise exception 'عرض السعر غير موجود.';
  end if;

  
    if public.saleh_has_khobar_access() AND v_quote.branch_id IS DISTINCT FROM 1 then
      raise exception 'اعتماد عروض الخبر ليس ضمن الصلاحية الإضافية.' using errcode = '42501';
    end if;

    if not public.ramz_can_approve_company_document(v_quote.branch_id) then
      raise exception 'لا تملك صلاحية اعتماد عرض سعر هذا الفرع.'
        using errcode = '42501';
    end if;

    if v_quote.draft_version is distinct from p_expected_version then
    raise exception 'تغيّرت المسودة. يرجى تحديث الصفحة وراجعي آخر نسخة قبل الاعتماد.';
  end if;

  -- إعادة الطلب بعد نجاحه تعيد وقت الاعتماد المسجل.
  if v_quote.status = 'Approved'
     and v_quote.approved_by = v_approver_id
     and v_quote.approved_at is not null then
    return v_quote.approved_at;
  end if;

  if v_quote.status is distinct from 'Draft'
     or v_quote.approved_by is not null
     or v_quote.approved_at is not null then
    raise exception 'حالة عرض السعر لا تسمح باعتماده.';
  end if;

  if nullif(trim(v_signature), '') is null then
    raise exception 'يجب إضافة التوقيع إلى حساب الموظف قبل اعتماد العرض.';
  end if;

  if v_stamp is null
     or v_stamp !~ '^data:image/(png|jpeg|webp);base64,[A-Za-z0-9+/]'
     or length(v_stamp) > 6990540 then
    raise exception 'يرجى اختيار صورة ختم بصيغة PNG أو JPG أو WebP بحجم أقصاه 5 MB.';
  end if;

  if not exists (
    select 1 from public.quotation_items
    where quotation_id = p_quotation_id
  ) then
    raise exception 'أضيفي بندًا واحدًا على الأقل قبل اعتماد عرض السعر.';
  end if;

  update public.quotations
  set status = 'Approved',
      approved_by = v_approver_id,
      approved_at = clock_timestamp(),
      approval_signature = v_signature,
      approval_company_stamp = v_stamp
  where id = p_quotation_id
  returning approved_at into v_approved_at;

  return v_approved_at;
end;
$function$;

CREATE OR REPLACE FUNCTION public.qf70102_guard_request()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
DECLARE
  actor public.users%ROWTYPE;
  technical_changed boolean;
  manager_changed boolean;
  customer_changed boolean;
  customer_rpc boolean;
BEGIN
  SELECT u.* INTO actor FROM public.users u WHERE u.auth_user_id = auth.uid();
  customer_rpc := current_user = 'postgres'
    AND COALESCE(current_setting('ramzlims.qf70102_customer_approval', true), '') = 'on';


  -- Saleh's additional access to Khobar requests is read-only.
  IF actor.id = 4 AND actor.branch_id = 1
     AND lower(btrim(actor.role)) = 'technical_manager'
     AND NOT customer_rpc
     AND NOT EXISTS (
       SELECT 1 FROM public.projects p
       WHERE p.id = NEW.project_id AND p.branch_id = 1
     ) THEN
    RAISE EXCEPTION 'عرض طلبات الخبر للقراءة فقط.' USING ERRCODE = '42501';
  END IF;

  -- Keep the original admin reset and allow the branch-1 manager to use
  -- the existing guarded editing RPC for branch-1 requests only.
  IF TG_OP = 'UPDATE' AND current_user = 'postgres'
     AND current_setting('ramzlims.qf70102_admin_reset', true) = 'on'
     AND (lower(btrim(actor.role)) = 'admin' OR (
       lower(btrim(actor.role)) = 'technical_manager' AND actor.branch_id = 1
       AND EXISTS (SELECT 1 FROM public.projects p WHERE p.id = OLD.project_id AND p.branch_id = 1)
       AND NEW.project_id IS NOT DISTINCT FROM OLD.project_id
       AND NEW.client_id IS NOT DISTINCT FROM OLD.client_id
       AND NEW.id IS NOT DISTINCT FROM OLD.id
     )) THEN
    NEW.updated_at := clock_timestamp();
    RETURN NEW;
  END IF;

  IF TG_OP = 'INSERT' THEN
    IF NEW.technical_review_status IS DISTINCT FROM 'Pending'
       OR NEW.lab_manager_approval_status IS DISTINCT FROM 'Pending'
       OR NEW.customer_approval_status IS DISTINCT FROM 'Pending'
       OR NEW.reviewed_by IS NOT NULL OR NEW.reviewed_at IS NOT NULL
       OR NEW.technical_reviewed_by_name IS NOT NULL
       OR NEW.technical_manager_signature IS NOT NULL OR NEW.technical_manager_stamp IS NOT NULL
       OR NEW.lab_manager_approved_by IS NOT NULL OR NEW.lab_manager_approved_at IS NOT NULL
       OR NEW.lab_manager_approved_by_name IS NOT NULL OR NEW.lab_manager_signature IS NOT NULL
       OR NEW.customer_approved_by IS NOT NULL OR NEW.customer_approved_at IS NOT NULL
       OR NEW.customer_signed_at IS NOT NULL OR NEW.customer_signature IS NOT NULL
       OR NEW.customer_approval_method IS NOT NULL OR NEW.customer_approval_evidence IS NOT NULL
       OR NEW.execution_decision IS NOT NULL OR NEW.technical_review_decision IS NOT NULL THEN
      RAISE EXCEPTION 'يجب إنشاء الطلب دون موافقات أو توقيعات مسبقة.';
    END IF;
    NEW.status := 'Draft';
    NEW.created_at := now();
  ELSE
    IF ROW(NEW.id, NEW.project_id, NEW.client_id, NEW.approval_token, NEW.request_no, NEW.created_at)
       IS DISTINCT FROM ROW(OLD.id, OLD.project_id, OLD.client_id, OLD.approval_token, OLD.request_no, OLD.created_at) THEN
      RAISE EXCEPTION 'لا يمكن تغيير هوية الطلب أو ارتباطه أو رابط الموافقة.';
    END IF;
    IF OLD.lab_manager_approval_status = 'Approved' THEN
      RAISE EXCEPTION 'الطلب معتمد للتنفيذ ولا يمكن تعديله.';
    END IF;
    IF OLD.customer_approval_status = 'Approved' AND
       ROW(NEW.customer_name, NEW.project_name, NEW.order_no, NEW.request_date, NEW.contact_person,
           NEW.telephone, NEW.sample_kind, NEW.quantity, NEW.requested_test, NEW.test_method,
           NEW.payment_method, NEW.sample_type, NEW.sample_quantity_or_weight,
           NEW.sample_receiving_date, NEW.results_delivery_date, NEW.results_delivery_method)
       IS DISTINCT FROM
       ROW(OLD.customer_name, OLD.project_name, OLD.order_no, OLD.request_date, OLD.contact_person,
           OLD.telephone, OLD.sample_kind, OLD.quantity, OLD.requested_test, OLD.test_method,
           OLD.payment_method, OLD.sample_type, OLD.sample_quantity_or_weight,
           OLD.sample_receiving_date, OLD.results_delivery_date, OLD.results_delivery_method) THEN
      RAISE EXCEPTION 'لا يمكن تغيير بيانات الطلب بعد موافقة العميل.';
    END IF;

    technical_changed := ROW(NEW.sample_code, NEW.technical_review_status, NEW.reviewed_by, NEW.reviewed_at,
      NEW.technical_reviewed_by_name, NEW.technical_manager_signature,
      NEW.saac_scope_status, NEW.sample_status, NEW.rejection_reason, NEW.customer_requirements_clear,
      NEW.method_suitable_and_current, NEW.laboratory_sampling_required, NEW.conformity_statement_requested,
      NEW.customer_method_unsuitable, NEW.technical_review_decision, NEW.technical_review_notes)
      IS DISTINCT FROM ROW(OLD.sample_code, OLD.technical_review_status, OLD.reviewed_by, OLD.reviewed_at,
      OLD.technical_reviewed_by_name, OLD.technical_manager_signature,
      OLD.saac_scope_status, OLD.sample_status, OLD.rejection_reason, OLD.customer_requirements_clear,
      OLD.method_suitable_and_current, OLD.laboratory_sampling_required, OLD.conformity_statement_requested,
      OLD.customer_method_unsuitable, OLD.technical_review_decision, OLD.technical_review_notes);
    manager_changed := ROW(NEW.lab_manager_approval_status, NEW.lab_manager_approved_by,
      NEW.lab_manager_approved_at, NEW.lab_manager_approved_by_name, NEW.lab_manager_signature, NEW.execution_decision)
      IS DISTINCT FROM ROW(OLD.lab_manager_approval_status, OLD.lab_manager_approved_by,
      OLD.lab_manager_approved_at, OLD.lab_manager_approved_by_name, OLD.lab_manager_signature, OLD.execution_decision);
    customer_changed := ROW(NEW.customer_approval_status, NEW.customer_approved_by, NEW.customer_approved_at,
      NEW.customer_signature, NEW.customer_signed_at, NEW.customer_ip, NEW.customer_approval_method, NEW.customer_approval_evidence)
      IS DISTINCT FROM ROW(OLD.customer_approval_status, OLD.customer_approved_by, OLD.customer_approved_at,
      OLD.customer_signature, OLD.customer_signed_at, OLD.customer_ip, OLD.customer_approval_method, OLD.customer_approval_evidence);

    IF NEW.technical_manager_stamp IS DISTINCT FROM OLD.technical_manager_stamp AND
       (actor.id IS DISTINCT FROM 1 OR lower(trim(actor.role)) IS DISTINCT FROM 'admin' OR customer_rpc) THEN
      RAISE EXCEPTION 'رفع ختم الشركة مخصص لحساب مديرة المختبر.';
    END IF;

    IF technical_changed THEN
      IF lower(trim(actor.role)) IS DISTINCT FROM 'technical_manager' OR customer_rpc THEN
        RAISE EXCEPTION 'المراجعة الفنية مخصصة للمدير الفني.';
      END IF;
      IF OLD.technical_review_status = 'Approved' THEN
        RAISE EXCEPTION 'المراجعة الفنية موقعة مسبقًا.';
      END IF;
      IF NEW.technical_review_decision IS NULL OR NEW.technical_review_decision NOT IN ('قبول', 'قبول بشرط', 'رفض')
         OR NEW.saac_scope_status IS NULL OR NEW.saac_scope_status NOT IN ('ضمن النطاق الساري', 'خارج النطاق الساري')
         OR NEW.sample_status IS NULL OR NEW.sample_status NOT IN ('مقبولة', 'مقبولة بتحفظ', 'مرفوضة')
         OR NEW.customer_requirements_clear IS NULL OR NEW.method_suitable_and_current IS NULL
         OR NEW.laboratory_sampling_required IS NULL OR NEW.conformity_statement_requested IS NULL
         OR NEW.customer_method_unsuitable IS NULL THEN
        RAISE EXCEPTION 'يرجى استكمال حقول المراجعة الفنية.';
      END IF;
      IF NEW.sample_status IN ('مقبولة بتحفظ','مرفوضة') AND NULLIF(trim(NEW.rejection_reason),'') IS NULL THEN
        RAISE EXCEPTION 'يلزم وصف الخلل أو التحفظ.';
      END IF;
      IF (NEW.technical_review_decision <> 'قبول' OR NEW.customer_method_unsuitable
          OR NOT NEW.customer_requirements_clear OR NOT NEW.method_suitable_and_current)
         AND NULLIF(trim(NEW.technical_review_notes),'') IS NULL THEN
        RAISE EXCEPTION 'يلزم توثيق الشروط والفروق أو أسباب القرار.';
      END IF;
      IF NEW.sample_status = 'مرفوضة' AND NEW.technical_review_decision <> 'رفض' THEN
        RAISE EXCEPTION 'العينة المرفوضة تحتاج قرارًا فنيًا بالرفض.';
      END IF;
      IF NULLIF(trim(actor.signature),'') IS NULL THEN RAISE EXCEPTION 'يلزم توقيع محفوظ للمدير الفني.'; END IF;
      NEW.technical_review_status := CASE WHEN NEW.technical_review_decision = 'رفض' THEN 'Rejected' ELSE 'Approved' END;
      NEW.reviewed_by := actor.id;
      NEW.reviewed_at := now();
      NEW.technical_reviewed_by_name := COALESCE(NULLIF(actor.full_name,''), actor.username);
      NEW.technical_manager_signature := actor.signature;
      NEW.technical_manager_stamp := OLD.technical_manager_stamp;
    END IF;

    IF customer_changed THEN
      IF OLD.customer_approval_status = 'Approved' THEN RAISE EXCEPTION 'موافقة العميل مسجلة مسبقًا.'; END IF;
      IF customer_rpc THEN
        IF NEW.customer_approval_method IS DISTINCT FROM 'توقيع'
           OR NULLIF(trim(NEW.customer_signature),'') IS NULL THEN
          RAISE EXCEPTION 'يلزم توقيع العميل.';
        END IF;
        NEW.customer_signed_at := now();
      ELSE
        IF lower(trim(actor.role)) IS NULL OR lower(trim(actor.role)) NOT IN ('admin','technical_manager','branch_manager','reception') THEN
          RAISE EXCEPTION 'ليس لديك صلاحية توثيق موافقة العميل.';
        END IF;
        IF NEW.customer_approval_method IS NULL OR NEW.customer_approval_method NOT IN ('واتساب/بريد موثق','أمر شراء')
           OR NULLIF(trim(NEW.customer_approval_evidence),'') IS NULL
           OR NEW.customer_signature IS NOT NULL OR NEW.customer_signed_at IS NOT NULL THEN
          RAISE EXCEPTION 'يلزم مرجع رسالة الموافقة أو أمر الشراء. توقيع العميل يسجل من رابط الموافقة.';
        END IF;
      END IF;
      IF NULLIF(trim(NEW.customer_approved_by),'') IS NULL THEN RAISE EXCEPTION 'يلزم اسم ممثل العميل.'; END IF;
      NEW.customer_approval_status := 'Approved';
      NEW.customer_approved_at := now();
      NEW.customer_ip := OLD.customer_ip;
    END IF;

    IF manager_changed THEN
      IF actor.id IS DISTINCT FROM 1 OR lower(trim(actor.role)) IS DISTINCT FROM 'admin' OR customer_rpc THEN
        RAISE EXCEPTION 'قرار التنفيذ مخصص لحساب مديرة المختبر لينا نوح.';
      END IF;
      IF NEW.execution_decision IS NULL OR NEW.execution_decision NOT IN ('مقبول للتنفيذ','مرفوض','معلق حتى استكمال بيانات') THEN
        RAISE EXCEPTION 'يرجى اختيار قرار التنفيذ.';
      END IF;
      IF NEW.execution_decision = 'مقبول للتنفيذ' AND
         (NEW.technical_review_status IS DISTINCT FROM 'Approved' OR NEW.customer_approval_status IS DISTINCT FROM 'Approved') THEN
        RAISE EXCEPTION 'يلزم قبول المراجعة الفنية وموافقة العميل قبل قبول التنفيذ.';
      END IF;
      IF NULLIF(trim(actor.signature),'') IS NULL THEN RAISE EXCEPTION 'يلزم توقيع محفوظ لمديرة المختبر.'; END IF;
      NEW.lab_manager_approval_status := CASE NEW.execution_decision WHEN 'مقبول للتنفيذ' THEN 'Approved' WHEN 'مرفوض' THEN 'Rejected' ELSE 'Pending' END;
      NEW.lab_manager_approved_by := actor.id;
      NEW.lab_manager_approved_at := now();
      NEW.lab_manager_approved_by_name := COALESCE(NULLIF(actor.full_name,''),actor.username);
      NEW.lab_manager_signature := actor.signature;
    END IF;
    NEW.status := CASE
      WHEN NEW.lab_manager_approval_status = 'Rejected' OR NEW.technical_review_status = 'Rejected' THEN 'Rejected'
      WHEN NEW.lab_manager_approval_status = 'Approved' THEN 'Approved'
      WHEN NEW.customer_approval_status = 'Approved' THEN 'Customer Approved'
      WHEN NEW.technical_review_status = 'Approved' OR NEW.execution_decision IS NOT NULL THEN 'Pending'
      ELSE 'Draft' END;
  END IF;
  NEW.updated_at := now();
  RETURN NEW;
END;
$function$;

NOTIFY pgrst, 'reload schema';

COMMIT;
