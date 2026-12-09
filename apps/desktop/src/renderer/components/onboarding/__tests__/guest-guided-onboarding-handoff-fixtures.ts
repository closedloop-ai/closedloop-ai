import type { GuidedOnboardingSnapshot } from "@repo/api/src/types/onboarding-guided";
import {
  OnboardingRestoreOutcome,
  serializeOnboardingState,
} from "@repo/api/src/types/onboarding-persistence";
import {
  AccountProvider,
  AccountStatus,
  createInitialOnboardingState,
  KnownFlag,
  OnboardingPhase,
  OrganizationMembership,
} from "@repo/api/src/types/onboarding-phase";
import { WorkspaceExperience } from "@repo/api/src/types/workspace-experience";
import { desktopGuestGuidedOnboardingStorageKey } from "../../dashboard/dashboard-storage-keys";

export const ORG_ID = "org_handoff";
export const USER_ID = "user_handoff";

export function seedGuestRecord(): void {
  localStorage.setItem(
    desktopGuestGuidedOnboardingStorageKey,
    JSON.stringify({
      revision: 2,
      state: {
        accountProvider: null,
        history: [OnboardingPhase.Welcome, OnboardingPhase.SessionDiscovery],
        organizationEstablished: false,
        phase: OnboardingPhase.Account,
        resuming: false,
        version: 1,
      },
    })
  );
}

export function seedResumedAccountRecord(): void {
  localStorage.setItem(
    desktopGuestGuidedOnboardingStorageKey,
    JSON.stringify({
      revision: 5,
      state: {
        accountProvider: null,
        history: [OnboardingPhase.DashboardAvailable],
        organizationEstablished: false,
        phase: OnboardingPhase.Account,
        resuming: true,
        version: 1,
      },
    })
  );
}

export function seedDashboardRecord(): void {
  localStorage.setItem(
    desktopGuestGuidedOnboardingStorageKey,
    JSON.stringify({
      revision: 4,
      state: {
        accountProvider: null,
        history: [],
        organizationEstablished: false,
        phase: OnboardingPhase.DashboardAvailable,
        resuming: false,
        version: 1,
      },
    })
  );
}

export function firstRunServerSnapshot(): GuidedOnboardingSnapshot {
  return {
    attemptId: null,
    context: {
      accountProvider: AccountProvider.GitHub,
      accountStatus: AccountStatus.Established,
      desktopAppDownloaded: true,
      githubConnected: false,
      membership: OrganizationMembership.FirstUser,
      organizationHasSyncedSessionData: KnownFlag.Unknown,
      teamInvited: false,
      tourCompleted: false,
    },
    experienceVariant: WorkspaceExperience.V2,
    restoreOutcome: OnboardingRestoreOutcome.Absent,
    revision: 0,
    state: serializeOnboardingState(createInitialOnboardingState()),
  };
}
