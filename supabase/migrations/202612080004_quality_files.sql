BEGIN;

CREATE TABLE public.quality_documents (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  branch_id bigint NOT NULL REFERENCES public.branches(id),
  code text NOT NULL CHECK (length(code) BETWEEN 1 AND 80),
  current_version_id bigint,
  UNIQUE (branch_id, code)
);

CREATE TABLE public.quality_document_versions (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  document_id bigint NOT NULL REFERENCES public.quality_documents(id),
  title text NOT NULL CHECK (length(title) BETWEEN 1 AND 250),
  category text NOT NULL CHECK (category IN ('procedures', 'audit', 'competence', 'equipment', 'management')),
  revision text NOT NULL CHECK (length(revision) BETWEEN 1 AND 50),
  effective_on date NOT NULL,
  object_path text NOT NULL UNIQUE,
  original_name text NOT NULL CHECK (length(original_name) BETWEEN 1 AND 250),
  uploaded_by bigint NOT NULL REFERENCES public.users(id),
  uploaded_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (document_id, id)
);

CREATE UNIQUE INDEX quality_document_revision_unique
  ON public.quality_document_versions (document_id, lower(revision));
ALTER TABLE public.quality_documents ADD CONSTRAINT quality_current_version
  FOREIGN KEY (id, current_version_id) REFERENCES public.quality_document_versions (document_id, id);

ALTER TABLE public.quality_documents ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.quality_document_versions ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.quality_documents, public.quality_document_versions FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.quality_documents, public.quality_document_versions TO authenticated;

CREATE FUNCTION public.can_access_quality_files(p_branch bigint, p_upload boolean)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT p_branch IS NOT NULL AND count(*) = 1 AND coalesce(bool_and(
    (lower(trim(u.role)) = 'quality_manager'
      AND (u.branch_id = p_branch OR (u.id = 8 AND u.branch_id = 1 AND p_branch = 4)))
    OR (p_upload IS FALSE AND (
      (u.id = 1 AND lower(trim(u.role)) = 'admin')
      OR (lower(trim(u.role)) = 'technical_manager' AND u.branch_id = p_branch)
    ))
  ), false)
  FROM public.users u WHERE u.auth_user_id = (SELECT auth.uid());
$$;
REVOKE ALL ON FUNCTION public.can_access_quality_files(bigint, boolean) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.can_access_quality_files(bigint, boolean) TO authenticated;

CREATE POLICY quality_documents_read ON public.quality_documents
  FOR SELECT TO authenticated USING (public.can_access_quality_files(branch_id, false));

CREATE POLICY quality_versions_read ON public.quality_document_versions
  FOR SELECT TO authenticated USING (EXISTS (
    SELECT 1 FROM public.quality_documents d WHERE d.id = document_id
  ));

CREATE VIEW public.quality_file_catalog WITH (security_invoker = true) AS
SELECT d.id, d.branch_id, d.code, v.id AS version_id, v.title, v.category, v.revision,
  v.effective_on, v.object_path, v.original_name, v.uploaded_at
FROM public.quality_documents d JOIN public.quality_document_versions v
  ON v.document_id = d.id AND v.id = d.current_version_id;
REVOKE ALL ON public.quality_file_catalog FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.quality_file_catalog TO authenticated;

INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES ('ramz-quality-files', 'ramz-quality-files', false, 20971520, ARRAY[
  'application/pdf', 'application/msword', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  'application/vnd.ms-excel', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  'image/png', 'image/jpeg'
]);

CREATE FUNCTION public.quality_file_can_upload(p_path text)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT CASE WHEN p_path ~ '^[1-9][0-9]{0,17}/[0-9a-f-]{36}/[0-9a-f-]{36}\.(pdf|docx?|xlsx?|png|jpe?g)$'
    THEN split_part(p_path, '/', 2) = (SELECT auth.uid()::text)
      AND public.can_access_quality_files(split_part(p_path, '/', 1)::bigint, true)
    ELSE false
  END;
$$;

CREATE FUNCTION public.quality_file_can_download(p_path text)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.quality_document_versions v
    JOIN public.quality_documents d ON d.id = v.document_id
    WHERE v.object_path = p_path AND public.can_access_quality_files(d.branch_id, false)
  );
$$;

REVOKE ALL ON FUNCTION public.quality_file_can_upload(text), public.quality_file_can_download(text)
  FROM PUBLIC, anon, authenticated;
-- The restrictive bucket guards run even when another permissive policy exists.
GRANT EXECUTE ON FUNCTION public.quality_file_can_upload(text), public.quality_file_can_download(text)
  TO anon, authenticated;

CREATE POLICY quality_storage_download ON storage.objects
  FOR SELECT TO authenticated USING (bucket_id = 'ramz-quality-files' AND (
    public.quality_file_can_download(name) OR (owner_id = (SELECT auth.uid()::text) AND public.quality_file_can_upload(name))
  ));
