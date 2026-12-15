"use client";

import { useLanguage } from "@/components/LanguageProvider";
import { canEditOwnBranch, editableBranch } from "@/lib/branchManagerEdits";
import BackButton from "@/components/BackButton";
import ExcelDownload from "@/components/ExcelDownload";
import { allExcelRows, excelBranchName, excelRiyadhTime, excelRowsForIds } from "@/lib/excelExport";
import { useUiText } from "@/lib/uiText";
import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import ProtectedRoute from "@/components/ProtectedRoute";
import { supabase } from "@/lib/supabase";
import { getSavedUser } from "@/lib/auth";
import { getPreferredBranch } from "@/lib/branchPreference";

type CurrentUser = {
  id: number;
  role: string;
  branch_id: number | null;
};

type ProjectClient = {
  id: number;
  client_name: string;
  client_number: string | number | null;
  branch_id: number | null;
};

function normalizeClientSearch(value: string) {
  return value.normalize("NFKC")
    .replace(/[أإآٱ]/g, "ا")
    .replace(/[\u064B-\u065F\u0670ـ]/g, "")
    .replace(/[\u0660-\u0669\u06F0-\u06F9]/g, digit =>
      String(digit.charCodeAt(0) - (digit <= "\u0669" ? 0x0660 : 0x06f0)))
    .replace(/\s+/g, " ").trim().toLowerCase();
}

