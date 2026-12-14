"use client";

import { canEditOwnBranch } from "@/lib/branchManagerEdits";
import { getPreferredBranch, savePreferredBranch } from "@/lib/branchPreference";
import { useEffect, useState, type FormEvent } from "react";
import Link from "next/link";
import BranchAdvanceBalances from "@/components/BranchAdvanceBalances";
import ExcelDownload from "@/components/ExcelDownload";
import { allExcelRows, excelDay, excelNumber, excelRowsForIds } from "@/lib/excelExport";
import ProtectedRoute from "@/components/ProtectedRoute";
import { canManagePrivateFinance, getSavedUser } from "@/lib/auth";
import { supabase } from "@/lib/supabase";
import { financeField as field, financePanel, financePrimary, financeSecondary, money, riyadhDate, useFinanceBranches } from "../finance-ui";

const bucket = "ramz-finance-attachments";
const box = "grid min-w-0 gap-3 rounded-lg border border-slate-200 p-4";

type RecordKind = "expenses" | "invoices";
type AdminRecord = {
  kind: "expense" | "invoice" | "payment";
  id: number;
  revision: number;
  date: string;
  amount: number;
  label?: string | null;
  details?: string;
  branchId?: number;
  advanceId?: number | null;
};
type ApprovedAdvance = { id: number; amount: number; purpose: string };
const adminRecordLabels = { expense: "المصروف", invoice: "الفاتورة", payment: "الدفعة" };
const pageSize = 50;

function ExpenseAdvanceField({ branchId, advanceId }: { branchId: number; advanceId: number | null }) {
  const [advances, setAdvances] = useState<ApprovedAdvance[] | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let active = true;
    void allExcelRows<ApprovedAdvance>((from, to) => supabase.from("branch_advances")
      .select("id,amount,purpose")
      .eq("branch_id", branchId)
      .not("lab_manager_at", "is", null)
      .order("id", { ascending: false })
      .range(from, to))
      .then(rows => { if (active) setAdvances(rows); })
      .catch(() => { if (active) setFailed(true); });
    return () => { active = false; };
  }, [branchId]);

  if (advances === null) {
    return <p role="status" className="text-sm text-slate-600">
      {failed ? "تعذّر تحميل العهد. أعد فتح تعديل المصروف لتغيير الربط." : "جارٍ تحميل العهد المعتمدة…"}
    </p>;
  }

  return <label className="min-w-0">العهدة المعتمدة
    <select className={field} name="advance" defaultValue={advanceId ?? ""}>
      <option value="">بدون ربط بعهدة</option>
      {advanceId !== null && !advances.some(advance => advance.id === advanceId) &&
        <option value={advanceId}>العهدة الحالية رقم {advanceId}</option>}
      {advances.map(advance => (
        <option key={advance.id} value={advance.id}>
          #{advance.id} · {money.format(advance.amount)} · {advance.purpose}
        </option>
      ))}
    </select>
  </label>;
}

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
    <details className="rounded-lg border border-slate-200 p-3" onToggle={event => {
      if (event.currentTarget.open && files === null && !attachmentMessage) void run(list);
    }}>
      <summary className="cursor-pointer font-medium">المرفقات</summary>
      <div className="mt-3 grid gap-2">
        {(files !== null || attachmentMessage) && <button type="button" className={financeSecondary} disabled={busy}
          onClick={() => void run(list)}>تحديث المرفقات</button>}
        {(busy || attachmentMessage) && <p role="status">{busy ? "جارٍ معالجة المرفق..." : attachmentMessage}</p>}
        {files?.length === 0 && <p>لا توجد مرفقات.</p>}
        {files?.map((name, index) => (
          <button key={name} type="button" className={financeSecondary} disabled={busy} onClick={() => void run(async () => {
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
                  setAttachmentMessage("تم رفع المرفق. تعذّر تحديث القائمة. اضغطي على تحديث المرفقات.");
                }
              });
            }}
          />
        </label>
      </div>
    </details>
  );
}

