"use client";

import { useState } from "react";
import Link from "next/link";
import ProtectedRoute from "@/components/ProtectedRoute";
import { getSavedUser } from "@/lib/auth";
import { getQualityBranchView, qualityBranches, setQualityBranchView } from "@/lib/qualityBranchView";
import { useFinanceBranches } from "../finance/finance-ui";
import Workspace from "./workspace";
import "./compliance.css";

const allowedRoles = ["admin", "quality_manager", "technical_manager", "branch_manager", "lab_manager"];

function CompliancePage() {
  const user = getSavedUser();
  const role = user?.role.trim().toLowerCase();
  const admin = role === "admin" && Number(user?.id) === 1;
  const quality = role === "quality_manager";
  const sharedQuality = quality && Number(user?.id) === 8 && Number(user?.branch_id) === 1;
  const { branches, branchName } = useFinanceBranches();
  const [choice, setChoice] = useState<number | null>(() => sharedQuality ? getQualityBranchView(user) : user?.branch_id ?? null);
  const branchId = admin || sharedQuality ? choice : user?.branch_id ?? null;
  const choices = admin ? branches : sharedQuality ? qualityBranches.map(id => ({id, name:branchName(id)})) : [];
  const canEdit = admin || quality;
  if (!user || (role === "admin" && !admin)) return <main dir="rtl" className="p-6"><p>نظام الامتثال متاح للإدارة الرئيسية والأدوار المخولة.</p><Link href="/dashboard">العودة للوحة التحكم</Link></main>;

  return <div className="ramz-compliance" dir="rtl">
    {branchId ? <Workspace key={String(branchId)+":"+String(user.id)+":"+role} branchId={branchId} branchName={branchName(branchId)} canEdit={canEdit}
      branchChoices={choices} onBranchChange={id => { setChoice(id); if (sharedQuality) setQualityBranchView(user,id); }} />
      : <main className="card" style={{margin:"24px auto",padding:"24px",maxWidth:700}}>
        <h1>نظام الجودة والامتثال</h1><p>اختر الفرع لعرض سجل الامتثال.</p>
        {admin && <select className="branch-select" aria-label="الفرع" value={choice??""} onChange={e=>setChoice(Number(e.target.value)||null)}>
          <option value="">اختر الفرع</option>{choices.map(b=><option key={b.id} value={b.id}>{b.name}</option>)}
        </select>}
        {!admin && <p>هذا الحساب غير مرتبط بفرع. تواصل مع مسؤول النظام.</p>}
        <Link className="btn outline" href="/dashboard">العودة إلى RamzLIMS</Link>
      </main>}
  </div>;
}

export default function Page() {
  return <ProtectedRoute allowedRoles={allowedRoles}><CompliancePage /></ProtectedRoute>;
}
