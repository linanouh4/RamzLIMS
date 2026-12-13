"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import BackButton from "@/components/BackButton";
import ExcelDownload from "@/components/ExcelDownload";
import { allExcelRows, excelDay, excelNumber } from "@/lib/excelExport";
import ProtectedRoute from "@/components/ProtectedRoute";
import { getSavedUser } from "@/lib/auth";
import { supabase } from "@/lib/supabase";
import { canManageQurayyatCustody, financeField, financePanel, financePrimary, financeSecondary, money, riyadhDate } from "../finance-ui";

const kinds = {
  advance: "صرف عهدة",
  expense: "تسجيل مصروف",
  reimbursement: "سداد مستحق للموظف",
  return: "استرداد من العهدة",
} as const;
type Kind = keyof typeof kinds;

type Employee = {
  id: number;
  name: string;
  can_record_meals: boolean;
  carried: number;
  meals: number;
  advance: number;
  expense: number;
  returned: number;
  reimbursed: number;
  balance: number;
};

type Entry = {
  row_key: string;
  expense_id: number | null;
  cash_key: string | null;
  record_revision: number;
  employee_id: number | null;
  kind: Kind;
  entry_date: string;
  amount: number;
  note: string;
  supplier: string | null;
  meals: boolean;
};

type Ledger = { employees: Employee[]; entries: Entry[] };
const pageSize = 25;

function errorMessage(error: unknown) {
  return error && typeof error === "object" && "message" in error
    ? String(error.message) : "تعذّر إكمال العملية.";
}

function EmployeeOptions({ employees }: { employees: Employee[] }) {
  return <>
    <option value="">اختاري الموظف</option>
    {employees.map(employee => <option key={employee.id} value={employee.id}>{employee.name}</option>)}
  </>;
}

