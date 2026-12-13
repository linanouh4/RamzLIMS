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

type BranchRequestApproval = {
  branch_id: number;
  requested_by: number | null;
  status: string;
  accountant_approved_by: number | null;
  accountant_approved_at: string | null;
  lab_approved_at: string | null;
};

export function canApproveBranchRequest(actor: BranchRequestActor | null | undefined, request: BranchRequestApproval) {
  if (!actor?.id || !["pending", "review"].includes(request.status) || request.lab_approved_at) return false;

  const actorId = Number(actor.id);
  const role = actor.role?.trim().toLowerCase();
  const isOwnRequest = actorId === Number(request.requested_by);
  const isPrimaryAdmin = actorId === 1 && role === "admin";

  if (role === "accountant") return !isOwnRequest && !request.accountant_approved_at;
  if ((!isPrimaryAdmin && role !== "lab_manager") || !request.accountant_approved_at) return false;
  if (actorId === Number(request.accountant_approved_by)) return false;

  return !isOwnRequest || (
    isPrimaryAdmin && request.branch_id === qurayyatBranchId && request.accountant_approved_by != null
  );
}
