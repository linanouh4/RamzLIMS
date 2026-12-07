"use client";

import { useEffect, useState, type FormEvent } from "react";
import ProtectedRoute from "@/components/ProtectedRoute";
import BackButton from "@/components/BackButton";
import { getSavedUser } from "@/lib/auth";
import { supabase } from "@/lib/supabase";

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
  const actor = getSavedUser();
  const [rows, setRows] = useState<Advance[]>([]);
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [amount, setAmount] = useState("");
  const [purpose, setPurpose] = useState("");
  const [edit, setEdit] = useState<Advance | null>(null);

  async function refresh() {
    const result = await supabase.from("branch_advances").select("*,branches(*)").order("id", { ascending: false });
    if (result.error) setError(result.error.message);
    else setRows(result.data as Advance[]);
    setLoading(false);
  }

  useEffect(() => { void refresh(); }, []);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    setError("");
    setBusy(true);
    const result = await supabase.rpc("submit_branch_advance", { p_amount: amount, p_purpose: purpose });
    if (result.error) setError(result.error.message);
    else {
      setAmount("");
      setPurpose("");
      await refresh();
    }
    setBusy(false);
  }

  async function approve(row: Advance, stage: "accountant" | "lab_manager") {
    if (busy || !window.confirm(`تأكيد الموافقة على طلب العهدة رقم ${row.id}؟`)) return;
    setError("");
    setBusy(true);
    const result = await supabase.rpc("approve_branch_advance", { p_id: row.id, p_stage: stage, p_revision: row.record_revision });
    if (result.error) setError(result.error.message);
    else await refresh();
    setBusy(false);
  }

  async function manage(row: Advance, remove: boolean) {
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
      await refresh();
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
      await refresh();
    } catch (error) {
      setError(error && typeof error === "object" && "message" in error ? String(error.message) : "تعذّر التوقيع.");
    } finally {
      setBusy(false);
    }
  }

  const role = actor?.role.trim().toLowerCase();
  const admin = role === "admin";
  const labManager = role === "lab_manager" || (role === "admin" && Number(actor?.id) === 1);
  return <main dir="rtl" className="mx-auto max-w-5xl space-y-5 p-4 sm:p-8">
    <BackButton href="/dashboard" />
    <h1 className="text-2xl font-bold text-slate-900">طلبات صرف العهدة المالية للفروع</h1>
    {actor?.branch_id && role === "branch_manager" && <form onSubmit={submit} className="space-y-3 rounded-lg border bg-white p-4">
      <label className="block">المبلغ المطلوب (ريال سعودي)
        <input required type="number" min="0.01" max="9999999999.99" step="0.01" value={amount}
          onChange={event => setAmount(event.target.value)} className="mt-1 block w-full rounded border p-2" />
      </label>
      <label className="block">الغرض من الصرف
        <textarea required maxLength={2000} value={purpose} onChange={event => setPurpose(event.target.value)}
          className="mt-1 block w-full rounded border p-2" />
      </label>
      <button disabled={busy} className="rounded bg-blue-800 px-4 py-2 text-white disabled:opacity-50">إرسال الطلب بتوقيعي</button>
    </form>}
    {error && <p role="alert" className="rounded bg-red-50 p-3 text-red-800">{error}</p>}
    {loading && <p>جارٍ تحميل الطلبات...</p>}
    {!loading && !error && rows.length === 0 && <p>لا توجد طلبات صرف عهدة.</p>}
    {rows.map(row => <article key={row.id} className="space-y-3 rounded-lg border bg-white p-4">
      <h2 className="font-bold">طلب رقم {row.id} · {row.branches?.branch_name || row.branches?.name || `فرع ${row.branch_id}`}</h2>
      <p>{currency.format(row.amount)} · {!row.requester_signature ? "بانتظار إعادة توقيع مقدّم الطلب" : row.lab_manager_at ? "معتمد" : row.accountant_at ? "بانتظار مدير المختبر" : "بانتظار المحاسب"}</p>
      <p className="whitespace-pre-wrap break-words">{row.purpose}</p>
      <div className="grid gap-3 sm:grid-cols-3">
        <Signature label="مقدّم الطلب" name={row.requester_name} signature={row.requester_signature} at={row.requester_signature ? row.requested_at : null} />
        <Signature label="المحاسب" name={row.accountant_name} signature={row.accountant_signature} at={row.accountant_at} />
        <Signature label="مدير المختبر" name={row.lab_manager_name} signature={row.lab_manager_signature} at={row.lab_manager_at} />
      </div>
      {role === "accountant" && row.requester_signature && !row.accountant_at &&
        <button disabled={busy} onClick={() => void approve(row, "accountant")} className="rounded bg-blue-800 px-4 py-2 text-white disabled:opacity-50">موافقة المحاسب</button>}
      {labManager && row.requester_signature && row.accountant_at && !row.lab_manager_at &&
        <button disabled={busy} onClick={() => void approve(row, "lab_manager")} className="rounded bg-blue-800 px-4 py-2 text-white disabled:opacity-50">اعتماد مدير المختبر</button>}
      {role === "branch_manager" && Number(actor?.id) === row.requester_id && !row.requester_signature &&
        <button type="button" disabled={busy} onClick={() => void resign(row)} className="rounded bg-blue-800 px-4 py-2 text-white">توقيع الطلب المعدّل</button>}
      {admin && (edit?.id === row.id ? (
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
          <button type="button" disabled={busy} onClick={() => void manage(row, true)} className="rounded border px-3 py-2 text-red-700">حذف العهدة</button>
        </div>
      ))}
    </article>)}
  </main>;
}

export default function Page() {
  return <ProtectedRoute allowedRoles={roles}><Advances /></ProtectedRoute>;
}
