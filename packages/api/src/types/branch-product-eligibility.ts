export const BranchProductEligibility = {
  Eligible: "eligible",
  Ineligible: "ineligible",
} as const;
export type BranchProductEligibility =
  (typeof BranchProductEligibility)[keyof typeof BranchProductEligibility];
