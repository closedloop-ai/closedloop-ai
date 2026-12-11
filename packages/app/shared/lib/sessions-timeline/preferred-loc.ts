import type { BranchPageDetail } from "@repo/api/src/types/branch";
import type { SessionTimelineDetail } from "@repo/api/src/types/document-sessions";

export type PreferredLoc = {
  additions: number | null;
  deletions: number | null;
  churn: number | null;
};

export function resolvePreferredLoc(
  detail: BranchPageDetail | null | undefined
): PreferredLoc {
  if (detail && detail.additions != null && detail.deletions != null) {
    return {
      additions: detail.additions,
      deletions: detail.deletions,
      churn: detail.additions + detail.deletions,
    };
  }
  return { additions: null, deletions: null, churn: null };
}

export function resolveChurn(
  loc: PreferredLoc | undefined,
  detail: SessionTimelineDetail
): number | null {
  if (loc) {
    return loc.churn;
  }
  if (detail.additions != null && detail.deletions != null) {
    return detail.additions + detail.deletions;
  }
  return null;
}
