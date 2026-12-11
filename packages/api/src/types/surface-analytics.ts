import type { FeatureAssignmentDelivery } from "./feature-assignment-delivery.ts";
import type { OnboardingAnalyticsEvent } from "./onboarding-analytics.ts";

export const Surface = {
  Web: "web",
  Desktop: "desktop",
  Marketing: "marketing",
} as const;
export type Surface = (typeof Surface)[keyof typeof Surface];

export const SurfaceAnalyticsEvent = {
  SharedComponentRendered: "shared_component_rendered",
  GridviewRolloutDecision: "gridview_rollout_decision",
  ProjectArtifactBoardObserved: "project_artifact_board_observed",
  SessionsListObserved: "sessions_list_observed",
  BranchesSummaryObserved: "branches_summary_observed",
  OperatingModeSwitch: "operating_mode_switch",
  DesktopMlpFeatureUsed: "desktop_mlp_feature_used",
} as const;
export type SurfaceAnalyticsEvent =
  (typeof SurfaceAnalyticsEvent)[keyof typeof SurfaceAnalyticsEvent];

export type AnalyticsPropertyValue =
  | string
  | number
  | boolean
  | null
  | readonly string[];

export type SurfaceAnalyticsProperties = Record<
  string,
  AnalyticsPropertyValue | undefined
>;

export type SurfaceAnalyticsCaptureEvent =
  | SurfaceAnalyticsEvent
  | OnboardingAnalyticsEvent;

export type SurfaceAnalyticsCapture = (
  event: SurfaceAnalyticsCaptureEvent,
  properties: SurfaceAnalyticsProperties
) => void;

export type SurfaceAnalyticsPersonPropertySetter = (
  properties: Readonly<Record<string, string | number | boolean>>
) => void;

export const SharedAnalyticsComponent = {
  SessionsListSurfaceV2: "sessions_list_surface_v2",
  BranchesListSurfaceV2: "branches_list_surface_v2",
  AgentSessionDetailView: "agent_session_detail_view",
  BranchDetailPage: "branch_detail_page",
  ProjectArtifactBoard: "project_artifact_board",
} as const;
export type SharedAnalyticsComponent =
  (typeof SharedAnalyticsComponent)[keyof typeof SharedAnalyticsComponent];

export const GridviewRolloutDecisionOutcome = {
  Enabled: "enabled",
  Disabled: "disabled",
  Unresolved: "unresolved",
} as const;
export type GridviewRolloutDecisionOutcome =
  (typeof GridviewRolloutDecisionOutcome)[keyof typeof GridviewRolloutDecisionOutcome];

export const GridviewRolloutDecisionReason = {
  FlagEnabled: "flag_enabled",
  FlagDisabled: "flag_disabled",
  AssignmentUnresolved: "assignment_unresolved",
} as const;
export type GridviewRolloutDecisionReason =
  (typeof GridviewRolloutDecisionReason)[keyof typeof GridviewRolloutDecisionReason];

export type GridviewRolloutDecisionReasonValue =
  | FeatureAssignmentDelivery
  | GridviewRolloutDecisionReason;

export const ProjectArtifactBoardAnalyticsSignal = {
  HostParity: "host_parity",
  LoadFailure: "load_failure",
  MoveConflict: "move_conflict",
  Performance: "performance",
  Reach: "reach",
  Rollback: "rollback",
} as const;
export type ProjectArtifactBoardAnalyticsSignal =
  (typeof ProjectArtifactBoardAnalyticsSignal)[keyof typeof ProjectArtifactBoardAnalyticsSignal];

export const ProjectArtifactBoardAnalyticsFailureKind = {
  Contract: "contract",
  Network: "network",
  Server: "server",
  Unknown: "unknown",
} as const;
export type ProjectArtifactBoardAnalyticsFailureKind =
  (typeof ProjectArtifactBoardAnalyticsFailureKind)[keyof typeof ProjectArtifactBoardAnalyticsFailureKind];

export const ProjectArtifactBoardAnalyticsLoadSource = {
  BoardRead: "board_read",
  DestinationRead: "destination_read",
} as const;
export type ProjectArtifactBoardAnalyticsLoadSource =
  (typeof ProjectArtifactBoardAnalyticsLoadSource)[keyof typeof ProjectArtifactBoardAnalyticsLoadSource];

export const ProjectArtifactBoardAnalyticsOutcome = {
  Failed: "failed",
  Succeeded: "succeeded",
} as const;
export type ProjectArtifactBoardAnalyticsOutcome =
  (typeof ProjectArtifactBoardAnalyticsOutcome)[keyof typeof ProjectArtifactBoardAnalyticsOutcome];

export const ProjectArtifactBoardHostAvailability = {
  Paired: "paired",
  WebOnly: "web_only",
} as const;
export type ProjectArtifactBoardHostAvailability =
  (typeof ProjectArtifactBoardHostAvailability)[keyof typeof ProjectArtifactBoardHostAvailability];

export const SessionsListAnalyticsSignal = {
  Loaded: "loaded",
  LoadFailure: "load_failure",
} as const;
export type SessionsListAnalyticsSignal =
  (typeof SessionsListAnalyticsSignal)[keyof typeof SessionsListAnalyticsSignal];

export const BranchesSummaryAnalyticsSignal = {
  LoadFailure: "load_failure",
  RefreshFailure: "refresh_failure",
} as const;
export type BranchesSummaryAnalyticsSignal =
  (typeof BranchesSummaryAnalyticsSignal)[keyof typeof BranchesSummaryAnalyticsSignal];
