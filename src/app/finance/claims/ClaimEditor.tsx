"use client";

import { useEffect, useState, type FormEvent } from "react";
import { supabase } from "@/lib/supabase";
import { allExcelRows } from "@/lib/excelExport";
import { companyBankAccounts } from "@/lib/companyBankAccounts";
import { financeField as field, financePanel, financePrimary, financeSecondary, money, riyadhDate } from "../finance-ui";
import ClaimPaper from "./ClaimPaper";
import { saudiRiyalsInWords } from "../../quotations/saudiRiyalsInWords";
import { claimError, claimTotals, type Claim, type ClaimDocument, type ClaimInput, type ClaimItem } from "./claim-data";

type Client = { id: number; client_name: string; client_number: string | null };
type Project = { id: number; project_name: string };
type Line = { key: number } & Record<keyof ClaimItem, string>;

const defaultTerms = "تحتفظ شركة رمز الإمارات بحقها في الاحتفاظ بالتقارير أو إيقاف تقديم الخدمات إذا تأخر العميل في سداد الفواتير المستحقة خلال فترة السداد المتفق عليها في العقد.";
const bankOptions = Object.values(companyBankAccounts).map(bank => ({
  name: bank.name,
  details: `${bank.name}\nرقم الحساب: ${bank.account}\nIBAN: ${bank.iban}`,
}));

const itemFields = [
  ["description", "بيان الأعمال", "text", 500],
  ["permit_number", "رقم الرخصة", "text", 150],
  ["district", "اسم الحي", "text", 150],
  ["test_date", "تاريخ الاختبار", "date", 0],
  ["report_number", "رقم التقرير", "text", 150],
  ["points", "عدد النقاط", "number", 0],
  ["amount", "السعر بالريال", "number", 0],
] as const;

function draftLine(key: number, item?: ClaimItem): Line {
  return {
    key, description: item?.description ?? "", permit_number: item?.permit_number ?? "",
    district: item?.district ?? "", test_date: item?.test_date ?? "", report_number: item?.report_number ?? "",
    points: item?.points?.toString() ?? "", amount: item?.amount.toString() ?? "",
  };
}

