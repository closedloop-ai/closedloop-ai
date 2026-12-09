/**
 * @file snapshot-service.ts
 * @description The server's read of a guided onboarding run (ISS-8375): the
 * persisted machine state plus every guard input the server can honestly
 * measure. An account that has already finished onboarding reports a settled
 * run instead of the machine's first-run default — see
 * {@link settledOnboardingState}.
 *
 * **A snapshot is all-or-nothing.** If a producer fails, this throws and the
 * route returns an error. It must never answer with a field defaulted to
 * `false`, because a `false` here is indistinguishable from a measured negative
 * and each one either grants or denies a gate: a defaulted `githubConnected`
 * re-asks a user to connect an account they already connected, a defaulted
 * `teamInvited` re-asks for invitations already sent.
 *
 * TWO PRODUCERS ARE EXEMPT, for opposite reasons.
 * `organizationHasSyncedSessionData` carries its own {@link KnownFlag.Unknown}
 * all the way to the guard, so an unread answer stays unread rather than
 * becoming a measured negative. The `web-guided-onboarding-required-phases`
 * gate read (ISS-11073) is a ROLLOUT decision rather than a guard input: it is
 * never reported in the context, and a defaulted `false` is exactly the pre-flag
 * behaviour — so failing closed on it is correct where defaulting a guard input
 * would not be. (It is classified a RESTRICTION, because withholding it lets a
 * reader past blocking phases; that classification governs suppression, not this
 * unanswered-read default.) The `onboarding-sync-improvements` gate
 * (ISS-14953) fails closed the same way, and when ON is reported to the client
 * as `downloadSyncHold`.
 */

import type { JsonObject } from "@repo/api/src/types/common";
import type { OnboardingState } from "@repo/api/src/types/onboarding";
import type {
  GuidedOnboardingSnapshot,
  ServerOnboardingContext,
} from "@repo/api/src/types/onboarding-guided";
import {
  OnboardingRestoreOutcome,
  type OnboardingRestoreResult,
  restoreOnboardingState,
  serializeOnboardingState,
} from "@repo/api/src/types/onboarding-persistence";
import {
  AccountProvider,
  AccountStatus,
  isBlockingPhase,
  KnownFlag,
  OnboardingHost,
  type OnboardingMachineState,
  OnboardingPhase,
  OrganizationMembership,
} from "@repo/api/src/types/onboarding-phase";
import { withDb } from "@repo/database";
import { organizationHasSyncedSessionData } from "@/app/agent-sessions/organization-synced-session-data";
import { resolveGitHubDataConnectionStatus } from "@/app/integrations/github/data-connection-status";
import { clerkService } from "@/lib/auth/clerk-service";
import {
  connectedGitHubInstallationWhere,
  getOnboardingState,
  isOnboardingGitHubConnected,
  isOnboardingWizardCompleted,
  isOnboardingWizardRecorded,
  ownDesktopComputeTargetWhere,
} from "../service";
import {
  guidedOnboardingAttemptStore,
  type OnboardingAttemptRecord,
} from "./attempt-store";
import { resolveGuidedRequiredPhases } from "./required-phases-gate";
import { resolveOnboardingSyncImprovements } from "./sync-improvements-gate";

const CLERK_OAUTH_PREFIX = "oauth_";

const GUIDED_ONBOARDING_SHIPPED_AT = new Date("2026-09-02T14:46:05.000Z");

const CLERK_OAUTH_ACCOUNT_PROVIDER_RANK: Record<
  AccountProvider,
  number | null
> = {
  [AccountProvider.Email]: null,
  [AccountProvider.GitHub]: 0,
  [AccountProvider.Google]: 1,
};

const CLERK_OAUTH_ACCOUNT_PROVIDER_PRIORITY = Object.values(AccountProvider)
  .map((provider) => ({
    provider,
    rank: CLERK_OAUTH_ACCOUNT_PROVIDER_RANK[provider],
  }))
  .filter(
    (entry): entry is { provider: AccountProvider; rank: number } =>
      entry.rank !== null
  )
  .sort((left, right) => left.rank - right.rank)
  .map(({ provider }) => provider);

