BEGIN;

ALTER TABLE public.contracts ADD COLUMN ramz_created_by bigint REFERENCES public.users(id) ON DELETE SET NULL;

CREATE FUNCTION public.ramz_record_contract_creator()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
BEGIN
  IF TG_OP = 'UPDATE' THEN
    -- Retain creator attribution; allow the foreign key to clear it when that user is deleted.
    IF NEW.ramz_created_by IS NOT NULL OR EXISTS (
      SELECT 1 FROM public.users u WHERE u.id = OLD.ramz_created_by
    ) THEN
      NEW.ramz_created_by := OLD.ramz_created_by;
    END IF;
  ELSE
    SELECT u.id INTO NEW.ramz_created_by
    FROM public.users u WHERE u.auth_user_id = auth.uid();
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER ramz_record_contract_creator BEFORE INSERT OR UPDATE OF ramz_created_by ON public.contracts
FOR EACH ROW EXECUTE FUNCTION public.ramz_record_contract_creator();

CREATE TABLE public.ramz_request_revisions (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  branch_request_id bigint REFERENCES public.branch_requests(id) ON DELETE CASCADE,
  advance_id bigint REFERENCES public.branch_advances(id) ON DELETE CASCADE,
  contract_id bigint REFERENCES public.contracts(id) ON DELETE CASCADE,
  branch_id bigint NOT NULL REFERENCES public.branches(id),
  reviewer_id bigint REFERENCES public.users(id) ON DELETE SET NULL,
  assignee_id bigint REFERENCES public.users(id) ON DELETE SET NULL,
  reviewer_name text NOT NULL,
  assignee_name text NOT NULL,
  note text NOT NULL CHECK (char_length(btrim(note)) BETWEEN 1 AND 2000),
  returned_at timestamptz NOT NULL DEFAULT now(),
  reply text CHECK (char_length(btrim(reply)) BETWEEN 1 AND 2000),
  resubmitted_at timestamptz,
  CHECK (num_nonnulls(branch_request_id, advance_id, contract_id) = 1),
  CHECK ((reply IS NULL) = (resubmitted_at IS NULL))
);
CREATE INDEX ramz_revisions_request ON public.ramz_request_revisions(branch_request_id);
CREATE INDEX ramz_revisions_advance ON public.ramz_request_revisions(advance_id);
CREATE INDEX ramz_revisions_contract ON public.ramz_request_revisions(contract_id);
CREATE UNIQUE INDEX ramz_one_open_request_revision ON public.ramz_request_revisions(branch_request_id)
WHERE resubmitted_at IS NULL AND branch_request_id IS NOT NULL;
CREATE UNIQUE INDEX ramz_one_open_advance_revision ON public.ramz_request_revisions(advance_id)
WHERE resubmitted_at IS NULL AND advance_id IS NOT NULL;
CREATE UNIQUE INDEX ramz_one_open_contract_revision ON public.ramz_request_revisions(contract_id)
WHERE resubmitted_at IS NULL AND contract_id IS NOT NULL;

CREATE FUNCTION public.ramz_can_read_request_revision(p_branch bigint, p_assignee bigint, p_contract boolean)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = ''
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.users u WHERE u.auth_user_id = (SELECT auth.uid()) AND (
      (u.id = 1 AND lower(btrim(u.role)) = 'admin')
      OR (NOT p_contract AND lower(btrim(u.role)) IN ('accountant', 'lab_manager'))
      OR (p_contract AND u.id = 4 AND u.branch_id = p_branch AND p_branch = 1 AND lower(btrim(u.role)) = 'technical_manager')
      OR (u.id = p_assignee AND u.branch_id = p_branch AND (
        lower(btrim(u.role)) = 'branch_manager'
        OR (p_contract AND lower(btrim(u.role)) = 'technical_manager')
      ))
    )
  );
$$;

ALTER TABLE public.ramz_request_revisions ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.ramz_request_revisions FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.ramz_request_revisions TO authenticated;
CREATE POLICY ramz_request_revisions_read ON public.ramz_request_revisions
  FOR SELECT TO authenticated USING (public.ramz_can_read_request_revision(branch_id, assignee_id, contract_id IS NOT NULL));

