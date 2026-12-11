import { formatDeltaPct } from "@closedloop-ai/loops-api/insights";
import type { AgentSessionUsageSummary } from "@repo/api/src/types/agent-session";
import { AgentSessionViewerScope } from "@repo/api/src/types/agent-session";
import { TOTAL_ESTIMATED_COST_ALIAS_LABEL } from "@repo/api/src/types/total-estimated-cost-copy";
import { MERGED_LOC_PER_DOLLAR_LABEL as LOC_PER_DOLLAR_LABEL } from "@repo/api/src/utils/loc-per-dollar";
import { MetricPolarity } from "@repo/design-system/components/ui/primitives/metric-polarity";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import type { SessionSummaryDeltas } from "../../../lib/session-summary-deltas";
import { COST_BREAKDOWN_DISCLOSURE_LABEL } from "../cost-breakdown-lanes";
import { createAgentSessionUsageSummaryFixture } from "../session-list-fixtures";
import { SessionsSummaryCards } from "../sessions-summary-cards";

const MATCHES_COST_CARD_CLAUSE = /same figure/;
const TOTAL_ESTIMATED_COST_CLAUSE =
  /total estimated cost across matched sessions/;

const UNCLASSIFIED_PATTERN = /billing unknown/;
function breakdownDisclosure(): HTMLElement | null {
  return screen.queryByRole("button", {
    name: COST_BREAKDOWN_DISCLOSURE_LABEL,
  });
}
const TOTAL_HEADLINE = "$18,855";
const API_HEADLINE = "$16,825";

function splitUsageFixture(
  overrides: Partial<AgentSessionUsageSummary> = {}
): AgentSessionUsageSummary {
  return createAgentSessionUsageSummaryFixture(
    AgentSessionViewerScope.Organization,
    {
      totalSessions: 12,
      totalEstimatedCost: 18_855,
      subscriptionEstimatedCost: 2030,
      apiEstimatedCost: 16_825,
      meteredEstimatedCost: 42,
      unknownEstimatedCost: 16_783,
      ...overrides,
    }
  );
}

function renderCards(
  usage: AgentSessionUsageSummary,
  deltas?: SessionSummaryDeltas
) {
  return render(
    <SessionsSummaryCards deltas={deltas} isLoading={false} usage={usage} />
  );
}

const TOTAL_COST_DELTA_PCT = -12;
const SESSIONS_DELTA_PCT = 41;

const COST_BASIS_DELTAS: SessionSummaryDeltas = {
  label: "vs. prior 30 days",
  sessions: {
    delta: SESSIONS_DELTA_PCT,
    deltaPolarity: MetricPolarity.HigherIsBetter,
  },
  totalCost: {
    delta: TOTAL_COST_DELTA_PCT,
    deltaPolarity: MetricPolarity.LowerIsBetter,
  },
};

function costDeltaChipText(): string | undefined {
  const label = screen.getByText(TOTAL_ESTIMATED_COST_ALIAS_LABEL);
  let node: HTMLElement | null = label;
  while (node) {
    const chip = node.querySelector<HTMLElement>(
      '[data-testid="metric-delta-chip"]'
    );
    if (chip) {
      return chip.textContent ?? undefined;
    }
    node = node.parentElement;
  }
  return undefined;
}

describe("SessionsSummaryCards LOC / $ basis copy", () => {
  async function readLocPerDollarInfo() {
    const user = userEvent.setup();
    render(
      <SessionsSummaryCards
        authenticated
        isLoading={false}
        usage={splitUsageFixture({ mergedLocPerDollar: 12, mergedPrCount: 3 })}
      />
    );

    await user.click(
      screen.getByRole("button", {
        name: `About ${LOC_PER_DOLLAR_LABEL}`,
      })
    );
    return await screen.findByRole("dialog", {
      name: `About ${LOC_PER_DOLLAR_LABEL}`,
    });
  }

  it("names total estimated cost as the LOC / $ divisor", async () => {
    const popover = await readLocPerDollarInfo();

    expect(popover.textContent).toMatch(TOTAL_ESTIMATED_COST_CLAUSE);
    expect(popover.textContent).not.toMatch(MATCHES_COST_CARD_CLAUSE);
  });
});

