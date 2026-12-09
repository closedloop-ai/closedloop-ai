import type {
  AccountProvider,
  PendingOnboardingStep,
} from "./onboarding-phase.ts";

export const OnboardingEvent = {
  Start: "start",
  ContinueFromDiscovery: "continue_from_discovery",
  SkipAccount: "skip_account",
  AccountEstablished: "account_established",
  OrganizationReady: "organization_ready",
  ContinueFromSyncPolicy: "continue_from_sync_policy",
  SendInvitations: "send_invitations",
  SkipInvitations: "skip_invitations",
  DownloadDesktopApp: "download_desktop_app",
  SkipDownload: "skip_download",
  ConnectGitHub: "connect_github",
  SkipGitHub: "skip_github",
  DashboardEntered: "dashboard_entered",
  FinishTour: "finish_tour",
  DeferTour: "defer_tour",
  ResumePendingStep: "resume_pending_step",
  Back: "back",
} as const;
export type OnboardingEvent =
  (typeof OnboardingEvent)[keyof typeof OnboardingEvent];

type BareOnboardingEvent = Exclude<
  OnboardingEvent,
  | typeof OnboardingEvent.AccountEstablished
  | typeof OnboardingEvent.ResumePendingStep
>;

type BareOnboardingEventInput = {
  [Event in BareOnboardingEvent]: { type: Event };
}[BareOnboardingEvent];

export type OnboardingEventInput =
  | {
      type: typeof OnboardingEvent.AccountEstablished;
      provider: AccountProvider;
    }
  | {
      type: typeof OnboardingEvent.ResumePendingStep;
      step: PendingOnboardingStep;
    }
  | BareOnboardingEventInput;

export const OnboardingRejection = {
  NotAllowedFromPhase: "not_allowed_from_phase",
  GuardBlocked: "guard_blocked",
  NoHistory: "no_history",
  StepNotPending: "step_not_pending",
} as const;
export type OnboardingRejection =
  (typeof OnboardingRejection)[keyof typeof OnboardingRejection];
