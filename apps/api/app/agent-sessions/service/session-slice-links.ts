import type { SyncedAgentSession } from "@repo/api/src/types/agent-session";
import { acquireTwinReferenceWriterLock } from "@/app/agent-components/twin-revision-sweep/twin-reference-lock";
import type { CollectBranchOwnerAssignments } from "@/app/branches/branch-owner-seed/branch-owner-seed";
import { isArtifactRefContinuationPart } from "./artifact-links/artifact-ref-pages";
import { persistSessionBranchArtifactLinks } from "./artifact-links/branch-links";
import { persistSessionCommitRefs } from "./artifact-links/commit-links";
import { persistSessionPullRequestDetails } from "./artifact-links/pull-request-details";
import {
  collectObservableRepositoryNames,
  resolveSessionRepositoryIdentity,
} from "./artifact-links/repository-authority";
import { persistSessionPullRequestArtifactLinks } from "./artifact-links/session-pr-link-persistence";
import { persistArtifactLinks } from "./artifact-links/slug-links";
import { persistSessionStorybookStoryLinks } from "./artifact-links/storybook-story-links";
import { toDate } from "./coercion";
import { persistSessionComponentUsage } from "./component-usage";
import { recordMonitoredActivityHoldStart } from "./monitored-activity-hold-ceiling";
import { persistMonitoredSessionActivity } from "./monitored-session-activity";
import type {
  MonitoredActivityCollisionReport,
  MonitoredActivityOutcomeCounts,
} from "./monitored-session-activity-persistence";
import type { AgentSessionUpsertTx } from "./records";

export type SessionSliceLinks = {
  indexKeyProjections: number;
  droppedOverflowUsageBuckets: readonly string[];
  monitoredActivityOutcomeCounts: MonitoredActivityOutcomeCounts;
  monitoredActivityCollisionReports: MonitoredActivityCollisionReport[];
  observedRepositoryFullNames: string[];
  retryRequired: boolean;
};

export async function persistSessionSliceLinks(
  tx: AgentSessionUpsertTx,
  input: Readonly<{
    collectAssigned?: CollectBranchOwnerAssignments;
    artifactId: string;
    computeTargetId: string;
    organizationId: string;
    monitoredActivityHeldSince: Date | null;
    monitoredActivityHoldPartRetained?: boolean | null;
    session: SyncedAgentSession;
    shouldUpdatePullRequestLinks: boolean;
    /** The session watermark (`shouldUpdateGuardedColumns`); see the story lane. */
    shouldUpdateStorybookStoryLinks: boolean;
    slugMap: Map<string, string>;
    syncTimestamp: Date;
  }>
): Promise<SessionSliceLinks> {
  const { artifactId, organizationId, session } = input;

  await persistArtifactLinks(
    tx,
    organizationId,
    artifactId,
    session.artifactRefs,
    input.slugMap,
    resolveArtifactContributionAt(session),
    !isArtifactRefContinuationPart(session)
  );
  await persistSessionStorybookStoryLinks(tx, {
    organizationId,
    sessionArtifactId: artifactId,
    artifactRefs: session.artifactRefs,
    sessionContributedAt: resolveArtifactContributionAt(session),
    shouldReplace: input.shouldUpdateStorybookStoryLinks,
    retractUnsent: !isArtifactRefContinuationPart(session),
  });
  const repositoryIdentity = await resolveSessionRepositoryIdentity(
    tx,
    organizationId,
    [session]
  );
  await persistSessionBranchArtifactLinks(
    tx,
    organizationId,
    artifactId,
    session.artifactRefs,
    repositoryIdentity.authorities,
    input.collectAssigned
  );
  const pullRequestLane = await persistSessionPullRequestDetails(
    tx,
    organizationId,
    artifactId,
    session.artifactRefs,
    repositoryIdentity.authorities,
    {
      shouldUpdatePullRequestLinks: input.shouldUpdatePullRequestLinks,
      providerLocksHeld: true,
    }
  );
  if (input.shouldUpdatePullRequestLinks) {
    await persistSessionPullRequestArtifactLinks(tx, {
      organizationId,
      sessionArtifactId: artifactId,
      session,
      pullRequestDetails: pullRequestLane.details,
      providerLocksHeld: true,
    });
  }
  const monitoredActivity = await persistMonitoredSessionActivity(tx, {
    organizationId,
    sessionArtifactId: artifactId,
    artifactRefs: session.artifactRefs,
    pullRequestLane,
    repositoryIdentity,
    receivedAt: input.syncTimestamp,
    monitoredActivityHeldSince: input.monitoredActivityHeldSince,
  });
  await recordMonitoredActivityHoldStart(tx, {
    sessionArtifactId: artifactId,
    storedHeldSince: input.monitoredActivityHeldSince,
    storedPartRetained: input.monitoredActivityHoldPartRetained ?? null,
    holdRetained: monitoredActivity.holdRetained,
    chunk: session.chunk,
    receivedAt: input.syncTimestamp,
  });
  await persistSessionCommitRefs(
    tx,
    organizationId,
    artifactId,
    session.artifactRefs
  );
  if (session.components && session.components.length > 0) {
    await acquireTwinReferenceWriterLock(tx, organizationId);
  }
  const componentUsage = await persistSessionComponentUsage(
    tx,
    input.computeTargetId,
    artifactId,
    session
  );

  return {
    indexKeyProjections: componentUsage.indexKeyProjections,
    droppedOverflowUsageBuckets: componentUsage.droppedOverflowUsageBuckets,
    monitoredActivityOutcomeCounts: monitoredActivity.outcomeCounts,
    monitoredActivityCollisionReports: monitoredActivity.collisionReports,
    observedRepositoryFullNames: collectObservableRepositoryNames(
      [session],
      repositoryIdentity
    ),
    retryRequired: monitoredActivity.retryRequired,
  };
}

export function resolveArtifactContributionAt(
  session: SyncedAgentSession
): Date {
  return (
    toDate(session.lastActivityAt) ??
    toDate(session.endedAt) ??
    new Date(session.updatedAt)
  );
}
