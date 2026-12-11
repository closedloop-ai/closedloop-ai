import { ArtifactType } from "@repo/api/src/types/artifact";
import { BranchParticipationKind } from "@repo/api/src/types/branch";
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

function prHeadRefSourceLink({
  headRef,
  prNumber,
  title = "Linked PR",
  prState = PullRequestState.Open,
  relationType = SessionPrRelationType.Created,
}: {
  headRef: string;
  prNumber: number;
  title?: string;
  prState?: PullRequestState;
  relationType?: SessionPrRelationType;
}) {
  return {
    metadata: {
      linkKind: SessionArtifactLinkKind.SessionPr,
      relationTypes: [relationType],
      repositoryFullName: "closedloop-ai/closedloop-ai",
      prNumber,
      source: "DETERMINISTIC",
      confidence: 1.0,
      extractorVersion: 1,
    },
    target: {
      name: headRef,
      type: ArtifactType.Branch,
      branch: {
        repository: {
          fullName: "closedloop-ai/closedloop-ai",
        },
        currentPullRequestDetail: {
          number: prNumber,
          title,
          prState,
          closedAt: null,
          mergedAt: null,
          lastVerifiedAt: new Date("2026-07-20T02:09:00.000Z"),
          isCurrent: true,
          repository: {
            fullName: "closedloop-ai/closedloop-ai",
          },
        },
      },
    },
  };
}

function sessionBranchSourceLink(branchName: string) {
  return {
    branchParticipation: BranchParticipationKind.Wrote,
    metadata: {
      linkKind: SessionArtifactLinkKind.SessionBranch,
      branchName,
      branchRepositoryFullName: "closedloop-ai/closedloop-ai",
    },
    target: {
      id: `branch-${branchName}`,
      name: branchName,
      type: ArtifactType.Branch,
      branch: {
        repository: {
          fullName: "closedloop-ai/closedloop-ai",
        },
        currentPullRequestDetail: null,
      },
    },
  };
}

