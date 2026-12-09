import { randomUUID } from "node:crypto";
import { LinkType } from "@repo/api/src/types/artifact";
import { GitHubPRState } from "@repo/api/src/types/github";
import { InsightsPeriod, InsightsScope } from "@repo/api/src/types/insights";
import { SessionArtifactLinkKind } from "@repo/api/src/types/session-artifact-link";
import { MilestoneKind } from "@repo/api/src/types/user";
import { withDb } from "@repo/database";
import { keys } from "@repo/database/keys";
import { afterEach, describe, expect, it } from "vitest";
import {
  AFTER_WINDOW_MERGED_AT,
  BEFORE_WINDOW_MERGED_AT,
  IN_WINDOW_MERGED_AT,
  REPO_FULL_NAME,
  seedBranch,
  seedRepository,
  WINDOW_END,
  WINDOW_START,
} from "@/__tests__/integration/delivery-cross-surface-seed-helpers";
import {
  createCommittedTestOrganizationTracker,
  createTestSessionDetail,
  createTestUser,
} from "@/__tests__/utils/db-helpers";
import { branchReadService } from "@/app/branches/branch-read-service";
import { readDeliveryPullRequestFacts } from "@/app/insights/delivery-pull-request-facts";
import {
  fetchBranchesWithoutPrBuckets,
  readBranchListPopulationIds,
} from "@/app/insights/insights-branch-population";
import { countDistinctMergedPrsFrom } from "@/app/insights/merged-pr-queries";
import { insightsService } from "@/app/insights/service";
import {
  PR_LANDED_THRESHOLDS,
  userProfileService,
} from "@/app/users/user-profile-service";

const hasDatabase = Boolean(keys().DATABASE_URL);
const describeIfDb = hasDatabase ? describe : describe.skip;

const committedOrganizations = createCommittedTestOrganizationTracker();

afterEach(() => committedOrganizations.cleanup());

const OPEN_ENDED_WINDOW_END = new Date("2099-12-31T23:59:59.999Z");

const LANDED_ADDITIONS = 613;
const LANDED_DELETIONS = 407;

