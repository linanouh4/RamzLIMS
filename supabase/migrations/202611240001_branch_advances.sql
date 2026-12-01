BEGIN;

CREATE TABLE public.branch_advances (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  branch_id bigint NOT NULL REFERENCES public.branches(id),
  requester_id bigint NOT NULL REFERENCES public.users(id),
  requester_name text NOT NULL,
  requester_signature text NOT NULL,
  requested_at timestamptz NOT NULL DEFAULT now(),
  amount numeric(12,2) NOT NULL CHECK (amount > 0),
  purpose text NOT NULL CHECK (length(btrim(purpose)) BETWEEN 1 AND 2000),
  accountant_id bigint REFERENCES public.users(id),
  accountant_name text,
  accountant_signature text,
  accountant_at timestamptz,
  lab_manager_id bigint REFERENCES public.users(id),
  lab_manager_name text,
  lab_manager_signature text,
  lab_manager_at timestamptz
);
ALTER TABLE public.branch_advances ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.branch_advances FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.branch_advances TO authenticated;

CREATE FUNCTION public.branch_advance_actor()
RETURNS public.users
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = ''
AS $$
DECLARE actor public.users%ROWTYPE;
BEGIN
  SELECT u.* INTO STRICT actor FROM public.users u WHERE u.auth_user_id = auth.uid();
  actor.role := lower(trim(actor.role));
  RETURN actor;
END;
$$;
REVOKE ALL ON FUNCTION public.branch_advance_actor() FROM PUBLIC, anon, authenticated;

CREATE FUNCTION public.can_read_branch_advance(p_branch bigint)
RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = ''
AS $$
  SELECT count(*) = 1 AND coalesce(bool_and(
    lower(trim(u.role)) IN ('accountant', 'lab_manager')
    OR (u.id = 1 AND lower(trim(u.role)) = 'admin')
    OR (lower(trim(u.role)) = 'branch_manager' AND u.branch_id = p_branch)
  ), false)
  FROM public.users u WHERE u.auth_user_id = auth.uid();
$$;
REVOKE ALL ON FUNCTION public.can_read_branch_advance(bigint) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.can_read_branch_advance(bigint) TO authenticated;
CREATE POLICY branch_advance_read ON public.branch_advances FOR SELECT TO authenticated
USING (public.can_read_branch_advance(branch_id));

CREATE FUNCTION public.submit_branch_advance(p_amount numeric, p_purpose text)
RETURNS bigint
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  actor public.users%ROWTYPE := public.branch_advance_actor();
  advance_id bigint;
BEGIN
  IF actor.role IS DISTINCT FROM 'branch_manager' OR actor.branch_id IS NULL THEN
    RAISE EXCEPTION 'تقديم الطلب متاح لمدير الفرع المرتبط بفرع.' USING ERRCODE = '42501';
  END IF;
  IF p_amount IS NULL OR p_amount <= 0 OR p_amount >= 10000000000 OR p_amount <> round(p_amount, 2)
    OR coalesce(length(btrim(p_purpose)), 0) NOT BETWEEN 1 AND 2000 THEN
    RAISE EXCEPTION 'أدخلي مبلغًا موجبًا والغرض من الصرف.';
  END IF;
  IF coalesce(btrim(actor.signature), '') = '' THEN
    RAISE EXCEPTION 'أضيفي توقيع مقدّم الطلب إلى حساب الموظف أولًا.';
  END IF;
  INSERT INTO public.branch_advances (branch_id, requester_id, requester_name, requester_signature, amount, purpose)
  VALUES (actor.branch_id, actor.id, coalesce(nullif(actor.full_name,''), actor.username), actor.signature, p_amount, btrim(p_purpose))
  RETURNING id INTO advance_id;
  RETURN advance_id;
END;
$$;

CREATE FUNCTION public.approve_branch_advance(p_id bigint, p_stage text)
RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  actor public.users%ROWTYPE := public.branch_advance_actor();
  advance public.branch_advances%ROWTYPE;
  signer text := coalesce(nullif(actor.full_name,''), actor.username);
BEGIN
  IF NOT coalesce(
    (p_stage = 'accountant' AND actor.role = 'accountant')
    OR (p_stage = 'lab_manager' AND (actor.role = 'lab_manager' OR (actor.id = 1 AND actor.role = 'admin'))), false
  ) THEN
    RAISE EXCEPTION 'هذه الموافقة مخصصة للدور المسؤول عنها.' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO STRICT advance FROM public.branch_advances WHERE id = p_id FOR UPDATE;
  IF actor.id = advance.requester_id OR (p_stage = 'lab_manager' AND actor.id = advance.accountant_id) THEN
    RAISE EXCEPTION 'يلزم أن يوقّع كل طرف بحسابه المستقل.' USING ERRCODE = '42501';
  END IF;
  IF (p_stage = 'accountant' AND advance.accountant_id IS NOT NULL)
     OR (p_stage = 'lab_manager' AND (advance.accountant_id IS NULL OR advance.lab_manager_id IS NOT NULL)) THEN
    RAISE EXCEPTION 'حالة الطلب لا تسمح بهذه الموافقة. حدّثي الصفحة.';
  END IF;
  IF coalesce(btrim(actor.signature), '') = '' THEN
    RAISE EXCEPTION 'أضيفي صورة التوقيع إلى حساب الموظف أولًا.';
  END IF;
  IF p_stage = 'accountant' THEN
    UPDATE public.branch_advances SET accountant_id = actor.id, accountant_name = signer,
      accountant_signature = actor.signature, accountant_at = now() WHERE id = p_id;
  ELSE
    UPDATE public.branch_advances SET lab_manager_id = actor.id, lab_manager_name = signer,
      lab_manager_signature = actor.signature, lab_manager_at = now() WHERE id = p_id;
  END IF;
END;
$$;

REVOKE ALL ON FUNCTION public.submit_branch_advance(numeric,text), public.approve_branch_advance(bigint,text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.submit_branch_advance(numeric,text), public.approve_branch_advance(bigint,text) TO authenticated;
COMMIT;
