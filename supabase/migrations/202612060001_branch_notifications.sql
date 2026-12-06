BEGIN;

CREATE TABLE public.ramz_notifications (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  recipient_id uuid NOT NULL,
  staff_id bigint NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  recipient_role text NOT NULL,
  home_branch_id bigint,
  branch_id bigint NOT NULL REFERENCES public.branches(id) ON DELETE CASCADE,
  kind text NOT NULL,
  target_id bigint NOT NULL,
  link text NOT NULL CHECK (link LIKE '/%' AND link NOT LIKE '//%'),
  transaction_id bigint NOT NULL DEFAULT txid_current(),
  created_at timestamptz NOT NULL DEFAULT now(),
  read_at timestamptz,
  UNIQUE (recipient_id, kind, target_id, transaction_id)
);
CREATE INDEX ramz_notifications_inbox ON public.ramz_notifications (recipient_id, id DESC);
CREATE INDEX ramz_notifications_unread ON public.ramz_notifications (recipient_id) WHERE read_at IS NULL;

CREATE TABLE public.ramz_push_devices (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  recipient_id uuid NOT NULL,
  endpoint text NOT NULL UNIQUE,
  p256dh text NOT NULL,
  secret_auth text NOT NULL
);
CREATE INDEX ramz_push_devices_recipient ON public.ramz_push_devices (recipient_id);

CREATE TABLE public.ramz_push_deliveries (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  notification_id bigint NOT NULL REFERENCES public.ramz_notifications(id) ON DELETE CASCADE,
  device_id bigint NOT NULL REFERENCES public.ramz_push_devices(id) ON DELETE CASCADE,
  due_at timestamptz NOT NULL DEFAULT now(),
  attempts integer NOT NULL DEFAULT 0,
  lease uuid,
  UNIQUE (notification_id, device_id)
);
CREATE INDEX ramz_push_deliveries_due ON public.ramz_push_deliveries (due_at, id);

ALTER TABLE public.ramz_notifications ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.ramz_push_devices ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.ramz_push_deliveries ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.ramz_notifications, public.ramz_push_devices, public.ramz_push_deliveries FROM PUBLIC, anon, authenticated;

CREATE FUNCTION public.ramz_current_notification_staff()
RETURNS SETOF public.users
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = ''
AS $$
  SELECT u.* FROM public.users AS u WHERE u.auth_user_id = (SELECT auth.uid());
$$;
REVOKE ALL ON FUNCTION public.ramz_current_notification_staff() FROM PUBLIC, anon, authenticated;

CREATE FUNCTION public.ramz_can_read_notice(p_staff_id bigint, p_role text, p_home bigint)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = ''
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.ramz_current_notification_staff() AS u
    WHERE u.id = p_staff_id AND lower(btrim(u.role)) = p_role
      AND u.branch_id IS NOT DISTINCT FROM p_home
  );
$$;
REVOKE ALL ON FUNCTION public.ramz_can_read_notice(bigint, text, bigint) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.ramz_can_read_notice(bigint, text, bigint) TO authenticated;
GRANT SELECT ON public.ramz_notifications TO authenticated;
CREATE POLICY ramz_notifications_read ON public.ramz_notifications FOR SELECT TO authenticated
USING (recipient_id = (SELECT auth.uid()) AND public.ramz_can_read_notice(staff_id, recipient_role, home_branch_id));

CREATE FUNCTION public.ramz_mark_notice_read(p_notice_id bigint)
RETURNS void LANGUAGE sql SECURITY DEFINER SET search_path = ''
AS $$
  UPDATE public.ramz_notifications SET read_at = now()
  WHERE id = p_notice_id AND recipient_id = auth.uid() AND read_at IS NULL
    AND public.ramz_can_read_notice(staff_id, recipient_role, home_branch_id);
$$;

