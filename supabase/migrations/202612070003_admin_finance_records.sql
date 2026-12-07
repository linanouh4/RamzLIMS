BEGIN;

ALTER TABLE public.branch_expenses ADD COLUMN record_revision bigint NOT NULL DEFAULT 1;
ALTER TABLE public.customer_invoices ADD COLUMN record_revision bigint NOT NULL DEFAULT 1;
ALTER TABLE public.customer_invoice_payments ADD COLUMN record_revision bigint NOT NULL DEFAULT 1;

CREATE FUNCTION public.bump_finance_record_revision()
RETURNS trigger LANGUAGE plpgsql SET search_path = ''
AS $$
BEGIN
  NEW.record_revision := OLD.record_revision + 1;
  RETURN NEW;
END;
$$;

CREATE TRIGGER finance_record_revision BEFORE UPDATE ON public.branch_expenses
  FOR EACH ROW EXECUTE FUNCTION public.bump_finance_record_revision();
CREATE TRIGGER finance_record_revision BEFORE UPDATE ON public.customer_invoices
  FOR EACH ROW EXECUTE FUNCTION public.bump_finance_record_revision();
CREATE TRIGGER finance_record_revision BEFORE UPDATE ON public.customer_invoice_payments
  FOR EACH ROW EXECUTE FUNCTION public.bump_finance_record_revision();

CREATE FUNCTION public.guard_finance_payment_total()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  invoice_amount numeric;
  other_payments numeric;
BEGIN
  SELECT amount INTO invoice_amount FROM public.customer_invoices WHERE id = NEW.invoice_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'الفاتورة غير موجودة.'; END IF;
  SELECT coalesce(sum(amount), 0) INTO other_payments FROM public.customer_invoice_payments
  WHERE invoice_id = NEW.invoice_id AND id IS DISTINCT FROM NEW.id;
  IF other_payments + NEW.amount > invoice_amount THEN
    RAISE EXCEPTION 'مجموع الدفعات يتجاوز قيمة الفاتورة.';
  END IF;
  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.guard_finance_payment_total() FROM PUBLIC, anon, authenticated;
CREATE TRIGGER finance_payment_total BEFORE INSERT OR UPDATE OF amount, invoice_id
  ON public.customer_invoice_payments FOR EACH ROW EXECUTE FUNCTION public.guard_finance_payment_total();

CREATE FUNCTION public.admin_manage_finance_record(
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
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM public.users
    WHERE auth_user_id = auth.uid() AND lower(btrim(role)) = 'admin'
  ) THEN
    RAISE EXCEPTION 'تعديل السجلات المالية وحذفها متاحان للأدمن فقط.' USING ERRCODE = '42501';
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
      WHERE id = p_id AND record_revision = p_revision;
    END IF;
    IF NOT FOUND THEN RAISE EXCEPTION 'تغيّر المصروف أو حُذف. حدّث الصفحة وأعد المحاولة.'; END IF;

  ELSIF p_kind = 'invoice' THEN
    SELECT * INTO invoice FROM public.customer_invoices WHERE id = p_id FOR UPDATE;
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

REVOKE ALL ON FUNCTION public.admin_manage_finance_record(text,bigint,bigint,boolean,date,numeric,text,text)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.admin_manage_finance_record(text,bigint,bigint,boolean,date,numeric,text,text)
  TO authenticated;

COMMIT;
