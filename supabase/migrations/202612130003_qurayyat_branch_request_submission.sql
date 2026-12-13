BEGIN;

CREATE OR REPLACE FUNCTION public.ramz_branch_request_submission_branch(
  p_staff_id bigint, p_role text, p_home_branch bigint
)
RETURNS bigint LANGUAGE sql IMMUTABLE SET search_path = ''
AS $$
  SELECT CASE
    WHEN lower(btrim(p_role)) = 'branch_manager' THEN p_home_branch
    WHEN lower(btrim(p_role)) = 'admin' AND p_staff_id = 1 THEN 1
    WHEN lower(btrim(p_role)) = 'lab_manager' AND coalesce(p_home_branch, 1) = 1 THEN 1
    WHEN lower(btrim(p_role)) IN ('quality_manager', 'technical_manager') AND p_home_branch = 1 THEN 1
  END;
$$;
REVOKE ALL ON FUNCTION public.ramz_branch_request_submission_branch(bigint, text, bigint)
  FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.branch_requests_visible(p_branch bigint)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = ''
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.users u
    WHERE u.auth_user_id = (SELECT auth.uid())
      AND (
        lower(btrim(u.role)) IN ('admin', 'accountant', 'lab_manager')
        OR (public.ramz_branch_request_submission_branch(u.id, u.role, u.branch_id) = p_branch)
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
  target_branch bigint;
BEGIN
  SELECT * INTO STRICT actor FROM public.users WHERE auth_user_id = auth.uid();
  target_branch := public.ramz_branch_request_submission_branch(actor.id, actor.role, actor.branch_id);
  IF target_branch IS NULL THEN
    RAISE EXCEPTION 'لا تتوفر صلاحية إرسال طلب فرع لهذا الحساب.' USING ERRCODE = '42501';
  END IF;

  INSERT INTO public.branch_requests
    (branch_id, requested_by, requester_name, category, title, description, urgent)
  VALUES
    (target_branch, actor.id, coalesce(nullif(btrim(actor.full_name), ''), actor.username),
     p_category, btrim(p_title), btrim(p_description), coalesce(p_urgent, false))
  RETURNING id INTO saved_id;

  PERFORM public.ramz_notify_branch(target_branch, 'branch_request_created', saved_id,
    '/branch-requests', ARRAY[]::text[], ARRAY['accountant'], NULL, true);
  RETURN saved_id;
END;
$$;

CREATE OR REPLACE FUNCTION public.ramz_is_branch_request_assignee(p_branch bigint, p_assignee bigint)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = ''
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.users u
    WHERE u.auth_user_id = (SELECT auth.uid())
      AND u.id = p_assignee
      AND public.ramz_branch_request_submission_branch(u.id, u.role, u.branch_id) = p_branch
  );
$$;
REVOKE ALL ON FUNCTION public.ramz_is_branch_request_assignee(bigint, bigint) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.ramz_is_branch_request_assignee(bigint, bigint) TO authenticated;

ALTER POLICY ramz_request_revisions_read ON public.ramz_request_revisions USING (
  public.ramz_can_read_request_revision(branch_id, assignee_id, contract_id IS NOT NULL)
  OR (branch_request_id IS NOT NULL AND public.ramz_is_branch_request_assignee(branch_id, assignee_id))
);

CREATE OR REPLACE FUNCTION public.ramz_return_for_revision(p_kind text, p_id bigint, p_note text)
RETURNS bigint LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  actor public.users%ROWTYPE := public.branch_advance_actor();
  assignee public.users%ROWTYPE;
  request_branch bigint;
  target_staff bigint;
  request_link text;
  revision_id bigint;
