import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@repo/database", async () => {
  const { createDatabaseMockModule } = await import(
    "../../__tests__/fixtures/mock-modules"
  );
  return createDatabaseMockModule({
    ChecksStatus: { UNKNOWN: "UNKNOWN" },
  });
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
import {
  getMockWithDb,
  mockWithDbCall,
  mockWithDbTx,
} from "../../__tests__/utils/db-helpers";
import { branchReadService } from "./branch-read-service";

afterEach(() => {
  vi.useRealTimers();
});

function sessionWithMode(
  sessionId: string,
  cost: string,
  billingMode: string | null
) {
  return makeSessionLink(
    branchId,
    sessionId,
    cost,
    null,
    null,
    null,
    {},
    billingMode
  );
}

describe("getBranchUsage billing-ledger split (ISS-5445)", () => {
  getMockWithDb();
  let mockDb: ReturnType<typeof createMockDb>;

  beforeEach(() => {
    vi.clearAllMocks();
    vi.useFakeTimers();
    vi.setSystemTime(now);
    mockDb = createMockDb();
    mockWithDbCall(mockDb);
    mockWithDbTx(mockDb);
    mockDb.commitDetail.findMany.mockResolvedValue([]);
    mockBranchCandidateIds(mockDb, [branchId]);
    mockDb.artifact.findMany.mockResolvedValue([makeBranchRow()]);
  });

  it("splits subscription vs API spend from billingMode on the production usage path", async () => {
    mockDb.artifactLink.findMany.mockResolvedValue([
      sessionWithMode("s-pro", "10.00", "pro"),
      sessionWithMode("s-api", "2.00", "api"),
      sessionWithMode("s-legacy", "1.00", null),
      sessionWithMode("s-opencode-legacy", "5.00", "opencode"),
    ]);

    const response = await branchReadService.getBranchUsage(organizationId, {
      limit: 50,
      offset: 0,
    });

    expect(response.subscriptionEstimatedCost).toBeCloseTo(10, 10);
    expect(response.apiEstimatedCost).toBeCloseTo(2, 10);
    expect(response.totalEstimatedCost).toBeCloseTo(18, 10);
    expect(
      response.totalEstimatedCost -
        response.subscriptionEstimatedCost -
        response.apiEstimatedCost
    ).toBeCloseTo(6, 10);
  });

  it("classifies an unrecognized mode from a newer peer as unknown, never as spend", async () => {
    mockDb.artifactLink.findMany.mockResolvedValue([
      sessionWithMode("s-future", "9.00", "anthropic_flex_2027"),
      sessionWithMode("s-literal-unknown", "3.00", "unknown"),
    ]);

    const response = await branchReadService.getBranchUsage(organizationId, {
      limit: 50,
      offset: 0,
    });

    expect(response.subscriptionEstimatedCost).toBe(0);
    expect(response.apiEstimatedCost).toBe(0);
    expect(response.totalEstimatedCost).toBeCloseTo(12, 10);
  });

  it("counts a session linked to several branches once in each ledger bucket", async () => {
    const secondBranchId = "33333333-3333-4333-8333-333333333333";
    mockBranchCandidateIds(mockDb, [branchId, secondBranchId]);
    mockDb.artifact.findMany.mockResolvedValue([
      makeBranchRow({ id: branchId }),
      makeBranchRow({ id: secondBranchId }),
    ]);
    mockDb.artifactLink.findMany.mockResolvedValue([
      sessionWithMode("s-shared", "10.00", "pro"),
      makeSessionLink(
        secondBranchId,
        "s-shared",
        "10.00",
        null,
        null,
        null,
        {},
        "pro"
      ),
    ]);

    const response = await branchReadService.getBranchUsage(organizationId, {
      limit: 50,
      offset: 0,
    });

    expect(response.subscriptionEstimatedCost).toBeCloseTo(10, 10);
    expect(response.totalEstimatedCost).toBeCloseTo(10, 10);
    expect(response.apiEstimatedCost).toBe(0);
  });
});
