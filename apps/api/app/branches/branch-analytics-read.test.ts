import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@repo/database", async () => {
  const { createDatabaseMockModule } = await import(
    "@/__tests__/fixtures/mock-modules"
  );
  return createDatabaseMockModule({
    ChecksStatus: { UNKNOWN: "UNKNOWN" },
  });
});

vi.mock("./branch-cohort-cost-facts", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("./branch-cohort-cost-facts")>();
  return { readCohortCostFacts: vi.fn(actual.readCohortCostFacts) };
});

vi.mock("./branch-cohort-pull-request-facts", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("./branch-cohort-pull-request-facts")>();
  return {
    readCohortPullRequestFacts: vi.fn(actual.readCohortPullRequestFacts),
  };
});

import {
  branchId,
  createMockDb,
  makeBranchRow,
  makeSessionLink,
  mockBranchCandidateIds,
  now,
  organizationId,
} from "@/__tests__/support/branches/branch-read-service.test-helpers";
import { mockWithDbCall, mockWithDbTx } from "@/__tests__/utils/db-helpers";
import { readBranchAnalytics } from "./branch-analytics-read";
import { readCohortCostFacts } from "./branch-cohort-cost-facts";
import { readCohortPullRequestFacts } from "./branch-cohort-pull-request-facts";
import { branchListEnrichmentFailureThrottle } from "./branch-list-enrichment";

/**
 * ISS-13945 #2: the cohort's PR and cost facts start on S1's candidate ids,
 * not after hydration. Hydration is held open until the facts reads have
 * started, so the read cannot finish unless they start first.
 */
describe("readBranchAnalytics metric facts start (ISS-13945)", () => {
  let mockDb: ReturnType<typeof createMockDb>;

  beforeEach(() => {
    branchListEnrichmentFailureThrottle.clear();
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(now);
    mockDb = createMockDb();
    mockWithDbCall(mockDb);
    mockWithDbTx(mockDb);
    mockDb.commitDetail.findMany.mockResolvedValue([]);
    mockDb.artifactLink.findMany.mockResolvedValue([
      makeSessionLink(branchId, "s-1", "4.00"),
    ]);
    mockBranchCandidateIds(mockDb, [branchId]);
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("starts the PR and cost facts on the candidates while hydration is still in flight", async () => {
    let releaseHydration: () => void = () => undefined;
    const hydration = new Promise<void>((resolve) => {
      releaseHydration = resolve;
    });
    let markHydrationRequested: () => void = () => undefined;
    const hydrationRequested = new Promise<void>((resolve) => {
      markHydrationRequested = resolve;
    });
    mockDb.artifact.findMany.mockImplementation(() => {
      markHydrationRequested();
      return hydration.then(() => [makeBranchRow({})]);
    });

    const read = readBranchAnalytics(organizationId, { limit: 50, offset: 0 });
    await hydrationRequested;
    await vi.waitFor(() => {
      expect(readCohortCostFacts).toHaveBeenCalledWith(
        organizationId,
        [branchId],
        expect.anything(),
        now
      );
      expect(readCohortPullRequestFacts).toHaveBeenCalledWith(
        organizationId,
        [branchId],
        expect.anything(),
        now
      );
    });
    releaseHydration();
    await read;

    // Hydration kept the candidate, so `settle` reused the started reads.
    expect(readCohortCostFacts).toHaveBeenCalledOnce();
    expect(readCohortPullRequestFacts).toHaveBeenCalledOnce();
  });
});
