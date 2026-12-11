import { SettingsPanelId } from "@repo/api/src/types/settings-panel";
import { ANTHROPIC_API_KEY_CARD_ANCHOR } from "@repo/api/src/types/settings-route-links";
import {
  SettingsIntegrationCallbackParam,
  SettingsTab,
} from "@/app/(authenticated)/[orgSlug]/settings/settings-tabs";

export const LEGACY_SETTINGS_TAB_SUCCESSOR: Record<
  SettingsTab,
  SettingsPanelId
> = {
  [SettingsTab.Profile]: SettingsPanelId.Profile,
  [SettingsTab.Organization]: SettingsPanelId.OrganizationGeneral,
  [SettingsTab.CustomFields]: SettingsPanelId.CustomFields,
  [SettingsTab.Tags]: SettingsPanelId.Tags,
  [SettingsTab.ApiKeys]: SettingsPanelId.ApiKeys,
  [SettingsTab.Integrations]: SettingsPanelId.Plugins,
};

export const LEGACY_SETTINGS_TAB_FRAGMENT_SUCCESSOR: Partial<
  Record<SettingsTab, Readonly<Record<string, SettingsPanelId>>>
> = {
  [SettingsTab.Integrations]: {
    [ANTHROPIC_API_KEY_CARD_ANCHOR]: SettingsPanelId.ApiKeys,
  },
};

export type V2PanelLegacyOrigin =
  | { kind: "tab"; tab: SettingsTab }
  | { kind: "none" };

export const V2_SETTINGS_PANEL_LEGACY_ORIGIN: Record<
  SettingsPanelId,
  V2PanelLegacyOrigin
> = {
  [SettingsPanelId.Profile]: { kind: "tab", tab: SettingsTab.Profile },
  [SettingsPanelId.ConnectedDevices]: {
    kind: "tab",
    tab: SettingsTab.Integrations,
  },
  [SettingsPanelId.Plugins]: { kind: "tab", tab: SettingsTab.Integrations },
  [SettingsPanelId.OrganizationGeneral]: {
    kind: "tab",
    tab: SettingsTab.Organization,
  },
  [SettingsPanelId.Members]: { kind: "tab", tab: SettingsTab.Organization },
  [SettingsPanelId.CustomFields]: {
    kind: "tab",
    tab: SettingsTab.CustomFields,
  },
  [SettingsPanelId.Tags]: { kind: "tab", tab: SettingsTab.Tags },
  [SettingsPanelId.ApiKeys]: { kind: "tab", tab: SettingsTab.ApiKeys },
  [SettingsPanelId.OtherLabs]: {
    kind: "tab",
    tab: SettingsTab.Organization,
  },
  [SettingsPanelId.DesktopApp]: { kind: "none" },
};

export const SETTINGS_CALLBACK_V2_PANEL: Record<
  SettingsIntegrationCallbackParam,
  SettingsPanelId | null
> = {
  [SettingsIntegrationCallbackParam.GitHub]: null,
  [SettingsIntegrationCallbackParam.Google]: SettingsPanelId.Plugins,
  [SettingsIntegrationCallbackParam.Linear]: SettingsPanelId.Plugins,
};

export const RETAINED_LEGACY_SETTINGS_PATHS: readonly string[] = [
  "/settings/integrations/desktop/authorize",
  "/settings/integrations/desktop/connect",
];
