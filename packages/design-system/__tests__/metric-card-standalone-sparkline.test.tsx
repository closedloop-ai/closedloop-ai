import { MetricCard } from "@closedloop-ai/design-system/components/ui/primitives/metric-card";
import { MetricPolarity } from "@closedloop-ai/design-system/components/ui/primitives/metric-polarity";
import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";

const SERIES = [3, 5, 4, 8, 9, 12];

function sparklineMarks(
  container: HTMLElement
): NodeListOf<SVGPolylineElement> {
  return container.querySelectorAll("svg polyline");
}

function sparklineDots(container: HTMLElement): NodeListOf<SVGCircleElement> {
  return container.querySelectorAll("svg circle");
}

function standaloneCard(series: readonly (number | null)[]) {
  return render(
    <MetricCard
      label="AI spend"
      sparkline={series}
      sparklineWithoutDelta
      value="$1,204"
    />
  );
}

const MARK_WIDTH = 26;

describe("MetricCard standalone sparkline (ISS-10363)", () => {
  it("draws the series with no delta once the consumer opts in", () => {
    const { container } = render(
      <MetricCard
        label="AI spend"
        sparkline={SERIES}
        sparklineWithoutDelta
        value="$1,204"
      />
    );
    expect(sparklineMarks(container)).toHaveLength(1);
    expect(screen.getByText("Trend across the period")).toBeTruthy();
  });

  it("draws nothing extra for a consumer that has not opted in", () => {
    const { container } = render(
      <MetricCard label="AI spend" sparkline={SERIES} value="$1,204" />
    );
    expect(sparklineMarks(container)).toHaveLength(0);
    expect(screen.queryByText("Trend across the period")).toBeNull();
  });

  it("keeps the no-comparison placeholder beside the mark", () => {
    const { container } = render(
      <MetricCard
        deltaPlaceholder={<span>No comparison</span>}
        label="AI spend"
        sparkline={SERIES}
        sparklineWithoutDelta
        value="$1,204"
      />
    );
    expect(sparklineMarks(container)).toHaveLength(1);
    expect(screen.getByText("No comparison")).toBeTruthy();
  });

  it("draws one mark, not two, when a numeric delta is present", () => {
    const { container } = render(
      <MetricCard
        delta={12}
        deltaPolarity={MetricPolarity.HigherIsBetter}
        label="AI spend"
        sparkline={SERIES}
        sparklineWithoutDelta
        value="$1,204"
      />
    );
    expect(sparklineMarks(container)).toHaveLength(1);
    expect(screen.queryByText("Trend across the period")).toBeNull();
  });

  it("holds an uncomputable bucket's slot instead of closing the line over it", () => {
    const { container } = standaloneCard([10, null, 30]);
    expect(sparklineMarks(container)).toHaveLength(0);
    const dots = sparklineDots(container);
    expect(dots).toHaveLength(2);
    expect(Array.from(dots, (dot) => dot.getAttribute("cx"))).toEqual([
      "0.0",
      MARK_WIDTH.toFixed(1),
    ]);
  });

  it("spaces a run by its slots, not by its rank among the known buckets", () => {
    const { container } = standaloneCard([10, 20, 30, null]);
    const marks = sparklineMarks(container);
    expect(marks).toHaveLength(1);
    expect(sparklineDots(container)).toHaveLength(0);
    const xs = (marks[0].getAttribute("points") ?? "")
      .split(" ")
      .map((point) => point.split(",")[0]);
    expect(xs).toEqual(["0.0", "8.7", "17.3"]);
  });

  it("draws nothing for a series with one finite point", () => {
    const { container } = render(
      <MetricCard
        label="AI spend"
        sparkline={[null, 5, null]}
        sparklineWithoutDelta
        value="$1,204"
      />
    );
    expect(sparklineMarks(container)).toHaveLength(0);
    expect(screen.queryByText("Trend across the period")).toBeNull();
  });
});

describe("MetricCard loading trend row (ISS-14493 IL-19)", () => {
  it("holds the trend row while loading, so the card keeps its settled height", () => {
    const { rerender } = render(
      <MetricCard
        label="AI spend"
        loading
        reserveLoadingTrend
        sparklineWithoutDelta
        value=""
      />
    );
    const placeholder = screen.getByTestId("metric-card-trend-placeholder");
    expect(placeholder).toHaveStyle({
      height: "11px",
      width: `${MARK_WIDTH}px`,
    });

    rerender(
      <MetricCard
        label="AI spend"
        sparkline={SERIES}
        sparklineWithoutDelta
        value="$1,204"
      />
    );
    expect(screen.queryByTestId("metric-card-trend-placeholder")).toBeNull();
  });

  it("reserves nothing for a loading card that draws no standalone trend", () => {
    render(<MetricCard label="AI spend" loading value="" />);
    expect(screen.getByText("AI spend")).toBeInTheDocument();
    expect(screen.queryByTestId("metric-card-trend-placeholder")).toBeNull();
  });

  it("keeps the footer and its row height when a requested reserve gives way to the trend", () => {
    const { container, rerender } = render(
      <MetricCard
        label="AI spend"
        loading
        reserveLoadingTrend
        sparklineWithoutDelta
        value=""
      />
    );
    expect(cardHeader(container)).toHaveClass("pb-3");
    expect(cardFooter(container)).not.toBeNull();
    expect(screen.getByTestId("metric-card-trend-placeholder")).toHaveStyle({
      height: "11px",
    });

    rerender(
      <MetricCard
        label="AI spend"
        reserveLoadingTrend
        sparkline={SERIES}
        sparklineWithoutDelta
        value="$1,204"
      />
    );
    expect(cardHeader(container)).toHaveClass("pb-3");
    expect(cardFooter(container)).not.toBeNull();
    expect(screen.queryByTestId("metric-card-trend-placeholder")).toBeNull();
    const marks = sparklineMarks(container);
    expect(marks).toHaveLength(1);
    expect(marks[0].closest("svg")).toHaveAttribute("height", "11");
  });

  it("draws the shipped footerless card, loading and loaded, when no reserve is requested", () => {
    const { container, rerender } = render(
      <MetricCard label="AI spend" loading sparklineWithoutDelta value="" />
    );
    expect(screen.getByText("AI spend")).toBeInTheDocument();
    expect(screen.queryByTestId("metric-card-trend-placeholder")).toBeNull();
    expect(cardFooter(container)).toBeNull();
    expect(cardHeader(container)).toHaveClass("pb-0");

    rerender(
      <MetricCard label="AI spend" sparklineWithoutDelta value="$1,204" />
    );
    expect(screen.getByText("$1,204")).toBeInTheDocument();
    expect(cardFooter(container)).toBeNull();
    expect(cardHeader(container)).toHaveClass("pb-0");
  });
});

function cardHeader(container: HTMLElement): Element | null {
  return container.querySelector('[data-slot="card-header"]');
}

function cardFooter(container: HTMLElement): Element | null {
  return container.querySelector('[data-slot="card-content"]');
}
