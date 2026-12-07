"use client";

import { Suspense, useEffect, useState } from "react";
import { useSearchParams } from "next/navigation";
import BackButton from "@/components/BackButton";
import { useLanguage } from "@/components/LanguageProvider";
import ProtectedRoute from "@/components/ProtectedRoute";
import { supabase } from "@/lib/supabase";

type Employee = { id: number; username: string; full_name: string | null };

function ManageDuties() {
  const { language } = useLanguage();
  const ar = language === "ar";
  const initialId = useSearchParams().get("employee") ?? "";
  const [employees, setEmployees] = useState<Employee[]>([]);
  const [selected, setSelected] = useState(initialId);
  const [entry, setEntry] = useState<{ id: string; text: string; saved: boolean }>();
  const [saving, setSaving] = useState(false);
  const [status, setStatus] = useState<"error" | "saved" | "deleted">();

  useEffect(() => {
    let active = true;
    void (async () => {
      const { data, error } = await supabase.from("users")
        .select("id,username,full_name").order("full_name");
      if (active) {
        if (error) setStatus("error");
        else setEmployees(data ?? []);
      }
    })();
    return () => { active = false; };
  }, []);

  useEffect(() => {
    if (!selected) return;
    let active = true;
    void (async () => {
      const { data, error } = await supabase.from("employee_duties")
        .select("duties").eq("employee_id", selected).maybeSingle();
      if (active) {
        if (error) setStatus("error");
        else setEntry({ id: selected, text: data?.duties ?? "", saved: Boolean(data) });
      }
    })();
    return () => { active = false; };
  }, [selected]);

  const current = entry?.id === selected ? entry : undefined;

  async function save() {
    if (!current || saving) return;
    setSaving(true);
    setStatus(undefined);
    try {
      const { error } = await supabase.from("employee_duties")
        .upsert({ employee_id: current.id, duties: current.text.trim() });
      if (!error) setEntry({ ...current, saved: true });
      setStatus(error ? "error" : "saved");
    } catch {
      setStatus("error");
    } finally {
      setSaving(false);
    }
  }

  async function remove() {
    if (!current?.saved || saving || !window.confirm(ar ? "هل تريد حذف المهام المسجّلة لهذا الموظف؟" : "Delete this employee's saved duties?")) return;
    setSaving(true);
    setStatus(undefined);
    try {
      const { error } = await supabase.from("employee_duties").delete()
        .eq("employee_id", current.id).select("employee_id").single();
      if (error) throw error;
      setEntry({ id: current.id, text: "", saved: false });
      setStatus("deleted");
    } catch {
      setStatus("error");
    } finally {
      setSaving(false);
    }
  }

  return (
    <main dir={ar ? "rtl" : "ltr"} className="mx-auto w-full max-w-4xl space-y-5 p-6">
      <BackButton href="/employees" replace />
      <h1 className="text-2xl font-bold text-blue-900">{ar ? "المهام الوظيفية للموظفين" : "Employee job duties"}</h1>
      <form className="grid gap-4 rounded-xl border bg-white p-5" onSubmit={(event) => { event.preventDefault(); void save(); }}>
        <label className="grid gap-2">
          {ar ? "الموظف" : "Employee"}
          <select className="rounded-lg border p-2" disabled={saving} value={selected} onChange={(event) => {
            setEntry(undefined);
            setStatus(undefined);
            setSelected(event.target.value);
          }}>
            <option value="">{ar ? "اختيار الموظف" : "Select an employee"}</option>
            {employees.map((employee) => <option key={employee.id} value={String(employee.id)}>
              {employee.full_name || employee.username}
            </option>)}
          </select>
        </label>
        {current && <>
          <label className="grid gap-2">
            {ar ? "المهام الوظيفية" : "Job duties"}
            <textarea rows={9} maxLength={6000} dir="auto" className="rounded-lg border p-3"
              disabled={saving} value={current.text} onChange={(event) => {
                setEntry({ ...current, text: event.target.value });
                setStatus(undefined);
              }} />
          </label>
          <button disabled={saving} className="justify-self-start rounded-lg bg-blue-700 px-4 py-2 text-white disabled:opacity-60">
            {ar ? "حفظ المهام" : "Save duties"}
          </button>
          {current.saved && <button type="button" disabled={saving} onClick={() => void remove()}
            className="justify-self-start rounded-lg border border-red-200 px-4 py-2 text-red-700 disabled:opacity-60">
            {ar ? "حذف المهام الوظيفية" : "Delete saved duties"}
          </button>}
        </>}
        {status === "error" && <p role="alert">{ar ? "تعذّر تحميل البيانات أو حفظها. يرجى تحديث الصفحة والمحاولة مرة أخرى." : "Could not load or save the data. Refresh and try again."}</p>}
        {status === "deleted" && <p role="status">{ar ? "تم حذف المهام الوظيفية." : "Job duties deleted."}</p>}
        {status === "saved" && <p role="status">{ar ? "تم حفظ المهام الوظيفية." : "Job duties saved."}</p>}
      </form>
    </main>
  );
}

export default function EmployeeDutiesPage() {
  return <ProtectedRoute adminOnly><Suspense fallback={null}><ManageDuties /></Suspense></ProtectedRoute>;
}
