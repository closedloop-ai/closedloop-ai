import {
  SettingsPanelCapability,
  SettingsPanelHost,
  SettingsPanelId,
} from "@repo/api/src/types/settings-panel";
import { SlidersHorizontalIcon } from "lucide-react";
import { lazy } from "react";
import {
  defineSettingsPanel,
  type SettingsPanelDescriptor,
} from "../../lib/settings-panel-registry";

export const customFieldsSettingsPanel: SettingsPanelDescriptor =
  defineSettingsPanel({
    hosts: [SettingsPanelHost.Web, SettingsPanelHost.Desktop],
    icon: SlidersHorizontalIcon,
    id: SettingsPanelId.CustomFields,
    Panel: lazy(async () => ({
      default: (await import("./custom-fields-panel")).CustomFieldsPanel,
    })),
    requiredCapability: SettingsPanelCapability.Read,
  });
