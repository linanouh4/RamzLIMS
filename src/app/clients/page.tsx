"use client";

import { getPreferredBranch } from "@/lib/branchPreference";
import { editableBranch, hasSalehKhobarAccess } from "@/lib/branchManagerEdits";
import RenameKhobarClientButton from "@/components/RenameKhobarClientButton";
import BackButton from "@/components/BackButton";
import ExcelDownload from "@/components/ExcelDownload";
import { excelBranchName, excelRiyadhTime } from "@/lib/excelExport";
import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import ProtectedRoute from "@/components/ProtectedRoute";
import { useLanguage } from "@/components/LanguageProvider";
import { supabase } from "@/lib/supabase";
import { getQualityBranchView } from "@/lib/qualityBranchView";
import AddClientModal from "@/components/AddClientModal";
import { getSavedUser } from "@/lib/auth";

type CurrentUser = {
  id: number;
  role: string;
  branch_id: number | null;
};

export default function ClientsPage() {
  const router = useRouter();
  const { language } = useLanguage();
  const tr = (ar: string, en: string) => language === "ar" ? ar : en;

  const [clients, setClients] = useState<any[]>([]);
  const [openModal, setOpenModal] = useState(false);
  const [selectedClient, setSelectedClient] = useState<any>(null);

  const [searchTerm, setSearchTerm] = useState("");
  const [statusFilter, setStatusFilter] = useState("All");
  const [viewBranchId, setViewBranchId] = useState<number | null>(null);

  const [currentUser, setCurrentUser] =
    useState<CurrentUser | null>(null);

  const [loading, setLoading] = useState(true);

  const currentRole = currentUser?.role?.trim().toLowerCase();
  const accountBranchId = currentUser?.branch_id ?? null;
  const newClientBranchId = currentRole === "admin" ? viewBranchId ?? accountBranchId : accountBranchId;
  const isQurayyatTechnicalManager = currentRole === "technical_manager" && accountBranchId === 1;
  const saleh = hasSalehKhobarAccess(currentUser);
  const isKhobarView = saleh && viewBranchId === 3;
  const canEdit = Boolean(currentRole) && currentRole !== "quality_manager" && (currentRole !== "technical_manager" || isQurayyatTechnicalManager);
  const canDelete = editableBranch(currentUser) === null && Boolean(currentRole) && currentRole !== "quality_manager" && currentRole !== "technical_manager";

  useEffect(() => {
    loadClients();
  }, []);

  async function loadClients() {
    setLoading(true);

    try {
      const savedUser = getSavedUser();

      if (!savedUser) {
        router.push("/");
        return;
      }

      const userId = Number(savedUser.id);

      if (!userId) {
        alert(tr("بيانات المستخدم الحالي غير صحيحة", "The current user details are invalid."));
        return;
      }

      /*
       * تحميل بيانات المستخدم الحالية
       */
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
          tr("تعذر تحميل بيانات المستخدم:\n", "Could not load the user details:\n") +
            (userError?.message ||
              tr("المستخدم غير موجود", "User not found."))
        );

        return;
      }

      const current: CurrentUser = {
        id: Number(userData.id),
        role: userData.role,
        branch_id:
          userData.branch_id != null
            ? Number(userData.branch_id)
            : null,
      };

      setCurrentUser(current);

      /*
       * تحميل العملاء
       */
      let query = supabase
        .from("clients")
        .select("*", { count: "exact" })
        .order("id", {
          ascending: true,
        });

      /*
       * مدير الفرع:
       * يشاهد عملاء فرعه فقط.
       *
       * Admin:
       * يشاهد جميع العملاء.
       */
      const qualityBranch = getQualityBranchView(current);
      if (hasSalehKhobarAccess(current)) {
        query = query.in("branch_id", [1, 3]);
      } else if (qualityBranch !== null) {
        query = query.eq("branch_id", qualityBranch);
        setViewBranchId(qualityBranch);
      } else if (
        current.role === "branch_manager"
      ) {
        if (!current.branch_id) {
          alert(
            tr("مدير الفرع غير مرتبط بأي فرع.", "The branch manager is not assigned to a branch.")
          );

          setClients([]);
          return;
        }

        query = query.eq(
          "branch_id",
          current.branch_id
        );
      } else if (String(current.role).trim().toLowerCase() === "admin") {
        const branch = new URLSearchParams(window.location.search).get("branch")
          ?? getPreferredBranch(current);
        const requestedBranchId = branch && /^[1-9]\d*$/.test(branch) ? Number(branch) : 0;
        const branchId = Number.isSafeInteger(requestedBranchId) && requestedBranchId > 0 ? requestedBranchId : null;
        setViewBranchId(branchId);
        if (branchId !== null) {
          query = query.eq("branch_id", branchId);
        }
      }

      const clientPageSize = 500;
      const allClients: NonNullable<Awaited<typeof query>["data"]> = [];
      let offset = 0;

      while (true) {
        const { data, error, count } = await query.range(offset, offset + clientPageSize - 1);

        if (error) {
          console.error("LOAD CLIENTS ERROR:", error);
          alert(error.message);
          return;
        }

        if (!data?.length) break;
        allClients.push(...data);
        offset += data.length;
        if (count !== null && offset >= count) break;
      }

      setClients(allClients);
    } catch (error) {
      console.error(
        "CLIENTS PAGE ERROR:",
        error
      );

      alert(
        tr("حدث خطأ أثناء تحميل العملاء", "Could not load clients.")
      );
    } finally {
      setLoading(false);
    }
  }

  async function deleteClient(id: number) {
    if (!currentUser) {
      alert(
        tr("لم يتم التعرف على المستخدم الحالي", "Could not identify the current user.")
      );
      return;
    }

    if (editableBranch(currentUser) !== null) return;

    if (currentUser.role?.trim().toLowerCase() === "technical_manager") {
      alert(tr("المدير الفني غير مخوّل بحذف العملاء.", "The technical manager cannot delete clients."));
      return;
    }

    const client = clients.find(
      (item) => Number(item.id) === id
    );

    if (!client) {
      alert(tr("العميل غير موجود", "Client not found."));
      return;
    }

    /*
     * حماية إضافية:
     * مدير الفرع لا يستطيع حذف عميل تابع لفرع آخر.
     */
    if (
      currentUser.role ===
        "branch_manager" &&
      Number(client.branch_id) !==
        Number(currentUser.branch_id)
    ) {
      alert(
        tr("لا يمكنك حذف عميل تابع لفرع آخر.", "You cannot delete a client from another branch.")
      );
      return;
    }

    const confirmDelete = confirm(
      tr("هل تريد حذف هذا العميل؟", "Are you sure you want to delete this client?")
    );

    if (!confirmDelete) return;

    let query = supabase
      .from("clients")
      .delete()
      .eq("id", id);

    /*
     * مدير الفرع يحذف فقط من فرعه.
     */
    if (
      currentUser.role ===
        "branch_manager"
    ) {
      query = query.eq(
        "branch_id",
        currentUser.branch_id
      );
    }

    const { error } = await query;

    if (error) {
      alert(error.message);
      return;
    }

    await loadClients();
  }

  function editClient(client: any) {
    if (!currentUser || !currentRole) {
      alert(tr("لم يتم التعرف على المستخدم الحالي", "Could not identify the current user."));
      return;
    }

    if (currentRole === "technical_manager" && (!isQurayyatTechnicalManager || Number(client.branch_id) !== 1)) {
      alert(tr("المدير الفني غير مخوّل بتعديل العملاء.", "The technical manager cannot edit clients."));
      return;
    }

    /*
     * حماية إضافية لمدير الفرع
     */
    if (
      currentUser?.role ===
        "branch_manager" &&
      Number(client.branch_id) !==
        Number(currentUser.branch_id)
    ) {
      alert(
        tr("لا يمكنك تعديل عميل تابع لفرع آخر.", "You cannot edit a client from another branch.")
      );
      return;
    }

    setSelectedClient(client);
    setOpenModal(true);
  }

  function addNewClient() {
    if (isKhobarView) return;
    setSelectedClient(null);
    setOpenModal(true);
  }

  function statusLabel(value?: string | null) {
    const status = value || "Active";
    switch (status.trim().toLowerCase()) {
      case "active": return tr("نشط", "Active");
      case "inactive": return tr("غير نشط", "Inactive");
      default: return status;
    }
  }

  function normalizeClientName(value: string) {
    return value.normalize("NFKC")
      .replace(/[أإآٱ]/g, "ا")
      .replace(/ـ/g, "")
      .replace(/\s+/g, " ")
      .trim()
      .toLowerCase();
  }
  function normalizeClientSearchDigits(value: string | number | null | undefined) {
    return String(value ?? "").normalize("NFKC")
      .replace(/[\u0660-\u0669\u06f0-\u06f9]/g, digit => {
        const base = digit <= "\u0669" ? 0x0660 : 0x06f0;
        return String(digit.charCodeAt(0) - base);
      })
      .replace(/\D/g, "");
  }

  function matchesClientSearchNumbers(
    client: {
      phone?: string | number | null;
      national_id?: string | number | null;
      commercial_registration?: string | number | null;
    },
    digits: string,
  ) {
    if (!digits) return false;

    const phone = normalizeClientSearchDigits(client.phone);
    const mobile = phone.replace(/^(?:00966|966|0)(?=5\d{8}$)/, "");
    const phoneForms = /^5\d{8}$/.test(mobile)
      ? [phone, "0" + mobile, "966" + mobile, "00966" + mobile]
      : [phone];

    return [
      ...phoneForms,
      normalizeClientSearchDigits(client.national_id),
      normalizeClientSearchDigits(client.commercial_registration),
    ].some(value => value.includes(digits));
  }

  const rawNumberSearch = searchTerm.normalize("NFKC").trim();
  const numberSearch = /^[+0-9\u0660-\u0669\u06f0-\u06f9\s().-]+$/.test(rawNumberSearch)
    ? normalizeClientSearchDigits(rawNumberSearch)
    : "";

  const scopedClients = saleh && viewBranchId !== null
    ? clients.filter(client => Number(client.branch_id) === viewBranchId) : clients;
  const filteredClients = scopedClients.filter(
    (client) => {
      const search =
        normalizeClientName(searchTerm);

      const status = (
        client.status || "Active"
      ).toLowerCase();

      const matchesSearch =
        !search ||
        matchesClientSearchNumbers(client, numberSearch) ||
        normalizeClientName(client.client_name || "").includes(search);

      const matchesStatus =
        statusFilter === "All" ||
        status ===
          statusFilter.toLowerCase();

      return (
        matchesSearch &&
        matchesStatus
      );
    }
  );

  async function clientSheets() {
    const branchName = await excelBranchName(language === "ar");
    return [{
      name: tr("العملاء", "Clients"),
      headers: [
        tr("رقم العميل", "Client number"), tr("الاسم", "Name"), tr("الهاتف", "Phone"),
        tr("البريد الإلكتروني", "Email"), tr("المدينة", "City"), tr("العنوان", "Address"),
        tr("الشخص المسؤول", "Contact person"), tr("نوع الشركة", "Company type"),
        tr("الهوية الوطنية", "National ID"), tr("السجل التجاري", "Commercial registration"),
        tr("الفرع", "Branch"), tr("الحالة", "Status"), tr("تاريخ الإضافة", "Created in Riyadh"),
      ],
      rows: filteredClients.map(client => [
        client.client_number == null ? null : String(client.client_number), client.client_name,
        client.phone == null ? null : String(client.phone), client.email, client.city, client.address,
        client.contact_person, client.company_type,
        client.national_id == null ? null : String(client.national_id),
        client.commercial_registration == null ? null : String(client.commercial_registration),
        branchName(client.branch_id),
        String(client.status || "Active").toLowerCase() === "active" ? tr("نشط", "Active")
          : String(client.status).toLowerCase() === "inactive" ? tr("غير نشط", "Inactive") : client.status,
        excelRiyadhTime(client.created_at),
      ]),
    }];
  }

  const activeClients =
    scopedClients.filter(
      (client) =>
        (client.status || "Active") ===
        "Active"
    ).length;

  return (
    <ProtectedRoute>
      <main dir={language === "ar" ? "rtl" : "ltr"} className="min-h-screen bg-gray-100 p-4 sm:p-8">

        {/* HEADER */}
        <div className="flex flex-col gap-4 md:flex-row md:items-center md:justify-between mb-8">

          <div className="flex items-center gap-3">

            <BackButton onClick={() => {
                if (
                  window.history.length > 1
                ) {
                  router.back();
                } else {
                  router.push(
                    "/dashboard"
                  );
                }
              }} />

            <div>
              <h1 className="text-3xl font-bold">
                {language === "ar" ? "العملاء" : "Clients"}
                {viewBranchId !== null && (
                  <span className="ms-2 text-sm">
                    {saleh ? (viewBranchId === 3 ? tr("فرع الخبر", "Al Khobar Branch") : tr("فرع القريات", "Al Qurayyat Branch"))
                      : getQualityBranchView(currentUser) === null
                      ? `${tr("الفرع رقم", "Branch")} ${viewBranchId}`
                      : viewBranchId === 4 ? tr("فرع سكاكا", "Sakaka Branch") : tr("فرع القريات", "Al Qurayyat Branch")}
                  </span>
                )}
              </h1>

              <p className="text-gray-500 mt-1">
                {currentUser?.role === "branch_manager"
  ? (language === "ar" ? "إدارة عملاء فرعك." : "Manage clients for your branch.")
  : (language === "ar" ? "إدارة قائمة العملاء واستعراض عيناتهم." : "Manage your client list and quickly view their samples.")}
              </p>
            </div>

          </div>

          <div className="flex flex-wrap items-start gap-2">
            {saleh && <label className="text-sm font-medium">
              {tr("الفرع", "Branch")}
              <select className="ms-2 rounded-lg border bg-white p-2" value={viewBranchId ?? ""}
                onChange={event => setViewBranchId(event.target.value ? Number(event.target.value) : null)}>
                <option value="">{tr("القريات والخبر", "Al Qurayyat and Al Khobar")}</option>
                <option value="1">{tr("القريات", "Al Qurayyat")}</option>
                <option value="3">{tr("الخبر", "Al Khobar")}</option>
              </select>
            </label>}
            <ExcelDownload file="clients" sheets={clientSheets} disabled={loading || filteredClients.length === 0} />
            <button
              hidden={currentRole === "quality_manager" || isKhobarView} onClick={addNewClient}
              className="bg-blue-700 hover:bg-blue-800 text-white px-6 py-3 rounded-lg font-semibold"
            >
              {saleh ? tr("+ إضافة عميل بالقريات", "+ Add client in Al Qurayyat") : tr("+ إضافة عميل", "+ Add Client")}
            </button>
          </div>

        </div>

        {/* SUMMARY */}
        <div className="grid gap-4 md:grid-cols-3 mb-6">

          <div className="bg-white rounded-xl shadow p-4">
            <p className="text-sm text-gray-500">
              {language === "ar" ? "إجمالي العملاء" : "Total Clients"}
            </p>

            <p className="text-2xl font-bold">
              {scopedClients.length}
            </p>
          </div>

          <div className="bg-white rounded-xl shadow p-4">
            <p className="text-sm text-gray-500">
              {language === "ar" ? "العملاء النشطون" : "Active Clients"}
            </p>

            <p className="text-2xl font-bold">
              {activeClients}
            </p>
          </div>

          <div className="bg-white rounded-xl shadow p-4">
            <p className="text-sm text-gray-500">
              {language === "ar" ? "نتائج التصفية" : "Filtered Results"}
            </p>

            <p className="text-2xl font-bold">
              {filteredClients.length}
            </p>
          </div>

        </div>

        {/* FILTERS */}
        <div className="bg-white rounded-xl shadow p-4 mb-6 flex flex-col gap-4 md:flex-row md:items-center md:justify-between">

          <input
            value={searchTerm}
            onChange={(e) =>
              setSearchTerm(e.target.value)
            }
            placeholder={tr("ابحث بالاسم أو الجوال أو الهوية أو السجل التجاري", "Search by name, mobile, national ID, or CR")}
            className="w-full md:max-w-md border rounded-lg p-3"
          />

          <select
            value={statusFilter}
            onChange={(e) =>
              setStatusFilter(e.target.value)
            }
            className="border rounded-lg p-3"
          >
            <option value="All">
              {language === "ar" ? "كل الحالات" : "All Statuses"}
            </option>

            <option value="Active">
              {tr("نشط", "Active")}
            </option>

            <option value="Inactive">
              {tr("غير نشط", "Inactive")}
            </option>
          </select>

        </div>

        {/* TABLE */}
        <div className="ramz-table-scroll overflow-hidden rounded-xl bg-white shadow" role="region" aria-label={tr("جدول العملاء", "Clients table")} tabIndex={0}>

          {loading ? (
            <div className="p-10 text-center text-gray-500">
              {language === "ar" ? "جارٍ تحميل العملاء..." : "Loading clients..."}
            </div>
          ) : (
            <table className="w-full">

              <thead className="bg-blue-700 text-white">

                <tr>
                  <th className="p-4 text-start">
                    {tr("رقم العميل", "Client number")}
                  </th>

                  <th className="p-4 text-start">
                    {language === "ar" ? "اسم العميل" : "Client Name"}
                  </th>

                  <th className="p-4 text-start">
                    {language === "ar" ? "الهاتف" : "Phone"}
                  </th>

                  <th className="p-4 text-start">
                    {language === "ar" ? "المدينة" : "City"}
                  </th>

                  <th className="p-4 text-start">
                    {language === "ar" ? "الشخص المسؤول" : "Contact Person"}
                  </th>

                  <th className="p-4 text-start">
                    {language === "ar" ? "نوع الشركة" : "Company Type"}
                  </th>

                  <th className="p-4 text-start">
                    {language === "ar" ? "الحالة" : "Status"}
                  </th>

                  <th className="p-4 text-start">
                    {language === "ar" ? "الإجراءات" : "Actions"}
                  </th>
                </tr>

              </thead>

              <tbody>

                {filteredClients.length ===
                0 ? (
                  <tr>
                    <td
                      colSpan={8}
                      className="text-center p-6 text-gray-500"
                    >
                      {language === "ar" ? "لا يوجد عملاء يطابقون معايير التصفية." : "No clients found for the selected criteria."}
                    </td>
                  </tr>
                ) : (
                  filteredClients.map(
                    (client) => (
                      <tr
                        key={client.id}
                        className="border-b hover:bg-gray-50"
                      >

                        <td className="p-4">
                          {client.client_number || "—"}
                        </td>

                        <td className="p-4 font-medium">
                          {client.client_name}
                          {saleh && <span className="block text-xs text-gray-500">
                            {Number(client.branch_id) === 3 ? tr("الخبر · عرض فقط", "Al Khobar · View only") : tr("القريات", "Al Qurayyat")}
                          </span>}
                        </td>

                        <td className="p-4">
                          {client.phone || "-"}
                        </td>

                        <td className="p-4">
                          {client.city || "-"}
                        </td>

                        <td className="p-4">
                          {client.contact_person ||
                            "-"}
                        </td>

                        <td className="p-4">
                          {client.company_type ||
                            "-"}
                        </td>

                        <td className="p-4">
                          <span className="bg-green-100 text-green-700 px-3 py-1 rounded-full text-sm font-semibold">
                            {statusLabel(client.status)}
                          </span>
                        </td>

                        <td className="p-4">
                          <div className="flex flex-wrap gap-2">

                            <button
                              onClick={() =>
                                router.push(
                                  `/clients/${client.id}`
                                )
                              }
                              className="bg-green-700 hover:bg-green-800 text-white px-3 py-2 rounded-lg"
                            >
                              {language === "ar" ? "فتح" : "Open"}
                            </button>

                            {saleh && Number(client.branch_id) === 3 && (
                              <RenameKhobarClientButton clientId={Number(client.id)} clientName={String(client.client_name)} onSaved={loadClients} />
                            )}

                            {canEdit && (!isQurayyatTechnicalManager || Number(client.branch_id) === 1) && (
                            <button
                              onClick={() =>
                                editClient(
                                  client
                                )
                              }
                              className="bg-yellow-500 hover:bg-yellow-600 text-white px-3 py-2 rounded-lg"
                            >
                              {language === "ar" ? "تعديل" : "Edit"}
                            </button>
                            )}

                            {canDelete && (
                            <button
                              onClick={() =>
                                deleteClient(
                                  Number(
                                    client.id
                                  )
                                )
                              }
                              className="bg-red-600 hover:bg-red-700 text-white px-3 py-2 rounded-lg"
                            >
                              {language === "ar" ? "حذف" : "Delete"}
                            </button>
                            )}

                          </div>
                        </td>

                      </tr>
                    )
                  )
                )}

              </tbody>

            </table>
          )}

        </div>

        {/* ADD / EDIT CLIENT */}
        <AddClientModal
          open={openModal}
          client={selectedClient}
          branchId={newClientBranchId}
          editBranchId={isQurayyatTechnicalManager ? 1 : undefined}
          onClose={() => {
            setOpenModal(false);
            setSelectedClient(null);
          }}
          onSaved={loadClients}
        />

      </main>
    </ProtectedRoute>
  );
}
