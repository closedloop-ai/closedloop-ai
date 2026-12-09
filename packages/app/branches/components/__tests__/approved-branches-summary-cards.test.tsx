import {
  BranchMetricAvailability,
  BranchMetricComparisonLabel,
  BranchMetricDisclosure,
  BranchMetricPeriod,
} from "@repo/api/src/types/branch-metrics";
import { NO_COMPARISON_LABEL } from "@repo/app/insights/components/kpi-delta-placeholder";
import {
  restoreGridTier,
  stubGridTier,
} from "@repo/app/shared/components/__tests__/summary-card-grid-tier-stub";
import {
  restoreTrackStub,
  stubTrackGap,
  stubTrackWidth,
  type TrackStubDescriptors,
} from "@repo/app/shared/components/__tests__/summary-card-track-stub";
import { FeatureFlagAdapterProvider } from "@repo/app/shared/feature-flags/provider";
import { createStaticFeatureFlagAdapter } from "@repo/app/shared/feature-flags/static-feature-flag-adapter";
import { KPI_NO_VALUE } from "@repo/app/shared/lib/format-utils";
import { LIST_SUMMARY_LOADING_DETAIL } from "@repo/app/shared/lib/list-summary-loading-detail";
import {
  MATCHING_TOTAL_CAPTION,
  MatchingTotalPhase,
} from "@repo/app/shared/lib/matching-total";
import { CardDensity } from "@repo/design-system/components/ui/card-density";
import { render, screen } from "@testing-library/react";
import type { ComponentProps } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { describeMissingBranchComparison } from "../../lib/branch-list-comparison-copy";
import { BRANCH_METRIC_UNAVAILABLE_DETAIL } from "../approved-branch-metric-card";
import { ApprovedBranchesSummaryCards } from "../approved-branches-summary-cards";
import { makeBranchListMetrics } from "../branch-analytics-fixtures";

const PARTIAL_MEDIAN_PR_SIZE = {
  current: {
    state: BranchMetricAvailability.Partial,
    value: 148,
    coverage: { included: 4, total: 6 },
    disclosure: BranchMetricDisclosure.PrIncomplete,
  },
  comparison: {
    label: BranchMetricComparisonLabel.MonthOverMonth,
    priorWindow: {
      startAt: "2026-06-06T00:00:00.000Z",
      endAt: "2026-07-06T00:00:00.000Z",
    },
    deltaPct: {
      state: BranchMetricAvailability.Unavailable,
      value: null,
    },
  },
} as const;

function placeholderForMedian(): HTMLElement | undefined {
  return screen
    .getAllByTestId("kpi-delta-placeholder")
    .find((node) =>
      node.closest("[data-slot='card']")?.textContent?.includes("148 LOC")
    );
}

function renderApproved() {
  return render(
    <ApprovedBranchesSummaryCards
      cardClassName="card"
      isError={false}
      isPending={false}
      metrics={makeBranchListMetrics({
        medianPrSize: PARTIAL_MEDIAN_PR_SIZE,
      })}
    />
  );
}

function renderWithHonestLoading(
  props: ComponentProps<typeof ApprovedBranchesSummaryCards>
) {
  return render(
    <FeatureFlagAdapterProvider
      adapter={createStaticFeatureFlagAdapter({
        enabledFlags: [],
      })}
    >
      <ApprovedBranchesSummaryCards {...props} />
    </FeatureFlagAdapterProvider>
  );
}

function _renderPendingWithoutFlag(
  props: Partial<ComponentProps<typeof ApprovedBranchesSummaryCards>> = {}
) {
  return render(
    <FeatureFlagAdapterProvider
      adapter={createStaticFeatureFlagAdapter({ enabledFlags: [] })}
    >
      <ApprovedBranchesSummaryCards
        cardClassName="card"
        isError={false}
        isPending
        metrics={undefined}
        {...props}
      />
    </FeatureFlagAdapterProvider>
  );
}

