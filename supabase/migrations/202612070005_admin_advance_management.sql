BEGIN;

ALTER TABLE public.branch_advances ADD COLUMN record_revision bigint NOT NULL DEFAULT 1;

CREATE OR REPLACE FUNCTION public.can_read_branch_advance(p_branch bigint)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = ''
AS $$
  SELECT count(*) = 1 AND coalesce(bool_and(
    lower(trim(u.role)) IN ('admin', 'accountant', 'lab_manager')
    OR (lower(trim(u.role)) = 'branch_manager' AND u.branch_id = p_branch)
  ), false)
  FROM public.users u WHERE u.auth_user_id = auth.uid();
$$;

CREATE FUNCTION public.guard_branch_advance_revision()
RETURNS trigger LANGUAGE plpgsql SET search_path = ''
AS $$
BEGIN
  IF ((NEW.accountant_at IS NOT NULL AND NEW.accountant_at IS DISTINCT FROM OLD.accountant_at)
      OR (NEW.lab_manager_at IS NOT NULL AND NEW.lab_manager_at IS DISTINCT FROM OLD.lab_manager_at))
    AND nullif(btrim(NEW.requester_signature), '') IS NULL THEN
    RAISE EXCEPTION 'يجب أن يوقّع مقدّم الطلب على تفاصيل العهدة أولًا.';
  END IF;
  NEW.record_revision := OLD.record_revision + 1;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.guard_branch_advance_revision() FROM PUBLIC, anon, authenticated;
CREATE TRIGGER guard_branch_advance_revision BEFORE UPDATE ON public.branch_advances
  FOR EACH ROW EXECUTE FUNCTION public.guard_branch_advance_revision();

CREATE FUNCTION public.guard_expense_advance_revision()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  approved_at timestamptz;
BEGIN
  IF NEW.advance_id IS NULL THEN RETURN NEW; END IF;
  SELECT lab_manager_at INTO approved_at FROM public.branch_advances
  WHERE id = NEW.advance_id AND branch_id = NEW.branch_id FOR KEY SHARE;
  IF NOT FOUND OR approved_at IS NULL THEN
    RAISE EXCEPTION 'ربط المصروف متاح بعهدة معتمدة من نفس الفرع.';
  END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.guard_expense_advance_revision() FROM PUBLIC, anon, authenticated;
CREATE TRIGGER a_guard_expense_advance_revision BEFORE INSERT OR UPDATE OF advance_id, branch_id ON public.branch_expenses
  FOR EACH ROW EXECUTE FUNCTION public.guard_expense_advance_revision();

CREATE FUNCTION public.admin_manage_branch_advance(
  p_id bigint, p_revision bigint, p_delete boolean,
  p_amount numeric DEFAULT NULL, p_purpose text DEFAULT NULL
)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  advance public.branch_advances%ROWTYPE;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.users
    WHERE auth_user_id = auth.uid() AND lower(trim(role)) = 'admin') THEN
    RAISE EXCEPTION 'إدارة العهد متاحة للأدمن فقط.' USING ERRCODE = '42501';
  END IF;

  SELECT * INTO advance FROM public.branch_advances WHERE id = p_id FOR UPDATE;
  IF NOT FOUND OR advance.record_revision IS DISTINCT FROM p_revision THEN
    RAISE EXCEPTION 'تغيّرت العهدة أو حُذفت. يرجى تحديث الصفحة.';
  END IF;
  IF p_delete IS NOT TRUE THEN
    IF p_amount IS NULL OR p_amount <= 0 OR p_amount >= 10000000000 OR p_amount <> round(p_amount, 2)
      OR coalesce(length(btrim(p_purpose)), 0) NOT BETWEEN 1 AND 2000 THEN
      RAISE EXCEPTION 'يرجى إدخال مبلغ موجب والغرض من الصرف.';
    END IF;
    IF ROW(advance.amount, advance.purpose) IS NOT DISTINCT FROM ROW(p_amount, btrim(p_purpose)) THEN
      RETURN;
    END IF;
    IF NOT EXISTS (SELECT 1 FROM public.users
      WHERE id = advance.requester_id AND branch_id = advance.branch_id AND lower(trim(role)) = 'branch_manager') THEN
      RAISE EXCEPTION 'يتعذّر إعادة التوقيع لأن مقدّم الطلب لم يعد مديرًا لهذا الفرع.';
    END IF;
  END IF;
  IF EXISTS (SELECT 1 FROM public.branch_expenses WHERE advance_id = advance.id AND branch_id = advance.branch_id) THEN
    RAISE EXCEPTION 'العهدة مرتبطة بمصروفات. يجب مراجعة ارتباطاتها قبل تعديلها أو حذفها.';
  END IF;

  IF p_delete IS TRUE THEN
    DELETE FROM public.branch_advances WHERE id = advance.id;
    DELETE FROM public.ramz_notifications WHERE target_id = advance.id AND link = '/branch-advances'
      AND kind IN ('branch_advances', 'advance_accounted', 'advance_approved', 'advance_edited', 'advance_resigned');
    RETURN;
  END IF;

  UPDATE public.branch_advances
  SET amount = p_amount, purpose = btrim(p_purpose), requester_signature = '',
      accountant_id = NULL, accountant_name = NULL, accountant_signature = NULL, accountant_at = NULL,
      lab_manager_id = NULL, lab_manager_name = NULL, lab_manager_signature = NULL, lab_manager_at = NULL
  WHERE id = advance.id;
  PERFORM public.ramz_notify_branch(advance.branch_id, 'advance_edited', advance.id,
    '/branch-advances', ARRAY['branch_manager'], ARRAY[]::text[], NULL, false);
