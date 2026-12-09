"use client";

import {
  SettingsPanelCapability,
  SettingsPanelHost,
  SettingsPanelId,
} from "@repo/api/src/types/settings-panel";
import { FlaskConicalIcon, KeyRoundIcon, PuzzleIcon } from "lucide-react";
import { lazy } from "react";
import type { SettingsPanelDescriptor } from "../lib/settings-panel-registry";
import { defineSettingsPanel } from "../lib/settings-panel-registry";

const PLUGINS_PANEL: SettingsPanelDescriptor = defineSettingsPanel({
  hosts: [SettingsPanelHost.Web],
  icon: PuzzleIcon,
  id: SettingsPanelId.Plugins,
  Panel: lazy(async () => ({
    default: (await import("./plugins-settings-panel")).PluginsSettingsPanel,
  })),
  requiredCapability: SettingsPanelCapability.Read,
});

const API_KEYS_PANEL: SettingsPanelDescriptor = defineSettingsPanel({
  hosts: [SettingsPanelHost.Web, SettingsPanelHost.Desktop],
  icon: KeyRoundIcon,
  id: SettingsPanelId.ApiKeys,
  Panel: lazy(async () => ({
    default: (await import("./api-keys-settings-panel")).ApiKeysSettingsPanel,
  })),
  requiredCapability: SettingsPanelCapability.Read,
});

const OTHER_LABS_PANEL: SettingsPanelDescriptor = defineSettingsPanel({
  hosts: [SettingsPanelHost.Web, SettingsPanelHost.Desktop],
  icon: FlaskConicalIcon,
  id: SettingsPanelId.OtherLabs,
  Panel: lazy(async () => ({
    default: (await import("./other-labs-settings-panel"))
      .OtherLabsSettingsPanel,
  })),
  requiredCapability: SettingsPanelCapability.Read,
});

export const DEVELOPER_SETTINGS_PANELS: readonly SettingsPanelDescriptor[] =
  Object.freeze([PLUGINS_PANEL, API_KEYS_PANEL, OTHER_LABS_PANEL]);
