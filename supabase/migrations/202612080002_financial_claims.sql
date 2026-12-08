BEGIN;

CREATE TABLE public.financial_claims (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  branch_id bigint NOT NULL REFERENCES public.branches(id),
  client_id bigint NOT NULL REFERENCES public.clients(id),
  project_id bigint REFERENCES public.projects(id),
  claim_number text NOT NULL CHECK (char_length(btrim(claim_number)) BETWEEN 1 AND 70),
  issue_date date NOT NULL,
  client_name text NOT NULL,
  project_name text NOT NULL DEFAULT '',
  attention text NOT NULL DEFAULT '' CHECK (char_length(attention) <= 200),
  subject text NOT NULL CHECK (char_length(btrim(subject)) BETWEEN 1 AND 300),
  payment_days integer NOT NULL CHECK (payment_days BETWEEN 1 AND 365),
  terms text NOT NULL DEFAULT '' CHECK (char_length(terms) <= 2000),
  bank_details text NOT NULL DEFAULT '' CHECK (char_length(bank_details) <= 600),
  total_in_words text NOT NULL DEFAULT '' CHECK (char_length(total_in_words) <= 300),
  items jsonb NOT NULL CHECK (jsonb_typeof(items) = 'array'),
  subtotal numeric(15,2) NOT NULL CHECK (subtotal > 0),
  vat_rate numeric(5,2) NOT NULL CHECK (vat_rate BETWEEN 0 AND 100),
  vat_amount numeric(15,2) GENERATED ALWAYS AS (round(subtotal * vat_rate / 100, 2)) STORED,
  total numeric(15,2) GENERATED ALWAYS AS (subtotal + round(subtotal * vat_rate / 100, 2)) STORED,
  created_by bigint NOT NULL REFERENCES public.users(id),
  updated_by bigint NOT NULL REFERENCES public.users(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  revision integer NOT NULL DEFAULT 1
);
CREATE UNIQUE INDEX financial_claim_number_per_branch
  ON public.financial_claims (branch_id, lower(claim_number));
CREATE INDEX financial_claims_order ON public.financial_claims (issue_date DESC, id DESC);
CREATE INDEX financial_claims_branch_order ON public.financial_claims (branch_id, issue_date DESC, id DESC);

ALTER TABLE public.financial_claims ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.financial_claims FROM PUBLIC, anon, authenticated;
GRANT SELECT ON TABLE public.financial_claims TO authenticated;

CREATE POLICY financial_claims_read ON public.financial_claims
  FOR SELECT TO authenticated USING (public.can_read_branch_advance(branch_id));

CREATE FUNCTION public.save_financial_claim(p_claim jsonb, p_items jsonb)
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
  IF NOT coalesce(actor.role = 'accountant' OR (actor.id = 1 AND actor.role = 'admin'), false) THEN
    RAISE EXCEPTION 'حفظ المطالبة متاح للمحاسب وحساب الإدارة الرئيسي.' USING ERRCODE = '42501';
  END IF;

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
    terms text, bank_details text, total_in_words text, vat_rate numeric
  );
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
      subtotal, vat_rate, created_by, updated_by
    ) VALUES (
      header.branch_id, header.client_id, header.project_id, btrim(header.claim_number), header.issue_date,
      name_of_client, coalesce(name_of_project, ''), coalesce(btrim(header.attention), ''), btrim(header.subject),
      header.payment_days, coalesce(btrim(header.terms), ''), coalesce(btrim(header.bank_details), ''),
      coalesce(btrim(header.total_in_words), ''), normalized_items, subtotal_amount, header.vat_rate, actor.id, actor.id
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
      revision = c.revision + 1, updated_at = now(), updated_by = actor.id
    WHERE c.id = header.id AND c.revision = header.revision
    RETURNING * INTO saved;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'تغيّرت المطالبة منذ فتحها. أعيدي فتحها من القائمة.';
    END IF;
  END IF;

  RETURN saved;
EXCEPTION WHEN unique_violation THEN
  RAISE EXCEPTION 'رقم المطالبة مستخدم في هذا الفرع.' USING ERRCODE = '23505';
END;
$$;

REVOKE ALL ON FUNCTION public.save_financial_claim(jsonb,jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.save_financial_claim(jsonb,jsonb) TO authenticated;

COMMIT;
