import { ArtifactType } from "@repo/api/src/types/artifact";
import { BranchParticipationKind } from "@repo/api/src/types/branch";
import { PullRequestState } from "@repo/api/src/types/document";
import {
  ArtifactRefMethod,
  SessionArtifactLinkKind,
  SessionPrRelationType,
} from "@repo/api/src/types/session-artifact-link";
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  buildSessionListRecord,
  installDb,
} from "@/__tests__/support/agent-sessions/service.test-harness";
import { agentSessionsService } from "../service";

vi.mock("@repo/database", async () => {
  const { databaseModuleMock } = await import(
    "@/__tests__/support/agent-sessions/service.test-mocks"
  );
  return databaseModuleMock();
});

vi.mock("./session-list-compiled-read", async () => {
  const { compiledSessionListReadModuleMock } = await import(
    "@/__tests__/support/agent-sessions/service.test-mocks"
  );
  return compiledSessionListReadModuleMock();
});

vi.mock("@repo/observability/telemetry/metrics", async () => {
  const { telemetryModuleMock } = await import(
    "@/__tests__/support/agent-sessions/service.test-mocks"
  );
  return telemetryModuleMock();
});

const PR_LIFECYCLE = {
  Merged: {
    prState: PullRequestState.Merged,
    closedAt: null,
    mergedAt: new Date("2026-07-20T02:10:11.000Z"),
  },
  Open: {
    prState: PullRequestState.Open,
    closedAt: null,
    mergedAt: null,
  },
  MergedWithoutTimestamp: {
    prState: PullRequestState.Merged,
    closedAt: null,
    mergedAt: null,
  },
} as const;

function authoredPrLocSourceLink({
  headRef,
  prNumber,
  additions,
  deletions,
  lifecycle = PR_LIFECYCLE.Merged,
  verified = true,
}: {
  headRef: string;
  prNumber: number;
  additions: number;
  deletions: number;
  lifecycle?: (typeof PR_LIFECYCLE)[keyof typeof PR_LIFECYCLE];
  verified?: boolean;
}) {
  return {
    metadata: {
      linkKind: SessionArtifactLinkKind.SessionPr,
      relationTypes: [SessionPrRelationType.Created],
      repositoryFullName: "closedloop-ai/closedloop-ai",
      prNumber,
      source: "DETERMINISTIC",
      confidence: 1.0,
      extractorVersion: 1,
    },
    target: {
      name: headRef,
      type: "BRANCH",
      branch: {
        repository: { fullName: "closedloop-ai/closedloop-ai" },
        currentPullRequestDetail: {
          number: prNumber,
          title: `PR ${prNumber}`,
          ...lifecycle,
          lastVerifiedAt: verified
            ? new Date("2026-07-20T02:09:00.000Z")
            : null,
          isCurrent: true,
          repository: { fullName: "closedloop-ai/closedloop-ai" },
          additions,
          deletions,
        },
      },
    },
  };
}

async function projectMultiPrSession(overrides: {
  linesAdded: number;
  linesRemoved: number;
  estimatedCost: number;
  sourceLinks: unknown[];
}) {
  installDb({
    sessionDetail: {
      findMany: vi.fn().mockResolvedValue([
        buildSessionListRecord({
          linesAdded: overrides.linesAdded,
          linesRemoved: overrides.linesRemoved,
          estimatedCost: overrides.estimatedCost,
          pullRequests: [],
          artifact: {
            organizationId: "org-1",
            name: "Multi-PR session",
            status: "completed",
            slug: "SES-74343",
            project: null,
            sourceLinks: overrides.sourceLinks,
          },
        }),
      ]),
      count: vi.fn().mockResolvedValue(1),
    },
  });
  const result = await agentSessionsService.findSessions({
    organizationId: "org-1",
    filters: {},
  });
  return result.items[0];
}

