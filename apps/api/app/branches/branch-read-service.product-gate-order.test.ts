import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@repo/database", async () => {
  const { createDatabaseMockModule } = await import(
    "../../__tests__/fixtures/mock-modules"
  );
  return createDatabaseMockModule({ ChecksStatus: { UNKNOWN: "UNKNOWN" } });
});

vi.mock("@repo/github", async () => {
  const actual =
    await vi.importActual<typeof import("@repo/github")>("@repo/github");
  return { ...actual, getSinglePullRequestWithProviderResult: vi.fn() };
});

vi.mock("@/app/agent-sessions/service", () => ({
  agentSessionsService: { findSessionDetail: vi.fn() },
}));

vi.mock("./tier2-targeted-branch-refresh", () => ({
  isTier2BranchPullRequestRefreshInFlight: vi.fn(() => false),
  refreshResponseFromTier2Outcome: vi.fn(),
  refreshTier2BranchPullRequestOnRead: vi.fn(),
  refreshTier2TargetedBranchPullRequest: vi.fn(),
  shouldRefreshTier2BranchPullRequestOnRead: vi.fn(() => false),
}));

import { tokenEventStatements } from "@/__tests__/support/branches/activity-attribution-mock";
import {
  branchId,
  createMockDb,
  makeBranchRow,
  makeSessionLink,
  mockBranchCandidateIds,
  organizationId,
  renderSql,
} from "@/__tests__/support/branches/branch-read-service.test-helpers";
import { mockWithDbCall, mockWithDbTx } from "../../__tests__/utils/db-helpers";
import { branchReadService } from "./branch-read-service";

describe("branchReadService detail Product gate ordering", () => {
  let mockDb: ReturnType<typeof createMockDb>;

  beforeEach(() => {
    vi.clearAllMocks();
    mockDb = createMockDb();
    mockWithDbCall(mockDb);
    mockWithDbTx(mockDb);
    mockDb.commitDetail.findMany.mockResolvedValue([]);
  });

  function seedLinkedSessionDetail() {
    mockDb.artifact.findFirst.mockResolvedValue(makeBranchRow());
    mockDb.artifactLink.findMany
      .mockResolvedValueOnce([makeSessionLink(branchId, "s1", "1.00")])
      .mockResolvedValueOnce([{ sourceId: "s1", targetId: branchId }]);
  }

  it("returns null before the divisor pager and activity reads when the gate fails", async () => {
    mockBranchCandidateIds(mockDb, [branchId]);
    mockBranchCandidateIds(mockDb, [branchId]);
    mockBranchCandidateIds(mockDb, []);
    seedLinkedSessionDetail();

    const detail = await branchReadService.getBranchDetail(
      organizationId,
      branchId
    );

    expect(detail).toBeNull();
    expect(mockDb.artifactLink.findMany).toHaveBeenCalledTimes(1);
    expect(tokenEventStatements(mockDb, renderSql)).toHaveLength(0);
  });

  it("still runs the divisor pager and activity reads when the gate passes", async () => {
    mockBranchCandidateIds(mockDb, [branchId]);
    mockBranchCandidateIds(mockDb, [branchId]);
    mockBranchCandidateIds(mockDb, [branchId]);
    mockBranchCandidateIds(mockDb, [branchId]);
    seedLinkedSessionDetail();

    const detail = await branchReadService.getBranchDetail(
      organizationId,
      branchId
    );

    expect(detail).not.toBeNull();
    expect(mockDb.artifactLink.findMany).toHaveBeenCalledTimes(2);
    expect(tokenEventStatements(mockDb, renderSql)).toHaveLength(1);
  });
});
