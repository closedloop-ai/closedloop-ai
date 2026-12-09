import {
  MonitoredTargetDisposition,
  monitoredActivityTargetKey,
} from "@repo/api/src/types/monitored-activity-target";
import {
  ArtifactRefTargetKind,
  PR_INT_MAX,
} from "@repo/api/src/types/session-artifact-link";
import { describe, expect, it, vi } from "vitest";
import {
  AUTHORITATIVE_REPOSITORY,
  EVENT,
  laneDeferrals,
  NO_PR_LANE_DEFERRALS,
  NO_REPOSITORY_AUTHORITY,
  ORGANIZATION_ID,
  observedOnlyAlongside,
  PR_NUMBER,
  probedAlongside,
  REPOSITORY,
  REPOSITORY_ID,
  repositoryAuthority,
  UNPROBED_REPOSITORY,
} from "@/__tests__/support/agent-sessions/monitored-session-activity.test-fixtures";
import { PullRequestLaneDeferral } from "@/app/agent-sessions/service/artifact-links/pull-request-lane-deferral";
import type { SessionRepositoryIdentityProbe } from "@/app/agent-sessions/service/artifact-links/repository-authority";
import {
  emptyMonitoredActivityOutcomeCounts,
  MonitoredActivityOutcome,
  monitoredActivityCandidateCount,
} from "@/app/agent-sessions/service/monitored-session-activity-persistence";
import {
  type MonitoredActivityCandidate,
  monitoredActivityCandidateIdentity,
} from "@/app/agent-sessions/service/monitored-session-activity-shared";
import {
  classifyMonitoredActivityTargets,
  partitionUnresolvedMonitoredCandidates,
} from "@/app/agent-sessions/service/monitored-session-transport-resolution";

const OUT_OF_SCOPE_REPOSITORY = "prisma/prisma-engines";

const NO_EXPIRED_HOLDS: ReadonlySet<string> = new Set();

const UNREACHABLE_REPOSITORY = "vercel/next.js";

function observedOnlyBesideUnreachable(): SessionRepositoryIdentityProbe {
  const probe = observedOnlyAlongside(OUT_OF_SCOPE_REPOSITORY);
  return {
    authorities: probe.authorities,
    probedNames: new Set([...probe.probedNames, UNREACHABLE_REPOSITORY]),
  };
}

