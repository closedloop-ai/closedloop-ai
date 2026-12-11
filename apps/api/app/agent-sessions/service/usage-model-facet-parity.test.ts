import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  buildAgentSessionDbMock,
  installDb,
} from "@/__tests__/support/agent-sessions/service.test-harness";
import { sessionSummarySqlMock } from "@/__tests__/support/agent-sessions/session-summary-sql.test-mocks";
import { agentSessionsService } from "../service";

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

describe("agentSessionsService.getUsageSummary — Model facet vs byModel (FEA-4303)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("sources modelFilterOptions from the primary-model groupBy, distinct from byModel", async () => {
    installDb({
      sessionDetail: buildAgentSessionDbMock(),
      $queryRaw: sessionSummarySqlMock({
        totals: {
          _count: { _all: 3 },
          _sum: {
            inputTokens: 0,
            outputTokens: 0,
            cacheReadTokens: 0,
            cacheWriteTokens: 0,
            estimatedCost: 0,
          },
          _min: { sessionStartedAt: new Date("2026-03-01T10:00:00.000Z") },
          _max: { sessionStartedAt: new Date("2026-03-01T10:00:00.000Z") },
        },
        model: [
          { model: "claude-opus", _count: { _all: 2 } },
          { model: "claude-sonnet", _count: { _all: 1 } },
          { model: null, _count: { _all: 5 } },
        ],
        tokenUsageByModel: [
          {
            model: "claude-opus",
            _count: { _all: 2 },
            _sum: {
              inputTokens: 100,
              outputTokens: 50,
              cacheReadTokens: 0,
              cacheWriteTokens: 0,
              estimatedCost: 1,
            },
          },
          {
            model: "claude-haiku",
            _count: { _all: 3 },
            _sum: {
              inputTokens: 30,
              outputTokens: 10,
              cacheReadTokens: 0,
              cacheWriteTokens: 0,
              estimatedCost: 0.2,
            },
          },
        ],
      }),
      computeTarget: { findMany: vi.fn().mockResolvedValue([]) },
      user: { findMany: vi.fn().mockResolvedValue([]) },
      loop: { findMany: vi.fn().mockResolvedValue([]) },
    });

    const summary = await agentSessionsService.getUsageSummary({
      organizationId: "org-1",
      filters: {},
    });

    expect(summary.modelFilterOptions).toEqual([
      { model: "claude-opus", sessionCount: 2 },
      { model: "claude-sonnet", sessionCount: 1 },
    ]);

    expect(summary.byModel).toBeDefined();
    const byModel = summary.byModel ?? [];
    expect(byModel.map((entry) => entry.model)).toEqual([
      "claude-opus",
      "claude-haiku",
    ]);

    const facetModels = summary.modelFilterOptions?.map((o) => o.model) ?? [];
    expect(facetModels).not.toContain("claude-haiku");
    const byModelModels = byModel.map((entry) => entry.model);
    expect(byModelModels).toContain("claude-haiku");
    expect(byModelModels).not.toContain("claude-sonnet");
  });
});
