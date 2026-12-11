"use client";

import { KPI_NO_VALUE } from "@repo/app/shared/lib/format-utils";
import {
  type SessionCost,
  sessionCostCardFields,
} from "@repo/app/shared/lib/session-cost";
import { MetricCard } from "@repo/design-system/components/ui/primitives/metric-card";
import type { ComponentProps } from "react";

type MetricCardProps = ComponentProps<typeof MetricCard>;

/** `Omit` that keeps `MetricCard`'s paired `delta`/`deltaPolarity` union intact. */
type DistributiveOmit<T, K extends PropertyKey> = T extends unknown
  ? Omit<T, K>
  : never;

/** The value slot is the contract's; every other card prop is the host's. */
type SessionCostOwnedProps =
  | "detail"
  | "loading"
  | "value"
  | "valueUnavailable"
  | "valueUnavailableLabel";

export type SessionCostCardProps = DistributiveOmit<
  MetricCardProps,
  SessionCostOwnedProps
> & {
  /**
   * Replaces the coverage caption only where a host already states an
   * approved warning in this slot, such as its read-failed caption.
   */
  detail?: MetricCardProps["detail"];
  sessionCost: SessionCost;
};

/**
 * ISS-14615 and ISS-14621: the session cost card every list and Project view
 * renders, beside the ISS-14609 matching total card. The value slot is owned
 * by {@link SessionCost}: a pending amount shimmers, an unavailable one takes
 * the primitive's muted no-data dash, a complete amount (a measured `$0.00`
 * included) states the figure, and a partial one states its known subtotal
 * over the shared coverage caption. Hosts supply the label from
 * `session-cost.ts` and whatever their row already carries for this slot.
 */
export function SessionCostCard({
  detail,
  sessionCost,
  ...card
}: SessionCostCardProps) {
  const fields = sessionCostCardFields(sessionCost);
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
