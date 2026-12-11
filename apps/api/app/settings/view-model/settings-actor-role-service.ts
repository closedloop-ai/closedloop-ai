import "server-only";

import {
  resolveSettingsActorRole,
  type SettingsActorRoleResolution,
  SettingsActorRoleStatus,
  SettingsActorRoleUnresolvedReason,
} from "@repo/api/src/types/settings-actor-role";
import { log } from "@repo/observability/log";
import { clerkService } from "@/lib/auth/clerk-service";

const SETTINGS_ACTOR_ROLE_UNREADABLE_EVENT = "settings_actor_role_unreadable";

export type SettingsActorRoleRead = {
  resolution: SettingsActorRoleResolution;
  staleSessionRole: boolean;
};

export type ReadSettingsActorRoleInput = {
  clerkOrgId: string;
  clerkUserId: string;
  sessionRole?: string;
};

export async function readSettingsActorRole(
  input: ReadSettingsActorRoleInput
): Promise<SettingsActorRoleRead> {
  let liveRole: string | null;
  try {
    liveRole = await clerkService.getOrganizationMembershipRole(
      input.clerkOrgId,
      input.clerkUserId
    );
  } catch (error) {
    log.error(SETTINGS_ACTOR_ROLE_UNREADABLE_EVENT, {
      clerkOrgId: input.clerkOrgId,
      clerkUserId: input.clerkUserId,
      reason: SettingsActorRoleUnresolvedReason.ProviderError,
      error: error instanceof Error ? error.message : String(error),
    });
    return {
      resolution: {
        status: SettingsActorRoleStatus.Unresolved,
        reason: SettingsActorRoleUnresolvedReason.ProviderError,
      },
      staleSessionRole: false,
    };
  }

  const resolution = resolveSettingsActorRole(liveRole);
  if (resolution.status === SettingsActorRoleStatus.Unresolved) {
    log.error(SETTINGS_ACTOR_ROLE_UNREADABLE_EVENT, {
      clerkOrgId: input.clerkOrgId,
      clerkUserId: input.clerkUserId,
      reason: resolution.reason,
    });
  }
  return {
    resolution,
    staleSessionRole: isSessionRoleStale(input.sessionRole, liveRole),
  };
}

function isSessionRoleStale(
  sessionRole: string | undefined,
  liveRole: string | null
): boolean {
  if (typeof sessionRole !== "string" || sessionRole.length === 0) {
    return false;
  }
  return sessionRole !== (liveRole ?? "");
}
