BEGIN;

-- Move the sample code into the technical review's protected fields.
-- Preserve the rest of the installed request approval trigger.
DO $migration$
DECLARE
  definition text := pg_get_functiondef('public.qf70102_guard_request()'::regprocedure);
  old_fields text[] := ARRAY[
    'NEW.sample_quantity_or_weight, NEW.sample_code,',
    'OLD.sample_quantity_or_weight, OLD.sample_code,',
    'technical_changed := ROW(NEW.technical_review_status,',
    'IS DISTINCT FROM ROW(OLD.technical_review_status,'
  ];
  new_fields text[] := ARRAY[
    'NEW.sample_quantity_or_weight,',
    'OLD.sample_quantity_or_weight,',
    'technical_changed := ROW(NEW.sample_code, NEW.technical_review_status,',
    'IS DISTINCT FROM ROW(OLD.sample_code, OLD.technical_review_status,'
  ];
BEGIN
  FOR i IN 1..array_length(old_fields, 1) LOOP
    IF (length(definition) - length(replace(definition, old_fields[i], ''))) <> length(old_fields[i]) THEN
      RAISE EXCEPTION 'تعذّر مطابقة حقول الطلب أو المراجعة الفنية في دالة الحماية الحالية.';
    END IF;
    definition := replace(definition, old_fields[i], new_fields[i]);
  END LOOP;
  EXECUTE definition;
END;
$migration$;

CREATE FUNCTION public.qf70102_guard_sample_code()
RETURNS trigger LANGUAGE plpgsql SET search_path = ''
AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW.sample_code IS NOT NULL THEN
      RAISE EXCEPTION 'يُسجّل كود العينة خلال المراجعة الفنية.' USING ERRCODE = '42501';
    END IF;
  ELSIF NEW.sample_code IS DISTINCT FROM OLD.sample_code AND NOT EXISTS (
    SELECT 1 FROM public.users u
    WHERE u.auth_user_id = (SELECT auth.uid()) AND lower(btrim(u.role)) = 'technical_manager'
  ) THEN
    RAISE EXCEPTION 'تعبئة كود العينة مخصصة للمدير الفني.' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.qf70102_guard_sample_code() FROM PUBLIC, anon, authenticated;

CREATE TRIGGER qf70102_guard_sample_code
  BEFORE INSERT OR UPDATE OF sample_code ON public.external_test_requests
  FOR EACH ROW EXECUTE FUNCTION public.qf70102_guard_sample_code();

-- Keep existing codes when the general admin editor saves other request fields.
DO $migration$
DECLARE
  definition text := pg_get_functiondef('public.admin_manage_external_test_request(bigint,timestamptz,boolean,jsonb)'::regprocedure);
  anchor text := $anchor$p_changes || jsonb_build_object('approval_token', gen_random_uuid())$anchor$;
BEGIN
  IF (length(definition) - length(replace(definition, anchor, ''))) <> length(anchor) THEN
    RAISE EXCEPTION 'تعذّر مطابقة دالة تعديل طلب الفحص الحالية.';
  END IF;
  EXECUTE replace(definition, anchor,
    $fields$p_changes || jsonb_build_object('approval_token', gen_random_uuid(), 'sample_code', request.sample_code)$fields$);
END;
$migration$;

COMMIT;
