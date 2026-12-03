BEGIN;

CREATE FUNCTION public.staff_account_profile(p_employee_id bigint DEFAULT NULL)
RETURNS TABLE (id bigint, full_name text, username text, role text, signature text, auth_linked boolean)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = ''
AS $$
  SELECT target.id::bigint, target.full_name::text, target.username::text, target.role::text, target.signature::text,
         target.auth_user_id IS NOT NULL
  FROM public.users AS actor
  JOIN public.users AS target ON target.id = coalesce(p_employee_id, actor.id)
  WHERE actor.auth_user_id = (SELECT auth.uid())
    AND (target.id = actor.id OR (actor.id = 1 AND lower(btrim(actor.role)) = 'admin'));
$$;

CREATE FUNCTION public.staff_account_employees()
RETURNS TABLE (id bigint, full_name text, username text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = ''
AS $$
  SELECT target.id::bigint, target.full_name::text, target.username::text
  FROM public.users AS target
  WHERE target.id <> 1
    AND EXISTS (
      SELECT 1 FROM public.users AS actor
      WHERE actor.auth_user_id = (SELECT auth.uid())
        AND actor.id = 1 AND lower(btrim(actor.role)) = 'admin'
    )
  ORDER BY target.full_name NULLS LAST, target.username, target.id;
$$;

CREATE FUNCTION public.save_staff_account_signature(p_signature text, p_employee_id bigint DEFAULT NULL)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  v_actor public.users%ROWTYPE;
  v_target bigint;
  v_png bytea;
BEGIN
  SELECT u.* INTO STRICT v_actor FROM public.users AS u WHERE u.auth_user_id = auth.uid();
  v_target := coalesce(p_employee_id, v_actor.id);
  IF v_target <> v_actor.id AND (
    v_actor.id <> 1 OR lower(btrim(v_actor.role)) IS DISTINCT FROM 'admin'
  ) THEN
    RAISE EXCEPTION 'تعذّر الوصول إلى توقيع هذا الموظف.' USING ERRCODE = '42501';
  END IF;

  IF p_signature IS NULL OR length(p_signature) > 700000
     OR p_signature !~ '^data:image/png;base64,[A-Za-z0-9+/]+={0,2}$' THEN
    RAISE EXCEPTION 'صورة التوقيع غير صالحة.';
  END IF;
  v_png := decode(substr(p_signature, length('data:image/png;base64,') + 1), 'base64');
  IF octet_length(v_png) < 33
     OR substr(v_png, 1, 8) <> decode('89504e470d0a1a0a', 'hex')
     OR substr(v_png, 13, 4) <> decode('49484452', 'hex') THEN
    RAISE EXCEPTION 'صورة التوقيع غير صالحة.';
  END IF;

  UPDATE public.users SET signature = p_signature WHERE users.id = v_target;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'لم يُعثر على حساب الموظف.';
  END IF;
END;
$$;

REVOKE ALL ON FUNCTION public.staff_account_profile(bigint), public.staff_account_employees(),
  public.save_staff_account_signature(text, bigint) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.staff_account_profile(bigint), public.staff_account_employees(),
  public.save_staff_account_signature(text, bigint) TO authenticated;

COMMIT;
