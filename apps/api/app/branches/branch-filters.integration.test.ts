import { BranchPushSource, LinkType } from "@repo/api/src/types/artifact";
import {
  BranchParticipationKind,
  BranchSessionPresence,
  BranchStatus,
} from "@repo/api/src/types/branch";
import {
  BranchActivityAtomVersion,
  BranchActivityAttributionKind,
  BranchActivityEvidenceCompleteness,
  BranchActivitySource,
} from "@repo/api/src/types/branch-activity";
import { FileChangeStatus } from "@repo/api/src/types/branch-view";
import { GitHubPRState } from "@repo/api/src/types/github";
import {
  SessionArtifactLinkKind,
  SessionPrRelationType,
} from "@repo/api/src/types/session-artifact-link";
import { SESSION_STATUS } from "@repo/api/src/types/session-status";
import { ArtifactType, withDb } from "@repo/database";
import { keys } from "@repo/database/keys";
import { afterEach, describe, expect, it } from "vitest";
import { persistedGitHubRepositoryAuthority } from "@/__tests__/fixtures/repository-default-authority";
import { drainUntilQuiescent } from "@/__tests__/support/stored-values/drain-until-quiescent";
import {
  createCommittedTestOrganizationTracker,
  createTestUser,
  linkValidSessionToBranch,
} from "@/__tests__/utils/db-helpers";
import { branchReadService } from "@/app/branches/branch-read-service";

const hasDatabase = Boolean(keys().DATABASE_URL);
const describeIfDb = hasDatabase ? describe : describe.skip;
const committedOrganizations = createCommittedTestOrganizationTracker();

afterEach(() => committedOrganizations.cleanup());

const SeedLinkKind = {
  None: "none",
  Wrote: "wrote",
  OrphanedWrote: "orphanedWrote",
  ReviewedNullParticipation: "reviewedNullParticipation",
} as const;
type SeedLinkKind = (typeof SeedLinkKind)[keyof typeof SeedLinkKind];

type SeedBranchInput = {
  branchName: string;
  link: SeedLinkKind;
  artifactStatus?: GitHubPRState;
  deletedAt?: Date;
  sessionAt?: Date;
  atomAt?: Date;
  selectedPrMergedAt?: Date;
  selectedPrState?: GitHubPRState;
  selectedPrSnapshotCount?: number;
  fileChanges: [number, number][];
  userId?: string;
};

