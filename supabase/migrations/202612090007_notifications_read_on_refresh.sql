BEGIN;

CREATE OR REPLACE FUNCTION public.ramz_mark_inbox_read(p_branch_id bigint)
RETURNS void
LANGUAGE sql SECURITY DEFINER SET search_path = ''
AS $$
  UPDATE public.ramz_notifications AS notice
  SET read_at = now()
  WHERE notice.recipient_id = (SELECT auth.uid())
    AND notice.read_at IS NULL
    AND (p_branch_id IS NULL OR notice.branch_id = p_branch_id)
    AND public.ramz_can_read_notice(notice.staff_id, notice.recipient_role, notice.home_branch_id);
$$;

REVOKE ALL ON FUNCTION public.ramz_mark_inbox_read(bigint) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.ramz_mark_inbox_read(bigint) TO authenticated;

COMMIT;
