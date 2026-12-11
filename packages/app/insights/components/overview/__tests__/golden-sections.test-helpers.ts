import {
  InsightsSection,
  KpiFormat,
  type KpiStat,
} from "@repo/api/src/types/insights";
import type { InsightsSectionData } from "@repo/app/insights/components/tile-content";

const FORMAT_MAP: Record<string, KpiFormat> = {
  number: KpiFormat.Number,
  currency: KpiFormat.Currency,
  percent: KpiFormat.Percent,
  duration: KpiFormat.Duration,
  tokens: KpiFormat.Tokens,
};

export type GoldenSectionsFixture = {
  sections: {
    delivery: { kpis: { format: string }[]; charts: unknown };
    utilization: { kpis: { format: string }[]; charts: unknown };
    agents: { kpis: { format: string }[]; charts: unknown };
  };
};

type SectionCharts<S extends keyof InsightsSectionData> = NonNullable<
  InsightsSectionData[S]
>["charts"];

function section<S extends keyof InsightsSectionData>(block: {
  kpis: { format: string }[];
  charts: unknown;
}): NonNullable<InsightsSectionData[S]> {
  return {
    kpis: block.kpis.map((kpi) => ({
      ...kpi,
      format: FORMAT_MAP[kpi.format] ?? KpiFormat.Number,
    })) as KpiStat[],
    charts: block.charts as SectionCharts<S>,
  } as NonNullable<InsightsSectionData[S]>;
}

export function sectionsFromGoldenFixture(
  fixture: GoldenSectionsFixture
): InsightsSectionData {
  return {
    [InsightsSection.Delivery]: section<typeof InsightsSection.Delivery>(
      fixture.sections.delivery
    ),
    [InsightsSection.Utilization]: section<typeof InsightsSection.Utilization>(
      fixture.sections.utilization
    ),
    [InsightsSection.Agents]: section<typeof InsightsSection.Agents>(
      fixture.sections.agents
    ),
  };
}
