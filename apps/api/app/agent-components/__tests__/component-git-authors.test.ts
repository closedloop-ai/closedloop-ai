import {
  BranchIdentityAvailability,
  type BranchPersonCandidate,
  BranchPersonProvider,
} from "@repo/api/src/types/branch-identity";
import { GitHubActorType } from "@repo/api/src/types/github-actor";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  readBranchContributorEvidence: vi.fn(),
  readVerifiedGitHubUserIds: vi.fn(),
}));

vi.mock("@repo/database", () => ({
  SourceOccurrenceType: { repository: "repository", local: "local" },
}));

vi.mock(
  "@/app/branches/branch-read-service/collaborator-source-evidence",
  () => ({ readBranchContributorEvidence: mocks.readBranchContributorEvidence })
);

vi.mock("@/app/branches/branch-read-service/verified-github-identity", () => ({
  readVerifiedGitHubUserIds: mocks.readVerifiedGitHubUserIds,
}));

import { GITHUB_SHADOW_CLERK_PREFIX } from "@/app/comments/github-shadow-identity";
import { resolveGitAuthorsByDefinitionHash } from "../component-git-authors";

const ORG = "org-1";
const OTHER_ORG = "org-2";
const SHA_A = "a".repeat(40);
const SHA_B = "b".repeat(40);
const RECORDED_AT = new Date("2026-02-01T00:00:00Z");

type Occurrence = {
  organizationId: string;
  definitionHash: string;
  repoFullName: string;
  repoCommit: string;
  createdAt: Date;
};
type CommitRow = {
  organizationId: string;
  repositoryFullName: string;
  sha: string;
  branchArtifactId: string;
  createdAt?: Date;
};
type BranchRow = { id: string; organizationId: string; createdAt: Date };
type PullRequestRow = {
  organizationId: string;
  repositoryFullName: string | null;
  mergeCommitSha: string | null;
  branchArtifactId: string;
};
type PushRow = {
  organizationId: string;
  branchArtifactId: string;
  repositoryFullName: string;
  afterSha: string;
  providerUserId: string;
};
type UserRow = {
  id: string;
  organizationId: string;
  clerkId: string;
  email: string;
  firstName: string | null;
  lastName: string | null;
};

