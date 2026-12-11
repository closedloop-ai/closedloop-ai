import { GitHubPRState } from "@repo/api/src/types/github";
import { InsightsPeriod, InsightsScope } from "@repo/api/src/types/insights";
import {
  ArtifactRefMethod,
  SessionArtifactLinkKind,
  SessionPrRelationType,
} from "@repo/api/src/types/session-artifact-link";
import { Prisma } from "@repo/database";
import { keys } from "@repo/database/keys";
import { afterEach, describe, expect, it } from "vitest";
import {
  REPO_FULL_NAME,
  seedBranch,
  seedRepository,
  WINDOW_END,
  WINDOW_START,
} from "@/__tests__/integration/delivery-cross-surface-seed-helpers";
import {
  createCommittedTestOrganizationTracker,
  createTestUser,
} from "@/__tests__/utils/db-helpers";
import { readDeliveryPullRequestFacts } from "@/app/insights/delivery-pull-request-facts";
import { countDistinctMergedPrsFrom } from "@/app/insights/merged-pr-queries";
import { insightsService } from "@/app/insights/service";
import { collectMergedPrsForScope } from "@/lib/agent-session-delivery-metrics";
import type { SessionPopulation } from "@/lib/session-pr-links-sql";

const hasDatabase = Boolean(keys().DATABASE_URL);
const describeIfDb = hasDatabase ? describe : describe.skip;

const committedOrganizations = createCommittedTestOrganizationTracker();

afterEach(() => committedOrganizations.cleanup());

const NAMED_PR_NUMBER = 21;
const UNNAMED_PR_NUMBER = 22;
const NAMED_PR_MERGED_AT = new Date("2026-07-20T12:00:00.000Z");
const NAMED_PR_DAY = "2026-07-20";
const UNNAMED_PR_MERGED_AT = new Date("2026-07-05T12:00:00.000Z");
const NAMED_PR_ADDITIONS = 41;
const NAMED_PR_DELETIONS = 17;
const UNNAMED_PR_ADDITIONS = 900;
const UNNAMED_PR_DELETIONS = 900;

const NAMED_PR_IDENTITY = `${REPO_FULL_NAME}#${NAMED_PR_NUMBER}`;

type ReusedBranchReadout = {
  deliveryMergedPrKpi: number | null;
  deliveryMergedTrendDays: string[];
  dashboardFoldInWindow: number;
  dashboardFoldFromNamedLanding: number;
  sqlDistinctFromWindowStart: number;
  sqlDistinctFromNamedLanding: number;
  cardAdmittedIdentities: (string | null)[];
  cardMergedLoc: (number | null)[][];
};

const ONLY_THE_NAMED_PR: ReusedBranchReadout = {
  deliveryMergedPrKpi: 1,
  deliveryMergedTrendDays: [NAMED_PR_DAY],
  dashboardFoldInWindow: 1,
  dashboardFoldFromNamedLanding: 1,
  sqlDistinctFromWindowStart: 1,
  sqlDistinctFromNamedLanding: 1,
  cardAdmittedIdentities: [NAMED_PR_IDENTITY],
  cardMergedLoc: [[NAMED_PR_ADDITIONS, NAMED_PR_DELETIONS]],
};

const NO_ADMITTED_PR: ReusedBranchReadout = {
  deliveryMergedPrKpi: 0,
  deliveryMergedTrendDays: [],
  dashboardFoldInWindow: 0,
  dashboardFoldFromNamedLanding: 0,
  sqlDistinctFromWindowStart: 0,
  sqlDistinctFromNamedLanding: 0,
  cardAdmittedIdentities: [],
  cardMergedLoc: [],
};

