"use client";

import { canApproveBranchRequest, canOpenBranchRequests, getBranchRequestSubmissionBranch } from "@/lib/branchRequestPermissions";
import { getPreferredBranch, savePreferredBranch } from "@/lib/branchPreference";
import { useEffect, useRef, useState, type FormEvent } from "react";
import BackButton from "@/components/BackButton";
import RevisionFollowups from "@/components/RevisionFollowups";
import ProtectedRoute from "@/components/ProtectedRoute";
import { getSavedUser } from "@/lib/auth";
import { supabase } from "@/lib/supabase";
import { useLinkedRevision } from "@/lib/useLinkedRevision";
import { money } from "@/app/finance/finance-ui";

const categories = {
  equipment: "شراء أجهزة",
  maintenance: "صيانة",
  supplies: "مستلزمات",
  other: "أخرى",
};

const statuses = {
  pending: "طلب جديد",
  review: "قيد المراجعة",
  approved: "معتمد",
  rejected: "مرفوض",
  completed: "مكتمل",
};

type Status = keyof typeof statuses;
type BranchRequest = {
  id: number;
  branch_id: number;
  requested_by: number | null;
  requester_name: string;
  category: keyof typeof categories;
  title: string;
  description: string;
  estimated_cost: number | string | null;
  urgent: boolean;
  status: Status;
  decision_note: string | null;
  accountant_approved_by: number | null;
  accountant_approved_name: string | null;
  accountant_approved_at: string | null;
  lab_approved_name: string | null;
  lab_approved_at: string | null;
  created_at: string;
  updated_at: string;
};

const nextStatus: Record<Status, Status[]> = {
  pending: ["review", "rejected"],
  review: ["rejected"],
  approved: ["completed"],
  rejected: [],
  completed: [],
};

const dateFormat = new Intl.DateTimeFormat("ar-SA", {
  calendar: "gregory", timeZone: "Asia/Riyadh", dateStyle: "medium",
});
const field = "block w-full rounded-lg border border-slate-300 bg-white px-3 py-2";
const button = "rounded-lg bg-blue-800 px-4 py-2 text-white disabled:opacity-50";
const size = 30;

