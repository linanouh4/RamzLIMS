export type VatMode = "inclusive" | "exclusive";

export const defaultCustomerResponsibilities = [
  "توفير المخططات الهندسية للمباني والقرار المساحي إذا أمكن من طرفكم وتحديد مواقعها.",
  "توفير مساعد أو عامل أثناء الاختبار، مع إبلاغنا بموعد الاختبار قبل 24 ساعة.",
].join("\n");

export const defaultQuotationConditions = [
  "مدة صلاحية هذا العرض خلال شهر من تاريخه.",
  "في حالة موافقتكم على هذا العرض يرجى التكرم بتزويدنا بأمر شراء من شركتكم الموقرة.",
  "تحتفظ شركة رمز الإمارات بحقها في الاحتفاظ بالتقارير أو إيقاف تقديم الخدمات إذا تأخر العميل في سداد الفواتير المستحقة خلال فترة السداد المتفق عليها في البند التالي.",
  "يجب تسديد 100% من الفاتورة في غضون 10 أيام كحد أقصى من تاريخ إصدار الفاتورة، ومبلغ تأمين عند البدء في تنفيذ الأعمال بنسبة 50% من قيمة الفاتورة.",
].join("\n");

export function quotationLineAmount(
  quantity: string | number,
  price: string | number
) {
  const q = Math.round(Number(quantity) * 1000);
  const p = Math.round(Number(price) * 1000);

  if (!Number.isSafeInteger(q) || !Number.isSafeInteger(p) ||
      q < 0 || p < 0) return 0;

  return Number(
    (BigInt(q) * BigInt(p) + BigInt(5000)) / BigInt(10000)
  ) / 100;
}

export function quotationAmounts(
  amount: number,
  mode?: VatMode | null | ""
) {
  const cents = Math.round(amount * 100);

  const vat = mode === "inclusive"
    ? Math.round(cents * 15 / 115)
    : mode === "exclusive"
      ? Math.round(cents * 15 / 100)
      : 0;

  return {
    subtotal: (mode === "inclusive" ? cents - vat : cents) / 100,
    vat: vat / 100,
    total: (mode === "exclusive" ? cents + vat : cents) / 100,
  };
}