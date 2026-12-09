import { MAX_DELTA_PCT } from "@closedloop-ai/loops-api/insights";
import type { KpiStat } from "@repo/api/src/types/insights";
import { InsightsSection } from "@repo/api/src/types/insights";
import { MERGED_LOC_LABEL } from "@repo/api/src/types/insights-loc-terminology-flag";
import { TOTAL_ESTIMATED_COST_COPY } from "@repo/api/src/types/total-estimated-cost-copy";
import { FeatureFlagAdapterProvider } from "@repo/app/shared/feature-flags/provider";
import { createStaticFeatureFlagAdapter } from "@repo/app/shared/feature-flags/static-feature-flag-adapter";
import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import goldenAggregates from "../../../__tests__/fixtures/golden-render-aggregates.json";
import { formatKpiTileValue } from "../../../lib/format";
import { NO_COMPARISON_CHIP_LABEL } from "../../kpi-delta-placeholder";
import type { InsightsSectionData } from "../../tile-content";
import { DashboardRowContent } from "../dashboard-rows";
import { DASHBOARD_ROWS } from "../dashboard-tiles";
import {
  type GoldenSectionsFixture,
  sectionsFromGoldenFixture,
} from "./golden-sections.test-helpers";

const PERCENT_REGEX = /[+-]?\d+%/;

const HEADLINE_KPIS: {
  tileId: string;
  section: typeof InsightsSection.Delivery | typeof InsightsSection.Utilization;
  dataKey: string;
}[] = [
  {
    tileId: "kpi:sessions",
    section: InsightsSection.Utilization,
    dataKey: "sessions",
  },
  { tileId: "kpi:cost", section: InsightsSection.Delivery, dataKey: "cost" },
  {
    tileId: "kpi:merged",
    section: InsightsSection.Delivery,
    dataKey: "merged",
  },
  {
    tileId: "kpi:pr-size",
    section: InsightsSection.Delivery,
    dataKey: "pr-size",
  },
  { tileId: "kpi:kloc", section: InsightsSection.Delivery, dataKey: "loc" },
];

