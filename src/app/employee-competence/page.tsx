"use client";

import { useEffect, useState } from "react";
import BackButton from "@/components/BackButton";
import ProtectedRoute from "@/components/ProtectedRoute";
import { getSavedUser } from "@/lib/auth";
import { supabase } from "@/lib/supabase";

const legacyCriteria = [
  ["1", "الأداء الوظيفي", "إنجاز العمل في الوقت المحدد"],
  ["2", "الأداء الوظيفي", "تقبّل التعليمات والتوجيهات والمهام من الرئيس المباشر"],
  ["3", "الأداء الوظيفي", "معرفة الأنظمة والتعليمات والإجراءات المتعلقة بالعمل"],
  ["4", "الأداء الوظيفي", "المحافظة على أوقات العمل"],
  ["5", "الأداء الوظيفي", "كفاءة إنجاز المهام الموكلة من المدير المباشر"],
  ["6", "المهارات", "استخدام أجهزة المختبر"],
  ["7", "المهارات", "القدرة على تحمّل ضغط العمل"],
  ["8", "المهارات", "تحمّل المسؤولية"],
  ["9", "المهارات", "التنظيم والترتيب"],
  ["10", "المهارات", "كفاءة التسليمات"],
  ["11", "العلاقات", "حسن التعامل مع الرؤساء والزملاء"],
  ["13", "العلاقات", "المساهمة في تحقيق أهداف الشركة"],
  ["14", "الانضباط", "الانضباط بالحضور اليومي وعدم الغياب إلا بعذر"],
  ["15", "الانضباط", "الامتثال لسياسات الشركة"],
  ["16", "الانضباط", "تقبّل تعليمات وتوجيهات الإدارة"],
] as const;

const details = [
  ["department", "القسم"], ["jobTitle", "المسمّى الوظيفي"], ["employmentDuration", "مدة التوظيف"],
  ["contractType", "نوع التعاقد"], ["date", "تاريخ التقييم"], ["assessor", "مسؤول التقييم"],
  ["signature", "اسم الموقّع كما يظهر على النموذج"],
] as const;

type Detail = (typeof details)[number][0];
type Criterion = { id: string; group: string; label: string; maximum: string };
type Template = { revision: number; criteria: Criterion[] };
const scorePattern = /^[0-9]{1,4}(?:\.[0-9]{1,2})?$/;
const formatScore = (score: number) => Math.round(score * 100) / 100;

type Row = { grade?: string; maximum?: string; evaluation?: string; notes?: string };
type Assessment = { details?: Partial<Record<Detail, string>>; rows?: Record<string, Row>; criteria?: Criterion[]; template_revision?: number };
type SavedAssessment = { id: string; created_at: string; assessment: Assessment; manager_name: string | null; manager_signature: string | null };
type Employee = { id: number; full_name: string | null; username: string };

