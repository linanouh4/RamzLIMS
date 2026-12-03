"use client";

import { useEffect, useState } from "react";
import BackButton from "@/components/BackButton";
import ProtectedRoute from "@/components/ProtectedRoute";
import { useLanguage } from "@/components/LanguageProvider";
import { getSavedUser } from "@/lib/auth";
import { supabase } from "@/lib/supabase";

type Draft = {
  task_id: number;
  branch_id: number;
  project_name: string;
  task_name: string;
  ready_at: string;
  draft_text: string | null;
  submitted_at: string | null;
  reviewed_at: string | null;
};

function DrillingDrafts() {
  const { language } = useLanguage();
  const ar = language === "ar";
  const t = (arabic: string, english: string) => ar ? arabic : english;
  const [rows, setRows] = useState<Draft[] | null>(null);
  const [selectedId, setSelectedId] = useState<number | null>(null);
  const [draftText, setDraftText] = useState("");
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState<"load" | "save" | "sent" | "review-error" | "deleted" | "delete-error" | "">("");
  const [refresh, setRefresh] = useState(0);
  const selected = rows?.find(row => row.task_id === selectedId);
  const user = getSavedUser();
  const isAdmin = Number(user?.id) === 1 && user?.role === "admin";
  const canReview = Number(user?.id) === 4 && Number(user?.branch_id) === 1
    && user?.role === "technical_manager";
  const canSubmit = user?.role === "technical_manager"
    && selected?.branch_id === Number(user.branch_id);

  function branchName(branchId: number) {
    return branchId === 2 ? t("فرع جدة", "Jeddah branch") : t("فرع الخبر", "Khobar branch");
  }

  function draftStatus(draft: Draft) {
    if (draft.reviewed_at) return t("تمت المراجعة في القريات", "Reviewed in Qurayyat");
    if (draft.submitted_at) return t("بانتظار مراجعة القريات", "Awaiting Qurayyat review");
    return t("بانتظار كتابة المسودة", "Ready for drafting");
  }

  useEffect(() => {
    let active = true;
    async function load() {
      try {
        const { data, error } = await supabase.from("drilling_drafts")
          .select("task_id, branch_id, project_name, task_name, ready_at, draft_text, submitted_at, reviewed_at")
          .order("ready_at", { ascending: false });
        if (error) throw error;
        if (active) setRows(data ?? []);
      } catch {
        if (active) setMessage("load");
      }
    }
    void load();
    return () => { active = false; };
  }, [refresh]);

  async function submit() {
    if (!canSubmit || !selected || selected.submitted_at || saving || !draftText.trim()) return;
    setSaving(true);
    setMessage("");
    try {
      const { error } = await supabase.rpc("submit_drilling_draft", {
        p_task_id: selected.task_id,
        p_text: draftText,
      });
      if (error) throw error;
      setSelectedId(null);
      setDraftText("");
      setRows(null);
      setMessage("sent");
      setRefresh(value => value + 1);
    } catch {
      setMessage("save");
    } finally {
      setSaving(false);
    }
  }

  async function markReviewed() {
    if (!canReview || !selected?.submitted_at || selected.reviewed_at || saving) return;
    const taskId = selected.task_id;
    setSaving(true);
    setMessage("");
    try {
      const { data, error } = await supabase.rpc("review_drilling_draft", { p_task_id: taskId });
      if (error || typeof data !== "string") throw error ?? new Error("Missing review time");
      setRows(current => current?.map(row =>
        row.task_id === taskId ? { ...row, reviewed_at: data } : row
      ) ?? null);
    } catch {
      setMessage("review-error");
    } finally {
      setSaving(false);
    }
  }

  async function deleteDraft() {
    if (!isAdmin || !selected || saving) return;
    if (!window.confirm(t(
      `حذف مسودة «${selected.task_name}» في ${branchName(selected.branch_id)} نهائيًا؟`,
      `Permanently delete the draft “${selected.task_name}” in the ${branchName(selected.branch_id)}?`,
    ))) return;

    setSaving(true);
    setMessage("");
    try {
      const { error } = await supabase.rpc("delete_drilling_draft", {
        p_task_id: selected.task_id,
        p_ready_at: selected.ready_at,
        p_submitted_at: selected.submitted_at,
        p_reviewed_at: selected.reviewed_at,
      });
      if (error) throw error;
      setRows(current => current?.filter(row => row.task_id !== selected.task_id) ?? null);
      setSelectedId(null);
      setMessage("deleted");
    } catch {
      setMessage("delete-error");
    } finally {
      setSaving(false);
    }
  }

  return (
    <main dir={ar ? "rtl" : "ltr"} className="mx-auto max-w-5xl space-y-5 p-6 print:max-w-none print:space-y-3 print:p-0">
      <header className="flex items-center gap-4">
        <div className="print:hidden"><BackButton href="/dashboard" /></div>
        <h1 className="text-2xl font-bold">{t("مسودات جسات التربة", "Soil drilling drafts")}</h1>
        {(selectedId === null || selected?.submitted_at || isAdmin || message === "load") && (
          <button type="button" className="ms-auto rounded border px-3 py-2 print:hidden"
            disabled={saving || (rows === null && message !== "load")} onClick={() => {
              setRows(null);
              setMessage("");
              setRefresh(value => value + 1);
            }}>
            {t("تحديث", "Refresh")}
          </button>
        )}
      </header>

      {message === "deleted" && <p role="status" className="print:hidden">{t("تم حذف المسودة.", "Draft deleted.")}</p>}
      {message === "delete-error" && <p role="alert" className="print:hidden">{t("تعذّر حذف المسودة. يرجى تحديث القائمة والتحقق من حالتها.", "Could not delete the draft. Refresh the list to check its status.")}</p>}
      {message === "sent" && <p role="status" className="print:hidden">{t("أُرسلت المسودة إلى المدير الفني في القريات.", "Draft sent to the Qurayyat technical manager.")}</p>}
      {message === "load" && <p role="alert" className="print:hidden">{t("تعذّر تحميل المسودات. يرجى تحديث الصفحة.", "Could not load drafts. Refresh the page.")}</p>}
      {message === "save" && <p role="alert" className="print:hidden">{t("تعذّر إرسال المسودة. النص ما زال في الصفحة ويمكن إعادة الحفظ.", "Could not send the draft. The text is still on this page and can be submitted again.")}</p>}
      {message === "review-error" && <p role="alert" className="print:hidden">{t("تعذّر تسجيل المراجعة. يرجى المحاولة مرة أخرى.", "Could not record the review. Try again.")}</p>}
      {rows === null && message !== "load" && <p role="status">{t("جارٍ تحميل المسودات…", "Loading drafts…")}</p>}
      {rows?.length === 0 && <p>{t("لا توجد مسودات متاحة.", "No drafts are available.")}</p>}

      {selected ? (
        <section className="space-y-4 rounded-xl border bg-white p-5 print:border-0 print:p-0 print:text-black">
          <button type="button" className="rounded border px-3 py-2 print:hidden" disabled={saving} onClick={() => {
            if (!selected.submitted_at && draftText.trim() && !window.confirm(
              t("سيُفقد النص غير المحفوظ. هل تريد المتابعة؟", "Unsaved text will be discarded. Continue?")
            )) return;
            setSelectedId(null);
            setDraftText("");
            setMessage("");
          }}>{t("رجوع إلى المسودات", "Back to drafts")}</button>
          <h2 className="font-semibold">{selected.project_name} · {selected.task_name}</h2>
          <p className="text-sm">{branchName(selected.branch_id)}</p>
          {selected.submitted_at ? (
            <>
              <p role="status" className={selected.reviewed_at ? "font-semibold text-green-800" : "font-medium"}>
                {draftStatus(selected)}
                {selected.reviewed_at && (
                  <time dateTime={selected.reviewed_at} className="ms-2">
                    {new Intl.DateTimeFormat(ar ? "ar-SA" : "en-GB", {
                      calendar: "gregory", timeZone: "Asia/Riyadh", dateStyle: "short", timeStyle: "short",
                    }).format(new Date(selected.reviewed_at))}
                  </time>
                )}
              </p>
              <div className="min-h-72 whitespace-pre-wrap break-words rounded-lg border p-4 print:min-h-0 print:border-0 print:p-0">{selected.draft_text}</div>
              <button type="button" onClick={() => window.print()} disabled={saving}
                className="me-2 rounded-lg border px-4 py-2 print:hidden">
                {t("طباعة المسودة", "Print draft")}
              </button>
              {canReview && !selected.reviewed_at && (
                <button type="button" onClick={() => void markReviewed()} disabled={saving}
                  className="rounded-lg bg-green-700 px-4 py-2 text-white disabled:opacity-50 print:hidden">
                  {saving ? t("جارٍ تسجيل المراجعة…", "Recording review…") : t("تمت المراجعة", "Mark as reviewed")}
                </button>
              )}
            </>
          ) : canSubmit ? (
            <>
              <textarea aria-label={t("نص المسودة", "Draft text")} value={draftText}
                onChange={event => setDraftText(event.target.value)} disabled={saving}
                maxLength={50000} className="min-h-72 w-full rounded-lg border bg-white p-4" />
              <button type="button" onClick={() => void submit()} disabled={saving || !draftText.trim()}
                className="rounded-lg bg-blue-700 px-4 py-2 text-white disabled:opacity-50">
                {saving ? t("جارٍ الحفظ…", "Saving…") : t("حفظ وإرسال للقريات", "Save and send to Qurayyat")}
              </button>
            </>
          ) : (
            <p>{draftStatus(selected)}</p>
          )}

          {isAdmin && (
            <button type="button" onClick={() => void deleteDraft()} disabled={saving}
              className="block rounded-lg border border-red-300 px-4 py-2 text-red-800 disabled:opacity-50 print:hidden">
              {saving ? t("جارٍ الحذف…", "Deleting…") : t("حذف المسودة", "Delete draft")}
            </button>
          )}
        </section>
      ) : (
        <ul className="space-y-3 print:hidden">
          {rows?.map(row => (
            <li key={row.task_id}>
              <button type="button" className="flex w-full flex-wrap items-center justify-between gap-3 rounded-xl border bg-white p-4 text-start"
                onClick={() => {
                  setSelectedId(row.task_id);
                  setDraftText("");
                  setMessage("");
                }}>
                <span>
                  <strong className="block">{row.task_name}</strong>
                  <span>{row.project_name} · {branchName(row.branch_id)}</span>
                </span>
                <span className={row.reviewed_at ? "font-semibold text-green-800" : undefined}>{draftStatus(row)}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </main>
  );
}

export default function DrillingDraftsPage() {
  return (
    <ProtectedRoute allowedRoles={["admin", "technical_manager"]}>
      <DrillingDrafts />
    </ProtectedRoute>
  );
}
