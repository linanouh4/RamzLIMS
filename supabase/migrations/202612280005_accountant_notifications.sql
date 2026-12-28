BEGIN;

DO $$
BEGIN
  IF EXISTS (
    SELECT 1
    FROM pg_catalog.pg_constraint c
    JOIN pg_catalog.pg_attribute a
      ON a.attrelid = c.conrelid
      AND a.attnum = ANY(c.conkey)
    WHERE c.conrelid = 'public.ramz_notifications'::regclass
      AND c.contype = 'c'
      AND a.attname = 'kind'
  ) THEN
    RAISE EXCEPTION 'Review notification kind constraints before migration.';
  END IF;
END;
$$;

CREATE OR REPLACE FUNCTION public.ramz_notify_branch(
  p_branch bigint,
  p_kind text,
  p_target bigint,
  p_link text,
  p_roles text[],
  p_company_roles text[],
  p_direct_staff bigint,
  p_include_admin boolean
)
RETURNS void
LANGUAGE sql
SECURITY DEFINER
SET search_path TO ''
AS $function$

  WITH eligible AS (
    SELECT
      u.id,
      u.auth_user_id,
      u.branch_id,
      lower(btrim(u.role)) AS role
    FROM public.users AS u
    WHERE u.auth_user_id IS NOT NULL
  ), notices AS (
    INSERT INTO public.ramz_notifications
      (recipient_id, staff_id, recipient_role,
       home_branch_id, branch_id, kind, target_id, link)
    SELECT
      u.auth_user_id,
      u.id,
      u.role,
      u.branch_id,
      p_branch,
      p_kind,
      p_target,
      CASE
        WHEN p_kind = 'task_assigned'
          AND u.id = p_direct_staff
          AND u.role = 'technician'
        THEN '/technician'

        WHEN u.role = 'accountant'
          AND p_kind IN (
            'external_test_requests',
            'external_request_status'
          )
        THEN replace(
          p_link,
          '/projects/',
          '/external-test-requests/'
        )

        WHEN u.role = 'accountant'
          AND p_kind IN (
            'tests',
            'samples',
            'sample_tests',
            'test_results',
            'concrete_tests',
            'concrete_test_results',
            'field_density_tests',
            'field_density_results',
            'electrical_density_sheets',
            'task_assigned',
            'task_completed'
          )
        THEN '/projects'

        ELSE p_link
      END

    FROM eligible AS u
    JOIN public.branches AS b
      ON b.id = p_branch

    WHERE p_target IS NOT NULL
      AND (
        p_include_admin
          AND u.id = 1
          AND u.role = 'admin'

        OR u.role = ANY(p_company_roles)

        OR (
          u.role = 'accountant'
          AND p_kind IN (
            'clients',
            'projects',
            'tests',
            'samples',
            'sample_tests',
            'test_results',
            'external_test_requests',
            'external_request_status',
            'reports',
            'report_approvals',
            'concrete_tests',
            'concrete_test_results',
            'field_density_tests',
            'field_density_results',
            'electrical_density_sheets',
            'task_assigned',
            'task_completed'
          )
        )

        OR (
          u.id = p_direct_staff
          AND u.role = 'technician'
        )

        OR (
          u.role = ANY(p_roles)
          AND (
            u.branch_id = p_branch
            OR (
              u.id = 8
              AND u.role = 'quality_manager'
              AND u.branch_id = 1
              AND p_branch = 4
            )
          )
        )
      )

    ON CONFLICT DO NOTHING
    RETURNING id, recipient_id
  )

  INSERT INTO public.ramz_push_deliveries
    (notification_id, device_id)
  SELECT n.id, d.id
  FROM notices AS n
  JOIN public.ramz_push_devices AS d
    ON d.recipient_id = n.recipient_id;

$function$;


CREATE OR REPLACE FUNCTION
  public.ramz_capture_accountant_finance_notice()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $function$

DECLARE
  v_branch bigint;
  v_target bigint;
  v_kind text;
  v_link text;

BEGIN

  CASE TG_TABLE_NAME

    WHEN 'branch_bank_expenses' THEN

      v_branch := NEW.branch_id;

      v_target :=
        pg_catalog.hashtextextended(NEW.id::text, 0)
        & 9223372036854775807::bigint;

      v_kind := 'branch_bank_expenses';
      v_link := '/finance';

    WHEN 'qurayyat_employee_cash_entries' THEN

      v_branch := 1;

      v_target :=
        pg_catalog.hashtextextended(NEW.entry_key::text, 0)
        & 9223372036854775807::bigint;

      v_kind := 'qurayyat_custody';
      v_link := '/finance';

    WHEN 'external_test_direct_payments' THEN

      v_branch := NEW.branch_id;
      v_target := NEW.id;
      v_kind := 'external_test_direct_payments';

      v_link :=
        '/external-test-requests/' || NEW.project_id;

    ELSE
      RETURN NEW;

  END CASE;

  PERFORM public.ramz_notify_branch(
    v_branch,
    v_kind,
    v_target,
    v_link,
    ARRAY[]::text[],
    ARRAY['accountant']::text[],
    NULL::bigint,
    false
  );

  RETURN NEW;

END;

$function$;


REVOKE ALL ON FUNCTION
  public.ramz_capture_accountant_finance_notice()
FROM PUBLIC, anon, authenticated;


DROP TRIGGER IF EXISTS ramz_accountant_bank_notice
ON public.branch_bank_expenses;

CREATE TRIGGER ramz_accountant_bank_notice
AFTER INSERT ON public.branch_bank_expenses
FOR EACH ROW
EXECUTE FUNCTION
  public.ramz_capture_accountant_finance_notice();


DROP TRIGGER IF EXISTS ramz_accountant_custody_notice
ON public.qurayyat_employee_cash_entries;

CREATE TRIGGER ramz_accountant_custody_notice
AFTER INSERT ON public.qurayyat_employee_cash_entries
FOR EACH ROW
EXECUTE FUNCTION
  public.ramz_capture_accountant_finance_notice();


DROP TRIGGER IF EXISTS ramz_accountant_collection_notice
ON public.external_test_direct_payments;

CREATE TRIGGER ramz_accountant_collection_notice
AFTER INSERT ON public.external_test_direct_payments
FOR EACH ROW
EXECUTE FUNCTION
  public.ramz_capture_accountant_finance_notice();

COMMIT;