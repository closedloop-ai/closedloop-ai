import type { AgentSessionsKeysetWalk } from "@repo/app/agents/hooks/use-agent-sessions-keyset";
import {
  CLOUD_FRESH_SESSIONS_SOURCE_STATE,
  DesktopSessionsListCompleteness,
  DesktopSessionsListSource,
  type DesktopSessionsListSourceState,
  getDesktopSessionsListSourceState,
} from "./desktop-session-source-precedence";

export function resolveDesktopSessionsSourcePresentation({
  sourcePrecedenceActive,
  sourceState,
}: {
  sourcePrecedenceActive: boolean;
  sourceState: DesktopSessionsListSourceState | undefined;
}): {
  isPaginationTotalKnown: boolean;
  isPopulationComplete: boolean;
  useCloudCapabilityDefaults: boolean;
} {
  const state = sourcePrecedenceActive ? sourceState : undefined;
  return {
    isPaginationTotalKnown: state?.hasKnownTotal ?? true,
    isPopulationComplete:
      state === undefined ||
      state.completeness === DesktopSessionsListCompleteness.Complete,
    useCloudCapabilityDefaults:
      state?.source === DesktopSessionsListSource.Cloud,
  };
}

export function getDesktopSessionsWalkSourceState(
  walk: Pick<AgentSessionsKeysetWalk, "firstPage" | "groupRequest" | "hasData">
): DesktopSessionsListSourceState | undefined {
  if (walk.firstPage) {
    return getDesktopSessionsListSourceState(walk.firstPage);
  }
  return walk.groupRequest !== undefined && walk.hasData
    ? CLOUD_FRESH_SESSIONS_SOURCE_STATE
    : undefined;
}