END;
$$;

CREATE FUNCTION public.resign_branch_advance(p_id bigint, p_revision bigint)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  actor public.users%ROWTYPE := public.branch_advance_actor();
BEGIN
  IF actor.role IS DISTINCT FROM 'branch_manager' OR nullif(btrim(actor.signature), '') IS NULL THEN
    RAISE EXCEPTION 'يجب تسجيل توقيع مقدّم الطلب في حسابه قبل المتابعة.' USING ERRCODE = '42501';
  END IF;
  UPDATE public.branch_advances
  SET requester_signature = actor.signature, requester_name = coalesce(nullif(actor.full_name, ''), actor.username),
      requested_at = now()
  WHERE id = p_id AND record_revision = p_revision AND requester_id = actor.id AND branch_id = actor.branch_id
    AND nullif(btrim(requester_signature), '') IS NULL
    AND accountant_at IS NULL AND lab_manager_at IS NULL;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'تعذّر التوقيع. يرجى تحديث الطلب والتحقق من حالته.';
  END IF;
  PERFORM public.ramz_notify_branch(actor.branch_id, 'advance_resigned', p_id,
    '/branch-advances', ARRAY[]::text[], ARRAY['accountant'], NULL, false);
END;
$$;

CREATE FUNCTION public.approve_branch_advance(p_id bigint, p_stage text, p_revision bigint)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  actor public.users%ROWTYPE := public.branch_advance_actor();
  existing_revision bigint;
BEGIN
  IF NOT coalesce(
    (p_stage = 'accountant' AND actor.role = 'accountant')
    OR (p_stage = 'lab_manager' AND (actor.role = 'lab_manager' OR (actor.id = 1 AND actor.role = 'admin'))), false
  ) THEN
    RAISE EXCEPTION 'هذه الموافقة مخصصة للدور المسؤول عنها.' USING ERRCODE = '42501';
  END IF;
  SELECT record_revision INTO existing_revision FROM public.branch_advances WHERE id = p_id FOR UPDATE;
  IF NOT FOUND OR existing_revision IS DISTINCT FROM p_revision THEN
    RAISE EXCEPTION 'تغيّرت تفاصيل العهدة. يرجى تحديث الصفحة ومراجعة الطلب.';
  END IF;
  PERFORM public.approve_branch_advance(p_id, p_stage);
END;
$$;

REVOKE ALL ON FUNCTION public.admin_manage_branch_advance(bigint,bigint,boolean,numeric,text),
  public.resign_branch_advance(bigint,bigint), public.approve_branch_advance(bigint,text,bigint)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.admin_manage_branch_advance(bigint,bigint,boolean,numeric,text),
  public.resign_branch_advance(bigint,bigint), public.approve_branch_advance(bigint,text,bigint)
  TO authenticated;

COMMIT;