CREATE POLICY quality_storage_download_scope ON storage.objects AS RESTRICTIVE
  FOR SELECT TO PUBLIC USING (bucket_id <> 'ramz-quality-files'
    OR public.quality_file_can_download(name) OR (owner_id = (SELECT auth.uid()::text) AND public.quality_file_can_upload(name)));

CREATE POLICY quality_storage_upload ON storage.objects
  FOR INSERT TO authenticated WITH CHECK (bucket_id = 'ramz-quality-files' AND public.quality_file_can_upload(name));
CREATE POLICY quality_storage_upload_scope ON storage.objects AS RESTRICTIVE
  FOR INSERT TO PUBLIC WITH CHECK (bucket_id <> 'ramz-quality-files' OR public.quality_file_can_upload(name));

CREATE POLICY quality_storage_no_overwrite ON storage.objects AS RESTRICTIVE
  FOR UPDATE TO PUBLIC USING (bucket_id <> 'ramz-quality-files') WITH CHECK (bucket_id <> 'ramz-quality-files');
CREATE POLICY quality_storage_keep_versions ON storage.objects AS RESTRICTIVE
  FOR DELETE TO PUBLIC USING (bucket_id <> 'ramz-quality-files');

CREATE FUNCTION public.register_quality_file(
  p_branch bigint, p_document bigint, p_code text, p_title text, p_category text,
  p_revision text, p_effective_on date, p_path text, p_original_name text
) RETURNS bigint
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  actor_id bigint;
  document_id bigint;
  version_id bigint;
  normalized_code text := upper(btrim(p_code));
  normalized_revision text := btrim(p_revision);
BEGIN
  IF NOT coalesce(public.quality_file_can_upload(p_path)
      AND split_part(p_path, '/', 1) = p_branch::text, false) THEN
    RAISE EXCEPTION 'رفع الملفات متاح لمدير الجودة ضمن فروعه المصرّح بها.' USING ERRCODE = '42501';
  END IF;

  -- Repeating registration after a successful upload returns the existing version.
  SELECT v.id INTO version_id FROM public.quality_document_versions v WHERE v.object_path = p_path;
  IF FOUND THEN RETURN version_id; END IF;

  IF NOT coalesce(length(normalized_code) BETWEEN 1 AND 80
      AND length(btrim(p_title)) BETWEEN 1 AND 250
      AND length(normalized_revision) BETWEEN 1 AND 50
      AND length(btrim(p_original_name)) BETWEEN 1 AND 250
      AND p_category IN ('procedures', 'audit', 'competence', 'equipment', 'management')
      AND isfinite(p_effective_on)
      AND lower(substring(p_original_name FROM '\.([a-zA-Z0-9]+)$')) = substring(p_path FROM '\.([a-z0-9]+)$'), false) THEN
    RAISE EXCEPTION 'راجعي بيانات الوثيقة واسم الملف.';
  END IF;

  SELECT id INTO STRICT actor_id FROM public.users WHERE auth_user_id = (SELECT auth.uid());
  PERFORM 1 FROM storage.objects o WHERE o.bucket_id = 'ramz-quality-files'
    AND o.name = p_path AND o.owner_id = (SELECT auth.uid()::text) FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'لم يُعثر على الملف المرفوع لهذا الحساب.'; END IF;

  SELECT v.id INTO version_id FROM public.quality_document_versions v WHERE v.object_path = p_path;
  IF FOUND THEN RETURN version_id; END IF;

  IF p_document IS NULL THEN
    INSERT INTO public.quality_documents (branch_id, code) VALUES (p_branch, normalized_code)
    ON CONFLICT (branch_id, code) DO NOTHING
    RETURNING id INTO document_id;
    IF NOT FOUND THEN RAISE EXCEPTION 'رقم الوثيقة موجود لهذا الفرع. افتحي الوثيقة واختاري إضافة إصدار.'; END IF;
  ELSE
    SELECT d.id INTO document_id FROM public.quality_documents d
    WHERE d.id = p_document AND d.branch_id = p_branch AND d.code = normalized_code
    FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'تعذّر العثور على الوثيقة في هذا الفرع.'; END IF;
  END IF;

  INSERT INTO public.quality_document_versions AS v (
    document_id, title, category, revision, effective_on, object_path, original_name, uploaded_by
  ) VALUES (
    document_id, btrim(p_title), p_category, normalized_revision, p_effective_on, p_path, btrim(p_original_name), actor_id
  ) RETURNING v.id INTO version_id;

  UPDATE public.quality_documents d SET current_version_id = version_id WHERE d.id = document_id;
  RETURN version_id;
EXCEPTION WHEN unique_violation THEN
  RAISE EXCEPTION 'رقم الإصدار مستخدم في هذه الوثيقة.' USING ERRCODE = '23505';
END;
$$;

REVOKE ALL ON FUNCTION public.register_quality_file(bigint, bigint, text, text, text, text, date, text, text)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.register_quality_file(bigint, bigint, text, text, text, text, date, text, text)
  TO authenticated;

COMMIT;
