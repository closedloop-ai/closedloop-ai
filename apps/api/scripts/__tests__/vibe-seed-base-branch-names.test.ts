import { ArtifactType } from "@repo/api/src/types/artifact";
import type { PrismaClient } from "@repo/database";
import {
  PullRequestCommentProofFixture,
  pullRequestCommentProofIdentity,
} from "@repo/database/scripts/seed/pull-request-comment-proof-identity";
import { describe, expect, it, vi } from "vitest";
import { seedBranchOwners } from "@/app/branches/branch-owner-seed/branch-owner-seed";
import { generateSlug } from "@/lib/slug-generator";
import {
  ACME_COLLABORATOR_BRANCH,
  ACME_FEATURE_BRANCH,
  ACME_REPOSITORY,
  relabelBaseSeedGitHub,
} from "../vibe-seed/core/base-seed-github";
import { containsBannedWording } from "../vibe-seed/core/seed-integrity";
import type { VibeSeedContext } from "../vibe-seed/stage";

vi.mock("@/lib/slug-generator", () => ({
  generateSlug: vi.fn(() => Promise.resolve("SES-100")),
}));

vi.mock("@/app/branches/branch-owner-seed/branch-owner-seed", () => ({
  seedBranchOwners: vi.fn(() => Promise.resolve(1)),
}));

const ORGANIZATION_ID = "org-1";
const HANDLE = "jordanavery";

describe("relabelBaseSeedGitHub branch names", () => {
  it.each([
    ["the base seed", ["seed/feature-branch", "seed/collaborators-branch"]],
    [
      "a database seeded before the rename",
      [`${HANDLE}/saved-project-filters`, `${HANDLE}/project-activity-feed`],
    ],
  ])("renames the branches %s wrote", async (_source, names) => {
    const branches = names.map((branchName) => ({ branchName }));

    await relabelBaseSeedGitHub(context(branches));

    expect(branches.map((branch) => branch.branchName)).toEqual([
      ACME_FEATURE_BRANCH,
      ACME_COLLABORATOR_BRANCH,
    ]);
  });
});

it("AC-3 relabels the base deployment and refreshes its URL on a relabel rerun", async () => {
  const deployment: {
    organizationId: string;
    type: typeof ArtifactType.Deployment;
    name: string;
    slug: string | null;
    externalUrl: string | null;
  } = {
    organizationId: ORGANIZATION_ID,
    type: ArtifactType.Deployment,
    name: "Preview Deployment (seed)",
    slug: "seed-deployment-org-1",
    externalUrl: null,
  };
  const artifact = {
    findMany: () => Promise.resolve([]),
    findFirst: () => Promise.resolve(null),
    updateMany: ({
      where,
      data,
    }: {
      where: {
        organizationId: string;
        type?: ArtifactType;
        name?: string | { in: string[] };
      };
      data: { name?: string; slug?: string | null; externalUrl?: string };
    }) => {
      if (
        where.organizationId === deployment.organizationId &&
        where.type === deployment.type &&
        typeof where.name === "object" &&
        where.name.in.includes(deployment.name)
      ) {
        deployment.name = data.name ?? deployment.name;
        if (data.slug !== undefined) {
          deployment.slug = data.slug;
        }
        deployment.externalUrl = data.externalUrl ?? deployment.externalUrl;
        return Promise.resolve({ count: 1 });
      }
      return Promise.resolve({ count: 0 });
    },
  };
  const empty = new Proxy(
    {},
    { get: (_target, method) => () => Promise.resolve(nothingFor(method)) }
  );
  const prisma = new Proxy(
    {},
    { get: (_target, delegate) => (delegate === "artifact" ? artifact : empty) }
  ) as unknown as PrismaClient;
  const seedContext = {
    prisma,
    organizationId: ORGANIZATION_ID,
  } as unknown as VibeSeedContext;

  await relabelBaseSeedGitHub(seedContext);
  expect(deployment).toEqual({
    organizationId: ORGANIZATION_ID,
    type: ArtifactType.Deployment,
    name: "Preview: feat/saved-project-filters",
    slug: null,
    externalUrl:
      "https://preview.example.com/acme-web/feat/saved-project-filters",
  });

  deployment.externalUrl =
    "https://preview.example.com/seed-repo/seed-feature-branch";
  await relabelBaseSeedGitHub(seedContext);
  expect(deployment.name).toBe("Preview: feat/saved-project-filters");
  expect(deployment.slug).toBeNull();
  expect(deployment.externalUrl).toBe(
    "https://preview.example.com/acme-web/feat/saved-project-filters"
  );
});

