"use client";

import {
  FirstOrgUserValue,
  OnboardingAnalyticsEvent,
  OnboardingAnalyticsProperty,
  type OnboardingCtaId,
} from "@repo/api/src/types/onboarding-analytics";
import {
  OnboardingEvent,
  type OnboardingEventInput,
} from "@repo/api/src/types/onboarding-events";
import {
  type OnboardingContext,
  type OnboardingHost,
  type OnboardingMachineState,
  OnboardingPhase,
  OrganizationMembership,
} from "@repo/api/src/types/onboarding-phase";
import { useCallback, useRef } from "react";
import { useSurfaceAnalytics } from "../../shared/observability/surface-analytics-context";
import {
  endOnboardingFlowSession,
  ensureOnboardingFlowSession,
  readOnboardingFlowSession,
  recordOnboardingFirstOrgUser,
  recordOnboardingStepSkipped,
  startOnboardingFlowSession,
} from "../lib/onboarding-flow-session";
import {
  deriveOnboardingTransitionEmissions,
  firstOrgUserValue,
  isOnboardingSkipEvent,
  type OnboardingTransitionAnalyticsOutcome,
  onboardingContextProperties,
  onboardingEntryPointForHost,
} from "../lib/onboarding-funnel-analytics";

export function useOnboardingFunnelAnalytics(host: OnboardingHost): {
  captureTransition: (input: {
    context: OnboardingContext;
    event: OnboardingEventInput;
    nextState: OnboardingMachineState;
    outcome?: OnboardingTransitionAnalyticsOutcome;
    priorState: OnboardingMachineState;
  }) => void;
  captureFlowView: (state: OnboardingMachineState) => void;
} {
  const { capture, setPersonProperties } = useSurfaceAnalytics();
  const flowViewCapturedRef = useRef(false);

  const captureTransition = useCallback(
    (input: {
      context: OnboardingContext;
      event: OnboardingEventInput;
      nextState: OnboardingMachineState;
      outcome?: OnboardingTransitionAnalyticsOutcome;
      priorState: OnboardingMachineState;
    }) => {
      ensureOnboardingFlowSession();
      if (isOnboardingSkipEvent(input.event)) {
        recordOnboardingStepSkipped(input.priorState.phase);
      }
      if (input.event.type === OnboardingEvent.OrganizationReady) {
        const firstOrgUser =
          input.context.membership === OrganizationMembership.FirstUser
            ? FirstOrgUserValue.True
            : FirstOrgUserValue.False;
        recordOnboardingFirstOrgUser(firstOrgUser);
        setPersonProperties({
          [OnboardingAnalyticsProperty.FirstOrgUser]: firstOrgUser,
        });
      }
      const session = ensureOnboardingFlowSession();
      for (const emission of deriveOnboardingTransitionEmissions({
        ...input,
        host,
        session,
      })) {
        capture(emission.event, emission.properties);
      }
      if (input.nextState.phase === OnboardingPhase.Ready) {
        endOnboardingFlowSession();
      }
    },
    [capture, host, setPersonProperties]
  );

  const captureFlowView = useCallback(
    (state: OnboardingMachineState) => {
      if (
        flowViewCapturedRef.current ||
        state.phase !== OnboardingPhase.Welcome ||
        state.history.length > 0 ||
        readOnboardingFlowSession()?.startedAtMs != null
      ) {
        return;
      }
      flowViewCapturedRef.current = true;
      const session = startOnboardingFlowSession(Date.now());
      capture(OnboardingAnalyticsEvent.FlowStarted, {
        ...onboardingContextProperties({
          host,
          phase: OnboardingPhase.Welcome,
          session,
        }),
        [OnboardingAnalyticsProperty.EntryPoint]:
          onboardingEntryPointForHost(host),
      });
      capture(OnboardingAnalyticsEvent.StepViewed, {
        ...onboardingContextProperties({
          host,
          phase: OnboardingPhase.Welcome,
          session,
        }),
        [OnboardingAnalyticsProperty.Step]: OnboardingPhase.Welcome,
      });
    },
    [capture, host]
  );

  return { captureFlowView, captureTransition };
}

export function useOnboardingCtaAnalytics(): {
  captureCtaClick: (input: {
    ctaId: OnboardingCtaId;
    step: OnboardingPhase;
  }) => void;
} {
  const { capture } = useSurfaceAnalytics();
  const captureCtaClick = useCallback(
    (input: { ctaId: OnboardingCtaId; step: OnboardingPhase }) => {
      const session = readOnboardingFlowSession();
      capture(OnboardingAnalyticsEvent.CtaClicked, {
        ...(session === null
          ? {}
          : {
              [OnboardingAnalyticsProperty.FlowId]: session.flowId,
              [OnboardingAnalyticsProperty.FirstOrgUser]:
                firstOrgUserValue(session),
            }),
        [OnboardingAnalyticsProperty.Step]: input.step,
        [OnboardingAnalyticsProperty.CtaId]: input.ctaId,
      });
    },
    [capture]
  );
  return { captureCtaClick };
}
