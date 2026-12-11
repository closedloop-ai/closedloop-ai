import type { BranchAnalytics } from "@repo/api/src/types/branch";
import { BranchKpiState } from "@repo/api/src/types/branch";
import {
  type BranchListMetricBundle,
  BranchMetricAvailability,
  BranchMetricComparisonLabel,
  BranchMetricDisclosure,
  BranchMetricPeriod,
} from "@repo/api/src/types/branch-metrics";
import {
  formatCostPreciseOrDash,
  KPI_NO_VALUE,
} from "@repo/app/shared/lib/format-utils";
import { LIST_SUMMARY_LOADING_DETAIL } from "@repo/app/shared/lib/list-summary-loading-detail";
import { MatchingTotalPhase } from "@repo/app/shared/lib/matching-total";
import {
  ATTRIBUTED_SESSION_COST_LABEL,
  ATTRIBUTED_SESSION_COST_PER_ARTIFACT_LABEL,
} from "@repo/app/shared/lib/session-cost-labels";
import { expectCriticalAxeClean } from "@repo/app/test/a11y/axe";
import {
  A11yTheme,
  expectElementContrast,
  themeBackground,
} from "@repo/app/test/a11y/contrast";
import { A11yThemeRoot } from "@repo/app/test/a11y/react";
import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import {
  kpi,
  makeBranchAnalytics,
  makeBranchListMetrics,
} from "../branch-analytics-fixtures";
import { BranchesSummaryCards } from "../branches-summary-cards";

const A11Y_THEMES = [A11yTheme.Light, A11yTheme.Dark] as const;

const complete = (value: number) =>
  ({
    current: { state: BranchMetricAvailability.Complete, value },
  }) as const;

function makeAnalytics(): BranchAnalytics {
  return makeBranchAnalytics({
    mergeRate: kpi(BranchKpiState.Available, 87),
    totalSpendUsd: kpi(BranchKpiState.Available, 1234.5),
    activeBranchCount: kpi(BranchKpiState.Available, 7),
    canonicalMetrics: makeBranchListMetrics({
      cohortSize: 9,
      activeBranches: complete(7),
      locPerDollar: complete(20),
      totalLocPushed: complete(2000),
      medianPrSize: complete(120),
      aiSpendUsd: complete(1234.5),
      mergeRatePct: complete(87),
    }),
  });
}

function analyticsProps(data: BranchAnalytics | undefined, isError = false) {
  return {
    analytics: data,
    isPending: data === undefined && !isError,
    isError,
  };
}

