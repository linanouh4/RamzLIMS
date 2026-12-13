"use client";

import { useEffect, useState } from "react";
import { financePanel, financeSecondary, money } from "@/app/finance/finance-ui";
import { supabase } from "@/lib/supabase";

type Balance = {
  branch_id: number;
  branch_name: string;
  approved_amount: number | string;
  spent_amount: number | string;
  remaining_amount: number | string;
};

const monthFormat = new Intl.DateTimeFormat("ar-SA", { calendar: "gregory", timeZone: "UTC", month: "long", year: "numeric" });

export default function BranchAdvanceBalances({ month, branch, revision }: {
  month: string;
  branch: string | number;
  revision: number;
}) {
  const [retry, setRetry] = useState(0);
  const [result, setResult] = useState<{ key: string; rows: Balance[] | null } | null>(null);
  const key = JSON.stringify([month, branch, revision, retry]);

  useEffect(() => {
    let active = true;

    async function load() {
      try {
        const { data, error } = await supabase.rpc("branch_advance_balances", {
          p_month: `${month}-01`,
          p_branch: branch ? Number(branch) : null,
        });
        if (error) throw error;
        if (active) setResult({ key, rows: (data ?? []) as Balance[] });
      } catch {
        if (active) setResult({ key, rows: null });
      }
    }

    void load();
    return () => { active = false; };
  }, [month, branch, key]);

  const rows = result?.key === key ? result.rows : undefined;

  return <section className={financePanel} aria-labelledby="branch-advance-balances">
    <h2 id="branch-advance-balances" className="text-lg font-bold text-blue-900">أرصدة عهد الفروع</h2>
    <p className="mt-1 text-sm text-slate-600">حتى نهاية {monthFormat.format(new Date(`${month}-01T00:00:00Z`))} · المصروفات المرتبطة بعهد معتمدة</p>
    {rows === undefined ? <p role="status" className="mt-3">جارٍ تحميل أرصدة العهد…</p>
      : rows === null ? <div className="mt-3 flex flex-wrap items-center gap-3">
        <p role="alert">تعذّر تحميل أرصدة العهد.</p>
        <button type="button" className={financeSecondary} onClick={() => setRetry(value => value + 1)}>إعادة المحاولة</button>
      </div>
      : rows.length === 0 ? <p className="mt-3">لا توجد فروع متاحة لعرض الأرصدة.</p>
      : <ul className="mt-3 grid gap-3 sm:grid-cols-2">{rows.map(row => {
        const remaining = Number(row.remaining_amount);
        return <li key={row.branch_id} className="min-w-0 rounded-lg border border-slate-200 bg-slate-50 p-3">
          <h3 className="mb-2 font-semibold">{row.branch_name}</h3>
          <dl className="grid grid-cols-3 gap-2 text-sm">
            <div><dt>العهد المعتمدة</dt><dd className="mt-1 font-semibold tabular-nums">{money.format(Number(row.approved_amount))}</dd></div>
            <div><dt>المصروف منها</dt><dd className="mt-1 font-semibold tabular-nums">{money.format(Number(row.spent_amount))}</dd></div>
            <div><dt>{remaining < 0 ? "تجاوز العهدة" : "العهدة المتبقية"}</dt>
              <dd className={`mt-1 font-bold tabular-nums ${remaining < 0 ? "text-red-800" : "text-blue-900"}`}>
                {money.format(Math.abs(remaining))}
              </dd>
            </div>
          </dl>
        </li>;
      })}</ul>}
  </section>;
}
