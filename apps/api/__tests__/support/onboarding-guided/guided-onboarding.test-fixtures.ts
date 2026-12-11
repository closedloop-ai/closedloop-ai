import { randomUUID } from "node:crypto";
import { OnboardingEvent } from "@repo/api/src/types/onboarding-events";
import type { GuidedOnboardingTransitionRequest } from "@repo/api/src/types/onboarding-guided";
import {
  ONBOARDING_STATE_VERSION,
  type PersistedOnboardingState,
  serializeOnboardingState,
} from "@repo/api/src/types/onboarding-persistence";
import {
  createInitialOnboardingState,
  OnboardingHost,
  OnboardingPhase,
} from "@repo/api/src/types/onboarding-phase";
import { GitHubInstallationStatus } from "@repo/database";
import { GITHUB_REPO_SCOPE } from "@/lib/github/github-connection-credential";
import type {
  FakeAttemptRow,
  FakeComputeTargetRow,
  FakeGitHubUserConnectionRow,
  FakeInstallationRow,
  FakeOrganizationRow,
  FakeOrganizationScopedRow,
  FakeUserRow,
} from "./guided-onboarding.test-db";

export const ORG_A = "org-a";
export const ORG_B = "org-b";
export const USER_A = "user-a";
export const USER_A_TEAMMATE = "user-a-teammate";
export const USER_B = "user-b";
export const CLERK_USER_A = "clerk_user_a";

export const EXPERIENCE_VARIANT = "web-master-v2";

export function persistedAccountState(): PersistedOnboardingState {
  return {
    version: ONBOARDING_STATE_VERSION,
    phase: OnboardingPhase.Account,
    history: [OnboardingPhase.Welcome],
    accountProvider: null,
    resuming: false,
    organizationEstablished: false,
  };
}

export function initialPersistedState(): PersistedOnboardingState {
  return serializeOnboardingState(createInitialOnboardingState());
}

export function persistedResumedConnectGitHubState(): PersistedOnboardingState {
  return {
    version: ONBOARDING_STATE_VERSION,
    phase: OnboardingPhase.ConnectGitHub,
    history: [OnboardingPhase.DashboardAvailable],
    accountProvider: null,
    resuming: true,
    organizationEstablished: true,
  };
}

export function persistedPostResumeDashboardState(): PersistedOnboardingState {
  return {
    version: ONBOARDING_STATE_VERSION,
    phase: OnboardingPhase.DashboardAvailable,
    history: [OnboardingPhase.DashboardAvailable, OnboardingPhase.InviteTeam],
    accountProvider: null,
    resuming: false,
    organizationEstablished: true,
  };
}

export function persistedDownloadDesktopState(): PersistedOnboardingState {
  return {
    version: ONBOARDING_STATE_VERSION,
    phase: OnboardingPhase.DownloadDesktop,
    history: [
      OnboardingPhase.Welcome,
      OnboardingPhase.CreateOrganization,
      OnboardingPhase.InviteTeam,
    ],
    accountProvider: null,
    resuming: false,
    organizationEstablished: true,
  };
}

export function unreachableReadyState(): PersistedOnboardingState {
  return {
    version: ONBOARDING_STATE_VERSION,
    phase: OnboardingPhase.Ready,
    history: [],
    accountProvider: null,
    resuming: false,
    organizationEstablished: false,
  };
}

export function persistedReadyState(): PersistedOnboardingState {
  return {
    version: ONBOARDING_STATE_VERSION,
    phase: OnboardingPhase.Ready,
    history: [
      OnboardingPhase.Welcome,
      OnboardingPhase.CreateOrganization,
      OnboardingPhase.InviteTeam,
      OnboardingPhase.DashboardAvailable,
      OnboardingPhase.DashboardTour,
    ],
    accountProvider: null,
    resuming: false,
    organizationEstablished: true,
  };
}

export function persistedDashboardTourState(): PersistedOnboardingState {
  const ready = persistedReadyState();
  return {
    ...ready,
    phase: OnboardingPhase.DashboardTour,
    history: ready.history.slice(0, -1),
  };
}

