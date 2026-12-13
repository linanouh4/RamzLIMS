BEGIN;

ALTER TABLE public.external_test_requests ADD COLUMN customer_approval_attachment_path text;

INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES ('ramz-external-approval', 'ramz-external-approval', false, 10485760,
  ARRAY['image/png','image/jpeg','image/webp','application/pdf','application/msword','application/vnd.openxmlformats-officedocument.wordprocessingml.document']);

CREATE FUNCTION public.qf70102_approval_file_access(p_path text, p_action text)
RETURNS boolean LANGUAGE plpgsql STABLE SECURITY INVOKER SET search_path = ''
AS $$
BEGIN
  IF auth.uid() IS NULL OR p_path IS NULL
     OR p_path !~ '^[1-9][0-9]{0,17}/[0-9a-f-]{36}/[0-9a-f-]{36}\.(png|jpg|webp|pdf|doc|docx)$' THEN
    RETURN false;
  END IF;
  RETURN EXISTS (
    SELECT 1
    FROM public.external_test_requests r
    JOIN public.users u ON u.auth_user_id = (SELECT auth.uid())
    WHERE r.id = split_part(p_path,'/',1)::bigint
      AND CASE p_action
        WHEN 'linked' THEN r.customer_approval_attachment_path = p_path
          AND lower(btrim(u.role)) IN ('admin','technical_manager','branch_manager','reception','accountant','quality_manager','lab_manager')
        WHEN 'upload' THEN split_part(p_path,'/',2) = auth.uid()::text
          AND lower(btrim(u.role)) IN ('admin','technical_manager','branch_manager','reception')
          AND r.customer_approval_status = 'Pending' AND r.lab_manager_approval_status IS DISTINCT FROM 'Approved'
        WHEN 'unlinked' THEN split_part(p_path,'/',2) = auth.uid()::text
          AND r.customer_approval_attachment_path IS DISTINCT FROM p_path
        ELSE false END
  );
END;
$$;

REVOKE ALL ON FUNCTION public.qf70102_approval_file_access(text,text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.qf70102_approval_file_access(text,text) TO anon, authenticated;

CREATE POLICY ramz_external_approval_read ON storage.objects FOR SELECT TO authenticated
  USING (bucket_id = 'ramz-external-approval' AND (
    public.qf70102_approval_file_access(name,'linked')
    OR (owner_id = (SELECT auth.uid()::text) AND public.qf70102_approval_file_access(name,'unlinked'))
  ));
CREATE POLICY ramz_external_approval_read_scope ON storage.objects AS RESTRICTIVE FOR SELECT TO PUBLIC
  USING (bucket_id <> 'ramz-external-approval' OR public.qf70102_approval_file_access(name,'linked')
    OR (owner_id = (SELECT auth.uid()::text) AND public.qf70102_approval_file_access(name,'unlinked')));
CREATE POLICY ramz_external_approval_insert ON storage.objects FOR INSERT TO authenticated
  WITH CHECK (bucket_id = 'ramz-external-approval' AND public.qf70102_approval_file_access(name,'upload'));
CREATE POLICY ramz_external_approval_insert_scope ON storage.objects AS RESTRICTIVE FOR INSERT TO PUBLIC
  WITH CHECK (bucket_id <> 'ramz-external-approval' OR public.qf70102_approval_file_access(name,'upload'));
CREATE POLICY ramz_external_approval_no_overwrite ON storage.objects AS RESTRICTIVE FOR UPDATE TO PUBLIC
  USING (bucket_id <> 'ramz-external-approval') WITH CHECK (bucket_id <> 'ramz-external-approval');
CREATE POLICY ramz_external_approval_cleanup ON storage.objects FOR DELETE TO authenticated
  USING (bucket_id = 'ramz-external-approval' AND owner_id = (SELECT auth.uid()::text)
    AND public.qf70102_approval_file_access(name,'unlinked'));
CREATE POLICY ramz_external_approval_delete_scope ON storage.objects AS RESTRICTIVE FOR DELETE TO PUBLIC
  USING (bucket_id <> 'ramz-external-approval' OR (owner_id = (SELECT auth.uid()::text)
    AND public.qf70102_approval_file_access(name,'unlinked')));

CREATE FUNCTION public.qf70102_guard_approval_attachment()
RETURNS trigger LANGUAGE plpgsql SET search_path = ''
AS $$
DECLARE
  path text := NEW.customer_approval_attachment_path;
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF path IS NOT NULL THEN RAISE EXCEPTION 'يُرفق دليل الموافقة عند تسجيل موافقة العميل.'; END IF;
    RETURN NEW;
  END IF;

  IF NEW.customer_approval_status = 'Pending'
    AND current_user = 'postgres'
    AND current_setting('ramzlims.qf70102_admin_reset',true) = 'on' THEN
    NEW.customer_approval_attachment_path := NULL;
    RETURN NEW;
  END IF;
  IF path IS NOT DISTINCT FROM OLD.customer_approval_attachment_path THEN RETURN NEW; END IF;

  IF OLD.customer_approval_status IS DISTINCT FROM 'Pending'
     OR NEW.customer_approval_status IS DISTINCT FROM 'Approved'
     OR NEW.customer_approval_method IS NULL
     OR NEW.customer_approval_method NOT IN ('واتساب/بريد موثق','أمر شراء')
     OR path IS NULL
     OR split_part(path,'/',1) IS DISTINCT FROM OLD.id::text
     OR NOT public.qf70102_approval_file_access(path,'upload')
     OR NOT EXISTS (
       SELECT 1 FROM storage.objects o WHERE o.bucket_id = 'ramz-external-approval'
         AND o.name = path AND o.owner_id = auth.uid()::text
     ) THEN
    RAISE EXCEPTION 'تعذّر ربط المرفق بالموافقة. يلزم رفع ملف صالح لهذا الطلب قبل التسجيل.';
  END IF;
  IF nullif(btrim(NEW.customer_approval_evidence),'') IS NULL THEN
    NEW.customer_approval_evidence := 'دليل الموافقة مرفق في سجل الطلب.';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER a_qf70102_guard_approval_attachment
BEFORE INSERT OR UPDATE OF customer_approval_attachment_path, customer_approval_status ON public.external_test_requests
FOR EACH ROW EXECUTE FUNCTION public.qf70102_guard_approval_attachment();

REVOKE ALL ON FUNCTION public.qf70102_guard_approval_attachment() FROM PUBLIC, anon, authenticated;

COMMIT;
