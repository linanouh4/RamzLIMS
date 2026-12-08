"use client";

import { useEffect, useState, type FormEvent } from "react";
import { supabase } from "@/lib/supabase";
import { allExcelRows } from "@/lib/excelExport";
import { financeField as field, financePanel, financePrimary, financeSecondary, money, riyadhDate } from "../finance-ui";
import { claimError, claimTotals, type Claim, type ClaimInput, type ClaimItem } from "./claim-data";

type Client = { id: number; client_name: string; client_number: string | null };
type Project = { id: number; project_name: string };
type Line = { key: number } & Record<keyof ClaimItem, string>;

const defaultTerms = "تحتفظ شركة رمز الإمارات بحقها في الاحتفاظ بالتقارير أو إيقاف تقديم الخدمات إذا تأخر العميل في سداد الفواتير المستحقة خلال فترة السداد المتفق عليها في العقد.";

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

export default function ClaimEditor({ initial, initialBranch, fixedBranch, branches, close, saved }: {
  initial: Claim | null;
  initialBranch: string;
  fixedBranch: boolean;
  branches: { id: number; name: string }[];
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
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const totals = claimTotals(lines.map(line => Number(line.amount)), Number(vatRate));
  const clientId = client?.id;

  useEffect(() => {
    if (!branch || !clientId) return;
    let active = true;
    const query = supabase.from("projects").select("id,project_name")
      .eq("branch_id", Number(branch)).eq("client_id", clientId).order("project_name").order("id");
    void allExcelRows((from, to) => query.range(from, to)).then(data => {
      if (active) setProjects(data);
    }).catch(() => {
      if (active) setProjectError("تعذّر تحميل مشاريع العميل.");
    });
    return () => { active = false; };
  }, [branch, clientId]);

  useEffect(() => {
    if (!branch || !search.trim() || clientId) return;
    let active = true;
    const timer = window.setTimeout(async () => {
      const term = search.trim().replace(/[\\%_]/g, "\\$&");
      const { data, error } = await supabase.from("clients").select("id,client_name,client_number")
        .eq("branch_id", Number(branch)).ilike("client_name", `%${term}%`)
        .order("client_name").order("id").limit(30);
      if (!active) return;
      if (error) setSearchError("تعذّر البحث عن العملاء.");
      else setClients(data ?? []);
      setFinding(false);
    }, 250);
    return () => { active = false; window.clearTimeout(timer); };
  }, [branch, search, clientId]);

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

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    if (!branch || !client || !lines.length || totals.subtotal <= 0) {
      setError("اختاري الفرع والعميل وأضيفي بنودًا بإجمالي أكبر من صفر.");
      return;
    }
    const values = new FormData(event.currentTarget);
    const value = (name: string) => String(values.get(name) ?? "").trim();
    const header: ClaimInput = {
      id: initial?.id, revision: initial?.revision,
      branch_id: Number(branch), client_id: client.id, project_id: project ? Number(project) : null,
      claim_number: value("claim_number"), issue_date: value("issue_date"), attention: value("attention"),
      subject: value("subject"), payment_days: Number(value("payment_days")), terms: value("terms"),
      bank_details: value("bank_details"), total_in_words: value("total_in_words"), vat_rate: Number(vatRate),
    };
    const items: ClaimItem[] = lines.map(line => ({
      description: line.description.trim(), permit_number: line.permit_number.trim() || null,
      district: line.district.trim() || null, test_date: line.test_date || null,
      report_number: line.report_number.trim() || null, points: line.points === "" ? null : Number(line.points),
      amount: Number(line.amount),
    }));
    setBusy(true);
    setError("");
    try {
      const { data, error } = await supabase.rpc("save_financial_claim", { p_claim: header, p_items: items });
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

  return <form onSubmit={save} className="space-y-4 print:hidden">
    <fieldset disabled={busy} className="space-y-4">
      <section className={`${financePanel} grid gap-4 sm:grid-cols-2`}>
        <label>الفرع
          <select className={field} required disabled={fixedBranch} value={branch} onChange={event => { setBranch(event.target.value); clearClient(); }}>
            <option value="">اختاري الفرع</option>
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
        {lines.map((line, index) => <fieldset key={line.key} className="grid gap-3 rounded border p-3 sm:grid-cols-2 lg:grid-cols-4">
          <legend className="px-2 font-semibold">البند {index + 1}</legend>
          {itemFields.map(([key, label, type, length]) => <label key={key} className={key === "description" ? "sm:col-span-2" : ""}>{label}
            <input type={type} className={field} required={key === "description" || key === "amount"}
              maxLength={length || undefined} min={type === "number" ? 0 : undefined}
              max={key === "amount" ? 999999999.99 : key === "points" ? 9999999 : undefined}
              step={key === "amount" ? "0.01" : undefined} value={line[key]}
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
        <label className="sm:col-span-2">الإجمالي كتابةً<input className={field} name="total_in_words" maxLength={300} defaultValue={initial?.total_in_words} /></label>
        <label>شروط إضافية<textarea className={field} name="terms" maxLength={2000} rows={3} defaultValue={initial?.terms ?? defaultTerms} /></label>
        <label>بيانات الحساب البنكي للتحويل<textarea className={field} name="bank_details" maxLength={600} rows={3}
          placeholder="المصرف ورقم الحساب والآيبان" defaultValue={initial?.bank_details} /></label>
      </section>
    </fieldset>

    {error && <p role="alert" className="rounded bg-red-50 p-3 text-red-800">{error}</p>}
    <div className="flex flex-wrap gap-2">
      <button type="submit" className={financePrimary} disabled={busy}>{busy ? "جارٍ الحفظ…" : "حفظ المطالبة"}</button>
      <button type="button" className={financeSecondary} disabled={busy} onClick={close}>إلغاء</button>
    </div>
  </form>;
}
