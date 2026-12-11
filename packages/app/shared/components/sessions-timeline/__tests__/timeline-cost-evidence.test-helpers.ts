import type { BranchTraceState } from "@repo/api/src/types/branch-trace";
import type { SessionTimelineDetail } from "@repo/api/src/types/document-sessions";
import { makeBranchDetail } from "@repo/app/branches/__tests__/branch-fixtures";
import { FeatureFlagAdapterProvider } from "@repo/app/shared/feature-flags/provider";
import { createStaticFeatureFlagAdapter } from "@repo/app/shared/feature-flags/static-feature-flag-adapter";
import { BRANCH_TIMELINE_COST_FALLBACK_MARKER_FEATURE_FLAG_KEY } from "@repo/app/shared/lib/feature-flags";
import { renderHook } from "@testing-library/react";
import { createElement, type ReactNode } from "react";
import {
  type TimelineCostEvidence,
  type TimelineCostEvidenceInput,
  type TimelineCostEvidenceResolution,
  useTimelineCostEvidence,
} from "../pr-activity-timeline-evidence";

export function renderTimelineCostEvidence<T extends SessionTimelineDetail>(
  detail: T,
  traceState: BranchTraceState | null,
  markerEnabled: boolean
): TimelineCostEvidenceResolution<T> {
  const adapter = createStaticFeatureFlagAdapter({
    enabledFlags: markerEnabled
      ? [BRANCH_TIMELINE_COST_FALLBACK_MARKER_FEATURE_FLAG_KEY]
      : [],
  });
  const { result } = renderHook(
    () => useTimelineCostEvidence(detail, traceState),
    {
      wrapper: ({ children }: { children: ReactNode }) =>
        createElement(FeatureFlagAdapterProvider, { adapter, children }),
    }
  );
  return result.current;
}

export function resolveCostEvidenceWithMarker(
  markerEnabled: boolean,
  input: TimelineCostEvidenceInput
): TimelineCostEvidence {
  return renderTimelineCostEvidence(
    makeBranchDetail({ estimatedCostUsd: 1 }),
    null,
    markerEnabled
  ).resolveCostEvidence({ ...input, showBranchContext: true });
}