export function attemptRow(
  overrides: Partial<FakeAttemptRow> & Pick<FakeAttemptRow, "id">
): FakeAttemptRow {
  return {
    userId: USER_A,
    organizationId: ORG_A,
    experienceVariant: EXPERIENCE_VARIANT,
    host: OnboardingHost.Web,
    state: persistedAccountState(),
    revision: 3,
    lastCommandId: null,
    accountSkippedAt: null,
    desktopDownloadedAt: null,
    tourCompletedAt: null,
    invitesSentAt: null,
    completedAt: null,
    createdAt: LIVE_ATTEMPT_CREATED_AT,
    ...overrides,
  };
}

export const LIVE_ATTEMPT_CREATED_AT = new Date("2026-09-20T00:00:00.000Z");

export const PRE_FOLD_ATTEMPT_CREATED_AT = new Date("2026-09-05T00:00:00.000Z");

export function userRow(
  id: string,
  organizationId: string,
  active = true
): FakeUserRow {
  return { id, organizationId, active };
}

export function installationRow(
  organizationId: string,
  status: GitHubInstallationStatus = GitHubInstallationStatus.ACTIVE
): FakeInstallationRow {
  return { id: `installation-${organizationId}`, organizationId, status };
}

export function githubUserConnectionRow(
  organizationId: string,
  userId: string,
  {
    revokedAt = null,
    scopes = [GITHUB_REPO_SCOPE],
  }: { revokedAt?: Date | null; scopes?: string[] } = {}
): FakeGitHubUserConnectionRow {
  return { organizationId, userId, revokedAt, scopes };
}

export function computeTargetRow(
  organizationId: string,
  userId: string,
  isCloudSentinel = false,
  lastAgentSessionSyncSucceededAt: Date | null = null
): FakeComputeTargetRow {
  return {
    id: `compute-target-${organizationId}-${userId}`,
    organizationId,
    userId,
    isCloudSentinel,
    lastAgentSessionSyncSucceededAt,
  };
}

export function organizationRow(
  id: string,
  invitesSentAt: string | null = null,
  createdAt: Date = LEGACY_ORGANIZATION_CREATED_AT
): FakeOrganizationRow {
  return {
    createdAt,
    id,
    settings: invitesSentAt === null ? {} : { onboarding: { invitesSentAt } },
  };
}

export function transitionCommand(
  overrides: Partial<GuidedOnboardingTransitionRequest> = {}
): GuidedOnboardingTransitionRequest {
  return {
    commandId: randomUUID(),
    host: OnboardingHost.Web,
    experienceVariant: EXPERIENCE_VARIANT,
    revision: 3,
    event: { type: OnboardingEvent.OrganizationReady },
    state: persistedAccountState(),
    ...overrides,
  };
}

export const WIZARD_COMPLETED_AT = "2026-06-01T00:00:00.000Z";

export function onboardedOrganizationRow(id: string): FakeOrganizationRow {
  return {
    createdAt: LEGACY_ORGANIZATION_CREATED_AT,
    id,
    settings: { onboarding: { wizardCompletedAt: WIZARD_COMPLETED_AT } },
  };
}

export function currentEraOrganizationRow(id: string): FakeOrganizationRow {
  return {
    createdAt: CURRENT_ERA_ORGANIZATION_CREATED_AT,
    id,
    settings: {},
  };
}

export const LEGACY_ORGANIZATION_CREATED_AT = new Date(
  "2026-06-01T00:00:00.000Z"
);

export const CURRENT_ERA_ORGANIZATION_CREATED_AT = new Date(
  "2026-09-10T00:00:00.000Z"
);

export function teamRow(organizationId: string): FakeOrganizationScopedRow {
  return { id: `team-${organizationId}`, organizationId };
}

export function projectRow(organizationId: string): FakeOrganizationScopedRow {
  return { id: `project-${organizationId}`, organizationId };
}

export function currentEraOnboardedOrganizationRow(
  id: string
): FakeOrganizationRow {
  return {
    createdAt: CURRENT_ERA_ORGANIZATION_CREATED_AT,
    id,
    settings: { onboarding: { wizardCompletedAt: WIZARD_COMPLETED_AT } },
  };
}

export function persistedSyncPolicyAfterOrganizationState(): PersistedOnboardingState {
  return {
    version: ONBOARDING_STATE_VERSION,
    phase: OnboardingPhase.SyncPolicy,
    history: [
      OnboardingPhase.Welcome,
      OnboardingPhase.SessionDiscovery,
      OnboardingPhase.Account,
      OnboardingPhase.CreateOrganization,
    ],
    accountProvider: null,
    resuming: false,
    organizationEstablished: true,
  };
}
