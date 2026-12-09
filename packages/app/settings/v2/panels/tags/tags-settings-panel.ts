import {
  SettingsPanelCapability,
  SettingsPanelHost,
  SettingsPanelId,
} from "@repo/api/src/types/settings-panel";
import { TagsIcon } from "lucide-react";
import { lazy } from "react";
import {
  defineSettingsPanel,
  type SettingsPanelDescriptor,
} from "../../lib/settings-panel-registry";

export const tagsSettingsPanel: SettingsPanelDescriptor = defineSettingsPanel({
  hosts: [SettingsPanelHost.Web, SettingsPanelHost.Desktop],
  icon: TagsIcon,
  id: SettingsPanelId.Tags,
  Panel: lazy(async () => ({
    default: (await import("./tags-panel")).TagsPanel,
  })),
  requiredCapability: SettingsPanelCapability.Read,
});