export type GuidedSnapshotInput = {
  organizationId: string;
  userId: string;
  clerkUserId: string;

  host: OnboardingHost;
};

export const guidedOnboardingSnapshotService = {
  async getSnapshot(
    request: GuidedSnapshotInput
  ): Promise<GuidedOnboardingSnapshot> {
    const { organizationId, userId, clerkUserId, host } = request;

    const [
      attempt,
      activeUserCount,
      githubInstallation,
      githubDataConnection,
      desktopComputeTarget,
      syncedSessionData,
      organization,
      clerkProviders,
      teamCount,
      projectCount,
      requiredPhasesEnabled,
      downloadSyncHoldEnabled,
    ] = await Promise.all([
      guidedOnboardingAttemptStore.find(organizationId, userId),
      withDb((db) =>
        db.user.count({ where: { organizationId, active: true } })
      ),
      withDb((db) =>
        db.gitHubInstallation.findFirst({
          where: connectedGitHubInstallationWhere(organizationId),
          select: { id: true },
        })
      ),
      withDb((db) =>
        resolveGitHubDataConnectionStatus(db, {
          hasActiveInstallation: false,
          organizationId,
          userId,
        })
      ),
      // One read answers both "is there an own Desktop" and "has one synced":
      // a synced machine sorts ahead of an unsynced one.
      withDb((db) =>
        db.computeTarget.findFirst({
          where: ownDesktopComputeTargetWhere(organizationId, userId),
          orderBy: {
            lastAgentSessionSyncSucceededAt: { sort: "desc", nulls: "last" },
          },
          select: { id: true, lastAgentSessionSyncSucceededAt: true },
        })
      ),
      organizationHasSyncedSessionData(organizationId),
      withDb((db) =>
        db.organization.findUnique({
          where: { id: organizationId },
          select: { createdAt: true, settings: true },
        })
      ),
      clerkService.getUserExternalAccountProviders(clerkUserId),
      withDb((db) => db.team.count({ where: { organizationId } })),
      withDb((db) => db.project.count({ where: { organizationId } })),
      resolveGuidedRequiredPhases({ userId, clerkUserId }),
      resolveOnboardingSyncImprovements({ userId, clerkUserId }),
    ]);

    const settings = (organization?.settings as JsonObject) ?? {};
    const restored = restoreOnboardingState(attempt?.state ?? null, host);

    const state =
      isBlockingPhase(restored.state.phase) &&
      !restored.state.resuming &&
      hasFinishedOnboarding({
        downloadSyncHoldEnabled,
        guidedRunCompleted: attempt?.completedAt != null,
        membership: resolveMembership(activeUserCount),
        organizationCreatedAt: organization?.createdAt ?? null,
        organizationHasSyncedSessionData: syncedSessionData,
        projectCount,
        requiredPhasesEnabled,
        state: getOnboardingState(settings),
        teamCount,
      })
        ? foldForFinishedOrganization(restored, attempt)
        : restored.state;

    const reportedState = requiredPhasesEnabled
      ? foldEstablishedOrganizationStep(state)
      : state;
    const startedOnHost = storedOnboardingHost(attempt);

    return {
      ...(startedOnHost ? { startedOnHost } : {}),
      attemptId: attempt?.id ?? null,
      revision: attempt?.revision ?? 0,
      experienceVariant: attempt?.experienceVariant ?? null,
      state: serializeOnboardingState(reportedState),
      restoreOutcome: restored.outcome,
      context: {
        // True-only, and omitted when OFF, so a client reads no hold.
        ...(downloadSyncHoldEnabled ? { downloadSyncHold: true as const } : {}),
        ...buildServerContext({
          attempt,
          accountProvider: restored.state.accountProvider,
          activeUserCount,

          githubConnected: isOnboardingGitHubConnected({
            githubDataConnected: githubDataConnection.connected,
            hasConnectedInstallation: githubInstallation !== null,
          }),
          desktopComputeTargetExists: desktopComputeTarget !== null,
          desktopSyncSucceeded:
            desktopComputeTarget?.lastAgentSessionSyncSucceededAt != null,
          syncedSessionData,
          settings,
          clerkProviders,
        }),
      },
    };
  },
};

