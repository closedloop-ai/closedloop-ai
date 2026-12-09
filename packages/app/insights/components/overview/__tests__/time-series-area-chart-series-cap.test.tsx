import {
  CHART_COLOR_TOKENS,
  CHART_OTHER_SERIES_COLOR,
  CHART_SERIES_COLOR_LIMIT,
  CHART_SERIES_TOKEN_INDEXES,
  chartSeriesColor,
} from "@repo/design-system/components/ui/chart-colors";
import { CHART_OTHER_SERIES_LABEL } from "@repo/design-system/components/ui/chart-series-fold";
import type {
  TimeSeriesPointDatum,
  TimeSeriesSeriesDef,
} from "@repo/design-system/components/ui/time-series-area-chart";
import { TimeSeriesAreaChart } from "@repo/design-system/components/ui/time-series-area-chart";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";

const COLLIDING_SERIES_COUNT = 17;

const AGGREGATE_BAND_PATTERN = /^Other models \(/;
const ANY_AGGREGATE_BAND_PATTERN = (text: string) =>
  text.startsWith(CHART_OTHER_SERIES_LABEL);

const series: TimeSeriesSeriesDef[] = Array.from(
  { length: COLLIDING_SERIES_COUNT },
  (_unused, index) => ({ key: `model-${index}`, label: `model-${index}` })
);

const points: TimeSeriesPointDatum[] = [
  {
    date: "2026-07-01",
    values: Object.fromEntries(
      series.map((entry, index) => [
        entry.key,
        (COLLIDING_SERIES_COUNT - index) * 100,
      ])
    ),
  },
  {
    date: "2026-07-02",
    values: Object.fromEntries(
      series.map((entry, index) => [
        entry.key,
        (COLLIDING_SERIES_COUNT - index) * 50,
      ])
    ),
  },
];

function renderedFills(container: HTMLElement): string[] {
  return Array.from(container.querySelectorAll(".recharts-area")).map(
    (area) => area.querySelector("path")?.getAttribute("fill") ?? ""
  );
}

describe("TimeSeriesAreaChart series cap (ISS-5523)", () => {
  it("draws no two series in the same fill at the count that collides today", () => {
    const { container } = render(
      <TimeSeriesAreaChart
        maxSeries={CHART_SERIES_COLOR_LIMIT}
        otherSeriesLabel="Other models"
        points={points}
        series={series}
      />
    );

    const fills = renderedFills(container).filter(Boolean);
    expect(fills.length).toBeGreaterThan(0);
    expect(new Set(fills).size).toBe(fills.length);
  });

  it("names the aggregate band with how many series it stands for", () => {
    render(
      <TimeSeriesAreaChart
        maxSeries={CHART_SERIES_COLOR_LIMIT}
        otherSeriesLabel="Other models"
        points={points}
        series={series}
      />
    );

    expect(
      screen.getByRole("button", { name: "Other models (7)" })
    ).toBeInTheDocument();
  });

  it("keeps the highest-magnitude series and folds only the tail", () => {
    render(
      <TimeSeriesAreaChart
        maxSeries={CHART_SERIES_COLOR_LIMIT}
        otherSeriesLabel="Other models"
        points={points}
        series={series}
      />
    );

    expect(screen.getByRole("button", { name: "model-0" })).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "model-16" })
    ).not.toBeInTheDocument();
  });

  it("leaves a population that already fits completely untouched", () => {
    const fitting = series.slice(0, CHART_SERIES_COLOR_LIMIT);
    render(
      <TimeSeriesAreaChart
        maxSeries={CHART_SERIES_COLOR_LIMIT}
        otherSeriesLabel="Other models"
        points={points}
        series={fitting}
      />
    );

    for (const entry of fitting) {
      expect(
        screen.getByRole("button", { name: entry.label })
      ).toBeInTheDocument();
    }
    expect(screen.queryByText(AGGREGATE_BAND_PATTERN)).not.toBeInTheDocument();
  });

  it("still draws every series, palette wrap and all, while the gate is closed", () => {
    const { container } = render(
      <TimeSeriesAreaChart points={points} series={series} />
    );

    expect(renderedFills(container)).toHaveLength(COLLIDING_SERIES_COUNT);
    expect(
      screen.queryByText(ANY_AGGREGATE_BAND_PATTERN)
    ).not.toBeInTheDocument();
  });
});

