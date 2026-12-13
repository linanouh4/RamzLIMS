"use client";

import { getPreferredBranch, savePreferredBranch } from "@/lib/branchPreference";
import Link from "next/link";
import { useEffect, useState } from "react";
import ProtectedRoute from "@/components/ProtectedRoute";
import BackButton from "@/components/BackButton";
import ExcelDownload from "@/components/ExcelDownload";
import { excelDay, excelNumber } from "@/lib/excelExport";
import { externalPaymentLabels, formatExternalAmount, loadExternalTestPayments, type ExternalPayment } from "@/lib/externalTestPayments";
import { getSavedUser } from "@/lib/auth";
import { supabase } from "@/lib/supabase";
import { canManageQurayyatCustody, financeField, financePanel, financePrimary, money, riyadhDate, useFinanceBranches } from "./finance-ui";

const groups = [
  {
    title: "الفواتير والتحصيل والمصروفات",
    metrics: [
      ["customer_invoice_total", "فواتير العملاء الصادرة", true],
      ["customer_collected_in_month", "إجمالي التحصيل خلال الشهر", true],
      ["external_direct_collected", "التحصيل المباشر لطلبات الفحص", true],
      ["expense_total", "إجمالي المصروفات", true],
      ["bank_expense_total", "منها مصاريف الحساب البنكي", true],
      ["qurayyat_custody_expense_total", "منها مصاريف عهدة القريات", true],
    ],
  },
  {
    title: "العهد والعقود",
    metrics: [
      ["advance_count", "عدد طلبات العهدة", false],
      ["advance_total", "إجمالي العهد المطلوبة", true],
      ["approved_advance_total", "إجمالي العهد المعتمدة", true],
      ["pending_advance_total", "العهد بانتظار الموافقة", true],
      ["contract_count", "عدد العقود الجديدة", false],
      ["contract_total", "قيمة العقود الجديدة", true],
    ],
  },
  {
    title: "طلبات الفحص الخارجي",
    metrics: [
      ["external_request_count", "عدد طلبات الفحص الخارجي", false],
      ["external_paid_count", "طلبات مدفوعة بالكامل", false],
      ["external_partial_count", "طلبات مدفوعة جزئيًا", false],
      ["external_unpaid_count", "طلبات غير مدفوعة", false],
      ["external_uninvoiced_count", "طلبات بلا فاتورة", false],
      ["external_priced_total", "إجمالي أسعار الطلبات المسعّرة", true],
      ["external_billed_total", "قيمة فواتير طلبات الشهر", true],
      ["external_paid_total", "المحصّل لطلبات الشهر حتى نهايته", true],
      ["external_balance", "المتبقي على طلبات الشهر بنهايته", true],
    ],
  },
] as const;

type MetricKey = (typeof groups)[number]["metrics"][number][0];
type SummaryRow = { branch_id: number | string } & Record<MetricKey, number | string>;
type ExpenseTotals = Pick<SummaryRow, "branch_id" | "expense_total" | "bank_expense_total" | "qurayyat_custody_expense_total">;

const cards = [
  ["customer_invoice_total", "الفواتير الصادرة", "فواتير العملاء المسجّلة خلال الشهر"],
  ["customer_collected_in_month", "الدفعات المحصّلة", "دفعات الفواتير والتحصيل المباشر خلال الشهر"],
  ["expense_total", "المصروفات", "المصروفات المسجّلة خلال الشهر"],
  ["external_balance", "المتبقي من طلبات الفحص", "طلبات الشهر حتى نهايته"],
] as const;

const number = new Intl.NumberFormat("ar-SA");

