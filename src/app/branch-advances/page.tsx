"use client";

import { canSubmitJeddahFinance } from "@/lib/jeddahTechnicianFinance";

import { canEditOwnBranch } from "@/lib/branchManagerEdits";
import { getPreferredBranch, savePreferredBranch } from "@/lib/branchPreference";
import Link from "next/link";
import { useEffect, useState, type FormEvent } from "react";
import ProtectedRoute from "@/components/ProtectedRoute";
import BranchAdvanceBalances from "@/components/BranchAdvanceBalances";
import BackButton from "@/components/BackButton";
import RevisionFollowups from "@/components/RevisionFollowups";
import ExcelDownload from "@/components/ExcelDownload";
import { allExcelRows, excelNumber, excelRiyadhTime } from "@/lib/excelExport";
import { useLanguage } from "@/components/LanguageProvider";
import { getSavedUser } from "@/lib/auth";
import { supabase } from "@/lib/supabase";
import { useLinkedRevision } from "@/lib/useLinkedRevision";
import { canManageQurayyatCustody, financeSecondary, riyadhDate } from "../finance/finance-ui";

const roles = ["branch_manager", "accountant", "lab_manager", "admin"];
const currency = new Intl.NumberFormat("ar-SA", { style: "currency", currency: "SAR" });
const date = new Intl.DateTimeFormat("ar-SA", { dateStyle: "medium", calendar: "gregory", timeZone: "Asia/Riyadh" });

type Advance = {
  id: number;
  branch_id: number;
  requester_id: number;
  record_revision: number;
  requester_name: string;
  requester_signature: string;
  requested_at: string;
  amount: number;
  purpose: string;
  accountant_name: string | null;
  accountant_signature: string | null;
  accountant_at: string | null;
  lab_manager_name: string | null;
  lab_manager_signature: string | null;
  lab_manager_at: string | null;
  branches: { branch_name?: string; name?: string } | null;
};

function advanceStatus(row: Pick<Advance, "requester_signature" | "lab_manager_at" | "accountant_at">, ar: boolean) {
  if (!row.requester_signature) return ar ? "بانتظار إعادة توقيع مقدّم الطلب" : "Awaiting requester signature";
  if (row.lab_manager_at) return ar ? "معتمد" : "Approved";
  if (row.accountant_at) return ar ? "بانتظار مدير المختبر" : "Awaiting lab manager";
  return ar ? "بانتظار المحاسب" : "Awaiting accountant";
}

function advanceMonthBounds(month: string) {
  if (!/^[1-9]\d{3}-(0[1-9]|1[0-2])$/.test(month)) return null;
  const [year, number] = month.split("-").map(Number);
  const nextMonth = number === 12 ? `${year + 1}-01` : `${year}-${String(number + 1).padStart(2, "0")}`;
  return {
    start: `${month}-01T00:00:00+03:00`,
    end: `${nextMonth}-01T00:00:00+03:00`,
  };
}

function Signature({ label, name, signature, at }: { label: string; name: string | null; signature: string | null; at: string | null }) {
  return <div className="rounded border p-3">
    <h3 className="font-bold">{label}</h3>
    <p>{name ?? "بانتظار الموافقة"}</p>
    {at && <time dateTime={at}>{date.format(new Date(at))}</time>}
    {signature && /^(https:\/\/|data:image\/(png|jpeg|webp);base64,)/i.test(signature) &&
      <img src={signature} alt={`توقيع ${name}`} className="h-12 max-w-full object-contain" />}
  </div>;
}

