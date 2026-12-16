export function canSubmitJeddahFinance(user: {
  id?: number | string | null;
  branch_id?: number | string | null;
  role?: string | null;
} | null | undefined) {
  return Number(user?.id) === 22 && Number(user?.branch_id) === 2
    && user?.role?.trim().toLowerCase() === "technician";
}
