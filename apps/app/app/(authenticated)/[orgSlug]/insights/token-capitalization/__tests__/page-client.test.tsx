import { InsightsPeriod, InsightsScope } from "@repo/api/src/types/insights";
import type { TokenCapitalizationReportResponse } from "@repo/api/src/types/token-capitalization";
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { installPointerCaptureShims } from "@/__tests__/helpers/pointer-capture-shims";

const mocks = vi.hoisted(() => ({ useTokenCapitalizationReport: vi.fn() }));

vi.mock("@/hooks/queries/use-session-analytics", () => ({
  useTokenCapitalizationReport: mocks.useTokenCapitalizationReport,
}));
vi.mock("@repo/design-system/components/ui/time-series-area-chart", () => ({
  TimeSeriesAreaChart: () => <div data-testid="trend" />,
}));

const { TokenCapitalizationPageClient } = await import("../page-client");

const RESPONSE: TokenCapitalizationReportResponse = {
  windowStart: "2026-09-29T00:00:00.000Z",
  windowEnd: "2026-10-29T00:00:00.000Z",
  asOf: "2026-10-28T12:00:00.000Z",
  usage: [
    {
      id: "row-1",
      sessionId: "session-1",
      sessionName: "Build the ledger export",
      actorId: "user-1",
      actorName: "Dana Whitaker",
      repositoryFullName: "acme/ledger",
      harness: "claude",
      model: "claude-opus-4",
      phase: "implementation",
      projectId: "project-1",
      firstEventAt: "2026-10-20T09:00:00.000Z",
      lastEventAt: "2026-10-20T09:30:00.000Z",
      eventCount: 4,
      inputTokens: 1000,
      outputTokens: 500,
      cacheReadTokens: 200,
      cacheWriteTokens: 100,
      estimatedCostUsd: 1.5,
    },
  ],
  projects: [{ id: "project-1", name: "Ledger", teamName: "Platform" }],
  artifacts: [],
  sessionArtifacts: [],
};

function stubQuery(state: {
  isPending?: boolean;
  isError?: boolean;
  data?: TokenCapitalizationReportResponse;
}) {
  mocks.useTokenCapitalizationReport.mockReturnValue({
    isPending: state.isPending ?? false,
    isError: state.isError ?? false,
    data: state.data,
  });
}

describe("TokenCapitalizationPageClient", () => {
  installPointerCaptureShims();
  beforeEach(() => {
    mocks.useTokenCapitalizationReport.mockReset();
  });
  afterEach(cleanup);

  it("reads the default Insights window and scope", () => {
    stubQuery({ data: RESPONSE });
    render(<TokenCapitalizationPageClient />);

    expect(mocks.useTokenCapitalizationReport).toHaveBeenCalledWith(
      InsightsPeriod.Month,
      InsightsScope.Org
    );
  });

  it("renders the report on the response's usage, pending Finance review", () => {
    stubQuery({ data: RESPONSE });
    render(<TokenCapitalizationPageClient />);

    expect(
      screen.getByRole("heading", { level: 1, name: "Token capitalization" })
    ).toBeVisible();
    expect(screen.getByText("4 usage events")).toBeVisible();
    expect(screen.getByText("Accounting treatment not reviewed")).toBeVisible();
    expect(screen.getByText("Ledger")).toBeVisible();
    expect(
      screen.queryByRole("button", { name: "Reporting window" })
    ).toBeNull();
  });

  it("offers only bounded periods and re-reads on a period change", async () => {
    stubQuery({ data: RESPONSE });
    render(<TokenCapitalizationPageClient />);

    await userEvent.click(
      screen.getByRole("combobox", { name: "Time period" })
    );
    expect(screen.queryByRole("option", { name: "All time" })).toBeNull();
    await userEvent.click(screen.getByRole("option", { name: "7 days" }));

    expect(mocks.useTokenCapitalizationReport).toHaveBeenLastCalledWith(
      InsightsPeriod.Week,
      InsightsScope.Org
    );
  });

  it("shows the loading state while the read is pending", () => {
    stubQuery({ isPending: true });
    render(<TokenCapitalizationPageClient />);

    expect(
      screen.getByRole("status", { name: "Loading accounting report" })
    ).toBeInTheDocument();
  });

  it("shows the unavailable state, not zero, when the read fails", () => {
    stubQuery({ isError: true });
    render(<TokenCapitalizationPageClient />);

    expect(screen.getByText("Report unavailable")).toBeVisible();
    expect(screen.queryByText("Accounting treatment not reviewed")).toBeNull();
  });

  it("shows the no-activity state for a window with no recorded usage", () => {
    stubQuery({ data: { ...RESPONSE, usage: [] } });
    render(<TokenCapitalizationPageClient />);

    expect(screen.getByText("No activity in this scope.")).toBeVisible();
  });
});