describe("ApprovedBranchesSummaryCards (ISS-5714)", () => {
  it("never prints a bare denial under a value it did render", () => {
    renderApproved();

    expect(screen.getByText("148 LOC*")).toBeInTheDocument();

    for (const denial of screen.queryAllByText(
      BRANCH_METRIC_UNAVAILABLE_DETAIL
    )) {
      const card = denial.closest("[data-slot='card']");
      expect(card?.textContent).not.toContain("148 LOC");
    }
  });

  it("names the comparison as the missing thing, not the value", () => {
    renderApproved();

    const medianPlaceholder = placeholderForMedian();
    expect(medianPlaceholder).toBeDefined();
    expect(medianPlaceholder?.textContent).toContain("No comparison");

    expect(medianPlaceholder?.textContent).toContain(
      describeMissingBranchComparison({
        state: BranchMetricAvailability.Unavailable,
        label: BranchMetricComparisonLabel.MonthOverMonth,
      })
    );
  });

  it("does not claim a metric is uncompared when only its baseline is missing", () => {
    render(
      <ApprovedBranchesSummaryCards
        cardClassName="card"
        isError={false}
        isPending={false}
        metrics={makeBranchListMetrics({
          medianPrSize: {
            current: PARTIAL_MEDIAN_PR_SIZE.current,
            comparison: {
              ...PARTIAL_MEDIAN_PR_SIZE.comparison,
              deltaPct: {
                state: BranchMetricAvailability.NotApplicable,
                value: null,
              },
            },
          },
        })}
      />
    );

    const reason = placeholderForMedian()?.textContent ?? "";
    expect(reason).toContain(NO_COMPARISON_LABEL);
    expect(reason).not.toContain("previous month");
    expect(reason).not.toContain("not compared");
  });

  it("drops the bare window caption while the chip is explaining itself", () => {
    render(
      <ApprovedBranchesSummaryCards
        cardClassName="card"
        isError={false}
        isPending={false}
        metrics={makeBranchListMetrics({
          mergeRatePct: {
            current: { state: BranchMetricAvailability.Complete, value: 12 },
            comparison: {
              ...PARTIAL_MEDIAN_PR_SIZE.comparison,
            },
          },
        })}
      />
    );

    const card = screen.getByText("Merge rate").closest("[data-slot='card']");
    expect(
      card?.querySelector("[data-testid='kpi-delta-placeholder']")
    ).not.toBeNull();
    expect(card?.textContent).toContain("12%");
    expect(card?.textContent).not.toContain(
      BranchMetricComparisonLabel.MonthOverMonth
    );
  });

  it("types an omitted finite-window comparison instead of showing a bare caption", () => {
    render(
      <ApprovedBranchesSummaryCards
        cardClassName="card"
        isError={false}
        isPending={false}
        metrics={makeBranchListMetrics({
          medianPrSize: { current: PARTIAL_MEDIAN_PR_SIZE.current },
        })}
      />
    );

    expect(screen.getByText("148 LOC*")).toBeInTheDocument();
    const placeholder = placeholderForMedian();
    expect(placeholder?.textContent).toContain("No comparison");
    expect(placeholder?.textContent).toContain("missing data");
    const card = placeholder?.closest("[data-slot='card']");
    expect(card?.textContent).not.toContain(
      BranchMetricComparisonLabel.MonthOverMonth
    );
  });

  it("renders no comparison affordance for the all-time range", () => {
    render(
      <ApprovedBranchesSummaryCards
        cardClassName="card"
        isError={false}
        isPending={false}
        metrics={makeBranchListMetrics({
          period: BranchMetricPeriod.All,
          label: BranchMetricComparisonLabel.AllTime,
          medianPrSize: { current: PARTIAL_MEDIAN_PR_SIZE.current },
        })}
      />
    );

    expect(screen.getByText("148 LOC*")).toBeInTheDocument();
    expect(screen.queryByTestId("kpi-delta-placeholder")).toBeNull();
  });
});

/**
 * The row's cards — the headline, ISS-14615/ISS-14621's two session cost
 * cards, the four canonical metrics — and the two slots a comparing shell
 * skeletons.
 */
