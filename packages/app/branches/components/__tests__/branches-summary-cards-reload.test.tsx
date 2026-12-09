import { BranchMetricAvailability } from "@repo/api/src/types/branch-metrics";
import { SessionsSummaryCardsLoading } from "@repo/app/agents/components/sessions/sessions-summary-cards-loading";
import { FeatureFlagAdapterProvider } from "@repo/app/shared/feature-flags/provider";
import { createStaticFeatureFlagAdapter } from "@repo/app/shared/feature-flags/static-feature-flag-adapter";
import { LIST_SUMMARY_LOADING_DETAIL } from "@repo/app/shared/lib/list-summary-loading-detail";
import { render, screen } from "@testing-library/react";
import type { ComponentProps } from "react";
import { describe, expect, it } from "vitest";
import { ApprovedBranchesSummaryCards } from "../approved-branches-summary-cards";
import { makeBranchListMetrics } from "../branch-analytics-fixtures";
import { BranchesSummaryCards } from "../branches-summary-cards";

const SKELETON = '[data-slot="skeleton"]';
const CARD = '[data-slot="card"]';
const BUSY_ROW = '[aria-busy="true"]';
/** The headline, ISS-14615/ISS-14621's two session cost cards, four metrics. */
const BRANCH_CARD_COUNT = 7;
/** The cards carrying an info popover: the headline and the four metrics. */
const BRANCH_INFO_CARD_COUNT = 5;
/** Sessions' strip: ISS-14615 adds one card to its five. */
const SESSIONS_CARD_COUNT = 6;

const SKELETONS_PER_COMPARING_CARD = 2;
const FAILED_READ_CAPTION = "Unavailable";

function metricsWithMergeRate(value: number) {
  return makeBranchListMetrics({
    mergeRatePct: {
      current: { state: BranchMetricAvailability.Complete, value },
    },
  });
}

function renderApproved(
  props: Partial<ComponentProps<typeof ApprovedBranchesSummaryCards>>
) {
  return render(
    <FeatureFlagAdapterProvider
      adapter={createStaticFeatureFlagAdapter({ enabledFlags: [] })}
    >
      <ApprovedBranchesSummaryCards
        cardClassName="card"
        isError={false}
        isPending={false}
        metrics={metricsWithMergeRate(12)}
        reservesPendingComparisonSlot
        {...props}
      />
    </FeatureFlagAdapterProvider>
  );
}

describe("Branches summary cards during a reload (ISS-9887)", () => {
  it("does not state the previous scope's figures as current while reloading", () => {
    const { container } = renderApproved({ isReloading: true });

    expect(screen.queryByText("12%")).toBeNull();
    expect(container.querySelector(BUSY_ROW)).not.toBeNull();
    expect(container.querySelectorAll(SKELETON)).toHaveLength(
      BRANCH_CARD_COUNT * SKELETONS_PER_COMPARING_CARD
    );

    expect(screen.queryByText(FAILED_READ_CAPTION)).toBeNull();
    expect(screen.getAllByText(LIST_SUMMARY_LOADING_DETAIL)).toHaveLength(
      BRANCH_CARD_COUNT
    );
  });

  it("states the same figure once the read is serving this scope", () => {
    const { container } = renderApproved({ isReloading: false });

    expect(screen.getByText("12%")).toBeInTheDocument();
    expect(container.querySelector(SKELETON)).toBeNull();
    expect(container.querySelector(BUSY_ROW)).toBeNull();
  });
});

