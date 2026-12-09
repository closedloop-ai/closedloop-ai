import {
  OnboardingEvent,
  type OnboardingEventInput,
} from "@repo/api/src/types/onboarding-events";
import { OnboardingPhase } from "@repo/api/src/types/onboarding-phase";
import { TourCloseReason } from "../components/dashboard-tour/dashboard-tour-types";

export const DashboardTourOutcome = {
  Completed: "completed",
  Unshown: "unshown",
} as const;
export type DashboardTourOutcome =
  (typeof DashboardTourOutcome)[keyof typeof DashboardTourOutcome];

const OUTCOME_BY_CLOSE_REASON: Record<TourCloseReason, DashboardTourOutcome> = {
  [TourCloseReason.Done]: DashboardTourOutcome.Completed,
  [TourCloseReason.Skip]: DashboardTourOutcome.Completed,
  [TourCloseReason.Empty]: DashboardTourOutcome.Unshown,
};

export function dashboardTourOutcome(
  reason: TourCloseReason
): DashboardTourOutcome {
  return OUTCOME_BY_CLOSE_REASON[reason];
}

const EXIT_EVENT_BY_OUTCOME: Record<
  DashboardTourOutcome,
  OnboardingEventInput
> = {
  [DashboardTourOutcome.Completed]: { type: OnboardingEvent.FinishTour },
  [DashboardTourOutcome.Unshown]: { type: OnboardingEvent.DeferTour },
};

export function dashboardTourExitEvent(
  outcome: DashboardTourOutcome
): OnboardingEventInput {
  return EXIT_EVENT_BY_OUTCOME[outcome];
}

export type DashboardTourRunRecord = {
  phase: OnboardingPhase | null;
  tourCompleted: boolean;
};

export type DashboardTourArmRecord = DashboardTourRunRecord & {
  runStored: boolean;
};

const TOUR_OWED_BY_PHASE: Record<OnboardingPhase, boolean> = {
  [OnboardingPhase.Welcome]: false,
  [OnboardingPhase.SessionDiscovery]: false,
  [OnboardingPhase.Account]: false,
  [OnboardingPhase.CreateOrganization]: false,
  [OnboardingPhase.ChooseOrganization]: false,
  [OnboardingPhase.SyncPolicy]: false,
  [OnboardingPhase.InviteTeam]: false,
  [OnboardingPhase.DownloadDesktop]: false,
  [OnboardingPhase.ConnectGitHub]: false,
  [OnboardingPhase.DashboardAvailable]: false,
  [OnboardingPhase.DashboardTour]: true,
  [OnboardingPhase.Ready]: true,
};

export function isDashboardTourRequestedByRun({
  phase,
  runStored,
  tourCompleted,
}: DashboardTourArmRecord): boolean {
  if (phase === null || tourCompleted || !runStored) {
    return false;
  }
  return TOUR_OWED_BY_PHASE[phase];
}

export const DashboardTourStanding = {
  Done: "done",
  Owed: "owed",
  Unread: "unread",
} as const;
export type DashboardTourStanding =
  (typeof DashboardTourStanding)[keyof typeof DashboardTourStanding];

export function dashboardTourStandingHere({
  localSeen,
  runRead,
  tourCompleted,
}: {
  localSeen: boolean;
  runRead: boolean;
  tourCompleted: boolean;
}): DashboardTourStanding {
  if (localSeen) {
    return DashboardTourStanding.Done;
  }
  if (!runRead) {
    return DashboardTourStanding.Unread;
  }
  return tourCompleted
    ? DashboardTourStanding.Done
    : DashboardTourStanding.Owed;
}

export function canRecordDashboardTourCompletion({
  phase,
  tourCompleted,
}: DashboardTourRunRecord): boolean {
  return phase !== null && !tourCompleted;
}

function canRecordDashboardTourDeferral({
  phase,
  tourCompleted,
}: DashboardTourRunRecord): boolean {
  return phase === OnboardingPhase.DashboardTour && !tourCompleted;
}

const EXIT_RECORDABILITY_BY_OUTCOME: Record<
  DashboardTourOutcome,
  (record: DashboardTourRunRecord) => boolean
> = {
  [DashboardTourOutcome.Completed]: canRecordDashboardTourCompletion,
  [DashboardTourOutcome.Unshown]: canRecordDashboardTourDeferral,
};

export function canRecordDashboardTourExit(
  outcome: DashboardTourOutcome,
  record: DashboardTourRunRecord
): boolean {
  return EXIT_RECORDABILITY_BY_OUTCOME[outcome](record);
}