async function seedBranch(
  organizationId: string,
  input: SeedBranchInput
): Promise<string> {
  const artifactId = await withDb(async (db) => {
    const artifact = await db.artifact.create({
      data: {
        organizationId,
        type: ArtifactType.BRANCH,
        name: input.branchName,
        status: input.artifactStatus ?? BranchStatus.Open,
      },
      select: { id: true },
    });
    await db.branchDetail.create({
      data: {
        artifactId: artifact.id,
        organizationId,
        repositoryFullName: `acme/${input.branchName}`,
        branchName: input.branchName,
        firstPushedAt: new Date("2026-07-01T00:00:00.000Z"),
        pushSource: BranchPushSource.Session,
        lastActivityAt: new Date("2026-07-01T00:00:00.000Z"),
        deletedAt: input.deletedAt ?? null,
      },
      select: { artifactId: true },
    });
    if (input.atomAt) {
      await db.branchActivityAtom.create({
        data: {
          organizationId,
          branchArtifactId: artifact.id,
          version: BranchActivityAtomVersion.V1,
          source: BranchActivitySource.GitHead,
          sourceEventId: `event-${artifact.id}`,
          occurredAt: input.atomAt,
          attributionKind: BranchActivityAttributionKind.Branch,
          completeness: BranchActivityEvidenceCompleteness.Complete,
        },
        select: { branchArtifactId: true },
      });
    }
    const repositoryFullName = `acme/${input.branchName}`;
    await db.publicRepository.create({
      data: {
        organizationId,
        ...persistedGitHubRepositoryAuthority({
          githubRepoId: `repo-${artifact.id}`,
          fullName: repositoryFullName,
        }),
        owner: "acme",
        name: input.branchName,
        htmlUrl: `https://github.com/${repositoryFullName}`,
      },
      select: { id: true },
    });
    if (input.selectedPrState) {
      const currentPullRequestId = await seedSelectedPullRequestSnapshots(
        db,
        organizationId,
        artifact.id,
        input.branchName,
        input.selectedPrState,
        input.selectedPrSnapshotCount ?? 1,
        input.selectedPrMergedAt
      );
      await db.branchDetail.update({
        where: { artifactId: artifact.id },
        data: { currentPullRequestDetailId: currentPullRequestId },
        select: { artifactId: true },
      });
    }
    if (input.fileChanges.length > 0) {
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
    if (input.link !== SeedLinkKind.None) {
      await seedSessionLink(db, organizationId, artifact.id, input);
    }
    return artifact.id;
  });
  return artifactId;
}

async function seedSelectedPullRequestSnapshots(
  db: Parameters<Parameters<typeof withDb>[0]>[0],
  organizationId: string,
  branchArtifactId: string,
  branchName: string,
  selectedPrState: GitHubPRState,
  snapshotCount: number,
  mergedAt?: Date
): Promise<string> {
  const isClosed = selectedPrState === GitHubPRState.Closed;
  const repositoryFullName = `acme/${branchName}`;
  const pullRequestData = {
    organizationId,
    branchArtifactId,
    number: 1,
    prState: selectedPrState,
    githubCreatedAt: new Date("2026-07-01T00:00:00.000Z"),
    closedAt: isClosed ? new Date("2026-07-02T00:00:00.000Z") : null,
    ...(mergedAt ? { mergedAt, additions: 40, deletions: 2 } : {}),
    ...persistedPullRequestHeadAuthority(branchArtifactId, repositoryFullName),
  };
  if (snapshotCount === 1) {
    const pullRequest = await db.pullRequestDetail.create({
      data: { ...pullRequestData, repositoryFullName, isCurrent: true },
      select: { id: true },
    });
    return pullRequest.id;
  }

  const installation = await db.gitHubInstallation.create({
    data: {
      organizationId,
      installationId: `installation-${branchArtifactId}`,
      accountId: `account-${branchArtifactId}`,
      accountLogin: "acme",
      accountType: "Organization",
      senderLogin: "fixture-user",
      senderId: `sender-${branchArtifactId}`,
    },
    select: { id: true },
  });
  const repositories =
    await db.gitHubInstallationRepository.createManyAndReturn({
      data: Array.from({ length: snapshotCount }, (_, index) => ({
        installationId: installation.id,
        githubRepoId: `repo-${branchArtifactId}-${index}`,
        fullName: repositoryFullName,
        name: branchName,
        owner: "acme",
        private: false,
      })),
      select: { id: true },
    });
  const currentRepository = repositories[0];
  if (!currentRepository) {
    throw new Error("Expected a repository for the selected PR fixture");
  }
  const currentPullRequest = await db.pullRequestDetail.create({
    data: {
      ...pullRequestData,
      repositoryId: currentRepository.id,
      isCurrent: true,
    },
    select: { id: true },
  });
  const additionalRepositories = repositories.slice(1);
  if (additionalRepositories.length > 0) {
    await db.pullRequestDetail.createMany({
      data: additionalRepositories.map((repository) => ({
        ...pullRequestData,
        repositoryId: repository.id,
        isCurrent: false,
      })),
    });
  }
  return currentPullRequest.id;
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
    },
    select: { id: true },
  });
  if (input.link === SeedLinkKind.Wrote) {
    if (!input.userId) {
      throw new Error(
        "seedSessionLink: Wrote requires a userId for SessionDetail"
      );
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
        sessionStartedAt:
          input.sessionAt ?? new Date("2026-07-01T00:00:00.000Z"),
        lastActivityAt: input.sessionAt ?? new Date("2026-07-01T00:00:00.000Z"),
        sessionUpdatedAt:
          input.sessionAt ?? new Date("2026-07-01T00:00:00.000Z"),
      },
      select: { artifactId: true },
    });
  }
  const wrote =
    input.link === SeedLinkKind.Wrote ||
    input.link === SeedLinkKind.OrphanedWrote;
  await db.artifactLink.create({
    data: {
      organizationId,
      sourceId: session.id,
      targetId: branchArtifactId,
      linkType: LinkType.RelatesTo,
      branchParticipation: wrote ? BranchParticipationKind.Wrote : null,
      metadata: wrote
        ? { linkKind: SessionArtifactLinkKind.SessionBranch }
        : {
            linkKind: SessionArtifactLinkKind.SessionPr,
            branchParticipation: BranchParticipationKind.Reviewed,
            relationTypes: [SessionPrRelationType.Reviewed],
          },
    },
    select: { id: true },
  });
}

