"use client";

import { useEffect, useState } from "react";
import type { AuthUser } from "@/lib/auth";
import { supabase } from "@/lib/supabase";

export const financePanel = "min-w-0 rounded-xl border border-slate-200 bg-white p-4 shadow-sm sm:p-6";
export const financeField = "block min-h-11 w-full min-w-0 rounded-lg border border-slate-300 px-3 py-2";
export const financePrimary = "inline-flex min-h-11 items-center justify-center rounded-lg bg-blue-700 px-4 py-2 font-semibold text-white hover:bg-blue-800 disabled:opacity-50";
export const financeSecondary = "inline-flex min-h-11 items-center justify-center rounded-lg border border-slate-300 bg-white px-4 py-2 font-semibold text-slate-800 hover:bg-slate-50 disabled:opacity-50";

export const money = new Intl.NumberFormat("ar-SA", { style: "currency", currency: "SAR" });

export function canManageQurayyatCustody(user: AuthUser | null) {
  const role = user?.role.trim().toLowerCase();
  return role === "accountant" || (role === "admin" && Number(user?.id) === 1);
}

export function riyadhDate() {
  return new Intl.DateTimeFormat("sv-SE", {
    timeZone: "Asia/Riyadh", year: "numeric", month: "2-digit", day: "2-digit",
  }).format(new Date());
}

type Branch = { id: number; name: string };

export function useFinanceBranches() {
  const [branches, setBranches] = useState<Branch[]>([]);
  useEffect(() => {
    let active = true;
    async function loadBranches() {
      try {
        const { data } = await supabase.from("branches").select("id,name").order("name");
        if (active && data) setBranches(data);
      } catch {
        // Previously accessible records can still use branch IDs when names fail to load.
      }
    }

    void loadBranches();
    return () => { active = false; };
  }, []);

  function branchName(id: number | string) {
    return branches.find(branch => String(branch.id) === String(id))?.name || `فرع رقم ${id}`;
  }

  return { branches, branchName };
}
