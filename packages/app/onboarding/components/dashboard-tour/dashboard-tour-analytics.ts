"use client";

import {
  OnboardingAnalyticsEvent,
  OnboardingAnalyticsProperty,
  OnboardingCtaId,
  type OnboardingTourSource,
} from "@repo/api/src/types/onboarding-analytics";
import { OnboardingPhase } from "@repo/api/src/types/onboarding-phase";
import type { SurfaceAnalyticsProperties } from "@repo/api/src/types/surface-analytics";
import { useCallback, useEffect, useRef } from "react";
import { useSurfaceAnalytics } from "../../../shared/observability/surface-analytics-context";
import { useOnboardingCtaAnalytics } from "../../hooks/use-onboarding-analytics";
import { readOnboardingFlowSession } from "../../lib/onboarding-flow-session";
import { firstOrgUserValue } from "../../lib/onboarding-funnel-analytics";
import { TourCloseReason, type TourStep } from "./dashboard-tour-types";

export function useDashboardTourAnalytics({
  active,
  step,
  stepIndex,
  tourSource,
}: {
  active: boolean;
  step: TourStep | undefined;
  stepIndex: number;
  tourSource: OnboardingTourSource | undefined;
}): {
  captureTourEnd: (reason: TourCloseReason) => void;
  captureTourBack: () => void;
} {
  const { capture } = useSurfaceAnalytics();
  const { captureCtaClick } = useOnboardingCtaAnalytics();
  const runRef = useRef<TourAnalyticsRun | null>(null);
  const latestRef = useRef({ step, stepIndex, tourSource });
  latestRef.current = { step, stepIndex, tourSource };

  useEffect(() => {
    if (!(tourSource && active)) {
      runRef.current = null;
      return;
    }
    if (!step) {
      return;
    }
    if (runRef.current === null) {
      runRef.current = {
        prevIndex: null,
        tourSource,
        viewedIndexes: new Set(),
      };
      capture(OnboardingAnalyticsEvent.TourStarted, {
        ...tourContextProperties(),
        [OnboardingAnalyticsProperty.TourSource]: tourSource,
      });
    }
    const run = runRef.current;
    if (run.prevIndex === null || stepIndex > run.prevIndex) {
      run.viewedIndexes.add(stepIndex);
      capture(OnboardingAnalyticsEvent.TourStepViewed, {
        ...tourContextProperties(),
        [OnboardingAnalyticsProperty.TourSource]: run.tourSource,
        [OnboardingAnalyticsProperty.TourStepId]: step.sel,
        [OnboardingAnalyticsProperty.TourStepIndex]: stepIndex,
      });
    }
    run.prevIndex = stepIndex;
  }, [active, capture, step, stepIndex, tourSource]);

  const captureTourEnd = useCallback(
    (reason: TourCloseReason) => {
      const latest = latestRef.current;
      const run = runRef.current;
      if (!(latest.tourSource && run) || reason === TourCloseReason.Empty) {
        return;
      }
      if (reason === TourCloseReason.Done) {
        capture(OnboardingAnalyticsEvent.TourCompleted, {
          ...tourContextProperties(),
          [OnboardingAnalyticsProperty.TourSource]: run.tourSource,
          [OnboardingAnalyticsProperty.TourStepsViewedCount]:
            run.viewedIndexes.size,
        });
        return;
      }
      capture(OnboardingAnalyticsEvent.TourSkipped, {
        ...tourContextProperties(),
        [OnboardingAnalyticsProperty.TourSource]: run.tourSource,
        [OnboardingAnalyticsProperty.AtTourStepIndex]: latest.stepIndex,
        ...(latest.step
          ? { [OnboardingAnalyticsProperty.AtTourStepId]: latest.step.sel }
          : {}),
      });
    },
    [capture]
  );

  const captureTourBack = useCallback(() => {
    if (!latestRef.current.tourSource) {
      return;
    }
    captureCtaClick({
      ctaId: OnboardingCtaId.TourBack,
      step: OnboardingPhase.DashboardTour,
    });
  }, [captureCtaClick]);

  return { captureTourBack, captureTourEnd };
}

type TourAnalyticsRun = {
  prevIndex: number | null;
  tourSource: OnboardingTourSource;
  viewedIndexes: Set<number>;
};

function tourContextProperties(): SurfaceAnalyticsProperties {
  const session = readOnboardingFlowSession();
  if (session === null) {
    return {};
  }
  return {
    [OnboardingAnalyticsProperty.FlowId]: session.flowId,
    [OnboardingAnalyticsProperty.FirstOrgUser]: firstOrgUserValue(session),
  };
}
