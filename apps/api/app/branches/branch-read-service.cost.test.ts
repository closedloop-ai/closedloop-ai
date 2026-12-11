import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@repo/database", async () => {
  const { createDatabaseMockModule } = await import(
    "../../__tests__/fixtures/mock-modules"
  );
  return createDatabaseMockModule({
    ChecksStatus: { UNKNOWN: "UNKNOWN" },
  });
});

vi.mock("@repo/github", async () => {
  const actual =
    await vi.importActual<typeof import("@repo/github")>("@repo/github");
  return {
    ...actual,
    getSinglePullRequestWithProviderResult: vi.fn(),
  };
});

import { BranchStatus } from "@repo/api/src/types/branch";
import {
  branchId,
  branchIdB,
  createMockDb,
  makeBranchRow,
  makeSessionLink,
  mockBranchCandidateIds,
  mockBranchCandidatePage,
  mockCandidateSnapshotRow,
  now,
  organizationId,
  renderSql,
} from "@/__tests__/support/branches/branch-read-service.test-helpers";
import { mockWithDbCall, mockWithDbTx } from "../../__tests__/utils/db-helpers";
import { branchReadService } from "./branch-read-service";

afterEach(() => {
  vi.useRealTimers();
});

describe("multi-branch session cost is even-split, not replicated (FEA-4331)", () => {
  let mockDb: ReturnType<typeof createMockDb>;

  beforeEach(() => {
    vi.clearAllMocks();
    vi.useFakeTimers();
    vi.setSystemTime(now);
    mockDb = createMockDb();
    mockWithDbCall(mockDb);
    mockWithDbTx(mockDb);
    mockDb.commitDetail.findMany.mockResolvedValue([]);
  });

  function findRow(
    response: Awaited<ReturnType<typeof branchReadService.listBranches>>,
    id: string
  ) {
    const item = response.items.find((row) => row.id === id);
    if (!item) {
      throw new Error(`branch ${id} missing from list response`);
    }
    return item;
  }

  function rowCost(
    response: Awaited<ReturnType<typeof branchReadService.listBranches>>,
    id: string
  ): number | null | undefined {
    return findRow(response, id).attributedCostUsd;
  }

  function rawRowCost(
    response: Awaited<ReturnType<typeof branchReadService.listBranches>>,
    id: string
  ): number | null {
    return findRow(response, id).estimatedCostUsd;
  }

  it("even-splits a shared session across every branch it touched and leaves a single-branch session whole", async () => {
    const links = [
      makeSessionLink(branchId, "s-shared", "90.00"),
      makeSessionLink(branchIdB, "s-shared", "90.00"),
      makeSessionLink(branchId, "s-onlyA", "10.00"),
    ];
    mockListPage(mockDb, [branchId, branchIdB]);
    mockBranchCandidateIds(mockDb, [branchId, branchIdB]);
    mockDb.artifact.findMany.mockResolvedValue([
      makeBranchRow(),
      makeBranchRow({ id: branchIdB, branchName: "feature-b" }),
    ]);
    mockDb.artifactLink.findMany.mockResolvedValue(links);

    const response = await branchReadService.listBranches(organizationId, {
      limit: 50,
      offset: 0,
      repository: ["closedloop-ai/closedloop-ai"],
      status: [BranchStatus.Open],
    });

    const costA = rowCost(response, branchId);
    const costB = rowCost(response, branchIdB);
    expect(costA).toBeCloseTo(55, 5);
    expect(costB).toBeCloseTo(45, 5);
    const sharedContribution = (costB ?? 0) + ((costA ?? 0) - 10);
    expect(sharedContribution).toBeCloseTo(90, 5);
    expect(sharedContribution).toBeLessThanOrEqual(90 + 1e-6);
    expect(rawRowCost(response, branchId)).toBeCloseTo(100, 5);
    expect(rawRowCost(response, branchIdB)).toBeCloseTo(90, 5);
  });

  it("surfaces the authoritative per-session cost once, keyed by session id", async () => {
    const links = [
      makeSessionLink(branchId, "s-shared", "90.00"),
      makeSessionLink(branchIdB, "s-shared", "90.00"),
      makeSessionLink(branchId, "s-onlyA", "10.00"),
    ];
    mockListPage(mockDb, [branchId, branchIdB]);
    mockBranchCandidateIds(mockDb, [branchId, branchIdB]);
    mockDb.artifact.findMany.mockResolvedValue([
      makeBranchRow(),
      makeBranchRow({ id: branchIdB, branchName: "feature-b" }),
    ]);
    mockDb.artifactLink.findMany.mockResolvedValue(links);

    const response = await branchReadService.listBranches(organizationId, {
      limit: 50,
      offset: 0,
      repository: ["closedloop-ai/closedloop-ai"],
      status: [BranchStatus.Open],
    });

    expect(response.sessionCostUsd).toEqual({
      "s-shared": 90,
      "s-onlyA": 10,
    });
  });

  it("leaves a session that touches a single branch charged in full", async () => {
    mockListPage(mockDb, [branchId]);
    mockBranchCandidateIds(mockDb, [branchId]);
    mockDb.artifact.findMany.mockResolvedValue([makeBranchRow()]);
    mockDb.artifactLink.findMany.mockResolvedValue([
      makeSessionLink(branchId, "s-solo", "12.50"),
    ]);

    const response = await branchReadService.listBranches(organizationId, {
      limit: 50,
      offset: 0,
      repository: ["closedloop-ai/closedloop-ai"],
      status: [BranchStatus.Open],
    });

    expect(rowCost(response, branchId)).toBeCloseTo(12.5, 5);
  });

  it("emits sessionCostUsd, lifetimeSessionCostUsd and sessionBranchCount together", async () => {
    mockListPage(mockDb, [branchId]);
    mockBranchCandidateIds(mockDb, [branchId]);
    mockDb.artifact.findMany.mockResolvedValue([makeBranchRow()]);
    mockDb.artifactLink.findMany.mockResolvedValue([
      makeSessionLink(branchId, "s-solo", "12.50"),
    ]);

    const response = await branchReadService.listBranches(organizationId, {
      limit: 50,
      offset: 0,
      repository: ["closedloop-ai/closedloop-ai"],
      status: [BranchStatus.Open],
    });

    expect(response.sessionCostUsd).toBeDefined();
    expect(response.lifetimeSessionCostUsd).toBeDefined();
    expect(response.sessionBranchCount).toBeDefined();
    const sessionIds = Object.keys(response.sessionCostUsd ?? {}).sort();
    expect(sessionIds).toEqual(["s-solo"]);
    expect(Object.keys(response.lifetimeSessionCostUsd ?? {}).sort()).toEqual(
      sessionIds
    );
    expect(Object.keys(response.sessionBranchCount ?? {}).sort()).toEqual(
      sessionIds
    );
  });

  it("never publishes a divisor below the count of returned rows carrying that session", async () => {
    const links = [
      makeSessionLink(branchId, "s-shared", "90.00"),
      makeSessionLink(branchIdB, "s-shared", "90.00"),
      makeSessionLink(branchId, "s-onlyA", "10.00"),
    ];
    mockListPage(mockDb, [branchId, branchIdB]);
    mockBranchCandidateIds(mockDb, [branchId, branchIdB]);
    mockDb.artifact.findMany.mockResolvedValue([
      makeBranchRow(),
      makeBranchRow({ id: branchIdB, branchName: "feature-b" }),
    ]);
    mockDb.artifactLink.findMany.mockResolvedValue(links);

    const response = await branchReadService.listBranches(organizationId, {
      limit: 50,
      offset: 0,
      repository: ["closedloop-ai/closedloop-ai"],
      status: [BranchStatus.Open],
    });

    const inSetCounts = new Map<string, number>();
    for (const item of response.items) {
      for (const sessionId of new Set(item.sessionIds)) {
        inSetCounts.set(sessionId, (inSetCounts.get(sessionId) ?? 0) + 1);
      }
    }
    expect(inSetCounts.get("s-shared")).toBe(2);
    for (const [sessionId, inSetCount] of inSetCounts) {
      expect(
        response.sessionBranchCount?.[sessionId] ?? 0
      ).toBeGreaterThanOrEqual(inSetCount);
    }
  });

  it("omits all three session maps on a page that links no session", async () => {
    mockListPage(mockDb, [branchId]);
    mockDb.artifact.findMany.mockResolvedValue([makeBranchRow()]);
    mockDb.artifactLink.findMany.mockResolvedValue([]);

    const response = await branchReadService.listBranches(organizationId, {
      limit: 50,
      offset: 0,
      repository: ["closedloop-ai/closedloop-ai"],
      status: [BranchStatus.Open],
    });

    expect(response.sessionCostUsd).toBeUndefined();
    expect(response.lifetimeSessionCostUsd).toBeUndefined();
    expect(response.sessionBranchCount).toBeUndefined();
  });

  it("uses the GLOBAL divisor: a branch NOT on the page still divides the visible branch's cost", async () => {
    mockListPage(mockDb, [branchId]);
    mockBranchCandidateIds(mockDb, [branchId, branchIdB]);
    mockDb.artifact.findMany.mockResolvedValue([makeBranchRow()]);
    mockDb.artifactLink.findMany
      .mockResolvedValueOnce([makeSessionLink(branchId, "s-shared", "90.00")])
      .mockResolvedValueOnce([
        makeSessionLink(branchId, "s-shared", "90.00"),
        makeSessionLink(branchIdB, "s-shared", "90.00"),
      ]);

    const response = await branchReadService.listBranches(organizationId, {
      limit: 50,
      offset: 0,
      repository: ["closedloop-ai/closedloop-ai"],
      status: [BranchStatus.Open],
    });

    expect(rowCost(response, branchId)).toBeCloseTo(45, 5);
    expect(rawRowCost(response, branchId)).toBeCloseTo(90, 5);
  });

  it("keeps the divisor's link scan free of a redundant push-evidence gate", async () => {
    mockListPage(mockDb, [branchId]);
    mockDb.artifact.findMany.mockResolvedValue([makeBranchRow()]);
    mockDb.artifactLink.findMany.mockResolvedValue([
      makeSessionLink(branchId, "s-solo", "12.50"),
    ]);

    await branchReadService.listBranches(organizationId, {
      limit: 50,
      offset: 0,
      repository: ["closedloop-ai/closedloop-ai"],
      status: [BranchStatus.Open],
    });

    const divisorCalls = mockDb.artifactLink.findMany.mock.calls.filter(
      (call) => call[0]?.where?.sourceId !== undefined
    );
    expect(divisorCalls).toHaveLength(1);
    expect(divisorCalls[0]?.[0]?.where).not.toHaveProperty("target");
  });

  it("puts the shared session's GLOBAL branch count on the wire when its other branch falls outside the window", async () => {
    const agedBranchId = "22222222-2222-4222-8222-222222222222";
    mockDb.$queryRaw.mockImplementation((query) => {
      const sql = renderSql(query);
      if (sql.includes("WITH requested_sessions AS MATERIALIZED")) {
        return Promise.resolve([]);
      }
      return Promise.resolve(
        sql.includes("candidate_count.count")
          ? [mockCandidateSnapshotRow(branchId, 1)]
          : [
              mockCandidateSnapshotRow(branchId, 0),
              mockCandidateSnapshotRow(agedBranchId, 0),
            ]
      );
    });
    mockDb.artifact.findMany.mockResolvedValue([
      makeBranchRow({
        fileChanges: [{ additions: 600, deletions: 400, path: "a.ts" }],
      }),
    ]);
    mockDb.artifactLink.findMany
      .mockResolvedValueOnce([makeSessionLink(branchId, "session-1", "100.00")])
      .mockResolvedValueOnce([
        makeSessionLink(branchId, "session-1", "100.00"),
        makeSessionLink(agedBranchId, "session-1", "100.00"),
      ]);

    const response = await branchReadService.listBranches(organizationId, {
      limit: 10,
      offset: 0,
      startDate: new Date("2026-07-30T00:00:00.000Z"),
    });
    expect(mockDb.artifactLink.findMany).toHaveBeenCalledTimes(2);

    expect(response.sessionBranchCount).toEqual({ "session-1": 2 });
    expect(response.items).toHaveLength(1);
    expect(response.lifetimeSessionCostUsd).toEqual({ "session-1": 100 });
  });
});

function mockListPage(
  mockDb: ReturnType<typeof createMockDb>,
  ids: string[]
): void {
  mockBranchCandidatePage(mockDb, ids);
  mockBranchCandidateIds(mockDb, ids);
}
