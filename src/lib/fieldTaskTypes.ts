export const supplementaryFieldTests = {
  "rebound-hammer": { name: "اختبار مطرقة الارتداد", method: "ASTM C805" },
  "plate-load": { name: "اختبار التحميل اللوحي للتربة", method: "ASTM D1196" },
} as const;

export function needsFieldEntry(type: string | null | undefined) {
  return type === "soil-drilling" || type === "rebound-hammer" || type === "plate-load";
}
