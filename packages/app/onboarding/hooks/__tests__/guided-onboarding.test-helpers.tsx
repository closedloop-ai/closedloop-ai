import type { GuidedOnboardingSnapshot } from "@repo/api/src/types/onboarding-guided";
import {
  OnboardingRestoreOutcome,
  serializeOnboardingState,
} from "@repo/api/src/types/onboarding-persistence";
import {
  AccountStatus,
  KnownFlag,
  OnboardingPhase,
  OrganizationMembership,
} from "@repo/api/src/types/onboarding-phase";
import { WorkspaceExperience } from "@repo/api/src/types/workspace-experience";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { ReactNode } from "react";
import { AuthAdapterProvider } from "../../../shared/auth/provider";
import { createStaticAuthAdapter } from "../../../shared/auth/static-auth-adapter";

export const ORG_A = "org-a";
export const USER_A = "user-a";
export const EXPERIENCE_VARIANT = WorkspaceExperience.V2;

export const STAMPED_RUN_VARIANT = `${WorkspaceExperience.V2}-cohort-a`;

export function tourSnapshot(
  overrides: Partial<GuidedOnboardingSnapshot> = {}
): GuidedOnboardingSnapshot {
  return {
    attemptId: "attempt-1",
    context: {
      accountProvider: null,
      accountStatus: AccountStatus.Established,
      desktopAppDownloaded: false,
      githubConnected: false,
      membership: OrganizationMembership.FirstUser,
      organizationHasSyncedSessionData: KnownFlag.Yes,
      teamInvited: false,
      tourCompleted: false,
    },
    experienceVariant: EXPERIENCE_VARIANT,
    restoreOutcome: OnboardingRestoreOutcome.Restored,
    revision: 7,
    state: serializeOnboardingState({
      accountProvider: null,
      history: [OnboardingPhase.DashboardAvailable],
      organizationEstablished: true,
      phase: OnboardingPhase.DashboardTour,
      resuming: false,
    }),
    ...overrides,
  };
}

export function legacyCompleteSnapshot(): GuidedOnboardingSnapshot {
  const settled = readySnapshot({ tourCompleted: false });
  return {
    ...settled,
    attemptId: null,
    revision: 0,
    state: serializeOnboardingState({
      accountProvider: null,
      history: [OnboardingPhase.DashboardAvailable],
      organizationEstablished: true,
      phase: OnboardingPhase.Ready,
      resuming: false,
    }),
  };
}

export function readySnapshot({
  tourCompleted,
}: {
  tourCompleted: boolean;
}): GuidedOnboardingSnapshot {
  const parked = tourSnapshot();
  return {
    ...parked,
    context: { ...parked.context, tourCompleted },
    state: serializeOnboardingState({
      accountProvider: null,
      history: [
        OnboardingPhase.DashboardAvailable,
        OnboardingPhase.DashboardTour,
      ],
      organizationEstablished: true,
      phase: OnboardingPhase.Ready,
      resuming: false,
    }),
  };
}

export function dashboardAvailableSnapshot(): GuidedOnboardingSnapshot {
  const parked = tourSnapshot();
  return {
    ...parked,
    state: serializeOnboardingState({
      accountProvider: null,
      history: [],
      organizationEstablished: true,
      phase: OnboardingPhase.DashboardAvailable,
      resuming: false,
    }),
  };
}

export function createGuidedQueryClient(): QueryClient {
  return new QueryClient({
    defaultOptions: {
      queries: { gcTime: Number.POSITIVE_INFINITY, retry: false },
      mutations: { retry: false },
    },
  });
}

export function createGuidedWrapper(
  queryClient: QueryClient,
  {
    isLoaded = true,
    orgId = ORG_A,
    userId = USER_A,
  }: { isLoaded?: boolean; orgId?: string | null; userId?: string | null } = {}
) {
  return ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={queryClient}>
      <AuthAdapterProvider
        adapter={createStaticAuthAdapter({ isLoaded, orgId, userId })}
      >
        {children}
      </AuthAdapterProvider>
    </QueryClientProvider>
  );
}
