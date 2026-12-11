import { statesSessionBranchTouch } from "@repo/api/src/session-linked-branch";
import type { SessionBranch } from "@repo/api/src/types/agent-session";
import { ArtifactType } from "@repo/api/src/types/artifact";
import {
  deriveBranchParticipationFromMetadata,
  parseSessionPrLinkMetadata,
} from "@repo/api/src/types/session-artifact-link";
import { declaresSessionBranchLinkKind } from "@repo/api/src/types/session-pr-link-metadata";
import { normalizeNullableString } from "./coercion";
import type { AgentSessionListRecord } from "./records";
import {
  resolveAuthoredPrLinkIdentity,
  type SourceLinkRecord,
} from "./session-pr-status";

function statesBranchTouch(link: SourceLinkRecord): boolean {
  return statesSessionBranchTouch({
    authoredPullRequest: resolveAuthoredPrLinkIdentity(link) !== null,
    participation: link.branchParticipation,
  });
}

function statesLegacyBranchTouch(link: SourceLinkRecord): boolean {
  const metadata = parseSessionPrLinkMetadata(link.metadata);
  if (!declaresSessionBranchLinkKind(metadata)) {
    return false;
  }
  return deriveBranchParticipationFromMetadata(metadata) !== undefined;
}

export function deriveTouchedBranches(
  record: AgentSessionListRecord
): SessionBranch[] {
  const byArtifactId = new Map<string, SessionBranch>();
  for (const link of record.artifact.sourceLinks ?? []) {
    const target = link.target;
    if (!target?.branch || target.type !== ArtifactType.Branch) {
      continue;
    }
    if (!(statesBranchTouch(link) || statesLegacyBranchTouch(link))) {
      continue;
    }
    const name = normalizeNullableString(target.name);
    if (!name || byArtifactId.has(target.id)) {
      continue;
    }
    byArtifactId.set(target.id, { name, branchArtifactId: target.id });
  }
  return [...byArtifactId.values()];
}
