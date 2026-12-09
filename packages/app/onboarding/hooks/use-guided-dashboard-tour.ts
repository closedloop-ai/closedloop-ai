"use client";

import type { OnboardingHost } from "@repo/api/src/types/onboarding-phase";
import { WorkspaceExperience } from "@repo/api/src/types/workspace-experience";
import { useCallback } from "react";
import {
  canRecordDashboardTourExit,
  DashboardTourOutcome,
  type DashboardTourStanding,
  dashboardTourExitEvent,
  dashboardTourStandingHere,
  isDashboardTourRequestedByRun,
} from "../lib/dashboard-tour-completion";
import { isGuidedOnboardingEventRefused } from "../lib/guided-onboarding-event-support";
import {
  useGuidedOnboardingSnapshot,
  useGuidedOnboardingTransition,
} from "./use-guided-onboarding";

export type GuidedDashboardTour = {
  tourRequested: boolean;
  tourStanding: DashboardTourStanding;
  finishTour: () => void;
  deferTour: () => void;
};

export function useGuidedDashboardTour({
  analysisStarted,
  host,
  localSeen,
}: {
  analysisStarted: boolean;
  host: OnboardingHost;
  localSeen: boolean;
}): GuidedDashboardTour {
  const { data: snapshot, isLoading } = useGuidedOnboardingSnapshot(host);
  const { mutate } = useGuidedOnboardingTransition({
    analysisStarted,
    experienceVariant: WorkspaceExperience.V2,
    host,
  });

  const run = {
    phase: snapshot?.state.phase ?? null,
    runStored: snapshot?.attemptId != null,
    tourCompleted: snapshot?.context.tourCompleted ?? false,
  };
  const runUnread = isLoading;

  const end = useCallback(
    (outcome: DashboardTourOutcome) => {
      if (!snapshot) {
        return;
      }
      const recordable = canRecordDashboardTourExit(outcome, {
        phase: snapshot.state.phase,
        tourCompleted: snapshot.context.tourCompleted,
      });
      if (!recordable) {
        return;
      }
      const event = dashboardTourExitEvent(outcome);
      if (isGuidedOnboardingEventRefused(event.type)) {
        return;
      }
      mutate({ event, snapshot });
    },
    [mutate, snapshot]
  );

  const finishTour = useCallback(
    () => end(DashboardTourOutcome.Completed),
    [end]
  );
  const deferTour = useCallback(() => end(DashboardTourOutcome.Unshown), [end]);

  return {
    deferTour,
    finishTour,
    tourStanding: dashboardTourStandingHere({
      localSeen,
      runRead: !runUnread,
      tourCompleted: run.tourCompleted,
    }),
    tourRequested: isDashboardTourRequestedByRun(run),
  };
}
