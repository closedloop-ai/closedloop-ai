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

const syncServiceMocks = vi.hoisted(() => ({
  refreshTombstonedBranchPullRequest: vi.fn(),
}));

vi.mock("@/app/integrations/github/sync-service", () => ({
  GitHubServerSyncReason: {
    NoEligibleSessionReference: "no_eligible_session_reference",
  },
  GitHubServerSyncStatus: {
    Failed: "failed",
    NotApplicable: "not_applicable",
    Refreshed: "refreshed",
    Retryable: "retryable",
  },
  githubServerSyncService: {
    refreshTombstonedBranchPullRequest:
      syncServiceMocks.refreshTombstonedBranchPullRequest,
  },
}));

const agentSessionsServiceMocks = vi.hoisted(() => ({
  findSessionDetail: vi.fn(),
}));

vi.mock("@/app/agent-sessions/service", () => ({
  agentSessionsService: {
    findSessionDetail: agentSessionsServiceMocks.findSessionDetail,
  },
}));

import { BranchDataState } from "@repo/api/src/types/branch";
import {
  branchId,
  collectSqlValues,
  createMockDb,
  makeBranchRow,
  makeOrphanSessionLink,
  makeSessionLink,
  makeTokenEvent,
  mockBranchCandidateIds,
  mockBranchCandidatePage,
  mockTokenEvents,
  now,
  organizationId,
  renderSql,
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

describe("branchReadService per-event date-windowed AI spend (FEA-4270)", () => {
  let mockDb: ReturnType<typeof createMockDb>;

  beforeEach(() => {
    vi.clearAllMocks();
    vi.useFakeTimers();
    vi.setSystemTime(now);
    mockDb = createMockDb();
    getMockWithDb();
    mockWithDbCall(mockDb);
    mockWithDbTx(mockDb);
    mockDb.commitDetail.findMany.mockResolvedValue([]);
  });

  const windowStart = new Date("2026-07-02T00:00:00.000Z");
  const windowEnd = new Date("2026-07-03T23:59:59.000Z");
  const inWindow = new Date("2026-07-03T01:00:00.000Z");
  const inWindowLater = new Date("2026-07-03T09:00:00.000Z");
  const beforeWindow = new Date("2026-06-20T01:00:00.000Z");
  const ownerAId = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";

  function candidateLinks() {
    return [
      makeSessionLink(branchId, "s-split", "99.00", null, null, null, {
        sessionStartedAt: beforeWindow,
      }),
      makeSessionLink(branchId, "s-before", "4.00", null, null, null, {
        sessionStartedAt: beforeWindow,
      }),
      makeOrphanSessionLink(branchId),
    ];
  }

  function candidateEvents() {
    return [
      makeTokenEvent("s-split", inWindow, {
        inputTokens: 7,
        estimatedCost: "1.00",
      }),
      makeTokenEvent("s-split", inWindowLater, {
        inputTokens: 5,
        estimatedCost: "1.00",
      }),
      makeTokenEvent("s-split", beforeWindow, {
        inputTokens: 1000,
        estimatedCost: "50.00",
      }),
      makeTokenEvent("s-before", beforeWindow, {
        inputTokens: 1000,
        estimatedCost: "4.00",
      }),
    ];
  }

  function seedWindowedCorpus() {
    mockDb.artifact.findMany.mockResolvedValue([makeBranchRow()]);
    mockDb.artifactLink.findMany.mockResolvedValue(candidateLinks());
    mockTokenEvents(mockDb, candidateEvents());
  }

  it("counts only the in-window EVENTS of a session that straddles the window", async () => {
    mockBranchCandidateIds(mockDb, [branchId]);
    seedWindowedCorpus();

    const response = await branchReadService.getBranchUsage(organizationId, {
      limit: 50,
      offset: 0,
      startDate: windowStart,
      endDate: windowEnd,
    });

    expect(response.totalEstimatedCost).toBeCloseTo(2, 10);
    expect(response.totalInputTokens).toBe(12);
    const evidenceQuery = evidenceQueryCalls(mockDb).at(-1)?.[0];
    expect(renderSql(evidenceQuery)).toContain("event.event_created_at >=");
    expect(renderSql(evidenceQuery)).toContain("event.event_created_at <=");
    expect(collectSqlValues(evidenceQuery)).toEqual(
      expect.arrayContaining([windowStart, windowEnd])
    );
  });

  it("keeps lifetime session metadata on a branch whose only events predate the window", async () => {
    mockBranchCandidatePage(mockDb, [branchId]);
    mockDb.artifact.findMany.mockResolvedValue([makeBranchRow()]);
    mockDb.artifactLink.findMany.mockResolvedValue([
      makeSessionLink(branchId, "s-before-1", "4.00", ownerAId, null, null, {
        sessionStartedAt: beforeWindow,
      }),
    ]);
    mockTokenEvents(mockDb, [
      makeTokenEvent("s-before-1", beforeWindow, { estimatedCost: "4.00" }),
    ]);
    mockDb.user.findMany.mockResolvedValue([
      {
        id: ownerAId,
        email: "ada@example.com",
        firstName: "Ada",
        lastName: "Lovelace",
      },
    ]);

    const response = await branchReadService.listBranches(organizationId, {
      limit: 50,
      offset: 0,
      startDate: windowStart,
      endDate: windowEnd,
    });

    const row = response.items[0];
    expect(row.sessionIds).toEqual(["s-before-1"]);
    expect(row.dataState).toBe(BranchDataState.Ready);
    expect(row.owner).toBeNull();
    expect(row.estimatedCostUsd).toBeNull();
    expect(response.sessionCostUsd).toEqual({ "s-before-1": 0 });
    expect(response.lifetimeSessionCostUsd).toEqual({ "s-before-1": 4 });
    expect(response.sessionBranchCount).toEqual({ "s-before-1": 1 });
  });

  it("carries the SAME session-id set in the windowed and lifetime usage maps", async () => {
    mockBranchCandidatePage(mockDb, [branchId]);
    mockDb.artifact.findMany.mockResolvedValue([makeBranchRow()]);
    mockDb.artifactLink.findMany.mockResolvedValue([
      makeSessionLink(branchId, "s-before-1", "4.00", ownerAId, null, null, {
        sessionStartedAt: beforeWindow,
      }),
      makeSessionLink(branchId, "s-inside-1", "6.00", ownerAId, null, null, {
        sessionStartedAt: inWindow,
      }),
    ]);
    mockTokenEvents(mockDb, [
      makeTokenEvent("s-before-1", beforeWindow, { estimatedCost: "4.00" }),
      makeTokenEvent("s-inside-1", inWindow, { estimatedCost: "6.00" }),
    ]);
    mockDb.user.findMany.mockResolvedValue([]);

    const response = await branchReadService.listBranches(organizationId, {
      limit: 50,
      offset: 0,
      startDate: windowStart,
      endDate: windowEnd,
    });

    const expectedSessionIds = ["s-before-1", "s-inside-1"];
    expect(response.sessionCostUsd).toEqual({
      "s-before-1": 0,
      "s-inside-1": 6,
    });
    expect(response.lifetimeSessionCostUsd).toEqual({
      "s-before-1": 4,
      "s-inside-1": 6,
    });
    expect(Object.keys(response.sessionCostUsd ?? {}).sort()).toEqual(
      expectedSessionIds
    );
    expect(Object.keys(response.lifetimeSessionCostUsd ?? {}).sort()).toEqual(
      expectedSessionIds
    );
    expect(Object.keys(response.sessionBranchCount ?? {}).sort()).toEqual(
      expectedSessionIds
    );
  });

  it("excludes an event with a NULL timestamp under an active window", async () => {
    mockBranchCandidateIds(mockDb, [branchId]);
    mockDb.artifact.findMany.mockResolvedValue([makeBranchRow()]);
    mockDb.artifactLink.findMany.mockResolvedValue([
      makeSessionLink(branchId, "s-null", "9.00", null, null, null, {
        sessionStartedAt: inWindow,
      }),
    ]);
    mockTokenEvents(mockDb, [
      makeTokenEvent("s-null", inWindow, {
        inputTokens: 3,
        estimatedCost: "1.00",
      }),
      makeTokenEvent("s-null", null, {
        inputTokens: 100,
        estimatedCost: "8.00",
      }),
    ]);

    const response = await branchReadService.getBranchUsage(organizationId, {
      limit: 50,
      offset: 0,
      startDate: windowStart,
      endDate: windowEnd,
    });

    expect(response.totalEstimatedCost).toBeCloseTo(1, 10);
    expect(response.totalInputTokens).toBe(3);
  });

  it("excludes an orphaned session (no SessionDetail) from a windowed metric", async () => {
    mockBranchCandidatePage(mockDb, [branchId]);
    mockDb.artifact.findMany.mockResolvedValue([makeBranchRow()]);
    mockDb.artifactLink.findMany.mockResolvedValue([
      makeSessionLink(branchId, "s-in-1", "1.00", null, null, null, {
        sessionStartedAt: inWindow,
      }),
      makeSessionLink(branchId, "s-in-2", "1.00", null, null, null, {
        sessionStartedAt: inWindow,
      }),
      makeOrphanSessionLink(branchId),
    ]);
    mockTokenEvents(mockDb, [
      makeTokenEvent("s-in-1", inWindow, { estimatedCost: "1.00" }),
      makeTokenEvent("s-in-2", inWindow, { estimatedCost: "1.00" }),
    ]);

    const response = await branchReadService.listBranches(organizationId, {
      limit: 50,
      offset: 0,
      startDate: windowStart,
      endDate: windowEnd,
    });

    const row = response.items[0];
    expect([...row.sessionIds].sort()).toEqual(["s-in-1", "s-in-2"]);
    expect(row.estimatedCostUsd).toBeCloseTo(2, 10);
    expect(Object.keys(response.sessionCostUsd ?? {}).sort()).toEqual([
      "s-in-1",
      "s-in-2",
    ]);
  });

  it("leaves lifetime numeric spend unchanged and reads all-time event evidence", async () => {
    mockBranchCandidateIds(mockDb, [branchId]);
    seedWindowedCorpus();

    const response = await branchReadService.getBranchUsage(organizationId, {
      limit: 50,
      offset: 0,
    });

    expect(response.totalEstimatedCost).toBeCloseTo(103, 10);
    const evidenceQuery = evidenceQueryCalls(mockDb).at(-1)?.[0];
    expect(collectSqlValues(evidenceQuery)).toEqual(
      expect.arrayContaining(["s-split", "s-before"])
    );
  });

  it("reads no session usage for the analytics KPIs", async () => {
    mockBranchCandidateIds(mockDb, [branchId]);
    mockBranchCandidateIds(mockDb, [branchId]);
    seedWindowedCorpus();

    await branchReadService.getBranchAnalytics(organizationId, {
      limit: 50,
      offset: 0,
      startDate: windowStart,
      endDate: windowEnd,
    });

    expect(mockDb.artifactLink.findMany).not.toHaveBeenCalled();
    expect(aggregateQueryCalls(mockDb)).toHaveLength(0);
    expect(mockDb.agentSessionTokenEvent.groupBy).not.toHaveBeenCalled();
    expect(evidenceQueryCalls(mockDb)).toHaveLength(0);
  });

  it("emits no 30-day baseline without the scope it was measured over", async () => {
    mockBranchCandidateIds(mockDb, [branchId]);
    mockDb.artifact.findMany.mockResolvedValue([
      makeBranchRow({
        fileChanges: [{ additions: 120, deletions: 30, path: "src/a.ts" }],
      }),
    ]);
    mockDb.artifactLink.findMany.mockResolvedValue(candidateLinks());
    mockTokenEvents(mockDb, candidateEvents());

    const analytics = await branchReadService.getBranchAnalytics(
      organizationId,
      { limit: 50, offset: 0 }
    );

    expect(analytics.locPerDollar.baseline30d).toBeNull();
    expect(analytics.locPerDollar.deltaPct).toBeNull();
    expect(analytics.locPerDollar.comparisonScope).toBeUndefined();
    expect(analytics.leadTimeForChangeMs.baseline30d).toBeNull();
    expect(analytics.leadTimeForChangeMs.comparisonScope).toBeUndefined();
  });
});

function evidenceQueryCalls(mockDb: ReturnType<typeof createMockDb>) {
  return mockDb.$queryRaw.mock.calls.filter((call) =>
    renderSql(call[0]).includes("WITH evidence_size AS MATERIALIZED")
  );
}

function aggregateQueryCalls(mockDb: ReturnType<typeof createMockDb>) {
  return mockDb.$queryRaw.mock.calls.filter((call) =>
    renderSql(call[0]).includes("WITH requested_sessions AS MATERIALIZED")
  );
}
