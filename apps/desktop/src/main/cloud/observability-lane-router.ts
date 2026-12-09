import { AuthOutcome, AuthReason } from "@closedloop-ai/telemetry-contract/app";
import {
  FirstOrgUserValue,
  isUuidV4,
  OnboardingAnalyticsEvent,
  OnboardingAnalyticsProperty,
} from "@repo/api/src/types/onboarding-analytics";
import { OnboardingPhase } from "@repo/api/src/types/onboarding-phase";
import { Surface } from "@repo/api/src/types/surface-analytics";
import { DesktopAuthStatus } from "../../shared/contracts.js";
import type { DesktopSignInAnalytics } from "../session/desktop-sign-in-analytics.js";
import { setTelemetryDeliverable } from "../telemetry/telemetry-delivery-readiness.js";
import type { SessionFetchOptions } from "../util/api-response-utils.js";
import type { SignedInUserIdentity } from "../util/user-identity.js";
import type { DesktopAuthFailureEventInput } from "./auth-failure-telemetry.js";
import {
  createDesktopAnalyticsHttpLane,
  type DesktopAnalyticsLaneEvent,
} from "./desktop-analytics-http-lane.js";
import { registerDesktopSignInAnalytics } from "./desktop-sign-in-analytics-client.js";
import {
  createDesktopTelemetryHttpClient,
  type DesktopTelemetryLaneEvent,
} from "./desktop-telemetry-http-client.js";
import { isOfflineDeliverableAnalyticsEvent } from "./offline-deliverable-analytics-events.js";
import {
  createOnboardingAnalyticsQueue,
  isQueuedOnboardingEvent,
} from "./onboarding-analytics-queue.js";

export type ObservabilityLaneRouterOptions = SessionFetchOptions & {
  getIdentity: () => SignedInUserIdentity | null;
  getAppVersion: () => string;
  getPluginVersion: () => string;
  onUnauthorized: () => void;
  reportAuthFailure?: (input: DesktopAuthFailureEventInput) => void;
  isHttpReady: () => boolean;
  getComputeTargetId: () => string | null;
  getAuthStatus: () => DesktopAuthStatus;
  getNodeUuid: () => string;
  isSinglePlayerInstall: () => boolean;
  isPreAuthSendEnabled: () => boolean;
  getRetainedComputeTargetId: () => string | null;
};

export type ObservabilityLaneRouter = {
  beginSignInAnalytics(): DesktopSignInAnalytics | null;
  sendAnalytics(event: DesktopAnalyticsLaneEvent): void;
  flushAnalytics(options: { timeoutMs: number }): Promise<void>;
  sendTelemetry(event: DesktopTelemetryLaneEvent): void;
  canSendTelemetry(): boolean;
  flushTelemetry(options: { timeoutMs: number }): Promise<void>;
  resetForSession(): void;
  refreshAnalyticsReadiness(): void;
  dispose(): void;
};

