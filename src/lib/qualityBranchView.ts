const preference = "ramz.quality_manager.8.branch";

export const qualityBranches = [1, 4] as const;
export type QualityBranch = (typeof qualityBranches)[number];

type Staff = { id?: number | string; role?: string } | null | undefined;

export function hasQualityBranchView(staff: Staff): boolean {
  return Number(staff?.id) === 8 && staff?.role?.trim().toLowerCase() === "quality_manager";
}

export function getQualityBranchView(staff: Staff): QualityBranch | null {
  if (!hasQualityBranchView(staff)) return null;
  return typeof window !== "undefined" && sessionStorage.getItem(preference) === "4" ? 4 : 1;
}

export function setQualityBranchView(staff: Staff, branch: number): void {
  if (hasQualityBranchView(staff) && (branch === 1 || branch === 4)) {
    sessionStorage.setItem(preference, String(branch));
  }
}
