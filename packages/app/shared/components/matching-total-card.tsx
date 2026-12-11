"use client";

import { KPI_NO_VALUE } from "@repo/app/shared/lib/format-utils";
import {
  type MatchingTotal,
  matchingTotalCardFields,
} from "@repo/app/shared/lib/matching-total";
import { MetricCard } from "@repo/design-system/components/ui/primitives/metric-card";
import type { ComponentProps } from "react";

type MetricCardProps = ComponentProps<typeof MetricCard>;

type DistributiveOmit<T, K extends PropertyKey> = T extends unknown
  ? Omit<T, K>
  : never;

type MatchingTotalOwnedProps =
  | "detail"
  | "loading"
  | "value"
  | "valueUnavailable"
  | "valueUnavailableLabel";

export type MatchingTotalCardProps = DistributiveOmit<
  MetricCardProps,
  MatchingTotalOwnedProps
> & {
  detail?: MetricCardProps["detail"];
  matchingTotal: MatchingTotal;
};

export function MatchingTotalCard({
  detail,
  matchingTotal,
  ...card
}: MatchingTotalCardProps) {
  const fields = matchingTotalCardFields(matchingTotal);
  return (
    <MetricCard
      {...card}
      detail={detail ?? fields.detail}
      loading={fields.loading}
      value={fields.value}
      valueUnavailableLabel={KPI_NO_VALUE}
    />
  );
}
