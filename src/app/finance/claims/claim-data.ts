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
};

export type Claim = ClaimListRow & ClaimHeader & {
  revision: number;
  items: ClaimItem[];
  subtotal: number;
  vat_amount: number;
  approved_by_name: string | null;
};

export type ClaimDocument = Omit<Claim, "id" | "revision">;

export const claimBranchWriters = ["branch_manager", "technical_manager"];
export const claimRoles = ["admin", "accountant", "lab_manager", "quality_manager", ...claimBranchWriters];

export function claimError(error: unknown) {
  return error && typeof error === "object" && "message" in error
    ? String(error.message)
    : "تعذّر إتمام العملية. يرجى إعادة المحاولة.";
}

export function claimTotals(amounts: number[], vatRate: number) {
  const subtotalCents = amounts.reduce((total, amount) => total + Math.round(amount * 100), 0);
  const rateBasisPoints = Math.round(vatRate * 100);
  const vatCents = Math.floor(subtotalCents / 10000) * rateBasisPoints
    + Math.round((subtotalCents % 10000) * rateBasisPoints / 10000);
  return { subtotal: subtotalCents / 100, vat: vatCents / 100, total: (subtotalCents + vatCents) / 100 };
}
