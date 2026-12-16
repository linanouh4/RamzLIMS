BEGIN;

CREATE OR REPLACE FUNCTION public.ramz_admin_submit_branch_advance(
  p_branch bigint, p_amount numeric, p_purpose text, p_requester bigint
)
RETURNS bigint
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  actor public.users%ROWTYPE := public.branch_advance_actor();
  requester public.users%ROWTYPE;
  request_signature text;
  new_id bigint;
BEGIN
  IF actor.id IS DISTINCT FROM 1 OR actor.role IS DISTINCT FROM 'admin' THEN
    RAISE EXCEPTION 'حسابك غير مخوّل بطلب عهدة لأي فرع.' USING ERRCODE = '42501';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.branches WHERE id = p_branch) THEN
    RAISE EXCEPTION 'اختر الفرع المراد تسجيل العهدة له.';
  END IF;
  IF NOT coalesce(p_amount > 0 AND p_amount < 10000000000 AND p_amount = round(p_amount, 2)
    AND char_length(btrim(p_purpose)) BETWEEN 1 AND 2000, false) THEN
    RAISE EXCEPTION 'راجع مبلغ العهدة والغرض من الصرف.';
  END IF;
  IF p_requester IS NULL THEN
    requester := actor;
    request_signature := nullif(btrim(actor.signature), '');
    IF request_signature IS NULL THEN
      RAISE EXCEPTION 'احفظ توقيعك في حسابي قبل تقديم طلب العهدة.';
    END IF;
  ELSE
    SELECT u.* INTO requester FROM public.users AS u
    WHERE u.id = p_requester AND u.branch_id = p_branch AND u.auth_user_id IS NOT NULL
      AND lower(btrim(u.role)) = 'branch_manager' FOR SHARE;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'اختر مسؤول فرع مرتبطًا بحساب دخول لنفس الفرع.' USING ERRCODE = '42501';
    END IF;
    request_signature := '';
  END IF;

  INSERT INTO public.branch_advances (branch_id, requester_id, requester_name, requester_signature, amount, purpose)
  VALUES (p_branch, requester.id, coalesce(nullif(requester.full_name, ''), requester.username),
    request_signature, p_amount, btrim(p_purpose))
  RETURNING id INTO new_id;
  RETURN new_id;
END;
$$;

CREATE OR REPLACE FUNCTION public.ramz_admin_submit_branch_expense(
  p_branch bigint, p_date date, p_amount numeric, p_description text,
  p_supplier text, p_advance_id bigint
)
RETURNS bigint
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  actor public.users%ROWTYPE := public.branch_advance_actor();
  new_id bigint;
BEGIN
  IF actor.id IS DISTINCT FROM 1 OR actor.role IS DISTINCT FROM 'admin' THEN
    RAISE EXCEPTION 'حسابك غير مخوّل بتسجيل مصروف لأي فرع.' USING ERRCODE = '42501';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.branches WHERE id = p_branch) THEN
    RAISE EXCEPTION 'اختر فرع المصروف.';
  END IF;
  IF NOT coalesce(p_amount > 0 AND p_amount < 10000000000 AND p_amount = round(p_amount, 2)
    AND isfinite(p_date) AND char_length(btrim(p_description)) BETWEEN 1 AND 2000
    AND char_length(btrim(coalesce(p_supplier, ''))) <= 200, false) THEN
    RAISE EXCEPTION 'راجع تاريخ المصروف والمبلغ والوصف.';
  END IF;

  -- The existing expense trigger locks and verifies an approved advance in this branch.
  INSERT INTO public.branch_expenses (branch_id, expense_date, amount, description, supplier_name, advance_id)
  VALUES (p_branch, p_date, p_amount, btrim(p_description), nullif(btrim(p_supplier), ''), p_advance_id)
  RETURNING id INTO new_id;
  RETURN new_id;
END;
$$;

