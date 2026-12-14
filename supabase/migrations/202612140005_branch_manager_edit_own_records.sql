BEGIN;

CREATE OR REPLACE FUNCTION public.branch_manager_edit_branch()
RETURNS bigint LANGUAGE sql STABLE SECURITY DEFINER SET search_path = ''
AS $$
  SELECT CASE WHEN count(*) = 1 THEN max(u.branch_id) END
  FROM public.users u
  WHERE u.auth_user_id = (SELECT auth.uid())
    AND lower(btrim(u.role)) = 'branch_manager' AND u.branch_id IN (2, 3, 4);
$$;

REVOKE ALL ON FUNCTION public.branch_manager_edit_branch() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.branch_manager_edit_branch() TO authenticated;

CREATE POLICY delegated_branch_manager_no_delete ON public.clients
AS RESTRICTIVE FOR DELETE TO authenticated
USING ((SELECT public.branch_manager_edit_branch()) IS NULL);

CREATE POLICY delegated_branch_manager_no_delete ON public.projects
AS RESTRICTIVE FOR DELETE TO authenticated
USING ((SELECT public.branch_manager_edit_branch()) IS NULL);

CREATE POLICY delegated_branch_manager_no_delete ON public.samples
AS RESTRICTIVE FOR DELETE TO authenticated
USING ((SELECT public.branch_manager_edit_branch()) IS NULL);

CREATE POLICY delegated_branch_manager_no_delete ON public.sample_tests
AS RESTRICTIVE FOR DELETE TO authenticated
USING ((SELECT public.branch_manager_edit_branch()) IS NULL);

CREATE POLICY delegated_branch_manager_no_delete ON public.test_results
AS RESTRICTIVE FOR DELETE TO authenticated
USING ((SELECT public.branch_manager_edit_branch()) IS NULL);

CREATE POLICY delegated_branch_manager_no_delete ON public.quotations
AS RESTRICTIVE FOR DELETE TO authenticated
USING ((SELECT public.branch_manager_edit_branch()) IS NULL);

CREATE POLICY delegated_branch_manager_no_delete ON public.financial_claims
AS RESTRICTIVE FOR DELETE TO authenticated
USING ((SELECT public.branch_manager_edit_branch()) IS NULL);

CREATE POLICY delegated_branch_manager_no_delete ON public.branch_advances
AS RESTRICTIVE FOR DELETE TO authenticated
USING ((SELECT public.branch_manager_edit_branch()) IS NULL);

CREATE POLICY delegated_branch_manager_no_delete ON public.customer_invoices
AS RESTRICTIVE FOR DELETE TO authenticated
USING ((SELECT public.branch_manager_edit_branch()) IS NULL);

CREATE POLICY delegated_branch_manager_no_delete ON public.customer_invoice_payments
AS RESTRICTIVE FOR DELETE TO authenticated
USING ((SELECT public.branch_manager_edit_branch()) IS NULL);

CREATE POLICY delegated_branch_manager_no_delete ON public.branch_expenses
AS RESTRICTIVE FOR DELETE TO authenticated
USING ((SELECT public.branch_manager_edit_branch()) IS NULL);

CREATE POLICY delegated_branch_manager_update ON public.clients
FOR UPDATE TO authenticated USING (branch_id = (SELECT public.branch_manager_edit_branch())) WITH CHECK (branch_id = (SELECT public.branch_manager_edit_branch()));

CREATE POLICY delegated_branch_manager_own_update ON public.clients
AS RESTRICTIVE FOR UPDATE TO authenticated
USING ((SELECT public.branch_manager_edit_branch()) IS NULL OR (branch_id = (SELECT public.branch_manager_edit_branch())))
WITH CHECK ((SELECT public.branch_manager_edit_branch()) IS NULL OR (branch_id = (SELECT public.branch_manager_edit_branch())));

CREATE POLICY delegated_branch_manager_update ON public.projects
FOR UPDATE TO authenticated USING (branch_id = (SELECT public.branch_manager_edit_branch())) WITH CHECK (branch_id = (SELECT public.branch_manager_edit_branch()) AND (projects.client_id IS NULL OR EXISTS (
    SELECT 1 FROM public.clients c
    WHERE c.id = projects.client_id AND c.branch_id = (SELECT public.branch_manager_edit_branch())
  )));

