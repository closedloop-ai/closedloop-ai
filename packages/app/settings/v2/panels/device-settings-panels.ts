"use client";

import type { SettingsPanelDescriptor } from "../lib/settings-panel-registry";
import { connectedDevicesSettingsPanel } from "./connected-devices/connected-devices-settings-panel";

export const DEVICE_SETTINGS_PANELS: readonly SettingsPanelDescriptor[] =
  Object.freeze([connectedDevicesSettingsPanel]);
