import type { KpiStat } from "@repo/api/src/types/insights";
import { KpiDeltaBasis, KpiFormat } from "@repo/api/src/types/insights";
import { WithUnifiedDeltaPill } from "@repo/app/shared/feature-flags/metric-delta-treatment-fixtures";
import {
  DELTA_SENTIMENT_CAPTION,
  DeltaSentiment,
  deltaPillClass,
  deltaPillGeometryClass,
  MetricDeltaTreatment,
  MetricPolarity,
} from "@repo/design-system/components/ui/primitives/metric-polarity";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import { KPI_NOT_COMPUTED_REASON } from "../../lib/kpi-no-comparison-copy";
import {
  NO_COMPARISON_CHIP_LABEL,
  NO_COMPARISON_LABEL,
} from "../kpi-delta-placeholder";
import { KpiMetricTile } from "../kpi-stat-tile";
import { tabTo } from "./metric-card-test-utils";

function makeKpi(overrides: Partial<KpiStat> = {}): KpiStat {
  return {
    key: "captured",
    label: "Captured PRs",
    value: 128,
    format: KpiFormat.Number,
    sub: "128 this period",
    deltaPct: null,
    ...overrides,
  };
}

function renderTile(
  kpi: KpiStat,
  tileId = "captured",
  polarity: MetricPolarity = MetricPolarity.HigherIsBetter
) {
  return render(
    <KpiMetricTile
      kpi={kpi}
      pinned={false}
      polarity={polarity}
      tileId={tileId}
      title="Merged PRs"
    />
  );
}

function renderTileWithUnifiedPill(
  kpi: KpiStat,
  tileId = "captured",
  polarity: MetricPolarity = MetricPolarity.HigherIsBetter
) {
  return render(
    <WithUnifiedDeltaPill>
      <KpiMetricTile
        kpi={kpi}
        pinned={false}
        polarity={polarity}
        tileId={tileId}
        title="Merged PRs"
      />
    </WithUnifiedDeltaPill>
  );
}

function trendChip(): HTMLElement {
  return screen.getByTestId("kpi-trend-chip");
}

const NON_FINITE_TEXT = /NaN|Infinity/;
const IMPROVEMENT_VERDICT = String(
  DELTA_SENTIMENT_CAPTION[DeltaSentiment.Improvement]
);

describe("KpiMetricTile delta slot (FEA-2494)", () => {
  it("shows a real signed delta for ranges with a prior-period comparison", () => {
    renderTile(makeKpi({ deltaPct: 12 }));

    expect(screen.getByText("+12%")).toBeInTheDocument();
    expect(
      screen.queryByTestId("kpi-delta-placeholder")
    ).not.toBeInTheDocument();
  });

  it("shows an explicit 'No comparison' affordance (not an empty slot) when no comparison exists for the range (FEA-3960)", () => {
    renderTile(makeKpi({ deltaPct: null }));

    const placeholder = screen.getByTestId("kpi-delta-placeholder");
    expect(placeholder).toBeInTheDocument();
    expect(placeholder).toHaveTextContent(NO_COMPARISON_CHIP_LABEL);
    expect(placeholder).toHaveTextContent(NO_COMPARISON_LABEL);
  });

  it.each([
    ["NaN", Number.NaN],
    ["+Infinity", Number.POSITIVE_INFINITY],
    ["-Infinity", Number.NEGATIVE_INFINITY],
  ])(
    "renders the no-comparison placeholder, not a bogus chip, for a %s delta on a lower-is-better tile (davetho review on #4148)",
    (_label, deltaPct) => {
      renderTile(makeKpi({ deltaPct }), "cost", MetricPolarity.LowerIsBetter);

      expect(screen.getByTestId("kpi-delta-placeholder")).toBeInTheDocument();
      expect(screen.queryByTestId("kpi-trend-chip")).not.toBeInTheDocument();
      expect(screen.queryByText(NON_FINITE_TEXT)).not.toBeInTheDocument();
      expect(screen.queryByText(IMPROVEMENT_VERDICT)).not.toBeInTheDocument();
    }
  );

  it("moves the KPI description behind the card info control", async () => {
    const user = userEvent.setup();
    renderTile(makeKpi({ sub: "PRs found in local sessions" }), "kpi:merged");

    expect(
      screen.queryByText("PRs found in local sessions")
    ).not.toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Metric details" })
    ).toBeInTheDocument();

    const trigger = screen.getByRole("button", { name: "About Merged PRs" });

    await user.click(trigger);

    const contentId = trigger.getAttribute("aria-controls");
    const dialog = await screen.findByRole("dialog", {
      name: "About Merged PRs",
    });
    expect(trigger).toHaveAttribute("aria-expanded", "true");
    expect(contentId).toBeTruthy();
    expect(dialog).toHaveAttribute("id", contentId);
    expect(dialog).toHaveTextContent("PRs found in local sessions");
  });
});

