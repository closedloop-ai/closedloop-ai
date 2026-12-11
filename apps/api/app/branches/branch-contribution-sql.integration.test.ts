import { BranchPushSource, LinkType } from "@repo/api/src/types/artifact";
import {
  BranchParticipationKind,
  BranchStatus,
} from "@repo/api/src/types/branch";
import { FileChangeStatus } from "@repo/api/src/types/branch-view";
import {
  SessionArtifactLinkKind,
  SessionPrRelationType,
} from "@repo/api/src/types/session-artifact-link";
import { SESSION_STATUS } from "@repo/api/src/types/session-status";
import { ArtifactType, Prisma, withDb } from "@repo/database";
import { keys } from "@repo/database/keys";
import { afterEach, describe, expect, it } from "vitest";
import { drainUntilQuiescent } from "@/__tests__/support/stored-values/drain-until-quiescent";
import {
  autoRollbackTransaction,
  createCommittedTestOrganizationTracker,
  createTestOrganization,
  createTestUser,
} from "@/__tests__/utils/db-helpers";
import {
  appendBranchCandidateLocRangePredicate,
  branchContributorExistsSql,
  branchHasLinkedSession,
} from "@/app/branches/branch-contribution-sql";

const hasDatabase = Boolean(keys().DATABASE_URL);
const describeIfDb = hasDatabase ? describe : describe.skip;

const SEEDED_AT = new Date("2026-07-01T00:00:00.000Z");

const SeedLink = {
  Wrote: "wrote",
  Reviewed: "reviewed",
  LegacyReviewedDerived: "legacyReviewedDerived",
  LegacyWriteDerived: "legacyWriteDerived",
  OrphanedWrote: "orphanedWrote",
  None: "none",
} as const;
type SeedLink = (typeof SeedLink)[keyof typeof SeedLink];

describeIfDb("branchContributorExistsSql", () => {
  it("selects the branches a user WROTE and excludes the ones they only reviewed", async () => {
    await autoRollbackTransaction(async () => {
      const organizationId = await createTestOrganization();
      const author = await createTestUser(organizationId);

      const wrote = await seedBranch(organizationId, {
        branchName: "authored",
        link: SeedLink.Wrote,
        userId: author.id,
      });
      const reviewed = await seedBranch(organizationId, {
        branchName: "reviewed-only",
        link: SeedLink.Reviewed,
        userId: author.id,
      });
      const unlinked = await seedBranch(organizationId, {
        branchName: "unlinked",
        link: SeedLink.None,
      });

      const selected = await selectContributorBranches(
        organizationId,
        author.id
      );

      expect(selected).toContain(wrote);
      expect(selected).not.toContain(reviewed);
      expect(selected).not.toContain(unlinked);
    });
  });

  it("scopes to the named contributor, so one user's branches never surface under another", async () => {
    await autoRollbackTransaction(async () => {
      const organizationId = await createTestOrganization();
      const author = await createTestUser(organizationId);
      const other = await createTestUser(organizationId);

      const mine = await seedBranch(organizationId, {
        branchName: "mine",
        link: SeedLink.Wrote,
        userId: author.id,
      });
      const theirs = await seedBranch(organizationId, {
        branchName: "theirs",
        link: SeedLink.Wrote,
        userId: other.id,
      });

      const selected = await selectContributorBranches(
        organizationId,
        author.id
      );

      expect(selected).toContain(mine);
      expect(selected).not.toContain(theirs);
      expect(await selectContributorBranches(organizationId, other.id)).toEqual(
        [theirs]
      );
    });
  });

  it("keeps a legacy null-participation write link active but drops a reviewed-derived one", async () => {
    await autoRollbackTransaction(async () => {
      const organizationId = await createTestOrganization();
      const author = await createTestUser(organizationId);

      const legacyWrite = await seedBranch(organizationId, {
        branchName: "legacy-write",
        link: SeedLink.LegacyWriteDerived,
        userId: author.id,
      });
      const legacyReview = await seedBranch(organizationId, {
        branchName: "legacy-review",
        link: SeedLink.LegacyReviewedDerived,
        userId: author.id,
      });

      const selected = await selectContributorBranches(
        organizationId,
        author.id
      );

      expect(selected).toContain(legacyWrite);
      expect(selected).not.toContain(legacyReview);
    });
  });
});

describeIfDb("branchContributorExistsSql person (ISS-12251 D-4)", () => {
  it("names the session's creator the contributor, not its recorder or its Owner", async () => {
    await autoRollbackTransaction(async () => {
      const organizationId = await createTestOrganization();
      const [creator, recorder, owner] = await Promise.all([
        createTestUser(organizationId),
        createTestUser(organizationId),
        createTestUser(organizationId),
      ]);
      const branch = await seedBranch(organizationId, {
        branchName: "creator-recorder-owner",
        link: SeedLink.Wrote,
        userId: recorder.id,
        createdById: creator.id,
        assigneeId: owner.id,
      });

      expect(
        await selectContributorBranches(organizationId, creator.id)
      ).toEqual([branch]);
      expect(
        await selectContributorBranches(organizationId, recorder.id)
      ).toEqual([]);
      expect(await selectContributorBranches(organizationId, owner.id)).toEqual(
        []
      );
    });
  });
});