function Competence() {
  const user = getSavedUser();
  const ownId = user ? String(user.id) : "";
  const isAdmin = user?.role === "admin";
  const [history, setHistory] = useState<SavedAssessment[]>([]);
  const [recordId, setRecordId] = useState("");
  const [selected, setSelected] = useState("");
  const employeeId = isAdmin ? selected : ownId;
  const [employees, setEmployees] = useState<Employee[]>([]);
  const [entry, setEntry] = useState<{ id: string; value: Assessment | null }>();
  const [listError, setListError] = useState(false);
  const [message, setMessage] = useState("");
  const [saving, setSaving] = useState(false);
  const [template, setTemplate] = useState<Template | null>(null);
  const [templateError, setTemplateError] = useState(false);
  const [draftCriteria, setDraftCriteria] = useState<Criterion[] | null>(null);
  const [templateMessage, setTemplateMessage] = useState("");
  const [savingTemplate, setSavingTemplate] = useState(false);

  useEffect(() => {
    if (!isAdmin) return;
    let active = true;
    void (async () => {
      try {
        const { data, error } = await supabase.from("employee_competence_template")
          .select("revision, criteria").single();
        if (error || !data) throw error;
        if (active) setTemplate(data as Template);
      } catch {
        if (active) setTemplateError(true);
      }
    })();
    return () => { active = false; };
  }, [isAdmin]);

  useEffect(() => {
    if (!isAdmin) return;
    let active = true;
    void (async () => {
      try {
        const { data, error } = await supabase.from("users").select("id,full_name,username").order("full_name");
        if (error) throw error;
        if (active) setEmployees(data ?? []);
      } catch {
        if (active) setListError(true);
      }
    })();
    return () => { active = false; };
  }, [isAdmin]);

  useEffect(() => {
    if (!employeeId) return;
    let active = true;
    void (async () => {
      try {
        const { data, error } = await supabase.from("employee_competence")
          .select("id, created_at, assessment, manager_name, manager_signature").eq("employee_id", employeeId)
          .order("created_at", { ascending: false }).order("id", { ascending: false });
        if (error) throw error;
        if (active) {
          const records = (data ?? []) as SavedAssessment[];
          setHistory(records);
          setRecordId(records[0]?.id ?? "");
          setEntry({ id: employeeId, value: null });
        }
      } catch {
        if (active) setMessage("تعذّر تحميل التقييم.");
      }
    })();
    return () => { active = false; };
  }, [employeeId]);

  const current = entry?.id === employeeId ? entry : undefined;
  const record = current ? history.find(({ id }) => id === recordId) : undefined;
  const assessment = record?.assessment ?? current?.value ?? {};
  const storedCriteria = assessment.criteria ?? legacyCriteria.map(([id, group, label]) => ({
    id, group, label, maximum: assessment.rows?.[id]?.maximum ?? "",
  }));
  const criteria = record ? storedCriteria : template?.criteria ?? [];
  const isLegacyRecord = Boolean(record && !assessment.criteria);
  const scoreColumns = isLegacyRecord
    ? (["grade", "maximum", "evaluation", "notes"] as const)
    : (["maximum", "grade", "notes"] as const);
  const canEdit = isAdmin && !record && Boolean(template);
  const total = criteria.reduce((sum, { id }) => sum + Number(assessment.rows?.[id]?.grade || 0), 0);
  const totalMaximum = record && !assessment.criteria
    ? 100
    : criteria.reduce((sum, { maximum }) => sum + Number(maximum), 0);
  const employee = isAdmin ? employees.find(({ id }) => String(id) === employeeId) : user;
  const cell = "border border-slate-200 p-2 text-start align-top";
  const input = "w-full min-w-0 rounded border p-2 disabled:opacity-60";

  function update(value: Assessment) {
    setEntry({ id: employeeId, value });
    setMessage("");
  }

  async function save() {
    if (!canEdit || !current || !template || saving || draftCriteria) return;
    if (!assessment.details?.date) {
      setMessage("يرجى تحديد تاريخ التقييم.");
      return;
    }
    const invalid = criteria.some(({ id, maximum }) => {
      const grade = assessment.rows?.[id]?.grade ?? "";
      return !scorePattern.test(grade) || Number(grade) > Number(maximum);
    });
    if (invalid) {
      setMessage("أدخلي الدرجة المستحقة لكل بند ضمن الحد الأقصى المبين.");
      return;
    }
    if (!user?.signature) {
      setMessage("يرجى إضافة توقيع مدير المختبر إلى حساب الأدمن أولًا.");
      return;
    }
    setSaving(true);
    setMessage("");
    try {
      const response = await fetch(user.signature);
      if (!response.ok) throw new Error("تعذّر تحميل صورة توقيع مدير المختبر.");
      const blob = await response.blob();
      if (!/^image\/(png|jpeg|webp)$/.test(blob.type) || blob.size > 1499900) {
        throw new Error("يرجى استخدام صورة توقيع PNG أو JPEG أو WebP أصغر من 1.49 MB.");
      }
      const signature = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result));
        reader.onerror = () => reject(new Error("تعذّرت قراءة صورة التوقيع."));
        reader.readAsDataURL(blob);
      });
      const { data, error } = await supabase.rpc("sign_employee_competence", {
        p_employee: employeeId,
        p_assessment: { ...assessment, template_revision: template.revision },
        p_signature: signature,
      });
      if (error) throw error;
      const saved = (Array.isArray(data) ? data[0] : data) as SavedAssessment | undefined;
      if (!saved?.id) throw new Error("تعذّر تأكيد الحفظ. حدّثي الصفحة وراجعي السجل.");
      setHistory((previous) => [saved, ...previous]);
      setRecordId(saved.id);
      setEntry({ id: employeeId, value: null });
      setMessage("تم حفظ تقييم مستقل في سجل الموظف.");
    } catch (error) {
      setMessage(error && typeof error === "object" && "message" in error ? String(error.message) : "تعذّر حفظ التقييم وتوقيعه.");
    } finally {
      setSaving(false);
    }
  }

  async function deleteAssessment() {
    if (!isAdmin || !record || saving) return;
    const employeeName = employee?.full_name || employee?.username || "الموظف المحدد";
    const date = record.assessment.details?.date || "بدون تاريخ تقييم";
    if (!window.confirm(`هل تريدين حذف تقييم ${employeeName} (${date}) نهائيًا؟`)) return;

    setSaving(true);
    setMessage("");
    try {
      const { data, error } = await supabase.rpc("admin_delete_employee_competence", {
        p_assessment_id: record.id,
        p_employee_id: employeeId,
      });
      if (error) throw error;
      if (data !== true) {
        setMessage("التقييم لم يعد موجودًا في سجل هذا الموظف. حدّثي الصفحة.");
        return;
      }
      const remaining = history.filter(({ id }) => id !== record.id);
      setHistory(remaining);
      setRecordId(remaining[0]?.id ?? "");
      setMessage("تم حذف التقييم من سجل الموظف.");
    } catch {
      setMessage("تعذّر حذف التقييم. حدّثي الصفحة للتحقق من السجل قبل إعادة المحاولة.");
    } finally {
      setSaving(false);
    }
  }

  function moveCriterion(index: number, direction: -1 | 1) {
    if (!draftCriteria) return;
    const next = [...draftCriteria];
    const destination = index + direction;
    if (destination < 0 || destination >= next.length) return;
    [next[index], next[destination]] = [next[destination], next[index]];
    setDraftCriteria(next);
  }

  async function saveTemplate() {
    if (!template || !draftCriteria || savingTemplate) return;
    setTemplateMessage("");
    setSavingTemplate(true);
    try {
      const { data, error } = await supabase.rpc("update_employee_competence_template", {
        p_revision: template.revision,
        p_criteria: draftCriteria,
      });
      if (error) throw error;
      if (!data) throw new Error("تعذّر تأكيد حفظ الإعدادات.");
      setTemplate(data as Template);
      setDraftCriteria(null);
      setEntry(previous => previous?.value
        ? { ...previous, value: { details: previous.value.details } }
        : previous);
      setTemplateMessage("تم حفظ الإعدادات للتقييمات الجديدة.");
    } catch (error) {
      setTemplateMessage(error && typeof error === "object" && "message" in error
        ? String(error.message)
        : "تعذّر حفظ إعدادات التقييم.");
    } finally {
      setSavingTemplate(false);
    }
  }

  return (
    <main dir="rtl" className="mx-auto w-full max-w-6xl space-y-5 p-5">
      <div className="print:hidden"><BackButton href={user?.role === "technician" ? "/technician" : "/dashboard"} /></div>
      <header>
        <p className="text-sm text-slate-600">QF 602/09 · 1/1</p>
        <h1 className="text-2xl font-bold text-blue-900">نموذج كفاءة موظف</h1>
      </header>
      {isAdmin && templateError && <p role="alert">تعذّر تحميل إعدادات النموذج. يرجى تحديث الصفحة.</p>}
      {isAdmin && !templateError && !template && <p>جارٍ تحميل إعدادات النموذج…</p>}
      {isAdmin && template && !draftCriteria && <button type="button" disabled={saving}
        className="rounded-lg border bg-white px-4 py-2 print:hidden"
        onClick={() => {
          setTemplateMessage("");
          setDraftCriteria(template.criteria);
        }}>تعديل بنود ودرجات التقييم</button>}
      {isAdmin && draftCriteria && <form
        className="space-y-4 rounded-xl border bg-white p-4 print:hidden"
        onSubmit={event => { event.preventDefault(); void saveTemplate(); }}>
        <h2 className="text-lg font-bold">إعدادات نموذج التقييم</h2>
        {current?.value?.rows && <p>حفظ الإعدادات يمسح درجات وملاحظات البنود في التقييم الجاري غير المحفوظ.</p>}
        <fieldset disabled={savingTemplate} className="space-y-4">
          {draftCriteria.map((criterion, index) => <div key={index} className="grid items-end gap-2 rounded-lg border p-3 sm:grid-cols-[6rem_1fr_2fr_8rem_auto]">
            {([
              ["id", "رقم البند", 4],
              ["group", "المحور", 80],
              ["label", "البند", 200],
              ["maximum", "الدرجة القصوى", 7],
            ] as const).map(([key, label, maxLength]) => <label key={key} className="grid gap-1">
              {label}
              <input className={input} required maxLength={maxLength}
                inputMode={key === "maximum" ? "decimal" : key === "id" ? "numeric" : undefined}
                value={criterion[key]} onChange={event => {
                  const value = event.target.value;
                  setDraftCriteria(draftCriteria.map((row, rowIndex) =>
                    rowIndex === index ? { ...row, [key]: value } : row));
                }} />
            </label>)}
            <div className="flex flex-wrap gap-1">
              <button type="button" className="rounded border px-2 py-2" disabled={index === 0}
                onClick={() => moveCriterion(index, -1)}>لأعلى</button>
              <button type="button" className="rounded border px-2 py-2" disabled={index === draftCriteria.length - 1}
                onClick={() => moveCriterion(index, 1)}>لأسفل</button>
              <button type="button" className="rounded border px-2 py-2 text-red-700"
                disabled={draftCriteria.length === 1}
                onClick={() => setDraftCriteria(draftCriteria.filter((_, rowIndex) => rowIndex !== index))}>
                حذف
              </button>
            </div>
          </div>)}
          <p className="font-semibold">المجموع الأقصى: {formatScore(draftCriteria.reduce(
            (sum, row) => sum + (Number.isFinite(Number(row.maximum)) ? Number(row.maximum) : 0), 0
          ))}</p>
          <div className="flex flex-wrap gap-2">
            <button type="button" className="rounded border px-3 py-2" disabled={draftCriteria.length >= 40}
              onClick={() => {
                let next = 1;
                while (draftCriteria.some(row => row.id === String(next))) next++;
                setDraftCriteria([...draftCriteria, { id: String(next), group: "", label: "", maximum: "" }]);
              }}>إضافة بند</button>
            <button className="rounded bg-blue-700 px-4 py-2 text-white">حفظ الإعدادات</button>
            <button type="button" className="rounded border px-3 py-2"
              onClick={() => { setDraftCriteria(null); setTemplateMessage(""); }}>إلغاء</button>
          </div>
        </fieldset>
      </form>}
      {templateMessage && <p role="status" className="print:hidden">{templateMessage}</p>}
      {isAdmin && <label className="grid max-w-md gap-2 print:hidden">
        الموظف
        <select className={input} value={selected} disabled={saving} onChange={(event) => {
          setSelected(event.target.value);
          setEntry(undefined);
          setHistory([]);
          setRecordId("");
          setMessage("");
        }}>
          <option value="">اختيار الموظف</option>
          {employees.map(({ id, full_name, username }) => <option key={id} value={id}>{full_name || username}</option>)}
        </select>
      </label>}
      {listError && <p role="alert">تعذّر تحميل قائمة الموظفين.</p>}
      {employeeId && !current && !message && <p>جارٍ تحميل التقييم…</p>}
      {current && history.length > 0 && <div className="flex flex-wrap items-end gap-3 print:hidden">
        <label className="grid gap-1">
          سجل التقييمات
          <select className={input} value={recordId} disabled={saving} onChange={(event) => {
            setRecordId(event.target.value);
            setMessage("");
          }}>
            {isAdmin && <option value="">تقييم جديد</option>}
            {history.map((item) => <option key={item.id} value={item.id}>
              {item.assessment.details?.date || "بدون تاريخ تقييم"} · حُفظ {new Date(item.created_at).toLocaleString("ar-SA", { calendar: "gregory", timeZone: "Asia/Riyadh" })}
            </option>)}
          </select>
        </label>
        {record && <button type="button" className="rounded-lg border bg-white px-4 py-2"
          onClick={() => window.print()}>طباعة / حفظ PDF</button>}
        {isAdmin && record && <button type="button" disabled={saving}
          className="rounded-lg border border-red-300 bg-white px-4 py-2 text-red-700 disabled:opacity-60"
          onClick={() => void deleteAssessment()}>{saving ? "جارٍ الحذف…" : "حذف التقييم"}</button>}
      </div>}
      {!isAdmin && current && !record && <p>لا يوجد تقييم كفاءة محفوظ لك بعد.</p>}
      {current && (record || (canEdit && !draftCriteria)) && <form className="space-y-5 rounded-xl border bg-white p-4" onSubmit={(event) => {
        event.preventDefault();
        void save();
      }}>
        <p className="font-semibold">{employee?.full_name || employee?.username}</p>
        <p>شركة رمز الإمارات لفحص التربة والخرسانة</p>
        <div className="grid gap-3 sm:grid-cols-3">
          {details.filter(([key]) => key !== "signature" || Boolean(record?.assessment.details?.signature)).map(([key, label]) => <label key={key} className="grid gap-1">
            {label}
            {canEdit ? <input className={input} type={key === "date" ? "date" : "text"} maxLength={120}
              disabled={saving} value={assessment.details?.[key] ?? ""} onChange={(event) =>
                update({ ...assessment, details: { ...assessment.details, [key]: event.target.value } })} />
              : <span>{assessment.details?.[key] || "—"}</span>}
          </label>)}
        </div>
        <div className="overflow-x-auto print:overflow-visible">
          <table className="w-full min-w-[760px] border-collapse text-sm print:min-w-0">
            <thead className="bg-slate-100"><tr>
              <th scope="col" className={cell}>م</th>
              <th scope="col" className={cell}>المحور</th>
              <th scope="col" className={cell}>العنوان</th>
              {scoreColumns.map(key => <th key={key} scope="col" className={cell}>
                {key === "grade" ? (isLegacyRecord ? "الدرجة المستحقة" : "التقييم")
                  : { maximum: "الدرجة القصوى", evaluation: "التقييم", notes: "ملاحظات" }[key]}
              </th>)}
            </tr></thead>
            <tbody>
              {criteria.map(({ id, group, label, maximum }) => <tr key={id} className="print:break-inside-avoid">
                <td className={cell}>{id}</td><td className={cell}>{group}</td>
                <th scope="row" className={`${cell} font-medium`}>{label}</th>
                {scoreColumns.map((key) => <td key={key} className={cell}>
                  {key === "maximum" ? (maximum || "—")
                    : canEdit ? <input aria-label={`${{ grade: "الدرجة المستحقة", maximum: "الدرجة القصوى", evaluation: "تقييم", notes: "ملاحظات" }[key]} البند ${id}`}
                    className={input} type={key === "grade" ? "number" : "text"}
                    min={0} max={key === "grade" ? Number(maximum) : undefined} step="0.01" maxLength={key === "notes" ? 320 : 100}
                    disabled={saving} value={assessment.rows?.[id]?.[key] ?? ""} onChange={(event) =>
                      update({ ...assessment, rows: { ...assessment.rows, [id]: { ...assessment.rows?.[id], [key]: event.target.value } } })} />
                    : (assessment.rows?.[id]?.[key] || "—")}
                </td>)}
              </tr>)}
            </tbody>
          </table>
        </div>
        <p className="font-bold">المجموع: {formatScore(total)} من {formatScore(totalMaximum)}</p>
        {record?.manager_signature && <section className="break-inside-avoid rounded-lg border p-4">
          <h2 className="font-bold">توقيع مدير المختبر</h2>
          <p>{record.manager_name}</p>
          <img className="my-2 max-h-20 max-w-48 object-contain" src={record.manager_signature} alt="توقيع مدير المختبر" />
          <time dateTime={record.created_at}>{new Date(record.created_at).toLocaleString("ar-SA", { calendar: "gregory", timeZone: "Asia/Riyadh" })}</time>
        </section>}
        {canEdit && <button disabled={saving} className="rounded-lg bg-blue-700 px-4 py-2 text-white disabled:opacity-60">اعتماد وتوقيع تقييم الكفاءة</button>}
      </form>}
      {message && <p role="status" className="print:hidden">{message}</p>}
    </main>
  );
}

export default function EmployeeCompetencePage() {
  return <ProtectedRoute><Competence /></ProtectedRoute>;
}