describe("dashboard rows over golden corpus aggregates (FEA-2650)", () => {
  const gSections = sectionsFromGoldenFixture(
    goldenAggregates as unknown as GoldenSectionsFixture
  );
  const goldenStatsRow = DASHBOARD_ROWS.find((r) => r.tour === "stats");
  const RENDERED_HEADLINE_KPIS = HEADLINE_KPIS.filter(({ section, dataKey }) =>
    gSections[section]?.kpis.some((k) => k.key === dataKey && k.value != null)
  );
  function withMergedCount(sections: InsightsSectionData): InsightsSectionData {
    const delivery = sections[InsightsSection.Delivery]!;
    return {
      ...sections,
      [InsightsSection.Delivery]: {
        ...delivery,
        kpis: delivery.kpis.map((k) =>
          k.key === "merged" ? { ...k, value: 4 } : k
        ),
      },
    };
  }

  function renderGoldenStatsRow(overrideSections?: InsightsSectionData) {
    if (!goldenStatsRow) {
      throw new Error("stats row not found in DASHBOARD_ROWS");
    }
    return render(
      <FeatureFlagAdapterProvider adapter={createStaticFeatureFlagAdapter()}>
        <DashboardRowContent
          autonomySeries={undefined}
          getTileAvailability={undefined}
          heatmap={undefined}
          modelSeries={undefined}
          row={goldenStatsRow}
          sections={overrideSections ?? gSections}
        />
      </FeatureFlagAdapterProvider>
    );
  }

  it("renders every DASHBOARD_ROWS row without NaN, undefined, or Infinity in the DOM", () => {
    for (const row of DASHBOARD_ROWS) {
      const { container, unmount } = render(
        <FeatureFlagAdapterProvider adapter={createStaticFeatureFlagAdapter()}>
          <DashboardRowContent
            autonomySeries={undefined}
            getTileAvailability={undefined}
            heatmap={undefined}
            modelSeries={undefined}
            row={row}
            sections={gSections}
          />
        </FeatureFlagAdapterProvider>
      );
      const text = container.textContent ?? "";
      expect(text).not.toContain("NaN");
      expect(text).not.toContain("undefined");
      expect(text).not.toContain("Infinity");
      unmount();
    }
  });

  const CATALOG_KPI_TITLES: Record<string, string> = {
    loc: MERGED_LOC_LABEL,
    merged: "Merged PRs",
    "pr-size": "Median PR size",
    sessions: "Sessions",
  };
  function renderedKpiLabel(dataKey: string): string {
    if (dataKey === "cost") {
      return TOTAL_ESTIMATED_COST_COPY.label;
    }
    const title = CATALOG_KPI_TITLES[dataKey];
    if (title === undefined) {
      throw new Error(`No catalog title recorded for headline KPI ${dataKey}`);
    }
    return title;
  }

  it("displays each headline KPI value matching formatKpiTileValue computed from the fixture", () => {
    renderGoldenStatsRow();

    expect(RENDERED_HEADLINE_KPIS.length).toBeGreaterThan(0);
    for (const { dataKey } of HEADLINE_KPIS) {
      if (!RENDERED_HEADLINE_KPIS.some((h) => h.dataKey === dataKey)) {
        expect(screen.queryByText(renderedKpiLabel(dataKey))).toBeNull();
      }
    }
    for (const { section, dataKey } of RENDERED_HEADLINE_KPIS) {
      const sectionData = gSections[section];
      const kpi = sectionData?.kpis.find((k) => k.key === dataKey);
      if (!kpi) {
        throw new Error(
          `KPI ${dataKey} not found in golden fixture section ${section}`
        );
      }
      const expected = formatKpiTileValue(kpi.value, kpi.format);
      const card = screen
        .getByText(renderedKpiLabel(dataKey))
        .closest('[data-slot="card"]');
      expect(card).toBeTruthy();
      const titleEl = card!.querySelector('[data-slot="card-title"]');
      expect(titleEl).toBeTruthy();
      expect(titleEl!.textContent).toContain(expected);
    }
  });

  it("feeds kpi:merged sparkline from prTrend points' values.merged (undeclared total key)", () => {
    const prTrendPoints =
      gSections[InsightsSection.Delivery]?.charts.prTrend.points;
    expect(prTrendPoints).toBeDefined();
    const mergedValues = prTrendPoints!.map(
      (pt) => (pt.values as Record<string, number>).merged ?? 0
    );
    expect(mergedValues.some((v) => v > 0)).toBe(true);

    const merged = withMergedCount(gSections);
    const withDelta: InsightsSectionData = {
      ...merged,
      [InsightsSection.Delivery]: {
        ...merged[InsightsSection.Delivery]!,
        kpis: merged[InsightsSection.Delivery]!.kpis.map((k) =>
          k.key === "merged" ? { ...k, deltaPct: 5 } : k
        ),
      },
    };

    renderGoldenStatsRow(withDelta);

    const mergedCard = screen
      .getByText(renderedKpiLabel("merged"))
      .closest('[data-slot="card"]');
    expect(mergedCard).toBeTruthy();

    const sparklineMark = mergedCard!.querySelector("svg polyline");
    expect(sparklineMark).toBeTruthy();
    expect(sparklineMark!.getAttribute("points")).toBeTruthy();
  });

  it("renders the delta placeholder for fixture KPIs with deltaPct === null", () => {
    renderGoldenStatsRow();

    for (const { section, dataKey } of RENDERED_HEADLINE_KPIS) {
      const kpi = gSections[section]?.kpis.find((k) => k.key === dataKey);
      if (!kpi) {
        continue;
      }
      if (kpi.deltaPct !== null) {
        continue;
      }

      const card = screen
        .getByText(renderedKpiLabel(dataKey))
        .closest('[data-slot="card"]');
      expect(card).toBeTruthy();
      const placeholder = card!.querySelector(
        '[data-testid="kpi-delta-placeholder"]'
      );
      expect(placeholder).toBeTruthy();

      const deltaArea = placeholder!.textContent ?? "";
      expect(deltaArea).not.toMatch(PERCENT_REGEX);
    }
  });

  it("renders deltaPct: 0 as a real 0% delta, not the placeholder", () => {
    const syntheticSections: InsightsSectionData = {
      ...gSections,
      [InsightsSection.Utilization]: {
        ...gSections[InsightsSection.Utilization]!,
        kpis: gSections[InsightsSection.Utilization]!.kpis.map((k) =>
          k.key === "sessions" ? { ...k, deltaPct: 0 } : k
        ),
      },
    };

    renderGoldenStatsRow(syntheticSections);

    const card = screen
      .getByText(renderedKpiLabel("sessions"))
      .closest('[data-slot="card"]');
    expect(card).toBeTruthy();
    expect(
      card!.querySelector('[data-testid="kpi-delta-placeholder"]')
    ).toBeNull();
    expect(card!.textContent).toContain("0%");
  });

  it("caps a mega-percentage delta to >999% instead of a division artifact (FEA-3959)", () => {
    const syntheticSections: InsightsSectionData = {
      ...gSections,
      [InsightsSection.Utilization]: {
        ...gSections[InsightsSection.Utilization]!,
        kpis: gSections[InsightsSection.Utilization]!.kpis.map((k) =>
          k.key === "sessions" ? { ...k, deltaPct: MAX_DELTA_PCT } : k
        ),
      },
    };

    renderGoldenStatsRow(syntheticSections);

    const card = screen
      .getByText(renderedKpiLabel("sessions"))
      .closest('[data-slot="card"]');
    expect(card).toBeTruthy();
    expect(card!.textContent).toContain(`>${MAX_DELTA_PCT}%`);
    expect(card!.textContent).not.toContain(`+${MAX_DELTA_PCT}%+`);
    expect(card!.textContent).not.toContain("5400");
  });

  it("gives every KPI card the same explicit 'no trend yet' affordance, never a bare missing-data em-dash (FEA-3960)", () => {
    const withoutHeadlineDeltas = (section: string, kpis: KpiStat[]) =>
      kpis.map((k) =>
        HEADLINE_KPIS.some((h) => h.section === section && h.dataKey === k.key)
          ? { ...k, deltaPct: null }
          : k
      );
    const syntheticSections: InsightsSectionData = {
      ...gSections,
      [InsightsSection.Delivery]: {
        ...gSections[InsightsSection.Delivery]!,
        kpis: withoutHeadlineDeltas(
          InsightsSection.Delivery,
          gSections[InsightsSection.Delivery]!.kpis
        ),
      },
      [InsightsSection.Utilization]: {
        ...gSections[InsightsSection.Utilization]!,
        kpis: withoutHeadlineDeltas(
          InsightsSection.Utilization,
          gSections[InsightsSection.Utilization]!.kpis
        ),
      },
    };
    renderGoldenStatsRow(syntheticSections);

    const placeholders = screen.getAllByTestId("kpi-delta-placeholder");
    expect(placeholders.length).toBe(RENDERED_HEADLINE_KPIS.length);
    for (const placeholder of placeholders) {
      expect(placeholder).toHaveTextContent(NO_COMPARISON_CHIP_LABEL);
      expect(placeholder.textContent).not.toMatch(PERCENT_REGEX);
    }
  });

  it("renders a negative deltaPct with its sign and direction styling", () => {
    const merged = withMergedCount(gSections);
    const syntheticSections: InsightsSectionData = {
      ...merged,
      [InsightsSection.Delivery]: {
        ...merged[InsightsSection.Delivery]!,
        kpis: merged[InsightsSection.Delivery]!.kpis.map((k) =>
          k.key === "merged" ? { ...k, deltaPct: -12 } : k
        ),
      },
    };

    renderGoldenStatsRow(syntheticSections);

    const card = screen
      .getByText(renderedKpiLabel("merged"))
      .closest('[data-slot="card"]');
    expect(card).toBeTruthy();
    expect(
      card!.querySelector('[data-testid="kpi-delta-placeholder"]')
    ).toBeNull();
    expect(card!.textContent).toContain("-12%");

    const deltaChip = card!.querySelector(".text-destructive");
    if (!deltaChip) {
      const chipSpan = Array.from(card!.querySelectorAll("span")).find((el) =>
        el.textContent?.includes("-12%")
      );
      expect(chipSpan).toBeTruthy();
      expect(chipSpan!.className).toContain("destructive");
    }
  });
});
