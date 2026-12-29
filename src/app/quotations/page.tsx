"use client";

import { canEditQuotationOwnBranch, editableBranch, hasSalehKhobarAccess } from "@/lib/branchManagerEdits";
import { getPreferredBranch } from "@/lib/branchPreference";
import BackButton from "@/components/BackButton";
import ExcelDownload from "@/components/ExcelDownload";
import { quotationAmounts } from "./quotationPricing";
import { useLanguage } from "@/components/LanguageProvider";
import { allExcelRows, excelBranchName, excelDay, excelNumber, excelRiyadhTime, excelRowsForIds } from "@/lib/excelExport";
import { useUiText } from "@/lib/uiText";
import Link from "next/link";
import { useEffect, useState } from "react";
import ProtectedRoute from "@/components/ProtectedRoute";
import { getSavedUser } from "@/lib/auth";
import { supabase } from "@/lib/supabase";
import { getQualityBranchView } from "@/lib/qualityBranchView";

type Quote = {
  id: number;
  draft_version: number;
  branch_id: number | null;
  quote_no: string;
  quote_date: string;
  customer_name: string;
  subject: string;
  status: string;
};

function quotationsQuery(user: ReturnType<typeof getSavedUser>, salehBranch: number | null = null) {
  const query = supabase.from("quotations")
    .select("id,draft_version,quote_no,quote_date,customer_name,subject,status,branch_id,contact_person,mobile,email,project_name,city,region,approved_at,vat_mode")
    .order("quote_date", { ascending: false }).order("id", { ascending: false });

  if (hasSalehKhobarAccess(user)) {
    return salehBranch === 1 || salehBranch === 3
      ? query.eq("branch_id", salehBranch) : query.in("branch_id", [1, 3]);
  }
  const qualityBranch = getQualityBranchView(user);
  if (qualityBranch !== null) return query.eq("branch_id", qualityBranch);
  const ownBranch = editableBranch(user);
  if (ownBranch !== null) return query.eq("branch_id", ownBranch);
  if (user?.role?.trim().toLowerCase() === "admin") {
    const savedBranch = getPreferredBranch(user);
    const branchId = savedBranch && /^[1-9]\d*$/.test(savedBranch) ? Number(savedBranch) : 0;
    if (branchId > 0 && Number.isSafeInteger(branchId)) return query.eq("branch_id", branchId);
  }
  return query;
}