describeIfDb("branchHasLinkedSession", () => {
  it("returns false, not an error, for a branch with no linked session", async () => {
    await autoRollbackTransaction(async () => {
      const organizationId = await createTestOrganization();
      const unlinked = await seedBranch(organizationId, {
        branchName: "no-sessions",
        link: SeedLink.None,
      });

      await expect(
        withDb((db) => branchHasLinkedSession(db, organizationId, unlinked))
      ).resolves.toBe(false);
    });
  });

  it("admits a written branch and rejects a half-synced orphaned link", async () => {
    await autoRollbackTransaction(async () => {
      const organizationId = await createTestOrganization();
      const author = await createTestUser(organizationId);
      const linked = await seedBranch(organizationId, {
        branchName: "linked",
        link: SeedLink.Wrote,
        userId: author.id,
      });
      const orphaned = await seedBranch(organizationId, {
        branchName: "orphaned",
        link: SeedLink.OrphanedWrote,
      });

      await withDb(async (db) => {
        expect(await branchHasLinkedSession(db, organizationId, linked)).toBe(
          true
        );
        expect(await branchHasLinkedSession(db, organizationId, orphaned)).toBe(
          false
        );
      });
    });
  });

  it("refuses a branch belonging to another organization", async () => {
    await autoRollbackTransaction(async () => {
      const organizationId = await createTestOrganization();
      const otherOrganizationId = await createTestOrganization();
      const author = await createTestUser(organizationId);
      const linked = await seedBranch(organizationId, {
        branchName: "org-scoped",
        link: SeedLink.Wrote,
        userId: author.id,
      });

      await withDb(async (db) => {
        expect(
          await branchHasLinkedSession(db, otherOrganizationId, linked)
        ).toBe(false);
      });
    });
  });
});

describeIfDb("appendBranchCandidateLocRangePredicate", () => {
  const committedOrganizations = createCommittedTestOrganizationTracker();
  afterEach(() => committedOrganizations.cleanup());

  it("appends nothing for an unbounded range, so branches with unavailable LOC stay in the corpus", async () => {
    await autoRollbackTransaction(async () => {
      const organizationId = await createTestOrganization();
      const withLoc = await seedBranch(organizationId, {
        branchName: "with-loc",
        link: SeedLink.None,
        fileChanges: [[10, 5]],
      });
      const withoutLoc = await seedBranch(organizationId, {
        branchName: "without-loc",
        link: SeedLink.None,
      });

      const predicates: Prisma.Sql[] = [];
      appendBranchCandidateLocRangePredicate(predicates, undefined, undefined);

      expect(predicates).toHaveLength(0);
      const selected = await selectBranchesMatching(organizationId, predicates);
      expect(selected).toContain(withLoc);
      expect(selected).toContain(withoutLoc);
    });
  });

  it("narrows to branches whose summed LOC falls inside the bounds", async () => {
    const organizationId = await committedOrganizations.create();
    const inRange = await seedBranch(organizationId, {
      branchName: "in-range",
      link: SeedLink.None,
      fileChanges: [
        [10, 4],
        [4, 2],
      ],
    });
    const aboveRange = await seedBranch(organizationId, {
      branchName: "above-range",
      link: SeedLink.None,
      fileChanges: [[500, 0]],
    });
    const belowRange = await seedBranch(organizationId, {
      branchName: "below-range",
      link: SeedLink.None,
      fileChanges: [[1, 1]],
    });

    await drainUntilQuiescent();
    const predicates: Prisma.Sql[] = [];
    appendBranchCandidateLocRangePredicate(predicates, 15, 25);

    expect(predicates).toHaveLength(1);
    const selected = await selectBranchesMatching(organizationId, predicates);
    expect(selected).toEqual([inRange]);
    expect(selected).not.toContain(aboveRange);
    expect(selected).not.toContain(belowRange);
  });

  it("excludes a branch whose LOC is UNAVAILABLE while keeping one whose LOC is a known zero", async () => {
    const organizationId = await committedOrganizations.create();
    const knownZero = await seedBranch(organizationId, {
      branchName: "known-zero-loc",
      link: SeedLink.None,
      fileChanges: [[0, 0]],
    });
    const unavailable = await seedBranch(organizationId, {
      branchName: "loc-unavailable",
      link: SeedLink.None,
    });

    await drainUntilQuiescent();
    const predicates: Prisma.Sql[] = [];
    appendBranchCandidateLocRangePredicate(predicates, 0, 25);

    const selected = await selectBranchesMatching(organizationId, predicates);
    expect(selected).toEqual([knownZero]);
    expect(selected).not.toContain(unavailable);
  });
});