function toAccountProvider(clerkProvider: string): AccountProvider | null {
  const bare = clerkProvider.startsWith(CLERK_OAUTH_PREFIX)
    ? clerkProvider.slice(CLERK_OAUTH_PREFIX.length)
    : clerkProvider;
  return (
    CLERK_OAUTH_ACCOUNT_PROVIDER_PRIORITY.find(
      (provider) => provider === bare
    ) ?? null
  );
}

function resolveAccountProvider(
  clerkProviders: readonly string[]
): AccountProvider | null {
  const linked = new Set(
    clerkProviders
      .map(toAccountProvider)
      .filter((provider): provider is AccountProvider => provider !== null)
  );
  return (
    CLERK_OAUTH_ACCOUNT_PROVIDER_PRIORITY.find((provider) =>
      linked.has(provider)
    ) ?? null
  );
}

type ServerContextInputs = {
  attempt: OnboardingAttemptRecord | null;
  accountProvider: AccountProvider | null;
  activeUserCount: number;
  githubConnected: boolean;
  desktopComputeTargetExists: boolean;
  desktopSyncSucceeded: boolean;
  syncedSessionData: KnownFlag;
  settings: JsonObject;
  clerkProviders: readonly string[];
};

function buildServerContext(
  inputs: ServerContextInputs
): ServerOnboardingContext {
  return {
    membership: resolveMembership(inputs.activeUserCount),

    accountStatus: AccountStatus.Established,
    accountProvider:
      inputs.accountProvider ?? resolveAccountProvider(inputs.clerkProviders),
    githubConnected: inputs.githubConnected,
    githubDataConnectionStatusMeasured: true,

    desktopAppDownloaded:
      inputs.attempt?.desktopDownloadedAt != null ||
      inputs.desktopComputeTargetExists,
    // Omitted, never `false`: an older client reads an absent key as unsynced.
    ...(inputs.desktopSyncSucceeded
      ? { desktopSyncSucceeded: true as const }
      : {}),
    organizationHasSyncedSessionData: inputs.syncedSessionData,

    teamInvited: inputs.attempt?.invitesSentAt != null,
    tourCompleted: inputs.attempt?.tourCompletedAt != null,
  };
}

function hasFinishedOnboarding(inputs: {
  downloadSyncHoldEnabled: boolean;
  guidedRunCompleted: boolean;
  membership: OrganizationMembership;
  organizationCreatedAt: Date | null;
  organizationHasSyncedSessionData: KnownFlag;
  projectCount: number;
  requiredPhasesEnabled: boolean;
  state: OnboardingState;
  teamCount: number;
}): boolean {
  if (inputs.guidedRunCompleted) {
    return true;
  }
  if (
    inputs.organizationCreatedAt === null ||
    inputs.organizationCreatedAt >= GUIDED_ONBOARDING_SHIPPED_AT
  ) {
    return readsGuidedRunCompletion(inputs)
      ? inputs.guidedRunCompleted
      : isOnboardingWizardRecorded(inputs.state);
  }
  return isOnboardingWizardCompleted({
    projectCount: inputs.projectCount,
    state: inputs.state,
    teamCount: inputs.teamCount,
  });
}

function settledOnboardingState(
  restored: OnboardingMachineState
): OnboardingMachineState {
  return {
    phase: OnboardingPhase.Ready,
    history: [OnboardingPhase.DashboardAvailable],
    accountProvider: restored.accountProvider,
    resuming: false,
    organizationEstablished: true,
  };
}

const SETTLED_FOLD_SHIPPED_AT = new Date("2026-09-12T00:00:00.000Z");

