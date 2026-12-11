import { ArtifactType } from "@repo/api/src/types/artifact";
import { BranchParticipationKind } from "@repo/api/src/types/branch";
import { PullRequestState } from "@repo/api/src/types/document";
import {
  SessionArtifactLinkKind,
  SessionPrRelationType,
} from "@repo/api/src/types/session-artifact-link";
import { SessionPrLifecycleStatus } from "@repo/lib/session-trace/derivation";
import { describe, expect, it, vi } from "vitest";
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
}: {
  headRef: string;
  prNumber: number;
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
          title: "Linked PR",
          prState: PullRequestState.Open,
          closedAt: null,
          mergedAt: null,
          lastVerifiedAt: new Date("2026-07-20T02:09:00.000Z"),
          isCurrent: true,
          repository: { fullName: "closedloop-ai/closedloop-ai" },
        },
      },
    },
  };
}

function sessionBranchLink({
  id,
  branchName,
  branchParticipation,
}: {
  id: string;
  branchName: string | null;
  branchParticipation?: BranchParticipationKind;
}) {
  return {
    metadata: {
      linkKind: SessionArtifactLinkKind.SessionBranch,
      branchName,
      branchRepositoryFullName: "closedloop-ai/closedloop-ai",
    },
    ...(branchParticipation ? { branchParticipation } : {}),
    target: {
      id,
      name: branchName,
      type: ArtifactType.Branch,
      branch: {
        repository: { fullName: "closedloop-ai/closedloop-ai" },
        currentPullRequestDetail: null,
      },
    },
  };
}

describe("agent-session projection — PR⇒Branch invariant (FEA-4188)", () => {
  it("suppresses a legacy-JSON PR when the session resolves no branch", async () => {
    installDb({
      sessionDetail: {
        findMany: vi.fn().mockResolvedValue([
          buildSessionListRecord({
            baseBranch: null,
            pullRequests: [
              {
                num: 3837,
                title: "Orphaned PR write",
                status: SessionPrLifecycleStatus.Unknown,
              },
            ],
            artifact: {
              name: "Session with orphaned PR",
              status: "completed",
              slug: "SES-4188",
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
    expect(result.items[0]?.prs).toEqual([]);
    expect(result.items[0]?.prsMerged).toBe(0);
  });

  it("keeps a legacy-JSON PR when a linked head ref resolves the branch", async () => {
    installDb({
      sessionDetail: {
        findMany: vi.fn().mockResolvedValue([
          buildSessionListRecord({
            baseBranch: null,
            pullRequests: [
              {
                num: 3143,
                title: "Legacy title",
                status: SessionPrLifecycleStatus.Unknown,
              },
            ],
            artifact: {
              name: "Session with resolvable branch",
              status: "completed",
              slug: "SES-4188-ok",
              project: null,
              sourceLinks: [
                prHeadRefSourceLink({
                  headRef: "marisolashgrove/fea-4188-head-ref",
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

    expect(result.items[0]?.branch).toBe("marisolashgrove/fea-4188-head-ref");
    expect(result.items[0]?.prs).toEqual([
      {
        num: 3143,
        title: "Linked PR",
        status: SessionPrLifecycleStatus.Open,
      },
    ]);
  });

  it("suppresses an orphaned PR even when the record carries a base branch", async () => {
    installDb({
      sessionDetail: {
        findMany: vi.fn().mockResolvedValue([
          buildSessionListRecord({
            pullRequests: [
              {
                num: 3837,
                title: "Orphaned PR write",
                status: SessionPrLifecycleStatus.Unknown,
              },
            ],
            artifact: {
              name: "Session with orphaned PR + base main",
              status: "completed",
              slug: "SES-4188-base",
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
    expect(result.items[0]?.baseBranch).toBeNull();
    expect(result.items[0]?.prs).toEqual([]);
    expect(result.items[0]?.prsMerged).toBe(0);
  });

  it("suppresses an orphaned PR when the branch link resolves an id but no name", async () => {
    installDb({
      sessionDetail: {
        findMany: vi.fn().mockResolvedValue([
          buildSessionListRecord({
            baseBranch: null,
            pullRequests: [
              {
                num: 3901,
                title: "Legacy PR, nameless branch link",
                status: SessionPrLifecycleStatus.Unknown,
              },
            ],
            artifact: {
              name: "Session with nameless branch link",
              status: "completed",
              slug: "SES-4188-nameless",
              project: null,
              sourceLinks: [
                sessionBranchLink({
                  id: "branch-artifact-nameless",
                  branchName: null,
                  branchParticipation: BranchParticipationKind.Wrote,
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
    expect(result.items[0]?.branchArtifactId).toBe("branch-artifact-nameless");
    expect(result.items[0]?.prs).toEqual([]);
    expect(result.items[0]?.prsMerged).toBe(0);
  });

  it("keeps a PR when a session_branch link resolves the branch name", async () => {
    installDb({
      sessionDetail: {
        findMany: vi.fn().mockResolvedValue([
          buildSessionListRecord({
            baseBranch: null,
            pullRequests: [
              {
                num: 3902,
                title: "Legacy PR, named branch link",
                status: SessionPrLifecycleStatus.Unknown,
              },
            ],
            artifact: {
              name: "Session with named branch link",
              status: "completed",
              slug: "SES-4188-named",
              project: null,
              sourceLinks: [
                sessionBranchLink({
                  id: "branch-artifact-named",
                  branchName: "marisolashgrove/fea-4188-branch-link",
                  branchParticipation: BranchParticipationKind.Wrote,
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

    expect(result.items[0]?.branch).toBe(
      "marisolashgrove/fea-4188-branch-link"
    );
    expect(result.items[0]?.branchArtifactId).toBe("branch-artifact-named");
    expect(result.items[0]?.prs).toEqual([
      {
        num: 3902,
        title: "Legacy PR, named branch link",
        status: SessionPrLifecycleStatus.Unknown,
      },
    ]);
  });
});
