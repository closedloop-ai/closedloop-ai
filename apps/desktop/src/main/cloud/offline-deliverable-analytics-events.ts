import { DesktopAnalyticsEventName } from "@repo/api/src/types/desktop-analytics";

const OFFLINE_DELIVERABLE_ANALYTICS_EVENT: Record<
  DesktopAnalyticsEventName,
  boolean
> = {
  [DesktopAnalyticsEventName.AgentSessionSyncBatchFailed]: false,
  [DesktopAnalyticsEventName.CommandInitiated]: false,
  [DesktopAnalyticsEventName.CommandStarted]: false,
  [DesktopAnalyticsEventName.CommandCompleted]: false,
  [DesktopAnalyticsEventName.CommandFailed]: false,
  [DesktopAnalyticsEventName.ApprovalRequested]: false,
  [DesktopAnalyticsEventName.ApprovalResolved]: false,
  [DesktopAnalyticsEventName.DesktopConnectionEstablished]: false,
  [DesktopAnalyticsEventName.DesktopReconnectionResumed]: false,
  [DesktopAnalyticsEventName.DesktopConnectionDegraded]: true,
  [DesktopAnalyticsEventName.DesktopConnectionLost]: true,
  [DesktopAnalyticsEventName.DesktopPopUnavailable]: false,
  [DesktopAnalyticsEventName.PluginUpdateAttempted]: false,
  [DesktopAnalyticsEventName.PluginUpdateSucceeded]: false,
  [DesktopAnalyticsEventName.PluginUpdateFailed]: false,
  [DesktopAnalyticsEventName.SandboxBlockedOperation]: false,
  [DesktopAnalyticsEventName.HealthcheckFailureDetected]: false,
  [DesktopAnalyticsEventName.HealthcheckFailurePersistent]: false,
  [DesktopAnalyticsEventName.HealthcheckRecovered]: false,
  [DesktopAnalyticsEventName.SharedComponentRendered]: false,
  [DesktopAnalyticsEventName.GridviewRolloutDecision]: true,
  [DesktopAnalyticsEventName.FlowStarted]: false,
  [DesktopAnalyticsEventName.StepViewed]: false,
  [DesktopAnalyticsEventName.StepCompleted]: false,
  [DesktopAnalyticsEventName.StepFailed]: false,
  [DesktopAnalyticsEventName.StepSkipped]: false,
  [DesktopAnalyticsEventName.StepBack]: false,
  [DesktopAnalyticsEventName.CtaClicked]: false,
  [DesktopAnalyticsEventName.FlowCompleted]: false,
  [DesktopAnalyticsEventName.TourStarted]: false,
  [DesktopAnalyticsEventName.TourStepViewed]: false,
  [DesktopAnalyticsEventName.TourCompleted]: false,
  [DesktopAnalyticsEventName.TourSkipped]: false,
  [DesktopAnalyticsEventName.ChecklistItemCompleted]: false,
  [DesktopAnalyticsEventName.ChecklistCompleted]: false,
  [DesktopAnalyticsEventName.PageViewed]: false,
  [DesktopAnalyticsEventName.ButtonClicked]: false,
};

export function isOfflineDeliverableAnalyticsEvent(
  event: DesktopAnalyticsEventName
): boolean {
  return OFFLINE_DELIVERABLE_ANALYTICS_EVENT[event] === true;
}
