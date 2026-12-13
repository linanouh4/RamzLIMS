"use client";

import { getPreferredBranch, savePreferredBranch } from "@/lib/branchPreference";
import { useEffect, useRef, useState, type FormEvent } from "react";
import BackButton from "@/components/BackButton";
import ExcelDownload from "@/components/ExcelDownload";
import { allExcelRows, excelDay, excelNumber } from "@/lib/excelExport";
import ProtectedRoute from "@/components/ProtectedRoute";
import { canManagePrivateFinance, getSavedUser } from "@/lib/auth";
import { supabase } from "@/lib/supabase";
import { financeField, financePanel, financePrimary, financeSecondary, money, riyadhDate, useFinanceBranches } from "../finance-ui";

type BankExpense = {
  id: string;
  branch_id: number;
  expense_date: string;
  beneficiary: string;
  description: string;
  amount: number;
  bank_reference: string | null;
  record_revision: number;
};

type BankExpenseList = { rows: BankExpense[]; total: number };
type Editor = { id: string; expense?: BankExpense };
const pageSize = 30;

async function loadExpenses(month: string, branch: string, offset: number) {
  const { data, error } = await supabase.rpc("list_branch_bank_expenses", {
    p_month: `${month}-01`, p_branch_id: branch ? Number(branch) : null, p_offset: offset,
  });
  if (error) throw error;
  return data as BankExpenseList;
}

