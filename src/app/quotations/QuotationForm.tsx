"use client";
import BackButton from "@/components/BackButton";
import { useUiText } from "@/lib/uiText";
import { QuotationHeader } from "./QuotationPaper";
import { quotationLineAmount, quotationAmounts, defaultCustomerResponsibilities, defaultQuotationConditions, type VatMode } from "./quotationPricing";

import { useEffect, useRef, useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";

import { canEditQuotationOwnBranch, editableBranch, hasSalehKhobarAccess } from "@/lib/branchManagerEdits";
import { getSavedUser } from "@/lib/auth";
import { getPreferredBranch, savePreferredBranch } from "@/lib/branchPreference";
import { supabase } from "@/lib/supabase";
import { defaultQuotationMethod, quotationTestOptions, quotationTests, readQuotationMethod } from "./quotationTestCatalog";

const headerFields = [
  { name: "quote_no", label: "رقم عرض السعر", required: true },
  { name: "quote_date", label: "تاريخ العرض", type: "date", required: true },
  { name: "customer_name", label: "اسم العميل", required: true },
  { name: "contact_person", label: "مسؤول الاتصال" },
  { name: "mobile", label: "رقم الجوال", type: "tel" },
  { name: "email", label: "البريد الإلكتروني", type: "email" },
  { name: "subject", label: "موضوع العرض", required: true },
  { name: "project_name", label: "اسم المشروع" },
  { name: "city", label: "المدينة" },
  { name: "region", label: "المنطقة" },
];

function newLine(key: number) {
  return {
    key, test_name: "", unit: "", quantity: "1", unit_price: "",
    method: "", notes: "", saac_scope_status: "",
  };
}

type Line = ReturnType<typeof newLine>;
type LineField = Exclude<keyof Line, "key">;

const inputClass = "mt-1 w-full rounded-lg border border-slate-300 bg-white p-2";
const money = new Intl.NumberFormat("ar-SA", {
  style: "currency", currency: "SAR",
});

function lineAmount(line: Line) {
  return quotationLineAmount(line.quantity, line.unit_price);
}

function today() {
  const date = new Date();
  return [
    date.getFullYear(),
    String(date.getMonth() + 1).padStart(2, "0"),
    String(date.getDate()).padStart(2, "0"),
  ].join("-");
}

export type SavedLine = {
  line_no: number;
  test_name: string;
  unit: string;
  quantity: number;
  unit_price: number;
  line_total: number;
  method_or_notes: string | null;
  saac_scope_status: string | null;
};

export type SavedQuote = {
  id: number;
  branch_id: number | null;
  draft_version: number;
  status: string;
  quote_no: string;
  quote_date: string;
  customer_name: string;
  contact_person: string | null;
  mobile: string | null;
  email: string | null;
  subject: string;
  project_name: string | null;
  city: string | null;
  region: string | null;
  client_id: number | null;
  project_id: number | null;
  approved_by: number | null;
  approved_at: string | null;
  approval_signature: string | null;
  approval_company_stamp: string | null;
  vat_mode?: VatMode | null;
  customer_responsibilities?: string | null;
  quotation_conditions?: string | null;
  quotation_items: SavedLine[];
};

export default function DraftForm({ quote }: { quote?: SavedQuote }) {
  const ui = useUiText();
  const router = useRouter();
  const user = getSavedUser();
  const role = user?.role?.trim().toLowerCase();
  const approved = quote?.status === "Approved";
  const admin = role === "admin" && Number(user?.id) === 1;
  const saleh = hasSalehKhobarAccess(user);
  const canWriteDraft = admin || role === "branch_manager" || role === "accountant" || role === "technical_manager";
  const canCreate = approved ? admin || canEditQuotationOwnBranch(user, quote?.branch_id)
    : canWriteDraft && (!quote || (!saleh && editableBranch(user) === null) || canEditQuotationOwnBranch(user, quote.branch_id));

  const [lines, setLines] = useState<Line[]>(() => quote
    ? quote.quotation_items.map((item, index) => ({
        key: index + 1,
        test_name: item.test_name,
        unit: item.unit,
        quantity: String(item.quantity),
        unit_price: String(item.unit_price),
        ...readQuotationMethod(item.method_or_notes ?? ""),
        saac_scope_status: item.saac_scope_status ?? "",
      }))
    : [newLine(1)]);
  const canSelectBranch = !quote && (admin || saleh);
  const needsNumberingClient = !quote && canCreate && !canSelectBranch && user?.branch_id == null;
  const [branchId, setBranchId] = useState(() => saleh ? "" : getPreferredBranch(user));
  const [branches, setBranches] = useState<{ id: number; name: string }[]>([]);
  const [branchLoadFailed, setBranchLoadFailed] = useState(false);
  const [numberingClients, setNumberingClients] = useState<
    { id: number; client_name: string; branch_id: number }[]
  >([]);
  const [numberingClientsError, setNumberingClientsError] = useState(false);

  useEffect(() => {
    if (!canSelectBranch) return;
    if (saleh) {
      setBranches([{ id: 1, name: "فرع القريات" }, { id: 3, name: "فرع الخبر" }]);
      return;
    }
    let active = true;
    void supabase.from("branches").select("id,name").order("name").then(({ data, error }) => {
      if (!active) return;
      if (error) setBranchLoadFailed(true);
      else setBranches(data ?? []);
    });
    return () => { active = false; };
  }, [canSelectBranch, saleh]);

  useEffect(() => {
    if (!needsNumberingClient) return;
    let active = true;
    void supabase.from("clients").select("id, client_name, branch_id")
      .not("branch_id", "is", null).order("client_name")
      .then(({ data, error }) => {
        if (!active) return;
        if (error) setNumberingClientsError(true);
        else setNumberingClients(data ?? []);
      });
    return () => { active = false; };
  }, [needsNumberingClient]);
  const [vatMode, setVatMode] = useState<VatMode | "">(
    quote ? quote.vat_mode ?? "" : "exclusive"
  );
  const [responsibilities, setResponsibilities] = useState(
    quote?.customer_responsibilities ?? defaultCustomerResponsibilities
  );
  const [conditions, setConditions] = useState(
    quote?.quotation_conditions ?? defaultQuotationConditions
  );

  const amounts = quotationAmounts(
    lines.reduce((sum, line) => sum + lineAmount(line), 0),
    vatMode
  );

  const nextKey = useRef(lines.length + 1);
  const savingNow = useRef(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  function changeLine(key: number, field: LineField, value: string) {
    setLines(current => current.map(line =>
      line.key !== key
        ? line
        : field === "test_name"
          ? { ...line, test_name: value, method: defaultQuotationMethod(value) }
          : { ...line, [field]: value }
    ));
  }

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!canCreate || savingNow.current) return;

    const form = new FormData(event.currentTarget);
    const header = Object.fromEntries(headerFields.map(field =>
      [field.name, String(form.get(field.name) ?? "").trim()]
    ));
    header.quote_no = quote?.quote_no || "AUTO";
    const selectedBranch = canSelectBranch ? branches.find(branch => String(branch.id) === branchId) : undefined;
    if (canSelectBranch && !selectedBranch) {
      setError(ui("يجب اختيار الفرع."));
      return;
    }
    const selectedClientId = needsNumberingClient
      ? String(form.get("numbering_client") ?? "")
      : "";
    const numberingClient = numberingClients.find(client => String(client.id) === selectedClientId);
    if (needsNumberingClient && !numberingClient) {
      setError(ui("يرجى اختيار عميل مرتبط بفرع لتحديد رقم العرض."));
      return;
    }
    const items = lines.map(line => ({
      test_name: line.test_name.trim(),
      unit: line.unit.trim(),
      quantity: Number(line.quantity),
      unit_price: Number(line.unit_price),
      method_or_notes: [line.method, line.notes.trim()].filter(Boolean).join("\n") || null,
      saac_scope_status: line.saac_scope_status || null,
    }));

    savingNow.current = true;
    setSaving(true);
    setError("");
    try {
      const saveFunction = quote && canEditQuotationOwnBranch(user, quote.branch_id) ? "branch_manager_edit_quotation"
        : approved ? "admin_edit_approved_quotation"
          : quote ? "update_quotation_draft" : "create_quotation_draft";
      const { data, error: saveError } = await supabase.rpc(saveFunction, {
        p_header: {
          ...header,
          vat_mode: vatMode || null,
          customer_responsibilities: responsibilities,
          quotation_conditions: conditions,
          client_id: quote?.client_id ?? numberingClient?.id ?? null,
          project_id: quote?.project_id ?? null,
          ...(selectedBranch ? { branch_id: selectedBranch.id } : {}),
        },
        p_items: items,
        ...(quote ? { p_quotation_id: quote.id, p_expected_version: quote.draft_version } : {}),
      });
      if (saveError) throw new Error(saveError.message);
      if (data == null) throw new Error(ui("تعذر تأكيد رقم المسودة. يرجى التحقق من قائمة عروض الأسعار."));
      if (selectedBranch && !saleh) savePreferredBranch(String(selectedBranch.id), user);
      router.replace("/quotations");
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : ui("تعذر حفظ المسودة."));
      savingNow.current = false;
      setSaving(false);
    }
  }

  if (!canCreate) {
    return <p role="alert" className="p-8">{ui("ليس لديك صلاحية إنشاء عرض سعر.")}</p>;
  }

  return (
    <main className="min-h-screen bg-slate-100 p-4 md:p-8">
      <div className="mx-auto max-w-5xl">
        <header className="mb-6 flex flex-wrap items-center justify-between gap-3">
          <div>
            <h1 className="text-2xl font-bold text-blue-900">{quote ? ui("تعديل عرض السعر") : ui("إنشاء عرض سعر")}</h1>
            <p className="mt-1 text-sm text-slate-600">QF 701/03</p>
          </div>
          <BackButton href="/quotations" />
        </header>

        <div className="mb-4 bg-white"><QuotationHeader /></div>
        {approved && <p className="mb-4 rounded-lg bg-amber-50 p-3 text-amber-900">
          {ui("حفظ التعديل يعيد العرض إلى مسودة ويحتاج إلى اعتماد وختم جديدين.")}
        </p>}
        <form onSubmit={save}>
          <datalist id="quote-units">{["عينة", "اختبار", "نقطة", "زيارة", "متر", "مجموعة"].map(unit => <option key={unit} value={unit} />)}</datalist>
          <datalist id="quote-notes">{["حسب طلب العميل", "اختبار ميداني", "اختبار معملي"].map(note => <option key={note} value={note} />)}</datalist>
          <fieldset disabled={saving} className="space-y-5">
            <section className="rounded-xl bg-white p-5 shadow">
              <h2 className="mb-4 text-lg font-bold">{ui("بيانات العرض والعميل")}</h2>
              <div className="grid gap-4 md:grid-cols-2">
                {canSelectBranch && (
                  <label>
                    {ui("فرع عرض السعر")} *
                    <select required className={inputClass} value={branches.some(branch => String(branch.id) === branchId) ? branchId : ""}
                      onChange={event => setBranchId(event.target.value)}>
                      <option value="">{ui("يجب اختيار الفرع.")}</option>
                      {branches.map(branch => <option key={branch.id} value={branch.id}>{branch.name}</option>)}
                    </select>
                    {branchLoadFailed && <span role="alert">{ui("تعذّر تحميل الفروع.")}</span>}
                  </label>
                )}
                {needsNumberingClient && (
                  <label>
                    {ui("عميل الفرع لتحديد تسلسل العرض")} *
                    <select name="numbering_client" required className={inputClass}>
                      <option value="">{ui("اختيار عميل مرتبط بفرع")}</option>
                      {numberingClients.map(client => (
                        <option key={client.id} value={client.id}>
                          {client.client_name} · {ui("الفرع")} {client.branch_id}
                        </option>
                      ))}
                    </select>
                    {numberingClientsError && <span role="alert">{ui("تعذّر تحميل عملاء الفروع.")}</span>}
                  </label>
                )}
                <label>
                  {ui("رقم عرض السعر")}
                  <input className={inputClass} readOnly dir="auto"
                    value={quote?.quote_no ?? ui("يُحدّد تلقائيًا عند الحفظ")} />
                </label>
                {headerFields.filter(field => field.name !== "quote_no").map(field => (
                  <label key={field.name}>
                    {ui(field.label)}{field.required ? " *" : ""}
                    <input
                      name={field.name}
                      type={field.type || "text"}
                      required={field.required}
                      defaultValue={quote ? String(quote[field.name as keyof SavedQuote] ?? "") : field.name === "quote_date" ? today() : undefined}
                      className={inputClass}
                    />
                  </label>
                ))}
              </div>
            </section>

            <section className="rounded-xl bg-white p-5 shadow">
              <h2 className="mb-4 text-lg font-bold">{ui("بنود عرض السعر")}</h2>
              {lines.map((line, index) => {
                const { test, methods } = quotationTestOptions(line.test_name, line.method);
                return (
                <fieldset key={line.key} className="mb-5 rounded-lg border p-4">
                  <legend className="px-2 font-semibold">{ui("البند")} {index + 1}</legend>
                  <div className="grid gap-3 md:grid-cols-2">
                    <label>{ui("نوع الاختبار")} *
                      <select required className={inputClass} value={line.test_name}
                        onChange={e => changeLine(line.key, "test_name", e.target.value)}>
                        <option value="" disabled>{ui("اختيار الاختبار")}</option>
                        {line.test_name && !test && <option value={line.test_name}>{line.test_name}</option>}
                        {quotationTests.map(option => (
                          <option key={option.name} value={option.name}>{option.name}</option>
                        ))}
                      </select>
                    </label>
                    <label>{ui("الوحدة *")}
                      <input list="quote-units" required className={inputClass} value={line.unit}
                        onChange={e => changeLine(line.key, "unit", e.target.value)} />
                    </label>
                    <label>{ui("الكمية *")}
                      <input required type="number" min="0" step="0.001" className={inputClass}
                        value={line.quantity}
                        onChange={e => changeLine(line.key, "quantity", e.target.value)} />
                    </label>
                    <label>{ui("سعر الوحدة بالريال *")}
                      <input required type="number" min="0" step="0.001" className={inputClass}
                        value={line.unit_price}
                        onChange={e => changeLine(line.key, "unit_price", e.target.value)} />
                    </label>
                    <label>{ui("مواصفة الاختبار")}
                      <select className={inputClass} value={line.method} dir="ltr"
                        disabled={!line.test_name || methods.length === 0}
                        required={Boolean(test && test.methods.length > 1)}
                        onChange={e => changeLine(line.key, "method", e.target.value)}>
                        <option value="">{methods.length === 0 ? ui("لم تُحدّد مواصفة") : ui("اختيار مواصفة الاختبار")}</option>
                        {methods.map(method => <option key={method} value={method}>{method.replace(/\n/g, " · ")}</option>)}
                      </select>
                    </label>
                    <label>{ui("Notes")}
                      <input list="quote-notes" className={inputClass} value={line.notes}
                        onChange={e => changeLine(line.key, "notes", e.target.value)} />
                    </label>
                    <label>{ui("حالة الفحص ضمن نطاق اعتماد ساك")}
                      <select className={inputClass} value={line.saac_scope_status}
                        onChange={e => changeLine(line.key, "saac_scope_status", e.target.value)}>
                        <option value="">{ui("لم تُحدّد بعد")}</option>
                        <option value="ضمن نطاق الاعتماد">{ui("ضمن نطاق الاعتماد")}</option>
                        <option value="خارج نطاق الاعتماد">{ui("خارج نطاق الاعتماد")}</option>
                      </select>
                    </label>
                  </div>
                  <div className="mt-4 flex items-center justify-between gap-3">
                    <span>{ui("إجمالي البند")} {money.format(lineAmount(line))}</span>
                    <button type="button" className="text-sm text-red-700"
                      onClick={() => setLines(current => current.filter(row => row.key !== line.key))}>
                      {ui("إزالة البند")}
                    </button>
                  </div>
                </fieldset>
                );
              })}
              <button type="button" className="rounded-lg border px-4 py-2"
                onClick={() => {
                  const row = newLine(nextKey.current++);
                  setLines(current => [...current, row]);
                }}>
                {ui("إضافة بند")}
              </button>
              <div className="mt-5 rounded-xl border border-blue-200 bg-blue-50 p-5">
                <label className="font-bold">
                  {ui("طريقة احتساب ضريبة القيمة المضافة")}
                  <select
                    className={inputClass}
                    value={vatMode}
                    onChange={e => setVatMode(e.target.value as VatMode | "")}
                  >
                    {quote && !quote.vat_mode && (
                      <option value="">عرض سابق - بدون تغيير الضريبة</option>
                    )}
                    <option value="inclusive">السعر شامل الضريبة 15%</option>
                    <option value="exclusive">السعر غير شامل الضريبة 15%</option>
                  </select>
                </label>

                <div className="mt-4 space-y-2">
                  <p>الإجمالي قبل الضريبة: {money.format(amounts.subtotal)}</p>
                  {vatMode && <p>ضريبة القيمة المضافة (15%): {money.format(amounts.vat)}</p>}
                  <p className="border-t pt-3 text-xl font-bold text-blue-900">
                    الإجمالي النهائي: {money.format(amounts.total)}
                  </p>
                </div>
              </div>
            </section>

            <section className="rounded-xl bg-white p-5 shadow">
              <h2 className="mb-4 text-lg font-bold">الشروط والملاحظات</h2>
              <label className="block font-semibold">
                مسؤوليات العميل
                <textarea
                  className={inputClass}
                  rows={4}
                  maxLength={10000}
                  value={responsibilities}
                  onChange={e => setResponsibilities(e.target.value)}
                />
              </label>
              <label className="mt-4 block font-semibold">
                شروط وملاحظات عرض السعر
                <textarea
                  className={inputClass}
                  rows={8}
                  maxLength={10000}
                  value={conditions}
                  onChange={e => setConditions(e.target.value)}
                />
              </label>
            </section>

            {error && <p dir="auto" role="alert" className="rounded-lg bg-red-50 p-3 text-red-800">{ui(error)}</p>}
            <button type="submit" disabled={saving}
              className="rounded-lg bg-blue-700 px-6 py-3 text-white disabled:opacity-60">
              {saving ? ui("جارٍ الحفظ…") : quote ? ui("حفظ التعديلات") : ui("حفظ كمسودة")}
            </button>
          </fieldset>
        </form>
      </div>
    </main>
  );
}