describe("agentSessionsService authored-PR KLOC roll-up (FEA-4378)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("uses the summed authored-PR LOC as the KLOC numerator when it exceeds the local diff", async () => {
    const item = await projectMultiPrSession({
      linesAdded: 134,
      linesRemoved: 2,
      estimatedCost: 434.69,
      sourceLinks: [
        authoredPrLocSourceLink({
          headRef: "marisolashgrove/pr-a",
          prNumber: 1001,
          additions: 4000,
          deletions: 1000,
        }),
        authoredPrLocSourceLink({
          headRef: "marisolashgrove/pr-b",
          prNumber: 1002,
          additions: 2500,
          deletions: 500,
        }),
      ],
    });

    expect(item?.mergedAuthoredPrLinesChanged).toBe(8000);
    expect(item?.kloc).toBeCloseTo(8, 10);
    expect(item?.locPerDollar).toBeCloseTo(8000 / 434.69, 12);
    expect(item?.locPerDollar ?? 0).toBeGreaterThan(0.01);
  });

  it("counts the MERGED authored PR and excludes the open one on the same session", async () => {
    const session = await projectMultiPrSession({
      linesAdded: 10,
      linesRemoved: 2,
      estimatedCost: 4,
      sourceLinks: [
        authoredPrLocSourceLink({
          headRef: "feat/landed",
          prNumber: 101,
          additions: 300,
          deletions: 100,
          lifecycle: PR_LIFECYCLE.Merged,
        }),
        authoredPrLocSourceLink({
          headRef: "feat/still-open",
          prNumber: 102,
          additions: 900,
          deletions: 700,
          lifecycle: PR_LIFECYCLE.Open,
        }),
      ],
    });

    expect(session.mergedAuthoredPrLinesChanged).toBe(400);
    expect(session.kloc).toBeCloseTo(0.4, 10);
    expect(session.locPerDollar).toBeCloseTo(100, 10);
  });

  it("counts a PR declared by TWO authored links exactly once", async () => {
    const session = await projectMultiPrSession({
      linesAdded: 10,
      linesRemoved: 2,
      estimatedCost: 4,
      sourceLinks: [
        authoredPrLocSourceLink({
          headRef: "feat/first-link",
          prNumber: 7100,
          additions: 300,
          deletions: 100,
          lifecycle: PR_LIFECYCLE.Merged,
        }),
        authoredPrLocSourceLink({
          headRef: "feat/second-link",
          prNumber: 7100,
          additions: 300,
          deletions: 100,
          lifecycle: PR_LIFECYCLE.Merged,
        }),
      ],
    });

    expect(session.mergedAuthoredPrLinesChanged).toBe(400);
    expect(session.kloc).toBeCloseTo(0.4, 10);
  });

  it("excludes a MERGED PR carrying no merge timestamp", async () => {
    const session = await projectMultiPrSession({
      linesAdded: 10,
      linesRemoved: 2,
      estimatedCost: 4,
      sourceLinks: [
        authoredPrLocSourceLink({
          headRef: "feat/merged-no-timestamp",
          prNumber: 7200,
          additions: 300,
          deletions: 100,
          lifecycle: PR_LIFECYCLE.MergedWithoutTimestamp,
        }),
      ],
    });

    expect(session.mergedAuthoredPrLinesChanged).toBe(0);
    expect(session.kloc).toBeNull();
    expect(session.locPerDollar).toBe(0);
  });

  it("keeps the FIRST resolution when two links disagree on one PR's LOC", async () => {
    const session = await projectMultiPrSession({
      linesAdded: 10,
      linesRemoved: 2,
      estimatedCost: 4,
      sourceLinks: [
        authoredPrLocSourceLink({
          headRef: "feat/fresh-row",
          prNumber: 7300,
          additions: 300,
          deletions: 100,
          lifecycle: PR_LIFECYCLE.Merged,
        }),
        authoredPrLocSourceLink({
          headRef: "feat/stale-row",
          prNumber: 7300,
          additions: 900,
          deletions: 99,
          lifecycle: PR_LIFECYCLE.Merged,
        }),
      ],
    });

    expect(session.mergedAuthoredPrLinesChanged).toBe(400);
  });

  it("refuses an UNVERIFIED authored PR", async () => {
    const session = await projectMultiPrSession({
      linesAdded: 10,
      linesRemoved: 2,
      estimatedCost: 4,
      sourceLinks: [
        authoredPrLocSourceLink({
          headRef: "feat/never-verified",
          prNumber: 103,
          additions: 5000,
          deletions: 3000,
          lifecycle: PR_LIFECYCLE.Merged,
          verified: false,
        }),
      ],
    });

    expect(session?.authoredPrLinesChanged).toBe(0);
    expect(session?.mergedAuthoredPrLinesChanged).toBe(0);
    expect(session?.kloc).toBeNull();
  });

  it("emits the deprecated alias carrying the identical value", async () => {
    const session = await projectMultiPrSession({
      linesAdded: 10,
      linesRemoved: 2,
      estimatedCost: 4,
      sourceLinks: [
        authoredPrLocSourceLink({
          headRef: "feat/landed",
          prNumber: 104,
          additions: 300,
          deletions: 100,
          lifecycle: PR_LIFECYCLE.Merged,
        }),
      ],
    });

    expect(session.mergedAuthoredPrLinesChanged).toBe(400);
    expect(session.authoredPrLinesChanged).toBe(
      session.mergedAuthoredPrLinesChanged
    );
  });

  it("credits nothing when every authored PR is still open", async () => {
    const session = await projectMultiPrSession({
      linesAdded: 10,
      linesRemoved: 2,
      estimatedCost: 4,
      sourceLinks: [
        authoredPrLocSourceLink({
          headRef: "feat/still-open",
          prNumber: 103,
          additions: 900,
          deletions: 700,
          lifecycle: PR_LIFECYCLE.Open,
        }),
      ],
    });

    expect(session.mergedAuthoredPrLinesChanged).toBe(0);
    expect(session.kloc).toBeNull();
    expect(session.locPerDollar).toBe(0);
  });

  it("ignores a local working-tree diff far larger than the merged authored-PR LOC", async () => {
    const item = await projectMultiPrSession({
      linesAdded: 9000,
      linesRemoved: 1000,
      estimatedCost: 100,
      sourceLinks: [
        authoredPrLocSourceLink({
          headRef: "marisolashgrove/pr-a",
          prNumber: 2001,
          additions: 300,
          deletions: 100,
        }),
      ],
    });

    expect(item?.mergedAuthoredPrLinesChanged).toBe(400);
    expect(item?.kloc).toBeCloseTo(0.4, 10);
    expect(item?.locPerDollar).toBeCloseTo(400 / 100, 12);
  });

  it("excludes referenced-only PR LOC from the roll-up", async () => {
    const item = await projectMultiPrSession({
      linesAdded: 50,
      linesRemoved: 0,
      estimatedCost: 10,
      sourceLinks: [
        {
          ...authoredPrLocSourceLink({
            headRef: "marisolashgrove/pr-ref",
            prNumber: 3001,
            additions: 9999,
            deletions: 9999,
          }),
          metadata: {
            linkKind: SessionArtifactLinkKind.SessionPr,
            relationTypes: [SessionPrRelationType.Referenced],
            repositoryFullName: "closedloop-ai/closedloop-ai",
            prNumber: 3001,
            source: "DETERMINISTIC",
            confidence: 1.0,
            extractorVersion: 1,
          },
        },
      ],
    });

    expect(item?.prs).toEqual([]);
    expect(item?.mergedAuthoredPrLinesChanged).toBeNull();
    expect(item?.kloc).toBeNull();
    expect(item?.locPerDollar).toBeNull();
  });

  it("excludes authored-PR LOC when the PR is suppressed for an unresolved head branch", async () => {
    const item = await projectMultiPrSession({
      linesAdded: 60,
      linesRemoved: 0,
      estimatedCost: 10,
      sourceLinks: [
        {
          metadata: {
            linkKind: SessionArtifactLinkKind.SessionPr,
            relationTypes: [SessionPrRelationType.Created],
            repositoryFullName: "closedloop-ai/closedloop-ai",
            prNumber: 5001,
            source: "DETERMINISTIC",
            confidence: 1.0,
            extractorVersion: 1,
          },
          target: {
            branch: {
              repository: { fullName: "closedloop-ai/closedloop-ai" },
              currentPullRequestDetail: {
                number: 5001,
                title: "PR 5001",
                prState: PullRequestState.Merged,
                closedAt: null,
                mergedAt: new Date("2026-07-20T02:10:11.000Z"),
                lastVerifiedAt: new Date("2026-07-20T02:09:00.000Z"),
                isCurrent: true,
                repository: { fullName: "closedloop-ai/closedloop-ai" },
                additions: 9000,
                deletions: 9000,
              },
            },
          },
        },
      ],
    });

    expect(item?.prs).toEqual([]);
    expect(item?.mergedAuthoredPrLinesChanged).toBeNull();
    expect(item?.kloc).toBeNull();
    expect(item?.locPerDollar).toBeNull();
  });

  it("rolls up a superseded PR's LOC from the branch historical set (reused branch)", async () => {
    const sharedHeadRef = "marisolashgrove/reused-branch";
    const item = await projectMultiPrSession({
      linesAdded: 10,
      linesRemoved: 2,
      estimatedCost: 50,
      sourceLinks: [
        {
          metadata: {
            linkKind: SessionArtifactLinkKind.SessionPr,
            relationTypes: [SessionPrRelationType.Created],
            repositoryFullName: "closedloop-ai/closedloop-ai",
            prNumber: 6001,
            source: "DETERMINISTIC",
            confidence: 1.0,
            extractorVersion: 1,
          },
          target: {
            name: sharedHeadRef,
            type: "BRANCH",
            branch: {
              repository: { fullName: "closedloop-ai/closedloop-ai" },
              currentPullRequestDetail: {
                number: 6002,
                title: "PR 6002",
                prState: PullRequestState.Open,
                closedAt: null,
                mergedAt: null,
                lastVerifiedAt: new Date("2026-07-20T02:09:00.000Z"),
                isCurrent: true,
                repository: { fullName: "closedloop-ai/closedloop-ai" },
                additions: 1500,
                deletions: 500,
              },
            },
            pullRequestDetails: [
              {
                number: 6001,
                ...PR_LIFECYCLE.Merged,
                lastVerifiedAt: new Date("2026-07-19T00:00:00.000Z"),
                additions: 3000,
                deletions: 1000,
                repositoryFullName: "closedloop-ai/closedloop-ai",
                repository: { fullName: "closedloop-ai/closedloop-ai" },
              },
              {
                number: 6002,
                ...PR_LIFECYCLE.Open,
                lastVerifiedAt: new Date("2026-07-20T02:09:00.000Z"),
                additions: 1500,
                deletions: 500,
                repositoryFullName: "closedloop-ai/closedloop-ai",
                repository: { fullName: "closedloop-ai/closedloop-ai" },
              },
            ],
          },
        },
        {
          metadata: {
            linkKind: SessionArtifactLinkKind.SessionPr,
            relationTypes: [SessionPrRelationType.Created],
            repositoryFullName: "closedloop-ai/closedloop-ai",
            prNumber: 6002,
            source: "DETERMINISTIC",
            confidence: 1.0,
            extractorVersion: 1,
          },
          target: {
            name: sharedHeadRef,
            type: "BRANCH",
            branch: {
              repository: { fullName: "closedloop-ai/closedloop-ai" },
              currentPullRequestDetail: {
                number: 6002,
                title: "PR 6002",
                prState: PullRequestState.Open,
                closedAt: null,
                mergedAt: null,
                lastVerifiedAt: new Date("2026-07-20T02:09:00.000Z"),
                isCurrent: true,
                repository: { fullName: "closedloop-ai/closedloop-ai" },
                additions: 1500,
                deletions: 500,
              },
            },
            pullRequestDetails: [
              {
                number: 6001,
                ...PR_LIFECYCLE.Merged,
                lastVerifiedAt: new Date("2026-07-19T00:00:00.000Z"),
                additions: 3000,
                deletions: 1000,
                repositoryFullName: "closedloop-ai/closedloop-ai",
                repository: { fullName: "closedloop-ai/closedloop-ai" },
              },
              {
                number: 6002,
                ...PR_LIFECYCLE.Open,
                lastVerifiedAt: new Date("2026-07-20T02:09:00.000Z"),
                additions: 1500,
                deletions: 500,
                repositoryFullName: "closedloop-ai/closedloop-ai",
                repository: { fullName: "closedloop-ai/closedloop-ai" },
              },
            ],
          },
        },
      ],
    });

    expect(item?.mergedAuthoredPrLinesChanged).toBe(4000);
    expect(item?.kloc).toBeCloseTo(4, 10);
  });

  it("rejects a partial-LOC PR (one dimension null) instead of understating the total", async () => {
    const item = await projectMultiPrSession({
      linesAdded: 120,
      linesRemoved: 30,
      estimatedCost: 10,
      sourceLinks: [
        {
          ...authoredPrLocSourceLink({
            headRef: "marisolashgrove/pr-partial",
            prNumber: 7001,
            additions: 0,
            deletions: 0,
          }),
          target: {
            name: "marisolashgrove/pr-partial",
            type: "BRANCH",
            branch: {
              repository: { fullName: "closedloop-ai/closedloop-ai" },
              currentPullRequestDetail: {
                number: 7001,
                title: "PR 7001",
                ...PR_LIFECYCLE.Merged,
                lastVerifiedAt: new Date("2026-07-20T02:09:00.000Z"),
                isCurrent: true,
                repository: { fullName: "closedloop-ai/closedloop-ai" },
                additions: 7,
                deletions: null,
              },
            },
          },
        },
      ],
    });

    expect(item?.mergedAuthoredPrLinesChanged).toBeNull();
    expect(item?.kloc).toBeNull();
    expect(item?.locPerDollar).toBeNull();
  });

  it("counts a true-zero PR (both dimensions 0) as an available 0", async () => {
    const item = await projectMultiPrSession({
      linesAdded: 80,
      linesRemoved: 0,
      estimatedCost: 8,
      sourceLinks: [
        authoredPrLocSourceLink({
          headRef: "marisolashgrove/pr-zero",
          prNumber: 7101,
          additions: 0,
          deletions: 0,
        }),
      ],
    });

    expect(item?.mergedAuthoredPrLinesChanged).toBe(0);
    expect(item?.kloc).toBeNull();
    expect(item?.locPerDollar).toBe(0);
  });

  it("treats an unfetched per-PR LOC (both dimensions null) as NOT KNOWABLE", async () => {
    const item = await projectMultiPrSession({
      linesAdded: 200,
      linesRemoved: 40,
      estimatedCost: 5,
      sourceLinks: [
        {
          ...authoredPrLocSourceLink({
            headRef: "marisolashgrove/pr-nulls",
            prNumber: 4001,
            additions: 0,
            deletions: 0,
          }),
          target: {
            name: "marisolashgrove/pr-nulls",
            type: "BRANCH",
            branch: {
              repository: { fullName: "closedloop-ai/closedloop-ai" },
              currentPullRequestDetail: {
                number: 4001,
                title: "PR 4001",
                ...PR_LIFECYCLE.Merged,
                lastVerifiedAt: new Date("2026-07-20T02:09:00.000Z"),
                isCurrent: true,
                repository: { fullName: "closedloop-ai/closedloop-ai" },
                additions: null,
                deletions: null,
              },
            },
          },
        },
      ],
    });

    expect(item?.mergedAuthoredPrLinesChanged).toBeNull();
    expect(item?.kloc).toBeNull();
    expect(item?.locPerDollar).toBeNull();
  });

  it("counts a PR one link could not read when a SECOND link resolved it", async () => {
    const item = await projectMultiPrSession({
      linesAdded: 10,
      linesRemoved: 2,
      estimatedCost: 5,
      sourceLinks: [
        {
          ...authoredPrLocSourceLink({
            headRef: "marisolashgrove/pr-unenriched",
            prNumber: 4002,
            additions: 0,
            deletions: 0,
          }),
          target: {
            name: "marisolashgrove/pr-unenriched",
            type: "BRANCH",
            branch: {
              repository: { fullName: "closedloop-ai/closedloop-ai" },
              currentPullRequestDetail: {
                number: 4002,
                title: "PR 4002",
                ...PR_LIFECYCLE.Merged,
                lastVerifiedAt: new Date("2026-07-20T02:09:00.000Z"),
                isCurrent: true,
                repository: { fullName: "closedloop-ai/closedloop-ai" },
                additions: null,
                deletions: null,
              },
            },
          },
        },
        authoredPrLocSourceLink({
          headRef: "marisolashgrove/pr-enriched",
          prNumber: 4002,
          additions: 300,
          deletions: 100,
          lifecycle: PR_LIFECYCLE.Merged,
        }),
      ],
    });

    expect(item?.mergedAuthoredPrLinesChanged).toBe(400);
    expect(item?.locPerDollar).toBe(80);
  });

  it("reports a null locPerDollar when the session has no cost to divide by", async () => {
    const item = await projectMultiPrSession({
      linesAdded: 0,
      linesRemoved: 0,
      estimatedCost: 0,
      sourceLinks: [
        authoredPrLocSourceLink({
          headRef: "marisolashgrove/pr-unpriced",
          prNumber: 9301,
          additions: 900,
          deletions: 100,
        }),
      ],
    });

    expect(item?.mergedAuthoredPrLinesChanged).toBe(1000);
    expect(item?.kloc).toBeCloseTo(1, 10);
    expect(item?.locPerDollar).toBeNull();
  });
});

