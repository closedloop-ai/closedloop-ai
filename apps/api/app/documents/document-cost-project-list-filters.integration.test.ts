import { DocumentType } from "@repo/api/src/types/document";
import { projectArtifactBoardFilterSearch } from "@repo/api/src/types/project-artifact-board-page";
import { withDb } from "@repo/database";
import { keys } from "@repo/database/keys";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  read,
  type Seed,
  seedAllocation,
  seedBranchShare,
  seedDocument,
  seedProject,
  seedShare,
} from "@/__tests__/support/documents/scoped-cost-fixtures.test-db";
import {
  createCommittedTestOrganizationTracker,
  createTestUser,
} from "@/__tests__/utils/db-helpers";
import { ProjectListCostRejection } from "./document-cost-population";
import { documentCostScopeService } from "./document-cost-scope-service";

vi.mock("@/lib/attribution-evidence-policy-feature", async (importActual) => ({
  ...(await importActual<
    typeof import("@/lib/attribution-evidence-policy-feature")
  >()),
  isAttributionEvidenceEnabledForOrganization: vi.fn(async () => true),
}));

/**
 * ISS-14615 (review thread on PR #10234): a filtered All Artifacts project
 * view prices the branches its filters match beside the documents, so a
 * search matching a $4 document and a $6 branch costs $10 over 2 artifacts,
 * $5 each, not $4 over 2.
 */

const hasDatabase = Boolean(keys().DATABASE_URL);
const describeIfDb = hasDatabase ? describe : describe.skip;
const organizations = createCommittedTestOrganizationTracker();

afterEach(async () => {
  await organizations.cleanup();
});

describeIfDb("Project list filter cost scope (ISS-14615)", () => {
  it("prices the documents and branches the list filters match", async () => {
    const seed = await seedOrganization();
    const projectId = await seedProject(seed);
    const document = await seedPricedDocument(seed, projectId, 4);
    await rename(document.issueId, "apollo plan");
    const branch = await seedBranchShare(seed, projectId, "2026-10-01", 6);
    await rename(branch.branchId, "apollo-branch");
    const other = await seedPricedDocument(seed, projectId, 10);
    await rename(other.issueId, "zeus plan");
    const otherBranch = await seedBranchShare(seed, projectId, "2026-10-01", 3);
    await rename(otherBranch.branchId, "zeus-branch");

    const costs = await read(
      seed,
      {
        projectId,
        projectListFilters: projectArtifactBoardFilterSearch({
          slugOrTitle: "apollo",
        }),
      },
      {}
    );

    expect(costs.totalEstimatedCost).toBe(10);
    expect(costs.coverage?.documentCount).toBe(2);
  });

  it("prices a list filter that reads Branch statuses", async () => {
    const seed = await seedOrganization();
    const projectId = await seedProject(seed);
    const document = await seedPricedDocument(seed, projectId, 4);
    await rename(document.issueId, "apollo plan");
    const branch = await seedBranchShare(seed, projectId, "2026-10-01", 6);
    await rename(branch.branchId, "apollo-branch");

    const costs = await read(
      seed,
      {
        projectId,
        projectListFilters: projectArtifactBoardFilterSearch({
          hideCompletedItems: true,
          slugOrTitle: "apollo",
        }),
      },
      {}
    );

    expect(costs.totalEstimatedCost).toBe(10);
    expect(costs.coverage?.documentCount).toBe(2);
  });

  it("refuses the related sessions filter it has no gate for", async () => {
    const seed = await seedOrganization();
    const projectId = await seedProject(seed);
    const document = await seedPricedDocument(seed, projectId, 4);

    const result = await documentCostScopeService.read(
      seed.organizationId,
      seed.userId,
      {
        artifactIds: [],
        scope: {
          projectId,
          projectListFilters: projectArtifactBoardFilterSearch({
            relatedSessionIds: [document.sessionId],
          }),
        },
      }
    );

    expect(result).toEqual({
      ok: false,
      error: ProjectListCostRejection.InvalidFilters,
    });
  });
});

async function seedOrganization(): Promise<Seed> {
  const organizationId = await organizations.create();
  const user = await createTestUser(organizationId);
  return { organizationId, userId: user.id };
}

async function seedPricedDocument(
  seed: Seed,
  projectId: string,
  dollars: number
) {
  const document = await seedDocument(
    seed,
    DocumentType.ImplementationPlan,
    projectId
  );
  await seedAllocation(seed.organizationId, document.sessionId);
  await seedShare(seed, document, "2026-10-01", dollars);
  return document;
}

function rename(artifactId: string, name: string) {
  return withDb((db) =>
    db.artifact.update({ where: { id: artifactId }, data: { name } })
  );
}
