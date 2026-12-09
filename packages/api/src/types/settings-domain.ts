import type { SettingsActorRole } from "./settings-actor-role.ts";
import { SettingsActorRole as SettingsActorRoleValues } from "./settings-actor-role.ts";
import type { SettingsPanelId } from "./settings-panel.ts";
import {
  SETTINGS_PANEL_IDS,
  SettingsPanelId as SettingsPanelIdValues,
} from "./settings-panel.ts";

export const SettingsDomainId = {
  Profile: "profile",
  Organization: "organization",
  Members: "members",
  Connections: "connections",
  Devices: "devices",
  ApiKeys: "api-keys",
  CustomFields: "custom-fields",
  Tags: "tags",
  Sync: "sync",
  DesktopApp: "desktop-app",
} as const;

export type SettingsDomainId =
  (typeof SettingsDomainId)[keyof typeof SettingsDomainId];

export const SETTINGS_PANEL_DOMAIN: Record<SettingsPanelId, SettingsDomainId> =
  {
    [SettingsPanelIdValues.Profile]: SettingsDomainId.Profile,
    [SettingsPanelIdValues.ConnectedDevices]: SettingsDomainId.Devices,
    [SettingsPanelIdValues.Plugins]: SettingsDomainId.Connections,
    [SettingsPanelIdValues.OrganizationGeneral]: SettingsDomainId.Organization,
    [SettingsPanelIdValues.Members]: SettingsDomainId.Members,
    [SettingsPanelIdValues.CustomFields]: SettingsDomainId.CustomFields,
    [SettingsPanelIdValues.Tags]: SettingsDomainId.Tags,
    [SettingsPanelIdValues.ApiKeys]: SettingsDomainId.ApiKeys,
    [SettingsPanelIdValues.OtherLabs]: SettingsDomainId.Sync,
    [SettingsPanelIdValues.DesktopApp]: SettingsDomainId.DesktopApp,
  };

export type SettingsDomainAccessRule = {
  read: readonly SettingsActorRole[];
  edit: readonly SettingsActorRole[];
};

const EVERY_ROLE: readonly SettingsActorRole[] = [
  SettingsActorRoleValues.Member,
  SettingsActorRoleValues.Admin,
  SettingsActorRoleValues.Owner,
];

const ADMIN_AND_OWNER: readonly SettingsActorRole[] = [
  SettingsActorRoleValues.Admin,
  SettingsActorRoleValues.Owner,
];

export const SETTINGS_DOMAIN_ACCESS_POLICY: Record<
  SettingsDomainId,
  SettingsDomainAccessRule
> = {
  [SettingsDomainId.Profile]: { read: EVERY_ROLE, edit: EVERY_ROLE },
  [SettingsDomainId.Organization]: { read: EVERY_ROLE, edit: EVERY_ROLE },
  [SettingsDomainId.Members]: { read: EVERY_ROLE, edit: ADMIN_AND_OWNER },
  [SettingsDomainId.Connections]: { read: EVERY_ROLE, edit: EVERY_ROLE },
  [SettingsDomainId.Devices]: { read: EVERY_ROLE, edit: EVERY_ROLE },
  [SettingsDomainId.ApiKeys]: { read: EVERY_ROLE, edit: EVERY_ROLE },
  [SettingsDomainId.CustomFields]: { read: EVERY_ROLE, edit: ADMIN_AND_OWNER },
  [SettingsDomainId.Tags]: { read: EVERY_ROLE, edit: EVERY_ROLE },
  [SettingsDomainId.Sync]: { read: EVERY_ROLE, edit: ADMIN_AND_OWNER },
  [SettingsDomainId.DesktopApp]: { read: EVERY_ROLE, edit: EVERY_ROLE },
};

export const SettingsDomainStatus = {
  Ready: "ready",
  Forbidden: "forbidden",
  Unavailable: "unavailable",
  Error: "error",
} as const;

export type SettingsDomainStatus =
  (typeof SettingsDomainStatus)[keyof typeof SettingsDomainStatus];

export const SettingsDomainFailureReason = {
  UpstreamUnavailable: "upstream_unavailable",
  RoleUnresolved: "role_unresolved",
} as const;

export type SettingsDomainFailureReason =
  (typeof SettingsDomainFailureReason)[keyof typeof SettingsDomainFailureReason];

export type SettingsDomainGrants = {
  read: boolean;
  edit: boolean;
  admin: boolean;
  owner: boolean;
};

export const NO_SETTINGS_DOMAIN_GRANTS: SettingsDomainGrants = {
  read: false,
  edit: false,
  admin: false,
  owner: false,
};

export function resolveSettingsDomainGrants(
  domain: SettingsDomainId,
  role: SettingsActorRole
): SettingsDomainGrants {
  const rule = SETTINGS_DOMAIN_ACCESS_POLICY[domain];
  const read = rule.read.includes(role);
  return {
    read,
    edit: rule.edit.includes(role),
    admin:
      read &&
      (role === SettingsActorRoleValues.Admin ||
        role === SettingsActorRoleValues.Owner),
    owner: read && role === SettingsActorRoleValues.Owner,
  };
}

export const SETTINGS_DOMAIN_HAS_SERVER_AUTHORITY: Record<
  SettingsDomainId,
  boolean
> = {
  [SettingsDomainId.Profile]: true,
  [SettingsDomainId.Organization]: true,
  [SettingsDomainId.Members]: true,
  [SettingsDomainId.Connections]: true,
  [SettingsDomainId.Devices]: true,
  [SettingsDomainId.ApiKeys]: true,
  [SettingsDomainId.CustomFields]: true,
  [SettingsDomainId.Tags]: true,
  [SettingsDomainId.Sync]: true,
  [SettingsDomainId.DesktopApp]: false,
};

export const LOCALLY_AUTHORITATIVE_SETTINGS_PANEL_IDS: readonly SettingsPanelId[] =
  Object.freeze(
    SETTINGS_PANEL_IDS.filter(
      (id) => !SETTINGS_DOMAIN_HAS_SERVER_AUTHORITY[SETTINGS_PANEL_DOMAIN[id]]
    )
  );
