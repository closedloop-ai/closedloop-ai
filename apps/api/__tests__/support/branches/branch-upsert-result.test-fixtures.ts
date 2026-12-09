import type { PullRequestArtifactLinkResult } from "@repo/api/src/types/pull-request-artifact-link";

const LINK_ROW = { id: "produces-link-1" };

const PLAN_LINK: PullRequestArtifactLinkResult = {
  sourceArtifactId: "plan-1",
  linkId: LINK_ROW.id,
};

function value<T>(
  row: T,
  created: boolean,
  linkedArtifacts: PullRequestArtifactLinkResult[]
) {
  return { ok: true, value: { ...row, created, linkedArtifacts } };
}

export const branchUpsert = {
  linkRow: LINK_ROW,
  created: <T>(row: T) => value(row, true, []),
  updated: <T>(row: T) => value(row, false, []),
  createdLinked: <T>(row: T) => value(row, true, [PLAN_LINK]),
  updatedLinked: <T>(row: T) => value(row, false, [PLAN_LINK]),
};
