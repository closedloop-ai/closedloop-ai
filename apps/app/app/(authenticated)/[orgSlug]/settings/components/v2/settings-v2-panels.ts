import { DESKTOP_ONLY_SETTINGS_PANEL_PLACEHOLDERS } from "@repo/app/settings/v2/lib/settings-panel-host-availability";
import type { SettingsPanelDescriptor } from "@repo/app/settings/v2/lib/settings-panel-registry";
import { SHARED_SETTINGS_PANEL_DESCRIPTORS } from "@repo/app/settings/v2/lib/use-settings-panel-registry";
import { MEMBERS_SETTINGS_PANEL } from "./members/members-settings-panel";
import { PROFILE_SETTINGS_PANEL } from "./profile/profile-settings-panel";

export const UNFLAGGED_WEB_SETTINGS_PANELS: readonly SettingsPanelDescriptor[] =
  Object.freeze([PROFILE_SETTINGS_PANEL, MEMBERS_SETTINGS_PANEL]);

export const WEB_SETTINGS_PANEL_DESCRIPTORS: readonly SettingsPanelDescriptor[] =
  Object.freeze([
    ...SHARED_SETTINGS_PANEL_DESCRIPTORS,
    ...UNFLAGGED_WEB_SETTINGS_PANELS,
    ...DESKTOP_ONLY_SETTINGS_PANEL_PLACEHOLDERS,
  ]);
