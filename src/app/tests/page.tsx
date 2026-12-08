"use client";

import BackButton from "@/components/BackButton";
import ExcelDownload from "@/components/ExcelDownload";
import { useLanguage } from "@/components/LanguageProvider";
import { allExcelRows, excelBranchName } from "@/lib/excelExport";
import { useUiText } from "@/lib/uiText";
import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import ProtectedRoute from "@/components/ProtectedRoute";
import AddTestModal from "@/components/AddTestModal";
import { supabase } from "@/lib/supabase";
import { getSavedUser } from "@/lib/auth";

export default function TestsPage() {
  const ui = useUiText();
  const { language } = useLanguage();
  const router = useRouter();
  const [tests, setTests] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [openModal, setOpenModal] = useState(false);
  const [selectedTest, setSelectedTest] = useState<any>(null);
  const [currentRole, setCurrentRole] = useState<string | null>(null);

  const canEdit = Boolean(currentRole) && currentRole !== "technical_manager";
  const canDelete = Boolean(currentRole) && currentRole !== "technical_manager";

  useEffect(() => {
    loadTests();
  }, []);

  function testsQuery(user: NonNullable<ReturnType<typeof getSavedUser>>) {
    const query = supabase.from("tests").select("*").order("test_name").order("id");
    return user.role === "branch_manager" ? query.eq("branch_id", Number(user.branch_id)) : query;
  }

  async function testSheets() {
    const user = getSavedUser();
    if (!user || (user.role === "branch_manager" && !user.branch_id)) throw new Error("Missing test scope");
    const query = testsQuery(user);
    const [branchName, rows] = await Promise.all([
      excelBranchName(language === "ar"),
      allExcelRows((from, to) => query.range(from, to)),
    ]);
    const l = (ar: string, en: string) => language === "ar" ? ar : en;
    return [{
      name: l("الاختبارات", "Tests"),
      headers: [l("رقم الاختبار", "Test ID"), l("اسم الاختبار", "Test name"),
        l("التصنيف", "Category"), l("المواصفة", "Standard"), l("الوحدة", "Unit"), l("الفرع", "Branch")],
      rows: rows.map(row => [String(row.id), row.test_name, row.category, row.standard, row.unit, branchName(row.branch_id)]),
    }];
  }

  async function loadTests() {
    setLoading(true);
    try {
      const currentUser = getSavedUser();
      console.log("CURRENT USER:", currentUser);
      if (!currentUser) {
        setCurrentRole(null);
        router.push("/");
        return;
      }

      setCurrentRole(currentUser.role?.trim().toLowerCase() || null);

      if (currentUser.role === "branch_manager" && !currentUser.branch_id) {
        alert(ui("مدير الفرع غير مرتبط بأي فرع."));
        setTests([]);
        return;
      }

      const { data, error } = await testsQuery(currentUser);
      if (error) {
        console.error("LOAD TESTS ERROR:", error);
        alert(error.message);
        setTests([]);
        return;
      }

      setTests(data || []);
      console.log("TESTS FILTER:", {
        role: currentUser.role,
        branch_id: currentUser.branch_id,
        count: data?.length || 0,
      });
    } catch (error: any) {
      console.error("LOAD TESTS EXCEPTION:", error);
      alert(error?.message || ui("حدث خطأ أثناء تحميل الاختبارات."));
      setTests([]);
    } finally {
      setLoading(false);
    }
  }

  function editTest(test: any) {
    const currentUser = getSavedUser();
    if (!currentUser || !currentUser.role?.trim()) {
      alert(ui("لم يتم التعرف على المستخدم الحالي."));
      return;
    }
    if (currentUser.role.trim().toLowerCase() === "technical_manager") {
      alert(ui("المدير الفني غير مخوّل بتعديل الفحوصات."));
      return;
    }
    setSelectedTest(test);
    setOpenModal(true);
  }

  async function deleteTest(id: number) {
    const currentUser = getSavedUser();
    if (!currentUser) {
      alert(ui("لم يتم التعرف على المستخدم الحالي."));
      return;
    }
    if (currentUser.role?.trim().toLowerCase() === "technical_manager") {
      alert(ui("المدير الفني غير مخوّل بحذف الفحوصات."));
      return;
    }

    if (currentUser.role === "branch_manager") {
      const test = tests.find((item) => Number(item.id) === Number(id));
      if (!test) {
        alert(ui("الاختبار غير موجود."));
        return;
      }
      if (
        !currentUser.branch_id ||
        Number(test.branch_id) !== Number(currentUser.branch_id)
      ) {
        alert(ui("لا يمكنك حذف اختبار تابع لفرع آخر."));
        return;
      }
    }

    const confirmDelete = confirm(ui("هل أنت متأكد من حذف هذا الاختبار؟"));
    if (!confirmDelete) return;

    let query = supabase.from("tests").delete().eq("id", id);
    if (currentUser.role === "branch_manager") {
      query = query.eq("branch_id", Number(currentUser.branch_id));
    }

    const { error } = await query;
    if (error) {
      console.error("DELETE TEST ERROR:", error);
      alert(error.message);
      return;
    }
    await loadTests();
  }

  return (
    <ProtectedRoute>
      <div className="p-8 min-h-screen bg-gray-100">
        <div className="max-w-6xl mx-auto">
          <div className="mb-6 flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-3">
              <BackButton onClick={() => {
                  if (window.history.length > 1) {
                    router.back();
                  } else {
                    router.push("/dashboard");
                  }
                }} />
              <div>
                <h1 className="text-3xl font-bold text-blue-900">{ui("Tests")}</h1>
                <p className="text-gray-600 mt-2">
                  {getSavedUser()?.role === "branch_manager"
                    ? ui("Manage tests for your branch")
                    : ui("Manage all laboratory tests")}
                </p>
              </div>
            </div>
            <div className="flex flex-wrap items-start gap-2">
              <ExcelDownload file="tests" sheets={testSheets} disabled={loading || tests.length === 0} />
              <button
                onClick={() => {
                  setSelectedTest(null);
                  setOpenModal(true);
                }}
                className="bg-blue-700 hover:bg-blue-800 text-white px-5 py-2 rounded-lg"
              >
                {ui("+ Add Test")}
              </button>
            </div>
          </div>

          {loading ? (
            <div className="bg-white rounded-xl shadow p-6 text-center">
              {ui("Loading...")}
            </div>
          ) : tests.length === 0 ? (
            <div className="bg-white rounded-xl shadow p-6 text-center text-gray-500">
              {ui("No tests found")}
            </div>
          ) : (
            <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
              {tests.map((test) => (
                <div key={test.id} className="bg-white rounded-xl shadow p-5">
                  <div className="flex justify-between items-start">
                    <div>
                      <h2 className="text-xl font-semibold text-gray-800">
                        {test.test_name}
                      </h2>
                      <p className="text-sm text-gray-500 mt-1">
                        {ui("Test ID:")} {test.id}
                      </p>
                      {test.category && (
                        <p className="text-sm text-gray-500 mt-1">
                          {ui("Category:")} {test.category}
                        </p>
                      )}
                      {test.standard && (
                        <p className="text-sm text-gray-500">
                          {ui("Standard:")} {test.standard}
                        </p>
                      )}
                      {test.unit && (
                        <p className="text-sm text-gray-500">{ui("Unit:")} {test.unit}</p>
                      )}
                    </div>
                    <span className="bg-blue-100 text-blue-800 text-xs px-3 py-1 rounded-full">
                      {ui("Active")}
                    </span>
                  </div>

                  {(canEdit || canDelete) && (
                    <div className="flex gap-2 mt-6">
                      {canEdit && (
                        <button
                          onClick={() => editTest(test)}
                          className="flex-1 bg-yellow-500 hover:bg-yellow-600 text-white px-3 py-2 rounded-lg"
                        >
                          {ui("Edit")}
                        </button>
                      )}
                      {canDelete && (
                        <button
                          onClick={() => deleteTest(Number(test.id))}
                          className="flex-1 bg-red-600 hover:bg-red-700 text-white px-3 py-2 rounded-lg"
                        >
                          {ui("Delete")}
                        </button>
                      )}
                    </div>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>

        <AddTestModal
          open={openModal}
          test={selectedTest}
          onClose={() => {
            setOpenModal(false);
            setSelectedTest(null);
          }}
          onSaved={() => {
            loadTests();
          }}
        />
      </div>
    </ProtectedRoute>
  );
}
