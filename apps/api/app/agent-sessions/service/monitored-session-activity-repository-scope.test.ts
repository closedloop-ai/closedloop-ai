import type { SyncedPullRequestArtifactRef } from "@repo/api/src/types/session-artifact-link";
import type { SyncedMonitoredSessionActivityEvent } from "@repo/api/src/types/session-monitored-activity";
import { describe, expect, it } from "vitest";
import {
  EVENT,
  laneDeferrals,
  NO_PR_DETAILS,
  NO_PR_LANE_DEFERRALS,
  NO_REPOSITORY_AUTHORITY,
  ORGANIZATION_ID,
  observedOnlyAlongside,
  onlyOutcome,
  persistenceTx,
  probedAlongside,
  pullRequestRef,
  SESSION_ARTIFACT_ID,
  WITHIN_HOLD_CEILING,
} from "@/__tests__/support/agent-sessions/monitored-session-activity.test-fixtures";
import { PullRequestLaneDeferral } from "./artifact-links/pull-request-lane-deferral";
import { persistMonitoredSessionActivity } from "./monitored-session-activity";
import {
  emptyMonitoredActivityOutcomeCounts,
  MonitoredActivityOutcome,
} from "./monitored-session-activity-persistence";

const OUT_OF_SCOPE_REPOSITORY = "prisma/prisma-engines";
const OUT_OF_SCOPE_PR_NUMBER = 5860;

const AWAITING_REPOSITORY_READ = laneDeferrals({
  repositoryFullName: OUT_OF_SCOPE_REPOSITORY,
  prNumber: OUT_OF_SCOPE_PR_NUMBER,
  deferral: PullRequestLaneDeferral.AwaitingRepositoryRead,
});
const AWAITING_DESKTOP_DELIVERY = laneDeferrals({
  repositoryFullName: OUT_OF_SCOPE_REPOSITORY,
  prNumber: OUT_OF_SCOPE_PR_NUMBER,
  deferral: PullRequestLaneDeferral.AwaitingDesktopDelivery,
});