export function createObservabilityLaneRouter(
  options: ObservabilityLaneRouterOptions
): ObservabilityLaneRouter {
  const laneFetch: SessionFetchOptions & {
    getPluginVersion: () => string;
    onUnauthorized: () => void;
  } = {
    fetch: options.fetch,
    getAccessToken: options.getAccessToken,
    getApiOrigin: options.getApiOrigin,
    getPluginVersion: options.getPluginVersion,
    onUnauthorized: () => {
      options.reportAuthFailure?.({
        outcome: AuthOutcome.TokenRejected,
        reason: AuthReason.AccessTokenRejected,
      });
      options.onUnauthorized();
    },
  };
  const analyticsLane = createDesktopAnalyticsHttpLane(laneFetch);
  const telemetryClient = createDesktopTelemetryHttpClient(laneFetch);

  const readyTargetId = (): string | null => {
    const computeTargetId = options.getComputeTargetId();
    return options.isHttpReady() && computeTargetId ? computeTargetId : null;
  };

  const retainedReadyTargetId = (): string | null => {
    const computeTargetId = options.getRetainedComputeTargetId();
    return options.isHttpReady() && computeTargetId ? computeTargetId : null;
  };

  const analyticsTargetId = (
    event: DesktopAnalyticsLaneEvent
  ): string | null =>
    isOfflineDeliverableAnalyticsEvent(event.event)
      ? retainedReadyTargetId()
      : readyTargetId();

  setTelemetryDeliverable(() => readyTargetId() !== null);

  let attemptFlowId: string | null = null;
  let accountSkipped = false;
  let attemptStepIndex: number | null = null;
  let pendingAliasDistinctId: string | null = null;

  const isAuthenticated = (): boolean =>
    options.getAuthStatus() === DesktopAuthStatus.Authenticated;

  const updateAttemptStepIndex = (event: DesktopAnalyticsLaneEvent): void => {
    const step = event.properties?.[OnboardingAnalyticsProperty.Step];
    if (step === OnboardingPhase.Account) {
      const stepIndex =
        event.properties?.[OnboardingAnalyticsProperty.StepIndex];
      if (stepIndex !== undefined) {
        attemptStepIndex = typeof stepIndex === "number" ? stepIndex : null;
      }
    } else if (step !== undefined) {
      attemptStepIndex = null;
    }
  };

  const updateAttemptState = (event: DesktopAnalyticsLaneEvent): void => {
    updateAttemptStepIndex(event);
    if (event.event === OnboardingAnalyticsEvent.FlowStarted) {
      accountSkipped = false;
      attemptStepIndex = null;
      attemptFlowId = isAuthenticated() ? null : eventFlowId(event);
      return;
    }
    if (
      event.event === OnboardingAnalyticsEvent.StepSkipped &&
      event.properties?.[OnboardingAnalyticsProperty.Step] ===
        OnboardingPhase.Account
    ) {
      accountSkipped = true;
      attemptFlowId = null;
      return;
    }
    if (!(isAuthenticated() || accountSkipped)) {
      const flowId = eventFlowId(event);
      if (flowId) {
        attemptFlowId = flowId;
      }
    }
  };

  const resolvePreAuthDistinctId = (
    event: DesktopAnalyticsLaneEvent
  ): string | null => {
    const flowId = eventFlowId(event);
    if (!accountSkipped && flowId) {
      return flowId;
    }
    if (accountSkipped || options.isSinglePlayerInstall()) {
      return options.getNodeUuid();
    }
    return null;
  };

  const sendAuthenticated = (
    event: DesktopAnalyticsLaneEvent,
    targetId?: string,
    canStillSend?: () => boolean
  ): void => {
    const computeTargetId = targetId ?? analyticsTargetId(event);
    if (!computeTargetId) {
      return;
    }
    const aliasDistinctId = pendingAliasDistinctId;
    if (!aliasDistinctId) {
      analyticsLane.send(event, computeTargetId, { canStillSend });
      return;
    }
    analyticsLane.send(event, computeTargetId, {
      aliasDistinctId,
      canStillSend,
      onAliasDelivered: () => {
        if (pendingAliasDistinctId === aliasDistinctId) {
          pendingAliasDistinctId = null;
        }
      },
    });
  };

  const onboardingQueue = createOnboardingAnalyticsQueue({
    getIdentity: options.getIdentity,
    getAuthStatus: options.getAuthStatus,
    getApiOrigin: options.getApiOrigin,
    getAppVersion: options.getAppVersion,
    getReadyTarget: readyTargetId,
    send: sendAuthenticated,
  });

  return {
    refreshAnalyticsReadiness: onboardingQueue.refresh,
    dispose: onboardingQueue.dispose,
    beginSignInAnalytics() {
      const flowId = attemptFlowId;
      const stepIndex = attemptStepIndex;
      if (
        !flowId ||
        stepIndex === null ||
        accountSkipped ||
        isAuthenticated()
      ) {
        return null;
      }
      const properties = {
        [OnboardingAnalyticsProperty.Surface]: Surface.Desktop,
        [OnboardingAnalyticsProperty.FlowId]: flowId,
        [OnboardingAnalyticsProperty.DeviceId]: options.getNodeUuid(),
        [OnboardingAnalyticsProperty.Step]: OnboardingPhase.Account,
        [OnboardingAnalyticsProperty.StepIndex]: stepIndex,
        [OnboardingAnalyticsProperty.FirstOrgUser]: FirstOrgUserValue.Unknown,
      };
      return {
        register(codeChallenge) {
          if (options.isPreAuthSendEnabled()) {
            registerDesktopSignInAnalytics(options, {
              codeChallenge,
              flowId,
            }).catch(() => undefined);
          }
        },
        failed(accountMode, reason) {
          if (options.isPreAuthSendEnabled()) {
            analyticsLane.sendPreAuth(
              {
                event: OnboardingAnalyticsEvent.StepFailed,
                occurredAt: new Date().toISOString(),
                properties: {
                  ...properties,
                  [OnboardingAnalyticsProperty.AccountMode]: [...accountMode],
                  [OnboardingAnalyticsProperty.FailureReason]: reason,
                },
              },
              flowId
            );
          }
        },
      };
    },
    sendAnalytics(event) {
      updateAttemptState(event);
      if (isAuthenticated()) {
        if (attemptFlowId) {
          pendingAliasDistinctId = attemptFlowId;
          attemptFlowId = null;
        }
        if (isQueuedOnboardingEvent(event)) {
          onboardingQueue.accept(event);
        } else {
          sendAuthenticated(event);
        }
        return;
      }
      if (!options.isPreAuthSendEnabled()) {
        return;
      }
      const distinctId = resolvePreAuthDistinctId(event);
      if (distinctId) {
        analyticsLane.sendPreAuth(event, distinctId);
      }
    },
    flushAnalytics(flushOptions) {
      onboardingQueue.refresh();
      return analyticsLane.flush(flushOptions);
    },
    canSendTelemetry() {
      return readyTargetId() !== null;
    },
    sendTelemetry(event) {
      const computeTargetId = readyTargetId();
      if (computeTargetId) {
        telemetryClient.send(event, computeTargetId).catch(() => undefined);
      }
    },
    flushTelemetry(flushOptions) {
      return telemetryClient.flush(flushOptions);
    },
    resetForSession() {
      analyticsLane.resetForSession();
      const status = options.getAuthStatus();
      if (
        status === DesktopAuthStatus.SignedOut ||
        status === DesktopAuthStatus.RefreshFailed
      ) {
        attemptFlowId = null;
        attemptStepIndex = null;
        pendingAliasDistinctId = null;
        accountSkipped = false;
      }
      onboardingQueue.refresh();
    },
  };
}

function eventFlowId(event: DesktopAnalyticsLaneEvent): string | null {
  const flowId = event.properties?.[OnboardingAnalyticsProperty.FlowId];
  return isUuidV4(flowId) ? flowId : null;
}
