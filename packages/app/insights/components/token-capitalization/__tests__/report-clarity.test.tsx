import { cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  toTokenCapitalizationReportData,
  windowedReportFilters,
} from "../../../lib/token-capitalization-report-data";
import { groupReportTurns } from "../report-grouping";
import {
  type ReportFilters,
  ReportGrouping,
  ReportState,
} from "../report-model";
import { phaseCostSegments } from "../report-phase-bars";
import { TokenCapitalizationReport } from "../token-capitalization-report";
import {
  PROJECT_LEDGER,
  PROJECT_SEARCH,
  tokenCapitalizationResponse,
} from "./fixtures/report-usage-fixtures";

vi.mock("@repo/design-system/components/ui/time-series-area-chart", () => ({
  TimeSeriesAreaChart: ({
    series,
  }: {
    series: { key: string; label: string }[];
  }) => (
    <div data-testid="trend-series">
      {series.map((item) => (
        <span key={item.key}>{item.label}</span>
      ))}
    </div>
  ),
}));

const LEDGER_SESSION = /Build the ledger export/;
const data = toTokenCapitalizationReportData(tokenCapitalizationResponse);
const filters: ReportFilters = windowedReportFilters(
  {
    range: "custom",
    team: "all",
    projectId: "all",
    phase: "all",
    treatment: "all",
  },
  tokenCapitalizationResponse
);
afterEach(cleanup);

describe("report on recorded usage", () => {
  it("summarizes the window's usage events, pending review, before exposing individual records", async () => {
    render(
      <TokenCapitalizationReport
        data={data}
        filters={filters}
        onFiltersChange={vi.fn()}
        state={ReportState.Ready}
      />
    );
    expect(screen.getByText("Report data")).toBeVisible();
    expect(screen.getByText("Accounting treatment not reviewed")).toBeVisible();
    expect(screen.getByText("10 usage events")).toBeVisible();
    expect(screen.getByText("3 sessions")).toBeVisible();
    expect(screen.getByTestId("trend-series")).not.toHaveTextContent(
      "Capitalizable"
    );
    expect(screen.getByText(PROJECT_LEDGER.name)).toBeVisible();
    expect(
      screen.getByText(
        `Not connected · Not connected · ${PROJECT_LEDGER.teamName}`
      )
    ).toBeVisible();
    expect(screen.getByText(PROJECT_SEARCH.name)).toBeVisible();
    expect(screen.queryByText("Page subtotal")).toBeNull();

    await userEvent.click(
      screen.getByRole("tab", { name: "Activity evidence" })
    );
    expect(screen.getByText("Page subtotal")).toBeVisible();
    expect(screen.getByRole("status")).toHaveTextContent(
      "1–4 of 4 usage records"
    );
  });

  it("shows an unpriced group's cost as not recorded rather than zero", async () => {
    render(
      <TokenCapitalizationReport
        data={data}
        filters={filters}
        onFiltersChange={vi.fn()}
        state={ReportState.Ready}
      />
    );
    await userEvent.click(
      screen.getByRole("tab", { name: "Activity evidence" })
    );
    const unpricedTrigger = screen
      .getAllByRole("button", { name: LEDGER_SESSION })
      .filter((button) => LEDGER_SESSION.test(button.textContent ?? ""))
      .at(1);
    if (!unpricedTrigger) {
      throw new Error("expected the ledger session's second usage record");
    }
    await userEvent.click(unpricedTrigger);
    const dialog = screen.getByRole("dialog");
    expect(within(dialog).getByText("Not recorded")).toBeVisible();
  });

  it("lets a host own the window: its control replaces the report's UTC picker", () => {
    render(
      <TokenCapitalizationReport
        data={data}
        filters={filters}
        onFiltersChange={vi.fn()}
        state={ReportState.Ready}
        windowControl={<span>host window control</span>}
      />
    );
    expect(screen.getByText("host window control")).toBeVisible();
    expect(
      screen.queryByRole("button", { name: "Reporting window" })
    ).toBeNull();
  });

  it("treats an invalid host-owned window as a failed read, not an input error", () => {
    render(
      <TokenCapitalizationReport
        data={data}
        filters={{ ...filters, startAt: filters.endAt }}
        onFiltersChange={vi.fn()}
        state={ReportState.Ready}
        windowControl={<span>host window control</span>}
      />
    );
    expect(screen.getByText("Report unavailable")).toBeVisible();
    expect(screen.queryByText("Choose a valid UTC time window")).toBeNull();
  });

  it("keeps the report's own picker when no host control is passed", () => {
    render(
      <TokenCapitalizationReport
        data={data}
        filters={filters}
        onFiltersChange={vi.fn()}
        state={ReportState.Ready}
      />
    );
    expect(
      screen.getByRole("button", { name: "Reporting window" })
    ).toBeVisible();
  });

  it("renders the unavailable state with no inferred amounts", () => {
    render(
      <TokenCapitalizationReport
        data={null}
        filters={filters}
        onFiltersChange={vi.fn()}
        state={ReportState.Unavailable}
      />
    );
    expect(screen.getByText("Report unavailable")).toBeVisible();
    expect(screen.queryByText("Report data")).toBeNull();
  });

  it("reconciles phase segments to each project's cost without creating attribution", () => {
    const phases = [...new Set(data.activities.map((row) => row.phase))];
    const groups = groupReportTurns(
      data,
      data.activities,
      ReportGrouping.Project
    );
    for (const group of groups) {
      const segments = phaseCostSegments(group.activities, phases);
      expect(
        segments.reduce((sum, segment) => sum + segment.value, 0)
      ).toBeCloseTo(group.totals.costCents, 8);
    }
    expect(groups.map((group) => group.id).sort()).toEqual(
      [PROJECT_LEDGER.id, PROJECT_SEARCH.id, "unassigned"].sort()
    );
  });
});