BEGIN
  IF p_id IS NULL OR p_kind IS NULL OR p_kind NOT IN ('request', 'advance', 'contract')
    OR coalesce(char_length(btrim(p_note)),0) NOT BETWEEN 1 AND 2000 THEN
    RAISE EXCEPTION 'حدّدي المعاملة واكتبي ملاحظة الاستكمال.';
  END IF;

  IF NOT coalesce((actor.id = 1 AND actor.role = 'admin')
    OR (p_kind <> 'contract' AND actor.role IN ('accountant','lab_manager'))
    OR (p_kind = 'contract' AND actor.id = 4 AND actor.role = 'technical_manager' AND actor.branch_id = 1), false) THEN
    RAISE EXCEPTION 'إرجاع المعاملة متاح للمراجع المخوّل فقط.' USING ERRCODE = '42501';
  END IF;

  CASE p_kind
    WHEN 'request' THEN
      SELECT branch_id, requested_by INTO request_branch, target_staff
      FROM public.branch_requests WHERE id = p_id AND status IN ('pending', 'review') FOR UPDATE;
      request_link := '/branch-requests';
    WHEN 'advance' THEN
      SELECT branch_id, requester_id INTO request_branch, target_staff
      FROM public.branch_advances WHERE id = p_id AND lab_manager_at IS NULL FOR UPDATE;
      request_link := '/branch-advances';
    WHEN 'contract' THEN
      SELECT branch_id, ramz_created_by INTO request_branch, target_staff
      FROM public.contracts
      WHERE id = p_id AND status IS DISTINCT FROM 'Finalized'
        AND (actor.role = 'admin' OR branch_id = actor.branch_id) FOR UPDATE;
      request_link := '/contracts';
  END CASE;
  IF request_branch IS NULL OR (p_kind = 'contract' AND EXISTS (
    SELECT 1 FROM public.contract_signing s WHERE s.contract_id = p_id AND s.status = 'Finalized'
  )) THEN
    RAISE EXCEPTION 'المعاملة غير متاحة للإرجاع في حالتها الحالية.';
  END IF;

  SELECT u.* INTO assignee FROM public.users u
  WHERE u.id = target_staff AND u.auth_user_id IS NOT NULL AND u.id <> actor.id AND (
    (p_kind = 'request'
      AND public.ramz_branch_request_submission_branch(u.id, u.role, u.branch_id) = request_branch)
    OR (p_kind <> 'request' AND u.branch_id = request_branch AND (
      lower(btrim(u.role)) = 'branch_manager'
      OR (p_kind = 'contract' AND lower(btrim(u.role)) = 'technical_manager')
    ))
  );

  -- Older contracts without a known creator go to the branch manager if the branch has one.
  IF assignee.id IS NULL AND p_kind = 'contract' THEN
    SELECT u.* INTO assignee FROM public.users u
    WHERE u.id = (
      SELECT min(b.id) FROM public.users b
      WHERE b.branch_id = request_branch AND lower(btrim(b.role)) = 'branch_manager'
        AND b.auth_user_id IS NOT NULL AND b.id <> actor.id
      HAVING count(*) = 1
    );
  END IF;
  IF assignee.id IS NULL THEN RAISE EXCEPTION 'لا يوجد مقدّم طلب مؤهّل ومربوط بحساب في هذا الفرع.'; END IF;

  INSERT INTO public.ramz_request_revisions
    (branch_request_id, advance_id, contract_id, branch_id, reviewer_id, assignee_id, reviewer_name, assignee_name, note)
  VALUES (
    CASE WHEN p_kind = 'request' THEN p_id END, CASE WHEN p_kind = 'advance' THEN p_id END,
    CASE WHEN p_kind = 'contract' THEN p_id END, request_branch, actor.id, assignee.id,
    coalesce(nullif(btrim(actor.full_name),''),actor.username,'المراجع'),
    coalesce(nullif(btrim(assignee.full_name),''),assignee.username,'الموظف'), btrim(p_note)
  ) RETURNING id INTO revision_id;
  PERFORM public.ramz_notify_revision_staff(assignee.id, request_branch, 'revision_requested', revision_id, request_link || '?revision=' || revision_id);
  RETURN revision_id;
EXCEPTION WHEN unique_violation THEN
  RAISE EXCEPTION 'هذه المعاملة بانتظار الاستكمال بالفعل.';
END;
$$;

CREATE OR REPLACE FUNCTION public.ramz_resubmit_revision(p_id bigint, p_reply text, p_changes jsonb)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  actor public.users%ROWTYPE := public.branch_advance_actor();
  item public.ramz_request_revisions%ROWTYPE;
  request_link text;
  new_amount numeric;
