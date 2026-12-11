import { BranchPushSource } from "@repo/api/src/types/artifact";
import { BranchStatus } from "@repo/api/src/types/branch";
import type { SessionCostAggregate } from "@repo/api/src/types/session-cost-aggregate";
import { ArtifactType, withDb } from "@repo/database";
import { keys } from "@repo/database/keys";
import { afterEach, describe, expect, it, vi } from "vitest";
import { persistedGitHubRepositoryAuthority } from "@/__tests__/fixtures/repository-default-authority";
import { drainUntilQuiescent } from "@/__tests__/support/stored-values/drain-until-quiescent";
import {
  createCommittedTestOrganizationTracker,
  createTestUser,
  linkValidSessionToBranch,
} from "@/__tests__/utils/db-helpers";
import { branchReadService } from "./branch-read-service";

const mocks = vi.hoisted(() => ({
  readBranchAttributedSessionCost: vi.fn(),
}));

vi.mock("./branch-attributed-session-cost", () => ({
  readBranchAttributedSessionCost: mocks.readBranchAttributedSessionCost,
}));

/**
 * ISS-14615: the Branches analytics read is the production caller of the
 * attributed-cost census. `branch-attributed-session-cost.integration.test.ts`
 * pins the census itself; this pins that the read asks it for the cohort and
 * carries the answer onto the response.
 */

const hasDatabase = Boolean(keys().DATABASE_URL);
const describeIfDb = hasDatabase ? describe : describe.skip;
const organizations = createCommittedTestOrganizationTracker();

afterEach(async () => {
  mocks.readBranchAttributedSessionCost.mockReset();
  await organizations.cleanup();
});

describeIfDb(
  "Branches analytics attributed session cost wiring (ISS-14615)",
  () => {
    it("asks the census for the cohort and spreads its answer onto the response", async () => {
      const organizationId = await organizations.create();
      const query = { limit: 50, offset: 0 };
      mocks.readBranchAttributedSessionCost.mockResolvedValue(CENSUS);

      const analytics = await branchReadService.getBranchAnalytics(
        organizationId,
        query
      );

      expect(mocks.readBranchAttributedSessionCost).toHaveBeenCalledOnce();
      expect(mocks.readBranchAttributedSessionCost).toHaveBeenCalledWith(
        organizationId,
        [],
        expect.objectContaining(query)
      );
      expect(analytics.attributedSessionCost).toEqual(CENSUS);
    });

    it("asks for the date window's matched rows, not the undated cohort", async () => {
      const organizationId = await organizations.create();
      await seedRepository(organizationId);
      const inWindow = await seedBranch(organizationId, "in-window", IN_WINDOW);
      await seedBranch(organizationId, "before-window", BEFORE_WINDOW);
      const query = {
        limit: 50,
        offset: 0,
        startDate: WINDOW_START,
        endDate: WINDOW_END,
      };
      mocks.readBranchAttributedSessionCost.mockResolvedValue(CENSUS);
      await drainUntilQuiescent();

      await branchReadService.getBranchAnalytics(organizationId, query);

      expect(mocks.readBranchAttributedSessionCost).toHaveBeenCalledWith(
        organizationId,
        [inWindow],
        expect.objectContaining(query)
      );
    });

    it("omits the field when the census read is unavailable", async () => {
      const organizationId = await organizations.create();
      mocks.readBranchAttributedSessionCost.mockResolvedValue(undefined);

      const analytics = await branchReadService.getBranchAnalytics(
        organizationId,
        { limit: 50, offset: 0 }
      );

      expect(mocks.readBranchAttributedSessionCost).toHaveBeenCalledOnce();
      expect(analytics).not.toHaveProperty("attributedSessionCost");
    });
  }
);

const CENSUS: SessionCostAggregate = {
  measuredCount: 2,
  populationCount: 3,
  totalUsd: 9.5,
};

const REPOSITORY = "acme/widgets";
const WINDOW_START = new Date("2026-09-20T00:00:00.000Z");
const WINDOW_END = new Date("2026-10-05T00:00:00.000Z");
const IN_WINDOW = new Date("2026-10-01T12:00:00.000Z");
const BEFORE_WINDOW = new Date("2026-06-01T12:00:00.000Z");

async function seedBranch(
  organizationId: string,
  branchName: string,
  activityAt: Date
): Promise<string> {
  const user = await createTestUser(organizationId);
  const branchId = await withDb(async (db) => {
    const artifact = await db.artifact.create({
      data: {
        organizationId,
        type: ArtifactType.BRANCH,
        name: branchName,
        status: BranchStatus.Open,
        createdAt: activityAt,
        updatedAt: activityAt,
      },
      select: { id: true },
    });
    await db.branchDetail.create({
      data: {
        artifactId: artifact.id,
        organizationId,
        repositoryFullName: REPOSITORY,
        branchName,
        firstPushedAt: activityAt,
        pushSource: BranchPushSource.Session,
        lastActivityAt: activityAt,
      },
      select: { artifactId: true },
    });
    return artifact.id;
  });
  await linkValidSessionToBranch({
    organizationId,
    userId: user.id,
    branchArtifactId: branchId,
    label: branchName,
    sessionTimestamp: activityAt,
    cost: { estimatedCost: 1 },
  });
  return branchId;
}

function seedRepository(organizationId: string) {
  return withDb((db) =>
    db.publicRepository.create({
      data: {
        organizationId,
        ...persistedGitHubRepositoryAuthority({
          githubRepoId: `public-${organizationId}`,
          fullName: REPOSITORY,
        }),
        owner: "acme",
        name: "widgets",
        htmlUrl: `https://github.com/${REPOSITORY}`,
      },
      select: { id: true },
    })
  );
}