describe("agentSessionsService delivered LOC admits the Sessions-card population (ISS-11086)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("counts a merged PR reached only through a session->branch link", async () => {
    const session = await projectMultiPrSession({
      linesAdded: 10,
      linesRemoved: 2,
      estimatedCost: 4,
      sourceLinks: [
        sessionBranchLink({
          id: "branch-gate-harness",
          branchName: "feat/fea-4244-gate-harness",
          pullRequests: [{ prNumber: 3846, additions: 2188, deletions: 0 }],
        }),
      ],
    });

    expect(session.mergedAuthoredPrLinesChanged).toBe(2188);
    expect(session.locPerDollar).toBeCloseTo(2188 / 4, 10);
  });

  it("does not inherit the PRs of a shared branch such as main", async () => {
    const session = await projectMultiPrSession({
      linesAdded: 10,
      linesRemoved: 2,
      estimatedCost: 4,
      sourceLinks: [
        sessionBranchLink({
          id: "branch-design-system",
          branchName: "feat/fea-4115-design-system-boundary",
          pullRequests: [{ prNumber: 3859, additions: 822, deletions: 12 }],
        }),
        sessionBranchLink({
          id: "branch-main",
          branchName: "main",
          pullRequests: [
            { prNumber: 3875, additions: 50_000, deletions: 9000 },
            { prNumber: 3937, additions: 41_000, deletions: 7000 },
          ],
        }),
      ],
    });

    expect(session.mergedAuthoredPrLinesChanged).toBe(834);
  });

  it("does not count a PR the session only referenced on a branch it never wrote", async () => {
    const branch = sessionBranchLink({
      id: "branch-other-author",
      branchName: "feat/other-author",
      pullRequests: [{ prNumber: 4100, additions: 700, deletions: 0 }],
    });
    const session = await projectMultiPrSession({
      linesAdded: 10,
      linesRemoved: 2,
      estimatedCost: 4,
      sourceLinks: [
        sessionBranchLink({
          id: "branch-own-work",
          branchName: "feat/own-work",
          pullRequests: [],
        }),
        {
          ...branch,
          branchParticipation: null,
          metadata: {
            linkKind: SessionArtifactLinkKind.SessionPr,
            relationTypes: [SessionPrRelationType.Referenced],
            repositoryFullName: "closedloop-ai/closedloop-ai",
            prNumber: 4100,
            source: "DETERMINISTIC",
            confidence: 1.0,
            extractorVersion: 1,
          },
        },
      ],
    });

    expect(session.mergedAuthoredPrLinesChanged).toBe(0);
  });

  it("counts only the authored ref when one link carries an authored and a reviewed PR on a reused branch", async () => {
    const branch = sessionBranchLink({
      id: "branch-reused",
      branchName: "feat/reused",
      pullRequests: [
        { prNumber: 42, additions: 100, deletions: 0 },
        { prNumber: 43, additions: 700, deletions: 0 },
      ],
    });
    const session = await projectMultiPrSession({
      linesAdded: 10,
      linesRemoved: 2,
      estimatedCost: 4,
      sourceLinks: [
        {
          ...branch,
          branchParticipation: null,
          metadata: {
            linkKinds: [SessionArtifactLinkKind.SessionPrSet],
            relationTypes: [
              SessionPrRelationType.Created,
              SessionPrRelationType.Reviewed,
            ],
            prRefs: [
              {
                repositoryFullName: "closedloop-ai/closedloop-ai",
                prNumber: 42,
                relationTypes: [SessionPrRelationType.Created],
              },
              {
                repositoryFullName: "closedloop-ai/closedloop-ai",
                prNumber: 43,
                relationTypes: [SessionPrRelationType.Reviewed],
              },
            ],
          },
        },
      ],
    });

    expect(session.mergedAuthoredPrLinesChanged).toBe(100);
  });

  it("admits a branch-only PR with an installation repository exactly as the Sessions card does", async () => {
    const session = await projectMultiPrSession({
      linesAdded: 10,
      linesRemoved: 2,
      estimatedCost: 4,
      sourceLinks: [
        sessionBranchLink({
          id: "branch-installed-repo",
          branchName: "feat/fea-4244-gate-harness",
          pullRequests: [{ prNumber: 3846, additions: 2188, deletions: 0 }],
          repositoryId: "installation-repo-1",
        }),
      ],
    });

    expect(session.mergedAuthoredPrLinesChanged).toBe(0);
  });

  it("does not count a PR reached through a prose-derived branch mention", async () => {
    const branch = sessionBranchLink({
      id: "branch-mentioned",
      branchName: "feat/mentioned-in-prose",
      pullRequests: [{ prNumber: 4200, additions: 900, deletions: 0 }],
    });
    const session = await projectMultiPrSession({
      linesAdded: 10,
      linesRemoved: 2,
      estimatedCost: 4,
      sourceLinks: [
        {
          ...branch,
          metadata: {
            ...branch.metadata,
            method: ArtifactRefMethod.BranchMentionInProse,
          },
        },
      ],
    });

    expect(session.mergedAuthoredPrLinesChanged).toBe(0);
  });
});

function sessionBranchLink({
  id,
  branchName,
  pullRequests,
  repositoryId = null,
}: {
  id: string;
  branchName: string;
  pullRequests: { prNumber: number; additions: number; deletions: number }[];
  repositoryId?: string | null;
}) {
  return {
    metadata: {
      linkKind: SessionArtifactLinkKind.SessionBranch,
      branchName,
      branchRepositoryFullName: "closedloop-ai/closedloop-ai",
    },
    branchParticipation: BranchParticipationKind.Wrote,
    target: {
      id,
      name: branchName,
      type: ArtifactType.Branch,
      branch: {
        repository: { fullName: "closedloop-ai/closedloop-ai" },
        currentPullRequestDetail: null,
      },
      pullRequestDetails: pullRequests.map(
        ({ prNumber, additions, deletions }) => ({
          number: prNumber,
          repositoryId,
          title: `PR ${prNumber}`,
          ...PR_LIFECYCLE.Merged,
          isCurrent: true,
          lastVerifiedAt: new Date("2026-07-20T02:09:00.000Z"),
          repositoryFullName: "closedloop-ai/closedloop-ai",
          repository: { fullName: "closedloop-ai/closedloop-ai" },
          additions,
          deletions,
        })
      ),
    },
  };
}