function foldForFinishedOrganization(
  restored: OnboardingRestoreResult,
  attempt: OnboardingAttemptRecord | null
): OnboardingMachineState {
  if (!isLiveOnboardingAttempt(restored, attempt)) {
    return settledOnboardingState(restored.state);
  }
  return foldEstablishedOrganizationStep(restored.state);
}

function resolveMembership(activeUserCount: number): OrganizationMembership {
  return activeUserCount > 1
    ? OrganizationMembership.ExistingMember
    : OrganizationMembership.FirstUser;
}

/**
 * Whether the guided run's OWN completion is what settles this reader, rather
 * than the legacy wizard's organization-level marker (ISS-11073).
 *
 * `wizardCompletedAt` is written on the ORGANIZATION, so it settles the run for
 * every member; `attempt.completedAt` is per `(organizationId, userId)`, like
 * every other guided marker. The swap to the per-user marker is for a NEW EMPTY
 * organization (ISS-11073), and the reader that organization has is its first
 * user. Behind `onboarding-sync-improvements` it includes an invitee: PRD-856
 * A3.3 (operator ruling Saffi Hingorani, 2026-12-01) has an invitee into an
 * organization with no synced session walk the guided run, the invite step
 * included, the way a first user does, because the organization has no data
 * yet. There the condition is the measured `No` alone, not membership.
 *
 * MEASURED `No` IS WHAT SEPARATES A NEW ORGANIZATION FROM AN OLD ONE. A
 * one-person organization finished on the legacy wizard weeks ago and
 * productive ever since carries no attempt row simply because the guided flow
 * did not exist for it, so on the gate alone it would get a full-screen Welcome
 * takeover (the ISS-9916 inversion). Synced session data is the one fact this
 * snapshot reads that says the organization has been USED. {@link KnownFlag.Unknown}
 * is a failed or still-loading read and is not evidence of emptiness: it
 * withholds the swap, so a transient producer failure costs one page load of
 * the reconciled sequence rather than re-onboarding somebody.
 *
 * NARROWED DELIBERATELY, with the alternative named: the wider reading is that
 * the rollout SHOULD re-walk the already-onboarded cohort, and
 * `state.wizardCompletedAt` is a timestamp, so a recency cutoff could express
 * it instead. That is a product decision, so the non-regressive reading is
 * taken and the choice is left open for the rollout.
 */
function readsGuidedRunCompletion(inputs: {
  downloadSyncHoldEnabled: boolean;
  membership: OrganizationMembership;
  organizationHasSyncedSessionData: KnownFlag;
  requiredPhasesEnabled: boolean;
}): boolean {
  return (
    inputs.requiredPhasesEnabled &&
    (inputs.downloadSyncHoldEnabled ||
      inputs.membership === OrganizationMembership.FirstUser) &&
    inputs.organizationHasSyncedSessionData === KnownFlag.No
  );
}

function foldEstablishedOrganizationStep(
  state: OnboardingMachineState
): OnboardingMachineState {
  if (state.phase !== OnboardingPhase.CreateOrganization) {
    return state;
  }
  const previous = state.history.at(-1);
  if (state.organizationEstablished && previous !== undefined) {
    return {
      phase: previous,
      history: state.history.slice(0, -1),
      accountProvider: state.accountProvider,
      resuming: false,
      organizationEstablished: false,
    };
  }
  return {
    phase: OnboardingPhase.InviteTeam,
    history: [...state.history, OnboardingPhase.CreateOrganization],
    accountProvider: state.accountProvider,
    resuming: false,
    organizationEstablished: true,
  };
}

function storedOnboardingHost(
  attempt: OnboardingAttemptRecord | null
): OnboardingHost | undefined {
  return Object.values(OnboardingHost).find(
    (candidate) => candidate === attempt?.host
  );
}

export function isLiveOnboardingAttempt(
  restored: OnboardingRestoreResult,
  attempt: OnboardingAttemptRecord | null
): attempt is OnboardingAttemptRecord {
  return (
    restored.outcome === OnboardingRestoreOutcome.Restored &&
    attempt !== null &&
    attempt.createdAt >= SETTLED_FOLD_SHIPPED_AT
  );
}
