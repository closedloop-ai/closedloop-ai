import { ArtifactType, LinkType } from "@repo/api/src/types/artifact";
import { GitHubPRState } from "@repo/api/src/types/github-status";
import { beforeEach, describe, expect, it, vi } from "vitest";

type ArtifactRow = {
  id: string;
  organizationId: string;
  type: ArtifactType;
  repositoryFullName: string | null;
  pointer?: { number: number; prState: GitHubPRState };
};

type PullRequestRow = {
  branchArtifactId: string;
  number: number;
  prState: GitHubPRState;
  observed: boolean;
};

type LinkRow = {
  id: string;
  organizationId: string;
  sourceId: string;
  targetId: string;
  linkType: LinkType;
  createdAt: Date;
};

type EndpointWhere = { type?: ArtifactType; organizationId?: string };

type LinkWhere = {
  organizationId?: string;
  OR?: {
    sourceId?: { in: string[] };
    targetId?: { in: string[] };
    source?: EndpointWhere;
    target?: EndpointWhere;
  }[];
};

type ArtifactWhere = {
  id?: { in: string[] };
  organizationId?: string;
  type?: ArtifactType;
};

const mocks = vi.hoisted(() => ({
  artifacts: [] as ArtifactRow[],
  pullRequests: [] as PullRequestRow[],
  links: [] as LinkRow[],
  linkFindMany: vi.fn(),
  artifactFindMany: vi.fn(),
  withDb: Object.assign(vi.fn(), {
    tx: vi.fn(),
    inTransaction: vi.fn(() => false),
  }),
}));

vi.mock("@repo/database", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@repo/database")>()),
  withDb: mocks.withDb,
}));

import {
  branchPullRequestDetailOrderBy,
  branchPullRequestSummarySelect,
} from "@/app/branches/branch-pull-request-summary-select";
import { artifactLinkedBranchService } from "../linked-branch-service";

const ORG_A = "org-a";
const ORG_B = "org-b";
const REPO = "acme/app";
const ISSUE_1 = "issue-1";
const ISSUE_2 = "issue-2";
const ISSUE_3 = "issue-3";
const BRANCH_1 = "branch-1";
const BRANCH_2 = "branch-2";
const BRANCH_3 = "branch-3";
const BRANCH_4 = "branch-4";
const FOREIGN_BRANCH = "foreign-branch";
const DOC = "doc-1";
const LINK_ORDER = JSON.stringify([{ createdAt: "desc" }, { id: "desc" }]);
const TERMINAL_AT = new Date("2026-11-03T00:00:00Z");

function endpointMatches(id: string, where: EndpointWhere | undefined) {
  if (where === undefined) {
    return true;
  }
  const artifact = mocks.artifacts.find((row) => row.id === id);
  return Boolean(
    artifact &&
      (where.type === undefined || artifact.type === where.type) &&
      (where.organizationId === undefined ||
        artifact.organizationId === where.organizationId)
  );
}

function linkMatches(row: LinkRow, where: LinkWhere): boolean {
  if (
    where.organizationId !== undefined &&
    row.organizationId !== where.organizationId
  ) {
    return false;
  }
  return (where.OR ?? [{}]).some(
    (clause) =>
      (clause.sourceId === undefined ||
        clause.sourceId.in.includes(row.sourceId)) &&
      (clause.targetId === undefined ||
        clause.targetId.in.includes(row.targetId)) &&
      endpointMatches(row.sourceId, clause.source) &&
      endpointMatches(row.targetId, clause.target)
  );
}

function artifactMatches(row: ArtifactRow, where: ArtifactWhere): boolean {
  return (
    (where.id === undefined || where.id.in.includes(row.id)) &&
    (where.organizationId === undefined ||
      row.organizationId === where.organizationId) &&
    (where.type === undefined || row.type === where.type)
  );
}

function pullRequestDetail(row: PullRequestRow) {
  return {
    id: `pr-${row.branchArtifactId}-${row.number}`,
    branchArtifactId: row.branchArtifactId,
    repositoryId: null,
    repositoryFullName: REPO,
    repository: null,
    number: row.number,
    title: row.observed ? `PR ${row.number}` : null,
    htmlUrl: null,
    prState: row.prState,
    isDraft: false,
    reviewDecision: null,
    githubCreatedAt: row.observed ? new Date("2026-11-01T00:00:00Z") : null,
    closedAt: row.prState === GitHubPRState.Open ? null : TERMINAL_AT,
    mergedAt: row.prState === GitHubPRState.Merged ? TERMINAL_AT : null,
    lastVerifiedAt: row.observed ? new Date("2026-11-02T00:00:00Z") : null,
    additions: row.observed ? 1 : null,
    deletions: row.observed ? 1 : null,
    changedFiles: row.observed ? 1 : null,
  };
}

