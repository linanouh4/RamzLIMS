BEGIN;

ALTER TABLE public.branch_requests
  ADD COLUMN estimated_cost numeric(12,2)
    CHECK (estimated_cost >= 0 AND estimated_cost < 10000000000);

CREATE FUNCTION public.submit_priced_branch_request(
  p_category text, p_title text, p_description text, p_urgent boolean, p_estimated_cost numeric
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

  IF p_estimated_cost IS NULL OR p_estimated_cost < 0
     OR p_estimated_cost >= 10000000000 OR p_estimated_cost <> round(p_estimated_cost, 2) THEN
    RAISE EXCEPTION 'أدخل قيمة تقديرية بالريال بمنزلتين عشريتين كحد أقصى.';
  END IF;

  INSERT INTO public.branch_requests
    (branch_id, requested_by, requester_name, category, title, description, urgent, estimated_cost)
  VALUES
    (target_branch, actor.id, coalesce(nullif(btrim(actor.full_name), ''), actor.username),
     p_category, btrim(p_title), btrim(p_description), coalesce(p_urgent, false), p_estimated_cost)
  RETURNING id INTO saved_id;

  PERFORM public.ramz_notify_branch(target_branch, 'branch_request_created', saved_id,
    '/branch-requests', ARRAY[]::text[], ARRAY['accountant'], NULL, true);
  RETURN saved_id;
END;
$$;

CREATE FUNCTION public.edit_priced_branch_request_as_admin(
  p_id bigint, p_updated_at timestamptz,
  p_category text, p_title text, p_description text, p_urgent boolean,
  p_estimated_cost numeric
)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  actor public.users%ROWTYPE;
  target public.branch_requests%ROWTYPE;
BEGIN
  SELECT * INTO STRICT actor FROM public.users WHERE auth_user_id = auth.uid();
  IF lower(btrim(actor.role)) IS DISTINCT FROM 'admin' THEN
    RAISE EXCEPTION 'تعديل طلب الفرع متاح للأدمن فقط.' USING ERRCODE = '42501';
  END IF;

  SELECT * INTO target FROM public.branch_requests WHERE id = p_id FOR UPDATE;
  IF NOT FOUND OR target.updated_at IS DISTINCT FROM p_updated_at THEN
    RAISE EXCEPTION 'تغيّر الطلب. يرجى تحديث الصفحة والمحاولة مجددًا.';
  END IF;

  IF p_estimated_cost IS NOT NULL AND (p_estimated_cost < 0
     OR p_estimated_cost >= 10000000000 OR p_estimated_cost <> round(p_estimated_cost, 2)) THEN
    RAISE EXCEPTION 'أدخل قيمة تقديرية بالريال بمنزلتين عشريتين كحد أقصى.';
  END IF;

  IF ROW(target.category, target.title, target.description, target.urgent, target.estimated_cost)
    IS NOT DISTINCT FROM ROW(p_category, btrim(p_title), btrim(p_description), p_urgent, p_estimated_cost) THEN
    RETURN;
  END IF;

  UPDATE public.branch_requests
  SET category = p_category, title = btrim(p_title), description = btrim(p_description),
      urgent = p_urgent, estimated_cost = p_estimated_cost, status = 'pending', decision_note = NULL,
      accountant_approved_by = NULL, accountant_approved_name = NULL, accountant_approved_at = NULL,
      lab_approved_by = NULL, lab_approved_name = NULL, lab_approved_at = NULL,
      updated_by = actor.id, updated_at = clock_timestamp()
  WHERE id = target.id;

  PERFORM public.ramz_notify_branch(target.branch_id, 'branch_request_updated', target.id,
    '/branch-requests', ARRAY['branch_manager'], ARRAY['accountant'], NULL, false);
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
  new_estimated_cost numeric;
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
    IF p_changes ? 'estimated_cost' THEN
      new_estimated_cost := nullif(btrim(p_changes->>'estimated_cost'), '')::numeric;
      IF new_estimated_cost IS NULL OR new_estimated_cost < 0
        OR new_estimated_cost >= 10000000000 OR new_estimated_cost <> round(new_estimated_cost, 2) THEN
        RAISE EXCEPTION 'أدخل قيمة تقديرية بالريال بمنزلتين عشريتين كحد أقصى.';
      END IF;
    END IF;
    UPDATE public.branch_requests SET
      estimated_cost = coalesce(new_estimated_cost, estimated_cost),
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

REVOKE ALL ON FUNCTION public.submit_priced_branch_request(text, text, text, boolean, numeric),
  public.edit_priced_branch_request_as_admin(bigint, timestamptz, text, text, text, boolean, numeric)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.submit_priced_branch_request(text, text, text, boolean, numeric),
  public.edit_priced_branch_request_as_admin(bigint, timestamptz, text, text, text, boolean, numeric)
  TO authenticated;

COMMIT;
