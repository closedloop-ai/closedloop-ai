import { ArtifactType } from "@repo/api/src/types/artifact";
import { PullRequestState } from "@repo/api/src/types/document";
import {
  SessionArtifactLinkKind,
  SessionPrRelationType,
} from "@repo/api/src/types/session-artifact-link";
import { SessionPrLifecycleStatus } from "@repo/lib/session-trace/derivation";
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

const REPO = "closedloop-ai/closedloop-ai";
const VERIFIED_AT = new Date("2026-07-26T09:01:00.000Z");
const MERGED_AT = new Date("2026-07-26T09:00:00.000Z");
const OPENED_AT = new Date("2026-07-26T08:00:00.000Z");

function currentPrDetail(input: {
  number: number;
  title: string;
  prState: PullRequestState;
  mergedAt?: Date | null;
  closedAt?: Date | null;
  lastVerifiedAt?: Date | null;
  githubCreatedAt?: Date | null;
}) {
  return {
    number: input.number,
    title: input.title,
    prState: input.prState,
    closedAt: input.closedAt ?? null,
    mergedAt: input.mergedAt ?? null,
    lastVerifiedAt:
      input.lastVerifiedAt === undefined ? VERIFIED_AT : input.lastVerifiedAt,
    githubCreatedAt:
      input.githubCreatedAt === undefined ? OPENED_AT : input.githubCreatedAt,
    isCurrent: true,
    repository: { fullName: REPO },
  };
}

function historicalPrDetail(input: {
  number: number;
  title: string;
  prState: PullRequestState;
  mergedAt?: Date | null;
  closedAt?: Date | null;
  lastVerifiedAt?: Date | null;
  githubCreatedAt?: Date | null;
}) {
  return {
    number: input.number,
    title: input.title,
    prState: input.prState,
    closedAt: input.closedAt ?? null,
    mergedAt: input.mergedAt ?? null,
    lastVerifiedAt:
      input.lastVerifiedAt === undefined ? VERIFIED_AT : input.lastVerifiedAt,
    githubCreatedAt:
      input.githubCreatedAt === undefined ? OPENED_AT : input.githubCreatedAt,
    isCurrent: false,
    additions: null,
    deletions: null,
    repositoryFullName: REPO,
    repository: { fullName: REPO },
  };
}

function reusedBranchSourceLink(input: {
  prNumber: number;
  relationType?: SessionPrRelationType;
  current: ReturnType<typeof currentPrDetail>;
  historical: ReturnType<typeof historicalPrDetail>[];
}) {
  return {
    metadata: {
      linkKind: SessionArtifactLinkKind.SessionPr,
      relationTypes: [input.relationType ?? SessionPrRelationType.Created],
      repositoryFullName: REPO,
      prNumber: input.prNumber,
      source: "DETERMINISTIC",
      confidence: 1.0,
      extractorVersion: 1,
    },
    target: {
      name: "reused-branch/head-ref",
      type: ArtifactType.Branch,
      branch: {
        repository: { fullName: REPO },
        currentPullRequestDetail: input.current,
      },
      pullRequestDetails: input.historical,
    },
  };
}

