import type { DesktopSettings } from "../../shared/contracts.js";

export type ManagedOnboardingStatus =
  | "idle"
  | "awaiting-origin-confirmation"
  | "provisioning"
  | "sandbox-required"
  | "failed";

export type ManagedOnboardingState = {
  status: ManagedOnboardingStatus;
  webAppOrigin?: string;
  message?: string;
  recoveryActions?: Array<
    "retry_automated_onboarding" | "use_manual_setup" | "choose_sandbox"
  >;
};

export type DesktopOnboardingState = {
  completed: boolean;
  settings: DesktopSettings;
  hasStoredApiKey: boolean;
  managedProvisioning: ManagedOnboardingState;
};
