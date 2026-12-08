"use client";

import { useEffect, useState } from "react";
import BackButton from "@/components/BackButton";
import ProtectedRoute from "@/components/ProtectedRoute";
import { getSavedUser } from "@/lib/auth";
import { getQualityBranchView, qualityBranches, setQualityBranchView, type QualityBranch } from "@/lib/qualityBranchView";
import { supabase } from "@/lib/supabase";
import { allExcelRows } from "@/lib/excelExport";
import { financeField, financePanel, financePrimary, financeSecondary, useFinanceBranches } from "../finance/finance-ui";
import QualityFileUpload from "./QualityFileUpload";
import {
  qualityBucket, qualityCategories, qualityFileError, qualityFileRoles, type QualityDocument, type QualityVersion,
} from "./quality-file-data";

const pageSize = 20;

function QualityFiles() {
  const actor = getSavedUser();
  const role = actor?.role.trim().toLowerCase();
  const admin = role === "admin" && Number(actor?.id) === 1;
  const qualityManager = role === "quality_manager";
  const multiBranch = qualityManager && Number(actor?.id) === 8 && Number(actor?.branch_id) === 1;
  const { branches, branchName } = useFinanceBranches();
  const [branch, setBranch] = useState<number | null>(() => multiBranch ? getQualityBranchView(actor) : null);
  const activeBranch = admin || multiBranch ? branch : actor?.branch_id;
  const branchChoices = multiBranch ? qualityBranches.map(id => ({ id, name: branchName(id) })) : branches;
  const canUpload = qualityManager && Boolean(activeBranch) && Boolean(actor?.auth_user_id);

  const [category, setCategory] = useState("");
  const [page, setPage] = useState(0);
  const [reload, setReload] = useState(0);
  const [upload, setUpload] = useState<{ document: QualityDocument | null } | null>(null);
  const [selected, setSelected] = useState<QualityDocument | null>(null);
  const [list, setList] = useState<{ rows: QualityDocument[]; more: boolean } | null>(null);
  const [history, setHistory] = useState<QualityVersion[] | null>(null);
  const [listError, setListError] = useState("");
  const [historyError, setHistoryError] = useState("");
  const [fileError, setFileError] = useState("");
  const [downloading, setDownloading] = useState(false);
  const [notice, setNotice] = useState("");

  useEffect(() => {
    if (!activeBranch || (!admin && !qualityManager && role !== "technical_manager")) return;
    let current = true;
    async function load() {
      const offset = page * pageSize;
      let query = supabase.from("quality_file_catalog")
        .select("id,branch_id,code,version_id,title,category,revision,effective_on,object_path,original_name,uploaded_at")
        .eq("branch_id", activeBranch).order("uploaded_at", { ascending: false }).order("id", { ascending: false });
      if (category) query = query.eq("category", category);
      const { data, error } = await query.range(offset, offset + pageSize);
      if (!current) return;
      if (error) setListError(qualityFileError(error, "تعذّر تحميل الوثائق."));
      else setList({ rows: data.slice(0, pageSize) as QualityDocument[], more: data.length > pageSize });
    }
    void load();
    return () => { current = false; };
  }, [activeBranch, admin, category, page, qualityManager, reload, role]);

  useEffect(() => {
    if (!selected) return;
    let current = true;
    const query = supabase.from("quality_document_versions")
      .select("title,category,revision,effective_on,object_path,original_name,uploaded_at")
      .eq("document_id", selected.id).order("id", { ascending: false });
    void allExcelRows((from, to) => query.range(from, to)).then(data => {
      if (current) setHistory(data as QualityVersion[]);
    }).catch(error => {
      if (current) setHistoryError(qualityFileError(error, "تعذّر تحميل سجل الإصدارات."));
    });
    return () => { current = false; };
  }, [selected]);

  function resetView() {
    setSelected(null);
    setList(null);
    setListError("");
    setFileError("");
    setNotice("");
  }

  function openHistory(document: QualityDocument) {
    setHistory(null);
    setHistoryError("");
    setFileError("");
    setSelected(document);
  }

  async function download(version: QualityVersion) {
    if (downloading) return;
    setFileError("");
    setDownloading(true);
    try {
      const { data, error } = await supabase.storage.from(qualityBucket).download(version.object_path);
      if (error) throw error;
      const url = URL.createObjectURL(data);
      const link = document.createElement("a");
      link.href = url;
      link.download = version.original_name;
      document.body.appendChild(link);
      link.click();
      link.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (error) {
      setFileError(qualityFileError(error, "تعذّر تنزيل الملف."));
    } finally {
      setDownloading(false);
    }
  }

  if (role === "admin" && !admin) return <p className="p-6">ملفات الجودة متاحة لحساب الإدارة الرئيسي.</p>;

  return <main dir="rtl" className="mx-auto w-full min-w-0 max-w-5xl space-y-4 p-4 sm:p-8">
    <BackButton href="/dashboard" />
    <header className="flex flex-wrap items-center justify-between gap-3">
      <h1 className="text-2xl font-bold text-blue-900">ملفات الجودة</h1>
      {!upload && !selected && canUpload && <button type="button" className={financePrimary}
        onClick={() => { setNotice(""); setUpload({ document: null }); }}>رفع وثيقة جديدة</button>}
    </header>

    {upload && activeBranch && actor?.auth_user_id ? <QualityFileUpload branch={activeBranch} branchName={branchName(activeBranch)}
      uploader={actor.auth_user_id} document={upload.document} onCancel={() => setUpload(null)}
      onSaved={() => {
        resetView();
        setUpload(null);
        setPage(0);
        setReload(current => current + 1);
        setNotice("تم حفظ الإصدار.");
      }} />
    : selected ? <section className={`${financePanel} space-y-3`}>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="text-xl font-semibold break-words">{selected.title}</h2>
          <p><bdi>{selected.code}</bdi> · {branchName(selected.branch_id)}</p>
        </div>
        <div className="flex flex-wrap gap-2">
          <button type="button" className={financeSecondary} disabled={downloading}
            onClick={() => { setSelected(null); setFileError(""); }}>رجوع إلى الوثائق</button>
          {canUpload && <button type="button" className={financePrimary} disabled={downloading}
            onClick={() => setUpload({ document: selected })}>إضافة إصدار</button>}
        </div>
      </div>
      <h3 className="font-semibold">سجل الإصدارات</h3>
      {historyError ? <p role="alert" className="text-red-800">{historyError}</p>
        : !history ? <p role="status">جارٍ تحميل الإصدارات…</p>
        : <ul className="divide-y rounded border">
          {history.map(version => <li key={version.object_path} className="flex flex-wrap items-center justify-between gap-3 p-3">
            <div className="min-w-0 break-words">
              <p className="font-semibold">إصدار <bdi>{version.revision}</bdi>
                {version.object_path === selected.object_path && <span className="ms-2 rounded bg-emerald-50 px-2 py-1 text-sm text-emerald-800">الإصدار الحالي</span>}</p>
              <p className="text-sm text-slate-600">{version.original_name} · <bdi>{version.effective_on}</bdi></p>
            </div>
            <button type="button" className={financeSecondary} disabled={downloading}
              onClick={() => void download(version)}>تنزيل الملف</button>
          </li>)}
        </ul>}
    </section>
    : <>
      <section className={`${financePanel} grid gap-3 sm:grid-cols-2`}>
        {admin || multiBranch ? <label>الفرع
          <select className={financeField} value={branch ?? ""} disabled={downloading} onChange={event => {
            const next = Number(event.target.value) || null;
            setBranch(next);
            if (multiBranch && next !== null) setQualityBranchView(actor, next as QualityBranch);
            setPage(0);
            resetView();
          }}>
            {admin && <option value="">اختاري الفرع</option>}
            {branchChoices.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
          </select>
        </label> : activeBranch && <p className="self-center font-semibold">{branchName(activeBranch)}</p>}
        <label>التصنيف
          <select className={financeField} value={category} disabled={!activeBranch || downloading}
            onChange={event => { setCategory(event.target.value); setPage(0); resetView(); }}>
            <option value="">كل التصنيفات</option>
            {Object.entries(qualityCategories).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
          </select>
        </label>
      </section>
      {notice && <p role="status" className="rounded bg-green-50 p-2 text-green-900">{notice}</p>}
      {!activeBranch ? <p>{admin ? "اختاري فرعًا لعرض وثائقه." : "حسابك غير مرتبط بفرع."}</p>
        : listError ? <div className={financePanel}>
          <p role="alert" className="text-red-800">{listError}</p>
          <button type="button" className={financeSecondary}
            onClick={() => { resetView(); setReload(current => current + 1); }}>إعادة المحاولة</button>
        </div>
        : !list ? <p role="status">جارٍ تحميل الوثائق…</p>
        : !list.rows.length ? <p>لا توجد وثائق في هذا العرض.</p>
        : <ul className="grid gap-3">
          {list.rows.map(item => <li className={`${financePanel} flex flex-wrap items-center justify-between gap-3`} key={item.id}>
            <div className="min-w-0 break-words">
              <h2 className="font-semibold">{item.title}</h2>
              <p className="text-sm text-slate-600">
                <bdi>{item.code}</bdi> · {qualityCategories[item.category]} · الإصدار الحالي <bdi>{item.revision}</bdi>
              </p>
              <time className="text-sm text-slate-600" dateTime={item.effective_on} dir="ltr">{item.effective_on}</time>
            </div>
            <div className="flex flex-wrap gap-2">
              <button type="button" className={financePrimary} disabled={downloading}
                onClick={() => void download(item)}>تنزيل الإصدار الحالي</button>
              <button type="button" className={financeSecondary} disabled={downloading}
                onClick={() => openHistory(item)}>سجل الإصدارات</button>
            </div>
          </li>)}
        </ul>}
      {(page > 0 || list?.more) && <nav className="flex gap-2" aria-label="صفحات الوثائق">
        <button type="button" className={financeSecondary} disabled={!list || page === 0 || downloading}
          onClick={() => { resetView(); setPage(page - 1); }}>السابق</button>
        <button type="button" className={financeSecondary} disabled={!list?.more || downloading}
          onClick={() => { resetView(); setPage(page + 1); }}>التالي</button>
      </nav>}
    </>}
    {fileError && <p role="alert" className="rounded bg-red-50 p-2 text-red-800">{fileError}</p>}
  </main>;
}

export default function Page() {
  return <ProtectedRoute allowedRoles={qualityFileRoles}><QualityFiles /></ProtectedRoute>;
}
