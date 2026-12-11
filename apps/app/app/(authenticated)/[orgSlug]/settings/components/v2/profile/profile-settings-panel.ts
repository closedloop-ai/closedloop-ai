import {
  SettingsPanelCapability,
  SettingsPanelHost,
  SettingsPanelId,
} from "@repo/api/src/types/settings-panel";
import {
  defineSettingsPanel,
  type SettingsPanelDescriptor,
} from "@repo/app/settings/v2/lib/settings-panel-registry";
import { UserRoundIcon } from "lucide-react";
import { ProfileSettingsPanelBody } from "./profile-settings-panel-body";

export const PROFILE_SETTINGS_PANEL: SettingsPanelDescriptor =
  defineSettingsPanel({
    hosts: [SettingsPanelHost.Web],
    icon: UserRoundIcon,
    id: SettingsPanelId.Profile,
    Panel: ProfileSettingsPanelBody,
    requiredCapability: SettingsPanelCapability.Read,
  });
