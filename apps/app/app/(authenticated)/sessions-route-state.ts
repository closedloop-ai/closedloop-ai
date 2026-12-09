"use client";

import {
  parseSessionDateRangeParam,
  SESSION_DATE_RANGE_PARAM,
} from "@repo/app/agents/lib/session-date-range-param";
import { rumPeriodForRange } from "@repo/app/insights/lib/dashboard-range";
import {
  type ScrollRestoreContinuation,
  useScrollRestore,
} from "@repo/app/shared/hooks/use-scroll-restore";
import type { DateRange } from "@repo/app/shared/lib/format-utils";
import type { SessionsScrollKey } from "@repo/app/shared/lib/sessions-scroll-contract";
import type { ReadonlySearchParams } from "@repo/navigation/navigation-adapter";
import { useCallback, useEffect, useRef, useState } from "react";
import { useRumViewRange } from "@/lib/datadog-rum/view-range";

const SESSIONS_SCROLL_STATE_KEY = "__symphonySessionsScroll";

export function useSessionsPageReset({
  urlPageIndex,
}: {
  urlPageIndex: number;
}) {
  const [pendingPageIndex, setPendingPageIndex] = useState<number | null>(null);
  const overrideBaselineRef = useRef<number | null>(null);
  const urlPageIndexRef = useRef(urlPageIndex);
  urlPageIndexRef.current = urlPageIndex;

  useEffect(() => {
    if (
      pendingPageIndex !== null &&
      urlPageIndex !== overrideBaselineRef.current
    ) {
      overrideBaselineRef.current = null;
      setPendingPageIndex(null);
    }
  }, [pendingPageIndex, urlPageIndex]);

  const markPageReset = useCallback(() => {
    overrideBaselineRef.current = urlPageIndexRef.current;
    setPendingPageIndex(0);
  }, []);

  const markPageOverride = useCallback((pageIndex: number) => {
    overrideBaselineRef.current = urlPageIndexRef.current;
    setPendingPageIndex(Math.max(0, pageIndex));
  }, []);

  return {
    effectivePageIndex: pendingPageIndex ?? urlPageIndex,
    markPageOverride,
    markPageReset,
    pendingReset: pendingPageIndex === 0,
  };
}

export function useSessionsHistoryScroll({
  scrollKey,
  container,
  restoreWhen,
  continuation,
}: {
  scrollKey: SessionsScrollKey;
  container: HTMLElement | null;
  restoreWhen: boolean;
  continuation?: ScrollRestoreContinuation;
}) {
  useScrollRestore(scrollKey, container, continuation, {
    historyStateKey: SESSIONS_SCROLL_STATE_KEY,
    restoreWhen,
  });
}

export function useSessionsEffectiveDateRange({
  isViewReady,
  savedRange,
  searchParams,
}: {
  isViewReady: boolean;
  savedRange: DateRange;
  searchParams: Pick<ReadonlySearchParams, "get">;
}): DateRange {
  const urlRange = parseSessionDateRangeParam(
    searchParams.get(SESSION_DATE_RANGE_PARAM)
  );
  const rumRange = urlRange ?? (isViewReady ? savedRange : null);
  useRumViewRange(rumRange === null ? null : rumPeriodForRange(rumRange));
  return urlRange ?? savedRange;
}
