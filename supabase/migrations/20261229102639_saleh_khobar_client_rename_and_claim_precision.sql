-- Preserve existing claim permissions, accept 4 decimal places per item, and round each monetary line to cents for totals.
CREATE OR REPLACE FUNCTION public.save_financial_claim(p_claim jsonb, p_items jsonb)
 RETURNS financial_claims
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  actor public.users%ROWTYPE := public.branch_advance_actor();
  header record;
  line record;
  saved public.financial_claims%ROWTYPE;
  name_of_client text;
  name_of_project text := '';
  normalized_items jsonb := '[]'::jsonb;
  subtotal_amount numeric := 0;
BEGIN
  IF jsonb_typeof(p_claim) IS DISTINCT FROM 'object'
    OR jsonb_typeof(p_items) IS DISTINCT FROM 'array' THEN
    RAISE EXCEPTION 'بيانات المطالبة وبنودها مطلوبة.';
  END IF;
  IF jsonb_array_length(p_items) NOT BETWEEN 1 AND 100 THEN
    RAISE EXCEPTION 'أضيفي من بند واحد إلى 100 بند.';
  END IF;

  SELECT * INTO header FROM jsonb_to_record(p_claim) AS fields(
    id bigint, revision integer, branch_id bigint, client_id bigint, project_id bigint,
    claim_number text, issue_date date, attention text, subject text, payment_days integer,
    terms text, bank_details text, total_in_words text, vat_rate numeric, vat_included boolean
  );
  IF NOT public.can_access_financial_claim(header.branch_id, true) THEN
    RAISE EXCEPTION 'لا تملك صلاحية حفظ المطالبة لهذا الفرع.' USING ERRCODE = '42501';
  END IF;

  IF NOT coalesce(header.vat_rate BETWEEN 0 AND 100
    AND header.vat_rate = round(header.vat_rate, 2)
    AND header.payment_days BETWEEN 1 AND 365
    AND isfinite(header.issue_date)
    AND length(btrim(header.claim_number)) BETWEEN 1 AND 70
    AND length(btrim(header.subject)) BETWEEN 1 AND 300, false) THEN
    RAISE EXCEPTION 'راجعي رقم المطالبة وتاريخها والموضوع والضريبة ومهلة السداد.';
  END IF;

  SELECT c.client_name INTO name_of_client FROM public.clients c
  WHERE c.id = header.client_id AND c.branch_id = header.branch_id FOR SHARE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'اختاري عميلاً مسجلاً في الفرع المحدد.';
  END IF;
  IF header.project_id IS NOT NULL THEN
    SELECT p.project_name INTO name_of_project FROM public.projects p
    WHERE p.id = header.project_id AND p.client_id = header.client_id AND p.branch_id = header.branch_id FOR SHARE;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'اختاري مشروعًا تابعًا للعميل والفرع المحددين.';
    END IF;
  END IF;

  FOR line IN SELECT * FROM jsonb_to_recordset(p_items) AS fields(
    description text, permit_number text, district text, test_date date,
    report_number text, points integer, amount numeric
  ) LOOP
    IF NOT coalesce(char_length(btrim(line.description)) BETWEEN 1 AND 500
      AND line.amount BETWEEN 0 AND 999999999.99 AND line.amount = round(line.amount, 4), false)
      OR coalesce(line.points < 0 OR line.points > 9999999, false)
      OR coalesce(NOT isfinite(line.test_date), false)
      OR greatest(length(line.permit_number), length(line.district), length(line.report_number)) > 150 THEN
      RAISE EXCEPTION 'راجعي وصف كل بند وتاريخه وعدد النقاط والسعر.';
    END IF;
    subtotal_amount := subtotal_amount + round(line.amount, 2);
    normalized_items := normalized_items || to_jsonb(line);
  END LOOP;
  IF subtotal_amount <= 0 THEN
    RAISE EXCEPTION 'إجمالي المطالبة يجب أن يكون أكبر من صفر.';
  END IF;

  IF header.id IS NULL THEN
    INSERT INTO public.financial_claims (
      branch_id, client_id, project_id, claim_number, issue_date, client_name, project_name,
      attention, subject, payment_days, terms, bank_details, total_in_words, items,
      subtotal, vat_rate, vat_included, created_by, updated_by
    ) VALUES (
      header.branch_id, header.client_id, header.project_id, btrim(header.claim_number), header.issue_date,
      name_of_client, coalesce(name_of_project, ''), coalesce(btrim(header.attention), ''), btrim(header.subject),
      header.payment_days, coalesce(btrim(header.terms), ''), coalesce(btrim(header.bank_details), ''),
      coalesce(btrim(header.total_in_words), ''), normalized_items, subtotal_amount, header.vat_rate, coalesce(header.vat_included, false), actor.id, actor.id
    ) RETURNING * INTO saved;
  ELSE
    UPDATE public.financial_claims c SET
      branch_id = header.branch_id, client_id = header.client_id, project_id = header.project_id,
      claim_number = btrim(header.claim_number), issue_date = header.issue_date,
      client_name = name_of_client, project_name = coalesce(name_of_project, ''),
      attention = coalesce(btrim(header.attention), ''), subject = btrim(header.subject),
      payment_days = header.payment_days, terms = coalesce(btrim(header.terms), ''),
      bank_details = coalesce(btrim(header.bank_details), ''), total_in_words = coalesce(btrim(header.total_in_words), ''),
      items = normalized_items, subtotal = subtotal_amount, vat_rate = header.vat_rate,
      vat_included = coalesce(header.vat_included, c.vat_included),
      revision = c.revision + 1, updated_at = now(), updated_by = actor.id
    WHERE c.id = header.id AND c.revision = header.revision
      AND public.can_access_financial_claim(c.branch_id, true)
    RETURNING * INTO saved;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'تعذّر تعديل المطالبة. أعيدي فتح آخر نسخة متاحة لكِ من القائمة.';
    END IF;
  END IF;

  RETURN saved;
