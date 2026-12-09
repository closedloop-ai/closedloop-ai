import { OrgAdminRole } from "./org-admin-role.ts";

export const SettingsActorRole = {
  Member: "member",
  Admin: "admin",
  Owner: "owner",
} as const;

export type SettingsActorRole =
  (typeof SettingsActorRole)[keyof typeof SettingsActorRole];

export const SETTINGS_ACTOR_ROLES: readonly SettingsActorRole[] = [
  SettingsActorRole.Member,
  SettingsActorRole.Admin,
  SettingsActorRole.Owner,
];

export const SettingsActorRoleStatus = {
  Resolved: "resolved",
  NotAMember: "not-a-member",
  Unresolved: "unresolved",
} as const;

export type SettingsActorRoleStatus =
  (typeof SettingsActorRoleStatus)[keyof typeof SettingsActorRoleStatus];

export const SettingsActorRoleUnresolvedReason = {
  ProviderError: "provider_error",
  MalformedRole: "malformed_role",
} as const;

export type SettingsActorRoleUnresolvedReason =
  (typeof SettingsActorRoleUnresolvedReason)[keyof typeof SettingsActorRoleUnresolvedReason];

export type SettingsActorRoleResolution =
  | { status: typeof SettingsActorRoleStatus.Resolved; role: SettingsActorRole }
  | { status: typeof SettingsActorRoleStatus.NotAMember }
  | {
      status: typeof SettingsActorRoleStatus.Unresolved;
      reason: SettingsActorRoleUnresolvedReason;
    };

const SETTINGS_ROLE_BY_ORG_ADMIN_ROLE: Record<OrgAdminRole, SettingsActorRole> =
  {
    [OrgAdminRole.Admin]: SettingsActorRole.Admin,
    [OrgAdminRole.Owner]: SettingsActorRole.Owner,
  };

const SETTINGS_ROLE_LOOKUP: Record<string, SettingsActorRole> = Object.assign(
  Object.create(null),
  SETTINGS_ROLE_BY_ORG_ADMIN_ROLE
);

export function resolveSettingsActorRole(
  clerkRole: string | null | undefined
): SettingsActorRoleResolution {
  if (clerkRole === null || clerkRole === undefined) {
    return { status: SettingsActorRoleStatus.NotAMember };
  }
  if (typeof clerkRole !== "string" || clerkRole.trim().length === 0) {
    return {
      status: SettingsActorRoleStatus.Unresolved,
      reason: SettingsActorRoleUnresolvedReason.MalformedRole,
    };
  }
  return {
    status: SettingsActorRoleStatus.Resolved,
    role: SETTINGS_ROLE_LOOKUP[clerkRole] ?? SettingsActorRole.Member,
  };
}
