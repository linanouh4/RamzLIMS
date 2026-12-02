"use client";

import { useEffect, useRef, useState, type PointerEvent } from "react";
import { useParams } from "next/navigation";
import { supabase } from "@/lib/supabase";
import { OfferPaper, type SavedOffer } from "../../OfferPaper";
import styles from "../../offer.module.css";

export default function CandidateOfferPage() {
  const { token } = useParams<{ token: string }>();
  const [offer, setOffer] = useState<SavedOffer | null>(null);
  const [loaded, setLoaded] = useState(false);
  const [name, setName] = useState("");
  const [consent, setConsent] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(false);
  const canvas = useRef<HTMLCanvasElement>(null);
  const drawing = useRef(false);
  const [hasInk, setHasInk] = useState(false);

  function point(event: PointerEvent<HTMLCanvasElement>) {
    const target = event.currentTarget;
    const rect = target.getBoundingClientRect();
    return [(event.clientX - rect.left) * target.width / rect.width,
      (event.clientY - rect.top) * target.height / rect.height] as const;
  }

  useEffect(() => {
    let active = true;
    void (async () => {
      try {
        const result = await supabase.rpc("read_job_offer", { p_token: token });
        if (active) {
          const row = Array.isArray(result.data) ? result.data[0] : result.data;
          setOffer(!result.error && row?.id ? row as SavedOffer : null);
        }
      } finally {
        if (active) setLoaded(true);
      }
    })();
    return () => { active = false; };
  }, [token]);

  const arabic = offer?.language !== "en";
  if (!loaded) return <p className="p-6">جارٍ تحميل العرض · Loading offer</p>;
  if (!offer) return <p className="p-6">العرض غير متاح · Offer unavailable</p>;

  async function sign() {
    if (busy || !consent || !hasInk || !canvas.current || name.trim().length < 2) return;
    setBusy(true);
    setError(false);
    try {
      const result = await supabase.rpc("sign_job_offer", { p_token: token, p_name: name, p_image: canvas.current.toDataURL("image/png") });
      if (result.error) throw result.error;
      const row = Array.isArray(result.data) ? result.data[0] : result.data;
      if (!row?.id) throw new Error();
      setOffer(row as SavedOffer);
    } catch {
      setError(true);
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className={styles.publicPage} dir={arabic ? "rtl" : "ltr"}>
      <OfferPaper offerLanguage={offer.language} values={offer.terms} offer={offer} />
      <section className={`${styles.controls} mx-auto mt-4 max-w-xl rounded-xl border bg-white p-5`}>
        {offer.candidate_signed_at ? <>
          <p role="status">{arabic ? "تم توقيع العرض من الطرفين." : "Both parties have signed this offer."}</p>
          <button type="button" className="mt-3 rounded-lg border px-4 py-2" onClick={() => window.print()}>
            {arabic ? "طباعة / حفظ PDF" : "Print / Save PDF"}
          </button>
        </> : <form className="grid gap-3" onSubmit={(event) => { event.preventDefault(); void sign(); }}>
          <label>
            {arabic ? "الاسم الكامل للتوقيع" : "Full name for signature"}
            <input required minLength={2} maxLength={120} className="block w-full rounded border p-2"
              value={name} onChange={(event) => setName(event.target.value)} />
          </label>
            <p>{arabic ? "ارسم توقيعك هنا" : "Draw your signature here"}</p>
          <canvas ref={canvas} width={480} height={150} className="h-auto w-full touch-none rounded border"
            aria-label={arabic ? "لوحة التوقيع" : "Signature pad"}
            onPointerDown={(event) => {
              const context = event.currentTarget.getContext("2d");
              if (!context || drawing.current) return;
              drawing.current = true;
              event.currentTarget.setPointerCapture(event.pointerId);
              context.beginPath();
              context.moveTo(...point(event));
              context.lineWidth = 2;
              context.lineCap = "round";
            }}
            onPointerMove={(event) => {
              if (!drawing.current || !event.currentTarget.hasPointerCapture(event.pointerId)) return;
              const context = event.currentTarget.getContext("2d");
              context?.lineTo(...point(event));
              context?.stroke();
              setHasInk(true);
            }}
            onLostPointerCapture={() => { drawing.current = false; }}
          />
          <button type="button" className="justify-self-start rounded border px-3 py-1" onClick={() => {
            const target = canvas.current;
            if (target) target.getContext("2d")?.clearRect(0, 0, target.width, target.height);
            setHasInk(false);
          }}>{arabic ? "مسح التوقيع" : "Clear signature"}</button>
          <label className="flex items-start gap-2">
            <input type="checkbox" checked={consent} onChange={(event) => setConsent(event.target.checked)} />
            {arabic ? "راجعت هذا العرض وأوافق على بنوده وأوقّع عليه." : "I have reviewed this offer, accept its terms and sign it."}
          </label>
          {error && <p role="alert">{arabic ? "تعذّر حفظ التوقيع. يرجى تحديث الصفحة والتحقق من حالة العرض." : "Could not save your signature. Refresh to check the offer status."}</p>}
          <button disabled={busy || !consent || !hasInk || name.trim().length < 2} className="rounded-lg bg-blue-700 p-2 text-white disabled:opacity-50">
            {arabic ? "أوافق وأوقّع" : "Accept and sign"}
          </button>
        </form>}
      </section>
    </main>
  );
}
