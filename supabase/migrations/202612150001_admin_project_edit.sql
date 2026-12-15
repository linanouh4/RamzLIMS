BEGIN;

CREATE OR REPLACE FUNCTION public.admin_update_project(
  p_project_id bigint, p_fields jsonb, p_expected_client_id bigint
)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  existing_project public.projects%ROWTYPE;
  new_fields record;
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM public.users u
    WHERE u.auth_user_id = (SELECT auth.uid()) AND lower(btrim(u.role)) = 'admin'
  ) THEN
    RAISE EXCEPTION 'هذه العملية متاحة لحساب الإدارة فقط.' USING ERRCODE = '42501';
  END IF;

  SELECT p.* INTO existing_project FROM public.projects p WHERE p.id = p_project_id FOR UPDATE;
  IF NOT FOUND OR existing_project.client_id IS DISTINCT FROM p_expected_client_id THEN
    RAISE EXCEPTION 'المشروع غير موجود أو تغيّر العميل. يرجى تحديث الصفحة.';
  END IF;

  SELECT * INTO new_fields FROM jsonb_to_record(p_fields) AS fields(
    project_name text, project_number text, location text, project_status text,
    description text, client_id bigint
  );
  IF nullif(btrim(new_fields.project_name), '') IS NULL
     OR (new_fields.project_status IS DISTINCT FROM existing_project.project_status
       AND (new_fields.project_status IS NULL OR new_fields.project_status NOT IN ('Active', 'Completed', 'On Hold'))) THEN
    RAISE EXCEPTION 'يرجى إدخال اسم المشروع واختيار حالة صحيحة.';
  END IF;

  IF new_fields.client_id IS DISTINCT FROM existing_project.client_id AND NOT EXISTS (
    SELECT 1 FROM public.clients c
    WHERE c.id = new_fields.client_id AND c.branch_id IS NOT DISTINCT FROM existing_project.branch_id
  ) THEN
    RAISE EXCEPTION 'اختر عميلاً من الفرع نفسه.';
  END IF;

  UPDATE public.projects SET
    project_name = btrim(new_fields.project_name), project_number = btrim(new_fields.project_number),
    location = btrim(new_fields.location), project_status = new_fields.project_status,
    description = btrim(new_fields.description), client_id = new_fields.client_id
  WHERE id = p_project_id;
END;
$$;

REVOKE ALL ON FUNCTION public.admin_update_project(bigint, jsonb, bigint) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.admin_update_project(bigint, jsonb, bigint) TO authenticated;

COMMIT;