describe("SessionsSummaryCards cost label stability (ISS-4773)", () => {
  it("keeps an elevated label on the failed-read path, where the card renders chrome with no usage", () => {
    render(
      <SessionsSummaryCards isError isLoading={false} usage={undefined} />
    );

    expect(screen.getByText(TOTAL_ESTIMATED_COST_ALIAS_LABEL)).toBeTruthy();
  });
});

describe("SessionsSummaryCards cost label across the load boundary", () => {
  it("holds the label when an absent payload settles into the fallback", () => {
    const { rerender } = render(
      <SessionsSummaryCards isLoading={false} usage={undefined} />
    );

    expect(screen.getByText(TOTAL_ESTIMATED_COST_ALIAS_LABEL)).toBeTruthy();

    rerender(
      <SessionsSummaryCards
        isLoading={false}
        usage={splitUsageFixture({ unknownEstimatedCost: undefined })}
      />
    );

    expect(screen.getByText(TOTAL_ESTIMATED_COST_ALIAS_LABEL)).toBeTruthy();
  });

  it("holds the label when an absent payload settles into a reportable partition", () => {
    const { rerender } = render(
      <SessionsSummaryCards isLoading={false} usage={undefined} />
    );

    expect(screen.getByText(TOTAL_ESTIMATED_COST_ALIAS_LABEL)).toBeTruthy();

    rerender(
      <SessionsSummaryCards isLoading={false} usage={splitUsageFixture()} />
    );

    expect(screen.getByText(TOTAL_ESTIMATED_COST_ALIAS_LABEL)).toBeTruthy();
  });
});

describe("SessionsSummaryCards cost split validation (ISS-4773)", () => {
  it("refuses the partition when the producer sent metered but no unknown", () => {
    renderCards(splitUsageFixture({ unknownEstimatedCost: undefined }));

    expect(screen.getByText(TOTAL_HEADLINE)).toBeTruthy();
    expect(screen.queryByText(API_HEADLINE)).toBeNull();
    expect(screen.queryByText("$42")).toBeNull();
    expect(screen.queryByText(UNCLASSIFIED_PATTERN)).toBeNull();
  });

  it("refuses the partition when a half arrives as null on the wire", () => {
    renderCards(
      splitUsageFixture({
        unknownEstimatedCost: null as unknown as number,
      })
    );

    expect(screen.getByText(TOTAL_HEADLINE)).toBeTruthy();
    expect(screen.queryByText("$42")).toBeNull();
  });

  it("refuses the partition when the two halves do not reconcile with the bucket they partition", () => {
    renderCards(splitUsageFixture({ meteredEstimatedCost: 9000 }));

    expect(screen.getByText(TOTAL_HEADLINE)).toBeTruthy();
    expect(screen.queryByText("$9,000")).toBeNull();
  });

  it("refuses the partition when the halves do not reconcile with apiEstimatedCost, even though the lanes total correctly", () => {
    renderCards(
      splitUsageFixture({
        apiEstimatedCost: 100,
        meteredEstimatedCost: 40,
        unknownEstimatedCost: 50,
        subscriptionEstimatedCost: 50,
        totalEstimatedCost: 140,
      })
    );

    expect(breakdownDisclosure()).toBeNull();
  });

  it("accepts a split that reconciles only to within float-accumulation drift", () => {
    renderCards(splitUsageFixture({ meteredEstimatedCost: 42.000_000_000_1 }));

    expect(breakdownDisclosure()).toBeTruthy();
  });

  it("rejects a split whose drift exceeds the relative tolerance", () => {
    renderCards(splitUsageFixture({ meteredEstimatedCost: 42.5 }));

    expect(breakdownDisclosure()).toBeNull();
  });
});

describe("SessionsSummaryCards cost delta basis (#4480)", () => {
  it("grades the TOTAL entry when the partition reconciles", () => {
    renderCards(splitUsageFixture(), COST_BASIS_DELTAS);

    expect(breakdownDisclosure()).toBeInTheDocument();
    expect(costDeltaChipText()).toBe(formatDeltaPct(TOTAL_COST_DELTA_PCT));
  });

  it("grades the TOTAL entry when the partition is refused", () => {
    renderCards(
      splitUsageFixture({ unknownEstimatedCost: undefined }),
      COST_BASIS_DELTAS
    );

    expect(breakdownDisclosure()).toBeNull();
    expect(costDeltaChipText()).toBe(formatDeltaPct(TOTAL_COST_DELTA_PCT));
    expect(costDeltaChipText()).not.toBe(formatDeltaPct(SESSIONS_DELTA_PCT));
  });
});