describe("KpiMetricTile trend polarity (ISS-4633)", () => {
  it("colours a rise on a higher-is-better metric as an improvement", () => {
    renderTileWithUnifiedPill(
      makeKpi({ deltaPct: 12 }),
      "kpi:merged",
      MetricPolarity.HigherIsBetter
    );

    const chip = trendChip();
    expect(chip).toHaveTextContent("+12%");
    expect(chip).toHaveClass("text-success");
    expect(chip).not.toHaveClass("text-destructive");
    expect(chip).not.toHaveTextContent("better");
  });

  it("colours a rise on a lower-is-better metric as a regression, keeping the up-arrow honest", () => {
    renderTileWithUnifiedPill(
      makeKpi({ deltaPct: 38, label: "Cost" }),
      "kpi:cost",
      MetricPolarity.LowerIsBetter
    );

    const chip = trendChip();
    expect(chip).toHaveTextContent("+38%");
    expect(chip).toHaveClass("text-destructive");
    expect(chip).not.toHaveClass("text-success");
    expect(chip.querySelector("svg.lucide-arrow-up")).not.toBeNull();
    expect(chip).not.toHaveTextContent("worse");
  });

  it("colours a drop on a lower-is-better metric as an improvement", () => {
    renderTileWithUnifiedPill(
      makeKpi({ deltaPct: -21, label: "Cost" }),
      "kpi:cost",
      MetricPolarity.LowerIsBetter
    );

    const chip = trendChip();
    expect(chip).toHaveTextContent("-21%");
    expect(chip).toHaveClass("text-success");
    expect(chip.querySelector("svg.lucide-arrow-down")).not.toBeNull();
    expect(chip).not.toHaveTextContent("better");
  });

  it("colours a drop on a higher-is-better metric as a regression", () => {
    renderTileWithUnifiedPill(
      makeKpi({ deltaPct: -21 }),
      "kpi:merged",
      MetricPolarity.HigherIsBetter
    );

    const chip = trendChip();
    expect(chip).toHaveClass("text-destructive");
    expect(chip).not.toHaveTextContent("worse");
  });

  it("passes no verdict on a metric with no good direction", () => {
    renderTile(
      makeKpi({ deltaPct: 38, label: "Tokens" }),
      "kpi:tokens",
      MetricPolarity.Neutral
    );

    const chip = trendChip();
    expect(chip).toHaveTextContent("+38%");
    expect(chip.querySelector("svg.lucide-arrow-up")).not.toBeNull();
    expect(chip).toHaveClass("text-muted-foreground");
    expect(chip).not.toHaveClass("text-success");
    expect(chip).not.toHaveClass("text-destructive");
    expect(chip).not.toHaveTextContent("better");
    expect(chip).not.toHaveTextContent("worse");
  });

  it("leaves a NEUTRAL tile bare (ISS-6493)", () => {
    renderTile(
      makeKpi({ deltaPct: -52, label: "Tokens" }),
      "kpi:tokens",
      MetricPolarity.Neutral
    );

    const chip = trendChip();
    expect(chip).toHaveTextContent("-52%");
    expect(chip).toHaveClass("text-muted-foreground");

    const pillOnlyClasses = neutralPillOnlyClasses();
    expect(pillOnlyClasses.length).toBeGreaterThan(0);
    for (const className of pillOnlyClasses) {
      expect(chip).not.toHaveClass(className);
    }
  });

  it("reads a flat 0% as holding steady, not as a win", () => {
    renderTile(
      makeKpi({ deltaPct: 0 }),
      "kpi:merged",
      MetricPolarity.HigherIsBetter
    );

    const chip = trendChip();
    expect(chip).toHaveTextContent("0%");
    expect(chip).toHaveClass("text-muted-foreground");
    expect(chip).not.toHaveClass("text-success");
    expect(chip.querySelector("svg.lucide-minus")).not.toBeNull();
  });
});

