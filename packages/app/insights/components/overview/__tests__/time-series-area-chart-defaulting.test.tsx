import type {
  TimeSeriesPointDatum,
  TimeSeriesSeriesDef,
} from "@repo/design-system/components/ui/time-series-area-chart";
import { TimeSeriesAreaChart } from "@repo/design-system/components/ui/time-series-area-chart";
import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";

describe("TimeSeriesAreaChart missing-per-bucket-key defaulting", () => {
  const series: TimeSeriesSeriesDef[] = [
    { key: "claude-opus-4-8", label: "claude-opus-4-8" },
    { key: "gpt-5", label: "gpt-5" },
  ];

  it("treats a declared key missing from the bucket as 0 (all-zero range → empty-state)", () => {
    const points: TimeSeriesPointDatum[] = [
      { date: "2026-07-01", values: { "claude-opus-4-8": 0 } },
    ];

    render(
      <TimeSeriesAreaChart
        emptyMessage="Token usage wasn't recorded for this range"
        points={points}
        series={series}
      />
    );

    expect(
      screen.getByText("Token usage wasn't recorded for this range")
    ).toBeInTheDocument();
  });

  it("keeps a bucket non-empty when a present key is non-zero even though a sibling key is missing", () => {
    const points: TimeSeriesPointDatum[] = [
      { date: "2026-07-01", values: { "claude-opus-4-8": 10 } },
    ];

    render(
      <TimeSeriesAreaChart
        emptyMessage="Token usage wasn't recorded for this range"
        points={points}
        series={series}
      />
    );

    expect(
      screen.queryByText("Token usage wasn't recorded for this range")
    ).not.toBeInTheDocument();
  });
});
