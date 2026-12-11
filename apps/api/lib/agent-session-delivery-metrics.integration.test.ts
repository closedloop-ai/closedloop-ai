import { BranchStatus } from "@repo/api/src/types/branch";
import { GitHubPRState } from "@repo/api/src/types/github";
import {
  ArtifactRefMethod,
  SessionArtifactLinkKind,
  SessionPrRelationType,
} from "@repo/api/src/types/session-artifact-link";
import { ArtifactType, Prisma, withDb } from "@repo/database";
import { keys } from "@repo/database/keys";
import type { LimitFunction } from "p-limit";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  autoRollbackTransaction,
  createCommittedTestOrganizationTracker,
  createTestOrganization,
  createTestUser,
  linkValidSessionToBranch,
} from "@/__tests__/utils/db-helpers";
import { relinkPullRequestBranchInTransaction } from "@/app/branches/pull-request-branch-relink";
import { collectMergedPrsForScope } from "./agent-session-delivery-metrics";
import { hasMatchingSessionPrLinks } from "./session-pr-links";
import type { SessionPopulation } from "./session-pr-links-sql";

const linkReadSeam = vi.hoisted(() => ({
  beforeLinkRead: null as (() => Promise<void>) | null,
  calls: 0,
}));

vi.mock("./session-pr-links-chunking", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("./session-pr-links-chunking")>();
  return {
    ...actual,
    readInIdChunks: async <Row>(
      ids: readonly string[],
      read: (chunk: string[]) => Promise<Row[]>,
      limiter?: LimitFunction
    ): Promise<Row[]> => {
      if (linkReadSeam.beforeLinkRead) {
        linkReadSeam.calls += 1;
        if (linkReadSeam.calls === 2) {
          await linkReadSeam.beforeLinkRead();
        }
      }
      return await actual.readInIdChunks(ids, read, limiter);
    },
  };
});

const hasDatabase = Boolean(keys().DATABASE_URL);
const describeIfDb = hasDatabase ? describe : describe.skip;
const committed = createCommittedTestOrganizationTracker();

afterEach(async () => {
  linkReadSeam.beforeLinkRead = null;
  linkReadSeam.calls = 0;
  await committed.cleanup();
});

const MERGED_AT = new Date("2026-07-15T12:00:00.000Z");

type SeedBranchInput = {
  organizationId: string;
  userId: string;
  label: string;
  prState?: GitHubPRState;
  mergedAt?: Date | null;
  additions?: number;
  deletions?: number;
  lastVerifiedAt?: Date | null;
  linkKind?: SessionArtifactLinkKind;
  linkMethod?: ArtifactRefMethod;
  pointBranchAtPr?: boolean;
  linkMetadata?: Prisma.InputJsonObject;
};

