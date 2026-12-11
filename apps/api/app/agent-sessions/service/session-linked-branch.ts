import {
  pullRequestRaisedObservedAt,
  type SessionLinkedBranchCandidate,
  selectSessionLinkedBranch,
} from "@repo/api/src/session-linked-branch";
import { parseSessionPrLinkMetadata } from "@repo/api/src/types/session-artifact-link";
import { normalizeNullableString } from "./coercion";
import type { AgentSessionListRecord } from "./records";
import { resolveAuthoredPrLinkIdentity } from "./session-pr-status";

export type SessionLinkedBranch = {
  headBranch: string | null;
  branchArtifactId: string | null;
  repositoryFullName: string | null;
};

type CloudBranchLinkCandidate = SessionLinkedBranchCandidate & {
  branchArtifactId: string;
  repositoryFullName: string | null;
};

export function deriveSessionLinkedBranch(
  record: AgentSessionListRecord
): SessionLinkedBranch {
  const candidates: CloudBranchLinkCandidate[] = [];
  for (const link of record.artifact.sourceLinks ?? []) {
    const target = link.target;
    if (!target?.branch) {
      continue;
    }
    candidates.push({
      branchName: normalizeNullableString(target.name),
      authoredPullRequest: resolveAuthoredPrLinkIdentity(link) !== null,
      participation: link.branchParticipation,
      authoredPullRequestObservedAt: pullRequestRaisedObservedAt(
        parseSessionPrLinkMetadata(link.metadata)?.branchLifecycleEvents
      ),
      participationObservedAt: link.branchParticipationObservedAt,
      createdAt: link.createdAt,
      linkId: link.id,
      branchArtifactId: target.id,
      repositoryFullName: target.branch.repository?.fullName ?? null,
    });
  }
  const { headBranch, headLink } = selectSessionLinkedBranch(candidates);
  return {
    headBranch,
    branchArtifactId: headLink?.branchArtifactId ?? null,
    repositoryFullName: headLink?.repositoryFullName ?? null,
  };
}
