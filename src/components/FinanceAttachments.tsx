"use client";

import { useState } from "react";
import { supabase } from "@/lib/supabase";
import { financeField as field, financeSecondary } from "@/app/finance/finance-ui";

const bucket = "ramz-finance-attachments";

export default function Attachments({ kind, id, onError, defaultOpen = false }: {
  kind: "expenses" | "invoices";
  id: number;
  onError: (message: string) => void;
  defaultOpen?: boolean;
}) {
  const [files, setFiles] = useState<string[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [attachmentMessage, setAttachmentMessage] = useState("");
  const folder = `${kind}/${id}`;

  async function list() {
    const { data, error } = await supabase.storage.from(bucket).list(folder);
    if (error) throw error;
    setFiles((data ?? []).map(file => file.name));
  }

  async function run(action: () => Promise<void>) {
    if (busy) return;
    setBusy(true);
    onError("");
    setAttachmentMessage("");
    try {
      await action();
    } catch (error) {
      const detail = typeof error === "object" && error && "message" in error
        ? String(error.message)
        : "تعذّرت معالجة المرفق.";
      setAttachmentMessage(detail);
      onError(detail);
    } finally {
      setBusy(false);
    }
  }

  return (
    <details open={defaultOpen || undefined} className="rounded-lg border border-slate-200 p-3" onToggle={event => {
      if (event.currentTarget.open && files === null && !attachmentMessage) void run(list);
    }}>
      <summary className="cursor-pointer font-medium">المرفقات</summary>
      <div className="mt-3 grid gap-2">
        {(files !== null || attachmentMessage) && <button type="button" className={financeSecondary} disabled={busy}
          onClick={() => void run(list)}>تحديث المرفقات</button>}
        {(busy || attachmentMessage) && <p role="status">{busy ? "جارٍ معالجة المرفق..." : attachmentMessage}</p>}
        {files?.length === 0 && <p>لا توجد مرفقات.</p>}
        {files?.map((name, index) => (
          <button key={name} type="button" className={financeSecondary} disabled={busy} onClick={() => void run(async () => {
            const { data, error } = await supabase.storage.from(bucket)
              .createSignedUrl(`${folder}/${name}`, 60);
            if (error) throw error;
            const link = document.createElement("a");
            link.href = data.signedUrl;
            link.target = "_blank";
            link.rel = "noopener noreferrer";
            link.click();
          })}>
            فتح المرفق {index + 1} ({name.split(".").pop()})
          </button>
        ))}
        <label>
          رفع فاتورة أو إيصال
          <input
            className={field}
            type="file"
            accept="application/pdf,image/jpeg,image/png"
            disabled={busy}
            onChange={event => {
              const file = event.target.files?.[0];
              event.target.value = "";
              if (!file) return;
              void run(async () => {
                const extensions: Record<string, string> = {
                  "application/pdf": "pdf",
                  "image/jpeg": "jpg",
                  "image/png": "png",
                };
                const extension = extensions[file.type];
                if (!extension || file.size > 10485760) {
                  throw new Error("يرجى اختيار PDF أو JPG أو PNG بحجم لا يتجاوز 10 ميغابايت.");
                }
                const path = `${folder}/${crypto.randomUUID()}.${extension}`;
                const { data, error } = await supabase.storage.from(bucket)
                  .upload(path, file, { contentType: file.type, upsert: false });
                if (error) throw new Error(`فشل رفع المرفق: ${error.message}`);
                if (data?.path !== path) {
                  throw new Error("لم يؤكد Supabase مسار الملف المرفوع.");
                }

                const verification = await supabase.storage.from(bucket)
                  .createSignedUrl(path, 60);
                if (verification.error || !verification.data?.signedUrl) {
                  throw new Error(
                    `استلم Supabase الملف لكن تعذّر تأكيد فتحه للسجل ${id}: ` +
                    (verification.error?.message ?? "لم يُرجع رابطًا للملف.")
                  );
                }
                setAttachmentMessage("تم رفع المرفق.");
                try {
                  await list();
                } catch {
                  setAttachmentMessage("تم رفع المرفق. تعذّر تحديث القائمة. اضغطي على تحديث المرفقات.");
                }
              });
            }}
          />
        </label>
      </div>
    </details>
  );
}