const LIST_QUERY = { limit: 50, offset: 0 } as const;

describeIfDb(
  "branch list filters — linked session + LOC range (FEA-4003)",
  () => {
    it("accepts legacy sessionPresence values without changing the canonical corpus", async () => {
      await committedOrganizations.run(async () => {
        const organizationId = await createTestOrganization();
        const user = await createTestUser(organizationId);
        const withSession = await seedBranch(organizationId, {
          branchName: "with-session",
          link: SeedLinkKind.Wrote,
          fileChanges: [[10, 5]],
          userId: user.id,
        });
        await seedBranch(organizationId, {
          branchName: "no-session",
          link: SeedLinkKind.None,
          fileChanges: [[3, 2]],
        });

        await drainUntilQuiescent();
        const unfiltered = await branchReadService.listBranches(
          organizationId,
          LIST_QUERY
        );
        expect(unfiltered.items.map((item) => item.id)).toEqual([withSession]);
        expect(unfiltered.total).toBe(1);

        const hasResult = await branchReadService.listBranches(organizationId, {
          ...LIST_QUERY,
          sessionPresence: BranchSessionPresence.Has,
        });
        expect(hasResult.items.map((item) => item.id)).toEqual([withSession]);

        const noneResult = await branchReadService.listBranches(
          organizationId,
          {
            ...LIST_QUERY,
            sessionPresence: BranchSessionPresence.None,
          }
        );
        expect(noneResult.items.map((item) => item.id)).toEqual([withSession]);
        expect(noneResult.total).toBe(unfiltered.total);
        expect(hasResult.total).toBe(unfiltered.total);
      });
    });

    it("excludes an orphaned wrote link (no SessionDetail) from the corpus until its session hydrates", async () => {
      await committedOrganizations.run(async () => {
        const organizationId = await createTestOrganization();
        const user = await createTestUser(organizationId);
        const orphaned = await seedBranch(organizationId, {
          branchName: "orphaned-wrote",
          link: SeedLinkKind.OrphanedWrote,
          fileChanges: [[4, 1]],
        });

        await drainUntilQuiescent();
        const unfilteredBefore = await branchReadService.listBranches(
          organizationId,
          LIST_QUERY
        );
        expect(unfilteredBefore.items.map((item) => item.id)).toEqual([]);

        const hasBefore = await branchReadService.listBranches(organizationId, {
          ...LIST_QUERY,
          sessionPresence: BranchSessionPresence.Has,
        });
        expect(hasBefore.items.map((item) => item.id)).toEqual([]);

        const noneBefore = await branchReadService.listBranches(
          organizationId,
          { ...LIST_QUERY, sessionPresence: BranchSessionPresence.None }
        );
        expect(noneBefore.items.map((item) => item.id)).toEqual([]);

        await withDb(async (db) => {
          const link = await db.artifactLink.findFirstOrThrow({
            where: { organizationId, targetId: orphaned },
            select: { sourceId: true },
          });
          const computeTarget = await db.computeTarget.create({
            data: {
              organizationId,
              userId: user.id,
              machineName: "machine-orphaned-wrote",
              platform: "darwin",
            },
            select: { id: true },
          });
          await db.sessionDetail.create({
            data: {
              organizationId,
              artifactId: link.sourceId,
              computeTargetId: computeTarget.id,
              externalSessionId: "ext-orphaned-wrote",
              harness: "claude",
              sessionStartedAt: new Date("2026-07-01T00:00:00.000Z"),
              lastActivityAt: new Date("2026-07-01T00:00:00.000Z"),
              sessionUpdatedAt: new Date("2026-07-01T00:00:00.000Z"),
            },
            select: { artifactId: true },
          });
        });

        await drainUntilQuiescent();
        const unfilteredAfter = await branchReadService.listBranches(
          organizationId,
          LIST_QUERY
        );
        expect(unfilteredAfter.items.map((item) => item.id)).toEqual([
          orphaned,
        ]);
        expect(unfilteredAfter.items[0]?.sessionIds).toHaveLength(1);

        const hasAfter = await branchReadService.listBranches(organizationId, {
          ...LIST_QUERY,
          sessionPresence: BranchSessionPresence.Has,
        });
        expect(hasAfter.items.map((item) => item.id)).toEqual([orphaned]);

        const noneAfter = await branchReadService.listBranches(organizationId, {
          ...LIST_QUERY,
          sessionPresence: BranchSessionPresence.None,
        });
        expect(noneAfter.items.map((item) => item.id)).toEqual([orphaned]);
        expect(noneAfter.total).toBe(unfilteredAfter.total);
        expect(hasAfter.total).toBe(unfilteredAfter.total);
      });
    });

    it("excludes a branch whose only link is reviewed-derived (no valid session)", async () => {
      await committedOrganizations.run(async () => {
        const organizationId = await createTestOrganization();
        await seedBranch(organizationId, {
          branchName: "reviewed-only",
          link: SeedLinkKind.ReviewedNullParticipation,
          fileChanges: [[7, 1]],
        });

        await drainUntilQuiescent();
        const unfiltered = await branchReadService.listBranches(
          organizationId,
          LIST_QUERY
        );
        expect(unfiltered.items.map((item) => item.id)).toEqual([]);

        const hasResult = await branchReadService.listBranches(organizationId, {
          ...LIST_QUERY,
          sessionPresence: BranchSessionPresence.Has,
        });
        expect(hasResult.items.map((item) => item.id)).toEqual([]);

        const noneResult = await branchReadService.listBranches(
          organizationId,
          { ...LIST_QUERY, sessionPresence: BranchSessionPresence.None }
        );
        expect(noneResult.items.map((item) => item.id)).toEqual([]);
      });
    });

    it("filters branches by an inclusive LOC-change range and EXCLUDES unavailable LOC", async () => {
      await committedOrganizations.run(async () => {
        const organizationId = await createTestOrganization();
        const user = await createTestUser(organizationId);
        const small = await seedBranch(organizationId, {
          branchName: "small",
          link: SeedLinkKind.Wrote,
          fileChanges: [[3, 2]],
          userId: user.id,
        });
        const mid = await seedBranch(organizationId, {
          branchName: "mid",
          link: SeedLinkKind.Wrote,
          fileChanges: [
            [40, 0],
            [0, 10],
          ],
          userId: user.id,
        });
        const big = await seedBranch(organizationId, {
          branchName: "big",
          link: SeedLinkKind.Wrote,
          fileChanges: [[400, 100]],
          userId: user.id,
        });
        await seedBranch(organizationId, {
          branchName: "unavailable",
          link: SeedLinkKind.Wrote,
          fileChanges: [],
          userId: user.id,
        });

        await drainUntilQuiescent();
        const lowerBounded = await branchReadService.listBranches(
          organizationId,
          { ...LIST_QUERY, locMin: 50 }
        );
        expect(new Set(lowerBounded.items.map((item) => item.id))).toEqual(
          new Set([mid, big])
        );

        const windowed = await branchReadService.listBranches(organizationId, {
          ...LIST_QUERY,
          locMin: 10,
          locMax: 100,
        });
        expect(windowed.items.map((item) => item.id)).toEqual([mid]);

        const fromZero = await branchReadService.listBranches(organizationId, {
          ...LIST_QUERY,
          locMin: 0,
        });
        const fromZeroIds = new Set(fromZero.items.map((item) => item.id));
        expect(fromZeroIds).toEqual(new Set([small, mid, big]));
      });
    });
  }
);

