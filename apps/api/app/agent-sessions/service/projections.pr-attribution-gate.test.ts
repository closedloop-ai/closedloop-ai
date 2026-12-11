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

const REPO = "closedloop-ai/closedloop-ai";
const OTHER_REPO = "closedloop-ai/other-repo";
const MERGED_AT = new Date("2026-07-26T09:00:00.000Z");
const VERIFIED_AT = new Date("2026-07-26T09:01:00.000Z");

function prSourceLink({
  prNumber,
  relationType,
  repositoryFullName = REPO,
  withVerifiedDetail = false,
  title = "Verified title",
}: {
  prNumber: number;
  relationType: SessionPrRelationType;
  repositoryFullName?: string;
  withVerifiedDetail?: boolean;
  title?: string;
}) {
  return {
    metadata: {
      linkKind: SessionArtifactLinkKind.SessionPr,
      relationTypes: [relationType],
      repositoryFullName,
      prNumber,
      source: "DETERMINISTIC",
      confidence: 1.0,
      extractorVersion: 1,
    },
    target: withVerifiedDetail
      ? {
          branch: {
            repository: { fullName: repositoryFullName },
            currentPullRequestDetail: {
              number: prNumber,
              title,
              prState: PullRequestState.Merged,
              closedAt: null,
              mergedAt: MERGED_AT,
              lastVerifiedAt: VERIFIED_AT,
              isCurrent: true,
              repository: { fullName: repositoryFullName },
            },
          },
        }
      : {},
  };
}

