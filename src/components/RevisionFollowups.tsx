"use client";

import { useRef, useState, type FormEvent, type ReactNode } from "react";
import { getSavedUser } from "@/lib/auth";
import { supabase } from "@/lib/supabase";

const parentColumn = { request: "branch_request_id", advance: "advance_id", contract: "contract_id" } as const;
const time = new Intl.DateTimeFormat("ar-SA", {
  calendar: "gregory", timeZone: "Asia/Riyadh", dateStyle: "short", timeStyle: "short",
});
const field = "mt-1 block w-full rounded border border-slate-300 p-2";
const primary = "rounded bg-blue-800 px-3 py-2 text-white disabled:opacity-50";

type Revision = {
  id: number;
  assignee_id: number | null;
  reviewer_name: string;
  assignee_name: string;
  note: string;
  returned_at: string;
  reply: string | null;
  resubmitted_at: string | null;
};

function errorText(error: unknown) {
  return typeof error === "object" && error && "message" in error
    ? String(error.message) : "تعذّرت العملية. حاولي مرة أخرى.";
}

export default function RevisionFollowups({ kind, id, canReturn, disabled, fields, onChange, openOnLoad }: {
  kind: keyof typeof parentColumn;
  id: number;
  canReturn: boolean;
  openOnLoad?: boolean;
  disabled?: boolean;
  fields?: ReactNode;
  onChange?: () => void | Promise<void>;
}) {
  const [rows, setRows] = useState<Revision[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const running = useRef(false);

  async function load() {
    const result = await supabase.from("ramz_request_revisions")
      .select("id,assignee_id,reviewer_name,assignee_name,note,returned_at,reply,resubmitted_at")
      .eq(parentColumn[kind], id).order("id", { ascending: false });
    if (result.error) throw result.error;
    setRows(result.data);
  }

  async function run(action: () => Promise<void>) {
    if (running.current) return;
    running.current = true;
    setBusy(true);
    setError("");
    try {
      await action();
    } catch (failure) {
      setError(errorText(failure));
    } finally {
      running.current = false;
      setBusy(false);
    }
  }

  async function submit(event: FormEvent<HTMLFormElement>, revision?: Revision) {
    event.preventDefault();
    const form = event.currentTarget;
    const formData = new FormData(form);
    const message = String(formData.get("message") ?? "").trim();
    if (!message) {
      setError("اكتبي الملاحظة أو الرد قبل الإرسال.");
      return;
    }
    formData.delete("message");
    const changes = Object.fromEntries(formData);
    await run(async () => {
      const response = revision
        ? await supabase.rpc("ramz_resubmit_revision", { p_id: revision.id, p_reply: message, p_changes: changes })
        : await supabase.rpc("ramz_return_for_revision", { p_kind: kind, p_id: id, p_note: message });
      if (response.error) throw response.error;
      form.reset();
      await load();
      await onChange?.();
    });
  }

  const pending = rows?.find(row => row.resubmitted_at === null);
  const canReply = pending && Number(pending.assignee_id) === Number(getSavedUser()?.id);

  return (
    <details open={openOnLoad || undefined} className="rounded border border-slate-200 p-2" onToggle={event => {
      if (event.currentTarget.open) void run(load);
    }}>
      <summary className="cursor-pointer font-medium">
        ملاحظات الاستكمال{pending && <span className="ms-2 text-amber-800">بانتظار الرد</span>}
      </summary>
      <div className="mt-2 space-y-3">
        {error && <p role="alert" className="whitespace-pre-wrap text-red-700">{error}</p>}
        {rows === null && busy && <p role="status">جارٍ تحميل الملاحظات…</p>}
        {rows === null && error && <button type="button" className="underline" onClick={() => void run(load)}>إعادة المحاولة</button>}
        {rows?.length === 0 && !canReturn && <p>لا توجد ملاحظات استكمال.</p>}
        {rows?.map(row => (
          <div key={row.id} className="space-y-2 rounded border p-2">
            <p className="text-xs text-slate-600">{row.reviewer_name} · {time.format(new Date(row.returned_at))}</p>
            <p className="whitespace-pre-wrap break-words">{row.note}</p>
            <p className="text-xs text-slate-600">المكلّف بالاستكمال: {row.assignee_name}</p>
            {row.reply && row.resubmitted_at && <div className="rounded bg-sky-50 p-2">
              <p className="text-xs text-slate-700">ردّ {row.assignee_name} · {time.format(new Date(row.resubmitted_at))}</p>
              <p className="whitespace-pre-wrap break-words">{row.reply}</p>
            </div>}
          </div>
        ))}
        {pending && canReply ? (
          <form key={pending.id} onSubmit={event => void submit(event, pending)}>
            <fieldset disabled={busy || disabled} className="space-y-2">
              {fields}
              <label className="block">رد الاستكمال
                <textarea name="message" className={field} maxLength={2000} required />
              </label>
              <button type="submit" className={primary}>{kind === "advance" ? "توقيع وإعادة إرسال العهدة" : "إعادة الإرسال للمراجعة"}</button>
            </fieldset>
          </form>
        ) : rows && !pending && canReturn ? (
          <form onSubmit={event => void submit(event)}>
            <fieldset disabled={busy || disabled} className="space-y-2">
              <label className="block">المطلوب استكماله
                <textarea name="message" className={field} maxLength={2000} required />
              </label>
              <button type="submit" className={primary}>إرجاع للاستكمال</button>
            </fieldset>
          </form>
        ) : null}
      </div>
    </details>
  );
}
