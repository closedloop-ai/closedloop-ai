"use client";

import { SummaryCardRow } from "@repo/app/shared/components/summary-card-row";
import { CardDensity } from "@repo/design-system/components/ui/card-density";
import { MetricCard } from "@repo/design-system/components/ui/primitives/metric-card";
import type { ComponentProps, ReactNode } from "react";

export type SummaryMetricsLoadingCard = {
  key: string;
  label: string;
  info?: ComponentProps<typeof MetricCard>["info"];
  reserveDetail?: string;
};

export function SummaryMetricsLoadingRow({
  cards,
  cardClassName,
  className,
  deltaPlaceholder,
  loadingDetail,
  wrapBelow = false,
}: {
  cards: readonly SummaryMetricsLoadingCard[];
  cardClassName: string;
  className?: string;
  deltaPlaceholder?: ReactNode;
  loadingDetail: string;
  wrapBelow?: boolean;
}) {
  return (
    <SummaryCardRow
      busy
      className={className}
      density={CardDensity.Compact}
      wrapBelow={wrapBelow}
    >
      {cards.map((card) => (
        <MetricCard
          className={cardClassName}
          deltaPlaceholder={deltaPlaceholder}
          detail={
            card.reserveDetail ? (
              <span className="grid">
                <span className="col-start-1 row-start-1">{loadingDetail}</span>
                <span
                  aria-hidden="true"
                  className="invisible col-start-1 row-start-1"
                >
                  {card.reserveDetail}
                </span>
              </span>
            ) : (
              loadingDetail
            )
          }
          info={card.info}
          key={card.key}
          label={card.label}
          loading
          value={null}
        />
      ))}
    </SummaryCardRow>
  );
}
