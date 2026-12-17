"use client";

import { useEffect, useState, type FormEvent } from "react";
import Link from "next/link";
import BackButton from "@/components/BackButton";
import FinanceAttachments from "@/components/FinanceAttachments";
import ProtectedRoute from "@/components/ProtectedRoute";
import { getSavedUser } from "@/lib/auth";
import { allExcelRows } from "@/lib/excelExport";
import { canSubmitJeddahFinance } from "@/lib/jeddahTechnicianFinance";
import { supabase } from "@/lib/supabase";
import { financeField as field, financePanel, financePrimary, financeSecondary, money, riyadhDate } from "../finance-ui";

type Advance = { id: number; purpose: string; amount: number };
type Expense = { id: number; expense_date: string; description: string; amount: number; advance_id: number };

function errorText(error: unknown) {
  return error && typeof error === "object" && "message" in error
    ? String(error.message) : "تعذّر إكمال العملية.";
}

function JeddahEntries({ staffId }: { staffId: number }) {
  const [advances, setAdvances] = useState<Advance[] | null>(null);
  const [expenses, setExpenses] = useState<Expense[] | null>(null);
  const [revision, setRevision] = useState(0);
  const [busy, setBusy] = useState(false);
  const [loadError, setLoadError] = useState("");
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");

  useEffect(() => {
    let active = true;
    setLoadError("");

    void allExcelRows<Advance>((from, to) => supabase.from("branch_advances")
      .select("id,purpose,amount").eq("branch_id", 2).eq("requester_id", staffId)
      .not("lab_manager_at", "is", null).order("id", { ascending: false }).range(from, to))
      .then(rows => { if (active) setAdvances(rows); })
      .catch(reason => { if (active) setLoadError(errorText(reason)); });

    void supabase.rpc("ramz_list_jeddah_technician_expenses").then(({ data, error }) => {
      if (!active) return;
      if (error) setLoadError(errorText(error));
      else setExpenses(data ?? []);
    });

    return () => { active = false; };
  }, [revision, staffId]);

  async function save(event: FormEvent<HTMLFormElement>, kind: "invoice" | "expense") {
    event.preventDefault();
    if (busy) return;
    const form = event.currentTarget;
    const data = new FormData(form);
    const value = (key: string) => String(data.get(key) ?? "").trim();
    const common = { p_date: value("date"), p_amount: value("amount") };
    const selectedFile = kind === "expense" ? data.get("receipt") : null;
    const receipt = selectedFile instanceof File && selectedFile.size > 0 ? selectedFile : null;
    const extensions: Record<string, string> = { "application/pdf": "pdf", "image/jpeg": "jpg", "image/png": "png" };
    if (receipt && (!extensions[receipt.type] || receipt.size > 10485760)) {
      setError("يرجى اختيار فاتورة PDF أو JPG أو PNG بحجم لا يتجاوز 10 ميغابايت.");
      return;
    }
    setBusy(true);
    setError("");
    setMessage("");
    try {
      const result = kind === "invoice"
        ? await supabase.rpc("ramz_submit_jeddah_technician_invoice", {
          ...common, p_number: value("number"), p_customer: value("customer"),
        })
        : await supabase.rpc("ramz_submit_jeddah_technician_expense", {
          ...common, p_advance_id: value("advance"), p_description: value("description"), p_supplier: value("supplier"),
        });
      if (result.error) throw result.error;
      // The expense has already been committed. Never resubmit it if the optional upload fails.
      form.reset();
      if (kind === "invoice") {
        setMessage("تم تسجيل فاتورة العميل لفرع جدة.");
      } else {
        setRevision(current => current + 1);
        setMessage("تم تسجيل المصروف. يمكنك إرفاق الفاتورة أو الإيصال من قائمة مصاريفك أدناه.");
        if (receipt) {
          try {
            const expenseId = String(result.data ?? "");
            if (!/^[1-9][0-9]*$/.test(expenseId)) throw new Error("لم يُرجع النظام رقم المصروف.");
            const path = `expenses/${expenseId}/${crypto.randomUUID()}.${extensions[receipt.type]}`;
            const upload = await supabase.storage.from("ramz-finance-attachments")
              .upload(path, receipt, { contentType: receipt.type, upsert: false });
            if (upload.error || upload.data?.path !== path) throw upload.error ?? new Error("لم يتم تأكيد رفع الملف.");
            const verify = await supabase.storage.from("ramz-finance-attachments").createSignedUrl(path, 60);
            if (verify.error || !verify.data?.signedUrl) throw verify.error ?? new Error("تعذّر تأكيد فتح الملف.");
            setMessage("تم تسجيل المصروف ورفع الفاتورة بنجاح.");
            setRevision(current => current + 1);
          } catch (uploadError) {
            setError("تم حفظ المصروف بالفعل. لا تعِد تسجيله. تعذّر تأكيد رفع المرفق: " + errorText(uploadError) + " يمكنك التحقق منه أو رفعه من قائمة مصاريفك أدناه.");
          }
        }
      }
    } catch (error) {
      setError(errorText(error));
    } finally {
      setBusy(false);
    }
  }

  return <main dir="rtl" className="mx-auto max-w-5xl space-y-4 p-4 sm:p-8">
    <BackButton href="/technician" />
    <header className="flex flex-wrap items-center justify-between gap-3">
      <h1 className="text-2xl font-bold">عهد وفواتير جدة</h1>
      <Link href="/branch-advances" className={financePrimary}>تقديم طلب عهدة</Link>
    </header>
    {message && <p className={financePanel} role="status">{message}</p>}
    {error && <p className="text-red-800" role="alert">{error}</p>}
    {loadError && <div className={financePanel}>
      <p className="text-red-800" role="alert">تعذّر تحميل العهد أو المصاريف. {loadError}</p>
      <button type="button" className={financeSecondary} onClick={() => setRevision(current => current + 1)}>إعادة المحاولة</button>
    </div>}
    <div className="grid items-start gap-4 sm:grid-cols-2">
      <form className={financePanel} onSubmit={event => void save(event, "invoice")}>
        <fieldset disabled={busy} className="grid gap-3">
          <legend className="mb-3 text-lg font-bold">فاتورة عميل</legend>
          <label>رقم الفاتورة<input className={field} name="number" maxLength={100} required /></label>
          <label>اسم العميل<input className={field} name="customer" maxLength={250} required /></label>
          <label>التاريخ<input className={field} name="date" type="date" defaultValue={riyadhDate()} required /></label>
          <label>المبلغ بالريال<input className={field} name="amount" type="number" min="0.01" max="9999999999.99" step="0.01" required /></label>
          <button className={financePrimary}>حفظ الفاتورة</button>
        </fieldset>
      </form>
      <form className={financePanel} onSubmit={event => void save(event, "expense")}>
        <fieldset disabled={busy || !advances?.length} className="grid gap-3">
          <legend className="mb-3 text-lg font-bold">مصروف من عهدة معتمدة</legend>
          <label>العهدة
            <select className={field} name="advance" defaultValue="" required>
              <option value="">اختر عهدة معتمدة</option>
              {advances?.map(row => <option key={row.id} value={row.id}>#{row.id} · {row.purpose} · {money.format(row.amount)}</option>)}
            </select>
          </label>
          <label>وصف المصروف<textarea className={field} name="description" maxLength={2000} required /></label>
          <label>المورّد (اختياري)<input className={field} name="supplier" maxLength={200} /></label>
          <label>التاريخ<input className={field} name="date" type="date" defaultValue={riyadhDate()} required /></label>
          <label>المبلغ بالريال<input className={field} name="amount" type="number" min="0.01" max="9999999999.99" step="0.01" required /></label>
          <label>إرفاق الفاتورة أو الإيصال (اختياري)
            <input className={field} name="receipt" type="file" accept="application/pdf,image/jpeg,image/png" />
            <span className="mt-1 block text-xs text-slate-600">PDF أو JPG أو PNG – حتى 10 ميغابايت</span>
          </label>
          <button className={financePrimary}>حفظ المصروف والمرفق</button>
        </fieldset>
        {advances?.length === 0 && <p className="mt-3 text-sm">تقدر تضيف مصروف بعد اعتماد العهدة المقدّمة من حسابك.</p>}
      </form>
    </div>
    <section className="space-y-3">
      <h2 className="text-lg font-bold">مصاريفي ومرفقاتها</h2>
      {expenses === null && !loadError && <p role="status">جارٍ تحميل المصاريف…</p>}
      {expenses?.length === 0 && <p>لا توجد مصاريف مسجّلة من حسابك.</p>}
      {expenses?.map(expense => <article key={expense.id} className={`${financePanel} space-y-2`}>
        <h3 className="font-semibold">{expense.description} · {money.format(expense.amount)}</h3>
        <p className="text-sm text-slate-600">العهدة رقم {expense.advance_id} · <bdi>{expense.expense_date}</bdi></p>
        <FinanceAttachments key={expense.id + ":" + revision} kind="expenses" id={expense.id} onError={setError} defaultOpen />
      </article>)}
    </section>
  </main>;
}

function JeddahFinanceAccess() {
  const user = getSavedUser();
  if (!user || !canSubmitJeddahFinance(user)) {
    return <p role="alert" className="p-6">حسابك غير مخوّل بإضافة عهد وفواتير جدة.</p>;
  }
  return <JeddahEntries staffId={Number(user.id)} />;
}

export default function Page() {
  return <ProtectedRoute allowedRoles={["technician"]}><JeddahFinanceAccess /></ProtectedRoute>;
}