function BankExpenseLedger() {
  const { branches, branchName } = useFinanceBranches();
  const [month, setMonth] = useState(() => riyadhDate().slice(0, 7));
  const [branch, setBranch] = useState(() => getPreferredBranch());
  const [page, setPage] = useState(0);
  const [refresh, setRefresh] = useState(0);
  const [list, setList] = useState<BankExpenseList | null>(null);
  const [loadError, setLoadError] = useState(false);
  const [editor, setEditor] = useState<Editor | null>(null);
  const [busy, setBusy] = useState(false);
  const pending = useRef(false);
  const [error, setError] = useState("");
  const [status, setStatus] = useState("");

  async function expenseSheets() {
    let total = 0;
    const rows = await allExcelRows<BankExpense>(async offset => {
      const result = await loadExpenses(month, branch, offset);
      if (offset === 0) total = result.total;
      return { data: result.rows.slice(0, pageSize), error: null };
    });
    return [{
      name: "المصاريف البنكية",
      headers: ["الفرع", "تاريخ الدفع", "المستفيد", "البيان", "مرجع العملية", "المبلغ (ر.س)"],
      rows: [
        ...rows.map(expense => [branchName(expense.branch_id), excelDay(expense.expense_date),
          expense.beneficiary, expense.description, expense.bank_reference, excelNumber(expense.amount)]),
        ["الإجمالي", null, null, null, null, excelNumber(total)],
      ],
    }];
  }

  useEffect(() => {
    let active = true;
    async function load() {
      try {
        const result = await loadExpenses(month, branch, page * pageSize);
        if (active) setList(result);
      } catch {
        if (active) setLoadError(true);
      }
    }

    void load();
    return () => { active = false; };
  }, [month, branch, page, refresh]);

  function reload(nextPage: number) {
    setList(null);
    setLoadError(false);
    setPage(nextPage);
    setRefresh(value => value + 1);
  }

  function openEditor(expense?: BankExpense) {
    setError("");
    setStatus("");
    setEditor({ id: expense?.id ?? crypto.randomUUID(), expense });
  }

  async function mutate(action: () => Promise<void>) {
    if (pending.current) return;
    pending.current = true;
    setBusy(true);
    setError("");
    setStatus("");
    try {
      await action();
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : "تعذّر حفظ التغيير. حاولي مرة أخرى.");
    } finally {
      pending.current = false;
      setBusy(false);
    }
  }

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!editor) return;
    const form = new FormData(event.currentTarget);
    const value = (key: string) => String(form.get(key) ?? "").trim();
    const expense = {
      branch_id: Number(value("branch")), expense_date: value("date"), beneficiary: value("beneficiary"),
      description: value("description"), amount: Number(value("amount")), bank_reference: value("reference") || null,
    };
    if (!expense.branch_id || !expense.beneficiary || !expense.description || !(expense.amount > 0)) {
      setError("راجعي الفرع والمستفيد والبيان والمبلغ.");
      return;
    }

    await mutate(async () => {
      const rows = supabase.from("branch_bank_expenses");
      if (editor.expense) {
        const result = await rows.update(expense).eq("id", editor.id)
          .eq("record_revision", editor.expense.record_revision).select("id").maybeSingle();
        if (result.error) throw result.error;
        if (!result.data) throw new Error("تغيّر المصروف منذ فتحه. حدّثي السجل قبل تعديله.");
      } else {
        const result = await rows.upsert({ id: editor.id, ...expense }, { onConflict: "id", ignoreDuplicates: true });
        if (result.error) throw result.error;
      }
      setEditor(null);
      setMonth(expense.expense_date.slice(0, 7));
      setStatus(editor.expense ? "تم حفظ التعديل." : "تم تسجيل المصروف البنكي.");
      reload(0);
    });
  }

  async function remove(expense: BankExpense) {
    if (!window.confirm("هل تريدين حذف هذا المصروف البنكي؟")) return;
    await mutate(async () => {
      const result = await supabase.from("branch_bank_expenses").delete()
        .eq("id", expense.id).eq("record_revision", expense.record_revision).select("id").maybeSingle();
      if (result.error) throw result.error;
      if (!result.data) throw new Error("تغيّر المصروف منذ عرضه. حدّثي السجل قبل حذفه.");
      setStatus("تم حذف المصروف البنكي.");
      reload(page > 0 && list?.rows.length === 1 ? page - 1 : page);
    });
  }

  const editing = editor?.expense;
  const today = riyadhDate();

  return (
    <main dir="rtl" className="mx-auto w-full min-w-0 max-w-5xl space-y-5 p-4 sm:p-8">
      <header className="flex flex-wrap items-center justify-between gap-3">
        <div className="space-y-3">
          <BackButton href="/finance" />
          <h1 className="text-2xl font-bold text-blue-900">مصاريف الحساب البنكي</h1>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <ExcelDownload file={`bank-expenses-${month}`} sheets={expenseSheets}
            disabled={busy || !list} label="تنزيل المصاريف البنكية Excel" />
          {!editor && <button type="button" className={financePrimary} onClick={() => openEditor()} disabled={busy}>
            تسجيل مصروف بنكي
          </button>}
        </div>
      </header>

      {status && <p role="status" className="text-green-800">{status}</p>}
      {error && <p role="alert" className="text-red-700">{error}</p>}

      {editor && (
        <form key={editor.id} className={financePanel} onSubmit={save}>
          <fieldset disabled={busy} className="grid gap-3 sm:grid-cols-2">
            <legend className="mb-3 font-semibold">{editing ? "تعديل المصروف البنكي" : "مصروف بنكي جديد"}</legend>
            <label>الفرع
              <select name="branch" className={financeField} defaultValue={editing?.branch_id ?? branch} required>
                <option value="">اختاري الفرع</option>
                {branches.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
                {editing && !branches.some(item => item.id === editing.branch_id) &&
                  <option value={editing.branch_id}>{branchName(editing.branch_id)}</option>}
              </select>
            </label>
            <label>تاريخ الدفع<input name="date" type="date" className={financeField} required
              defaultValue={editing?.expense_date ?? (today.startsWith(month) ? today : `${month}-01`)} /></label>
            <label>المستفيد<input name="beneficiary" className={financeField} maxLength={200} defaultValue={editing?.beneficiary} required /></label>
            <label>المبلغ (ر.س)<input name="amount" type="number" className={financeField} min="0.01"
              max="9999999999.99" step="0.01" defaultValue={editing?.amount} required /></label>
            <label>البيان<input name="description" className={financeField} maxLength={500} defaultValue={editing?.description} required /></label>
            <label>مرجع العملية (اختياري)<input name="reference" className={financeField} maxLength={100} defaultValue={editing?.bank_reference ?? ""} /></label>
            <div className="flex gap-2">
              <button type="submit" className={financePrimary}>{busy ? "جارٍ الحفظ…" : "حفظ"}</button>
              <button type="button" className={financeSecondary} onClick={() => { setEditor(null); setError(""); }}>إلغاء</button>
            </div>
          </fieldset>
        </form>
      )}

      <section className={`${financePanel} grid gap-3 sm:grid-cols-3`} aria-label="تصفية المصاريف البنكية">
        <label>الفرع
          <select className={financeField} value={branch} disabled={busy || Boolean(editor)} onChange={event => {
            savePreferredBranch(event.target.value);
            setBranch(event.target.value);
            reload(0);
          }}>
            <option value="">كل الفروع</option>
            {branches.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
          </select>
        </label>
        <label>الشهر
          <input type="month" required className={financeField} value={month} disabled={busy || Boolean(editor)}
            onChange={event => {
              if (event.target.value) {
                setMonth(event.target.value);
                reload(0);
              }
            }} />
        </label>
        <p className="self-center">إجمالي الشهر <strong className="block text-lg">{list ? money.format(list.total) : "—"}</strong></p>
      </section>

      {loadError ? (
        <div role="alert" className={financePanel}>
          <p>تعذّر تحميل المصاريف البنكية.</p>
          <button type="button" className={financeSecondary} onClick={() => reload(page)}>إعادة المحاولة</button>
        </div>
      ) : !list ? <p role="status">جارٍ تحميل المصاريف…</p> : list.rows.length === 0 ? <p className={financePanel}>لا توجد مصاريف بنكية في هذا الشهر.</p> : (
        <ul className="space-y-3">
          {list.rows.slice(0, pageSize).map(expense => (
            <li key={expense.id} className={`${financePanel} flex flex-wrap items-start justify-between gap-3`}>
              <div className="min-w-0 break-words">
                <strong>{expense.beneficiary}</strong>
                <p>{expense.description}</p>
                <p className="text-sm text-slate-600">{branchName(expense.branch_id)} · <bdi>{expense.expense_date}</bdi></p>
                {expense.bank_reference && <p className="text-sm text-slate-600">مرجع العملية <bdi>{expense.bank_reference}</bdi></p>}
              </div>
              <div>
                <strong className="block">{money.format(expense.amount)}</strong>
                <div className="mt-2 flex gap-2">
                  <button type="button" className={financeSecondary} disabled={busy || Boolean(editor)}
                    onClick={() => openEditor(expense)}>تعديل</button>
                  <button type="button" className={financeSecondary} disabled={busy || Boolean(editor)}
                    onClick={() => void remove(expense)}>حذف</button>
                </div>
              </div>
            </li>
          ))}
        </ul>
      )}
      {list && (page > 0 || list.rows.length > pageSize) && (
        <nav className="flex gap-2" aria-label="صفحات المصاريف البنكية">
          <button type="button" className={financeSecondary} disabled={page === 0 || busy || Boolean(editor)}
            onClick={() => reload(page - 1)}>السابق</button>
          <button type="button" className={financeSecondary} disabled={list.rows.length <= pageSize || busy || Boolean(editor)}
            onClick={() => reload(page + 1)}>التالي</button>
        </nav>
      )}
    </main>
  );
}

function PrivateBankExpenses() {
  return canManagePrivateFinance(getSavedUser())
    ? <BankExpenseLedger />
    : <p dir="rtl" className="p-4">مصاريف الحساب البنكي متاحة لمدير النظام الرئيسي والمحاسب.</p>;
}

export default function BankExpensesPage() {
  return <ProtectedRoute allowedRoles={["admin", "accountant"]}><PrivateBankExpenses /></ProtectedRoute>;
}