function Requests() {
  const { target: revisionTarget, linkError } = useLinkedRevision("request");
  const actor = getSavedUser();
  const role = actor?.role.trim().toLowerCase();
  const labManager = role === "lab_manager" || (role === "admin" && Number(actor?.id) === 1);
  const accountant = role === "accountant";
  const admin = role === "admin";
  const canReview = admin || labManager || accountant;
  const submissionBranch = getBranchRequestSubmissionBranch(actor);
  const canSubmit = submissionBranch !== null;
  const [rows, setRows] = useState<BranchRequest[]>([]);
  const [branches, setBranches] = useState<Record<number, string>>({});
  const [filter, setFilter] = useState(() => getPreferredBranch());
  const [category, setCategory] = useState<keyof typeof categories>("equipment");
  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [estimatedCost, setEstimatedCost] = useState("");
  const [urgent, setUrgent] = useState(false);
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(true);
  const [more, setMore] = useState(false);
  const [loadError, setLoadError] = useState(false);
  const [message, setMessage] = useState("");
  const [decision, setDecision] = useState<{ id: number; status: Status; note: string } | null>(null);
  const [edit, setEdit] = useState<BranchRequest | null>(null);
  const queryVersion = useRef(0);
  const submitting = useRef(false);

  async function load(branch: string, before?: number) {
    const run = ++queryVersion.current;
    setLoading(true);
    setLoadError(false);
    try {
      let query = supabase.from("branch_requests").select(
        "id,branch_id,requested_by,requester_name,category,title,description,estimated_cost,urgent,status,decision_note,created_at,updated_at,accountant_approved_by,accountant_approved_name,accountant_approved_at,lab_approved_name,lab_approved_at"
      ).order("id", { ascending: false }).limit(size + 1);
      if (revisionTarget) query = query.eq("id", revisionTarget);
      else if (!canReview && submissionBranch !== null) query = query.eq("branch_id", submissionBranch);
      else if (branch) query = query.eq("branch_id", Number(branch));
      if (before !== undefined) query = query.lt("id", before);
      const { data, error } = await query;
      if (error) throw error;
      if (run !== queryVersion.current) return;
      const page = (data ?? []) as BranchRequest[];
      setRows(previous => before === undefined ? page.slice(0, size) : [...previous, ...page.slice(0, size)]);
      setMore(page.length > size);
    } catch {
      if (run === queryVersion.current) setLoadError(true);
    } finally {
      if (run === queryVersion.current) setLoading(false);
    }
  }

  useEffect(() => {
    void load(filter);
    return () => { queryVersion.current++; };
  }, [filter, revisionTarget, canReview, submissionBranch]);

  useEffect(() => {
    let active = true;
    void Promise.resolve(supabase.from("branches").select("id,name").order("name"))
      .then(({ data }) => {
        if (active && data) setBranches(Object.fromEntries(data.map(branch => [branch.id, branch.name])));
      }).catch(() => undefined);
    return () => { active = false; };
  }, []);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!canSubmit || submitting.current) return;
    submitting.current = true;
    setBusy(true);
    setMessage("");
    try {
      const { data, error } = await supabase.rpc("submit_priced_branch_request", {
        p_category: category, p_title: title, p_description: description, p_urgent: urgent,
        p_estimated_cost: estimatedCost,
      });
      if (error) throw error;
      setTitle("");
      setDescription("");
      setEstimatedCost("");
      setUrgent(false);
      const hiddenByFilter = canReview && filter && Number(filter) !== submissionBranch;
      setMessage(hiddenByFilter
        ? `تم إرسال الطلب رقم ${data} لفرع القريات. اختر فرع القريات لعرضه.`
        : `تم إرسال الطلب رقم ${data}.`);
      await load(filter);
    } catch (error) {
      setMessage(error && typeof error === "object" && "message" in error ? String(error.message) : "تعذّر إرسال الطلب.");
    } finally {
      setBusy(false);
      submitting.current = false;
    }
  }

  async function update(event: FormEvent<HTMLFormElement>, row: BranchRequest) {
    event.preventDefault();
    if (!labManager || !decision || submitting.current) return;
    submitting.current = true;
    setBusy(true);
    setMessage("");
    try {
      const { error } = await supabase.rpc("update_branch_request", {
        p_id: row.id, p_expected_status: row.status, p_status: decision.status, p_note: decision.note,
      });
      if (error) throw error;
      setDecision(null);
      setMessage(`تم تحديث الطلب رقم ${row.id}.`);
      await load(filter);
    } catch (error) {
      setMessage(error && typeof error === "object" && "message" in error ? String(error.message) : "تعذّر تحديث الطلب.");
    } finally {
      setBusy(false);
      submitting.current = false;
    }
  }

  async function approve(row: BranchRequest) {
    if (!canApproveBranchRequest(actor, row) || submitting.current) return;
    submitting.current = true;
    setBusy(true);
    setMessage("");
    try {
      const { data, error } = await supabase.rpc("approve_branch_request", {
        p_id: row.id, p_seen_updated_at: row.updated_at,
      });
      if (error) throw error;
      setDecision(null);
      setMessage(data === "approved" ? "تم اعتماد الطلب بعد تسجيل الموافقتين."
        : "تمت موافقة المحاسب. الطلب بانتظار مدير المختبر.");
      await load(filter);
    } catch (error) {
      setMessage(error && typeof error === "object" && "message" in error ? String(error.message) : "تعذّرت الموافقة.");
    } finally {
      setBusy(false);
      submitting.current = false;
    }
  }

  async function manageRequest(row: BranchRequest, remove: boolean) {
    if (!admin || submitting.current) return;
    if (remove && !window.confirm(`هل تريد حذف طلب الفرع رقم ${row.id} نهائيًا؟`)) return;
    submitting.current = true;
    setBusy(true);
    setMessage("");
    try {
      const fields = {
        p_id: row.id, p_updated_at: row.updated_at, p_category: row.category,
        p_title: row.title, p_description: row.description, p_urgent: row.urgent,
      };
      const { error } = remove
        ? await supabase.rpc("manage_branch_request_as_admin", { ...fields, p_delete: true })
        : await supabase.rpc("edit_priced_branch_request_as_admin", {
            ...fields, p_estimated_cost: row.estimated_cost === "" ? null : row.estimated_cost,
          });
      if (error) throw error;
      setEdit(null);
      setDecision(null);
      setMessage(remove ? "تم حذف الطلب." : "تم تعديل الطلب.");
      await load(filter);
    } catch (error) {
      setMessage(error && typeof error === "object" && "message" in error ? String(error.message) : "تعذّر تغيير الطلب.");
    } finally {
      setBusy(false);
      submitting.current = false;
    }
  }

  return <main dir="rtl" className="mx-auto max-w-5xl space-y-5 p-4 sm:p-8">
    <BackButton href="/dashboard" />
    <h1 className="text-2xl font-bold text-slate-900">طلبات الفروع</h1>
    {submissionBranch !== null && !revisionTarget && <form className="rounded-xl border bg-white p-4" onSubmit={submit}>
      <fieldset className="space-y-3" disabled={busy}>
        <legend className="font-bold">طلب جديد · {branches[submissionBranch] ?? (submissionBranch === 1 ? "فرع القريات" : `فرع ${submissionBranch}`)}</legend>
        <div className="grid gap-3 sm:grid-cols-2">
          <label>نوع الطلب
            <select className={field} value={category} onChange={event => setCategory(event.target.value as keyof typeof categories)}>
              {Object.entries(categories).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
            </select>
          </label>
          <label>عنوان الطلب
            <input required maxLength={160} className={field} value={title} onChange={event => setTitle(event.target.value)} />
          </label>
        </div>
        <label className="block">تفاصيل الطلب
          <textarea required maxLength={4000} rows={4} className={field} value={description} onChange={event => setDescription(event.target.value)} />
        </label>
        <label className="block max-w-sm">القيمة التقديرية (ر.س)
          <input required type="number" min="0" max="9999999999.99" step="0.01"
            className={field} value={estimatedCost} onChange={event => setEstimatedCost(event.target.value)} />
        </label>
        <label className="flex items-center gap-2"><input type="checkbox" checked={urgent} onChange={event => setUrgent(event.target.checked)} /> طلب عاجل</label>
        <button className={button} type="submit">{busy ? "جارٍ الحفظ…" : "إرسال الطلب"}</button>
      </fieldset>
    </form>}
    {!canReview && !canSubmit && <p>حساب مدير الفرع غير مربوط بفرع.</p>}
    {canReview && <label className="block max-w-xs">عرض حسب الفرع
      <select className={field} disabled={busy} value={filter} onChange={event => {
        setRows([]);
        setEdit(null);
        setDecision(null);
        savePreferredBranch(event.target.value);
        setFilter(event.target.value);
      }}>
        <option value="">كل الفروع</option>
        {Object.entries(branches).map(([id, label]) => <option key={id} value={id}>{label}</option>)}
      </select>
    </label>}
    {revisionTarget && <a className="underline" href="/branch-requests">عرض جميع الطلبات</a>}
    {linkError && <p role="alert">تعذّر فتح المعاملة من الإشعار.</p>}
    {message && <p role="status">{message}</p>}
    {loadError && <p role="alert">تعذّر تحميل الطلبات. <button type="button" className="underline" onClick={() => void load(filter)}>إعادة المحاولة</button></p>}
    {loading && <p>جارٍ تحميل الطلبات…</p>}
    {!loading && !loadError && rows.length === 0 && <p>لا توجد طلبات.</p>}
    {rows.map(row => <article key={row.id} className="space-y-3 rounded-xl border bg-white p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="font-bold">{row.title}</h2>
        <div className="flex flex-wrap gap-2">
          {row.urgent && <span className="rounded bg-red-50 px-2 py-1 text-red-800">عاجل</span>}
          <span className="rounded bg-sky-50 px-2 py-1 text-sky-900">{statuses[row.status]}</span>
        </div>
      </div>
      <p className="text-sm text-slate-600">
        رقم {row.id} · {branches[row.branch_id] ?? `فرع ${row.branch_id}`} · {categories[row.category]} · {row.requester_name} · {dateFormat.format(new Date(row.created_at))}
      </p>
      <p className="whitespace-pre-wrap break-words">{row.description}</p>
      <p><strong>القيمة التقديرية</strong> · {row.estimated_cost == null ? "غير مسجّلة" : money.format(Number(row.estimated_cost))}</p>
      {(row.status === "approved" || row.status === "completed") && !row.lab_approved_at
        ? <p className="text-sm text-slate-600">اعتماد سابق</p>
        : <dl className="grid gap-2 text-sm sm:grid-cols-2">
          {([
            ["موافقة المحاسب", row.accountant_approved_name, row.accountant_approved_at],
            ["موافقة مدير المختبر", row.lab_approved_name, row.lab_approved_at],
          ] as const).map(([label, name, approvedAt]) => <div key={label} className="rounded-lg border p-3">
            <dt className="font-semibold">{label}</dt>
            <dd>{approvedAt ? `${name || "تمت الموافقة"} · ${dateFormat.format(new Date(approvedAt))}`
              : row.status === "rejected" ? "لم تُسجّل موافقة" : "بانتظار الموافقة"}</dd>
          </div>)}
        </dl>}
      {edit?.id !== row.id && canApproveBranchRequest(actor, row) &&
        <button type="button" disabled={busy} className={button} onClick={() => void approve(row)}>
          {accountant ? "موافقة المحاسب" : "اعتماد مدير المختبر"}
        </button>}
      <RevisionFollowups kind="request" id={row.id} openOnLoad={revisionTarget === row.id} disabled={busy}
        canReturn={Number(row.requested_by) !== Number(actor?.id) && (labManager || accountant) && (row.status === "pending" || row.status === "review")}
        onChange={() => load(filter)} fields={<>
          <label className="block">نوع الطلب
            <select className={field} name="category" defaultValue={row.category}>
              {Object.entries(categories).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
            </select>
          </label>
          <label className="block">عنوان الطلب
            <input name="title" className={field} required maxLength={160} defaultValue={row.title} />
          </label>
          <label className="block">تفاصيل الطلب
            <textarea name="description" className={field} required maxLength={4000} defaultValue={row.description} />
          </label>
          <label className="block">القيمة التقديرية (ر.س)
            <input name="estimated_cost" required type="number" min="0" max="9999999999.99" step="0.01"
              className={field} defaultValue={row.estimated_cost ?? ""} />
          </label>
          <label className="flex items-center gap-2">
            <input name="urgent" type="checkbox" value="true" defaultChecked={row.urgent} /> طلب عاجل
          </label>
        </>} />
      {row.decision_note && <p className="whitespace-pre-wrap break-words"><strong>ملاحظة الإدارة</strong> · {row.decision_note}</p>}
      {admin && (edit?.id === row.id ? (
        <form onSubmit={event => { event.preventDefault(); void manageRequest(edit, false); }}>
          <fieldset disabled={busy} className="space-y-3 rounded-lg border p-3">
            <legend className="font-semibold">تعديل طلب الفرع</legend>
            {(row.accountant_approved_at || row.lab_approved_at || ["approved", "completed", "rejected"].includes(row.status)) &&
              <p className="text-sm text-amber-800">تغيير تفاصيل الطلب يعيده إلى المحاسب لإعادة الموافقة والاعتماد.</p>}
            <label className="block">نوع الطلب
              <select className={field} value={edit.category} onChange={event =>
                setEdit({ ...edit, category: event.target.value as BranchRequest["category"] })}>
                {Object.entries(categories).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
              </select>
            </label>
            <label className="block">عنوان الطلب
              <input required maxLength={160} className={field} value={edit.title}
                onChange={event => setEdit({ ...edit, title: event.target.value })} />
            </label>
            <label className="block">تفاصيل الطلب
              <textarea required maxLength={4000} className={field} value={edit.description}
                onChange={event => setEdit({ ...edit, description: event.target.value })} />
            </label>
            <label className="block">القيمة التقديرية (ر.س)
              <input type="number" min="0" max="9999999999.99" step="0.01"
                className={field} value={edit.estimated_cost ?? ""}
                onChange={event => setEdit({ ...edit, estimated_cost: event.target.value })} />
            </label>
            <label className="flex items-center gap-2"><input type="checkbox" checked={edit.urgent}
              onChange={event => setEdit({ ...edit, urgent: event.target.checked })} /> طلب عاجل</label>
            <button type="submit" className={button}>حفظ التعديل</button>
            <button type="button" className="ms-3 underline" onClick={() => setEdit(null)}>إلغاء</button>
          </fieldset>
        </form>
      ) : (
        <div className="flex flex-wrap gap-2">
          <button type="button" disabled={busy} className="rounded border px-3 py-2"
            onClick={() => { setDecision(null); setEdit(row); }}>تعديل الطلب</button>
          <button type="button" disabled={busy} className="rounded border border-red-200 px-3 py-2 text-red-700"
            onClick={() => void manageRequest(row, true)}>حذف الطلب</button>
        </div>
      ))}

      {labManager && edit?.id !== row.id && nextStatus[row.status].length > 0 && (decision?.id === row.id
        ? <form onSubmit={event => void update(event, row)}>
          <fieldset className="space-y-2" disabled={busy}>
            <label className="block">الحالة الجديدة
              <select className={field} value={decision.status} onChange={event => setDecision({ ...decision, status: event.target.value as Status })}>
                {nextStatus[row.status].map(status => <option key={status} value={status}>{statuses[status]}</option>)}
              </select>
            </label>
            <label className="block">{decision.status === "rejected" ? "سبب الرفض" : "ملاحظة الإدارة"}
              <textarea className={field} maxLength={2000} value={decision.note} required={decision.status === "rejected"}
                onChange={event => setDecision({ ...decision, note: event.target.value })} />
            </label>
            <button type="submit" className={button}>حفظ الحالة</button>
            <button type="button" className="ms-3 underline" onClick={() => setDecision(null)}>إلغاء</button>
          </fieldset>
        </form>
        : <button type="button" disabled={busy} className="rounded border px-3 py-2" onClick={() =>
          setDecision({ id: row.id, status: nextStatus[row.status][0], note: "" })}>تحديث الحالة</button>)}
    </article>)}
    {more && <button type="button" className="rounded border px-3 py-2" disabled={loading || busy}
      onClick={() => void load(filter, rows.at(-1)?.id)}>عرض المزيد</button>}
  </main>;
}

export default function Page() {
  return <ProtectedRoute allowedRoles={["admin", "branch_manager", "accountant", "lab_manager", "quality_manager", "technical_manager"]}>
    <BranchRequestAccess />
  </ProtectedRoute>;
}

function BranchRequestAccess() {
  return canOpenBranchRequests(getSavedUser()) ? <Requests /> : (
    <main dir="rtl" className="mx-auto max-w-5xl space-y-5 p-4 sm:p-8">
      <BackButton href="/dashboard" />
      <p role="alert">لا تتوفر صلاحية الدخول إلى طلبات الفروع لهذا الحساب.</p>
    </main>
  );
}
