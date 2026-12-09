import { BranchMetricAvailability } from "@repo/api/src/types/branch-metrics";
import {
  BranchesSummaryAnalyticsSignal,
  Surface,
  type SurfaceAnalyticsCapture,
  SurfaceAnalyticsEvent,
} from "@repo/api/src/types/surface-analytics";
import { MATCHING_TOTAL_UNAVAILABLE } from "@repo/app/shared/lib/matching-total";
import { render, screen } from "@testing-library/react";
import type { ReactNode } from "react";
import { describe, expect, it, vi } from "vitest";
import { GitHubConnectAction } from "../../../github/lib/github-connect-action";
import { GITHUB_CONNECT_COPY } from "../../../github/lib/github-connect-copy";
import { GatedMetricIndicatorVariant } from "../../../shared/components/gated-metric-indicator";
import { SurfaceAnalyticsProvider } from "../../../shared/observability/surface-analytics-context";
import { BranchCohortNoticeKind } from "../../lib/branch-cohort-transparency";
import { BRANCH_METRIC_UNAVAILABLE_DETAIL } from "../approved-branch-metric-card";
import {
  makeBranchAnalytics,
  makeBranchListMetrics,
} from "../branch-analytics-fixtures";
import {
  BranchesListSummaryBand,
  type BranchesListSummaryBandProps,
} from "../branches-list-summary-band";
import { ConnectGitHubIndicator } from "../connect-github-indicator";

const CONNECT_GITHUB_BUTTON_NAME_PATTERN = /connect (?:to )?github/i;
const CONNECT_EXPLANATION =
  GITHUB_CONNECT_COPY[GitHubConnectAction.Connect].gatedMetricExplanation;

describe("BranchesListSummaryBand", () => {
  it("resolves the shipped connect control through these locators", () => {
    render(
      <ConnectGitHubIndicator
        connect={{
          action: GitHubConnectAction.Connect,
          onConnect: () => undefined,
        }}
        variant={GatedMetricIndicatorVariant.Centered}
      />
    );

    expect(screen.getByText(CONNECT_EXPLANATION)).toBeDefined();
    expect(
      screen.getByRole("button", { name: CONNECT_GITHUB_BUTTON_NAME_PATTERN })
    ).toBeDefined();
  });

  it("renders no connect-GitHub control when the host passes no githubConnect", () => {
    render(<BranchesListSummaryBand {...BASE_PROPS} summaryAnalyticsErrored />);

    expect(screen.getByRole("button", { name: "Retry" })).toBeDefined();
    expect(screen.getByRole("alert")).toHaveAttribute("data-slot", "alert");
    expect(
      screen.getByText("Couldn't load the summary metrics.")
    ).toBeInTheDocument();
    expect(screen.queryByText(CONNECT_EXPLANATION)).toBeNull();
    expect(
      screen.queryByRole("button", {
        name: CONNECT_GITHUB_BUTTON_NAME_PATTERN,
      })
    ).toBeNull();
    expect(
      screen.queryByRole("link", { name: CONNECT_GITHUB_BUTTON_NAME_PATTERN })
    ).toBeNull();
  });

  it("renders the host's connect outcome beside the strip", () => {
    render(
      <BranchesListSummaryBand
        {...BASE_PROPS}
        githubConnectOutcome={<span>{CONNECT_OUTCOME_MARKER}</span>}
      />
    );

    expect(screen.getByText(CONNECT_OUTCOME_MARKER)).toBeDefined();
  });

  it("ISS-14533 keeps loaded metrics through a failed idle refresh, then recovers", () => {
    const loaded = makeBranchAnalytics({
      canonicalMetrics: makeBranchListMetrics({
        medianPrSize: {
          current: { state: BranchMetricAvailability.Complete, value: 207 },
        },
      }),
    });
    const { rerender } = render(
      <BranchesListSummaryBand {...BASE_PROPS} summaryCards={loaded} />
    );
    expect(screen.getByText("207 LOC")).toBeInTheDocument();
    const loadedUnavailableCount = screen.queryAllByText(
      BRANCH_METRIC_UNAVAILABLE_DETAIL
    ).length;

    rerender(
      <BranchesListSummaryBand
        {...BASE_PROPS}
        summaryAnalyticsErrored
        summaryCards={loaded}
        summaryCardsErrored
      />
    );
    expect(screen.getByText("207 LOC")).toBeInTheDocument();
    expect(
      screen.queryAllByText(BRANCH_METRIC_UNAVAILABLE_DETAIL)
    ).toHaveLength(loadedUnavailableCount);
    expect(screen.getByRole("button", { name: "Retry" })).toBeDefined();

    rerender(<BranchesListSummaryBand {...BASE_PROPS} summaryCards={loaded} />);
    expect(screen.getByText("207 LOC")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Retry" })).toBeNull();
  });

  it.each([
    [true, BranchesSummaryAnalyticsSignal.RefreshFailure],
    [false, BranchesSummaryAnalyticsSignal.LoadFailure],
  ])(
    "ISS-14533 reports a failed read with metrics on hand=%s as %s",
    (hasMetrics, signal) => {
      const capture = vi.fn<SurfaceAnalyticsCapture>();
      const wrapper = ({ children }: { children: ReactNode }) => (
        <SurfaceAnalyticsProvider capture={capture} surface={Surface.Web}>
          {children}
        </SurfaceAnalyticsProvider>
      );
      const summaryCards = hasMetrics ? makeBranchAnalytics() : undefined;
      const { rerender } = render(
        <BranchesListSummaryBand {...BASE_PROPS} summaryCards={summaryCards} />,
        { wrapper }
      );
      rerender(
        <BranchesListSummaryBand
          {...BASE_PROPS}
          summaryCards={summaryCards}
          summaryCardsErrored
        />
      );

      const observed = capture.mock.calls.filter(
        ([event]) => event === SurfaceAnalyticsEvent.BranchesSummaryObserved
      );
      expect(observed).toEqual([
        [
          SurfaceAnalyticsEvent.BranchesSummaryObserved,
          expect.objectContaining({ signal }),
        ],
      ]);
    }
  );

  it("ISS-14533 keeps the actionable failure when no metrics are on hand", () => {
    render(
      <BranchesListSummaryBand
        {...BASE_PROPS}
        summaryAnalyticsErrored
        summaryCardsErrored
      />
    );

    expect(
      screen.getAllByText(BRANCH_METRIC_UNAVAILABLE_DETAIL).length
    ).toBeGreaterThan(0);
    expect(screen.getByRole("button", { name: "Retry" })).toBeDefined();
  });

  it("renders no outcome when the host has none to report", () => {
    render(<BranchesListSummaryBand {...BASE_PROPS} summaryAnalyticsErrored />);

    expect(screen.getByRole("button", { name: "Retry" })).toBeDefined();
    expect(screen.queryByText(CONNECT_OUTCOME_MARKER)).toBeNull();
  });
});

const CONNECT_OUTCOME_MARKER = "connect outcome slot";

const BASE_PROPS = {
  cohortNotice: { kind: BranchCohortNoticeKind.Hidden, total: 0 },
  dateRange: "7d",
  githubReturnStatus: null,
  matchingTotal: MATCHING_TOTAL_UNAVAILABLE,
  onSummaryRetry: () => undefined,
  summaryAnalyticsErrored: false,
  summaryCards: undefined,
  summaryCardsErrored: false,
  summaryCardsPending: false,
  summaryCardsReloading: false,
} satisfies BranchesListSummaryBandProps;