BEGIN
  SELECT * INTO item FROM public.ramz_request_revisions WHERE id = p_id AND resubmitted_at IS NULL;
  IF NOT FOUND OR item.assignee_id IS DISTINCT FROM actor.id OR NOT coalesce(
    CASE WHEN item.branch_request_id IS NOT NULL THEN
      public.ramz_branch_request_submission_branch(actor.id, actor.role, actor.branch_id) = item.branch_id
    ELSE
      item.branch_id = actor.branch_id
      AND (actor.role = 'branch_manager' OR (item.contract_id IS NOT NULL AND actor.role = 'technical_manager'))
    END, false) THEN
    RAISE EXCEPTION 'إعادة الإرسال متاحة للموظف المكلّف بالاستكمال.' USING ERRCODE = '42501';
  END IF;
  IF coalesce(char_length(btrim(p_reply)),0) NOT BETWEEN 1 AND 2000 THEN
    RAISE EXCEPTION 'اكتبي رد الاستكمال.';
  END IF;

  -- Lock the parent first, in the same order as the return action and approval guards.
  IF item.branch_request_id IS NOT NULL THEN
    PERFORM 1 FROM public.branch_requests WHERE id = item.branch_request_id AND branch_id = item.branch_id
      AND requested_by = actor.id AND status IN ('pending','review') FOR UPDATE;
    request_link := '/branch-requests';
  ELSIF item.advance_id IS NOT NULL THEN
    PERFORM 1 FROM public.branch_advances WHERE id = item.advance_id AND branch_id = item.branch_id
      AND requester_id = actor.id AND lab_manager_at IS NULL FOR UPDATE;
    request_link := '/branch-advances';
  ELSE
    PERFORM 1 FROM public.contracts WHERE id = item.contract_id AND branch_id = item.branch_id
      AND status IS DISTINCT FROM 'Finalized' FOR UPDATE;
    request_link := '/contracts';
  END IF;
  IF NOT FOUND THEN RAISE EXCEPTION 'تغيّرت حالة المعاملة. حدّثي الصفحة.'; END IF;

  UPDATE public.ramz_request_revisions SET reply = btrim(p_reply), resubmitted_at = clock_timestamp()
    WHERE id = item.id AND assignee_id = actor.id AND resubmitted_at IS NULL;
  IF NOT FOUND THEN RAISE EXCEPTION 'تمت إعادة الإرسال مسبقًا.'; END IF;

  IF item.branch_request_id IS NOT NULL THEN
    UPDATE public.branch_requests SET
      category = p_changes->>'category', title = btrim(p_changes->>'title'), description = btrim(p_changes->>'description'),
      urgent = coalesce((p_changes->>'urgent')::boolean,false), status = 'pending', decision_note = NULL,
      accountant_approved_by = NULL, accountant_approved_name = NULL, accountant_approved_at = NULL,
      lab_approved_by = NULL, lab_approved_name = NULL, lab_approved_at = NULL,
      updated_by = actor.id, updated_at = clock_timestamp()
    WHERE id = item.branch_request_id;
  ELSIF item.advance_id IS NOT NULL THEN
    new_amount := (p_changes->>'amount')::numeric;
    IF new_amount IS NULL OR new_amount <= 0 OR new_amount >= 10000000000 OR new_amount <> round(new_amount,2)
      OR coalesce(char_length(btrim(p_changes->>'purpose')),0) NOT BETWEEN 1 AND 2000 THEN
      RAISE EXCEPTION 'راجعي المبلغ والغرض من صرف العهدة.';
    END IF;
    IF nullif(btrim(actor.signature),'') IS NULL THEN RAISE EXCEPTION 'أضيفي التوقيع إلى حساب مقدّم الطلب أولًا.'; END IF;
    UPDATE public.branch_advances SET amount = new_amount, purpose = btrim(p_changes->>'purpose'),
      requester_signature = actor.signature, requester_name = coalesce(nullif(btrim(actor.full_name),''),actor.username),
      accountant_id = NULL, accountant_name = NULL, accountant_signature = NULL, accountant_at = NULL,
      lab_manager_id = NULL, lab_manager_name = NULL, lab_manager_signature = NULL, lab_manager_at = NULL
    WHERE id = item.advance_id;
  END IF;

  request_link := request_link || '?revision=' || item.id;
  PERFORM public.ramz_notify_revision_staff(item.reviewer_id, item.branch_id, 'revision_resubmitted', item.id, request_link);
  IF item.contract_id IS NULL THEN
    PERFORM public.ramz_notify_branch(item.branch_id, 'revision_resubmitted', item.id, request_link,
      ARRAY[]::text[], ARRAY['accountant'], NULL, false);
  END IF;
END;
$$;

COMMIT;
