import type { BranchCanonicalActivityReadMethods } from "./branch-activity-read.js";
import type { BranchMetricEventEvidenceMethods } from "./branch-metric-event-provenance.js";

export type BranchReadFacadeMethods = BranchCanonicalActivityReadMethods &
  BranchMetricEventEvidenceMethods;
