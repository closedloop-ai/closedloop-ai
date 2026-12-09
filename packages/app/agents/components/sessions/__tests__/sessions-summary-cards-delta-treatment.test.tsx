import { TOTAL_ESTIMATED_COST_ALIAS_LABEL } from "@repo/api/src/types/total-estimated-cost-copy";
import {
  WithBothDeltaPillGates,
  WithNeutralDeltaPill,
  WithUnifiedDeltaPill,
} from "@repo/app/shared/feature-flags/metric-delta-treatment-fixtures";
import {
  type MatchingTotal,
  MatchingTotalPhase,
} from "@repo/app/shared/lib/matching-total";
import {
  DeltaSentiment,
  deltaPillClass,
  deltaPillGeometryClass,
  MetricDeltaTreatment,
  MetricPolarity,
} from "@repo/design-system/components/ui/primitives/metric-polarity";
import { render, screen, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import type { SessionSummaryDeltas } from "../../../lib/session-summary-deltas";
import {
  createFullyPopulatedSessionsUsageFixture,
  createSessionSummaryDeltasFixture,
} from "../session-list-fixtures";
import {
  PRS_SHIPPED_METRIC_CARD_LABEL,
  SESSIONS_METRIC_CARD_LABEL,
  TOTAL_TOKENS_METRIC_CARD_LABEL,
} from "../sessions-summary-card-labels";
import { SessionsSummaryCards } from "../sessions-summary-cards";

const SESSIONS_TOTAL: MatchingTotal = {
  phase: MatchingTotalPhase.Exact,
  total: 12,
};

const DELTA_CHIP = "metric-delta-chip";
const WHITESPACE = /\s+/;
const NEUTRAL_DELTAS = createSessionSummaryDeltasFixture();
const CHIP_BEARING_CARD_LABELS = [
  SESSIONS_METRIC_CARD_LABEL,
  TOTAL_TOKENS_METRIC_CARD_LABEL,
  TOTAL_ESTIMATED_COST_ALIAS_LABEL,
  PRS_SHIPPED_METRIC_CARD_LABEL,
];
const TOKENS_DELTA_TEXT = `${NEUTRAL_DELTAS.tokens?.delta}%`;
const SESSIONS_DELTA_TEXT = `${NEUTRAL_DELTAS.sessions?.delta}%`;

function cardFor(label: string): HTMLElement {
  const card = screen.getByText(label).closest('[data-slot="card"]');
  if (!(card instanceof HTMLElement)) {
    throw new Error(`No metric card found for "${label}"`);
  }
  return card;
}

function pillClasses(
  sentiment: DeltaSentiment,
  treatment: MetricDeltaTreatment
): string[] {
  return `${deltaPillGeometryClass(sentiment, treatment)} ${deltaPillClass(
    sentiment,
    treatment
  )}`
    .trim()
    .split(WHITESPACE);
}

function unifiedOnlyClasses(sentiment: DeltaSentiment): string[] {
  const legacy = pillClasses(sentiment, MetricDeltaTreatment.Legacy);
  return pillClasses(sentiment, MetricDeltaTreatment.UnifiedPill).filter(
    (className) => !legacy.includes(className)
  );
}

function neutralPillOnlyClasses(sentiment: DeltaSentiment): string[] {
  const legacy = pillClasses(sentiment, MetricDeltaTreatment.Legacy);
  return pillClasses(sentiment, MetricDeltaTreatment.NeutralPill).filter(
    (className) => !legacy.includes(className)
  );
}

function renderStripWithNeutralPill(
  deltas: SessionSummaryDeltas = NEUTRAL_DELTAS
) {
  return render(
    <WithNeutralDeltaPill>
      <SessionsSummaryCards
        deltas={deltas}
        isLoading={false}
        matchingTotal={SESSIONS_TOTAL}
        usage={createFullyPopulatedSessionsUsageFixture()}
      />
    </WithNeutralDeltaPill>
  );
}

function renderStrip(unifiedPill: boolean) {
  const strip = (
    <SessionsSummaryCards
      deltas={NEUTRAL_DELTAS}
      isLoading={false}
      matchingTotal={SESSIONS_TOTAL}
      usage={createFullyPopulatedSessionsUsageFixture()}
    />
  );
  return render(
    unifiedPill ? <WithUnifiedDeltaPill>{strip}</WithUnifiedDeltaPill> : strip
  );
}

describe("neutral delta treatments are actually distinguishable", () => {
  it("gives UnifiedPill classes Legacy does not have for a neutral tone", () => {
    expect(unifiedOnlyClasses(DeltaSentiment.Neutral).length).toBeGreaterThan(
      0
    );
  });
});

describe("Sessions strip delta treatment — Total tokens (ISS-5842)", () => {
  it("renders the unified pill on the neutral tone when the gate is ON", () => {
    renderStrip(true);

    const chip = within(cardFor(TOTAL_TOKENS_METRIC_CARD_LABEL)).getByTestId(
      DELTA_CHIP
    );
    expect(chip).toHaveTextContent(TOKENS_DELTA_TEXT);
    expect(chip).toHaveClass(
      ...pillClasses(DeltaSentiment.Neutral, MetricDeltaTreatment.UnifiedPill)
    );
  });
});

describe("Sessions strip delta treatment — Sessions (ISS-5842)", () => {
  it("renders the unified pill on the neutral tone when the gate is ON", () => {
    renderStrip(true);

    const chip = within(cardFor(SESSIONS_METRIC_CARD_LABEL)).getByTestId(
      DELTA_CHIP
    );
    expect(chip).toHaveTextContent(SESSIONS_DELTA_TEXT);
    expect(chip).toHaveClass(
      ...pillClasses(DeltaSentiment.Neutral, MetricDeltaTreatment.UnifiedPill)
    );
  });
});

describe("the whole Sessions strip lands on one delta treatment (ISS-5842)", () => {
  it("puts every chip-bearing card on the unified family when the gate is ON", () => {
    renderStrip(true);

    expect(screen.getAllByTestId(DELTA_CHIP)).toHaveLength(
      CHIP_BEARING_CARD_LABELS.length
    );
    for (const label of CHIP_BEARING_CARD_LABELS) {
      const chip = within(cardFor(label)).getByTestId(DELTA_CHIP);
      expect(chip).toHaveClass(...unifiedOnlyClasses(DeltaSentiment.Neutral));
    }
  });

  it("puts every chip-bearing card on the pilled family when ONLY the neutral gate is ON (ISS-6493)", () => {
    renderStripWithNeutralPill();

    expect(screen.getAllByTestId(DELTA_CHIP)).toHaveLength(
      CHIP_BEARING_CARD_LABELS.length
    );
    for (const label of CHIP_BEARING_CARD_LABELS) {
      const chip = within(cardFor(label)).getByTestId(DELTA_CHIP);
      expect(chip).toHaveClass(
        ...neutralPillOnlyClasses(DeltaSentiment.Neutral)
      );
    }
  });

  it("proves the neutral gate is distinguishable from the default at all", () => {
    expect(
      neutralPillOnlyClasses(DeltaSentiment.Neutral).length
    ).toBeGreaterThan(0);
  });
});

describe("the neutral gate does not remove the verdict word (ISS-6493)", () => {
  const SCORED_DELTAS = createSessionSummaryDeltasFixture({
    sessions: { delta: 18, deltaPolarity: MetricPolarity.HigherIsBetter },
  });
  const IMPROVEMENT_VERDICT = "better";

  it("drops it under the unified pill, which is what #4823 still blocks", () => {
    render(
      <WithUnifiedDeltaPill>
        <SessionsSummaryCards
          deltas={SCORED_DELTAS}
          isLoading={false}
          matchingTotal={SESSIONS_TOTAL}
          usage={createFullyPopulatedSessionsUsageFixture()}
        />
      </WithUnifiedDeltaPill>
    );

    expect(cardFor(SESSIONS_METRIC_CARD_LABEL)).not.toHaveTextContent(
      IMPROVEMENT_VERDICT
    );
  });

  it("lets the unified pill win when BOTH gates are on", () => {
    render(
      <WithBothDeltaPillGates>
        <SessionsSummaryCards
          deltas={SCORED_DELTAS}
          isLoading={false}
          matchingTotal={SESSIONS_TOTAL}
          usage={createFullyPopulatedSessionsUsageFixture()}
        />
      </WithBothDeltaPillGates>
    );

    const card = cardFor(SESSIONS_METRIC_CARD_LABEL);
    expect(within(card).getByTestId(DELTA_CHIP)).toHaveTextContent("+18%");
    expect(card).not.toHaveTextContent(IMPROVEMENT_VERDICT);
  });
});

describe("the delivery pair opt-in (ISS-5842)", () => {
  it("renders no delivery chip on a host that does not compare that pair", () => {
    render(
      <WithUnifiedDeltaPill>
        <SessionsSummaryCards
          deltas={createSessionSummaryDeltasFixture({
            deliveryCompared: false,
          })}
          isLoading={false}
          matchingTotal={SESSIONS_TOTAL}
          usage={createFullyPopulatedSessionsUsageFixture()}
        />
      </WithUnifiedDeltaPill>
    );

    expect(
      within(cardFor(PRS_SHIPPED_METRIC_CARD_LABEL)).queryByTestId(DELTA_CHIP)
    ).not.toBeInTheDocument();
  });
});
