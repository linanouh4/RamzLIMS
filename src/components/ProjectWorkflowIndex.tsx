"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import ProtectedRoute from "@/components/ProtectedRoute";
import BackButton from "@/components/BackButton";
import { useLanguage } from "@/components/LanguageProvider";
import { useUiText } from "@/lib/uiText";
import { allExcelRows, excelRowsForIds } from "@/lib/excelExport";
import { supabase } from "@/lib/supabase";
import { hasPermission } from "@/lib/permissions";
import { loadProjectWorkflowScope, projectWorkflowRoles, workflowPath, type ProjectWorkflowMode } from "@/lib/projectWorkflowAccess";

type Project = {
  id: number;
  project_name: string | null;
  project_number: string | null;
  client_id: number | null;
  client_name?: string | null;
  client_number?: string | number | null;
  branch_id: number | null;
};
type Request = {
  id: number;
  project_id: number;
  request_no: string | null;
  requested_test: string | null;
  customer_name: string | null;
  status: string | null;
  customer_approval_status: string | null;
  technical_review_status: string | null;
  lab_manager_approval_status: string | null;
};
type Task = {
  id: number;
  project_id: number;
  branch_task_number: string | number | null;
  task_name: string | null;
  status: string | null;
  users: { full_name: string | null; username: string | null } | { full_name: string | null; username: string | null }[] | null;
};
type Entry = { id: number; projectId: number; number: string; name: string; status: string; details: string[] };

function normalize(value: unknown) {
  return String(value ?? "").normalize("NFKC")
    .replace(/[أإآٱ]/g, "ا").replace(/[\u064B-\u065F\u0670ـ]/g, "")
    .replace(/[\u0660-\u0669\u06F0-\u06F9]/g, digit =>
      String(digit.charCodeAt(0) - (digit.charCodeAt(0) >= 0x06F0 ? 0x06F0 : 0x0660)))
    .replace(/ى/g, "ي").replace(/ة/g, "ه")
    .replace(/[^\p{L}\p{N}]+/gu, " ").trim().toLowerCase();
}

function containsWords(value: unknown, query: string) {
  const haystack = normalize(value);
  return normalize(query).split(" ").filter(Boolean).every(word => haystack.includes(word));
}

