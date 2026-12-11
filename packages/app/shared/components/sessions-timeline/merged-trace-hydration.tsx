"use client";

import {
  BranchTraceCompletenessState,
  BranchTraceSessionHydrationState,
  type BranchTraceState,
  type MergedTraceItem,
} from "@repo/api/src/types/branch-trace";
import { formatCostPrecise } from "@repo/app/shared/lib/format-utils";
import {
  Alert,
  AlertDescription,
  AlertTitle,
} from "@repo/design-system/components/ui/alert";
import { Button } from "@repo/design-system/components/ui/button";
import { unreadableTraceItemCount } from "../../lib/sessions-timeline/trace-partial-sessions";
import type { TraceSessionTotal } from "./merged-trace";

export function TraceHydrationNotice({
  hasTraceItems,
  showBranchContext,
  onRetryPage,
  isRetryingPage,
  traceState,
}: {
  hasTraceItems: boolean;
  showBranchContext: boolean;
  onRetryPage?: () => void;
  isRetryingPage?: boolean;
  traceState?: BranchTraceState | null;
}) {
  const unavailableSessionLabels = traceState?.sessions
    .filter(
      (session) =>
        session.state === BranchTraceSessionHydrationState.Unavailable
    )
    .map(
      (session) =>
        session.identity.name ??
        session.identity.slug ??
        session.identity.navigableRef
    );
  const hasUnavailableSessionIdentities = Boolean(
    unavailableSessionLabels && unavailableSessionLabels.length > 0
  );
  if (
    !(
      hasUnavailableSessionIdentities ||
      hasUnavailableAggregateEvidence(traceState)
    )
  ) {
    return null;
  }
  const copy = traceHydrationNoticeCopy(
    hasTraceItems,
    unavailableSessionLabels ?? [],
    showBranchContext
  );
  return (
    <Alert className="mb-4" variant="warning">
      <AlertTitle>{copy.title}</AlertTitle>
      <AlertDescription>
        <span>{copy.description}</span>
        {onRetryPage ? (
          <Button
            disabled={isRetryingPage}
            onClick={onRetryPage}
            size="sm"
            variant="outline"
          >
            Retry
          </Button>
        ) : null}
      </AlertDescription>
    </Alert>
  );
}

export function traceHydrationNoticeCopy(
  hasTraceItems: boolean,
  unavailableSessionLabels: readonly string[],
  showBranchContext: boolean
): { description: string; title: string } {
  const unavailableSessionList = unavailableSessionLabels.join(", ");
  if (!(hasTraceItems || showBranchContext)) {
    return {
      title: "Session trace unavailable",
      description: unavailableSessionList,
    };
  }
  if (!hasTraceItems) {
    return {
      description:
        unavailableSessionLabels.length > 0
          ? `Linked Sessions remain part of this Branch. Trace activity could not be loaded for: ${unavailableSessionList}.`
          : "Linked Sessions remain part of this Branch, but their trace activity could not be loaded.",
      title: "Session trace unavailable",
    };
  }
  if (unavailableSessionLabels.length > 0) {
    return {
      description: `Loaded trace turns remain visible. Unavailable: ${unavailableSessionList}.`,
      title: "Some Session traces are unavailable",
    };
  }
  return {
    description:
      "Loaded trace turns remain visible. Additional Session trace activity could not be loaded.",
    title: "Some Session trace activity is unavailable",
  };
}

function hasUnavailableAggregateEvidence(
  traceState?: BranchTraceState | null
): boolean {
  if (!traceState) {
    return true;
  }
  const aggregateCompleteness = traceState?.aggregateCompleteness;
  if (!aggregateCompleteness) {
    return false;
  }
  if (
    aggregateCompleteness.state === BranchTraceCompletenessState.Unavailable
  ) {
    return true;
  }
  if (aggregateCompleteness.state !== BranchTraceCompletenessState.Incomplete) {
    return false;
  }
  if (aggregateCompleteness.reason !== undefined) {
    return true;
  }
  return !(
    aggregateCompleteness.eventsTruncated === true ||
    unreadableTraceItemCount(traceState) > 0
  );
}

export function withCompleteSessionTotals(
  items: readonly MergedTraceItem[],
  traceState?: BranchTraceState | null,
  sessionTotals?: readonly TraceSessionTotal[]
): MergedTraceItem[] {
  if (
    traceState?.aggregateCompleteness.state !==
    BranchTraceCompletenessState.Complete
  ) {
    return [...items];
  }
  const totalBySession = new Map(
    sessionTotals?.map((total) => [total.sessionId, total])
  );
  return items.map((item) => {
    if (item.type !== "end") {
      return item;
    }
    const total = totalBySession.get(item.sessionId);
    if (!total) {
      return item;
    }
    return {
      ...item,
      text: `${item.text} · Session total ${formatCostPrecise(total.totalCostUsd)}`,
    };
  });
}

function hasUnavailableSessions(traceState?: BranchTraceState | null): boolean {
  return Boolean(
    traceState?.sessions.some(
      (session) =>
        session.state === BranchTraceSessionHydrationState.Unavailable
    )
  );
}

export function isCompleteEmptyTrace(
  traceItems: readonly MergedTraceItem[],
  traceState?: BranchTraceState | null
): boolean {
  return (
    traceItems.length === 0 &&
    traceState?.aggregateCompleteness.state ===
      BranchTraceCompletenessState.Complete &&
    !hasUnavailableSessions(traceState)
  );
}