export default function ProjectsPage() {
  const { language } = useLanguage();
  const ui = useUiText();
  const router = useRouter();

  const [projects, setProjects] = useState<any[]>([]);
  const [clients, setClients] = useState<ProjectClient[]>([]);
  const [loading, setLoading] = useState(true);
  const [currentUser, setCurrentUser] =
    useState<CurrentUser | null>(null);

  const [projectName, setProjectName] = useState("");
  const [projectNumber, setProjectNumber] = useState("");
  const [location, setLocation] = useState("");
  const [status, setStatus] = useState("Active");
  const [description, setDescription] = useState("");
  const [clientId, setClientId] = useState("");
  const [clientSearch, setClientSearch] = useState("");
  const [editingProject, setEditingProject] = useState<{
    id: number; branchId: number | null; originalClientId: string;
  } | null>(null);
  const [savingEdit, setSavingEdit] = useState(false);

  const adminCanEdit = currentUser?.role.trim().toLowerCase() === "admin";
  const clientQuery = normalizeClientSearch(clientSearch);
  const eligibleClients = editingProject ? clients.filter(client => client.branch_id === editingProject.branchId) : clients;
  const matchingClients = clientQuery ? eligibleClients.filter(client =>
    normalizeClientSearch(client.client_name ?? "").includes(clientQuery)
    || normalizeClientSearch(String(client.client_number ?? "")).includes(clientQuery)) : eligibleClients;
  const selectedClient = clients.find(client => String(client.id) === clientId);
  const clientOptions = selectedClient && !matchingClients.includes(selectedClient)
    ? [selectedClient, ...matchingClients] : matchingClients;

  function clearProjectForm() {
    setEditingProject(null);
    setProjectName("");
    setProjectNumber("");
    setLocation("");
    setStatus("Active");
    setDescription("");
    setClientId("");
    setClientSearch("");
  }

  function startProjectEdit(project: {
    id: number; branch_id: number | null; project_name: string; project_number: string | null;
    location: string | null; project_status: string; description: string | null; client_id: number | null;
  }) {
    if (savingEdit || (!adminCanEdit && !canEditOwnBranch(currentUser, project.branch_id))) return;
    const originalClientId = project.client_id?.toString() ?? "";
    setEditingProject({ id: project.id, branchId: project.branch_id, originalClientId });
    setProjectName(project.project_name);
    setProjectNumber(project.project_number ?? "");
    setLocation(project.location ?? "");
    setStatus(project.project_status);
    setDescription(project.description ?? "");
    setClientId(originalClientId);
    setClientSearch("");
    document.getElementById("project-editor")?.scrollIntoView({ block: "start" });
  }

  async function saveProjectEdit() {
    if (savingEdit || !editingProject || (!adminCanEdit && !canEditOwnBranch(currentUser, editingProject.branchId))) return;
    const keepsOriginalClient = adminCanEdit && clientId === editingProject.originalClientId;
    if (!projectName.trim() || (!keepsOriginalClient && !eligibleClients.some(client => String(client.id) === clientId))) {
      alert(ui("يرجى إدخال اسم المشروع واختيار عميل من الفرع نفسه."));
      return;
    }

    setSavingEdit(true);
    try {
      const fields = {
        project_name: projectName.trim(), project_number: projectNumber.trim(),
        location: location.trim(), project_status: status, description: description.trim(),
        client_id: clientId ? Number(clientId) : null,
      };
      const { error } = adminCanEdit
        ? await supabase.rpc("admin_update_project", {
            p_project_id: editingProject.id, p_fields: fields,
            p_expected_client_id: editingProject.originalClientId ? Number(editingProject.originalClientId) : null,
          })
        : await supabase.from("projects").update(fields)
            .eq("id", editingProject.id).eq("branch_id", editingProject.branchId).select("id").single();
      if (error) throw error;
      clearProjectForm();
      await loadProjects(currentUser ?? undefined);
    } catch (error) {
      alert(error && typeof error === "object" && "message" in error ? String(error.message) : ui("تعذّر حفظ التعديل."));
    } finally {
      setSavingEdit(false);
    }
  }

  useEffect(() => {
    initializePage();
  }, []);

  // =========================
  // INITIALIZE
  // =========================

  async function initializePage() {
    setLoading(true);

    try {
      const savedUser = getSavedUser();

      if (!savedUser) {
        router.push("/");
        return;
      }

      const userId = Number(savedUser.id);

      if (!userId) {
        alert(ui("بيانات المستخدم الحالي غير صحيحة"));
        return;
      }

      const {
        data: userData,
        error: userError,
      } = await supabase
        .from("users")
        .select("id, role, branch_id")
        .eq("id", userId)
        .single();

      if (userError || !userData) {
        console.error(
          "LOAD CURRENT USER ERROR:",
          userError
        );

        alert(
          ui("تعذر تحميل بيانات المستخدم:\n") +
            (userError?.message ||
              ui("المستخدم غير موجود"))
        );

        return;
      }

      const current: CurrentUser = {
        id: Number(userData.id),

        role: String(userData.role || "")
          .trim()
          .toLowerCase(),

        branch_id:
          userData.branch_id !== null &&
          userData.branch_id !== undefined
            ? Number(userData.branch_id)
            : null,
      };

      setCurrentUser(current);

      console.log("CURRENT USER:", current);

      // مهم:
      // ننتظر معرفة المستخدم أولًا
      // ثم نحمل العملاء والمشاريع حسب الفرع.

      await loadClients(current);
      await loadProjects(current);
    } catch (error: any) {
      console.error(
        "PROJECTS PAGE ERROR:",
        error
      );

      alert(
        ui("حدث خطأ أثناء تحميل الصفحة:\n") +
          (error?.message || ui("خطأ غير معروف"))
      );
    } finally {
      setLoading(false);
    }
  }

  // =========================
  // LOAD CLIENTS
  // =========================

  async function loadClients(
    current: CurrentUser
  ) {
    try {
      let query = supabase
        .from("clients")
        .select("id, client_name, branch_id, client_number")
        .order("client_name", {
          ascending: true,
        }).order("id");

      // ADMIN يشوف جميع العملاء
      // مدير الفرع يشوف عملاء فرعه فقط

      if (current.role !== "admin") {
        if (current.branch_id === null) {
          alert(
            ui("المستخدم الحالي غير مرتبط بأي فرع.")
          );

          setClients([]);
          return;
        }

        query = query.eq(
          "branch_id",
          current.branch_id
        );
      }

      const data = await allExcelRows<ProjectClient>((from, to) => query.range(from, to));
      setClients(data);
    } catch (error: any) {
      console.error(
        "LOAD CLIENTS EXCEPTION:",
        error
      );

      alert(
        ui("حدث خطأ أثناء تحميل العملاء:\n") +
          (error?.message || ui("خطأ غير معروف"))
      );
    }
  }

  // =========================
  // LOAD PROJECTS
  // =========================

  function projectQuery(user: CurrentUser) {
    const query = supabase.from("projects").select("*").order("id", { ascending: false });
    const branch = user.role === "admin" ? Number(getPreferredBranch(user)) || null : user.branch_id;
    return branch === null && user.role === "admin" ? query : query.eq("branch_id", branch);
  }

  async function projectSheets() {
    if (!currentUser || (currentUser.role !== "admin" && currentUser.branch_id === null)) {
      throw new Error("Missing project scope");
    }
    const query = projectQuery(currentUser);
    const projectRows = await allExcelRows((from, to) => query.range(from, to));
    const clientIds = [...new Set(projectRows.flatMap(row => row.client_id == null ? [] : [Number(row.client_id)]))];
    const [branchName, projectClients] = await Promise.all([
      excelBranchName(language === "ar"),
      excelRowsForIds(clientIds, (ids, from, to) => supabase.from("clients")
        .select("id,client_name,client_number").in("id", ids).order("id").range(from, to)),
    ]);
    const byId = new Map(projectClients.map(client => [Number(client.id), client]));
    const l = (ar: string, en: string) => language === "ar" ? ar : en;
    return [{
      name: l("المشاريع", "Projects"),
      headers: [l("رقم المشروع", "Project number"), l("اسم المشروع", "Project name"),
        l("العميل", "Client"), l("رقم العميل", "Client number"), l("الموقع", "Location"),
        l("الوصف", "Description"), l("الفرع", "Branch"), l("الحالة", "Status"),
        l("تاريخ الإضافة", "Created in Riyadh")],
      rows: projectRows.map(row => {
        const client = byId.get(Number(row.client_id));
        return [row.project_number == null ? null : String(row.project_number),
          row.project_name, client?.client_name || row.client_name,
          client?.client_number == null ? null : String(client.client_number),
          row.location, row.description, branchName(row.branch_id), ui(row.status), excelRiyadhTime(row.created_at)];
      }),
    }];
  }

  async function loadProjects(
    current?: CurrentUser
  ) {
    try {
      let user = current;

      if (!user) {
        const savedUser = getSavedUser();

        if (!savedUser) {
          router.push("/");
          return;
        }

        const userId = Number(savedUser.id);

        const {
          data: userData,
          error: userError,
        } = await supabase
          .from("users")
          .select("id, role, branch_id")
          .eq("id", userId)
          .single();

        if (userError || !userData) {
          alert(
            ui("تعذر تحميل بيانات المستخدم.")
          );
          return;
        }

        user = {
          id: Number(userData.id),

          role: String(userData.role || "")
            .trim()
            .toLowerCase(),

          branch_id:
            userData.branch_id !== null &&
            userData.branch_id !== undefined
              ? Number(userData.branch_id)
              : null,
        };
      }

      if (user.role !== "admin" && user.branch_id === null) {
        alert(ui("المستخدم الحالي غير مرتبط بأي فرع."));
        setProjects([]);
        return;
      }

      const { data, error } = await projectQuery(user);

      if (error) {
        console.error(
          "LOAD PROJECTS ERROR:",
          error
        );

        alert(
          ui("تعذر تحميل المشاريع:\n") +
            error.message
        );

        return;
      }

      console.log(
        "PROJECTS FOR CURRENT USER:",
        data
      );

      setProjects(data || []);
    } catch (error: any) {
      console.error(
        "LOAD PROJECTS EXCEPTION:",
        error
      );

      alert(
        ui("حدث خطأ أثناء تحميل المشاريع:\n") +
          (error?.message || ui("خطأ غير معروف"))
      );
    }
  }

  // =========================
  // ADD PROJECT
  // =========================

  async function addProject() {
    if (!projectName.trim()) {
      alert(
        ui("الرجاء إدخال اسم المشروع")
      );
      return;
    }

    if (!clientId) {
      alert(
        ui("الرجاء اختيار العميل.")
      );
      return;
    }

    if (!currentUser) {
      alert(
        ui("لم يتم التعرف على المستخدم الحالي.")
      );
      return;
    }

    if (
      currentUser.role !== "admin" &&
      currentUser.branch_id === null
    ) {
      alert(
        ui("المستخدم الحالي غير مرتبط بأي فرع.")
      );
      return;
    }

    // =========================
    // حماية إضافية:
    // التأكد أن العميل من نفس فرع المستخدم
    // =========================

    const selectedClient =
      clients.find(
        (client) =>
          Number(client.id) ===
          Number(clientId)
      );

    if (!selectedClient) {
      alert(
        ui("العميل غير موجود أو غير تابع لفرعك.")
      );
      return;
    }

    if (
      currentUser.role !== "admin" &&
      Number(selectedClient.branch_id) !==
        Number(currentUser.branch_id)
    ) {
      alert(
        ui("لا يمكنك إنشاء مشروع لعميل تابع لفرع آخر.")
      );
      return;
    }

    const newProject: any = {
      project_name:
        projectName.trim(),

      project_number:
        projectNumber.trim(),

      location:
        location.trim(),

      project_status:
        status,

      description:
        description.trim(),

      client_id:
        Number(clientId),
    };

    // ADMIN:
    // إذا كان مرتبطًا بفرع، يحفظ المشروع على فرعه.
    //
    // مدير الفرع:
    // دائمًا يحفظ المشروع على فرعه.

    if (
      currentUser.branch_id !== null
    ) {
      newProject.branch_id =
        currentUser.branch_id;
    }

    console.log(
      "NEW PROJECT:",
      newProject
    );

    const {
      error,
    } = await supabase
      .from("projects")
      .insert([newProject]);

    if (error) {
      console.error(
        "ADD PROJECT ERROR:",
        error
      );

      alert(
        ui("حدث خطأ أثناء إنشاء المشروع:\n") +
          error.message
      );

      return;
    }

    alert(
      ui("تم إنشاء المشروع وربطه بالعميل بنجاح.")
    );

    // Reset form

    clearProjectForm();

    await loadProjects(currentUser);
  }

  // =========================
  // DELETE PROJECT
  // =========================

  async function deleteProject(
    id: number
  ) {
    if (editableBranch(currentUser) !== null) return;
    if (currentUser?.role === "technical_manager") {
      alert(ui("المدير الفني غير مخوّل بحذف المشاريع."));
      return;
    }

    if (!currentUser) {
      alert(
        ui("لم يتم التعرف على المستخدم الحالي.")
      );
      return;
    }

    const project =
      projects.find(
        (item) =>
          Number(item.id) ===
          Number(id)
      );

    if (!project) {
      alert(
        ui("المشروع غير موجود.")
      );
      return;
    }

    // مدير الفرع لا يستطيع حذف مشروع من فرع آخر

    if (
      currentUser.role !== "admin" &&
      Number(project.branch_id) !==
        Number(currentUser.branch_id)
    ) {
      alert(
        ui("لا يمكنك حذف مشروع تابع لفرع آخر.")
      );
      return;
    }

    if (
      !confirm(
        ui("هل أنت متأكد من حذف هذا المشروع؟")
      )
    ) {
      return;
    }

    let query = supabase
      .from("projects")
      .delete()
      .eq("id", id);

    // ADMIN يحذف من أي فرع
    // غير ADMIN يحذف فقط من فرعه

    if (
      currentUser.role !== "admin"
    ) {
      query = query.eq(
        "branch_id",
        currentUser.branch_id
      );
    }

    const {
      error,
    } = await query;

    if (error) {
      console.error(
        "DELETE PROJECT ERROR:",
        error
      );

      alert(
        ui("حدث خطأ أثناء حذف المشروع:\n") +
          error.message
      );

      return;
    }

    await loadProjects(currentUser);
  }

  // =========================
  // OPEN PROJECT
  // =========================

  function openProject(
    projectId: number
  ) {
    router.push(
      `/projects/${projectId}`
    );
  }

  // =========================
  // MAIN
  // =========================

  return (
    <ProtectedRoute>
      <div className="p-8 min-h-screen bg-gray-100">

        {/* HEADER */}

        <div className="mb-8 flex flex-wrap items-center gap-3">

          <BackButton onClick={() =>
              router.push("/dashboard")
            } />

          <div>

            <h1 className="text-3xl font-bold">
              {ui("Projects")}
            </h1>

            <p className="text-gray-500 mt-1">
              {currentUser?.role === "admin"
                ? getPreferredBranch(currentUser)
                  ? language === "ar" ? "مشاريع الفرع المختار من لوحة التحكم" : "Projects for the selected dashboard branch"
                  : ui("Manage all company projects.")
                : ui("Manage projects for your branch.")}
            </p>

          </div>

          <div className="ms-auto">
            <ExcelDownload file="projects" sheets={projectSheets} disabled={loading || projects.length === 0} />
          </div>
        </div>

        {/* ADD PROJECT */}

        <div id="project-editor" className="bg-white rounded-xl shadow p-6 mb-8">

          <h2 className="text-xl font-bold text-blue-900 mb-5">
            {editingProject ? ui("تعديل المشروع") : ui("إنشاء مشروع جديد")}
          </h2>

          <div className="grid grid-cols-2 gap-4">

            {/* CLIENT */}

            <div className="min-w-0 space-y-2">
              <label className="block">
                {language === "ar" ? "البحث عن العميل بالاسم أو الرقم" : "Search by client name or number"}
                <input type="search" value={clientSearch}
                  onChange={event => setClientSearch(event.target.value)}
                  className="mt-1 w-full rounded-lg border p-3" />
              </label>
              <select className="w-full rounded-lg border p-3" aria-label={ui("اختر العميل *")}
                value={clientId} onChange={event => setClientId(event.target.value)}>
                <option value="">{ui("اختر العميل *")}</option>
                {clientId && !selectedClient && <option value={clientId}>
                  {language === "ar" ? "العميل الحالي" : "Current client"}
                </option>}
                {clientOptions.map(client => (
                  <option key={client.id} value={client.id}>
                    {client.client_name}{client.client_number ? ` (${client.client_number})` : ""}
                  </option>
                ))}
              </select>
              {clientQuery && matchingClients.length === 0 && <p role="status" className="text-sm text-slate-600">
                {language === "ar" ? "ما في عملاء مطابقين للبحث." : "No clients match your search."}
              </p>}
            </div>

            {/* PROJECT NAME */}

            <input
              className="border rounded-lg p-3"
              placeholder={ui("Project Name *")}
              value={projectName}
              onChange={(e) =>
                setProjectName(
                  e.target.value
                )
              }
            />

            {/* PROJECT NUMBER */}

            <input
              className="border rounded-lg p-3"
              placeholder={ui("Project Number")}
              value={projectNumber}
              onChange={(e) =>
                setProjectNumber(
                  e.target.value
                )
              }
            />

            {/* LOCATION */}

            <input
              className="border rounded-lg p-3"
              placeholder={ui("Location")}
              value={location}
              onChange={(e) =>
                setLocation(
                  e.target.value
                )
              }
            />

            {/* STATUS */}

            <select
              className="border rounded-lg p-3"
              value={status}
              onChange={(e) =>
                setStatus(
                  e.target.value
                )
              }
            >
              <option value="Active">
                {ui("Active")}
              </option>

              <option value="Completed">
                {ui("Completed")}
              </option>

              <option value="On Hold">
                {ui("On Hold")}
              </option>
            </select>

          </div>

          {/* DESCRIPTION */}

          <textarea
            className="border rounded-lg p-3 w-full mt-4"
            rows={4}
            placeholder={ui("Description")}
            value={description}
            onChange={(e) =>
              setDescription(
                e.target.value
              )
            }
          />

          {/* BUTTON */}

          <button
            disabled={savingEdit}
            onClick={editingProject ? saveProjectEdit : addProject}
            className="mt-5 bg-blue-700 hover:bg-blue-800 text-white px-5 py-3 rounded-lg"
          >
            {editingProject ? ui("حفظ التعديل") : ui("+ Add Project")}
          </button>
          {editingProject && <button type="button" disabled={savingEdit}
            onClick={clearProjectForm} className="ms-3 rounded-lg border px-4 py-3">
            {ui("إلغاء")}
          </button>}

        </div>

        {/* PROJECTS TABLE */}

        <div className="ramz-table-scroll bg-white rounded-xl shadow overflow-hidden" role="region" aria-label={ui("Projects")} tabIndex={0}>

          {loading ? (

            <div className="p-6 text-center">
              {ui("Loading...")}
            </div>

          ) : projects.length === 0 ? (

            <div className="p-6 text-center text-gray-500">
              {ui("No projects found")}
            </div>

          ) : (

            <table className="w-full">

              <thead className="bg-gray-100">

                <tr>

                  <th className="p-3 text-start">
                    {ui("Project")}
                  </th>

                  <th className="p-3 text-start">
                    {ui("Client")}
                  </th>

                  <th className="p-3 text-start">
                    {ui("Number")}
                  </th>

                  <th className="p-3 text-start">
                    {ui("Location")}
                  </th>

                  <th className="p-3 text-start">
                    {ui("Status")}
                  </th>

                  <th className="p-3 text-start">
                    {ui("Actions")}
                  </th>

                </tr>

              </thead>

              <tbody>

                {projects.map(
                  (project) => {

                    const client =
                      clients.find(
                        (item) =>
                          Number(
                            item.id
                          ) ===
                          Number(
                            project.client_id
                          )
                      );

                    return (

                      <tr
                        key={project.id}
                        className="border-t hover:bg-gray-50"
                      >

                        {/* PROJECT */}

                        <td className="p-3 font-semibold">
                          {
                            project.project_name
                          }
                        </td>

                        {/* CLIENT */}

                        <td className="p-3">

                          {client
                            ?.client_name ||
                            ui("غير محدد")}

                        </td>

                        {/* NUMBER */}

                        <td className="p-3">
                          {
                            project.project_number ||
                            "-"
                          }
                        </td>

                        {/* LOCATION */}

                        <td className="p-3">
                          {
                            project.location ||
                            "-"
                          }
                        </td>

                        {/* STATUS */}

                        <td className="p-3">

                          <span
                            className={`px-3 py-1 rounded-full text-sm text-white ${
                              project.project_status ===
                              "Active"
                                ? "bg-green-600"
                                : project.project_status ===
                                  "Completed"
                                ? "bg-blue-600"
                                : "bg-yellow-600"
                            }`}
                          >
                            {ui(project.project_status)}
                          </span>

                        </td>

                        {/* ACTIONS */}

                        <td className="p-3">

                          <div className="flex gap-2">

                            <button
                              onClick={() =>
                                openProject(
                                  Number(
                                    project.id
                                  )
                                )
                              }
                              className="bg-green-700 hover:bg-green-800 text-white px-3 py-1 rounded"
                            >
                              {ui("Open")}
                            </button>

                            {(adminCanEdit || canEditOwnBranch(currentUser, project.branch_id)) && <button type="button"
                              disabled={savingEdit} onClick={() => startProjectEdit(project)}
                              className="rounded bg-yellow-500 px-3 py-1 text-white">
                              {ui("Edit")}
                            </button>}

                            {currentUser && editableBranch(currentUser) === null &&
                              currentUser.role !== "technical_manager" && (
                                <button
                                  onClick={() =>
                                    deleteProject(
                                      Number(
                                        project.id
                                      )
                                    )
                                  }
                                  className="bg-red-600 hover:bg-red-700 text-white px-3 py-1 rounded"
                                >
                                  {ui("Delete")}
                                </button>
                              )}

                          </div>

                        </td>

                      </tr>

                    );
                  }
                )}

              </tbody>

            </table>

          )}

        </div>

      </div>
    </ProtectedRoute>
  );
}