function QuotationList() {
  const ui = useUiText();
  const { language } = useLanguage();
  const [quotes, setQuotes] = useState<Quote[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const actor = getSavedUser();
  const saleh = hasSalehKhobarAccess(actor);
  const [salehBranch, setSalehBranch] = useState<number | null>(null);
  const canDelete = Number(actor?.id) === 1 && actor?.role.trim().toLowerCase() === "admin";
  const [deleting, setDeleting] = useState<number | null>(null);

  async function deleteQuote(quote: Quote) {
    if (!canDelete || deleting !== null) return;
    const confirmed = window.confirm(
      "حذف عرض السعر وبنوده نهائيًا؟\nرقم العرض: " + quote.quote_no + "\nالعميل: " + quote.customer_name
    );
    if (!confirmed) return;

    setDeleting(quote.id);
    try {
      const { error } = await supabase.rpc("admin_delete_quotation", {
        p_quotation_id: quote.id,
        p_expected_version: quote.draft_version,
        p_expected_status: quote.status,
      });
      if (error) throw new Error(error.message);
      setQuotes(current => current.filter(row => row.id !== quote.id));
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : ui("تعذر حذف عرض السعر."));
    } finally {
      setDeleting(null);
    }
  }

  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let active = true;

    async function load() {
      setLoading(true);
      setError("");

      try {
        const user = getSavedUser();
        const role = user?.role?.trim().toLowerCase();
        const canOpen = role === "quality_manager" || role === "branch_manager" || role === "accountant" ||
          role === "technical_manager" ||
          (role === "admin" && Number(user?.id) === 1);

        if (!canOpen) {
          setError(ui("ليس لديك صلاحية لفتح عروض الأسعار."));
          return;
        }

        const { data, error: queryError } = await quotationsQuery(user, salehBranch);

        if (queryError) throw queryError;
        if (active) setQuotes(data ?? []);
      } catch {
        if (active) setError(ui("تعذر تحميل عروض الأسعار. يرجى إعادة المحاولة."));
      } finally {
        if (active) setLoading(false);
      }
    }

    void load();
    return () => { active = false; };
  }, [attempt, salehBranch]);

  async function quoteSheets() {
    const user = getSavedUser();
    const query = quotationsQuery(user, salehBranch);
    const quoteRows = await allExcelRows((from, to) => query.range(from, to));
    const [branchName, lines] = await Promise.all([
      excelBranchName(language === "ar"),
      excelRowsForIds(quoteRows.map(row => row.id), (ids, from, to) => supabase.from("quotation_items")
        .select("quotation_id,line_no,test_name,unit,quantity,unit_price,line_total,method_or_notes,saac_scope_status")
        .in("quotation_id", ids).order("quotation_id").order("line_no").order("id").range(from, to)),
    ]);
    const quoteNumbers = new Map(quoteRows.map(row => [String(row.id), row.quote_no]));
    const l = (ar: string, en: string) => language === "ar" ? ar : en;
    const lineTotals = new Map<string, number>();
    for (const item of lines) {
      const key = String(item.quotation_id);
      lineTotals.set(key, (lineTotals.get(key) ?? 0) + Math.round(Number(item.line_total) * 100));
    }
    return [{
      name: l("عروض الأسعار", "Quotations"),
      headers: [l("رقم العرض", "Quote number"), l("التاريخ", "Date"), l("العميل", "Customer"),
        l("الموضوع", "Subject"), l("الحالة", "Status"), l("الفرع", "Branch"),
        l("المشروع", "Project"), l("المدينة", "City"), l("المنطقة", "Region"),
        l("جهة الاتصال", "Contact"), l("الجوال", "Mobile"), l("البريد", "Email"),
        l("إجمالي البنود (ر.س)", "Line subtotal (SAR)"), l("تاريخ الاعتماد", "Approved in Riyadh"),
        l("طريقة الضريبة", "VAT mode"),
        l("المبلغ قبل الضريبة", "Subtotal before VAT"),
        l("الضريبة", "VAT amount")],
      rows: quoteRows.map(row => [String(row.quote_no), excelDay(row.quote_date), row.customer_name,
        row.subject, row.status === "Approved" ? l("معتمد", "Approved")
          : row.status === "Draft" ? l("مسودة", "Draft") : row.status,
        branchName(row.branch_id), row.project_name, row.city, row.region, row.contact_person,
        row.mobile == null ? null : String(row.mobile), row.email,
        lineTotals.has(String(row.id))
          ? quotationAmounts(
              (lineTotals.get(String(row.id)) ?? 0) / 100,
              row.vat_mode === "inclusive" ? "inclusive" :
              row.vat_mode === "exclusive" ? "exclusive" : null
            ).total
          : null,
        excelRiyadhTime(row.approved_at),
        row.vat_mode === "inclusive"
          ? l("شامل الضريبة", "VAT inclusive")
          : row.vat_mode === "exclusive"
            ? l("غير شامل الضريبة", "VAT exclusive")
            : l("غير محدد", "Unspecified"),
        row.vat_mode && lineTotals.has(String(row.id))
          ? quotationAmounts(
              (lineTotals.get(String(row.id)) ?? 0) / 100,
              row.vat_mode === "inclusive" ? "inclusive" : "exclusive"
            ).subtotal : null,
        row.vat_mode && lineTotals.has(String(row.id))
          ? quotationAmounts(
              (lineTotals.get(String(row.id)) ?? 0) / 100,
              row.vat_mode === "inclusive" ? "inclusive" : "exclusive"
            ).vat : null]),
    }, {
      name: l("بنود عروض الأسعار", "Quotation lines"),
      headers: [l("رقم العرض", "Quote number"), l("رقم البند", "Line number"), l("الاختبار", "Test"),
        l("الوحدة", "Unit"), l("الكمية", "Quantity"), l("سعر الوحدة (ر.س)", "Unit price (SAR)"),
        l("إجمالي البند (ر.س)", "Line total (SAR)"), l("المواصفة أو الملاحظات", "Method or notes"),
        l("حالة الاعتماد", "Accreditation status")],
      rows: lines.map(row => [String(quoteNumbers.get(String(row.quotation_id)) ?? row.quotation_id),
        excelNumber(row.line_no), row.test_name, row.unit, excelNumber(row.quantity),
        excelNumber(row.unit_price), excelNumber(row.line_total), row.method_or_notes, row.saac_scope_status]),
    }];
  }

  return (
    <main className="min-h-screen bg-slate-100 p-4 md:p-8">
      <div className="mx-auto max-w-6xl">
        <header className="mb-6 flex flex-wrap items-center justify-between gap-4">
          <h1 className="text-3xl font-bold text-blue-900">{ui("عروض الأسعار")}</h1>
          {!loading && !error && actor?.role !== "quality_manager" && (
            <Link href="/quotations/new" className="rounded-lg bg-blue-700 px-4 py-2 text-white hover:bg-blue-800">
              {ui("إنشاء عرض سعر")}
            </Link>
          )}
          {saleh && <label className="text-sm font-medium">
            {language === "ar" ? "الفرع" : "Branch"}
            <select className="ms-2 rounded-lg border bg-white p-2" value={salehBranch ?? ""}
              onChange={event => setSalehBranch(event.target.value ? Number(event.target.value) : null)}>
              <option value="">{language === "ar" ? "القريات والخبر" : "Al Qurayyat and Al Khobar"}</option>
              <option value="1">{language === "ar" ? "القريات" : "Al Qurayyat"}</option>
              <option value="3">{language === "ar" ? "الخبر" : "Al Khobar"}</option>
            </select>
          </label>}
          <ExcelDownload file="quotations" sheets={quoteSheets} disabled={loading || Boolean(error) || quotes.length === 0} />
          <BackButton href="/dashboard" />
        </header>

        <section className="overflow-x-auto rounded-xl bg-white p-5 shadow">
          {loading ? (
            <p role="status">{ui("جارٍ تحميل عروض الأسعار…")}</p>
          ) : error ? (
            <div>
              <p role="alert" className="text-red-700">{ui(error)}</p>
              <button
                type="button"
                className="mt-3 rounded-lg border px-4 py-2"
                onClick={() => setAttempt(value => value + 1)}
              >
                {ui("إعادة المحاولة")}
              </button>
            </div>
          ) : quotes.length === 0 ? (
            <p className="py-6 text-center text-slate-600">
              {ui("لا توجد عروض أسعار حتى الآن.")}
            </p>
          ) : (
            <table className="w-full text-end">
              <thead className="border-b text-slate-600">
                <tr>
                  {["رقم العرض", "التاريخ", "العميل", "الموضوع", "الحالة", "الإجراءات"].map(label => (
                    <th key={label} scope="col" className="p-3">{ui(label)}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {quotes.map(quote => (
                  <tr key={quote.id} className="border-b last:border-0">
                    <td className="p-3"><bdi>{quote.quote_no}</bdi>
                      {saleh && <span className="block text-xs text-slate-500">
                        {Number(quote.branch_id) === 3 ? (language === "ar" ? "الخبر" : "Al Khobar") : (language === "ar" ? "القريات" : "Al Qurayyat")}
                      </span>}
                    </td>
                    <td className="whitespace-nowrap p-3"><bdi>{quote.quote_date}</bdi></td>
                    <td className="p-3">{quote.customer_name}</td>
                    <td className="p-3">{quote.subject}</td>
                    <td className="p-3">
                      {quote.status === "Approved" ? ui("معتمد") :
                        quote.status === "Draft" ? ui("مسودة") : quote.status}
                    </td>
                    <td className="p-3">
                      <div className="flex flex-wrap gap-3 text-blue-800">
                        <Link href={"/quotations/" + quote.id}>{ui("عرض")}</Link>
                        <Link href={"/quotations/" + quote.id + "?action=print"}>{ui("طباعة")}</Link>
                        {(canDelete || (quote.status === "Approved" && canEditQuotationOwnBranch(actor, quote.branch_id))
                          || (quote.status === "Draft" && actor?.role !== "quality_manager" && (!saleh || canEditQuotationOwnBranch(actor, quote.branch_id)))) && (
                          <Link href={"/quotations/" + quote.id + "?action=edit"}>{ui("تعديل")}</Link>
                        )}
                        {canDelete && (
                          <button type="button" disabled={deleting !== null}
                            className="text-red-700" onClick={() => deleteQuote(quote)}>
                            {ui("حذف")}
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </section>
      </div>
    </main>
  );
}

export default function QuotationsPage() {
  return (
    <ProtectedRoute allowedRoles={["admin", "accountant", "branch_manager", "technical_manager", "quality_manager"]}>
      <QuotationList />
    </ProtectedRoute>
  );
}