describeIfDb("delivery cross-surface read-path invariant (ISS-8151)", () => {
  it("counts one session-linked merged PR on all four delivery surfaces", async () => {
    await committedOrganizations.run(async () => {
      const organizationId = await committedOrganizations.create();
      const author = await createTestUser(organizationId);
      const repository = await seedRepository(organizationId);

      await seedBranch({
        organizationId,
        userId: author.id,
        ...repository,
        branchName: "landed",
        prNumber: 1,
        pr: {
          prState: GitHubPRState.Merged,
          mergedAt: IN_WINDOW_MERGED_AT,
          additions: LANDED_ADDITIONS,
          deletions: LANDED_DELETIONS,
        },
      });
      await seedBranch({
        organizationId,
        userId: author.id,
        ...repository,
        branchName: "open",
        prNumber: 2,
        pr: {
          prState: GitHubPRState.Open,
          mergedAt: null,
          additions: 10,
          deletions: 10,
        },
      });
      await seedBranch({
        organizationId,
        userId: author.id,
        ...repository,
        branchName: "stale-merge",
        prNumber: 3,
        pr: {
          prState: GitHubPRState.Merged,
          mergedAt: BEFORE_WINDOW_MERGED_AT,
          additions: 20,
          deletions: 20,
        },
      });
      await seedBranch({
        organizationId,
        userId: author.id,
        ...repository,
        branchName: "after-window",
        prNumber: 5,
        pr: {
          prState: GitHubPRState.Merged,
          mergedAt: AFTER_WINDOW_MERGED_AT,
          additions: 30,
          deletions: 30,
        },
      });
      await seedBranch({
        organizationId,
        userId: author.id,
        ...repository,
        branchName: "bare",
        prNumber: 4,
      });
      await seedBranch({
        organizationId,
        userId: author.id,
        ...repository,
        branchName: "superseded",
        prNumber: 8,
        pr: {
          prState: GitHubPRState.Open,
          mergedAt: null,
          additions: 50,
          deletions: 50,
        },
        historicalPr: {
          prNumber: 7,
          prState: GitHubPRState.Merged,
          mergedAt: IN_WINDOW_MERGED_AT,
          additions: 60,
          deletions: 60,
        },
      });
      await seedBranch({
        organizationId,
        userId: author.id,
        ...repository,
        branchName: "reused-unadmitted",
        prNumber: 13,
        pr: {
          prState: GitHubPRState.Open,
          mergedAt: null,
          additions: 110,
          deletions: 110,
        },
        historicalPr: {
          prNumber: 14,
          prState: GitHubPRState.Merged,
          mergedAt: IN_WINDOW_MERGED_AT,
          additions: 120,
          deletions: 120,
        },
        linkedPrNumbers: [13],
      });
      await seedBranch({
        organizationId,
        userId: author.id,
        ...repository,
        branchName: "twin-adopted",
        prNumber: 9,
        pr: {
          prState: GitHubPRState.Merged,
          mergedAt: IN_WINDOW_MERGED_AT,
          additions: 70,
          deletions: 70,
          repositoryFullName: REPO_FULL_NAME,
          githubId: `gh-twin-${randomUUID().slice(0, 8)}`,
        },
      });
      await seedBranch({
        organizationId,
        userId: author.id,
        ...repository,
        branchName: "twin-repoless",
        prNumber: 9,
        pr: {
          prState: GitHubPRState.Merged,
          mergedAt: IN_WINDOW_MERGED_AT,
          additions: 70,
          deletions: 70,
          repositoryFullName: REPO_FULL_NAME,
          repoless: true,
        },
      });
      const otherAuthor = await createTestUser(organizationId);
      await seedBranch({
        organizationId,
        userId: otherAuthor.id,
        ...repository,
        branchName: "other-author",
        prNumber: 6,
        pr: {
          prState: GitHubPRState.Merged,
          mergedAt: IN_WINDOW_MERGED_AT,
          additions: 40,
          deletions: 40,
        },
      });
      await seedBranch({
        organizationId,
        userId: author.id,
        ...repository,
        branchName: "genesis",
        prNumber: 10,
        unlinked: true,
        pr: {
          prState: GitHubPRState.Merged,
          mergedAt: IN_WINDOW_MERGED_AT,
          additions: 80,
          deletions: 80,
          unverified: true,
        },
      });
      const webhookUnlinkedBranchId = await seedBranch({
        organizationId,
        userId: author.id,
        ...repository,
        branchName: "webhook-unlinked",
        prNumber: 12,
        unlinked: true,
        pr: {
          prState: GitHubPRState.Merged,
          mergedAt: IN_WINDOW_MERGED_AT,
          additions: 100,
          deletions: 100,
          githubId: `gh-hook-${randomUUID().slice(0, 8)}`,
        },
      });
      const foreignOrganizationId = await committedOrganizations.create();
      const foreignUser = await createTestUser(foreignOrganizationId);
      const foreignSessionArtifactId = await createTestSessionDetail({
        organizationId: foreignOrganizationId,
        userId: foreignUser.id,
        label: "foreign-org-session",
      });
      await withDb((db) =>
        db.artifactLink.create({
          data: {
            organizationId,
            sourceId: foreignSessionArtifactId,
            targetId: webhookUnlinkedBranchId,
            linkType: LinkType.RelatesTo,
            metadata: { linkKind: SessionArtifactLinkKind.SessionPr },
          },
        })
      );
      await seedBranch({
        organizationId,
        userId: author.id,
        ...repository,
        branchName: "healing",
        prNumber: 11,
        withoutPointer: true,
        pr: {
          prState: GitHubPRState.Merged,
          mergedAt: IN_WINDOW_MERGED_AT,
          additions: 90,
          deletions: 90,
        },
      });

      const surfaces = await readAllFourSurfaces(organizationId, author.id);

      expect(surfaces).toEqual({
        branchCardLoc: {
          landed: { additions: LANDED_ADDITIONS, deletions: LANDED_DELETIONS },
          open: { additions: 10, deletions: 10 },
          "stale-merge": { additions: 20, deletions: 20 },
          "after-window": { additions: 30, deletions: 30 },
          superseded: { additions: 50, deletions: 50 },
          "reused-unadmitted": { additions: 110, deletions: 110 },
          "twin-adopted": { additions: 70, deletions: 70 },
          "twin-repoless": { additions: 70, deletions: 70 },
          "other-author": { additions: 40, deletions: 40 },
          healing: { additions: 90, deletions: 90 },
          bare: { additions: null, deletions: null },
        },
        hasPrBreakdown: { hasPr: 10, noPr: 1 },
        profilePrsLanded: 5,
        insightsDistinctMergedPrsFromWindowStartMe: 5,
        dashboardMergedPrsFromWindowStartMe: 5,
        dashboardMergedPrsFromWindowStartOrg: 6,
        dashboardMergedPrsInWindowOrg: 5,
        deliveryMergedPrKpi: 5,
      });
    });
  });

  it("computes the PR-landed milestone crossing in landing order, one landing per pull request", async () => {
    await committedOrganizations.run(async () => {
      const organizationId = await committedOrganizations.create();
      const author = await createTestUser(organizationId);
      const repository = await seedRepository(organizationId);

      const lastLanding = new Date("2026-10-15T12:00:00.000Z");
      await seedBranch({
        organizationId,
        userId: author.id,
        ...repository,
        branchName: "created-first-lands-last",
        prNumber: 30,
        pr: {
          prState: GitHubPRState.Merged,
          mergedAt: lastLanding,
          additions: 1,
          deletions: 1,
        },
      });
      const twinLanding = new Date("2026-02-20T12:00:00.000Z");
      await seedBranch({
        organizationId,
        userId: author.id,
        ...repository,
        branchName: "twin-adopted-milestone",
        prNumber: 48,
        pr: {
          prState: GitHubPRState.Merged,
          mergedAt: twinLanding,
          additions: 1,
          deletions: 1,
          repositoryFullName: REPO_FULL_NAME,
          githubId: `gh-twin-m-${randomUUID().slice(0, 8)}`,
        },
      });
      await seedBranch({
        organizationId,
        userId: author.id,
        ...repository,
        branchName: "twin-repoless-milestone",
        prNumber: 48,
        pr: {
          prState: GitHubPRState.Merged,
          mergedAt: twinLanding,
          additions: 1,
          deletions: 1,
          repositoryFullName: REPO_FULL_NAME,
          repoless: true,
        },
      });
      for (let i = 0; i < PR_LANDED_THRESHOLDS[0] - 2; i++) {
        await seedBranch({
          organizationId,
          userId: author.id,
          ...repository,
          branchName: `landing-${i}`,
          prNumber: 40 + i,
          pr: {
            prState: GitHubPRState.Merged,
            mergedAt: new Date(Date.UTC(2026, 1, i + 1, 12)),
            additions: 1,
            deletions: 1,
          },
        });
      }

      const { milestones } = await userProfileService.getUserProfileMilestones(
        author.id,
        organizationId
      );
      const prMilestones = milestones.filter(
        (milestone) => milestone.kind === MilestoneKind.PrsLanded
      );
      expect(prMilestones).toEqual([
        {
          kind: MilestoneKind.PrsLanded,
          threshold: PR_LANDED_THRESHOLDS[0],
          earnedAt: lastLanding,
        },
      ]);
    });
  });

  it("drops the record from every merged-PR surface when its PR is not merged", async () => {
    await committedOrganizations.run(async () => {
      const organizationId = await committedOrganizations.create();
      const author = await createTestUser(organizationId);
      const repository = await seedRepository(organizationId);

      await seedBranch({
        organizationId,
        userId: author.id,
        ...repository,
        branchName: "landed",
        prNumber: 1,
        pr: {
          prState: GitHubPRState.Open,
          mergedAt: null,
          additions: LANDED_ADDITIONS,
          deletions: LANDED_DELETIONS,
        },
      });

      const surfaces = await readAllFourSurfaces(organizationId, author.id);

      expect(surfaces).toEqual({
        branchCardLoc: {
          landed: { additions: LANDED_ADDITIONS, deletions: LANDED_DELETIONS },
        },
        hasPrBreakdown: { hasPr: 1, noPr: 0 },
        profilePrsLanded: 0,
        insightsDistinctMergedPrsFromWindowStartMe: 0,
        dashboardMergedPrsFromWindowStartMe: 0,
        dashboardMergedPrsFromWindowStartOrg: 0,
        dashboardMergedPrsInWindowOrg: 0,
        deliveryMergedPrKpi: 0,
      });
    });
  });
});

