BEGIN;

CREATE OR REPLACE FUNCTION public.can_read_drilling_draft(p_branch_id bigint, p_submitted boolean)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = ''
AS $$
  SELECT EXISTS (
    SELECT FROM public.users AS u
    WHERE u.auth_user_id = (SELECT auth.uid())
      AND (
        (u.id = 1 AND lower(btrim(u.role)) = 'admin')
        OR (lower(btrim(u.role)) = 'technical_manager'
            AND (u.branch_id = p_branch_id OR (p_submitted AND u.id = 4 AND u.branch_id = 1)))
      )
  );
$$;

CREATE FUNCTION public.delete_drilling_draft(
  p_task_id bigint,
  p_ready_at timestamptz,
  p_submitted_at timestamptz,
  p_reviewed_at timestamptz
)
RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM public.users AS u
    WHERE u.auth_user_id = auth.uid()
      AND u.id = 1 AND lower(btrim(u.role)) = 'admin'
  ) THEN
    RAISE EXCEPTION 'حذف المسودة متاح للأدمن الرئيسي فقط.' USING ERRCODE = '42501';
  END IF;

  DELETE FROM public.drilling_drafts AS d
  WHERE d.task_id = p_task_id AND d.ready_at = p_ready_at
    AND d.submitted_at IS NOT DISTINCT FROM p_submitted_at
    AND d.reviewed_at IS NOT DISTINCT FROM p_reviewed_at;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'المسودة لم تعد متاحة أو تغيّرت حالتها. يرجى تحديث القائمة.';
  END IF;
END;
$$;

REVOKE ALL ON FUNCTION public.delete_drilling_draft(bigint, timestamptz, timestamptz, timestamptz)
FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.delete_drilling_draft(bigint, timestamptz, timestamptz, timestamptz)
TO authenticated;

COMMIT;