describe("series cap collision guards (ISS-5523 review)", () => {
  it("never paints a real series the aggregate band's neutral, whatever cap is asked for", () => {
    const { container } = render(
      <TimeSeriesAreaChart
        maxSeries={CHART_SERIES_COLOR_LIMIT + 5}
        otherSeriesLabel="Other models"
        points={points}
        series={series}
      />
    );

    const fills = renderedFills(container).filter(Boolean);
    expect(new Set(fills).size).toBe(fills.length);
  });

  it("keeps a colorOffset from pushing the last series onto the aggregate's colour", () => {
    const { container } = render(
      <TimeSeriesAreaChart
        colorOffset={1}
        maxSeries={CHART_SERIES_COLOR_LIMIT}
        otherSeriesLabel="Other models"
        points={points}
        series={series}
      />
    );

    const fills = renderedFills(container).filter(Boolean);
    expect(new Set(fills).size).toBe(fills.length);
  });
});

describe("series cap boundary at exactly one series past the cap (whitlockk review)", () => {
  const BOUNDARY_COUNT = CHART_SERIES_COLOR_LIMIT + 1;
  const boundarySeries = series.slice(0, BOUNDARY_COUNT);

  function renderBoundary() {
    return render(
      <TimeSeriesAreaChart
        maxSeries={CHART_SERIES_COLOR_LIMIT}
        otherSeriesLabel="Other models"
        points={points}
        series={boundarySeries}
      />
    );
  }

  it("folds the overflow series instead of drawing one past the last palette slot", () => {
    renderBoundary();

    expect(
      screen.getByRole("button", { name: "Other models (1)" })
    ).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "model-0" })).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: `model-${BOUNDARY_COUNT - 1}` })
    ).not.toBeInTheDocument();
  });

  it("lets only the aggregate band wear the reserved neutral", () => {
    const { container } = renderBoundary();

    const fills = renderedFills(container).filter(Boolean);
    const neutralCount = fills.filter(
      (fill) => fill === CHART_OTHER_SERIES_COLOR
    ).length;

    expect(neutralCount).toBe(1);
    expect(
      screen.getByRole("button", { name: "Other models (1)" })
    ).toBeInTheDocument();
    expect(new Set(fills).size).toBe(fills.length);
  });

  it("never lets a real series reach the palette's overflow colour, across the boundary", () => {
    for (const count of [
      CHART_SERIES_COLOR_LIMIT - 1,
      CHART_SERIES_COLOR_LIMIT,
      CHART_SERIES_COLOR_LIMIT + 1,
      CHART_SERIES_COLOR_LIMIT + 2,
    ]) {
      const { container, unmount } = render(
        <TimeSeriesAreaChart
          maxSeries={CHART_SERIES_COLOR_LIMIT}
          otherSeriesLabel="Other models"
          points={points}
          series={series.slice(0, count)}
        />
      );

      const fills = renderedFills(container).filter(Boolean);
      const neutralCount = fills.filter(
        (fill) => fill === CHART_OTHER_SERIES_COLOR
      ).length;
      const aggregateBands = screen.queryAllByRole("button", {
        name: AGGREGATE_BAND_PATTERN,
      }).length;

      expect(neutralCount).toBe(aggregateBands);
      expect(new Set(fills).size).toBe(fills.length);
      unmount();
    }
  });
});

describe("aggregate band under the interactive legend (FEA-4264 x ISS-5523)", () => {
  it("hides and restores the aggregate band like any other series", async () => {
    const user = userEvent.setup();
    const { container } = render(
      <TimeSeriesAreaChart
        maxSeries={CHART_SERIES_COLOR_LIMIT}
        otherSeriesLabel="Other models"
        points={points}
        series={series}
      />
    );

    const band = screen.getByRole("button", { name: "Other models (7)" });
    const withBand = renderedFills(container).length;

    await user.click(band);
    expect(renderedFills(container)).toHaveLength(withBand - 1);
    expect(band).toHaveAttribute("aria-pressed", "false");

    await user.click(band);
    expect(renderedFills(container)).toHaveLength(withBand);
  });
});

describe("chartSeriesColor (ISS-5523)", () => {
  it("gives every slot within the limit a distinct token", () => {
    const colors = Array.from({ length: CHART_SERIES_COLOR_LIMIT }, (_u, i) =>
      chartSeriesColor(i)
    );
    expect(new Set(colors).size).toBe(CHART_SERIES_COLOR_LIMIT);
  });

  it("seats every palette token exactly once", () => {
    expect([...CHART_SERIES_TOKEN_INDEXES].sort((a, b) => a - b)).toEqual(
      CHART_COLOR_TOKENS.map((_unused, index) => index)
    );
  });

  it("does not wrap past the limit — the overflow colour is not slot 0's", () => {
    expect(chartSeriesColor(CHART_SERIES_COLOR_LIMIT)).not.toBe(
      chartSeriesColor(0)
    );
  });
});
