import {
  ArtifactActivityAction,
  ArtifactActivityActorType,
} from "@repo/api/src/types/artifact-activity";
import { BranchActivityEvidenceCompleteness } from "@repo/api/src/types/branch-activity";
import { MonitoredTargetDisposition } from "@repo/api/src/types/monitored-activity-target";
import { ArtifactRefTargetKind } from "@repo/api/src/types/session-artifact-link";
import { describe, expect, it } from "vitest";
import {
  BRANCH_ARTIFACT_ID,
  branchRef,
  EVENT,
  laneDeferrals,
  NO_PR_DETAILS,
  NO_PR_LANE_DEFERRALS,
  ORGANIZATION_ID,
  observedOnlyAlongside,
  onlyOutcome,
  PR_NUMBER,
  PULL_REQUEST_ID,
  persistenceTx,
  pullRequestRef,
  REPOSITORY,
  REPOSITORY_ID,
  RESOLVED_PR_DETAILS,
  WITHIN_HOLD_CEILING,
} from "@/__tests__/support/agent-sessions/monitored-session-activity.test-fixtures";
import { RepositoryIdentitySource } from "./artifact-links/authority-source-queries";
import {
  type SessionPullRequestDetailMap,
  sessionPullRequestDetailKey,
} from "./artifact-links/pull-request-details";
import { PullRequestLaneDeferral } from "./artifact-links/pull-request-lane-deferral";
import type { SessionRepositoryIdentityProbe } from "./artifact-links/repository-authority";
import { persistMonitoredSessionActivity } from "./monitored-session-activity";
import { MonitoredActivityOutcome } from "./monitored-session-activity-persistence";
import { toSessionUntrackedRepositoryTargets } from "./session-untracked-repositories";

const SESSION_ARTIFACT_ID = "019ff900-0000-7000-8000-000000000004";
const RECEIVED_AT = WITHIN_HOLD_CEILING;
const UNTRACKED_REPOSITORY = "prisma/prisma-engines";
const UNTRACKED_PR_NUMBER = 5860;
const FUTURE_EVENT = { ...EVENT, occurredAt: "2026-08-14T13:00:00.000Z" };

const OBSERVED_ONLY_REPOSITORY: SessionRepositoryIdentityProbe = {
  authorities: new Map([
    [
      UNTRACKED_REPOSITORY,
      {
        repositoryId: null,
        providerRepositoryId: "provider-prisma-engines",
        authorities: [],
        identitySources: new Set([RepositoryIdentitySource.Observed]),
      },
    ],
  ]),
  probedNames: new Set([UNTRACKED_REPOSITORY]),
};

const NO_IDENTITY_AT_ALL: SessionRepositoryIdentityProbe = {
  authorities: new Map(),
  probedNames: new Set([UNTRACKED_REPOSITORY]),
};

const INSTALLED_REPOSITORY: SessionRepositoryIdentityProbe = {
  authorities: new Map([
    [
      UNTRACKED_REPOSITORY,
      {
        repositoryId: REPOSITORY_ID,
        providerRepositoryId: "provider-prisma-engines",
        authorities: [],
        identitySources: new Set([RepositoryIdentitySource.Installation]),
      },
    ],
  ]),
  probedNames: new Set([UNTRACKED_REPOSITORY]),
};

const INSTALLED_PR_DETAILS: SessionPullRequestDetailMap = new Map([
  [
    sessionPullRequestDetailKey(UNTRACKED_REPOSITORY, UNTRACKED_PR_NUMBER),
    { prDetailId: PULL_REQUEST_ID, branchArtifactId: BRANCH_ARTIFACT_ID },
  ],
]);

const NO_IDENTITY_FOR_EITHER: SessionRepositoryIdentityProbe = {
  authorities: new Map(),
  probedNames: new Set([UNTRACKED_REPOSITORY, REPOSITORY]),
};

const ERASED_REPOSITORY = "..";
const NO_IDENTITY_FOR_ERASED: SessionRepositoryIdentityProbe = {
  authorities: new Map(),
  probedNames: new Set([ERASED_REPOSITORY]),
};