describeIfDb("collectMergedPrsForScope (ISS-6028, real Postgres)", () => {
  it("returns exactly the merged PRs the session-linked delivery arms reach", async () => {
    const organizationId = await committed.create();
    const owner = await createTestUser(organizationId);
    const other = await createTestUser(organizationId);
    const foreignOrganizationId = await committed.create();
    const foreignOwner = await createTestUser(foreignOrganizationId);

    await seedBranchWithLinkedSession({
      organizationId,
      userId: owner.id,
      label: "merged",
      additions: 600,
      deletions: 400,
    });
    await seedBranchWithLinkedSession({
      organizationId,
      userId: owner.id,
      label: "branch-link",
      linkKind: SessionArtifactLinkKind.SessionBranch,
      additions: 300,
      deletions: 200,
    });
    await seedBranchWithLinkedSession({
      organizationId,
      userId: other.id,
      label: "other-user",
    });
    await seedBranchWithLinkedSession({
      organizationId: foreignOrganizationId,
      userId: foreignOwner.id,
      label: "foreign-org",
    });
    await seedBranchWithLinkedSession({
      organizationId,
      userId: owner.id,
      label: "open",
      prState: GitHubPRState.Open,
      mergedAt: null,
    });
    await seedBranchWithLinkedSession({
      organizationId,
      userId: owner.id,
      label: "branch-link-prose",
      linkKind: SessionArtifactLinkKind.SessionBranch,
      linkMethod: ArtifactRefMethod.BranchMentionInProse,
      additions: 700,
      deletions: 700,
    });
    await seedBranchWithLinkedSession({
      organizationId,
      userId: owner.id,
      label: "unverified",
      lastVerifiedAt: null,
    });

    const { prs } = await collectMergedPrsForScope(
      organizationId,
      scopeFor(organizationId, owner.id)
    );

    expect(prs.map((pr) => pr.additions).sort(ascending)).toEqual([300, 600]);
    expect(prs.map((pr) => pr.deletions).sort(ascending)).toEqual([200, 400]);
    expect(prs.every((pr) => pr.mergedAt === MERGED_AT.getTime())).toBe(true);
  });

  it("admits a scope whose ONLY evidence is a non-prose session→branch link", async () => {
    const organizationId = await committed.create();
    const branchOnly = await createTestUser(organizationId);
    const proseOnly = await createTestUser(organizationId);

    await seedBranchWithLinkedSession({
      organizationId,
      userId: branchOnly.id,
      label: "branch-only",
      linkKind: SessionArtifactLinkKind.SessionBranch,
      additions: 300,
      deletions: 200,
    });
    await seedBranchWithLinkedSession({
      organizationId,
      userId: proseOnly.id,
      label: "prose-only",
      linkKind: SessionArtifactLinkKind.SessionBranch,
      linkMethod: ArtifactRefMethod.PrMentionInProse,
    });

    const branchOnlyScope = scopeFor(organizationId, branchOnly.id);
    expect(
      await hasMatchingSessionPrLinks(organizationId, branchOnlyScope)
    ).toBe(true);
    expect(
      await hasMatchingSessionPrLinks(
        organizationId,
        scopeFor(organizationId, proseOnly.id)
      )
    ).toBe(false);

    const { prs } = await collectMergedPrsForScope(
      organizationId,
      branchOnlyScope
    );
    expect(prs.map((pr) => pr.additions)).toEqual([300]);
    const prose = await collectMergedPrsForScope(
      organizationId,
      scopeFor(organizationId, proseOnly.id)
    );
    expect(prose.prs).toEqual([]);
  });

  it("probes only the caller's org's links, whatever the population admits", async () => {
    await autoRollbackTransaction(async () => {
      const organizationId = await createTestOrganization();
      const owner = await createTestUser(organizationId);
      const foreignOrganizationId = await createTestOrganization();
      const foreignOwner = await createTestUser(foreignOrganizationId);
      await seedBranchWithLinkedSession({
        organizationId: foreignOrganizationId,
        userId: foreignOwner.id,
        label: "foreign-org",
      });

      const bothOrgs = scopeForUsers([owner.id, foreignOwner.id]);
      expect(await hasMatchingSessionPrLinks(organizationId, bothOrgs)).toBe(
        false
      );
      expect(
        await hasMatchingSessionPrLinks(foreignOrganizationId, bothOrgs)
      ).toBe(true);
    });
  });

  it("counts a PR reached from two sessions once, and two same-numbered repo-less PRs twice", async () => {
    const organizationId = await committed.create();
    const owner = await createTestUser(organizationId);

    const shared = await seedBranchWithLinkedSession({
      organizationId,
      userId: owner.id,
      label: "shared",
    });
    await linkValidSessionToBranch({
      organizationId,
      userId: owner.id,
      label: "shared-second",
      branchArtifactId: shared,
      linkKind: SessionArtifactLinkKind.SessionPr,
    });
    await seedBranchWithLinkedSession({
      organizationId,
      userId: owner.id,
      label: "repoless-a",
      repoLess: true,
    });
    await seedBranchWithLinkedSession({
      organizationId,
      userId: owner.id,
      label: "repoless-b",
      repoLess: true,
    });

    const { prs } = await collectMergedPrsForScope(
      organizationId,
      scopeFor(organizationId, owner.id)
    );

    expect(prs).toHaveLength(3);
  });

  it("admits only canonical identities on a reused Branch", async () => {
    const organizationId = await committed.create();
    const owner = await createTestUser(organizationId);

    await seedReusedBranch({
      organizationId,
      userId: owner.id,
      label: "only-two",
      declaredNumbers: [2],
    });
    const { prs: onlyTwo } = await collectMergedPrsForScope(
      organizationId,
      scopeFor(organizationId, owner.id)
    );
    expect(onlyTwo.map((pr) => pr.additions)).toEqual([200]);

    await seedReusedBranch({
      organizationId,
      userId: owner.id,
      label: "both",
      declaredNumbers: [1, 2],
    });
    const { prs: both } = await collectMergedPrsForScope(
      organizationId,
      scopeFor(organizationId, owner.id)
    );
    expect(
      both.map((pr) => pr.additions).sort((a, b) => (a ?? 0) - (b ?? 0))
    ).toEqual([100, 200, 200]);
    expect(both.some((pr) => pr.additions === 300)).toBe(false);
  });

  it("admits legacy unique Branches and excludes legacy ambiguous Branches", async () => {
    const organizationId = await committed.create();
    const owner = await createTestUser(organizationId);
    await seedBranchWithLinkedSession({
      organizationId,
      userId: owner.id,
      label: "legacy-unique",
    });
    await seedReusedBranch({
      organizationId,
      userId: owner.id,
      label: "legacy-ambiguous",
      declaredNumbers: null,
      prNumbers: [1, 2],
    });

    const { prs } = await collectMergedPrsForScope(
      organizationId,
      scopeFor(organizationId, owner.id)
    );

    expect(prs).toHaveLength(1);
    expect(prs[0]?.additions).toBe(100);
  });

  it("reads one snapshot, so a PR relinked between its hydrate and its link read still counts", async () => {
    const organizationId = await committed.create();
    const owner = await createTestUser(organizationId);
    const label = "relinked";
    const repositoryFullName = `acme/${label}`;
    const sourceBranchId = await seedBranchWithLinkedSession({
      organizationId,
      userId: owner.id,
      label,
      additions: 600,
      deletions: 400,
      linkMetadata: {
        linkKind: SessionArtifactLinkKind.SessionPr,
        repositoryFullName,
        prNumber: 1,
        relationTypes: [SessionPrRelationType.Created],
      },
    });
    const targetBranchId = await seedBranch(organizationId, `${label}-target`);
    const pullRequest = await withDb((db) =>
      db.pullRequestDetail.findFirstOrThrow({
        where: { organizationId, branchArtifactId: sourceBranchId },
        select: { id: true },
      })
    );
    const scope = scopeFor(organizationId, owner.id);
    const before = await collectMergedPrsForScope(organizationId, scope);

    let release: (() => void) | undefined;
    const seamReached = new Promise<void>((resolve) => {
      release = resolve;
    });
    const relinked = seamReached.then(() =>
      withDb.tx((tx) =>
        relinkPullRequestBranchInTransaction(tx, {
          organizationId,
          pullRequestDetailId: pullRequest.id,
          branchArtifactId: targetBranchId,
          repositoryFullName,
          pullRequestNumber: 1,
        })
      )
    );
    linkReadSeam.beforeLinkRead = async () => {
      release?.();
      await relinked;
    };
    const torn = await collectMergedPrsForScope(organizationId, scope);
    linkReadSeam.beforeLinkRead = null;
    expect(linkReadSeam.calls).toBe(2);
    expect(await relinked).toBe(true);
    const after = await collectMergedPrsForScope(organizationId, scope);

    expect(before.prs.map((pr) => pr.additions)).toEqual([600]);
    expect(after.prs.map((pr) => pr.additions)).toEqual([600]);
    expect(torn.prs.map((pr) => pr.additions)).toEqual([600]);
  });
});