describe("agentSessionsService historical merged-PR projection", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("resolves a historical merged PR from the branch's historical detail set", async () => {
    installDb({
      sessionDetail: {
        findMany: vi.fn().mockResolvedValue([
          buildSessionListRecord({
            branch: "reused-branch/head-ref",
            pullRequests: [
              {
                num: 1,
                title: "PR #1",
                status: SessionPrLifecycleStatus.Unknown,
              },
            ],
            artifact: {
              name: "Reused-branch session",
              status: "completed",
              slug: "SES-HIST",
              project: null,
              sourceLinks: [
                reusedBranchSourceLink({
                  prNumber: 1,
                  current: currentPrDetail({
                    number: 2,
                    title: "Newer open PR",
                    prState: PullRequestState.Open,
                  }),
                  historical: [
                    historicalPrDetail({
                      number: 1,
                      title: "Historical merged PR",
                      prState: PullRequestState.Merged,
                      mergedAt: MERGED_AT,
                    }),
                  ],
                }),
              ],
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

    expect(result.items[0]?.prs).toEqual([
      {
        num: 1,
        title: "Historical merged PR",
        status: SessionPrLifecycleStatus.Merged,
      },
    ]);
    expect(result.items[0]?.prsMerged).toBe(1);
  });

  it("re-verifies a re-imported legacy merged historical PR from its own detail", async () => {
    installDb({
      sessionDetail: {
        findMany: vi.fn().mockResolvedValue([
          buildSessionListRecord({
            branch: "reused-branch/head-ref",
            pullRequests: [
              {
                num: 1,
                title: "Legacy #1 title",
                status: SessionPrLifecycleStatus.Merged,
              },
            ],
            artifact: {
              name: "Re-imported session",
              status: "completed",
              slug: "SES-REIMPORT",
              project: null,
              sourceLinks: [
                reusedBranchSourceLink({
                  prNumber: 1,
                  current: currentPrDetail({
                    number: 2,
                    title: "Newer open PR",
                    prState: PullRequestState.Open,
                  }),
                  historical: [
                    historicalPrDetail({
                      number: 1,
                      title: "Historical merged PR",
                      prState: PullRequestState.Merged,
                      mergedAt: MERGED_AT,
                    }),
                  ],
                }),
              ],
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

    expect(result.items[0]?.prs).toEqual([
      {
        num: 1,
        title: "Historical merged PR",
        status: SessionPrLifecycleStatus.Merged,
      },
    ]);
    expect(result.items[0]?.prsMerged).toBe(1);
  });

  it("counts a PR reachable via both current and historical detail exactly once", async () => {
    installDb({
      sessionDetail: {
        findMany: vi.fn().mockResolvedValue([
          buildSessionListRecord({
            branch: "reused-branch/head-ref",
            pullRequests: [
              {
                num: 1,
                title: "PR #1",
                status: SessionPrLifecycleStatus.Unknown,
              },
            ],
            artifact: {
              name: "Overlap session",
              status: "completed",
              slug: "SES-OVERLAP",
              project: null,
              sourceLinks: [
                reusedBranchSourceLink({
                  prNumber: 1,
                  current: currentPrDetail({
                    number: 1,
                    title: "Merged PR #1 (current)",
                    prState: PullRequestState.Merged,
                    mergedAt: MERGED_AT,
                  }),
                  historical: [
                    historicalPrDetail({
                      number: 1,
                      title: "Merged PR #1 (historical)",
                      prState: PullRequestState.Merged,
                      mergedAt: MERGED_AT,
                    }),
                  ],
                }),
              ],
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

    expect(result.items[0]?.prs).toEqual([
      {
        num: 1,
        title: "Merged PR #1 (current)",
        status: SessionPrLifecycleStatus.Merged,
      },
    ]);
    expect(result.items[0]?.prsMerged).toBe(1);
  });

  it("surfaces a historical merged PR and a current open PR each at its own state", async () => {
    installDb({
      sessionDetail: {
        findMany: vi.fn().mockResolvedValue([
          buildSessionListRecord({
            branch: "reused-branch/head-ref",
            pullRequests: [
              {
                num: 1,
                title: "PR #1",
                status: SessionPrLifecycleStatus.Unknown,
              },
              {
                num: 2,
                title: "PR #2",
                status: SessionPrLifecycleStatus.Unknown,
              },
            ],
            artifact: {
              name: "Two-PR session",
              status: "completed",
              slug: "SES-TWO",
              project: null,
              sourceLinks: [
                {
                  ...reusedBranchSourceLink({
                    prNumber: 1,
                    current: currentPrDetail({
                      number: 3,
                      title: "Incidental current PR",
                      prState: PullRequestState.Open,
                    }),
                    historical: [
                      historicalPrDetail({
                        number: 1,
                        title: "Historical merged PR",
                        prState: PullRequestState.Merged,
                        mergedAt: MERGED_AT,
                      }),
                      historicalPrDetail({
                        number: 2,
                        title: "Historical open PR",
                        prState: PullRequestState.Open,
                      }),
                    ],
                  }),
                  metadata: {
                    linkKind: SessionArtifactLinkKind.SessionBranch,
                    linkKinds: [SessionArtifactLinkKind.SessionPrSet],
                    confidence: 1,
                    prRefs: [1, 2].map((prNumber) => ({
                      repositoryFullName: REPO,
                      prNumber,
                      relationTypes: [SessionPrRelationType.Created],
                    })),
                  },
                },
              ],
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

    const prs = result.items[0]?.prs ?? [];
    expect(prs).toHaveLength(2);
    const byNum = new Map(prs.map((pr) => [pr.num, pr]));
    expect(byNum.get(1)?.status).toBe(SessionPrLifecycleStatus.Merged);
    expect(byNum.has(3)).toBe(false);
    expect(byNum.get(2)?.status).toBe(SessionPrLifecycleStatus.Open);
    expect(result.items[0]?.prsMerged).toBe(1);
  });

  it("keeps a historical PR unknown when its detail is unverified", async () => {
    installDb({
      sessionDetail: {
        findMany: vi.fn().mockResolvedValue([
          buildSessionListRecord({
            branch: "reused-branch/head-ref",
            pullRequests: [
              {
                num: 1,
                title: "PR #1",
                status: SessionPrLifecycleStatus.Unknown,
              },
            ],
            artifact: {
              name: "Unverified-history session",
              status: "completed",
              slug: "SES-UNVERIFIED-HIST",
              project: null,
              sourceLinks: [
                reusedBranchSourceLink({
                  prNumber: 1,
                  current: currentPrDetail({
                    number: 2,
                    title: "Newer open PR",
                    prState: PullRequestState.Open,
                  }),
                  historical: [
                    historicalPrDetail({
                      number: 1,
                      title: "Unverified merged claim",
                      prState: PullRequestState.Merged,
                      mergedAt: MERGED_AT,
                      lastVerifiedAt: null,
                    }),
                  ],
                }),
              ],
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

    expect(result.items[0]?.prs).toEqual([
      {
        num: 1,
        title: "PR #1",
        status: SessionPrLifecycleStatus.Unknown,
      },
    ]);
    expect(result.items[0]?.prsMerged).toBe(0);
  });

  it("keeps a partial-ref default-OPEN detail unknown when its lifecycle was never observed", async () => {
    installDb({
      sessionDetail: {
        findMany: vi.fn().mockResolvedValue([
          buildSessionListRecord({
            branch: "reused-branch/head-ref",
            pullRequests: [
              {
                num: 1,
                title: "PR #1",
                status: SessionPrLifecycleStatus.Unknown,
              },
            ],
            artifact: {
              name: "Partial-ref session",
              status: "completed",
              slug: "SES-PARTIAL-REF",
              project: null,
              sourceLinks: [
                reusedBranchSourceLink({
                  prNumber: 1,
                  current: currentPrDetail({
                    number: 2,
                    title: "Newer open PR",
                    prState: PullRequestState.Open,
                  }),
                  historical: [
                    historicalPrDetail({
                      number: 1,
                      title: "Unobserved default-open ref",
                      prState: PullRequestState.Open,
                      githubCreatedAt: null,
                    }),
                  ],
                }),
              ],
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

    expect(result.items[0]?.prs).toEqual([
      {
        num: 1,
        title: "PR #1",
        status: SessionPrLifecycleStatus.Unknown,
      },
    ]);
    expect(result.items[0]?.prsMerged).toBe(0);
  });

  it("does not let a same-number sibling from another repo claim the legacy entry", async () => {
    const OTHER_REPO = "closedloop-ai/other-repo";
    installDb({
      sessionDetail: {
        findMany: vi.fn().mockResolvedValue([
          buildSessionListRecord({
            repositoryFullName: null,
            branch: "reused-branch/head-ref",
            pullRequests: [
              {
                num: 17,
                title: "PR #17",
                status: SessionPrLifecycleStatus.Unknown,
              },
            ],
            artifact: {
              name: "Repo-unknown session",
              status: "completed",
              slug: "SES-LEGACY-COLLIDE",
              project: null,
              sourceLinks: [
                {
                  metadata: {
                    linkKind: SessionArtifactLinkKind.SessionPr,
                    relationTypes: [SessionPrRelationType.Created],
                    repositoryFullName: REPO,
                    prNumber: 17,
                    source: "DETERMINISTIC",
                    confidence: 1.0,
                    extractorVersion: 1,
                  },
                  target: {
                    name: "reused-branch/head-ref",
                    type: ArtifactType.Branch,
                    branch: {
                      repository: { fullName: REPO },
                      currentPullRequestDetail: currentPrDetail({
                        number: 17,
                        title: "Repo-A open #17",
                        prState: PullRequestState.Open,
                      }),
                    },
                    pullRequestDetails: [
                      {
                        number: 17,
                        title: "Repo-B merged #17",
                        prState: PullRequestState.Merged,
                        closedAt: null,
                        mergedAt: MERGED_AT,
                        lastVerifiedAt: VERIFIED_AT,
                        githubCreatedAt: OPENED_AT,
                        isCurrent: false,
                        additions: null,
                        deletions: null,
                        repositoryFullName: OTHER_REPO,
                        repository: { fullName: OTHER_REPO },
                      },
                    ],
                  },
                },
              ],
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

    const prs = result.items[0]?.prs ?? [];
    const seventeen = prs.filter((pr) => pr.num === 17);
    expect(seventeen).toHaveLength(1);
    expect(seventeen[0]?.status).toBe(SessionPrLifecycleStatus.Open);
    expect(result.items[0]?.prsMerged).toBe(0);
  });
});