type DeliverySurfaceReadout = {
  branchCardLoc: Record<
    string,
    { additions: number | null; deletions: number | null }
  >;
  hasPrBreakdown: { hasPr: number; noPr: number };
  profilePrsLanded: number;
  dashboardMergedPrsInWindowOrg: number;
  dashboardMergedPrsFromWindowStartMe: number;
  insightsDistinctMergedPrsFromWindowStartMe: number;
  dashboardMergedPrsFromWindowStartOrg: number;
  deliveryMergedPrKpi: number;
};

async function readAllFourSurfaces(
  organizationId: string,
  userId: string
): Promise<DeliverySurfaceReadout> {
  const list = await branchReadService.listBranches(organizationId, {
    limit: 50,
    offset: 0,
  });
  const branchCardLoc: DeliverySurfaceReadout["branchCardLoc"] = {};
  for (const item of list.items) {
    branchCardLoc[item.branchName] = {
      additions: item.additions,
      deletions: item.deletions,
    };
  }

  const populationIds = await readBranchListPopulationIds(organizationId, {
    startDate: WINDOW_START,
    endDate: WINDOW_END,
    evaluationNow: WINDOW_END,
  });
  const buckets = await fetchBranchesWithoutPrBuckets(populationIds, {
    organizationId,
  });
  const bucketValue = (key: string) =>
    buckets.find((bucket) => bucket.key === key)?.value ?? -1;

  const headline = await userProfileService.getUserProfileHeadline(
    userId,
    organizationId,
    WINDOW_START
  );

  const orgScope = { organizationId, userId, scope: InsightsScope.Org };
  const meScope = { organizationId, userId, scope: InsightsScope.Me };
  const dashboardMergedPrsInWindowOrg = await dashboardMergedPrs(
    orgScope,
    WINDOW_START,
    WINDOW_END
  );
  const dashboardMergedPrsFromWindowStartMe = await dashboardMergedPrs(
    meScope,
    WINDOW_START,
    OPEN_ENDED_WINDOW_END
  );
  const insightsDistinctMergedPrsFromWindowStartMe =
    await countDistinctMergedPrsFrom(meScope, WINDOW_START);
  const dashboardMergedPrsFromWindowStartOrg = await dashboardMergedPrs(
    orgScope,
    WINDOW_START,
    OPEN_ENDED_WINDOW_END
  );

  const delivery = await insightsService.getDelivery(
    orgScope,
    InsightsPeriod.Month,
    WINDOW_END
  );
  const deliveryMergedPrKpi =
    delivery.kpis.find((stat) => stat.key === "merged")?.value ?? -1;

  return {
    branchCardLoc,
    hasPrBreakdown: {
      hasPr: bucketValue("has-pr"),
      noPr: bucketValue("no-pr"),
    },
    profilePrsLanded: headline.totalPRsLanded,
    insightsDistinctMergedPrsFromWindowStartMe,
    dashboardMergedPrsInWindowOrg,
    dashboardMergedPrsFromWindowStartMe,
    dashboardMergedPrsFromWindowStartOrg,
    deliveryMergedPrKpi,
  };
}

async function dashboardMergedPrs(
  scope: Parameters<typeof readDeliveryPullRequestFacts>[0],
  start: Date,
  end: Date
): Promise<number> {
  return (
    await readDeliveryPullRequestFacts(scope, {
      start,
      end,
      priorStart: null,
      priorEnd: start,
    })
  ).merged;
}
