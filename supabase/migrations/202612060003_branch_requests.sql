BEGIN;

CREATE TABLE public.branch_requests (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  branch_id bigint NOT NULL REFERENCES public.branches(id),
  requested_by bigint REFERENCES public.users(id) ON DELETE SET NULL,
  requester_name text NOT NULL,
  category text NOT NULL CHECK (category IN ('equipment', 'maintenance', 'supplies', 'other')),
  title text NOT NULL CHECK (char_length(btrim(title)) BETWEEN 1 AND 160),
  description text NOT NULL CHECK (char_length(btrim(description)) BETWEEN 1 AND 4000),
  urgent boolean NOT NULL DEFAULT false,
  status text NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending', 'review', 'approved', 'rejected', 'completed')),
  decision_note text CHECK (char_length(decision_note) <= 2000),
  updated_by bigint REFERENCES public.users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX branch_requests_branch_recent ON public.branch_requests (branch_id, id DESC);
ALTER TABLE public.branch_requests ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.branch_requests FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.branch_requests TO authenticated;

CREATE FUNCTION public.branch_requests_visible(p_branch bigint)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = ''
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.users u
    WHERE u.auth_user_id = (SELECT auth.uid())
      AND (
        (u.id = 1 AND lower(btrim(u.role)) = 'admin')
        OR (u.branch_id = p_branch AND lower(btrim(u.role)) = 'branch_manager')
      )
  );
$$;
REVOKE ALL ON FUNCTION public.branch_requests_visible(bigint) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.branch_requests_visible(bigint) TO authenticated;
CREATE POLICY branch_requests_read ON public.branch_requests FOR SELECT TO authenticated
  USING (public.branch_requests_visible(branch_id));

CREATE FUNCTION public.submit_branch_request(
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
    '/branch-requests', ARRAY[]::text[], ARRAY[]::text[], NULL, true);
  RETURN saved_id;
END;
$$;

CREATE FUNCTION public.update_branch_request(
  p_id bigint, p_expected_status text, p_status text, p_note text
)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  actor public.users%ROWTYPE;
  branch bigint;
BEGIN
  SELECT * INTO STRICT actor FROM public.users WHERE auth_user_id = auth.uid();
  IF actor.id IS DISTINCT FROM 1 OR lower(btrim(actor.role)) IS DISTINCT FROM 'admin' THEN
    RAISE EXCEPTION 'تحديث حالة الطلب متاح للإدارة فقط.' USING ERRCODE = '42501';
  END IF;

  IF (
    (p_expected_status = 'pending' AND p_status IN ('review', 'approved', 'rejected'))
    OR (p_expected_status = 'review' AND p_status IN ('approved', 'rejected'))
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

REVOKE ALL ON FUNCTION public.submit_branch_request(text,text,text,boolean),
  public.update_branch_request(bigint,text,text,text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.submit_branch_request(text,text,text,boolean),
  public.update_branch_request(bigint,text,text,text) TO authenticated;

COMMIT;