CREATE FUNCTION public.ramz_save_push_device(p_endpoint text, p_p256dh text, p_auth text)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
BEGIN
  IF (SELECT count(*) FROM public.ramz_current_notification_staff()) <> 1 THEN
    RAISE EXCEPTION 'Push subscription requires a staff account.' USING ERRCODE = '42501';
  END IF;
  IF p_endpoint IS NULL OR length(p_endpoint) > 2048 OR p_endpoint !~
    '^https://(fcm\.googleapis\.com|android\.googleapis\.com|updates\.push\.services\.mozilla\.com|[a-z0-9-]+\.push\.apple\.com|[a-z0-9-]+\.notify\.windows\.com)/[^[:space:]]+$'
    OR p_p256dh IS NULL OR p_p256dh !~ '^[A-Za-z0-9_-]{87}$'
    OR p_auth IS NULL OR p_auth !~ '^[A-Za-z0-9_-]{22}$' THEN
    RAISE EXCEPTION 'Invalid push subscription.';
  END IF;
  -- A reused browser subscription gets a fresh device id, clearing any old deliveries.
  DELETE FROM public.ramz_push_devices
  WHERE endpoint = p_endpoint AND recipient_id IS DISTINCT FROM auth.uid();
  INSERT INTO public.ramz_push_devices (recipient_id, endpoint, p256dh, secret_auth)
  VALUES (auth.uid(), p_endpoint, p_p256dh, p_auth)
  ON CONFLICT (endpoint) DO UPDATE SET p256dh = EXCLUDED.p256dh, secret_auth = EXCLUDED.secret_auth
  WHERE ramz_push_devices.recipient_id = auth.uid();
  IF NOT FOUND THEN RAISE EXCEPTION 'Unable to register this device.'; END IF;
END;
$$;

CREATE FUNCTION public.ramz_remove_push_device(p_endpoint text)
RETURNS void LANGUAGE sql SECURITY DEFINER SET search_path = ''
AS $$
  DELETE FROM public.ramz_push_devices WHERE endpoint = p_endpoint AND recipient_id = auth.uid();
$$;

CREATE FUNCTION public.ramz_has_push_device(p_endpoint text)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = ''
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.ramz_push_devices WHERE endpoint = p_endpoint AND recipient_id = auth.uid()
  );
$$;

