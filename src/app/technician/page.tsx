"use client";

import { fieldTaskDestination } from "@/lib/fieldTaskTypes";
import BackButton from "@/components/BackButton";
import { useUiText } from "@/lib/uiText";
import { useEffect, useRef, useState } from "react";
import ProtectedRoute from "@/components/ProtectedRoute";
import { supabase } from "@/lib/supabase";
import { getSavedUser } from "@/lib/auth";
import { useRouter } from "next/navigation";
import Sidebar from "@/components/Sidebar";
type Task = {
  branch_task_number?: number | null;
  test_type?: string | null;
id: number;
task_name: string;
task_description?: string | null;
priority?: string | null;
status?: string | null;
technician_id?: number | string | null;
started_at?: string | null;
arrival_time?: string | null;
completed_at?: string | null;
field_result?: string | null;
field_notes?: string | null;
};

type TaskImage = {
id: number;
task_id: number;
image_url: string;
};
export default function TechnicianPage() {
  const ui = useUiText();
const router = useRouter();
const [tasks, setTasks] = useState<Task[]>([]);
const [taskImages, setTaskImages] = useState<TaskImage[]>([]);
const [printingTask, setPrintingTask] = useState<number | null>(null);
const [uploading, setUploading] = useState(false);
const scrolledTask = useRef("");

useEffect(() => {
  const anchor = window.location.hash.slice(1);
  if (!/^task-[1-9]\d*$/.test(anchor) || scrolledTask.current === anchor) return;
  const taskCard = document.getElementById(anchor);
  if (taskCard) {
    scrolledTask.current = anchor;
    taskCard.scrollIntoView({ block: "start" });
  }
}, [tasks]);

const user = getSavedUser();

useEffect(() => {
loadTasks();
}, []);

async function loadTasks() {
if (!user) return;

const { data, error } = await supabase
  .from("tasks")
  .select("*")
  .order("id", { ascending: false });

if (error) {
  console.error("LOAD TASKS ERROR:", error);
  return;
}

const loadedTasks = (data || []) as Task[];
console.log("TECHNICIAN TASKS:", data);
setTasks(loadedTasks);

const images: TaskImage[] = [];

for (const task of loadedTasks) {
  const { data: taskImagesData, error: imagesError } =
    await supabase
      .from("task_images")
      .select("*")
      .eq("task_id", task.id);

  if (!imagesError && taskImagesData) {
    images.push(...(taskImagesData as TaskImage[]));
  }
}

setTaskImages(images);
}

async function loadTaskImages(taskId: number) {
const { data, error } = await supabase
.from("task_images")
.select("*")
.eq("task_id", taskId);

if (error) {
  console.error("LOAD TASK IMAGES ERROR:", error);
  return;
}

setTaskImages((prev) => {
  const otherImages = prev.filter(
    (img) => img.task_id !== taskId
  );

  return [
    ...otherImages,
    ...((data || []) as TaskImage[]),
  ];
});

}

async function startTask(taskId: number) {
const { error } = await supabase
.from("tasks")
.update({
status: "جاري التنفيذ",
started_at: new Date().toISOString(),
})
.eq("id", taskId);

if (error) {
  alert(error.message);
  return;
}

await loadTasks();

}
async function confirmArrival(taskId: number) {
  if (!navigator.geolocation) {
    alert(ui("المتصفح لا يدعم تحديد الموقع"));
    return;
  }

  navigator.geolocation.getCurrentPosition(
    async (position) => {
      const latitude = position.coords.latitude;
      const longitude = position.coords.longitude;

      console.log("TECHNICIAN LOCATION:", {
        latitude,
        longitude,
      });

      const { error } = await supabase
        .from("tasks")
        .update({
          status: "تم الوصول للموقع",
          arrival_time: new Date().toISOString(),
          arrival_latitude: latitude,
          arrival_longitude: longitude,
        })
        .eq("id", taskId);

      if (error) {
        console.error("CONFIRM ARRIVAL ERROR:", error);
        alert(error.message);
        return;
      }

      alert(ui("تم تأكيد الوصول وتسجيل الموقع 📍"));

      await loadTasks();
    },
    (error) => {
      console.error("LOCATION ERROR:", error);

      if (error.code === 1) {
        alert(ui("يجب السماح بالوصول إلى الموقع لتأكيد الوصول"));
      } else if (error.code === 2) {
        alert(ui("تعذر تحديد موقعك الحالي"));
      } else if (error.code === 3) {
        alert(ui("انتهى وقت الحصول على الموقع، حاول مرة أخرى"));
      } else {
        alert(ui("حدث خطأ أثناء تحديد الموقع"));
      }
    },
    {
      enableHighAccuracy: true,
      timeout: 15000,
      maximumAge: 0,
    }
  );
}

async function saveFieldResult(
taskId: number,
result: string,
notes: string
) {
const { error } = await supabase
.from("tasks")
.update({
field_result: result,
field_notes: notes,
status: "تم الإنجاز",
completed_at: new Date().toISOString(),
})
.eq("id", taskId);

if (error) {
  alert(error.message);
  return;
}

alert(ui("تم حفظ نتيجة الفحص"));

await loadTasks();

}

async function uploadImage(
event: React.ChangeEvent<HTMLInputElement>,
taskId: number
) {
const file = event.target.files?.[0];

if (!file) return;

setUploading(true);

try {
  const fileExt = file.name.split(".").pop() || "jpg";

  const fileName = `${Date.now()}-${Math.random()
    .toString(36)
    .substring(2)}.${fileExt}`;

  const { error: uploadError } = await supabase.storage
    .from("task-images")
    .upload(fileName, file);

  if (uploadError) {
    alert(uploadError.message);
    return;
  }

  const { data } = supabase.storage
    .from("task-images")
    .getPublicUrl(fileName);

  if (!data?.publicUrl) {
    alert(ui("تعذر الحصول على رابط الصورة"));
    return;
  }

  const { data: insertedData, error: dbError } =
    await supabase
      .from("task_images")
      .insert({
        task_id: taskId,
        image_url: data.publicUrl,
      })
      .select();

  console.log("INSERT RESULT:", insertedData);
  console.log("INSERT ERROR:", dbError);

  if (dbError) {
    alert(dbError.message);
    return;
  }

  alert(ui("تم رفع الصورة بنجاح"));

  await loadTaskImages(taskId);

  event.target.value = "";
} catch (error) {
  console.error("UPLOAD IMAGE ERROR:", error);
  alert(ui("حدث خطأ أثناء رفع الصورة"));
} finally {
  setUploading(false);
}

}

function printTask(taskId: number) {
setPrintingTask(taskId);

setTimeout(() => {
  window.print();

  setTimeout(() => {
    setPrintingTask(null);
  }, 500);
}, 100);

}
return (
  <ProtectedRoute>
    <main className="ramz-dashboard flex min-h-screen flex-col lg:flex-row">

      <Sidebar user={user} />

      <section className="min-w-0 flex-1 p-4 sm:p-6">

      <BackButton onClick={() => router.back()} />

      <h1 className="text-2xl font-bold sm:text-3xl">
        {ui("👷 Technician Dashboard")}
      </h1>

    <div className="mt-6 grid grid-cols-1 md:grid-cols-3 gap-4">

      <div className="min-w-0 rounded-xl bg-white p-3 shadow sm:p-5 md:col-span-3">

        {tasks.length === 0 ? (

          <p className="text-gray-500">
            {ui("لا توجد مهام حالياً")}
          </p>

        ) : (

          <div className="space-y-4">

            {tasks.map((task) => {
              const destination = fieldTaskDestination(task);
              return (

              <div
                key={task.id}
                id={`task-${task.id}`}
                className={`ramz-task-card scroll-mt-20 bg-white rounded-xl shadow p-4 sm:p-5 ${
                  printingTask !== null &&
                  printingTask !== task.id
                    ? "hidden print:hidden"
                    : ""
                }`}
              >

                <h3 className="font-bold text-lg">
                  {task.task_name}
                </h3>

                {destination.name && <p className="mt-1 text-sm text-slate-700">{ui(destination.name)}</p>}

                <p className="text-gray-600 mt-1">
                  {task.task_description ||
                    ui("لا يوجد وصف للمهمة")}
                </p>

                <p className="text-sm text-blue-700 mt-2">
                  {ui("الأولوية:")} {ui(task.priority || "عادي")}
                </p>

                <p className="text-sm text-green-700">
                  {ui("الحالة:")} {ui(task.status || "بانتظار البدء")}
                </p>

                <p className="text-sm text-gray-500 mt-1">
                  {ui("🆔 رقم المهمة:")} {task.branch_task_number ?? "—"}
                </p>

                {task.status === "بانتظار البدء" ? (

                  <button
                    onClick={() => startTask(task.id)}
                    className="bg-blue-700 hover:bg-blue-800 text-white px-4 py-2 rounded-lg mt-4"
                  >
                    {ui("▶️ بدء المهمة")}
                  </button>

                ) : task.status === "جاري التنفيذ" ? (

                  <button
                    onClick={() => confirmArrival(task.id)}
                    className="bg-green-600 hover:bg-green-700 text-white px-4 py-2 rounded-lg mt-4"
                  >
                    {ui("📍 تأكيد الوصول")}
                  </button>

                ) : task.status === "تم الوصول للموقع" ? (

                  <div className="space-y-3 mt-4">

                    <label className="ramz-upload-button bg-purple-600 hover:bg-purple-700 text-white px-4 py-2 rounded-lg cursor-pointer block text-center">
                      {ui("📷 رفع صورة")}

                      <input
                        type="file"
                        accept="image/*"
                        className="sr-only"
                        disabled={uploading}
                        onChange={(e) =>
                          uploadImage(e, task.id)
                        }
                      />
                    </label>

                    {destination.hasForm && (
                      <a
                        href={destination.href}
                        className="bg-orange-600 hover:bg-orange-700 text-white px-4 py-2 rounded-lg block text-center"
                      >
                        {ui("🧪 تعبئة نموذج الفحص")}
                      </a>
                    )}

                    {/* اختصاص الجسات: الصور فقط */}
{task.test_type !== "soil-drilling" && (
  <>
    <input
                      id={`result-${task.id}`}
                      placeholder={ui("نتيجة الفحص")}
                      defaultValue={
                        task.field_result || ""
                      }
                      className="border rounded-lg p-2 w-full"
                    />

                    <textarea
                      id={`notes-${task.id}`}
                      placeholder={ui("الملاحظات")}
                      defaultValue={
                        task.field_notes || ""
                      }
                      className="border rounded-lg p-2 w-full"
                    />
  </>
)}

                    <button
                      onClick={() => {
                        const resultElement =
                          document.getElementById(
                            `result-${task.id}`
                          ) as HTMLInputElement | null;
                        const notesElement =
                          document.getElementById(
                            `notes-${task.id}`
                          ) as HTMLTextAreaElement | null;
                        saveFieldResult(
                          task.id,
                          resultElement?.value || "",
                          notesElement?.value || ""
                        );
                      }}
                      className="bg-blue-700 hover:bg-blue-800 text-white px-4 py-2 rounded-lg"
                    >
                      {task.test_type === "soil-drilling" ? "إنهاء الجسات / Finish drilling" : ui("💾 حفظ النتيجة")}
                    </button>

                    <button
                      onClick={() =>
                        printTask(task.id)
                      }
                      className="bg-green-700 hover:bg-green-800 text-white px-4 py-2 rounded-lg"
                    >
                      {ui("🖨️ طباعة المهمة")}
                    </button>

                  </div>

                ) : (

                  <span className="bg-gray-200 text-gray-700 px-4 py-2 rounded-lg inline-block mt-4">
                    ✅ {ui(task.status)}
                  </span>

                )}

                <div className="flex flex-wrap gap-3 mt-4">

                  {taskImages
                    .filter(
                      (img) =>
                        img.task_id === task.id
                    )
                    .map((img) => (

                      <img
                        key={img.id}
                        src={img.image_url}
                        alt={ui("Task")}
                        className="w-32 h-32 object-cover rounded-lg"
                      />

                    ))}

                </div>

              </div>

              );
            })}

          </div>

        )}

      </div>

      <div className="bg-white rounded-xl shadow p-5">
        <h2 className="font-semibold">
          {ui("Site Visits")}
        </h2>

        <p className="text-gray-500 mt-2">
          {ui("No visits yet")}
        </p>
      </div>

      <div className="bg-white rounded-xl shadow p-5">
        <h2 className="font-semibold">
          {ui("Field Results")}
        </h2>

        <p className="text-gray-500 mt-2">
          {ui("No results yet")}
        </p>
      </div>

    </div>
        </section>
    </main>
  </ProtectedRoute>
);
}