describe("classifyMonitoredActivityTargets", () => {
  it("ignores out-of-range PR targets before provider lookups", async () => {
    const tx = {
      pullRequestDetail: {
        findMany: vi.fn().mockResolvedValue([]),
      },
    };
    const candidate = {
      target: {
        kind: ArtifactRefTargetKind.PullRequest,
        repositoryFullName: REPOSITORY,
        prNumber: PR_INT_MAX + 1,
      },
      event: EVENT,
      transportOnly: true,
    } satisfies MonitoredActivityCandidate;

    const dispositions = await classifyMonitoredActivityTargets(
      tx as never,
      [candidate],
      new Map(),
      {
        organizationId: ORGANIZATION_ID,
        repositoryIdentity: AUTHORITATIVE_REPOSITORY,
        pullRequestLaneDeferrals: NO_PR_LANE_DEFERRALS,
      }
    );

    expect(dispositions).toEqual(new Map());
    expect(tx.pullRequestDetail.findMany).not.toHaveBeenCalled();
  });

  it.each([
    {
      name: "repository the organization holds no identity for",
      target: {
        kind: ArtifactRefTargetKind.PullRequest,
        repositoryFullName: REPOSITORY,
        prNumber: PR_NUMBER,
      } as const,
      repositoryIdentity: NO_REPOSITORY_AUTHORITY,
      existingPullRequests: [],
      expected: MonitoredTargetDisposition.RepositoryOutOfScope,
    },
    {
      name: "conflicting repository identity",
      target: {
        kind: ArtifactRefTargetKind.PullRequest,
        repositoryFullName: REPOSITORY,
        prNumber: PR_NUMBER,
      } as const,
      repositoryIdentity: repositoryAuthority({
        repositoryId: REPOSITORY_ID,
        identityConflict: true,
      }),
      existingPullRequests: [],
      expected: MonitoredTargetDisposition.AuthorityConflict,
    },
    {
      name: "already-materialized pull request identity",
      target: {
        kind: ArtifactRefTargetKind.PullRequest,
        repositoryFullName: REPOSITORY,
        prNumber: PR_NUMBER,
      } as const,
      repositoryIdentity: AUTHORITATIVE_REPOSITORY,
      existingPullRequests: [
        { repositoryFullName: REPOSITORY, number: PR_NUMBER },
      ],
      expected: MonitoredTargetDisposition.ProviderIdentityAmbiguous,
    },
    {
      name: "provider-authoritative absent pull request",
      target: {
        kind: ArtifactRefTargetKind.PullRequest,
        repositoryFullName: REPOSITORY,
        prNumber: PR_NUMBER,
      } as const,
      repositoryIdentity: repositoryAuthority({
        providerRepositoryId: "provider-repository-1",
      }),
      existingPullRequests: [
        { repositoryFullName: REPOSITORY, number: PR_NUMBER + 1 },
        { repositoryFullName: "closedloop-ai/other", number: PR_NUMBER },
      ],
      expected: MonitoredTargetDisposition.IntentionallyAbsent,
    },
    {
      name: "authority entry carrying no identity of any kind",
      target: {
        kind: ArtifactRefTargetKind.PullRequest,
        repositoryFullName: REPOSITORY,
        prNumber: PR_NUMBER,
      } as const,
      repositoryIdentity: repositoryAuthority({}),
      existingPullRequests: [],
      expected: MonitoredTargetDisposition.RepositoryOutOfScope,
    },
    {
      name: "repository default branch",
      target: {
        kind: ArtifactRefTargetKind.Branch,
        repositoryFullName: REPOSITORY,
        branchName: "main",
      } as const,
      repositoryIdentity: repositoryAuthority({
        repositoryId: REPOSITORY_ID,
        defaultBranch: "main",
      }),
      existingPullRequests: [],
      expected: MonitoredTargetDisposition.IntentionallyAbsent,
    },
    {
      name: "non-default branch",
      target: {
        kind: ArtifactRefTargetKind.Branch,
        repositoryFullName: REPOSITORY,
        branchName: "feat/not-materialized",
      } as const,
      repositoryIdentity: repositoryAuthority({
        repositoryId: REPOSITORY_ID,
        defaultBranch: "main",
      }),
      existingPullRequests: [],
      expected: MonitoredTargetDisposition.TargetNotMaterialized,
    },
  ])(
    "returns the exact disposition for a trusted candidate on a $name",
    async (testCase) => {
      const tx = {
        pullRequestDetail: {
          findMany: vi.fn().mockResolvedValue(testCase.existingPullRequests),
        },
      };
      const candidate = {
        target: testCase.target,
        event: EVENT,
        transportOnly: false,
      } satisfies MonitoredActivityCandidate;

      const dispositions = await classifyMonitoredActivityTargets(
        tx as never,
        [candidate],
        new Map(),
        {
          organizationId: ORGANIZATION_ID,
          repositoryIdentity: testCase.repositoryIdentity,
          pullRequestLaneDeferrals: NO_PR_LANE_DEFERRALS,
        }
      );

      expect(dispositions).toEqual(
        new Map([
          [monitoredActivityTargetKey(testCase.target), testCase.expected],
        ])
      );
      if (testCase.target.kind === ArtifactRefTargetKind.PullRequest) {
        expect(tx.pullRequestDetail.findMany).toHaveBeenCalledTimes(1);
        expect(tx.pullRequestDetail.findMany).toHaveBeenCalledWith({
          where: {
            organizationId: ORGANIZATION_ID,
            OR: [
              {
                repositoryFullName: testCase.target.repositoryFullName,
                number: testCase.target.prNumber,
              },
            ],
          },
          select: { repositoryFullName: true, number: true },
        });
        for (const [{ where }] of tx.pullRequestDetail.findMany.mock.calls) {
          expect(where.organizationId).toBe(ORGANIZATION_ID);
        }
      } else {
        expect(tx.pullRequestDetail.findMany).not.toHaveBeenCalled();
      }
    }
  );

  it("classifies transport-only and trusted candidates by the same rule", async () => {
    const tx = {
      pullRequestDetail: { findMany: vi.fn().mockResolvedValue([]) },
    };
    const transportOnlyTarget = {
      kind: ArtifactRefTargetKind.PullRequest,
      repositoryFullName: REPOSITORY,
      prNumber: PR_NUMBER,
    } as const;
    const trustedTarget = {
      kind: ArtifactRefTargetKind.PullRequest,
      repositoryFullName: REPOSITORY,
      prNumber: PR_NUMBER + 1,
    } as const;

    const dispositions = await classifyMonitoredActivityTargets(
      tx as never,
      [
        { target: transportOnlyTarget, event: EVENT, transportOnly: true },
        { target: trustedTarget, event: EVENT, transportOnly: false },
      ],
      new Map(),
      {
        organizationId: ORGANIZATION_ID,
        repositoryIdentity: NO_REPOSITORY_AUTHORITY,
        pullRequestLaneDeferrals: NO_PR_LANE_DEFERRALS,
      }
    );

    expect(dispositions).toEqual(
      new Map([
        [
          monitoredActivityTargetKey(transportOnlyTarget),
          MonitoredTargetDisposition.RepositoryOutOfScope,
        ],
        [
          monitoredActivityTargetKey(trustedTarget),
          MonitoredTargetDisposition.RepositoryOutOfScope,
        ],
      ])
    );
  });

  it("holds a pull request the PR lane deferred and has not written yet", async () => {
    const tx = {
      pullRequestDetail: { findMany: vi.fn().mockResolvedValue([]) },
    };
    const target = {
      kind: ArtifactRefTargetKind.PullRequest,
      repositoryFullName: REPOSITORY,
      prNumber: PR_NUMBER,
    } as const;

    const dispositions = await classifyMonitoredActivityTargets(
      tx as never,
      [{ target, event: EVENT, transportOnly: false }],
      new Map(),
      {
        organizationId: ORGANIZATION_ID,
        repositoryIdentity: AUTHORITATIVE_REPOSITORY,
        pullRequestLaneDeferrals: laneDeferrals({
          repositoryFullName: REPOSITORY,
          prNumber: PR_NUMBER,
          deferral: PullRequestLaneDeferral.AwaitingDesktopDelivery,
        }),
      }
    );

    expect(dispositions.get(monitoredActivityTargetKey(target))).toBe(
      MonitoredTargetDisposition.TargetNotMaterialized
    );
    expect(tx.pullRequestDetail.findMany).not.toHaveBeenCalled();
  });

  it("claims a target the PR lane can materialize and drops the one it cannot", async () => {
    const tx = {
      pullRequestDetail: { findMany: vi.fn().mockResolvedValue([]) },
    };
    const installedTarget = {
      kind: ArtifactRefTargetKind.PullRequest,
      repositoryFullName: REPOSITORY,
      prNumber: PR_NUMBER,
    } as const;
    const observedOnlyTarget = {
      kind: ArtifactRefTargetKind.PullRequest,
      repositoryFullName: OUT_OF_SCOPE_REPOSITORY,
      prNumber: 5860,
    } as const;

    const dispositions = await classifyMonitoredActivityTargets(
      tx as never,
      [
        { target: installedTarget, event: EVENT, transportOnly: false },
        { target: observedOnlyTarget, event: EVENT, transportOnly: false },
      ],
      new Map(),
      {
        organizationId: ORGANIZATION_ID,
        repositoryIdentity: observedOnlyAlongside(OUT_OF_SCOPE_REPOSITORY),
        pullRequestLaneDeferrals: laneDeferrals(
          ...[installedTarget, observedOnlyTarget].map((target) => ({
            repositoryFullName: target.repositoryFullName,
            prNumber: target.prNumber,
            deferral: PullRequestLaneDeferral.AwaitingRepositoryRead,
          }))
        ),
      }
    );

    expect(dispositions.get(monitoredActivityTargetKey(installedTarget))).toBe(
      MonitoredTargetDisposition.TargetNotMaterialized
    );
    expect(
      dispositions.get(monitoredActivityTargetKey(observedOnlyTarget))
    ).toBe(MonitoredTargetDisposition.RepositoryUnfetchable);

    expect(tx.pullRequestDetail.findMany).toHaveBeenCalledTimes(1);
    expect(tx.pullRequestDetail.findMany.mock.calls[0][0].where.OR).toEqual([
      { repositoryFullName: OUT_OF_SCOPE_REPOSITORY, number: 5860 },
    ]);
  });

  it("keeps claiming a self-converging deferral on a repository it cannot fetch", async () => {
    const tx = {
      pullRequestDetail: { findMany: vi.fn().mockResolvedValue([]) },
    };
    const observedOnlyTarget = {
      kind: ArtifactRefTargetKind.PullRequest,
      repositoryFullName: OUT_OF_SCOPE_REPOSITORY,
      prNumber: 5860,
    } as const;

    const dispositions = await classifyMonitoredActivityTargets(
      tx as never,
      [{ target: observedOnlyTarget, event: EVENT, transportOnly: false }],
      new Map(),
      {
        organizationId: ORGANIZATION_ID,
        repositoryIdentity: observedOnlyAlongside(OUT_OF_SCOPE_REPOSITORY),
        pullRequestLaneDeferrals: laneDeferrals({
          repositoryFullName: OUT_OF_SCOPE_REPOSITORY,
          prNumber: 5860,
          deferral: PullRequestLaneDeferral.AwaitingDesktopDelivery,
        }),
      }
    );

    expect(
      dispositions.get(monitoredActivityTargetKey(observedOnlyTarget))
    ).toBe(MonitoredTargetDisposition.TargetNotMaterialized);
    expect(tx.pullRequestDetail.findMany).not.toHaveBeenCalled();
  });

  it("decides the fetch-authority gate per target, not per delivery", async () => {
    const tx = {
      pullRequestDetail: { findMany: vi.fn().mockResolvedValue([]) },
    };
    const awaitingReadTarget = {
      kind: ArtifactRefTargetKind.PullRequest,
      repositoryFullName: OUT_OF_SCOPE_REPOSITORY,
      prNumber: 5860,
    } as const;
    const selfConvergingTarget = {
      kind: ArtifactRefTargetKind.PullRequest,
      repositoryFullName: OUT_OF_SCOPE_REPOSITORY,
      prNumber: 5861,
    } as const;

    const dispositions = await classifyMonitoredActivityTargets(
      tx as never,
      [
        { target: awaitingReadTarget, event: EVENT, transportOnly: false },
        { target: selfConvergingTarget, event: EVENT, transportOnly: false },
      ],
      new Map(),
      {
        organizationId: ORGANIZATION_ID,
        repositoryIdentity: observedOnlyAlongside(OUT_OF_SCOPE_REPOSITORY),
        pullRequestLaneDeferrals: laneDeferrals(
          {
            repositoryFullName: OUT_OF_SCOPE_REPOSITORY,
            prNumber: 5860,
            deferral: PullRequestLaneDeferral.AwaitingRepositoryRead,
          },
          {
            repositoryFullName: OUT_OF_SCOPE_REPOSITORY,
            prNumber: 5861,
            deferral: PullRequestLaneDeferral.AwaitingDesktopDelivery,
          }
        ),
      }
    );

    expect(
      dispositions.get(monitoredActivityTargetKey(awaitingReadTarget))
    ).toBe(MonitoredTargetDisposition.RepositoryUnfetchable);
    expect(
      dispositions.get(monitoredActivityTargetKey(selfConvergingTarget))
    ).toBe(MonitoredTargetDisposition.TargetNotMaterialized);
    expect(tx.pullRequestDetail.findMany).toHaveBeenCalledTimes(1);
    expect(tx.pullRequestDetail.findMany.mock.calls[0][0].where.OR).toEqual([
      { repositoryFullName: OUT_OF_SCOPE_REPOSITORY, number: 5860 },
    ]);
  });

  it.each([
    {
      name: "a deferral the desktop converges by itself",
      deferral: PullRequestLaneDeferral.AwaitingDesktopDelivery,
      expectedObservedOnly: MonitoredTargetDisposition.TargetNotMaterialized,
      expectedExistenceRead: [],
    },
    {
      name: "a deferral waiting on a repository read",
      deferral: PullRequestLaneDeferral.AwaitingRepositoryRead,
      expectedObservedOnly: MonitoredTargetDisposition.RepositoryUnfetchable,
      expectedExistenceRead: [
        { repositoryFullName: OUT_OF_SCOPE_REPOSITORY, number: 5860 },
        { repositoryFullName: UNREACHABLE_REPOSITORY, number: 5862 },
      ],
    },
  ])("applies the fetch-authority gate only to $name", async (testCase) => {
    const tx = {
      pullRequestDetail: { findMany: vi.fn().mockResolvedValue([]) },
    };
    const observedOnlyTarget = {
      kind: ArtifactRefTargetKind.PullRequest,
      repositoryFullName: OUT_OF_SCOPE_REPOSITORY,
      prNumber: 5860,
    } as const;
    const unreachableTarget = {
      kind: ArtifactRefTargetKind.PullRequest,
      repositoryFullName: UNREACHABLE_REPOSITORY,
      prNumber: 5862,
    } as const;

    const dispositions = await classifyMonitoredActivityTargets(
      tx as never,
      [
        { target: observedOnlyTarget, event: EVENT, transportOnly: false },
        { target: unreachableTarget, event: EVENT, transportOnly: false },
      ],
      new Map(),
      {
        organizationId: ORGANIZATION_ID,
        repositoryIdentity: observedOnlyBesideUnreachable(),
        pullRequestLaneDeferrals: laneDeferrals(
          ...[observedOnlyTarget, unreachableTarget].map((target) => ({
            repositoryFullName: target.repositoryFullName,
            prNumber: target.prNumber,
            deferral: testCase.deferral,
          }))
        ),
      }
    );

    expect(
      dispositions.get(monitoredActivityTargetKey(observedOnlyTarget))
    ).toBe(testCase.expectedObservedOnly);
    expect(
      dispositions.get(monitoredActivityTargetKey(unreachableTarget))
    ).toBe(MonitoredTargetDisposition.RepositoryOutOfScope);

    if (testCase.expectedExistenceRead.length === 0) {
      expect(tx.pullRequestDetail.findMany).not.toHaveBeenCalled();
      return;
    }
    expect(tx.pullRequestDetail.findMany).toHaveBeenCalledTimes(1);
    expect(tx.pullRequestDetail.findMany.mock.calls[0][0].where.OR).toEqual(
      testCase.expectedExistenceRead
    );
  });

  it("holds a target on a repository no read covered", async () => {
    const tx = {
      pullRequestDetail: { findMany: vi.fn().mockResolvedValue([]) },
    };
    const target = {
      kind: ArtifactRefTargetKind.PullRequest,
      repositoryFullName: REPOSITORY,
      prNumber: PR_NUMBER,
    } as const;

    const dispositions = await classifyMonitoredActivityTargets(
      tx as never,
      [{ target, event: EVENT, transportOnly: false }],
      new Map(),
      {
        organizationId: ORGANIZATION_ID,
        repositoryIdentity: UNPROBED_REPOSITORY,
        pullRequestLaneDeferrals: NO_PR_LANE_DEFERRALS,
      }
    );

    expect(dispositions.get(monitoredActivityTargetKey(target))).toBe(
      MonitoredTargetDisposition.RepositoryIdentityUnknown
    );
  });

  it("classifies the reported upstream-OSS target as out of scope, not retry-owned", async () => {
    const tx = {
      pullRequestDetail: { findMany: vi.fn().mockResolvedValue([]) },
    };
    const target = {
      kind: ArtifactRefTargetKind.PullRequest,
      repositoryFullName: OUT_OF_SCOPE_REPOSITORY,
      prNumber: 5860,
    } as const;

    const dispositions = await classifyMonitoredActivityTargets(
      tx as never,
      [{ target, event: EVENT, transportOnly: false }],
      new Map(),
      {
        organizationId: ORGANIZATION_ID,
        repositoryIdentity: probedAlongside(OUT_OF_SCOPE_REPOSITORY),
        pullRequestLaneDeferrals: NO_PR_LANE_DEFERRALS,
      }
    );

    expect(dispositions.get(monitoredActivityTargetKey(target))).toBe(
      MonitoredTargetDisposition.RepositoryOutOfScope
    );
  });

  it("issues one bounded statement for many unresolved pull-request targets", async () => {
    const tx = {
      pullRequestDetail: { findMany: vi.fn().mockResolvedValue([]) },
    };
    const candidates = Array.from({ length: 25 }, (_, index) => ({
      target: {
        kind: ArtifactRefTargetKind.PullRequest,
        repositoryFullName: REPOSITORY,
        prNumber: PR_NUMBER + index,
      },
      event: EVENT,
      transportOnly: false,
    })) satisfies MonitoredActivityCandidate[];

    await classifyMonitoredActivityTargets(tx as never, candidates, new Map(), {
      organizationId: ORGANIZATION_ID,
      repositoryIdentity: AUTHORITATIVE_REPOSITORY,
      pullRequestLaneDeferrals: NO_PR_LANE_DEFERRALS,
    });

    expect(tx.pullRequestDetail.findMany).toHaveBeenCalledTimes(1);
    expect(
      tx.pullRequestDetail.findMany.mock.calls[0][0].where.OR
    ).toHaveLength(25);
  });
});

