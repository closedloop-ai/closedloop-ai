"use client";

import {
  SUMMARY_CARD_SURFACE_BAND_PROPS,
  SummaryCardRow,
} from "@repo/app/shared/components/summary-card-row";
import { CardDensity } from "@repo/design-system/components/ui/card-density";
import { MetricCard } from "@repo/design-system/components/ui/primitives/metric-card";

export function ArtifactListCountCard({
  info,
  label,
  loading = false,
  value,
}: Readonly<{
  info?: { what: string; how?: string };
  label: string;
  loading?: boolean;
  value: number | null;
}>) {
  return (
    <SummaryCardRow
      className={SUMMARY_CARD_SURFACE_BAND_PROPS.className}
      density={CardDensity.Compact}
      wrapBelow={SUMMARY_CARD_SURFACE_BAND_PROPS.wrapBelow}
    >
      <MetricCard
        className={SUMMARY_CARD_SURFACE_BAND_PROPS.cardClassName}
        info={info}
        label={label}
        loading={loading}
        value={loading ? null : value}
      />
    </SummaryCardRow>
  );
}
