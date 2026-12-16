export const soilTestingName = "فحص التربة";
export const soilTaskType = "soil-testing";

export const soilTests = [
  { name: "اختبار بروكتور المعدّل", method: "ASTM D1557" },
  { name: "نسبة تحمل كاليفورنيا (CBR)", method: "ASTM D1883" },
  { name: "حدود أتربرغ", method: "ASTM D4318" },
  { name: "التدرج الحبيبي للتربة بالغربلة", method: "ASTM D6913" },
  { name: "تصنيف التربة (USCS)", method: "ASTM D2487" },
  { name: "محتوى الرطوبة للتربة", method: "ASTM D2216" },
] as const;
