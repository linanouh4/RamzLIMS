BEGIN;

CREATE FUNCTION public.admin_edit_approved_quotation(
  p_quotation_id bigint, p_expected_version integer, p_header jsonb, p_items jsonb
)
RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM public.users
    WHERE id = 1 AND auth_user_id = auth.uid() AND lower(btrim(role)) = 'admin'
  ) THEN
    RAISE EXCEPTION 'تعديل العرض المعتمد متاح للأدمن الرئيسي.' USING ERRCODE = '42501';
  END IF;

  UPDATE public.quotations
  SET status = 'Draft', approved_by = NULL, approved_at = NULL,
      approval_signature = NULL, approval_company_stamp = NULL
  WHERE id = p_quotation_id AND draft_version = p_expected_version AND status = 'Approved';

  IF NOT FOUND THEN
    RAISE EXCEPTION 'تغيّر العرض. يرجى تحديث الصفحة ثم إعادة المحاولة.';
  END IF;

  RETURN public.update_quotation_draft(p_quotation_id, p_expected_version, p_header, p_items);
END;
$$;

CREATE FUNCTION public.admin_delete_quotation(
  p_quotation_id bigint, p_expected_version integer, p_expected_status text
)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM public.users
    WHERE id = 1 AND auth_user_id = auth.uid() AND lower(btrim(role)) = 'admin'
  ) THEN
    RAISE EXCEPTION 'حذف عرض السعر متاح للأدمن الرئيسي.' USING ERRCODE = '42501';
  END IF;

  DELETE FROM public.quotations
  WHERE id = p_quotation_id AND draft_version = p_expected_version AND status = p_expected_status;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'تغيّر العرض أو حُذف. يرجى تحديث الصفحة.';
  END IF;

  DELETE FROM public.ramz_notifications
  WHERE target_id = p_quotation_id AND link = '/quotations/' || p_quotation_id::text
    AND kind IN ('quotations', 'quotation_items', 'quotation_approved');
END;
$$;

REVOKE ALL ON FUNCTION public.admin_edit_approved_quotation(bigint,integer,jsonb,jsonb),
  public.admin_delete_quotation(bigint,integer,text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.admin_edit_approved_quotation(bigint,integer,jsonb,jsonb),
  public.admin_delete_quotation(bigint,integer,text) TO authenticated;

COMMIT;
