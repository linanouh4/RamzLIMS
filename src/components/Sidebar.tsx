"use client";

import { canOpenProjectWorkflows } from "@/lib/projectWorkflowAccess";
import { canSubmitJeddahFinance } from "@/lib/jeddahTechnicianFinance";
import { canOpenBranchRequests } from "@/lib/branchRequestPermissions";
import { useUiText } from "@/lib/uiText";
import { staffRoleLabels } from "@/lib/staffRoles";
import { useEffect, useId, useRef, useState } from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { clearSavedUser, getSavedUser, saveUser } from "@/lib/auth";
import { supabase } from "@/lib/supabase";
import { getQualityBranchView } from "@/lib/qualityBranchView";
import NotificationLink from "@/components/NotificationLink";
import { disablePushDevice } from "@/lib/notificationDevice";
import { useLanguage } from "@/components/LanguageProvider";

type Props = {
user?: {
id?: number | string;
role?: string;
full_name?: string;
branch_id?: number | null;
} | null;
};

export default function Sidebar({ user }: Props) {
  const ui = useUiText();
const pathname = usePathname();
const router = useRouter();
const [loggingOut, setLoggingOut] = useState(false);
const [logoutError, setLogoutError] = useState("");

const { language, setLanguage } = useLanguage();
const role = user?.role?.toLowerCase();

const [roles, setRoles] = useState<string[]>([]);
const [switchingRole, setSwitchingRole] = useState(false);
const [roleError, setRoleError] = useState("");
useEffect(() => {
  let active = true;
  if (user?.id) {
    void supabase.rpc("my_staff_roles").then(({ data }) => {
      if (active) setRoles(Array.isArray(data) ? data : []);
    });
  }
  return () => { active = false; };
}, [user?.id]);

async function switchRole(nextRole: string) {
  if (switchingRole || nextRole === role) return;
  setSwitchingRole(true);
  setRoleError("");
  try {
    const { error } = await supabase.rpc("switch_staff_role", { p_role: nextRole });
    if (error) throw error;
    const profile = getSavedUser();
    if (profile) saveUser({ ...profile, role: nextRole });
    window.location.assign(nextRole === "technician" ? "/technician" : "/dashboard");
  } catch {
    setRoleError(language === "ar" ? "تعذّر تبديل الدور." : "Could not switch roles.");
    setSwitchingRole(false);
  }
}



const logout = async () => {
if (loggingOut) return;
setLoggingOut(true);
setLogoutError("");
try {
await disablePushDevice().catch(() => undefined);
const { error } = await supabase.auth.signOut({ scope: "local" });
if (error) throw error;
clearSavedUser();
router.replace("/");
} catch {
setLogoutError("تعذر تسجيل الخروج. يرجى التحقق من الاتصال وإعادة المحاولة.");
setLoggingOut(false);
}
};

const leadAdmin = role === "admin" && Number(user?.id) === 1;
const ar = language === "ar";
const t = (a: string, e: string) => ar ? a : e;
const permitted = (...items: string[]) => items.includes(role ?? "");
const groups = [
  { title: t("الرئيسية", "Home"), links: [
    [role === "technician" ? "/technician" : "/dashboard", "⌂", t("لوحة التحكم", "Dashboard"), Boolean(role)],
  ] },
  { title: role === "technician" ? t("عملي الفني", "My Laboratory Work") : t("العملاء", "Clients"), links: [
    ["/clients", "◎", t("العملاء", "Clients"), permitted("admin", "accountant", "branch_manager", "technical_manager", "quality_manager", "reception")],
    ["/quotations", "▧", t("عروض الأسعار", "Quotations"), leadAdmin || permitted("branch_manager", "accountant", "technical_manager", "quality_manager")],
    ["/contracts", "▧", t("العقود", "Contracts"), permitted("admin", "accountant", "branch_manager", "technical_manager", "quality_manager", "lab_manager", "reception")],
    ["/projects", "▤", t("المشاريع", "Projects"), permitted("admin", "accountant", "branch_manager", "technical_manager", "lab_manager", "reception")],
    ["/external-test-requests", "▧", t("طلبات الاختبارات الخارجية", "External test requests"), canOpenProjectWorkflows(role)],
    ["/task-assignment", "✓", t("إسناد ومتابعة المهام", "Assign & track tasks"), canOpenProjectWorkflows(role)],
    ["/samples", "◇", t("العينات", "Samples"), permitted("admin", "branch_manager", "technical_manager", "quality_manager", "lab_manager")],
    ["/tests", "⊞", t("الفحوصات", "Tests"), permitted("admin", "branch_manager", "technical_manager", "lab_manager")],
    ["/technician/tasks", "✓", t("المهام المسندة إليّ", "My assigned tasks"), permitted("technician")],
    ["/technician/tests", "⊞", t("فحوصاتي", "My tests"), permitted("technician")],
  ] },
  { title: t("النتائج والتقارير", "Results & Reports"), links: [
    ["/task-results", "▥", t("نتائج المهام", "Task results"), permitted("admin", "branch_manager", "technical_manager", "quality_manager", "lab_manager", "technician")],
    ["/drilling-drafts", "▤", t("مسودات جسات التربة", "Soil drilling drafts"), leadAdmin || permitted("technical_manager")],
    ["/reports", "▤", t("التقارير النهائية", "Final reports"), permitted("admin", "accountant", "branch_manager", "lab_manager")],
  ] },
  { title: t("الجودة", "Quality Management"), links: [
    ["/quality-files", "▧", t("ملفات الجودة", "Quality files"), leadAdmin || permitted("quality_manager", "technical_manager")],
    ["/compliance", "✓", t("نظام الجودة والامتثال", "Quality & compliance"), leadAdmin || permitted("quality_manager", "technical_manager", "branch_manager", "lab_manager")],
    ["/employee-competence", "▤", t("كفاءة الموظف", "Employee competence"), Boolean(role)],
  ] },
  { title: t("المالية", "Finance"), links: [
    ["/finance", "▥", t("الملخص المالي", "Financial summary"), leadAdmin || permitted("branch_manager", "accountant", "lab_manager")],
    ["/finance/claims", "▤", t("المطالبات المالية", "Financial claims"), leadAdmin || permitted("branch_manager", "technical_manager", "accountant", "lab_manager", "quality_manager")],
    ["/branch-requests", "▤", t("طلبات الفروع", "Branch requests"), canOpenBranchRequests(user)],
    ["/finance/technician-entries", "▤", t("عهد وفواتير جدة", "Jeddah advances and invoices"), canSubmitJeddahFinance(user)],
    ["/branch-advances", "↔", t("طلبات صرف العهدة", "Branch advance requests"), permitted("admin", "branch_manager", "accountant", "lab_manager")],
  ] },
  { title: t("الإدارة والموارد البشرية", "Administration & HR"), links: [
    ["/employees", "◎", t("المستخدمون والموظفون", "Users and employees"), permitted("admin")],
    ["/job-offers", "+", t("العروض الوظيفية", "Job offers"), permitted("admin")],
  ] },
  { title: t("حسابي", "My Account"), links: [
    ["/account", "◎", t("إدارة الحساب", "Account settings"), Boolean(role)],
    ["/my-duties", "☰", t("مهامي الوظيفية", "My job duties"), Boolean(role)],
  ] },
].map(group => ({ ...group, links: group.links.filter(link => link[3]) })).filter(group => group.links.length);

const [menuOpen, setMenuOpen] = useState(false);
const menuId = useId();
const sidebarRef = useRef<HTMLElement>(null);
const menuButtonRef = useRef<HTMLButtonElement>(null);
useEffect(() => {
  if (!menuOpen) return;
  function closeOnOutsidePress(event: PointerEvent) {
    if (event.target instanceof Node && !sidebarRef.current?.contains(event.target)) setMenuOpen(false);
  }
  function closeOnEscape(event: KeyboardEvent) {
    if (event.key === "Escape") {
      setMenuOpen(false);
      menuButtonRef.current?.focus();
    }
  }
  document.addEventListener("pointerdown", closeOnOutsidePress);
  document.addEventListener("keydown", closeOnEscape);
  return () => {
    document.removeEventListener("pointerdown", closeOnOutsidePress);
    document.removeEventListener("keydown", closeOnEscape);
  };
}, [menuOpen]);

return (
  <aside ref={sidebarRef} className="ramz-sidebar" dir={ar ? "rtl" : "ltr"}>
    <div className="ramz-brand">
      <img
        src="/ramz-company-logo.png"
        alt={t("شركة رمز الإمارات لفحص التربة والخرسانة", "Ramz Alemarat Soil & Concrete Testing")}
        width={1600}
        height={1307}
        className="ramz-company-logo"
      />
      <button type="button" className="ramz-menu-toggle" ref={menuButtonRef}
        aria-expanded={menuOpen} aria-controls={menuId} onClick={() => setMenuOpen(open => !open)}>{t("القائمة", "Menu")}</button>
    </div>
    <div id={menuId} className={`ramz-sidebar-content ${menuOpen ? "is-open" : ""}`}>
      {user && <div className="ramz-profile">
        <strong>{user.full_name || ui("User")}</strong>
        {roles.length > 1 ? <label>
          <span>{t("الدور الحالي", "Active role")}</span>
          <select value={role ?? ""} disabled={switchingRole} onChange={event => void switchRole(event.target.value)}>
            {roles.map(option => <option key={option} value={option}>{staffRoleLabels[option]?.[ar ? 0 : 1] || ui(option)}</option>)}
          </select>
        </label> : <small>{staffRoleLabels[role ?? ""]?.[ar ? 0 : 1] || ui(role || "-")}</small>}
        {roleError && <p role="alert">{roleError}</p>}
      </div>}
      <nav aria-label={t("القائمة الرئيسية", "Main navigation")}>
        {user?.id && <div className="mb-3"><NotificationLink branchId={getQualityBranchView(user)} /></div>}
        {groups.map(group => <div key={group.title} className="ramz-nav-group">
          <h2>{group.title}</h2>
          {group.links.map(([href, icon, label]) => {
            const path = String(href);
            const active = pathname === path ||
              (path !== "/technician" && pathname.startsWith(path + "/"));
            return <Link href={path} key={path} className={active ? "is-active" : ""}
              aria-current={active ? "page" : undefined} onClick={() => setMenuOpen(false)}>
              <span aria-hidden="true">{icon}</span>{label}
            </Link>;
          })}
        </div>)}
      </nav>
      <div className="ramz-sidebar-footer">
        <button type="button" onClick={() => void setLanguage(ar ? "en" : "ar")}>{ar ? "English" : "العربية"}</button>
        <button type="button" onClick={logout} disabled={loggingOut}>
          {loggingOut ? t("جارٍ تسجيل الخروج…", "Signing out…") : t("تسجيل الخروج", "Sign out")}
        </button>
        {logoutError && <p role="alert">{ui(logoutError)}</p>}
      </div>
    </div>
  </aside>
);
}
