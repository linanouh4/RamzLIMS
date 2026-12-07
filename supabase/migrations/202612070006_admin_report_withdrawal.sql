BEGIN;

ALTER TABLE report_vault.issues
  ALTER COLUMN full_pdf DROP NOT NULL,
  ALTER COLUMN results_pdf DROP NOT NULL,
  ADD COLUMN withdrawn_at timestamptz,
  ADD COLUMN withdrawn_by uuid,
  ADD COLUMN withdrawal_reason text,
  ADD CONSTRAINT report_issue_withdrawal_state CHECK (
    (withdrawn_at IS NULL AND withdrawn_by IS NULL AND withdrawal_reason IS NULL
      AND full_pdf IS NOT NULL AND results_pdf IS NOT NULL)
    OR (withdrawn_at IS NOT NULL AND withdrawn_by IS NOT NULL AND withdrawal_reason IS NOT NULL
      AND full_pdf IS NULL AND results_pdf IS NULL)
  );

CREATE OR REPLACE FUNCTION public.report_issue_latest(p_sample bigint)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = ''
AS $$
BEGIN
  IF NOT report_vault.allowed(p_sample) THEN RAISE EXCEPTION 'Access denied'; END IF;
  RETURN (
    SELECT jsonb_build_object('token', token, 'revision', revision, 'report_no', report_no,
      'withdrawn_at', withdrawn_at, 'withdrawal_reason', withdrawal_reason)
    FROM report_vault.issues WHERE sample_id = p_sample ORDER BY revision DESC LIMIT 1
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.report_issue_verify(p_token uuid, p_pdf boolean DEFAULT false)
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path = ''
AS $$
  SELECT jsonb_build_object(
    'report_no', i.report_no, 'revision', i.revision, 'issued_at', i.issued_at,
    'withdrawn', i.withdrawn_at IS NOT NULL,
    'current', i.token = latest.token AND i.withdrawn_at IS NULL,
    'latest', CASE WHEN latest.withdrawn_at IS NULL THEN latest.token END,
    'pdf', CASE WHEN p_pdf AND latest.token = i.token AND i.withdrawn_at IS NULL
      THEN replace(encode(i.results_pdf, 'base64'), chr(10), '') END
  )
  FROM report_vault.issues i
  CROSS JOIN LATERAL (
    SELECT n.token, n.withdrawn_at FROM report_vault.issues n
    WHERE n.sample_id = i.sample_id ORDER BY n.revision DESC LIMIT 1
  ) latest
  WHERE i.token = p_token;
$$;

CREATE FUNCTION public.admin_withdraw_report_issue(p_sample bigint, p_token uuid, p_reason text)
RETURNS timestamptz LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  latest uuid;
  withdrawn timestamptz;
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM public.users WHERE auth_user_id = auth.uid() AND lower(btrim(role)) = 'admin'
  ) THEN
    RAISE EXCEPTION 'سحب التقرير الصادر متاح للأدمن فقط.' USING ERRCODE = '42501';
  END IF;
  IF coalesce(length(btrim(p_reason)), 0) NOT BETWEEN 1 AND 500 THEN
    RAISE EXCEPTION 'سبب السحب مطلوب وبحد أقصى 500 حرف.';
  END IF;

  PERFORM pg_advisory_xact_lock(p_sample);
  SELECT token INTO latest FROM report_vault.issues WHERE sample_id = p_sample ORDER BY revision DESC LIMIT 1;
  IF latest IS NULL OR latest IS DISTINCT FROM p_token THEN
    RAISE EXCEPTION 'تغيّر الإصدار الحالي. يرجى تحديث الصفحة.';
  END IF;

  UPDATE report_vault.issues
  SET withdrawn_at = clock_timestamp(), withdrawn_by = auth.uid(), withdrawal_reason = btrim(p_reason),
      full_pdf = NULL, results_pdf = NULL
  WHERE token = p_token AND withdrawn_at IS NULL
  RETURNING withdrawn_at INTO withdrawn;
  IF NOT FOUND THEN RAISE EXCEPTION 'سُحب هذا الإصدار مسبقًا.'; END IF;
  RETURN withdrawn;
END;
$$;

REVOKE ALL ON FUNCTION public.admin_withdraw_report_issue(bigint,uuid,text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.admin_withdraw_report_issue(bigint,uuid,text) TO authenticated;
NOTIFY pgrst, 'reload schema';

COMMIT;
