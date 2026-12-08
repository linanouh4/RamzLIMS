import { allExcelRows } from "@/lib/excelExport";
import { supabase } from "@/lib/supabase";

export const externalPaymentLabels = {
  paid: "مدفوع",
  partial: "مدفوع جزئيًا",
  unpaid: "غير مدفوع",
  unknown: "السعر غير محدد",
  free: "بدون مقابل",
} as const;

export type ExternalPayment = {
  request_id: number;
  branch_id: number;
  request_no: string;
  customer_name: string;
  request_date: string;
  price_sar: number | null;
  billed_sar: number;
  paid_sar: number;
  remaining_sar: number | null;
  payment_status: keyof typeof externalPaymentLabels;
};

export function loadExternalTestPayments(month: string | null, project: number | null = null) {
  const query = supabase.rpc("external_test_payment_summary", { p_month: month, p_project_id: project })
    .order("request_date", { ascending: false }).order("request_id", { ascending: false });
  return allExcelRows<ExternalPayment>((from, to) => query.range(from, to));
}

const priceFormat = new Intl.NumberFormat("ar-SA", { style: "currency", currency: "SAR" });

export function formatExternalAmount(amount: number | string | null | undefined) {
  return amount == null ? "—" : priceFormat.format(Number(amount));
}

export function loadExternalDirectPayments(projectId: number) {
  const query = supabase.from("external_test_direct_payments").select("request_id,amount")
    .eq("project_id", projectId).is("voided_at", null).order("id");
  return allExcelRows<{ request_id: number; amount: number }>((from, to) => query.range(from, to));
}
