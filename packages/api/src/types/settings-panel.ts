export const SettingsPanelGroup = {
  User: "user",
  Organization: "organization",
  Labs: "labs",
} as const;

export type SettingsPanelGroup =
  (typeof SettingsPanelGroup)[keyof typeof SettingsPanelGroup];

export const SettingsPanelId = {
  Profile: "profile",
  ConnectedDevices: "connected-devices",
  Plugins: "plugins",
  OrganizationGeneral: "organization",
  Members: "members",
  CustomFields: "custom-fields",
  Tags: "tags",
  ApiKeys: "api-keys",
  DesktopApp: "desktop-app",
  OtherLabs: "other-labs",
} as const;

export type SettingsPanelId =
  (typeof SettingsPanelId)[keyof typeof SettingsPanelId];

export const SETTINGS_PANEL_GROUP_MEMBERS: Record<
  SettingsPanelGroup,
  readonly SettingsPanelId[]
> = {
  [SettingsPanelGroup.User]: [
    SettingsPanelId.Profile,
    SettingsPanelId.ConnectedDevices,
    SettingsPanelId.Plugins,
  ],
  [SettingsPanelGroup.Organization]: [
    SettingsPanelId.OrganizationGeneral,
    SettingsPanelId.Members,
  ],
  [SettingsPanelGroup.Labs]: [
    SettingsPanelId.CustomFields,
    SettingsPanelId.Tags,
    SettingsPanelId.ApiKeys,
    SettingsPanelId.DesktopApp,
    SettingsPanelId.OtherLabs,
  ],
};

export const SETTINGS_PANEL_GROUP_ORDER: readonly SettingsPanelGroup[] = [
  SettingsPanelGroup.User,
  SettingsPanelGroup.Organization,
  SettingsPanelGroup.Labs,
];

export const SETTINGS_PANEL_IDS: readonly SettingsPanelId[] =
  SETTINGS_PANEL_GROUP_ORDER.flatMap(
    (group) => SETTINGS_PANEL_GROUP_MEMBERS[group]
  );

export const SETTINGS_PANEL_LABEL: Record<SettingsPanelId, string> = {
  [SettingsPanelId.Profile]: "Profile",
  [SettingsPanelId.ConnectedDevices]: "Connected Devices",
  [SettingsPanelId.Plugins]: "Plugins",
  [SettingsPanelId.OrganizationGeneral]: "General",
  [SettingsPanelId.Members]: "Members",
  [SettingsPanelId.CustomFields]: "Custom Fields",
  [SettingsPanelId.Tags]: "Tags",
  [SettingsPanelId.ApiKeys]: "API Keys",
  [SettingsPanelId.DesktopApp]: "Desktop App",
  [SettingsPanelId.OtherLabs]: "Other Labs Settings",
};

export const SETTINGS_PANEL_GROUP_LABEL: Record<SettingsPanelGroup, string> = {
  [SettingsPanelGroup.User]: "User settings",
  [SettingsPanelGroup.Organization]: "Organization settings",
  [SettingsPanelGroup.Labs]: "Labs",
};

export const DEFAULT_SETTINGS_PANEL_ID: SettingsPanelId =
  SettingsPanelId.Profile;

export const SettingsPanelHost = {
  Web: "web",
  Desktop: "desktop",
} as const;

export type SettingsPanelHost =
  (typeof SettingsPanelHost)[keyof typeof SettingsPanelHost];

export const SETTINGS_PANEL_HOST_LABEL: Record<SettingsPanelHost, string> = {
  [SettingsPanelHost.Web]: "the web app",
  [SettingsPanelHost.Desktop]: "the desktop app",
};

export const SettingsPanelCapability = {
  Read: "read",
  Edit: "edit",
  Admin: "admin",
  Owner: "owner",
} as const;

export type SettingsPanelCapability =
  (typeof SettingsPanelCapability)[keyof typeof SettingsPanelCapability];

export const SettingsPanelIntent = {
  View: "view",
  Invite: "invite",
  SyncPolicy: "sync-policy",
} as const;

export type SettingsPanelIntent =
  (typeof SettingsPanelIntent)[keyof typeof SettingsPanelIntent];

export const DEFAULT_SETTINGS_PANEL_INTENT: SettingsPanelIntent =
  SettingsPanelIntent.View;

export const SETTINGS_ROUTE = "/settings";

export const SETTINGS_CLOSE_ROUTE = "/dashboard";

export const SETTINGS_PANEL_PARAM = "panel";

export const SETTINGS_INTENT_PARAM = "intent";

export const SETTINGS_RETURN_TO_PARAM = "returnTo";

export const SettingsActorCapabilityStatus = {
  Ready: "ready",
  Pending: "pending",
  Error: "error",
} as const;

export type SettingsActorCapabilityStatus =
  (typeof SettingsActorCapabilityStatus)[keyof typeof SettingsActorCapabilityStatus];

export type SettingsActorCapabilities = {
  status: SettingsActorCapabilityStatus;
  grants?: Partial<Record<SettingsPanelId, readonly SettingsPanelCapability[]>>;
  unreadable?: readonly SettingsPanelId[];
};

export const SettingsPanelResolutionStatus = {
  Ready: "ready",
  Pending: "pending",
  Unknown: "unknown",
  Unavailable: "unavailable",
  Forbidden: "forbidden",
  CapabilityError: "capability-error",
} as const;

export type SettingsPanelResolutionStatus =
  (typeof SettingsPanelResolutionStatus)[keyof typeof SettingsPanelResolutionStatus];

export function isSettingsPanelId(value: unknown): value is SettingsPanelId {
  return (
    typeof value === "string" &&
    (SETTINGS_PANEL_IDS as readonly string[]).includes(value)
  );
}

export const RETIRED_SETTINGS_PANEL_SUCCESSOR: Readonly<
  Record<string, SettingsPanelId>
> = Object.freeze(
  Object.assign(Object.create(null), {
    "local-compute-targets": SettingsPanelId.ConnectedDevices,
  })
);

export function resolveRetiredSettingsPanelId(value: string): string {
  return RETIRED_SETTINGS_PANEL_SUCCESSOR[value] ?? value;
}