CREATE POLICY delegated_branch_manager_own_update ON public.projects
AS RESTRICTIVE FOR UPDATE TO authenticated
USING ((SELECT public.branch_manager_edit_branch()) IS NULL OR (branch_id = (SELECT public.branch_manager_edit_branch())))
WITH CHECK ((SELECT public.branch_manager_edit_branch()) IS NULL OR (branch_id = (SELECT public.branch_manager_edit_branch()) AND (projects.client_id IS NULL OR EXISTS (
    SELECT 1 FROM public.clients c
    WHERE c.id = projects.client_id AND c.branch_id = (SELECT public.branch_manager_edit_branch())
  ))));

CREATE POLICY delegated_branch_manager_update ON public.samples
FOR UPDATE TO authenticated USING (EXISTS (
    SELECT 1 FROM public.projects p
    WHERE p.id = samples.project_id AND p.branch_id = (SELECT public.branch_manager_edit_branch())
  )) WITH CHECK (EXISTS (
    SELECT 1 FROM public.projects p
    WHERE p.id = samples.project_id AND p.branch_id = (SELECT public.branch_manager_edit_branch())
  ) AND (samples.client_id IS NULL OR EXISTS (
    SELECT 1 FROM public.clients c
    WHERE c.id = samples.client_id AND c.branch_id = (SELECT public.branch_manager_edit_branch())
  )));

CREATE POLICY delegated_branch_manager_own_update ON public.samples
AS RESTRICTIVE FOR UPDATE TO authenticated
USING ((SELECT public.branch_manager_edit_branch()) IS NULL OR (EXISTS (
    SELECT 1 FROM public.projects p
    WHERE p.id = samples.project_id AND p.branch_id = (SELECT public.branch_manager_edit_branch())
  )))
WITH CHECK ((SELECT public.branch_manager_edit_branch()) IS NULL OR (EXISTS (
    SELECT 1 FROM public.projects p
    WHERE p.id = samples.project_id AND p.branch_id = (SELECT public.branch_manager_edit_branch())
  ) AND (samples.client_id IS NULL OR EXISTS (
    SELECT 1 FROM public.clients c
    WHERE c.id = samples.client_id AND c.branch_id = (SELECT public.branch_manager_edit_branch())
  ))));

CREATE POLICY delegated_branch_manager_read ON public.branch_expenses
FOR SELECT TO authenticated USING (branch_id = (SELECT public.branch_manager_edit_branch()));

CREATE POLICY delegated_branch_manager_own_read ON public.branch_expenses
AS RESTRICTIVE FOR SELECT TO authenticated
USING ((SELECT public.branch_manager_edit_branch()) IS NULL OR (branch_id = (SELECT public.branch_manager_edit_branch())));

CREATE POLICY delegated_branch_manager_read ON public.customer_invoices
FOR SELECT TO authenticated USING (branch_id = (SELECT public.branch_manager_edit_branch()));

CREATE POLICY delegated_branch_manager_own_read ON public.customer_invoices
AS RESTRICTIVE FOR SELECT TO authenticated
USING ((SELECT public.branch_manager_edit_branch()) IS NULL OR (branch_id = (SELECT public.branch_manager_edit_branch())));

CREATE POLICY delegated_branch_manager_read ON public.customer_invoice_payments
FOR SELECT TO authenticated USING (EXISTS (
    SELECT 1 FROM public.customer_invoices i
    WHERE i.id = customer_invoice_payments.invoice_id
      AND i.branch_id = (SELECT public.branch_manager_edit_branch())
  ));

CREATE POLICY delegated_branch_manager_own_read ON public.customer_invoice_payments
AS RESTRICTIVE FOR SELECT TO authenticated
USING ((SELECT public.branch_manager_edit_branch()) IS NULL OR (EXISTS (
    SELECT 1 FROM public.customer_invoices i
    WHERE i.id = customer_invoice_payments.invoice_id
      AND i.branch_id = (SELECT public.branch_manager_edit_branch())
  )));

GRANT UPDATE (project_name, project_number, location, project_status, description, client_id)
  ON public.projects TO authenticated;

CREATE FUNCTION public.guard_delegated_record_delete()
RETURNS trigger LANGUAGE plpgsql SET search_path = ''
AS $$
BEGIN
  IF public.branch_manager_edit_branch() IS NOT NULL THEN
    RAISE EXCEPTION 'صلاحية مدير الفرع للتعديل فقط.' USING ERRCODE = '42501';
  END IF;
  RETURN OLD;
END;
$$;

REVOKE ALL ON FUNCTION public.guard_delegated_record_delete() FROM PUBLIC, anon, authenticated;

