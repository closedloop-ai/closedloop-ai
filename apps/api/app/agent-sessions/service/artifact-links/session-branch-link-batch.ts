import { BranchPushSource, LinkType } from "@repo/api/src/types/artifact";
import { acquireSessionArtifactLinksAdvisoryLock } from "../advisory-locks";
import type { AgentSessionUpsertTx } from "../records";
import {
  type BranchRefAggregate,
  hasPullRequestHeadPushEvidence,
} from "./branch-ref-aggregate";
import { upsertSessionBranchLinkRows } from "./session-branch-link-rows-upsert";
import {
  buildSessionBranchLinkWriteData,
  SessionBranchLinkEvidenceSource,
} from "./session-branch-link-writer";

export async function persistSessionBranchLinkBatch(
  tx: AgentSessionUpsertTx,
  input: {
    organizationId: string;
    sessionArtifactId: string;
    byArtifact: ReadonlyMap<string, BranchRefAggregate>;
  }
): Promise<void> {
  const entries = [...input.byArtifact].sort(([left], [right]) =>
    left.localeCompare(right)
  );
  if (entries.length === 0) {
    return;
  }
  const pushes = entries.flatMap(([id, aggregate]) => {
    const at =
      aggregate.pushedAt ??
      (hasPullRequestHeadPushEvidence(aggregate)
        ? aggregate.observedAt
        : undefined);
    let pushedAt = aggregate.pushObserved ? new Date() : null;
    if (at) {
      pushedAt = new Date(at);
    }
    return pushedAt && Number.isFinite(pushedAt.getTime())
      ? [{ id, pushedAt }]
      : [];
  });
  if (pushes.length > 0) {
    await tx.$executeRaw`
      UPDATE branch_detail AS branch
      SET first_pushed_at = incoming.pushed_at, push_source = ${BranchPushSource.Session}, updated_at = ${new Date()}
      FROM unnest(${pushes.map((row) => row.id)}::uuid[], ${pushes.map((row) => row.pushedAt.toISOString())}::timestamp[]) AS incoming(id, pushed_at)
      WHERE branch.organization_id = ${input.organizationId}::uuid AND branch.artifact_id = incoming.id
        AND (branch.first_pushed_at IS NULL OR branch.first_pushed_at > incoming.pushed_at)
    `;
  }
  await acquireSessionArtifactLinksAdvisoryLock(tx, {
    organizationId: input.organizationId,
    sessionArtifactId: input.sessionArtifactId,
  });
  const existing = await tx.artifactLink.findMany({
    where: {
      organizationId: input.organizationId,
      sourceId: input.sessionArtifactId,
      targetId: { in: entries.map(([id]) => id) },
      linkType: LinkType.RelatesTo,
    },
    select: {
      targetId: true,
      metadata: true,
      branchParticipation: true,
      branchParticipationMethod: true,
      branchParticipationObservedAt: true,
    },
  });
  const existingByTarget = new Map(existing.map((row) => [row.targetId, row]));
  await upsertSessionBranchLinkRows(tx, {
    organizationId: input.organizationId,
    sessionArtifactId: input.sessionArtifactId,
    rows: entries.map(([targetId, aggregate]) => ({
      targetId,
      data: buildSessionBranchLinkWriteData({
        aggregate,
        existing: existingByTarget.get(targetId),
        evidenceSource:
          aggregate.branchRefObserved === false
            ? SessionBranchLinkEvidenceSource.PullRequestHead
            : SessionBranchLinkEvidenceSource.IndependentBranch,
      }),
    })),
  });
}
