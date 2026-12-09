"use client";
import type { SettingsPanelDescriptor } from "../lib/settings-panel-registry";
import { customFieldsSettingsPanel } from "./custom-fields/custom-fields-settings-panel";
import { tagsSettingsPanel } from "./tags/tags-settings-panel";

export const GOVERNANCE_PANELS_WITH_TAGS: readonly SettingsPanelDescriptor[] =
  Object.freeze([customFieldsSettingsPanel, tagsSettingsPanel]);

const _GOVERNANCE_PANELS_WITHOUT_TAGS: readonly SettingsPanelDescriptor[] =
  Object.freeze([customFieldsSettingsPanel]);

export function useGovernanceSettingsPanels(): readonly SettingsPanelDescriptor[] {
  return GOVERNANCE_PANELS_WITH_TAGS;
}