describeIfDb("branch list status filtering — selected PR precedence", () => {
  it("reconciles PR-less local merged rows without overriding selected PR snapshots", async () => {
    await committedOrganizations.run(async () => {
      const organizationId = await createTestOrganization();
      const user = await createTestUser(organizationId);
      const localMerged = await seedBranch(organizationId, {
        branchName: "local-merged-no-pr",
        link: SeedLinkKind.Wrote,
        artifactStatus: GitHubPRState.Merged,
        fileChanges: [],
        userId: user.id,
      });
      const selectedOpen = await seedBranch(organizationId, {
        branchName: "stale-local-merged-selected-open",
        link: SeedLinkKind.Wrote,
        artifactStatus: GitHubPRState.Merged,
        selectedPrState: GitHubPRState.Open,
        fileChanges: [],
        userId: user.id,
      });
      const selectedClosed = await seedBranch(organizationId, {
        branchName: "stale-local-merged-selected-closed",
        link: SeedLinkKind.Wrote,
        artifactStatus: GitHubPRState.Merged,
        selectedPrState: GitHubPRState.Closed,
        fileChanges: [],
        userId: user.id,
      });
      const duplicateSelectedOpen = await seedBranch(organizationId, {
        branchName: "stale-local-merged-duplicate-selected-open",
        link: SeedLinkKind.Wrote,
        artifactStatus: GitHubPRState.Merged,
        selectedPrState: GitHubPRState.Open,
        selectedPrSnapshotCount: 2,
        fileChanges: [],
        userId: user.id,
      });

      await drainUntilQuiescent();
      const unfiltered = await branchReadService.listBranches(
        organizationId,
        LIST_QUERY
      );
      expect(unfiltered.total).toBe(4);
      expect(
        unfiltered.items.find((item) => item.id === localMerged)?.status
      ).toBe(BranchStatus.Merged);
      expect(
        unfiltered.items.find((item) => item.id === selectedOpen)?.status
      ).toBe(BranchStatus.Open);
      expect(
        unfiltered.items.find((item) => item.id === selectedClosed)?.status
      ).toBe(BranchStatus.Closed);
      expect(
        unfiltered.items.find((item) => item.id === duplicateSelectedOpen)
          ?.status
      ).toBe(BranchStatus.Open);

      const merged = await branchReadService.listBranches(organizationId, {
        ...LIST_QUERY,
        status: [BranchStatus.Merged],
      });
      expect(merged.items.map((item) => item.id)).toEqual([localMerged]);
      expect(merged.items[0]?.status).toBe(BranchStatus.Merged);
      expect(merged.total).toBe(1);
    });
  });
});

