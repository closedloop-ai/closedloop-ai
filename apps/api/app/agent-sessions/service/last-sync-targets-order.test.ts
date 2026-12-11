import { describe, expect, it, vi } from "vitest";
import {
  buildAgentSessionDbMock,
  installDb,
} from "@/__tests__/support/agent-sessions/service.test-harness";
import { agentSessionsService } from "../service";
import { LAST_SYNC_TARGET_PAGE_SIZE } from "./last-sync-targets";

vi.mock("@repo/database", async () => {
  const { databaseModuleMock } = await import(
    "@/__tests__/support/agent-sessions/service.test-mocks"
  );
  return databaseModuleMock();
});

vi.mock("@repo/observability/telemetry/metrics", async () => {
  const { telemetryModuleMock } = await import(
    "@/__tests__/support/agent-sessions/service.test-mocks"
  );
  return telemetryModuleMock();
});

function installUsageSummaryDb() {
  const computeTargetFindMany = vi.fn().mockResolvedValue([]);
  installDb({
    sessionDetail: buildAgentSessionDbMock({
      aggregate: vi.fn().mockResolvedValue({
        _count: { _all: 0 },
        _sum: {
          inputTokens: 0,
          outputTokens: 0,
          cacheReadTokens: 0,
          cacheWriteTokens: 0,
          estimatedCost: 0,
        },
        _min: { sessionStartedAt: null },
        _max: { sessionStartedAt: null },
      }),
      groupBy: vi.fn().mockResolvedValue([]),
    }),
    agentSessionTokenUsage: { groupBy: vi.fn().mockResolvedValue([]) },
    artifactLink: { findMany: vi.fn().mockResolvedValue([]) },
    computeTarget: { findMany: computeTargetFindMany },
  });
  return { computeTargetFindMany };
}

describe("lastSyncTargets ordering (ISS-4828)", () => {
  it("ranks the ACCEPTED-sync watermark FIRST so a live target cannot be truncated out of the page", async () => {
    const { computeTargetFindMany } = installUsageSummaryDb();

    await agentSessionsService.getUsageSummary({
      organizationId: "org-1",
      filters: {},
    });

    expect(computeTargetFindMany).toHaveBeenCalledTimes(1);
    const [args] = computeTargetFindMany.mock.calls[0];
    expect(args.orderBy).toEqual([
      { lastAgentSessionSyncAttemptAt: { sort: "desc", nulls: "last" } },
      { lastAgentSessionSyncAt: { sort: "desc", nulls: "last" } },
      { isOnline: "desc" },
      { lastSeenAt: "desc" },
      { id: "asc" },
    ]);
    expect(args.orderBy[0]).not.toHaveProperty("lastAgentSessionSyncAt");
    expect(args.take).toBe(LAST_SYNC_TARGET_PAGE_SIZE);
  });

  it("does NOT rank presence ahead of the sync watermarks", async () => {
    const { computeTargetFindMany } = installUsageSummaryDb();

    await agentSessionsService.getUsageSummary({
      organizationId: "org-1",
      filters: {},
    });

    const [args] = computeTargetFindMany.mock.calls[0];
    expect(args.orderBy[0]).not.toHaveProperty("isOnline");
    expect(args.orderBy[0]).not.toHaveProperty("lastSeenAt");
  });

  it("selects both sync watermarks so the card can label each by what it measures", async () => {
    const { computeTargetFindMany } = installUsageSummaryDb();

    await agentSessionsService.getUsageSummary({
      organizationId: "org-1",
      filters: {},
    });

    const [args] = computeTargetFindMany.mock.calls[0];
    expect(args.select.lastAgentSessionSyncAt).toBe(true);
    expect(args.select.lastAgentSessionSyncAttemptAt).toBe(true);
  });
});
