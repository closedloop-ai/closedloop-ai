"use client";

import { datadogRum } from "@datadog/browser-rum";
import type { InsightsPeriod } from "@repo/api/src/types/insights";
import {
  RUM_VIEW_RANGE_UNTAGGED,
  type RumViewRange,
} from "@repo/app/insights/lib/dashboard-range";
import { useEffect } from "react";

export const RUM_VIEW_RANGE_ATTRIBUTE = "range_days";

export function setRumViewRange(period: InsightsPeriod): void {
  try {
    datadogRum.setViewContextProperty(RUM_VIEW_RANGE_ATTRIBUTE, period);
  } catch {}
}

export function useRumViewRange(period: RumViewRange | null): void {
  useEffect(() => {
    if (period === null) {
      return;
    }
    if (period === RUM_VIEW_RANGE_UNTAGGED) {
      clearRumViewRange();
      return;
    }
    setRumViewRange(period);
  }, [period]);
}

export function clearRumViewRange(): void {
  try {
    datadogRum.setViewContextProperty(RUM_VIEW_RANGE_ATTRIBUTE, undefined);
  } catch {}
}
