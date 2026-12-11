import "server-only";

import type { DeliveryPointWindow } from "./delivery-point-attribution";

export type PenseroDateWindowQuery = {
  readonly startDate?: unknown;
  readonly endDate?: unknown;
};

export function penseroDeliveryWindow(
  query: PenseroDateWindowQuery
): DeliveryPointWindow | undefined {
  const start = asInstant(query.startDate);
  const end = asInstant(query.endDate);
  if (start === undefined && end === undefined) {
    return undefined;
  }
  return {
    ...(start === undefined ? {} : { start }),
    ...(end === undefined ? {} : { end }),
  };
}

function asInstant(bound: unknown): Date | undefined {
  if (bound instanceof Date) {
    return Number.isFinite(bound.getTime()) ? bound : undefined;
  }
  if (typeof bound !== "string") {
    return undefined;
  }
  const parsed = Date.parse(bound);
  return Number.isFinite(parsed) ? new Date(parsed) : undefined;
}