describe("agentSessionsService pull request projection", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });
  it("excludes a referenced-only PR link from session output", async () => {
    installDb({
      sessionDetail: {
        findMany: vi.fn().mockResolvedValue([
          buildSessionListRecord({
            pullRequests: [],
            artifact: {
              name: "Standup session",
              status: "completed",
              slug: "SES-STANDUP",
              project: null,
              sourceLinks: [
                {
                  metadata: {
                    linkKind: SessionArtifactLinkKind.SessionPr,
                    relationTypes: [SessionPrRelationType.Referenced],
                    repositoryFullName: "closedloop-ai/closedloop-ai",
                    prNumber: 2897,
                    source: "DETERMINISTIC",
                    confidence: 1.0,
                    extractorVersion: 1,
                  },
                  target: {
                    branch: {
                      repository: {
                        fullName: "closedloop-ai/closedloop-ai",
                      },
                      currentPullRequestDetail: {
                        number: 2897,
                        title: "Referenced PR",
                        prState: PullRequestState.Merged,
                        closedAt: null,
                        mergedAt: new Date("2026-07-20T02:10:11.000Z"),
                        lastVerifiedAt: new Date("2026-07-20T02:09:00.000Z"),
                        isCurrent: true,
                        repository: {
                          fullName: "closedloop-ai/closedloop-ai",
                        },
                      },
                    },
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

    expect(result.items[0]?.prs).toEqual([]);
    expect(result.items[0]?.prsMerged).toBe(0);
  });
  it("counts a PR authored by the session exactly once alongside a referenced link", async () => {
    installDb({
      sessionDetail: {
        findMany: vi.fn().mockResolvedValue([
          buildSessionListRecord({
            pullRequests: [],
            artifact: {
              name: "Authoring session",
              status: "completed",
              slug: "SES-AUTHOR",
              project: null,
              sourceLinks: [
                {
                  metadata: {
                    linkKind: SessionArtifactLinkKind.SessionPr,
                    relationTypes: [SessionPrRelationType.Referenced],
                    repositoryFullName: "closedloop-ai/closedloop-ai",
                    prNumber: 3200,
                    source: "DETERMINISTIC",
                    confidence: 1.0,
                    extractorVersion: 1,
                  },
                  target: {
                    branch: {
                      repository: {
                        fullName: "closedloop-ai/closedloop-ai",
                      },
                      currentPullRequestDetail: {
                        number: 3200,
                        title: "Authored PR",
                        prState: PullRequestState.Merged,
                        closedAt: null,
                        mergedAt: new Date("2026-07-20T02:10:11.000Z"),
                        lastVerifiedAt: new Date("2026-07-20T02:09:00.000Z"),
                        isCurrent: true,
                        repository: {
                          fullName: "closedloop-ai/closedloop-ai",
                        },
                      },
                    },
                  },
                },
                {
                  metadata: {
                    linkKind: SessionArtifactLinkKind.SessionPr,
                    relationTypes: [SessionPrRelationType.Created],
                    repositoryFullName: "closedloop-ai/closedloop-ai",
                    prNumber: 3200,
                    source: "DETERMINISTIC",
                    confidence: 1.0,
                    extractorVersion: 1,
                  },
                  target: {
                    name: "authoring-session/head-ref",
                    branch: {
                      repository: {
                        fullName: "closedloop-ai/closedloop-ai",
                      },
                      currentPullRequestDetail: {
                        number: 3200,
                        title: "Authored PR",
                        prState: PullRequestState.Merged,
                        closedAt: null,
                        mergedAt: new Date("2026-07-20T02:10:11.000Z"),
                        lastVerifiedAt: new Date("2026-07-20T02:09:00.000Z"),
                        isCurrent: true,
                        repository: {
                          fullName: "closedloop-ai/closedloop-ai",
                        },
                      },
                    },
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

    expect(result.items[0]?.prs).toEqual([
      {
        num: 3200,
        title: "Authored PR",
        status: SessionPrLifecycleStatus.Merged,
      },
    ]);
    expect(result.items[0]?.prsMerged).toBe(1);
  });
  it("back-fills the session branch from a linked PR's head ref when baseBranch is null", async () => {
    installDb({
      sessionDetail: {
        findMany: vi.fn().mockResolvedValue([
          buildSessionListRecord({
            baseBranch: null,
            pullRequests: [],
            artifact: {
              name: "Cloud session, unsynced branch",
              status: "completed",
              slug: "SES-2cacb886",
              project: null,
              sourceLinks: [
                prHeadRefSourceLink({
                  headRef: "marisolashgrove/fea-3562-head-ref",
                  prNumber: 3143,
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
        num: 3143,
        title: "Linked PR",
        status: SessionPrLifecycleStatus.Open,
      },
    ]);
    expect(result.items[0]?.branch).toBe("marisolashgrove/fea-3562-head-ref");
  });
  it("ignores the legacy synced branch when a linked PR head ref resolves", async () => {
    installDb({
      sessionDetail: {
        findMany: vi.fn().mockResolvedValue([
          buildSessionListRecord({
            branch: "feature/local-synced",
            baseBranch: null,
            pullRequests: [],
            artifact: {
              name: "Synced branch session",
              status: "completed",
              slug: "SES-SYNCED",
              project: null,
              sourceLinks: [
                prHeadRefSourceLink({
                  headRef: "marisolashgrove/pr-head-ref",
                  prNumber: 3144,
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

    expect(result.items[0]?.branch).toBe("marisolashgrove/pr-head-ref");
  });
  it("prefers the linked PR head ref over baseBranch", async () => {
    installDb({
      sessionDetail: {
        findMany: vi.fn().mockResolvedValue([
          buildSessionListRecord({
            baseBranch: "main",
            pullRequests: [],
            artifact: {
              name: "Cloud session, base-only, authored PR",
              status: "completed",
              slug: "SES-BASEHEAD",
              project: null,
              sourceLinks: [
                prHeadRefSourceLink({
                  headRef: "marisolashgrove/fea-3562-over-base",
                  prNumber: 3146,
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

    expect(result.items[0]?.branch).toBe("marisolashgrove/fea-3562-over-base");
  });
  it("shows no branch, not the base branch, when no PR head ref resolves", async () => {
    installDb({
      sessionDetail: {
        findMany: vi.fn().mockResolvedValue([
          buildSessionListRecord({
            baseBranch: "main",
            pullRequests: [],
            artifact: {
              name: "Cloud session, base-only, no authored PR",
              status: "completed",
              slug: "SES-BASEONLY",
              project: null,
              sourceLinks: [],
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

    expect(result.items[0]?.branch).toBeNull();
  });
  it("does not back-fill the branch from a referenced-only PR link", async () => {
    installDb({
      sessionDetail: {
        findMany: vi.fn().mockResolvedValue([
          buildSessionListRecord({
            baseBranch: null,
            pullRequests: [],
            artifact: {
              name: "Referenced-only session",
              status: "completed",
              slug: "SES-REFONLY",
              project: null,
              sourceLinks: [
                prHeadRefSourceLink({
                  headRef: "someone-else/head-ref",
                  prNumber: 3145,
                  title: "Referenced PR",
                  relationType: SessionPrRelationType.Referenced,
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

    expect(result.items[0]?.branch).toBeNull();
  });
  it("deduplicates legacy pull request JSON when a trusted session PR link exists", async () => {
    installDb({
      sessionDetail: {
        findMany: vi.fn().mockResolvedValue([
          buildSessionListRecord({
            pullRequests: [
              {
                num: 17,
                title: "Legacy title",
                status: SessionPrLifecycleStatus.Merged,
              },
            ],
            artifact: {
              name: "Session One",
              status: "completed",
              slug: "SES-1",
              project: null,
              sourceLinks: [
                {
                  metadata: {
                    linkKind: SessionArtifactLinkKind.SessionPr,
                    relationTypes: [SessionPrRelationType.Created],
                    repositoryFullName: "closedloop-ai/closedloop-ai",
                    prNumber: 17,
                    source: "DETERMINISTIC",
                    confidence: 1.0,
                    extractorVersion: 1,
                  },
                  target: {
                    name: "dedup-session/head",
                    branch: {
                      repository: {
                        fullName: "closedloop-ai/closedloop-ai",
                      },
                      currentPullRequestDetail: {
                        number: 17,
                        title: "Trusted title",
                        prState: PullRequestState.Merged,
                        closedAt: null,
                        mergedAt: new Date("2026-05-20T17:10:00.000Z"),
                        lastVerifiedAt: new Date("2026-05-20T17:09:00.000Z"),
                        isCurrent: true,
                        repository: {
                          fullName: "closedloop-ai/closedloop-ai",
                        },
                      },
                    },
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

    expect(result.items[0]?.prs).toEqual([
      {
        num: 17,
        title: "Trusted title",
        status: SessionPrLifecycleStatus.Merged,
      },
    ]);
    expect(result.items[0]?.prsMerged).toBe(1);
  });
  it("downgrades legacy-only merged pull requests to unknown list state", async () => {
    installDb({
      sessionDetail: {
        findMany: vi.fn().mockResolvedValue([
          buildSessionListRecord({
            pullRequests: [
              {
                num: 17,
                title: "Legacy title",
                status: SessionPrLifecycleStatus.Merged,
              },
            ],
            artifact: {
              name: "Session One",
              status: "completed",
              slug: "SES-1",
              project: null,
              sourceLinks: [sessionBranchSourceLink("legacy-session/head")],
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
        num: 17,
        title: "Legacy title",
        status: SessionPrLifecycleStatus.Unknown,
      },
    ]);
    expect(result.items[0]?.prsMerged).toBe(0);
  });
  it("deduplicates repository-less legacy pull request JSON when a trusted session PR link exists", async () => {
    installDb({
      sessionDetail: {
        findMany: vi.fn().mockResolvedValue([
          buildSessionListRecord({
            repositoryFullName: null,
            pullRequests: [
              {
                num: 17,
                title: "Repository-less legacy title",
                status: SessionPrLifecycleStatus.Merged,
              },
            ],
            artifact: {
              name: "Session One",
              status: "completed",
              slug: "SES-1",
              project: null,
              sourceLinks: [
                {
                  metadata: {
                    linkKind: SessionArtifactLinkKind.SessionPr,
                    relationTypes: [SessionPrRelationType.Created],
                    repositoryFullName: "closedloop-ai/closedloop-ai",
                    prNumber: 17,
                    source: "DETERMINISTIC",
                    confidence: 1.0,
                    extractorVersion: 1,
                  },
                  target: {
                    name: "repoless-trusted-session/head",
                    branch: {
                      repository: {
                        fullName: "closedloop-ai/closedloop-ai",
                      },
                      currentPullRequestDetail: {
                        number: 17,
                        title: "Trusted title",
                        prState: PullRequestState.Merged,
                        closedAt: null,
                        mergedAt: new Date("2026-05-20T17:10:00.000Z"),
                        lastVerifiedAt: new Date("2026-05-20T17:09:00.000Z"),
                        isCurrent: true,
                        repository: {
                          fullName: "closedloop-ai/closedloop-ai",
                        },
                      },
                    },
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

    expect(result.items[0]?.prs).toEqual([
      {
        num: 17,
        title: "Trusted title",
        status: SessionPrLifecycleStatus.Merged,
      },
    ]);
    expect(result.items[0]?.prsMerged).toBe(1);
  });
  it("keeps current pull request details unknown until they have verification freshness", async () => {
    installDb({
      sessionDetail: {
        findMany: vi.fn().mockResolvedValue([
          buildSessionListRecord({
            artifact: {
              name: "Session One",
              status: "completed",
              slug: "SES-1",
              project: null,
              sourceLinks: [
                {
                  metadata: {
                    linkKind: SessionArtifactLinkKind.SessionPr,
                    relationTypes: [SessionPrRelationType.Created],
                    repositoryFullName: "closedloop-ai/closedloop-ai",
                    prNumber: 17,
                    source: "DETERMINISTIC",
                    confidence: 1.0,
                    extractorVersion: 1,
                  },
                  target: {
                    name: "unverified-fresh-session/head-ref",
                    branch: {
                      repository: {
                        fullName: "closedloop-ai/closedloop-ai",
                      },
                      currentPullRequestDetail: {
                        number: 17,
                        title: "Unverified title",
                        prState: PullRequestState.Merged,
                        closedAt: null,
                        mergedAt: new Date("2026-05-20T17:10:00.000Z"),
                        lastVerifiedAt: null,
                        isCurrent: true,
                        repository: {
                          fullName: "closedloop-ai/closedloop-ai",
                        },
                      },
                    },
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

    expect(result.items[0]?.prs).toEqual([
      {
        num: 17,
        title: "PR #17",
        status: SessionPrLifecycleStatus.Unknown,
      },
    ]);
    expect(result.items[0]?.prsMerged).toBe(0);
  });
  it("downgrades legacy merged pull request status when linked details are unverified", async () => {
    installDb({
      sessionDetail: {
        findMany: vi.fn().mockResolvedValue([
          buildSessionListRecord({
            pullRequests: [
              {
                num: 17,
                title: "Legacy title",
                status: SessionPrLifecycleStatus.Merged,
              },
            ],
            artifact: {
              name: "Session One",
              status: "completed",
              slug: "SES-1",
              project: null,
              sourceLinks: [
                {
                  metadata: {
                    linkKind: SessionArtifactLinkKind.SessionPr,
                    relationTypes: [SessionPrRelationType.Created],
                    repositoryFullName: "closedloop-ai/closedloop-ai",
                    prNumber: 17,
                    source: "DETERMINISTIC",
                    confidence: 1.0,
                    extractorVersion: 1,
                  },
                  target: {
                    name: "legacy-unverified-session/head",
                    branch: {
                      repository: {
                        fullName: "closedloop-ai/closedloop-ai",
                      },
                      currentPullRequestDetail: {
                        number: 17,
                        title: "Unverified title",
                        prState: PullRequestState.Open,
                        closedAt: null,
                        mergedAt: null,
                        lastVerifiedAt: null,
                        isCurrent: true,
                        repository: {
                          fullName: "closedloop-ai/closedloop-ai",
                        },
                      },
                    },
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

    expect(result.items[0]?.prs).toEqual([
      {
        num: 17,
        title: "Legacy title",
        status: SessionPrLifecycleStatus.Unknown,
      },
    ]);
    expect(result.items[0]?.prsMerged).toBe(0);
  });
  it("deduplicates repository-less legacy pull request JSON when the linked session PR detail is unverified", async () => {
    installDb({
      sessionDetail: {
        findMany: vi.fn().mockResolvedValue([
          buildSessionListRecord({
            repositoryFullName: null,
            pullRequests: [
              {
                num: 17,
                title: "Repository-less legacy title",
                status: SessionPrLifecycleStatus.Merged,
              },
            ],
            artifact: {
              name: "Session One",
              status: "completed",
              slug: "SES-1",
              project: null,
              sourceLinks: [
                {
                  metadata: {
                    linkKind: SessionArtifactLinkKind.SessionPr,
                    relationTypes: [SessionPrRelationType.Created],
                    repositoryFullName: "closedloop-ai/closedloop-ai",
                    prNumber: 17,
                    source: "DETERMINISTIC",
                    confidence: 1.0,
                    extractorVersion: 1,
                  },
                  target: {
                    name: "repoless-unverified-session/head",
                    branch: {
                      repository: {
                        fullName: "closedloop-ai/closedloop-ai",
                      },
                      currentPullRequestDetail: {
                        number: 17,
                        title: "Unverified title",
                        prState: PullRequestState.Open,
                        closedAt: null,
                        mergedAt: null,
                        lastVerifiedAt: null,
                        isCurrent: true,
                        repository: {
                          fullName: "closedloop-ai/closedloop-ai",
                        },
                      },
                    },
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

    expect(result.items[0]?.prs).toEqual([
      {
        num: 17,
        title: "Repository-less legacy title",
        status: SessionPrLifecycleStatus.Unknown,
      },
    ]);
    expect(result.items[0]?.prsMerged).toBe(0);
  });
});