describeIfDb(
  "branch list eligibility — requires a linked session (FEA-4225)",
  () => {
    it("surfaces only the session-linked branch, then the newly-linked one exactly once", async () => {
      await committedOrganizations.run(async () => {
        const organizationId = await createTestOrganization();
        const user = await createTestUser(organizationId);
        const linked = await seedBranch(organizationId, {
          branchName: "linked",
          link: SeedLinkKind.Wrote,
          fileChanges: [[10, 5]],
          userId: user.id,
        });
        const githubOnly = await seedBranch(organizationId, {
          branchName: "github-only",
          link: SeedLinkKind.None,
          fileChanges: [[10, 5]],
        });

        await drainUntilQuiescent();
        const before = await branchReadService.listBranches(
          organizationId,
          LIST_QUERY
        );
        expect(before.items.map((item) => item.id)).toEqual([linked]);
        expect(before.total).toBe(1);
        expect(before.hasMore).toBe(false);
        expect(before.items[0]?.sessionIds).toHaveLength(1);

        const analyticsBefore = await branchReadService.getBranchAnalytics(
          organizationId,
          LIST_QUERY
        );
        expect(analyticsBefore.activeBranchCount.value).toBe(1);

        expect(
          await branchReadService.getBranchDetail(organizationId, githubOnly)
        ).toBeNull();
        expect(
          await branchReadService.getBranchDetail(organizationId, linked)
        ).not.toBeNull();

        await linkValidSessionToBranch({
          organizationId,
          userId: user.id,
          branchArtifactId: githubOnly,
          label: "github-only",
          sessionTimestamp: new Date("2026-07-01T00:00:00.000Z"),
        });

        await drainUntilQuiescent();
        const after = await branchReadService.listBranches(
          organizationId,
          LIST_QUERY
        );
        expect(new Set(after.items.map((item) => item.id))).toEqual(
          new Set([linked, githubOnly])
        );
        expect(after.total).toBe(2);
        const newlyLinked = after.items.find((item) => item.id === githubOnly);
        expect(newlyLinked?.sessionIds).toHaveLength(1);

        const analyticsAfter = await branchReadService.getBranchAnalytics(
          organizationId,
          LIST_QUERY
        );
        expect(analyticsAfter.activeBranchCount.value).toBe(2);

        expect(
          await branchReadService.getBranchDetail(organizationId, githubOnly)
        ).not.toBeNull();
      });
    });
  }
);