function artifact(
  id: string,
  type: ArtifactType = ArtifactType.Branch,
  organizationId = ORG_A
): ArtifactRow {
  return { id, organizationId, type, repositoryFullName: REPO };
}

let linkSequence = 0;
function link(
  sourceId: string,
  targetId: string,
  organizationId = ORG_A,
  linkType: LinkType = LinkType.Produces
): LinkRow {
  linkSequence += 1;
  return {
    id: `link-${linkSequence}`,
    organizationId,
    sourceId,
    targetId,
    linkType,
    createdAt: new Date(Date.UTC(2026, 10, 1, 0, linkSequence)),
  };
}

function pr(
  branchArtifactId: string,
  prState: GitHubPRState,
  number = 7,
  observed = true
): PullRequestRow {
  return { branchArtifactId, number, prState, observed };
}

function branchesFor(organizationId: string, ids: string[]) {
  return artifactLinkedBranchService
    .findLinkedBranches(organizationId, ids)
    .then((entries) =>
      Object.fromEntries(
        entries.map((entry) => [entry.artifactId, entry.branches])
      )
    );
}

describe("artifactLinkedBranchService.findLinkedBranches", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    linkSequence = 0;
    mocks.artifacts = [
      artifact(ISSUE_1, ArtifactType.Document),
      artifact(ISSUE_2, ArtifactType.Document),
      artifact(ISSUE_3, ArtifactType.Document),
      artifact(DOC, ArtifactType.Document),
      artifact(BRANCH_1),
      artifact(BRANCH_2),
      artifact(BRANCH_3),
      artifact(BRANCH_4),
      artifact(FOREIGN_BRANCH, ArtifactType.Branch, ORG_B),
    ];
    mocks.pullRequests = [];
    mocks.links = [];
    mocks.linkFindMany.mockImplementation(
      ({ where, orderBy }: { where: LinkWhere; orderBy: unknown }) => {
        const rows = mocks.links
          .filter((row) => linkMatches(row, where))
          .sort(
            (a, b) =>
              a.createdAt.getTime() - b.createdAt.getTime() ||
              a.id.localeCompare(b.id)
          );
        return Promise.resolve(
          JSON.stringify(orderBy) === LINK_ORDER ? rows.reverse() : rows
        );
      }
    );
    mocks.artifactFindMany.mockImplementation(
      ({ where }: { where: ArtifactWhere }) =>
        Promise.resolve(
          mocks.artifacts
            .filter((row) => artifactMatches(row, where))
            .map((row) => ({
              id: row.id,
              branch: {
                repositoryId: null,
                repositoryFullName: row.repositoryFullName,
                repository: null,
                currentPullRequestDetail: row.pointer ?? null,
              },
              pullRequestDetails: mocks.pullRequests
                .filter((detail) => detail.branchArtifactId === row.id)
                .map(pullRequestDetail),
            }))
        )
    );
    const db = {
      artifactLink: { findMany: mocks.linkFindMany },
      artifact: { findMany: mocks.artifactFindMany },
    };
    mocks.withDb.mockImplementation((cb: (client: typeof db) => unknown) =>
      cb(db)
    );
  });

  it("answers an empty list for an issue with no linked branch", async () => {
    mocks.links = [link(ISSUE_1, DOC, ORG_A, LinkType.Produces)];

    expect(await branchesFor(ORG_A, [ISSUE_1])).toEqual({ [ISSUE_1]: [] });
  });

  it("reads one linked branch from either link direction", async () => {
    mocks.links = [link(ISSUE_1, BRANCH_1), link(BRANCH_2, ISSUE_2)];

    expect(await branchesFor(ORG_A, [ISSUE_1, ISSUE_2])).toEqual({
      [ISSUE_1]: [{ branchArtifactId: BRANCH_1, pullRequest: null }],
      [ISSUE_2]: [{ branchArtifactId: BRANCH_2, pullRequest: null }],
    });
  });

  it("lists several branches newest link first, each once", async () => {
    mocks.links = [
      link(ISSUE_1, BRANCH_2),
      link(ISSUE_1, BRANCH_1),
      link(BRANCH_2, ISSUE_1, ORG_A, LinkType.RelatesTo),
    ];

    const result = await branchesFor(ORG_A, [ISSUE_1]);

    expect(result[ISSUE_1]?.map((branch) => branch.branchArtifactId)).toEqual([
      BRANCH_2,
      BRANCH_1,
    ]);
  });

  it("puts the newest linked branch first and breaks a createdAt tie on link id", async () => {
    const sameInstant = new Date(Date.UTC(2026, 10, 2));
    mocks.links = [
      link(ISSUE_1, BRANCH_1),
      { ...link(ISSUE_1, BRANCH_3), id: "link-tie-a", createdAt: sameInstant },
      { ...link(ISSUE_1, BRANCH_2), id: "link-tie-b", createdAt: sameInstant },
    ];

    const result = await branchesFor(ORG_A, [ISSUE_1]);

    expect(result[ISSUE_1]?.map((branch) => branch.branchArtifactId)).toEqual([
      BRANCH_2,
      BRANCH_3,
      BRANCH_1,
    ]);
  });

  it("serves the pull request and observed prState the Issue page's Branch section selects", async () => {
    mocks.links = [
      link(ISSUE_1, BRANCH_1),
      link(ISSUE_1, BRANCH_2),
      link(ISSUE_1, BRANCH_3),
      link(ISSUE_1, BRANCH_4),
    ];
    mocks.pullRequests = [
      pr(BRANCH_1, GitHubPRState.Open),
      pr(BRANCH_2, GitHubPRState.Merged, 8),
      pr(BRANCH_3, GitHubPRState.Closed, 9),
      pr(BRANCH_4, GitHubPRState.Open, 10, false),
    ];

    expect((await branchesFor(ORG_A, [ISSUE_1]))[ISSUE_1]).toEqual([
      { branchArtifactId: BRANCH_4, pullRequest: { number: 10, state: null } },
      {
        branchArtifactId: BRANCH_3,
        pullRequest: { number: 9, state: GitHubPRState.Closed },
      },
      {
        branchArtifactId: BRANCH_2,
        pullRequest: { number: 8, state: GitHubPRState.Merged },
      },
      {
        branchArtifactId: BRANCH_1,
        pullRequest: { number: 7, state: GitHubPRState.Open },
      },
    ]);
    expect(
      mocks.artifactFindMany.mock.calls[0]?.[0].select.pullRequestDetails
    ).toEqual({
      orderBy: branchPullRequestDetailOrderBy,
      select: branchPullRequestSummarySelect,
    });
  });

  it("falls back to the current pull request when the branch owns none it selects, as the Issue page does", async () => {
    mocks.artifacts = mocks.artifacts.map((row) =>
      row.id === BRANCH_1
        ? { ...row, pointer: { number: 12, prState: GitHubPRState.Merged } }
        : row
    );
    mocks.links = [link(ISSUE_1, BRANCH_1)];

    expect((await branchesFor(ORG_A, [ISSUE_1]))[ISSUE_1]).toEqual([
      {
        branchArtifactId: BRANCH_1,
        pullRequest: { number: 12, state: GitHubPRState.Merged },
      },
    ]);
  });

  it("counts a link between two requested artifacts for both", async () => {
    mocks.links = [link(BRANCH_1, BRANCH_2), link(ISSUE_1, BRANCH_2)];

    expect(await branchesFor(ORG_A, [BRANCH_1, BRANCH_2, ISSUE_1])).toEqual({
      [BRANCH_1]: [{ branchArtifactId: BRANCH_2, pullRequest: null }],
      [BRANCH_2]: [{ branchArtifactId: BRANCH_1, pullRequest: null }],
      [ISSUE_1]: [{ branchArtifactId: BRANCH_2, pullRequest: null }],
    });
  });

  it("excludes another organization's links and branches", async () => {
    mocks.links = [
      link(ISSUE_1, BRANCH_1, ORG_B),
      link(BRANCH_2, ISSUE_1, ORG_B),
      link(ISSUE_1, FOREIGN_BRANCH),
      link(ISSUE_1, BRANCH_3),
    ];

    expect(await branchesFor(ORG_A, [ISSUE_1])).toEqual({
      [ISSUE_1]: [{ branchArtifactId: BRANCH_3, pullRequest: null }],
    });
  });

  it("reads every requested id in one link query and one branch query", async () => {
    mocks.links = [
      link(ISSUE_1, BRANCH_1),
      link(ISSUE_2, BRANCH_1),
      link(BRANCH_2, ISSUE_3),
    ];

    await branchesFor(ORG_A, [ISSUE_1, ISSUE_2, ISSUE_3, ISSUE_1]);

    expect(mocks.linkFindMany).toHaveBeenCalledTimes(1);
    expect(mocks.artifactFindMany).toHaveBeenCalledTimes(1);
    expect(mocks.artifactFindMany.mock.calls[0]?.[0].where.id.in).toEqual([
      BRANCH_1,
      BRANCH_2,
    ]);
  });

  it("issues no branch query when nothing is linked, and no query for an empty request", async () => {
    expect(await branchesFor(ORG_A, [ISSUE_1])).toEqual({ [ISSUE_1]: [] });
    expect(mocks.artifactFindMany).not.toHaveBeenCalled();

    vi.clearAllMocks();
    expect(await branchesFor(ORG_A, [])).toEqual({});
    expect(mocks.linkFindMany).not.toHaveBeenCalled();
  });
});
