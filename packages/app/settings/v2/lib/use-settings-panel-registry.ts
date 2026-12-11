"use client";

import { useMemo } from "react";
import { DEVELOPER_SETTINGS_PANELS } from "../panels/developer-settings-panels";
import { DEVICE_SETTINGS_PANELS } from "../panels/device-settings-panels";
import {
  GOVERNANCE_PANELS_WITH_TAGS,
  useGovernanceSettingsPanels,
} from "../panels/governance-settings-panels";
import { organizationGeneralPanel } from "../panels/organization-general/organization-general-panel";
import {
  createSettingsPanelRegistry,
  type SettingsPanelDescriptor,
  type SettingsPanelRegistry,
} from "./settings-panel-registry";

const UNFLAGGED_SHARED_SETTINGS_PANELS: readonly SettingsPanelDescriptor[] =
  Object.freeze([organizationGeneralPanel]);

export const SHARED_SETTINGS_PANEL_DESCRIPTORS: readonly SettingsPanelDescriptor[] =
  Object.freeze([
    ...UNFLAGGED_SHARED_SETTINGS_PANELS,
    ...DEVELOPER_SETTINGS_PANELS,
    ...GOVERNANCE_PANELS_WITH_TAGS,
    ...DEVICE_SETTINGS_PANELS,
  ]);

const NO_EXTRA_PANELS: readonly SettingsPanelDescriptor[] = Object.freeze([]);

export function useSharedSettingsPanelRegistry(
  extra: readonly SettingsPanelDescriptor[] = NO_EXTRA_PANELS
): SettingsPanelRegistry {
  const governance = useGovernanceSettingsPanels();

  return useMemo(
    () =>
      createSettingsPanelRegistry([
        ...UNFLAGGED_SHARED_SETTINGS_PANELS,
        ...DEVELOPER_SETTINGS_PANELS,
        ...governance,
        ...DEVICE_SETTINGS_PANELS,
        ...extra,
      ]),
    [extra, governance]
  );
}