CREATE TRIGGER guard_delegated_record_delete BEFORE DELETE ON public.clients
  FOR EACH ROW EXECUTE FUNCTION public.guard_delegated_record_delete();
CREATE TRIGGER guard_delegated_record_delete BEFORE DELETE ON public.projects
  FOR EACH ROW EXECUTE FUNCTION public.guard_delegated_record_delete();
CREATE TRIGGER guard_delegated_record_delete BEFORE DELETE ON public.samples
  FOR EACH ROW EXECUTE FUNCTION public.guard_delegated_record_delete();
CREATE TRIGGER guard_delegated_record_delete BEFORE DELETE ON public.quotations
  FOR EACH ROW EXECUTE FUNCTION public.guard_delegated_record_delete();
CREATE TRIGGER guard_delegated_record_delete BEFORE DELETE ON public.financial_claims
  FOR EACH ROW EXECUTE FUNCTION public.guard_delegated_record_delete();
CREATE TRIGGER guard_delegated_record_delete BEFORE DELETE ON public.branch_advances
  FOR EACH ROW EXECUTE FUNCTION public.guard_delegated_record_delete();
CREATE TRIGGER guard_delegated_record_delete BEFORE DELETE ON public.customer_invoices
  FOR EACH ROW EXECUTE FUNCTION public.guard_delegated_record_delete();
CREATE TRIGGER guard_delegated_record_delete BEFORE DELETE ON public.branch_expenses
  FOR EACH ROW EXECUTE FUNCTION public.guard_delegated_record_delete();

CREATE FUNCTION public.guard_delegated_quotation_edit()
RETURNS trigger LANGUAGE plpgsql SET search_path = ''
AS $$
DECLARE
  v_branch bigint := public.branch_manager_edit_branch();
BEGIN
  IF v_branch IS NOT NULL AND (OLD.branch_id IS DISTINCT FROM v_branch
    OR NEW.branch_id IS DISTINCT FROM OLD.branch_id) THEN
    RAISE EXCEPTION 'يمكن تعديل عروض فرعك فقط.' USING ERRCODE = '42501';
  END IF;
  IF v_branch IS NOT NULL AND (
    (NEW.client_id IS DISTINCT FROM OLD.client_id AND NEW.client_id IS NOT NULL
      AND NOT EXISTS (SELECT 1 FROM public.clients c WHERE c.id = NEW.client_id AND c.branch_id = v_branch))
    OR (NEW.project_id IS DISTINCT FROM OLD.project_id AND NEW.project_id IS NOT NULL
      AND NOT EXISTS (SELECT 1 FROM public.projects p WHERE p.id = NEW.project_id AND p.branch_id = v_branch))
  ) THEN
    RAISE EXCEPTION 'يمكن ربط العرض بعميل أو مشروع من الفرع نفسه فقط.' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.guard_delegated_quotation_edit() FROM PUBLIC, anon, authenticated;
CREATE TRIGGER guard_delegated_quotation_edit BEFORE UPDATE ON public.quotations
  FOR EACH ROW EXECUTE FUNCTION public.guard_delegated_quotation_edit();

CREATE FUNCTION public.branch_manager_edit_quotation(
  p_quotation_id bigint, p_expected_version integer, p_header jsonb, p_items jsonb
)
RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  v_branch bigint := public.branch_manager_edit_branch();
  v_version integer;
  h record;
  item record;
