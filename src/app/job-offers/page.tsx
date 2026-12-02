"use client";

import { useEffect, useState } from "react";
import BackButton from "@/components/BackButton";
import { useLanguage } from "@/components/LanguageProvider";
import ProtectedRoute from "@/components/ProtectedRoute";
import styles from "./offer.module.css";

import { getSavedUser } from "@/lib/auth";
import { supabase } from "@/lib/supabase";
import { fields, OfferPaper, type Draft, type OfferLanguage, type SavedOffer } from "./OfferPaper";

function OfferForm() {
  const { language } = useLanguage();
  const [selected, setSelected] = useState<OfferLanguage | null>(null);
  const [drafts, setDrafts] = useState<Record<OfferLanguage, Draft>>({ ar: {}, en: {} });
  const offerLanguage = selected ?? (language === "ar" ? "ar" : "en");
  const arabic = offerLanguage === "ar";
  const values = drafts[offerLanguage];
  const direction = arabic ? "rtl" : "ltr";
  const [saved, setSaved] = useState<SavedOffer[]>([]);
  const [active, setActive] = useState<SavedOffer>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function loadOffers() {
    const { data, error } = await supabase.rpc("list_job_offers");
    if (error) setError(error.message);
    else {
      const rows = (data ?? []) as SavedOffer[];
      setSaved(rows);
      setActive((current) => rows.find((offer) => offer.id === current?.id) ?? current);
    }
  }

  useEffect(() => { void loadOffers(); }, []);

  async function issue() {
    if (busy || !values.candidate?.trim() || !values.jobTitle?.trim()) return;
    setBusy(true);
    setError("");
    try {
      const url = getSavedUser()?.signature;
      if (!url) throw new Error(arabic ? "أضف توقيع ممثّل الشركة من صفحة الموظفين." : "Add the company representative signature in Employees.");
      const response = await fetch(url);
      if (!response.ok) throw new Error(arabic ? "تعذّر تحميل توقيع الشركة." : "Could not load the company signature.");
      const blob = await response.blob();
      const image = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result));
        reader.onerror = () => reject(new Error("Could not read the signature image."));
        reader.readAsDataURL(blob);
      });
      const { data, error } = await supabase.rpc("issue_job_offer", {
        p_language: offerLanguage, p_terms: values, p_signature: image,
      });
      if (error) throw error;
      const row = Array.isArray(data) ? data[0] : data;
      if (!row?.id) throw new Error("Offer was not returned.");
      setActive(row as SavedOffer);
      await loadOffers();
    } catch (error) {
      setError((error as {message: string}).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className={styles.page} dir={direction}>
      <section className={styles.controls}>
        <div className="mb-5 flex flex-wrap items-center gap-3">
          <BackButton href="/dashboard" />
          <fieldset aria-label={arabic ? "لغة العرض" : "Offer language"} className="inline-flex flex-wrap gap-2">
            {(["ar", "en"] as const).map((option) => (
              <button
                type="button"
                key={option}
                lang={option}
                aria-pressed={offerLanguage === option}
                className={styles.language}
                onClick={() => setSelected(option)}
              >
                {option === "ar" ? "النموذج العربي" : "English form"}
              </button>
            ))}
          </fieldset>
        </div>
        {error && <p role="alert" className="mb-3 text-red-700">{error}</p>}
        <button type="button" className="mb-3 rounded-lg border px-3 py-1" onClick={() => void loadOffers()}>
          {arabic ? "تحديث حالة العروض" : "Refresh offer status"}
        </button>
        {saved.length > 0 && <label className="mb-4 block">
          {arabic ? "العروض المحفوظة" : "Saved offers"}
          <select className="block w-full rounded-lg border p-2" value={active?.id ?? ""} onChange={(event) =>
            setActive(saved.find((offer) => offer.id === event.target.value))}>
            <option value="">{arabic ? "عرض جديد" : "New offer"}</option>
            {saved.map((offer) => <option key={offer.id} value={offer.id}>
              {offer.terms.candidate} · {offer.company_signed_at.slice(0,10)} · {offer.candidate_signed_at
                ? (arabic ? "موقّع من الطرفين" : "Signed by both") : (arabic ? "بانتظار المرشّح" : "Awaiting candidate")}
            </option>)}
          </select>
        </label>}
        {active && <div className="mb-4 space-y-2 rounded-lg border bg-white p-3">
          <label className="block">{arabic ? "رابط المرشّح الخاص" : "Private candidate link"}
            <input className="block w-full rounded border p-2" dir="ltr" readOnly
              value={`${window.location.origin}/job-offers/accept/${active.token}`}
              onFocus={(event) => event.target.select()} />
          </label>
          <button type="button" className="rounded-lg bg-blue-700 px-4 py-2 text-white"
            onClick={() => window.print()}>{arabic ? "طباعة / حفظ PDF" : "Print / Save PDF"}</button>
        </div>}
        {!active && <form
          className="grid gap-4 rounded-xl border bg-white p-5 sm:grid-cols-2"
          onSubmit={(event) => {
            event.preventDefault();
            window.print();
          }}
        >
          {fields.map((field) => {
            const value = values[field.key] ?? "";
            const className = "w-full rounded-lg border p-2";
            const updateValue = (next: string) => {
              setDrafts((current) => ({
                ...current,
                [offerLanguage]: { ...current[offerLanguage], [field.key]: next },
              }));
            };
            return (
              <label key={field.key} className={`grid content-start gap-1 text-sm font-medium ${"multiline" in field ? "sm:col-span-2" : ""}`}>
                {field[offerLanguage]}
                {"multiline" in field ? (
                  <textarea dir="auto" className={className} rows={3} maxLength={field.max} value={value}
                    onChange={(event) => updateValue(event.target.value)} />
                ) : (
                  <input dir="auto" className={className}
                    type={"type" in field ? field.type : "text"}
                    maxLength={"max" in field ? field.max : undefined} value={value}
                    onChange={(event) => updateValue(event.target.value)} />
                )}
              </label>
            );
          })}
          <div className="flex flex-wrap gap-3 sm:col-span-2">
            <button type="button" disabled={busy || !values.candidate?.trim() || !values.jobTitle?.trim()}
              className="rounded-lg bg-blue-700 px-4 py-2 text-white disabled:opacity-50" onClick={() => void issue()}>
              {arabic ? "اعتماد وتوقيع باسم الشركة" : "Approve and sign for company"}
            </button>
            <button type="submit" className="rounded-lg border px-4 py-2">
              {arabic ? "طباعة / حفظ PDF" : "Print / Save PDF"}
            </button>
            <button type="button" className="rounded-lg border px-4 py-2"
              onClick={() => setDrafts((current) => ({ ...current, [offerLanguage]: {} }))}>
              {arabic ? "تفريغ النموذج" : "Clear form"}
            </button>
          </div>
        </form>}
      </section>

      <OfferPaper offerLanguage={active?.language ?? offerLanguage} values={active?.terms ?? values} offer={active} />
    </main>
  );
}

export default function JobOffersPage() {
  return <ProtectedRoute adminOnly><OfferForm /></ProtectedRoute>;
}
