"use client";

import { useState, type FormEvent } from "react";
import { useLanguage } from "@/components/LanguageProvider";
import { supabase } from "@/lib/supabase";

export default function RenameKhobarClientButton({ clientId, clientName, onSaved }: {
  clientId: number;
  clientName: string;
  onSaved: () => void | Promise<void>;
}) {
  const { language } = useLanguage();
  const tr = (ar: string, en: string) => language === "ar" ? ar : en;
  const [open, setOpen] = useState(false);
  const [name, setName] = useState("");
  const [expectedName, setExpectedName] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (saving) return;
    const trimmed = name.trim();
    if (!trimmed || trimmed.length > 300) {
      setError(tr("أدخل اسم العميل الصحيح.", "Enter a valid client name."));
      return;
    }
    setSaving(true);
    setError("");
    try {
      const { data, error } = await supabase.rpc("saleh_rename_khobar_client", {
        p_client_id: clientId, p_expected_name: expectedName, p_new_name: trimmed,
      });
      if (error) throw error;
      if (data !== true) {
        setError(tr("تغيّر السجل. أعد فتح صفحة العملاء قبل المحاولة.", "The record changed. Reload before trying again."));
        return;
      }
      setOpen(false);
      await onSaved();
    } catch (failure) {
      const message = failure && typeof failure === "object" && "message" in failure
        ? String(failure.message) : tr("تعذّر تعديل الاسم.", "Could not rename client.");
      setError(message);
    } finally {
      setSaving(false);
    }
  }

  return <>
    <button type="button" className="rounded-lg bg-yellow-500 px-3 py-2 text-white hover:bg-yellow-600"
      onClick={() => { setExpectedName(clientName); setName(clientName); setError(""); setOpen(true); }}>
      {tr("تعديل الاسم", "Edit name")}
    </button>
    {open && <div dir={language === "ar" ? "rtl" : "ltr"}
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4">
      <form role="dialog" aria-modal="true" aria-label={tr("تعديل اسم العميل", "Edit client name")}
        className="w-full max-w-lg space-y-4 rounded-xl bg-white p-5 text-black shadow-xl" onSubmit={submit}>
        <h2 className="text-lg font-bold">{tr("تعديل اسم عميل الخبر", "Edit Al Khobar client name")}</h2>
        <label className="block">
          {tr("اسم العميل", "Client name")}
          <input autoFocus required maxLength={300} value={name} disabled={saving}
            onChange={event => setName(event.target.value)} className="mt-2 w-full rounded-lg border p-3" />
        </label>
        {error && <p role="alert" className="text-sm text-red-700">{error}</p>}
        <div className="flex justify-end gap-2">
          <button type="button" disabled={saving} onClick={() => setOpen(false)} className="rounded border px-4 py-2">{tr("إلغاء", "Cancel")}</button>
          <button type="submit" disabled={saving || !name.trim()} className="rounded bg-blue-700 px-4 py-2 text-white disabled:opacity-50">
            {saving ? tr("جارٍ الحفظ...", "Saving...") : tr("حفظ الاسم", "Save name")}
          </button>
        </div>
      </form>
    </div>}
  </>;
}
