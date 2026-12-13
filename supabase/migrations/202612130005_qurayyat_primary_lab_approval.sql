BEGIN;

CREATE OR REPLACE FUNCTION public.approve_branch_request(p_id bigint)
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
  IF actor.id = target.requested_by AND NOT (
    actor.id = 1
    AND actor_role = 'admin'
    AND target.branch_id = 1
    AND target.accountant_approved_at IS NOT NULL
    AND target.accountant_approved_by IS NOT NULL
    AND target.accountant_approved_by <> actor.id
  ) THEN
    RAISE EXCEPTION 'مقدّم الطلب لا يعتمد طلبه. يحق لمدير المختبر الرئيسي اعتماد طلبه في القريات بعد موافقة المحاسب.'
      USING ERRCODE = '42501';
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

COMMIT;
