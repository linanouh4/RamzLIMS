
"use client";

import { sampleLabels } from "@/lib/sampleLabels";
import { editableBranch } from "@/lib/branchManagerEdits";
import BackButton from "@/components/BackButton";
import { useUiText } from "@/lib/uiText";
import { useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import ProtectedRoute from "@/components/ProtectedRoute";
import { supabase } from "@/lib/supabase";
import { getQualityBranchView } from "@/lib/qualityBranchView";
import { loadQualitySamples } from "@/lib/qualityBranchSamples";
import { getSavedUser } from "@/lib/auth";
import AddSampleModal from "@/components/AddSampleModal";

export default function SamplesPage() {
  const ui = useUiText();
  const router = useRouter();

  const [currentRole, setCurrentRole] = useState<string | null>(null);
  const canDelete = editableBranch(getSavedUser()) === null && Boolean(currentRole) && currentRole !== "quality_manager" && currentRole !== "technical_manager";
  const canEdit = Boolean(currentRole) && currentRole !== "quality_manager" && currentRole !== "technical_manager";

  const [samples, setSamples] = useState<any[]>([]);
  const [filteredSamples, setFilteredSamples] = useState<any[]>([]);
  const [search, setSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState("All");
  const [loading, setLoading] = useState(true);
  const [openModal, setOpenModal] = useState(false);
  const [selectedSample, setSelectedSample] = useState<any>(null);

  useEffect(() => {
    loadSamples();
  }, []);

  useEffect(() => {
    let data = [...samples];

    if (search) {
      const value = search.toLowerCase();

      data = data.filter(
        (sample) =>
          String(sample.sample_number || "").toLowerCase().includes(value) ||
          sample.project_name
            ?.toLowerCase()
            .includes(value) ||
          sample.client_name
            ?.toLowerCase()
            .includes(value) ||
          sample.sample_type
            ?.toLowerCase()
            .includes(value) ||
          sample.received_by
            ?.toLowerCase()
            .includes(value)
      );
    }

    if (statusFilter !== "All") {
      data = data.filter(
        (sample) => sample.status === statusFilter
      );
    }

    setFilteredSamples(data);
  }, [search, statusFilter, samples]);

  async function loadSamples() {
    setLoading(true);

    try {
      const currentUser = getSavedUser();

      if (!currentUser) {
        router.push("/");
        return;
      }

      setCurrentRole(currentUser.role?.trim().toLowerCase() || null);

      const activeBranch = getQualityBranchView(currentUser);
      if (activeBranch !== null) {
        const rows = await loadQualitySamples(activeBranch);
        const labeled = await sampleLabels(rows);
        setSamples(labeled);
        setFilteredSamples(labeled);
        return;
      }

      /*
       * أولًا نجيب جميع العينات
       */
      const {
        data: samplesData,
        error: samplesError,
      } = await supabase
        .from("samples")
        .select("*")
        .order("id", {
          ascending: false,
        });

      if (samplesError) {
        console.error(
          "LOAD SAMPLES ERROR:",
          samplesError
        );

        alert(
          samplesError.message ||
            ui("تعذر تحميل العينات")
        );

        setSamples([]);
        setFilteredSamples([]);
        return;
      }

      let result = await sampleLabels(samplesData || []);

      /*
       * ADMIN:
       * يشاهد جميع العينات.
       */

      if (currentUser.role === "admin" || currentUser.role === "quality_manager") {
        setSamples(result);
        setFilteredSamples(result);
        return;
      }

      /*
       * مدير الفرع:
       * العينات مرتبطة بالمشاريع.
       *
       * نجيب مشاريع الفرع أولًا
       * ثم نعرض العينات التي project_id
       * الخاص بها موجود ضمن مشاريع الفرع.
       */

      if (currentUser.role === "branch_manager") {
        const branchId = currentUser.branch_id;

        if (!branchId) {
          console.error(
            "Branch manager has no branch_id"
          );

          setSamples([]);
          setFilteredSamples([]);
          return;
        }

        const {
          data: branchProjects,
          error: projectsError,
        } = await supabase
          .from("projects")
          .select("id")
          .eq("branch_id", branchId);

        if (projectsError) {
          console.error(
            "LOAD BRANCH PROJECTS ERROR:",
            projectsError
          );

          alert(
            projectsError.message ||
              ui("تعذر تحميل مشاريع الفرع")
          );

          setSamples([]);
          setFilteredSamples([]);
          return;
        }

        const projectIds = (branchProjects || []).map(
          (project) => Number(project.id)
        );

        result = result.filter((sample) =>
          projectIds.includes(
            Number(sample.project_id)
          )
        );
      }

      /*
       * باقي المستخدمين:
       * يشاهدون بيانات فرعهم أيضًا.
       */

      if (
        currentUser.role !== "admin" &&
        currentUser.role !== "branch_manager"
      ) {
        const branchId = currentUser.branch_id;

        if (!branchId) {
          setSamples([]);
          setFilteredSamples([]);
          return;
        }

        const {
          data: branchProjects,
          error: projectsError,
        } = await supabase
          .from("projects")
          .select("id")
          .eq("branch_id", branchId);

        if (projectsError) {
          console.error(
            "LOAD USER PROJECTS ERROR:",
            projectsError
          );

          setSamples([]);
          setFilteredSamples([]);
          return;
        }

        const projectIds = (branchProjects || []).map(
          (project) => Number(project.id)
        );

        result = result.filter((sample) =>
          projectIds.includes(
            Number(sample.project_id)
          )
        );
      }

      setSamples(result);
      setFilteredSamples(result);

      console.log(
        "SAMPLES FILTER:",
        {
          role: currentUser.role,
          branchId: currentUser.branch_id,
          totalSamples: result.length,
        }
      );
    } catch (error: any) {
      console.error(
        "SAMPLES PAGE ERROR:",
        error
      );

      alert(
        error?.message ||
          ui("حدث خطأ أثناء تحميل العينات")
      );

      setSamples([]);
      setFilteredSamples([]);
    } finally {
      setLoading(false);
    }
  }

  function openAddModal() {
    setSelectedSample(null);
    setOpenModal(true);
  }

  function openEditModal(sample: any) {
    const currentUser = getSavedUser();

    if (!currentUser || !currentUser.role?.trim()) {
      alert(ui("لم يتم التعرف على المستخدم الحالي."));
      return;
    }

    if (currentUser.role.trim().toLowerCase() === "technical_manager") {
      alert(ui("المدير الفني غير مخوّل بتعديل العينات."));
      return;
    }

    setSelectedSample(sample);
    setOpenModal(true);
  }

  async function deleteSample(id: number) {
    const currentUser = getSavedUser();
    if (editableBranch(currentUser) !== null) return;

    if (!currentUser) {
      alert(
        ui("لم يتم التعرف على المستخدم الحالي.")
      );
      return;
    }

    if (currentUser.role?.trim().toLowerCase() === "technical_manager") {
      alert(ui("المدير الفني غير مخوّل بحذف العينات."));
      return;
    }

    /*
     * حماية إضافية لمدير الفرع:
     * نتأكد أن العينة تخص مشروعًا من فرعه.
     */

    if (
      currentUser.role === "branch_manager"
    ) {
      const sample = samples.find(
        (item) =>
          Number(item.id) === Number(id)
      );

      if (!sample) {
        alert(ui("العينة غير موجودة."));
        return;
      }

      const {
        data: project,
        error: projectError,
      } = await supabase
        .from("projects")
        .select("branch_id")
        .eq("id", sample.project_id)
        .single();

      if (projectError) {
        alert(
          projectError.message ||
            ui("تعذر التحقق من المشروع.")
        );
        return;
      }

      if (
        Number(project?.branch_id) !==
        Number(currentUser.branch_id)
      ) {
        alert(
          ui("لا يمكنك حذف عينة تابعة لفرع آخر.")
        );
        return;
      }
    }

    const confirmDelete = confirm(
      ui("Are you sure you want to delete this sample?")
    );

    if (!confirmDelete) return;

    const {
      error,
    } = await supabase
      .from("samples")
      .delete()
      .eq("id", id);

    if (error) {
      alert(error.message);
      return;
    }

    await loadSamples();
  }

  return (
    <ProtectedRoute>
      <div className="p-8">

        <div className="flex flex-col gap-6 mb-8 lg:flex-row lg:items-center lg:justify-between">

          <div className="flex items-center gap-3">

            <BackButton onClick={() => {
                router.replace("/dashboard");
              }} />

            <h1 className="text-3xl font-bold">
              {ui("Samples")}
            </h1>

          </div>

          <button hidden={currentRole === "quality_manager"}
            onClick={openAddModal}
            className="bg-blue-700 hover:bg-blue-800 text-white px-5 py-3 rounded-lg"
          >
            {ui("+ Add Sample")}
          </button>

        </div>

        <div className="flex flex-col gap-4 mb-6 md:flex-row md:items-center">

          <input
            type="text"
            placeholder={ui("Search samples...")}
            value={search}
            onChange={(e) =>
              setSearch(e.target.value)
            }
            className="flex-1 border rounded-lg p-3"
          />

          <select
            value={statusFilter}
            onChange={(e) =>
              setStatusFilter(e.target.value)
            }
            className="border rounded-lg px-4 py-3"
          >
            <option value="All">{ui("All")}</option>
            <option value="Pending">{ui("Pending")}</option>
            <option value="In Progress">{ui("In Progress")}</option>
            <option value="Completed">{ui("Completed")}</option>
          </select>

        </div>

        <div className="ramz-table-scroll bg-white rounded-xl shadow overflow-hidden" role="region" aria-label={ui("Samples")} tabIndex={0}>

          {loading ? (
            <div className="p-6 text-center">
              {ui("Loading samples...")}
            </div>
          ) : filteredSamples.length === 0 ? (
            <div className="p-6 text-center">
              {ui("No samples found")}
            </div>
          ) : (
            <table className="w-full">

              <thead className="bg-gray-100">

                <tr>

                  <th className="p-3 text-start">
                    {ui("Sample Number")}</th><th className="p-3 text-start">{ui("Project")}
                  </th>

                  <th className="p-3 text-start">
                    {ui("Client")}
                  </th>

                  <th className="p-3 text-start">
                    {ui("Type")}
                  </th>

                  <th className="p-3 text-start">
                    {ui("Received Date")}
                  </th>

                  <th className="p-3 text-start">
                    {ui("Received By")}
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

                {filteredSamples.map(
                  (sample) => (

                    <tr
                      key={sample.id}
                      className="border-t hover:bg-gray-50"
                    >

                      <td className="p-3">
                        {sample.sample_number || "—"}</td><td className="p-3">{sample.project_name || "—"}
                      </td>

                      <td className="p-3">
                        {sample.client_name}
                      </td>

                      <td className="p-3">
                        {sample.sample_type}
                      </td>

                      <td className="p-3">
                        {sample.received_date}
                      </td>

                      <td className="p-3">
                        {sample.received_by}
                      </td>

                      <td className="p-3">
                        {ui(sample.status)}
                      </td>

                      <td className="p-3">

                        <div className="flex flex-wrap gap-2">

                          <Link
                            href={`/samples/${sample.id}`}
                            className="bg-blue-600 hover:bg-blue-700 text-white px-3 py-1 rounded"
                          >
                            {ui("View")}
                          </Link>

                          {canEdit && (
                          <button
                            onClick={() =>
                              openEditModal(sample)
                            }
                            className="bg-yellow-500 hover:bg-yellow-600 text-white px-3 py-1 rounded"
                          >
                            {ui("Edit")}
                          </button>
                          )}

                          {canDelete && (
                          <button
                            onClick={() =>
                              deleteSample(
                                Number(sample.id)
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

                  )
                )}

              </tbody>

            </table>
          )}

        </div>

        <AddSampleModal
          open={openModal}
          sample={selectedSample}
          onClose={() => {
            setOpenModal(false);
            setSelectedSample(null);
          }}
          onSaved={() => {
            loadSamples();
          }}
        />

      </div>
    </ProtectedRoute>
  );
}
