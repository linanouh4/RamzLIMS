type BranchRequestActor = {
  id?: number | string | null;
  role?: string | null;
  branch_id?: number | null;
};

const qurayyatBranchId = 1;
const qurayyatRequestRoles = ["quality_manager", "technical_manager"];

export function getBranchRequestSubmissionBranch(actor?: BranchRequestActor | null) {
  const role = actor?.role?.trim().toLowerCase() ?? "";
  const branch = actor?.branch_id ?? null;

  if (role === "branch_manager") return branch;
  if (role === "admin" && Number(actor?.id) === 1) return qurayyatBranchId;
  if (role === "lab_manager" && (branch === null || branch === qurayyatBranchId)) return qurayyatBranchId;
  if (branch === qurayyatBranchId && qurayyatRequestRoles.includes(role)) return qurayyatBranchId;

  return null;
}

export function canOpenBranchRequests(actor?: BranchRequestActor | null) {
  const role = actor?.role?.trim().toLowerCase() ?? "";
  return ["admin", "accountant", "lab_manager", "branch_manager"].includes(role)
    || getBranchRequestSubmissionBranch(actor) !== null;
}