CREATE FUNCTION public.ramz_notify_revision_staff(p_staff bigint, p_branch bigint, p_kind text, p_target bigint, p_link text)
RETURNS void LANGUAGE sql SECURITY DEFINER SET search_path = ''
AS $$
  WITH notices AS (
    INSERT INTO public.ramz_notifications
      (recipient_id, staff_id, recipient_role, home_branch_id, branch_id, kind, target_id, link)
    SELECT u.auth_user_id, u.id, lower(btrim(u.role)), u.branch_id, p_branch, p_kind, p_target, p_link
    FROM public.users u
    WHERE u.id = p_staff AND u.auth_user_id IS NOT NULL
    ON CONFLICT DO NOTHING
    RETURNING id, recipient_id
  )
  INSERT INTO public.ramz_push_deliveries (notification_id, device_id)
  SELECT n.id, d.id FROM notices n JOIN public.ramz_push_devices d ON d.recipient_id = n.recipient_id;
$$;

CREATE FUNCTION public.ramz_return_for_revision(p_kind text, p_id bigint, p_note text)
RETURNS bigint LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  actor public.users%ROWTYPE := public.branch_advance_actor();
  assignee public.users%ROWTYPE;
  request_branch bigint;
  target_staff bigint;
  request_link text;
  revision_id bigint;
BEGIN
  IF p_id IS NULL OR p_kind IS NULL OR p_kind NOT IN ('request', 'advance', 'contract')
    OR coalesce(char_length(btrim(p_note)),0) NOT BETWEEN 1 AND 2000 THEN
    RAISE EXCEPTION 'حدّدي المعاملة واكتبي ملاحظة الاستكمال.';
  END IF;

  IF NOT coalesce((actor.id = 1 AND actor.role = 'admin')
    OR (p_kind <> 'contract' AND actor.role IN ('accountant','lab_manager'))
    OR (p_kind = 'contract' AND actor.id = 4 AND actor.role = 'technical_manager' AND actor.branch_id = 1), false) THEN
    RAISE EXCEPTION 'إرجاع المعاملة متاح للمراجع المخوّل فقط.' USING ERRCODE = '42501';
  END IF;

  CASE p_kind
    WHEN 'request' THEN
      SELECT branch_id, requested_by INTO request_branch, target_staff
      FROM public.branch_requests WHERE id = p_id AND status IN ('pending', 'review') FOR UPDATE;
      request_link := '/branch-requests';
    WHEN 'advance' THEN
      SELECT branch_id, requester_id INTO request_branch, target_staff
      FROM public.branch_advances WHERE id = p_id AND lab_manager_at IS NULL FOR UPDATE;
      request_link := '/branch-advances';
    WHEN 'contract' THEN
      SELECT branch_id, ramz_created_by INTO request_branch, target_staff
      FROM public.contracts
      WHERE id = p_id AND status IS DISTINCT FROM 'Finalized'
        AND (actor.role = 'admin' OR branch_id = actor.branch_id) FOR UPDATE;
      request_link := '/contracts';
  END CASE;
  IF request_branch IS NULL OR (p_kind = 'contract' AND EXISTS (
    SELECT 1 FROM public.contract_signing s WHERE s.contract_id = p_id AND s.status = 'Finalized'
  )) THEN
    RAISE EXCEPTION 'المعاملة غير متاحة للإرجاع في حالتها الحالية.';
  END IF;

  SELECT * INTO assignee FROM public.users WHERE id = target_staff AND branch_id = request_branch
    AND auth_user_id IS NOT NULL AND id <> actor.id AND (
      lower(btrim(role)) = 'branch_manager'
      OR (p_kind = 'contract' AND lower(btrim(role)) = 'technical_manager')
    );

  -- Older contracts without a known creator go to the branch manager if the branch has one.
  IF assignee.id IS NULL AND p_kind = 'contract' THEN
    SELECT u.* INTO assignee FROM public.users u
    WHERE u.id = (
      SELECT min(b.id) FROM public.users b
      WHERE b.branch_id = request_branch AND lower(btrim(b.role)) = 'branch_manager'
        AND b.auth_user_id IS NOT NULL AND b.id <> actor.id
      HAVING count(*) = 1
    );
  END IF;
  IF assignee.id IS NULL THEN RAISE EXCEPTION 'لا يوجد مقدّم طلب مؤهّل ومربوط بحساب في هذا الفرع.'; END IF;

  INSERT INTO public.ramz_request_revisions
    (branch_request_id, advance_id, contract_id, branch_id, reviewer_id, assignee_id, reviewer_name, assignee_name, note)
  VALUES (
    CASE WHEN p_kind = 'request' THEN p_id END, CASE WHEN p_kind = 'advance' THEN p_id END,
    CASE WHEN p_kind = 'contract' THEN p_id END, request_branch, actor.id, assignee.id,
    coalesce(nullif(btrim(actor.full_name),''),actor.username,'المراجع'),
    coalesce(nullif(btrim(assignee.full_name),''),assignee.username,'الموظف'), btrim(p_note)
  ) RETURNING id INTO revision_id;
  PERFORM public.ramz_notify_revision_staff(assignee.id, request_branch, 'revision_requested', revision_id, request_link || '?revision=' || revision_id);
  RETURN revision_id;