function makeDb(data: {
  occurrences?: Occurrence[];
  commits?: CommitRow[];
  pullRequests?: PullRequestRow[];
  pushes?: PushRow[];
  users?: UserRow[];
  branches?: BranchRow[];
}) {
  const sourceOccurrence = {
    findMany: vi.fn(
      (args: {
        where: {
          organizationId: string;
          definitionVersion: {
            organizationId: string;
            definitionHash: { in: string[] };
          };
        };
      }) =>
        Promise.resolve(
          (data.occurrences ?? [])
            .filter(
              (row) =>
                row.organizationId === args.where.organizationId &&
                row.organizationId ===
                  args.where.definitionVersion.organizationId &&
                args.where.definitionVersion.definitionHash.in.includes(
                  row.definitionHash
                )
            )
            .map((row) => ({
              repoFullName: row.repoFullName,
              repoCommit: row.repoCommit,
              createdAt: row.createdAt,
              definitionVersion: { definitionHash: row.definitionHash },
            }))
        )
    ),
  };
  const commitDetail = {
    findMany: vi.fn(
      (args: {
        where: {
          organizationId: string;
          OR: { repositoryFullName: string; sha: string }[];
        };
      }) =>
        Promise.resolve(
          (data.commits ?? [])
            .filter(
              (row) =>
                row.organizationId === args.where.organizationId &&
                args.where.OR.some(
                  (key) =>
                    key.repositoryFullName === row.repositoryFullName &&
                    key.sha === row.sha
                )
            )
            .map((row) => ({ ...row, createdAt: row.createdAt ?? RECORDED_AT }))
        )
    ),
  };
  const pullRequestDetail = {
    findMany: vi.fn(
      (args: {
        where: { organizationId: string; mergeCommitSha: { in: string[] } };
      }) =>
        Promise.resolve(
          (data.pullRequests ?? []).filter(
            (row) =>
              row.organizationId === args.where.organizationId &&
              row.mergeCommitSha !== null &&
              args.where.mergeCommitSha.in.includes(row.mergeCommitSha)
          )
        )
    ),
  };
  const branchPushContribution = {
    findMany: vi.fn(
      (args: {
        where: {
          organizationId: string;
          branchArtifactId: { in: string[] };
          afterSha: { in: string[] };
        };
      }) =>
        Promise.resolve(
          (data.pushes ?? []).filter(
            (row) =>
              row.organizationId === args.where.organizationId &&
              args.where.branchArtifactId.in.includes(row.branchArtifactId) &&
              args.where.afterSha.in.includes(row.afterSha)
          )
        )
    ),
  };
  const user = {
    findMany: vi.fn(
      (args: { where: { organizationId: string; id: { in: string[] } } }) =>
        Promise.resolve(
          (data.users ?? []).filter(
            (row) =>
              row.organizationId === args.where.organizationId &&
              args.where.id.in.includes(row.id)
          )
        )
    ),
  };
  const artifact = {
    findMany: vi.fn(
      (args: { where: { organizationId: string; id: { in: string[] } } }) =>
        Promise.resolve(
          (data.branches ?? []).filter(
            (row) =>
              row.organizationId === args.where.organizationId &&
              args.where.id.in.includes(row.id)
          )
        )
    ),
  };
  return {
    db: {
      artifact,
      sourceOccurrence,
      commitDetail,
      pullRequestDetail,
      branchPushContribution,
      user,
    } as unknown as Parameters<typeof resolveGitAuthorsByDefinitionHash>[0],
    sourceOccurrence,
  };
}

function githubCandidate(
  providerUserId: string,
  login: string,
  shadowUserId?: string
): BranchPersonCandidate {
  return {
    actorType: GitHubActorType.User,
    person: {
      provider: BranchPersonProvider.GitHub,
      id: providerUserId,
      login,
      ...(shadowUserId ? { userId: shadowUserId } : {}),
      actorType: GitHubActorType.User,
    },
  };
}

function evidence(
  entries: Record<
    string,
    {
      authors?: BranchPersonCandidate[];
      pushes?: BranchPersonCandidate[];
      authorAvailability?: BranchIdentityAvailability;
    }
  >
) {
  mocks.readBranchContributorEvidence.mockImplementation(
    (_db: unknown, organizationId: string, branchIds: readonly string[]) =>
      Promise.resolve(
        new Map(
          organizationId === ORG
            ? branchIds
                .filter((id) => entries[id])
                .map((id) => [
                  id,
                  {
                    authors: entries[id]?.authors ?? [],
                    pushes: entries[id]?.pushes ?? [],
                    authorAvailability:
                      entries[id]?.authorAvailability ??
                      BranchIdentityAvailability.Complete,
                    pushAvailability: BranchIdentityAvailability.Complete,
                  },
                ])
            : []
        )
      )
  );
}

const ADA: UserRow = {
  id: "user-ada",
  organizationId: ORG,
  clerkId: "user_clerk_ada",
  email: "ada@example.test",
  firstName: "Ada",
  lastName: "Lovelace",
};

function occurrence(
  definitionHash: string,
  repoCommit: string,
  createdAt: string,
  repoFullName = "Org/Agents"
): Occurrence {
  return {
    organizationId: ORG,
    definitionHash,
    repoFullName,
    repoCommit,
    createdAt: new Date(createdAt),
  };
}

