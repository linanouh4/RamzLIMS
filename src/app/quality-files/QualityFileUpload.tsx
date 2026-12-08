"use client";

import { useRef, useState, type FormEvent } from "react";
import { supabase } from "@/lib/supabase";
import { financeField, financePanel, financePrimary, financeSecondary, riyadhDate } from "../finance/finance-ui";
import {
  qualityBucket, qualityCategories, qualityMimeTypes, maxQualityFileBytes, qualityFileError, type QualityDocument,
} from "./quality-file-data";

export default function QualityFileUpload({ branch, branchName, uploader, document, onCancel, onSaved }: {
  branch: number;
  branchName: string;
  uploader: string;
  document: QualityDocument | null;
  onCancel: () => void;
  onSaved: () => void;
}) {
  const uploaded = useRef<{ file: File; path: string } | null>(null);
  const [file, setFile] = useState<File | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!file || busy) return;
    const extension = file.name.split(".").pop()?.toLowerCase() ?? "";
    const contentType = Object.hasOwn(qualityMimeTypes, extension) ? qualityMimeTypes[extension] : undefined;
    if (!contentType || !file.size || file.size > maxQualityFileBytes || file.name.trim().length > 250) {
      setError("اختاري ملفًا من الصيغ المسموحة بحجم لا يزيد عن 20 ميغابايت.");
      return;
    }

    const values = new FormData(event.currentTarget);
    const value = (key: string) => String(values.get(key) ?? "").trim();
    setBusy(true);
    setError("");
    try {
      let path = uploaded.current?.file === file ? uploaded.current.path : null;
      if (!path) {
        path = `${branch}/${uploader}/${window.crypto.randomUUID()}.${extension}`;
        const { error } = await supabase.storage.from(qualityBucket).upload(path, file, {
          upsert: false, contentType, cacheControl: "0",
        });
        if (error) throw error;
        uploaded.current = { file, path };
      }
      const { error } = await supabase.rpc("register_quality_file", {
        p_branch: branch,
        p_document: document?.id ?? null,
        p_code: document?.code ?? value("code"),
        p_title: value("title"),
        p_category: value("category"),
        p_revision: value("revision"),
        p_effective_on: value("effective_on"),
        p_path: path,
        p_original_name: file.name.trim(),
      });
      if (error) throw error;
      onSaved();
    } catch (error) {
      setError(qualityFileError(error, "تعذّر حفظ الوثيقة."));
    } finally {
      setBusy(false);
    }
  }

  return <form className={`${financePanel} space-y-4`} onSubmit={save}>
    <div>
      <h2 className="text-lg font-semibold">{document ? "إضافة إصدار" : "رفع وثيقة جديدة"}</h2>
      <p className="text-sm text-slate-600">{branchName}</p>
    </div>
    <fieldset disabled={busy} className="grid gap-3 sm:grid-cols-2">
      <label>رقم الوثيقة
        <input className={financeField} name="code" required maxLength={80} readOnly={Boolean(document)}
          defaultValue={document?.code} />
      </label>
      <label>اسم الوثيقة
        <input className={financeField} name="title" required maxLength={250} defaultValue={document?.title} />
      </label>
      <label>التصنيف
        <select className={financeField} name="category" required defaultValue={document?.category ?? ""}>
          <option value="">اختاري التصنيف</option>
          {Object.entries(qualityCategories).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
        </select>
      </label>
      <label>رقم الإصدار<input className={financeField} name="revision" required maxLength={50} /></label>
      <label>تاريخ سريان الإصدار
        <input className={financeField} name="effective_on" type="date" required defaultValue={riyadhDate()} />
      </label>
      <label>الملف
        <input type="file" className={financeField} required
          accept={Object.keys(qualityMimeTypes).map(ext => `.${ext}`).join(",")}
          onChange={event => { setFile(event.target.files?.[0] ?? null); setError(""); }} />
        <span className="text-sm text-slate-600">PDF وWord وExcel وصور PNG وJPEG، حتى 20 ميغابايت.</span>
      </label>
    </fieldset>
    {error && <p role="alert" className="rounded bg-red-50 p-2 text-red-800">{error}</p>}
    <div className="flex gap-2">
      <button type="submit" className={financePrimary} disabled={busy}>{busy ? "جارٍ الحفظ…" : "حفظ الإصدار"}</button>
      <button type="button" className={financeSecondary} disabled={busy} onClick={onCancel}>إلغاء</button>
    </div>
  </form>;
}
