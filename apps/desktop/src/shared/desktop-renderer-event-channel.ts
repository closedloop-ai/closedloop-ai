export const DesktopRendererEventChannel = {
  NavigateTab: "desktop:navigate-tab",
  UpdateAvailable: "desktop:update-available",
  UpdateStatus: "desktop:update-status",
  OnboardingStateChanged: "desktop:onboarding-state-changed",
  ShowOnboardingPopup: "desktop:show-onboarding-popup",
  DbChanged: "desktop:db:changed",
  DbReady: "desktop:db:ready",
  AuthStateChanged: "desktop:auth-state-changed",
  SyncConsentChanged: "desktop:sync-consent-changed",
  FlagsChanged: "desktop:flags-changed",
  Realtime: "desktop:realtime:event",
} as const;

export type DesktopRendererEventChannel =
  (typeof DesktopRendererEventChannel)[keyof typeof DesktopRendererEventChannel];