describe("BranchesSummaryCards (B6 reconciliation)", () => {
  it("fills wrap-mode tracks unless the caller explicitly overrides card sizing", () => {
    const { container, rerender } = render(
      <BranchesSummaryCards {...analyticsProps(makeAnalytics())} wrapBelow />
    );
    const cards = [...container.querySelectorAll('[data-slot="card"]')];

    // The headline, ISS-14615/ISS-14621's two session cost cards, four metrics.
    expect(cards).toHaveLength(7);
    for (const card of cards) {
      expect(card).toHaveClass("w-full");
      expect(card).not.toHaveClass("w-[var(--summary-card-min)]");
    }

    rerender(
      <BranchesSummaryCards
        {...analyticsProps(makeAnalytics())}
        cardClassName="w-fit"
        wrapBelow
      />
    );
    for (const card of container.querySelectorAll('[data-slot="card"]')) {
      expect(card).toHaveClass("w-fit");
      expect(card).not.toHaveClass("w-full");
    }
  });

  it("states the analytics read's attributed session cost (ISS-14615)", () => {
    render(
      <BranchesSummaryCards
        {...analyticsProps({
          ...makeAnalytics(),
          attributedSessionCost: {
            measuredCount: 3,
            populationCount: 3,
            totalUsd: 42.5,
          },
        })}
      />
    );

    const card = screen
      .getByText(ATTRIBUTED_SESSION_COST_LABEL)
      .closest('[data-slot="card"]');
    expect(card).toHaveTextContent(formatCostPreciseOrDash(42.5));
  });

  it("averages a partial cost over the artifacts whose cost is known (ISS-15222)", () => {
    render(
      <BranchesSummaryCards
        {...analyticsProps({
          ...makeAnalytics(),
          attributedSessionCost: {
            measuredCount: 2,
            measuredSubsetTotalUsd: 30,
            populationCount: 5,
          },
        })}
        matchingTotal={{ phase: MatchingTotalPhase.Exact, total: 6 }}
      />
    );

    const card = screen
      .getByText(ATTRIBUTED_SESSION_COST_PER_ARTIFACT_LABEL)
      .closest('[data-slot="card"]');
    expect(card).toHaveTextContent(formatCostPreciseOrDash(15));
    expect(card).not.toHaveTextContent(formatCostPreciseOrDash(5));
  });

  it("takes the no-data dash when an older API omits the attributed cost", () => {
    render(<BranchesSummaryCards {...analyticsProps(makeAnalytics())} />);

    const card = screen
      .getByText(ATTRIBUTED_SESSION_COST_LABEL)
      .closest('[data-slot="card"]');
    expect(card).toHaveTextContent(KPI_NO_VALUE);
  });

  it("renders the five canonical cards in their fixed order", () => {
    const { container } = render(
      <BranchesSummaryCards {...analyticsProps(makeAnalytics())} />
    );
    const labels = [
      "Branches",
      "Median PR size",
      "Total LOC pushed",
      "Merge rate",
      "Pushed LOC per $",
    ];
    const positions = labels.map((label) =>
      (container.textContent ?? "").indexOf(label)
    );

    expect(positions.every((position) => position >= 0)).toBe(true);
    expect(positions).toEqual(
      [...positions].sort((left, right) => left - right)
    );
  });

  it("shows each partial canonical metric's exact disclosure in its info popover", async () => {
    const partial = (value: number, disclosure: BranchMetricDisclosure) => ({
      current: {
        state: BranchMetricAvailability.Partial,
        value,
        disclosure,
      } as const,
    });
    const canonicalMetrics: BranchListMetricBundle = {
      period: BranchMetricPeriod.ThirtyDays,
      label: BranchMetricComparisonLabel.MonthOverMonth,
      window: {
        startAt: "2026-07-06T00:00:00.000Z",
        endAt: "2026-08-05T00:00:00.000Z",
      },
      cohortSize: 4,
      lastActiveAt: {
        state: BranchMetricAvailability.Complete,
        value: "2026-08-05T12:00:00.000Z",
      },
      activeBranches: {
        current: { state: BranchMetricAvailability.Complete, value: 2 },
      },
      canonicalLocPerDollar: partial(20, BranchMetricDisclosure.LocIncomplete),
      locPerDollar: partial(20, BranchMetricDisclosure.CostIncomplete),
      medianPrSize: partial(120, BranchMetricDisclosure.PrIncomplete),
      aiSpendUsd: partial(40, BranchMetricDisclosure.CostIncomplete),
      mergeRatePct: partial(75, BranchMetricDisclosure.DefaultIncomplete),
    };

    render(
      <BranchesSummaryCards
        {...analyticsProps(makeBranchAnalytics({ canonicalMetrics }))}
      />
    );

    for (const disclosure of Object.values(BranchMetricDisclosure)) {
      expect(screen.queryByText(disclosure)).not.toBeInTheDocument();
    }
    expect(screen.getByText("120 LOC*")).toBeInTheDocument();
    expect(await disclosureInInfoPopover("Median PR size")).toContain(
      BranchMetricDisclosure.PrIncomplete
    );
    expect(await disclosureInInfoPopover("Merge rate")).toContain(
      BranchMetricDisclosure.DefaultIncomplete
    );
    const ratioInfo = await disclosureInInfoPopover("Pushed LOC per $");
    expect(ratioInfo).toContain(BranchMetricDisclosure.LocIncomplete);
    expect(ratioInfo).not.toContain(BranchMetricDisclosure.CostIncomplete);
  });

  it("shows the shared loading row while analytics is in flight", () => {
    render(<BranchesSummaryCards {...analyticsProps(undefined)} />);

    expect(screen.queryByText("87%")).not.toBeInTheDocument();
    expect(
      screen.getAllByText(LIST_SUMMARY_LOADING_DETAIL).length
    ).toBeGreaterThanOrEqual(4);
  });

  it.each([
    ["loading", () => analyticsProps(undefined), LIST_SUMMARY_LOADING_DETAIL],
    ["error", () => analyticsProps(undefined, true), "—"],
  ])(
    "never renders a Sample badge in the %s state",
    (_label, buildProps, settledText) => {
      render(<BranchesSummaryCards {...buildProps()} />);

      expect(screen.queryByText("Sample")).not.toBeInTheDocument();
      expect(screen.getAllByText(settledText).length).toBeGreaterThanOrEqual(4);
    }
  );

  it.each([A11yTheme.Light, A11yTheme.Dark])(
    "keeps branch summary cards critical a11y and contrast clean in %s theme",
    async (theme) => {
      const { container } = render(
        <A11yThemeRoot theme={theme}>
          <BranchesSummaryCards {...analyticsProps(makeAnalytics())} />
        </A11yThemeRoot>
      );

      await expectCriticalAxeClean(container);
      expectElementContrast(screen.getByText("Branches"), {
        background: themeBackground(theme),
        label: `branch summary label ${theme}`,
      });
    }
  );

  it.each([
    ["loading", () => analyticsProps(undefined), LIST_SUMMARY_LOADING_DETAIL],
    ["error", () => analyticsProps(undefined, true), "Unavailable"],
    ["available", () => analyticsProps(makeAnalytics()), "Branches"],
  ])(
    "keeps branch KPI %s state a11y and contrast clean",
    async (_state, setup, expectedText) => {
      for (const theme of A11Y_THEMES) {
        const { container, unmount } = render(
          <A11yThemeRoot theme={theme}>
            <BranchesSummaryCards {...setup()} />
          </A11yThemeRoot>
        );

        await expectCriticalAxeClean(container);
        expectElementContrast(screen.getAllByText(expectedText)[0], {
          background: themeBackground(theme),
          label: `branch summary ${_state} ${theme}`,
        });
        unmount();
      }
    }
  );
});

async function disclosureInInfoPopover(label: string): Promise<string> {
  const name = `About ${label}`;
  fireEvent.click(screen.getByRole("button", { name }));
  const dialog = await screen.findByRole("dialog", { name });
  const text = dialog.textContent ?? "";
  fireEvent.keyDown(dialog, { key: "Escape" });
  return text;
}
