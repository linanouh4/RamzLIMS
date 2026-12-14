type BranchUser = { role?: string | null; branch_id?: number | null } | null | undefined;

export function editableBranch(user: BranchUser) {
  const branch = Number(user?.branch_id);
  return user?.role?.trim().toLowerCase() === "branch_manager" && [2, 3, 4].includes(branch)
    ? branch : null;
}

export function canEditOwnBranch(user: BranchUser, branchId: number | null | undefined) {
  const branch = editableBranch(user);
  return branch !== null && branch === Number(branchId);
}