export default function ClaimEditor({ initial, initialBranch, fixedBranch, branches, crossBranchLookup, close, saved }: {
  initial: Claim | null;
  initialBranch: string;
  fixedBranch: boolean;
  branches: { id: number; name: string }[];
  crossBranchLookup: boolean;
  close: () => void;
  saved: (claim: Claim) => void;
}) {
  const [branch, setBranch] = useState(initial ? String(initial.branch_id) : initialBranch);
  const [client, setClient] = useState<Client | null>(initial
    ? { id: initial.client_id, client_name: initial.client_name, client_number: null } : null);
  const [search, setSearch] = useState("");
  const [clients, setClients] = useState<Client[]>([]);
  const [finding, setFinding] = useState(false);
  const [searchError, setSearchError] = useState("");
  const [projects, setProjects] = useState<Project[]>(initial?.project_id
    ? [{ id: initial.project_id, project_name: initial.project_name }] : []);
  const [project, setProject] = useState(initial?.project_id?.toString() ?? "");
  const [projectError, setProjectError] = useState("");
  const [lines, setLines] = useState<Line[]>(initial ? initial.items.map((item, index) => draftLine(index, item)) : [draftLine(0)]);
  const [nextKey, setNextKey] = useState(lines.length);
  const [vatRate, setVatRate] = useState(String(initial?.vat_rate ?? 15));
  const [vatIncluded, setVatIncluded] = useState(initial?.vat_included ?? false);
  const [bankDetails, setBankDetails] = useState(initial?.bank_details ?? "");
  const [preview, setPreview] = useState<{ header: ClaimInput; document: ClaimDocument; branchName: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const totals = claimTotals(lines.map(line => Number(line.amount)), Number(vatRate), vatIncluded);
  const totalInWords = saudiRiyalsInWords(totals.total);
  const clientId = client?.id;
  const savedBankDetails = initial?.bank_details;
  const hasLegacyBankDetails = Boolean(savedBankDetails && !bankOptions.some(bank => bank.details === savedBankDetails));

  useEffect(() => {
    if (!branch || !clientId) return;
    let active = true;
    const query = crossBranchLookup
      ? supabase.rpc("list_financial_claim_projects", { p_branch: Number(branch), p_client: clientId })
      : supabase.from("projects").select("id,project_name")
          .eq("branch_id", Number(branch)).eq("client_id", clientId).order("project_name").order("id");
    void allExcelRows<Project>((from, to) => query.range(from, to)).then(data => {
      if (active) setProjects(data);
    }).catch(() => {
      if (active) setProjectError("تعذّر تحميل مشاريع العميل.");
    });
    return () => { active = false; };
  }, [branch, clientId, crossBranchLookup]);

  useEffect(() => {
    if (!branch || !search.trim() || clientId) return;
    let active = true;
    const timer = window.setTimeout(async () => {
      const term = search.trim().replace(/[\\%_]/g, "\\$&");
      const pattern = `%${term}%`;
      const { data, error } = crossBranchLookup
        ? await supabase.rpc("search_financial_claim_clients", { p_branch: Number(branch), p_pattern: pattern })
        : await supabase.from("clients").select("id,client_name,client_number")
            .eq("branch_id", Number(branch)).ilike("client_name", pattern)
            .order("client_name").order("id").limit(30);
      if (!active) return;
      if (error) setSearchError("تعذّر البحث عن العملاء.");
      else setClients(data ?? []);
      setFinding(false);
    }, 250);
    return () => { active = false; window.clearTimeout(timer); };
  }, [branch, search, clientId, crossBranchLookup]);

  function clearClient() {
    setClient(null);
    setSearch("");
    setClients([]);
    setSearchError("");
    setFinding(false);
    setProject("");
    setProjects([]);
    setProjectError("");
  }

  function review(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy || preview) return;
    const selectedBranch = branches.find(item => String(item.id) === branch);
    if (!selectedBranch || !client || !lines.length || !Number.isFinite(totals.subtotal) || totals.subtotal <= 0 || !totalInWords) {
      setError("يرجى اختيار الفرع والعميل وإضافة بنود بإجمالي أكبر من صفر.");
      return;
    }
    const values = new FormData(event.currentTarget);
    const value = (name: string) => String(values.get(name) ?? "").trim();
    const header: ClaimInput = {
      id: initial?.id, revision: initial?.revision,
      branch_id: selectedBranch.id, client_id: client.id, project_id: project ? Number(project) : null,
      claim_number: value("claim_number"), issue_date: value("issue_date"), attention: value("attention"),
      subject: value("subject"), payment_days: Number(value("payment_days")), terms: value("terms"),
      bank_details: bankDetails, total_in_words: totalInWords, vat_rate: Number(vatRate), vat_included: vatIncluded,
    };
    const items: ClaimItem[] = lines.map(line => ({
      description: line.description.trim(), permit_number: line.permit_number.trim() || null,
      district: line.district.trim() || null, test_date: line.test_date || null,
      report_number: line.report_number.trim() || null, points: line.points === "" ? null : Number(line.points),
      amount: Number(line.amount),
    }));
    const projectName = projects.find(item => String(item.id) === project)?.project_name ?? "";
    setPreview({
      header,
      branchName: selectedBranch.name,
      document: {
        ...header, client_name: client.client_name, project_name: projectName, items,
        subtotal: totals.subtotal, vat_amount: totals.vat, total: totals.total,
        approved_at: null, approved_by_name: null,
        accountant_approved_at: null, accountant_approved_by_name: null,
        admin_approved_at: null, admin_approved_by_name: null,
        accountant_approval_signature: null, admin_approval_signature: null, admin_approval_stamp: null,
      },
    });
    setError("");
  }

  async function save() {
    if (!preview || busy) return;
    setBusy(true);
    setError("");
    try {
      const { data, error } = await supabase.rpc("save_financial_claim", {
        p_claim: preview.header, p_items: preview.document.items,
      });
      if (error) throw error;
      const claim = Array.isArray(data) ? data[0] : data;
      if (!claim) throw new Error("تعذّر استلام المطالبة المحفوظة.");
      saved(claim as Claim);
    } catch (error) {
      setError(claimError(error));
    } finally {
      setBusy(false);
    }
  }

  return <>
  <form onSubmit={review} hidden={Boolean(preview)} className="space-y-4 print:hidden">
    {(initial?.approved_at || initial?.accountant_approved_at || initial?.admin_approved_at) && <p className="rounded bg-amber-50 p-3 text-amber-900">بعد حفظ التعديل تحتاج المطالبة إلى اعتماد جديد.</p>}
    <fieldset disabled={busy} className="space-y-4">
      <section className={`${financePanel} grid gap-4 sm:grid-cols-2`}>
        <label>الفرع
          <select className={field} required disabled={fixedBranch} value={branch} onChange={event => { setBranch(event.target.value); clearClient(); }}>
            <option value="">اختر الفرع</option>
            {branches.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
          </select>
        </label>
        <div>
          {client ? <div className="flex flex-wrap items-center gap-2">
            <span>العميل <strong>{client.client_name}</strong></span>
            <button type="button" className={financeSecondary} onClick={clearClient}>تغيير العميل</button>
          </div> : <>
            <label>البحث عن العميل بالاسم
              <input className={field} disabled={!branch} maxLength={200} value={search} onChange={event => {
                setSearch(event.target.value);
                setClients([]);
                setSearchError("");
                setFinding(Boolean(event.target.value.trim()));
              }} />
            </label>
            {finding && <p role="status">جارٍ البحث…</p>}
            {searchError && <p role="alert">{searchError}</p>}
            {search.trim() && !finding && !searchError && !clients.length && <p>لا يوجد عميل مطابق في هذا الفرع.</p>}
            {clients.length > 0 && <ul className="mt-2 max-h-52 overflow-y-auto rounded border">
              {clients.map(result => <li key={result.id}>
                <button type="button" className="min-h-11 w-full border-b px-3 py-2 text-start hover:bg-slate-50"
                  onClick={() => { setClient(result); setClients([]); }}>
                  {result.client_name} {result.client_number && <bdi>({result.client_number})</bdi>}
                </button>
              </li>)}
            </ul>}
          </>}
        </div>
        <label>المشروع
          <select className={field} disabled={!client} value={project} onChange={event => setProject(event.target.value)}>
            <option value="">بدون مشروع محدد</option>
            {projects.map(item => <option key={item.id} value={item.id}>{item.project_name}</option>)}
          </select>
          {projectError && <span role="alert">{projectError}</span>}
        </label>
        <label>رقم المطالبة<input className={field} name="claim_number" maxLength={70} required defaultValue={initial?.claim_number} /></label>
        <label>تاريخ الإصدار<input className={field} name="issue_date" type="date" required defaultValue={initial?.issue_date ?? riyadhDate()} /></label>
        <label>عناية<input className={field} name="attention" maxLength={200} defaultValue={initial?.attention ?? "مدير المشروع"} /></label>
        <label className="sm:col-span-2">موضوع الأعمال<input className={field} name="subject" maxLength={300} required
          defaultValue={initial?.subject ?? "أعمال ضبط جودة مخبرية للتربة والأسفلت"} /></label>
      </section>

      <section className={`${financePanel} space-y-3`}>
        <h2 className="text-lg font-semibold">بنود المطالبة</h2>
        <label className="block max-w-sm">ضريبة أسعار البنود
          <select className={field} value={vatIncluded ? "included" : "excluded"}
            onChange={event => setVatIncluded(event.target.value === "included")}>
            <option value="excluded">غير شامل الضريبة</option>
            <option value="included">شامل الضريبة</option>
          </select>
        </label>
        {lines.map((line, index) => <fieldset key={line.key} className="grid gap-3 rounded border p-3 sm:grid-cols-2 lg:grid-cols-4">
          <legend className="px-2 font-semibold">البند {index + 1}</legend>
          {itemFields.map(([key, label, type, length]) => <label key={key} className={key === "description" ? "sm:col-span-2" : ""}>{label}
            <input type={type} className={field} required={key === "description" || key === "amount"}
              maxLength={length || undefined} min={type === "number" ? 0 : undefined}
              max={key === "amount" ? 999999999.99 : key === "points" ? 9999999 : undefined}
              step={key === "amount" ? "0.0001" : undefined} value={line[key]}
              onChange={event => setLines(current => current.map(item => item.key === line.key
                ? { ...item, [key]: event.target.value } : item))} />
          </label>)}
          {lines.length > 1 && <div className="self-end">
            <button type="button" className={financeSecondary} onClick={() => setLines(current => current.filter(item => item.key !== line.key))}>حذف البند</button>
          </div>}
        </fieldset>)}
        <button type="button" className={financeSecondary} disabled={lines.length >= 100}
          onClick={() => { setLines(current => [...current, draftLine(nextKey)]); setNextKey(nextKey + 1); }}>إضافة بند</button>
      </section>

      <section className={`${financePanel} grid gap-4 sm:grid-cols-2`}>
        <label>ضريبة القيمة المضافة (٪)
          <input className={field} type="number" min="0" max="100" step="0.01" required value={vatRate} onChange={event => setVatRate(event.target.value)} />
        </label>
        <label>مهلة السداد بالأيام<input className={field} type="number" name="payment_days" min="1" max="365" required defaultValue={initial?.payment_days ?? 15} /></label>
        <dl className="grid grid-cols-[1fr_auto] gap-x-4 gap-y-2 rounded border p-3 sm:col-span-2" aria-live="polite">
          <dt>الإجمالي بدون ضريبة</dt><dd>{money.format(totals.subtotal)}</dd>
          <dt>الضريبة</dt><dd>{money.format(totals.vat)}</dd>
          <dt className="font-bold">الإجمالي شامل الضريبة</dt><dd className="font-bold">{money.format(totals.total)}</dd>
        </dl>
        <div className="sm:col-span-2 rounded border bg-slate-50 p-3" aria-live="polite">
          <p className="font-semibold">الإجمالي كتابةً (تلقائي)</p>
          <p className="mt-1 break-words">{totalInWords || "—"}</p>
        </div>
        <label>شروط إضافية<textarea className={field} name="terms" maxLength={2000} rows={3} defaultValue={initial?.terms ?? defaultTerms} /></label>
        <div>
          <label>الحساب البنكي للتحويل
            <select className={field} value={bankDetails} onChange={event => setBankDetails(event.target.value)}>
              <option value="">بدون حساب بنكي</option>
              {bankOptions.map(bank => <option key={bank.name} value={bank.details}>{bank.name}</option>)}
              {hasLegacyBankDetails && <option value={savedBankDetails}>بيانات الحساب المحفوظة</option>}
            </select>
          </label>
          {bankDetails && <p dir="auto" className="mt-2 whitespace-pre-wrap break-words text-sm text-slate-700">{bankDetails}</p>}
        </div>
      </section>
    </fieldset>

    {error && <p role="alert" className="rounded bg-red-50 p-3 text-red-800">{error}</p>}
    <div className="flex flex-wrap gap-2">
      <button type="submit" className={financePrimary}>معاينة المطالبة</button>
      <button type="button" className={financeSecondary} disabled={busy} onClick={close}>إلغاء</button>
    </div>
  </form>
  {preview && <section className="space-y-4" aria-label="معاينة المطالبة">
    <div className="flex flex-wrap gap-2 print:hidden">
      <button type="button" className={financeSecondary} disabled={busy} onClick={() => {
        setPreview(null);
        setError("");
      }}>الرجوع للتعديل</button>
      <button type="button" className={financePrimary} disabled={busy}
        onClick={() => void save()}>{busy ? "جارٍ الحفظ…" : "حفظ المطالبة"}</button>
    </div>
    {error && <p role="alert" className="rounded bg-red-50 p-3 text-red-800 print:hidden">{error}</p>}
    <ClaimPaper claim={preview.document} branch={preview.branchName} preview />
  </section>}
  </>;
}
