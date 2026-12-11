import type { ServerOnboardingContext } from "@repo/api/src/types/onboarding-guided";
import {
  AccountStatus,
  KnownFlag,
  type OnboardingContext,
  OnboardingHost,
  OrganizationMembership,
} from "@repo/api/src/types/onboarding-phase";

export function guestServerOnboardingContext(
  tourCompleted: boolean
): ServerOnboardingContext {
  return {
    accountProvider: null,
    accountStatus: AccountStatus.Skipped,
    desktopAppDownloaded: true,
    githubConnected: false,
    membership: OrganizationMembership.FirstUser,
    organizationHasSyncedSessionData: KnownFlag.Unknown,
    teamInvited: false,
    tourCompleted,
  };
}

export const GUEST_ONBOARDING_CONTEXT: OnboardingContext = {
  ...guestServerOnboardingContext(false),
  analysisStarted: true,
  host: OnboardingHost.Desktop,
  organizationActive: KnownFlag.Unknown,
  syncConsentRecorded: KnownFlag.Unknown,
};
