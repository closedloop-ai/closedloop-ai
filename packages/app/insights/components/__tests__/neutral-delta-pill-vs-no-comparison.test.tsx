import { WithNeutralDeltaPill } from "@repo/app/shared/feature-flags/metric-delta-treatment-fixtures";
import { useMetricDeltaTreatment } from "@repo/app/shared/feature-flags/use-metric-delta-treatment";
import { MetricCard } from "@repo/design-system/components/ui/primitives/metric-card";
import { MetricPolarity } from "@repo/design-system/components/ui/primitives/metric-polarity";
import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import {
  KpiDeltaPlaceholder,
  NO_COMPARISON_CHIP_LABEL,
} from "../kpi-delta-placeholder";

const NEUTRAL_PILL_FILL_CLASS = "bg-foreground/5";
const NO_COMPARISON_FILL_CLASS = "bg-muted";
const DELTA_CHIP_TEST_ID = "metric-delta-chip";
const PLACEHOLDER_TEST_ID = "kpi-delta-placeholder";

function NeighbouringCards() {
  const treatment = useMetricDeltaTreatment();
  return (
    <>
      <MetricCard
        delta={-52}
        deltaPolarity={MetricPolarity.Neutral}
        deltaTreatment={treatment}
        label="Total tokens"
        value="1.26B"
      />
      <MetricCard
        deltaPlaceholder={<KpiDeltaPlaceholder />}
        deltaTreatment={treatment}
        label="LOC / $"
        value="—"
      />
    </>
  );
}

describe("a pilled neutral delta stays distinct from 'No comparison' (ISS-6493 AC2)", () => {
  it("tells the two apart by what each says: a movement, against the words for none", () => {
    render(
      <WithNeutralDeltaPill>
        <NeighbouringCards />
      </WithNeutralDeltaPill>
    );

    expect(screen.getByTestId(DELTA_CHIP_TEST_ID)).toHaveTextContent("-52%");
    expect(screen.getByTestId(PLACEHOLDER_TEST_ID)).toHaveTextContent(
      NO_COMPARISON_CHIP_LABEL
    );
  });

  it("keeps their fill tokens from drifting onto one literal", () => {
    render(
      <WithNeutralDeltaPill>
        <NeighbouringCards />
      </WithNeutralDeltaPill>
    );

    const neutralChip = screen.getByTestId(DELTA_CHIP_TEST_ID);
    const placeholder = screen.getByTestId(PLACEHOLDER_TEST_ID);

    expect(neutralChip).toHaveClass(NEUTRAL_PILL_FILL_CLASS);
    expect(neutralChip).not.toHaveClass(NO_COMPARISON_FILL_CLASS);
    expect(placeholder).toHaveClass(NO_COMPARISON_FILL_CLASS);
    expect(placeholder).not.toHaveClass(NEUTRAL_PILL_FILL_CLASS);
  });
});