function ascending(a: number | null, b: number | null): number {
  return (a ?? 0) - (b ?? 0);
}

function scopeFor(organizationId: string, userId: string): SessionPopulation {
  const idSql = Prisma.sql`
    SELECT sd.artifact_id AS id
    FROM session_detail sd
    JOIN artifacts a ON a.id = sd.artifact_id
    WHERE a.organization_id = ${organizationId}::uuid
      AND a.created_by_id = ${userId}::uuid
  `;
  return {
    containsSql: (sessionId) => Prisma.sql`${sessionId} IN (${idSql})`,
  };
}

function scopeForUsers(userIds: string[]): SessionPopulation {
  const idSql = Prisma.sql`
    SELECT sd.artifact_id AS id
    FROM session_detail sd
    JOIN artifacts a ON a.id = sd.artifact_id
    WHERE a.created_by_id = ANY(${userIds}::uuid[])
  `;
  return {
    containsSql: (sessionId) => Prisma.sql`${sessionId} IN (${idSql})`,
  };
}

async function seedBranchWithLinkedSession(
  input: SeedBranchInput & { repoLess?: boolean }
): Promise<string> {
  const { organizationId, label } = input;
  const repositoryFullName = input.repoLess ? null : `acme/${label}`;
  const branchArtifactId = await seedBranch(organizationId, label);
  await withDb(async (db) => {
    const pr = await db.pullRequestDetail.create({
      data: {
        organizationId,
        branchArtifactId,
        number: input.repoLess ? 42 : 1,
        repositoryFullName,
        prState: input.prState ?? GitHubPRState.Merged,
        mergedAt: input.mergedAt === undefined ? MERGED_AT : input.mergedAt,
        additions: input.additions ?? 100,
        deletions: input.deletions ?? 50,
        isCurrent: true,
        lastVerifiedAt:
          input.lastVerifiedAt === undefined
            ? new Date("2026-07-15T11:00:00.000Z")
            : input.lastVerifiedAt,
      },
      select: { id: true },
    });
    if (input.pointBranchAtPr !== false) {
      await db.branchDetail.update({
        where: { artifactId: branchArtifactId },
        data: { currentPullRequestDetailId: pr.id },
        select: { artifactId: true },
      });
    }
  });
  const linkKind = input.linkKind ?? SessionArtifactLinkKind.SessionPr;
  await linkValidSessionToBranch({
    organizationId,
    userId: input.userId,
    branchArtifactId,
    label,
    ...linkShape(input, linkKind),
  });
  return branchArtifactId;
}