BEGIN
  IF v_branch IS NULL THEN
    RAISE EXCEPTION 'لا تملك صلاحية تعديل عروض الفروع.' USING ERRCODE = '42501';
  END IF;
  IF jsonb_typeof(p_header) IS DISTINCT FROM 'object'
    OR jsonb_typeof(p_items) IS DISTINCT FROM 'array' THEN
    RAISE EXCEPTION 'يرجى مراجعة بيانات العرض وبنوده.';
  END IF;
  IF jsonb_array_length(p_items) = 0 THEN
    RAISE EXCEPTION 'أضف بندًا واحدًا على الأقل.';
  END IF;

  SELECT * INTO h FROM jsonb_to_record(p_header) AS fields(
    quote_date date, customer_name text, contact_person text, email text, mobile text,
    subject text, project_name text, city text, region text
  );
  IF nullif(btrim(h.customer_name), '') IS NULL OR nullif(btrim(h.subject), '') IS NULL
    OR h.quote_date IS NULL THEN
    RAISE EXCEPTION 'يرجى إدخال تاريخ العرض واسم العميل وموضوع العرض.';
  END IF;

  UPDATE public.quotations q
  SET quote_date = h.quote_date, customer_name = btrim(h.customer_name),
      contact_person = h.contact_person, email = h.email, mobile = h.mobile,
      subject = btrim(h.subject), project_name = h.project_name, city = h.city, region = h.region,
      status = 'Draft', approved_by = NULL, approved_at = NULL, approval_signature = NULL,
      approval_company_stamp = NULL, draft_version = q.draft_version + 1
  WHERE q.id = p_quotation_id AND q.branch_id = v_branch
    AND q.draft_version = p_expected_version AND q.status IN ('Draft', 'Approved')
  RETURNING q.draft_version INTO v_version;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'العرض غير متاح للتعديل أو تغيّر. أعد تحميله من القائمة.';
  END IF;

  DELETE FROM public.quotation_items WHERE quotation_id = p_quotation_id;
  FOR item IN
    SELECT entry.position AS line_no, fields.*
    FROM jsonb_array_elements(p_items) WITH ORDINALITY AS entry(value, position)
    CROSS JOIN LATERAL jsonb_to_record(entry.value) AS fields(
      test_name text, unit text, quantity numeric, unit_price numeric,
      method_or_notes text, saac_scope_status text
    )
  LOOP
    IF nullif(btrim(item.test_name), '') IS NULL OR nullif(btrim(item.unit), '') IS NULL
      OR item.quantity IS NULL OR item.quantity <= 0
      OR item.unit_price IS NULL OR item.unit_price < 0
      OR item.quantity::text IN ('NaN', 'Infinity', '-Infinity')
      OR item.unit_price::text IN ('NaN', 'Infinity', '-Infinity') THEN
      RAISE EXCEPTION 'يرجى مراجعة اسم الفحص والوحدة والكمية والسعر في البند رقم %.', item.line_no;
    END IF;
    INSERT INTO public.quotation_items (
      quotation_id, line_no, test_name, unit, quantity, unit_price, method_or_notes, saac_scope_status
    ) VALUES (
      p_quotation_id, item.line_no, btrim(item.test_name), btrim(item.unit), item.quantity, item.unit_price,
      item.method_or_notes, item.saac_scope_status
    );
  END LOOP;
  RETURN v_version;
END;
$$;

REVOKE ALL ON FUNCTION public.branch_manager_edit_quotation(bigint, integer, jsonb, jsonb)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.branch_manager_edit_quotation(bigint, integer, jsonb, jsonb)
  TO authenticated;

CREATE OR REPLACE FUNCTION public.admin_manage_finance_record(
  p_kind text, p_id bigint, p_revision bigint, p_delete boolean,
  p_date date DEFAULT NULL, p_amount numeric DEFAULT NULL,
  p_label text DEFAULT NULL, p_details text DEFAULT NULL
)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  invoice public.customer_invoices%ROWTYPE;
  payment public.customer_invoice_payments%ROWTYPE;
  invoice_key bigint;
  paid numeric;
  v_branch bigint := public.branch_manager_edit_branch();
  v_admin boolean;
