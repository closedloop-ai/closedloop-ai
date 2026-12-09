import { DonutChart } from "@repo/design-system/components/ui/donut-chart";
import type {
  TimeSeriesPointDatum,
  TimeSeriesSeriesDef,
} from "@repo/design-system/components/ui/time-series-area-chart";
import { TimeSeriesAreaChart } from "@repo/design-system/components/ui/time-series-area-chart";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";

const series: TimeSeriesSeriesDef[] = [
  { key: "claude-opus-4-8", label: "claude-opus-4-8" },
  { key: "gpt-5", label: "gpt-5" },
];

const points: TimeSeriesPointDatum[] = [
  { date: "2026-07-01", values: { "claude-opus-4-8": 100, "gpt-5": 40 } },
  { date: "2026-07-02", values: { "claude-opus-4-8": 60, "gpt-5": 80 } },
];

function renderChart() {
  return render(<TimeSeriesAreaChart points={points} series={series} />);
}

function legendButton(name: string): HTMLElement {
  return screen.getByRole("button", { name });
}

function drawnAreaCount(container: HTMLElement): number {
  return container.querySelectorAll(".recharts-area").length;
}

describe("TimeSeriesAreaChart interactive legend (web adapter)", () => {
  it("renders each series legend key as an aria-pressed toggle button", () => {
    renderChart();

    const claude = legendButton("claude-opus-4-8");
    const gpt = legendButton("gpt-5");

    expect(claude).toHaveAttribute("aria-pressed", "true");
    expect(gpt).toHaveAttribute("aria-pressed", "true");
  });

  it("toggles a single series off and back on independently on click", async () => {
    const user = userEvent.setup();
    renderChart();

    await user.click(legendButton("claude-opus-4-8"));

    expect(legendButton("claude-opus-4-8")).toHaveAttribute(
      "aria-pressed",
      "false"
    );
    expect(legendButton("gpt-5")).toHaveAttribute("aria-pressed", "true");

    await user.click(legendButton("claude-opus-4-8"));
    expect(legendButton("claude-opus-4-8")).toHaveAttribute(
      "aria-pressed",
      "true"
    );
  });

  it("can hide every-but-one series, isolating a single series", async () => {
    const user = userEvent.setup();
    renderChart();

    await user.click(legendButton("gpt-5"));

    expect(legendButton("gpt-5")).toHaveAttribute("aria-pressed", "false");
    expect(legendButton("claude-opus-4-8")).toHaveAttribute(
      "aria-pressed",
      "true"
    );
  });

  it("keeps the hidden entry in the legend and readable, not struck-through or removed", async () => {
    const user = userEvent.setup();
    renderChart();

    await user.click(legendButton("gpt-5"));

    const gpt = legendButton("gpt-5");
    expect(gpt).toBeInTheDocument();
    const label = within(gpt).getByText("gpt-5");
    expect(label).not.toHaveClass("line-through");
    expect(gpt).not.toHaveClass("opacity-40");
  });

  it("refuses to hide the last visible series so the chart never empties", async () => {
    const user = userEvent.setup();
    renderChart();

    await user.click(legendButton("gpt-5"));
    expect(legendButton("gpt-5")).toHaveAttribute("aria-pressed", "false");

    await user.click(legendButton("claude-opus-4-8"));
    expect(legendButton("claude-opus-4-8")).toHaveAttribute(
      "aria-pressed",
      "true"
    );
  });

  it("reveals a Show all reset once a series is hidden and restores every series", async () => {
    const user = userEvent.setup();
    renderChart();

    expect(
      screen.queryByRole("button", { name: "Show all" })
    ).not.toBeInTheDocument();

    await user.click(legendButton("gpt-5"));

    const showAll = screen.getByRole("button", { name: "Show all" });
    await user.click(showAll);

    expect(legendButton("gpt-5")).toHaveAttribute("aria-pressed", "true");
    expect(legendButton("claude-opus-4-8")).toHaveAttribute(
      "aria-pressed",
      "true"
    );
    expect(
      screen.queryByRole("button", { name: "Show all" })
    ).not.toBeInTheDocument();
  });

  it("isolates a series on double-click and restores all on a second double-click", async () => {
    const user = userEvent.setup();
    renderChart();

    await user.dblClick(legendButton("claude-opus-4-8"));
    expect(legendButton("claude-opus-4-8")).toHaveAttribute(
      "aria-pressed",
      "true"
    );
    expect(legendButton("gpt-5")).toHaveAttribute("aria-pressed", "false");

    await user.dblClick(legendButton("claude-opus-4-8"));
    expect(legendButton("gpt-5")).toHaveAttribute("aria-pressed", "true");
  });

  it("drops the plotted area when its series is hidden, not just the button", async () => {
    const user = userEvent.setup();
    const { container } = renderChart();

    expect(drawnAreaCount(container)).toBe(2);

    await user.click(legendButton("gpt-5"));

    expect(drawnAreaCount(container)).toBe(1);

    await user.click(legendButton("gpt-5"));
    expect(drawnAreaCount(container)).toBe(2);
  });

  it("clears hidden series when its data identity (resetKey) changes without a remount", async () => {
    const user = userEvent.setup();
    const { rerender } = render(
      <TimeSeriesAreaChart
        points={points}
        resetKey="metric-a"
        series={series}
      />
    );

    await user.click(legendButton("gpt-5"));
    expect(legendButton("gpt-5")).toHaveAttribute("aria-pressed", "false");

    rerender(
      <TimeSeriesAreaChart
        points={points}
        resetKey="metric-b"
        series={series}
      />
    );

    expect(legendButton("gpt-5")).toHaveAttribute("aria-pressed", "true");
  });

  it("hides the comparison trend line from the plot when its legend entry is toggled off", async () => {
    const user = userEvent.setup();
    const { container } = render(
      <TimeSeriesAreaChart
        comparison={{ points, series }}
        comparisonLabel="Prev period"
        points={points}
        series={series}
      />
    );

    expect(container.querySelectorAll(".recharts-line")).toHaveLength(1);

    await user.click(legendButton("Prev period"));

    expect(legendButton("Prev period")).toHaveAttribute(
      "aria-pressed",
      "false"
    );
    expect(container.querySelectorAll(".recharts-line")).toHaveLength(0);
  });
});

const donutData = [
  { key: "agent", label: "Agent", value: 60 },
  { key: "human", label: "Human", value: 40 },
];

describe("DonutChart static legend (web adapter)", () => {
  it("renders a legend entry per slice with no toggle buttons", () => {
    render(<DonutChart data={donutData} />);

    expect(screen.getByText("Agent")).toBeInTheDocument();
    expect(screen.getByText("Human")).toBeInTheDocument();

    expect(screen.queryAllByRole("button")).toHaveLength(0);
    expect(
      screen.queryByRole("button", { name: "Show all" })
    ).not.toBeInTheDocument();
  });

  it("renders its empty state instead of a ring when every slice is zero", () => {
    render(
      <DonutChart
        data={[
          { key: "agent", label: "Agent", value: 0 },
          { key: "human", label: "Human", value: 0 },
        ]}
        emptyMessage="No usage yet"
      />
    );

    expect(screen.getByText("No usage yet")).toBeInTheDocument();
  });
});
