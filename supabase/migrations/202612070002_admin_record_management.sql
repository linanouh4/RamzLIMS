BEGIN;

CREATE FUNCTION public.manage_branch_request_as_admin(
  p_id bigint, p_updated_at timestamptz,
  p_category text, p_title text, p_description text, p_urgent boolean,
  p_delete boolean DEFAULT false
)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  actor public.users%ROWTYPE;
  target public.branch_requests%ROWTYPE;
BEGIN
  SELECT * INTO STRICT actor FROM public.users WHERE auth_user_id = auth.uid();
  IF lower(btrim(actor.role)) IS DISTINCT FROM 'admin' THEN
    RAISE EXCEPTION 'تعديل طلب الفرع وحذفه متاحان للأدمن فقط.' USING ERRCODE = '42501';
  END IF;

  SELECT * INTO target FROM public.branch_requests WHERE id = p_id FOR UPDATE;
  IF NOT FOUND OR target.updated_at IS DISTINCT FROM p_updated_at THEN
    RAISE EXCEPTION 'تغيّر الطلب. يرجى تحديث الصفحة والمحاولة مجددًا.';
  END IF;

  IF p_delete IS TRUE THEN
    DELETE FROM public.ramz_notifications
    WHERE target_id = target.id
      AND kind IN ('branch_request_created', 'branch_request_accountant_approved', 'branch_request_updated');
    DELETE FROM public.branch_requests WHERE id = target.id;
    RETURN;
  END IF;

  IF ROW(target.category, target.title, target.description, target.urgent)
    IS NOT DISTINCT FROM ROW(p_category, btrim(p_title), btrim(p_description), p_urgent) THEN
    RETURN;
  END IF;

  UPDATE public.branch_requests
  SET category = p_category, title = btrim(p_title), description = btrim(p_description),
      urgent = p_urgent, status = 'pending', decision_note = NULL,
      accountant_approved_by = NULL, accountant_approved_name = NULL, accountant_approved_at = NULL,
      lab_approved_by = NULL, lab_approved_name = NULL, lab_approved_at = NULL,
      updated_by = actor.id, updated_at = clock_timestamp()
  WHERE id = target.id;

  PERFORM public.ramz_notify_branch(target.branch_id, 'branch_request_updated', target.id,
    '/branch-requests', ARRAY['branch_manager'], ARRAY['accountant'], NULL, false);
END;
$$;

REVOKE ALL ON FUNCTION public.manage_branch_request_as_admin(bigint,timestamptz,text,text,text,boolean,boolean)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.manage_branch_request_as_admin(bigint,timestamptz,text,text,text,boolean,boolean)
  TO authenticated;

CREATE OR REPLACE FUNCTION public.branch_requests_visible(p_branch bigint)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = ''
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.users u
    WHERE u.auth_user_id = (SELECT auth.uid())
      AND (
        lower(btrim(u.role)) IN ('admin', 'accountant', 'lab_manager')
        OR (u.branch_id = p_branch AND lower(btrim(u.role)) = 'branch_manager')
      )
  );
$$;

CREATE FUNCTION public.approve_branch_request(p_id bigint, p_seen_updated_at timestamptz)
RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  actor public.users%ROWTYPE;
  actual_update timestamptz;
BEGIN
  SELECT * INTO STRICT actor FROM public.users WHERE auth_user_id = auth.uid();
  IF NOT coalesce(lower(btrim(actor.role)) IN ('accountant', 'lab_manager')
    OR (actor.id = 1 AND lower(btrim(actor.role)) = 'admin'), false) THEN
    RAISE EXCEPTION 'الموافقة متاحة للمحاسب ومدير المختبر.' USING ERRCODE = '42501';
  END IF;

  SELECT updated_at INTO actual_update FROM public.branch_requests WHERE id = p_id FOR UPDATE;
  IF NOT FOUND OR actual_update IS DISTINCT FROM p_seen_updated_at THEN
    RAISE EXCEPTION 'تغيّر الطلب. يرجى تحديث الصفحة ومراجعة التفاصيل قبل الموافقة.';
  END IF;
  RETURN public.approve_branch_request(p_id);
END;
$$;

REVOKE ALL ON FUNCTION public.approve_branch_request(bigint,timestamptz)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.approve_branch_request(bigint,timestamptz)
  TO authenticated;

GRANT DELETE ON public.employee_duties TO authenticated;
CREATE POLICY employee_duties_admin_delete ON public.employee_duties FOR DELETE TO authenticated
  USING (public.can_access_employee_duties(employee_id, true));

COMMIT;
