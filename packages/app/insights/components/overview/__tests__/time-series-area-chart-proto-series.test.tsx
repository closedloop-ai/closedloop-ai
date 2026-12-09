import type {
  TimeSeriesPointDatum,
  TimeSeriesSeriesDef,
} from "@repo/design-system/components/ui/time-series-area-chart";
import { TimeSeriesAreaChart } from "@repo/design-system/components/ui/time-series-area-chart";
import { render } from "@testing-library/react";
import { describe, expect, it } from "vitest";

const SERIES: TimeSeriesSeriesDef[] = [
  { key: "__proto__", label: "Proto Model" },
  { key: "gpt-5-codex", label: "gpt-5-codex" },
];

const POINTS: TimeSeriesPointDatum[] = [
  { date: "2026-06-01", values: { ["__proto__"]: 1500, "gpt-5-codex": 900 } },
  { date: "2026-06-02", values: { ["__proto__"]: 700, "gpt-5-codex": 400 } },
];

describe("TimeSeriesAreaChart: a series named __proto__ (ISS-8565)", () => {
  it("draws the __proto__ series instead of silently dropping it", () => {
    const { container } = render(
      <TimeSeriesAreaChart points={POINTS} series={SERIES} />
    );

    expect(container.querySelectorAll(".recharts-area")).toHaveLength(
      SERIES.length
    );
  });

  it("still names the __proto__ series in the legend", () => {
    const { container } = render(
      <TimeSeriesAreaChart points={POINTS} series={SERIES} />
    );

    expect(container.textContent).toContain("Proto Model");
  });

  it("draws every ordinary series unchanged", () => {
    const ordinary: TimeSeriesSeriesDef[] = [
      { key: "claude-opus-4-5", label: "claude-opus-4-5" },
      { key: "gpt-5-codex", label: "gpt-5-codex" },
    ];
    const { container } = render(
      <TimeSeriesAreaChart
        points={[
          {
            date: "2026-06-01",
            values: { "claude-opus-4-5": 10, "gpt-5-codex": 20 },
          },
        ]}
        series={ordinary}
      />
    );

    expect(container.querySelectorAll(".recharts-area")).toHaveLength(2);
  });
});
