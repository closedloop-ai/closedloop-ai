import { beforeEach, describe, expect, it, vi } from "vitest";

const { mockLogInfo } = vi.hoisted(() => ({
  mockLogInfo: vi.fn(),
}));

vi.mock("@repo/observability/log", () => ({
  log: {
    info: mockLogInfo,
    warn: vi.fn(),
    error: vi.fn(),
    flush: vi.fn().mockResolvedValue(undefined),
  },
}));

import {
  InsightsPeriod,
  InsightsScope,
  InsightsSection,
} from "@repo/api/src/types/insights";
import { FilterToken } from "@repo/observability/telemetry/filter-tokens";
import { emitInsightsSectionLatency } from "@/lib/observability/insights-metrics";

const SAMPLE = {
  section: InsightsSection.Delivery,
  period: InsightsPeriod.All,
  scope: InsightsScope.Me,
  teamScoped: false,
  durationMs: 1234,
} as const;

describe("emitInsightsSectionLatency", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("emits under the exact metric name the Datadog pipeline filters on", () => {
    expect(FilterToken.InsightsDashboardSectionLatency).toBe(
      "insights.dashboard.section_latency"
    );
  });

  it("writes the duration as a gauge under the pipeline's filter marker", () => {
    emitInsightsSectionLatency(SAMPLE);

    expect(mockLogInfo).toHaveBeenCalledTimes(1);
    expect(JSON.parse(mockLogInfo.mock.calls[0][0] as string)).toEqual({
      _telemetryMetric: true,
      metric: FilterToken.InsightsDashboardSectionLatency,
      origin: "api",
      section: InsightsSection.Delivery,
      period: InsightsPeriod.All,
      scope: InsightsScope.Me,
      teamScoped: false,
      value: 1234,
    });
  });

  it("swallows a failing sink so telemetry cannot 500 a resolved section", () => {
    mockLogInfo.mockImplementation(() => {
      throw new Error("drain unavailable");
    });

    expect(() => emitInsightsSectionLatency(SAMPLE)).not.toThrow();
    expect(mockLogInfo).toHaveBeenCalledTimes(1);
  });
});
