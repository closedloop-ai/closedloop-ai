import type { AgentSessionUsageSummary } from "@repo/api/src/types/agent-session";
import { USAGE_STRIPPED_FILTER_KEYS } from "@repo/app/agents/data-source/agent-sessions-data-source";
import {
  buildSessionSummaryDeltas,
  type SessionSummaryDeltas,
  shouldSuppressSessionComparison,
} from "@repo/app/agents/lib/session-summary-deltas";
import type { DateRange } from "@repo/app/shared/lib/format-utils";
import { useEffect, useRef } from "react";

type SessionComparisonRead = {
  isPending: boolean;
  isLoading: boolean;
  isError: boolean;
  isPlaceholderData: boolean;
  isFetching: boolean;
};

export function useSessionComparisonSuppressed({
  read,
  summaryScopeKey,
  honestLoadingEnabled = false,
}: {
  read: SessionComparisonRead;
  summaryScopeKey: string;
  honestLoadingEnabled?: boolean;
}): boolean {
  const settledScopeRef = useRef<string | null>(null);
  const holdsCurrentScopeData =
    !(
      read.isPending ||
      read.isLoading ||
      read.isError ||
      read.isPlaceholderData
    ) && read.isFetching === false;
  useEffect(() => {
    if (holdsCurrentScopeData) {
      settledScopeRef.current = summaryScopeKey;
    }
  }, [holdsCurrentScopeData, summaryScopeKey]);

  if (!shouldSuppressSessionComparison(read, honestLoadingEnabled)) {
    return false;
  }
  const keyChurnOnly =
    !(read.isPending || read.isLoading || read.isError) &&
    (read.isPlaceholderData || read.isFetching);
  if (!keyChurnOnly) {
    return true;
  }
  return settledScopeRef.current !== summaryScopeKey;
}

export function sessionSummaryScopeKey(
  filters: Record<string, unknown>
): string {
  const dropped = new Set<string>(USAGE_STRIPPED_FILTER_KEYS);
  return JSON.stringify(
    Object.keys(filters)
      .filter((key) => !dropped.has(key))
      .sort()
      .map((key) => [key, filters[key]])
  );
}

export function resolveSessionSummaryDeltas({
  dateRange,
  usage,
  suppressed,
  pending = false,
}: {
  dateRange: DateRange;
  usage: AgentSessionUsageSummary | undefined;
  suppressed: boolean;
  pending?: boolean;
}): SessionSummaryDeltas {
  return buildSessionSummaryDeltas({
    comparisonV2Enabled: true,
    current: usage,
    dateRange,
    pending,
    suppressed,
  });
}
