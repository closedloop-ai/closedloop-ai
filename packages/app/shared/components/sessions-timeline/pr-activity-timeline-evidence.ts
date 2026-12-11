import {
  BranchTraceCompletenessState,
  BranchTraceSessionHydrationState,
  type BranchTraceState,
} from "@repo/api/src/types/branch-trace";
import type { SessionTimelineDetail } from "@repo/api/src/types/document-sessions";
import { useFeatureFlagEnabledOptional } from "@repo/app/shared/feature-flags/use-feature-flag-enabled";
import { BRANCH_TIMELINE_COST_FALLBACK_MARKER_FEATURE_FLAG_KEY } from "@repo/app/shared/lib/feature-flags";
import { useMemo } from "react";
import {
  MAX_TIMELINE_DAYS,
  type TimelineSessionIdentity,
} from "../../lib/sessions-timeline/timeline-model";
import {
  resolveKnownTimelineSessionCostSubtotal,
  resolveTimelineSessionCostSubtotal,
} from "../../lib/sessions-timeline/timeline-session-cost";

export const TIMELINE_UNAVAILABLE_VALUE = "Unavailable";

export function detailForLoadedTimelineSessions<
  T extends SessionTimelineDetail,
>(detail: T, traceState?: BranchTraceState | null): T {
  return projectLoadedTimelineSessions(
    detail,
    traceState,
    resolveTimelineSessionCostSubtotal
  );
}

function detailForKnownCostLoadedTimelineSessions<
  T extends SessionTimelineDetail,
>(detail: T, traceState?: BranchTraceState | null): T {
  return projectLoadedTimelineSessions(
    detail,
    traceState,
    resolveKnownTimelineSessionCostSubtotal
  );
}

function projectLoadedTimelineSessions<T extends SessionTimelineDetail>(
  detail: T,
  traceState: BranchTraceState | null | undefined,
  resolveLoadedCost: typeof resolveKnownTimelineSessionCostSubtotal
): T {
  if (!traceState) {
    return detail;
  }
  const loaded = new Set(
    traceState.sessions.flatMap((session) =>
      session.state === BranchTraceSessionHydrationState.Loaded
        ? [session.identity.artifactId]
        : []
    )
  );
  const sourceSessionIds = new Set(
    detail.sessions.map((session) => session.sessionId)
  );
  const sessions = detail.sessions.filter((session) =>
    loaded.has(session.sessionId)
  );
  const loadedCost = resolveLoadedCost(detail, sessions, detail.sessions);
  const hasAuthoritativeBranchCost = detail.attributedCostUsd !== undefined;
  const allSourceSessionsLoaded = [...sourceSessionIds].every((sessionId) =>
    loaded.has(sessionId)
  );
  const shouldPreserveBranchCost =
    hasAuthoritativeBranchCost && allSourceSessionsLoaded;
  return {
    ...detail,
    estimatedCostUsd: shouldPreserveBranchCost
      ? detail.estimatedCostUsd
      : loadedCost,
    ...(detail.attributedCostUsd === undefined
      ? {}
      : {
          attributedCostUsd: shouldPreserveBranchCost
            ? detail.attributedCostUsd
            : resolveLoadedAttributedCost(detail.attributedCostUsd, loadedCost),
        }),
    sessions,
  };
}

export function formatTimelineEvidenceValue(
  value: string,
  traceEvidence: TimelineTraceEvidence,
  localEvidence?: { incomplete?: boolean; unavailable?: boolean }
): string {
  const claim = TRACE_EVIDENCE_CLAIM[traceEvidence];
  if (claim.unavailable || localEvidence?.unavailable) {
    return TIMELINE_UNAVAILABLE_VALUE;
  }
  return (claim.incomplete || localEvidence?.incomplete) && value !== "—"
    ? `${value}*`
    : value;
}

export function formatTimelineCompletenessDisclosure(
  nonBucketableSessions: readonly TimelineSessionIdentity[],
  truncatedSessions: readonly TimelineSessionIdentity[],
  fallbackReasons: TimelineFallbackReasons = {}
): string | null {
  const parts: string[] = [];
  if (nonBucketableSessions.length > 0) {
    const labels = nonBucketableSessions.map(timelineSessionLabel).join(", ");
    parts.push(`Timing is unavailable for ${labels}.`);
  }
  if (truncatedSessions.length > 0) {
    const labels = truncatedSessions.map(timelineSessionLabel).join(", ");
    parts.push(
      `The ${MAX_TIMELINE_DAYS}-day timeline limit omits later activity for ${labels}.`
    );
  }
  if (parts.length > 0) {
    parts.push(
      "Cost and duration include only rendered activity with timing data."
    );
  }
  if (fallbackReasons.incompleteTraceEvidence) {
    parts.push(INCOMPLETE_TRACE_EVIDENCE_DISCLOSURE);
  }
  if (fallbackReasons.unpricedBranch) {
    parts.push(UNPRICED_BRANCH_COST_DISCLOSURE);
  }
  if (parts.length === 0) {
    return null;
  }
  return `* ${parts.join(" ")}`;
}

export function resolveLoadedAttributedCost(
  attributedCostUsd: number | null,
  loadedCostUsd: number | null
): number | null {
  if (attributedCostUsd === null) {
    return null;
  }
  return attributedCostUsd === 0 ? 0 : loadedCostUsd;
}

const UNPRICED_BRANCH_COST_DISCLOSURE =
  "This branch has no attributed cost of its own, so the total shown is the spend charted above.";

const INCOMPLETE_TRACE_EVIDENCE_DISCLOSURE =
  "Some Session trace evidence could not be loaded, so these figures cover only the evidence that loaded.";

export type TimelineFallbackReasons = {
  unpricedBranch?: boolean;
  incompleteTraceEvidence?: boolean;
};

