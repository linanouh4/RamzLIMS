"use client";

import { needsFieldEntry } from "@/lib/fieldTaskTypes";
import BackButton from "@/components/BackButton";
import { useUiText } from "@/lib/uiText";
import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { supabase } from "@/lib/supabase";
import ProtectedRoute from "@/components/ProtectedRoute";

export default function TechnicianTasksPage() {
  const ui = useUiText();
  const router = useRouter();

  const [tasks, setTasks] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    loadTasks();
  }, []);

  async function loadTasks() {
    try {
      setLoading(true);

      const savedUser = localStorage.getItem("user");

      if (!savedUser) {
        setLoading(false);
        return;
      }

      const user = JSON.parse(savedUser);

      const { data, error } = await supabase
        .from("tasks")
        .select("*")
        .eq("technician_id", user.id)
        .order("id", { ascending: false });

      if (error) {
        console.log("TASKS ERROR:", error);
        alert(error.message);
        return;
      }

      setTasks(data || []);
    } catch (error) {
      console.log("LOAD TASKS ERROR:", error);
    } finally {
      setLoading(false);
    }
  }

  return (
    <ProtectedRoute>
      <div className="p-4 sm:p-6">
<BackButton onClick={() => router.back()} />
        <h1 className="text-3xl font-bold mb-6">
          {ui("🛠️ مهامي")}
        </h1>

        {loading ? (
          <div className="bg-white p-6 rounded-xl shadow">
            {ui("جاري تحميل المهام...")}
          </div>
        ) : tasks.length === 0 ? (
          <div className="bg-white p-6 rounded-xl shadow text-gray-500">
            {ui("لا توجد مهام مسندة إليك حاليًا.")}
          </div>
        ) : (
          <div className="space-y-4">

            {tasks.map((task) => (
              <div
                key={task.id}
                className="ramz-task-card bg-white border rounded-xl p-4 shadow sm:p-5"
              >

                <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">

                  <div>

                    <h2 className="text-xl font-bold">
                      {task.task_name}
                    </h2>

                    <p className="text-gray-600 mt-2">
                      {task.task_description || ui("لا يوجد وصف للمهمة")}
                    </p>

                    <div className="mt-3 flex flex-wrap gap-3 text-sm">

                      <span>
                        {ui("🆔 المهمة:")} {task.branch_task_number ?? "—"}
                      </span>

                      <span>
                        📅 {task.assigned_date || "-"}
                      </span>

                    </div>

                    <p className="mt-2 text-sm">
                      {ui("الحالة:")}
                      <span className="font-semibold mr-2">
                        {ui(task.status || "بانتظار البدء")}
                      </span>
                    </p>

                  </div>

                  <button
  onClick={() => {
    if (needsFieldEntry(task.test_type)) { router.push("/technician"); } else if (task.test_type === "electrical-density") { router.push(`/technician/tests/${task.id}/electrical-density`); } else if (task.test_type === "field-density" || task.task_name === "Field Density") {
      router.push(`/technician/tests/${task.id}/field-density`);
    } else {
      router.push(`/technician/tests/${task.id}`);
    }
  }}
  className="bg-blue-700 hover:bg-blue-800 text-white px-5 py-2 rounded-lg"
>
  {task.test_type === "soil-drilling" ? "فتح مهمة الجسات / Open drilling task" : ui("فتح الفحص")}
</button>
                </div>

              </div>
            ))}

          </div>
        )}

      </div>
    </ProtectedRoute>
    
  );
}