function Transactions() {
  const user = getSavedUser();
  const role = user?.role.trim().toLowerCase();
  const admin = role === "admin";
  const assignedBranch = role === "branch_manager" ? user?.branch_id : null;
  const { branches, branchName } = useFinanceBranches();
  const [branch, setBranch] = useState(() => getPreferredBranch());
  const [creating, setCreating] = useState(false);
  const [loadError, setLoadError] = useState("");
  const [page, setPage] = useState(0);
  const [more, setMore] = useState(false);
  const [loading, setLoading] = useState(true);
  const [editing, setEditing] = useState<AdminRecord | null>(null);
  const [kind, setKind] = useState<RecordKind>("expenses");
  const [advanceBalanceRevision, setAdvanceBalanceRevision] = useState(0);
  const [expenses, setExpenses] = useState<{ id: number; branch_id: number; expense_date: string; supplier_name: string | null; description: string; amount: number; record_revision: number; advance_id: number | null }[]>([]);
  const [invoices, setInvoices] = useState<{ id: number; branch_id: number; invoice_number: string; invoice_date: string; customer_name: string; amount: number; record_revision: number }[]>([]);
  const [payments, setPayments] = useState<{ id: number; invoice_id: number; payment_date: string; amount: number; record_revision: number }[]>([]);
  const [balances, setBalances] = useState<
    Record<string, { paid_amount: number | string; remaining_amount: number | string }>
  >({});
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);

  async function load() {
    setLoading(true);
    setLoadError("");
    try {
      const offset = page * pageSize;
      if (kind === "expenses") {
        const query = supabase.from("branch_expenses")
          .select("id,branch_id,expense_date,supplier_name,description,amount,record_revision,advance_id");
        if (assignedBranch || branch) query.eq("branch_id", assignedBranch ?? Number(branch));
        const { data, error } = await query.order("id", { ascending: false }).range(offset, offset + pageSize);
        if (error) throw error;
        setExpenses(data.slice(0, pageSize));
        setMore(data.length > pageSize);
        return;
      }

      const query = supabase.from("customer_invoices")
        .select("id,branch_id,invoice_number,invoice_date,customer_name,amount,record_revision");
      if (assignedBranch || branch) query.eq("branch_id", assignedBranch ?? Number(branch));
      const { data, error } = await query.order("id", { ascending: false }).range(offset, offset + pageSize);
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
    } catch (error) {
      setLoadError(getMessage(error));
      throw error;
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

  useEffect(() => { void load().catch(() => undefined); }, [kind, page, branch]);

  function canEditRecord(record: AdminRecord) {
    return admin || (record.kind !== "payment" && canEditOwnBranch(user, record.branchId));
  }

  async function manage(record: AdminRecord, remove: boolean, event?: FormEvent<HTMLFormElement>) {
    event?.preventDefault();
    if (busy || (remove ? !admin : !canEditRecord(record))) return;
    if (remove && !window.confirm(`هل تريد حذف ${adminRecordLabels[record.kind]} نهائيًا؟`)) return;
    const values = event ? new FormData(event.currentTarget) : null;
    setBusy(true);
    setMessage("");
    try {
      const fields = {
        p_id: record.id, p_revision: record.revision,
        p_date: values?.get("date") ?? null, p_amount: values?.get("amount") ?? null,
        p_label: values?.get("label") ?? null, p_details: values?.get("details") ?? null,
      };
      const advance = values?.get("advance");
      const { error } = record.kind === "expense" && !remove && typeof advance === "string"
        ? await supabase.rpc("admin_edit_expense_advance", { ...fields, p_advance_id: advance || null })
        : await supabase.rpc("admin_manage_finance_record", {
          ...fields, p_kind: record.kind, p_delete: remove,
        });
      if (error) throw error;
      setEditing(null);
      setMessage(remove ? "تم حذف السجل." : "تم تعديل السجل.");
      if (record.kind === "expense") setAdvanceBalanceRevision(value => value + 1);
      try { await load(); }
      catch { setMessage("تم حفظ التغيير. تعذّر تحديث القائمة."); }
    } catch (error) {
      setMessage(getMessage(error));
    } finally {
      setBusy(false);
    }
  }

  function adminActions(record: AdminRecord) {
    if (!canEditRecord(record)) return null;
    const label = adminRecordLabels[record.kind];
    if (editing?.kind !== record.kind || editing.id !== record.id) return (
      <details className="rounded-lg border border-slate-200 p-3">
        <summary className="cursor-pointer font-medium">إجراءات {label}</summary>
        <div className="mt-3 flex flex-wrap gap-2">
          <button type="button" disabled={busy} className={financeSecondary}
            onClick={() => setEditing(record)}>تعديل {label}</button>
          {admin && <button type="button" disabled={busy} className="min-h-11 rounded-lg border border-red-200 px-4 py-2 font-semibold text-red-700"
            onClick={() => void manage(record, true)}>حذف {label}</button>}
        </div>
      </details>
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
            {record.branchId != null &&
              <ExpenseAdvanceField branchId={record.branchId} advanceId={editing.advanceId ?? null} />}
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
      const newRecord = invoiceId === undefined;
      if (newRecord && kind === "expenses") setAdvanceBalanceRevision(value => value + 1);
      if (newRecord) setCreating(false);
      setMessage(newRecord ? "تم تسجيل العملية." : "تم تسجيل الدفعة.");
      if (newRecord && page > 0) {
        setPage(0);
        return;
      }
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

  const recordLabel = kind === "expenses" ? "مصروفات الفروع" : "فواتير العملاء";
  const actionLabel = kind === "expenses" ? "إضافة مصروف" : "إضافة فاتورة";
  const allowedBranches = assignedBranch
    ? [{ id: assignedBranch, name: branchName(assignedBranch) }]
    : branches;
  const defaultBranch = assignedBranch ? String(assignedBranch) : branch || (allowedBranches.length === 1 ? String(allowedBranches[0].id) : "");
  const records = kind === "expenses" ? expenses : invoices;

  async function transactionSheets() {
    let expenseQuery = supabase.from("branch_expenses")
      .select("id,branch_id,expense_date,supplier_name,description,amount,advance_id")
      .order("id", { ascending: false });
    let invoiceQuery = supabase.from("customer_invoices")
      .select("id,branch_id,invoice_number,invoice_date,customer_name,amount,contract_id,external_request_id")
      .order("id", { ascending: false });
    const branchScope = assignedBranch ?? (branch ? Number(branch) : null);
    if (branchScope != null) {
      expenseQuery = expenseQuery.eq("branch_id", branchScope);
      invoiceQuery = invoiceQuery.eq("branch_id", branchScope);
    }

    const [expenseRows, invoiceRows] = await Promise.all([
      allExcelRows((from, to) => expenseQuery.range(from, to)),
      allExcelRows((from, to) => invoiceQuery.range(from, to)),
    ]);
    const invoiceIds = invoiceRows.map(row => row.id);
    async function loadExportBalances() {
      const byId = new Map<string, { paid_amount: number | string; remaining_amount: number | string }>();
      for (let offset = 0; offset < invoiceIds.length; offset += pageSize) {
        const { data, error } = await supabase.rpc("customer_invoice_balances", {
          p_invoice_ids: invoiceIds.slice(offset, offset + pageSize),
        });
        if (error) throw error;
        for (const row of data ?? []) byId.set(String(row.invoice_id), row);
      }
      return byId;
    }
    const [paymentRows, exportBalances] = await Promise.all([
      excelRowsForIds(invoiceIds, (ids, from, to) => supabase.from("customer_invoice_payments")
        .select("id,invoice_id,payment_date,amount").in("invoice_id", ids)
        .order("id", { ascending: false }).range(from, to)),
      loadExportBalances(),
    ]);
    const invoiceById = new Map(invoiceRows.map(invoice => [String(invoice.id), invoice]));
    return [{
      name: "المصروفات",
      headers: ["رقم السجل", "الفرع", "التاريخ", "المورّد", "الوصف", "المبلغ (ر.س)", "رقم العهدة"],
      rows: expenseRows.map(row => [String(row.id), branchName(row.branch_id), excelDay(row.expense_date),
        row.supplier_name, row.description, excelNumber(row.amount), row.advance_id == null ? null : String(row.advance_id)]),
    }, {
      name: "فواتير العملاء",
      headers: ["رقم الفاتورة", "الفرع", "التاريخ", "العميل", "قيمة الفاتورة (ر.س)", "المدفوع (ر.س)",
        "المتبقي (ر.س)", "رقم سجل العقد", "رقم سجل طلب الفحص"],
      rows: invoiceRows.map(row => {
        const balance = exportBalances.get(String(row.id));
        return [String(row.invoice_number), branchName(row.branch_id), excelDay(row.invoice_date),
          row.customer_name, excelNumber(row.amount), excelNumber(balance?.paid_amount), excelNumber(balance?.remaining_amount),
          row.contract_id == null ? null : String(row.contract_id),
          row.external_request_id == null ? null : String(row.external_request_id)];
      }),
    }, {
      name: "الدفعات",
      headers: ["رقم الدفعة", "رقم الفاتورة", "العميل", "الفرع", "التاريخ", "المبلغ (ر.س)"],
      rows: paymentRows.map(row => {
        const invoice = invoiceById.get(String(row.invoice_id));
        return [String(row.id), String(invoice?.invoice_number ?? row.invoice_id), invoice?.customer_name,
          invoice ? branchName(invoice.branch_id) : null, excelDay(row.payment_date), excelNumber(row.amount)];
      }),
    }];
  }

  function selectKind(next: RecordKind) {
    setEditing(null);
    setCreating(false);
    setMessage("");
    setMore(false);
    setPage(0);
    setKind(next);
  }

  return (
    <main dir="rtl" className="mx-auto w-full min-w-0 max-w-5xl space-y-5 p-4 sm:p-8">
      <header className="space-y-3">
        <div className="flex flex-wrap gap-2">
          <Link href="/finance" className={financeSecondary}>الملخّص المالي</Link>
          {canManagePrivateFinance(user) && <Link href="/finance/bank-expenses" className={financeSecondary}>مصاريف الحساب البنكي</Link>}
        </div>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h1 className="text-2xl font-bold text-blue-900 sm:text-3xl">المصروفات والفواتير</h1>
          <ExcelDownload file="finance-transactions" sheets={transactionSheets}
            label="تنزيل الحركة المالية Excel" disabled={busy || loading} />
        </div>
      </header>

      <section className={financePanel} aria-label="اختيار السجل">
        <div className="flex flex-wrap items-end justify-between gap-4">
          <div role="group" aria-label="نوع السجل" className="flex flex-wrap gap-2">
            {([
              ["expenses", "المصروفات"],
              ["invoices", "فواتير العملاء"],
            ] as const).map(([value, label]) => (
              <button key={value} type="button" disabled={busy || loading}
                aria-pressed={kind === value} onClick={() => { if (kind !== value) selectKind(value); }}
                className={kind === value ? financePrimary : financeSecondary}>
                {label}
              </button>
            ))}
          </div>
          <div className="flex w-full flex-wrap items-end gap-3 sm:w-auto">
            {allowedBranches.length > 1 && <label className="min-w-0 grow text-sm font-medium">
              الفرع
              <select className={field} value={branch} disabled={busy || loading} onChange={event => {
                savePreferredBranch(event.target.value);
                setBranch(event.target.value);
                setPage(0);
                setMore(false);
                setCreating(false);
                setEditing(null);
                setMessage("");
              }}>
                <option value="">كل الفروع المتاحة</option>
                {allowedBranches.map(row => <option key={row.id} value={row.id}>{row.name}</option>)}
              </select>
            </label>}
            <button type="button" className={creating ? financeSecondary : financePrimary}
              aria-expanded={creating} aria-controls="finance-entry-form" disabled={busy || loading}
              onClick={() => {
                setCreating(current => !current);
                setEditing(null);
                setMessage("");
              }}>
              {creating ? "إغلاق النموذج" : actionLabel}
            </button>
          </div>
        </div>
      </section>

      {kind === "expenses" && <BranchAdvanceBalances month={riyadhDate().slice(0, 7)}
        branch={assignedBranch ?? branch} revision={advanceBalanceRevision} />}

      {(message || busy) && <p className={financePanel} role="status">{busy ? "جارٍ حفظ التغيير…" : message}</p>}
      {creating && <form id="finance-entry-form" key={kind} className={financePanel}
        onSubmit={event => void save(event)} onInvalidCapture={event => {
          const input = event.target as HTMLInputElement;
          const label = input.closest("label")?.textContent?.trim() || input.name;
          setMessage(`يرجى مراجعة خانة «${label}». ${input.validationMessage}`);
        }}>
        <fieldset disabled={busy} className="grid min-w-0 gap-4">
          <legend className="mb-4 text-lg font-bold text-blue-900">{actionLabel}</legend>
          <div className="grid gap-3 sm:grid-cols-3">
            {allowedBranches.length ? <label className="min-w-0">
              الفرع
              <select className={field} name="branch" defaultValue={defaultBranch} required>
                {allowedBranches.length > 1 && <option value="">اختاري الفرع</option>}
                {allowedBranches.map(row => <option key={row.id} value={row.id}>{row.name}</option>)}
              </select>
            </label> : idInput("branch", "رقم الفرع", true)}
            <label>التاريخ<input className={field} name="date" type="date" defaultValue={riyadhDate()} required /></label>
            <label>المبلغ بالريال<input className={field} name="amount" type="number" min="0.01" step="0.01" required /></label>
          </div>
          {kind === "expenses" ? (
            <div className="grid gap-3 sm:grid-cols-2">
              <label>وصف المصروف<textarea className={field} name="description" required /></label>
              <label>المورّد (اختياري)<input className={field} name="supplier" /></label>
            </div>
          ) : (
            <div className="grid gap-3 sm:grid-cols-2">
              <label>رقم الفاتورة<input className={field} name="invoice" required /></label>
              <label>اسم العميل<input className={field} name="customer" required /></label>
            </div>
          )}
          <details className="rounded-lg border border-slate-200 p-3">
            <summary className="cursor-pointer font-medium">{kind === "expenses" ? "ربط بعهدة (اختياري)" : "ربط بعقد أو طلب فحص (اختياري)"}</summary>
            <div className="mt-3 grid gap-3 sm:grid-cols-2">
              {kind === "expenses" ? idInput("advance", "رقم العهدة المعتمدة") : <>
                {idInput("contract", "رقم العقد")}
                {idInput("request", "رقم طلب الفحص الخارجي")}
              </>}
            </div>
          </details>
          <div><button type="submit" className={financePrimary}>{busy ? "جارٍ الحفظ…" : "حفظ السجل"}</button></div>
        </fieldset>
      </form>}

      <section className="space-y-3" aria-label={recordLabel}>
        <h2 className="text-lg font-bold text-blue-900">{recordLabel}</h2>
        {(page > 0 || more) && <nav aria-label="صفحات السجلات" className="flex flex-wrap items-center gap-3">
          <button type="button" className={financeSecondary} disabled={loading || busy || page === 0}
            onClick={() => { setEditing(null); setPage(page - 1); }}>السابق</button>
          <span>صفحة {page + 1}</span>
          <button type="button" className={financeSecondary} disabled={loading || busy || !more}
            onClick={() => { setEditing(null); setPage(page + 1); }}>التالي</button>
        </nav>}
        {loading ? <p className={financePanel} role="status">جارٍ تحميل السجلات…</p>
          : loadError ? <div className={financePanel}>
            <p role="alert" className="mb-3">تعذّر تحميل السجلات. {loadError}</p>
            <button type="button" className={financeSecondary} onClick={() => void load().catch(() => undefined)}>إعادة المحاولة</button>
          </div>
          : !records.length ? <p className={financePanel}>{kind === "expenses" ? "لا توجد مصروفات في هذا العرض." : "لا توجد فواتير في هذا العرض."}</p>
          : kind === "expenses" ? expenses.map(row => (
            <article className={`${financePanel} space-y-3`} key={row.id}>
              <header className="flex flex-wrap items-start justify-between gap-2">
                <div className="min-w-0">
                  <h3 className="break-words font-semibold">{row.description}</h3>
                  <p className="text-sm text-slate-600">{branchName(row.branch_id)} · {row.expense_date}{row.supplier_name ? ` · ${row.supplier_name}` : ""}</p>
                  <p className="text-sm text-slate-600">{row.advance_id == null ? "غير مرتبط بعهدة" : `العهدة رقم ${row.advance_id}`}</p>
                </div>
                <strong className="text-lg tabular-nums text-blue-900">{money.format(row.amount)}</strong>
              </header>
              {adminActions({ kind: "expense", id: row.id, revision: row.record_revision, date: row.expense_date,
                amount: row.amount, label: row.supplier_name, details: row.description,
                branchId: row.branch_id, advanceId: row.advance_id })}
              <Attachments kind="expenses" id={row.id} onError={setMessage} />
            </article>
          )) : invoices.map(row => {
            const balance = balances[String(row.id)];
            const invoicePayments = payments.filter(payment => String(payment.invoice_id) === String(row.id));
            const remaining = balance ? Number(balance.remaining_amount) : null;
            return (
              <article className={`${financePanel} space-y-3`} key={row.id}>
                <header className="flex flex-wrap items-start justify-between gap-2">
                  <div className="min-w-0">
                    <h3 className="break-words font-semibold">فاتورة {row.invoice_number} · {row.customer_name}</h3>
                    <p className="text-sm text-slate-600">{branchName(row.branch_id)} · {row.invoice_date}</p>
                  </div>
                  <strong className="text-lg tabular-nums text-blue-900">{money.format(Number(row.amount))}</strong>
                </header>
                {balance && <dl className="grid grid-cols-2 gap-2 rounded-lg bg-slate-50 p-3">
                  <div><dt className="text-sm text-slate-600">المدفوع</dt><dd className="font-semibold tabular-nums">{money.format(Number(balance.paid_amount))}</dd></div>
                  <div><dt className="text-sm text-slate-600">المتبقي</dt><dd className="font-semibold tabular-nums">{money.format(Number(remaining))}</dd></div>
                </dl>}
                <details className="rounded-lg border border-slate-200 p-3"
                  open={editing?.kind === "payment" && invoicePayments.some(payment => payment.id === editing.id) ? true : undefined}>
                  <summary className="cursor-pointer font-medium">الدفعات{remaining === 0 ? " · مدفوعة بالكامل" : ""}</summary>
                  <div className="mt-3 grid gap-3">
                    {remaining !== 0 && <form className={box} onSubmit={event => void save(event, row.id)}>
                      <div className="grid gap-3 sm:grid-cols-2">
                        <label>تاريخ الدفعة<input className={field} type="date" name="date" defaultValue={riyadhDate()} required /></label>
                        <label>مبلغ الدفعة<input className={field} type="number" name="amount" min="0.01"
                          max={remaining !== null && remaining > 0 ? remaining : undefined} step="0.01" required /></label>
                      </div>
                      <div><button type="submit" className={financePrimary} disabled={busy}>تسجيل الدفعة</button></div>
                    </form>}
                    {invoicePayments.length === 0 && <p className="text-sm text-slate-600">لا توجد دفعات مسجّلة.</p>}
                    {invoicePayments.map(payment => (
                      <section key={payment.id} className={box}>
                        <p>{payment.payment_date} · {money.format(payment.amount)}</p>
                        {adminActions({ kind: "payment", id: payment.id, revision: payment.record_revision,
                          date: payment.payment_date, amount: payment.amount })}
                      </section>
                    ))}
                  </div>
                </details>
                {adminActions({ kind: "invoice", id: row.id, revision: row.record_revision, date: row.invoice_date,
                  amount: row.amount, label: row.invoice_number, details: row.customer_name, branchId: row.branch_id })}
                <Attachments kind="invoices" id={row.id} onError={setMessage} />
              </article>
            );
          })}
      </section>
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
