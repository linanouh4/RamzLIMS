"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import ProtectedRoute from "@/components/ProtectedRoute";
import BackButton from "@/components/BackButton";
import { useLanguage } from "@/components/LanguageProvider";
import { useUiText } from "@/lib/uiText";
import { allExcelRows, excelRowsForIds } from "@/lib/excelExport";
import { supabase } from "@/lib/supabase";
import { loadProjectWorkflowScope, projectWorkflowRoles, workflowPath, type ProjectWorkflowMode } from "@/lib/projectWorkflowAccess";

type Project = {
  id: number;
  project_name: string | null;
  project_number: string | null;
  client_id: number | null;
  client_name?: string | null;
  branch_id: number | null;
};
type Request = {
  id: number;
  project_id: number;
  request_no: string | null;
  requested_test: string | null;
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
    .trim().toLowerCase();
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
  const [selectedProject, setSelectedProject] = useState("");
  const [search, setSearch] = useState("");
  const [page, setPage] = useState(1);
  const [loading, setLoading] = useState(true);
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
    setSelectedProject("");
    setPage(1);
    void (async () => {
      let stage = "AUTH";
      let projectsReady = false;
      try {
        const scope = await loadProjectWorkflowScope();
        if (!active) return;
        stage = "PROJECTS";
        let query = supabase.from("projects").select("id,project_name,project_number,client_id,branch_id").order("id", { ascending: false });
        if (scope.listBranch !== null) query = query.eq("branch_id", scope.listBranch);
        const projectRows = await allExcelRows<Project>((from, to) => query.range(from, to));
        if (!active) return;
        setProjects(projectRows);
        projectsReady = true;

        stage = "CLIENTS";
        const clientIds = [...new Set(projectRows.flatMap(row => row.client_id == null ? [] : [Number(row.client_id)]))];
        let clients: { id: number; client_name: string | null }[] = [];
        try {
          clients = await excelRowsForIds<{ id: number; client_name: string | null }>(clientIds, (ids, from, to) => {
            let clientQuery = supabase.from("clients").select("id,client_name").in("id", ids).order("id");
            if (scope.role !== "admin") clientQuery = clientQuery.eq("branch_id", scope.branch_id);
            return clientQuery.range(from, to);
          });
        } catch (failure) {
          // Client names are optional for opening an authorized project.
          console.warn("Workflow client name lookup failed", failure);
        }
        if (!active) return;
        const names = new Map(clients.map(client => [Number(client.id), client.client_name]));
        const rows = projectRows.map(row => ({ ...row, client_name: names.get(Number(row.client_id)) ?? null }));
        setProjects(rows);

        stage = external ? "REQUESTS" : "TASKS";
        const data: Entry[] = [];
        // Scope each request to visible project IDs; small batches avoid URL length limits.
        for (let start = 0; active && start < rows.length; start += 75) {
          const ids = rows.slice(start, start + 75).map(row => row.id);
          if (external) {
            const requests = await allExcelRows<Request>((from, to) => supabase.from("external_test_requests")
              .select("id,project_id,request_no,requested_test,status,customer_approval_status,technical_review_status,lab_manager_approval_status")
              .in("project_id", ids).order("id", { ascending: false }).range(from, to));
            for (const row of requests) data.push({
              id: row.id, projectId: row.project_id, number: row.request_no || String(row.id),
              name: row.requested_test || "", status: row.customer_approval_status || row.status || "",
              details: [row.technical_review_status || "", row.lab_manager_approval_status || ""],
            });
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
        setProjects(rows);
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
        if (active) setLoading(false);
      }
    })();
    return () => { active = false; };
  }, [external, revision]);

  const byId = useMemo(() => new Map(projects.map(row => [Number(row.id), row])), [projects]);
  const projectText = (p: Project) => [p.project_name, p.project_number, p.client_name].filter(Boolean).join(" — ") || "#" + p.id;
  const projectOptions = projects.filter(p => normalize(projectText(p)).includes(normalize(projectSearch)));
  const selected = byId.get(Number(selectedProject));
  const options = selected && !projectOptions.some(p => p.id === selected.id) ? [selected, ...projectOptions] : projectOptions;
  const matches = entries.filter(row => {
    const project = byId.get(Number(row.projectId));
    return normalize([row.number, row.name, row.status, ui(row.status), ...row.details, ...row.details.map(v => ui(v)), project ? projectText(project) : ""].join(" ")).includes(normalize(search));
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
        <button type="button" onClick={() => setRevision(value => value + 1)} disabled={loading}
          className="ms-auto rounded-lg border bg-white px-4 py-2 disabled:opacity-50">{t("تحديث", "Refresh")}</button>
      </header>
      {loading ? <p role="status" className="rounded-xl bg-white p-6">{t("جارٍ تحميل البيانات…", "Loading…")}</p> :
        error ? <div role="alert" className="rounded-xl bg-red-50 p-6 text-red-800">
          {t("تعذّر تحميل البيانات أو التحقق من الصلاحية. حدّث الصفحة للمحاولة مجدداً.", "Could not load records or verify access. Refresh to try again.")}
          <p className="mt-2 font-mono text-sm" dir="ltr">{error}</p>
        </div> : <>
          <section className="mb-6 rounded-xl bg-white p-5 shadow">
            <h2 className="mb-4 text-lg font-bold">{external ? t("فتح طلبات مشروع", "Open project requests") : t("إسناد أو متابعة مهام مشروع", "Assign or track project tasks")}</h2>
            <div className="grid items-end gap-3 md:grid-cols-[1fr_2fr_auto]">
              <label className="block text-sm font-medium">{t("البحث عن مشروع أو عميل", "Find a project or client")}
                <input value={projectSearch} onChange={event => { setProjectSearch(event.target.value); setSelectedProject(""); }}
                  className="mt-1 block w-full rounded-lg border p-3" placeholder={t("اسم أو رقم المشروع", "Project name or number")} />
              </label>
              <label className="block text-sm font-medium">{t("اختيار المشروع", "Select project")}
                <select value={selectedProject} onChange={event => setSelectedProject(event.target.value)} className="mt-1 block w-full rounded-lg border p-3">
                  <option value="">{options.length ? t("اختر المشروع", "Choose a project") : t("لا توجد مشاريع مطابقة", "No matching projects")}</option>
                  {options.map(project => <option key={project.id} value={String(project.id)}>{projectText(project)}</option>)}
                </select>
              </label>
              {selected ? <Link href={base + "/" + selected.id} className="rounded-lg bg-blue-700 px-5 py-3 text-center font-medium text-white">{t("فتح", "Open")}</Link> :
                <button disabled className="rounded-lg bg-gray-300 px-5 py-3 text-gray-600">{t("فتح", "Open")}</button>}
            </div>
          </section>

          <section className="rounded-xl bg-white p-5 shadow">
            <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
              <h2 className="text-xl font-bold">{external ? t("الطلبات المسجلة", "Recorded requests") : t("المهام المسندة", "Assigned tasks")} <span className="text-sm font-normal text-gray-500">({matches.length})</span></h2>
              <input aria-label={t("بحث في السجلات", "Search records")} value={search} onChange={event => { setSearch(event.target.value); setPage(1); }}
                className="w-full rounded-lg border p-3 sm:w-80" placeholder={t("بحث بالرقم، الفحص، المشروع، العميل أو الحالة", "Search number, test, project, client or status")} />
            </div>
            {recordsError ? <div role="alert" className="rounded-lg bg-red-50 p-4 text-red-800">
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
                      <td className="p-3">{project ? projectText(project) : "—"}</td>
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
