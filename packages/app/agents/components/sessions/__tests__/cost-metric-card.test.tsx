import { MAX_DELTA_PCT } from "@closedloop-ai/loops-api/insights";
import {
  TOTAL_ESTIMATED_COST_COPY,
  TOTAL_ESTIMATED_COST_LABEL,
} from "@repo/api/src/types/total-estimated-cost-copy";
import { WithUnifiedDeltaPill } from "@repo/app/shared/feature-flags/metric-delta-treatment-fixtures";
import { KPI_NO_VALUE } from "@repo/app/shared/lib/format-utils";
import {
  DELTA_SENTIMENT_CAPTION,
  DeltaSentiment,
  deltaPillClass,
  deltaPillGeometryClass,
  MetricDeltaTreatment,
} from "@repo/design-system/components/ui/primitives/metric-polarity";
import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { COST_METRIC_CARD_LABEL, CostMetricCard } from "../cost-metric-card";

const SAMPLE_DETAIL = "From local history";

const NON_FINITE_TEXT = /NaN|Infinity/;

const IMPROVEMENT_VERDICT = String(
  DELTA_SENTIMENT_CAPTION[DeltaSentiment.Improvement]
);
const REGRESSION_VERDICT = String(
  DELTA_SENTIMENT_CAPTION[DeltaSentiment.Regression]
);

function deltaChip(): HTMLElement {
  return screen.getByTestId("metric-delta-chip");
}

const DASHBOARD_INFO = {
  what: "estimated cost in range, including subscription-covered usage",
} as const;

