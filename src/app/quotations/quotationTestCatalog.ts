type QuotationTest = {
  name: string;
  methods: string[];
};

export const quotationTests: QuotationTest[] = [
  {
    name: "دراسة جيوتقنية لميكانيكا التربة وتوصيات الأساسات (الجسات)",
    methods: ["ASTM D2487 & D2216 & D4318 & D6913"],
  },
  {
    name: "متابعة الخرسانة بالموقع وقياس الهبوط ودرجة الحرارة ومقاومة الضغط بعد 7 +28 يوم",
    methods: ["ASTM C143 & C1064& C109"],
  },
  {
    name: "ساندكون اختبار الدمك",
    methods: ["ASTM D1556", "AASHTO T190-14"],
  },
  {
    name: "قياس نسبة الدمك ومحتوي المياه لطبقة الردم او الاحلال –EDG device",
    methods: ["ASTM D7830"],
  },
  {
    name: "صلاحية تربة البروكتور المعدل وحدود اتربرج وتدرج حبيبي وتصنيف",
    methods: ["ASTM D1557& D6913 && D4318"],
  },
  {
    name: "صلاحية تربة نسبة تحمل كاليفورينا C.B.R",
    methods: ["ASTM D1883"],
  },
  {
    name: "مطرقة الارتداد (شميدت همر) للخرسانة لتقدير مقاومة الانضغاط",
    methods: ["ASTM C805"],
  },
  {
    name: "اختبار التراسونيك قياس السرعة فوق الصوتية للخرسانة-Ultrasonic Pulse Velocity Test للأعمدة والاسقف",
    methods: ["ASTM C597"],
  },
  {
    name: "اختبار القلب الخرساني –core test (قص وتجليخ ومعالجة وتعيين مقاومة الضغط أو جهد الكسر )",
    methods: ["ASTM C42 & ASTM C39 &\nACI 318"],
  },
  {
    name: "اختبار الشد و الضغط للحديد التسليح",
    methods: ["ASTM A615"],
  },
  {
    name: "قلب اسفلتي العدد (3 عينات على الأقل)",
    methods: ["AASHTO T230-68"],
  },
  {
    name: "استخلاص اسفلت ومارشال",
    methods: ["ASTM D6927\nASTM D2172"],
  },
  {
    name: "اختبار انضغاط وامتصاص الانترلوك",
    methods: ["ASTM C936"],
  },
  {
    name: "اختبار انضغاط وامتصاص بردروات خرسانية للطريق",
    methods: ["ASTM C39& C42& C174"],
  },
  {
    name: "فحص ومتابعة جوده الخرسانة الهبوط والحرارة",
    methods: ["ASTM C143 & C1064&C109"],
  },
  {
    name: "التحميل اللوحي للتربة– Plate Loading Test",
    methods: ["ASTM D1196 & BS 1377-9:2025"],
  },
  {
    name: "أي اعمال إضافية يتم الاتفاق عليها لاحقا",
    methods: [],
  },
  {
    name: "اختبار الدمك وسمك البلاطة للاسفلت- Core",
    methods: ["AASHTO T230-68"],
  },
  {
    name: "التحليل الكيميائي للمياه (PH-CL-SO4)",
    methods: ["ASTM D512 ,D516 & BS1377"],
  },
  {
    name: "التحليل الكيميائي للتربة الزراعية تدرج + تركيز العناصر والاملاح",
    methods: ["ASTM D7928"],
  },
  {
    name: "متابعة الاسفلت بالموقع (5 ساعات)",
    methods: [],
  },
];

const legacyMethods = [
  "ASTM C39", "ASTM C805", "ASTM D1556", "ASTM D1557",
  "ASTM D1883", "ASTM D2216", "ASTM D7830", "AASHTO T 191",
];

const savedMethods = [...new Set([
  ...legacyMethods,
  ...quotationTests.flatMap(test => test.methods),
])].sort((a, b) => b.length - a.length);

export function quotationTestOptions(name: string, savedMethod: string) {
  const test = quotationTests.find(entry => entry.name === name);
  const methods = test?.methods ?? legacyMethods;
  return {
    test,
    methods: savedMethod && !methods.includes(savedMethod) ? [...methods, savedMethod] : methods,
  };
}

export function defaultQuotationMethod(testName: string) {
  const test = quotationTests.find(entry => entry.name === testName);
  return test?.methods.length === 1 ? test.methods[0] : "";
}

export function readQuotationMethod(text: string) {
  const normalized = text.replace(/\r\n/g, "\n");
  const method = savedMethods.find(value => normalized === value || normalized.startsWith(value + "\n"));
  return method
    ? { method, notes: normalized.slice(method.length + 1) }
    : { method: "", notes: text };
}
