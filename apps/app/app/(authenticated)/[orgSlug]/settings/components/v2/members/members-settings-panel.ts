import {
  SettingsPanelCapability,
  SettingsPanelHost,
  SettingsPanelId,
} from "@repo/api/src/types/settings-panel";
import {
  defineSettingsPanel,
  type SettingsPanelDescriptor,
} from "@repo/app/settings/v2/lib/settings-panel-registry";
import { UsersIcon } from "lucide-react";
import { MembersSettingsPanelBody } from "./members-settings-panel-body";

export const MEMBERS_SETTINGS_PANEL: SettingsPanelDescriptor =
  defineSettingsPanel({
    hosts: [SettingsPanelHost.Web],
    icon: UsersIcon,
    id: SettingsPanelId.Members,
    Panel: MembersSettingsPanelBody,
    requiredCapability: SettingsPanelCapability.Read,
  });