it("relabels additive proof identities, attributes their push sessions, and keeps reruns stable", async () => {
  const identities = Object.values(PullRequestCommentProofFixture).map(
    (fixture) => ({
      ...pullRequestCommentProofIdentity(ORGANIZATION_ID, fixture),
      branchName: `seed/pr-comment-proof-${fixture}`,
      pullRequestId: `proof-pr-${fixture}`,
      pullRequestTitle: `Seed pull request: seed/pr-comment-proof-${fixture}`,
      repositoryFullName: "seed-org/seed-repo",
      headRefName: null as string | null,
      sessionName: `Seed PR Comment Proof Session (${fixture})`,
      slug: pullRequestCommentProofIdentity(ORGANIZATION_ID, fixture)
        .sessionSlug,
    })
  );
  const updateArtifact = vi.fn(
    ({
      where,
      data,
    }: {
      where: { id?: string; createdById?: null };
      data: { name?: string; slug?: string | null; createdById?: string };
    }) => {
      const row = identities.find(
        (candidate) => candidate.sessionArtifactId === where.id
      );
      if (row && data.name && data.slug) {
        row.sessionName = data.name;
        row.slug = data.slug;
      }
      return Promise.resolve({ count: 1 });
    }
  );
  const delegates = {
    branchDetail: {
      findFirst: ({
        where,
      }: {
        where: { artifactId?: string; branchName?: string };
      }) => {
        const row = identities.find(
          (candidate) =>
            candidate.branchArtifactId === where.artifactId ||
            candidate.branchName === where.branchName
        );
        return Promise.resolve(
          row
            ? {
                ...row,
                artifactId: row.branchArtifactId,
                firstPushedAt: new Date(),
              }
            : null
        );
      },
      updateMany: ({
        where,
        data,
      }: {
        where: { artifactId?: string };
        data: { branchName?: string };
      }) => {
        const row = identities.find(
          (candidate) => candidate.branchArtifactId === where.artifactId
        );
        if (row && data.branchName) {
          row.branchName = data.branchName;
        }
        return Promise.resolve({ count: row ? 1 : 0 });
      },
    },
    artifact: {
      findMany: () => Promise.resolve([]),
      findFirst: ({ where }: { where: { id: string } }) => {
        const row = identities.find(
          (candidate) => candidate.sessionArtifactId === where.id
        );
        return Promise.resolve(
          row ? { name: row.sessionName, slug: row.slug } : null
        );
      },
      updateMany: updateArtifact,
    },
    artifactLink: {
      findMany: ({ where }: { where: { targetId: string } }) => {
        const row = identities.find(
          (candidate) => candidate.branchArtifactId === where.targetId
        );
        return Promise.resolve(
          row
            ? [
                {
                  id: "link",
                  sourceId: row.sessionArtifactId,
                  source: {
                    createdById: null,
                    session: { computeTarget: { userId: "owner" } },
                  },
                },
              ]
            : []
        );
      },
      updateMany: () => Promise.resolve({ count: 0 }),
    },
    pullRequestDetail: {
      findMany: ({ where }: { where: { branchArtifactId?: string } }) =>
        Promise.resolve(
          identities
            .filter((row) => row.branchArtifactId === where.branchArtifactId)
            .map((row) => ({
              id: row.pullRequestId,
              title: row.pullRequestTitle,
            }))
        ),
      updateMany: ({
        where,
        data,
      }: {
        where: { id?: string };
        data: {
          title: string;
          repositoryFullName: string;
          headRefName: string;
        };
      }) => {
        const row = identities.find(
          (candidate) => candidate.pullRequestId === where.id
        );
        if (row) {
          row.pullRequestTitle = data.title;
          row.repositoryFullName = data.repositoryFullName;
          row.headRefName = data.headRefName;
        }
        return Promise.resolve({ count: row ? 1 : 0 });
      },
    },
  };
  const empty = new Proxy(
    {},
    { get: (_target, method) => () => Promise.resolve(nothingFor(method)) }
  );
  const prisma = new Proxy(
    {},
    {
      get: (_target, delegate) =>
        Object.hasOwn(delegates, delegate)
          ? Reflect.get(delegates, delegate)
          : empty,
    }
  ) as unknown as PrismaClient;
  const seedContext = {
    prisma,
    organizationId: ORGANIZATION_ID,
    now: new Date(),
  } as unknown as VibeSeedContext;
  await relabelBaseSeedGitHub(seedContext);
  expect(identities.map((row) => row.branchName)).toEqual([
    "pr-comment-proof-complete",
    "pr-comment-proof-missing-lane",
  ]);
  expect(identities.map((row) => row.sessionName)).toEqual([
    "PR Comment Proof Session (complete)",
    "PR Comment Proof Session (missing-lane)",
  ]);
  expect(identities.some((row) => containsBannedWording(row.slug))).toBe(false);
  expect(
    updateArtifact.mock.calls.filter(([input]) => input.data.createdById)
  ).toEqual(
    identities.map((row) => [
      {
        where: { id: row.sessionArtifactId, createdById: null },
        data: { createdById: "owner" },
      },
    ])
  );
  expect(identities.map((row) => row.pullRequestTitle)).toEqual([
    "pull request: pr-comment-proof-complete",
    "pull request: pr-comment-proof-missing-lane",
  ]);
  expect(identities.map((row) => row.repositoryFullName)).toEqual([
    ACME_REPOSITORY,
    ACME_REPOSITORY,
  ]);
  expect(identities.map((row) => row.headRefName)).toEqual(
    identities.map((row) => row.branchName)
  );
  expect(vi.mocked(generateSlug)).toHaveBeenCalledTimes(2);
  const ownerSeeds = vi
    .mocked(seedBranchOwners)
    .mock.calls.filter(([, , ids]) =>
      identities.some((row) => ids.includes(row.branchArtifactId))
    );
  expect(ownerSeeds.every(([db]) => db === prisma)).toBe(true);
  expect(
    ownerSeeds.map(([, organizationId, ids]) => [organizationId, ids])
  ).toEqual(identities.map((row) => [ORGANIZATION_ID, [row.branchArtifactId]]));
  await relabelBaseSeedGitHub(seedContext);
  expect(vi.mocked(generateSlug)).toHaveBeenCalledTimes(2);
});

function context(branches: { branchName: string }[]): VibeSeedContext {
  const branchDetail = {
    updateMany: ({
      where,
      data,
    }: {
      where: { organizationId: string; branchName?: unknown };
      data: { branchName?: string };
    }) => {
      let count = 0;
      for (const branch of branches) {
        if (
          where.organizationId === ORGANIZATION_ID &&
          where.branchName === branch.branchName &&
          data.branchName !== undefined
        ) {
          branch.branchName = data.branchName;
          count += 1;
        }
      }
      return Promise.resolve({ count });
    },
    findFirst: () => Promise.resolve(null),
  };
  const empty = new Proxy(
    {},
    {
      get: (_target, method) => () => Promise.resolve(nothingFor(method)),
    }
  );
  const prisma = new Proxy(
    {},
    {
      get: (_target, delegate) =>
        delegate === "branchDetail" ? branchDetail : empty,
    }
  ) as unknown as PrismaClient;
  return {
    prisma,
    organizationId: ORGANIZATION_ID,
  } as unknown as VibeSeedContext;
}

function nothingFor(method: string | symbol): unknown {
  if (method === "findMany") {
    return [];
  }
  if (method === "findFirst" || method === "findUnique") {
    return null;
  }
  return { count: 0 };
}