async function selectContributorBranches(
  organizationId: string,
  contributorUserId: string
): Promise<string[]> {
  const rows = await withDb((db) =>
    db.$queryRaw<{ id: string }[]>(Prisma.sql`
      SELECT a.id
      FROM artifacts a
      WHERE a.organization_id = ${organizationId}::uuid
        AND a.type = ${ArtifactType.BRANCH}::"ArtifactType"
        AND ${branchContributorExistsSql(contributorUserId)}
    `)
  );
  return rows.map((row) => row.id);
}

async function selectBranchesMatching(
  organizationId: string,
  predicates: readonly Prisma.Sql[]
): Promise<string[]> {
  const clauses = [
    Prisma.sql`a.organization_id = ${organizationId}::uuid`,
    Prisma.sql`a.type = ${ArtifactType.BRANCH}::"ArtifactType"`,
    ...predicates,
  ];
  const rows = await withDb((db) =>
    db.$queryRaw<{ id: string }[]>(Prisma.sql`
      SELECT a.id
      FROM artifacts a
      INNER JOIN branch_detail b ON b.artifact_id = a.id
      WHERE ${Prisma.join(clauses, " AND ")}
    `)
  );
  return rows.map((row) => row.id);
}

type SeedBranchInput = {
  branchName: string;
  link: SeedLink;
  userId?: string;
  createdById?: string;
  assigneeId?: string;
  fileChanges?: [number, number][];
};

async function seedBranch(
  organizationId: string,
  input: SeedBranchInput
): Promise<string> {
  return await withDb(async (db) => {
    const artifact = await db.artifact.create({
      data: {
        organizationId,
        type: ArtifactType.BRANCH,
        name: input.branchName,
        status: BranchStatus.Open,
      },
      select: { id: true },
    });
    await db.branchDetail.create({
      data: {
        artifactId: artifact.id,
        organizationId,
        repositoryFullName: `acme/${input.branchName}`,
        branchName: input.branchName,
        firstPushedAt: SEEDED_AT,
        pushSource: BranchPushSource.Session,
        lastActivityAt: SEEDED_AT,
      },
      select: { artifactId: true },
    });
    if (input.fileChanges?.length) {
      await db.branchFileChange.createMany({
        data: input.fileChanges.map(([additions, deletions], index) => ({
          branchArtifactId: artifact.id,
          headSha: "sha-1",
          path: `src/file-${index}.ts`,
          status: FileChangeStatus.Modified,
          additions,
          deletions,
        })),
      });
    }
    if (input.link !== SeedLink.None) {
      await seedSessionLink(db, organizationId, artifact.id, input);
    }
    return artifact.id;
  });
}

async function seedSessionLink(
  db: Parameters<Parameters<typeof withDb>[0]>[0],
  organizationId: string,
  branchArtifactId: string,
  input: SeedBranchInput
): Promise<void> {
  const session = await db.artifact.create({
    data: {
      organizationId,
      type: ArtifactType.SESSION,
      name: `session-for-${input.branchName}`,
      status: SESSION_STATUS.ACTIVE,
      createdById: input.createdById ?? input.userId,
      assigneeId: input.assigneeId ?? input.userId,
    },
    select: { id: true },
  });
  if (input.link !== SeedLink.OrphanedWrote) {
    if (!input.userId) {
      throw new Error(`seedSessionLink: ${input.link} requires a userId`);
    }
    const computeTarget = await db.computeTarget.create({
      data: {
        organizationId,
        userId: input.userId,
        machineName: `machine-${input.branchName}`,
        platform: "darwin",
      },
      select: { id: true },
    });
    await db.sessionDetail.create({
      data: {
        organizationId,
        artifactId: session.id,
        computeTargetId: computeTarget.id,
        externalSessionId: `ext-${input.branchName}`,
        harness: "claude",
        sessionStartedAt: SEEDED_AT,
        sessionUpdatedAt: SEEDED_AT,
        lastActivityAt: SEEDED_AT,
      },
      select: { artifactId: true },
    });
  }
  await db.artifactLink.create({
    data: {
      organizationId,
      sourceId: session.id,
      targetId: branchArtifactId,
      linkType: LinkType.RelatesTo,
      branchParticipation: participationFor(input.link),
      metadata: metadataFor(input.link),
    },
    select: { id: true },
  });
}

function participationFor(link: SeedLink): BranchParticipationKind | null {
  if (link === SeedLink.Wrote || link === SeedLink.OrphanedWrote) {
    return BranchParticipationKind.Wrote;
  }
  if (link === SeedLink.Reviewed) {
    return BranchParticipationKind.Reviewed;
  }
  return null;
}

function metadataFor(link: SeedLink): Prisma.InputJsonValue {
  if (link === SeedLink.LegacyReviewedDerived) {
    return {
      linkKind: SessionArtifactLinkKind.SessionPr,
      relationTypes: [SessionPrRelationType.Reviewed],
    };
  }
  if (link === SeedLink.LegacyWriteDerived) {
    return {
      linkKind: SessionArtifactLinkKind.SessionPr,
      relationTypes: [SessionPrRelationType.Created],
    };
  }
  return { linkKind: SessionArtifactLinkKind.SessionBranch };
}