describeIfDb("deleted branches (ISS-11589)", () => {
  it("keeps a deleted branch in the list, the analytics cohort and detail, and counts it as not active", async () => {
    await committedOrganizations.run(async () => {
      const organizationId = await createTestOrganization();
      const user = await createTestUser(organizationId);
      const live = await seedBranch(organizationId, {
        branchName: "live",
        link: SeedLinkKind.Wrote,
        fileChanges: [[10, 5]],
        userId: user.id,
      });
      const deleted = await seedBranch(organizationId, {
        branchName: "deleted",
        link: SeedLinkKind.Wrote,
        artifactStatus: GitHubPRState.Closed,
        deletedAt: new Date("2026-07-02T00:00:00.000Z"),
        fileChanges: [[3, 2]],
        userId: user.id,
      });

      await drainUntilQuiescent();
      const list = await branchReadService.listBranches(
        organizationId,
        LIST_QUERY
      );
      expect(new Set(list.items.map((item) => item.id))).toEqual(
        new Set([live, deleted])
      );
      expect(list.total).toBe(2);

      const analytics = await branchReadService.getBranchAnalytics(
        organizationId,
        LIST_QUERY
      );
      expect(analytics.activeBranchCount.value).toBe(1);

      expect(
        await branchReadService.getBranchDetail(organizationId, deleted)
      ).not.toBeNull();
    });
  });
});

function persistedPullRequestHeadAuthority(
  branchArtifactId: string,
  repositoryFullName: string
) {
  const authority = persistedGitHubRepositoryAuthority({
    githubRepoId: `repo-${branchArtifactId}`,
    fullName: repositoryFullName,
  });
  return {
    headRepositoryGithubId: authority.githubRepoId,
    headRepositoryFullName: authority.fullName,
    headRepositoryDefaultBranchName: authority.defaultBranchName,
    headRepositoryDefaultBranchAvailability:
      authority.defaultBranchAvailability,
    headRepositoryDefaultBranchCompleteness:
      authority.defaultBranchCompleteness,
    headRepositoryDefaultBranchReason: authority.defaultBranchReason,
    headRepositoryDefaultBranchSource: authority.defaultBranchSource,
    headRepositoryDefaultBranchMechanism: authority.defaultBranchMechanism,
    headRepositoryDefaultBranchTrigger: authority.defaultBranchTrigger,
    headRepositoryDefaultBranchCredentialType:
      authority.defaultBranchCredentialType,
    headRepositoryDefaultBranchCredentialOwnerId:
      authority.defaultBranchCredentialOwnerId,
    headRepositoryDefaultBranchObservationKey:
      authority.defaultBranchObservationKey,
    headRepositoryDefaultBranchObservedAt: authority.defaultBranchObservedAt,
    headRepositoryDefaultBranchEventAt: authority.defaultBranchEventAt,
  };
}

function createTestOrganization(): Promise<string> {
  return committedOrganizations.create();
}
