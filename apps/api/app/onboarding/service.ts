import type { JsonObject } from "@repo/api/src/types/common";
import {
  buildDesktopReleaseChannelPageUrl,
  DesktopPublicMirrorRepo,
} from "@repo/api/src/types/desktop-release";
import {
  ChecklistItemId,
  type OnboardingChecklistItem,
  type OnboardingState,
  type OnboardingStatus,
} from "@repo/api/src/types/onboarding";
import {
  OnboardingRestoreOutcome,
  restoreOnboardingState,
} from "@repo/api/src/types/onboarding-persistence";
import {
  isBlockingPhase,
  OnboardingHost,
} from "@repo/api/src/types/onboarding-phase";
import { SettingsPanelId } from "@repo/api/src/types/settings-panel";
import { buildSettingsPanelRoute } from "@repo/api/src/types/settings-route-links";
import { GitHubInstallationStatus, Prisma, withDb } from "@repo/database";
import { z } from "zod";
import { resolveGitHubDataConnectionStatus } from "@/app/integrations/github/data-connection-status";
import { writeOrganizationSettings } from "@/lib/organization-settings-write";
import {
  mapRecordedWrite,
  type RecordWriteInTransaction,
  writeRecorded,
} from "@/lib/record-write-in-transaction";
import {
  guidedOnboardingAttemptStore,
  type OnboardingAttemptRecord,
} from "./guided/attempt-store";
import type { OnboardingWrite } from "./onboarding-receipt";

export const ONBOARDING_SETTINGS_KEY = "onboarding";

export const DESKTOP_LATEST_RELEASE_PAGE_URL =
  buildDesktopReleaseChannelPageUrl(DesktopPublicMirrorRepo);

const DEFAULT_ONBOARDING_STATE: OnboardingState = {
  wizardCompletedAt: null,
  wizardCompletedBy: null,
  checklistDismissedAt: null,
  createdTeamId: null,
  createdProjectId: null,
  invitesSentAt: null,
};

const onboardingStateSchema = z.object({
  wizardCompletedAt: z.string().nullable().default(null),
  wizardCompletedBy: z.string().nullable().default(null),

  checklistDismissedAt: z.string().nullable().default(null),
  createdTeamId: z.string().nullable().default(null),
  createdProjectId: z.string().nullable().default(null),
  invitesSentAt: z.string().nullable().default(null),
});

export function getOnboardingState(settings: JsonObject): OnboardingState {
  const result = onboardingStateSchema.safeParse(
    settings[ONBOARDING_SETTINGS_KEY]
  );
  if (!result.success) {
    return { ...DEFAULT_ONBOARDING_STATE };
  }
  return result.data;
}