describe("partitionUnresolvedMonitoredCandidates", () => {
  function candidateFor(prNumber: number): MonitoredActivityCandidate {
    return {
      target: {
        kind: ArtifactRefTargetKind.PullRequest,
        repositoryFullName: REPOSITORY,
        prNumber,
      },
      event: EVENT,
      transportOnly: false,
    };
  }

  it.each([
    {
      disposition: MonitoredTargetDisposition.IntentionallyAbsent,
      retryOwnedCount: 0,
      outcome: MonitoredActivityOutcome.TargetIntentionallyAbsent,
    },
    {
      disposition: MonitoredTargetDisposition.RepositoryUnfetchable,
      retryOwnedCount: 0,
      outcome: MonitoredActivityOutcome.TargetRepositoryUnfetchable,
    },
    {
      disposition: MonitoredTargetDisposition.RepositoryOutOfScope,
      retryOwnedCount: 0,
      outcome: MonitoredActivityOutcome.TargetRepositoryOutOfScope,
    },
    {
      disposition: MonitoredTargetDisposition.RepositoryIdentityUnknown,
      retryOwnedCount: 1,
      outcome: MonitoredActivityOutcome.TargetRepositoryIdentityUnknown,
    },
    {
      disposition: MonitoredTargetDisposition.AuthorityConflict,
      retryOwnedCount: 1,
      outcome: MonitoredActivityOutcome.TargetAuthorityConflict,
    },
    {
      disposition: MonitoredTargetDisposition.ProviderIdentityAmbiguous,
      retryOwnedCount: 1,
      outcome: MonitoredActivityOutcome.TargetProviderIdentityAmbiguous,
    },
    {
      disposition: MonitoredTargetDisposition.TargetNotMaterialized,
      retryOwnedCount: 1,
      outcome: MonitoredActivityOutcome.TargetNotMaterialized,
    },
  ])(
    "counts $disposition under its own outcome and no other",
    ({ disposition, retryOwnedCount, outcome }) => {
      const candidate = candidateFor(PR_NUMBER);

      const partition = partitionUnresolvedMonitoredCandidates(
        [candidate],
        new Map([[monitoredActivityTargetKey(candidate.target), disposition]]),
        NO_EXPIRED_HOLDS,
        NO_EXPIRED_HOLDS
      );

      expect(partition.retryOwnedCount).toBe(retryOwnedCount);
      expect(partition.outcomeCounts).toEqual({
        ...emptyMonitoredActivityOutcomeCounts(),
        [outcome]: 1,
      });
    }
  );

  it("holds a candidate the classifier returned no disposition for", () => {
    const partition = partitionUnresolvedMonitoredCandidates(
      [candidateFor(PR_NUMBER)],
      new Map(),
      NO_EXPIRED_HOLDS,
      NO_EXPIRED_HOLDS
    );

    expect(partition.retryOwnedCount).toBe(1);
    expect(partition.outcomeCounts).toEqual(
      emptyMonitoredActivityOutcomeCounts()
    );
  });

  it("counts new ceiling expiries apart from one an earlier delivery already settled", () => {
    const previous = candidateFor(PR_NUMBER);
    const fresh = [candidateFor(PR_NUMBER + 1), candidateFor(PR_NUMBER + 2)];
    const all = [previous, ...fresh];

    const partition = partitionUnresolvedMonitoredCandidates(
      all,
      new Map(
        all.map((candidate) => [
          monitoredActivityTargetKey(candidate.target),
          MonitoredTargetDisposition.TargetNotMaterialized,
        ])
      ),
      new Set(all.map(monitoredActivityCandidateIdentity)),
      new Set([monitoredActivityCandidateIdentity(previous)])
    );

    expect(partition.retryOwnedCount).toBe(0);
    expect(
      partition.outcomeCounts[MonitoredActivityOutcome.TargetHoldExpired]
    ).toBe(fresh.length);
    expect(
      partition.outcomeCounts[MonitoredActivityOutcome.TargetHoldSettled]
    ).toBe(1);
    expect(monitoredActivityCandidateCount(partition.outcomeCounts)).toBe(
      all.length
    );
  });

  it("tallies a mixed set per candidate rather than per target kind", () => {
    const acknowledged = candidateFor(PR_NUMBER);
    const held = candidateFor(PR_NUMBER + 1);

    const partition = partitionUnresolvedMonitoredCandidates(
      [acknowledged, held],
      new Map([
        [
          monitoredActivityTargetKey(acknowledged.target),
          MonitoredTargetDisposition.RepositoryOutOfScope,
        ],
        [
          monitoredActivityTargetKey(held.target),
          MonitoredTargetDisposition.TargetNotMaterialized,
        ],
      ]),
      NO_EXPIRED_HOLDS,
      NO_EXPIRED_HOLDS
    );

    expect(partition.retryOwnedCount).toBe(1);
    expect(partition.outcomeCounts).toEqual({
      ...emptyMonitoredActivityOutcomeCounts(),
      [MonitoredActivityOutcome.TargetRepositoryOutOfScope]: 1,
      [MonitoredActivityOutcome.TargetNotMaterialized]: 1,
    });
  });
});
