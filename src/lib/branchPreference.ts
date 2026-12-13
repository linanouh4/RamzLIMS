import { getSavedUser } from "@/lib/auth";

type BranchStaff = { id?: number | string | null; role?: string | null } | null;

function keyFor(user: BranchStaff) {
  return user?.id && user.role ? `ramz.branch.${user.id}.${user.role.trim().toLowerCase()}` : null;
}

function validBranch(value: string | null) {
  return value !== null && /^[1-9]\d*$/.test(value) && Number.isSafeInteger(Number(value)) ? value : "";
}

export function getPreferredBranch(user: BranchStaff = getSavedUser()) {
  const key = keyFor(user);
  if (typeof window === "undefined" || !key) return "";
  try {
    const saved = localStorage.getItem(key);
    if (saved !== null) return validBranch(saved);
    return user?.role?.trim().toLowerCase() === "admin" ? validBranch(sessionStorage.getItem("ramz.admin.clientBranch")) : "";
  } catch {
    return "";
  }
}

export function savePreferredBranch(branch: string, user: BranchStaff = getSavedUser()) {
  const key = keyFor(user);
  if (typeof window === "undefined" || !key) return;
  try {
    localStorage.setItem(key, validBranch(branch));
  } catch {
    // The active filter can still be changed when browser storage is unavailable.
  }
}