export const onboardingService = {
  async getStatus(
    organizationId: string,
    userId: string
  ): Promise<OnboardingStatus> {
    const org = await withDb((db) =>
      db.organization.findUnique({
        where: { id: organizationId },
        select: { settings: true },
      })
    );

    const settings = (org?.settings as JsonObject) ?? {};
    const state = getOnboardingState(settings);

    const [
      teamCount,
      projectCount,
      desktopComputeTarget,
      githubInstallation,
      githubDataConnection,
      googleIntegration,
      userCount,
      caller,
      guidedAttempt,
    ] = await Promise.all([
      withDb((db) => db.team.count({ where: { organizationId } })),
      withDb((db) =>
        db.project.count({
          where: { organizationId },
        })
      ),

      withDb((db) =>
        db.computeTarget.findFirst({
          where: ownDesktopComputeTargetWhere(organizationId, userId),
          select: { id: true },
        })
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
      withDb((db) =>
        db.googleIntegration.findUnique({
          where: { organizationId },
          select: { id: true },
        })
      ),
      withDb((db) =>
        db.user.count({ where: { organizationId, active: true } })
      ),
      withDb((db) =>
        db.user.findFirst({
          where: { id: userId, organizationId },
          select: { onboardingChecklistDismissedAt: true },
        })
      ),
      guidedOnboardingAttemptStore.find(organizationId, userId),
    ]);

    const wizardCompleted =
      isOnboardingWizardCompleted({
        projectCount,
        state,
        teamCount,
      }) || hasLeftGuidedTakeover(guidedAttempt);

    const checklist: OnboardingChecklistItem[] = [
      {
        id: ChecklistItemId.CreateTeam,
        label: "Create a team",
        description: "Set up your first team to organize projects",
        completed: teamCount > 0,
        href: "/settings",
      },

      {
        id: ChecklistItemId.CreateProject,
        label: "Create a project",
        description: "Start your first project within a team",
        completed: projectCount > 0,
      },
      {
        id: ChecklistItemId.DownloadDesktop,
        label: "Download the desktop app",
        description:
          "Install Closedloop Desktop to analyze your agent sessions",
        completed: desktopComputeTarget !== null,
        href: DESKTOP_LATEST_RELEASE_PAGE_URL,
        external: true,
      },
      {
        id: ChecklistItemId.ConnectGitHub,
        label: "Connect GitHub",
        description: "Link your repositories for code management",
        completed: isOnboardingGitHubConnected({
          githubDataConnected: githubDataConnection.connected,
          hasConnectedInstallation: githubInstallation !== null,
        }),
        href: buildSettingsPanelRoute({ panel: SettingsPanelId.Profile }),
      },
      {
        id: ChecklistItemId.ConnectGoogle,
        label: "Connect Google Drive",
        description: "Import documents and collaborate on files",
        completed: googleIntegration !== null,
        href: buildSettingsPanelRoute({ panel: SettingsPanelId.Plugins }),
      },
      {
        id: ChecklistItemId.InviteMembers,
        label: "Invite team members",
        description: "Add colleagues to your organization",
        completed: isTeamInvited(userCount, settings),
        href: "/settings?tab=organization#/organization-members",
      },
    ];

    return {
      wizardCompleted,
      checklistDismissed: caller?.onboardingChecklistDismissedAt != null,
      checklist,
    };
  },

  async completeWizard(
    organizationId: string,
    userId: string,
    createdTeamId?: string,
    createdProjectId?: string,
    recordWrite?: RecordWriteInTransaction<OnboardingWrite>
  ): Promise<OnboardingStatus> {
    const patch: Partial<OnboardingState> = {
      wizardCompletedAt: new Date().toISOString(),
      wizardCompletedBy: userId,
      createdTeamId: createdTeamId ?? null,
      createdProjectId: createdProjectId ?? null,
    };

    await writeOrganizationSettings(
      buildOnboardingStatePatch(organizationId, patch),
      { organizationId, subject: COMPLETE_WIZARD_WRITE_SUBJECT },
      mapRecordedWrite<void, OnboardingWrite>(recordWrite, () => ({
        changed: true,
      }))
    );

    return onboardingService.getStatus(organizationId, userId);
  },

  async dismissChecklist(
    organizationId: string,
    userId: string,
    recordWrite?: RecordWriteInTransaction<OnboardingWrite>
  ): Promise<OnboardingStatus> {
    await writeRecorded(
      recordWrite,
      () =>
        withDb((db) =>
          db.user.updateMany({
            where: { id: userId, organizationId },
            data: { onboardingChecklistDismissedAt: new Date() },
          })
        ),
      ({ count }) => ({ changed: count > 0 })
    );

    return onboardingService.getStatus(organizationId, userId);
  },

  async recordInvitesSent(organizationId: string): Promise<void> {
    await writeOrganizationSettings(
      buildOnboardingStatePatch(organizationId, {
        invitesSentAt: new Date().toISOString(),
      }),
      { organizationId, subject: RECORD_INVITES_SENT_WRITE_SUBJECT }
    );
  },

  async recordUserInvitesSent(
    organizationId: string,
    userId: string
  ): Promise<void> {
    await guidedOnboardingAttemptStore.markInvitesSent({
      organizationId,
      userId,
    });
  },
};

function buildOnboardingStatePatch(
  organizationId: string,
  patch: Partial<OnboardingState>
): Prisma.Sql {
  const existing = Prisma.sql`COALESCE("settings", '{}'::jsonb)`;
  const existingOnboarding = Prisma.sql`${existing} -> ${ONBOARDING_SETTINGS_KEY}`;
  return Prisma.sql`
    UPDATE "organizations"
    SET "settings" = jsonb_set(
      ${existing},
      ARRAY[${ONBOARDING_SETTINGS_KEY}]::text[],
      CASE
        WHEN jsonb_typeof(${existingOnboarding}) = 'object'
          THEN ${existingOnboarding}
        ELSE '{}'::jsonb
      END || ${JSON.stringify(patch)}::jsonb,
      true
    ),
    "updated_at" = GREATEST("updated_at", ${new Date()})
    WHERE "id" = ${organizationId}::uuid
  `;
}

export function isTeamInvited(
  activeUserCount: number,
  settings: JsonObject
): boolean {
  return (
    activeUserCount > 1 || getOnboardingState(settings).invitesSentAt !== null
  );
}

export function connectedGitHubInstallationWhere(
  organizationId: string
): Prisma.GitHubInstallationWhereInput {
  return {
    organizationId,
    status: {
      in: [GitHubInstallationStatus.ACTIVE, GitHubInstallationStatus.SUSPENDED],
    },
  };
}

export function ownDesktopComputeTargetWhere(
  organizationId: string,
  userId: string
): Prisma.ComputeTargetWhereInput {
  return { organizationId, userId, isCloudSentinel: false };
}

/**
 * The reader's own Desktop compute target that has completed a successful sync
 * (ISS-14953, PRD-856 A1.1). `lastAgentSessionSyncSucceededAt` is stamped only
 * when a batch finishes without failing, zero-row ones included. Neither other
 * watermark answers that: `lastAgentSessionSyncAttemptAt` is stamped for failed
 * batches too, and `lastAgentSessionSyncAt` advances only when rows land.
 */
export function ownSyncedDesktopComputeTargetWhere(
  organizationId: string,
  userId: string
): Prisma.ComputeTargetWhereInput {
  return {
    ...ownDesktopComputeTargetWhere(organizationId, userId),
    lastAgentSessionSyncSucceededAt: { not: null },
  };
}

export const COMPLETE_WIZARD_WRITE_SUBJECT = "Onboarding wizard completion";

export const RECORD_INVITES_SENT_WRITE_SUBJECT =
  "Onboarding invites-sent marker";

export function isOnboardingWizardRecorded(state: OnboardingState): boolean {
  return state.wizardCompletedAt !== null;
}

export function isOnboardingWizardCompleted(inputs: {
  projectCount: number;
  state: OnboardingState;
  teamCount: number;
}): boolean {
  return (
    isOnboardingWizardRecorded(inputs.state) ||
    (inputs.teamCount > 0 && inputs.projectCount > 0)
  );
}

export function hasLeftGuidedTakeover(
  attempt: OnboardingAttemptRecord | null
): boolean {
  if (!attempt) {
    return false;
  }
  return Object.values(OnboardingHost).some((host) => {
    const restored = restoreOnboardingState(attempt.state, host);
    return (
      restored.outcome === OnboardingRestoreOutcome.Restored &&
      (restored.state.resuming || !isBlockingPhase(restored.state.phase))
    );
  });
}

export function isOnboardingGitHubConnected({
  githubDataConnected,
  hasConnectedInstallation,
}: {
  githubDataConnected: boolean;
  hasConnectedInstallation: boolean;
}): boolean {
  return hasConnectedInstallation || githubDataConnected;
}
