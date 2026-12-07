import { supabase } from "@/lib/supabase";

export async function deleteAssignedTask(
  taskId: number,
  taskName: string,
  ui: (message: string) => string,
) {
  const confirmed = window.confirm(
    ui("هل أنت متأكد من حذف هذه المهمة نهائيًا؟")
    + "\n" + taskName
    + "\n" + ui("سيتم حذف المهمة نهائيًا مع سجلات نتائجها وصورها واعتماداتها ومسودة الجسات المرتبطة بها، إن وجدت."),
  );
  if (!confirmed) return false;

  try {
    const { data, error } = await supabase.rpc("admin_delete_assigned_task", {
      p_task_id: taskId,
    });
    if (error) throw error;
    if (data !== true) {
      window.alert(ui("المهمة غير موجودة. حدّثي قائمة المهام."));
      return false;
    }
    window.alert(ui("تم حذف المهمة بنجاح 🗑️"));
    return true;
  } catch (error) {
    const message = error && typeof error === "object" && "code" in error && ["23001", "23503"].includes(String(error.code))
      ? ui("تعذّر حذف المهمة بسبب سجل آخر مرتبط بها.")
      : error && typeof error === "object" && "message" in error
        ? String(error.message)
        : ui("لم يتم حذف المهمة. يرجى تحديث القائمة والتحقق من الصلاحية.");
    window.alert(ui("حدث خطأ أثناء حذف المهمة:\n") + message);
    return false;
  }
}