function CustodyLedger() {
  const [data, setData] = useState<Ledger | null>(null);
  const [month, setMonth] = useState(() => riyadhDate().slice(0, 7));
  const [editing, setEditing] = useState<Entry | null>(null);
  const editPanel = useRef<HTMLFormElement>(null);
  const [page, setPage] = useState(0);
  const [reload, setReload] = useState(0);
  const [loadError, setLoadError] = useState("");
  const [message, setMessage] = useState("");
  const [saveError, setSaveError] = useState("");
  const [busy, setBusy] = useState(false);
  const [kind, setKind] = useState<Kind>("advance");
  const [employeeId, setEmployeeId] = useState("");
  const savedAttempt = useRef<{ key: string; input: string } | null>(null);
  const employee = data?.employees.find(row => String(row.id) === employeeId);
  const editedEmployee = data?.employees.find(row => row.id === editing?.employee_id);
  const formKind = editing?.kind ?? kind;
  const showMeals = formKind === "expense" && (editing ? editedEmployee : employee)?.can_record_meals;

  async function ledgerSheets() {
    let employees: Employee[] = [];
    const entries = await allExcelRows<Entry>(async offset => {
      const { data, error } = await supabase.rpc("qurayyat_employee_finance", { p_offset: offset, p_month: `${month}-01` });
      if (error) return { data: null, error };
      const ledger = data as Ledger;
      if (offset === 0) employees = ledger.employees;
      return { data: ledger.entries.slice(0, pageSize), error: null };
    });
    const names = new Map(employees.map(employee => [employee.id, employee.name]));
    return [{
      name: "أرصدة العهد",
      headers: ["الموظف", "الرصيد المرحّل", "العهد المصروفة", "المصاريف", "منها إعاشات", "أعاد للمختبر",
        "سُدّد للموظف", "باقي معه للمختبر", "له عند المختبر"],
      rows: employees.map(row => [row.name, excelNumber(row.carried), excelNumber(row.advance), excelNumber(row.expense),
        row.can_record_meals ? excelNumber(row.meals) : null, excelNumber(row.returned), excelNumber(row.reimbursed),
        Math.max(row.balance, 0), Math.max(-row.balance, 0)]),
    }, {
      name: "حركات الشهر",
      headers: ["التاريخ", "الموظف", "نوع الحركة", "الوصف", "المورّد", "المبلغ (ر.س)"],
      rows: entries.map(row => [excelDay(row.entry_date), row.employee_id == null ? "مصروف بدون موظف" : names.get(row.employee_id) ?? null,
        row.meals ? "إعاشات" : kinds[row.kind], row.note, row.supplier, excelNumber(row.amount)]),
    }];
  }

  useEffect(() => {
    let active = true;
    async function load() {
      try {
        const { data: result, error } = await supabase.rpc("qurayyat_employee_finance", { p_offset: page * pageSize, p_month: `${month}-01` });
        if (error) throw error;
        if (active) setData(result as Ledger);
      } catch (error) {
        if (active) setLoadError(errorMessage(error));
      }
    }
    void load();
    return () => { active = false; };
  }, [month, page, reload]);

  function refresh(nextPage: number) {
    setData(null);
    setLoadError("");
    setPage(nextPage);
    setReload(value => value + 1);
  }

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    const form = event.currentTarget;
    const values = new FormData(form);
    const args = {
      p_amount: Number(values.get("amount")), p_date: String(values.get("date")),
      p_note: String(values.get("note")).trim(),
      p_supplier: String(values.get("supplier") ?? "").trim() || null,
      p_meals: values.has("meals"),
    };
    if ((!editing && !employee) || !args.p_note || !Number.isFinite(args.p_amount) || args.p_amount <= 0) {
      setSaveError("راجعي الموظف والمبلغ ووصف الحركة.");
      return;
    }
    setBusy(true);
    setSaveError("");
    setMessage("");
    try {
      if (editing) {
        const { error } = await supabase.rpc("change_qurayyat_custody_entry", {
          ...entryIdentity(editing), p_delete: false, ...args,
        });
        if (error) throw error;
        setEditing(null);
      } else {
        const createArgs = { ...args, p_employee: Number(employeeId), p_kind: kind };
        const input = JSON.stringify(createArgs);
        if (savedAttempt.current?.input !== input) savedAttempt.current = { key: crypto.randomUUID(), input };
        const { error } = await supabase.rpc("record_qurayyat_employee_finance", {
          p_key: savedAttempt.current.key, ...createArgs,
        });
        if (error) throw error;
        savedAttempt.current = null;
        form.reset();
      }
      setMessage(editing ? "تم تعديل الحركة وتحديث الرصيد." : "تم تسجيل الحركة وتحديث الرصيد.");
      setMonth(args.p_date.slice(0, 7));
      refresh(0);
    } catch (error) {
      setSaveError(errorMessage(error));
    } finally {
      setBusy(false);
    }
  }

  async function assign(event: FormEvent<HTMLFormElement>, row: Entry) {
    event.preventDefault();
    if (busy || row.expense_id == null) return;
    const employee = Number(new FormData(event.currentTarget).get("employee"));
    if (!employee) return;
    setBusy(true);
    setSaveError("");
    setMessage("");
    try {
      const { error } = await supabase.rpc("assign_qurayyat_expense_employee", {
        p_expense: row.expense_id, p_revision: row.record_revision, p_employee: employee,
      });
      if (error) throw error;
      if (editing?.row_key === row.row_key) setEditing(null);
      setMessage("تم ربط المصروف وتحديث رصيد الموظف.");
      refresh(page);
    } catch (error) {
      setSaveError(errorMessage(error));
    } finally {
      setBusy(false);
    }
  }

  function entryIdentity(row: Entry) {
    return { p_expense: row.expense_id, p_cash: row.cash_key, p_revision: row.record_revision };
  }

  function startEdit(row: Entry) {
    setEditing(row);
    setSaveError("");
    setMessage("");
    editPanel.current?.scrollIntoView({ block: "start", behavior: "smooth" });
  }

  async function remove(row: Entry) {
    if (busy || !window.confirm(`حذف حركة ${row.meals ? "إعاشات" : kinds[row.kind]} بمبلغ ${money.format(row.amount)}؟ سيُعاد حساب الرصيد.`)) return;
    setBusy(true);
    setSaveError("");
    setMessage("");
    try {
      const { error } = await supabase.rpc("change_qurayyat_custody_entry", { ...entryIdentity(row), p_delete: true });
      if (error) throw error;
      if (editing?.row_key === row.row_key) setEditing(null);
      setMessage("تم حذف الحركة وتحديث الرصيد.");
      refresh(entries.length === 1 && page > 0 ? page - 1 : page);
    } catch (error) {
      setSaveError(errorMessage(error));
    } finally {
      setBusy(false);
    }
  }

  const currentEmployees = data?.employees ?? [];
  const remainingCustody = currentEmployees.reduce((total, row) => total + Math.max(row.balance, 0), 0);
  const employeeNames = new Map(data?.employees.map(row => [row.id, row.name]));
  const entries = data?.entries.slice(0, pageSize) ?? [];

  return <main className="mx-auto w-full min-w-0 max-w-6xl space-y-5 p-4 sm:p-8" dir="rtl">
    <BackButton href="/finance" />
    <header className="flex flex-wrap items-center justify-between gap-3">
      <h1 className="text-2xl font-bold text-blue-900">عهد ومصاريف موظفي القريات</h1>
      <ExcelDownload file={`qurayyat-custody-${month}`} sheets={ledgerSheets}
        disabled={busy || !data} label="تنزيل عهد القريات Excel" />
    </header>
    <label className="block max-w-xs">الشهر
      <input className={financeField} type="month" value={month} disabled={busy} onChange={event => {
        if (!event.target.value) return;
        setEditing(null);
        setMonth(event.target.value);
        setSaveError("");
        setMessage("");
        refresh(0);
      }} />
    </label>
    {message && <p role="status" className="rounded-lg bg-green-50 p-3 text-green-900">{message}</p>}
    {saveError && <p role="alert" className="rounded-lg bg-red-50 p-3 text-red-900">{saveError}</p>}
    {loadError ? <div className={financePanel}>
      <p role="alert">{loadError}</p>
      <button type="button" className={financeSecondary} onClick={() => refresh(page)}>إعادة المحاولة</button>
    </div> : !data ? <p role="status">جارٍ تحميل سجل الفرع…</p> : <>
      {currentEmployees.length > 0 && <section className={financePanel} aria-labelledby="remaining-custody">
        <div className="mb-4 flex flex-wrap items-baseline justify-between gap-2">
          <h2 id="remaining-custody" className="text-lg font-bold text-blue-900">العهدة المتبقية مع الموظفين</h2>
          <p className="text-sm text-slate-700">الإجمالي <strong className="ms-1 text-lg tabular-nums text-blue-900">
            {money.format(remainingCustody)}
          </strong></p>
        </div>
        <dl className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          {currentEmployees.map(row => <div key={row.id} className="min-w-0 rounded-lg border border-slate-200 bg-slate-50 p-3">
            <dt className="break-words font-semibold text-slate-800">{row.name}</dt>
            <dd className="mt-1 font-bold tabular-nums text-blue-900">{money.format(Math.max(row.balance, 0))}</dd>
            {row.balance < 0 && <dd className="mt-1 text-sm text-amber-900">له عند المختبر {money.format(-row.balance)}</dd>}
          </div>)}
        </dl>
      </section>}

      <section className={financePanel} aria-labelledby="employee-custody-balances">
        <h2 id="employee-custody-balances" className="mb-3 font-semibold">أرصدة الموظفين</h2>
        {data.employees.length === 0 ? <p>لا يوجد موظفون مرتبطون بفرع القريات.</p> :
          <div role="region" aria-label="أرصدة الموظفين" tabIndex={0} className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="bg-slate-100"><tr>
                {["الموظف","الرصيد المرحّل","العهد المصروفة","المصاريف المسجلة","منها إعاشات","أعاد للمختبر","سُدّد للموظف","باقي معه للمختبر","له عند المختبر"].map(label =>
                  <th key={label} scope="col" className="whitespace-nowrap p-2 text-start">{label}</th>)}
              </tr></thead>
              <tbody>{data.employees.map(row =>
                <tr key={row.id} className="border-b border-slate-200 [&>td]:whitespace-nowrap [&>td]:p-2">
                  <td>{row.name}</td>
                  <td title={row.carried < 0 ? "مستحق للموظف من الأشهر السابقة" : "رصيد عهدة من الأشهر السابقة"}>{money.format(row.carried)}</td>
                  <td>{money.format(row.advance)}</td>
                  <td>{money.format(row.expense)}</td>
                  <td>{row.can_record_meals ? money.format(row.meals) : "—"}</td>
                  <td>{money.format(row.returned)}</td>
                  <td>{money.format(row.reimbursed)}</td>
                  <td className="font-semibold">{money.format(Math.max(row.balance, 0))}</td>
                  <td className="font-semibold">{money.format(Math.max(-row.balance, 0))}</td>
                </tr>)}</tbody>
            </table>
          </div>}
      </section>

      <form ref={editPanel} className={financePanel} onSubmit={save}>
        <fieldset key={editing?.row_key ?? month} disabled={busy} className="grid gap-3 sm:grid-cols-2">
          <legend className="mb-3 font-semibold">{editing ? "تعديل الحركة" : "تسجيل حركة لموظف"}</legend>
          {editing ? <p className="sm:col-span-2">{kinds[editing.kind]} · {editedEmployee?.name ?? "مصروف بدون موظف"}</p> : <>
            <label>نوع الحركة
              <select className={financeField} value={kind} onChange={event => setKind(event.target.value as Kind)}>
                {Object.entries(kinds).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
              </select>
            </label>
            <label>الموظف
              <select className={financeField} required value={employeeId} onChange={event => setEmployeeId(event.target.value)}>
                <EmployeeOptions employees={currentEmployees} />
              </select>
            </label>
          </>}
          <label>المبلغ بالريال<input className={financeField} name="amount" type="number" min="0.01" max="9999999999.99" step="0.01" defaultValue={editing?.amount} required /></label>
          <label>تاريخ الحركة<input className={financeField} name="date" type="date" defaultValue={editing?.entry_date ?? (riyadhDate().startsWith(month) ? riyadhDate() : `${month}-01`)} required /></label>
          <label className="sm:col-span-2">الوصف<input className={financeField} name="note" maxLength={500} defaultValue={editing?.note} required /></label>
          {formKind === "expense" && <label>المورّد (اختياري)<input className={financeField} name="supplier" maxLength={200} defaultValue={editing?.supplier ?? ""} /></label>}
          {showMeals && <label className="flex min-h-11 items-center gap-2">
            <input type="checkbox" name="meals" defaultChecked={editing?.meals ?? false} /> إعاشات
          </label>}
          <div className="flex flex-wrap gap-2 sm:col-span-2">
            <button type="submit" disabled={busy || (!editing && !employee)} className={financePrimary}>{editing ? "حفظ التعديل" : "حفظ الحركة"}</button>
            {editing && <button type="button" className={financeSecondary} onClick={() => setEditing(null)}>إلغاء التعديل</button>}
          </div>
        </fieldset>
      </form>

      <section className={financePanel} aria-labelledby="employee-custody-entries">
        <h2 id="employee-custody-entries" className="font-semibold">حركات القريات</h2>
        {entries.length === 0 ? <p className="mt-3">لا توجد حركات في هذه الصفحة من الشهر المحدد.</p> :
          <ul className="divide-y">{entries.map(row => <li className="flex flex-wrap items-center justify-between gap-3 py-3" key={row.row_key}>
            <div className="min-w-0 break-words">
              <p className="font-semibold">{row.meals ? "إعاشات" : kinds[row.kind]} · {money.format(row.amount)}</p>
              <p>{row.note}</p>
              <p className="text-sm text-slate-600">
                <time dateTime={row.entry_date}><bdi>{row.entry_date}</bdi></time> · {row.employee_id == null ? "مصروف بدون موظف" : employeeNames.get(row.employee_id)}
              </p>
            </div>
            <div className="flex flex-wrap items-end gap-2">
              <button type="button" className={financeSecondary} disabled={busy} onClick={() => startEdit(row)}>تعديل</button>
              <button type="button" className={`${financeSecondary} text-red-700`} disabled={busy} onClick={() => void remove(row)}>حذف</button>
            </div>
            {row.expense_id !== null && !row.meals && currentEmployees.length > 0 &&
              <form onSubmit={event => void assign(event, row)} className="flex flex-wrap items-end gap-2">
                <label className="text-sm">{row.employee_id === null ? "ربط المصروف بموظف" : "تغيير الموظف المرتبط"}
                  <select className={financeField} name="employee" defaultValue="" disabled={busy} required>
                    <EmployeeOptions employees={currentEmployees.filter(person => person.id !== row.employee_id)} />
                  </select>
                </label>
                <button type="submit" className={financeSecondary} disabled={busy}>ربط</button>
              </form>}
          </li>)}</ul>}
        {(page > 0 || data.entries.length > pageSize) && <nav className="flex gap-2 pt-3" aria-label="صفحات الحركات">
          <button type="button" className={financeSecondary} disabled={busy || page === 0} onClick={() => refresh(page - 1)}>السابق</button>
          <button type="button" className={financeSecondary} disabled={busy || data.entries.length <= pageSize} onClick={() => refresh(page + 1)}>التالي</button>
        </nav>}
      </section>
    </>}
  </main>;
}

function QurayyatCustody() {
  if (!canManageQurayyatCustody(getSavedUser())) return <p dir="rtl" className="p-4">هذا السجل متاح لمدير النظام الرئيسي والمحاسب.</p>;
  return <CustodyLedger />;
}

export default function Page() {
  return <ProtectedRoute allowedRoles={["admin", "accountant"]}><QurayyatCustody /></ProtectedRoute>;
}
