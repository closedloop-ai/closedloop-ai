import { SpendOutcome } from "@closedloop-ai/loops-api/insights";
import type { CategoryBucket } from "@repo/api/src/types/insights";
import { InsightsSection } from "@repo/api/src/types/insights";
import type { CategoryDatum } from "@repo/design-system/components/ui/category-bar-chart";
import { render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { SPEND_OUTCOME_ZERO_MESSAGE } from "../../lib/spend-outcome-palette";
import { getTile, type TileDescriptor } from "../../lib/tile-catalog";
import { InsightsChartContent } from "../tile-content";

vi.mock("@repo/design-system/components/ui/category-bar-chart", () => ({
  CategoryBarChart: ({
    colorByKey,
  }: {
    data: CategoryDatum[];
    colorByKey?: Readonly<Record<string, string>>;
  }) => (
    <div data-testid="mock-category-bar-chart">
      <span data-testid="bar-color-errored">
        {colorByKey?.[SpendOutcome.Errored] ?? "none"}
      </span>
    </div>
  ),
}));

vi.mock("@repo/design-system/components/ui/donut-chart", () => ({
  DonutChart: ({
    colorByKey,
    showSharePercent,
  }: {
    colorByKey?: Readonly<Record<string, string>>;
    showSharePercent?: boolean;
  }) => (
    <div data-testid="mock-donut-chart">
      <span data-testid="donut-share">{String(showSharePercent)}</span>
      <span data-testid="donut-color-errored">
        {colorByKey?.[SpendOutcome.Errored] ?? "none"}
      </span>
    </div>
  ),
}));

const barTile = getTile("chart:spendByOutcome") as TileDescriptor;
const donutTile = getTile("chart:spendByOutcome:donut") as TileDescriptor;

const MEASURED_ZERO: CategoryBucket[] = [
  { key: SpendOutcome.Clean, label: "Ended clean", value: 0 },
  { key: SpendOutcome.Errored, label: "Ended with error", value: 0 },
  { key: SpendOutcome.Running, label: "Still running", value: 0 },
  { key: SpendOutcome.Unknown, label: "Not recorded", value: 0 },
];

const SPENT: CategoryBucket[] = [
  { key: SpendOutcome.Clean, label: "Ended clean", value: 6 },
  { key: SpendOutcome.Errored, label: "Ended with error", value: 3 },
  { key: SpendOutcome.Running, label: "Still running", value: 1 },
  { key: SpendOutcome.Unknown, label: "Not recorded", value: 0 },
];

const EMPTY_SERIES = { series: [], points: [] };

function renderTile(tile: TileDescriptor, spendByOutcome?: CategoryBucket[]) {
  return render(
    <InsightsChartContent
      sections={{
        [InsightsSection.Agents]: {
          kpis: [],
          charts: {
            modelUsageOverTime: EMPTY_SERIES,
            modelBreakdown: [],
            ...(spendByOutcome ? { spendByOutcome } : {}),
          },
        },
      }}
      tile={tile}
    />
  );
}

describe("spend-by-outcome tile content", () => {
  it("names a measured zero instead of reusing the absent-data empty state", () => {
    renderTile(barTile, MEASURED_ZERO);

    expect(screen.getByText(SPEND_OUTCOME_ZERO_MESSAGE)).toBeInTheDocument();
  });

  it("keeps the generic empty state when the chart field is absent entirely", () => {
    renderTile(barTile, undefined);

    expect(
      screen.queryByText(SPEND_OUTCOME_ZERO_MESSAGE)
    ).not.toBeInTheDocument();
  });

  it("colours the failure bucket semantically rather than by palette position", () => {
    renderTile(barTile, SPENT);

    expect(screen.getByTestId("bar-color-errored")).toHaveTextContent(
      "var(--destructive)"
    );
  });

  it("prints the share on the share tile, and colours it semantically too", () => {
    renderTile(donutTile, SPENT);

    expect(screen.getByTestId("donut-share")).toHaveTextContent("true");
    expect(screen.getByTestId("donut-color-errored")).toHaveTextContent(
      "var(--destructive)"
    );
  });
});
