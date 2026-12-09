import { randomUUID } from "node:crypto";
import { BranchPushSource, LinkType } from "@repo/api/src/types/artifact";
import {
  BranchParticipationKind,
  BranchStatus,
} from "@repo/api/src/types/branch";
import { SessionArtifactLinkKind } from "@repo/api/src/types/session-artifact-link";
import { ArtifactType, withDb } from "@repo/database";
import { keys } from "@repo/database/keys";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { persistedGitHubRepositoryAuthority } from "@/__tests__/fixtures/repository-default-authority";
import {
  createCommittedTestOrganizationTracker,
  createTestUser,
  linkValidSessionToBranch,
} from "@/__tests__/utils/db-helpers";
import { branchReadService } from "./branch-read-service";

const hasDatabase = Boolean(keys().DATABASE_URL);
const describeIfDb = hasDatabase ? describe : describe.skip;
const organizations = createCommittedTestOrganizationTracker();

describeIfDb(
  "Branch detail cost past 5,000 eligible branches (ISS-15123)",
  () => {
    let organizationId: string;
    let detailBranchId: string;

    beforeAll(async () => {
      organizationId = await organizations.create();
      const user = await createTestUser(organizationId);
      await seedRepository(organizationId);
      const branchIds = Array.from({ length: BRANCH_COUNT }, () =>
        randomUUID()
      );
      await seedBranches(organizationId, branchIds);
      const [firstBranchId, ...otherBranchIds] = branchIds;
      detailBranchId = firstBranchId;
      const sessionId = await linkValidSessionToBranch({
        organizationId,
        userId: user.id,
        branchArtifactId: detailBranchId,
        label: "past-cap",
        sessionTimestamp: ACTIVITY_AT,
        cost: { estimatedCost: SESSION_COST_USD },
      });
      await linkSessionToBranches(organizationId, sessionId, otherBranchIds);
    });

    afterAll(async () => {
      await organizations.cleanup();
    });

    it("divides the session cost across every branch the session wrote", async () => {
      const detail = await branchReadService.getBranchDetail(
        organizationId,
        detailBranchId
      );

      expect(detail?.attributedCostUsd).toBeCloseTo(
        SESSION_COST_USD / BRANCH_COUNT,
        6
      );
    });
  }
);

const BRANCH_COUNT = 5001;
const SESSION_COST_USD = 5001;
const INSERT_CHUNK_SIZE = 1000;
const REPOSITORY = "acme/widgets";
const ACTIVITY_AT = new Date("2026-10-01T12:00:00.000Z");
/**
 * Draining 5,001 Branches' stored values does not fit the tier's 30s hook
 * budget, so the seed writes the eligibility gate's inputs directly.
 */
const METRIC_DENOMINATOR_ELIGIBLE = {
  hasWroteSession: true,
  verifiedPublication: true,
  repositoryAuthorityEligible: true,
};

async function seedBranches(
  organizationId: string,
  branchIds: readonly string[]
): Promise<void> {
  for (const chunk of chunked(branchIds)) {
    await withDb(async (db) => {
      await db.artifact.createMany({
        data: chunk.map((id) => ({
          id,
          organizationId,
          type: ArtifactType.BRANCH,
          name: `branch-${id}`,
          status: BranchStatus.Open,
          createdAt: ACTIVITY_AT,
          updatedAt: ACTIVITY_AT,
        })),
      });
      await db.branchDetail.createMany({
        data: chunk.map((id) => ({
          artifactId: id,
          organizationId,
          repositoryFullName: REPOSITORY,
          branchName: `branch-${id}`,
          firstPushedAt: ACTIVITY_AT,
          pushSource: BranchPushSource.Session,
          lastActivityAt: ACTIVITY_AT,
          ...METRIC_DENOMINATOR_ELIGIBLE,
        })),
      });
    });
  }
}

async function linkSessionToBranches(
  organizationId: string,
  sessionId: string,
  branchIds: readonly string[]
): Promise<void> {
  for (const chunk of chunked(branchIds)) {
    await withDb((db) =>
      db.artifactLink.createMany({
        data: chunk.map((targetId) => ({
          organizationId,
          sourceId: sessionId,
          targetId,
          linkType: LinkType.RelatesTo,
          branchParticipation: BranchParticipationKind.Wrote,
          metadata: { linkKind: SessionArtifactLinkKind.SessionBranch },
        })),
      })
    );
  }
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

function chunked<Value>(values: readonly Value[]): Value[][] {
  const chunks: Value[][] = [];
  for (let start = 0; start < values.length; start += INSERT_CHUNK_SIZE) {
    chunks.push(values.slice(start, start + INSERT_CHUNK_SIZE));
  }
  return chunks;
}
