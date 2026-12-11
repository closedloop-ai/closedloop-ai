import {
  InsightsPeriod,
  InsightsScope,
  InsightsSection,
} from "@repo/api/src/types/insights";
import { FilterToken } from "@repo/observability/telemetry/filter-tokens";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  existsInOrganization: vi.fn(),
  logError: vi.fn(),
  logInfo: vi.fn(),
  isMember: vi.fn(),
  getOrgAdminStatus: vi.fn(),
}));

vi.mock("@/app/teams/service", () => ({
  teamsService: {
    existsInOrganization: mocks.existsInOrganization,
    isMember: mocks.isMember,
  },
}));

vi.mock("@repo/observability/log", () => ({
  log: {
    error: mocks.logError,
    flush: vi.fn(async () => undefined),
    info: mocks.logInfo,
  },
}));

vi.mock("@vercel/functions", () => ({
  waitUntil: vi.fn(),
}));

vi.mock("@/lib/auth/org-admin", () => ({
  getOrgAdminStatus: mocks.getOrgAdminStatus,
}));

import { ORG_ADMIN_STATUS_NOT_ADMIN } from "@/__tests__/support/auth/org-admin-gate.test-fixtures";
import {
  INSIGHTS_SECTION_LATENCY_WINDOW_MS,
  insightsSectionLatencyThrottle,
} from "@/lib/observability/insights-section-latency-throttle";
import { createInsightsHandler } from "./route-handler";
import {
  identity,
  metricPayloads,
  request,
  TEAM_ID,
  USER,
} from "./route-handler-test-fixtures";

const REPLAY_COUNT = 5;