function FinanceSummary() {
  const canManageCustody = canManageQurayyatCustody(getSavedUser());
  const [month, setMonth] = useState(() => riyadhDate().slice(0, 7));
  const [branch, setBranch] = useState(() => getPreferredBranch());
  const [rows, setRows] = useState<SummaryRow[] | null>(null);
  const [error, setError] = useState(false);
  const [payments, setPayments] = useState<ExternalPayment[]>([]);
  const [paymentFilter, setPaymentFilter] = useState("");
  const { branchName } = useFinanceBranches();
  const reportGroups = groups.map(group => ({
    title: group.title,
    metrics: group.metrics.filter(([key]) =>
      canManageCustody || (key !== "bank_expense_total" && key !== "qurayyat_custody_expense_total")),
  }));

  useEffect(() => {
    if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) return;
    let active = true;

    async function load() {
      try {
        const [result, external, direct, expenses] = await Promise.all([
          supabase.rpc("finance_monthly_summary", { p_month: `${month}-01` }),
          loadExternalTestPayments(`${month}-01`),
          supabase.rpc("external_test_direct_collections", { p_month: `${month}-01` }),
          canManageCustody ? supabase.rpc("finance_monthly_expense_totals", { p_month: `${month}-01` }) : null,
        ]);
        if (result.error || direct.error || expenses?.error) throw result.error ?? direct.error ?? expenses?.error;
        if (active) {
          const externalByBranch = new Map<string, ExternalPayment[]>();
          for (const item of external) {
            const key = String(item.branch_id);
            const entries = externalByBranch.get(key) ?? [];
            entries.push(item);
            externalByBranch.set(key, entries);
          }
          const directByBranch = new Map<string, number>(
            (direct.data ?? []).map((row: { branch_id: number | string; amount: number | string }) => [String(row.branch_id), Number(row.amount)])
          );
          const expensesByBranch = new Map(((expenses?.data ?? []) as ExpenseTotals[])
            .map(row => [String(row.branch_id), row]));
          const monthlyRows = new Map(((result.data ?? []) as SummaryRow[])
            .map(row => [String(row.branch_id), row]));
          const emptyMetrics = Object.fromEntries(groups.flatMap(group =>
            group.metrics.map(([key]) => [key, 0]))) as Record<MetricKey, number>;
          for (const [key, row] of expensesByBranch) {
            if (!monthlyRows.has(key)) monthlyRows.set(key, { ...emptyMetrics, branch_id: row.branch_id });
          }
          const nextRows = Array.from(monthlyRows.values(), row => {
            const requests = externalByBranch.get(String(row.branch_id)) ?? [];
            const sum = (field: "price_sar" | "remaining_sar" | "paid_sar") =>
              requests.reduce((total, request) => total + Math.round(Number(request[field] ?? 0) * 100), 0) / 100;
            const totals = expensesByBranch.get(String(row.branch_id));
            return {
              ...row,
              expense_total: canManageCustody ? totals?.expense_total ?? 0 : row.expense_total,
              bank_expense_total: totals?.bank_expense_total ?? 0,
              qurayyat_custody_expense_total: totals?.qurayyat_custody_expense_total ?? 0,
              customer_collected_in_month: (Math.round(Number(row.customer_collected_in_month) * 100)
                + Math.round((directByBranch.get(String(row.branch_id)) ?? 0) * 100)) / 100,
              external_direct_collected: directByBranch.get(String(row.branch_id)) ?? 0,
              external_paid_total: sum("paid_sar"),
              external_priced_total: sum("price_sar"),
              external_balance: sum("remaining_sar"),
              external_paid_count: requests.filter(request => request.payment_status === "paid").length,
              external_partial_count: requests.filter(request => request.payment_status === "partial").length,
              external_unpaid_count: requests.filter(request => request.payment_status === "unpaid").length,
            };
          });
          setPayments(external);
          setRows(nextRows);
        }
      } catch {
        if (active) setError(true);
      }
    }

    void load();
    return () => { active = false; };
  }, [month, canManageCustody]);

  const visible = rows?.filter(row => !branch || String(row.branch_id) === branch) ?? [];

  const visiblePayments = payments.filter(item =>
    (!branch || String(item.branch_id) === branch) && (!paymentFilter || item.payment_status === paymentFilter));
  const paymentHeaders = ["رقم الطلب", "معرّف ربط الفاتورة", "الفرع", "العميل", "تاريخ الطلب", "السعر الإجمالي", "المفوَّتر", "المدفوع", "المتبقي", "حالة الدفع"];

  function total(key: MetricKey) {
    return visible.reduce((sum, row) => sum + Number(row[key]), 0);
  }

  function summarySheets() {
    const sheets = reportGroups.map(group => ({
      name: group.title,
      headers: [`البند · ${month}`, ...visible.map(row => branchName(row.branch_id)),
        ...(visible.length > 1 ? ["الإجمالي"] : [])],
      rows: group.metrics.map(([key, label, monetary]) => [
        monetary ? `${label} (ر.س)` : label,
        ...visible.map(row => excelNumber(row[key])),
        ...(visible.length > 1 ? [total(key)] : []),
      ]),
    }));
    return [...sheets, {
      name: "سداد طلبات الفحص",
      headers: paymentHeaders,
      rows: visiblePayments.map(item => [
        item.request_no, String(item.request_id), branchName(item.branch_id), item.customer_name, excelDay(item.request_date),
        excelNumber(item.price_sar), excelNumber(item.billed_sar), excelNumber(item.paid_sar),
        excelNumber(item.remaining_sar), externalPaymentLabels[item.payment_status],
      ]),
    }];
  }

  return (
    <main dir="rtl" className="mx-auto w-full min-w-0 max-w-6xl space-y-5 p-4 sm:p-8">
      <header className="space-y-3">
        <BackButton href="/dashboard" />
        <div className="flex flex-wrap items-end justify-between gap-3">
          <h1 className="text-2xl font-bold text-blue-900 sm:text-3xl">الملخّص المالي</h1>
          <div className="flex flex-wrap items-start gap-2">
            <ExcelDownload file={`finance-summary-${month}`} sheets={summarySheets}
              label="تنزيل الملخّص Excel" disabled={visible.length === 0 || error} />
            <Link href="/finance/transactions" className={financePrimary}>المصروفات والفواتير</Link>
            <Link href="/finance/claims" className={financePrimary}>المطالبات المالية</Link>
            {canManageCustody && <Link href="/finance/qurayyat-custody" className={financePrimary}>عهد ومصاريف القريات</Link>}
            {canManageCustody && <Link href="/finance/bank-expenses" className={financePrimary}>مصاريف الحساب البنكي</Link>}
          </div>
        </div>
      </header>

      <section className={`${financePanel} grid gap-3 sm:grid-cols-2`} aria-label="تصفية الملخّص">
        <label className="grid min-w-0 gap-1 text-sm font-medium">
          الشهر
          <input type="month" className={financeField} value={month} onChange={event => {
            setRows(null);
            setPayments([]);
            setError(false);
            setMonth(event.target.value);
          }} />
        </label>
        <label className="grid min-w-0 gap-1 text-sm font-medium">
          الفرع
          <select className={financeField} value={branch} disabled={!rows?.length}
            onChange={event => {
              savePreferredBranch(event.target.value);
              setBranch(event.target.value);
            }}>
            <option value="">كل الفروع المتاحة</option>
            {branch && !rows?.some(row => String(row.branch_id) === branch) &&
              <option value={branch}>{branchName(branch)}</option>}

            {rows?.map(row => (
              <option key={row.branch_id} value={String(row.branch_id)}>{branchName(row.branch_id)}</option>
            ))}
          </select>
        </label>
      </section>

      {error && <p className={financePanel} role="alert">تعذّر تحميل الملخّص. يرجى تحديث الصفحة.</p>}
      {!month && <p className={financePanel}>اختاري الشهر لعرض الملخّص.</p>}
      {month && !error && rows === null && <p className={financePanel} role="status">جارٍ تحميل الملخّص…</p>}
      {rows && visible.length === 0 && <p className={financePanel}>لا توجد فروع ضمن نطاق العرض.</p>}

      {visible.length > 0 && <>
        <section className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4" aria-label="أرقام الشهر">
          {cards.map(([key, label, caption]) => (
            <article key={key} className={`${financePanel} border-t-2 border-t-blue-400`}>
              <h2 className="text-sm font-semibold text-slate-700">{label}</h2>
              <p className="my-2 break-words text-xl font-bold tabular-nums text-blue-900">{money.format(total(key))}</p>
              <p className="text-sm text-slate-600">{caption}</p>
            </article>
          ))}
        </section>

        <details className={financePanel}>
          <summary className="cursor-pointer font-semibold">حالة دفع طلبات الفحص الخارجي</summary>
          <label className="mt-3 block max-w-xs">حالة الدفع
            <select className={financeField} value={paymentFilter} onChange={event => setPaymentFilter(event.target.value)}>
              <option value="">جميع الحالات</option>
              {Object.entries(externalPaymentLabels).map(([value, label]) => (
                <option key={value} value={value}>{label}</option>
              ))}
            </select>
          </label>
          {visiblePayments.length === 0 ? <p className="mt-3">لا توجد طلبات ضمن الفلاتر المختارة.</p> :
            <div className="mt-3 overflow-x-auto" role="region" tabIndex={0} aria-label="سداد طلبات الفحص الخارجي">
              <table className="w-full border-collapse text-sm">
                <thead className="bg-slate-100"><tr>{paymentHeaders.map(label =>
                  <th key={label} scope="col" className="whitespace-nowrap p-2 text-start">{label}</th>)}</tr></thead>
                <tbody>{visiblePayments.map(item => <tr key={item.request_id} className="border-b border-slate-200 [&>td]:p-2">
                  <td><bdi>{item.request_no}</bdi></td><td>{item.request_id}</td><td>{branchName(item.branch_id)}</td><td>{item.customer_name}</td>
                  <td><bdi>{item.request_date}</bdi></td><td>{formatExternalAmount(item.price_sar)}</td>
                  <td>{formatExternalAmount(item.billed_sar)}</td><td>{formatExternalAmount(item.paid_sar)}</td>
                  <td>{formatExternalAmount(item.remaining_sar)}</td><td>{externalPaymentLabels[item.payment_status]}</td>
                </tr>)}</tbody>
              </table>
            </div>}
        </details>

        <section className="space-y-3" aria-label="التفاصيل حسب الفرع">
          <h2 className="text-lg font-bold text-blue-900">التفاصيل حسب الفرع</h2>
          {reportGroups.map(group => (
            <details key={group.title} className={financePanel}>
              <summary className="cursor-pointer font-semibold">{group.title}</summary>
              <div className="mt-4 overflow-x-auto" role="region" aria-label={group.title} tabIndex={0}>
                <table className="w-full border-collapse text-sm">
                  <thead>
                    <tr className="bg-slate-100">
                      <th scope="col" className="min-w-40 p-2 text-start">البند</th>
                      {visible.map(row => (
                        <th scope="col" key={row.branch_id} className="whitespace-nowrap p-2">{branchName(row.branch_id)}</th>
                      ))}
                      {visible.length > 1 && <th scope="col" className="p-2">الإجمالي</th>}
                    </tr>
                  </thead>
                  <tbody>
                    {group.metrics.map(([key, label, monetary]) => {
                      const formatter = monetary ? money : number;
                      return (
                        <tr key={key} className="border-b border-slate-200">
                          <th scope="row" className="p-2 text-start font-medium">{label}</th>
                          {visible.map(row => (
                            <td key={row.branch_id} className="whitespace-nowrap p-2 text-center tabular-nums">
                              {formatter.format(Number(row[key]))}
                            </td>
                          ))}
                          {visible.length > 1 && (
                            <td className="whitespace-nowrap p-2 text-center font-semibold tabular-nums">
                              {formatter.format(total(key))}
                            </td>
                          )}
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </details>
          ))}
        </section>
      </>}
    </main>
  );
}

export default function FinancePage() {
  return (
    <ProtectedRoute allowedRoles={["admin", "accountant", "lab_manager", "branch_manager"]}>
      <FinanceSummary />
    </ProtectedRoute>
  );
}