function WorkflowIndex({ mode }: { mode: ProjectWorkflowMode }) {
  const { language } = useLanguage();
  const ui = useUiText();
  const ar = language === "ar";
  const t = (a: string, e: string) => ar ? a : e;
  const external = mode === "external";
  const base = workflowPath(mode);
  const [projects, setProjects] = useState<Project[]>([]);
  const [entries, setEntries] = useState<Entry[]>([]);
  const [projectSearch, setProjectSearch] = useState("");
  const [projectLimit, setProjectLimit] = useState(8);
  const [canCreate, setCanCreate] = useState(false);
  const [salehExternal, setSalehExternal] = useState(false);
  const [selectedBranch, setSelectedBranch] = useState<number | null>(null);
  const [search, setSearch] = useState("");
  const [page, setPage] = useState(1);
  const [loading, setLoading] = useState(true);
  const [recordsLoading, setRecordsLoading] = useState(true);
  const [error, setError] = useState("");
  const [recordsError, setRecordsError] = useState("");
  const [revision, setRevision] = useState(0);

  useEffect(() => {
    let active = true;
    setLoading(true);
    setError("");
    setRecordsError("");
    setProjects([]);
    setEntries([]);
    setProjectLimit(8);
    setCanCreate(false);
    setSalehExternal(false);
    setRecordsLoading(true);
    setPage(1);
    void (async () => {
      let stage = "AUTH";
      let projectsReady = false;
      try {
        const scope = await loadProjectWorkflowScope(mode);
        if (!active) return;
        setSalehExternal(scope.salehExternal);
        setCanCreate(external
          ? scope.role !== "accountant" && (scope.role === "technical_manager" || hasPermission(scope.role, "createContract"))
          : hasPermission(scope.role, "assignTask"));
        stage = "PROJECTS";
        let query = supabase.from("projects").select("*").order("id", { ascending: false });
        if (scope.salehExternal) query = query.in("branch_id", [1, 3]);
        else if (scope.listBranch !== null) query = query.eq("branch_id", scope.listBranch);
        const projectRows = await allExcelRows<Project>((from, to) => query.range(from, to));
        if (!active) return;
        setProjects(projectRows);
        projectsReady = true;

        stage = "CLIENTS";
        const clientIds = [...new Set(projectRows.flatMap(row => row.client_id == null ? [] : [Number(row.client_id)]))];
        let clients: { id: number; client_name: string | null; client_number: string | number | null }[] = [];
        try {
          clients = await excelRowsForIds<{ id: number; client_name: string | null; client_number: string | number | null }>(clientIds, (ids, from, to) => {
            let clientQuery = supabase.from("clients").select("id,client_name,client_number").in("id", ids).order("id");
            if (scope.role !== "admin" && !scope.centralAccountant && !scope.salehExternal) clientQuery = clientQuery.eq("branch_id", scope.branch_id);
            return clientQuery.range(from, to);
          });
        } catch (failure) {
          // Client names are optional for opening an authorized project.
          console.warn("Workflow client name lookup failed", failure);
        }
        if (!active) return;
        const clientsById = new Map(clients.map(client => [Number(client.id), client]));
        const rows = projectRows.map(row => ({
          ...row,
          client_name: clientsById.get(Number(row.client_id))?.client_name || row.client_name || null,
          client_number: clientsById.get(Number(row.client_id))?.client_number ?? null,
        }));
        setProjects(rows);
        setLoading(false);

        stage = external ? "REQUESTS" : "TASKS";
        const data: Entry[] = [];
        const requestClientNames = new Map<number, string>();
        // Scope each request to visible project IDs; small batches avoid URL length limits.
        for (let start = 0; active && start < rows.length; start += 75) {
          const ids = rows.slice(start, start + 75).map(row => row.id);
          if (external) {
            const requests = await allExcelRows<Request>((from, to) => supabase.from("external_test_requests")
              .select("id,project_id,request_no,requested_test,customer_name,status,customer_approval_status,technical_review_status,lab_manager_approval_status")
              .in("project_id", ids).order("id", { ascending: false }).range(from, to));
            for (const row of requests) {
              if (row.customer_name && !requestClientNames.has(Number(row.project_id))) requestClientNames.set(Number(row.project_id), row.customer_name);
              data.push({
                id: row.id, projectId: row.project_id, number: row.request_no || String(row.id),
                name: row.requested_test || "", status: row.customer_approval_status || row.status || "",
                details: [row.technical_review_status || "", row.lab_manager_approval_status || ""],
              });
            }
          } else {
            const tasks = await allExcelRows<Task>((from, to) => supabase.from("tasks")
              .select("id,project_id,branch_task_number,task_name,status,users:technician_id(full_name,username)")
              .in("project_id", ids).order("id", { ascending: false }).range(from, to));
            for (const row of tasks) {
              const technician = Array.isArray(row.users) ? row.users[0] : row.users;
              data.push({
                id: row.id, projectId: row.project_id, number: String(row.branch_task_number ?? row.id),
                name: row.task_name || "", status: row.status || "بانتظار البدء",
                details: [technician?.full_name || technician?.username || ""],
              });
            }
          }
        }
        if (!active) return;
        const allowed = new Set(rows.map(row => Number(row.id)));
        setProjects(rows.map(row => ({ ...row, client_name: row.client_name || requestClientNames.get(Number(row.id)) || null })));
        setEntries(data.filter(row => allowed.has(Number(row.projectId))).sort((a, b) => b.id - a.id));
      } catch (failure) {
        const code = failure && typeof failure === "object" && "code" in failure
          ? String(failure.code ?? "").replace(/[^a-zA-Z0-9_-]/g, "").slice(0, 24)
          : "";
        const reference = stage + (code ? " / " + code : "");
        console.error("Workflow load failed:", reference, failure);
        if (active) {
          if (projectsReady) setRecordsError(reference);
          else setError(reference);
        }
      } finally {
        if (active) { setLoading(false); setRecordsLoading(false); }
      }
    })();
    return () => { active = false; };
  }, [external, revision]);

  const byId = useMemo(() => new Map(projects.map(row => [Number(row.id), row])), [projects]);
  const projectText = (p: Project) => [p.project_name, p.project_number, p.client_name, p.client_number].filter(Boolean).join(" — ") || "#" + p.id;
  const inSelectedBranch = (p: Project | undefined) => !salehExternal || selectedBranch === null || Number(p?.branch_id) === selectedBranch;
  const projectOptions = projects.filter(p => inSelectedBranch(p) && containsWords(projectText(p), projectSearch));
  const createLabel = external ? t("+ إنشاء طلب اختبار خارجي", "+ New external test request") : t("+ إسناد مهمة", "+ Assign task");
  const matches = entries.filter(row => {
    const project = byId.get(Number(row.projectId));
    return inSelectedBranch(project) && containsWords([row.number, row.name, row.status, ui(row.status), ...row.details, ...row.details.map(v => ui(v)), project ? projectText(project) : ""].join(" "), search);
  });
  const pageSize = 25;
  const pageCount = Math.max(1, Math.ceil(matches.length / pageSize));
  const currentPage = Math.min(page, pageCount);
  const shown = matches.slice((currentPage - 1) * pageSize, currentPage * pageSize);

  return (
    <main className="min-h-screen bg-gray-100 p-4 sm:p-8" dir={ar ? "rtl" : "ltr"}>
      <header className="mb-6 flex flex-wrap items-center gap-3">
        <BackButton href="/dashboard" />
        <h1 className="text-2xl font-bold text-blue-900 sm:text-3xl">
          {external ? t("طلبات الاختبارات الخارجية", "External test requests") : t("إسناد ومتابعة المهام", "Assign & track tasks")}
        </h1>
        {salehExternal && <label className="text-sm font-medium">
          {t("الفرع", "Branch")}
          <select className="ms-2 rounded-lg border bg-white p-2" value={selectedBranch ?? ""}
            onChange={event => { setSelectedBranch(event.target.value ? Number(event.target.value) : null); setProjectLimit(8); setPage(1); }}>
            <option value="">{t("القريات والخبر", "Al Qurayyat and Al Khobar")}</option>
            <option value="1">{t("القريات", "Al Qurayyat")}</option>
            <option value="3">{t("الخبر", "Al Khobar")}</option>
          </select>
        </label>}
        <button type="button" onClick={() => setRevision(value => value + 1)} disabled={loading || recordsLoading}
          className="ms-auto rounded-lg border bg-white px-4 py-2 disabled:opacity-50">{t("تحديث", "Refresh")}</button>
      </header>
      {loading ? <p role="status" className="rounded-xl bg-white p-6">{t("جارٍ تحميل البيانات…", "Loading…")}</p> :
        error ? <div role="alert" className="rounded-xl bg-red-50 p-6 text-red-800">
          {t("تعذّر تحميل البيانات أو التحقق من الصلاحية. حدّث الصفحة للمحاولة مجدداً.", "Could not load records or verify access. Refresh to try again.")}
          <p className="mt-2 font-mono text-sm" dir="ltr">{error}</p>
        </div> : <>
          <section className="mb-6 rounded-xl bg-white p-5 shadow">
            <h2 className="mb-2 text-lg font-bold">{canCreate && (!salehExternal || selectedBranch !== 3) ? (external ? t("إنشاء طلب اختبار خارجي", "Create external test request") : t("إسناد مهمة لفني", "Assign a task to a technician")) : t("فتح سجلات مشروع", "Open project records")}</h2>
            <label className="block text-sm font-medium">{t("ابحث باسم العميل أو المشروع أو الرقم", "Search client, project or number")}
              <input value={projectSearch} onChange={event => { setProjectSearch(event.target.value); setProjectLimit(8); }}
                className="mt-1 block w-full rounded-lg border p-3" placeholder={t("اكتب اسم العميل أو المشروع", "Type client or project name")} />
            </label>
            <p className="my-2 text-sm text-slate-500">{t("المشاريع المطابقة:", "Matching projects:")} {projectOptions.length}</p>
            <div className="space-y-2">
              {projectOptions.slice(0, projectLimit).map(project => <div key={project.id} className="flex flex-wrap items-center justify-between gap-3 rounded-lg border p-3">
                <div className="min-w-0 flex-1">
                  <strong className="block break-words">{project.project_name || "#" + project.id}</strong>
                  {salehExternal && <span className="text-xs text-slate-500">
                    {Number(project.branch_id) === 3 ? t("الخبر · عرض فقط", "Al Khobar · View only") : t("القريات", "Al Qurayyat")}
                  </span>}
                  <p className="break-words text-sm text-slate-600">{[project.client_name, project.project_number, project.client_number].filter(Boolean).join(" — ") || t("بيانات العميل غير متاحة", "Client details unavailable")}</p>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  {canCreate && (!salehExternal || Number(project.branch_id) === 1) && <Link href={base + "/" + project.id + (external ? "#new-request" : "#new-task")} className="rounded-lg bg-blue-700 px-4 py-2 text-center font-medium text-white">{createLabel}</Link>}
                  <Link href={base + "/" + project.id} className="rounded-lg border px-4 py-2 text-blue-700">{t("عرض", "View")}</Link>
                </div>
              </div>)}
              {!projectOptions.length && <p className="rounded-lg bg-slate-50 p-4">{t("لا توجد مشاريع مطابقة. جرّب اسماً أو رقماً آخر.", "No matching projects. Try a different name or number.")}</p>}
            </div>
            {projectOptions.length > projectLimit && <button type="button" onClick={() => setProjectLimit(value => value + 25)} className="mt-3 rounded-lg border px-4 py-2">{t("عرض المزيد", "Show more")}</button>}
          </section>

          <section className="rounded-xl bg-white p-5 shadow">
            <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
              <h2 className="text-xl font-bold">{external ? t("الطلبات المسجلة", "Recorded requests") : t("المهام المسندة", "Assigned tasks")} <span className="text-sm font-normal text-gray-500">({matches.length})</span></h2>
              <input aria-label={t("بحث في السجلات", "Search records")} value={search} onChange={event => { setSearch(event.target.value); setPage(1); }}
                className="w-full rounded-lg border p-3 sm:w-80" placeholder={t("بحث بالرقم، الفحص، المشروع، العميل أو الحالة", "Search number, test, project, client or status")} />
            </div>
            {recordsLoading ? <p role="status" className="p-5 text-slate-500">{t("جارٍ تحميل السجلات…", "Loading records…")}</p> : recordsError ? <div role="alert" className="rounded-lg bg-red-50 p-4 text-red-800">
              {t("تعذّر تحميل القائمة المجمعة، لكن يمكنك اختيار المشروع وفتح طلباته أو مهامه من الأعلى.", "Could not load the combined list. You can still select a project above and open its requests or tasks.")}
              <p className="mt-2 font-mono text-sm" dir="ltr">{recordsError}</p>
            </div> : !shown.length ? <p className="p-5 text-gray-500">{t("لا توجد سجلات مطابقة.", "No matching records.")}</p> :
              <div className="overflow-x-auto">
                <table className="w-full min-w-[630px] text-sm">
                  <thead className="bg-slate-50">
                    <tr>{[t("الرقم", "Number"), external ? t("الاختبار", "Test") : t("المهمة", "Task"), t("المشروع والعميل", "Project / client"), t("الحالة", "Status"), t("الإجراء", "Action")].map(label => <th key={label} className="p-3 text-start">{label}</th>)}</tr>
                  </thead>
                  <tbody>{shown.map(row => {
                    const project = byId.get(Number(row.projectId));
                    return <tr key={row.id} className="border-t hover:bg-slate-50">
                      <td className="p-3 font-semibold">{row.number}</td><td className="p-3">{row.name || "—"}
                        {!external && row.details[0] && <span className="mt-1 block text-xs text-slate-500">{t("الفني:", "Technician:")} {row.details[0]}</span>}
                      </td>
                      <td className="p-3">{project ? projectText(project) : "—"}
                        {salehExternal && project && <span className="block text-xs text-slate-500">
                          {Number(project.branch_id) === 3 ? t("الخبر", "Al Khobar") : t("القريات", "Al Qurayyat")}
                        </span>}
                      </td>
                      <td className="p-3">{external ? <>
                        <div>{t("العميل:", "Client:")} {row.status ? ui(row.status) : "—"}</div>
                        <div className="text-xs text-slate-500">{t("الفني:", "Technical:")} {row.details[0] ? ui(row.details[0]) : "—"}</div>
                        <div className="text-xs text-slate-500">{t("مدير المختبر:", "Lab manager:")} {row.details[1] ? ui(row.details[1]) : "—"}</div>
                      </> : (row.status ? ui(row.status) : "—")}</td>
                      <td className="p-3"><Link className="font-medium text-blue-700 underline" href={base + "/" + row.projectId + "#" + (external ? "request-" : "task-") + row.id}>{t("عرض", "View")}</Link></td>
                    </tr>;
                  })}</tbody>
                </table>
              </div>}
            {pageCount > 1 && <footer className="mt-4 flex flex-wrap items-center justify-center gap-3">
              <button type="button" disabled={currentPage === 1} onClick={() => setPage(currentPage - 1)} className="rounded border px-4 py-2 disabled:opacity-50">{t("السابق", "Previous")}</button>
              <span>{currentPage} / {pageCount}</span>
              <button type="button" disabled={currentPage === pageCount} onClick={() => setPage(currentPage + 1)} className="rounded border px-4 py-2 disabled:opacity-50">{t("التالي", "Next")}</button>
            </footer>}
          </section>
        </>}
    </main>
  );
}

export default function ProjectWorkflowIndex({ mode }: { mode: ProjectWorkflowMode }) {
  return <ProtectedRoute allowedRoles={[...projectWorkflowRoles]}><WorkflowIndex mode={mode} /></ProtectedRoute>;
}
