BEGIN;

ALTER TABLE public.drilling_drafts
  ADD COLUMN reviewed_by bigint REFERENCES public.users(id),
  ADD COLUMN reviewed_at timestamptz,
  ADD CONSTRAINT drilling_drafts_review_valid CHECK (
    (reviewed_by IS NULL AND reviewed_at IS NULL)
    OR (reviewed_by IS NOT NULL AND reviewed_at IS NOT NULL
        AND submitted_at IS NOT NULL AND reviewed_at >= submitted_at)
  );

CREATE FUNCTION public.review_drilling_draft(p_task_id bigint)
RETURNS timestamptz
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  v_actor_id bigint;
  v_submitted_at timestamptz;
  v_reviewed_at timestamptz;
BEGIN
  SELECT u.id INTO v_actor_id
  FROM public.users AS u
  WHERE u.auth_user_id = auth.uid()
    AND u.id = 4 AND u.branch_id = 1
    AND lower(btrim(u.role)) = 'technical_manager';

  IF v_actor_id IS NULL THEN
    RAISE EXCEPTION 'تأكيد المراجعة متاح للمدير الفني في فرع القريات.' USING ERRCODE = '42501';
  END IF;

  SELECT d.submitted_at, d.reviewed_at INTO v_submitted_at, v_reviewed_at
  FROM public.drilling_drafts AS d
  WHERE d.task_id = p_task_id
  FOR UPDATE;

  IF NOT FOUND OR v_submitted_at IS NULL THEN
    RAISE EXCEPTION 'المسودة غير متاحة للمراجعة.';
  END IF;
  IF v_reviewed_at IS NOT NULL THEN
    RETURN v_reviewed_at;
  END IF;

  UPDATE public.drilling_drafts
  SET reviewed_by = v_actor_id, reviewed_at = greatest(clock_timestamp(), v_submitted_at)
  WHERE task_id = p_task_id
  RETURNING reviewed_at INTO v_reviewed_at;

  RETURN v_reviewed_at;
END;
$$;

REVOKE ALL ON FUNCTION public.review_drilling_draft(bigint) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.review_drilling_draft(bigint) TO authenticated;

COMMIT;
