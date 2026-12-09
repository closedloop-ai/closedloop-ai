import { TOTAL_ESTIMATED_COST_ALIAS_LABEL } from "@repo/api/src/types/total-estimated-cost-copy";
import { MERGED_LOC_PER_DOLLAR_LABEL as LOC_PER_DOLLAR_LABEL } from "@repo/api/src/utils/loc-per-dollar";
import { KPI_NO_VALUE } from "@repo/app/shared/lib/format-utils";
import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import {
  PRS_SHIPPED_METRIC_CARD_LABEL,
  SESSIONS_METRIC_CARD_LABEL,
  TOTAL_TOKENS_METRIC_CARD_LABEL,
} from "../sessions-summary-card-labels";
import { SessionsSummaryCards } from "../sessions-summary-cards";

const HARDCODED_SKELETON_HEIGHT_CLASS = "h-[124px]";

describe("SessionsSummaryCards loading state (ISS-5366)", () => {
  it("loads as real card shells, not fixed-height slabs", () => {
    const { container } = render(
      <SessionsSummaryCards isLoading usage={undefined} />
    );

    for (const label of [
      SESSIONS_METRIC_CARD_LABEL,
      TOTAL_TOKENS_METRIC_CARD_LABEL,
      TOTAL_ESTIMATED_COST_ALIAS_LABEL,
      PRS_SHIPPED_METRIC_CARD_LABEL,
      LOC_PER_DOLLAR_LABEL,
    ]) {
      expect(screen.getByText(label)).toBeInTheDocument();
    }

    expect(screen.queryByText(KPI_NO_VALUE)).toBeNull();
    expect(screen.queryByText("0")).toBeNull();

    expect(container.querySelector('[aria-busy="true"]')).toBeInTheDocument();

    expect(container.innerHTML).not.toContain(HARDCODED_SKELETON_HEIGHT_CLASS);
  });

  it("reserves the delta slot only on a surface that actually compares", () => {
    const { container: comparing } = render(
      <SessionsSummaryCards
        deltas={{ label: "vs. prior 30 days" }}
        isLoading
        usage={undefined}
      />
    );
    const comparingSlots = comparing.querySelectorAll('[data-slot="skeleton"]');

    const { container: notComparing } = render(
      <SessionsSummaryCards isLoading usage={undefined} />
    );
    const notComparingSlots = notComparing.querySelectorAll(
      '[data-slot="skeleton"]'
    );

    // A value skeleton per card either way (ISS-14615 made it six); the
    // comparing surface adds one delta-slot skeleton per card that will carry a
    // comparison.
    expect(notComparingSlots).toHaveLength(6);
    expect(comparingSlots.length).toBeGreaterThan(notComparingSlots.length);
  });

  it("never prints a comparison verdict it has not read", () => {
    render(
      <SessionsSummaryCards
        deltas={{ label: "vs. prior 30 days" }}
        isLoading
        usage={undefined}
      />
    );

    expect(screen.queryByText("No prior period")).toBeNull();
    expect(screen.queryByText("vs. prior 30 days")).toBeNull();
  });
});
