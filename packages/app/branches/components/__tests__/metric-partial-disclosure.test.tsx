import {
  BranchMetricAvailability,
  BranchMetricComparisonLabel,
  BranchMetricDisclosure,
  BranchMetricId,
} from "@repo/api/src/types/branch-metrics";
import { NO_COMPARISON_CHIP_LABEL } from "@repo/app/insights/components/kpi-delta-placeholder";
import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import {
  ApprovedBranchesSummaryCards,
  BRANCHES_SUMMARY_CANONICAL_CARD_SPECS,
} from "../approved-branches-summary-cards";
import { makeBranchListMetrics } from "../branch-analytics-fixtures";

const PARTIAL_WITH_COMPARISON = {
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
      state: BranchMetricAvailability.Partial,
      value: 12,
      disclosure: BranchMetricDisclosure.PrIncomplete,
    },
  },
} as const;

const PARTIAL_WITHOUT_COMPARISON = {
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

const COMPLETE_WITHOUT_COMPARISON = {
  current: { state: BranchMetricAvailability.Complete, value: 3 },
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

describe("Partial metric disclosure on the Branches summary strip (ISS-10540)", () => {
  it("captions the value with the card's scope phrase beside a numeric delta chip", () => {
    renderStrip();

    const card = partialCard();
    expect(card.querySelector(`[data-testid="${DELTA_CHIP}"]`)).not.toBeNull();
    expect(card.textContent).toContain("+12%");
    expect(detailRowOf(card)?.textContent).toContain(
      scopeCaption(BranchMetricId.MedianPrSize)
    );
    expect(screen.queryByText(BranchMetricDisclosure.PrIncomplete)).toBeNull();
    expect(footerPopoverTriggersIn(card)).toBe(0);
  });

  it("carries the disclosure in the card's info popover", async () => {
    renderStrip();

    fireEvent.click(infoTriggerOf(partialCard()));

    const dialog = await screen.findByRole("dialog", {
      name: infoLabel(BranchMetricId.MedianPrSize),
    });
    expect(dialog.textContent).toContain(BranchMetricDisclosure.PrIncomplete);
  });

  it("still marks the value itself as partial", () => {
    renderStrip();

    expect(partialCard().textContent).toContain("148 LOC*");
  });

  it("keeps the scope phrase as the caption beside a 'No comparison' chip", () => {
    renderStripWithoutComparison();

    const card = partialCard();
    expect(card.textContent).toContain(NO_COMPARISON_CHIP_LABEL);
    expect(detailRowOf(card)?.textContent).toContain(
      scopeCaption(BranchMetricId.MedianPrSize)
    );
    expect(detailRowOf(card)?.textContent).not.toContain(
      BranchMetricComparisonLabel.MonthOverMonth
    );
    expect(screen.queryByText(BranchMetricDisclosure.PrIncomplete)).toBeNull();
    expect(footerPopoverTriggersIn(card)).toBe(0);
  });

  it("does not put a disclosure in a Complete card's info popover", async () => {
    renderStripWithoutComparison();

    const card = completeCard();
    expect(detailRowOf(card)?.textContent).toContain(
      scopeCaption(BranchMetricId.MergeRate)
    );
    fireEvent.click(infoTriggerOf(card));
    const dialog = await screen.findByRole("dialog", {
      name: infoLabel(BranchMetricId.MergeRate),
    });
    for (const disclosure of Object.values(BranchMetricDisclosure)) {
      expect(dialog.textContent).not.toContain(disclosure);
    }
  });
});

const DELTA_CHIP = "metric-delta-chip";
const PARTIAL_VALUE_TEXT = /148/;
const COMPLETE_VALUE_TEXT = /^3%$/;

function renderStripWithoutComparison() {
  return render(
    <ApprovedBranchesSummaryCards
      cardClassName="card"
      isError={false}
      isPending={false}
      metrics={makeBranchListMetrics({
        mergeRatePct: COMPLETE_WITHOUT_COMPARISON,
        medianPrSize: PARTIAL_WITHOUT_COMPARISON,
      })}
    />
  );
}

function renderStrip() {
  return render(
    <ApprovedBranchesSummaryCards
      cardClassName="card"
      isError={false}
      isPending={false}
      metrics={makeBranchListMetrics({
        medianPrSize: PARTIAL_WITH_COMPARISON,
      })}
    />
  );
}

function scopeCaption(id: BranchMetricId): string {
  const spec = BRANCHES_SUMMARY_CANONICAL_CARD_SPECS.find(
    (card) => card.id === id
  );
  if (!spec) {
    throw new Error(`No canonical card spec for ${id}`);
  }
  return spec.caption;
}

function infoLabel(id: BranchMetricId): RegExp {
  const label =
    id === BranchMetricId.MedianPrSize ? "Median PR size" : "Merge rate";
  return new RegExp(`^About ${label}$`, "i");
}

function infoTriggerOf(card: Element | null | undefined): HTMLElement {
  const trigger = card?.querySelector<HTMLElement>(
    'button[aria-haspopup="dialog"][aria-label^="About "]'
  );
  if (!trigger) {
    throw new Error("Card rendered no info trigger");
  }
  return trigger;
}

function detailRowOf(card: Element | null | undefined): Element | null {
  return card?.querySelector(".justify-between.gap-3.flex-wrap") ?? null;
}

function completeCard(): HTMLElement {
  const card = screen
    .getByText(COMPLETE_VALUE_TEXT)
    .closest<HTMLElement>("[data-slot='card']");
  if (!card) {
    throw new Error("Complete card did not render");
  }
  return card;
}

function partialCard(): HTMLElement {
  const card = screen
    .getByText(PARTIAL_VALUE_TEXT)
    .closest<HTMLElement>("[data-slot='card']");
  if (!card) {
    throw new Error("Partial card did not render");
  }
  return card;
}

function footerPopoverTriggersIn(card: Element | null): number {
  const row = detailRowOf(card);
  if (!row) {
    throw new Error("Card rendered no footer row");
  }
  return row.querySelectorAll('[aria-haspopup="dialog"]').length;
}