BEGIN
  SELECT EXISTS (
    SELECT 1 FROM public.users
    WHERE auth_user_id = auth.uid() AND lower(btrim(role)) = 'admin'
  ) INTO v_admin;
  IF NOT v_admin AND (v_branch IS NULL OR p_delete IS DISTINCT FROM false
      OR p_kind IS NULL OR p_kind NOT IN ('expense', 'invoice')) THEN
    RAISE EXCEPTION 'لا تملك صلاحية تنفيذ هذا الإجراء المالي.' USING ERRCODE = '42501';
  END IF;
  IF p_delete IS NULL THEN RAISE EXCEPTION 'الإجراء المطلوب غير محدد.'; END IF;
  IF NOT p_delete AND (
    p_date IS NULL OR p_amount IS NULL OR p_amount <= 0
    OR p_amount >= 10000000000 OR p_amount <> round(p_amount, 2)
  ) THEN
    RAISE EXCEPTION 'يرجى إدخال تاريخ ومبلغ موجب بدقة منزلتين عشريتين.';
  END IF;

  IF p_kind = 'expense' THEN
    IF p_delete THEN
      DELETE FROM public.branch_expenses WHERE id = p_id AND record_revision = p_revision;
    ELSE
      IF nullif(btrim(p_details), '') IS NULL THEN RAISE EXCEPTION 'وصف المصروف مطلوب.'; END IF;
      UPDATE public.branch_expenses
      SET expense_date = p_date, amount = p_amount, supplier_name = nullif(btrim(p_label), ''),
          description = btrim(p_details)
      WHERE id = p_id AND record_revision = p_revision AND (v_admin OR branch_id = v_branch);
    END IF;
    IF NOT FOUND THEN RAISE EXCEPTION 'تغيّر المصروف أو حُذف. حدّث الصفحة وأعد المحاولة.'; END IF;

  ELSIF p_kind = 'invoice' THEN
    SELECT * INTO invoice FROM public.customer_invoices
    WHERE id = p_id AND (v_admin OR branch_id = v_branch) FOR UPDATE;
    IF NOT FOUND OR invoice.record_revision IS DISTINCT FROM p_revision THEN
      RAISE EXCEPTION 'تغيّرت الفاتورة أو حُذفت. حدّث الصفحة وأعد المحاولة.';
    END IF;
    IF p_delete THEN
      IF EXISTS (SELECT 1 FROM public.customer_invoice_payments WHERE invoice_id = invoice.id) THEN
        RAISE EXCEPTION 'الفاتورة مرتبطة بدفعات. راجع الدفعات قبل حذفها.';
      END IF;
      DELETE FROM public.customer_invoices WHERE id = invoice.id;
    ELSE
      IF nullif(btrim(p_label), '') IS NULL OR nullif(btrim(p_details), '') IS NULL THEN
        RAISE EXCEPTION 'رقم الفاتورة واسم العميل مطلوبان.';
      END IF;
      SELECT coalesce(sum(amount), 0) INTO paid FROM public.customer_invoice_payments WHERE invoice_id = invoice.id;
      IF p_amount < paid THEN RAISE EXCEPTION 'قيمة الفاتورة أقل من مجموع الدفعات المسجّلة.'; END IF;
      UPDATE public.customer_invoices
      SET invoice_date = p_date, amount = p_amount, invoice_number = btrim(p_label),
          customer_name = btrim(p_details)
      WHERE id = invoice.id;
    END IF;

  ELSIF p_kind = 'payment' THEN
    SELECT invoice_id INTO invoice_key FROM public.customer_invoice_payments WHERE id = p_id;
    SELECT * INTO invoice FROM public.customer_invoices WHERE id = invoice_key FOR UPDATE;
    SELECT * INTO payment FROM public.customer_invoice_payments
    WHERE id = p_id AND invoice_id = invoice_key FOR UPDATE;
    IF NOT FOUND OR payment.record_revision IS DISTINCT FROM p_revision THEN
      RAISE EXCEPTION 'تغيّرت الدفعة أو حُذفت. حدّث الصفحة وأعد المحاولة.';
    END IF;
    IF p_delete THEN
      DELETE FROM public.customer_invoice_payments WHERE id = payment.id;
    ELSE
      SELECT coalesce(sum(amount), 0) INTO paid
      FROM public.customer_invoice_payments WHERE invoice_id = invoice.id AND id <> payment.id;
      IF paid + p_amount > invoice.amount THEN RAISE EXCEPTION 'مجموع الدفعات يتجاوز قيمة الفاتورة.'; END IF;
      UPDATE public.customer_invoice_payments
      SET payment_date = p_date, amount = p_amount
      WHERE id = payment.id;
    END IF;
  ELSE
    RAISE EXCEPTION 'نوع السجل المالي غير معروف.';
  END IF;
END;
$$;

CREATE OR REPLACE FUNCTION public.admin_manage_branch_advance(
  p_id bigint, p_revision bigint, p_delete boolean,
  p_amount numeric DEFAULT NULL, p_purpose text DEFAULT NULL
)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  advance public.branch_advances%ROWTYPE;
  v_branch bigint := public.branch_manager_edit_branch();
  v_admin boolean;
BEGIN
  SELECT EXISTS (SELECT 1 FROM public.users
    WHERE auth_user_id = auth.uid() AND lower(trim(role)) = 'admin') INTO v_admin;
  IF NOT v_admin AND (v_branch IS NULL OR p_delete IS DISTINCT FROM false) THEN
    RAISE EXCEPTION 'لا تملك صلاحية تنفيذ هذا الإجراء على العهدة.' USING ERRCODE = '42501';
  END IF;

  SELECT * INTO advance FROM public.branch_advances
  WHERE id = p_id AND (v_admin OR branch_id = v_branch)
  FOR UPDATE;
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

COMMIT;