describe("persistMonitoredSessionActivity, by repository scope", () => {
  it("acknowledges a transport-only ref whose repository the organization has no identity for", async () => {
    const { tx } = persistenceTx();
    tx.branchDetail.findMany.mockResolvedValue([]);
    tx.pullRequestDetail.findMany.mockResolvedValue([]);

    await expect(
      persistMonitoredSessionActivity(tx as never, {
        organizationId: ORGANIZATION_ID,
        sessionArtifactId: SESSION_ARTIFACT_ID,
        artifactRefs: [
          { ...pullRequestRef(), monitoredActivityOnly: true as const },
        ],
        pullRequestLane: {
          details: NO_PR_DETAILS,
          deferrals: NO_PR_LANE_DEFERRALS,
        },
        repositoryIdentity: NO_REPOSITORY_AUTHORITY,
      })
    ).resolves.toMatchObject({
      retryRequired: false,
      outcomeCounts: onlyOutcome(
        MonitoredActivityOutcome.TargetRepositoryOutOfScope,
        1
      ),
    });
  });

  it("acknowledges a trusted target on a repository the organization has no claim on", async () => {
    const { tx } = persistenceTx();
    tx.pullRequestDetail.findMany.mockResolvedValue([]);

    const result = await persistMonitoredSessionActivity(tx as never, {
      organizationId: ORGANIZATION_ID,
      sessionArtifactId: SESSION_ARTIFACT_ID,
      artifactRefs: [outOfScopePullRequestRef()],
      pullRequestLane: {
        details: NO_PR_DETAILS,
        deferrals: AWAITING_REPOSITORY_READ,
      },
      repositoryIdentity: probedAlongside(OUT_OF_SCOPE_REPOSITORY),
    });

    expect(result).toMatchObject({
      retryRequired: false,
      persistedCount: 0,
      outcomeCounts: onlyOutcome(
        MonitoredActivityOutcome.TargetRepositoryOutOfScope,
        1
      ),
    });
    expect(tx.branchActivityAtom.createMany).not.toHaveBeenCalled();
  });

  it("answers a redelivered out-of-scope payload identically", async () => {
    const { tx } = persistenceTx();
    tx.pullRequestDetail.findMany.mockResolvedValue([]);
    const input = {
      organizationId: ORGANIZATION_ID,
      sessionArtifactId: SESSION_ARTIFACT_ID,
      artifactRefs: [outOfScopePullRequestRef()],
      pullRequestLane: {
        details: NO_PR_DETAILS,
        deferrals: AWAITING_REPOSITORY_READ,
      },
      repositoryIdentity: probedAlongside(OUT_OF_SCOPE_REPOSITORY),
    };

    const first = await persistMonitoredSessionActivity(tx as never, input);
    const second = await persistMonitoredSessionActivity(tx as never, input);

    expect(first.retryRequired).toBe(false);
    expect(second.retryRequired).toBe(false);
    expect(second.outcomeCounts).toEqual(
      onlyOutcome(MonitoredActivityOutcome.TargetRepositoryOutOfScope, 1)
    );
  });

  it("counts the transport skip and the acknowledged out-of-scope skip as disjoint populations", async () => {
    const { tx } = persistenceTx();
    tx.branchDetail.findMany.mockResolvedValue([]);
    tx.pullRequestDetail.findMany.mockResolvedValue([]);

    const result = await persistMonitoredSessionActivity(tx as never, {
      organizationId: ORGANIZATION_ID,
      sessionArtifactId: SESSION_ARTIFACT_ID,
      artifactRefs: [
        { ...pullRequestRef(), monitoredActivityOnly: true as const },
        outOfScopePullRequestRef(),
      ],
      pullRequestLane: {
        details: NO_PR_DETAILS,
        deferrals: AWAITING_REPOSITORY_READ,
      },
      repositoryIdentity: probedAlongside(OUT_OF_SCOPE_REPOSITORY),
    });

    expect(result.retryRequired).toBe(false);
    expect(result.outcomeCounts).toEqual({
      ...emptyMonitoredActivityOutcomeCounts(),
      [MonitoredActivityOutcome.TransportTargetSkipped]: 1,
      [MonitoredActivityOutcome.TargetRepositoryOutOfScope]: 1,
    });
  });

  it("acknowledges a target on a repository the organization can name but not fetch", async () => {
    const { tx } = persistenceTx();
    tx.pullRequestDetail.findMany.mockResolvedValue([]);

    const result = await persistMonitoredSessionActivity(tx as never, {
      organizationId: ORGANIZATION_ID,
      sessionArtifactId: SESSION_ARTIFACT_ID,
      artifactRefs: [outOfScopePullRequestRef()],
      pullRequestLane: {
        details: NO_PR_DETAILS,
        deferrals: AWAITING_REPOSITORY_READ,
      },
      repositoryIdentity: observedOnlyAlongside(OUT_OF_SCOPE_REPOSITORY),
    });

    expect(result).toMatchObject({
      retryRequired: false,
      persistedCount: 0,
      outcomeCounts: onlyOutcome(
        MonitoredActivityOutcome.TargetRepositoryUnfetchable,
        1
      ),
    });
    expect(tx.branchActivityAtom.createMany).not.toHaveBeenCalled();
  });

  it("holds a headless target on a repository the organization cannot fetch", async () => {
    const { tx } = persistenceTx();
    tx.pullRequestDetail.findMany.mockResolvedValue([]);

    const result = await persistMonitoredSessionActivity(tx as never, {
      organizationId: ORGANIZATION_ID,
      sessionArtifactId: SESSION_ARTIFACT_ID,
      artifactRefs: [outOfScopePullRequestRef(EVENT, null)],
      pullRequestLane: {
        details: NO_PR_DETAILS,
        deferrals: AWAITING_DESKTOP_DELIVERY,
      },
      repositoryIdentity: observedOnlyAlongside(OUT_OF_SCOPE_REPOSITORY),
      receivedAt: WITHIN_HOLD_CEILING,
    });

    expect(result).toMatchObject({
      retryRequired: true,
      persistedCount: 0,
      outcomeCounts: {
        ...emptyMonitoredActivityOutcomeCounts(),
        [MonitoredActivityOutcome.TargetNotMaterialized]: 1,
        [MonitoredActivityOutcome.TargetRetryRequired]: 1,
      },
    });
  });

  it("keeps holding an out-of-scope target whose event is still in the future", async () => {
    const { tx } = persistenceTx();
    tx.pullRequestDetail.findMany.mockResolvedValue([]);

    const result = await persistMonitoredSessionActivity(tx as never, {
      organizationId: ORGANIZATION_ID,
      sessionArtifactId: SESSION_ARTIFACT_ID,
      artifactRefs: [
        outOfScopePullRequestRef({
          ...EVENT,
          occurredAt: "2026-08-14T13:00:00.000Z",
        }),
      ],
      pullRequestLane: {
        details: NO_PR_DETAILS,
        deferrals: AWAITING_REPOSITORY_READ,
      },
      repositoryIdentity: probedAlongside(OUT_OF_SCOPE_REPOSITORY),
      receivedAt: WITHIN_HOLD_CEILING,
    });

    expect(result).toMatchObject({
      retryRequired: true,
      outcomeCounts: onlyOutcome(
        MonitoredActivityOutcome.FutureRetryRequired,
        1
      ),
    });
  });
});

function outOfScopePullRequestRef(
  event: SyncedMonitoredSessionActivityEvent = EVENT,
  branchName: string | null = "feat/head"
): SyncedPullRequestArtifactRef {
  return {
    ...pullRequestRef(event),
    repositoryFullName: OUT_OF_SCOPE_REPOSITORY,
    prNumber: OUT_OF_SCOPE_PR_NUMBER,
    ...(branchName ? { branchName } : {}),
  };
}
