import type { SheetData, SheetOptions } from "write-excel-file/browser";
import { supabase } from "@/lib/supabase";

type ExportCell = string | number | boolean | Date | null | undefined;
export type ExcelSheet = {
  name: string;
  headers: string[];
  rows: ExportCell[][];
};

export function workbookSheets(sheets: ExcelSheet[], rtl: boolean) {
  return sheets.map(sheet => {
    const header = sheet.headers.map(value => ({
      value, type: String, fontWeight: "bold" as const, backgroundColor: "#E1EDF9",
    }));
    const data: SheetData = [header, ...sheet.rows.map(row => row.map(value =>
      typeof value === "string" ? { value, type: String } : value
    ))];
    const options: SheetOptions<Blob> = {
      sheet: sheet.name,
      rightToLeft: rtl,
      stickyRowsCount: 1,
      dateFormat: "yyyy-mm-dd",
      columns: sheet.headers.map(value => ({ width: Math.max(16, Math.min(value.length + 6, 36)) })),
    };
    return { data, ...options };
  });
}

export function excelNumber(value: number | string | null | undefined) {
  if (value == null || value === "") return null;
  const numeric = Number(value);
  return Number.isFinite(numeric) ? numeric : null;
}

export function excelDay(value: string | null | undefined) {
  if (!value) return null;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return value;
  const day = new Date(`${value}T00:00:00Z`);
  return Number.isNaN(day.getTime()) ? value : day;
}

export function excelRiyadhTime(value: string | null | undefined) {
  if (!value) return null;
  const point = new Date(value);
  if (Number.isNaN(point.getTime())) return value;
  return new Intl.DateTimeFormat("sv-SE", {
    timeZone: "Asia/Riyadh", dateStyle: "short", timeStyle: "medium",
  }).format(point);
}

type Page<T> = { data: T[] | null; error: unknown };
export async function allExcelRows<T>(
  request: (from: number, to: number) => PromiseLike<Page<T>>,
) {
  const rows: T[] = [];
  for (;;) {
    const { data, error } = await request(rows.length, rows.length + 499);
    if (error) throw error;
    if (!data?.length) return rows;
    rows.push(...data);
  }
}

export async function excelRowsForIds<T>(
  ids: number[],
  request: (ids: number[], from: number, to: number) => PromiseLike<Page<T>>,
) {
  const rows: T[] = [];
  for (let i = 0; i < ids.length; i += 100) {
    const keys = ids.slice(i, i + 100);
    const batch = await allExcelRows((from, to) => request(keys, from, to));
    rows.push(...batch);
  }
  return rows;
}

export async function excelBranchName(ar: boolean) {
  const { data } = await supabase.from("branches").select("id,name");
  const names = new Map((data ?? []).map(row => [String(row.id), row.name]));
  return (id: number | string | null | undefined) => id == null ? null
    : names.get(String(id)) || `${ar ? "فرع" : "Branch"} ${id}`;
}
