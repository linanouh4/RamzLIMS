"use client";

import { useEffect, useState } from "react";
import BackButton from "@/components/BackButton";
import { useLanguage } from "@/components/LanguageProvider";
import ProtectedRoute from "@/components/ProtectedRoute";
import { getSavedUser } from "@/lib/auth";
import { supabase } from "@/lib/supabase";

function MyDuties() {
  const { language } = useLanguage();
  const ar = language === "ar";
  const user = getSavedUser();
  const id = user?.id;
  const [duties, setDuties] = useState<string>();
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let active = true;
    if (id == null) return;
    setDuties(undefined);
    setFailed(false);
    void (async () => {
      try {
        const { data, error } = await supabase.from("employee_duties")
          .select("duties").eq("employee_id", id).maybeSingle();
        if (error) throw error;
        if (active) setDuties(data?.duties ?? "");
      } catch {
        if (active) setFailed(true);
      }
    })();
    return () => { active = false; };
  }, [id]);

  return (
    <main dir={ar ? "rtl" : "ltr"} className="mx-auto w-full max-w-4xl space-y-5 p-6">
      <BackButton href={user?.role === "technician" ? "/technician" : "/dashboard"} />
      <h1 className="text-2xl font-bold text-blue-900">{ar ? "مهامي الوظيفية" : "My job duties"}</h1>
      <section className="rounded-xl border bg-white p-5">
        {failed || id == null ? <p role="alert">{ar ? "تعذّر تحميل المهام الوظيفية." : "Could not load your job duties."}</p>
          : duties === undefined ? <p>{ar ? "جارٍ التحميل…" : "Loading…"}</p>
          : (duties ? <p className="whitespace-pre-wrap break-words" dir="auto">{duties}</p>
            : <p>{ar ? "لا توجد مهام وظيفية مسجّلة لك بعد." : "No job duties have been recorded for you yet."}</p>)}
      </section>
    </main>
  );
}

export default function MyDutiesPage() {
  return <ProtectedRoute><MyDuties /></ProtectedRoute>;
}