describe("resolveGitAuthorsByDefinitionHash", () => {
  beforeEach(() => {
    mocks.readVerifiedGitHubUserIds.mockResolvedValue(new Map());
    evidence({});
  });

  it("resolves a PR author to the org user their verified provider id links", async () => {
    const { db } = makeDb({
      occurrences: [occurrence("h-1", SHA_A, "2026-02-01T00:00:00Z")],
      commits: [
        {
          organizationId: ORG,
          repositoryFullName: "org/agents",
          sha: SHA_A,
          branchArtifactId: "branch-1",
        },
      ],
      users: [ADA],
    });
    evidence({ "branch-1": { authors: [githubCandidate("101", "ada-gh")] } });
    mocks.readVerifiedGitHubUserIds.mockResolvedValue(
      new Map([["101", ADA.id]])
    );

    const byHash = await resolveGitAuthorsByDefinitionHash(db, ORG, ["h-1"]);

    expect(byHash.get("h-1")).toEqual([
      {
        key: `${BranchPersonProvider.ClosedLoop}:${ADA.id}`,
        name: "Ada Lovelace",
        evidenceAt: new Date("2026-02-01T00:00:00Z"),
      },
    ]);
    expect(mocks.readVerifiedGitHubUserIds).toHaveBeenCalledWith(db, ORG, [
      "101",
    ]);
  });

  it("keeps an unverified provider id as the external identity, even with a shadow user", async () => {
    const { db } = makeDb({
      occurrences: [occurrence("h-1", SHA_A, "2026-02-01T00:00:00Z")],
      commits: [
        {
          organizationId: ORG,
          repositoryFullName: "org/agents",
          sha: SHA_A,
          branchArtifactId: "branch-1",
        },
      ],
      users: [
        {
          ...ADA,
          id: "shadow-1",
          clerkId: `${GITHUB_SHADOW_CLERK_PREFIX}202`,
          firstName: "Shadow",
        },
      ],
    });
    evidence({
      "branch-1": {
        authors: [githubCandidate("202", "outside-dev", "shadow-1")],
      },
    });

    const byHash = await resolveGitAuthorsByDefinitionHash(db, ORG, ["h-1"]);

    expect(byHash.get("h-1")).toEqual([
      {
        key: `${BranchPersonProvider.GitHub}:202`,
        name: "outside-dev",
        evidenceAt: new Date("2026-02-01T00:00:00Z"),
      },
    ]);
  });

  it("reads Branch evidence including deleted Branches, so a merged and deleted Branch keeps its authors", async () => {
    const { db } = makeDb({
      occurrences: [occurrence("hash-1", SHA_A, "2026-11-01T00:00:00Z")],
      commits: [
        {
          organizationId: ORG,
          repositoryFullName: "org/agents",
          sha: SHA_A,
          branchArtifactId: "branch-1",
        },
      ],
    });
    evidence({ "branch-1": { authors: [githubCandidate("77", "octo")] } });

    await resolveGitAuthorsByDefinitionHash(db, ORG, ["hash-1"]);

    expect(mocks.readBranchContributorEvidence).toHaveBeenCalledWith(
      db,
      ORG,
      ["branch-1"],
      { includeDeleted: true }
    );
  });

  it("has no git author when no stored PR or push covers the commit", async () => {
    const { db } = makeDb({
      occurrences: [occurrence("h-1", SHA_A, "2026-02-01T00:00:00Z")],
      commits: [],
      pullRequests: [
        {
          organizationId: ORG,
          repositoryFullName: "org/other-repo",
          mergeCommitSha: SHA_A,
          branchArtifactId: "branch-other-repo",
        },
      ],
    });
    evidence({
      "branch-other-repo": { authors: [githubCandidate("101", "ada-gh")] },
    });

    const byHash = await resolveGitAuthorsByDefinitionHash(db, ORG, ["h-1"]);

    expect(byHash.has("h-1")).toBe(false);
  });

  it("attributes a squash commit through the PR whose merge commit it is", async () => {
    const { db } = makeDb({
      occurrences: [occurrence("h-1", SHA_A, "2026-02-01T00:00:00Z")],
      pullRequests: [
        {
          organizationId: ORG,
          repositoryFullName: "ORG/agents",
          mergeCommitSha: SHA_A,
          branchArtifactId: "branch-feature",
        },
      ],
      branches: [
        { id: "branch-feature", organizationId: ORG, createdAt: RECORDED_AT },
      ],
    });
    evidence({
      "branch-feature": {
        authors: [githubCandidate("101", "ada-gh")],
        pushes: [githubCandidate("303", "pusher")],
      },
    });

    const byHash = await resolveGitAuthorsByDefinitionHash(db, ORG, ["h-1"]);

    expect(byHash.get("h-1")?.map((author) => author.name)).toEqual(["ada-gh"]);
  });

  it("falls back to the pusher whose recorded push landed exactly the commit, only when no PR names an author", async () => {
    const { db } = makeDb({
      occurrences: [occurrence("h-1", SHA_A, "2026-02-01T00:00:00Z")],
      commits: [
        {
          organizationId: ORG,
          repositoryFullName: "org/agents",
          sha: SHA_A,
          branchArtifactId: "branch-1",
        },
      ],
      pushes: [
        {
          organizationId: ORG,
          branchArtifactId: "branch-1",
          repositoryFullName: "Org/Agents",
          afterSha: SHA_A,
          providerUserId: "303",
        },
        {
          organizationId: ORG,
          branchArtifactId: "branch-1",
          repositoryFullName: "org/agents",
          afterSha: SHA_B,
          providerUserId: "404",
        },
      ],
    });
    evidence({
      "branch-1": {
        pushes: [
          githubCandidate("303", "pusher"),
          githubCandidate("404", "other-pusher"),
        ],
      },
    });

    const byHash = await resolveGitAuthorsByDefinitionHash(db, ORG, ["h-1"]);

    expect(byHash.get("h-1")?.map((author) => author.name)).toEqual(["pusher"]);
  });

  it("names no pusher when the PR author source is incomplete", async () => {
    const { db } = makeDb({
      occurrences: [occurrence("h-1", SHA_A, "2026-02-01T00:00:00Z")],
      commits: [
        {
          organizationId: ORG,
          repositoryFullName: "org/agents",
          sha: SHA_A,
          branchArtifactId: "branch-1",
        },
      ],
      pushes: [
        {
          organizationId: ORG,
          branchArtifactId: "branch-1",
          repositoryFullName: "org/agents",
          afterSha: SHA_A,
          providerUserId: "303",
        },
      ],
    });
    evidence({
      "branch-1": {
        pushes: [githubCandidate("303", "pusher")],
        authorAvailability: BranchIdentityAvailability.Incomplete,
      },
    });

    const byHash = await resolveGitAuthorsByDefinitionHash(db, ORG, ["h-1"]);

    expect(byHash.has("h-1")).toBe(false);
  });

  it("keeps a profile linked to an org user external once that user's verified link is gone", async () => {
    const { db } = makeDb({
      occurrences: [occurrence("h-1", SHA_A, "2026-02-01T00:00:00Z")],
      commits: [
        {
          organizationId: ORG,
          repositoryFullName: "org/agents",
          sha: SHA_A,
          branchArtifactId: "branch-1",
        },
      ],
      users: [ADA],
    });
    evidence({
      "branch-1": { authors: [githubCandidate("101", "ada-gh", ADA.id)] },
    });

    const byHash = await resolveGitAuthorsByDefinitionHash(db, ORG, ["h-1"]);

    expect(byHash.get("h-1")?.map((author) => author.key)).toEqual([
      `${BranchPersonProvider.GitHub}:101`,
    ]);
  });

  it("reads only the caller's organization", async () => {
    const { db, sourceOccurrence } = makeDb({
      occurrences: [
        {
          ...occurrence("h-1", SHA_A, "2026-02-01T00:00:00Z"),
          organizationId: OTHER_ORG,
        },
      ],
      commits: [
        {
          organizationId: OTHER_ORG,
          repositoryFullName: "org/agents",
          sha: SHA_A,
          branchArtifactId: "branch-1",
        },
      ],
    });
    evidence({ "branch-1": { authors: [githubCandidate("101", "ada-gh")] } });

    const byHash = await resolveGitAuthorsByDefinitionHash(db, ORG, ["h-1"]);

    expect(byHash.size).toBe(0);
    expect(sourceOccurrence.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          organizationId: ORG,
          occurrenceType: "repository",
        }),
      })
    );
  });

  it("unions authors across a version's commits, each at the server time its commit was stored", async () => {
    const { db } = makeDb({
      occurrences: [
        occurrence("h-1", SHA_A, "2026-02-01T00:00:00Z"),
        occurrence("h-1", SHA_B, "2026-02-03T00:00:00Z"),
      ],
      commits: [
        {
          organizationId: ORG,
          repositoryFullName: "org/agents",
          sha: SHA_A,
          branchArtifactId: "branch-a",
          createdAt: new Date("2026-02-01T00:00:00Z"),
        },
        {
          organizationId: ORG,
          repositoryFullName: "org/agents",
          sha: SHA_B,
          branchArtifactId: "branch-b",
          createdAt: new Date("2026-02-03T00:00:00Z"),
        },
      ],
    });
    evidence({
      "branch-a": { authors: [githubCandidate("101", "first")] },
      "branch-b": {
        authors: [
          githubCandidate("202", "second"),
          githubCandidate("101", "first"),
        ],
      },
    });

    const byHash = await resolveGitAuthorsByDefinitionHash(db, ORG, ["h-1"]);

    expect(byHash.get("h-1")).toEqual([
      {
        key: `${BranchPersonProvider.GitHub}:101`,
        name: "first",
        evidenceAt: new Date("2026-02-01T00:00:00Z"),
      },
      {
        key: `${BranchPersonProvider.GitHub}:202`,
        name: "second",
        evidenceAt: new Date("2026-02-03T00:00:00Z"),
      },
    ]);
  });

  it("dates a git author by the server's record of the commit, never by the occurrence's client capture time", async () => {
    const { db } = makeDb({
      occurrences: [occurrence("h-1", SHA_A, "2020-01-01T00:00:00Z")],
      commits: [
        {
          organizationId: ORG,
          repositoryFullName: "org/agents",
          sha: SHA_A,
          branchArtifactId: "branch-1",
          createdAt: new Date("2026-03-05T00:00:00Z"),
        },
      ],
    });
    evidence({ "branch-1": { authors: [githubCandidate("101", "late")] } });

    const byHash = await resolveGitAuthorsByDefinitionHash(db, ORG, ["h-1"]);

    expect(byHash.get("h-1")?.map((author) => author.evidenceAt)).toEqual([
      new Date("2026-03-05T00:00:00Z"),
    ]);
  });

  it("takes the merging PR's authors, not the PR authors of the integration Branch the squash commit landed on", async () => {
    const { db } = makeDb({
      occurrences: [occurrence("h-1", SHA_A, "2026-02-01T00:00:00Z")],
      commits: [
        {
          organizationId: ORG,
          repositoryFullName: "org/agents",
          sha: SHA_A,
          branchArtifactId: "branch-develop",
          createdAt: new Date("2026-02-02T00:00:00Z"),
        },
      ],
      pullRequests: [
        {
          organizationId: ORG,
          repositoryFullName: "org/agents",
          mergeCommitSha: SHA_A,
          branchArtifactId: "branch-feature",
        },
      ],
      branches: [
        {
          id: "branch-feature",
          organizationId: ORG,
          createdAt: new Date("2026-01-20T00:00:00Z"),
        },
      ],
    });
    evidence({
      "branch-develop": { authors: [githubCandidate("909", "release-owner")] },
      "branch-feature": { authors: [githubCandidate("101", "ada-gh")] },
    });

    const byHash = await resolveGitAuthorsByDefinitionHash(db, ORG, ["h-1"]);

    expect(byHash.get("h-1")).toEqual([
      {
        key: `${BranchPersonProvider.GitHub}:101`,
        name: "ada-gh",
        evidenceAt: new Date("2026-01-20T00:00:00Z"),
      },
    ]);
  });
});