function Advances() {
  const { target: revisionTarget, linkError } = useLinkedRevision("advance");
  const actor = getSavedUser();
  const { language } = useLanguage();
  const role = actor?.role.trim().toLowerCase();
  const isBranchManager = role === "branch_manager";
  const primaryAdmin = role === "admin" && Number(actor?.id) === 1;
  const jeddahTechnician = canSubmitJeddahFinance(actor);
  const technicianId = jeddahTechnician ? actor?.id : null;
  const fixedBranch = isBranchManager || jeddahTechnician;
  const [branches, setBranches] = useState<{ id: number; name: string }[] | null>(null);
  const [branchError, setBranchError] = useState("");
  const [selectedBranch, setSelectedBranch] = useState(() => getPreferredBranch());
  const [month, setMonth] = useState(() => riyadhDate().slice(0, 7));
  const branchId = fixedBranch ? actor?.branch_id || "" : selectedBranch;
  const [list, setList] = useState<{ rows: Advance[]; error: string } | null>(null);
  const [revision, setRevision] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [submissionMessage, setSubmissionMessage] = useState("");
  const [requester, setRequester] = useState("");
  const [requesters, setRequesters] = useState<{ id: number; name: string }[]>([]);
  const [requesterError, setRequesterError] = useState("");
  const [amount, setAmount] = useState("");
  const [purpose, setPurpose] = useState("");
  const [edit, setEdit] = useState<Advance | null>(null);

  useEffect(() => {
    if (fixedBranch) return;
    let active = true;
    async function loadBranches() {
      const { data, error } = await supabase.from("branches").select("id,name").order("name").order("id");
      if (!active) return;
      if (error) setBranchError("تعذّر تحميل الفروع. يرجى تحديث الصفحة.");
      else setBranches(data ?? []);
    }
    void loadBranches();
    return () => { active = false; };
  }, [fixedBranch]);

  useEffect(() => {
    if (!primaryAdmin || !branchId || revisionTarget) return;
    let active = true;
    void supabase.rpc("ramz_list_branch_advance_requesters", { p_branch: Number(branchId) }).then(({ data, error }) => {
      if (!active) return;
      if (error) setRequesterError("تعذّر تحميل مسؤولي الفرع.");
      else setRequesters(data ?? []);
    });
    return () => { active = false; };
  }, [branchId, primaryAdmin, revisionTarget]);

  const { start, end } = advanceMonthBounds(month) ?? {};
  useEffect(() => {
    if (!revisionTarget && (!branchId || !start || !end)) return;
    let active = true;
    async function loadRequests() {
      const base = supabase.from("branch_advances").select("*,branches(*)").order("id", { ascending: false });
      if (technicianId) base.eq("requester_id", technicianId);
      const { data, error } = await (revisionTarget
        ? base.eq("id", revisionTarget)
        : base.eq("branch_id", branchId).gte("requested_at", start!).lt("requested_at", end!));
      if (active) setList({ rows: (data ?? []) as Advance[], error: error?.message ?? "" });
    }
    void loadRequests();
    return () => { active = false; };
  }, [branchId, start, end, revision, revisionTarget, technicianId]);

  function refresh() {
    setList(null);
    setRevision(current => current + 1);
  }

  const rows = list?.rows ?? [];
  const hasFilters = Boolean(revisionTarget || (branchId && start && end));
  const loading = hasFilters && list === null;

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    setError("");
    setSubmissionMessage("");
    setBusy(true);
    try {
      const fields = { p_amount: amount, p_purpose: purpose };
      const { data, error } = primaryAdmin
        ? await supabase.rpc("ramz_admin_submit_branch_advance", {
          ...fields, p_branch: Number(branchId), p_requester: requester || null,
        })
        : await supabase.rpc("submit_branch_advance", fields);
      if (error) throw error;
      setAmount("");
      setPurpose("");
      setMonth(riyadhDate().slice(0, 7));
      setSubmissionMessage(primaryAdmin && requester
        ? `تم إنشاء طلب العهدة رقم ${data} بانتظار توقيع مسؤول الفرع.`
        : `تم تقديم طلب العهدة رقم ${data} للمراجعة.`);
      refresh();
    } catch (error) {
      setError(error && typeof error === "object" && "message" in error
        ? String(error.message) : "تعذّر تقديم طلب العهدة.");
    } finally {
      setBusy(false);
    }
  }

  async function approve(row: Advance, stage: "accountant" | "lab_manager") {
    if (busy || !window.confirm(`تأكيد الموافقة على طلب العهدة رقم ${row.id}؟`)) return;
    setError("");
    setBusy(true);
    const result = await supabase.rpc("approve_branch_advance", { p_id: row.id, p_stage: stage, p_revision: row.record_revision });
    if (result.error) setError(result.error.message);
    else refresh();
    setBusy(false);
  }

  async function manage(row: Advance, remove: boolean) {
    if (role !== "admin" && (remove || !canEditOwnBranch(actor, row.branch_id))) return;
    if (busy || (remove && !window.confirm(`حذف طلب العهدة رقم ${row.id} نهائيًا؟`))) return;
    setBusy(true);
    setError("");
    try {
      const { error } = await supabase.rpc("admin_manage_branch_advance", {
        p_id: row.id, p_revision: row.record_revision, p_delete: remove,
        p_amount: row.amount, p_purpose: row.purpose,
      });
      if (error) throw error;
      setEdit(null);
      refresh();
    } catch (error) {
      setError(error && typeof error === "object" && "message" in error ? String(error.message) : "تعذّرت إدارة العهدة.");
    } finally {
      setBusy(false);
    }
  }

  async function resign(row: Advance) {
    if (busy || !window.confirm("تأكيد التوقيع على تفاصيل العهدة المعدّلة؟")) return;
    setBusy(true);
    setError("");
    try {
      const { error } = await supabase.rpc("resign_branch_advance", { p_id: row.id, p_revision: row.record_revision });
      if (error) throw error;
      refresh();
    } catch (error) {
      setError(error && typeof error === "object" && "message" in error ? String(error.message) : "تعذّر التوقيع.");
    } finally {
      setBusy(false);
    }
  }

  async function advanceSheets() {
    if (!branchId || !start || !end) throw new Error("Missing branch or month");
    const query = supabase.from("branch_advances")
      .select("id,branch_id,requester_name,requester_signature,requested_at,amount,purpose,accountant_name,accountant_at,lab_manager_name,lab_manager_at,branches(*)")
      .eq("branch_id", branchId)
      .gte("requested_at", start).lt("requested_at", end)
      .order("id", { ascending: false });
    const records = await allExcelRows((from, to) => query.range(from, to));
    const l = (ar: string, en: string) => language === "ar" ? ar : en;
    return [{
      name: l("العهد", "Branch advances"),
      headers: [l("رقم الطلب", "Request number"), l("الفرع", "Branch"),
        l("مقدّم الطلب", "Requested by"), l("تاريخ الطلب", "Requested in Riyadh"),
        l("المبلغ (ر.س)", "Amount (SAR)"), l("الغرض", "Purpose"), l("الحالة", "Status"),
        l("المحاسب", "Accountant"), l("موافقة المحاسب", "Accountant approval in Riyadh"),
        l("مدير المختبر", "Lab manager"), l("اعتماد مدير المختبر", "Lab manager approval in Riyadh")],
      rows: records.map(row => {
        const branch = Array.isArray(row.branches) ? row.branches[0] : row.branches;
        return [
          String(row.id), branch?.branch_name || branch?.name || `${l("فرع", "Branch")} ${row.branch_id}`,
          row.requester_name, excelRiyadhTime(row.requested_at), excelNumber(row.amount), row.purpose,
          advanceStatus(row, language === "ar"), row.accountant_name, excelRiyadhTime(row.accountant_at),
          row.lab_manager_name, excelRiyadhTime(row.lab_manager_at),
        ];
      }),
    }];
  }

  const admin = role === "admin";
  const labManager = role === "lab_manager" || primaryAdmin;
  return <main dir="rtl" className="mx-auto max-w-5xl space-y-5 p-4 sm:p-8">
    <BackButton href={jeddahTechnician ? "/finance/technician-entries" : "/dashboard"} />
    <header className="flex flex-wrap items-center justify-between gap-3">
      <h1 className="text-2xl font-bold text-slate-900">طلبات صرف العهدة المالية للفروع</h1>
      {canManageQurayyatCustody(actor) && <Link href="/finance/qurayyat-custody" className={financeSecondary}>عهد ومصاريف القريات</Link>}
      {!jeddahTechnician && <ExcelDownload file={`branch-advances-${branchId}-${month}`} sheets={advanceSheets}
        disabled={busy || !hasFilters || loading || rows.length === 0} />}
    </header>
    <section className="grid gap-3 rounded-lg border bg-white p-4 sm:grid-cols-2">
      {!fixedBranch && (branchError ? <p role="alert" className="text-red-800">{branchError}</p>
        : branches === null ? <p>جارٍ تحميل الفروع...</p>
        : branches.length === 0 ? <p>لا توجد فروع متاحة.</p>
        : <label className="block max-w-sm font-semibold">الفرع
          <select value={selectedBranch} disabled={busy}
            className="mt-1 block min-h-11 w-full rounded border border-slate-300 p-2"
            onChange={event => {
              savePreferredBranch(event.target.value);
              setSelectedBranch(event.target.value);
              setRequester("");
              setRequesters([]);
              setRequesterError("");
              setList(null);
              setError("");
              setEdit(null);
            }}>
            <option value="">اختاري فرعًا لعرض طلباته</option>
            {branches.map(branch => <option key={branch.id} value={branch.id}>{branch.name}</option>)}
          </select>
        </label>)}
      <label className="block min-w-0 max-w-sm font-semibold">شهر تقديم الطلب
        <input type="month" value={month} disabled={busy}
          className="mt-1 block min-h-11 w-full min-w-0 rounded border border-slate-300 p-2"
          onChange={event => {
            setMonth(event.target.value);
            setList(null);
            setError("");
            setEdit(null);
          }} />
      </label>
    </section>
    {!jeddahTechnician && !revisionTarget && start && (!isBranchManager || branchId) &&
      <BranchAdvanceBalances month={month} branch={branchId} revision={revision} />}
    {revisionTarget && <a className="underline" href="/branch-advances">عرض جميع العهد</a>}
    {linkError && <p role="alert">تعذّر فتح العهدة من الإشعار.</p>}
    {isBranchManager && !branchId && <p>حسابك غير مرتبط بفرع.</p>}
    {primaryAdmin && !revisionTarget && !branchId && <p>اختاري الفرع حتى تقدّمي طلب عهدة له.</p>}
    {!revisionTarget && branchId && (primaryAdmin || fixedBranch) && <form onSubmit={submit} className="space-y-3 rounded-lg border bg-white p-4">
      {primaryAdmin && <>
        <h2 className="font-semibold">طلب عهدة · {branches?.find(branch => String(branch.id) === String(branchId))?.name ?? `فرع ${branchId}`}</h2>
        <label className="block">مقدّم الطلب
          <select className="mt-1 block w-full rounded border p-2" value={requester} onChange={event => setRequester(event.target.value)}>
            <option value="">اسمي</option>
            {requesters.map(person => <option key={person.id} value={person.id}>{person.name} · مسؤول الفرع</option>)}
          </select>
        </label>
        {requesterError && <p role="alert" className="text-red-800">{requesterError}</p>}
        <p className="text-sm text-slate-600">{requester
          ? "يوقّع مسؤول الفرع قبل مراجعة المحاسب، وبعدها تقدري تعتمدي الطلب."
          : "إذا قدّمتِ الطلب باسمك، الاعتماد النهائي يحتاج حساب مدير مختبر آخر."}</p>
      </>}
      <label className="block">المبلغ المطلوب (ريال سعودي)
        <input required type="number" min="0.01" max="9999999999.99" step="0.01" value={amount}
          onChange={event => setAmount(event.target.value)} className="mt-1 block w-full rounded border p-2" />
      </label>
      <label className="block">الغرض من الصرف
        <textarea required maxLength={2000} value={purpose} onChange={event => setPurpose(event.target.value)}
          className="mt-1 block w-full rounded border p-2" />
      </label>
      <button disabled={busy} className="rounded bg-blue-800 px-4 py-2 text-white disabled:opacity-50">{primaryAdmin && requester ? "إرسال لمسؤول الفرع للتوقيع" : "إرسال الطلب بتوقيعي"}</button>
    </form>}
    {submissionMessage && <p role="status" className="rounded bg-emerald-50 p-3 text-emerald-900">{submissionMessage}</p>}
    {error && <p role="alert" className="rounded bg-red-50 p-3 text-red-800">{error}</p>}
    {loading && <p>جارٍ تحميل الطلبات...</p>}
    {list?.error && <p role="alert" className="rounded bg-red-50 p-3 text-red-800">{list.error}</p>}
    {!start && <p>اختاري شهر تقديم الطلب لعرض العهد.</p>}
    {hasFilters && !loading && !list?.error && rows.length === 0 && <p>لا توجد طلبات صرف عهدة لهذا الفرع خلال الشهر المختار.</p>}
    {rows.map(row => <article key={row.id} className="space-y-3 rounded-lg border bg-white p-4">
      <h2 className="font-bold">طلب رقم {row.id} · {row.branches?.branch_name || row.branches?.name || `فرع ${row.branch_id}`}</h2>
      <p>{currency.format(row.amount)} · {advanceStatus(row, true)}</p>
      <p className="whitespace-pre-wrap break-words">{row.purpose}</p>
      <div className="grid gap-3 sm:grid-cols-3">
        <Signature label="مقدّم الطلب" name={row.requester_name} signature={row.requester_signature} at={row.requester_signature ? row.requested_at : null} />
        <Signature label="المحاسب" name={row.accountant_name} signature={row.accountant_signature} at={row.accountant_at} />
        <Signature label="مدير المختبر" name={row.lab_manager_name} signature={row.lab_manager_signature} at={row.lab_manager_at} />
      </div>
      {role === "accountant" && row.requester_signature && !row.accountant_at &&
        <button disabled={busy} onClick={() => void approve(row, "accountant")} className="rounded bg-blue-800 px-4 py-2 text-white disabled:opacity-50">موافقة المحاسب</button>}
      {labManager && Number(actor?.id) !== row.requester_id && row.requester_signature && row.accountant_at && !row.lab_manager_at &&
        <button disabled={busy} onClick={() => void approve(row, "lab_manager")} className="rounded bg-blue-800 px-4 py-2 text-white disabled:opacity-50">اعتماد مدير المختبر</button>}
      {(isBranchManager || primaryAdmin) && Number(actor?.id) === row.requester_id && !row.requester_signature &&
        <button type="button" disabled={busy} onClick={() => void resign(row)} className="rounded bg-blue-800 px-4 py-2 text-white">توقيع طلب العهدة</button>}
      <RevisionFollowups kind="advance" id={row.id} openOnLoad={revisionTarget === row.id} disabled={busy}
        canReturn={(role === "accountant" || labManager) && !row.lab_manager_at}
        onChange={() => setRevision(value => value + 1)} fields={<>
          <label className="block">المبلغ المطلوب (ريال سعودي)
            <input name="amount" type="number" min="0.01" max="9999999999.99" step="0.01" required
              className="mt-1 block w-full rounded border p-2" defaultValue={row.amount} />
          </label>
          <label className="block">الغرض من الصرف
            <textarea name="purpose" required maxLength={2000}
              className="mt-1 block w-full rounded border p-2" defaultValue={row.purpose} />
          </label>
        </>} />
      {(admin || canEditOwnBranch(actor, row.branch_id)) && (edit?.id === row.id ? (
        <form className="space-y-3 rounded border p-3" onSubmit={event => {
          event.preventDefault();
          void manage(edit, false);
        }}>
          <fieldset disabled={busy} className="space-y-3">
            <legend className="font-semibold">تعديل العهدة</legend>
            <p className="text-sm">تغيير البيانات يتطلب توقيع مقدّم الطلب والموافقات من جديد.</p>
            <label className="block">المبلغ بالريال السعودي
              <input type="number" required min="0.01" max="9999999999.99" step="0.01"
                className="mt-1 block w-full rounded border p-2" value={edit.amount}
                onChange={event => setEdit({ ...edit, amount: Number(event.target.value) })} />
            </label>
            <label className="block">الغرض من الصرف
              <textarea required maxLength={2000} className="mt-1 block w-full rounded border p-2" value={edit.purpose}
                onChange={event => setEdit({ ...edit, purpose: event.target.value })} />
            </label>
            <div className="flex gap-3">
              <button className="rounded bg-blue-800 px-4 py-2 text-white">حفظ التعديل</button>
              <button type="button" className="rounded border px-3 py-2" onClick={() => setEdit(null)}>إلغاء</button>
            </div>
          </fieldset>
        </form>
      ) : (
        <div className="flex gap-3">
          <button type="button" disabled={busy} onClick={() => setEdit(row)} className="rounded border px-3 py-2">تعديل العهدة</button>
          {admin && <button type="button" disabled={busy} onClick={() => void manage(row, true)} className="rounded border px-3 py-2 text-red-700">حذف العهدة</button>}
        </div>
      ))}
    </article>)}
  </main>;
}

function AdvanceAccess() {
  const actor = getSavedUser();
  if (actor?.role === "technician" && !canSubmitJeddahFinance(actor)) {
    return <p className="p-6" role="alert">حسابك غير مخوّل بتقديم طلب عهدة.</p>;
  }
  return <Advances />;
}

export default function Page() {
  return <ProtectedRoute allowedRoles={[...roles, "technician"]}><AdvanceAccess /></ProtectedRoute>;
}
