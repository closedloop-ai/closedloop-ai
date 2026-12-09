import type { ReportData } from "./report-model";

export const REPORT_POLICY = {
  policyBasis: "ASC 350-40 · project-stage model",
  policyVersion: "Not connected",
  policyEffectiveFrom: "2026-07-01",
  policyNote:
    "The requested reporting basis is the existing ASC 350-40 project-stage model, effective July 1, 2026, with no early adoption of ASU 2025-06. Activity phases remain reporting dimensions after adoption; they do not alone determine recognition. ASU 2025-06 removes stage references and is effective for annual periods beginning after December 15, 2027; early adoption is permitted. The captured operational source contains no finance policy approval, activity-to-accounting-code mapping, recognition evidence or finance treatment decision. Those capabilities remain unconnected. Usage and inferred workflow phases do not establish capitalization eligibility.",
} satisfies Pick<
  ReportData,
  "policyBasis" | "policyVersion" | "policyEffectiveFrom" | "policyNote"
>;
