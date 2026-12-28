BEGIN;

CREATE FUNCTION public.accountant_contract_signing_details(
  p_contract_ids bigint[],
  p_for_print boolean DEFAULT false
)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path TO ''
AS $function$

DECLARE
  result jsonb;

BEGIN

  IF NOT EXISTS (
    SELECT 1
    FROM public.users u
    WHERE u.auth_user_id = (SELECT auth.uid())
      AND lower(btrim(u.role)) = 'accountant'
  ) THEN
    RAISE EXCEPTION 'Access denied'
      USING ERRCODE = '42501';
  END IF;

  IF p_contract_ids IS NULL
     OR p_for_print IS NULL
     OR (
       p_for_print
       AND cardinality(p_contract_ids) <> 1
     )
  THEN
    RAISE EXCEPTION 'Invalid contract request';
  END IF;

  SELECT coalesce(
    jsonb_agg(
      jsonb_build_object(
        'id', s.id,
        'contract_id', s.contract_id,
        'status', s.status,
        'customer_signed_by', s.customer_signed_by,
        'sent_at', s.sent_at,
        'opened_at', s.opened_at,
        'customer_signed_at', s.customer_signed_at,
        'approved_at', s.approved_at,
        'ramz_signed_at', s.ramz_signed_at,
        'ramz_stamped_at', s.ramz_stamped_at,
        'finalized_at', s.finalized_at,

        'verification_code',
          CASE WHEN p_for_print
            THEN s.verification_code ELSE NULL END,

        'customer_signature',
          CASE WHEN p_for_print
            THEN s.customer_signature ELSE NULL END,

        'customer_stamp_url',
          CASE WHEN p_for_print
            THEN s.customer_stamp_url ELSE NULL END,

        'ramz_signature',
          CASE WHEN p_for_print
            THEN s.ramz_signature ELSE NULL END,

        'ramz_stamp_url',
          CASE WHEN p_for_print
            THEN s.ramz_stamp_url ELSE NULL END
      )
    ),
    '[]'::jsonb
  )
  INTO result

  FROM public.contract_signing s
  JOIN public.contracts c
    ON c.id = s.contract_id

  WHERE c.id = ANY(p_contract_ids);

  RETURN result;

END;

$function$;

REVOKE ALL ON FUNCTION
  public.accountant_contract_signing_details(bigint[], boolean)
FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION
  public.accountant_contract_signing_details(bigint[], boolean)
TO authenticated;

NOTIFY pgrst, 'reload schema';

COMMIT;