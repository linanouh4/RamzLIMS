"use client";

import { useEffect, useState, type FormEvent } from "react";
import Link from "next/link";
import ProtectedRoute from "@/components/ProtectedRoute";
import { getSavedUser } from "@/lib/auth";
import { supabase } from "@/lib/supabase";

const bucket = "ramz-finance-attachments";
const money = new Intl.NumberFormat("ar-SA", { style: "currency", currency: "SAR" });
const box = "grid gap-3 rounded border p-4";
const field = "block w-full rounded border p-2";

type RecordKind = "expenses" | "invoices";
type AdminRecord = {
  kind: "expense" | "invoice" | "payment";
  id: number;
  revision: number;
  date: string;
  amount: number;
  label?: string | null;
  details?: string;
};
const adminRecordLabels = { expense: "المصروف", invoice: "الفاتورة", payment: "الدفعة" };
const pageSize = 50;

function Attachments({ kind, id, onError }: {
  kind: RecordKind;
  id: number;
  onError: (message: string) => void;
}) {
  const [files, setFiles] = useState<string[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [attachmentMessage, setAttachmentMessage] = useState("");
  const folder = `${kind}/${id}`;

  async function list() {
    const { data, error } = await supabase.storage.from(bucket).list(folder);
    if (error) throw error;
    setFiles((data ?? []).map(file => file.name));
  }

  async function run(action: () => Promise<void>) {
    if (busy) return;
    setBusy(true);
    onError("");
    setAttachmentMessage("");
    try {
      await action();
    } catch (error) {
      const detail = typeof error === "object" && error && "message" in error
        ? String(error.message)
        : "تعذّرت معالجة المرفق.";
      setAttachmentMessage(detail);
      onError(detail);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="grid gap-2">
      <button type="button" disabled={busy} onClick={() => void run(list)}>
        عرض المرفقات
      </button>
      <p role="status">{busy ? "جارٍ معالجة المرفق..." : attachmentMessage}</p>
      {files?.length === 0 && <p>لا توجد مرفقات.</p>}
      {files?.map((name, index) => (
        <button key={name} type="button" disabled={busy} onClick={() => void run(async () => {
          const { data, error } = await supabase.storage.from(bucket)
            .createSignedUrl(`${folder}/${name}`, 60);
          if (error) throw error;
          const link = document.createElement("a");
          link.href = data.signedUrl;
          link.target = "_blank";
          link.rel = "noopener noreferrer";
          link.click();
        })}>
          فتح المرفق {index + 1} ({name.split(".").pop()})
        </button>
      ))}
      <label>
        رفع فاتورة أو إيصال
        <input
          className={field}
          type="file"
          accept="application/pdf,image/jpeg,image/png"
          disabled={busy}
          onChange={event => {
            const file = event.target.files?.[0];
            event.target.value = "";
            if (!file) return;
            void run(async () => {
              const extensions: Record<string, string> = {
                "application/pdf": "pdf",
                "image/jpeg": "jpg",
                "image/png": "png",
              };
              const extension = extensions[file.type];
              if (!extension || file.size > 10485760) {
                throw new Error("يرجى اختيار PDF أو JPG أو PNG بحجم لا يتجاوز 10 ميغابايت.");
              }
              const path = `${folder}/${crypto.randomUUID()}.${extension}`;
              const { data, error } = await supabase.storage.from(bucket)
                .upload(path, file, { contentType: file.type, upsert: false });
              if (error) throw new Error(`فشل رفع المرفق: ${error.message}`);
              if (data?.path !== path) {
                throw new Error("لم يؤكد Supabase مسار الملف المرفوع.");
              }

              const verification = await supabase.storage.from(bucket)
                .createSignedUrl(path, 60);
              if (verification.error || !verification.data?.signedUrl) {
                throw new Error(
                  `استلم Supabase الملف لكن تعذّر تأكيد فتحه للسجل ${id}: ` +
                  (verification.error?.message ?? "لم يُرجع رابطًا للملف.")
                );
              }
              setAttachmentMessage("تم رفع المرفق.");
              try {
                await list();
              } catch {
                setAttachmentMessage("تم رفع المرفق. تعذّر تحديث القائمة. اضغط على عرض المرفقات.");
              }
            });
          }}
        />
      </label>
    </div>
  );
}

function Transactions() {
  const admin = getSavedUser()?.role.trim().toLowerCase() === "admin";
  const [page, setPage] = useState(0);
  const [more, setMore] = useState(false);
  const [loading, setLoading] = useState(true);
  const [editing, setEditing] = useState<AdminRecord | null>(null);
  const [kind, setKind] = useState<RecordKind>("expenses");
  const [expenses, setExpenses] = useState<{ id: number; branch_id: number; expense_date: string; supplier_name: string | null; description: string; amount: number; record_revision: number }[]>([]);
  const [invoices, setInvoices] = useState<{ id: number; branch_id: number; invoice_number: string; invoice_date: string; customer_name: string; amount: number; record_revision: number }[]>([]);
  const [payments, setPayments] = useState<{ id: number; invoice_id: number; payment_date: string; amount: number; record_revision: number }[]>([]);
  const [balances, setBalances] = useState<
    Record<string, { paid_amount: number | string; remaining_amount: number | string }>
  >({});
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);

  async function load() {
    setLoading(true);
    try {
      const offset = page * pageSize;
      if (kind === "expenses") {
        const { data, error } = await supabase.from("branch_expenses")
          .select("id,branch_id,expense_date,supplier_name,description,amount,record_revision")
          .order("id", { ascending: false }).range(offset, offset + pageSize);
        if (error) throw error;
        setExpenses(data.slice(0, pageSize));
        setMore(data.length > pageSize);
        return;
      }

      const { data, error } = await supabase.from("customer_invoices")
        .select("id,branch_id,invoice_number,invoice_date,customer_name,amount,record_revision")
        .order("id", { ascending: false }).range(offset, offset + pageSize);
      if (error) throw error;
      const pageRows = data.slice(0, pageSize);
      setInvoices(pageRows);
      setMore(data.length > pageSize);
      const invoiceIds = pageRows.map(invoice => invoice.id);
      if (!invoiceIds.length) {
        setPayments([]);
        setBalances({});
        return;
      }
      const [paymentsResult, balancesResult] = await Promise.all([
        supabase.from("customer_invoice_payments")
          .select("id,invoice_id,payment_date,amount,record_revision")
          .in("invoice_id", invoiceIds).order("id", { ascending: false }),
        supabase.rpc("customer_invoice_balances", { p_invoice_ids: invoiceIds }),
      ]);
      if (paymentsResult.error || balancesResult.error) {
        throw paymentsResult.error ?? balancesResult.error;
      }
      setPayments(paymentsResult.data ?? []);
      setBalances(Object.fromEntries(
        (balancesResult.data ?? []).map((balance: {
          invoice_id: number | string;
          paid_amount: number | string;
          remaining_amount: number | string;
        }) => [String(balance.invoice_id), balance])
      ));
    } finally {
      setLoading(false);
    }
  }

  function getMessage(error: unknown) {
    if (typeof error === "object" && error && "message" in error) {
      return String(error.message);
    }
    return "تعذّر إكمال العملية.";
  }

  useEffect(() => { void load().catch(error => setMessage(getMessage(error))); }, [kind, page]);

  async function manage(record: AdminRecord, remove: boolean, event?: FormEvent<HTMLFormElement>) {
    event?.preventDefault();
    if (!admin || busy) return;
    if (remove && !window.confirm(`هل تريد حذف ${adminRecordLabels[record.kind]} نهائيًا؟`)) return;
    const values = event ? new FormData(event.currentTarget) : null;
    setBusy(true);
    setMessage("");
    try {
      const { error } = await supabase.rpc("admin_manage_finance_record", {
        p_kind: record.kind, p_id: record.id, p_revision: record.revision, p_delete: remove,
        p_date: values?.get("date") ?? null, p_amount: values?.get("amount") ?? null,
        p_label: values?.get("label") ?? null, p_details: values?.get("details") ?? null,
      });
      if (error) throw error;
      setEditing(null);
      setMessage(remove ? "تم حذف السجل." : "تم تعديل السجل.");
      try { await load(); }
      catch { setMessage("تم حفظ التغيير. تعذّر تحديث القائمة."); }
    } catch (error) {
      setMessage(getMessage(error));
    } finally {
      setBusy(false);
    }
  }

  function adminActions(record: AdminRecord) {
    if (!admin) return null;
    const label = adminRecordLabels[record.kind];
    if (editing?.kind !== record.kind || editing.id !== record.id) return (
      <div className="flex gap-3">
        <button type="button" disabled={busy} className="rounded border px-3 py-2"
          onClick={() => setEditing(record)}>تعديل {label}</button>
        <button type="button" disabled={busy} className="rounded border px-3 py-2 text-red-700"
          onClick={() => void manage(record, true)}>حذف {label}</button>
      </div>
    );
    return (
      <form className={box} onSubmit={event => void manage(editing, false, event)}>
        <fieldset disabled={busy} className="grid gap-2">
          <legend className="font-semibold">تعديل {label}</legend>
          <label>التاريخ<input className={field} name="date" type="date" required defaultValue={editing.date} /></label>
          <label>المبلغ بالريال<input className={field} name="amount" type="number" min="0.01" step="0.01"
            required defaultValue={editing.amount} /></label>
          {record.kind === "expense" && <>
            <label>المورّد<input className={field} name="label" defaultValue={editing.label ?? ""} /></label>
            <label>وصف المصروف<textarea className={field} name="details" required defaultValue={editing.details} /></label>
          </>}
          {record.kind === "invoice" && <>
            <label>رقم الفاتورة<input className={field} name="label" required defaultValue={editing.label ?? ""} /></label>
            <label>اسم العميل<input className={field} name="details" required defaultValue={editing.details} /></label>
          </>}
          <div className="flex gap-3">
            <button className="rounded bg-blue-700 px-4 py-2 text-white">حفظ التعديل</button>
            <button type="button" className="rounded border px-4 py-2" onClick={() => setEditing(null)}>إلغاء</button>
          </div>
        </fieldset>
      </form>
    );
  }

  async function save(event: FormEvent<HTMLFormElement>, invoiceId?: number) {
    event.preventDefault();
    if (busy) return;
    const form = event.currentTarget;
    const values = new FormData(form);
    const value = (key: string) => String(values.get(key) ?? "").trim();
    setBusy(true);
    setMessage("");
    try {
      const result = invoiceId !== undefined
        ? await supabase.rpc("record_customer_invoice_payment", {
            p_invoice_id: invoiceId,
            p_payment_date: value("date"),
            p_amount: Number(value("amount")),
          })
        : kind === "expenses"
          ? await supabase.from("branch_expenses").insert({
              branch_id: Number(value("branch")),
              expense_date: value("date"),
              supplier_name: value("supplier") || null,
              description: value("description"),
              amount: Number(value("amount")),
              advance_id: Number(value("advance")) || null,
            })
          : await supabase.from("customer_invoices").insert({
              branch_id: Number(value("branch")),
              invoice_number: value("invoice"),
              invoice_date: value("date"),
              customer_name: value("customer"),
              amount: Number(value("amount")),
              contract_id: Number(value("contract")) || null,
              external_request_id: Number(value("request")) || null,
            });
      if (result.error) throw result.error;
      form.reset();
      setMessage("تم الحفظ.");
      try {
        await load();
      } catch {
        setMessage("تم الحفظ. تعذّر تحديث القائمة، يرجى تحديث الصفحة.");
      }
    } catch (error) {
      setMessage(getMessage(error));
    } finally {
      setBusy(false);
    }
  }

  const idInput = (name: string, label: string, required = false) => (
    <label>{label}<input className={field} name={name} type="number" min="1" step="1" required={required} /></label>
  );

  return (
    <main dir="rtl" className="mx-auto grid max-w-4xl gap-5 p-6">
      <Link href="/finance">العودة إلى الملخّص المالي</Link>
      <h1 className="text-2xl font-bold">الحركة المالية</h1>
      <label>السجل
        <select className={field} value={kind} disabled={busy || loading} onChange={event => {
          setEditing(null);
          setMore(false);
          setPage(0);
          setKind(event.target.value as RecordKind);
        }}>
          <option value="expenses">مصروفات الفروع</option>
          <option value="invoices">فواتير العملاء</option>
        </select>
      </label>
      {message && <p role="status">{message}</p>}

      <form key={kind} className={box}
  onSubmit={event => void save(event)}
  onInvalidCapture={event => {
    const field = event.target as HTMLInputElement | HTMLTextAreaElement;
    const label = field.closest("label")?.textContent?.trim() || field.name;
    setMessage(`يرجى مراجعة خانة «${label}». ${field.validationMessage}`);
  }}>
        <h2 className="font-bold">{kind === "expenses" ? "إضافة مصروف" : "إضافة فاتورة عميل"}</h2>
        {idInput("branch", "رقم الفرع", true)}
        <label>التاريخ<input className={field} name="date" type="date" required /></label>
        <label>المبلغ بالريال<input className={field} name="amount" type="number" min="0.01" step="0.01" required /></label>
        {kind === "expenses" ? (
          <>
            <label>المورّد<input className={field} name="supplier" /></label>
            <label>وصف المصروف<textarea className={field} name="description" required /></label>
            {idInput("advance", "رقم العهدة المعتمدة (اختياري)")}
          </>
        ) : (
          <>
            <label>رقم الفاتورة<input className={field} name="invoice" required /></label>
            <label>اسم العميل<input className={field} name="customer" required /></label>
            <p>للربط، يُدخل رقم العقد أو رقم طلب الاختبار الخارجي.</p>
            {idInput("contract", "رقم العقد (اختياري)")}
            {idInput("request", "رقم طلب الاختبار الخارجي (اختياري)")}
          </>
        )}
        <button type="submit" disabled={busy}
  className="rounded bg-blue-700 px-4 py-2 text-white disabled:opacity-50">
  {busy ? "جارٍ الحفظ..." : "حفظ السجل"}
</button>
<p role="status">{busy ? "جارٍ انتظار نتيجة الحفظ..." : message}</p>
      </form>

      <h2 className="font-bold">السجلات المتاحة للحساب</h2>
      {(page > 0 || more) && <nav aria-label="صفحات السجلات" className="flex items-center gap-3">
        <button type="button" className="rounded border px-3 py-2" disabled={loading || busy || page === 0}
          onClick={() => { setEditing(null); setPage(page - 1); }}>السابق</button>
        <span>صفحة {page + 1}</span>
        <button type="button" className="rounded border px-3 py-2" disabled={loading || busy || !more}
          onClick={() => { setEditing(null); setPage(page + 1); }}>التالي</button>
      </nav>}
      {loading ? <p role="status">جارٍ تحميل السجلات…</p> : kind === "expenses" ? expenses.map(row => (
        <article className={box} key={row.id}>
          <p>مصروف {row.id} · فرع {row.branch_id} · {row.expense_date}</p>
          <p>{row.description} · {money.format(row.amount)}</p>
          {adminActions({ kind: "expense", id: row.id, revision: row.record_revision, date: row.expense_date,
            amount: row.amount, label: row.supplier_name, details: row.description })}
          <Attachments kind="expenses" id={row.id} onError={setMessage} />
        </article>
      )) : invoices.map(row => (
        <article className={box} key={row.id}>
          <p>فاتورة {row.invoice_number} · فرع {row.branch_id} · {row.invoice_date}</p>
          <p>{row.customer_name} · قيمة الفاتورة {money.format(Number(row.amount))}</p>
          {balances[String(row.id)] && (
            <dl className="grid grid-cols-2 gap-2 rounded bg-slate-50 p-3">
              <div>
                <dt>المدفوع</dt>
                <dd className="font-semibold">{money.format(Number(balances[String(row.id)].paid_amount))}</dd>
              </div>
              <div>
                <dt>المتبقي</dt>
                <dd className="font-semibold">{money.format(Number(balances[String(row.id)].remaining_amount))}</dd>
              </div>
            </dl>
          )}
          {adminActions({ kind: "invoice", id: row.id, revision: row.record_revision, date: row.invoice_date,
            amount: row.amount, label: row.invoice_number, details: row.customer_name })}
          <Attachments kind="invoices" id={row.id} onError={setMessage} />
          <form className={box} onSubmit={event => void save(event, row.id)}>
            <label>تاريخ الدفعة<input className={field} type="date" name="date" required /></label>
            <label>مبلغ الدفعة<input className={field} type="number" name="amount" min="0.01" step="0.01" required /></label>
            <button type="submit" disabled={busy}>تسجيل الدفعة</button>
          </form>
          {payments.filter(payment => payment.invoice_id === row.id).map(payment => (
            <section key={payment.id} className="grid gap-2 rounded border p-3">
              <p>دفعة مسجّلة · {payment.payment_date} · {money.format(payment.amount)}</p>
              {adminActions({ kind: "payment", id: payment.id, revision: payment.record_revision,
                date: payment.payment_date, amount: payment.amount })}
            </section>
          ))}
        </article>
      ))}
    </main>
  );
}

export default function TransactionsPage() {
  return (
    <ProtectedRoute allowedRoles={["admin", "accountant", "lab_manager", "branch_manager"]}>
      <Transactions />
    </ProtectedRoute>
  );
}