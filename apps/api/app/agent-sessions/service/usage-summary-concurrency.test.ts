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

const gate = vi.hoisted(() => {
  let resolveStarted: () => void = () => {};
  let started = Promise.resolve();
  return {
    order: [] as string[],
    get started() {
      return started;
    },
    open: () => resolveStarted(),
    reset() {
      this.order.length = 0;
      started = new Promise<void>((resolve) => {
        resolveStarted = resolve;
      });
    },
  };
});

vi.mock("./usage-cost-split", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./usage-cost-split")>();
  return {
    ...actual,
    splitSessionCost: vi.fn(
      async (...args: Parameters<typeof actual.splitSessionCost>) => {
        gate.order.push("cost:start");
        await gate.started;
        gate.order.push("cost:end");
        return actual.splitSessionCost(...args);
      }
    ),
  };
});

vi.mock("./usage-owner-lookup", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./usage-owner-lookup")>();
  return {
    ...actual,
    buildUsageOwnerMap: vi.fn(
      (...args: Parameters<typeof actual.buildUsageOwnerMap>) => {
        gate.order.push("owner:start");
        return actual.buildUsageOwnerMap(...args);
      }
    ),
  };
});

vi.mock("@/lib/agent-session-delivery-metrics", async (importOriginal) => {
  const actual =
    await importOriginal<
      typeof import("@/lib/agent-session-delivery-metrics")
    >();
  return {
    ...actual,
    collectMergedPrsForScope: vi.fn(() => {
      gate.order.push("delivery:start");
      gate.open();
      return Promise.resolve({ prs: [], mergedBranches: [] });
    }),
  };
});

const START = "2026-07-08T00:00:00.000Z";
const END = "2026-07-14T23:59:59.999Z";

function installDbWithSessions() {
  installDb({
    sessionDetail: buildAgentSessionDbMock(),
    $queryRaw: sessionSummarySqlMock({
      totals: {
        _count: { _all: 10 },
        _sum: {
          inputTokens: 100,
          outputTokens: 100,
          cacheReadTokens: 0,
          cacheWriteTokens: 0,
          estimatedCost: 0,
        },
        _min: { sessionStartedAt: new Date(START) },
        _max: { sessionStartedAt: new Date(END) },
      },
    }),
    computeTarget: { findMany: vi.fn().mockResolvedValue([]) },
    user: { findMany: vi.fn().mockResolvedValue([]) },
  });
}

describe("agentSessionsService.getUsageSummary — read concurrency (ISS-7343)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    gate.reset();
  });

  it("starts all three independent reads before the cost split resolves", async () => {
    installDbWithSessions();

    const summary = await agentSessionsService.getUsageSummary({
      organizationId: "org-1",
      filters: { startDate: START, endDate: END },
    });

    const costEndIndex = gate.order.indexOf("cost:end");
    expect(costEndIndex).toBeGreaterThan(-1);
    expect([...gate.order.slice(0, costEndIndex)].sort()).toEqual([
      "cost:start",
      "delivery:start",
      "owner:start",
    ]);
    expect(summary.totalSessions).toBe(10);
    expect(summary).toHaveProperty("mergedPrCount", null);
  }, 10_000);
});
