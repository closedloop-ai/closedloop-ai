import type { TokenTrendResponse } from "@repo/api/src/types/agent-component-analytics";
import type { TimeSeries } from "@repo/api/src/types/insights";
import { CHART_SERIES_COLOR_LIMIT } from "@repo/design-system/components/ui/chart-colors";
import { render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { TokenTrendChart } from "../../../../agents/components/workspace/token-trend-chart";
import { ModelUsageChart } from "../model-usage-chart";

const mockUseTokenTrend = vi.fn();
vi.mock("../../../../agents/hooks/use-agent-component-token-trend", () => ({
  useAgentComponentTokenTrend: (slug: string) => mockUseTokenTrend(slug),
}));

const MODEL_COUNT = CHART_SERIES_COLOR_LIMIT + 7;
const FOLDED_COUNT = MODEL_COUNT - CHART_SERIES_COLOR_LIMIT;
const AGGREGATE_NAME = `Other models (${FOLDED_COUNT})`;

const modelKeys = Array.from(
  { length: MODEL_COUNT },
  (_unused, index) => `model-${index}`
);

const manyModelSeries: TimeSeries = {
  series: modelKeys.map((key) => ({ key, label: key })),
  points: ["2026-07-01", "2026-07-02"].map((date, dateIndex) => ({
    date,
    values: Object.fromEntries(
      modelKeys.map((key, index) => [
        key,
        (MODEL_COUNT - index) * (dateIndex + 2),
      ])
    ),
  })),
};

const manyModelTokenTrend: TokenTrendResponse = {
  slug: "skill::rtk",
  models: modelKeys,
  points: modelKeys.map((model, index) => ({
    sessionId: `s${index}`,
    sessionStartedAt: "2026-06-01T10:00:00.000Z",
    model,
    inputTokens: (MODEL_COUNT - index) * 100,
    outputTokens: (MODEL_COUNT - index) * 50,
    cacheReadTokens: 0,
    cacheWriteTokens: 0,
    estimatedCostUsd: (MODEL_COUNT - index) * 0.1,
    runtimeMs: 1000,
    componentInvocations: 1,
    componentErrorCount: 0,
  })),
};

describe("ModelUsageChart series-cap wiring (ISS-5523)", () => {
  it("caps and names the aggregate band", () => {
    render(
      <ModelUsageChart series={manyModelSeries} tokenSeries={undefined} />
    );

    expect(
      screen.getByRole("button", { name: AGGREGATE_NAME })
    ).toBeInTheDocument();
  });
});

describe("TokenTrendChart series-cap wiring (ISS-5523)", () => {
  it("caps and names the aggregate band", () => {
    mockUseTokenTrend.mockReturnValue({
      data: manyModelTokenTrend,
      isLoading: false,
      isError: false,
      error: null,
    });

    render(
      <TokenTrendChart
        sessions={MODEL_COUNT}
        slug="skill::rtk"
        usageSessions={[]}
        versions={[]}
      />
    );

    expect(
      screen.getByRole("button", { name: AGGREGATE_NAME })
    ).toBeInTheDocument();
  });
});