describe("CostMetricCard (FEA-3818)", () => {
  it("defaults to the bare metric name", () => {
    render(<CostMetricCard cost={42} />);
    expect(screen.getByText(COST_METRIC_CARD_LABEL)).toBeInTheDocument();
  });

  it("renders a caller's label and a matching accessible name", () => {
    render(<CostMetricCard cost={42} label={TOTAL_ESTIMATED_COST_LABEL} />);

    expect(screen.getByText(TOTAL_ESTIMATED_COST_LABEL)).toBeInTheDocument();
    expect(screen.queryByText(COST_METRIC_CARD_LABEL)).toBeNull();
    expect(
      screen.getByRole("button", {
        name: `About ${TOTAL_ESTIMATED_COST_LABEL}`,
      })
    ).toBeInTheDocument();
  });

  it("formats a finite value as whole dollars (no cents)", () => {
    render(<CostMetricCard cost={9061} />);
    expect(screen.getByText("$9,061")).toBeInTheDocument();
  });

  it("renders a real $0 for a genuine zero-spend set (not the empty sentinel)", () => {
    render(<CostMetricCard cost={0} />);
    expect(screen.getByText("$0")).toBeInTheDocument();
    expect(screen.queryByText(KPI_NO_VALUE)).toBeNull();
  });

  it("renders the honest-empty '—' for null/undefined/non-finite, never a misleading $0", () => {
    const { rerender } = render(<CostMetricCard cost={null} />);
    expect(screen.getByText("—")).toBeInTheDocument();

    rerender(<CostMetricCard cost={undefined} />);
    expect(screen.getByText("—")).toBeInTheDocument();

    rerender(<CostMetricCard cost={Number.NaN} />);
    expect(screen.getByText("—")).toBeInTheDocument();
    expect(screen.queryByText("$0")).toBeNull();
  });

  it("shows the info control with whatever per-surface copy the caller passes", () => {
    const { rerender } = render(
      <CostMetricCard cost={42} info={TOTAL_ESTIMATED_COST_COPY.info} />
    );
    expect(
      screen.getByRole("button", { name: `About ${COST_METRIC_CARD_LABEL}` })
    ).toBeInTheDocument();

    rerender(<CostMetricCard cost={42} info={DASHBOARD_INFO} />);
    expect(
      screen.getByRole("button", { name: `About ${COST_METRIC_CARD_LABEL}` })
    ).toBeInTheDocument();
  });

  it("renders a passed detail line beneath the value", () => {
    render(<CostMetricCard cost={30} detail={SAMPLE_DETAIL} />);
    expect(screen.getByText(SAMPLE_DETAIL)).toBeInTheDocument();
  });

  it("renders a signed delta chip only when a numeric delta is provided", () => {
    const { rerender } = render(
      <CostMetricCard cost={42} delta={5} deltaLabel="vs. prior 90 days" />
    );
    expect(screen.getByText("+5%")).toBeInTheDocument();
    expect(screen.getByText("vs. prior 90 days")).toBeInTheDocument();

    rerender(<CostMetricCard cost={42} />);
    expect(screen.queryByText("+5%")).toBeNull();
  });

  it("renders a rising cost as a regression, not an improvement", () => {
    render(
      <WithUnifiedDeltaPill>
        <CostMetricCard
          cost={123_607}
          delta={38}
          deltaLabel="vs. prior 90 days"
        />
      </WithUnifiedDeltaPill>
    );

    const chip = deltaChip();
    expect(chip).toHaveTextContent("+38%");
    expect(chip).toHaveClass("text-destructive");
    expect(chip).not.toHaveClass("text-success");
    expect(chip.querySelector("svg.lucide-trending-up")).not.toBeNull();
    expect(screen.queryByText(REGRESSION_VERDICT)).toBeNull();
    expect(chip).toHaveClass("rounded-full");
  });

  it("renders a falling cost as an improvement", () => {
    render(
      <WithUnifiedDeltaPill>
        <CostMetricCard cost={42} delta={-38} deltaLabel="vs. prior 90 days" />
      </WithUnifiedDeltaPill>
    );

    const chip = deltaChip();
    expect(chip).toHaveClass("text-success");
    expect(chip.querySelector("svg.lucide-trending-down")).not.toBeNull();
    expect(screen.queryByText(IMPROVEMENT_VERDICT)).toBeNull();
    expect(chip).toHaveClass("rounded-full");
  });

  it("reads a flat 0% cost as holding steady, not as a win, and KEEPS the pill", () => {
    render(
      <WithUnifiedDeltaPill>
        <CostMetricCard cost={42} delta={0} deltaLabel="vs. prior 90 days" />
      </WithUnifiedDeltaPill>
    );

    const chip = deltaChip();
    expect(chip).toHaveTextContent("0%");
    expect(chip).toHaveClass("text-muted-foreground");
    expect(chip).not.toHaveClass("text-success");
    expect(chip).not.toHaveClass("text-destructive");
    expect(chip).toHaveClass("rounded-full");
    expect(chip.querySelector("svg.lucide-minus")).not.toBeNull();
    expect(screen.queryByText(IMPROVEMENT_VERDICT)).toBeNull();
    expect(screen.queryByText(REGRESSION_VERDICT)).toBeNull();
    expect(screen.getByText("vs. prior 90 days")).toBeInTheDocument();
  });

  it.each([
    ["NaN", Number.NaN],
    ["+Infinity", Number.POSITIVE_INFINITY],
    ["-Infinity", Number.NEGATIVE_INFINITY],
  ])(
    "renders no delta chip for a %s delta at the MetricCard boundary (davetho review on #4148)",
    (_label, delta) => {
      render(
        <CostMetricCard
          cost={123_607}
          delta={delta}
          deltaLabel="vs. prior 90 days"
        />
      );

      expect(screen.queryByTestId("metric-delta-chip")).toBeNull();
      expect(screen.queryByText(NON_FINITE_TEXT)).toBeNull();
      expect(screen.queryByText(IMPROVEMENT_VERDICT)).toBeNull();
      expect(screen.queryByText(REGRESSION_VERDICT)).toBeNull();
    }
  );

  it("forwards a capped delta through to the '>999%' chip (FEA-3959)", () => {
    render(
      <CostMetricCard cost={42} delta={MAX_DELTA_PCT} deltaCapped={true} />
    );
    expect(screen.getByText(`>${MAX_DELTA_PCT}%`)).toBeInTheDocument();
    expect(screen.queryByText(`+${MAX_DELTA_PCT}%`)).toBeNull();
  });

  it("forwards a capped negative delta through to the '<-999%' chip (FEA-3959)", () => {
    render(
      <CostMetricCard cost={42} delta={-MAX_DELTA_PCT} deltaCapped={true} />
    );
    expect(screen.getByText(`<-${MAX_DELTA_PCT}%`)).toBeInTheDocument();
  });

  it("renders the no-comparison placeholder in the delta slot when delta is omitted (FEA-3960)", () => {
    render(
      <CostMetricCard
        cost={42}
        deltaPlaceholder={
          <span data-testid="no-comparison">No comparison</span>
        }
      />
    );
    expect(screen.getByTestId("no-comparison")).toBeInTheDocument();
  });
});

describe("CostMetricCard delta treatment prop (ISS-5842)", () => {
  it("renders the unified pill from a caller-passed treatment", () => {
    render(
      <CostMetricCard
        cost={42}
        delta={0}
        deltaLabel="vs. prior 90 days"
        deltaTreatment={MetricDeltaTreatment.UnifiedPill}
      />
    );

    const chip = deltaChip();
    expect(chip).toHaveTextContent("0%");
    expect(chip).toHaveClass(...unifiedOnlyNeutralChipClasses());
  });

  it("falls back to the surface hook when the caller passes no treatment", () => {
    render(
      <CostMetricCard cost={42} delta={0} deltaLabel="vs. prior 90 days" />
    );

    expect(deltaChip()).toHaveClass(...unifiedOnlyNeutralChipClasses());
  });
});

function unifiedOnlyNeutralChipClasses(): string[] {
  const legacy = neutralChipClasses(MetricDeltaTreatment.Legacy);
  return neutralChipClasses(MetricDeltaTreatment.UnifiedPill).filter(
    (className) => !legacy.includes(className)
  );
}

function neutralChipClasses(treatment: MetricDeltaTreatment): string[] {
  return `${deltaPillGeometryClass(
    DeltaSentiment.Neutral,
    treatment
  )} ${deltaPillClass(DeltaSentiment.Neutral, treatment)}`
    .trim()
    .split(CHIP_CLASS_SEPARATOR);
}

const CHIP_CLASS_SEPARATOR = /\s+/;