function cwdBranchSourceLink(prNumber: number) {
  return {
    metadata: {
      linkKind: SessionArtifactLinkKind.SessionBranch,
      repositoryFullName: REPO,
      source: "DETERMINISTIC",
      confidence: 1.0,
      extractorVersion: 1,
    },
    target: {
      name: "someone-elses-branch/head",
      branch: {
        repository: { fullName: REPO },
        currentPullRequestDetail: {
          number: prNumber,
          title: "Branch's own PR",
          prState: PullRequestState.Merged,
          closedAt: null,
          mergedAt: MERGED_AT,
          lastVerifiedAt: VERIFIED_AT,
          isCurrent: true,
          repository: { fullName: REPO },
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
      repositoryFullName: REPO,
      source: "DETERMINISTIC",
      confidence: 1.0,
      extractorVersion: 1,
    },
    target: {
      id: `branch-${branchName}`,
      name: branchName,
      type: ArtifactType.Branch,
      branch: {
        repository: { fullName: REPO },
      },
    },
  };
}

function installSession({
  pullRequests,
  sourceLinks,
  repositoryFullName,
  branch = "attribution-session/head",
}: {
  pullRequests: unknown[];
  sourceLinks: unknown[];
  repositoryFullName?: string | null;
  branch?: string;
}) {
  const branchLinks = branch ? [sessionBranchSourceLink(branch)] : [];
  installDb({
    sessionDetail: {
      findMany: vi.fn().mockResolvedValue([
        buildSessionListRecord({
          ...(repositoryFullName === undefined ? {} : { repositoryFullName }),
          pullRequests,
          artifact: {
            name: "Attribution session",
            status: "completed",
            slug: "SES-ATTR",
            project: null,
            sourceLinks: [...branchLinks, ...sourceLinks],
          },
        }),
      ]),
      count: vi.fn().mockResolvedValue(1),
    },
  });
}

async function findFirstSession() {
  const result = await agentSessionsService.findSessions({
    organizationId: "org-1",
    filters: {},
  });
  return result.items[0];
}

describe("ISS-4768 session→PR attribution gate", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("does not surface a legacy-blob PR whose only link evidence is Referenced", async () => {
    installSession({
      pullRequests: [
        {
          num: 3837,
          title: "PR #3837",
          status: SessionPrLifecycleStatus.Unknown,
        },
      ],
      sourceLinks: [
        prSourceLink({
          prNumber: 3837,
          relationType: SessionPrRelationType.Referenced,
          withVerifiedDetail: true,
        }),
      ],
    });

    const session = await findFirstSession();

    expect(session?.prs).toEqual([]);
    expect(session?.prsMerged).toBe(0);
  });

  it("does not surface a legacy-blob PR whose only link evidence is Reviewed", async () => {
    installSession({
      pullRequests: [
        {
          num: 991,
          title: "PR #991",
          status: SessionPrLifecycleStatus.Unknown,
        },
      ],
      sourceLinks: [
        prSourceLink({
          prNumber: 991,
          relationType: SessionPrRelationType.Reviewed,
          withVerifiedDetail: true,
        }),
      ],
    });

    const session = await findFirstSession();

    expect(session?.prs).toEqual([]);
  });

  it("does not surface a blob PR the session only inherited from a CWD-derived branch link", async () => {
    installSession({
      pullRequests: [
        {
          num: 4242,
          title: "PR #4242",
          status: SessionPrLifecycleStatus.Unknown,
        },
      ],
      sourceLinks: [
        prSourceLink({
          prNumber: 7,
          relationType: SessionPrRelationType.Created,
        }),
        cwdBranchSourceLink(4242),
      ],
    });

    const session = await findFirstSession();

    expect(session?.prs?.map((pr) => pr.num)).toEqual([7]);
  });

  it("surfaces a legacy-blob PR the session authored, enriched by a referenced link's verified detail", async () => {
    installSession({
      pullRequests: [
        {
          num: 4210,
          title: "PR #4210",
          status: SessionPrLifecycleStatus.Unknown,
        },
      ],
      sourceLinks: [
        prSourceLink({
          prNumber: 4210,
          relationType: SessionPrRelationType.Created,
        }),
        prSourceLink({
          prNumber: 4210,
          relationType: SessionPrRelationType.Referenced,
          withVerifiedDetail: true,
          title: "Real merged title",
        }),
      ],
    });

    const session = await findFirstSession();

    expect(session?.prs).toEqual([
      {
        num: 4210,
        title: "Real merged title",
        status: SessionPrLifecycleStatus.Merged,
      },
    ]);
    expect(session?.prsMerged).toBe(1);
  });

  it("keeps an authored legacy-blob PR unknown when the referenced link's detail is unverified", async () => {
    installSession({
      pullRequests: [
        {
          num: 4211,
          title: "PR #4211",
          status: SessionPrLifecycleStatus.Unknown,
        },
      ],
      sourceLinks: [
        prSourceLink({
          prNumber: 4211,
          relationType: SessionPrRelationType.Created,
        }),
        {
          metadata: {
            linkKind: SessionArtifactLinkKind.SessionPr,
            relationTypes: [SessionPrRelationType.Referenced],
            repositoryFullName: REPO,
            prNumber: 4211,
            source: "DETERMINISTIC",
            confidence: 1.0,
            extractorVersion: 1,
          },
          target: {
            branch: {
              repository: { fullName: REPO },
              currentPullRequestDetail: {
                number: 4211,
                title: "Unverified title",
                prState: PullRequestState.Merged,
                closedAt: null,
                mergedAt: MERGED_AT,
                lastVerifiedAt: null,
                isCurrent: true,
                repository: { fullName: REPO },
              },
            },
          },
        },
      ],
    });

    const session = await findFirstSession();

    expect(session?.prs).toEqual([
      {
        num: 4211,
        title: "PR #4211",
        status: SessionPrLifecycleStatus.Unknown,
      },
    ]);
    expect(session?.prsMerged).toBe(0);
  });

  it("keeps a legacy-blob PR when the session declares no PR link identities at all", async () => {
    installSession({
      pullRequests: [
        {
          num: 1234,
          title: "PR #1234",
          status: SessionPrLifecycleStatus.Unknown,
        },
      ],
      sourceLinks: [],
    });

    const session = await findFirstSession();

    expect(session?.prs).toEqual([
      {
        num: 1234,
        title: "PR #1234",
        status: SessionPrLifecycleStatus.Unknown,
      },
    ]);
  });

  it("keeps a legacy-blob PR when the session's only link is a branch link declaring no PR", async () => {
    installSession({
      pullRequests: [
        {
          num: 555,
          title: "PR #555",
          status: SessionPrLifecycleStatus.Unknown,
        },
      ],
      sourceLinks: [
        {
          metadata: {
            linkKind: SessionArtifactLinkKind.SessionBranch,
            repositoryFullName: REPO,
            source: "DETERMINISTIC",
            confidence: 1.0,
            extractorVersion: 1,
          },
          target: { name: "attribution-session/head", branch: null },
        },
      ],
    });

    const session = await findFirstSession();

    expect(session?.prs?.map((pr) => pr.num)).toEqual([555]);
  });

  it("does not let an authored PR admit a same-number blob PR from another repository", async () => {
    installSession({
      repositoryFullName: OTHER_REPO,
      pullRequests: [
        {
          num: 42,
          title: "Other repo blob title",
          status: SessionPrLifecycleStatus.Unknown,
        },
      ],
      sourceLinks: [
        prSourceLink({
          prNumber: 42,
          relationType: SessionPrRelationType.Created,
          repositoryFullName: REPO,
        }),
      ],
    });

    const session = await findFirstSession();

    expect(session?.prs).toEqual([
      {
        num: 42,
        title: "PR #42",
        status: SessionPrLifecycleStatus.Unknown,
      },
    ]);
  });

  it("does not surface a same-number blob PR from another repository with no authored link", async () => {
    installSession({
      repositoryFullName: OTHER_REPO,
      pullRequests: [
        {
          num: 43,
          title: "Other repo blob title",
          status: SessionPrLifecycleStatus.Unknown,
        },
      ],
      sourceLinks: [
        prSourceLink({
          prNumber: 43,
          relationType: SessionPrRelationType.Referenced,
          repositoryFullName: REPO,
        }),
      ],
    });

    const session = await findFirstSession();

    expect(session?.prs).toEqual([]);
  });

  it("admits a repo-less legacy blob entry from its authored link by number", async () => {
    installSession({
      repositoryFullName: null,
      pullRequests: [
        {
          num: "77",
          title: "PR #77",
          status: SessionPrLifecycleStatus.Unknown,
        },
      ],
      sourceLinks: [
        prSourceLink({
          prNumber: 77,
          relationType: SessionPrRelationType.Created,
        }),
      ],
    });

    const session = await findFirstSession();

    expect(session?.prs?.map((pr) => pr.num)).toEqual([77]);
  });

  it("keeps a blob PR no link adjudicates even when other PR links exist", async () => {
    installSession({
      pullRequests: [
        {
          num: 900,
          title: "PR #900",
          status: SessionPrLifecycleStatus.Unknown,
        },
        {
          num: 901,
          title: "PR #901",
          status: SessionPrLifecycleStatus.Unknown,
        },
      ],
      sourceLinks: [
        prSourceLink({
          prNumber: 5,
          relationType: SessionPrRelationType.Created,
        }),
        prSourceLink({
          prNumber: 901,
          relationType: SessionPrRelationType.Referenced,
        }),
      ],
    });

    const session = await findFirstSession();

    expect(
      session?.prs?.map((pr) => pr.num).sort((a, b) => Number(a) - Number(b))
    ).toEqual([5, 900]);
  });

  it("still drops a CWD-branch-inherited blob PR under the per-PR gate", async () => {
    installSession({
      pullRequests: [
        {
          num: 4242,
          title: "PR #4242",
          status: SessionPrLifecycleStatus.Unknown,
        },
        {
          num: 4243,
          title: "PR #4243",
          status: SessionPrLifecycleStatus.Unknown,
        },
      ],
      sourceLinks: [cwdBranchSourceLink(4242)],
    });

    const session = await findFirstSession();

    expect(session?.prs?.map((pr) => pr.num)).toEqual([4243]);
  });

  it("matches an authored link whose repo arrived with a .git suffix", async () => {
    installSession({
      pullRequests: [
        {
          num: 512,
          title: "Blob title for #512",
          status: SessionPrLifecycleStatus.Unknown,
        },
      ],
      sourceLinks: [
        prSourceLink({
          prNumber: 512,
          relationType: SessionPrRelationType.Created,
          repositoryFullName: `${REPO}.git`,
        }),
      ],
    });

    const session = await findFirstSession();

    expect(session?.prs).toEqual([
      {
        num: 512,
        title: "Blob title for #512",
        status: SessionPrLifecycleStatus.Unknown,
      },
    ]);
  });
});
