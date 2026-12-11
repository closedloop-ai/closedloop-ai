import type {
  BranchCanonicalActivityReadRequest,
  BranchCanonicalActivityRow,
} from "../database/branch-activity-read.js";
import {
  type BranchMetricEventEvidenceRead,
  type BranchMetricEventEvidenceRequest,
  emptyBranchMetricEventEvidenceRead,
} from "../database/branch-metric-event-provenance.js";
import type { BranchReadFacadeMethods } from "../database/branch-read-facades.js";

export function readBranchCanonicalActivityRowsForScope(
  source: Pick<BranchReadFacadeMethods, "readBranchCanonicalActivityRows">,
  request: BranchCanonicalActivityReadRequest
): Promise<BranchCanonicalActivityRow[]> {
  if (request.branchKeys.length === 0) {
    return Promise.resolve([]);
  }
  return source.readBranchCanonicalActivityRows(request);
}

export function readBranchMetricEventEvidenceForScope(
  source: Pick<BranchReadFacadeMethods, "readBranchMetricEventEvidence">,
  request: BranchMetricEventEvidenceRequest
): Promise<BranchMetricEventEvidenceRead> {
  if (request.branchKeys?.length === 0) {
    return Promise.resolve(emptyBranchMetricEventEvidenceRead());
  }
  return source.readBranchMetricEventEvidence(request);
}