function untrackedPullRequestRef() {
  return {
    ...pullRequestRef(),
    repositoryFullName: UNTRACKED_REPOSITORY,
    prNumber: UNTRACKED_PR_NUMBER,
  };
}

function headlessDeferrals(
  ...targets: readonly { repositoryFullName: string; prNumber: number }[]
) {
  return laneDeferrals(
    ...targets.map((target) => ({
      ...target,
      deferral: PullRequestLaneDeferral.AwaitingDesktopDelivery,
    }))
  );
}

const UNTRACKED_HEADLESS_DEFERRALS = headlessDeferrals({
  repositoryFullName: UNTRACKED_REPOSITORY,
  prNumber: UNTRACKED_PR_NUMBER,
});

function unresolvableTx() {
  const harness = persistenceTx();
  harness.tx.branchDetail.findMany.mockResolvedValue([]);
  harness.tx.pullRequestDetail.findMany.mockResolvedValue([]);
  return harness;
}

describe("persistMonitoredSessionActivity retention (ISS-9182)", () => {
  it("holds a retry-owned target's evidence for a later delivery instead of filing it", async () => {
    const { tx, retained } = unresolvableTx();

    const result = await persistMonitoredSessionActivity(tx as never, {
      organizationId: ORGANIZATION_ID,
      sessionArtifactId: SESSION_ARTIFACT_ID,
      artifactRefs: [untrackedPullRequestRef()],
      pullRequestLane: {
        details: NO_PR_DETAILS,
        deferrals: UNTRACKED_HEADLESS_DEFERRALS,
      },
      repositoryIdentity: OBSERVED_ONLY_REPOSITORY,
      receivedAt: RECEIVED_AT,
    });

    expect(result.retryRequired).toBe(true);
    expect(result.persistedCount).toBe(0);
    expect(tx.branchActivityAtom.createMany).not.toHaveBeenCalled();
    expect(tx.artifactActivityEvent.createMany).not.toHaveBeenCalled();
    expect(retained()).toHaveLength(0);
  });

  it("does not duplicate the retained evidence on a second delivery", async () => {
    const { tx, retained } = unresolvableTx();
    const input = {
      organizationId: ORGANIZATION_ID,
      sessionArtifactId: SESSION_ARTIFACT_ID,
      artifactRefs: [untrackedPullRequestRef(), pullRequestRef()],
      pullRequestLane: {
        details: NO_PR_DETAILS,
        deferrals: headlessDeferrals(
          {
            repositoryFullName: UNTRACKED_REPOSITORY,
            prNumber: UNTRACKED_PR_NUMBER,
          },
          { repositoryFullName: REPOSITORY, prNumber: PR_NUMBER }
        ),
      },
      repositoryIdentity: NO_IDENTITY_AT_ALL,
      receivedAt: RECEIVED_AT,
    };

    const first = await persistMonitoredSessionActivity(tx as never, input);
    await persistMonitoredSessionActivity(tx as never, input);

    expect(first.retryRequired).toBe(true);
    expect(tx.artifactActivityEvent.createMany).toHaveBeenCalledTimes(2);
    expect(retained().map((row) => row.after.repositoryFullName)).toEqual([
      UNTRACKED_REPOSITORY,
    ]);
  });

  it("files an acknowledged target's evidence on the session artifact", async () => {
    const { tx, retained } = unresolvableTx();

    const result = await persistMonitoredSessionActivity(tx as never, {
      organizationId: ORGANIZATION_ID,
      sessionArtifactId: SESSION_ARTIFACT_ID,
      artifactRefs: [untrackedPullRequestRef()],
      pullRequestLane: {
        details: NO_PR_DETAILS,
        deferrals: UNTRACKED_HEADLESS_DEFERRALS,
      },
      repositoryIdentity: NO_IDENTITY_AT_ALL,
      receivedAt: RECEIVED_AT,
    });

    expect(result.retryRequired).toBe(false);
    expect(result.persistedCount).toBe(0);
    expect(retained()).toHaveLength(1);
    expect(retained()[0]).toMatchObject({
      organizationId: ORGANIZATION_ID,
      artifactId: SESSION_ARTIFACT_ID,
      actorType: ArtifactActivityActorType.System,
      actorId: null,
      action: ArtifactActivityAction.MonitoredActivityRetained,
      createdAt: RECEIVED_AT,
      after: {
        kind: ArtifactRefTargetKind.PullRequest,
        repositoryFullName: UNTRACKED_REPOSITORY,
        prNumber: UNTRACKED_PR_NUMBER,
        url: `https://github.com/${UNTRACKED_REPOSITORY}/pull/${UNTRACKED_PR_NUMBER}`,
        eventKind: EVENT.kind,
        occurredAt: EVENT.occurredAt,
        completeness: BranchActivityEvidenceCompleteness.Complete,
        disposition: MonitoredTargetDisposition.RepositoryOutOfScope,
      },
    });
  });

  it("acknowledges and retains an observation-only PR target on one delivery", async () => {
    const { tx, retained } = unresolvableTx();

    const result = await persistMonitoredSessionActivity(tx as never, {
      organizationId: ORGANIZATION_ID,
      sessionArtifactId: SESSION_ARTIFACT_ID,
      artifactRefs: [{ ...untrackedPullRequestRef(), branchName: "feat/head" }],
      pullRequestLane: {
        details: NO_PR_DETAILS,
        deferrals: laneDeferrals({
          repositoryFullName: UNTRACKED_REPOSITORY,
          prNumber: UNTRACKED_PR_NUMBER,
          deferral: PullRequestLaneDeferral.AwaitingRepositoryRead,
        }),
      },
      repositoryIdentity: observedOnlyAlongside(UNTRACKED_REPOSITORY),
      receivedAt: RECEIVED_AT,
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
    expect(retained()).toHaveLength(1);
    expect(retained()[0]?.after).toMatchObject({
      kind: ArtifactRefTargetKind.PullRequest,
      repositoryFullName: UNTRACKED_REPOSITORY,
      prNumber: UNTRACKED_PR_NUMBER,
      url: `https://github.com/${UNTRACKED_REPOSITORY}/pull/${UNTRACKED_PR_NUMBER}`,
      disposition: MonitoredTargetDisposition.RepositoryUnfetchable,
    });
  });

  it("retains evidence for a transport-only target the pipeline skips", async () => {
    const { tx, retained } = unresolvableTx();

    const result = await persistMonitoredSessionActivity(tx as never, {
      organizationId: ORGANIZATION_ID,
      sessionArtifactId: SESSION_ARTIFACT_ID,
      artifactRefs: [
        { ...untrackedPullRequestRef(), monitoredActivityOnly: true as const },
      ],
      pullRequestLane: {
        details: NO_PR_DETAILS,
        deferrals: NO_PR_LANE_DEFERRALS,
      },
      repositoryIdentity: OBSERVED_ONLY_REPOSITORY,
      receivedAt: RECEIVED_AT,
    });

    expect(result.retryRequired).toBe(false);
    expect(retained()).toHaveLength(1);
    expect(retained()[0]?.after).toMatchObject({
      repositoryFullName: UNTRACKED_REPOSITORY,
      disposition: MonitoredTargetDisposition.IntentionallyAbsent,
    });
  });

  it("holds a future-dated transport-only target rather than retaining it", async () => {
    const { tx, retained } = unresolvableTx();

    const result = await persistMonitoredSessionActivity(tx as never, {
      organizationId: ORGANIZATION_ID,
      sessionArtifactId: SESSION_ARTIFACT_ID,
      artifactRefs: [
        {
          ...pullRequestRef(FUTURE_EVENT),
          repositoryFullName: UNTRACKED_REPOSITORY,
          prNumber: UNTRACKED_PR_NUMBER,
          monitoredActivityOnly: true as const,
        },
      ],
      pullRequestLane: {
        details: NO_PR_DETAILS,
        deferrals: NO_PR_LANE_DEFERRALS,
      },
      repositoryIdentity: OBSERVED_ONLY_REPOSITORY,
      receivedAt: RECEIVED_AT,
    });

    expect(result.futureRejectedCount).toBe(1);
    expect(result.retryRequired).toBe(true);
    expect(
      tx.monitoredSessionActivityQuarantine.createMany
    ).toHaveBeenCalledTimes(1);
    expect(retained()).toHaveLength(0);
  });

  it("retracts a retained row the untracked reader also accepts, once a later delivery writes the target's atom", async () => {
    const { tx, retained, allStored } = persistenceTx();
    const refs = [
      {
        ...pullRequestRef(),
        repositoryFullName: UNTRACKED_REPOSITORY,
        prNumber: UNTRACKED_PR_NUMBER,
      },
    ];

    const settled = await persistMonitoredSessionActivity(tx as never, {
      organizationId: ORGANIZATION_ID,
      sessionArtifactId: SESSION_ARTIFACT_ID,
      artifactRefs: refs,
      pullRequestLane: {
        details: NO_PR_DETAILS,
        deferrals: UNTRACKED_HEADLESS_DEFERRALS,
      },
      repositoryIdentity: NO_IDENTITY_AT_ALL,
      receivedAt: RECEIVED_AT,
    });

    expect(settled.retryRequired).toBe(false);
    expect(retained()).toHaveLength(1);
    expect(toSessionUntrackedRepositoryTargets(retained())).toEqual({
      targets: [
        {
          kind: ArtifactRefTargetKind.PullRequest,
          repositoryFullName: UNTRACKED_REPOSITORY,
          prNumber: UNTRACKED_PR_NUMBER,
          url: `https://github.com/${UNTRACKED_REPOSITORY}/pull/${UNTRACKED_PR_NUMBER}`,
        },
      ],
      unreadableRowCount: 0,
    });

    await persistMonitoredSessionActivity(tx as never, {
      organizationId: ORGANIZATION_ID,
      sessionArtifactId: SESSION_ARTIFACT_ID,
      artifactRefs: refs,
      pullRequestLane: {
        details: INSTALLED_PR_DETAILS,
        deferrals: NO_PR_LANE_DEFERRALS,
      },
      repositoryIdentity: INSTALLED_REPOSITORY,
      receivedAt: RECEIVED_AT,
    });

    expect(allStored()).toHaveLength(1);
    expect(retained()).toHaveLength(0);
  });

  it("carries a Branch target's branch name and tree url", async () => {
    const { tx, retained } = unresolvableTx();

    await persistMonitoredSessionActivity(tx as never, {
      organizationId: ORGANIZATION_ID,
      sessionArtifactId: SESSION_ARTIFACT_ID,
      artifactRefs: [
        {
          ...branchRef("feat/engines fix", EVENT),
          repositoryFullName: UNTRACKED_REPOSITORY,
          monitoredActivityOnly: true as const,
        },
      ],
      pullRequestLane: {
        details: NO_PR_DETAILS,
        deferrals: NO_PR_LANE_DEFERRALS,
      },
      repositoryIdentity: NO_IDENTITY_AT_ALL,
      receivedAt: RECEIVED_AT,
    });

    expect(retained()).toHaveLength(1);
    expect(retained()[0]?.after).toMatchObject({
      kind: ArtifactRefTargetKind.Branch,
      repositoryFullName: UNTRACKED_REPOSITORY,
      branchName: "feat/engines fix",
      url: `https://github.com/${UNTRACKED_REPOSITORY}/tree/feat%2Fengines%20fix`,
    });
    expect(retained()[0]?.after).not.toHaveProperty("prNumber");
  });

  it("files the evidence with no url when the name has no address on the provider", async () => {
    const { tx, retained } = unresolvableTx();

    await persistMonitoredSessionActivity(tx as never, {
      organizationId: ORGANIZATION_ID,
      sessionArtifactId: SESSION_ARTIFACT_ID,
      artifactRefs: [
        { ...pullRequestRef(), repositoryFullName: ERASED_REPOSITORY },
      ],
      pullRequestLane: {
        details: NO_PR_DETAILS,
        deferrals: headlessDeferrals({
          repositoryFullName: ERASED_REPOSITORY,
          prNumber: PR_NUMBER,
        }),
      },
      repositoryIdentity: NO_IDENTITY_FOR_ERASED,
      receivedAt: RECEIVED_AT,
    });

    expect(retained()).toHaveLength(1);
    expect(retained()[0]?.after.repositoryFullName).toBe(ERASED_REPOSITORY);
    expect(retained()[0]?.after).not.toHaveProperty("url");
  });

  it("retains nothing for a candidate whose evidence landed as a branch activity atom", async () => {
    const { tx, retained, allStored } = persistenceTx();

    await persistMonitoredSessionActivity(tx as never, {
      organizationId: ORGANIZATION_ID,
      sessionArtifactId: SESSION_ARTIFACT_ID,
      artifactRefs: [pullRequestRef()],
      pullRequestLane: {
        details: RESOLVED_PR_DETAILS,
        deferrals: NO_PR_LANE_DEFERRALS,
      },
      repositoryIdentity: OBSERVED_ONLY_REPOSITORY,
      receivedAt: RECEIVED_AT,
    });

    expect(allStored()).toHaveLength(1);
    expect(retained()).toHaveLength(0);
    expect(tx.artifactActivityEvent.createMany).not.toHaveBeenCalled();
  });

  it("retains nothing for a candidate a quarantine anchor already holds", async () => {
    const { tx, retained } = persistenceTx();

    const result = await persistMonitoredSessionActivity(tx as never, {
      organizationId: ORGANIZATION_ID,
      sessionArtifactId: SESSION_ARTIFACT_ID,
      artifactRefs: [
        pullRequestRef({ ...EVENT, occurredAt: "2026-08-14T13:00:00.000Z" }),
      ],
      pullRequestLane: {
        details: RESOLVED_PR_DETAILS,
        deferrals: NO_PR_LANE_DEFERRALS,
      },
      repositoryIdentity: OBSERVED_ONLY_REPOSITORY,
      receivedAt: RECEIVED_AT,
    });

    expect(result.futureRejectedCount).toBe(1);
    expect(
      tx.monitoredSessionActivityQuarantine.createMany
    ).toHaveBeenCalledTimes(1);
    expect(retained()).toHaveLength(0);
  });

  it("fails the delivery when a candidate reaches the end of the pipeline unaccounted", async () => {
    const { tx, retained } = unresolvableTx();
    tx.artifactActivityEvent.createMany.mockResolvedValue({ count: 0 });

    await expect(
      persistMonitoredSessionActivity(tx as never, {
        organizationId: ORGANIZATION_ID,
        sessionArtifactId: SESSION_ARTIFACT_ID,
        artifactRefs: [untrackedPullRequestRef()],
        pullRequestLane: {
          details: NO_PR_DETAILS,
          deferrals: UNTRACKED_HEADLESS_DEFERRALS,
        },
        repositoryIdentity: NO_IDENTITY_AT_ALL,
        receivedAt: RECEIVED_AT,
      })
    ).rejects.toThrow(
      `monitored session activity dropped for pull_request:${UNTRACKED_REPOSITORY}#${UNTRACKED_PR_NUMBER}`
    );
    expect(retained()).toHaveLength(0);
  });

  it("keys the retained row on the target, so two targets in one delivery both land", async () => {
    const { tx, retained } = unresolvableTx();

    await persistMonitoredSessionActivity(tx as never, {
      organizationId: ORGANIZATION_ID,
      sessionArtifactId: SESSION_ARTIFACT_ID,
      artifactRefs: [
        untrackedPullRequestRef(),
        { ...pullRequestRef(), prNumber: PR_NUMBER },
      ],
      pullRequestLane: {
        details: NO_PR_DETAILS,
        deferrals: headlessDeferrals(
          {
            repositoryFullName: UNTRACKED_REPOSITORY,
            prNumber: UNTRACKED_PR_NUMBER,
          },
          { repositoryFullName: REPOSITORY, prNumber: PR_NUMBER }
        ),
      },
      repositoryIdentity: NO_IDENTITY_FOR_EITHER,
      receivedAt: RECEIVED_AT,
    });

    expect(
      retained()
        .map((row) => row.after.repositoryFullName)
        .sort()
    ).toEqual([REPOSITORY, UNTRACKED_REPOSITORY]);
    expect(new Set(retained().map((row) => row.id)).size).toBe(2);
  });
});
