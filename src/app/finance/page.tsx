"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import ProtectedRoute from "@/components/ProtectedRoute";
import BackButton from "@/components/BackButton";
import ExcelDownload from "@/components/ExcelDownload";
import { excelNumber } from "@/lib/excelExport";
import { supabase } from "@/lib/supabase";
import { financeField, financePanel, financePrimary, money, riyadhDate, useFinanceBranches } from "./finance-ui";

const groups = [
  {
    title: "الفواتير والتحصيل والمصروفات",
    metrics: [
      ["customer_invoice_total", "فواتير العملاء الصادرة", true],
      ["customer_collected_in_month", "دفعات العملاء المحصّلة خلال الشهر", true],
      ["expense_total", "إجمالي المصروفات", true],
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
      ["external_unpaid_count", "طلبات مفوترة وغير مدفوعة", false],
      ["external_uninvoiced_count", "طلبات بلا فاتورة", false],
      ["external_billed_total", "قيمة فواتير طلبات الشهر", true],
      ["external_paid_total", "المحصّل لطلبات الشهر حتى نهايته", true],
      ["external_balance", "المتبقي على طلبات الشهر بنهايته", true],
    ],
  },
] as const;

type MetricKey = (typeof groups)[number]["metrics"][number][0];
type SummaryRow = { branch_id: number | string } & Record<MetricKey, number | string>;

const cards = [
  ["customer_invoice_total", "الفواتير الصادرة", "فواتير العملاء المسجّلة خلال الشهر"],
  ["customer_collected_in_month", "الدفعات المحصّلة", "الدفعات المسجّلة خلال الشهر"],
  ["expense_total", "المصروفات", "المصروفات المسجّلة خلال الشهر"],
  ["external_balance", "المتبقي من طلبات الفحص", "طلبات الشهر حتى نهايته"],
] as const;

const number = new Intl.NumberFormat("ar-SA");

function FinanceSummary() {
  const [month, setMonth] = useState(() => riyadhDate().slice(0, 7));
  const [branch, setBranch] = useState("");
  const [rows, setRows] = useState<SummaryRow[] | null>(null);
  const [error, setError] = useState(false);
  const { branchName } = useFinanceBranches();

  useEffect(() => {
    if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) return;
    let active = true;

    async function load() {
      try {
        const { data, error } = await supabase.rpc("finance_monthly_summary", {
          p_month: `${month}-01`,
        });
        if (error) throw error;
        if (active) {
          const nextRows = (data ?? []) as SummaryRow[];
          setRows(nextRows);
          setBranch(previous => nextRows.some(row => String(row.branch_id) === previous) ? previous : "");
        }
      } catch {
        if (active) setError(true);
      }
    }

    void load();
    return () => { active = false; };
  }, [month]);

  const visible = rows?.filter(row => !branch || String(row.branch_id) === branch) ?? [];

  function total(key: MetricKey) {
    return visible.reduce((sum, row) => sum + Number(row[key]), 0);
  }

  function summarySheets() {
    return groups.map(group => ({
      name: group.title,
      headers: [`البند · ${month}`, ...visible.map(row => branchName(row.branch_id)),
        ...(visible.length > 1 ? ["الإجمالي"] : [])],
      rows: group.metrics.map(([key, label, monetary]) => [
        monetary ? `${label} (ر.س)` : label,
        ...visible.map(row => excelNumber(row[key])),
        ...(visible.length > 1 ? [total(key)] : []),
      ]),
    }));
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
          </div>
        </div>
      </header>

      <section className={`${financePanel} grid gap-3 sm:grid-cols-2`} aria-label="تصفية الملخّص">
        <label className="grid min-w-0 gap-1 text-sm font-medium">
          الشهر
          <input type="month" className={financeField} value={month} onChange={event => {
            setRows(null);
            setError(false);
            setMonth(event.target.value);
          }} />
        </label>
        <label className="grid min-w-0 gap-1 text-sm font-medium">
          الفرع
          <select className={financeField} value={branch} disabled={!rows?.length}
            onChange={event => setBranch(event.target.value)}>
            <option value="">كل الفروع المتاحة</option>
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

        <section className="space-y-3" aria-label="التفاصيل حسب الفرع">
          <h2 className="text-lg font-bold text-blue-900">التفاصيل حسب الفرع</h2>
          {groups.map(group => (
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