describe("KpiMetricTile no-comparison reason (ISS-4995)", () => {
  it("names OUR gap for a metric the producer never compares", () => {
    renderTile(
      makeKpi({
        key: "kloc",
        label: "KLOC merged",
        deltaBasis: KpiDeltaBasis.NotComputed,
        deltaPct: null,
      }),
      "kpi:kloc"
    );

    const placeholder = screen.getByTestId("kpi-delta-placeholder");
    expect(placeholder).toHaveTextContent(KPI_NOT_COMPUTED_REASON);
    expect(placeholder).not.toHaveTextContent(NO_COMPARISON_LABEL);
    expect(placeholder).toHaveTextContent(NO_COMPARISON_CHIP_LABEL);
  });

  it("keeps the range copy for a compared metric whose window has no prior period", () => {
    renderTile(
      makeKpi({
        key: "merged",
        label: "Merged PRs",
        deltaBasis: KpiDeltaBasis.Computed,
        deltaPct: null,
      }),
      "kpi:merged"
    );

    const placeholder = screen.getByTestId("kpi-delta-placeholder");
    expect(placeholder).toHaveTextContent(NO_COMPARISON_LABEL);
    expect(placeholder).not.toHaveTextContent(KPI_NOT_COMPUTED_REASON);
  });

  it("falls back to the range copy for a producer that sends no basis", () => {
    renderTile(makeKpi({ deltaPct: null }));

    const placeholder = screen.getByTestId("kpi-delta-placeholder");
    expect(placeholder).toHaveTextContent(NO_COMPARISON_LABEL);
    expect(placeholder).not.toHaveTextContent(KPI_NOT_COMPUTED_REASON);
  });

  it("renders the range copy rather than throwing on an inherited basis name", () => {
    renderTile(
      makeKpi({ deltaBasis: "__proto__" as KpiDeltaBasis, deltaPct: null })
    );

    const placeholder = screen.getByTestId("kpi-delta-placeholder");
    expect(placeholder).toHaveTextContent(NO_COMPARISON_LABEL);
    expect(placeholder).not.toHaveTextContent(KPI_NOT_COMPUTED_REASON);
  });

  it("puts the reason in the keyboard tab order, not behind hover alone", async () => {
    const user = userEvent.setup();
    renderTile(
      makeKpi({
        key: "kloc",
        label: "KLOC merged",
        deltaBasis: KpiDeltaBasis.NotComputed,
        deltaPct: null,
      }),
      "kpi:kloc"
    );
    const placeholder = screen.getByTestId("kpi-delta-placeholder");

    await tabTo(user, placeholder);

    expect(placeholder).toHaveFocus();
    expect(await screen.findByRole("tooltip")).toHaveTextContent(
      KPI_NOT_COMPUTED_REASON
    );
  });

  it("does not offer a click it cannot honour", async () => {
    const user = userEvent.setup();
    renderTile(
      makeKpi({
        key: "kloc",
        label: "KLOC merged",
        deltaBasis: KpiDeltaBasis.NotComputed,
        deltaPct: null,
      }),
      "kpi:kloc"
    );
    const placeholder = screen.getByTestId("kpi-delta-placeholder");

    expect(placeholder).toHaveClass("cursor-default");

    await user.click(placeholder);

    expect(placeholder).toHaveTextContent(NO_COMPARISON_CHIP_LABEL);
    expect(placeholder).toHaveTextContent(KPI_NOT_COMPUTED_REASON);
  });

  it("shows no placeholder at all once the compared metric has a real delta", () => {
    renderTile(
      makeKpi({ deltaBasis: KpiDeltaBasis.Computed, deltaPct: 12 }),
      "kpi:merged"
    );

    expect(
      screen.queryByTestId("kpi-delta-placeholder")
    ).not.toBeInTheDocument();
    expect(trendChip()).toHaveTextContent("+12%");
  });
});

describe("KpiMetricTile availability detail (ISS-7866)", () => {
  it("keeps the metric label beside the gated affordance", () => {
    render(
      <KpiMetricTile
        availabilityDetail={<button type="button">Connect GitHub</button>}
        kpi={undefined}
        pinned={false}
        polarity={MetricPolarity.HigherIsBetter}
        tileId="kpi:merged"
        title="Merged PRs"
      />
    );

    expect(screen.getByText("Merged PRs")).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Connect GitHub" })
    ).toBeInTheDocument();
  });

  it("uses the catalog title, not the producer's own label (ISS-12638)", () => {
    render(
      <KpiMetricTile
        availabilityDetail={<span>Unavailable for this scope</span>}
        kpi={makeKpi({ key: "merged", label: "PRs merged" })}
        pinned={false}
        polarity={MetricPolarity.HigherIsBetter}
        tileId="kpi:merged"
        title="Merged PRs"
      />
    );

    expect(screen.getByText("Merged PRs")).toBeInTheDocument();
    expect(screen.queryByText("PRs merged")).not.toBeInTheDocument();
    expect(screen.queryByText("128")).not.toBeInTheDocument();
  });
});

const CLASS_SEPARATOR = /\s+/;

function neutralPillOnlyClasses(): string[] {
  const classesFor = (treatment: MetricDeltaTreatment): string[] =>
    `${deltaPillGeometryClass(DeltaSentiment.Neutral, treatment)} ${deltaPillClass(
      DeltaSentiment.Neutral,
      treatment
    )}`
      .trim()
      .split(CLASS_SEPARATOR)
      .filter(Boolean);

  const legacy = classesFor(MetricDeltaTreatment.Legacy);
  return classesFor(MetricDeltaTreatment.NeutralPill).filter(
    (className) => !legacy.includes(className)
  );
}
