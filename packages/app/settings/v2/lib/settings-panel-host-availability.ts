import {
  SettingsPanelCapability,
  SettingsPanelHost,
  SettingsPanelId,
} from "@repo/api/src/types/settings-panel";
import { MonitorOffIcon } from "lucide-react";
import {
  defineSettingsPanel,
  type SettingsPanelDescriptor,
} from "./settings-panel-registry";

export const WEB_ONLY_SETTINGS_PANEL_IDS: readonly SettingsPanelId[] =
  Object.freeze([
    SettingsPanelId.Profile,
    SettingsPanelId.Members,
    SettingsPanelId.Plugins,
    SettingsPanelId.OrganizationGeneral,
  ]);

export const WEB_ONLY_SETTINGS_PANEL_HOST: SettingsPanelHost =
  SettingsPanelHost.Desktop;

function WebOnlySettingsPanelPlaceholder(): never {
  throw new Error("This settings panel is only offered on the web app.");
}

function webOnlyPlaceholder(id: SettingsPanelId): SettingsPanelDescriptor {
  return defineSettingsPanel({
    hosts: [SettingsPanelHost.Web],
    icon: MonitorOffIcon,
    id,
    Panel: WebOnlySettingsPanelPlaceholder,
    requiredCapability: SettingsPanelCapability.Read,
  });
}

export const WEB_ONLY_SETTINGS_PANEL_PLACEHOLDERS: readonly SettingsPanelDescriptor[] =
  Object.freeze([
    webOnlyPlaceholder(SettingsPanelId.Profile),
    webOnlyPlaceholder(SettingsPanelId.Members),
  ]);

export const DESKTOP_ONLY_SETTINGS_PANEL_IDS: readonly SettingsPanelId[] =
  Object.freeze([SettingsPanelId.DesktopApp]);

function DesktopOnlySettingsPanelPlaceholder(): never {
  throw new Error("This settings panel is only offered on the desktop app.");
}

export const DESKTOP_ONLY_SETTINGS_PANEL_PLACEHOLDERS: readonly SettingsPanelDescriptor[] =
  Object.freeze([
    defineSettingsPanel({
      hosts: [SettingsPanelHost.Desktop],
      icon: MonitorOffIcon,
      id: SettingsPanelId.DesktopApp,
      Panel: DesktopOnlySettingsPanelPlaceholder,
      requiredCapability: SettingsPanelCapability.Read,
    }),
  ]);