describeIfDb("org-merged admission on a reused branch (ISS-8265)", () => {
  it("admits only the PR a command-derived prRefs link names", async () => {
    await committedOrganizations.run(async () => {
      const seeded = await seedReusedBranch({
        linkMetadata: {
          linkKind: SessionArtifactLinkKind.SessionPr,
          prRefs: [commandDerivedRef({ repositoryFullName: REPO_FULL_NAME })],
        },
      });
      expect(await readReusedBranchSurfaces(seeded)).toEqual(ONLY_THE_NAMED_PR);
    });
  });

  it("normalizes the repository on both sides of the identity comparison", async () => {
    await committedOrganizations.run(async () => {
      const seeded = await seedReusedBranch({
        linkMetadata: {
          linkKind: SessionArtifactLinkKind.SessionPr,
          prRefs: [
            commandDerivedRef({ repositoryFullName: "Acme/Delivery.git" }),
          ],
        },
      });
      expect(await readReusedBranchSurfaces(seeded)).toEqual(ONLY_THE_NAMED_PR);
    });
  });

  it("admits only the PR a LEGACY scalar link names", async () => {
    await committedOrganizations.run(async () => {
      const seeded = await seedReusedBranch({
        linkMetadata: {
          linkKind: SessionArtifactLinkKind.SessionPr,
          repositoryFullName: REPO_FULL_NAME,
          prNumber: NAMED_PR_NUMBER,
        },
      });
      expect(await readReusedBranchSurfaces(seeded)).toEqual(ONLY_THE_NAMED_PR);
    });
  });

  it("declares nothing when one prRefs entry is malformed", async () => {
    await committedOrganizations.run(async () => {
      const seeded = await seedReusedBranch({
        linkMetadata: {
          linkKind: SessionArtifactLinkKind.SessionPr,
          prRefs: [
            commandDerivedRef({ repositoryFullName: REPO_FULL_NAME }),
            { repositoryFullName: REPO_FULL_NAME, prNumber: "not-a-number" },
          ],
        },
      });
      expect(await readReusedBranchSurfaces(seeded)).toEqual(NO_ADMITTED_PR);
    });
  });

  it("refuses a PROSE-derived ref, which names a PR on the weakest evidence", async () => {
    await committedOrganizations.run(async () => {
      const seeded = await seedReusedBranch({
        linkMetadata: {
          linkKind: SessionArtifactLinkKind.SessionPr,
          prRefs: [
            {
              repositoryFullName: REPO_FULL_NAME,
              prNumber: NAMED_PR_NUMBER,
              relationTypes: [SessionPrRelationType.Referenced],
              method: ArtifactRefMethod.PrMentionInProse,
            },
          ],
        },
      });
      expect(await readReusedBranchSurfaces(seeded)).toEqual(NO_ADMITTED_PR);
    });
  });
});

describeIfDb("branch-arm admission reads the metadata contract", () => {
  it("admits a repo-less row through a well-formed session→branch link", async () => {
    await committedOrganizations.run(async () => {
      const seeded = await seedBranchArmOnlyBranch({
        linkKind: SessionArtifactLinkKind.SessionBranch,
      });
      expect(await readBranchArmSurfaces(seeded)).toEqual({
        deliveryMergedPrKpi: 1,
        dashboardFoldInWindow: 1,
        cardAdmittedBranchCount: 1,
      });
    });
  });

  it("refuses the same link when its prRefs is not an array", async () => {
    await committedOrganizations.run(async () => {
      const seeded = await seedBranchArmOnlyBranch({
        linkKind: SessionArtifactLinkKind.SessionBranch,
        prRefs: "not-an-array",
      });
      expect(await readBranchArmSurfaces(seeded)).toEqual({
        deliveryMergedPrKpi: 0,
        dashboardFoldInWindow: 0,
        cardAdmittedBranchCount: 0,
      });
    });
  });
});

async function seedBranchArmOnlyBranch(
  linkMetadata: Prisma.InputJsonObject
): Promise<SeededReusedBranch> {
  const organizationId = await committedOrganizations.create();
  const author = await createTestUser(organizationId);
  const repository = await seedRepository(organizationId);
  await seedBranch({
    organizationId,
    userId: author.id,
    ...repository,
    branchName: "branch-arm",
    prNumber: NAMED_PR_NUMBER,
    linkMetadata,
    pr: {
      prState: GitHubPRState.Merged,
      mergedAt: NAMED_PR_MERGED_AT,
      additions: NAMED_PR_ADDITIONS,
      deletions: NAMED_PR_DELETIONS,
      repoless: true,
      repositoryFullName: REPO_FULL_NAME,
    },
  });
  return { organizationId, userId: author.id };
}

