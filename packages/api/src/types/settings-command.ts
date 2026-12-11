import type {
  SettingsActorRole,
  SettingsActorRoleResolution,
} from "./settings-actor-role.ts";
import type { SettingsDomainId } from "./settings-domain.ts";

export const SettingsCommandCapability = {
  Edit: "edit",
  Admin: "admin",
  Owner: "owner",
} as const;

export type SettingsCommandCapability =
  (typeof SettingsCommandCapability)[keyof typeof SettingsCommandCapability];

export const SettingsCommandDenialCode = {
  RoleUnresolved: "settings_role_unresolved",
  NotAMember: "settings_not_a_member",
  InsufficientRole: "settings_insufficient_role",
  DomainReadOnly: "settings_domain_read_only",
} as const;

export type SettingsCommandDenialCode =
  (typeof SettingsCommandDenialCode)[keyof typeof SettingsCommandDenialCode];

export type SettingsCommandDecision =
  | { allowed: true; role: SettingsActorRole }
  | { allowed: false; code: SettingsCommandDenialCode };

export type AuthorizeSettingsCommandInput = {
  resolution: SettingsActorRoleResolution;
  domain: SettingsDomainId;
  capability: SettingsCommandCapability;
};
