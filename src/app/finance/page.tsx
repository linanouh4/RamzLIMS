"use client";

import Link from "next/link";

import { useEffect, useState } from "react";
import ProtectedRoute from "@/components/ProtectedRoute";
import BackButton from "@/components/BackButton";
import { supabase } from "@/lib/supabase";

const metrics = [
  ["advance_count", "عدد طلبات العهدة", false],
  ["advance_total", "إجمالي العهد المطلوبة", true],
  ["approved_advance_total", "إجمالي العهد المعتمدة", true],
  ["pending_advance_total", "العهد بانتظار الموافقة", true],
  ["contract_count", "عدد العقود الجديدة", false],
  ["contract_total", "إجمالي قيمة العقود الجديدة", true],
  ["expense_total", "إجمالي المصروفات", true],
  ["customer_invoice_total", "إجمالي فواتير العملاء الصادرة", true],
  ["customer_collected_in_month", "دفعات العملاء المحصّلة خلال الشهر", true],
  ["external_request_count", "عدد طلبات الاختبار الخارجي", false],
  ["external_paid_count", "طلبات مدفوعة بالكامل", false],
  ["external_partial_count", "طلبات مدفوعة جزئيًا", false],
  ["external_unpaid_count", "طلبات مفوترة وغير مدفوعة", false],
  ["external_uninvoiced_count", "طلبات بلا فاتورة", false],
  ["external_billed_total", "قيمة فواتير طلبات الشهر", true],
  ["external_paid_total", "المحصّل لطلبات الشهر حتى نهايته", true],
  ["external_balance", "المتبقي على طلبات الشهر بنهايته", true],
] as const;

type MetricKey = (typeof metrics)[number][0];
type SummaryRow = { branch_id: number | string } &
  Record<MetricKey, number | string>;

const number = new Intl.NumberFormat("ar-SA");
const money = new Intl.NumberFormat("ar-SA", {
  style: "currency",
  currency: "SAR",
});

function currentMonth() {
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone: "Asia/Riyadh",
    year: "numeric",
    month: "2-digit",
  }).formatToParts(new Date());

  return [parts.find(p => p.type === "year")?.value,
    parts.find(p => p.type === "month")?.value].join("-");
}

function FinanceSummary() {
  const [month, setMonth] = useState(currentMonth);
  const [branch, setBranch] = useState("");
  const [rows, setRows] = useState<SummaryRow[] | null>(null);
  const [error, setError] = useState(false);

  useEffect(() => {
    if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) return;

    let active = true;
    async function load() {
      try {
        const { data, error } = await supabase.rpc("finance_monthly_summary", {
          p_month: `${month}-01`,
        });
        if (error) throw error;
        if (active) setRows((data ?? []) as SummaryRow[]);
      } catch {
        if (active) setError(true);
      }
    }

    void load();
    return () => { active = false; };
  }, [month]);

  const visible = rows?.filter(row => !branch || String(row.branch_id) === branch);

  return (
    <main dir="rtl" className="mx-auto max-w-7xl space-y-5 p-6">
      <BackButton href="/dashboard" />
      <h1 className="text-2xl font-bold">الملخّص المالي الشهري</h1>
      <Link href="/finance/transactions" className="inline-block rounded bg-blue-700 px-4 py-2 text-white">
        الحركة المالية
      </Link>

      <div className="flex flex-wrap gap-4">
        <label className="grid gap-1">
          الشهر
          <input
            type="month"
            className="rounded border p-2"
            value={month}
            onChange={event => {
              setRows(null);
              setError(false);
              setMonth(event.target.value);
            }}
          />
        </label>
        <label className="grid gap-1">
          الفرع
          <select
            className="rounded border p-2"
            value={branch}
            onChange={event => setBranch(event.target.value)}
          >
            <option value="">كل الفروع المتاحة</option>
            {rows?.map(row => (
              <option key={row.branch_id} value={String(row.branch_id)}>
                فرع رقم {row.branch_id}
              </option>
            ))}
          </select>
        </label>
      </div>

      {error && <p role="alert">تعذّر تحميل الملخّص. يرجى تحديث الصفحة.</p>}
      {!month && <p>يرجى اختيار الشهر.</p>}
      {month && !error && rows === null && <p>جارٍ تحميل الملخّص...</p>}
      {visible?.length === 0 && <p>لا توجد فروع ضمن نطاق العرض.</p>}

      {visible && visible.length > 0 && (
        <div className="overflow-x-auto">
          <table className="w-full border-collapse text-sm">
            <thead>
              <tr className="bg-gray-100">
                <th className="border p-2 text-start">البند</th>
                {visible.map(row => (
                  <th key={row.branch_id} className="border p-2">
                    فرع رقم {row.branch_id}
                  </th>
                ))}
                {visible.length > 1 && <th className="border p-2">الإجمالي</th>}
              </tr>
            </thead>
            <tbody>
              {metrics.map(([key, label, monetary]) => {
                const formatter = monetary ? money : number;
                return (
                  <tr key={key}>
                    <th scope="row" className="border p-2 text-start font-medium">
                      {label}
                    </th>
                    {visible.map(row => (
                      <td key={row.branch_id} className="whitespace-nowrap border p-2 text-center">
                        {formatter.format(Number(row[key]))}
                      </td>
                    ))}
                    {visible.length > 1 && (
                      <td className="whitespace-nowrap border p-2 text-center font-semibold">
                        {formatter.format(visible.reduce((sum, row) => sum + Number(row[key]), 0))}
                      </td>
                    )}
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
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