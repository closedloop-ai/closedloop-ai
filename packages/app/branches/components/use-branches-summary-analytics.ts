"use client";

import {
  BranchesSummaryAnalyticsSignal,
  SurfaceAnalyticsEvent,
} from "@repo/api/src/types/surface-analytics";
import { useSurfaceAnalytics } from "@repo/app/shared/observability/surface-analytics-context";
import { useEffect, useRef } from "react";

export function useBranchesSummaryAnalytics({
  hasMetrics,
  isErrored,
}: {
  hasMetrics: boolean;
  isErrored: boolean;
}): void {
  const { capture } = useSurfaceAnalytics();
  const wasErrored = useRef(false);
  useEffect(() => {
    if (isErrored === wasErrored.current) {
      return;
    }
    wasErrored.current = isErrored;
    if (!isErrored) {
      return;
    }
    capture(SurfaceAnalyticsEvent.BranchesSummaryObserved, {
      signal: hasMetrics
        ? BranchesSummaryAnalyticsSignal.RefreshFailure
        : BranchesSummaryAnalyticsSignal.LoadFailure,
    });
  }, [capture, hasMetrics, isErrored]);
}
