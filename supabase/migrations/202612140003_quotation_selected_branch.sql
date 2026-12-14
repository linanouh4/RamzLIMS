BEGIN;

CREATE OR REPLACE FUNCTION public.assign_quotation_number()
RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = ''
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

  IF NEW.branch_id IS NOT NULL AND EXISTS (
    SELECT 1 FROM public.users u
    WHERE u.id = 1 AND u.id = NEW.created_by AND u.auth_user_id = auth.uid()
      AND lower(trim(u.role)) = 'admin'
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

CREATE OR REPLACE FUNCTION public.create_quotation_draft(p_header jsonb, p_items jsonb)
RETURNS bigint
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = ''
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

  IF h.branch_id IS NOT NULL AND NOT (v_employee_id = 1 AND v_role = 'admin') THEN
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
    city, region, status, created_by, branch_id
  ) VALUES (
    trim(h.quote_no), coalesce(h.quote_date, current_date),
    h.client_id, h.project_id, trim(h.customer_name),
    h.contact_person, h.email, h.mobile, trim(h.subject), h.project_name,
    h.city, h.region, 'Draft', v_employee_id, h.branch_id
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
       OR item.unit_price IS NULL OR item.unit_price < 0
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

COMMIT;