async function readBranchArmSurfaces(seeded: SeededReusedBranch) {
  const orgScope = {
    organizationId: seeded.organizationId,
    userId: seeded.userId,
    scope: InsightsScope.Org,
  };
  const delivery = await insightsService.getDelivery(
    orgScope,
    InsightsPeriod.Month,
    WINDOW_END
  );
  const cards = await collectMergedPrsForScope(
    seeded.organizationId,
    orgSessionPopulation(seeded.organizationId)
  );
  return {
    deliveryMergedPrKpi:
      delivery.kpis.find((kpi) => kpi.key === "merged")?.value ?? null,
    dashboardFoldInWindow: await dashboardMergedPrs(
      orgScope,
      WINDOW_START,
      WINDOW_END
    ),
    cardAdmittedBranchCount: cards.mergedBranches.length,
  };
}

function commandDerivedRef(input: { repositoryFullName: string }) {
  return {
    repositoryFullName: input.repositoryFullName,
    prNumber: NAMED_PR_NUMBER,
    relationTypes: [SessionPrRelationType.Created],
    method: ArtifactRefMethod.PrCreateOutput,
  };
}

type SeededReusedBranch = { organizationId: string; userId: string };

async function seedReusedBranch(input: {
  linkMetadata: Prisma.InputJsonObject;
}): Promise<SeededReusedBranch> {
  const organizationId = await committedOrganizations.create();
  const author = await createTestUser(organizationId);
  const repository = await seedRepository(organizationId);
  await seedBranch({
    organizationId,
    userId: author.id,
    ...repository,
    branchName: "reused",
    prNumber: NAMED_PR_NUMBER,
    linkMetadata: input.linkMetadata,
    pr: {
      prState: GitHubPRState.Merged,
      mergedAt: NAMED_PR_MERGED_AT,
      additions: NAMED_PR_ADDITIONS,
      deletions: NAMED_PR_DELETIONS,
    },
    historicalPr: {
      prNumber: UNNAMED_PR_NUMBER,
      prState: GitHubPRState.Merged,
      mergedAt: UNNAMED_PR_MERGED_AT,
      additions: UNNAMED_PR_ADDITIONS,
      deletions: UNNAMED_PR_DELETIONS,
    },
  });
  return { organizationId, userId: author.id };
}

async function readReusedBranchSurfaces(
  seeded: SeededReusedBranch
): Promise<ReusedBranchReadout> {
  const orgScope = {
    organizationId: seeded.organizationId,
    userId: seeded.userId,
    scope: InsightsScope.Org,
  };
  const meScope = { ...orgScope, scope: InsightsScope.Me };
  const delivery = await insightsService.getDelivery(
    orgScope,
    InsightsPeriod.Month,
    WINDOW_END
  );
  const cards = await collectMergedPrsForScope(
    seeded.organizationId,
    orgSessionPopulation(seeded.organizationId)
  );
  return {
    deliveryMergedPrKpi:
      delivery.kpis.find((kpi) => kpi.key === "merged")?.value ?? null,
    deliveryMergedTrendDays: delivery.charts.prTrend.points
      .filter((point) => (point.values.merged ?? 0) > 0)
      .map((point) => point.date),
    dashboardFoldInWindow: await dashboardMergedPrs(
      orgScope,
      WINDOW_START,
      WINDOW_END
    ),
    dashboardFoldFromNamedLanding: await dashboardMergedPrs(
      orgScope,
      NAMED_PR_MERGED_AT,
      WINDOW_END
    ),
    sqlDistinctFromWindowStart: await countDistinctMergedPrsFrom(
      meScope,
      WINDOW_START
    ),
    sqlDistinctFromNamedLanding: await countDistinctMergedPrsFrom(
      meScope,
      NAMED_PR_MERGED_AT
    ),
    cardAdmittedIdentities: cards.mergedBranches.map(
      (branch) => branch.prIdentity
    ),
    cardMergedLoc: cards.prs.map((pr) => [pr.additions, pr.deletions]),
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

function orgSessionPopulation(organizationId: string): SessionPopulation {
  const idSql = Prisma.sql`
    SELECT sd.artifact_id AS id
    FROM session_detail sd
    JOIN artifacts a ON a.id = sd.artifact_id
    WHERE a.organization_id = ${organizationId}::uuid`;
  return {
    containsSql: (sessionId) => Prisma.sql`${sessionId} IN (${idSql})`,
  };
}
