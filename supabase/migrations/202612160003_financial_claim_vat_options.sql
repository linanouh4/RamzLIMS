BEGIN;

-- Existing entered prices are before VAT. Preserve their totals and column names.
ALTER TABLE public.financial_claims
  ADD COLUMN IF NOT EXISTS vat_included boolean NOT NULL DEFAULT false,
  ALTER COLUMN vat_amount DROP EXPRESSION IF EXISTS,
  ALTER COLUMN total DROP EXPRESSION IF EXISTS;

CREATE OR REPLACE FUNCTION public.calculate_financial_claim_vat()
RETURNS trigger
LANGUAGE plpgsql SET search_path = ''
AS $$
DECLARE
  entered_total numeric;
BEGIN
  IF NEW.vat_included THEN
    SELECT sum((item.value ->> 'amount')::numeric) INTO entered_total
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
$$;

DROP TRIGGER IF EXISTS calculate_financial_claim_vat ON public.financial_claims;
CREATE TRIGGER calculate_financial_claim_vat
  BEFORE INSERT OR UPDATE OF items, subtotal, vat_rate, vat_included, vat_amount, total ON public.financial_claims
  FOR EACH ROW EXECUTE FUNCTION public.calculate_financial_claim_vat();
REVOKE ALL ON FUNCTION public.calculate_financial_claim_vat() FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.save_financial_claim(p_claim jsonb, p_items jsonb)
RETURNS public.financial_claims
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = ''
AS $$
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
      AND line.amount BETWEEN 0 AND 999999999.99 AND line.amount = round(line.amount, 2), false)
      OR coalesce(line.points < 0 OR line.points > 9999999, false)
      OR coalesce(NOT isfinite(line.test_date), false)
      OR greatest(length(line.permit_number), length(line.district), length(line.report_number)) > 150 THEN
      RAISE EXCEPTION 'راجعي وصف كل بند وتاريخه وعدد النقاط والسعر.';
    END IF;
    subtotal_amount := subtotal_amount + line.amount;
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
$$;

REVOKE ALL ON FUNCTION public.save_financial_claim(jsonb,jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.save_financial_claim(jsonb,jsonb) TO authenticated;

NOTIFY pgrst, 'reload schema';
COMMIT;
