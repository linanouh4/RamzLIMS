export type ClaimItem = {
  description: string;
  permit_number: string | null;
  district: string | null;
  test_date: string | null;
  report_number: string | null;
  points: number | null;
  amount: number;
};

type ClaimHeader = {
  branch_id: number;
  client_id: number;
  project_id: number | null;
  claim_number: string;
  issue_date: string;
  attention: string;
  subject: string;
  payment_days: number;
  terms: string;
  bank_details: string;
  total_in_words: string;
  vat_rate: number;
  vat_included: boolean;
};

export type ClaimInput = ClaimHeader & { id?: number; revision?: number };

export type ClaimListRow = {
  id: number;
  branch_id: number;
  claim_number: string;
  issue_date: string;
  client_name: string;
  project_name: string;
  total: number;
  approved_at: string | null;
  accountant_approved_at: string | null;
  admin_approved_at: string | null;
};

export type Claim = ClaimListRow & ClaimHeader & {
  revision: number;
  accountant_approved_by: number | null;
  admin_approved_by: number | null;
  accountant_approval_signature: string | null;
  admin_approval_signature: string | null;
  admin_approval_stamp: string | null;
  items: ClaimItem[];
  subtotal: number;
  vat_amount: number;
  approved_by_name: string | null;
  accountant_approved_by_name: string | null;
  admin_approved_by_name: string | null;
};

export type ClaimDocument = Omit<Claim, "id" | "revision" | "accountant_approved_by" | "admin_approved_by">;

export const claimBranchWriters = ["branch_manager", "technical_manager"];
export const claimRoles = ["admin", "accountant", "lab_manager", "quality_manager", ...claimBranchWriters];

export const claimApproval = {
  accountant: { label: "المحاسب", date: "accountant_approved_at", name: "accountant_approved_by_name" },
  admin: { label: "مدير المختبر", date: "admin_approved_at", name: "admin_approved_by_name" },
  technical: { label: "المدير الفني", date: "approved_at", name: "approved_by_name" },
} as const;

export function claimApprovalStatus(claim: Pick<ClaimListRow, "accountant_approved_at" | "admin_approved_at">) {
  if (!claim.accountant_approved_at && !claim.admin_approved_at) return "بانتظار موافقة المحاسب ومدير المختبر";
  if (!claim.accountant_approved_at) return "بانتظار موافقة المحاسب";
  if (!claim.admin_approved_at) return "بانتظار موافقة مدير المختبر";
  return "معتمدة";
}

export function claimError(error: unknown) {
  return error && typeof error === "object" && "message" in error
    ? String(error.message)
    : "تعذّر إتمام العملية. يرجى إعادة المحاولة.";
}

export function claimTotals(amounts: number[], vatRate: number, vatIncluded: boolean) {
  const enteredCents = amounts.reduce((total, amount) => total + Math.round(Math.round(amount * 10000) / 100), 0);
  const rateBasisPoints = Math.round(vatRate * 100);
  if (vatIncluded) {
    const divisor = 10000 + rateBasisPoints;
    const subtotalCents = Math.floor(enteredCents / divisor) * 10000
      + Math.round((enteredCents % divisor) * 10000 / divisor);
    return { subtotal: subtotalCents / 100, vat: (enteredCents - subtotalCents) / 100, total: enteredCents / 100 };
  }
  const subtotalCents = enteredCents;
  const vatCents = Math.floor(subtotalCents / 10000) * rateBasisPoints
    + Math.round((subtotalCents % 10000) * rateBasisPoints / 10000);
  return { subtotal: subtotalCents / 100, vat: vatCents / 100, total: (subtotalCents + vatCents) / 100 };
}