describe("Branches summary cards keep four states distinct (ISS-9887)", () => {
  it("skeletons a wait", () => {
    const { container } = renderApproved({ isReloading: true });

    expect(container.querySelector(SKELETON)).not.toBeNull();
  });

  it("keeps a failed read visible rather than skeletoning it away", () => {
    const { container } = renderApproved({ isError: true, isReloading: true });

    expect(container.querySelector(SKELETON)).toBeNull();
    expect(screen.queryByText(LIST_SUMMARY_LOADING_DETAIL)).toBeNull();

    expect(screen.queryByText("12%")).toBeNull();

    expect(container.querySelectorAll(CARD)).toHaveLength(BRANCH_CARD_COUNT);

    // it keeps the shared caption (ISS-14609); the four metrics and the two
    // session cost cards fail.
    expect(screen.getAllByText(FAILED_READ_CAPTION)).toHaveLength(
      BRANCH_CARD_COUNT - 1
    );
    expect(screen.queryByText("No data")).toBeNull();
  });

  it("still hides a not-computable metric, so the failed-read guard bites", () => {
    // Five cards survive the hide pass: the Complete one, plus Pushed LOC per $,
    // which ISS-9958 marks `neverHidden`, the ISS-14609 headline, which is
    // never retired either, and ISS-14615/ISS-14621's two session cost cards,
    // which the gate does not reach. `hiddenMetricCardIds` is all-or-nothing, so

    const { container } = renderApproved({
      isReloading: false,
      metrics: metricsWithMergeRate(12),
    });

    expect(container.querySelectorAll(CARD)).toHaveLength(5);
    expect(screen.getByText("12%")).toBeInTheDocument();
  });

  it("keeps a not-computable metric on its own no-data treatment", () => {
    const { container } = renderApproved({
      isReloading: false,
      metrics: makeBranchListMetrics({
        mergeRatePct: {
          current: { state: BranchMetricAvailability.NoData, value: null },
        },
      }),
    });

    expect(container.querySelector(SKELETON)).toBeNull();

    expect(screen.getAllByText("No data").length).toBeGreaterThan(0);
  });

  it("prints a real zero, because zero is a fact about the population", () => {
    const { container } = renderApproved({
      isReloading: false,
      metrics: metricsWithMergeRate(0),
    });

    expect(screen.getByText("0%")).toBeInTheDocument();
    expect(container.querySelector(SKELETON)).toBeNull();
  });
});

describe("Branches and Sessions load through one strip (ISS-9887)", () => {
  function loadingShape(container: HTMLElement) {
    return {
      busy: container.querySelectorAll(BUSY_ROW).length,
      cards: container.querySelectorAll(CARD).length,
      skeletons: container.querySelectorAll(SKELETON).length,
    };
  }

  function infoTriggerCount(container: HTMLElement) {
    return container.querySelectorAll("button[aria-haspopup]").length;
  }

  it("skeletons the Branches strip and the Sessions strip identically", () => {
    const { container: branches } = renderApproved({ isReloading: true });
    const { container: sessions } = render(
      <SessionsSummaryCardsLoading
        cardClassName="card"
        loadingDetail="Loading…"
        locPerDollarLabel="Pushed LOC per $"
        reservesDeltaSlot
      />
    );

    // Each card skeletons identically on both strips; ISS-14615 gave the two
    // strips different card counts.
    expect(loadingShape(branches)).toEqual({
      busy: 1,
      cards: BRANCH_CARD_COUNT,
      skeletons: BRANCH_CARD_COUNT * SKELETONS_PER_COMPARING_CARD,
    });
    expect(loadingShape(sessions)).toEqual({
      busy: 1,
      cards: SESSIONS_CARD_COUNT,
      skeletons: SESSIONS_CARD_COUNT * SKELETONS_PER_COMPARING_CARD,
    });

    expect(infoTriggerCount(branches)).toBe(BRANCH_INFO_CARD_COUNT);
    expect(infoTriggerCount(sessions)).toBe(0);
  });

  it("reserves no comparison slot on either strip when the host does not compare", () => {
    const { container: branches } = renderApproved({
      isReloading: true,
      reservesPendingComparisonSlot: false,
    });
    const { container: sessions } = render(
      <SessionsSummaryCardsLoading
        cardClassName="card"
        loadingDetail="Loading…"
        locPerDollarLabel="Pushed LOC per $"
        reservesDeltaSlot={false}
      />
    );

    expect(loadingShape(branches).skeletons).toBe(BRANCH_CARD_COUNT);
    expect(loadingShape(sessions).skeletons).toBe(SESSIONS_CARD_COUNT);
  });

  it("forwards the host's reloading signal through the shared seam", () => {
    const { container } = render(
      <FeatureFlagAdapterProvider
        adapter={createStaticFeatureFlagAdapter({
          enabledFlags: [],
        })}
      >
        <BranchesSummaryCards
          analytics={
            {
              canonicalMetrics: metricsWithMergeRate(12),
            } as ComponentProps<typeof BranchesSummaryCards>["analytics"]
          }
          approvedReservesDeltaSlot
          isError={false}
          isPending={false}
          isReloading
        />
      </FeatureFlagAdapterProvider>
    );

    expect(container.querySelectorAll(BUSY_ROW)).toHaveLength(1);
    expect(screen.queryByText("12%")).toBeNull();
  });
});