EXCEPTION WHEN unique_violation THEN
  RAISE EXCEPTION 'هذه المعاملة بانتظار الاستكمال بالفعل.';
END;
$$;

CREATE FUNCTION public.ramz_resubmit_revision(p_id bigint, p_reply text, p_changes jsonb)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  actor public.users%ROWTYPE := public.branch_advance_actor();
  item public.ramz_request_revisions%ROWTYPE;
  request_link text;
  new_amount numeric;
BEGIN
  SELECT * INTO item FROM public.ramz_request_revisions WHERE id = p_id AND resubmitted_at IS NULL;
  IF NOT FOUND OR item.assignee_id IS DISTINCT FROM actor.id OR item.branch_id IS DISTINCT FROM actor.branch_id
    OR NOT coalesce(actor.role = 'branch_manager' OR (item.contract_id IS NOT NULL AND actor.role = 'technical_manager'), false) THEN
    RAISE EXCEPTION 'إعادة الإرسال متاحة للموظف المكلّف بالاستكمال.' USING ERRCODE = '42501';
  END IF;
  IF coalesce(char_length(btrim(p_reply)),0) NOT BETWEEN 1 AND 2000 THEN
    RAISE EXCEPTION 'اكتبي رد الاستكمال.';
  END IF;

  -- Lock the parent first, in the same order as the return action and approval guards.
  IF item.branch_request_id IS NOT NULL THEN
    PERFORM 1 FROM public.branch_requests WHERE id = item.branch_request_id AND branch_id = item.branch_id
      AND requested_by = actor.id AND status IN ('pending','review') FOR UPDATE;
    request_link := '/branch-requests';
  ELSIF item.advance_id IS NOT NULL THEN
    PERFORM 1 FROM public.branch_advances WHERE id = item.advance_id AND branch_id = item.branch_id
      AND requester_id = actor.id AND lab_manager_at IS NULL FOR UPDATE;
    request_link := '/branch-advances';
  ELSE
    PERFORM 1 FROM public.contracts WHERE id = item.contract_id AND branch_id = item.branch_id
      AND status IS DISTINCT FROM 'Finalized' FOR UPDATE;
    request_link := '/contracts';
  END IF;
  IF NOT FOUND THEN RAISE EXCEPTION 'تغيّرت حالة المعاملة. حدّثي الصفحة.'; END IF;

  UPDATE public.ramz_request_revisions SET reply = btrim(p_reply), resubmitted_at = clock_timestamp()
    WHERE id = item.id AND assignee_id = actor.id AND resubmitted_at IS NULL;
  IF NOT FOUND THEN RAISE EXCEPTION 'تمت إعادة الإرسال مسبقًا.'; END IF;

  IF item.branch_request_id IS NOT NULL THEN
    UPDATE public.branch_requests SET
      category = p_changes->>'category', title = btrim(p_changes->>'title'), description = btrim(p_changes->>'description'),
      urgent = coalesce((p_changes->>'urgent')::boolean,false), status = 'pending', decision_note = NULL,
      accountant_approved_by = NULL, accountant_approved_name = NULL, accountant_approved_at = NULL,
      lab_approved_by = NULL, lab_approved_name = NULL, lab_approved_at = NULL,
      updated_by = actor.id, updated_at = clock_timestamp()
    WHERE id = item.branch_request_id;
  ELSIF item.advance_id IS NOT NULL THEN
    new_amount := (p_changes->>'amount')::numeric;
    IF new_amount IS NULL OR new_amount <= 0 OR new_amount >= 10000000000 OR new_amount <> round(new_amount,2)
      OR coalesce(char_length(btrim(p_changes->>'purpose')),0) NOT BETWEEN 1 AND 2000 THEN
      RAISE EXCEPTION 'راجعي المبلغ والغرض من صرف العهدة.';
    END IF;
    IF nullif(btrim(actor.signature),'') IS NULL THEN RAISE EXCEPTION 'أضيفي التوقيع إلى حساب مقدّم الطلب أولًا.'; END IF;
    UPDATE public.branch_advances SET amount = new_amount, purpose = btrim(p_changes->>'purpose'),
      requester_signature = actor.signature, requester_name = coalesce(nullif(btrim(actor.full_name),''),actor.username),
      accountant_id = NULL, accountant_name = NULL, accountant_signature = NULL, accountant_at = NULL,
      lab_manager_id = NULL, lab_manager_name = NULL, lab_manager_signature = NULL, lab_manager_at = NULL
    WHERE id = item.advance_id;
  END IF;

  request_link := request_link || '?revision=' || item.id;
  PERFORM public.ramz_notify_revision_staff(item.reviewer_id, item.branch_id, 'revision_resubmitted', item.id, request_link);
  IF item.contract_id IS NULL THEN
    PERFORM public.ramz_notify_branch(item.branch_id, 'revision_resubmitted', item.id, request_link,
      ARRAY[]::text[], ARRAY['accountant'], NULL, false);
  END IF;
