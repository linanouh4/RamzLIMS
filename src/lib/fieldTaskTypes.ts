import { soilTaskType, soilTestingName } from "./soilTesting";

export const supplementaryFieldTests = {
  "rebound-hammer": { name: "اختبار مطرقة الارتداد", method: "ASTM C805" },
  "plate-load": { name: "اختبار التحميل اللوحي للتربة", method: "ASTM D1196" },
} as const;

type FieldTask = {
  id: number;
  test_type?: string | null;
  task_name?: string | null;
};

function fieldTaskType(task: Omit<FieldTask, "id">) {
  return task.test_type?.trim().toLowerCase()
    || (task.task_name?.trim().toLowerCase() === "field density" ? "field-density" : "");
}

export function fieldTaskDestination(task: FieldTask) {
  const type = fieldTaskType(task);
  const base = `/technician/tests/${task.id}`;
  switch (type) {
    case "concrete-strength":
      return { href: base, name: "فحص قوة عينات الخرسانة الأسمنتية", hasForm: true };
    case "field-density":
      return { href: `${base}/field-density`, name: "اختبار الكثافة الحقلية بطريقة المخروط الرملي", hasForm: true };
    case "electrical-density":
      return { href: `${base}/electrical-density`, name: "اختبار الكثافة بالجهاز الكهربائي", hasForm: true };
    case "soil-drilling":
      return { href: `/technician#task-${task.id}`, name: "جسات تربة", hasForm: false };
    case soilTaskType:
      return { href: `/technician#task-${task.id}`, name: soilTestingName, hasForm: false };
    case "rebound-hammer":
    case "plate-load":
      return { href: `/technician#task-${task.id}`, name: supplementaryFieldTests[type].name, hasForm: false };
    default:
      return { href: `/technician#task-${task.id}`, name: null, hasForm: false };
  }
}

export function canOpenConcreteForm(task: Omit<FieldTask, "id">, hasSavedConcreteTest: boolean) {
  const type = fieldTaskType(task);
  return type === "concrete-strength" || (type === "" && hasSavedConcreteTest);
}