const BRANCH_CARD_COUNT = 7;
const SKELETONS_PER_COMPARING_CARD = 2;

describe("ApprovedBranchesSummaryCards honest never-loaded state (ISS-8510)", () => {
  it("skeletons values and finite comparison slots before the first bundle loads", () => {
    const { container } = renderWithHonestLoading({
      cardClassName: "card",
      isError: false,
      isPending: true,
      metrics: undefined,
      reservesPendingComparisonSlot: true,
    });

    expect(screen.queryByText(KPI_NO_VALUE)).toBeNull();
    expect(screen.getAllByText(LIST_SUMMARY_LOADING_DETAIL)).toHaveLength(
      BRANCH_CARD_COUNT
    );
    expect(container.querySelector('[aria-busy="true"]')).not.toBeNull();
    expect(container.querySelectorAll('[data-slot="skeleton"]')).toHaveLength(
      BRANCH_CARD_COUNT * SKELETONS_PER_COMPARING_CARD
    );

    expect(
      container.querySelectorAll('[class~="h-5"][class~="w-24"]')
    ).toHaveLength(BRANCH_CARD_COUNT);
  });

  it("does not reserve a comparison slot for all time while never-loaded", () => {
    const { container } = renderWithHonestLoading({
      cardClassName: "card",
      isError: false,
      isPending: true,
      metrics: undefined,
      reservesPendingComparisonSlot: false,
    });

    expect(container.querySelectorAll('[data-slot="skeleton"]')).toHaveLength(
      BRANCH_CARD_COUNT
    );
    expect(container.querySelector('[class~="h-4"][class~="w-24"]')).toBeNull();
  });

  it("skeletons a metrics-backed pending refresh too, like the Sessions strip", () => {
    const { container } = renderWithHonestLoading({
      cardClassName: "card",
      isError: false,
      isPending: true,
      metrics: makeBranchListMetrics({
        activeBranches: {
          current: { state: BranchMetricAvailability.Complete, value: 12 },
        },
      }),
      reservesPendingComparisonSlot: true,
    });

    expect(screen.queryByText("12")).toBeNull();
    expect(screen.queryByText(KPI_NO_VALUE)).toBeNull();
    expect(screen.getAllByText(LIST_SUMMARY_LOADING_DETAIL)).toHaveLength(
      BRANCH_CARD_COUNT
    );
    expect(container.querySelectorAll('[data-slot="skeleton"]')).toHaveLength(
      BRANCH_CARD_COUNT * SKELETONS_PER_COMPARING_CARD
    );
    expect(container.querySelector('[aria-busy="true"]')).not.toBeNull();
  });

  it("keeps failed or non-pending missing reads on the unavailable dash path", () => {
    const { container: failed } = renderWithHonestLoading({
      cardClassName: "card",
      isError: true,
      isPending: false,
      metrics: undefined,
      reservesPendingComparisonSlot: true,
    });
    expect(screen.getAllByText(KPI_NO_VALUE)).toHaveLength(BRANCH_CARD_COUNT);

    expect(screen.getAllByText(BRANCH_METRIC_UNAVAILABLE_DETAIL)).toHaveLength(
      BRANCH_CARD_COUNT - 1
    );
    expect(screen.getByText(MATCHING_TOTAL_CAPTION)).toBeInTheDocument();
    expect(failed.querySelector('[data-slot="skeleton"]')).toBeNull();

    const { container: missing } = renderWithHonestLoading({
      cardClassName: "card",
      isError: false,
      isPending: false,
      metrics: undefined,
      reservesPendingComparisonSlot: true,
    });
    expect(missing.querySelector('[data-slot="skeleton"]')).toBeNull();
  });
});

