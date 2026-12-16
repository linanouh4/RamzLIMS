"use client";

import { getPreferredBranch, savePreferredBranch } from "@/lib/branchPreference";
import { useEffect, useState } from "react";
import ProtectedRoute from "@/components/ProtectedRoute";
import BackButton from "@/components/BackButton";
import { getSavedUser } from "@/lib/auth";
import { supabase } from "@/lib/supabase";
import { getQualityBranchView, qualityBranches, setQualityBranchView, type QualityBranch } from "@/lib/qualityBranchView";
import { financeField, financePanel, financePrimary, financeSecondary, money, useFinanceBranches } from "../finance-ui";
import ClaimEditor from "./ClaimEditor";
import ClaimPaper from "./ClaimPaper";
import { claimApproval, claimApprovalStatus, claimBranchWriters, claimError, claimRoles, type Claim, type ClaimListRow } from "./claim-data";

const pageSize = 25;

function FinancialClaims() {
  const actor = getSavedUser();
  const role = actor?.role.trim().toLowerCase();
  const isSaleh = role === "technical_manager" && Number(actor?.id) === 4;
  const branchWriter = claimBranchWriters.includes(role ?? "");
  const qualityReader = role === "quality_manager";
  const fixedBranch = branchWriter && !isSaleh;
  const branchOnly = fixedBranch || qualityReader;
  const { branches, branchName: defaultBranchName } = useFinanceBranches();
  const [writableBranches, setWritableBranches] = useState<{ id: number; name: string }[] | null>(null);
  const [branchError, setBranchError] = useState("");
  const [branchRetry, setBranchRetry] = useState(0);
  const [branch, setBranch] = useState(() => getPreferredBranch());
  const multiBranchQuality = qualityReader && Number(actor?.id) === 8 && Number(actor?.branch_id) === 1;
  const [qualityBranch, setQualityBranch] = useState(() => getQualityBranchView(actor));
  const assignedBranch = multiBranchQuality ? qualityBranch : branchOnly ? actor?.branch_id : null;
  const canDelete = role === "admin" && Number(actor?.id) === 1;
  const approval = role === "accountant" ? claimApproval.accountant
    : canDelete ? claimApproval.admin
      : isSaleh ? claimApproval.technical : null;
  const canWrite = role === "accountant" || canDelete || isSaleh
    || (fixedBranch && Boolean(assignedBranch));
  const availableBranches = isSaleh ? writableBranches ?? []
    : fixedBranch && assignedBranch ? [{ id: assignedBranch, name: defaultBranchName(assignedBranch) }]
      : branches;
  const canOpenEditor = canWrite && (!isSaleh || Boolean(writableBranches?.length));
  const [page, setPage] = useState(0);
  const [revision, setRevision] = useState(0);
  const [list, setList] = useState<{ rows: ClaimListRow[]; more: boolean } | null>(null);
  const [listError, setListError] = useState("");
  const [detailError, setDetailError] = useState("");
  const [opening, setOpening] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [approving, setApproving] = useState(false);
  const [view, setView] = useState<Claim | null>(null);
  const [editor, setEditor] = useState<{ claim: Claim | null } | null>(null);

  function branchName(id: number) {
    return writableBranches?.find(item => item.id === id)?.name ?? defaultBranchName(id);
  }

  useEffect(() => {
    if (!isSaleh) return;
    let active = true;
    void supabase.rpc("list_financial_claim_branches").then(({ data, error }) => {
      if (!active) return;
      if (error) setBranchError("تعذّر تحميل الفروع المتاحة للمطالبات.");
      else setWritableBranches(data ?? []);
    });
    return () => { active = false; };
  }, [isSaleh, branchRetry]);

  useEffect(() => {
    if (branchOnly && !assignedBranch) return;
    let active = true;
    async function load() {
      const offset = page * pageSize;
      let query = supabase.from("financial_claims")
        .select("id,branch_id,claim_number,issue_date,client_name,project_name,total,approved_at,accountant_approved_at,admin_approved_at")
        .order("issue_date", { ascending: false }).order("id", { ascending: false });
      const scope = assignedBranch || Number(branch);
      if (scope) query = query.eq("branch_id", scope);
      const { data, error } = await query.range(offset, offset + pageSize);
      if (!active) return;
      if (error) setListError(claimError(error));
      else setList({ rows: data.slice(0, pageSize), more: data.length > pageSize });
    }
    void load();
    return () => { active = false; };
  }, [assignedBranch, branch, branchOnly, page, revision]);

  function refresh() {
    setList(null);
    setListError("");
    setRevision(current => current + 1);
  }

  function changePage(next: number) {
    setDetailError("");
    setList(null);
    setPage(next);
  }

  async function openClaim(id: number) {
    if (opening) return;
    setOpening(true);
    setDetailError("");
    try {
      const { data, error } = await supabase.from("financial_claims").select("*").eq("id", id).single();
      if (error) throw error;
      setView(data as Claim);
    } catch (error) {
      setDetailError(claimError(error));
    } finally {
      setOpening(false);
    }
  }

  async function approveClaim(claim: Claim) {
    if (!approval || approving || deleting || claim[approval.date]) return;
    setApproving(true);
    setDetailError("");
    try {
      const { data, error } = await supabase.rpc("approve_financial_claim", {
        p_claim_id: claim.id,
        p_expected_revision: claim.revision,
      });
      if (error) throw error;
      const approved = Array.isArray(data) ? data[0] : data;
      if (!approved?.[approval.date]) throw new Error("تعذّر تأكيد اعتماد المطالبة.");
      setView(approved as Claim);
      refresh();
    } catch (error) {
      setDetailError(claimError(error));
    } finally {
      setApproving(false);
    }
  }

  async function deleteClaim(claim: Claim) {
    if (!canDelete || deleting || approving) return;
    if (!window.confirm(`حذف المطالبة نهائيًا؟\nرقم المطالبة: ${claim.claim_number}\nالعميل: ${claim.client_name}`)) return;
    setDetailError("");
    setDeleting(true);
    try {
      const { error } = await supabase.rpc("admin_delete_financial_claim", {
        p_claim_id: claim.id,
        p_expected_revision: claim.revision,
      });
      if (error) throw error;
      setView(null);
      setPage(0);
      refresh();
    } catch (error) {
      setDetailError(claimError(error));
    } finally {
      setDeleting(false);
    }
  }

  return <main dir="rtl" className="mx-auto w-full min-w-0 max-w-6xl space-y-4 p-4 sm:p-8 print:max-w-none print:p-0">
    {editor ? <>
      <h1 className="text-xl font-bold text-blue-900">{editor.claim ? "تعديل المطالبة المالية" : "إنشاء مطالبة مالية"}</h1>
      <ClaimEditor initial={editor.claim} initialBranch={assignedBranch ? String(assignedBranch) : branch}
        fixedBranch={fixedBranch} branches={availableBranches} crossBranchLookup={isSaleh}
        close={() => setEditor(null)} saved={claim => {
          setEditor(null);
          setView(claim);
          refresh();
        }} />
    </> : view ? <>
      <nav className="flex flex-wrap gap-2 print:hidden" aria-label="إجراءات المطالبة">
        <button type="button" className={financeSecondary} disabled={deleting || approving}
          onClick={() => { setView(null); setDetailError(""); refresh(); }}>رجوع إلى المطالبات</button>
        {!qualityReader && <button type="button" className={financePrimary} disabled={deleting || approving}
          onClick={() => window.print()}>طباعة / حفظ PDF</button>}
        {canWrite && <button type="button" className={financeSecondary} disabled={deleting || approving || !canOpenEditor}
          onClick={() => setEditor({ claim: view })}>تعديل المطالبة</button>}
        {approval && !view[approval.date] && (
          <button type="button" className={financePrimary} disabled={approving || deleting}
            onClick={() => void approveClaim(view)}>{approving ? "جارٍ الاعتماد…" : `موافقة ${approval.label}`}</button>
        )}
        {canDelete && <button type="button" disabled={deleting || approving}
          className="min-h-11 rounded-lg border border-red-200 px-4 py-2 font-semibold text-red-700 hover:bg-red-50 disabled:opacity-50"
          onClick={() => void deleteClaim(view)}>{deleting ? "جارٍ الحذف…" : "حذف المطالبة"}</button>}
      </nav>
      {detailError && <p role="alert" className="text-red-800 print:hidden">{detailError}</p>}
      <ClaimPaper claim={view} branch={branchName(view.branch_id)} />
    </> : <>
      <BackButton href={qualityReader || role === "technical_manager" ? "/dashboard" : "/finance"} />
      <header className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-2xl font-bold text-blue-900">المطالبات المالية</h1>
        {canWrite && <button type="button" className={financePrimary} disabled={opening || !canOpenEditor}
          onClick={() => setEditor({ claim: null })}>مطالبة جديدة</button>}
      </header>

      {!branchOnly && <section className={financePanel}>
        <label className="block max-w-sm">الفرع
          <select className={financeField} value={branch} disabled={opening} onChange={event => {
            setListError("");
            savePreferredBranch(event.target.value);
            setBranch(event.target.value);
            changePage(0);
          }}>
            <option value="">جميع الفروع</option>
            {availableBranches.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
          </select>
        </label>
      </section>}
      {isSaleh && branchError && (
        <div className="flex flex-wrap items-center gap-3">
          <p role="alert">{branchError}</p>
          <button type="button" className={financeSecondary} onClick={() => {
            setBranchError("");
            setBranchRetry(attempt => attempt + 1);
          }}>إعادة تحميل الفروع</button>
        </div>
      )}
      {isSaleh && !branchError && writableBranches === null && <p role="status">جارٍ تحميل الفروع…</p>}
      {isSaleh && writableBranches?.length === 0 && <p>لا توجد فروع متاحة لإنشاء مطالبات.</p>}

      {multiBranchQuality && <section className={financePanel}>
        <label className="block max-w-sm">الفرع
          <select className={financeField} value={qualityBranch ?? ""} disabled={opening} onChange={event => {
            const next = Number(event.target.value) as QualityBranch;
            setQualityBranchView(actor, next);
            setListError("");
            setQualityBranch(next);
            changePage(0);
          }}>
            {qualityBranches.map(id => <option key={id} value={id}>{branchName(id)}</option>)}
          </select>
        </label>
      </section>}

      {branchOnly && !assignedBranch ? <p>حسابك غير مرتبط بفرع.</p>
        : listError ? <div className={financePanel}>
          <p role="alert">{listError}</p>
          <button type="button" className={financeSecondary} onClick={refresh}>إعادة المحاولة</button>
        </div> : !list ? <p role="status">جارٍ تحميل المطالبات…</p>
        : list.rows.length === 0 ? <p>لا توجد مطالبات مالية في هذا العرض.</p>
        : <div className="grid gap-3">
          {list.rows.map(row => <article key={row.id} className={`${financePanel} flex flex-wrap items-center justify-between gap-3`}>
            <div className="min-w-0 break-words">
              <h2 className="font-bold">مطالبة رقم <bdi>{row.claim_number}</bdi></h2>
              <p>{row.client_name}</p>
              {row.project_name && <p>{row.project_name}</p>}
              <p className="text-sm text-slate-600">{branchName(row.branch_id)} <bdi>{row.issue_date}</bdi></p>
              <p className="text-sm text-slate-600">{claimApprovalStatus(row)}</p>
            </div>
            <div className="flex flex-wrap items-center gap-3">
              <strong>{money.format(row.total)}</strong>
              <button type="button" className={financeSecondary} disabled={opening}
                onClick={() => void openClaim(row.id)}>{approval && !row[approval.date] ? "عرض المطالبة للموافقة" : "عرض المطالبة"}</button>
            </div>
          </article>)}
        </div>}
      {detailError && <p role="alert" className="text-red-800">{detailError}</p>}
      {(page > 0 || list?.more) && <nav className="flex gap-2" aria-label="صفحات المطالبات">
        <button type="button" className={financeSecondary} disabled={page === 0 || !list || opening} onClick={() => changePage(page - 1)}>السابق</button>
        <button type="button" className={financeSecondary} disabled={!list?.more || opening} onClick={() => changePage(page + 1)}>التالي</button>
      </nav>}
    </>}
  </main>;
}

export default function Page() {
  return <ProtectedRoute allowedRoles={claimRoles}><FinancialClaims /></ProtectedRoute>;
}
