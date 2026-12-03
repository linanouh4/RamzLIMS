BEGIN;

DO $$
BEGIN
  IF NOT EXISTS (SELECT FROM public.branches WHERE id = 2 AND name LIKE '%جدة%')
     OR NOT EXISTS (SELECT FROM public.branches WHERE id = 3 AND name LIKE '%الخبر%')
     OR NOT EXISTS (SELECT FROM public.users WHERE id = 4 AND branch_id = 1
                    AND lower(btrim(role)) = 'technical_manager') THEN
    RAISE EXCEPTION 'تعذّر مطابقة فروع جدة والخبر أو حساب المدير الفني في القريات.';
  END IF;
END;
$$;

CREATE TABLE public.drilling_drafts (
  task_id bigint PRIMARY KEY REFERENCES public.tasks(id) ON DELETE RESTRICT,
  branch_id bigint NOT NULL REFERENCES public.branches(id) CHECK (branch_id IN (2, 3)),
  project_name text NOT NULL,
  task_name text NOT NULL,
  ready_at timestamptz NOT NULL DEFAULT now(),
  draft_text text,
  submitted_by bigint REFERENCES public.users(id),
  submitted_at timestamptz,
  CHECK (
    (draft_text IS NULL AND submitted_by IS NULL AND submitted_at IS NULL)
    OR (draft_text IS NOT NULL AND length(btrim(draft_text)) BETWEEN 1 AND 50000
        AND submitted_by IS NOT NULL AND submitted_at IS NOT NULL)
  )
);

ALTER TABLE public.drilling_drafts ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.drilling_drafts FROM PUBLIC, anon, authenticated;
GRANT SELECT ON TABLE public.drilling_drafts TO authenticated;

CREATE FUNCTION public.can_read_drilling_draft(p_branch_id bigint, p_submitted boolean)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = ''
AS $$
  SELECT EXISTS (
    SELECT FROM public.users AS u
    WHERE u.auth_user_id = (SELECT auth.uid())
      AND lower(btrim(u.role)) = 'technical_manager'
      AND (u.branch_id = p_branch_id OR (p_submitted AND u.id = 4 AND u.branch_id = 1))
  );
$$;
REVOKE ALL ON FUNCTION public.can_read_drilling_draft(bigint, boolean) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.can_read_drilling_draft(bigint, boolean) TO authenticated;

CREATE POLICY drilling_drafts_read ON public.drilling_drafts FOR SELECT TO authenticated
USING (public.can_read_drilling_draft(branch_id, submitted_at IS NOT NULL));

CREATE FUNCTION public.queue_completed_drilling_task()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
BEGIN
  INSERT INTO public.drilling_drafts (task_id, branch_id, project_name, task_name)
  SELECT NEW.id, p.branch_id, coalesce(p.project_name, ''), coalesce(NEW.task_name, '')
  FROM public.projects AS p
  WHERE p.id = NEW.project_id AND p.branch_id IN (2, 3)
  ON CONFLICT (task_id) DO NOTHING;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.queue_completed_drilling_task() FROM PUBLIC, anon, authenticated;

CREATE TRIGGER queue_completed_drilling_task
AFTER UPDATE ON public.tasks
FOR EACH ROW WHEN (
  NEW.test_type = 'soil-drilling' AND NEW.status = 'تم الإنجاز' AND NEW.completed_at IS NOT NULL
  AND (OLD.completed_at IS NULL OR OLD.status IS DISTINCT FROM NEW.status)
)
EXECUTE FUNCTION public.queue_completed_drilling_task();

CREATE FUNCTION public.submit_drilling_draft(p_task_id bigint, p_text text)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  v_actor public.users%ROWTYPE;
  v_draft public.drilling_drafts%ROWTYPE;
BEGIN
  SELECT u.* INTO STRICT v_actor FROM public.users AS u WHERE u.auth_user_id = auth.uid();
  IF lower(btrim(v_actor.role)) IS DISTINCT FROM 'technical_manager'
     OR v_actor.branch_id IS NULL OR v_actor.branch_id NOT IN (2, 3) THEN
    RAISE EXCEPTION 'إرسال المسودة متاح للمدير الفني في فرع المهمة.' USING ERRCODE = '42501';
  END IF;
  IF p_text IS NULL OR length(p_text) > 50000 OR p_text !~ '[^[:space:]]' THEN
    RAISE EXCEPTION 'يرجى كتابة المسودة قبل الحفظ.';
  END IF;
  SELECT d.* INTO v_draft FROM public.drilling_drafts AS d
  WHERE d.task_id = p_task_id AND d.branch_id = v_actor.branch_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'المسودة غير متاحة لهذا الحساب.' USING ERRCODE = '42501';
  END IF;
  IF v_draft.submitted_at IS NOT NULL THEN
    IF v_draft.submitted_by = v_actor.id AND v_draft.draft_text = p_text THEN
      RETURN;
    END IF;
    RAISE EXCEPTION 'أُرسلت المسودة سابقًا.';
  END IF;
  UPDATE public.drilling_drafts
  SET draft_text = p_text, submitted_by = v_actor.id, submitted_at = clock_timestamp()
  WHERE task_id = p_task_id;
END;
$$;
REVOKE ALL ON FUNCTION public.submit_drilling_draft(bigint, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.submit_drilling_draft(bigint, text) TO authenticated;

COMMIT;
