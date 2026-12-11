import { ArtifactType, LinkType } from "@repo/api/src/types/artifact.ts";
import {
  linkEndpoint,
  resolvedLink,
} from "@repo/app/shared/components/generic-artifact-surface/preview/components/__tests__/support/linked-artifact-fixtures.ts";

export const reportedSessionBranchNames = [
  "worktree-pln-1775-m3-m5",
  "worktree-iss-5517-facet-counts",
  "worktree-iss-5551-cost-rollup",
  "worktree-iss-5705-status-fold",
  "worktree-iss-5871-timeline-bands",
  "worktree-iss-bundled-pr-page-size",
] as const;

export function createSessionResolvedBranchLinks(
  sessionId: string,
  names: readonly string[]
) {
  const source = linkEndpoint({ id: sessionId, type: ArtifactType.Session });
  return names.map((name, index) =>
    resolvedLink(
      `branch-link-${index}`,
      LinkType.RelatesTo,
      source,
      linkEndpoint({
        id: `artifact-${index}`,
        name,
        slug: `BRN-${index}`,
        type: ArtifactType.Branch,
      })
    )
  );
}