REVOKE ALL ON FUNCTION public.ramz_mark_notice_read(bigint), public.ramz_save_push_device(text,text,text),
  public.ramz_remove_push_device(text), public.ramz_has_push_device(text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.ramz_mark_notice_read(bigint), public.ramz_save_push_device(text,text,text),
  public.ramz_remove_push_device(text), public.ramz_has_push_device(text) TO authenticated;

CREATE FUNCTION public.ramz_notice_task_branch(p_task_id bigint)
RETURNS bigint LANGUAGE sql STABLE SECURITY DEFINER SET search_path = ''
AS $$
  SELECT coalesce(p.branch_id, t.task_number_branch_id, u.branch_id)
  FROM public.tasks AS t
  LEFT JOIN public.projects AS p ON p.id = t.project_id
  LEFT JOIN public.users AS u ON u.id = t.technician_id
  WHERE t.id = p_task_id;
$$;

CREATE FUNCTION public.ramz_notice_sample_branch(p_sample_id bigint)
RETURNS bigint LANGUAGE sql STABLE SECURITY DEFINER SET search_path = ''
AS $$
  SELECT coalesce(p.branch_id, c.branch_id)
  FROM public.samples AS s
  LEFT JOIN public.projects AS p ON p.id = s.project_id
  LEFT JOIN public.clients AS c ON c.id = s.client_id
  WHERE s.id = p_sample_id;
$$;

CREATE FUNCTION public.ramz_notify_branch(
  p_branch bigint, p_kind text, p_target bigint, p_link text,
  p_roles text[], p_company_roles text[], p_direct_staff bigint, p_include_admin boolean
)
RETURNS void LANGUAGE sql SECURITY DEFINER SET search_path = ''
AS $$
  WITH eligible AS (
    SELECT u.id, u.auth_user_id, u.branch_id, lower(btrim(u.role)) AS role
    FROM public.users AS u
    WHERE u.auth_user_id IS NOT NULL
  ), notices AS (
    INSERT INTO public.ramz_notifications
      (recipient_id, staff_id, recipient_role, home_branch_id, branch_id, kind, target_id, link)
    SELECT u.auth_user_id, u.id, u.role, u.branch_id, p_branch, p_kind, p_target,
      CASE WHEN p_kind = 'task_assigned' AND u.id = p_direct_staff AND u.role = 'technician'
        THEN '/technician' ELSE p_link END
    FROM eligible AS u
    JOIN public.branches AS b ON b.id = p_branch
    WHERE p_target IS NOT NULL
      AND (p_include_admin AND u.id = 1 AND u.role = 'admin'
        OR u.role = ANY (p_company_roles)
        OR (u.id = p_direct_staff AND u.role = 'technician')
        OR (u.role = ANY (p_roles) AND (
          u.branch_id = p_branch
          OR (u.id = 8 AND u.role = 'quality_manager' AND u.branch_id = 1 AND p_branch = 4)
        )))
    ON CONFLICT DO NOTHING
    RETURNING id, recipient_id
  )
  INSERT INTO public.ramz_push_deliveries (notification_id, device_id)
  SELECT n.id, d.id FROM notices AS n
  JOIN public.ramz_push_devices AS d ON d.recipient_id = n.recipient_id;
$$;

CREATE FUNCTION public.ramz_capture_branch_event()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  row_data jsonb := to_jsonb(NEW);
  prev jsonb := CASE WHEN TG_OP = 'UPDATE' THEN to_jsonb(OLD) ELSE '{}'::jsonb END;
  k text := TG_TABLE_NAME;
  record_id bigint := (row_data->>'id')::bigint;
  branch bigint := (row_data->>'branch_id')::bigint;
  project bigint := (row_data->>'project_id')::bigint;
  task bigint := (row_data->>'task_id')::bigint;
  sample bigint := (row_data->>'sample_id')::bigint;
  actor bigint;
  direct_staff bigint;
  dest text;
  roles text[] := ARRAY['branch_manager','technical_manager'];
  company text[] := ARRAY[]::text[];
  include_admin boolean := true;
BEGIN
  CASE TG_TABLE_NAME
    WHEN 'clients' THEN
      dest := '/clients/' || record_id;
      roles := ARRAY['branch_manager','technical_manager','quality_manager'];
    WHEN 'projects' THEN
      dest := '/projects/' || record_id;
    WHEN 'tests' THEN
      dest := '/tests';
    WHEN 'tasks' THEN
      task := record_id;
      IF TG_OP = 'INSERT' OR prev->>'technician_id' IS DISTINCT FROM row_data->>'technician_id' THEN
        k := 'task_assigned';
        direct_staff := (row_data->>'technician_id')::bigint;
        roles := ARRAY['branch_manager','technical_manager'];
        dest := coalesce('/projects/' || project, '/task-results');
      ELSIF prev->>'completed_at' IS NULL AND row_data->>'completed_at' IS NOT NULL THEN
        k := 'task_completed';
        roles := ARRAY['technical_manager'];
        dest := '/task-results';
      ELSE RETURN NEW;
      END IF;
    WHEN 'task_result_approvals' THEN
      record_id := task;
      dest := '/task-results';
      CASE row_data->>'stage'
        WHEN '1' THEN k := 'task_quality_review'; roles := ARRAY['quality_manager'];
        WHEN '2' THEN k := 'task_final_review'; roles := ARRAY[]::text[]; company := ARRAY['lab_manager'];
        ELSE k := 'task_approved'; roles := ARRAY['technical_manager','quality_manager','branch_manager'];
      END CASE;
    WHEN 'drilling_drafts' THEN
      record_id := task;
      dest := '/drilling-drafts';
      include_admin := false;
      roles := ARRAY['technical_manager'];
      IF TG_OP = 'INSERT' THEN
        k := 'drilling_ready';
      ELSIF prev->>'reviewed_at' IS NULL AND row_data->>'reviewed_at' IS NOT NULL THEN
        k := 'drilling_reviewed';
        actor := (row_data->>'submitted_by')::bigint;
      ELSIF prev->>'submitted_at' IS NULL AND row_data->>'submitted_at' IS NOT NULL THEN
        k := 'drilling_submitted';
        actor := 4;
      ELSE RETURN NEW;
      END IF;
      IF actor IS NOT NULL THEN
        WITH notice AS (
          INSERT INTO public.ramz_notifications
            (recipient_id, staff_id, recipient_role, home_branch_id, branch_id, kind, target_id, link)
          SELECT u.auth_user_id, u.id, 'technical_manager', u.branch_id, branch, k, record_id, dest
          FROM public.users AS u
          WHERE u.id = actor AND u.auth_user_id IS NOT NULL AND lower(btrim(u.role)) = 'technical_manager'
            AND u.branch_id = CASE WHEN k = 'drilling_submitted' THEN 1 ELSE branch END
          ON CONFLICT DO NOTHING RETURNING id, recipient_id
        )
        INSERT INTO public.ramz_push_deliveries (notification_id, device_id)
        SELECT n.id, d.id FROM notice AS n
        JOIN public.ramz_push_devices AS d ON d.recipient_id = n.recipient_id;
        RETURN NEW;
      END IF;
    WHEN 'quotations' THEN
      dest := '/quotations/' || record_id;
      roles := ARRAY['branch_manager','technical_manager','quality_manager'];
      company := ARRAY['accountant'];
      IF TG_OP = 'UPDATE' THEN
        IF row_data->>'status' IS DISTINCT FROM 'Approved'
          OR prev->>'status' = 'Approved' THEN RETURN NEW; END IF;
        k := 'quotation_approved';
      END IF;
    WHEN 'quotation_items' THEN
      record_id := (row_data->>'quotation_id')::bigint;
      SELECT q.branch_id INTO branch FROM public.quotations AS q WHERE q.id = record_id;
      -- A new quotation already emitted the notice for its lines.
      IF EXISTS (SELECT 1 FROM public.ramz_notifications AS n
                 WHERE n.kind = 'quotations' AND n.target_id = record_id AND n.transaction_id = txid_current())
        THEN RETURN NEW; END IF;
      dest := '/quotations/' || record_id;
      roles := ARRAY['branch_manager','technical_manager','quality_manager'];
      company := ARRAY['accountant'];
    WHEN 'contracts', 'contract_signing' THEN
      dest := '/contracts';
      roles := ARRAY['branch_manager','technical_manager','quality_manager'];
      company := ARRAY['accountant','lab_manager'];
      IF TG_TABLE_NAME = 'contract_signing' THEN
        record_id := (row_data->>'contract_id')::bigint;
        SELECT c.branch_id INTO branch FROM public.contracts AS c WHERE c.id = record_id;
        IF TG_OP = 'UPDATE' THEN
          IF prev->>'status' IS NOT DISTINCT FROM row_data->>'status' THEN RETURN NEW; END IF;
          k := 'contract_status';
        END IF;
      END IF;
    WHEN 'branch_advances' THEN
      dest := '/branch-advances';
      roles := ARRAY['branch_manager'];
      company := ARRAY['accountant','lab_manager'];
      IF TG_OP = 'UPDATE' THEN
        IF prev->>'accountant_at' IS NULL AND row_data->>'accountant_at' IS NOT NULL THEN
          k := 'advance_accounted';
        ELSIF prev->>'lab_manager_at' IS NULL AND row_data->>'lab_manager_at' IS NOT NULL THEN
          k := 'advance_approved';
        ELSE RETURN NEW;
        END IF;
      END IF;
    WHEN 'branch_expenses', 'customer_invoices', 'customer_invoice_payments' THEN
      dest := '/finance/transactions';
      roles := ARRAY[]::text[];
      company := ARRAY['accountant'];
      IF TG_TABLE_NAME = 'customer_invoice_payments' THEN
        SELECT i.branch_id INTO branch FROM public.customer_invoices AS i WHERE i.id = (row_data->>'invoice_id')::bigint;
      END IF;
    WHEN 'external_test_requests' THEN
      dest := '/projects/' || project;
      IF TG_OP = 'UPDATE' THEN
        IF prev->>'status' IS NOT DISTINCT FROM row_data->>'status' THEN RETURN NEW; END IF;
        k := 'external_request_status';
      END IF;
    WHEN 'samples', 'sample_tests', 'test_results', 'reports', 'report_approvals' THEN
      IF TG_TABLE_NAME = 'samples' THEN sample := record_id; END IF;
      IF sample IS NULL AND row_data->>'sample_test_id' IS NOT NULL THEN
        SELECT st.sample_id INTO sample FROM public.sample_tests AS st WHERE st.id = (row_data->>'sample_test_id')::bigint;
      END IF;
      roles := ARRAY['branch_manager','technical_manager','quality_manager'];
      IF TG_TABLE_NAME IN ('reports', 'report_approvals') THEN
        roles := ARRAY['branch_manager'];
        company := ARRAY['lab_manager'];
        dest := '/reports/' || sample;
      ELSE
        dest := '/samples/' || sample;
      END IF;
    WHEN 'concrete_tests', 'concrete_test_results', 'field_density_tests', 'field_density_results',
         'electrical_density_sheets', 'task_images' THEN
      IF TG_TABLE_NAME = 'concrete_test_results' THEN
        SELECT ct.task_id INTO task FROM public.concrete_tests AS ct WHERE ct.id = (row_data->>'test_id')::bigint;
      ELSIF TG_TABLE_NAME = 'field_density_results' THEN
        SELECT ft.task_id INTO task FROM public.field_density_tests AS ft WHERE ft.id = (row_data->>'test_id')::bigint;
      END IF;
      record_id := task;
      dest := '/task-results';
    ELSE RETURN NEW;
  END CASE;

  IF branch IS NULL AND project IS NOT NULL THEN
    SELECT p.branch_id INTO branch FROM public.projects AS p WHERE p.id = project;
  END IF;
  IF branch IS NULL AND task IS NOT NULL THEN branch := public.ramz_notice_task_branch(task); END IF;
  IF branch IS NULL AND sample IS NOT NULL THEN branch := public.ramz_notice_sample_branch(sample); END IF;
  IF branch IS NOT NULL AND record_id IS NOT NULL AND dest IS NOT NULL THEN
    PERFORM public.ramz_notify_branch(branch, k, record_id, dest, roles, company, direct_staff, include_admin);
  END IF;
  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.ramz_notice_task_branch(bigint), public.ramz_notice_sample_branch(bigint),
  public.ramz_notify_branch(bigint,text,bigint,text,text[],text[],bigint,boolean),
  public.ramz_capture_branch_event() FROM PUBLIC, anon, authenticated;

DO $$
DECLARE table_name text;
BEGIN
  FOREACH table_name IN ARRAY ARRAY[
    'branch_advances','branch_expenses','clients','concrete_test_results','concrete_tests',
    'contract_signing','contracts','customer_invoice_payments','customer_invoices','drilling_drafts',
    'electrical_density_sheets','external_test_requests','field_density_results','field_density_tests',
    'projects','quotation_items','quotations','report_approvals','reports','sample_tests','samples',
    'task_images','task_result_approvals','tasks','test_results','tests'
  ] LOOP
    EXECUTE format('CREATE TRIGGER ramz_notification_insert AFTER INSERT ON public.%I
      FOR EACH ROW EXECUTE FUNCTION public.ramz_capture_branch_event()', table_name);
  END LOOP;
END;
$$;

CREATE TRIGGER ramz_notification_update AFTER UPDATE OF technician_id, completed_at ON public.tasks
FOR EACH ROW EXECUTE FUNCTION public.ramz_capture_branch_event();
CREATE TRIGGER ramz_notification_update AFTER UPDATE OF submitted_at, reviewed_at ON public.drilling_drafts
FOR EACH ROW EXECUTE FUNCTION public.ramz_capture_branch_event();
CREATE TRIGGER ramz_notification_update AFTER UPDATE OF status ON public.quotations
FOR EACH ROW EXECUTE FUNCTION public.ramz_capture_branch_event();
CREATE TRIGGER ramz_notification_update AFTER UPDATE OF status ON public.contract_signing
FOR EACH ROW EXECUTE FUNCTION public.ramz_capture_branch_event();
CREATE TRIGGER ramz_notification_update AFTER UPDATE OF status ON public.external_test_requests
FOR EACH ROW EXECUTE FUNCTION public.ramz_capture_branch_event();
CREATE TRIGGER ramz_notification_update AFTER UPDATE OF accountant_at, lab_manager_at ON public.branch_advances
FOR EACH ROW EXECUTE FUNCTION public.ramz_capture_branch_event();

CREATE FUNCTION public.ramz_claim_push_deliveries()
RETURNS TABLE (delivery_id bigint, lease_id uuid, endpoint text, p256dh text, secret_auth text)
LANGUAGE sql SECURITY DEFINER SET search_path = ''
AS $$
  WITH ready AS (
    SELECT q.id
    FROM public.ramz_push_deliveries AS q
    JOIN public.ramz_notifications AS n ON n.id = q.notification_id
    JOIN public.users AS u ON u.id = n.staff_id AND u.auth_user_id = n.recipient_id
    JOIN public.ramz_push_devices AS d ON d.id = q.device_id AND d.recipient_id = n.recipient_id
    WHERE q.due_at <= now() AND q.attempts < 6 AND n.created_at > now() - interval '1 day'
      AND lower(btrim(u.role)) = n.recipient_role
      AND u.branch_id IS NOT DISTINCT FROM n.home_branch_id
    ORDER BY q.due_at, q.id LIMIT 50
    FOR UPDATE OF q SKIP LOCKED
  ), leased AS (
    UPDATE public.ramz_push_deliveries AS q
    SET lease = gen_random_uuid(), attempts = q.attempts + 1, due_at = now() + interval '2 minutes'
    FROM ready
    WHERE q.id = ready.id
    RETURNING q.id, q.lease, q.device_id
  )
  SELECT q.id, q.lease, d.endpoint, d.p256dh, d.secret_auth
  FROM leased AS q JOIN public.ramz_push_devices AS d ON d.id = q.device_id;
$$;

CREATE FUNCTION public.ramz_finish_push_delivery(p_id bigint, p_lease uuid, p_result text)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE v_device bigint;
BEGIN
  SELECT q.device_id INTO v_device FROM public.ramz_push_deliveries AS q
  WHERE q.id = p_id AND q.lease = p_lease FOR UPDATE;
  IF NOT FOUND THEN RETURN; END IF;
  CASE p_result
    WHEN 'expired' THEN DELETE FROM public.ramz_push_devices WHERE id = v_device;
    WHEN 'retry' THEN
      UPDATE public.ramz_push_deliveries SET lease = NULL, due_at = now() + interval '2 minutes'
      WHERE id = p_id;
    ELSE DELETE FROM public.ramz_push_deliveries WHERE id = p_id;
  END CASE;
END;
$$;

CREATE FUNCTION public.ramz_prune_push_deliveries()
RETURNS void LANGUAGE sql SECURITY DEFINER SET search_path = ''
AS $$
  DELETE FROM public.ramz_push_deliveries
  WHERE due_at < now() - interval '1 day';
$$;

REVOKE ALL ON FUNCTION public.ramz_claim_push_deliveries(),
  public.ramz_finish_push_delivery(bigint,uuid,text), public.ramz_prune_push_deliveries()
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.ramz_claim_push_deliveries(),
  public.ramz_finish_push_delivery(bigint,uuid,text), public.ramz_prune_push_deliveries()
  TO service_role;

COMMIT;
