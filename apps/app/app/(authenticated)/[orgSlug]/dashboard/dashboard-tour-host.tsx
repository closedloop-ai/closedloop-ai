"use client";

import { OnboardingTourSource } from "@repo/api/src/types/onboarding-analytics";
import { DashboardContentState } from "@repo/app/insights/components/overview/dashboard-content-state";
import { Tour } from "@repo/app/onboarding/components/dashboard-tour/dashboard-tour";
import {
  TourCloseReason,
  type TourStep,
} from "@repo/app/onboarding/components/dashboard-tour/dashboard-tour-types";
import {
  resolveDashboardTourSteps,
  resolveReducedDesktopDownloadDashboardTourSteps,
} from "@repo/app/onboarding/components/dashboard-tour/resolve-dashboard-tour-steps";
import {
  DashboardTourOutcome,
  dashboardTourOutcome,
} from "@repo/app/onboarding/lib/dashboard-tour-completion";
import { useModalDialogOpen } from "@repo/design-system/hooks/use-modal-dialog-open";
import { useCallback, useEffect, useState } from "react";

export function useDashboardTourRun({
  dashboardContentState,
  onDeferTour,
  onFinishTour,
  tourRequested,
}: {
  dashboardContentState: DashboardContentState;
  onDeferTour: () => void;
  onFinishTour: () => void;
  tourRequested: boolean;
}): DashboardTourRunHandle {
  const [run, setRun] = useState<DashboardTourRun>(DashboardTourRun.Waiting);
  const modalDialogOpen = useModalDialogOpen();

  const requested = tourRequested;

  const close = useCallback(
    (reason: TourCloseReason) => {
      setRun(DashboardTourRun.Closed);
      if (dashboardTourOutcome(reason) === DashboardTourOutcome.Completed) {
        onFinishTour();
        return;
      }
      onDeferTour();
    },
    [onDeferTour, onFinishTour]
  );

  useEffect(() => {
    if (!requested || run !== DashboardTourRun.Waiting) {
      return;
    }
    if (modalDialogOpen) {
      return;
    }
    const action = ARM_ACTION_BY_CONTENT_STATE[dashboardContentState];
    if (action === DashboardTourArmAction.Reduce) {
      if (resolveReducedDesktopDownloadDashboardTourSteps().length > 0) {
        setRun(DashboardTourRun.Open);
        return;
      }
      close(TourCloseReason.Empty);
      return;
    }
    if (action === DashboardTourArmAction.Defer) {
      close(TourCloseReason.Empty);
      return;
    }
    if (action === DashboardTourArmAction.Abandon) {
      setRun(DashboardTourRun.Closed);
      return;
    }
    if (action === DashboardTourArmAction.Wait) {
      return;
    }
    if (resolveDashboardTourSteps().length === 0) {
      return;
    }
    setRun(DashboardTourRun.Open);
  }, [close, dashboardContentState, modalDialogOpen, requested, run]);

  return {
    active: run === DashboardTourRun.Open,
    close,
    resolveSteps: tourStepsResolverFor(dashboardContentState),
    tourSource: tourSourceFor(dashboardContentState),
  };
}

export function DashboardTourHost({ run }: { run: DashboardTourRunHandle }) {
  return (
    <Tour
      active={run.active}
      onClose={run.close}
      resolveSteps={run.resolveSteps}
      tourSource={run.tourSource}
    />
  );
}

const DashboardTourArmAction = {
  Wait: "wait",
  Measure: "measure",
  Reduce: "reduce",
  Defer: "defer",
  Abandon: "abandon",
} as const;
type DashboardTourArmAction =
  (typeof DashboardTourArmAction)[keyof typeof DashboardTourArmAction];

const ARM_ACTION_BY_CONTENT_STATE: Record<
  DashboardContentState,
  DashboardTourArmAction
> = {
  [DashboardContentState.Degraded]: DashboardTourArmAction.Abandon,
  [DashboardContentState.Empty]: DashboardTourArmAction.Reduce,
  [DashboardContentState.Loading]: DashboardTourArmAction.Wait,
  [DashboardContentState.Quiet]: DashboardTourArmAction.Defer,
  [DashboardContentState.Ready]: DashboardTourArmAction.Measure,
};

const DashboardTourRun = {
  Waiting: "waiting",
  Open: "open",
  Closed: "closed",
} as const;
type DashboardTourRun =
  (typeof DashboardTourRun)[keyof typeof DashboardTourRun];

function tourStepsResolverFor(
  content: DashboardContentState
): () => readonly TourStep[] {
  return content === DashboardContentState.Empty
    ? resolveReducedDesktopDownloadDashboardTourSteps
    : resolveDashboardTourSteps;
}

export type DashboardTourRunHandle = {
  active: boolean;
  close: (reason: TourCloseReason) => void;
  resolveSteps: () => readonly TourStep[];
  tourSource: OnboardingTourSource;
};

function tourSourceFor(content: DashboardContentState): OnboardingTourSource {
  return content === DashboardContentState.Ready
    ? OnboardingTourSource.WebTeammateData
    : OnboardingTourSource.Onboarding;
}