CREATE OR REPLACE FUNCTION public.ramz_list_branch_advance_requesters(p_branch bigint)
RETURNS TABLE (id bigint, name text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = ''
AS $$
  SELECT u.id, coalesce(nullif(u.full_name, ''), u.username)::text
  FROM public.users AS u
  WHERE u.branch_id = p_branch AND u.auth_user_id IS NOT NULL
    AND lower(btrim(u.role)) = 'branch_manager'
    AND EXISTS (
      SELECT 1 FROM public.users AS admin WHERE admin.auth_user_id = (SELECT auth.uid())
        AND admin.id = 1 AND lower(btrim(admin.role)) = 'admin'
    )
  ORDER BY 2, 1;
$$;

CREATE OR REPLACE FUNCTION public.admin_manage_branch_advance(
  p_id bigint, p_revision bigint, p_delete boolean,
  p_amount numeric DEFAULT NULL, p_purpose text DEFAULT NULL
)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  advance public.branch_advances%ROWTYPE;
  v_branch bigint := public.branch_manager_edit_branch();
  v_admin boolean;
BEGIN
  SELECT EXISTS (SELECT 1 FROM public.users
    WHERE auth_user_id = auth.uid() AND lower(trim(role)) = 'admin') INTO v_admin;
  IF NOT v_admin AND (v_branch IS NULL OR p_delete IS DISTINCT FROM false) THEN
    RAISE EXCEPTION 'لا تملك صلاحية تنفيذ هذا الإجراء على العهدة.' USING ERRCODE = '42501';
  END IF;

  SELECT * INTO advance FROM public.branch_advances
  WHERE id = p_id AND (v_admin OR branch_id = v_branch)
  FOR UPDATE;
  IF NOT FOUND OR advance.record_revision IS DISTINCT FROM p_revision THEN
    RAISE EXCEPTION 'تغيّرت العهدة أو حُذفت. يرجى تحديث الصفحة.';
  END IF;
  IF p_delete IS NOT TRUE THEN
    IF p_amount IS NULL OR p_amount <= 0 OR p_amount >= 10000000000 OR p_amount <> round(p_amount, 2)
      OR coalesce(length(btrim(p_purpose)), 0) NOT BETWEEN 1 AND 2000 THEN
      RAISE EXCEPTION 'يرجى إدخال مبلغ موجب والغرض من الصرف.';
    END IF;
    IF ROW(advance.amount, advance.purpose) IS NOT DISTINCT FROM ROW(p_amount, btrim(p_purpose)) THEN
      RETURN;
    END IF;
    IF NOT EXISTS (SELECT 1 FROM public.users
      WHERE id = advance.requester_id AND (
        (id = 1 AND lower(trim(role)) = 'admin')
        OR (branch_id = advance.branch_id AND lower(trim(role)) = 'branch_manager')
      )) THEN
      RAISE EXCEPTION 'يتعذّر إعادة التوقيع لأن مقدّم الطلب لم يعد مديرًا لهذا الفرع.';
    END IF;
  END IF;
  IF EXISTS (SELECT 1 FROM public.branch_expenses WHERE advance_id = advance.id AND branch_id = advance.branch_id) THEN
    RAISE EXCEPTION 'العهدة مرتبطة بمصروفات. يجب مراجعة ارتباطاتها قبل تعديلها أو حذفها.';
  END IF;

  IF p_delete IS TRUE THEN
    DELETE FROM public.branch_advances WHERE id = advance.id;
    DELETE FROM public.ramz_notifications WHERE target_id = advance.id AND link = '/branch-advances'
      AND kind IN ('branch_advances', 'advance_accounted', 'advance_approved', 'advance_edited', 'advance_resigned');
    RETURN;
  END IF;

  UPDATE public.branch_advances
  SET amount = p_amount, purpose = btrim(p_purpose), requester_signature = '',
      accountant_id = NULL, accountant_name = NULL, accountant_signature = NULL, accountant_at = NULL,
      lab_manager_id = NULL, lab_manager_name = NULL, lab_manager_signature = NULL, lab_manager_at = NULL
  WHERE id = advance.id;
  PERFORM public.ramz_notify_branch(advance.branch_id, 'advance_edited', advance.id,
    '/branch-advances', ARRAY['branch_manager'], ARRAY[]::text[], NULL, advance.requester_id = 1);
END;
$$;

CREATE OR REPLACE FUNCTION public.resign_branch_advance(p_id bigint, p_revision bigint)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  actor public.users%ROWTYPE := public.branch_advance_actor();
  admin_requester boolean := actor.id = 1 AND actor.role = 'admin';
  signed_branch bigint;
BEGIN
  IF (actor.role IS DISTINCT FROM 'branch_manager' AND NOT admin_requester) OR nullif(btrim(actor.signature), '') IS NULL THEN
    RAISE EXCEPTION 'يجب تسجيل توقيع مقدّم الطلب في حسابه قبل المتابعة.' USING ERRCODE = '42501';
  END IF;
  UPDATE public.branch_advances
  SET requester_signature = actor.signature, requester_name = coalesce(nullif(actor.full_name, ''), actor.username),
      requested_at = now()
  WHERE id = p_id AND record_revision = p_revision AND requester_id = actor.id AND (admin_requester OR branch_id = actor.branch_id)
    AND nullif(btrim(requester_signature), '') IS NULL
    AND accountant_at IS NULL AND lab_manager_at IS NULL
  RETURNING branch_id INTO signed_branch;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'تعذّر التوقيع. يرجى تحديث الطلب والتحقق من حالته.';
  END IF;
  PERFORM public.ramz_notify_branch(signed_branch, 'advance_resigned', p_id,
    '/branch-advances', ARRAY[]::text[], ARRAY['accountant'], NULL, false);
END;
$$;

REVOKE ALL ON FUNCTION public.ramz_admin_submit_branch_advance(bigint, numeric, text, bigint),
  public.ramz_list_branch_advance_requesters(bigint),
  public.ramz_admin_submit_branch_expense(bigint, date, numeric, text, text, bigint) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.ramz_admin_submit_branch_advance(bigint, numeric, text, bigint),
  public.ramz_list_branch_advance_requesters(bigint),
  public.ramz_admin_submit_branch_expense(bigint, date, numeric, text, text, bigint) TO authenticated;

NOTIFY pgrst, 'reload schema';
COMMIT;
