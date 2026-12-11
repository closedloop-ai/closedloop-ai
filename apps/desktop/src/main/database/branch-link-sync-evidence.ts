import {
  ArtifactRefRelation,
  deriveBranchParticipationFromEvidence,
} from "@repo/api/src/types/session-artifact-link";
import {
  branchLifecycleEventsForPersistedBranchLink,
  branchLifecycleEventsForPersistedPrLink,
} from "./branch-lifecycle-events.js";
import type { SqliteArtifactLinkRow } from "./db-row-types.js";
import { resolveLinkObservedAt } from "./sync-source-link-fields.js";
import { toArtifactRefRelation } from "./sync-source-link-relation.js";

export function persistedBranchLinkSyncEvidence(link: SqliteArtifactLinkRow) {
  const observedAt = resolveLinkObservedAt(link);
  const relation =
    toArtifactRefRelation(link.relation) ?? ArtifactRefRelation.Workspace;
  const branchLifecycleEvents = branchLifecycleEventsForPersistedBranchLink(
    link,
    relation,
    observedAt
  );
  const branchParticipation = deriveBranchParticipationFromEvidence({
    relation,
    method: link.method,
    branchLifecycleEvents,
  });
  return { observedAt, relation, branchLifecycleEvents, branchParticipation };
}

export function persistedPullRequestLinkSyncEvidence(
  link: SqliteArtifactLinkRow
) {
  const observedAt = resolveLinkObservedAt(link);
  const relation =
    toArtifactRefRelation(link.relation) ?? ArtifactRefRelation.Referenced;
  const branchLifecycleEvents = branchLifecycleEventsForPersistedPrLink(
    link,
    relation,
    observedAt
  );
  const branchParticipation = deriveBranchParticipationFromEvidence({
    relation,
    method: link.method,
    branchLifecycleEvents,
  });
  return { observedAt, relation, branchLifecycleEvents, branchParticipation };
}
