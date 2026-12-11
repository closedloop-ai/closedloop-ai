import type { ActivityHeatmap, KpiStat } from "@repo/api/src/types/insights";
import { InsightsSection, KpiFormat } from "@repo/api/src/types/insights";
import type { InsightsSectionData } from "@repo/app/insights/components/tile-content";
import { FeatureFlagAdapterProvider } from "@repo/app/shared/feature-flags/provider";
import { createStaticFeatureFlagAdapter } from "@repo/app/shared/feature-flags/static-feature-flag-adapter";
import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import {
  ROW_UPDATING_DESCRIPTION,
  ROW_UPDATING_LABEL,
  STALE_DELTA_LABEL,
} from "../dashboard-refreshing";
import { DashboardRowContent } from "../dashboard-rows";
import { DASHBOARD_ROWS, DashboardRowTour } from "../dashboard-tiles";

const SELECTED_PERIOD_LABEL = "Last 7 days";
const SELECTED_DELTA_LABEL = "vs. prior 7 days";
const DELTA_VALUE_PATTERN = /\+5%/;
const statsRow = DASHBOARD_ROWS.find(
  (row) => row.tour === DashboardRowTour.Stats
);

const MERGED_KPI: KpiStat = {
  key: "merged",
  label: "PRs shipped",
  value: 42,
  format: KpiFormat.Number,
  deltaPct: 5,
  sub: "",
};

const SECTIONS_WITH_DELTA: InsightsSectionData = {
  [InsightsSection.Delivery]: {
    kpis: [MERGED_KPI],
    charts: {
      branchesWithoutPr: [],
      branchLifespan: [],
      meanTimeToMerge: [],
      prByRepo: [],
      prByState: [],
      prTrend: { series: [], points: [] },
    },
  },
};

const SELECTED_PERIOD_PATTERN = /Last 7 days/;
const HOURLY_DENSITY_PATTERN = /hourly turn density/;

const activityRow = DASHBOARD_ROWS.find(
  (row) => row.tour === DashboardRowTour.Activity
);

const HEATMAP: ActivityHeatmap = {
  days: ["2026-06-18", "2026-06-19"],
  cells: [{ day: "2026-06-18", hour: 9, human: 2, agent: 3 }],
};

describe("DashboardRowContent stale disclosure", () => {
  it("captions the activity card with the selected period while the row is current", () => {
    renderActivityRow(false);

    expect(screen.getByText(SELECTED_PERIOD_PATTERN)).toBeInTheDocument();
    expect(screen.queryByText(ROW_UPDATING_LABEL)).not.toBeInTheDocument();
  });

  it("withdraws the selected-period caption and discloses the update while the row is stale", async () => {
    renderActivityRow(true);

    expect(await screen.findByText(ROW_UPDATING_LABEL)).toBeInTheDocument();
    expect(screen.queryByText(SELECTED_PERIOD_PATTERN)).not.toBeInTheDocument();
  });

  it("paints neither the chip nor the withdrawn caption inside the onset delay", async () => {
    renderActivityRow(true);

    expect(screen.queryByText(ROW_UPDATING_LABEL)).not.toBeInTheDocument();
    expect(screen.getByText(SELECTED_PERIOD_PATTERN)).toBeInTheDocument();
    expect(await screen.findByText(ROW_UPDATING_LABEL)).toBeInTheDocument();
    expect(screen.queryByText(SELECTED_PERIOD_PATTERN)).not.toBeInTheDocument();
  });

  it("announces the sentence from a live region, not an aria-label on the chip", async () => {
    renderActivityRow(true);

    const region = await screen.findByText(ROW_UPDATING_DESCRIPTION);
    expect(region).toBeInTheDocument();
    expect(region).toHaveAttribute("role", "status");
    expect(region).toHaveAttribute("aria-live", "polite");
    expect(screen.getByTitle(ROW_UPDATING_DESCRIPTION)).toBeInTheDocument();
  });

  it("keeps the row's content mounted underneath the disclosure", async () => {
    renderActivityRow(true);
    await screen.findByText(ROW_UPDATING_LABEL);

    expect(screen.getByText("Event Activity")).toBeInTheDocument();
    expect(screen.getByText(HOURLY_DENSITY_PATTERN)).toBeInTheDocument();
  });
});

function renderActivityRow(stale: boolean) {
  if (!activityRow) {
    throw new Error("activity row fixture is missing");
  }
  return render(
    <DashboardRowContent
      autonomySeries={undefined}
      heatmap={HEATMAP}
      modelSeries={undefined}
      periodLabel={SELECTED_PERIOD_LABEL}
      row={activityRow}
      sections={{}}
      stale={stale}
    />
  );
}

describe("DashboardRowContent stale delta caption", () => {
  it("captions the KPI delta with the selected comparison window while the row is current", () => {
    renderStatsRowWithDelta(false);

    expect(screen.getByText(SELECTED_DELTA_LABEL)).toBeInTheDocument();
    expect(screen.queryByText(STALE_DELTA_LABEL)).not.toBeInTheDocument();
  });

  it("withdraws the selected comparison window while the row is stale", async () => {
    renderStatsRowWithDelta(true);

    expect(await screen.findByText(STALE_DELTA_LABEL)).toBeInTheDocument();
    expect(screen.queryByText(SELECTED_DELTA_LABEL)).not.toBeInTheDocument();
  });

  it("keeps the delta NUMBER while withdrawing only the window it claims", async () => {
    renderStatsRowWithDelta(true);

    await screen.findByText(STALE_DELTA_LABEL);
    expect(screen.getByText(DELTA_VALUE_PATTERN)).toBeInTheDocument();
  });
});

describe("DashboardRowUpdatingNotice placement", () => {
  it("renders inside the widget card, so it relocates into the expand dialog with it", async () => {
    renderActivityRow(true);

    const chip = await screen.findByTitle(ROW_UPDATING_DESCRIPTION);
    const card = chip.closest('[data-slot="card"]');
    expect(card).not.toBeNull();
    expect(card?.textContent).toContain("Event Activity");
  });
});

function renderStatsRowWithDelta(stale: boolean) {
  if (!statsRow) {
    throw new Error("stats row fixture is missing");
  }
  return render(
    <FeatureFlagAdapterProvider adapter={createStaticFeatureFlagAdapter()}>
      <DashboardRowContent
        autonomySeries={undefined}
        deltaLabel={SELECTED_DELTA_LABEL}
        heatmap={undefined}
        modelSeries={undefined}
        periodLabel={SELECTED_PERIOD_LABEL}
        row={statsRow}
        sections={SECTIONS_WITH_DELTA}
        stale={stale}
      />
    </FeatureFlagAdapterProvider>
  );
}
