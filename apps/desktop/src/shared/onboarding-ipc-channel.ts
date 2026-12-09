import { ONBOARDING_LOCAL_STATE_CHANNEL } from "./onboarding-local-state-contract.js";
import { SESSION_ANALYSIS_AGREEMENT_IPC_CHANNEL } from "./session-analysis-agreement-channel.js";

export const OnboardingIpcChannel = {
  GetOnboardingState: "desktop:get-onboarding-state",
  MarkDashboardWelcomeSeen: "desktop:mark-dashboard-welcome-seen",
  CompleteOnboarding: "desktop:complete-onboarding",
  StartDeviceOnboarding: "desktop:start-device-onboarding",
  DismissOnboardingPopup: "desktop:dismiss-onboarding-popup",
  OnboardingPopupCta: "desktop:onboarding-popup-cta",
  SetSyncObservabilityTier: "desktop:set-sync-observability-tier",
  GetDataSyncLevel: "desktop:get-data-sync-level",
  SetDataSyncLevel: "desktop:set-data-sync-level",
  GetSyncConsentRecord: "desktop:get-sync-consent-record",
  RecordSyncConsent: "desktop:record-sync-consent",
  RecordSessionAnalysisAgreement: SESSION_ANALYSIS_AGREEMENT_IPC_CHANNEL,
  GetOnboardingLocalState: ONBOARDING_LOCAL_STATE_CHANNEL,
} as const;

export type OnboardingIpcChannel =
  (typeof OnboardingIpcChannel)[keyof typeof OnboardingIpcChannel];