export type TimelineCostEvidence = {
  value: number | null;
  evidenceMissing: boolean;
  incomplete: boolean;
  unpricedBranchFallback: boolean;
  incompleteTraceEvidence: boolean;
};

export type TimelineCostEvidenceInput = {
  authoritativeCostUsd: number | null;
  sourceCostUnpriced: boolean;
  chartableCostUsd: number | null;
  timingIncomplete: boolean;
  traceEvidence: TimelineTraceEvidence;
};

export function resolveTimelineCostEvidence({
  authoritativeCostUsd,
  chartableCostUsd,
  timingIncomplete,
}: TimelineCostEvidenceInput): TimelineCostEvidence {
  const usesChartableFallback =
    timingIncomplete || authoritativeCostUsd === null;
  return {
    value: usesChartableFallback ? chartableCostUsd : authoritativeCostUsd,
    evidenceMissing: false,
    incomplete: timingIncomplete,
    unpricedBranchFallback: false,
    incompleteTraceEvidence: false,
  };
}

function resolveDisclosedTimelineCostEvidence({
  authoritativeCostUsd,
  sourceCostUnpriced,
  chartableCostUsd,
  timingIncomplete,
  traceEvidence,
}: TimelineCostEvidenceInput): TimelineCostEvidence {
  const unpriced = authoritativeCostUsd === null || sourceCostUnpriced;
  const usesChartableFallback = timingIncomplete || unpriced;
  const value = usesChartableFallback ? chartableCostUsd : authoritativeCostUsd;
  if (traceEvidence === TimelineTraceEvidence.Missing) {
    return {
      value,
      evidenceMissing: true,
      incomplete: false,
      unpricedBranchFallback: false,
      incompleteTraceEvidence: false,
    };
  }
  const unpricedBranchFallback = unpriced && chartableCostUsd !== null;
  const incompleteTraceEvidence =
    traceEvidence === TimelineTraceEvidence.Incomplete;
  return {
    value,
    evidenceMissing: false,
    incomplete:
      timingIncomplete || unpricedBranchFallback || incompleteTraceEvidence,
    unpricedBranchFallback,
    incompleteTraceEvidence,
  };
}

export const TimelineTraceEvidence = {
  Complete: BranchTraceCompletenessState.Complete,
  Incomplete: BranchTraceCompletenessState.Incomplete,
  Unavailable: BranchTraceCompletenessState.Unavailable,
  Missing: "missing",
} as const;
export type TimelineTraceEvidence =
  (typeof TimelineTraceEvidence)[keyof typeof TimelineTraceEvidence];

export const TRACE_EVIDENCE_CLAIM: Record<
  TimelineTraceEvidence,
  { incomplete: boolean; unavailable: boolean }
> = {
  [TimelineTraceEvidence.Complete]: { incomplete: false, unavailable: false },
  [TimelineTraceEvidence.Incomplete]: { incomplete: true, unavailable: false },
  [TimelineTraceEvidence.Unavailable]: { incomplete: false, unavailable: true },
  [TimelineTraceEvidence.Missing]: { incomplete: false, unavailable: false },
};

export function resolveTimelineTraceEvidence(
  traceState?: BranchTraceState | null
): TimelineTraceEvidence {
  if (!traceState) {
    return TimelineTraceEvidence.Missing;
  }
  return traceState.aggregateCompleteness.state;
}

export function timelineSessionLabel(session: TimelineSessionIdentity): string {
  for (const candidate of [
    session.slug,
    session.name,
    session.navigableRef,
    session.sessionId,
  ]) {
    const label = candidate?.trim();
    if (label) {
      return label;
    }
  }
  return session.sessionId;
}

export type TimelineCostEvidenceResolution<T extends SessionTimelineDetail> = {
  renderedDetail: T;
  resolveCostEvidence: (
    input: TimelineCostEvidenceInput & { showBranchContext: boolean }
  ) => TimelineCostEvidence;
};

export function useTimelineCostEvidence<T extends SessionTimelineDetail>(
  detail: T,
  traceState?: BranchTraceState | null
): TimelineCostEvidenceResolution<T> {
  const fallbackCostMarkerEnabled = useFeatureFlagEnabledOptional(
    BRANCH_TIMELINE_COST_FALLBACK_MARKER_FEATURE_FLAG_KEY
  );
  return useMemo(
    () =>
      fallbackCostMarkerEnabled
        ? disclosingTimelineCostEvidence(detail, traceState)
        : shippedTimelineCostEvidence(detail, traceState),
    [detail, fallbackCostMarkerEnabled, traceState]
  );
}

function shippedTimelineCostEvidence<T extends SessionTimelineDetail>(
  detail: T,
  traceState?: BranchTraceState | null
): TimelineCostEvidenceResolution<T> {
  const renderedDetail = detailForLoadedTimelineSessions(detail, traceState);
  return {
    renderedDetail,
    resolveCostEvidence: ({ showBranchContext, ...input }) =>
      resolveTimelineCostEvidence({
        ...input,
        chartableCostUsd:
          !showBranchContext && renderedDetail.estimatedCostUsd === null
            ? null
            : input.chartableCostUsd,
      }),
  };
}

function disclosingTimelineCostEvidence<T extends SessionTimelineDetail>(
  detail: T,
  traceState?: BranchTraceState | null
): TimelineCostEvidenceResolution<T> {
  const renderedDetail = detailForKnownCostLoadedTimelineSessions(
    detail,
    traceState
  );
  return {
    renderedDetail,
    resolveCostEvidence: (input) =>
      resolveDisclosedTimelineCostEvidence({
        ...input,
        chartableCostUsd:
          renderedDetail.estimatedCostUsd === null
            ? null
            : input.chartableCostUsd,
      }),
  };
}
