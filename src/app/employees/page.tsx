"use client";
import { useLanguage } from "@/components/LanguageProvider";

import BackButton from "@/components/BackButton";
import { useUiText } from "@/lib/uiText";
import { useEffect, useState, type ChangeEvent, type FormEvent } from "react";
import ProtectedRoute from "@/components/ProtectedRoute";
import { supabase } from "@/lib/supabase";
import { staffRoleLabels } from "@/lib/staffRoles";

type Employee = {
  id: number;
  username: string;
  full_name: string;
  role: string;
  signature: string | null;
  branch_id: number | null;
  availableRoles: string[];
};

type Branch = { id: number; name: string };
const scopedRoles = ["branch_manager", "technical_manager", "quality_manager"];
const field = "w-full rounded-lg border border-slate-300 p-3";

export default function Employees() {
  const { language } = useLanguage();
  const ui = useUiText();
  const t = (ar: string, en: string) => language === "ar" ? ar : en;
  const labelRole = (value: string) => staffRoleLabels[value]?.[language === "ar" ? 0 : 1] ?? ui(value);
  const [users, setUsers] = useState<Employee[]>([]);
  const [branches, setBranches] = useState<Branch[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState("");
  const [openModal, setOpenModal] = useState(false);
  const [selectedUser, setSelectedUser] = useState<Employee | null>(null);
  const [username, setUsername] = useState("");
  const [fullName, setFullName] = useState("");
  const [password, setPassword] = useState("");
  const [activeRole, setActiveRole] = useState("reception");
  const [selectedRoles, setSelectedRoles] = useState<string[]>(["reception"]);
  const [branchId, setBranchId] = useState<number | null>(null);
  const [signature, setSignature] = useState("");
  const [saving, setSaving] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [saveError, setSaveError] = useState("");

  const primaryAdmin = selectedUser?.id === 1;
  const branchRequired = selectedRoles.some(role => scopedRoles.includes(role));
  const roleChoices = [...new Set([...Object.keys(staffRoleLabels), ...selectedRoles])];

  useEffect(() => {
    void loadUsers();
    let active = true;
    void Promise.resolve(supabase.from("branches").select("id,name").order("name"))
      .then(({ data }) => { if (active && data) setBranches(data); })
      .catch(() => undefined);
    return () => { active = false; };
  }, []);

  async function loadUsers() {
    setLoading(true);
    setLoadError("");
    try {
      const [staff, roles] = await Promise.all([
        supabase.from("users").select("id,username,full_name,role,signature,branch_id").order("id"),
        supabase.rpc("admin_staff_roles"),
      ]);
      if (staff.error || roles.error) throw staff.error ?? roles.error;
      const byId = new Map<number, string[]>(
        (roles.data ?? []).map((row: { user_id: number; available_roles: string[] }) =>
          [Number(row.user_id), row.available_roles])
      );
      setUsers((staff.data ?? []).map(user => ({
        ...user,
        role: user.role.trim().toLowerCase(),
        availableRoles: byId.get(Number(user.id)) ?? [user.role.trim().toLowerCase()],
      })));
    } catch {
      setLoadError(t("تعذّر تحميل الموظفين وأدوارهم.", "Could not load employees and their roles."));
    } finally {
      setLoading(false);
    }
  }

  async function uploadSignature(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    if (!file || uploading || saving) return;
    setUploading(true);
    setSaveError("");
    try {
      const extension = file.name.split(".").pop();
      const fileName = `signature-${Date.now()}.${extension}`;
      const { error } = await supabase.storage.from("signatures").upload(fileName, file);
      if (error) throw error;
      const { data } = supabase.storage.from("signatures").getPublicUrl(fileName);
      setSignature(data.publicUrl);
    } catch {
      setSaveError(t("تعذّر رفع التوقيع.", "Could not upload the signature."));
    } finally {
      setUploading(false);
    }
  }

  function openEditor(user: Employee | null) {
    setSelectedUser(user);
    setUsername(user?.username ?? "");
    setFullName(user?.full_name ?? "");
    setPassword("");
    setSignature(user?.signature ?? "");
    setBranchId(user?.branch_id ?? null);
    setSelectedRoles(user?.availableRoles ?? ["reception"]);
    setActiveRole(user?.role ?? "reception");
    setSaveError("");
    setOpenModal(true);
  }

  function toggleRole(role: string, checked: boolean) {
    const next = checked
      ? role === "admin" ? ["admin"] : [...selectedRoles.filter(item => item !== "admin"), role]
      : selectedRoles.filter(item => item !== role);
    setSelectedRoles(next);
    if (!next.includes(activeRole)) setActiveRole(next[0] ?? "");
  }

  async function saveUser(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (saving || uploading) return;
    if (!username.trim() || !fullName.trim()) {
      setSaveError(ui("Please enter username and full name"));
      return;
    }
    if (!selectedUser && !password.trim()) {
      setSaveError(ui("Please enter a password for the new user"));
      return;
    }
    if (!selectedRoles.includes(activeRole)) {
      setSaveError(t("اختاري دورًا واحدًا على الأقل.", "Select at least one role."));
      return;
    }

    setSaving(true);
    setSaveError("");
    try {
      const { error } = await supabase.rpc("admin_save_staff_roles", {
        p_user_id: selectedUser?.id ?? null,
        p_username: username.trim(),
        p_full_name: fullName.trim(),
        p_password: password.trim() || null,
        p_signature: signature || null,
        p_branch_id: branchId,
        p_active: activeRole,
        p_roles: selectedRoles,
        p_expected_active: selectedUser?.role ?? null,
        p_expected_roles: selectedUser?.availableRoles ?? null,
      });
      if (error) {
        setSaveError(error.code === "23505"
          ? t("هذا الاسم مستخدم بالفعل.", "This username is already in use.")
          : error.code === "P0001" || error.code === "42501"
            ? error.message
            : t("تعذّر حفظ الموظف وأدواره.", "Could not save the employee and their roles."));
        return;
      }
      setOpenModal(false);
      await loadUsers();
    } catch {
      setSaveError(t("تعذّر حفظ الموظف وأدواره.", "Could not save the employee and their roles."));
    } finally {
      setSaving(false);
    }
  }

  async function deleteUser(id: number) {
    if (!confirm(ui("Delete this user?"))) return;
    const { error } = await supabase.from("users").delete().eq("id", id);
    if (error) {
      alert(error.message);
      return;
    }
    await loadUsers();
  }

  return (
    <ProtectedRoute adminOnly={true}>
      <main className="min-h-screen bg-gray-100 p-4 sm:p-8">
        <div className="flex flex-col gap-6 mb-8 md:flex-row md:justify-between md:items-end">
          <div className="flex items-center gap-3">
            <BackButton href="/dashboard" replace />
            <div>
              <h1 className="text-3xl font-bold">{ui("Users")}</h1>
              <p className="text-gray-500 mt-2">
                {ui("Manage application users and roles.")}
              </p>
            </div>
          </div>

          <button
            onClick={() => openEditor(null)}
            disabled={loading || Boolean(loadError)}
            className="bg-blue-700 hover:bg-blue-800 text-white px-6 py-3 rounded-lg disabled:opacity-50"
          >
            {ui("+ Add User")}
          </button>
        </div>

        <div className="ramz-table-scroll bg-white rounded-xl shadow overflow-hidden" role="region" aria-label={ui("المستخدمون والموظفون")} tabIndex={0}>
          {loading ? (
            <div className="p-6 text-center">{ui("Loading users...")}</div>
          ) : loadError ? (
            <div className="p-6">
              <p role="alert" className="text-red-700">{loadError}</p>
              <button type="button" className="mt-3 rounded border px-3 py-2" onClick={() => void loadUsers()}>
                {t("إعادة المحاولة", "Retry")}
              </button>
            </div>
          ) : users.length === 0 ? (
            <div className="p-6 text-center">{ui("No users found")}</div>
          ) : (
            <table className="w-full">
              <thead className="bg-gray-100">
                <tr>
                  <th className="p-4 text-start">{ui("ID")}</th>
                  <th className="p-4 text-start">{ui("Username")}</th>
                  <th className="p-4 text-start">{ui("Full Name")}</th>
                  <th className="p-4 text-start">{t("الأدوار", "Roles")}</th>
                  <th className="p-4 text-start">{ui("Actions")}</th>
                </tr>
              </thead>
              <tbody>
                {users.map((user) => (
                  <tr key={user.id} className="border-t hover:bg-gray-50">
                    <td className="p-4">{user.id}</td>
                    <td className="p-4">{user.username}</td>
                    <td className="p-4">{user.full_name}</td>
                    <td className="p-4">
                      <p className="font-semibold">{labelRole(user.role)}</p>
                      {user.availableRoles.some(role => role !== user.role) && (
                        <p className="mt-1 text-sm text-slate-600">
                          {user.availableRoles.filter(role => role !== user.role).map(labelRole).join(language === "ar" ? "، " : ", ")}
                        </p>
                      )}
                    </td>
                    <td className="p-4">
                      <div className="flex flex-wrap gap-2">
                        <a href={`/employee-duties?employee=${user.id}`} className="rounded-lg border border-blue-200 px-3 py-2 text-blue-800">
  {language === "ar" ? "المهام الوظيفية" : "Job duties"}
</a>
                        <button
                          onClick={() => openEditor(user)}
                          className="bg-yellow-500 hover:bg-yellow-600 text-white px-3 py-2 rounded-lg"
                        >
                          {ui("Edit")}
                        </button>
                        <button
                          onClick={() => deleteUser(user.id)}
                          className="bg-red-600 hover:bg-red-700 text-white px-3 py-2 rounded-lg"
                        >
                          {ui("Delete")}
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>

        {openModal && (
          <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4">
            <form role="dialog" aria-modal="true" aria-labelledby="employee-editor-title" onSubmit={saveUser}
              className="max-h-[calc(100dvh-2rem)] w-full max-w-xl overflow-y-auto rounded-2xl bg-white p-4 shadow-xl sm:p-6">
              <div className="mb-5 flex items-center justify-between gap-3">
                <h2 id="employee-editor-title" className="text-xl font-bold">
                  {selectedUser ? ui("Edit User") : ui("Add User")}
                </h2>
                <button type="button" disabled={saving || uploading} onClick={() => setOpenModal(false)}
                  aria-label={t("إغلاق", "Close")} className="min-h-11 rounded px-3 hover:bg-slate-100">✕</button>
              </div>

              <fieldset disabled={saving || uploading} className="grid min-w-0 gap-4">
                <div className="grid gap-3 sm:grid-cols-2">
                  <label>{ui("Username")}
                    <input autoComplete="off" required className={field} value={username}
                      onChange={event => setUsername(event.target.value)} />
                  </label>
                  <label>{ui("Full Name")}
                    <input required className={field} value={fullName} onChange={event => setFullName(event.target.value)} />
                  </label>
                </div>

                <fieldset className="min-w-0 rounded-xl border border-slate-200 p-3">
                  <legend className="px-2 font-semibold">{t("أدوار الموظف", "Employee roles")}</legend>
                  <p className="mb-2 text-sm text-slate-600">
                    {primaryAdmin ? t("صلاحية حساب الأدمن الرئيسي ثابتة.", "The primary administrator's role is fixed.")
                      : t("اختاري أدوار الموظف. يقدر يبدّل بينها من القائمة.", "Select the roles the employee can switch between from the menu.")}
                  </p>
                  <div className="grid gap-x-3 sm:grid-cols-2">
                    {roleChoices.filter(role => !primaryAdmin || role === "admin").map(role => (
                      <label key={role} className="flex min-h-11 cursor-pointer items-center gap-2 rounded-lg px-2 hover:bg-slate-50">
                        <input type="checkbox" checked={selectedRoles.includes(role)} disabled={primaryAdmin}
                          onChange={event => toggleRole(role, event.target.checked)} />
                        {labelRole(role)}
                      </label>
                    ))}
                  </div>
                </fieldset>

                <div className="grid gap-3 sm:grid-cols-2">
                  <label>{t("الدور النشط بعد الحفظ", "Active role after saving")}
                    <select className={field} value={activeRole} disabled={primaryAdmin} required
                      onChange={event => setActiveRole(event.target.value)}>
                      {!selectedRoles.length && <option value="">{t("اختاري دورًا", "Select a role")}</option>}
                      {selectedRoles.map(role => <option key={role} value={role}>{labelRole(role)}</option>)}
                    </select>
                  </label>
                  <label>{t("الفرع", "Branch")}
                    <select className={field} value={branchId ?? ""} disabled={selectedUser?.branch_id != null}
                      required={branchRequired && (!selectedUser || selectedRoles.some(role => !selectedUser.availableRoles.includes(role)))}
                      onChange={event => setBranchId(event.target.value ? Number(event.target.value) : null)}>
                      <option value="">{t("اختاري الفرع", "Select a branch")}</option>
                      {branchId !== null && !branches.some(branch => Number(branch.id) === branchId) && (
                        <option value={branchId}>{t("فرع رقم", "Branch")} {branchId}</option>
                      )}
                      {branches.map(branch => <option key={branch.id} value={branch.id}>{branch.name}</option>)}
                    </select>
                  </label>
                </div>

                <label>{ui("Password")} {selectedUser ? ui("(leave empty to keep current)") : ""}
                  <input type="password" autoComplete="new-password" required={!selectedUser} className={field}
                    value={password} onChange={event => setPassword(event.target.value)} />
                </label>
                <label>{ui("Signature")}
                  <input type="file" accept="image/*" onChange={uploadSignature} className={field} />
                </label>
                {signature && <img src={signature} alt={ui("Signature")} className="h-16 max-w-full rounded border object-contain" />}
                {saveError && <p role="alert" className="text-sm text-red-700">{saveError}</p>}

                <div className="flex flex-wrap justify-end gap-3">
                  <button type="button" onClick={() => setOpenModal(false)}
                    className="min-h-11 rounded-lg border px-4 py-2">{ui("Cancel")}</button>
                  <button type="submit" className="min-h-11 rounded-lg bg-blue-700 px-5 py-2 text-white disabled:opacity-50">
                    {saving ? t("جارٍ الحفظ…", "Saving…") : ui("Save")}
                  </button>
                </div>
              </fieldset>
            </form>
          </div>
        )}
      </main>
    </ProtectedRoute>
  );
}
