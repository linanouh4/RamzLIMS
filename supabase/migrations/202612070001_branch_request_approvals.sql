BEGIN;

ALTER TABLE public.branch_requests
  ADD COLUMN accountant_approved_by bigint REFERENCES public.users(id) ON DELETE SET NULL,
  ADD COLUMN accountant_approved_name text,
  ADD COLUMN accountant_approved_at timestamptz,
  ADD COLUMN lab_approved_by bigint REFERENCES public.users(id) ON DELETE SET NULL,
  ADD COLUMN lab_approved_name text,
  ADD COLUMN lab_approved_at timestamptz;

CREATE OR REPLACE FUNCTION public.branch_requests_visible(p_branch bigint)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = ''
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.users u
    WHERE u.auth_user_id = (SELECT auth.uid())
      AND (
        lower(btrim(u.role)) IN ('accountant', 'lab_manager')
        OR (u.id = 1 AND lower(btrim(u.role)) = 'admin')
        OR (u.branch_id = p_branch AND lower(btrim(u.role)) = 'branch_manager')
      )
  );
$$;

CREATE OR REPLACE FUNCTION public.submit_branch_request(
  p_category text, p_title text, p_description text, p_urgent boolean
)
RETURNS bigint LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  actor public.users%ROWTYPE;
  saved_id bigint;
BEGIN
  SELECT * INTO STRICT actor FROM public.users WHERE auth_user_id = auth.uid();
  IF lower(btrim(actor.role)) IS DISTINCT FROM 'branch_manager' OR actor.branch_id IS NULL THEN
    RAISE EXCEPTION 'إرسال الطلب متاح لمدير الفرع المعيّن.' USING ERRCODE = '42501';
  END IF;

  INSERT INTO public.branch_requests
    (branch_id, requested_by, requester_name, category, title, description, urgent)
  VALUES
    (actor.branch_id, actor.id, coalesce(nullif(btrim(actor.full_name), ''), actor.username),
     p_category, btrim(p_title), btrim(p_description), coalesce(p_urgent, false))
  RETURNING id INTO saved_id;

  PERFORM public.ramz_notify_branch(actor.branch_id, 'branch_request_created', saved_id,
    '/branch-requests', ARRAY[]::text[], ARRAY['accountant'], NULL, true);
  RETURN saved_id;
END;
$$;

CREATE OR REPLACE FUNCTION public.update_branch_request(
  p_id bigint, p_expected_status text, p_status text, p_note text
)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  actor public.users%ROWTYPE;
  branch bigint;
BEGIN
  SELECT * INTO STRICT actor FROM public.users WHERE auth_user_id = auth.uid();
  IF NOT coalesce(lower(btrim(actor.role)) = 'lab_manager'
    OR (actor.id = 1 AND lower(btrim(actor.role)) = 'admin'), false) THEN
    RAISE EXCEPTION 'تحديث حالة الطلب متاح للإدارة فقط.' USING ERRCODE = '42501';
  END IF;

  IF p_status = 'approved' THEN
    RAISE EXCEPTION 'الاعتماد يتطلب موافقة المحاسب ومدير المختبر من أزرار الموافقة.';
  END IF;

  IF (
    (p_expected_status = 'pending' AND p_status IN ('review', 'rejected'))
    OR (p_expected_status = 'review' AND p_status = 'rejected')
    OR (p_expected_status = 'approved' AND p_status = 'completed')
  ) IS NOT TRUE THEN
    RAISE EXCEPTION 'حالة الطلب الحالية لا تسمح بهذا الإجراء.';
  END IF;
  IF p_status = 'rejected' AND nullif(btrim(p_note), '') IS NULL THEN
    RAISE EXCEPTION 'يرجى إدخال سبب رفض الطلب.';
  END IF;

  UPDATE public.branch_requests
  SET status = p_status, decision_note = coalesce(nullif(btrim(p_note), ''), decision_note),
      updated_by = actor.id, updated_at = now()
  WHERE id = p_id AND status = p_expected_status
  RETURNING branch_id INTO branch;

  IF NOT FOUND THEN RAISE EXCEPTION 'تغيّرت حالة الطلب. يرجى تحديث الصفحة.'; END IF;

  PERFORM public.ramz_notify_branch(branch, 'branch_request_updated', p_id,
    '/branch-requests', ARRAY['branch_manager'], ARRAY[]::text[], NULL, false);
END;
$$;

CREATE FUNCTION public.approve_branch_request(p_id bigint)
RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  actor public.users%ROWTYPE;
  target public.branch_requests%ROWTYPE;
  actor_role text;
  signer text;
BEGIN
  SELECT * INTO STRICT actor FROM public.users WHERE auth_user_id = auth.uid();
  actor_role := lower(btrim(actor.role));
  IF NOT coalesce(actor_role IN ('accountant', 'lab_manager')
    OR (actor_role = 'admin' AND actor.id = 1), false) THEN
    RAISE EXCEPTION 'الموافقة متاحة للمحاسب ومدير المختبر.' USING ERRCODE = '42501';
  END IF;

  SELECT * INTO target FROM public.branch_requests WHERE id = p_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'الطلب غير موجود.'; END IF;

  IF target.status NOT IN ('pending', 'review') THEN
    RAISE EXCEPTION 'حالة الطلب لا تسمح بالموافقة.';
  END IF;
  IF actor.id = target.requested_by THEN
    RAISE EXCEPTION 'مقدّم الطلب لا يعتمد طلبه.';
  END IF;
  signer := coalesce(nullif(btrim(actor.full_name), ''), actor.username);

  IF actor_role = 'accountant' THEN
    IF target.accountant_approved_at IS NOT NULL THEN
      RAISE EXCEPTION 'تمت موافقة المحاسب مسبقًا.';
    END IF;
    UPDATE public.branch_requests
    SET accountant_approved_by = actor.id, accountant_approved_name = signer,
        accountant_approved_at = now(), status = 'review',
        updated_by = actor.id, updated_at = now()
    WHERE id = target.id;
    PERFORM public.ramz_notify_branch(target.branch_id, 'branch_request_accountant_approved', target.id,
      '/branch-requests', ARRAY['branch_manager'], ARRAY['lab_manager'], NULL, true);
    RETURN 'review';
  END IF;

  IF target.accountant_approved_at IS NULL THEN
    RAISE EXCEPTION 'يلزم تسجيل موافقة المحاسب أولًا.';
  END IF;
  IF actor.id = target.accountant_approved_by THEN
    RAISE EXCEPTION 'يلزم أن يكون المعتمدان شخصين مختلفين.' USING ERRCODE = '42501';
  END IF;

  UPDATE public.branch_requests
  SET lab_approved_by = actor.id, lab_approved_name = signer,
      lab_approved_at = now(), status = 'approved',
      updated_by = actor.id, updated_at = now()
  WHERE id = target.id;
  PERFORM public.ramz_notify_branch(target.branch_id, 'branch_request_updated', target.id,
    '/branch-requests', ARRAY['branch_manager'], ARRAY['accountant'], NULL, false);
  RETURN 'approved';
END;
$$;

REVOKE ALL ON FUNCTION public.approve_branch_request(bigint) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.approve_branch_request(bigint) TO authenticated;

COMMIT;
