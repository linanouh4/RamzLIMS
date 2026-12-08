"use client";

import { useState } from "react";
import { useLanguage } from "@/components/LanguageProvider";
import { workbookSheets, type ExcelSheet } from "@/lib/excelExport";

export default function ExcelDownload({ file, sheets, disabled = false, label }: {
  file: string;
  sheets: () => ExcelSheet[] | Promise<ExcelSheet[]>;
  disabled?: boolean;
  label?: string;
}) {
  const { language } = useLanguage();
  const ar = language === "ar";
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(false);

  async function download() {
    if (disabled || busy) return;
    setBusy(true);
    setError(false);
    try {
      const [{ default: writeXlsxFile }, data] = await Promise.all([
        import("write-excel-file/browser"),
        sheets(),
      ]);
      const date = new Intl.DateTimeFormat("sv-SE", { timeZone: "Asia/Riyadh", dateStyle: "short" }).format(new Date());
      await writeXlsxFile(workbookSheets(data, ar)).toFile(`${file}-${date}.xlsx`);
    } catch {
      setError(true);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="min-w-0">
      <button type="button" disabled={disabled || busy} onClick={() => void download()}
        className="min-h-11 rounded-lg border border-blue-200 bg-white px-4 py-2 font-semibold text-blue-800 hover:bg-blue-50 disabled:opacity-50">
        {busy ? (ar ? "جارٍ تجهيز الملف…" : "Preparing file…") : label ?? (ar ? "تنزيل Excel" : "Download Excel")}
      </button>
      {error && <p role="alert" className="mt-1 text-sm text-red-700">
        {ar ? "تعذّر تنزيل ملف Excel. يرجى إعادة المحاولة." : "Could not download the Excel file. Please try again."}
      </p>}
    </div>
  );
}
