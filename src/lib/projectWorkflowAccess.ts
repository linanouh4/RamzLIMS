import { hasSalehKhobarAccess } from "@/lib/branchManagerEdits";
import { getPreferredBranch } from "@/lib/branchPreference";
import { supabase } from "@/lib/supabase";

// Match the existing Projects navigation. Action permissions remain in ProjectWorkflowView.
export const projectWorkflowRoles = [
  "admin", "accountant", "branch_manager", "technical_manager", "lab_manager", "reception",
] as const;

export type ProjectWorkflowMode = "external" | "tasks";

export function canOpenProjectWorkflows(role?: string | null) {
  return projectWorkflowRoles.some(item => item === role?.toLowerCase());
}

export function workflowPath(mode: ProjectWorkflowMode) {
  return mode === "external" ? "/external-test-requests" : "/task-assignment";
}

export async function loadProjectWorkflowScope(mode?: ProjectWorkflowMode) {
  const session = await supabase.auth.getUser();
  if (session.error || !session.data.user) throw new Error("Missing session");
  const { data, error } = await supabase.from("users").select("id,role,branch_id,auth_user_id")
    .eq("auth_user_id", session.data.user.id).single();
  if (error || !data || data.auth_user_id !== session.data.user.id) throw new Error("Cannot verify user");
  const current = {
    id: Number(data.id),
    role: String(data.role || "").trim().toLowerCase(),
    branch_id: data.branch_id == null ? null : Number(data.branch_id),
  };
  if (!canOpenProjectWorkflows(current.role)) throw new Error("Project access denied");
  const centralAccountant = mode === "external" && current.role === "accountant";
  const salehExternal = mode === "external" && hasSalehKhobarAccess(current);
  if (current.role !== "admin" && !centralAccountant && (!current.branch_id || !Number.isSafeInteger(current.branch_id))) {
    throw new Error("Missing branch");
  }
  const listBranch = centralAccountant || salehExternal ? null : current.role === "admin" ? Number(getPreferredBranch(current)) || null : current.branch_id;
  return { ...current, listBranch, centralAccountant, salehExternal };
}
