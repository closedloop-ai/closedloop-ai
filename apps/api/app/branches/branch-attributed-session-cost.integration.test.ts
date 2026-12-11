import { DocumentType } from "@repo/api/src/types/document";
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
import { readBranchAttributedSessionCost } from "./branch-attributed-session-cost";

vi.mock("@/lib/attribution-evidence-policy-feature", async (importActual) => ({
  ...(await importActual<
    typeof import("@/lib/attribution-evidence-policy-feature")
  >()),
  isAttributionEvidenceEnabledForOrganization: vi.fn(async () => true),
}));

/**
 * ISS-14615: the Branches card and the Project Branches tab read the same
 * stored-share census (ISS-13559) over branch recipients, against real
 * Postgres. One session's split puts part of its spend on a document; only
 * the branch share is a branch's attributed cost.
 */

const hasDatabase = Boolean(keys().DATABASE_URL);
const describeIfDb = hasDatabase ? describe : describe.skip;
const organizations = createCommittedTestOrganizationTracker();

afterEach(async () => {
  await organizations.cleanup();
});

describeIfDb("Branch attributed session cost (ISS-14615)", () => {
  it("sums the cohort's branch shares and nothing attributed elsewhere", async () => {
    const seed = await seedOrganization();
    const projectId = await seedProject(seed);
    const first = await seedBranchShare(seed, projectId, "2026-10-01", 7);
    const second = await seedBranchShare(seed, projectId, "2026-10-01", 2.5);
    const plan = await seedDocument(
      seed,
      DocumentType.ImplementationPlan,
      projectId
    );
    await seedAllocation(seed.organizationId, plan.sessionId);
    await seedShare(seed, plan, "2026-10-01", 40);

    expect(
      await readBranchAttributedSessionCost(
        seed.organizationId,
        [first.branchId, second.branchId],
        {}
      )
    ).toEqual({ measuredCount: 2, populationCount: 2, totalUsd: 9.5 });
  });

  it("counts only the window's spend days", async () => {
    const seed = await seedOrganization();
    const projectId = await seedProject(seed);
    const inside = await seedBranchShare(seed, projectId, "2026-10-01", 7);
    const outside = await seedBranchShare(seed, projectId, "2026-09-01", 3);

    expect(
      await readBranchAttributedSessionCost(
        seed.organizationId,
        [inside.branchId, outside.branchId],
        {
          startDate: new Date("2026-09-20T00:00:00.000Z"),
          endDate: new Date("2026-10-02T00:00:00.000Z"),
        }
      )
    ).toEqual({ measuredCount: 2, populationCount: 2, totalUsd: 7 });
  });

  it("reports the known subtotal beside an unpriced branch share", async () => {
    const seed = await seedOrganization();
    const projectId = await seedProject(seed);
    const priced = await seedBranchShare(seed, projectId, "2026-10-01", 7);
    const unpriced = await seedBranchShare(seed, projectId, "2026-10-01", null);

    expect(
      await readBranchAttributedSessionCost(
        seed.organizationId,
        [priced.branchId, unpriced.branchId],
        {}
      )
    ).toEqual({
      measuredCount: 1,
      measuredSubsetTotalUsd: 7,
      populationCount: 2,
    });
  });

  it("states a measured zero for an empty cohort", async () => {
    const seed = await seedOrganization();

    expect(
      await readBranchAttributedSessionCost(seed.organizationId, [], {})
    ).toEqual({ measuredCount: 0, populationCount: 0, totalUsd: 0 });
  });

  it("prices a project's Branches tab without its documents", async () => {
    const seed = await seedOrganization();
    const projectId = await seedProject(seed);
    await seedBranchShare(seed, projectId, "2026-10-01", 7);
    const plan = await seedDocument(
      seed,
      DocumentType.ImplementationPlan,
      projectId
    );
    await seedAllocation(seed.organizationId, plan.sessionId);
    await seedShare(seed, plan, "2026-10-01", 5);

    const branchesOnly = await read(
      seed,
      { branchesOnly: true, projectId },
      {}
    );

    expect(branchesOnly.totalEstimatedCost).toBe(7);
    expect(branchesOnly.coverage?.documentCount).toBe(1);
  });
});

async function seedOrganization(): Promise<Seed> {
  const organizationId = await organizations.create();
  const user = await createTestUser(organizationId);
  return { organizationId, userId: user.id };
}
