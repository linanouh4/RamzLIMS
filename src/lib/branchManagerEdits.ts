type BranchUser = { id?: number | string | null; role?: string | null; branch_id?: number | null } | null | undefined;

export function hasSalehKhobarAccess(user: BranchUser) {
  return Number(user?.id) === 4 &&
    user?.role?.trim().toLowerCase() === "technical_manager" &&
    Number(user?.branch_id) === 1;
}

export function editableBranch(user: BranchUser) {
  const branch = Number(user?.branch_id);
  return user?.role?.trim().toLowerCase() === "branch_manager" && [2, 3, 4].includes(branch)
    ? branch : null;
}

export function canEditOwnBranch(user: BranchUser, branchId: number | null | undefined) {
  const branch = editableBranch(user);
  return branch !== null && branch === Number(branchId);
}

export function canEditQuotationOwnBranch(
  user: BranchUser,
  branchId: number | null | undefined
) {
  return canEditOwnBranch(user, branchId) ||
    (hasSalehKhobarAccess(user) && Number(branchId) === 3) ||
    (
      user?.role?.trim().toLowerCase() === "technical_manager" &&
      Number(user?.branch_id) === 1 &&
      Number(branchId) === 1
    );
}