END;
$$;

CREATE FUNCTION public.ramz_hold_approval_during_revision()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  blocked boolean := false;
BEGIN
  CASE TG_TABLE_NAME
    WHEN 'branch_requests' THEN
      IF NEW.status NOT IN ('pending', 'review') OR NEW.accountant_approved_at IS DISTINCT FROM OLD.accountant_approved_at
        OR NEW.lab_approved_at IS DISTINCT FROM OLD.lab_approved_at THEN
        blocked := EXISTS (SELECT 1 FROM public.ramz_request_revisions r WHERE r.branch_request_id = OLD.id AND r.resubmitted_at IS NULL);
      END IF;
    WHEN 'branch_advances' THEN
      IF NEW.accountant_at IS DISTINCT FROM OLD.accountant_at OR NEW.lab_manager_at IS DISTINCT FROM OLD.lab_manager_at THEN
        blocked := EXISTS (SELECT 1 FROM public.ramz_request_revisions r WHERE r.advance_id = OLD.id AND r.resubmitted_at IS NULL);
      END IF;
    WHEN 'contract_signing' THEN
      IF TG_OP = 'INSERT' OR NEW.status IS DISTINCT FROM 'Opened' THEN
        PERFORM 1 FROM public.contracts WHERE id = NEW.contract_id FOR UPDATE;
        blocked := EXISTS (SELECT 1 FROM public.ramz_request_revisions r WHERE r.contract_id = NEW.contract_id AND r.resubmitted_at IS NULL);
      END IF;
  END CASE;
  IF blocked THEN RAISE EXCEPTION 'المعاملة بانتظار الاستكمال وإعادة الإرسال.'; END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER ramz_hold_request_approval BEFORE UPDATE ON public.branch_requests
 FOR EACH ROW EXECUTE FUNCTION public.ramz_hold_approval_during_revision();
CREATE TRIGGER ramz_hold_advance_approval BEFORE UPDATE ON public.branch_advances
 FOR EACH ROW EXECUTE FUNCTION public.ramz_hold_approval_during_revision();
CREATE TRIGGER ramz_hold_contract_approval BEFORE INSERT OR UPDATE OF status ON public.contract_signing
 FOR EACH ROW EXECUTE FUNCTION public.ramz_hold_approval_during_revision();

REVOKE ALL ON FUNCTION public.ramz_record_contract_creator(), public.ramz_notify_revision_staff(bigint,bigint,text,bigint,text),
 public.ramz_hold_approval_during_revision(), public.ramz_can_read_request_revision(bigint,bigint,boolean),
 public.ramz_return_for_revision(text,bigint,text), public.ramz_resubmit_revision(bigint,text,jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.ramz_can_read_request_revision(bigint,bigint,boolean),
 public.ramz_return_for_revision(text,bigint,text), public.ramz_resubmit_revision(bigint,text,jsonb) TO authenticated;

COMMIT;
