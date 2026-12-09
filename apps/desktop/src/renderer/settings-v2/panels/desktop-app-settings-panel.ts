import {
  SettingsPanelCapability,
  SettingsPanelHost,
  SettingsPanelId,
} from "@repo/api/src/types/settings-panel";
import type { SettingsPanelDescriptor } from "@repo/app/settings/v2/lib/settings-panel-registry";
import { defineSettingsPanel } from "@repo/app/settings/v2/lib/settings-panel-registry";
import { LaptopIcon } from "lucide-react";
import { lazy } from "react";

export const DESKTOP_APP_SETTINGS_PANEL: SettingsPanelDescriptor =
  defineSettingsPanel({
    hosts: [SettingsPanelHost.Desktop],
    icon: LaptopIcon,
    id: SettingsPanelId.DesktopApp,
    Panel: lazy(async () => ({
      default: (await import("./desktop-app-panel")).DesktopAppPanel,
    })),
    requiredCapability: SettingsPanelCapability.Read,
  });