describe("card figures under a non-US default locale (ISS-7336)", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("puts the suite on a German-default machine, so an inherited locale shows", () => {
    useGermanDefaultLocale();

    expect(new Intl.NumberFormat(undefined, USD).format(1234.56)).toContain(
      "1.234,56"
    );
    expect(new Intl.NumberFormat("en-US", USD).format(1234.56)).toBe(
      "$1,234.56"
    );
  });

  it("renders a plain count in that same canonical locale", () => {
    useGermanDefaultLocale();
    render(
      <ApprovedBranchesSummaryCards
        cardClassName="card"
        isError={false}
        isPending={false}
        matchingTotal={{ phase: MatchingTotalPhase.Exact, total: 12_500 }}
        metrics={makeBranchListMetrics()}
      />
    );

    expect(screen.getByText("12,500")).toBeInTheDocument();
    expect(screen.queryByText("12.500")).toBeNull();
  });

  it("renders the rounded and LOC routes in that same canonical locale", () => {
    useGermanDefaultLocale();
    render(
      <ApprovedBranchesSummaryCards
        cardClassName="card"
        isError={false}
        isPending={false}
        metrics={makeBranchListMetrics({
          canonicalLocPerDollar: {
            current: {
              state: BranchMetricAvailability.Complete,
              value: 1234.5,
            },
          },
          medianPrSize: {
            current: {
              state: BranchMetricAvailability.Complete,
              value: 12_500,
            },
          },
          mergeRatePct: {
            current: { state: BranchMetricAvailability.Complete, value: 85.5 },
          },
        })}
      />
    );

    expect(screen.getByText("1,234.5 LOC/$")).toBeInTheDocument();
    expect(screen.queryByText("1.234,5 LOC/$")).toBeNull();
    expect(screen.getByText("12,500 LOC")).toBeInTheDocument();
    expect(screen.queryByText("12.500 LOC")).toBeNull();
    expect(screen.getByText("85.5%")).toBeInTheDocument();
    expect(screen.queryByText("85,5%")).toBeNull();
  });
});

const USD: Intl.NumberFormatOptions = {
  currency: "USD",
  maximumFractionDigits: 2,
  style: "currency",
};

const RealNumberFormat = Intl.NumberFormat;

const REAL_TO_LOCALE_STRING: (
  this: number,
  locales?: Intl.LocalesArgument,
  options?: Intl.NumberFormatOptions
) => string = Number.prototype.toLocaleString;

function useGermanDefaultLocale(): void {
  // biome-ignore lint/complexity/useArrowFunction: production calls this with `new`, and an arrow is not constructable.
  vi.spyOn(Intl, "NumberFormat").mockImplementation(function (
    locales?: Intl.LocalesArgument,
    options?: Intl.NumberFormatOptions
  ): Intl.NumberFormat {
    return new RealNumberFormat(locales ?? "de-DE", options);
  });
  vi.spyOn(Number.prototype, "toLocaleString").mockImplementation(function (
    this: number,
    locales?: Intl.LocalesArgument,
    options?: Intl.NumberFormatOptions
  ): string {
    return REAL_TO_LOCALE_STRING.call(this, locales ?? "de-DE", options);
  });
}

describe("ApprovedBranchesSummaryCards (ISS-10540 — pinned density)", () => {
  const FIVE_CARD_COMFORTABLE_TRACK = 1364;
  let gridTier: PropertyDescriptor | undefined;
  let trackStub: TrackStubDescriptors | undefined;

  beforeEach(() => {
    gridTier = stubGridTier(true);
    trackStub = stubTrackGap();
    stubTrackWidth(FIVE_CARD_COMFORTABLE_TRACK);
  });

  afterEach(() => {
    if (trackStub) {
      restoreTrackStub(trackStub);
      trackStub = undefined;
    }
    restoreGridTier(gridTier);
    gridTier = undefined;
  });

  it("pins the row Compact at a track where the measurement resolves Comfortable", () => {
    const { container } = renderApproved();

    const row = container
      .querySelector('[data-slot="card"]')
      ?.closest<HTMLElement>("[data-density]");
    expect(row).not.toBeNull();
    expect(row?.dataset.density).toBe(CardDensity.Compact);
  });
});