async function seedReusedBranch(input: {
  organizationId: string;
  userId: string;
  label: string;
  declaredNumbers: number[] | null;
  prNumbers?: number[];
}): Promise<string> {
  const prNumbers = input.prNumbers ?? [1, 2, 3];
  const repositoryFullName = `acme/${input.label}`;
  const branchArtifactId = await seedBranch(input.organizationId, input.label);
  await withDb(async (db) => {
    let currentId: string | null = null;
    for (const number of prNumbers) {
      const pr = await db.pullRequestDetail.create({
        data: {
          organizationId: input.organizationId,
          branchArtifactId,
          number,
          repositoryFullName,
          prState: GitHubPRState.Merged,
          mergedAt: MERGED_AT,
          lastVerifiedAt: new Date("2026-07-15T11:00:00.000Z"),
          additions: number * 100,
          deletions: 0,
          isCurrent: number === Math.max(...prNumbers),
        },
        select: { id: true },
      });
      if (number === Math.max(...prNumbers)) {
        currentId = pr.id;
      }
    }
    if (currentId) {
      await db.branchDetail.update({
        where: { artifactId: branchArtifactId },
        data: { currentPullRequestDetailId: currentId },
        select: { artifactId: true },
      });
    }
  });
  await linkValidSessionToBranch({
    organizationId: input.organizationId,
    userId: input.userId,
    branchArtifactId,
    label: input.label,
    metadata:
      input.declaredNumbers === null
        ? { linkKind: SessionArtifactLinkKind.SessionPr }
        : {
            linkKind: SessionArtifactLinkKind.SessionBranch,
            linkKinds: [SessionArtifactLinkKind.SessionPrSet],
            prRefs: input.declaredNumbers.map((prNumber) => ({
              repositoryFullName,
              prNumber,
              relationTypes: [SessionPrRelationType.Created],
            })),
          },
  });
  return branchArtifactId;
}

async function seedBranch(
  organizationId: string,
  label: string
): Promise<string> {
  return await withDb(async (db) => {
    const branch = await db.artifact.create({
      data: {
        organizationId,
        type: ArtifactType.BRANCH,
        name: `branch-${label}`,
        status: BranchStatus.Open,
      },
      select: { id: true },
    });
    await db.branchDetail.create({
      data: {
        artifactId: branch.id,
        organizationId,
        repositoryFullName: `acme/${label}`,
        branchName: label,
      },
      select: { artifactId: true },
    });
    return branch.id;
  });
}

function linkShape(
  input: SeedBranchInput,
  linkKind: SessionArtifactLinkKind
): Pick<
  Parameters<typeof linkValidSessionToBranch>[0],
  "linkKind" | "metadata"
> {
  if (input.linkMetadata) {
    return { metadata: input.linkMetadata };
  }
  return input.linkMethod
    ? { metadata: { linkKind, method: input.linkMethod } }
    : { linkKind };
}
