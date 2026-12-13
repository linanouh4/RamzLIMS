BEGIN;

CREATE OR REPLACE FUNCTION public.ramz_notification_branch_counts()
RETURNS TABLE(branch_id bigint, unread_count bigint)
LANGUAGE sql STABLE SECURITY INVOKER SET search_path = ''
AS $$
  SELECT n.branch_id, count(*) FILTER (WHERE n.read_at IS NULL)
  FROM public.ramz_notifications n
  GROUP BY n.branch_id ORDER BY n.branch_id;
$$;

REVOKE ALL ON FUNCTION public.ramz_notification_branch_counts() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.ramz_notification_branch_counts() TO authenticated;

COMMIT;
