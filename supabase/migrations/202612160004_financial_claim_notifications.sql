BEGIN;

CREATE OR REPLACE FUNCTION public.ramz_capture_financial_claim_notice()
RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  event_kind text := 'financial_claim_created';
BEGIN
  IF TG_OP = 'UPDATE' THEN
    -- The save RPC updates the items and clears approvals when a claim is edited.
    -- Revisions written solely by approval or signing never run this trigger.
    IF NEW.revision IS NOT DISTINCT FROM OLD.revision THEN
      RETURN NEW;
    END IF;
    event_kind := 'financial_claim_updated';
  END IF;

  PERFORM public.ramz_notify_branch(
    NEW.branch_id, event_kind, NEW.id, '/finance/claims?claim=' || NEW.id,
    ARRAY[]::text[], ARRAY['accountant'], NULL::bigint, true
  );
  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.ramz_capture_financial_claim_notice()
  FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS ramz_financial_claim_notice ON public.financial_claims;
CREATE TRIGGER ramz_financial_claim_notice
  AFTER INSERT OR UPDATE OF items ON public.financial_claims
  FOR EACH ROW EXECUTE FUNCTION public.ramz_capture_financial_claim_notice();

CREATE OR REPLACE FUNCTION public.ramz_send_push_test(p_endpoint text)
RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  staff public.users%ROWTYPE;
  device bigint;
  notice bigint;
  notice_branch bigint;
BEGIN
  SELECT u.* INTO STRICT staff FROM public.ramz_current_notification_staff() AS u;
  SELECT d.id INTO device FROM public.ramz_push_devices AS d
  WHERE d.recipient_id = auth.uid() AND d.endpoint = p_endpoint
  FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Device is not registered for this account.' USING ERRCODE = '42501';
  END IF;

  IF EXISTS (
    SELECT 1 FROM public.ramz_notifications AS n
    WHERE n.recipient_id = auth.uid() AND n.kind = 'push_test' AND n.target_id = device
      AND n.created_at > now() - interval '1 minute'
  ) THEN
    RETURN;
  END IF;

  SELECT b.id INTO STRICT notice_branch
  FROM public.branches AS b
  ORDER BY (b.id IS NOT DISTINCT FROM staff.branch_id) DESC, b.id
  LIMIT 1;

  INSERT INTO public.ramz_notifications
    (recipient_id, staff_id, recipient_role, home_branch_id, branch_id, kind, target_id, link)
  VALUES
    (auth.uid(), staff.id, lower(btrim(staff.role)), staff.branch_id, notice_branch, 'push_test', device, '/notifications')
  RETURNING id INTO notice;

  INSERT INTO public.ramz_push_deliveries (notification_id, device_id)
  VALUES (notice, device);
END;
$$;

REVOKE ALL ON FUNCTION public.ramz_send_push_test(text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.ramz_send_push_test(text) TO authenticated;

NOTIFY pgrst, 'reload schema';
COMMIT;
