import {
  HOST_CAPABILITY,
  type SurfaceCapabilityKinds,
} from "@repo/app/shared/lib/surface-capability-kind";
import type { ComponentProps } from "react";
import type { SessionsListV2Host } from "./sessions-list-v2-host";

export const SESSIONS_LIST_V2_HOST_CAPABILITY_KINDS = {
  columnOrder: HOST_CAPABILITY,
  columnWidths: HOST_CAPABILITY,
  errorRecoveryAction: HOST_CAPABILITY,
  exportItem: HOST_CAPABILITY,
  getIssueHref: HOST_CAPABILITY,
  hasConnectedAgent: HOST_CAPABILITY,
  hasSessionsOutsideWindow: HOST_CAPABILITY,
  hiddenSummaryCards: HOST_CAPABILITY,
  isPlaceholderPage: HOST_CAPABILITY,
  onColumnOrderChange: HOST_CAPABILITY,
  onColumnWidthChange: HOST_CAPABILITY,
  onGroupedViewChange: HOST_CAPABILITY,
  onResetView: HOST_CAPABILITY,
  onRetry: HOST_CAPABILITY,
  onTimezoneModeChange: HOST_CAPABILITY,
  onToggleSummaryCard: HOST_CAPABILITY,
  onboardingAction: HOST_CAPABILITY,
  pagedSource: HOST_CAPABILITY,
  projectFacetEnabled: HOST_CAPABILITY,
  summaryCards: HOST_CAPABILITY,
  tableScrollRef: HOST_CAPABILITY,
  timezoneMode: HOST_CAPABILITY,
  viewMemory: HOST_CAPABILITY,
} as const satisfies SurfaceCapabilityKinds<
  ComponentProps<typeof SessionsListV2Host>
>;
