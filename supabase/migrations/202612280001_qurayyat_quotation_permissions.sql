BEGIN;

CREATE OR REPLACE FUNCTION public.branch_manager_edit_quotation(
  p_quotation_id bigint, p_expected_version integer, p_header jsonb, p_items jsonb
)
RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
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
      approval_company_stamp = NULL, draft_version = q.draft_version + 1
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
      OR item.unit_price IS NULL OR item.unit_price < 0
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
$$;

COMMIT;
