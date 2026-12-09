export const SettingsTab = {
  Profile: "profile",
  Organization: "organization",
  CustomFields: "custom-fields",
  Tags: "tags",
  Integrations: "integrations",
  ApiKeys: "api-keys",
} as const;

export type SettingsTab = (typeof SettingsTab)[keyof typeof SettingsTab];

export const SETTINGS_TAB_PARAM = "tab";

export const DEFAULT_SETTINGS_TAB: SettingsTab = SettingsTab.Profile;

export const BASE_SETTINGS_TABS: readonly SettingsTab[] = [
  SettingsTab.Profile,
  SettingsTab.Organization,
  SettingsTab.Integrations,
  SettingsTab.ApiKeys,
  SettingsTab.Tags,
];

export const ADMIN_SETTINGS_TABS: readonly SettingsTab[] = [
  SettingsTab.CustomFields,
];

export const SettingsIntegrationCallbackParam = {
  GitHub: "github",
  Google: "google",
  Linear: "linear",
} as const;

export type SettingsIntegrationCallbackParam =
  (typeof SettingsIntegrationCallbackParam)[keyof typeof SettingsIntegrationCallbackParam];

export const SETTINGS_INTEGRATION_CALLBACK_PARAMS: readonly SettingsIntegrationCallbackParam[] =
  [
    SettingsIntegrationCallbackParam.GitHub,
    SettingsIntegrationCallbackParam.Google,
    SettingsIntegrationCallbackParam.Linear,
  ];