EXCEPTION WHEN unique_violation THEN
  RAISE EXCEPTION 'رقم المطالبة مستخدم في هذا الفرع.' USING ERRCODE = '23505';
END;
$function$;
CREATE OR REPLACE FUNCTION public.calculate_financial_claim_vat()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
DECLARE
  entered_total numeric;
BEGIN
  IF NEW.vat_included THEN
    SELECT sum(round((item.value ->> 'amount')::numeric, 2)) INTO entered_total
    FROM jsonb_array_elements(NEW.items) AS item;
    NEW.total := entered_total;
    NEW.subtotal := round(entered_total * 100 / (100 + NEW.vat_rate), 2);
    NEW.vat_amount := NEW.total - NEW.subtotal;
  ELSE
    NEW.vat_amount := round(NEW.subtotal * NEW.vat_rate / 100, 2);
    NEW.total := NEW.subtotal + NEW.vat_amount;
  END IF;
  RETURN NEW;
END;
$function$;
-- Name-only edit for the individually authorized technical manager.
CREATE OR REPLACE FUNCTION public.saleh_rename_khobar_client(
  p_client_id bigint, p_expected_name text, p_new_name text
)
RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER
SET search_path TO ''
AS $fn$
DECLARE v_name text := btrim(p_new_name);
BEGIN
  IF NOT public.saleh_has_khobar_access() THEN
    RAISE EXCEPTION 'لا تملك صلاحية تعديل أسماء عملاء الخبر.' USING ERRCODE = '42501';
  END IF;
  IF p_expected_name IS NULL OR v_name IS NULL OR char_length(v_name) NOT BETWEEN 1 AND 300 THEN
    RAISE EXCEPTION 'أدخل اسم عميل صحيحاً.';
  END IF;
  UPDATE public.clients SET client_name = v_name
  WHERE id = p_client_id AND branch_id = 3 AND client_name = p_expected_name;
  RETURN FOUND;
EXCEPTION WHEN unique_violation THEN
  RAISE EXCEPTION 'اسم العميل موجود مسبقاً.' USING ERRCODE = '23505';
END;
$fn$;
REVOKE ALL ON FUNCTION public.saleh_rename_khobar_client(bigint,text,text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.saleh_rename_khobar_client(bigint,text,text) TO authenticated;
NOTIFY pgrst, 'reload schema';
