import {
  AgentSessionComparisonMetric,
  AgentSessionComparisonMode,
} from "@repo/api/src/types/agent-session-usage-comparison";
import { resolvePriorUsageWindow } from "@repo/api/src/utils/session-usage-comparison";
import { afterEach, describe, expect, it, vi } from "vitest";
import { gatewayLog } from "../src/main/logging/gateway-logger.js";
import { getSharedAgentSessionsPageData } from "../src/main/session/shared-agent-sessions-page-data.js";
import {
  createFakeSource,
  cursor,
  session,
  usageAggregate,
} from "./shared-agent-sessions-test-helpers.js";

const CURRENT_START = "2026-03-08T00:00:00.000Z";
const CURRENT_END = "2026-03-14T23:59:59.999Z";
const CURRENT_ACTIVITY = "2026-03-10T12:00:00.000Z";
const PRIOR_ACTIVITY = "2026-03-03T12:00:00.000Z";
const SESSION_COST_USD = 5;

afterEach(() => {
  vi.restoreAllMocks();
});

describe("local Sessions page data, period comparison", () => {
  it("grades the current window against the prior one", async () => {
    const page = await getSharedAgentSessionsPageData(seededSource(), {
      startDate: CURRENT_START,
      endDate: CURRENT_END,
      comparison: AgentSessionComparisonMode.Prior,
    });

    const comparison = page.usage?.comparison;
    expect(comparison).toMatchObject({
      priorStartDate: resolvePriorUsageWindow(CURRENT_START, CURRENT_END)
        ?.startDate,
      priorEndDate: resolvePriorUsageWindow(CURRENT_START, CURRENT_END)
        ?.endDate,
    });
    expect(comparison?.deltas).toMatchObject({
      [AgentSessionComparisonMetric.Sessions]: 50,
      [AgentSessionComparisonMetric.Tokens]: 50,
      [AgentSessionComparisonMetric.TotalCost]: 50,
    });
    expect(comparison?.deltas).not.toHaveProperty(
      AgentSessionComparisonMetric.PrsShipped
    );
  });

  it("carries no comparison without a window or without the opt-in", async () => {
    const unbounded = await getSharedAgentSessionsPageData(seededSource(), {
      comparison: AgentSessionComparisonMode.Prior,
    });
    const notAsked = await getSharedAgentSessionsPageData(seededSource(), {
      startDate: CURRENT_START,
      endDate: CURRENT_END,
    });

    expect(unbounded.usage).not.toHaveProperty("comparison");
    expect(notAsked.usage).not.toHaveProperty("comparison");
  });

  it("logs a failed prior-window read and carries no comparison", async () => {
    const logError = vi
      .spyOn(gatewayLog, "error")
      .mockImplementation(() => undefined);
    const priorStart = resolvePriorUsageWindow(
      CURRENT_START,
      CURRENT_END
    )?.startDate;
    const source = createFakeSource({
      aggregateUsage: (filters) => {
        if (filters.startDate?.toISOString() === priorStart) {
          throw new Error("prior read failed");
        }
        return usageAggregate({ totalSessions: 3 });
      },
    });

    const page = await getSharedAgentSessionsPageData(source, {
      startDate: CURRENT_START,
      endDate: CURRENT_END,
      comparison: AgentSessionComparisonMode.Prior,
    });

    expect(page.usage?.totalSessions).toBe(3);
    expect(page.usage).not.toHaveProperty("comparison");
    expect(logError).toHaveBeenCalledTimes(1);
    expect(JSON.parse(String(logError.mock.calls[0]?.[1]))).toMatchObject({
      level: "error",
      status: "error",
      priorStartDate: priorStart,
      error: "prior read failed",
    });
  });
});

function seededSource() {
  const current = ["c-1", "c-2", "c-3"];
  const prior = ["p-1", "p-2"];
  return createFakeSource({
    cursorRows: [...current, ...prior].map((id) => cursor(id)),
    sessions: Object.fromEntries([
      ...current.map((id) => [id, costedSession(id, CURRENT_ACTIVITY)]),
      ...prior.map((id) => [id, costedSession(id, PRIOR_ACTIVITY)]),
    ]),
  });
}

function costedSession(id: string, lastActivityAt: string) {
  const fixture = session({ id, lastActivityAt });
  return {
    ...fixture,
    tokenUsageByModel: fixture.tokenUsageByModel.map((usage) => ({
      ...usage,
      estimatedCostUsd: SESSION_COST_USD,
    })),
  };
}
