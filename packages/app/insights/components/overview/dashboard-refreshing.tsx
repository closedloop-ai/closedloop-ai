"use client";

import { Chip } from "@repo/design-system/components/ui/chip";
import { cn } from "@repo/design-system/lib/utils";
import { RefreshCwIcon } from "lucide-react";
import { useEffect, useRef, useState } from "react";

const REFRESHING_ONSET_MS = 400;
const REFRESHING_MIN_VISIBLE_MS = 600;

const REFRESHING_LABEL = "Refreshing";

/**
 * Derives whether the dashboard should show its single header "Refreshing"
 * indicator from (a) whether any section query is currently fetching and (b)
 * whether the user-driven request key (range + scope) has changed since the last
 * settle. A refetch at the *same* key — a poll tick or a db-change
 * invalidation — is deliberately ignored so background activity never flashes
 * the indicator. The returned boolean is debounced with an onset delay and a
 * minimum visible floor to avoid flicker on fast, warm-cache refetches.
 *
 * @param requestKey a stable string identifying the current user-driven inputs
 *   (e.g. `${period}:${scope}`). When it changes while a query is fetching, that
 *   fetch is treated as user-requested.
 * @param anyFetching true while any dashboard section query is in flight.
 * @param settled true once every section has settled (success or error) at
 *   least once — i.e. past the first load. The indicator never competes with the
 *   first-load skeletons.
 */
export function useDashboardRefreshing({
  requestKey,
  anyFetching,
  settled,
}: {
  requestKey: string;
  anyFetching: boolean;
  settled: boolean;
}): boolean {
  const settledKeyRef = useRef<string | null>(null);

  if (settled && !anyFetching) {
    settledKeyRef.current = requestKey;
  }

  const userRequested =
    settled &&
    anyFetching &&
    settledKeyRef.current !== null &&
    settledKeyRef.current !== requestKey;

  return useDebouncedVisibility(userRequested);
}

export function useDebouncedVisibility(active: boolean): boolean {
  const [visible, setVisible] = useState(false);
  const onsetTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const minVisibleTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const shownAtRef = useRef<number | null>(null);

  useEffect(() => {
    const clearOnset = () => {
      if (onsetTimerRef.current) {
        clearTimeout(onsetTimerRef.current);
        onsetTimerRef.current = null;
      }
    };

    if (active) {
      if (!(visible || onsetTimerRef.current)) {
        onsetTimerRef.current = setTimeout(() => {
          onsetTimerRef.current = null;
          shownAtRef.current = Date.now();
          setVisible(true);
        }, REFRESHING_ONSET_MS);
      }
      return clearOnset;
    }

    clearOnset();
    if (!visible) {
      return;
    }
    const elapsed = Date.now() - (shownAtRef.current ?? 0);
    const remaining = Math.max(0, REFRESHING_MIN_VISIBLE_MS - elapsed);
    minVisibleTimerRef.current = setTimeout(() => {
      minVisibleTimerRef.current = null;
      shownAtRef.current = null;
      setVisible(false);
    }, remaining);
    return () => {
      if (minVisibleTimerRef.current) {
        clearTimeout(minVisibleTimerRef.current);
        minVisibleTimerRef.current = null;
      }
    };
  }, [active, visible]);

  return visible;
}

export function DashboardRefreshingIndicator({
  refreshing,
  className,
}: {
  refreshing: boolean;
  className?: string;
}) {
  return (
    <div aria-live="polite" className={cn("min-w-0", className)} role="status">
      {refreshing ? (
        <Chip size="sm" variant="muted">
          <RefreshCwIcon aria-hidden="true" className="animate-spin" />
          {REFRESHING_LABEL}
        </Chip>
      ) : null}
    </div>
  );
}

export function DashboardRowUpdatingNotice({
  stale,
  className,
  description = ROW_UPDATING_DESCRIPTION,
}: {
  stale: boolean;
  className?: string;
  description?: string;
}) {
  return (
    <>
      <span aria-live="polite" className="sr-only" role="status">
        {stale ? description : ""}
      </span>
      {stale ? (
        <div className={cn("min-w-0", className)}>
          <Chip size="sm" title={description} variant="muted">
            <RefreshCwIcon aria-hidden="true" className="animate-spin" />
            {ROW_UPDATING_LABEL}
          </Chip>
        </div>
      ) : null}
    </>
  );
}

const ROW_UPDATING_LABEL = "Updating";

const ROW_UPDATING_DESCRIPTION =
  "Updating — still showing the previous range and scope";

const MIXED_SELECTION_DESCRIPTION =
  "Updating — some figures are still from the previous range and scope, so the ratios combine two selections";

const STALE_PERIOD_LABEL = "Previous selection";

const STALE_DELTA_LABEL = "vs. the prior period";

export {
  MIXED_SELECTION_DESCRIPTION,
  REFRESHING_LABEL,
  REFRESHING_MIN_VISIBLE_MS,
  REFRESHING_ONSET_MS,
  ROW_UPDATING_DESCRIPTION,
  ROW_UPDATING_LABEL,
  STALE_DELTA_LABEL,
  STALE_PERIOD_LABEL,
};