describe("createInsightsHandler section latency metric", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    insightsSectionLatencyThrottle.clear();
    mocks.existsInOrganization.mockResolvedValue(true);
    mocks.isMember.mockResolvedValue(true);
    mocks.getOrgAdminStatus.mockResolvedValue(ORG_ADMIN_STATUS_NOT_ADMIN);
  });

  it("emits one bounded-cardinality sample on a successful section read", async () => {
    const handler = createInsightsHandler({
      fetch: vi.fn().mockResolvedValue({ kpis: [], charts: {} }),
      section: InsightsSection.Utilization,
      errorMessage: "Failed to load insights",
    });

    const response = await handler(
      identity(),
      request(
        `/insights/utilization?period=${InsightsPeriod.Month}&scope=${InsightsScope.Org}`
      )
    );

    expect(response.status).toBe(200);
    const samples = latencySamples();
    expect(samples).toHaveLength(1);
    const [sample] = samples;
    const { value, ...tags } = sample;
    expect(tags).toEqual({
      _telemetryMetric: true,
      metric: FilterToken.InsightsDashboardSectionLatency,
      origin: "api",
      section: InsightsSection.Utilization,
      period: InsightsPeriod.Month,
      scope: InsightsScope.Org,
      teamScoped: false,
    });
    expect(typeof value).toBe("number");
  });

  it("reports a team read as team-scoped without naming the team", async () => {
    const handler = createInsightsHandler({
      fetch: vi.fn().mockResolvedValue({ kpis: [], charts: {} }),
      section: InsightsSection.Agents,
      errorMessage: "Failed to load insights",
    });

    const response = await handler(
      identity(),
      request(
        `/insights/agents?period=${InsightsPeriod.Week}&scope=${InsightsScope.Team}&teamId=${TEAM_ID}`
      )
    );

    expect(response.status).toBe(200);
    const [sample] = latencySamples();
    expect(sample.teamScoped).toBe(true);
    expect(sample.scope).toBe(InsightsScope.Team);
    expect(JSON.stringify(sample)).not.toContain(TEAM_ID);
    expect(JSON.stringify(sample)).not.toContain(USER.organizationId);
    expect(JSON.stringify(sample)).not.toContain(USER.id);
  });

  it.each([
    [
      "team scope arrives without a teamId",
      () => undefined,
      `/insights/delivery?period=${InsightsPeriod.Quarter}&scope=${InsightsScope.Team}`,
      400,
    ],
    [
      "the period is not a known window",
      () => undefined,
      "/insights/delivery?period=nonsense",
      400,
    ],
    [
      "the caller may not read the requested team",
      () => mocks.isMember.mockResolvedValue(false),
      `/insights/delivery?period=${InsightsPeriod.Quarter}&scope=${InsightsScope.Team}&teamId=${TEAM_ID}`,
      403,
    ],
  ])(
    "emits nothing when %s, because no section read started",
    async (_name, arrange, path, expectedStatus) => {
      arrange();
      const fetch = vi.fn().mockResolvedValue({ kpis: [], charts: {} });
      const handler = createInsightsHandler({
        fetch,
        section: InsightsSection.Delivery,
        errorMessage: "Failed to load insights",
      });

      const response = await handler(identity(), request(path));

      expect(response.status).toBe(expectedStatus);
      expect(fetch).not.toHaveBeenCalled();
      expect(latencySamples()).toEqual([]);
    }
  );

  it("emits nothing when the section itself fails, and still logs the failure", async () => {
    const handler = createInsightsHandler({
      fetch: vi.fn().mockRejectedValue(new Error("boom")),
      section: InsightsSection.Delivery,
      errorMessage: "Failed to load insights",
    });

    const response = await handler(
      identity(),
      request(`/insights/delivery?period=${InsightsPeriod.Quarter}`)
    );

    expect(response.status).toBe(500);
    expect(latencySamples()).toEqual([]);
    expect(mocks.logError).toHaveBeenCalledWith(
      "insights.delivery_failed",
      expect.objectContaining({ organizationId: USER.organizationId })
    );
  });

  it("emits one sample however many times the same read is replayed", async () => {
    const handler = createInsightsHandler({
      fetch: vi.fn().mockResolvedValue({ kpis: [], charts: {} }),
      section: InsightsSection.Utilization,
      errorMessage: "Failed to load insights",
    });
    const path = `/insights/utilization?period=${InsightsPeriod.Month}&scope=${InsightsScope.Org}`;

    for (let attempt = 0; attempt < REPLAY_COUNT; attempt += 1) {
      const response = await handler(identity(), request(path));
      expect(response.status).toBe(200);
    }

    expect(latencySamples()).toHaveLength(1);
  });

  it("rolls the suppressed reads up rather than losing them", async () => {
    const handler = createInsightsHandler({
      fetch: vi.fn().mockResolvedValue({ kpis: [], charts: {} }),
      section: InsightsSection.Utilization,
      errorMessage: "Failed to load insights",
    });
    const path = `/insights/utilization?period=${InsightsPeriod.Month}&scope=${InsightsScope.Org}`;

    for (let attempt = 0; attempt < REPLAY_COUNT; attempt += 1) {
      await handler(identity(), request(path));
    }
    expect(suppressedRollups()).toEqual([]);

    const afterWindow = Date.now() + INSIGHTS_SECTION_LATENCY_WINDOW_MS + 1;
    const nowSpy = vi.spyOn(Date, "now").mockReturnValue(afterWindow);
    await handler(identity(), request(path));
    nowSpy.mockRestore();

    const rollups = suppressedRollups();
    expect(rollups).toHaveLength(1);
    const [rollup] = rollups;
    expect(rollup.count).toBe(REPLAY_COUNT - 1);
    expect(rollup.section).toBe(InsightsSection.Utilization);
    expect(rollup.period).toBe(InsightsPeriod.Month);
    expect(rollup.scope).toBe(InsightsScope.Org);
    expect(JSON.stringify(rollup)).not.toContain(USER.organizationId);
  });

  it("does not let one tag tuple silence another", async () => {
    const handler = createInsightsHandler({
      fetch: vi.fn().mockResolvedValue({ kpis: [], charts: {} }),
      section: InsightsSection.Utilization,
      errorMessage: "Failed to load insights",
    });

    await handler(
      identity(),
      request(
        `/insights/utilization?period=${InsightsPeriod.Month}&scope=${InsightsScope.Org}`
      )
    );
    await handler(
      identity(),
      request(
        `/insights/utilization?period=${InsightsPeriod.All}&scope=${InsightsScope.Org}`
      )
    );

    expect(latencySamples().map((sample) => sample.period)).toEqual([
      InsightsPeriod.Month,
      InsightsPeriod.All,
    ]);
  });
});

function latencySamples(): Record<string, unknown>[] {
  return metricPayloads(
    mocks.logInfo.mock.calls,
    FilterToken.InsightsDashboardSectionLatency
  );
}

function suppressedRollups(): Record<string, unknown>[] {
  return metricPayloads(
    mocks.logInfo.mock.calls,
    FilterToken.InsightsDashboardSectionLatencySuppressed
  );
}
